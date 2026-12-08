import { CARD_IDS, type CardId } from "./cards.js";
import type { Hazard } from "./hazards.js";
import { parseHazardArray } from "./hazards.js";
import { asPlayerId, asTerritoryId } from "./ids.js";
import type { PlayerId, TerritoryId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import { findBorder } from "./map-graph.js";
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

/** Resolution order. A dispatch log must be nondecreasing along this list. */
export const DISPATCH_EVENT_ORDER = [
  "EVENT_CARD",
  "EVENT_ENTRENCH",
  "EVENT_REINFORCE",
  "EVENT_BORDER_CLASH",
  "EVENT_MARCH_ARRIVE",
  "EVENT_BATTLE_RESULT",
  "EVENT_WEATHER_SHIFT",
] as const;
export type DispatchEventType = (typeof DISPATCH_EVENT_ORDER)[number];

export const CLASH_RESULTS = ["a_advances", "b_advances", "mutual_annihilation"] as const;
export type ClashResult = (typeof CLASH_RESULTS)[number];

export const BATTLE_RESULTS = ["capture", "defender_holds", "bounce"] as const;
export type BattleResultKind = (typeof BATTLE_RESULTS)[number];

export const MARCH_MOVEMENTS = ["friendly_transfer", "follow_through"] as const;
export type MarchMovement = (typeof MARCH_MOVEMENTS)[number];

export interface CasualtySide {
  readonly playerId: PlayerId;
  readonly troopsIn: number;
  readonly losses: number;
  readonly troopsOut: number;
}

export interface BattleSide {
  readonly playerId: PlayerId | null;
  readonly fromTerritoryId: TerritoryId | null;
  readonly troopsIn: number;
  readonly losses: number;
  readonly troopsOut: number;
}

export type DispatchEvent =
  | {
      /** A card turned face up as the orders are opened. Its effect shows in the events that follow. */
      readonly type: "EVENT_CARD";
      readonly playerId: PlayerId;
      readonly card: CardId;
      readonly territoryId: TerritoryId;
    }
  | { readonly type: "EVENT_ENTRENCH"; readonly playerId: PlayerId; readonly territoryId: TerritoryId }
  | {
      readonly type: "EVENT_REINFORCE";
      readonly playerId: PlayerId;
      readonly territoryId: TerritoryId;
      readonly troopCount: number;
    }
  | {
      readonly type: "EVENT_BORDER_CLASH";
      readonly territoryA: TerritoryId;
      readonly territoryB: TerritoryId;
      readonly sideA: CasualtySide;
      readonly sideB: CasualtySide;
      readonly result: ClashResult;
    }
  | {
      readonly type: "EVENT_MARCH_ARRIVE";
      readonly playerId: PlayerId;
      readonly fromId: TerritoryId;
      readonly toId: TerritoryId;
      readonly troopCount: number;
      readonly movement: MarchMovement;
    }
  | {
      readonly type: "EVENT_BATTLE_RESULT";
      readonly territoryId: TerritoryId;
      readonly sides: readonly BattleSide[];
      readonly result: BattleResultKind;
      readonly ownerId: PlayerId | null;
      readonly garrison: number;
    }
  | {
      readonly type: "EVENT_WEATHER_SHIFT";
      readonly activeHazards: readonly Hazard[];
      readonly forecastHazards: readonly Hazard[];
    };

export interface DispatchLog {
  readonly roundNumber: number;
  readonly events: readonly DispatchEvent[];
}

export interface DispatchSchemaContext {
  readonly map: MapGraph;
  readonly playerIds: readonly PlayerId[];
}

const LOG_KEYS = ["roundNumber", "events"] as const;
const ENTRENCH_KEYS = ["type", "playerId", "territoryId"] as const;
const CARD_EVENT_KEYS = ["type", "playerId", "card", "territoryId"] as const;
const REINFORCE_KEYS = ["type", "playerId", "territoryId", "troopCount"] as const;
const CLASH_KEYS = ["type", "territoryA", "territoryB", "sideA", "sideB", "result"] as const;
const CASUALTY_KEYS = ["playerId", "troopsIn", "losses", "troopsOut"] as const;
const MARCH_KEYS = ["type", "playerId", "fromId", "toId", "troopCount", "movement"] as const;
const BATTLE_KEYS = ["type", "territoryId", "sides", "result", "ownerId", "garrison"] as const;
const BATTLE_SIDE_KEYS = ["playerId", "fromTerritoryId", "troopsIn", "losses", "troopsOut"] as const;
const WEATHER_KEYS = ["type", "activeHazards", "forecastHazards"] as const;

export function parseDispatchLog(input: unknown, context: DispatchSchemaContext): ParseResult<DispatchLog> {
  const ctx = createCtx();
  const record = readExact(input, "$", ctx, LOG_KEYS);
  if (record === undefined) return failure(ctx);

  const roundNumber = readInt(record["roundNumber"], "$.roundNumber", ctx, { min: 1, max: MAX_SAFE_COUNT });
  const events = parseEvents(record["events"], ctx, context);

  return succeed(ctx, () => ({
    roundNumber: required(roundNumber, "$.roundNumber"),
    events: required(events, "$.events"),
  }));
}

function parseEvents(
  value: unknown,
  ctx: Ctx,
  context: DispatchSchemaContext,
): readonly DispatchEvent[] | undefined {
  const items = readArray(value, "$.events", ctx);
  if (items === undefined) return undefined;
  const events: DispatchEvent[] = [];
  let lastRank = -1;
  let weatherShifts = 0;
  for (let index = 0; index < items.length; index += 1) {
    const event = parseEvent(items[index], `$.events[${index}]`, ctx, context);
    if (event === undefined) continue;
    const rank = DISPATCH_EVENT_ORDER.indexOf(event.type);
    if (rank < lastRank) fail(ctx, `$.events[${index}]`, "events must follow resolution order");
    lastRank = Math.max(lastRank, rank);
    if (event.type === "EVENT_WEATHER_SHIFT") weatherShifts += 1;
    events.push(event);
  }
  if (weatherShifts > 1) fail(ctx, "$.events", "only one weather shift is allowed");
  return events;
}

function parseEvent(
  value: unknown,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  if (!isRecord(value)) {
    fail(ctx, path, "expected an object");
    return undefined;
  }
  const type = readEnum(value["type"], `${path}.type`, ctx, DISPATCH_EVENT_ORDER);
  switch (type) {
    case "EVENT_CARD": {
      rejectUnknown(value, path, ctx, CARD_EVENT_KEYS);
      const playerId = readPlayer(value["playerId"], `${path}.playerId`, ctx, context);
      const card = readEnum(value["card"], `${path}.card`, ctx, CARD_IDS);
      const territoryId = readTerritory(value["territoryId"], `${path}.territoryId`, ctx, context.map);
      if (playerId === undefined || card === undefined || territoryId === undefined) return undefined;
      return { type: "EVENT_CARD", playerId, card, territoryId };
    }
    case "EVENT_ENTRENCH":
      return parseEntrenchEvent(value, path, ctx, context);
    case "EVENT_REINFORCE":
      return parseReinforceEvent(value, path, ctx, context);
    case "EVENT_BORDER_CLASH":
      return parseClashEvent(value, path, ctx, context);
    case "EVENT_MARCH_ARRIVE":
      return parseMarchEvent(value, path, ctx, context);
    case "EVENT_BATTLE_RESULT":
      return parseBattleEvent(value, path, ctx, context);
    case "EVENT_WEATHER_SHIFT":
      return parseWeatherEvent(value, path, ctx, context);
    default:
      return undefined;
  }
}

function parseEntrenchEvent(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  rejectUnknown(record, path, ctx, ENTRENCH_KEYS);
  const playerId = readPlayer(record["playerId"], `${path}.playerId`, ctx, context);
  const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, context.map);
  if (playerId === undefined || territoryId === undefined) return undefined;
  return { type: "EVENT_ENTRENCH", playerId, territoryId };
}

function parseReinforceEvent(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  rejectUnknown(record, path, ctx, REINFORCE_KEYS);
  const playerId = readPlayer(record["playerId"], `${path}.playerId`, ctx, context);
  const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, context.map);
  const troopCount = readInt(record["troopCount"], `${path}.troopCount`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  if (playerId === undefined || territoryId === undefined || troopCount === undefined) return undefined;
  return { type: "EVENT_REINFORCE", playerId, territoryId, troopCount };
}

function parseClashEvent(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  rejectUnknown(record, path, ctx, CLASH_KEYS);
  const territoryA = readTerritory(record["territoryA"], `${path}.territoryA`, ctx, context.map);
  const territoryB = readTerritory(record["territoryB"], `${path}.territoryB`, ctx, context.map);
  const sideA = parseCasualtySide(record["sideA"], `${path}.sideA`, ctx, context);
  const sideB = parseCasualtySide(record["sideB"], `${path}.sideB`, ctx, context);
  const result = readEnum(record["result"], `${path}.result`, ctx, CLASH_RESULTS);
  if (territoryA !== undefined && territoryB !== undefined) {
    if (territoryA === territoryB || findBorder(context.map, territoryA, territoryB) === undefined) {
      fail(ctx, path, "unknown border");
    }
  }
  if (sideA !== undefined && sideB !== undefined && sideA.playerId === sideB.playerId) {
    fail(ctx, path, "clash sides must be different players");
  }
  if (result === "mutual_annihilation" && sideA !== undefined && sideB !== undefined) {
    if (sideA.troopsOut !== 0 || sideB.troopsOut !== 0) {
      fail(ctx, `${path}.result`, "a border tie wipes both marching stacks");
    }
  }
  if (result === "a_advances" && sideA !== undefined && sideB !== undefined) {
    if (sideA.troopsOut < 1 || sideB.troopsOut !== 0) {
      fail(ctx, `${path}.result`, "the advancing stack must be the only survivor");
    }
  }
  if (result === "b_advances" && sideA !== undefined && sideB !== undefined) {
    if (sideB.troopsOut < 1 || sideA.troopsOut !== 0) {
      fail(ctx, `${path}.result`, "the advancing stack must be the only survivor");
    }
  }
  if (
    territoryA === undefined ||
    territoryB === undefined ||
    sideA === undefined ||
    sideB === undefined ||
    result === undefined
  ) {
    return undefined;
  }
  return { type: "EVENT_BORDER_CLASH", territoryA, territoryB, sideA, sideB, result };
}

function parseMarchEvent(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  rejectUnknown(record, path, ctx, MARCH_KEYS);
  const playerId = readPlayer(record["playerId"], `${path}.playerId`, ctx, context);
  const fromId = readTerritory(record["fromId"], `${path}.fromId`, ctx, context.map);
  const toId = readTerritory(record["toId"], `${path}.toId`, ctx, context.map);
  const troopCount = readInt(record["troopCount"], `${path}.troopCount`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  const movement = readEnum(record["movement"], `${path}.movement`, ctx, MARCH_MOVEMENTS);
  if (fromId !== undefined && toId !== undefined && findBorder(context.map, fromId, toId) === undefined) {
    fail(ctx, path, "territories are not adjacent");
  }
  if (
    playerId === undefined ||
    fromId === undefined ||
    toId === undefined ||
    troopCount === undefined ||
    movement === undefined
  ) {
    return undefined;
  }
  return { type: "EVENT_MARCH_ARRIVE", playerId, fromId, toId, troopCount, movement };
}

function parseBattleEvent(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  rejectUnknown(record, path, ctx, BATTLE_KEYS);
  const territoryId = readTerritory(record["territoryId"], `${path}.territoryId`, ctx, context.map);
  const sides = parseBattleSides(record["sides"], `${path}.sides`, ctx, context, territoryId);
  const result = readEnum(record["result"], `${path}.result`, ctx, BATTLE_RESULTS);
  const ownerId = readNullablePlayer(record["ownerId"], `${path}.ownerId`, ctx, context);
  const garrison = readInt(record["garrison"], `${path}.garrison`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  if (sides !== undefined && result !== undefined && ownerId !== undefined && garrison !== undefined) {
    checkBattle(sides, result, ownerId, garrison, `${path}`, ctx);
  }
  if (
    territoryId === undefined ||
    sides === undefined ||
    result === undefined ||
    ownerId === undefined ||
    garrison === undefined
  ) {
    return undefined;
  }
  return { type: "EVENT_BATTLE_RESULT", territoryId, sides, result, ownerId, garrison };
}

function parseWeatherEvent(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): DispatchEvent | undefined {
  rejectUnknown(record, path, ctx, WEATHER_KEYS);
  const activeHazards = parseHazardArray(record["activeHazards"], `${path}.activeHazards`, ctx, context.map, "structural");
  const forecastHazards = parseHazardArray(
    record["forecastHazards"],
    `${path}.forecastHazards`,
    ctx,
    context.map,
    "structural",
  );
  if (!Array.isArray(record["activeHazards"]) || !Array.isArray(record["forecastHazards"])) return undefined;
  return { type: "EVENT_WEATHER_SHIFT", activeHazards, forecastHazards };
}

function parseCasualtySide(
  value: unknown,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): CasualtySide | undefined {
  const record = readExact(value, path, ctx, CASUALTY_KEYS);
  if (record === undefined) return undefined;
  const playerId = readPlayer(record["playerId"], `${path}.playerId`, ctx, context);
  const counts = readCasualties(record, path, ctx);
  if (playerId === undefined || counts === undefined) return undefined;
  return { playerId, ...counts };
}

function parseBattleSides(
  value: unknown,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
  battleTerritoryId: TerritoryId | undefined,
): readonly BattleSide[] | undefined {
  const items = readArray(value, path, ctx);
  if (items === undefined) return undefined;
  const sides: BattleSide[] = [];
  const players = new Set<string>();
  const origins = new Set<string>();
  let defenderCount = 0;
  for (let index = 0; index < items.length; index += 1) {
    const side = parseBattleSide(items[index], `${path}[${index}]`, ctx, context);
    if (side === undefined) continue;
    if (side.playerId !== null && players.has(side.playerId)) {
      fail(ctx, `${path}[${index}].playerId`, "duplicate player");
    } else if (side.playerId !== null) {
      players.add(side.playerId);
    }
    if (side.fromTerritoryId === null) {
      defenderCount += 1;
    } else {
      if (battleTerritoryId !== undefined && side.fromTerritoryId === battleTerritoryId) {
        fail(ctx, `${path}[${index}].fromTerritoryId`, "attacker origin must be another territory");
      }
      if (
        battleTerritoryId !== undefined &&
        side.fromTerritoryId !== battleTerritoryId &&
        findBorder(context.map, side.fromTerritoryId, battleTerritoryId) === undefined
      ) {
        fail(ctx, `${path}[${index}].fromTerritoryId`, "territories are not adjacent");
      }
      if (origins.has(side.fromTerritoryId)) fail(ctx, `${path}[${index}].fromTerritoryId`, "duplicate origin");
      origins.add(side.fromTerritoryId);
    }
    sides.push(side);
  }
  if (items.length === sides.length) {
    if (defenderCount !== 1) fail(ctx, path, "expected one defending side");
    if (sides.length - defenderCount < 1) fail(ctx, path, "expected at least one attacker");
  }
  return sides.length === items.length ? sides : undefined;
}

function parseBattleSide(
  value: unknown,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): BattleSide | undefined {
  const record = readExact(value, path, ctx, BATTLE_SIDE_KEYS);
  if (record === undefined) return undefined;
  const playerId = readNullablePlayer(record["playerId"], `${path}.playerId`, ctx, context);
  const fromTerritoryId = readNullableTerritory(record["fromTerritoryId"], `${path}.fromTerritoryId`, ctx, context.map);
  const counts = readCasualties(record, path, ctx);
  if (playerId === undefined || fromTerritoryId === undefined || counts === undefined) return undefined;
  if (playerId === null && fromTerritoryId !== null) {
    fail(ctx, `${path}.playerId`, "attacker must name a player");
  }
  return { playerId, fromTerritoryId, ...counts };
}

function readCasualties(
  record: Record<string, unknown>,
  path: string,
  ctx: Ctx,
): { troopsIn: number; losses: number; troopsOut: number } | undefined {
  const troopsIn = readInt(record["troopsIn"], `${path}.troopsIn`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  const losses = readInt(record["losses"], `${path}.losses`, ctx, { min: 0, max: MAX_SAFE_COUNT });
  const troopsOut = readInt(record["troopsOut"], `${path}.troopsOut`, ctx, { min: 0, max: MAX_SAFE_COUNT });
  if (troopsIn === undefined || losses === undefined || troopsOut === undefined) return undefined;
  if (losses > troopsIn) fail(ctx, `${path}.losses`, "losses exceed troops");
  else if (troopsOut !== troopsIn - losses) {
    fail(ctx, `${path}.troopsOut`, "troops out must equal troops in minus losses");
  }
  return { troopsIn, losses, troopsOut };
}

function checkBattle(
  sides: readonly BattleSide[],
  result: BattleResultKind,
  ownerId: PlayerId | null,
  garrison: number,
  path: string,
  ctx: Ctx,
): void {
  const defender = sides.find((side) => side.fromTerritoryId === null);
  const attackers = sides.filter((side) => side.fromTerritoryId !== null);
  if (defender === undefined) return;
  if (result === "capture") {
    const winner = attackers.find((side) => side.playerId !== null && side.playerId === ownerId);
    if (winner === undefined || winner.troopsOut < 1) {
      fail(ctx, `${path}.ownerId`, "capture owner must be a surviving attacker");
    } else if (garrison !== winner.troopsOut) {
      fail(ctx, `${path}.garrison`, "garrison must match the capturing stack");
    }
  }
  if (result === "defender_holds") {
    if (ownerId !== defender.playerId) fail(ctx, `${path}.ownerId`, "defender must keep the territory");
    if (garrison !== defender.troopsOut) fail(ctx, `${path}.garrison`, "garrison must match the defender");
  }
  if (result === "bounce") {
    if (garrison !== 1) fail(ctx, `${path}.garrison`, "a bounce leaves 1 garrison");
    if (ownerId !== defender.playerId) fail(ctx, `${path}.ownerId`, "a bounce keeps the previous owner");
    for (const attacker of attackers) {
      // 1 = returned home; 0 = nowhere left to bounce after the origin fell.
      if (attacker.troopsOut !== 0 && attacker.troopsOut !== 1) {
        fail(ctx, `${path}.result`, "tied attackers bounce with 1 troop");
      }
    }
  }
}

function readPlayer(
  value: unknown,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): PlayerId | undefined {
  const playerId = readBrandedId(value, path, ctx, asPlayerId);
  if (playerId !== undefined && !context.playerIds.some((id) => id === playerId)) {
    fail(ctx, path, "unknown player");
  }
  return playerId;
}

function readNullablePlayer(
  value: unknown,
  path: string,
  ctx: Ctx,
  context: DispatchSchemaContext,
): PlayerId | null | undefined {
  if (value === null) return null;
  return readPlayer(value, path, ctx, context);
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

function readNullableTerritory(
  value: unknown,
  path: string,
  ctx: Ctx,
  map: MapGraph,
): TerritoryId | null | undefined {
  if (value === null) return null;
  return readTerritory(value, path, ctx, map);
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
