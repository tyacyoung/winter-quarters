import type { MapGraph } from "./map-graph.js";
import type { MatchState } from "./match-state.js";
import type { PlayerId, TerritoryId } from "./ids.js";

/**
 * Wilderness Fog bands. Exact counts stay on your tiles and anything you border.
 * 1–3 Low, 4–7 Med, 8+ High. A starting stack of 6 reads as Med.
 */
export const FOG_LOW_MAX = 3;
export const FOG_MED_MAX = 7;

export type FogBand = "low" | "med" | "high";

export interface VisibleTerritory {
  readonly territoryId: TerritoryId;
  readonly ownerId: PlayerId | null;
  readonly isEntrenched: boolean;
  /** Exact count. Null when Wilderness Fog hides this tile. */
  readonly troopCount: number | null;
  /** Band shown instead of an exact count. Null when the count is exact. */
  readonly fog: FogBand | null;
}

export function fogBand(troopCount: number): FogBand {
  if (troopCount <= FOG_LOW_MAX) return "low";
  if (troopCount <= FOG_MED_MAX) return "med";
  return "high";
}

function adjacency(map: MapGraph): Map<string, Set<string>> {
  const neighbors = new Map<string, Set<string>>();
  for (const territory of map.territories) neighbors.set(territory.id, new Set());
  for (const edge of map.edges) {
    neighbors.get(edge.fromId)?.add(edge.toId);
    neighbors.get(edge.toId)?.add(edge.fromId);
  }
  return neighbors;
}

/**
 * When Wilderness Fog is on, enemy (and neutral) stacks the viewer does not
 * border lose their exact troop count. Owned tiles and bordered tiles stay exact.
 * Fog off returns every count unchanged.
 */
export function visibleTerritories(
  state: MatchState,
  map: MapGraph,
  viewerId: PlayerId,
): readonly VisibleTerritory[] {
  const owned = new Set(
    state.territories.filter((territory) => territory.ownerId === viewerId).map((territory) => territory.territoryId),
  );
  // The fallen watch the rest of the war, a finished war hides nothing, and neither does a
  // round with spies out.
  const spying = state.players.find((player) => player.playerId === viewerId)?.spies === true;
  const lifted = owned.size === 0 || state.winnerId !== null || spying;
  const neighbors = adjacency(map);
  const bordered = new Set<string>();
  for (const territoryId of owned) {
    for (const next of neighbors.get(territoryId) ?? []) bordered.add(next);
  }

  return state.territories.map((territory) => {
    const exact =
      !state.mutators.wildernessFog ||
      lifted ||
      owned.has(territory.territoryId) ||
      bordered.has(territory.territoryId);
    return {
      territoryId: territory.territoryId,
      ownerId: territory.ownerId,
      isEntrenched: territory.isEntrenched,
      troopCount: exact ? territory.troopCount : null,
      fog: exact ? null : fogBand(territory.troopCount),
    };
  });
}

/** Fog bands keyed by territory for the tiles this viewer cannot count exactly. */
export function fogBandsFor(
  state: MatchState,
  map: MapGraph,
  viewerId: PlayerId,
): Readonly<Record<string, FogBand>> {
  const bands: Record<string, FogBand> = {};
  if (!state.mutators.wildernessFog) return bands;
  for (const tile of visibleTerritories(state, map, viewerId)) {
    if (tile.fog) bands[tile.territoryId] = tile.fog;
  }
  return bands;
}
