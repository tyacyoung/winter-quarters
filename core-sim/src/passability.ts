import type { Hazard } from "./hazards.js";
import type { TerritoryId } from "./ids.js";
import type { BorderEdge, MapGraph } from "./map-graph.js";
import { findBorder } from "./map-graph.js";

export const SCOUT_MARCH_MAX = 2;

/** What the cards played on a march's origin let it do. */
export interface MarchLicence {
  /** Winter Stores: the column may leave a snowed-in territory. */
  readonly winterStores?: boolean;
  /** Guides: thin ice and blockades do not stop it; bridges and woods cost it nothing. */
  readonly guides?: boolean;
  /** Forced March: it may pass through one territory its commander holds. */
  readonly forcedMarch?: boolean;
}

const NO_LICENCE: MarchLicence = {};

export interface MarchPassability {
  readonly ok: boolean;
  readonly reason?: string;
  /** True when attackers take the unfrozen river-bridge penalty. */
  readonly riverCrossing: boolean;
  readonly denseWoods: boolean;
  /** True when the march crosses a bridge, a frozen river or a sea lane. */
  readonly overWater?: boolean;
}

export function isTerritorySealed(
  territoryId: TerritoryId,
  hazards: readonly Hazard[],
): boolean {
  for (const hazard of hazards) {
    if (hazard.kind === "blizzard" || hazard.kind === "long_winter") {
      if (hazard.territoryIds.includes(territoryId)) return true;
    }
  }
  return false;
}

export function isEdgeBlockaded(
  fromId: TerritoryId,
  toId: TerritoryId,
  hazards: readonly Hazard[],
): boolean {
  for (const hazard of hazards) {
    if (hazard.kind !== "sea_blockade") continue;
    for (const edge of hazard.edges) {
      if (
        (edge.fromId === fromId && edge.toId === toId) ||
        (edge.fromId === toId && edge.toId === fromId)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function isDeepFreezeActive(hazards: readonly Hazard[]): boolean {
  return hazards.some((hazard) => hazard.kind === "deep_freeze");
}

export function isFrozenRiverOpen(
  border: BorderEdge,
  hazards: readonly Hazard[],
): boolean {
  if (border.borderType !== "frozen_river") return true;
  if (!isDeepFreezeActive(hazards)) return false;
  return hazards.some(
    (hazard) =>
      hazard.kind === "deep_freeze" &&
      hazard.edges.some(
        (edge) =>
          (edge.fromId === border.fromId && edge.toId === border.toId) ||
          (edge.fromId === border.toId && edge.toId === border.fromId),
      ),
  );
}

/**
 * Weather and terrain gates for a March. Blizzard/Long Winter seal tiles.
 * Frozen rivers need Deep Freeze. Blockaded sea lanes allow 1–2 scout marches only.
 */
export function evaluateMarchPassability(
  map: MapGraph,
  hazards: readonly Hazard[],
  fromId: TerritoryId,
  toId: TerritoryId,
  troopCount: number,
  licence: MarchLicence = NO_LICENCE,
): MarchPassability {
  if (isTerritorySealed(fromId, hazards) && !licence.winterStores) {
    return {
      ok: false,
      reason: "blizzard sealed this territory — no marches out",
      riverCrossing: false,
      denseWoods: false,
    };
  }
  if (isTerritorySealed(toId, hazards)) {
    return {
      ok: false,
      reason: "blizzard sealed that territory — no marches in",
      riverCrossing: false,
      denseWoods: false,
    };
  }

  const border = findBorder(map, fromId, toId);
  if (border === undefined) {
    return {
      ok: false,
      reason: "territories are not adjacent",
      riverCrossing: false,
      denseWoods: false,
    };
  }

  if (border.borderType === "frozen_river" && !isFrozenRiverOpen(border, hazards) && !licence.guides) {
    return {
      ok: false,
      reason: "frozen river is closed",
      riverCrossing: false,
      denseWoods: false,
    };
  }

  const blockaded =
    border.borderType === "sea_lane" && isEdgeBlockaded(fromId, toId, hazards);
  if (blockaded && troopCount > SCOUT_MARCH_MAX && !licence.guides) {
    return {
      ok: false,
      reason: "blockaded sea lane allows only 1–2 scout troops",
      riverCrossing: false,
      denseWoods: false,
    };
  }

  const destination = map.territories.find((territory) => territory.id === toId);
  const denseWoods = destination?.terrain === "woods";
  const riverCrossing =
    border.borderType === "river_bridge" && !isDeepFreezeActive(hazards);

  return {
    ok: true,
    riverCrossing: riverCrossing && !licence.guides,
    denseWoods: denseWoods === true && !licence.guides,
    overWater: border.borderType !== "land",
  };
}

/**
 * A march that may lean on a card. With a Forced March the column may pass through one
 * territory its commander holds to reach land two steps away; the fight is judged on the
 * last leg. `holds` says whether the marching commander owns a territory.
 */
export function evaluateCardMarch(
  map: MapGraph,
  hazards: readonly Hazard[],
  fromId: TerritoryId,
  toId: TerritoryId,
  troopCount: number,
  licence: MarchLicence,
  holds: (territoryId: TerritoryId) => boolean,
): MarchPassability & { readonly viaId?: TerritoryId } {
  const direct = evaluateMarchPassability(map, hazards, fromId, toId, troopCount, licence);
  if (!licence.forcedMarch || fromId === toId || findBorder(map, fromId, toId) !== undefined) return direct;
  let best: (MarchPassability & { viaId: TerritoryId }) | undefined;
  let refusal: MarchPassability | undefined;
  for (const edge of map.edges) {
    const viaId = edge.fromId === fromId ? edge.toId : edge.toId === fromId ? edge.fromId : null;
    if (viaId === null || viaId === toId || !holds(viaId)) continue;
    if (findBorder(map, viaId, toId) === undefined) continue;
    const first = evaluateMarchPassability(map, hazards, fromId, viaId, troopCount, licence);
    if (!first.ok) {
      refusal ??= first;
      continue;
    }
    const last = evaluateMarchPassability(map, hazards, viaId, toId, troopCount, { guides: licence.guides });
    if (!last.ok) {
      refusal ??= last;
      continue;
    }
    const cost = (pass: MarchPassability) => (pass.riverCrossing ? 2 : 0) + (pass.overWater ? 1 : 0);
    if (best === undefined || cost(last) < cost(best) || (cost(last) === cost(best) && viaId < best.viaId)) {
      best = { ...last, viaId };
    }
  }
  return best ?? refusal ?? direct;
}
