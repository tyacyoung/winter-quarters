import type { PlayerId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import type { MatchState } from "./match-state.js";
import { doctrineOf } from "./doctrine.js";

export const BASE_REINFORCEMENT_MINIMUM = 3;
export const TERRITORIES_PER_REINFORCEMENT = 3;
export const HARBOR_REINFORCEMENT_BONUS = 1;

/** Round income: floor(territories / 3) (min 3) + full-region bonuses + harbor bonuses. */
export function reinforcementIncome(
  state: MatchState,
  map: MapGraph,
  playerId: PlayerId,
): number {
  const owned = state.territories.filter((territory) => territory.ownerId === playerId);
  const doctrine = doctrineOf(state, playerId);
  const fromTerritories = Math.max(
    doctrine.incomeFloor,
    Math.floor((owned.length + doctrine.incomeLand) / TERRITORIES_PER_REINFORCEMENT),
  );

  let bonus = 0;
  for (const region of map.regions) {
    const inRegion = map.territories.filter((node) => node.regionId === region.id);
    if (inRegion.length === 0) continue;
    if (inRegion.every((node) => owned.some((ownedTile) => ownedTile.territoryId === node.id))) {
      bonus += region.bonusReinforcements;
    }
  }

  for (const node of map.territories) {
    if (node.landmark !== "harbor_port") continue;
    if (owned.some((ownedTile) => ownedTile.territoryId === node.id)) {
      bonus += HARBOR_REINFORCEMENT_BONUS;
    }
  }

  return fromTerritories + bonus;
}

export function playerHoldsCommandArsenal(
  state: MatchState,
  map: MapGraph,
  playerId: PlayerId,
): boolean {
  return map.territories.some((node) => {
    if (node.landmark !== "command_arsenal") return false;
    const tile = state.territories.find((territory) => territory.territoryId === node.id);
    return tile?.ownerId === playerId;
  });
}

export function countLandmarks(
  state: MatchState,
  map: MapGraph,
  playerId: PlayerId,
): number {
  let count = 0;
  for (const node of map.territories) {
    if (node.landmark === "none") continue;
    const tile = state.territories.find((territory) => territory.territoryId === node.id);
    if (tile?.ownerId === playerId) count += 1;
  }
  return count;
}

export function controlPoints(
  state: MatchState,
  map: MapGraph,
  playerId: PlayerId,
): number {
  const territories = state.territories.filter((territory) => territory.ownerId === playerId).length;
  return territories + countLandmarks(state, map, playerId) * 3;
}
