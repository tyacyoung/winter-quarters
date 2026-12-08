import type { Hazard, HazardRules } from "./hazards.js";
import { LONG_WINTER_START_ROUND, parseHazardArray } from "./hazards.js";
import { asMapId, asPlayerId, asTerritoryId } from "./ids.js";
import type { MapId, PlayerId, TerritoryId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import { CARD_IDS, type CardId } from "./cards.js";
import {
  createCtx,
  fail,
  failure,
  MAX_SAFE_COUNT,
  readArray,
  readBoolean,
  readBrandedId,
  readEnum,
  readExact,
  readInt,
  required,
  succeed,
} from "./schema.js";
import type { Ctx, ParseResult } from "./schema.js";

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const HAZARD_SEED_MAX = 0xffffffff;
export { LONG_WINTER_START_ROUND };

export const FACTIONS = [
  "continental_navy",
  "royal_crimson",
  "hessian_emerald",
  "bourbon_ivory",
  "frontier_ochre",
  "burgundy_guard",
] as const;
export type Faction = (typeof FACTIONS)[number];

export const VICTORY_MODES = [
  "landmark_dominion",
  "conquest_threshold",
  "total_elimination",
] as const;
export type VictoryMode = (typeof VICTORY_MODES)[number];

export const MATCH_PHASES = ["forecast", "planning", "resolution", "world_shift"] as const;
export type MatchPhase = (typeof MATCH_PHASES)[number];

export const CONTROLLERS = ["human", "bot"] as const;
export type Controller = (typeof CONTROLLERS)[number];

export interface Mutators {
  readonly blizzards: boolean;
  readonly freezingRivers: boolean;
  readonly shiftingBlockades: boolean;
  readonly wildernessFog: boolean;
  readonly longWinter: boolean;
  /** Cards are dealt and may be played. Absent in matches begun before cards existed. */
  readonly cards?: boolean;
}

export interface PlayerStats {
  readonly playerId: PlayerId;
  readonly faction: Faction;
  readonly isEliminated: boolean;
  readonly controlledBy: Controller;
  readonly underdogCacheGranted: boolean;
  /** Cards in hand, in the order they arrived. Everyone can see them. */
  readonly cards?: readonly CardId[];
  /** Spies were sent out last round: this round the fog hides nothing from this commander. */
  readonly spies?: boolean;
}

export interface TerritoryState {
  readonly territoryId: TerritoryId;
  readonly ownerId: PlayerId | null;
  readonly troopCount: number;
  readonly isEntrenched: boolean;
}

export interface MatchState {
  readonly mapId: MapId;
  readonly hazardSeed: number;
  readonly roundNumber: number;
  readonly phase: MatchPhase;
  readonly victoryMode: VictoryMode;
  readonly mutators: Mutators;
  readonly players: readonly PlayerStats[];
  readonly territories: readonly TerritoryState[];
  readonly activeHazards: readonly Hazard[];
  readonly forecastHazards: readonly Hazard[];
  readonly winnerId: PlayerId | null;
}

const MATCH_KEYS = [
  "mapId",
  "hazardSeed",
  "roundNumber",
  "phase",
  "victoryMode",
  "mutators",
  "players",
  "territories",
  "activeHazards",
  "forecastHazards",
  "winnerId",
] as const;
const MUTATOR_KEYS = [
  "blizzards",
  "freezingRivers",
  "shiftingBlockades",
  "wildernessFog",
  "longWinter",
  "cards",
] as const;
const PLAYER_KEYS = [
  "playerId",
  "faction",
  "isEliminated",
  "controlledBy",
  "underdogCacheGranted",
  "cards",
  "spies",
] as const;
const TERRITORY_KEYS = ["territoryId", "ownerId", "troopCount", "isEntrenched"] as const;

export function parseMatchState(input: unknown, map: MapGraph): ParseResult<MatchState> {
  const ctx = createCtx();
  const record = readExact(input, "$", ctx, MATCH_KEYS);
  if (record === undefined) return failure(ctx);

  const mapId = readBrandedId(record["mapId"], "$.mapId", ctx, asMapId);
  if (mapId !== undefined && mapId !== map.id) fail(ctx, "$.mapId", "map id does not match the graph");
  const hazardSeed = readInt(record["hazardSeed"], "$.hazardSeed", ctx, { min: 0, max: HAZARD_SEED_MAX });
  const roundNumber = readInt(record["roundNumber"], "$.roundNumber", ctx, { min: 1, max: MAX_SAFE_COUNT });
  const phase = readEnum(record["phase"], "$.phase", ctx, MATCH_PHASES);
  const victoryMode = readEnum(record["victoryMode"], "$.victoryMode", ctx, VICTORY_MODES);
  const mutators = parseMutators(record["mutators"], ctx);
  const players = parsePlayers(record["players"], ctx);
  const playerIds = (players ?? []).map((player) => player.playerId);
  const territories = parseTerritoryStates(record["territories"], ctx, map, playerIds);
  const activeHazards = parseHazardArray(
    record["activeHazards"],
    "$.activeHazards",
    ctx,
    map,
    hazardRules(mutators, roundNumber, false),
  );
  const forecastHazards = parseHazardArray(
    record["forecastHazards"],
    "$.forecastHazards",
    ctx,
    map,
    hazardRules(mutators, roundNumber, true),
  );
  const winnerId = parseWinner(record["winnerId"], ctx, playerIds);

  return succeed(ctx, () => ({
    mapId: required(mapId, "$.mapId"),
    hazardSeed: required(hazardSeed, "$.hazardSeed"),
    roundNumber: required(roundNumber, "$.roundNumber"),
    phase: required(phase, "$.phase"),
    victoryMode: required(victoryMode, "$.victoryMode"),
    mutators: required(mutators, "$.mutators"),
    players: required(players, "$.players"),
    territories: required(territories, "$.territories"),
    activeHazards,
    forecastHazards,
    winnerId: required(winnerId, "$.winnerId"),
  }));
}

function hazardRules(
  mutators: Mutators | undefined,
  roundNumber: number | undefined,
  forecast: boolean,
): HazardRules | "structural" {
  if (mutators === undefined || roundNumber === undefined) return "structural";
  return {
    blizzards: mutators.blizzards,
    freezingRivers: mutators.freezingRivers,
    shiftingBlockades: mutators.shiftingBlockades,
    longWinter: mutators.longWinter,
    appliesOnRound: forecast ? roundNumber + 1 : roundNumber,
  };
}

function parseMutators(value: unknown, ctx: Ctx): Mutators | undefined {
  const record = readExact(value, "$.mutators", ctx, MUTATOR_KEYS);
  if (record === undefined) return undefined;
  const blizzards = readBoolean(record["blizzards"], "$.mutators.blizzards", ctx);
  const freezingRivers = readBoolean(record["freezingRivers"], "$.mutators.freezingRivers", ctx);
  const shiftingBlockades = readBoolean(record["shiftingBlockades"], "$.mutators.shiftingBlockades", ctx);
  const wildernessFog = readBoolean(record["wildernessFog"], "$.mutators.wildernessFog", ctx);
  const longWinter = readBoolean(record["longWinter"], "$.mutators.longWinter", ctx);
  if (
    blizzards === undefined ||
    freezingRivers === undefined ||
    shiftingBlockades === undefined ||
    wildernessFog === undefined ||
    longWinter === undefined
  ) {
    return undefined;
  }
  const cards = record["cards"] === undefined ? undefined : readBoolean(record["cards"], "$.mutators.cards", ctx);
  return { blizzards, freezingRivers, shiftingBlockades, wildernessFog, longWinter, ...(cards === undefined ? {} : { cards }) };
}

function parsePlayers(value: unknown, ctx: Ctx): readonly PlayerStats[] | undefined {
  const items = readArray(value, "$.players", ctx);
  if (items === undefined) return undefined;
  if (items.length < MIN_PLAYERS || items.length > MAX_PLAYERS) {
    fail(ctx, "$.players", `expected ${MIN_PLAYERS} to ${MAX_PLAYERS} players`);
  }
  const players: PlayerStats[] = [];
  const ids = new Set<string>();
  const factions = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const player = parsePlayer(items[index], `$.players[${index}]`, ctx);
    if (player === undefined) continue;
    if (ids.has(player.playerId)) fail(ctx, `$.players[${index}].playerId`, "duplicate id");
    if (factions.has(player.faction)) fail(ctx, `$.players[${index}].faction`, "duplicate faction");
    ids.add(player.playerId);
    factions.add(player.faction);
    players.push(player);
  }
  return players;
}

function parsePlayer(value: unknown, path: string, ctx: Ctx): PlayerStats | undefined {
  const record = readExact(value, path, ctx, PLAYER_KEYS);
  if (record === undefined) return undefined;
  const playerId = readBrandedId(record["playerId"], `${path}.playerId`, ctx, asPlayerId);
  const faction = readEnum(record["faction"], `${path}.faction`, ctx, FACTIONS);
  const isEliminated = readBoolean(record["isEliminated"], `${path}.isEliminated`, ctx);
  const controlledBy = readEnum(record["controlledBy"], `${path}.controlledBy`, ctx, CONTROLLERS);
  const underdogCacheGranted = readBoolean(record["underdogCacheGranted"], `${path}.underdogCacheGranted`, ctx);
  if (
    playerId === undefined ||
    faction === undefined ||
    isEliminated === undefined ||
    controlledBy === undefined ||
    underdogCacheGranted === undefined
  ) {
    return undefined;
  }
  let cards: CardId[] | undefined;
  if (record["cards"] !== undefined) {
    const items = readArray(record["cards"], `${path}.cards`, ctx);
    cards = [];
    for (let index = 0; index < (items?.length ?? 0); index += 1) {
      const card = readEnum(items![index], `${path}.cards[${index}]`, ctx, CARD_IDS);
      if (card !== undefined) cards.push(card);
    }
  }
  const spies = record["spies"] === undefined ? undefined : readBoolean(record["spies"], `${path}.spies`, ctx);
  return {
    playerId,
    faction,
    isEliminated,
    controlledBy,
    underdogCacheGranted,
    ...(cards === undefined ? {} : { cards }),
    ...(spies === true ? { spies } : {}),
  };
}

function parseTerritoryStates(
  value: unknown,
  ctx: Ctx,
  map: MapGraph,
  playerIds: readonly PlayerId[],
): readonly TerritoryState[] | undefined {
  const items = readArray(value, "$.territories", ctx);
  if (items === undefined) return undefined;
  const known = new Set(map.territories.map((territory) => territory.id as string));
  const territories: TerritoryState[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < items.length; index += 1) {
    const territory = parseTerritoryState(items[index], `$.territories[${index}]`, ctx, playerIds);
    if (territory === undefined) continue;
    if (!known.has(territory.territoryId)) {
      fail(ctx, `$.territories[${index}].territoryId`, "unknown territory");
    }
    if (seen.has(territory.territoryId)) {
      fail(ctx, `$.territories[${index}].territoryId`, "duplicate territory");
      continue;
    }
    seen.add(territory.territoryId);
    territories.push(territory);
  }
  if (items.length === territories.length) {
    for (const node of map.territories) {
      if (!seen.has(node.id)) fail(ctx, "$.territories", `missing territory ${node.id}`);
    }
  }
  return territories;
}

function parseTerritoryState(
  value: unknown,
  path: string,
  ctx: Ctx,
  playerIds: readonly PlayerId[],
): TerritoryState | undefined {
  const record = readExact(value, path, ctx, TERRITORY_KEYS);
  if (record === undefined) return undefined;
  const territoryId = readBrandedId(record["territoryId"], `${path}.territoryId`, ctx, asTerritoryId);
  const ownerId = readNullablePlayer(record["ownerId"], `${path}.ownerId`, ctx, playerIds);
  const troopCount = readInt(record["troopCount"], `${path}.troopCount`, ctx, { min: 1, max: MAX_SAFE_COUNT });
  const isEntrenched = readBoolean(record["isEntrenched"], `${path}.isEntrenched`, ctx);
  if (territoryId === undefined || ownerId === undefined || troopCount === undefined || isEntrenched === undefined) {
    return undefined;
  }
  return { territoryId, ownerId, troopCount, isEntrenched };
}

function readNullablePlayer(
  value: unknown,
  path: string,
  ctx: Ctx,
  playerIds: readonly PlayerId[],
): PlayerId | null | undefined {
  if (value === null) return null;
  const playerId = readBrandedId(value, path, ctx, asPlayerId);
  if (playerId !== undefined && !playerIds.some((id) => id === playerId)) {
    fail(ctx, path, "unknown player");
  }
  return playerId;
}

function parseWinner(value: unknown, ctx: Ctx, playerIds: readonly PlayerId[]): PlayerId | null | undefined {
  return readNullablePlayer(value, "$.winnerId", ctx, playerIds);
}
