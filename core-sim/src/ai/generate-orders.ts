import type { PlayerId } from "../ids.js";
import type { MapGraph } from "../map-graph.js";
import type { MatchState } from "../match-state.js";
import type { TurnOrderPayload } from "../turn-order.js";
import { cardsOn, handOf, type CardId } from "../cards.js";
import { orderCapFor, RULES } from "../doctrine.js";
import type { TerritoryId } from "../ids.js";
import { isTerritorySealed } from "../passability.js";
import { validateOrders } from "../validate-orders.js";
import { greedyOrders } from "./greedy.js";
import type { AiPersonality } from "./personalities.js";
import { strategistOrders } from "./strategist.js";
import type { StrategistSettings } from "./strategist.js";

export const AI_DIFFICULTIES = ["easy", "normal", "hard"] as const;
export type AiDifficulty = (typeof AI_DIFFICULTIES)[number];
export const DEFAULT_AI_DIFFICULTY: AiDifficulty = "normal";

export interface GenerateAiOrdersInput {
  readonly state: MatchState;
  readonly map: MapGraph;
  readonly playerId: PlayerId;
  readonly personality: AiPersonality;
  /** Defaults to "normal". */
  readonly difficulty?: AiDifficulty;
}

/**
 * Recruit takes the first good-looking order for each stack and never looks at what you
 * might do. Captain plays the round out before committing, but expects you to sit still.
 * General tests every plan against a rival who digs in, one who raids, and one who answers
 * its own best move, and guards against the worst of the three.
 */
const SETTINGS: Record<Exclude<AiDifficulty, "easy">, StrategistSettings> = {
  normal: {
    passes: 1,
    rivals: ["turtle"],
    massedAttacks: false,
    starts: 1,
    caution: 0,
    danger: 0.5,
    reach: 0.6,
  },
  hard: {
    passes: 3,
    rivals: ["raider", "turtle", "counter"],
    massedAttacks: true,
    starts: 2,
    caution: 0.35,
    danger: 1,
    reach: 0.8,
  },
};

/**
 * The Recruit plays cards the plain way: the oldest card in hand that has an obvious place
 * to go, with no weighing of whether this is the round for it.
 */
function recruitCard(input: GenerateAiOrdersInput, orders: TurnOrderPayload): TurnOrderPayload {
  const { state, map, playerId } = input;
  if (!cardsOn(state)) return orders;
  const owner = new Map(state.territories.map((tile) => [tile.territoryId as string, tile]));
  const attack = orders.tacticalOrders.find(
    (order) => order.type === "march" && owner.get(order.toId)?.ownerId !== playerId,
  );
  const march = attack?.type === "march" ? attack : undefined;
  // The territory of its own with the most rival troops next door.
  let front: TerritoryId | undefined;
  let worst = 0;
  for (const tile of state.territories) {
    if (tile.ownerId !== playerId) continue;
    let threat = 0;
    for (const edge of map.edges) {
      const other = edge.fromId === tile.territoryId ? edge.toId : edge.toId === tile.territoryId ? edge.fromId : null;
      const next = other === null ? undefined : owner.get(other);
      if (next && next.ownerId !== null && next.ownerId !== playerId) threat += next.troopCount;
    }
    if (threat > worst) {
      worst = threat;
      front = tile.territoryId;
    }
  }
  const snowed = state.territories.find(
    (tile) => tile.ownerId === playerId && tile.troopCount >= 4 && isTerritorySealed(tile.territoryId, state.activeHazards),
  )?.territoryId;
  const home = state.territories.find((tile) => tile.ownerId === playerId)?.territoryId;
  const siteFor: Record<CardId, TerritoryId | undefined> = {
    levy: march?.fromId ?? front,
    sappers: march?.fromId,
    guides: march?.fromId,
    bombardment: march?.toId,
    ambush: front,
    redoubt: front,
    rearguard: front,
    winter_stores: snowed,
    spies: state.mutators.wildernessFog ? home : undefined,
    forced_march: undefined,
  };
  const cap = orderCapFor(state, map, playerId);
  for (const card of handOf(state, playerId)) {
    const territoryId = siteFor[card];
    if (territoryId === undefined) continue;
    const keep = RULES.cardCostsOrder ? cap - 1 : cap;
    // An order is given up for the card when none is spare, but never the march it rides with.
    const tacticalOrders =
      orders.tacticalOrders.length <= keep
        ? orders.tacticalOrders
        : [...orders.tacticalOrders.filter((order) => order === march), ...orders.tacticalOrders.filter((order) => order !== march)].slice(0, keep);
    const played = { ...orders, tacticalOrders, cards: [{ card, territoryId }] };
    if (validateOrders(state, map, played).ok) return played;
  }
  return orders;
}

/** Orders for a computer commander. Deterministic for a given board, personality and level. */
export function generateAiOrders(input: GenerateAiOrdersInput): TurnOrderPayload {
  const difficulty = input.difficulty ?? DEFAULT_AI_DIFFICULTY;
  if (difficulty === "easy") {
    return recruitCard(
      input,
      greedyOrders({
        state: input.state,
        map: input.map,
        playerId: input.playerId,
        personality: input.personality,
      }),
    );
  }
  return strategistOrders({
    state: input.state,
    map: input.map,
    playerId: input.playerId,
    personality: input.personality,
    settings: SETTINGS[difficulty],
  });
}
