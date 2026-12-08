import appalachianRidge from "../../maps/appalachian-ridge.json" with { type: "json" };
import chesapeakeBay from "../../maps/chesapeake-bay.json" with { type: "json" };
import frozenFrontier from "../../maps/frozen-frontier.json" with { type: "json" };
import hudsonNarrows from "../../maps/hudson-narrows.json" with { type: "json" };
import soundArchipelago from "../../maps/sound-archipelago.json" with { type: "json" };
import starFortCrossroads from "../../maps/star-fort-crossroads.json" with { type: "json" };
import tidewaterPeninsula from "../../maps/tidewater-peninsula.json" with { type: "json" };
import twinRivers from "../../maps/twin-rivers.json" with { type: "json" };
import type { MapGraph } from "../map-graph.js";
import { parseMapGraph } from "../map-graph.js";

/**
 * The first, grid-built boards. No longer offered to players; kept for tests and tuning
 * scripts. They live apart from the catalog so the browser bundle never carries them.
 */
export const LEGACY_MAP_IDS = [
  "twin-rivers",
  "sound-archipelago",
  "appalachian-ridge",
  "tidewater-peninsula",
  "star-fort-crossroads",
  "hudson-narrows",
  "chesapeake-bay",
  "frozen-frontier",
] as const;

export type LegacyMapId = (typeof LEGACY_MAP_IDS)[number];

const RAW_LEGACY_MAPS: Record<LegacyMapId, unknown> = {
  "twin-rivers": twinRivers,
  "sound-archipelago": soundArchipelago,
  "appalachian-ridge": appalachianRidge,
  "tidewater-peninsula": tidewaterPeninsula,
  "star-fort-crossroads": starFortCrossroads,
  "hudson-narrows": hudsonNarrows,
  "chesapeake-bay": chesapeakeBay,
  "frozen-frontier": frozenFrontier,
};

export function getRawLegacyMap(id: LegacyMapId): unknown {
  return RAW_LEGACY_MAPS[id];
}

export function loadLegacyMap(id: LegacyMapId): MapGraph {
  const parsed = parseMapGraph(RAW_LEGACY_MAPS[id]);
  if (!parsed.ok) {
    throw new Error(`legacy map ${id} failed schema: ${JSON.stringify(parsed.issues)}`);
  }
  return parsed.value;
}
