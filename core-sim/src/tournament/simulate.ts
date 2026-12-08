import {
  bootstrapAiMatch,
  seatsFromPersonalities,
  TOURNAMENT_MUTATORS,
} from "../ai/bootstrap.js";
import { generateAiOrders } from "../ai/generate-orders.js";
import type { AiDifficulty } from "../ai/generate-orders.js";
import type { AiPersonality } from "../ai/personalities.js";
import { AI_PERSONALITIES } from "../ai/personalities.js";
import type { MapGraph, SpawnLayout } from "../map-graph.js";
import type { PlayerId } from "../ids.js";
import type { DispatchEvent } from "../dispatch-events.js";
import type { Faction, MatchState, Mutators, VictoryMode } from "../match-state.js";
import { loadAllCuratedMaps } from "../maps/catalog.js";
import { createMulberry32, mixSeeds, nextInt, pickOne } from "../prng.js";
import { resolveRound } from "../resolve-round.js";
import { validateOrders } from "../validate-orders.js";
import { controlPoints } from "../reinforcements.js";
import { territoryCounts } from "../victory.js";

export const DEFAULT_TOURNAMENT_MAX_ROUNDS = 60;
export const DEFAULT_MATCHES_PER_MAP = 50;
export const DEFAULT_TOURNAMENT_SEED = 0x57a7_2011;

export interface SimulateMatchInput {
  readonly map: MapGraph;
  readonly layout: SpawnLayout;
  readonly personalities: readonly AiPersonality[];
  readonly hazardSeed: number;
  readonly maxRounds?: number;
  readonly victoryMode?: VictoryMode;
  readonly mutators?: Mutators;
  /**
   * When the round cap hits with no formal winner (common under Long Winter),
   * award the spawn win to the unique territory/control-point leader so balance
   * telemetry still has signal. Ties remain draws.
   */
  readonly awardLeaderOnTimeout?: boolean;
  /** Skill level for each spawn slot, cycled if short. Defaults to "easy", the fastest. */
  readonly difficulties?: readonly AiDifficulty[];
  /** Army for each spawn slot, cycled if short. Defaults to the factions in their listed order. */
  readonly factions?: readonly Faction[];
  /** Extra troops on every starting territory of every seat but the first (a campaign handicap). */
  readonly rivalHeadStart?: number;
  /** Called after every round with the state it left and what happened in it. */
  readonly observe?: (state: MatchState, events: readonly DispatchEvent[]) => void;
}

export interface MatchResult {
  readonly mapId: string;
  readonly playerCount: number;
  readonly hazardSeed: number;
  /** Personality seated in each spawn slot. */
  readonly seatPersonalities: readonly AiPersonality[];
  readonly winnerSpawnSlot: number | null;
  readonly winnerPersonality: AiPersonality | null;
  readonly rounds: number;
  readonly timedOut: boolean;
}

export interface SpawnSlotStats {
  readonly slot: number;
  readonly games: number;
  readonly wins: number;
  readonly winRate: number;
  /** Deviation from equal-share equilibrium (0.5 for 2p, 0.25 for 4p). */
  readonly deltaFromEqual: number;
}

export interface PersonalityStats {
  readonly personality: AiPersonality;
  readonly games: number;
  readonly wins: number;
  readonly winRate: number;
}

export interface MapTournamentStats {
  readonly mapId: string;
  readonly playerCount: number;
  readonly matches: number;
  readonly draws: number;
  readonly drawRate: number;
  readonly avgRounds: number;
  readonly medianRounds: number;
  readonly p90Rounds: number;
  readonly equalShare: number;
  readonly maxSpawnDelta: number;
  readonly spawnWinRates: readonly SpawnSlotStats[];
  readonly personalityWinRates: readonly PersonalityStats[];
}

export interface TournamentReport {
  readonly matchesPlayed: number;
  readonly maps: readonly MapTournamentStats[];
  readonly overallSpawnNote: string;
  readonly overallPersonality: readonly PersonalityStats[];
  readonly overallAvgRounds: number;
}

export interface RunTournamentInput {
  readonly maps?: readonly MapGraph[];
  /** Matches per map×layout pairing. */
  readonly matchesPerMap?: number;
  readonly maxRounds?: number;
  readonly seed?: number;
  /** Prefer this player count when a map has multiple layouts. */
  readonly playerCount?: number;
  readonly victoryMode?: VictoryMode;
  readonly mutators?: Mutators;
  readonly awardLeaderOnTimeout?: boolean;
}

export function simulateAiMatch(input: SimulateMatchInput): MatchResult {
  const factions = input.factions;
  const seats = seatsFromPersonalities(input.personalities, input.layout.playerCount).map((seat, index) =>
    factions && factions.length > 0 ? { ...seat, faction: factions[index % factions.length]! } : seat,
  );
  const seatPersonalities = seats.map((seat) => seat.personality);
  let state = bootstrapAiMatch({
    map: input.map,
    layout: input.layout,
    seats,
    hazardSeed: input.hazardSeed,
    victoryMode: input.victoryMode,
    mutators: input.mutators,
  });
  const headStart = input.rivalHeadStart ?? 0;
  if (headStart > 0) {
    const first = seats[0]!.playerId;
    state = {
      ...state,
      territories: state.territories.map((tile) =>
        tile.ownerId !== null && tile.ownerId !== first ? { ...tile, troopCount: tile.troopCount + headStart } : tile,
      ),
    };
  }
  const maxRounds = input.maxRounds ?? DEFAULT_TOURNAMENT_MAX_ROUNDS;
  const personalityByPlayer = new Map(
    seats.map((seat) => [seat.playerId as string, seat.personality]),
  );
  const difficulties = input.difficulties ?? ["easy"];
  const difficultyByPlayer = new Map(
    seats.map((seat, index) => [seat.playerId as string, difficulties[index % difficulties.length]!]),
  );
  const spawnSlotByPlayer = new Map(
    seats.map((seat, index) => [seat.playerId as string, index]),
  );

  let roundsPlayed = 0;
  while (state.winnerId === null && roundsPlayed < maxRounds) {
    const living = state.players.filter((player) => !player.isEliminated);
    if (living.length <= 1) break;

    const orders = living.map((player) => {
      const personality = personalityByPlayer.get(player.playerId) ?? "cautious_entrencer";
      const payload = generateAiOrders({
        state,
        map: input.map,
        playerId: player.playerId,
        personality,
        difficulty: difficultyByPlayer.get(player.playerId) ?? "easy",
      });
      const validation = validateOrders(state, input.map, payload);
      if (!validation.ok) {
        throw new Error(
          `AI produced illegal orders for ${player.playerId} (${personality}): ${JSON.stringify(validation.issues)}`,
        );
      }
      return payload;
    });

    const resolved = resolveRound({ state, map: input.map, orders });
    if (!resolved.ok) {
      throw new Error(`resolveRound rejected AI orders: ${JSON.stringify(resolved.issues)}`);
    }
    state = resolved.state;
    roundsPlayed += 1;
    input.observe?.(state, resolved.events);
  }

  const timedOut = state.winnerId === null;
  let winnerId = state.winnerId;
  if (timedOut && input.awardLeaderOnTimeout !== false) {
    winnerId = leaderOnTimeout(input.map, state) ?? null;
  }
  return {
    mapId: input.map.id,
    playerCount: input.layout.playerCount,
    hazardSeed: input.hazardSeed,
    seatPersonalities,
    winnerSpawnSlot: winnerId === null ? null : (spawnSlotByPlayer.get(winnerId) ?? null),
    winnerPersonality: winnerId === null ? null : (personalityByPlayer.get(winnerId) ?? null),
    rounds: roundsPlayed,
    timedOut,
  };
}

function leaderOnTimeout(map: MapGraph, state: MatchState): PlayerId | null {
  const living = state.players.filter((player) => !player.isEliminated);
  if (living.length === 0) return null;
  const counts = territoryCounts(state.territories);
  const ranked = living
    .map((player) => ({
      playerId: player.playerId,
      territories: counts.get(player.playerId) ?? 0,
      points: controlPoints(state, map, player.playerId),
    }))
    .sort((a, b) =>
      b.territories !== a.territories
        ? b.territories - a.territories
        : b.points !== a.points
          ? b.points - a.points
          : a.playerId < b.playerId
            ? -1
            : a.playerId > b.playerId
              ? 1
              : 0,
    );
  const top = ranked[0];
  if (top === undefined) return null;
  const tied = ranked.filter(
    (entry) => entry.territories === top.territories && entry.points === top.points,
  );
  return tied.length === 1 ? top.playerId : null;
}

export interface LayoutSampleInput {
  readonly map: MapGraph;
  readonly layout: SpawnLayout;
  readonly matches: number;
  readonly seed: number;
  readonly maxRounds?: number;
  readonly victoryMode?: VictoryMode;
  readonly mutators?: Mutators;
  readonly awardLeaderOnTimeout?: boolean;
}

/** Same match schedule as the tournament, scoped to one spawn layout. */
export function sampleLayout(input: LayoutSampleInput): MapTournamentStats {
  const baseSeed = input.seed >>> 0;
  const rng = createMulberry32(baseSeed);
  const maxRounds = input.maxRounds ?? DEFAULT_TOURNAMENT_MAX_ROUNDS;
  const mutators = input.mutators ?? TOURNAMENT_MUTATORS;
  const victoryMode = input.victoryMode ?? "conquest_threshold";
  const results: MatchResult[] = [];

  for (let matchIndex = 0; matchIndex < input.matches; matchIndex += 1) {
    const hazardSeed = nextInt(rng, 0xffffffff);
    const personalities = assignPersonalities(input.layout.playerCount, matchIndex, rng);
    const rotated = rotatePersonalities(personalities, matchIndex);
    results.push(
      simulateAiMatch({
        map: input.map,
        layout: input.layout,
        personalities: rotated,
        hazardSeed: mixSeeds(hazardSeed, matchIndex, baseSeed),
        maxRounds,
        victoryMode,
        mutators,
        awardLeaderOnTimeout: input.awardLeaderOnTimeout,
      }),
    );
  }

  return summarizeMap(input.map.id, input.layout.playerCount, results);
}

export function runTournament(input: RunTournamentInput = {}): TournamentReport {
  const maps = input.maps ?? loadAllCuratedMaps();
  const matchesPerMap = input.matchesPerMap ?? DEFAULT_MATCHES_PER_MAP;
  const maxRounds = input.maxRounds ?? DEFAULT_TOURNAMENT_MAX_ROUNDS;
  const baseSeed = (input.seed ?? DEFAULT_TOURNAMENT_SEED) >>> 0;
  const rng = createMulberry32(baseSeed);
  const mutators = input.mutators ?? TOURNAMENT_MUTATORS;
  const victoryMode = input.victoryMode ?? "conquest_threshold";

  const mapStats: MapTournamentStats[] = [];
  const allResults: MatchResult[] = [];

  for (const map of maps) {
    const layout = pickLayout(map, input.playerCount, rng);
    const results: MatchResult[] = [];

    for (let matchIndex = 0; matchIndex < matchesPerMap; matchIndex += 1) {
      const hazardSeed = nextInt(rng, 0xffffffff);
      const personalities = assignPersonalities(layout.playerCount, matchIndex, rng);
      const rotated = rotatePersonalities(personalities, matchIndex);
      const result = simulateAiMatch({
        map,
        layout,
        personalities: rotated,
        hazardSeed: mixSeeds(hazardSeed, matchIndex, baseSeed),
        maxRounds,
        victoryMode,
        mutators,
        awardLeaderOnTimeout: input.awardLeaderOnTimeout,
      });
      results.push(result);
      allResults.push(result);
    }

    mapStats.push(summarizeMap(map.id, layout.playerCount, results));
  }

  return {
    matchesPlayed: allResults.length,
    maps: mapStats,
    overallSpawnNote:
      "Spawn win-rates are per map layout; compare slots within each map for balance.",
    overallPersonality: summarizePersonalities(allResults),
    overallAvgRounds:
      allResults.reduce((sum, result) => sum + result.rounds, 0) / Math.max(1, allResults.length),
  };
}

export function formatTournamentReport(report: TournamentReport): string {
  const lines: string[] = [];
  lines.push(`Winter Quarters AI-vs-AI tournament — ${report.matchesPlayed} matches`);
  lines.push(`Overall avg rounds: ${report.overallAvgRounds.toFixed(2)}`);
  lines.push(report.overallSpawnNote);
  lines.push("");

  for (const map of report.maps) {
    lines.push(
      `Map: ${map.mapId} (${map.playerCount}p, ${map.matches} matches, draw ${pct(map.drawRate)}, equal share ${pct(map.equalShare)}, max Δ ${pct(map.maxSpawnDelta)})`,
    );
    lines.push(
      `  Rounds — avg ${map.avgRounds.toFixed(2)}, median ${map.medianRounds}, p90 ${map.p90Rounds}`,
    );
    for (const slot of map.spawnWinRates) {
      const sign = slot.deltaFromEqual >= 0 ? "+" : "";
      lines.push(
        `  Spawn slot ${slot.slot}: ${pct(slot.winRate)} win rate (${slot.wins}/${slot.games}, ${sign}${pct(slot.deltaFromEqual)} vs equal)`,
      );
    }
    for (const personality of map.personalityWinRates) {
      lines.push(
        `  ${personality.personality}: ${pct(personality.winRate)} (${personality.wins}/${personality.games} seats)`,
      );
    }
    lines.push("");
  }

  lines.push("Overall personality win rates (wins / seats played):");
  for (const personality of report.overallPersonality) {
    lines.push(
      `  ${personality.personality}: ${pct(personality.winRate)} (${personality.wins}/${personality.games})`,
    );
  }
  return lines.join("\n");
}

function pickLayout(
  map: MapGraph,
  preferredPlayerCount: number | undefined,
  rng: () => number,
): SpawnLayout {
  if (map.spawnLayouts.length === 0) {
    throw new Error(`map ${map.id} has no spawn layouts`);
  }
  if (preferredPlayerCount !== undefined) {
    const exact = map.spawnLayouts.find((layout) => layout.playerCount === preferredPlayerCount);
    if (exact) return exact;
  }
  const two = map.spawnLayouts.find((layout) => layout.playerCount === 2);
  if (two) return two;
  return pickOne(rng, map.spawnLayouts);
}

function assignPersonalities(
  playerCount: number,
  matchIndex: number,
  rng: () => number,
): AiPersonality[] {
  const assigned: AiPersonality[] = [];
  for (let index = 0; index < playerCount; index += 1) {
    assigned.push(AI_PERSONALITIES[(matchIndex + index) % AI_PERSONALITIES.length]!);
  }
  if (rng() < 0.25) {
    return Array.from({ length: playerCount }, () => pickOne(rng, AI_PERSONALITIES));
  }
  return assigned;
}

function rotatePersonalities(
  personalities: readonly AiPersonality[],
  offset: number,
): AiPersonality[] {
  if (personalities.length === 0) return [];
  const shift = offset % personalities.length;
  return [...personalities.slice(shift), ...personalities.slice(0, shift)];
}

function summarizeMap(
  mapId: string,
  playerCount: number,
  results: readonly MatchResult[],
): MapTournamentStats {
  const rounds = results.map((result) => result.rounds).sort((a, b) => a - b);
  const draws = results.filter((result) => result.winnerSpawnSlot === null).length;
  const equalShare = playerCount > 0 ? 1 / playerCount : 0;
  const spawnWins = new Map<number, number>();
  for (let slot = 0; slot < playerCount; slot += 1) spawnWins.set(slot, 0);
  for (const result of results) {
    if (result.winnerSpawnSlot === null) continue;
    spawnWins.set(result.winnerSpawnSlot, (spawnWins.get(result.winnerSpawnSlot) ?? 0) + 1);
  }

  const spawnWinRates: SpawnSlotStats[] = Array.from({ length: playerCount }, (_, slot) => {
    const wins = spawnWins.get(slot) ?? 0;
    const winRate = results.length === 0 ? 0 : wins / results.length;
    return {
      slot,
      games: results.length,
      wins,
      winRate,
      deltaFromEqual: winRate - equalShare,
    };
  });
  const maxSpawnDelta = spawnWinRates.reduce(
    (max, slot) => Math.max(max, Math.abs(slot.deltaFromEqual)),
    0,
  );

  return {
    mapId,
    playerCount,
    matches: results.length,
    draws,
    drawRate: results.length === 0 ? 0 : draws / results.length,
    avgRounds: rounds.reduce((sum, value) => sum + value, 0) / Math.max(1, rounds.length),
    medianRounds: percentile(rounds, 0.5),
    p90Rounds: percentile(rounds, 0.9),
    equalShare,
    maxSpawnDelta,
    spawnWinRates,
    personalityWinRates: summarizePersonalities(results),
  };
}

function summarizePersonalities(results: readonly MatchResult[]): PersonalityStats[] {
  const games = new Map<AiPersonality, number>();
  const wins = new Map<AiPersonality, number>();
  for (const personality of AI_PERSONALITIES) {
    games.set(personality, 0);
    wins.set(personality, 0);
  }
  for (const result of results) {
    for (const personality of result.seatPersonalities) {
      games.set(personality, (games.get(personality) ?? 0) + 1);
    }
    if (result.winnerPersonality) {
      wins.set(result.winnerPersonality, (wins.get(result.winnerPersonality) ?? 0) + 1);
    }
  }
  return AI_PERSONALITIES.map((personality) => {
    const gameCount = games.get(personality) ?? 0;
    const winCount = wins.get(personality) ?? 0;
    return {
      personality,
      games: gameCount,
      wins: winCount,
      winRate: gameCount === 0 ? 0 : winCount / gameCount,
    };
  });
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index]!;
}

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}
