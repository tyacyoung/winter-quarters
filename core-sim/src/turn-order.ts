import { asPlayerId, asTerritoryId } from "./ids.js";
import type { PlayerId, TerritoryId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import { CARD_IDS, CARD_NUMBERS, type CardPlay } from "./cards.js";
import { findBorder } from "./map-graph.js";
import { ORDER_CAPS, tacticalOrderCap } from "./order-caps.js";
import {
  createCtx,
  fail,
  failure,
  isRecord,
  MAX_SAFE_COUNT,
  readArray,
  readBrandedId,
  readEnum,
  readExact,
  readInt,
  required,
  succeed,
} from "./schema.js";
import type { Ctx, ParseResult } from "./schema.js";

export const MAP_PING_KINDS = ["target", "truce", "watch"] as const;
export type MapPingKind = (typeof MAP_PING_KINDS)[number];

export const TACTICAL_ORDER_TYPES = ["march", "entrench"] as const;
export type TacticalOrderType = (typeof TACTICAL_ORDER_TYPES)[number];

export interface ReinforcementPlacement {
  readonly territoryId: TerritoryId;
  readonly troopCount: number;
}

export interface MarchOrder {
  readonly type: "march";
  readonly fromId: TerritoryId;
  readonly toId: TerritoryId;
  readonly troopCount: number;
}

export interface EntrenchOrder {
  readonly type: "entrench";
  readonly territoryId: TerritoryId;
}

export type TacticalOrder = MarchOrder | EntrenchOrder;

export interface MapPing {
  readonly kind: MapPingKind;
  readonly territoryId: TerritoryId;
}

export interface TurnOrderPayload {
  readonly playerId: PlayerId;
  readonly roundNumber: number;
  readonly reinforcements: readonly ReinforcementPlacement[];
  readonly tacticalOrders: readonly TacticalOrder[];
  readonly mapPings: readonly MapPing[];
  /** Cards played this round. Left out when none is. */
  readonly cards?: readonly CardPlay[];
}

export interface TurnOrderSchemaContext {
  readonly map: MapGraph;
  readonly playerIds: readonly PlayerId[];
  readonly holdsCommandArsenal: boolean;
  /** Orders the commander's army allows beyond the usual limit. */
  readonly extraOrders?: number;
}

const PAYLOAD_KEYS = ["playerId", "roundNumber", "reinforcements", "tacticalOrders", "mapPings", "cards"] as const;
const CARD_KEYS = ["card", "territoryId"] as const;
const REINFORCEMENT_KEYS = ["territoryId", "troopCount"] as const;
const MARCH_KEYS = ["type", "fromId", "toId", "troopCount"] as const;
const ENTRENCH_KEYS = ["type", "territoryId"] as const;
const PING_KEYS = ["kind", "territoryId"] as const;

/**
 * Payload schema. Caps, one tactical action per territory, anti-teleport,
 * and map adjacency are enforced here. Leaving a garrison behind depends on
 * current troop counts and is checked against MatchState later.
 */
export function parseTurnOrderPayload(
  input: unknown,
  context: TurnOrderSchemaContext,
): ParseResult<TurnOrderPayload> {
  const ctx = createCtx();
  const record = readExact(input, "$", ctx, PAYLOAD_KEYS);
  if (record === undefined) return failure(ctx);

  const playerId = readBrandedId(record["playerId"], "$.playerId", ctx, asPlayerId);
  if (playerId !== undefined && !context.playerIds.some((id) => id === playerId)) {
    fail(ctx, "$.playerId", "unknown player");
  }
  const roundNumber = readInt(record["roundNumber"], "$.roundNumber", ctx, { min: 1, max: MAX_SAFE_COUNT });
  const reinforcements = parseReinforcements(record["reinforcements"], ctx, context.map);
  const tacticalOrders = parseTacticalOrders(
    record["tacticalOrders"],
    ctx,
    context,
  );
  const mapPings = parsePings(record["mapPings"], ctx, context.map);
  const cards = record["cards"] === undefined ? undefined : parseCards(record["cards"], ctx, context.map);

  return succeed(ctx, () => ({
    playerId: required(playerId, "$.playerId"),
    roundNumber: required(roundNumber, "$.roundNumber"),
    reinforcements: required(reinforcements, "$.reinforcements"),
    tacticalOrders: required(tacticalOrders, "$.tacticalOrders"),
    mapPings: required(mapPings, "$.mapPings"),
    ...(cards !== undefined && cards.length > 0 ? { cards } : {}),
  }));
}

function parseCards(value: unknown, ctx: Ctx, map: MapGraph): readonly CardPlay[] | undefined {
  const items = readArray(value, "$.cards", ctx);
  if (items === undefined) return undefined;
  if (items.length > CARD_NUMBERS.playsPerRound) {
    fail(ctx, "$.cards", `at most ${CARD_NUMBERS.playsPerRound} card a round`);
  }
  const plays: CardPlay[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const path = `$.cards[${index}]`;
    const record = readExact(items[index], path, ctx, CARD_KEYS);
    if (record === undefined) continue;
    const card = readEnum(record["card"], `${path}.card`, ctx, CARD_IDS);
    const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, map);
    if (card !== undefined && territoryId !== undefined) plays.push({ card, territoryId });
  }
  return plays;
}

function parseReinforcements(
  value: unknown,
  ctx: Ctx,
  map: MapGraph,
): readonly ReinforcementPlacement[] | undefined {
  const items = readArray(value, "$.reinforcements", ctx);
  if (items === undefined) return undefined;
  if (items.length > ORDER_CAPS.reinforcementTargets) {
    fail(ctx, "$.reinforcements", `at most ${ORDER_CAPS.reinforcementTargets} reinforcement targets`);
  }
  const placements: ReinforcementPlacement[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const placement = parseReinforcement(items[index], `$.reinforcements[${index}]`, ctx, map);
    if (placement === undefined) continue;
    if (seen.has(placement.territoryId)) {
      fail(ctx, `$.reinforcements[${index}].territoryId`, "duplicate territory");
      continue;
    }
    seen.add(placement.territoryId);
    placements.push(placement);
  }
  return placements;
}

function parseReinforcement(
  value: unknown,
  path: string,
  ctx: Ctx,
  map: MapGraph,
): ReinforcementPlacement | undefined {
  const record = readExact(value, path, ctx, REINFORCEMENT_KEYS);
  if (record === undefined) return undefined;
  const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, map);
  const troopCount = readInt(record["troopCount"], `${path}.troopCount`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  if (territoryId === undefined || troopCount === undefined) return undefined;
  return { territoryId, troopCount };
}

function parseTacticalOrders(
  value: unknown,
  ctx: Ctx,
  context: TurnOrderSchemaContext,
): readonly TacticalOrder[] | undefined {
  const items = readArray(value, "$.tacticalOrders", ctx);
  if (items === undefined) return undefined;
  const cap = tacticalOrderCap(context.holdsCommandArsenal) + (context.extraOrders ?? 0);
  if (items.length > cap) {
    fail(ctx, "$.tacticalOrders", `at most ${cap} tactical orders`);
  }
  const acted = new Set<string>();
  const orders: TacticalOrder[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const order = parseTacticalOrder(items[index], `$.tacticalOrders[${index}]`, ctx, context.map);
    if (order === undefined) continue;
    const actor = order.type === "march" ? order.fromId : order.territoryId;
    if (acted.has(actor)) fail(ctx, `$.tacticalOrders[${index}]`, "territory already ordered");
    acted.add(actor);
    orders.push(order);
  }
  return orders;
}

function parseTacticalOrder(
  value: unknown,
  path: string,
  ctx: Ctx,
  map: MapGraph,
): TacticalOrder | undefined {
  if (!isRecord(value)) {
    fail(ctx, path, "expected an object");
    return undefined;
  }
  const record = value;
  const type = readEnum(record["type"], `${path}.type`, ctx, TACTICAL_ORDER_TYPES);
  if (type === "march") return parseMarch(record, path, ctx, map);
  if (type === "entrench") return parseEntrench(record, path, ctx, map);
  return undefined;
}

function parseMarch(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  map: MapGraph,
): MarchOrder | undefined {
  rejectUnknown(record, path, ctx, MARCH_KEYS);
  const fromId = readTerritory(record["fromId"], `${path}.fromId`, ctx, map);
  const toId = readTerritory(record["toId"], `${path}.toId`, ctx, map);
  const troopCount = readInt(record["troopCount"], `${path}.troopCount`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  if (fromId !== undefined && toId !== undefined && fromId === toId) {
    fail(ctx, path, "march cannot target its origin");
  }
  if (fromId !== undefined && toId !== undefined && fromId !== toId && findBorder(map, fromId, toId) === undefined) {
    fail(ctx, path, "territories are not adjacent");
  }
  if (fromId === undefined || toId === undefined || troopCount === undefined || fromId === toId) return undefined;
  return { type: "march", fromId, toId, troopCount };
}

function parseEntrench(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  map: MapGraph,
): EntrenchOrder | undefined {
  rejectUnknown(record, path, ctx, ENTRENCH_KEYS);
  const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, map);
  if (territoryId === undefined) return undefined;
  return { type: "entrench", territoryId };
}

function parsePings(value: unknown, ctx: Ctx, map: MapGraph): readonly MapPing[] | undefined {
  const items = readArray(value, "$.mapPings", ctx);
  if (items === undefined) return undefined;
  if (items.length > ORDER_CAPS.mapPings) {
    fail(ctx, "$.mapPings", `at most ${ORDER_CAPS.mapPings} map pings`);
  }
  const pings: MapPing[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const ping = parsePing(items[index], `$.mapPings[${index}]`, ctx, map);
    if (ping !== undefined) pings.push(ping);
  }
  return pings;
}

function parsePing(value: unknown, path: string, ctx: Ctx, map: MapGraph): MapPing | undefined {
  const record = readExact(value, path, ctx, PING_KEYS);
  if (record === undefined) return undefined;
  const kind = readEnum(record["kind"], `${path}.kind`, ctx, MAP_PING_KINDS);
  const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, map);
  if (kind === undefined || territoryId === undefined) return undefined;
  return { kind, territoryId };
}

function readTerritory(
  value: unknown,
  path: string,
  ctx: Ctx,
  map: MapGraph,
): TerritoryId | undefined {
  const territoryId = readBrandedId(value, path, ctx, asTerritoryId);
  if (territoryId !== undefined && !map.territories.some((territory) => territory.id === territoryId)) {
    fail(ctx, path, "unknown territory");
  }
  return territoryId;
}

function rejectUnknown(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  keys: readonly string[],
): void {
  for (const key of Object.keys(record).sort()) {
    if (!keys.includes(key)) fail(ctx, `${path}.${key}`, "unknown field");
  }
}
