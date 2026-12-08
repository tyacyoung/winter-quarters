import {
  CURATED_MAP_IDS,
  FACTIONS,
  loadCuratedMap,
  type CuratedMapId,
  type Faction,
  type MapGraph,
  type MatchState,
} from "@winter-quarters/core-sim";
import { setSeatNames } from "../game/describe";
import type { FogBand, PlayerView } from "./messages.js";

export interface TablePresentation {
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly fogBands: Readonly<Record<string, FogBand>>;
}

export function presentTable(view: PlayerView): TablePresentation {
  if (!(CURATED_MAP_IDS as readonly string[]).includes(view.mapId)) {
    throw new Error(`unknown map ${view.mapId}`);
  }
  const map = loadCuratedMap(view.mapId as CuratedMapId);
  setSeatNames(new Map(view.seats.flatMap((seat) => (seat.name ? [[seat.playerId as string, seat.name] as const] : []))));
  const fogBands: Record<string, FogBand> = {};
  const territories = view.territories.map((territory) => {
    if (territory.fog) fogBands[territory.territoryId] = territory.fog;
    return {
      territoryId: territory.territoryId,
      ownerId: territory.ownerId,
      troopCount: territory.troopCount ?? 0,
      isEntrenched: territory.isEntrenched,
    };
  });
  const state: MatchState = {
    mapId: map.id,
    hazardSeed: 1,
    roundNumber: view.roundNumber,
    phase: "planning",
    victoryMode: view.victoryMode,
    mutators: view.mutators,
    players: view.seats.map((seat) => ({
      playerId: seat.playerId,
      faction: asFaction(seat.faction),
      // The wire has no elimination flag: a commander with no ground left is out.
      isEliminated: !view.territories.some((territory) => territory.ownerId === seat.playerId),
      controlledBy: seat.controlledBy,
      underdogCacheGranted: false,
      cards: seat.cards ?? [],
      ...(seat.spies ? { spies: true } : {}),
    })),
    territories,
    activeHazards: view.activeHazards,
    forecastHazards: view.forecastHazards,
    winnerId: view.winnerId,
  };
  return { map, state, fogBands };
}

function asFaction(value: string): Faction {
  return (FACTIONS as readonly string[]).includes(value) ? (value as Faction) : "continental_navy";
}
