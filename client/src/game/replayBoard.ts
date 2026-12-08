/**
 * The board as it stood part-way through a Dispatch Replay. The replay starts from the
 * map the players planned on and reveals the outcome territory by territory, as each
 * one's last event plays, instead of showing the finished round from the first frame.
 *
 * Until its last event lands a territory shows what is standing in it at that moment: its
 * garrison, plus militia and friendly columns that have arrived, less the columns that have
 * marched out and are waiting on their arrows.
 */
import type { DispatchEvent, MatchState, TerritoryId } from "@winter-quarters/core-sim";
import type { FogBand } from "./describe";

export interface Board {
  readonly state: MatchState;
  readonly fogBands?: Readonly<Record<string, FogBand>>;
}

/** Every territory an event changes or draws attention to (weather aside). */
export function eventTerritories(event: DispatchEvent): TerritoryId[] {
  switch (event.type) {
    case "EVENT_CARD":
      // A card only points at its territory; whatever it does there shows in later events.
      return [];
    case "EVENT_ENTRENCH":
    case "EVENT_REINFORCE":
      return [event.territoryId];
    case "EVENT_BORDER_CLASH":
      return [event.territoryA, event.territoryB];
    case "EVENT_MARCH_ARRIVE":
      return [event.fromId, event.toId];
    case "EVENT_BATTLE_RESULT": {
      const ids = [event.territoryId];
      for (const side of event.sides) {
        if (side.fromTerritoryId && !ids.includes(side.fromTerritoryId)) ids.push(side.fromTerritoryId);
      }
      return ids;
    }
    case "EVENT_WEATHER_SHIFT":
      return [];
  }
}

/**
 * `committed` is how many events have landed so far. A territory flips to its end-of-round
 * state once the last event that touches it has landed; anything no event mentions
 * (weather attrition, for one) settles with the final beat.
 */
export function boardAt(
  before: Board,
  after: Board,
  events: readonly DispatchEvent[],
  committed: number,
  /** Troops that have left each territory, once the marches have been revealed. */
  departed?: ReadonlyMap<TerritoryId, number>,
): Board {
  if (committed >= events.length) return after;
  const arrived = new Map<TerritoryId, number>();
  for (let index = 0; index < committed; index += 1) {
    const event = events[index]!;
    if (event.type === "EVENT_REINFORCE") {
      arrived.set(event.territoryId, (arrived.get(event.territoryId) ?? 0) + event.troopCount);
    } else if (event.type === "EVENT_MARCH_ARRIVE" && event.movement === "friendly_transfer") {
      arrived.set(event.toId, (arrived.get(event.toId) ?? 0) + event.troopCount);
    }
  }
  const standing = (tile: MatchState["territories"][number]) => {
    const change = (arrived.get(tile.territoryId) ?? 0) - (departed?.get(tile.territoryId) ?? 0);
    return change === 0 ? tile : { ...tile, troopCount: Math.max(1, tile.troopCount + change) };
  };
  const lastTouch = new Map<TerritoryId, number>();
  events.forEach((event, index) => {
    for (const id of eventTerritories(event)) lastTouch.set(id, index);
  });
  const settled = (id: TerritoryId) => {
    const last = lastTouch.get(id);
    return last !== undefined && committed > last;
  };
  const beforeTiles = new Map(before.state.territories.map((t) => [t.territoryId, t] as const));
  const territories = after.state.territories.map((tile) =>
    settled(tile.territoryId) ? tile : standing(beforeTiles.get(tile.territoryId) ?? tile),
  );

  let fogBands: Record<string, FogBand> | undefined;
  if (before.fogBands || after.fogBands) {
    fogBands = {};
    for (const tile of territories) {
      const band = (settled(tile.territoryId) ? after.fogBands : before.fogBands)?.[tile.territoryId];
      if (band) fogBands[tile.territoryId] = band;
    }
  }

  return {
    state: {
      ...after.state,
      roundNumber: before.state.roundNumber,
      territories,
      // The weather only turns with the last beat of the round.
      activeHazards: before.state.activeHazards,
      forecastHazards: before.state.forecastHazards,
      winnerId: null,
    },
    fogBands,
  };
}

/** Territories that have dug in so far in the replay (the board itself never records it). */
export function entrenchedSoFar(events: readonly DispatchEvent[], committed: number): Set<TerritoryId> {
  const ids = new Set<TerritoryId>();
  for (let i = 0; i < Math.min(committed, events.length); i += 1) {
    const event = events[i]!;
    if (event.type === "EVENT_ENTRENCH") ids.add(event.territoryId);
  }
  return ids;
}
