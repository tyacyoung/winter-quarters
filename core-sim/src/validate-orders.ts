import type { MapGraph } from "./map-graph.js";
import type { MatchState } from "./match-state.js";
import { ORDER_CAPS, tacticalOrderCap } from "./order-caps.js";
import { evaluateCardMarch } from "./passability.js";
import { orderCapFor, RULES } from "./doctrine.js";
import { CARD_NUMBERS, CARDS, cardsOn, licenceFor } from "./cards.js";
import { playerHoldsCommandArsenal, reinforcementIncome } from "./reinforcements.js";
import type { SchemaIssue } from "./schema.js";
import type { TurnOrderPayload } from "./turn-order.js";

export interface OrderValidationResult {
  readonly ok: boolean;
  readonly issues: readonly SchemaIssue[];
}

/**
 * Full order validation against live match state.
 * Rejects illegal orders — never clamps and continues.
 */
export function validateOrders(
  state: MatchState,
  map: MapGraph,
  orders: TurnOrderPayload,
): OrderValidationResult {
  const issues: SchemaIssue[] = [];

  if (state.mapId !== map.id) {
    issues.push({ path: "$", message: "map id does not match match state" });
  }
  if (orders.roundNumber !== state.roundNumber) {
    issues.push({ path: "$.roundNumber", message: "round number does not match match state" });
  }
  if (state.phase !== "planning" && state.phase !== "forecast") {
    issues.push({ path: "$", message: "orders are only accepted during planning" });
  }
  if (state.winnerId !== null) {
    issues.push({ path: "$", message: "match is already over" });
  }

  const player = state.players.find((entry) => entry.playerId === orders.playerId);
  if (player === undefined) {
    issues.push({ path: "$.playerId", message: "unknown player" });
    return { ok: false, issues };
  }
  if (player.isEliminated) {
    issues.push({ path: "$.playerId", message: "eliminated players cannot submit orders" });
  }

  const tacticalCap = orderCapFor(state, map, orders.playerId);
  if (orders.reinforcements.length > ORDER_CAPS.reinforcementTargets) {
    issues.push({
      path: "$.reinforcements",
      message: `at most ${ORDER_CAPS.reinforcementTargets} reinforcement targets`,
    });
  }
  const plays = orders.cards ?? [];
  const spent = orders.tacticalOrders.length + (RULES.cardCostsOrder ? plays.length : 0);
  if (orders.tacticalOrders.length > tacticalCap) {
    issues.push({
      path: "$.tacticalOrders",
      message: `at most ${tacticalCap} tactical orders`,
    });
  } else if (spent > tacticalCap) {
    issues.push({ path: "$.cards", message: `a card uses one of your ${tacticalCap} orders` });
  }
  if (plays.length > 0 && !cardsOn(state)) {
    issues.push({ path: "$.cards", message: "this match is played without cards" });
  }
  if (plays.length > CARD_NUMBERS.playsPerRound) {
    issues.push({ path: "$.cards", message: `at most ${CARD_NUMBERS.playsPerRound} card a round` });
  }
  const hand = [...(player.cards ?? [])];
  for (let index = 0; index < plays.length; index += 1) {
    const play = plays[index]!;
    const path = `$.cards[${index}]`;
    const held = hand.indexOf(play.card);
    if (held < 0) {
      issues.push({ path, message: `you do not hold ${CARDS[play.card].name}` });
      continue;
    }
    hand.splice(held, 1);
    const tile = state.territories.find((territory) => territory.territoryId === play.territoryId);
    if (tile === undefined) {
      issues.push({ path: `${path}.territoryId`, message: "unknown territory" });
      continue;
    }
    const target = CARDS[play.card].target;
    if (target === "own" && tile.ownerId !== orders.playerId) {
      issues.push({ path, message: `${CARDS[play.card].name} is played on a territory you hold` });
    } else if (target === "enemy_adjacent") {
      const reachable = map.edges.some((edge) => {
        const other = edge.fromId === play.territoryId ? edge.toId : edge.toId === play.territoryId ? edge.fromId : null;
        return other !== null && state.territories.find((t) => t.territoryId === other)?.ownerId === orders.playerId;
      });
      if (tile.ownerId === orders.playerId || !reachable) {
        issues.push({ path, message: `${CARDS[play.card].name} hits a territory next to one of yours` });
      }
    }
  }
  if (orders.mapPings.length > ORDER_CAPS.mapPings) {
    issues.push({
      path: "$.mapPings",
      message: `at most ${ORDER_CAPS.mapPings} map pings`,
    });
  }

  const income = reinforcementIncome(state, map, orders.playerId);
  const placed = orders.reinforcements.reduce((sum, entry) => sum + entry.troopCount, 0);
  if (placed !== income) {
    issues.push({
      path: "$.reinforcements",
      message: `must place exactly ${income} reinforcement troops`,
    });
  }

  const reinforced = new Map<string, number>();
  for (let index = 0; index < orders.reinforcements.length; index += 1) {
    const placement = orders.reinforcements[index]!;
    const path = `$.reinforcements[${index}]`;
    if (reinforced.has(placement.territoryId)) {
      issues.push({ path: `${path}.territoryId`, message: "duplicate territory" });
    }
    reinforced.set(placement.territoryId, Math.max(0, placement.troopCount));
    const tile = state.territories.find(
      (territory) => territory.territoryId === placement.territoryId,
    );
    if (tile === undefined) {
      issues.push({ path: `${path}.territoryId`, message: "unknown territory" });
      continue;
    }
    if (tile.ownerId !== orders.playerId) {
      issues.push({ path: `${path}.territoryId`, message: "can only reinforce owned territories" });
    }
    if (placement.troopCount < 1) {
      issues.push({ path: `${path}.troopCount`, message: "expected at least 1 troop" });
    }
  }

  const acted = new Set<string>();
  for (let index = 0; index < orders.tacticalOrders.length; index += 1) {
    const order = orders.tacticalOrders[index]!;
    const path = `$.tacticalOrders[${index}]`;
    if (order.type === "entrench") {
      if (acted.has(order.territoryId)) {
        issues.push({ path, message: "territory already ordered" });
      }
      acted.add(order.territoryId);
      const tile = state.territories.find(
        (territory) => territory.territoryId === order.territoryId,
      );
      if (tile === undefined) {
        issues.push({ path: `${path}.territoryId`, message: "unknown territory" });
        continue;
      }
      if (tile.ownerId !== orders.playerId) {
        issues.push({ path: `${path}.territoryId`, message: "can only entrench owned territories" });
      }
      continue;
    }

    if (acted.has(order.fromId)) {
      issues.push({ path, message: "territory already ordered" });
    }
    acted.add(order.fromId);

    const fromTile = state.territories.find(
      (territory) => territory.territoryId === order.fromId,
    );
    if (fromTile === undefined) {
      issues.push({ path: `${path}.fromId`, message: "unknown territory" });
      continue;
    }
    if (fromTile.ownerId !== orders.playerId) {
      issues.push({ path: `${path}.fromId`, message: "can only march from owned territories" });
    }
    if (order.troopCount < 1) {
      issues.push({ path: `${path}.troopCount`, message: "expected at least 1 troop" });
    }
    // Checked against the garrison before this round's militia arrive: new militia
    // stay put, but the troops already there may still march.
    const levied = plays.some((play) => play.card === "levy" && play.territoryId === order.fromId) ? CARD_NUMBERS.levyTroops : 0;
    const standing = fromTile.troopCount + (RULES.militiaMarch ? (reinforced.get(order.fromId) ?? 0) + levied : 0);
    if (standing - order.troopCount < ORDER_CAPS.minGarrison) {
      issues.push({
        path: `${path}.troopCount`,
        message: `must leave at least ${ORDER_CAPS.minGarrison} garrison troop`,
      });
    }

    const pass = evaluateCardMarch(
      map,
      state.activeHazards,
      order.fromId,
      order.toId,
      order.troopCount,
      licenceFor(plays, order.fromId),
      (id) => state.territories.find((territory) => territory.territoryId === id)?.ownerId === orders.playerId,
    );
    if (!pass.ok) {
      issues.push({ path, message: pass.reason ?? "illegal march" });
    }
  }

  for (let index = 0; index < orders.mapPings.length; index += 1) {
    const ping = orders.mapPings[index]!;
    if (!map.territories.some((territory) => territory.id === ping.territoryId)) {
      issues.push({
        path: `$.mapPings[${index}].territoryId`,
        message: "unknown territory",
      });
    }
  }

  return { ok: issues.length === 0, issues };
}

export function validateAllOrders(
  state: MatchState,
  map: MapGraph,
  orders: readonly TurnOrderPayload[],
): OrderValidationResult {
  const issues: SchemaIssue[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < orders.length; index += 1) {
    const payload = orders[index]!;
    if (seen.has(payload.playerId)) {
      issues.push({ path: `$[${index}].playerId`, message: "duplicate player orders" });
    }
    seen.add(payload.playerId);
    const result = validateOrders(state, map, payload);
    for (const issue of result.issues) {
      issues.push({ path: `$[${index}]${issue.path.slice(1)}`, message: issue.message });
    }
  }

  for (const player of state.players) {
    if (player.isEliminated) continue;
    if (!seen.has(player.playerId)) {
      issues.push({
        path: "$",
        message: `missing orders for player ${player.playerId}`,
      });
    }
  }

  return { ok: issues.length === 0, issues };
}
