import { orderCapFor } from "../doctrine.js";
import { createMulberry32, nextInt, nextIntInclusive, pickOne } from "../prng.js";
import type { Mulberry32 } from "../prng.js";
import { asPlayerId } from "../ids.js";
import type { PlayerId, TerritoryId } from "../ids.js";
import type { MapGraph } from "../map-graph.js";
import { findBorder } from "../map-graph.js";
import type {
  Faction,
  MatchState,
  Mutators,
  TerritoryState,
  VictoryMode,
} from "../match-state.js";
import { FACTIONS, VICTORY_MODES } from "../match-state.js";
import { evaluateMarchPassability } from "../passability.js";
import { playerHoldsCommandArsenal, reinforcementIncome } from "../reinforcements.js";
import { ORDER_CAPS, tacticalOrderCap } from "../order-caps.js";
import type { TacticalOrder, TurnOrderPayload } from "../turn-order.js";
import { generateWeather } from "../weather.js";
import type { DispatchEvent } from "../dispatch-events.js";
import { DISPATCH_EVENT_ORDER, parseDispatchLog } from "../dispatch-events.js";
import { UNDERDOG_SUPPLY_TROOPS } from "../victory.js";

export const FUZZ_RUNS = 5000;

export interface FuzzScenario {
  readonly seed: number;
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly orders: readonly TurnOrderPayload[];
}

export function createFuzzRng(seed: number): Mulberry32 {
  return createMulberry32(seed >>> 0);
}

export function pickSpawnLayout(map: MapGraph, rng: Mulberry32) {
  if (map.spawnLayouts.length === 0) {
    throw new Error(`map ${map.id} has no spawn layouts`);
  }
  return pickOne(rng, map.spawnLayouts);
}

export function buildFuzzMatchState(
  map: MapGraph,
  rng: Mulberry32,
): MatchState {
  const layout = pickSpawnLayout(map, rng);
  const players = Array.from({ length: layout.playerCount }, (_, index) => {
    const playerId = asPlayerId(`p${index + 1}`);
    const faction = FACTIONS[index % FACTIONS.length] as Faction;
    return {
      playerId,
      faction,
      isEliminated: false,
      controlledBy: "bot" as const,
      underdogCacheGranted: rng() < 0.1,
    };
  });

  const claimed = new Set<string>();
  const territories: TerritoryState[] = [];
  for (let slotIndex = 0; slotIndex < layout.slots.length; slotIndex += 1) {
    const playerId = players[slotIndex]!.playerId;
    for (const territoryId of layout.slots[slotIndex]!) {
      claimed.add(territoryId);
      territories.push({
        territoryId,
        ownerId: playerId,
        troopCount: nextIntInclusive(rng, 2, 14),
        isEntrenched: false,
      });
    }
  }

  // Chaotic redistribution: sometimes gift extra neutrals to a leader.
  const unclaimed = map.territories
    .map((territory) => territory.id)
    .filter((id) => !claimed.has(id));
  const lopsided = rng() < 0.25;
  const leader = players[nextInt(rng, players.length)]!.playerId;

  for (const territoryId of unclaimed) {
    let ownerId: PlayerId | null = null;
    if (lopsided && rng() < 0.7) ownerId = leader;
    else if (rng() < 0.35) ownerId = players[nextInt(rng, players.length)]!.playerId;
    territories.push({
      territoryId,
      ownerId,
      troopCount: ownerId === null ? nextIntInclusive(rng, 1, 3) : nextIntInclusive(rng, 2, 10),
      isEntrenched: false,
    });
  }

  territories.sort((a, b) =>
    a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
  );

  const roundNumber = nextIntInclusive(rng, 1, 16);
  const mutators: Mutators = {
    blizzards: rng() < 0.85,
    freezingRivers: rng() < 0.85,
    shiftingBlockades: rng() < 0.85,
    wildernessFog: rng() < 0.2,
    longWinter: rng() < 0.9,
  };
  const hazardSeed = nextInt(rng, 0xffffffff);
  const weather = generateWeather({
    map,
    hazardSeed,
    roundNumber,
    mutators,
  });
  const victoryMode = pickOne(rng, VICTORY_MODES) as VictoryMode;

  return {
    mapId: map.id,
    hazardSeed,
    roundNumber,
    phase: "planning",
    victoryMode,
    mutators,
    players,
    territories,
    activeHazards: weather.activeHazards,
    forecastHazards: weather.forecastHazards,
    winnerId: null,
  };
}

export function buildFuzzOrders(
  state: MatchState,
  map: MapGraph,
  rng: Mulberry32,
): TurnOrderPayload[] {
  return state.players
    .filter((player) => !player.isEliminated)
    .map((player) => buildPlayerOrders(state, map, player.playerId, rng));
}

function buildPlayerOrders(
  state: MatchState,
  map: MapGraph,
  playerId: PlayerId,
  rng: Mulberry32,
): TurnOrderPayload {
  const owned = state.territories.filter((territory) => territory.ownerId === playerId);
  const income = reinforcementIncome(state, map, playerId);
  const reinforcements = distributeReinforcements(owned, income, rng);

  const cap = orderCapFor(state, map, playerId);
  const tacticalBudget = nextIntInclusive(rng, 0, cap);
  const available = [...owned]
    .sort((a, b) =>
      a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
    );
  const used = new Set<string>();
  const tacticalOrders: TacticalOrder[] = [];

  for (let attempt = 0; attempt < tacticalBudget * 4 && tacticalOrders.length < tacticalBudget; attempt += 1) {
    const candidates = available.filter((territory) => !used.has(territory.territoryId));
    if (candidates.length === 0) break;
    const tile = pickOne(rng, candidates);
    const wantMarch = rng() < 0.65;
    if (!wantMarch || tile.troopCount <= ORDER_CAPS.minGarrison) {
      used.add(tile.territoryId);
      tacticalOrders.push({ type: "entrench", territoryId: tile.territoryId });
      continue;
    }

    const neighbors = map.edges
      .flatMap((edge) => {
        if (edge.fromId === tile.territoryId) return [edge.toId];
        if (edge.toId === tile.territoryId) return [edge.fromId];
        return [];
      })
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (neighbors.length === 0) {
      used.add(tile.territoryId);
      tacticalOrders.push({ type: "entrench", territoryId: tile.territoryId });
      continue;
    }

    const shuffledNeighbors = shuffleCopy(neighbors, rng);
    let marched = false;
    for (const toId of shuffledNeighbors) {
      const maxSend = tile.troopCount - ORDER_CAPS.minGarrison;
      if (maxSend < 1) break;
      // Bias toward chaotic stacks and scout-sized probes.
      const troopCount =
        rng() < 0.25
          ? Math.min(maxSend, nextIntInclusive(rng, 1, Math.min(2, maxSend)))
          : nextIntInclusive(rng, 1, maxSend);
      const pass = evaluateMarchPassability(
        map,
        state.activeHazards,
        tile.territoryId,
        toId,
        troopCount,
      );
      if (!pass.ok) continue;
      used.add(tile.territoryId);
      tacticalOrders.push({
        type: "march",
        fromId: tile.territoryId,
        toId,
        troopCount,
      });
      marched = true;
      break;
    }
    if (!marched) {
      used.add(tile.territoryId);
      tacticalOrders.push({ type: "entrench", territoryId: tile.territoryId });
    }
  }

  const mapPings =
    rng() < 0.4
      ? Array.from({ length: nextIntInclusive(rng, 0, ORDER_CAPS.mapPings) }, () => ({
          kind: pickOne(rng, ["target", "truce", "watch"] as const),
          territoryId: pickOne(rng, map.territories).id,
        }))
      : [];

  return {
    playerId,
    roundNumber: state.roundNumber,
    reinforcements,
    tacticalOrders,
    mapPings,
  };
}

function distributeReinforcements(
  owned: readonly TerritoryState[],
  income: number,
  rng: Mulberry32,
): { territoryId: TerritoryId; troopCount: number }[] {
  if (owned.length === 0 || income <= 0) return [];
  const targets = shuffleCopy(owned, rng).slice(
    0,
    nextIntInclusive(rng, 1, Math.min(ORDER_CAPS.reinforcementTargets, owned.length)),
  );
  if (targets.length === 1) {
    return [{ territoryId: targets[0]!.territoryId, troopCount: income }];
  }
  const first = nextIntInclusive(rng, 1, income - 1);
  return [
    { territoryId: targets[0]!.territoryId, troopCount: first },
    { territoryId: targets[1]!.territoryId, troopCount: income - first },
  ];
}

function shuffleCopy<T>(items: readonly T[], rng: Mulberry32): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapWith = nextInt(rng, index + 1);
    const current = copy[index] as T;
    copy[index] = copy[swapWith] as T;
    copy[swapWith] = current;
  }
  return copy;
}

export interface IntegrityFailure {
  readonly code: string;
  readonly message: string;
}

/**
 * Post-resolution integrity checks: finiteness, garrison floor, conservation bounds,
 * and schema-valid dispatch logs.
 */
export function checkResolveIntegrity(input: {
  readonly map: MapGraph;
  readonly before: MatchState;
  readonly orders: readonly TurnOrderPayload[];
  readonly after: MatchState;
  readonly events: readonly DispatchEvent[];
}): IntegrityFailure[] {
  const failures: IntegrityFailure[] = [];
  const beforeSum = sumTroops(input.before.territories);
  const afterSum = sumTroops(input.after.territories);
  const reinforced = input.events
    .filter((event) => event.type === "EVENT_REINFORCE")
    .reduce((sum, event) => sum + (event.type === "EVENT_REINFORCE" ? event.troopCount : 0), 0);

  let underdog = 0;
  for (const beforePlayer of input.before.players) {
    const afterPlayer = input.after.players.find(
      (player) => player.playerId === beforePlayer.playerId,
    );
    if (
      afterPlayer &&
      !beforePlayer.underdogCacheGranted &&
      afterPlayer.underdogCacheGranted
    ) {
      underdog += UNDERDOG_SUPPLY_TROOPS;
    }
  }

  for (const territory of input.after.territories) {
    if (!Number.isSafeInteger(territory.troopCount) || Number.isNaN(territory.troopCount)) {
      failures.push({
        code: "nan_or_unsafe",
        message: `${territory.territoryId} has unsafe troopCount ${territory.troopCount}`,
      });
    }
    if (territory.troopCount < 1) {
      failures.push({
        code: "negative_or_empty",
        message: `${territory.territoryId} has troopCount ${territory.troopCount}`,
      });
    }
    if (
      territory.ownerId !== null &&
      !input.after.players.some((player) => player.playerId === territory.ownerId)
    ) {
      failures.push({
        code: "unknown_owner",
        message: `${territory.territoryId} owned by unknown ${territory.ownerId}`,
      });
    }
  }

  if (input.after.territories.length !== input.map.territories.length) {
    failures.push({
      code: "territory_count",
      message: `expected ${input.map.territories.length} territories, got ${input.after.territories.length}`,
    });
  }

  for (const node of input.map.territories) {
    if (!input.after.territories.some((territory) => territory.territoryId === node.id)) {
      failures.push({
        code: "missing_territory",
        message: `missing territory ${node.id}`,
      });
    }
  }

  let eventLosses = 0;
  let reviveBudget = 0;
  let lastRank = -1;
  for (const event of input.events) {
    const rank = DISPATCH_EVENT_ORDER.indexOf(event.type);
    if (rank < lastRank) {
      failures.push({
        code: "event_order",
        message: `dispatch out of order at ${event.type}`,
      });
    }
    lastRank = Math.max(lastRank, rank);

    if (event.type === "EVENT_BORDER_CLASH") {
      eventLosses += event.sideA.losses + event.sideB.losses;
      assertCasualtySide(event.sideA, failures, "border.sideA");
      assertCasualtySide(event.sideB, failures, "border.sideB");
    }
    if (event.type === "EVENT_BATTLE_RESULT") {
      for (const side of event.sides) {
        assertBattleSide(side, failures, event.territoryId);
        eventLosses += side.losses;
      }
      if (event.result === "bounce" || event.result === "defender_holds") {
        // Bounce / wipe-to-garrison can revive a 1-troop tile.
        reviveBudget += 1;
      }
      if (event.garrison < 1 || !Number.isSafeInteger(event.garrison)) {
        failures.push({
          code: "battle_garrison",
          message: `battle ${event.territoryId} garrison ${event.garrison}`,
        });
      }
    }
    if (event.type === "EVENT_MARCH_ARRIVE") {
      if (event.troopCount < 1 || !Number.isSafeInteger(event.troopCount)) {
        failures.push({
          code: "march_arrive",
          message: `bad march arrive count ${event.troopCount}`,
        });
      }
      if (findBorder(input.map, event.fromId, event.toId) === undefined) {
        failures.push({
          code: "march_edge",
          message: `march arrive on missing edge ${event.fromId}->${event.toId}`,
        });
      }
    }
  }

  // Attrition removes at most 1 per sealed territory per round.
  const sealed = new Set<string>();
  for (const hazard of input.before.activeHazards) {
    if (hazard.kind === "blizzard" || hazard.kind === "long_winter") {
      for (const id of hazard.territoryIds) sealed.add(id);
    }
  }
  const attritionBudget = sealed.size;

  const created = reinforced + underdog;
  const upper = beforeSum + created + reviveBudget;
  const lower = input.after.territories.length;
  if (afterSum > upper) {
    failures.push({
      code: "conservation_upper",
      message: `troop sum ${afterSum} exceeds upper bound ${upper} (before=${beforeSum}, created=${created}, reviveBudget=${reviveBudget})`,
    });
  }
  if (afterSum < lower) {
    failures.push({
      code: "conservation_lower",
      message: `troop sum ${afterSum} below garrison floor ${lower}`,
    });
  }

  // Accounting identity allowing attrition and revives:
  // before + created - eventLosses - attrition + reviveEffects ~= after
  // We bound attrition and require eventLosses to be finite/non-negative.
  if (eventLosses < 0 || !Number.isSafeInteger(eventLosses)) {
    failures.push({
      code: "event_losses",
      message: `invalid event loss total ${eventLosses}`,
    });
  }

  // Ledger: final ≈ before + created - eventLosses - attrition + revives.
  const expectedMax = beforeSum + created + reviveBudget;
  const expectedMin = beforeSum + created - eventLosses - attritionBudget;
  if (afterSum > expectedMax) {
    failures.push({
      code: "conservation_ledger_high",
      message: `troop sum ${afterSum} above ledger max ${expectedMax}`,
    });
  }
  if (afterSum < Math.max(lower, expectedMin)) {
    failures.push({
      code: "conservation_ledger_low",
      message: `troop sum ${afterSum} below ledger min ${Math.max(lower, expectedMin)}`,
    });
  }

  const parsed = parseDispatchLog(
    { roundNumber: input.before.roundNumber, events: input.events },
    {
      map: input.map,
      playerIds: input.before.players.map((player) => player.playerId),
    },
  );
  if (!parsed.ok) {
    failures.push({
      code: "dispatch_schema",
      message: JSON.stringify(parsed.issues),
    });
  }

  // Reinforcements placed in orders must match reinforce events.
  const orderedReinforce = input.orders.reduce(
    (sum, order) =>
      sum + order.reinforcements.reduce((inner, entry) => inner + entry.troopCount, 0),
    0,
  );
  if (orderedReinforce !== reinforced) {
    failures.push({
      code: "reinforce_mismatch",
      message: `orders reinforced ${orderedReinforce} but events show ${reinforced}`,
    });
  }

  return failures;
}

function sumTroops(territories: readonly TerritoryState[]): number {
  return territories.reduce((sum, territory) => sum + territory.troopCount, 0);
}

function assertCasualtySide(
  side: { troopsIn: number; losses: number; troopsOut: number },
  failures: IntegrityFailure[],
  label: string,
): void {
  for (const [name, value] of [
    ["troopsIn", side.troopsIn],
    ["losses", side.losses],
    ["troopsOut", side.troopsOut],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      failures.push({ code: "casualty_side", message: `${label}.${name}=${value}` });
    }
  }
  if (side.losses > side.troopsIn) {
    failures.push({
      code: "casualty_side",
      message: `${label} losses exceed troopsIn`,
    });
  }
  if (side.troopsOut !== side.troopsIn - side.losses) {
    failures.push({
      code: "casualty_side",
      message: `${label} troopsOut mismatch`,
    });
  }
}

function assertBattleSide(
  side: {
    troopsIn: number;
    losses: number;
    troopsOut: number;
  },
  failures: IntegrityFailure[],
  territoryId: string,
): void {
  assertCasualtySide(side, failures, `battle:${territoryId}`);
}
