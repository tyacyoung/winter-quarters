import { previewCasualties } from "../combat.js";
import { doctrineOf, orderCapFor, RULES } from "../doctrine.js";
import { CARD_NUMBERS, CARDS, cardsOn, handOf, isPayoutRound, type CardPlay } from "../cards.js";
import type { Hazard } from "../hazards.js";
import type { PlayerId, TerritoryId } from "../ids.js";
import type { BorderType, MapGraph } from "../map-graph.js";
import type { MatchState, TerritoryState } from "../match-state.js";
import { ORDER_CAPS, tacticalOrderCap } from "../order-caps.js";
import { SCOUT_MARCH_MAX } from "../passability.js";
import { hashString, mixSeeds } from "../prng.js";
import { resolveRound } from "../resolve-round.js";
import type { TacticalOrder, TurnOrderPayload } from "../turn-order.js";
import {
  CONQUEST_THRESHOLD_RATIO,
  landmarkDominionThreshold,
} from "../victory.js";
import { FOG_LOW_MAX, FOG_MED_MAX, visibleTerritories } from "../visibility.js";
import { greedyOrders } from "./greedy.js";
import type { AiPersonality } from "./personalities.js";

/**
 * The strategist: a commander that thinks one round ahead.
 *
 * It lists every sensible order, then improves a plan one order at a time, playing each
 * version of the round out in full against several guesses at what the rivals will do
 * (dig in, raid, or answer the strategist's own obvious move). A plan is judged by the board
 * it leaves behind: land, income, troops, landmarks, what is now exposed and what is now in
 * reach. Deterministic: the same board always produces the same orders.
 */

export interface StrategistSettings {
  /** How many times the plan is swept for a better order in each slot. */
  readonly passes: number;
  /** Rival behaviours the plan is tested against. */
  readonly rivals: readonly RivalModel[];
  /** Also start from massed attacks on a single target, which one-order-at-a-time misses. */
  readonly massedAttacks: boolean;
  /** How many starting plans are improved; the best finished plan wins. */
  readonly starts: number;
  /** How much the worst case counts against the average case, 0 to 1. */
  readonly caution: number;
  /** Weight on leaving your own land open to capture. */
  readonly danger: number;
  /** Weight on enemy land left within reach. */
  readonly reach: number;
}

export type RivalModel = "raider" | "turtle" | "counter";

export interface StrategistInput {
  readonly state: MatchState;
  readonly map: MapGraph;
  readonly playerId: PlayerId;
  readonly personality: AiPersonality;
  readonly settings: StrategistSettings;
}

interface Link {
  readonly to: string;
  readonly type: BorderType;
  readonly key: string;
}

interface Board {
  readonly map: MapGraph;
  readonly ids: readonly string[];
  readonly links: ReadonlyMap<string, readonly Link[]>;
  readonly landmark: ReadonlyMap<string, string>;
  readonly terrain: ReadonlyMap<string, string>;
  readonly regions: readonly { readonly tiles: readonly string[]; readonly bonus: number }[];
  readonly conquestNeed: number;
  readonly dominionNeed: number;
}

interface Weather {
  readonly sealed: ReadonlySet<string>;
  readonly frozenOpen: ReadonlySet<string>;
  readonly freeze: boolean;
  readonly blockaded: ReadonlySet<string>;
}

interface Plan {
  readonly reinforcements: readonly { readonly territoryId: TerritoryId; readonly troopCount: number }[];
  readonly slots: readonly (TacticalOrder | null)[];
  readonly card?: CardPlay | null;
}

const boards = new WeakMap<MapGraph, Board>();

function edgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function boardFor(map: MapGraph): Board {
  const cached = boards.get(map);
  if (cached) return cached;
  const links = new Map<string, Link[]>();
  for (const node of map.territories) links.set(node.id, []);
  for (const edge of map.edges) {
    const key = edgeKey(edge.fromId, edge.toId);
    links.get(edge.fromId)?.push({ to: edge.toId, type: edge.borderType, key });
    links.get(edge.toId)?.push({ to: edge.fromId, type: edge.borderType, key });
  }
  for (const list of links.values()) list.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  const landmarks = map.territories.filter((node) => node.landmark !== "none").length;
  const board: Board = {
    map,
    ids: map.territories.map((node) => node.id).sort(),
    links,
    landmark: new Map(map.territories.map((node) => [node.id, node.landmark])),
    terrain: new Map(map.territories.map((node) => [node.id, node.terrain])),
    regions: map.regions.map((region) => ({
      tiles: map.territories.filter((node) => node.regionId === region.id).map((node) => node.id),
      bonus: region.bonusReinforcements,
    })),
    conquestNeed: Math.ceil(map.territories.length * CONQUEST_THRESHOLD_RATIO),
    dominionNeed: landmarks > 0 ? landmarkDominionThreshold(map) : Infinity,
  };
  boards.set(map, board);
  return board;
}

function weatherOf(hazards: readonly Hazard[]): Weather {
  const sealed = new Set<string>();
  const frozenOpen = new Set<string>();
  const blockaded = new Set<string>();
  let freeze = false;
  for (const hazard of hazards) {
    if (hazard.kind === "blizzard" || hazard.kind === "long_winter") {
      for (const id of hazard.territoryIds) sealed.add(id);
    } else if (hazard.kind === "deep_freeze") {
      freeze = true;
      for (const edge of hazard.edges) frozenOpen.add(edgeKey(edge.fromId, edge.toId));
    } else {
      for (const edge of hazard.edges) blockaded.add(edgeKey(edge.fromId, edge.toId));
    }
  }
  return { sealed, frozenOpen, freeze, blockaded };
}

/** Most troops that may march along this link, or 0 when it is shut. */
function linkCapacity(from: string, link: Link, weather: Weather): number {
  if (weather.sealed.has(from) || weather.sealed.has(link.to)) return 0;
  if (link.type === "frozen_river" && !weather.frozenOpen.has(link.key)) return 0;
  if (link.type === "sea_lane" && weather.blockaded.has(link.key)) return SCOUT_MARCH_MAX;
  return Infinity;
}

function linkPenalty(link: Link, weather: Weather): number {
  return link.type === "river_bridge" && !weather.freeze ? 0.85 : 1;
}

/**
 * What this commander can actually see. Under Wilderness Fog, stacks beyond its borders are
 * known only as Low, Med or High, so it plans against the middle of each band.
 */
function believedState(state: MatchState, map: MapGraph, playerId: PlayerId): MatchState {
  if (!state.mutators.wildernessFog) return state;
  const seen = visibleTerritories(state, map, playerId);
  const territories: TerritoryState[] = seen.map((tile) => ({
    territoryId: tile.territoryId,
    ownerId: tile.ownerId,
    isEntrenched: tile.isEntrenched,
    troopCount:
      tile.troopCount ??
      (tile.fog === "low" ? 2 : tile.fog === "med" ? Math.ceil((FOG_LOW_MAX + 1 + FOG_MED_MAX) / 2) : FOG_MED_MAX + 2),
  }));
  return { ...state, territories };
}

const LANDMARK_WORTH: Record<string, number> = {
  none: 0,
  star_fort: 2,
  harbor_port: 1,
  command_arsenal: 6,
};

function tileWorth(board: Board, state: MatchState, id: string): number {
  const landmark = board.landmark.get(id) ?? "none";
  let worth = 4 + (LANDMARK_WORTH[landmark] ?? 0);
  if (landmark !== "none") {
    if (state.victoryMode === "landmark_dominion") worth += 6;
    if (state.mutators.longWinter && state.roundNumber >= 9) worth += 3;
  }
  return worth;
}

interface Standing {
  territories: number;
  troops: number;
  landmarks: number;
  forts: number;
  arsenals: number;
  harbors: number;
  income: number;
}

/** How good the board is for `me`, higher is better. */
function evaluate(
  board: Board,
  state: MatchState,
  me: PlayerId,
  settings: StrategistSettings,
): number {
  if (state.winnerId !== null) return state.winnerId === me ? 1e6 : -1e6;

  const tiles = new Map<string, TerritoryState>();
  const standings = new Map<string, Standing>();
  for (const player of state.players) {
    standings.set(player.playerId, {
      territories: 0,
      troops: 0,
      landmarks: 0,
      forts: 0,
      arsenals: 0,
      harbors: 0,
      income: 0,
    });
  }
  for (const tile of state.territories) {
    tiles.set(tile.territoryId, tile);
    if (tile.ownerId === null) continue;
    const standing = standings.get(tile.ownerId);
    if (!standing) continue;
    standing.territories += 1;
    standing.troops += tile.troopCount;
    const landmark = board.landmark.get(tile.territoryId);
    if (landmark && landmark !== "none") {
      standing.landmarks += 1;
      if (landmark === "star_fort") standing.forts += 1;
      else if (landmark === "command_arsenal") standing.arsenals += 1;
      else standing.harbors += 1;
    }
  }
  for (const [playerId, standing] of standings) {
    let income = Math.max(3, Math.floor(standing.territories / 3)) + standing.harbors;
    for (const region of board.regions) {
      if (region.tiles.length === 0) continue;
      if (region.tiles.every((id) => tiles.get(id)?.ownerId === playerId)) income += region.bonus;
    }
    standing.income = income;
  }

  const mine = standings.get(me);
  if (!mine || mine.territories === 0) return -1e6;

  const lateWinter = state.mutators.longWinter && state.roundNumber >= 9;
  const worthOf = (standing: Standing): number => {
    if (standing.territories === 0) return -40;
    let worth =
      standing.territories * 3 +
      standing.troops +
      standing.income * 4 +
      standing.forts * 1.5 +
      standing.arsenals * 5;
    if (state.victoryMode === "conquest_threshold") {
      worth += 30 * (standing.territories / board.conquestNeed) ** 3;
    } else if (state.victoryMode === "landmark_dominion") {
      worth += standing.landmarks * 6 + 30 * (standing.landmarks / board.dominionNeed) ** 3;
    }
    if (lateWinter) worth += (standing.territories + standing.landmarks * 3) * 1.5;
    return worth;
  };

  let rivalBest = -Infinity;
  let rivalSum = 0;
  let rivals = 0;
  for (const [playerId, standing] of standings) {
    if (playerId === me) continue;
    const player = state.players.find((entry) => entry.playerId === playerId);
    if (!player || player.isEliminated || standing.territories === 0) continue;
    const worth = worthOf(standing);
    rivalBest = Math.max(rivalBest, worth);
    rivalSum += worth;
    rivals += 1;
  }
  let score = worthOf(mine);
  if (rivals > 0) score -= 0.75 * rivalBest + 0.25 * (rivalSum / rivals);

  // What next round could bring: land I could lose, land I could take.
  const weather = weatherOf(state.activeHazards);
  const exposed: number[] = [];
  const inReach: number[] = [];
  const front = new Map<string, number>();
  const queue: string[] = [];
  for (const id of board.ids) {
    const tile = tiles.get(id);
    if (!tile) continue;
    if (tile.ownerId !== me) {
      front.set(id, 0);
      queue.push(id);
    }
    const pressure = new Map<string, number>();
    for (const link of board.links.get(id) ?? []) {
      const other = tiles.get(link.to);
      if (!other || other.ownerId === null || other.ownerId === tile.ownerId) continue;
      if (tile.ownerId !== me && other.ownerId !== me) continue;
      const capacity = linkCapacity(link.to, link, weather);
      if (capacity === 0) continue;
      const force = Math.min(other.troopCount - 1, capacity) * linkPenalty(link, weather);
      if (force <= 0) continue;
      pressure.set(other.ownerId, (pressure.get(other.ownerId) ?? 0) + force);
    }
    if (pressure.size === 0) continue;
    const fort = board.landmark.get(id) === "star_fort" ? 1.35 : 1;
    const worth = tileWorth(board, state, id);
    if (tile.ownerId === me) {
      let threat = 0;
      for (const force of pressure.values()) threat = Math.max(threat, force);
      const deficit = threat - tile.troopCount * fort;
      if (deficit > 0) {
        const chance = Math.min(1, 0.35 + deficit / (mine.income + 1));
        exposed.push(chance * (worth + tile.troopCount * 0.5));
      } else if (deficit > -1.5) {
        exposed.push(0.1 * worth);
      }
    } else {
      const force = pressure.get(me) ?? 0;
      const defence = tile.troopCount * fort * (tile.ownerId === null ? 1 : 1.15);
      if (force > defence) inReach.push(worth * Math.min(1, 0.4 + (force - defence) / 4));
    }
  }
  // A rival has only so many orders, and so do I: the first few targets count most.
  const ranked = [1, 0.7, 0.45, 0.25, 0.1];
  exposed.sort((a, b) => b - a);
  inReach.sort((a, b) => b - a);
  for (let i = 0; i < exposed.length && i < ranked.length; i += 1) {
    score -= settings.danger * ranked[i]! * exposed[i]!;
  }
  for (let i = 0; i < inReach.length && i < ranked.length; i += 1) {
    score += settings.reach * ranked[i]! * inReach[i]!;
  }

  // Troops parked far behind the lines are doing nothing.
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head]!;
    const depth = front.get(id)!;
    for (const link of board.links.get(id) ?? []) {
      if (front.has(link.to)) continue;
      front.set(link.to, depth + 1);
      queue.push(link.to);
    }
  }
  for (const tile of state.territories) {
    if (tile.ownerId !== me) continue;
    const depth = front.get(tile.territoryId) ?? 1;
    if (depth > 1) score -= 0.3 * (tile.troopCount - 1) * (depth - 1);
    // A big stack caught in the coming storm either bleeds or spends an order digging in.
    if (weather.sealed.has(tile.territoryId) && tile.troopCount >= 4) score -= 0.6;
  }
  return score;
}

function occupiedBy(order: TacticalOrder): string {
  return order.type === "entrench" ? order.territoryId : order.fromId;
}

function orderKey(order: TacticalOrder | null): string {
  if (order === null) return "-";
  return order.type === "entrench"
    ? `e:${order.territoryId}`
    : `m:${order.fromId}>${order.toId}x${order.troopCount}`;
}

function toPayload(state: MatchState, playerId: PlayerId, plan: Plan): TurnOrderPayload {
  return {
    playerId,
    roundNumber: state.roundNumber,
    reinforcements: plan.reinforcements,
    tacticalOrders: plan.slots.filter((order): order is TacticalOrder => order !== null),
    mapPings: [],
    ...(plan.card ? { cards: [plan.card] } : {}),
  };
}

function planFromPayload(payload: TurnOrderPayload, cap: number): Plan {
  const slots: (TacticalOrder | null)[] = payload.tacticalOrders.slice(0, cap);
  while (slots.length < cap) slots.push(null);
  return { reinforcements: payload.reinforcements, slots };
}

function incomeOf(board: Board, state: MatchState, playerId: PlayerId): number {
  let territories = 0;
  let harbors = 0;
  const owned = new Set<string>();
  for (const tile of state.territories) {
    if (tile.ownerId !== playerId) continue;
    territories += 1;
    owned.add(tile.territoryId);
    if (board.landmark.get(tile.territoryId) === "harbor_port") harbors += 1;
  }
  const doctrine = doctrineOf(state, playerId);
  let income = Math.max(doctrine.incomeFloor, Math.floor((territories + doctrine.incomeLand) / 3)) + harbors;
  for (const region of board.regions) {
    if (region.tiles.length > 0 && region.tiles.every((id) => owned.has(id))) income += region.bonus;
  }
  return income;
}

function holdsArsenal(board: Board, state: MatchState, playerId: PlayerId): boolean {
  return state.territories.some(
    (tile) => tile.ownerId === playerId && board.landmark.get(tile.territoryId) === "command_arsenal",
  );
}

/** Every order worth trying this round. */
function listOrders(board: Board, state: MatchState, me: PlayerId): TacticalOrder[] {
  const tiles = new Map(state.territories.map((tile) => [tile.territoryId as string, tile]));
  const weather = weatherOf(state.activeHazards);
  const forecast = weatherOf(state.forecastHazards);
  const orders: TacticalOrder[] = [];

  // Distance to the nearest land that is not mine, to tell forward from backward.
  const front = new Map<string, number>();
  const queue: string[] = [];
  for (const id of board.ids) {
    if (tiles.get(id)?.ownerId !== me) {
      front.set(id, 0);
      queue.push(id);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head]!;
    for (const link of board.links.get(id) ?? []) {
      if (front.has(link.to)) continue;
      front.set(link.to, front.get(id)! + 1);
      queue.push(link.to);
    }
  }

  for (const id of board.ids) {
    const tile = tiles.get(id);
    if (!tile || tile.ownerId !== me) continue;
    const links = board.links.get(id) ?? [];
    const facesRival = links.some((link) => {
      const other = tiles.get(link.to);
      return other !== undefined && other.ownerId !== null && other.ownerId !== me;
    });
    const stormBound = (weather.sealed.has(id) || forecast.sealed.has(id)) && tile.troopCount >= 4;
    if (facesRival || stormBound) {
      orders.push({ type: "entrench", territoryId: tile.territoryId });
    }

    const maxSend = tile.troopCount - ORDER_CAPS.minGarrison;
    if (maxSend < 1) continue;
    for (const link of links) {
      const dest = tiles.get(link.to);
      if (!dest) continue;
      const most = Math.min(maxSend, linkCapacity(id, link, weather));
      if (most < 1) continue;
      const sizes = new Set<number>();
      if (dest.ownerId === me) {
        // Only shuffle troops toward the fighting, or out of a coming storm.
        const forward = (front.get(link.to) ?? 0) < (front.get(id) ?? 0);
        const fleeing = forecast.sealed.has(id) && !forecast.sealed.has(link.to) && tile.troopCount >= 4;
        if (!forward && !fleeing) continue;
        sizes.add(most);
        if (most >= 4) sizes.add(Math.ceil(most / 2));
      } else {
        sizes.add(most);
        const riverCrossing = link.type === "river_bridge" && !weather.freeze;
        const denseWoods = board.terrain.get(link.to) === "woods";
        const starFort = board.landmark.get(link.to) === "star_fort";
        for (let send = 1; send <= most; send += 1) {
          const preview = previewCasualties(
            { troops: send, riverCrossing, denseWoods, overWater: link.type !== "land", doctrine: doctrineOf(state, me) },
            { troops: dest.troopCount, entrenched: false, starFort, doctrine: doctrineOf(state, dest.ownerId) },
          );
          if (preview.outcome !== "attacker_wins") continue;
          sizes.add(send);
          // One spare covers a defender who digs in or is topped up.
          if (send + 1 <= most) sizes.add(send + 1);
          if (send + 3 <= most) sizes.add(send + 3);
          break;
        }
      }
      for (const troopCount of [...sizes].sort((a, b) => b - a)) {
        orders.push({ type: "march", fromId: tile.territoryId, toId: dest.territoryId, troopCount });
      }
    }
  }
  return orders;
}

/** Where this round's militia could go. */
function listReinforcements(
  board: Board,
  state: MatchState,
  me: PlayerId,
  income: number,
): Plan["reinforcements"][] {
  const tiles = new Map(state.territories.map((tile) => [tile.territoryId as string, tile]));
  const mine = state.territories.filter((tile) => tile.ownerId === me);
  const ranked = mine
    .map((tile) => {
      let rivals = 0;
      let open = 0;
      for (const link of board.links.get(tile.territoryId) ?? []) {
        const other = tiles.get(link.to);
        if (!other || other.ownerId === me) continue;
        open += 1;
        if (other.ownerId !== null) rivals += other.troopCount;
      }
      const landmark = board.landmark.get(tile.territoryId) !== "none" ? 2 : 0;
      return { tile, open, heat: rivals * 2 + open + landmark };
    })
    .filter((entry) => entry.open > 0)
    .sort((a, b) =>
      b.heat !== a.heat ? b.heat - a.heat : a.tile.territoryId < b.tile.territoryId ? -1 : 1,
    );
  const targets = (ranked.length > 0 ? ranked.map((entry) => entry.tile) : mine).slice(0, 9);
  const options: Plan["reinforcements"][] = [];
  for (const tile of targets) options.push([{ territoryId: tile.territoryId, troopCount: income }]);
  if (income >= 2 && ORDER_CAPS.reinforcementTargets >= 2) {
    const top = targets.slice(0, 4);
    for (let i = 0; i < top.length; i += 1) {
      for (let j = i + 1; j < top.length; j += 1) {
        const shares = new Set<number>([Math.ceil(income / 2), Math.ceil((income * 2) / 3), Math.floor(income / 3)]);
        for (const share of shares) {
          if (share < 1 || share >= income) continue;
          options.push([
            { territoryId: top[i]!.territoryId, troopCount: share },
            { territoryId: top[j]!.territoryId, troopCount: income - share },
          ]);
        }
      }
    }
  }
  return options;
}

/** Several stacks falling on one target at once. */
function massedAttackPlans(
  board: Board,
  state: MatchState,
  me: PlayerId,
  cap: number,
  reinforcements: Plan["reinforcements"],
): Plan[] {
  const tiles = new Map(state.territories.map((tile) => [tile.territoryId as string, tile]));
  const weather = weatherOf(state.activeHazards);
  const plans: Plan[] = [];
  for (const id of board.ids) {
    const target = tiles.get(id);
    if (!target || target.ownerId === me) continue;
    const columns: { order: TacticalOrder; force: number }[] = [];
    for (const link of board.links.get(id) ?? []) {
      const from = tiles.get(link.to);
      if (!from || from.ownerId !== me) continue;
      const send = Math.min(from.troopCount - ORDER_CAPS.minGarrison, linkCapacity(link.to, link, weather));
      if (send < 1) continue;
      columns.push({
        order: { type: "march", fromId: from.territoryId, toId: target.territoryId, troopCount: send },
        force: send,
      });
    }
    if (columns.length < 2) continue;
    columns.sort((a, b) => b.force - a.force || (orderKey(a.order) < orderKey(b.order) ? -1 : 1));
    for (let size = 2; size <= Math.min(cap, columns.length); size += 1) {
      const slots: (TacticalOrder | null)[] = columns.slice(0, size).map((column) => column.order);
      while (slots.length < cap) slots.push(null);
      plans.push({ reinforcements, slots });
    }
  }
  return plans;
}

interface Search {
  readonly board: Board;
  readonly state: MatchState;
  readonly me: PlayerId;
  readonly settings: StrategistSettings;
  /** One full set of rival orders per behaviour being tested. */
  readonly scenarios: readonly (readonly TurnOrderPayload[])[];
  readonly noise: number;
}

function judge(search: Search, plan: Plan): number {
  const mine = toPayload(search.state, search.me, plan);
  let sum = 0;
  let worst = Infinity;
  for (const rivals of search.scenarios) {
    const result = resolveRound({ state: search.state, map: search.board.map, orders: [mine, ...rivals] });
    // An illegal plan must never be chosen.
    const value = result.ok ? evaluate(search.board, result.state, search.me, search.settings) : -1e9;
    sum += value;
    worst = Math.min(worst, value);
  }
  const mean = sum / search.scenarios.length;
  // A whisker of seeded noise so that equal plans are not always broken the same way,
  // which on a symmetric map would favour one seat.
  const key =
    plan.slots.map(orderKey).join(",") +
    plan.reinforcements.map((r) => `${r.territoryId}${r.troopCount}`).join(",") +
    (plan.card ? `c:${plan.card.card}@${plan.card.territoryId}` : "");
  const jitter = ((mixSeeds(search.noise, hashString(key)) >>> 0) / 4294967296) * 0.02;
  return mean * (1 - search.settings.caution) + worst * search.settings.caution + jitter;
}

function improve(
  search: Search,
  start: Plan,
  startScore: number,
  orders: readonly TacticalOrder[],
  reinforcements: readonly Plan["reinforcements"][],
): { plan: Plan; score: number } {
  let plan = start;
  let score = startScore;
  for (let pass = 0; pass < search.settings.passes; pass += 1) {
    let improved = false;
    for (let slot = 0; slot < plan.slots.length; slot += 1) {
      const taken = new Set<string>();
      plan.slots.forEach((order, index) => {
        if (order !== null && index !== slot) taken.add(occupiedBy(order));
      });
      let best = plan;
      let bestScore = score;
      for (const candidate of [null, ...orders]) {
        if (candidate !== null && taken.has(occupiedBy(candidate))) continue;
        if (orderKey(candidate) === orderKey(plan.slots[slot] ?? null)) continue;
        const slots = plan.slots.slice();
        slots[slot] = candidate;
        const trial: Plan = { reinforcements: plan.reinforcements, slots };
        const value = judge(search, trial);
        if (value > bestScore) {
          best = trial;
          bestScore = value;
        }
      }
      if (best !== plan) {
        plan = best;
        score = bestScore;
        improved = true;
      }
    }
    let best = plan;
    let bestScore = score;
    for (const option of reinforcements) {
      const trial: Plan = { reinforcements: option, slots: plan.slots };
      const value = judge(search, trial);
      if (value > bestScore) {
        best = trial;
        bestScore = value;
      }
    }
    if (best !== plan) {
      plan = best;
      score = bestScore;
      improved = true;
    }
    if (!improved) break;
  }
  return { plan, score };
}

/**
 * When militia may march the round they arrive, a march out of a reinforced territory can
 * take them along. Try each such march with all of the new troops, then with half, and keep
 * whatever plays out better. A column too big for its crossing is illegal and scores last.
 */
function commitMilitia(search: Search, found: { plan: Plan; score: number }): { plan: Plan; score: number } {
  let { plan, score } = found;
  for (let slot = 0; slot < plan.slots.length; slot += 1) {
    const order = plan.slots[slot];
    if (!order || order.type !== "march") continue;
    const militia = plan.reinforcements.find((entry) => entry.territoryId === order.fromId)?.troopCount ?? 0;
    if (militia < 1) continue;
    for (const extra of new Set([militia, Math.ceil(militia / 2)])) {
      const slots = plan.slots.slice();
      slots[slot] = { ...order, troopCount: order.troopCount + extra };
      const trial: Plan = { reinforcements: plan.reinforcements, slots };
      const value = judge(search, trial);
      if (value > score) {
        plan = trial;
        score = value;
        break;
      }
    }
  }
  return { plan, score };
}

/**
 * How much better the round has to go before a card is worth spending on it. A full hand
 * cannot take the next card, and late in the war there is nothing left to save one for.
 */
export const AI_CARD = { minGain: 1.2, fullHandGain: 0.3, lateRound: 12, sites: 4, openings: 6 };

type March = Extract<TacticalOrder, { type: "march" }>;

/** Every way of clearing `need` empty slots, giving up as few orders as possible. */
function makeRoom(slots: readonly (TacticalOrder | null)[], need: number): (TacticalOrder | null)[][] {
  const free = slots.filter((order) => order === null).length;
  if (free >= need) return [slots.slice()];
  const filled = slots.flatMap((order, index) => (order === null ? [] : [index]));
  const short = need - free;
  const rooms: (TacticalOrder | null)[][] = [];
  if (short === 1) {
    for (const index of filled) {
      const next = slots.slice();
      next[index] = null;
      rooms.push(next);
    }
  } else if (short === 2) {
    for (let a = 0; a < filled.length; a += 1) {
      for (let b = a + 1; b < filled.length; b += 1) {
        const next = slots.slice();
        next[filled[a]!] = null;
        next[filled[b]!] = null;
        rooms.push(next);
      }
    }
  }
  return rooms;
}

/**
 * Marches that only make sense with a card behind them: over thin ice or through a
 * blockade with Guides, at works with Sappers, two steps with a Forced March, or out of
 * the snow with Winter Stores.
 */
function cardOpenings(search: Search, plan: Plan, hand: readonly CardPlay["card"][]): { card: CardPlay; march: March }[] {
  const { state, me, board } = search;
  const tiles = new Map(state.territories.map((tile) => [tile.territoryId as string, tile]));
  const weather = weatherOf(state.activeHazards);
  const placed = new Map(plan.reinforcements.map((entry) => [entry.territoryId as string, entry.troopCount]));
  const found: { card: CardPlay; march: March; weight: number }[] = [];
  const add = (card: CardPlay["card"], fromId: string, toId: string, troops: number) => {
    const dest = tiles.get(toId);
    if (!dest || dest.ownerId === me || troops < 1) return;
    found.push({
      card: { card, territoryId: fromId as TerritoryId },
      march: { type: "march", fromId: fromId as TerritoryId, toId: toId as TerritoryId, troopCount: troops },
      weight: troops - dest.troopCount + tileWorth(board, state, toId),
    });
  };
  for (const tile of state.territories) {
    if (tile.ownerId !== me) continue;
    const id = tile.territoryId as string;
    const send = tile.troopCount + (RULES.militiaMarch ? (placed.get(id) ?? 0) : 0) - ORDER_CAPS.minGarrison;
    if (send < 2) continue;
    const links = board.links.get(id) ?? [];
    const snowed = weather.sealed.has(id);
    for (const link of links) {
      const dest = tiles.get(link.to);
      if (!dest || weather.sealed.has(link.to)) continue;
      if (snowed) {
        if (hand.includes("winter_stores") && linkCapacity("", link, weather) >= send) add("winter_stores", id, link.to, send);
        continue;
      }
      const shut = linkCapacity(id, link, weather) < send;
      if (hand.includes("guides") && (shut || link.type === "river_bridge" || board.terrain.get(link.to) === "woods")) {
        add("guides", id, link.to, send);
      }
      if (
        hand.includes("sappers") &&
        !shut &&
        dest.ownerId !== null &&
        dest.ownerId !== me &&
        (board.landmark.get(link.to) === "star_fort" || dest.troopCount >= 3)
      ) {
        add("sappers", id, link.to, send);
      }
      if (hand.includes("forced_march") && dest.ownerId === me && !shut) {
        for (const onward of board.links.get(link.to) ?? []) {
          if (onward.to === id || links.some((near) => near.to === onward.to)) continue;
          if (weather.sealed.has(onward.to) || linkCapacity(link.to, onward, weather) < send) continue;
          add("forced_march", id, onward.to, send);
        }
      }
    }
  }
  const seen = new Set<string>();
  return found
    .sort((a, b) => b.weight - a.weight || (orderKey(a.march) < orderKey(b.march) ? -1 : 1))
    .filter((entry) => {
      const key = `${entry.card.card}|${orderKey(entry.march)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, AI_CARD.openings);
}

/**
 * Try every card in hand on every sensible target, with the finished plan around it, and
 * play the one that improves the round most. When a card costs an order and the plan has
 * none spare, each order in turn is given up for it. Cards that open a march the plan
 * could not otherwise make are tried together with that march.
 */
function playCard(search: Search, found: { plan: Plan; score: number }): { plan: Plan; score: number } {
  const { state, me, board } = search;
  if (!cardsOn(state)) return found;
  const hand = [...new Set(handOf(state, me))];
  if (hand.length === 0) return found;
  const plan = found.plan;
  const owner = new Map(state.territories.map((tile) => [tile.territoryId as string, tile]));
  const marches = plan.slots.filter((order): order is March => order?.type === "march");
  const attacks = marches.filter((order) => owner.get(order.toId)?.ownerId !== me);
  const weather = weatherOf(state.activeHazards);

  // Own land facing a rival, most threatened first.
  const fronts = state.territories
    .filter((tile) => tile.ownerId === me)
    .map((tile) => {
      let threat = 0;
      for (const link of board.links.get(tile.territoryId) ?? []) {
        const other = owner.get(link.to);
        if (other && other.ownerId !== null && other.ownerId !== me) threat += other.troopCount;
      }
      return { id: tile.territoryId, threat };
    })
    .filter((entry) => entry.threat > 0)
    .sort((a, b) => b.threat - a.threat || (a.id < b.id ? -1 : 1))
    .slice(0, AI_CARD.sites)
    .map((entry) => entry.id);

  const plays: CardPlay[] = [];
  for (const card of hand) {
    if (card === "spies" || card === "forced_march") continue;
    const sites =
      card === "sappers" || card === "guides"
        ? attacks.map((order) => order.fromId)
        : CARDS[card].target === "enemy_adjacent"
          ? attacks.map((order) => order.toId)
          : card === "levy"
            ? [...new Set([...plan.reinforcements.map((entry) => entry.territoryId), ...marches.map((order) => order.fromId), ...fronts])]
            : card === "winter_stores"
              ? state.territories
                  .filter((tile) => tile.ownerId === me && tile.troopCount >= 4 && weather.sealed.has(tile.territoryId))
                  .map((tile) => tile.territoryId)
              : fronts;
    for (const territoryId of new Set(sites)) plays.push({ card, territoryId });
  }

  const cost = RULES.cardCostsOrder ? 1 : 0;
  const trials: Plan[] = [];
  for (const card of plays) {
    for (const slots of makeRoom(plan.slots, cost)) {
      // The march a card rides with cannot be the order given up for it.
      if (CARDS[card.card].rides && !slots.some((order) => order?.type === "march" && order.fromId === card.territoryId)) continue;
      trials.push({ ...plan, slots, card });
    }
  }
  for (const opening of cardOpenings(search, plan, hand)) {
    const cleared = plan.slots.map((order) => (order !== null && occupiedBy(order) === opening.march.fromId ? null : order));
    for (const slots of makeRoom(cleared, 1 + cost)) {
      slots[slots.indexOf(null)] = opening.march;
      trials.push({ ...plan, slots, card: opening.card });
    }
  }

  let best = found;
  for (const trial of trials) {
    const value = judge(search, trial);
    if (value > best.score) best = { plan: trial, score: value };
  }
  // A full hand loses its oldest card to the next one dealt, so it is spent more freely
  // when cards are about to arrive; late in the war there is nothing left to save one for.
  const full = handOf(state, me).length >= CARD_NUMBERS.handCap;
  const pressed = (full && isPayoutRound(state.roundNumber)) || state.roundNumber >= AI_CARD.lateRound;
  const need = pressed ? AI_CARD.fullHandGain : AI_CARD.minGain;
  if (best.score - found.score >= need) return best;
  // Spies change nothing this round, so no trial can speak for them: they go out whenever
  // an order is going spare, or the hand is about to overflow.
  const idle = makeRoom(plan.slots, cost).length > 0 && (cost === 0 || plan.slots.includes(null));
  const home = state.territories.find((tile) => tile.ownerId === me);
  if (hand.includes("spies") && state.mutators.wildernessFog && home && (idle || pressed)) {
    const slots = idle ? plan.slots : makeRoom(plan.slots, cost).at(-1);
    if (slots) return { plan: { ...plan, slots, card: { card: "spies", territoryId: home.territoryId } }, score: found.score };
  }
  return found;
}

const PERSONALITY_LEAN: Record<AiPersonality, { caution: number; danger: number; reach: number }> = {
  cautious_entrencer: { caution: 0.15, danger: 1.25, reach: 0.85 },
  aggressive_raider: { caution: -0.1, danger: 0.8, reach: 1.3 },
  weather_opportunist: { caution: 0, danger: 1, reach: 1 },
};

function rivalOrders(
  board: Board,
  state: MatchState,
  me: PlayerId,
  model: RivalModel,
  settings: StrategistSettings,
  myGuess: TurnOrderPayload,
): TurnOrderPayload[] {
  const rivals = state.players.filter((player) => !player.isEliminated && player.playerId !== me);
  return rivals.map((rival) => {
    if (model === "counter") {
      // The rival's best answer to my most obvious move.
      const others = state.players
        .filter((player) => !player.isEliminated && player.playerId !== rival.playerId && player.playerId !== me)
        .map((player) =>
          greedyOrders({ state, map: board.map, playerId: player.playerId, personality: "aggressive_raider" }),
        );
      return search(board, state, rival.playerId, {
        settings: { ...settings, passes: 1, massedAttacks: true, starts: 1, rivals: [] },
        scenarios: [[myGuess, ...others]],
        seeds: ["aggressive_raider"],
      });
    }
    return greedyOrders({
      state,
      map: board.map,
      playerId: rival.playerId,
      personality: model === "raider" ? "aggressive_raider" : "cautious_entrencer",
    });
  });
}

function search(
  board: Board,
  state: MatchState,
  me: PlayerId,
  input: {
    readonly settings: StrategistSettings;
    readonly scenarios: readonly (readonly TurnOrderPayload[])[];
    readonly seeds: readonly AiPersonality[];
  },
): TurnOrderPayload {
  const cap = orderCapFor(state, board.map, me);
  const income = incomeOf(board, state, me);
  const context: Search = {
    board,
    state,
    me,
    settings: input.settings,
    scenarios: input.scenarios,
    noise: mixSeeds(state.hazardSeed, state.roundNumber, hashString(me)),
  };
  const orders = listOrders(board, state, me);
  const reinforcements = listReinforcements(board, state, me, income);

  const starts: Plan[] = input.seeds.map((personality) =>
    planFromPayload(greedyOrders({ state, map: board.map, playerId: me, personality }), cap),
  );
  if (input.settings.massedAttacks) {
    starts.push(...massedAttackPlans(board, state, me, cap, starts[0]!.reinforcements));
  }
  const scored = starts
    .map((plan) => ({ plan, score: judge(context, plan) }))
    .sort((a, b) => b.score - a.score);

  let best = scored[0]!;
  for (const start of scored.slice(0, Math.max(1, input.settings.starts))) {
    const improved = improve(context, start.plan, start.score, orders, reinforcements);
    const finished = RULES.militiaMarch ? commitMilitia(context, improved) : improved;
    if (finished.score > best.score) best = finished;
  }
  best = playCard(context, best);
  return toPayload(state, me, best.plan);
}

export function strategistOrders(input: StrategistInput): TurnOrderPayload {
  const board = boardFor(input.map);
  const me = input.playerId;
  if (!input.state.territories.some((tile) => tile.ownerId === me)) {
    return { playerId: me, roundNumber: input.state.roundNumber, reinforcements: [], tacticalOrders: [], mapPings: [] };
  }
  const state = believedState(input.state, input.map, me);
  const lean = PERSONALITY_LEAN[input.personality];
  const settings: StrategistSettings = {
    ...input.settings,
    caution: Math.min(1, Math.max(0, input.settings.caution + lean.caution)),
    danger: input.settings.danger * lean.danger,
    reach: input.settings.reach * lean.reach,
  };
  const myGuess = greedyOrders({ state, map: input.map, playerId: me, personality: "aggressive_raider" });
  const scenarios = settings.rivals.map((model) => rivalOrders(board, state, me, model, settings, myGuess));
  return search(board, state, me, {
    settings,
    scenarios,
    seeds: ["aggressive_raider", "cautious_entrencer", "weather_opportunist"],
  });
}
