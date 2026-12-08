import type { MapGraph } from "@winter-quarters/core-sim";
import { useMemo } from "react";
import { buildTerritoryIndex, mapBounds } from "../map/geometry";
import { REGION_FILLS } from "../theme/factions";

/** A small picture of a map: its coastline and regions, so maps can be told apart at a glance. */
export function MapThumb(props: { readonly map: MapGraph }) {
  const { map } = props;
  const drawing = useMemo(() => {
    const geom = buildTerritoryIndex(map, 0);
    const bounds = mapBounds(map, 0.08, 0);
    const regionIndex = new Map(map.regions.map((region, index) => [region.id, index]));
    const tiles = map.territories.map((node) => ({
      id: node.id,
      path: geom.get(node.id)?.path ?? "",
      fill: REGION_FILLS[(regionIndex.get(node.regionId) ?? 0) % REGION_FILLS.length],
      landmark: node.landmark !== "none",
      centre: geom.get(node.id)?.centroid ?? { x: 0, y: 0 },
    }));
    return { bounds, tiles };
  }, [map]);
  const { bounds, tiles } = drawing;
  return (
    <svg
      className="map-thumb"
      viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {tiles.map((tile) => (
        <path
          key={tile.id}
          d={tile.path}
          fill={tile.fill}
          stroke="#12202e"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
      ))}
      {tiles
        .filter((tile) => tile.landmark)
        .map((tile) => (
          <circle key={`lm-${tile.id}`} cx={tile.centre.x} cy={tile.centre.y} r={bounds.width * 0.022} fill="#b8860b" stroke="#fff4cf" strokeWidth={0.6} vectorEffect="non-scaling-stroke" />
        ))}
    </svg>
  );
}
