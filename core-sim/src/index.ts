export { ORDER_CAPS, tacticalOrderCap } from "./order-caps.js";
export type { OrderCaps } from "./order-caps.js";

export type { ParseResult, SchemaIssue } from "./schema.js";

export type { MapId, PlayerId, RegionId, TerritoryId } from "./ids.js";

export {
  BORDER_TYPES,
  LANDMARK_TYPES,
  MAX_SPAWN_PLAYER_COUNT,
  MIN_SPAWN_PLAYER_COUNT,
  REGION_BONUS_MAX,
  REGION_BONUS_MIN,
  TERRAIN_TYPES,
  findBorder,
  isMapConnected,
  parseMapGraph,
  spawnSlotsAreSeparated,
} from "./map-graph.js";
export type {
  BorderEdge,
  BorderType,
  LandmarkType,
  MapGraph,
  Region,
  SpawnLayout,
  TerrainType,
  TerritoryNode,
  Vec2,
} from "./map-graph.js";

export { CURATED_MAP_IDS, getRawCuratedMap, loadAllCuratedMaps, loadCuratedMap } from "./maps/catalog.js";
export type { CuratedMapId } from "./maps/catalog.js";
export { LEGACY_MAP_IDS, getRawLegacyMap, loadLegacyMap } from "./maps/legacy.js";
export type { LegacyMapId } from "./maps/legacy.js";
export { validateCuratedMap } from "./maps/validate-curated.js";
export type { CuratedMapIssue } from "./maps/validate-curated.js";

export {
  BLIZZARD_MAX_TERRITORIES,
  BLIZZARD_MIN_TERRITORIES,
  HAZARD_KINDS,
  LONG_WINTER_END_ROUND,
  LONG_WINTER_START_ROUND,
} from "./hazards.js";
export type { EdgeRef, Hazard, HazardKind, HazardRules } from "./hazards.js";

export {
  createMulberry32,
  hashString,
  mixSeeds,
  nextInt,
  nextIntInclusive,
  pickOne,
} from "./prng.js";
export type { Mulberry32 } from "./prng.js";

export {
  BLIZZARD_DRIFT_ROUNDS,
  DEEP_FREEZE_CYCLE_MAX,
  DEEP_FREEZE_CYCLE_MIN,
  SEA_BLOCKADE_ROTATE_ROUNDS,
  generateWeather,
} from "./weather.js";
export type { WeatherInput, WeatherState } from "./weather.js";

export {
  CONTROLLERS,
  FACTIONS,
  HAZARD_SEED_MAX,
  MATCH_PHASES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  VICTORY_MODES,
  parseMatchState,
} from "./match-state.js";
export type {
  Controller,
  Faction,
  MatchPhase,
  MatchState,
  Mutators,
  PlayerStats,
  TerritoryState,
  VictoryMode,
} from "./match-state.js";

export { MAP_PING_KINDS, TACTICAL_ORDER_TYPES, parseTurnOrderPayload } from "./turn-order.js";
export type {
  EntrenchOrder,
  MapPing,
  MapPingKind,
  MarchOrder,
  ReinforcementPlacement,
  TacticalOrder,
  TacticalOrderType,
  TurnOrderPayload,
  TurnOrderSchemaContext,
} from "./turn-order.js";

export {
  BATTLE_RESULTS,
  CLASH_RESULTS,
  DISPATCH_EVENT_ORDER,
  MARCH_MOVEMENTS,
  parseDispatchLog,
} from "./dispatch-events.js";
export type {
  BattleResultKind,
  BattleSide,
  CasualtySide,
  ClashResult,
  DispatchEvent,
  DispatchEventType,
  DispatchLog,
  DispatchSchemaContext,
  MarchMovement,
} from "./dispatch-events.js";

export {
  ENTRENCH_BONUS_FLOOR,
  ENTRENCH_BONUS_RATE,
  RIVER_CROSSING_PENALTY,
  STAR_FORT_BONUS_RATE,
  WOODS_AMBUSH_LOSS,
  WOODS_AMBUSH_THRESHOLD,
  OVERWHELMING_RATIO,
  applyWoodsAttrition,
  assaultLosses,
  attackerPower,
  defenderPower,
  isOverwhelming,
  previewCasualties,
  resolveBorderClash,
  resolveMultiWayCombat,
  resolveTwoWayCombat,
  roundNearest,
} from "./combat.js";
export type {
  CasualtyPreview,
  CombatSideInput,
  CombatSideResult,
  MultiWaySideInput,
  PreviewOutcome,
} from "./combat.js";

export {
  SCOUT_MARCH_MAX,
  evaluateMarchPassability,
  evaluateCardMarch,
  isDeepFreezeActive,
  isEdgeBlockaded,
  isFrozenRiverOpen,
  isTerritorySealed,
} from "./passability.js";
export type { MarchLicence, MarchPassability } from "./passability.js";

export {
  BASE_REINFORCEMENT_MINIMUM,
  HARBOR_REINFORCEMENT_BONUS,
  TERRITORIES_PER_REINFORCEMENT,
  controlPoints,
  countLandmarks,
  playerHoldsCommandArsenal,
  reinforcementIncome,
} from "./reinforcements.js";

export { validateAllOrders, validateOrders } from "./validate-orders.js";
export type { OrderValidationResult } from "./validate-orders.js";

export {
  CONQUEST_THRESHOLD_RATIO,
  LANDMARK_DOMINION_DEADLINE_ROUND,
  LANDMARK_DOMINION_EARLIEST_ROUND,
  LANDMARK_DOMINION_THRESHOLD,
  landmarkDominionThreshold,
  UNDERDOG_LEADER_TERRITORIES,
  UNDERDOG_SUPPLY_TROOPS,
  UNDERDOG_TERRITORY_MAX,
  applyUnderdogSupply,
  evaluateEndOfRound,
  evaluateVictory,
  evaluateWinterArmistice,
  markEliminations,
  territoryCounts,
} from "./victory.js";
export type { VictoryEvaluation } from "./victory.js";

export { previewMarchAttack, resolveRound } from "./resolve-round.js";
export type { ResolutionInput, ResolutionResult } from "./resolve-round.js";

export {
  AI_PERSONALITIES,
  PERSONALITY_WEIGHTS,
  STARTING_NEUTRAL_TROOPS,
  STARTING_PLAYER_TROOPS,
  DEFAULT_AI_MUTATORS,
  TOURNAMENT_MUTATORS,
  bootstrapAiMatch,
  AI_DIFFICULTIES,
  DEFAULT_AI_DIFFICULTY,
  generateAiOrders,
  seatsFromPersonalities,
} from "./ai/index.js";
export type {
  AiDifficulty,
  AiPersonality,
  AiSeat,
  BootstrapAiMatchInput,
  GenerateAiOrdersInput,
  PersonalityWeights,
} from "./ai/index.js";

export {
  DEFAULT_MATCHES_PER_MAP,
  DEFAULT_TOURNAMENT_MAX_ROUNDS,
  DEFAULT_TOURNAMENT_SEED,
  formatTournamentReport,
  runTournament,
  simulateAiMatch,
} from "./tournament/simulate.js";
export type {
  MapTournamentStats,
  MatchResult,
  PersonalityStats,
  RunTournamentInput,
  SimulateMatchInput,
  SpawnSlotStats,
  TournamentReport,
} from "./tournament/simulate.js";

export {
  FOG_LOW_MAX,
  FOG_MED_MAX,
  fogBand,
  fogBandsFor,
  visibleTerritories,
} from "./visibility.js";
export type { FogBand, VisibleTerritory } from "./visibility.js";

export { emptyRecap, recordRound, turningPoint } from "./recap.js";
export type { MatchRecap, RecapBattle, RecapBattleSide, RecapPlayer, TurningPoint } from "./recap.js";

export { EMOTES, isEmote } from "./emotes.js";
export type { Emote } from "./emotes.js";

export { DOCTRINES, PLAIN_DOCTRINE, RULES, doctrineOf, doctrineOfFaction, doctrineText, orderCapFor } from "./doctrine.js";
export type { Doctrine } from "./doctrine.js";
export {
  CARD_IDS,
  CARD_NUMBERS,
  CARD_SOURCES,
  CARDS,
  LANDMARK_CARDS,
  cardDraws,
  cardsOn,
  handOf,
  isPayoutRound,
  supplyCard,
  deckOf,
  licenceFor,
  upcomingCard,
} from "./cards.js";
export type { CardDraw, CardId, CardPlay, CardRule, CardSource, CardTarget } from "./cards.js";
