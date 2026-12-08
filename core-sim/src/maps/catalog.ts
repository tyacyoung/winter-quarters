import fourWinds from "../../maps/four-winds.json" with { type: "json" };
import greatLake from "../../maps/great-lake.json" with { type: "json" };
import horseshoeBay from "../../maps/horseshoe-bay.json" with { type: "json" };
import ironPass from "../../maps/iron-pass.json" with { type: "json" };
import theCrossing from "../../maps/the-crossing.json" with { type: "json" };
import threeSisters from "../../maps/three-sisters.json" with { type: "json" };
import fiveFingers from "../../maps/five-fingers.json" with { type: "json" };
import theWheel from "../../maps/the-wheel.json" with { type: "json" };
import theSkerries from "../../maps/the-skerries.json" with { type: "json" };
import theCauseway from "../../maps/the-causeway.json" with { type: "json" };
import theTrident from "../../maps/the-trident.json" with { type: "json" };
import type { MapGraph } from "../map-graph.js";
import { parseMapGraph } from "../map-graph.js";

/** The maps on offer, in the order the picker shows them. Painted by maps/atlas.mjs. */
export const CURATED_MAP_IDS = [
  "the-crossing",
  "horseshoe-bay",
  "three-sisters",
  "iron-pass",
  "four-winds",
  "great-lake",
  "five-fingers",
  "the-wheel",
  "the-skerries",
  "the-causeway",
  "the-trident",
] as const;

export type CuratedMapId = (typeof CURATED_MAP_IDS)[number];

const RAW_CURATED_MAPS: Record<CuratedMapId, unknown> = {
  "the-crossing": theCrossing,
  "horseshoe-bay": horseshoeBay,
  "three-sisters": threeSisters,
  "iron-pass": ironPass,
  "four-winds": fourWinds,
  "great-lake": greatLake,
  "five-fingers": fiveFingers,
  "the-wheel": theWheel,
  "the-skerries": theSkerries,
  "the-causeway": theCauseway,
  "the-trident": theTrident,
};

export function getRawCuratedMap(id: CuratedMapId): unknown {
  return RAW_CURATED_MAPS[id];
}

/** Parse and return a curated map. Throws if the JSON fails schema validation. */
export function loadCuratedMap(id: CuratedMapId): MapGraph {
  const parsed = parseMapGraph(RAW_CURATED_MAPS[id]);
  if (!parsed.ok) {
    throw new Error(`curated map ${id} failed schema: ${JSON.stringify(parsed.issues)}`);
  }
  return parsed.value;
}

export function loadAllCuratedMaps(): readonly MapGraph[] {
  return CURATED_MAP_IDS.map((id) => loadCuratedMap(id));
}
