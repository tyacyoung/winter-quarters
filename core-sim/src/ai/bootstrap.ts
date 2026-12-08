import { asPlayerId } from "../ids.js";
import type { PlayerId } from "../ids.js";
import type { MapGraph, SpawnLayout } from "../map-graph.js";
import type {
  Faction,
  MatchState,
  Mutators,
  PlayerStats,
  TerritoryState,
  VictoryMode,
} from "../match-state.js";
import { FACTIONS } from "../match-state.js";
import { RULES } from "../doctrine.js";
import { generateWeather } from "../weather.js";
import type { AiPersonality } from "./personalities.js";

export const STARTING_PLAYER_TROOPS = 6;
export const STARTING_NEUTRAL_TROOPS = 1;

export const DEFAULT_AI_MUTATORS: Mutators = {
  blizzards: true,
  freezingRivers: true,
  shiftingBlockades: true,
  wildernessFog: true,
  longWinter: true,
  cards: true,
};

/**
 * Balance-tournament defaults. Long Winter eventually seals most of the map and
 * forces draws; spawn win-rate sampling keeps other weather mutators on.
 */
export const TOURNAMENT_MUTATORS: Mutators = {
  blizzards: true,
  freezingRivers: true,
  shiftingBlockades: true,
  wildernessFog: false,
  longWinter: false,
};

export interface AiSeat {
  readonly playerId: PlayerId;
  readonly personality: AiPersonality;
  readonly faction?: Faction;
}

export interface BootstrapAiMatchInput {
  readonly map: MapGraph;
  readonly layout: SpawnLayout;
  readonly seats: readonly AiSeat[];
  readonly hazardSeed: number;
  readonly victoryMode?: VictoryMode;
  readonly mutators?: Mutators;
  readonly roundNumber?: number;
}

/**
 * Build a planning-phase MatchState from a curated spawn layout and AI seats.
 * Unassigned territories become neutral garrisons.
 */
export function bootstrapAiMatch(input: BootstrapAiMatchInput): MatchState {
  if (input.seats.length !== input.layout.playerCount) {
    throw new Error(
      `expected ${input.layout.playerCount} seats for spawn layout, got ${input.seats.length}`,
    );
  }
  if (input.layout.slots.length !== input.layout.playerCount) {
    throw new Error("spawn layout slot count mismatch");
  }

  const players: PlayerStats[] = input.seats.map((seat, index) => ({
    playerId: seat.playerId,
    faction: seat.faction ?? (FACTIONS[index % FACTIONS.length] as Faction),
    isEliminated: false,
    controlledBy: "bot",
    underdogCacheGranted: false,
  }));

  const claimed = new Set<string>();
  const territories: TerritoryState[] = [];
  for (let slot = 0; slot < input.layout.slots.length; slot += 1) {
    const ownerId = input.seats[slot]!.playerId;
    for (const territoryId of input.layout.slots[slot]!) {
      claimed.add(territoryId);
      territories.push({
        territoryId,
        ownerId,
        troopCount: RULES.startTroops,
        isEntrenched: false,
      });
    }
  }

  for (const node of input.map.territories) {
    if (claimed.has(node.id)) continue;
    territories.push({
      territoryId: node.id,
      ownerId: null,
      troopCount: STARTING_NEUTRAL_TROOPS,
      isEntrenched: false,
    });
  }

  territories.sort((a, b) =>
    a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
  );

  const roundNumber = input.roundNumber ?? 1;
  const mutators = input.mutators ?? DEFAULT_AI_MUTATORS;
  const weather = generateWeather({
    map: input.map,
    hazardSeed: input.hazardSeed,
    roundNumber,
    mutators,
  });

  return {
    mapId: input.map.id,
    hazardSeed: input.hazardSeed,
    roundNumber,
    phase: "planning",
    victoryMode: input.victoryMode ?? "conquest_threshold",
    mutators,
    players,
    territories,
    activeHazards: weather.activeHazards,
    forecastHazards: weather.forecastHazards,
    winnerId: null,
  };
}

/** Convenience seats p1..pN with the given personalities (cycled if short). */
export function seatsFromPersonalities(
  personalities: readonly AiPersonality[],
  playerCount: number,
): AiSeat[] {
  if (personalities.length === 0) {
    throw new Error("at least one personality required");
  }
  return Array.from({ length: playerCount }, (_, index) => ({
    playerId: asPlayerId(`p${index + 1}`),
    personality: personalities[index % personalities.length]!,
  }));
}
