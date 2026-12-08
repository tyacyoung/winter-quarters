import { LONG_WINTER_END_ROUND } from "./hazards.js";
import type { PlayerId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import type { MatchState, PlayerStats, TerritoryState } from "./match-state.js";
import { controlPoints, countLandmarks } from "./reinforcements.js";

export const LANDMARK_DOMINION_THRESHOLD = 3;

/**
 * Landmarks a commander must hold to win by Landmark Dominion: more than half of those on
 * the map, and never fewer than three. A board dotted with landmarks asks for more of them.
 */
export function landmarkDominionThreshold(map: MapGraph): number {
  const total = map.territories.filter((territory) => territory.landmark !== "none").length;
  return Math.max(LANDMARK_DOMINION_THRESHOLD, Math.floor(total / 2) + 1);
}
/**
 * Dominion cannot be claimed before the end of this round. Without a floor, a commander who
 * starts beside a cluster of lightly held landmarks can end the war in round 1, before any
 * rival has had a turn to answer (Sound & Archipelago with four players did exactly that).
 */
export const LANDMARK_DOMINION_EARLIEST_ROUND = 4;
export const LANDMARK_DOMINION_DEADLINE_ROUND = 14;
export const CONQUEST_THRESHOLD_RATIO = 0.65;
export const UNDERDOG_TERRITORY_MAX = 2;
export const UNDERDOG_LEADER_TERRITORIES = 10;
export const UNDERDOG_SUPPLY_TROOPS = 3;

export interface VictoryEvaluation {
  readonly winnerId: PlayerId | null;
  readonly players: readonly PlayerStats[];
  readonly territories: readonly TerritoryState[];
  readonly underdogGrantedTo: readonly PlayerId[];
}

export function territoryCounts(
  territories: readonly TerritoryState[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const territory of territories) {
    if (territory.ownerId === null) continue;
    counts.set(territory.ownerId, (counts.get(territory.ownerId) ?? 0) + 1);
  }
  return counts;
}

export function markEliminations(
  players: readonly PlayerStats[],
  territories: readonly TerritoryState[],
): PlayerStats[] {
  const counts = territoryCounts(territories);
  return players.map((player) => {
    const owned = counts.get(player.playerId) ?? 0;
    if (owned === 0 && !player.isEliminated) {
      return { ...player, isEliminated: true };
    }
    return player;
  });
}

export function applyUnderdogSupply(
  players: readonly PlayerStats[],
  territories: readonly TerritoryState[],
): {
  players: PlayerStats[];
  territories: TerritoryState[];
  grantedTo: PlayerId[];
} {
  const counts = territoryCounts(territories);
  const leaderHasTen = [...counts.values()].some((count) => count >= UNDERDOG_LEADER_TERRITORIES);
  if (!leaderHasTen) {
    return { players: [...players], territories: [...territories], grantedTo: [] };
  }

  const nextPlayers = players.map((player) => ({ ...player }));
  const nextTerritories = territories.map((territory) => ({ ...territory }));
  const grantedTo: PlayerId[] = [];

  const candidates = nextPlayers
    .filter((player) => {
      if (player.isEliminated || player.underdogCacheGranted) return false;
      return (counts.get(player.playerId) ?? 0) <= UNDERDOG_TERRITORY_MAX;
    })
    .map((player) => player.playerId)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const playerId of candidates) {
    const owned = nextTerritories
      .filter((territory) => territory.ownerId === playerId)
      .sort((a, b) =>
        a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
      );
    const target = owned[0];
    if (target === undefined) continue;
    const index = nextTerritories.findIndex(
      (territory) => territory.territoryId === target.territoryId,
    );
    if (index < 0) continue;
    nextTerritories[index] = {
      ...nextTerritories[index]!,
      troopCount: nextTerritories[index]!.troopCount + UNDERDOG_SUPPLY_TROOPS,
    };
    const playerIndex = nextPlayers.findIndex((player) => player.playerId === playerId);
    if (playerIndex >= 0) {
      nextPlayers[playerIndex] = {
        ...nextPlayers[playerIndex]!,
        underdogCacheGranted: true,
      };
    }
    grantedTo.push(playerId);
  }

  return { players: nextPlayers, territories: nextTerritories, grantedTo };
}

export function evaluateVictory(
  state: MatchState,
  map: MapGraph,
  players: readonly PlayerStats[],
  territories: readonly TerritoryState[],
): PlayerId | null {
  const living = players.filter((player) => {
    if (player.isEliminated) return false;
    return territories.some((territory) => territory.ownerId === player.playerId);
  });

  if (living.length === 1) return living[0]!.playerId;
  if (living.length === 0) return null;

  if (state.victoryMode === "total_elimination") {
    return null;
  }

  if (state.victoryMode === "conquest_threshold") {
    const threshold = Math.ceil(map.territories.length * CONQUEST_THRESHOLD_RATIO);
    const sorted = living
      .map((player) => ({
        playerId: player.playerId,
        count: territories.filter((territory) => territory.ownerId === player.playerId).length,
      }))
      .sort((a, b) =>
        b.count !== a.count
          ? b.count - a.count
          : a.playerId < b.playerId
            ? -1
            : a.playerId > b.playerId
              ? 1
              : 0,
      );
    const leader = sorted[0];
    if (leader !== undefined && leader.count >= threshold) return leader.playerId;
    return null;
  }

  // landmark_dominion
  const landmarkHolders = living
    .map((player) => ({
      playerId: player.playerId,
      landmarks: countLandmarks({ ...state, territories, players }, map, player.playerId),
      points: controlPoints({ ...state, territories, players }, map, player.playerId),
    }))
    .sort((a, b) =>
      b.landmarks !== a.landmarks
        ? b.landmarks - a.landmarks
        : b.points !== a.points
          ? b.points - a.points
          : a.playerId < b.playerId
            ? -1
            : a.playerId > b.playerId
              ? 1
              : 0,
    );

  const top = landmarkHolders[0];
  if (
    top !== undefined &&
    top.landmarks >= landmarkDominionThreshold(map) &&
    state.roundNumber >= LANDMARK_DOMINION_EARLIEST_ROUND
  ) {
    return top.playerId;
  }

  if (state.roundNumber >= LANDMARK_DOMINION_DEADLINE_ROUND && top !== undefined) {
    const tied = landmarkHolders.filter((entry) => entry.points === top.points);
    if (tied.length === 1) return top.playerId;
  }

  return null;
}

/**
 * Winter Armistice: Long Winter hard cap. Awards the highest Control Point score
 * (1 per territory + 3 per Landmark), then highest total troops, then stable id.
 */
export function evaluateWinterArmistice(
  state: MatchState,
  map: MapGraph,
  players: readonly PlayerStats[],
  territories: readonly TerritoryState[],
): PlayerId | null {
  if (!state.mutators.longWinter) return null;

  const sealedAll = longWinterSealedEntireMap(state, map);
  if (state.roundNumber < LONG_WINTER_END_ROUND && !sealedAll) return null;

  const living = players.filter((player) => {
    if (player.isEliminated) return false;
    return territories.some((territory) => territory.ownerId === player.playerId);
  });
  if (living.length === 0) return null;
  if (living.length === 1) return living[0]!.playerId;

  const ranked = living
    .map((player) => ({
      playerId: player.playerId,
      points: controlPoints({ ...state, territories, players }, map, player.playerId),
      troops: totalTroops(territories, player.playerId),
    }))
    .sort((a, b) =>
      b.points !== a.points
        ? b.points - a.points
        : b.troops !== a.troops
          ? b.troops - a.troops
          : a.playerId < b.playerId
            ? -1
            : a.playerId > b.playerId
              ? 1
              : 0,
    );

  return ranked[0]?.playerId ?? null;
}

function totalTroops(territories: readonly TerritoryState[], playerId: PlayerId): number {
  let sum = 0;
  for (const territory of territories) {
    if (territory.ownerId === playerId) sum += territory.troopCount;
  }
  return sum;
}

function longWinterSealedEntireMap(state: MatchState, map: MapGraph): boolean {
  if (map.territories.length === 0) return false;
  const sealed = new Set<string>();
  for (const hazard of state.activeHazards) {
    if (hazard.kind !== "long_winter") continue;
    for (const id of hazard.territoryIds) sealed.add(id);
  }
  return map.territories.every((territory) => sealed.has(territory.id));
}

export function evaluateEndOfRound(
  state: MatchState,
  map: MapGraph,
  players: readonly PlayerStats[],
  territories: readonly TerritoryState[],
): VictoryEvaluation {
  const withEliminations = markEliminations(players, territories);
  const underdog = applyUnderdogSupply(withEliminations, territories);
  const againEliminated = markEliminations(underdog.players, underdog.territories);
  const modeWinner = evaluateVictory(state, map, againEliminated, underdog.territories);
  const winnerId =
    modeWinner ??
    evaluateWinterArmistice(state, map, againEliminated, underdog.territories);
  return {
    winnerId,
    players: againEliminated,
    territories: underdog.territories,
    underdogGrantedTo: underdog.grantedTo,
  };
}
