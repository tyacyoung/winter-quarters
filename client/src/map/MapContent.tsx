import {
  type Faction,
  type Hazard,
  type LandmarkType,
  type MapGraph,
  type MapPing,
  type MapPingKind,
  type MatchState,
  type PlayerId,
  type TerritoryId,
} from "@winter-quarters/core-sim";
import { memo, useMemo, type ReactNode } from "react";
import { fogWord, type FogBand } from "../game/describe";
import type { RingStyle } from "../game/rewards";
import { FACTION_THEMES, REGION_FILLS, factionShapePath } from "../theme/factions";
import { MapGlyph, type IconName } from "../ui/icons";
import { scatterTerrain, sharedOutline, type Sprite } from "./cartography";
import { crossingKey, planCrossings } from "./crossings";
import { arrowPointAt, type Rect, type TerritoryGeom } from "./geometry";
import { ReplayFxLayer, type ReplayFx } from "./ReplayFxLayer";

export interface DraftArrow {
  readonly fromId: TerritoryId;
  readonly toId: TerritoryId;
  readonly troopCount: number;
  readonly previewLabel: string | null;
  readonly committed: boolean;
  /** How the preview reads: a win, a loss, or a plain move. Colors the badge. */
  readonly tone?: "good" | "bad" | "plain";
}

/** Why a territory is lit up. Drives the outline color and pattern. */
export type TargetKind = "attack" | "move" | "place" | "replay";

export interface MapContentProps {
  readonly map: MapGraph;
  readonly geom: ReadonlyMap<TerritoryId, TerritoryGeom>;
  readonly frame: Rect;
  readonly state: MatchState;
  readonly selectedId: TerritoryId | null;
  readonly hoverId: TerritoryId | null;
  readonly targets: ReadonlyMap<TerritoryId, TargetKind>;
  readonly draftArrows: readonly DraftArrow[];
  readonly mapPings: readonly MapPing[];
  readonly reinforceById: ReadonlyMap<TerritoryId, number>;
  readonly entrenchIds: ReadonlySet<TerritoryId>;
  readonly fogBands?: Readonly<Record<string, FogBand>>;
  readonly replayFx: ReplayFx | null;
  /** Badge scale: 1 is the designed size; larger on small screens so tokens stay readable. */
  readonly u: number;
  /** Moving weather and water. Off for players who switched board effects off. */
  readonly effects?: boolean;
  /** Draw each faction's tokens in its own shape, so colour is not the only cue. */
  readonly shapes?: boolean;
  /** An earned ring, drawn round the tokens of the player looking at the map. */
  readonly ring?: { readonly ownerId: PlayerId; readonly style: RingStyle } | null;
}

/** How far (map units) the sea extends past the map frame on every side. */
const OCEAN_BLEED = 60;
/** Width of a river or a bridge deck, in map units: big enough to read at a glance. */
const RIVER = 0.1;
/** A water crossing shorter than this is a river crossing, not a voyage. */
const SHORT_SPAN = 0.7;
/** Room left clear of terrain art around a troop token. */
const TOKEN_CLEARING = 0.27;
const INK = "#1b2a3d";
const CREAM = "#fbf3de";
const GOLD = "#ffd97a";

const TARGET_STYLE: Record<TargetKind, { stroke: string; wash: string; dash: string | undefined }> = {
  attack: { stroke: "#b3261e", wash: "rgba(196, 54, 40, 0.2)", dash: "7 4" },
  move: { stroke: "#1f6b3e", wash: "rgba(52, 140, 86, 0.22)", dash: "7 4" },
  place: { stroke: "#1f6b3e", wash: "rgba(52, 140, 86, 0.16)", dash: "2 5" },
  replay: { stroke: GOLD, wash: "rgba(255, 217, 122, 0.2)", dash: undefined },
};

function ownerFaction(state: MatchState, ownerId: PlayerId | null): Faction | null {
  if (!ownerId) return null;
  return state.players.find((p) => p.playerId === ownerId)?.faction ?? null;
}

function territorySet(hazards: readonly Hazard[], kind: "blizzard" | "long_winter"): Set<string> {
  const ids = new Set<string>();
  for (const h of hazards) {
    if (h.kind !== kind) continue;
    for (const id of h.territoryIds) ids.add(id);
  }
  return ids;
}

function edgeKeys(hazards: readonly Hazard[], kind: "deep_freeze" | "sea_blockade"): Set<string> {
  const keys = new Set<string>();
  for (const h of hazards) {
    if (h.kind !== kind) continue;
    for (const e of h.edges) keys.add(crossingKey(e.fromId, e.toId));
  }
  return keys;
}

const LANDMARK_ICON: Record<Exclude<LandmarkType, "none">, IconName> = {
  star_fort: "star",
  harbor_port: "anchor",
  command_arsenal: "cannon",
};

const PING_ICON: Record<MapPingKind, IconName> = {
  target: "swords",
  truce: "flag",
  watch: "eye",
};

const PING_COLOR: Record<MapPingKind, string> = {
  target: "#a3271f",
  truce: "#2f6b45",
  watch: "#1b2a3d",
};

function MapContentImpl(props: MapContentProps) {
  const { map, geom, frame, state, u } = props;

  // Every non-land edge, planned once per board: routes over open water, plus the rivers
  // that run along a border two tiles share. See ./crossings.ts for the routing rules.
  const crossings = useMemo(() => {
    const waterEdges = map.edges.filter((e) => e.borderType !== "land");
    const plan = planCrossings(waterEdges, geom);
    const meta = new Map(
      waterEdges.map((e) => [
        crossingKey(e.fromId, e.toId),
        { isSea: e.borderType === "sea_lane", edgeFrozen: e.borderType === "frozen_river" },
      ]),
    );
    const routesByKey = new Map(plan.routes.map((r) => [r.key, r] as const));
    // A river follows the drawn border; the bridge over it sits square across the middle.
    const contacts = plan.contacts.map((contact) => {
      const a = geom.get(contact.fromId);
      const b = geom.get(contact.toId);
      const line = a && b ? sharedOutline(a.edges, b.edges) : null;
      const across =
        a && b ? (Math.atan2(b.centroid.y - a.centroid.y, b.centroid.x - a.centroid.x) * 180) / Math.PI : 0;
      return {
        key: contact.key,
        river: line?.path ?? null,
        mid: line?.mid ?? contact.mid,
        angle: line ? line.angle + 90 : across,
      };
    });
    // A crossing over a narrow channel is drawn as one mark set square across the water.
    const dockAt = new Map(plan.docks.map((dock) => [dock.id, dock.coast] as const));
    const spans = new Map<string, number>();
    for (const route of plan.routes) {
      const from = dockAt.get(route.dockFromId);
      const to = dockAt.get(route.dockToId);
      if (!from || !to || route.length > SHORT_SPAN) continue;
      spans.set(route.key, (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI);
    }
    return { plan, meta, routesByKey, contacts, spans };
  }, [map, geom]);

  const landUnionPath = useMemo(
    () =>
      map.territories
        .map((node) => geom.get(node.id)?.path)
        .filter((d): d is string => Boolean(d))
        .join(" "),
    [map, geom],
  );

  // Heavier ink where two regions meet, so a region stays readable once it changes hands.
  const regionSeams = useMemo(() => {
    const regionOf = new Map(map.territories.map((t) => [t.id, t.regionId] as const));
    const paths: string[] = [];
    for (const edge of map.edges) {
      if (edge.borderType !== "land") continue;
      if (regionOf.get(edge.fromId) === regionOf.get(edge.toId)) continue;
      const a = geom.get(edge.fromId);
      const b = geom.get(edge.toId);
      if (!a || !b) continue;
      const shared = sharedOutline(a.edges, b.edges);
      if (shared) paths.push(shared.path);
    }
    return paths.join(" ");
  }, [map, geom]);

  const regionIndex = useMemo(() => new Map(map.regions.map((r, i) => [r.id, i])), [map]);
  const nodeById = useMemo(() => new Map(map.territories.map((t) => [t.id, t] as const)), [map]);

  const forecastBlizzard = territorySet(state.forecastHazards, "blizzard");
  const activeBlizzard = territorySet(state.activeHazards, "blizzard");
  const activeLongWinter = territorySet(state.activeHazards, "long_winter");
  const forecastLongWinter = territorySet(state.forecastHazards, "long_winter");
  const activeFreeze = edgeKeys(state.activeHazards, "deep_freeze");
  const forecastFreeze = edgeKeys(state.forecastHazards, "deep_freeze");
  const activeBlockade = edgeKeys(state.activeHazards, "sea_blockade");
  const forecastBlockade = edgeKeys(state.forecastHazards, "sea_blockade");

  const r = 0.2 * u;
  /** Map marks (bridges, lane badges) grow a little with the tokens, but less. */
  const k = 0.7 + 0.3 * u;
  const maskId = `water-only-${map.id}`;
  const clipId = (id: string) => `cell-${map.id}-${id}`;

  return (
    <>
      <defs>
        <SpriteDefs />
        <pattern id="parchment-grain" width="0.4" height="0.4" patternUnits="userSpaceOnUse">
          <circle cx="0.1" cy="0.1" r="0.02" fill="rgba(90,70,40,0.07)" />
          <circle cx="0.3" cy="0.25" r="0.015" fill="rgba(60,50,30,0.05)" />
          <circle cx="0.22" cy="0.07" r="0.012" fill="rgba(255,250,235,0.12)" />
        </pattern>
        {/* Falling snow over a blizzard: flakes, not hatching, so the owner's colour shows. */}
        <pattern id="blizzard-seal" width="0.42" height="0.42" patternUnits="userSpaceOnUse">
          {props.effects && (
            <animateTransform
              attributeName="patternTransform"
              type="translate"
              from="0 0"
              to="-0.42 0.84"
              dur="3.2s"
              repeatCount="indefinite"
            />
          )}
          <circle cx="0.06" cy="0.08" r="0.02" fill="#fff" />
          <circle cx="0.27" cy="0.05" r="0.013" fill="#fff" opacity="0.85" />
          <circle cx="0.17" cy="0.2" r="0.016" fill="#fff" opacity="0.9" />
          <circle cx="0.36" cy="0.24" r="0.021" fill="#fff" />
          <circle cx="0.05" cy="0.31" r="0.013" fill="#fff" opacity="0.8" />
          <circle cx="0.25" cy="0.36" r="0.018" fill="#fff" opacity="0.9" />
        </pattern>
        <pattern id="long-winter-seal" width="0.3" height="0.3" patternUnits="userSpaceOnUse">
          <path
            d="M0.05 0.15 H0.25 M0.15 0.05 V0.25 M0.08 0.08 L0.22 0.22 M0.22 0.08 L0.08 0.22"
            fill="none"
            stroke="rgba(236, 244, 252, 0.6)"
            strokeWidth="0.014"
            strokeLinecap="round"
          />
        </pattern>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x={frame.minX - 2}
          y={frame.minY - 2}
          width={frame.width + 4}
          height={frame.height + 4}
        >
          <rect x={frame.minX - 2} y={frame.minY - 2} width={frame.width + 4} height={frame.height + 4} fill="white" />
          <path d={landUnionPath} fill="black" fillRule="nonzero" />
        </mask>
        {map.territories.map((node) => {
          const g = geom.get(node.id);
          return g ? (
            <clipPath key={node.id} id={clipId(node.id)}>
              <path d={g.path} />
            </clipPath>
          ) : null;
        })}
      </defs>

      <Seascape frame={frame} land={landUnionPath} />

      {/* Crossings over open water. Drawn behind land so each one runs shore to shore.
          Selecting either end tile lights the crossing up so there is never doubt where it goes. */}
      <g className="water-crossings" pointerEvents="none" mask={`url(#${maskId})`}>
        {crossings.plan.routes.map((route) => {
          const meta = crossings.meta.get(route.key);
          const isSea = meta?.isSea ?? false;
          const isFrozenRiver = meta?.edgeFrozen ?? false;
          const deepFrozen = activeFreeze.has(route.key);
          const forecastIce = forecastFreeze.has(route.key);
          const blocked = activeBlockade.has(route.key);
          const forecastBlock = forecastBlockade.has(route.key);
          const active = props.selectedId === route.fromId || props.selectedId === route.toId;
          const halo = active ? (
            <path
              d={route.path}
              fill="none"
              stroke={GOLD}
              strokeWidth={RIVER * 2.1}
              strokeLinecap="round"
              opacity={0.55}
              className="lane-halo"
            />
          ) : null;

          if (isSea) {
            return (
              <g key={route.key} className="sea-lane">
                {halo}
                <path d={route.path} fill="none" stroke="#04263d" strokeWidth={0.075} strokeLinecap="round" opacity={0.55} />
                <path
                  d={route.path}
                  fill="none"
                  stroke={blocked ? "#ff7a70" : "#f4ecd4"}
                  strokeWidth={0.034}
                  strokeDasharray="0.08 0.06"
                  strokeLinecap="round"
                  className={active ? "lane-flow" : undefined}
                />
                <g transform={`translate(${route.mid.x} ${route.mid.y}) scale(${k})`}>
                  <LaneBadge blocked={blocked} warning={forecastBlock && !blocked} />
                </g>
              </g>
            );
          }

          const span = isSea ? undefined : crossings.spans.get(route.key);
          if (span !== undefined) {
            const at = `translate(${route.mid.x} ${route.mid.y})`;
            // Ordinary weather on a freezing river: open water says it all. A few floes hint
            // that this stretch can freeze, and a snowflake warns when it is about to.
            if (isFrozenRiver && !deepFrozen) {
              return (
                <g key={route.key} className="river-link frozen-river-dormant">
                  <path
                    d={route.path}
                    fill="none"
                    stroke="#eef7fc"
                    strokeWidth={RIVER * 0.5}
                    strokeDasharray="0.05 0.045"
                    opacity={0.7}
                  />
                  {forecastIce && (
                    <g transform={`${at} scale(${k})`}>
                      <ClosedSign forecast />
                    </g>
                  )}
                </g>
              );
            }
            return (
              <g key={route.key} className="river-link">
                {(active || deepFrozen) && (
                  <circle
                    cx={route.mid.x}
                    cy={route.mid.y}
                    r={0.24 * k}
                    fill={deepFrozen ? "#e8f7ff" : GOLD}
                    opacity={0.5}
                    className={deepFrozen ? "ice-bridge-glow" : "lane-halo"}
                  />
                )}
                <g transform={`${at} rotate(${span}) scale(${k})`}>
                  <BridgeMark icy={deepFrozen} />
                </g>
              </g>
            );
          }

          // A frozen river in ordinary weather: loose floes, no way over.
          if (isFrozenRiver && !deepFrozen) {
            return (
              <g key={route.key} className="river-link frozen-river-dormant">
                <path d={route.path} fill="none" stroke="#04263d" strokeWidth={RIVER * 1.15} strokeLinecap="round" opacity={0.3} />
                <path
                  d={route.path}
                  fill="none"
                  stroke="#dcecf6"
                  strokeWidth={RIVER * 0.72}
                  strokeDasharray="0.1 0.05 0.045 0.06 0.13 0.07 0.06 0.05"
                  opacity={0.92}
                />
                <path
                  d={route.path}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth={RIVER * 0.3}
                  strokeDasharray="0.1 0.05 0.045 0.06 0.13 0.07 0.06 0.05"
                  opacity={0.75}
                />
                <g transform={`translate(${route.mid.x} ${route.mid.y}) scale(${k})`}>
                  <ClosedSign forecast={forecastIce} />
                </g>
              </g>
            );
          }

          if (deepFrozen) {
            return (
              <g key={route.key} className="river-link">
                {halo}
                <path
                  d={route.path}
                  fill="none"
                  stroke="#e8f7ff"
                  strokeWidth={RIVER * 2.2}
                  strokeLinecap="round"
                  opacity={0.5}
                  className="ice-bridge-glow"
                />
                <path d={route.path} fill="none" stroke="#3f7fa6" strokeWidth={RIVER * 1.2} strokeLinecap="round" />
                <path d={route.path} fill="none" stroke="#f1faff" strokeWidth={RIVER * 0.9} strokeLinecap="round" />
                <path
                  d={route.path}
                  fill="none"
                  stroke="#9fd0ea"
                  strokeWidth={RIVER * 0.9}
                  strokeDasharray="0.012 0.085 0.012 0.13"
                />
              </g>
            );
          }

          // A river bridge: a timber span you can follow from bank to bank.
          return (
            <g key={route.key} className="river-link">
              {halo}
              <path
                d={route.path}
                fill="none"
                stroke="#03192a"
                strokeWidth={RIVER * 1.3}
                opacity={0.4}
                transform="translate(0.025 0.04)"
              />
              <path d={route.path} fill="none" stroke="#2c1e12" strokeWidth={RIVER * 1.3} />
              <path d={route.path} fill="none" stroke="#c09560" strokeWidth={RIVER * 0.92} />
              <path d={route.path} fill="none" stroke="#8c633a" strokeWidth={RIVER * 0.92} strokeDasharray="0.012 0.034" />
              <path d={route.path} fill="none" stroke="#e5c594" strokeWidth={RIVER * 0.14} opacity={0.5} />
            </g>
          );
        })}
      </g>

      {/* Coastline: pale surf and a dark ink line around every cell, then ONE merged land
          underlay painted over them. The underlay hides all the interior ink, so only the
          outer rim survives: a clean shoreline, never a ring per territory. */}
      <g className="coast-silhouette" pointerEvents="none">
        <path
          d={landUnionPath}
          fill="none"
          stroke="#d9f1f5"
          strokeWidth={0.13}
          strokeLinejoin="round"
          opacity={0.5}
        />
        <path d={landUnionPath} fill="none" stroke="#0e1c29" strokeWidth={0.07} strokeLinejoin="round" />
        <path d={landUnionPath} fill="#c9bda0" fillRule="nonzero" stroke="none" />
      </g>

      {/* Territory fills: drawn completely before borders so no fill covers a neighbour's border. */}
      <g className="territory-fills">
        {map.territories.map((node) => {
          const g = geom.get(node.id);
          if (!g) return null;
          const tile = state.territories.find((t) => t.territoryId === node.id);
          const faction = ownerFaction(state, tile?.ownerId ?? null);
          const regionFill = REGION_FILLS[(regionIndex.get(node.regionId) ?? 0) % REGION_FILLS.length];
          const landFill = faction ? FACTION_THEMES[faction].landFill : regionFill;
          return (
            <g key={node.id} className="territory">
              <path d={g.path} data-territory-id={node.id} fill={landFill} fillRule="nonzero" stroke="none" className="land" />
              <path d={g.path} fill="url(#parchment-grain)" pointerEvents="none" />
              {/* A band of the owner's colour just inside the border: whose land this is
                  stays obvious under terrain art, snow and selection washes. */}
              <path
                d={g.path}
                clipPath={`url(#${clipId(node.id)})`}
                fill="none"
                stroke={faction ? FACTION_THEMES[faction].fill : "#5c4a2a"}
                strokeWidth={faction ? 0.17 : 0.1}
                strokeLinejoin="round"
                opacity={faction ? 0.62 : 0.2}
                pointerEvents="none"
                className="land-band"
              />
            </g>
          );
        })}
      </g>

      <TerrainArt map={map} geom={geom} />

      {/* Weather and planning washes sit over the terrain art, under the borders. */}
      <g className="territory-washes" pointerEvents="none">
        {map.territories.map((node) => {
          const g = geom.get(node.id);
          if (!g) return null;
          const localBlizzard = activeBlizzard.has(node.id);
          const longWinterTile = activeLongWinter.has(node.id);
          const forecast =
            !localBlizzard &&
            !longWinterTile &&
            (forecastBlizzard.has(node.id) || forecastLongWinter.has(node.id));
          const target = props.targets.get(node.id);
          const tile = state.territories.find((t) => t.territoryId === node.id);
          const faction = ownerFaction(state, tile?.ownerId ?? null);
          const selected = props.selectedId === node.id;
          const hovered = props.hoverId === node.id && !selected;
          if (!localBlizzard && !longWinterTile && !forecast && !target && !selected && !hovered) return null;
          return (
            <g key={node.id}>
              {longWinterTile && (
                <>
                  <path d={g.path} fill="rgba(98, 122, 150, 0.5)" />
                  <path d={g.path} fill="url(#long-winter-seal)" className="long-winter-tile" />
                </>
              )}
              {localBlizzard && (
                <>
                  <path d={g.path} fill="rgba(226, 240, 252, 0.46)" />
                  <path d={g.path} fill="url(#blizzard-seal)" className="blizzard-active" />
                </>
              )}
              {(localBlizzard || longWinterTile) && faction && (
                <path
                  d={g.path}
                  clipPath={`url(#${clipId(node.id)})`}
                  fill="none"
                  stroke={FACTION_THEMES[faction].fill}
                  strokeWidth={0.2}
                  strokeLinejoin="round"
                  opacity={0.5}
                />
              )}
              {(localBlizzard || longWinterTile) && (
                <path
                  d={g.path}
                  clipPath={`url(#${clipId(node.id)})`}
                  fill="none"
                  stroke={localBlizzard ? "#ffffff" : "#dbe8f4"}
                  strokeWidth={0.07}
                  strokeLinejoin="round"
                  opacity={0.95}
                />
              )}
              {forecast && <path d={g.path} fill="rgba(214, 234, 252, 0.34)" className="blizzard-forecast" />}
              {target && <path d={g.path} fill={TARGET_STYLE[target].wash} className="territory-target-wash" />}
              {selected && <path d={g.path} fill="rgba(255, 233, 160, 0.42)" />}
              {hovered && <path d={g.path} fill="rgba(255, 255, 255, 0.2)" />}
            </g>
          );
        })}
      </g>

      {/* Borders: crisp ink above all fills, heavier along region lines. */}
      <g className="territory-borders" pointerEvents="none">
        {map.territories.map((node) => {
          const g = geom.get(node.id);
          if (!g) return null;
          return (
            <path
              key={`border-${node.id}`}
              d={g.path}
              fill="none"
              stroke="#16212e"
              strokeWidth={1.3}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              opacity={0.9}
            />
          );
        })}
        {regionSeams && (
          <path
            d={regionSeams}
            fill="none"
            stroke="#0e1822"
            strokeWidth={3.4}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </g>

      {/* Rivers between tiles that touch run along the border they share. Blue water with
          a bridge can be crossed; white ice with a red sign cannot (until a Deep Freeze). */}
      <g className="shared-river-borders" pointerEvents="none">
        {crossings.contacts.map((contact) => {
          const meta = crossings.meta.get(contact.key);
          const isSea = meta?.isSea ?? false;
          const isFrozenRiver = meta?.edgeFrozen ?? false;
          const deepFrozen = activeFreeze.has(contact.key);
          const forecastIce = forecastFreeze.has(contact.key);
          const blocked = activeBlockade.has(contact.key);
          const closed = isFrozenRiver && !deepFrozen;
          const icy = isFrozenRiver || deepFrozen;
          const at = `translate(${contact.mid.x} ${contact.mid.y})`;
          return (
            <g key={`seam-${contact.key}`} className={isSea ? "sea-lane" : "river-link"}>
              {contact.river && deepFrozen && (
                <path
                  d={contact.river}
                  fill="none"
                  stroke="#e8f7ff"
                  strokeWidth={RIVER * 1.9}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.4}
                  className="ice-bridge-glow"
                />
              )}
              {contact.river && (
                <>
                  <path
                    d={contact.river}
                    fill="none"
                    stroke={icy ? "#4d7491" : "#123a57"}
                    strokeWidth={RIVER * 1.36}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={contact.river}
                    fill="none"
                    stroke={icy ? "#eaf5fc" : "#3f9bd0"}
                    strokeWidth={RIVER}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={deepFrozen ? "river-body ice-forming" : "river-body"}
                  />
                  {icy ? (
                    <path
                      d={contact.river}
                      fill="none"
                      stroke="#8fb4cc"
                      strokeWidth={RIVER}
                      strokeDasharray={closed ? "0.012 0.06 0.012 0.1 0.012 0.045" : "0.01 0.12"}
                      strokeLinejoin="round"
                      className={closed ? "floes" : "ice-glint"}
                    />
                  ) : (
                    <path
                      d={contact.river}
                      fill="none"
                      stroke="#b9e3f7"
                      strokeWidth={RIVER * 0.26}
                      strokeDasharray="0.09 0.07"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="river-flow"
                      opacity={0.85}
                    />
                  )}
                </>
              )}
              {isSea ? (
                <g transform={`${at} scale(${k})`}>
                  <LaneBadge blocked={blocked} warning={forecastBlockade.has(contact.key) && !blocked} />
                </g>
              ) : closed ? (
                <g transform={`${at} scale(${k})`}>
                  <ClosedSign forecast={forecastIce} />
                </g>
              ) : (
                <g transform={`${at} rotate(${contact.angle}) scale(${k})`}>
                  <BridgeMark icy={icy} />
                </g>
              )}
            </g>
          );
        })}
      </g>

      {/* Selection and legal-target outlines: above cartography so they stay readable. */}
      <g className="selection-layer" pointerEvents="none">
        {map.territories.map((node) => {
          const g = geom.get(node.id);
          if (!g) return null;
          const selected = props.selectedId === node.id;
          const target = props.targets.get(node.id);
          if (selected) {
            return (
              <g key={`sel-${node.id}`}>
                <path
                  d={g.path}
                  fill="none"
                  stroke={GOLD}
                  strokeWidth={7}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  className="territory-selected-halo"
                />
                <path
                  d={g.path}
                  fill="none"
                  stroke="#7a2e2e"
                  strokeWidth={2.5}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />
              </g>
            );
          }
          if (target) {
            const style = TARGET_STYLE[target];
            return (
              <g key={`hot-${node.id}`}>
                <path
                  d={g.path}
                  fill="none"
                  stroke={CREAM}
                  strokeWidth={5.5}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  opacity={0.75}
                />
                <path
                  d={g.path}
                  fill="none"
                  stroke={style.stroke}
                  strokeWidth={3.2}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeDasharray={style.dash}
                  className="territory-hot"
                />
              </g>
            );
          }
          if (props.hoverId === node.id) {
            return (
              <path
                key={`hover-${node.id}`}
                d={g.path}
                fill="none"
                stroke="#ffffff"
                strokeWidth={2.4}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                opacity={0.9}
              />
            );
          }
          return null;
        })}
      </g>

      {/* Landings: a small jetty where each sea lane meets the shore. */}
      <g className="crossing-docks" pointerEvents="none">
        {crossings.plan.docks.map((dock) => {
          if (!dock.routeKeys.some((key) => crossings.meta.get(key)?.isSea)) return null;
          const active = dock.routeKeys.some((key) => {
            const route = crossings.routesByKey.get(key);
            return route !== undefined && (props.selectedId === route.fromId || props.selectedId === route.toId);
          });
          return (
            <g key={dock.id} transform={`translate(${dock.coast.x} ${dock.coast.y}) scale(${k})`} className="crossing-dock">
              <circle r={0.062} fill={active ? GOLD : "#f4ecd4"} stroke="#0e1c29" strokeWidth={0.022} />
              <circle r={0.022} fill="#0e1c29" />
            </g>
          );
        })}
      </g>

      {/* Orders drawn on the map: one bowed arrow per march. */}
      <g className="order-arrows" pointerEvents="none">
        {props.draftArrows.map((arrow, index) => {
          const from = geom.get(arrow.fromId)?.centroid;
          const to = geom.get(arrow.toId)?.centroid;
          if (!from || !to) return null;
          return <OrderArrow key={`${arrow.fromId}-${arrow.toId}-${index}`} from={from} to={to} arrow={arrow} u={u} />;
        })}
      </g>

      {/* Troop tokens: one medallion per territory, with its status badges on the corners. */}
      <g className="tokens" pointerEvents="none">
        {state.territories.map((tile) => {
          const g = geom.get(tile.territoryId);
          const node = nodeById.get(tile.territoryId);
          if (!g || !node) return null;
          const pending = props.reinforceById.get(tile.territoryId) ?? 0;
          const fog = props.fogBands?.[tile.territoryId] ?? null;
          const faction = ownerFaction(state, tile.ownerId);
          const theme = faction ? FACTION_THEMES[faction] : null;
          const localBlizzard = activeBlizzard.has(tile.territoryId);
          const longWinterTile = activeLongWinter.has(tile.territoryId);
          const selected = props.selectedId === tile.territoryId;
          const entrenched = tile.isEntrenched || props.entrenchIds.has(tile.territoryId);
          const landmark = node.landmark === "none" ? null : node.landmark;
          const count = tile.troopCount + pending;
          const sealStroke = localBlizzard ? "#bfe0f4" : longWinterTile ? "#9fb4c8" : null;
          const fill = theme?.medallion ?? "#6a655c";
          const ring = sealStroke ?? (selected ? GOLD : (theme?.stroke ?? "#f4efe4"));
          const corner = r * 0.86;
          return (
            <g
              key={`token-${tile.territoryId}`}
              data-token={tile.territoryId}
              transform={`translate(${g.centroid.x} ${g.centroid.y})`}
            >
              {selected && (
                <circle r={r * 1.5} fill="none" stroke={GOLD} strokeWidth={r * 0.22} className="territory-selected-halo" />
              )}
              {fog ? (
                <g className="fog-badge">
                  <rect
                    x={-r * 1.75}
                    y={-r * 0.82}
                    width={r * 3.5}
                    height={r * 1.64}
                    rx={r * 0.82}
                    fill={fill}
                    stroke={ring}
                    strokeWidth={r * 0.2}
                    strokeDasharray={`${r * 0.3} ${r * 0.22}`}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={r * 0.76}
                    fontWeight={700}
                    fill="#fff"
                    className="troop-count"
                  >
                    {fogWord(fog)}
                  </text>
                </g>
              ) : (
                <>
                  <circle r={r * 1.14} fill="rgba(10, 20, 32, 0.28)" cy={r * 0.1} />
                  {props.ring && tile.ownerId === props.ring.ownerId && (
                    <g className="token-ring" fill="none">
                      <circle
                        r={r * 1.34}
                        stroke={props.ring.style.stroke}
                        strokeWidth={r * props.ring.style.width}
                        strokeDasharray={props.ring.style.dash?.split(" ").map((part) => Number(part) * r).join(" ")}
                        strokeLinecap="round"
                      />
                      {props.ring.style.outer && (
                        <circle r={r * 1.5} stroke={props.ring.style.outer} strokeWidth={r * 0.045} opacity={0.85} />
                      )}
                    </g>
                  )}
                  {props.shapes && faction ? (
                    <path
                      d={factionShapePath(faction, r)}
                      fill={fill}
                      stroke={ring}
                      strokeWidth={r * (sealStroke ? 0.26 : 0.2)}
                      strokeLinejoin="round"
                      opacity={longWinterTile ? 0.78 : 1}
                    />
                  ) : (
                    <circle
                      r={r}
                      fill={fill}
                      stroke={ring}
                      strokeWidth={r * (sealStroke ? 0.26 : 0.2)}
                      opacity={longWinterTile ? 0.78 : 1}
                    />
                  )}
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={count >= 100 ? r * 0.82 : count >= 10 ? r * 1.02 : r * 1.16}
                    fontWeight={700}
                    fill="#fff"
                    className="troop-count bump"
                    key={count}
                  >
                    {count}
                  </text>
                </>
              )}
              {(localBlizzard || longWinterTile) && (
                <CornerBadge x={-corner} y={-corner} r={r * 0.56} fill="#e8f4ff" stroke="#5a8fb8">
                  <MapGlyph name={localBlizzard ? "snowflake" : "lock"} size={r * 0.78} color="#2f5f86" />
                </CornerBadge>
              )}
              {pending > 0 && (
                <g transform={`translate(${corner * 1.1} ${-corner})`} className="reinforce-badge">
                  <rect
                    x={-r * 0.78}
                    y={-r * 0.5}
                    width={r * 1.56}
                    height={r}
                    rx={r * 0.5}
                    fill="#1f7a3a"
                    stroke="#e8ffe9"
                    strokeWidth={r * 0.1}
                  />
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={r * 0.7}
                    fontWeight={700}
                    fill="#f1fff2"
                    className="troop-count"
                  >
                    +{pending}
                  </text>
                </g>
              )}
              {entrenched && (
                <CornerBadge x={-corner} y={corner} r={r * 0.58} fill="#f4efe4" stroke="#1a3d28">
                  <MapGlyph name="shield" size={r * 0.8} color="#2f6b45" />
                </CornerBadge>
              )}
              {landmark && (
                <CornerBadge x={corner * 1.08} y={corner * 1.08} r={r * 0.78} fill="#ffe9a3" stroke="#7a5a12" gold>
                  <MapGlyph name={LANDMARK_ICON[landmark]} size={r * 1.08} color={INK} />
                </CornerBadge>
              )}
            </g>
          );
        })}
      </g>

      {/* Dispatch Replay: marching stacks, clashes, battle bursts, weather. Above everything
          else on the map so the action is never hidden behind a medallion. */}
      <ReplayFxLayer fx={props.replayFx} geom={geom} state={state} bounds={frame} u={u} />

      <g className="ping-layer" pointerEvents="none">
        {props.mapPings.map((ping) => {
          const g = geom.get(ping.territoryId);
          if (!g) return null;
          return (
            <g
              key={`ping-${ping.kind}-${ping.territoryId}`}
              transform={`translate(${g.centroid.x} ${g.centroid.y - r * 2.15})`}
              className="map-ping-mark"
            >
              {/* A little signal flag-pin hovering above the token. */}
              <path
                d={`M0 ${r * 1.02} L${-r * 0.42} ${r * 0.5} H${r * 0.42} Z`}
                fill={CREAM}
                stroke={INK}
                strokeWidth={r * 0.1}
                strokeLinejoin="round"
              />
              <circle r={r * 0.78} fill={CREAM} stroke={INK} strokeWidth={r * 0.12} />
              <MapGlyph name={PING_ICON[ping.kind]} size={r * 0.98} color={PING_COLOR[ping.kind]} />
            </g>
          );
        })}
      </g>
    </>
  );
}

/** Pan and hover never change these props, so the heavy drawing is skipped while they happen. */
export const MapContent = memo(MapContentImpl);

function CornerBadge(props: {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly fill: string;
  readonly stroke: string;
  readonly gold?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <g transform={`translate(${props.x} ${props.y})`}>
      <circle r={props.r} fill={props.fill} stroke={props.stroke} strokeWidth={props.r * (props.gold ? 0.2 : 0.16)} />
      {props.children}
    </g>
  );
}

function OrderArrow(props: {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  readonly arrow: DraftArrow;
  readonly u: number;
}) {
  const { from, to, arrow, u } = props;
  const r = 0.2 * u;
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  // Start at the rim of the origin token; stop short of the target so the head stays visible.
  const t0 = Math.min(0.3, (r * 1.2) / len);
  const tHead = Math.max(t0 + 0.2, 1 - (r * 1.35) / len);
  const tShaft = Math.max(t0 + 0.1, tHead - (r * 0.9) / len);
  const steps = 14;
  let d = "";
  for (let i = 0; i <= steps; i += 1) {
    const p = arrowPointAt(from, to, t0 + ((tShaft - t0) * i) / steps);
    d += `${i === 0 ? "M" : "L"}${p.x} ${p.y} `;
  }
  const base = arrowPointAt(from, to, tShaft);
  const tip = arrowPointAt(from, to, tHead);
  const dx = tip.x - base.x;
  const dy = tip.y - base.y;
  const dl = Math.hypot(dx, dy) || 1;
  const nx = -dy / dl;
  const ny = dx / dl;
  const half = r * 0.62;
  const head = `M${tip.x} ${tip.y} L${base.x + nx * half} ${base.y + ny * half} L${base.x - nx * half} ${base.y - ny * half} Z`;
  const color = arrow.committed ? INK : "#8f2424";
  // The count rides on the outside of the bend, clear of both tokens.
  const apex = arrowPointAt(from, to, 0.5);
  const lift = r * 0.7;
  const mid = { x: apex.x + (-(to.y - from.y) / len) * lift, y: apex.y + ((to.x - from.x) / len) * lift };
  const label = arrow.previewLabel;
  const badgeFill = !arrow.committed
    ? arrow.tone === "good"
      ? "#1f6b3e"
      : arrow.tone === "bad"
        ? "#8f2424"
        : INK
    : INK;
  const badgeR = r * (label && label.length > 2 ? 0.78 : 0.62);
  return (
    <g className={arrow.committed ? "order-arrow" : "order-arrow pending"}>
      <path d={d} fill="none" stroke={CREAM} strokeWidth={r * 0.62} strokeLinecap="round" strokeLinejoin="round" />
      <path d={head} fill={CREAM} stroke={CREAM} strokeWidth={r * 0.34} strokeLinejoin="round" />
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={r * 0.36}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={arrow.committed ? undefined : `${r * 0.6} ${r * 0.45}`}
        className={arrow.committed ? undefined : "arrow-flow"}
      />
      <path d={head} fill={color} stroke={color} strokeWidth={r * 0.08} strokeLinejoin="round" />
      {label && (
        <g transform={`translate(${mid.x} ${mid.y})`}>
          <circle r={badgeR} fill={badgeFill} stroke={CREAM} strokeWidth={r * 0.12} />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={r * 0.76}
            fontWeight={700}
            fill="#fff"
            className="preview-badge"
          >
            {label}
          </text>
        </g>
      )}
    </g>
  );
}

/** The sea: deep water at the edges, a pale shelf hugging every shore, and a few swells. */
const Seascape = memo(function Seascape(props: { readonly frame: Rect; readonly land: string }) {
  const { frame, land } = props;
  const cx = frame.minX + frame.width / 2;
  const cy = frame.minY + frame.height / 2;
  const reach = Math.max(frame.width, frame.height) * 0.78;
  return (
    <g className="seascape" pointerEvents="none">
      <defs>
        <radialGradient id="sea-depth" gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r={reach}>
          <stop offset="0" stopColor="#1d6488" />
          <stop offset="0.55" stopColor="#134d70" />
          <stop offset="1" stopColor="#0a3350" />
        </radialGradient>
        <pattern id="sea-swell" width="1.7" height="1.1" patternUnits="userSpaceOnUse">
          <path
            d="M0.12 0.3 q0.09 -0.07 0.18 0 t0.18 0 M0.95 0.82 q0.09 -0.07 0.18 0 t0.18 0 M1.2 0.22 q0.07 -0.055 0.14 0"
            fill="none"
            stroke="#bfe6f2"
            strokeWidth="0.018"
            strokeLinecap="round"
            opacity="0.2"
          />
        </pattern>
      </defs>
      <rect
        x={frame.minX - OCEAN_BLEED}
        y={frame.minY - OCEAN_BLEED}
        width={frame.width + OCEAN_BLEED * 2}
        height={frame.height + OCEAN_BLEED * 2}
        fill="#0a3350"
      />
      <rect
        x={frame.minX - OCEAN_BLEED}
        y={frame.minY - OCEAN_BLEED}
        width={frame.width + OCEAN_BLEED * 2}
        height={frame.height + OCEAN_BLEED * 2}
        fill="url(#sea-depth)"
      />
      <rect
        x={frame.minX - OCEAN_BLEED}
        y={frame.minY - OCEAN_BLEED}
        width={frame.width + OCEAN_BLEED * 2}
        height={frame.height + OCEAN_BLEED * 2}
        fill="url(#sea-swell)"
      />
      {/* Shallows: three soft bands of lighter water around the land. */}
      <path d={land} fill="none" stroke="#5fb4cf" strokeWidth={0.95} strokeLinejoin="round" opacity={0.13} />
      <path d={land} fill="none" stroke="#74c4d8" strokeWidth={0.58} strokeLinejoin="round" opacity={0.17} />
      <path d={land} fill="none" stroke="#9ad9e2" strokeWidth={0.3} strokeLinejoin="round" opacity={0.26} />
      {/* The land's shadow on the water. */}
      <path d={land} fill="#03192a" opacity={0.5} transform="translate(0.035 0.06)" />
    </g>
  );
});

/** Painted terrain: firs for woods, peaks for mountains, reeds and pools for marsh. */
const TerrainArt = memo(function TerrainArt(props: {
  readonly map: MapGraph;
  readonly geom: ReadonlyMap<TerritoryId, TerritoryGeom>;
}) {
  const sprites = useMemo(() => {
    const all: Sprite[] = [];
    for (const node of props.map.territories) {
      const g = props.geom.get(node.id);
      if (g) all.push(...scatterTerrain(node.id, g.points, g.centroid, node.terrain, TOKEN_CLEARING));
    }
    return all.sort((a, b) => a.y - b.y);
  }, [props.map, props.geom]);
  return (
    <g className="terrain-art" pointerEvents="none">
      {sprites.map((s, i) => (
        <use
          key={i}
          href={`#spr-${s.kind}`}
          transform={`translate(${s.x.toFixed(3)} ${s.y.toFixed(3)}) scale(${(s.flip ? -s.scale : s.scale).toFixed(2)} ${s.scale.toFixed(2)})`}
        />
      ))}
    </g>
  );
});

/** Terrain drawings, each about a tenth of a map unit, standing on its own origin. */
function SpriteDefs() {
  return (
    <>
      <g id="spr-fir">
        <ellipse cx="0.02" cy="0.004" rx="0.06" ry="0.02" fill="rgba(24, 34, 22, 0.28)" />
        <rect x="-0.009" y="-0.034" width="0.018" height="0.036" fill="#5b4126" />
        <path d="M-0.064 -0.026 L0 -0.118 L0.064 -0.026 Z" fill="#2f5f43" stroke="#17301f" strokeWidth="0.007" strokeLinejoin="round" />
        <path d="M0 -0.118 L0.064 -0.026 H0 Z" fill="rgba(10, 30, 20, 0.32)" />
        <path d="M-0.047 -0.082 L0 -0.172 L0.047 -0.082 Z" fill="#3b7450" stroke="#17301f" strokeWidth="0.007" strokeLinejoin="round" />
        <path d="M0 -0.172 L0.047 -0.082 H0 Z" fill="rgba(10, 30, 20, 0.3)" />
        <path d="M-0.02 -0.133 L0 -0.172 L0.02 -0.133 Q0.01 -0.124 0 -0.132 Q-0.01 -0.124 -0.02 -0.133 Z" fill="#f6fbfd" />
        <path d="M-0.04 -0.06 Q-0.02 -0.05 -0.004 -0.062" fill="none" stroke="#f6fbfd" strokeWidth="0.011" strokeLinecap="round" opacity="0.9" />
      </g>
      <g id="spr-peak">
        <ellipse cx="0.02" cy="0.004" rx="0.16" ry="0.028" fill="rgba(30, 28, 22, 0.24)" />
        <path
          d="M-0.15 0 L-0.03 -0.2 L0.025 -0.125 L0.07 -0.165 L0.16 0 Z"
          fill="#9a9080"
          stroke="#3d362c"
          strokeWidth="0.009"
          strokeLinejoin="round"
        />
        <path d="M-0.03 -0.2 L0.025 -0.125 L0.07 -0.165 L0.16 0 H0.03 L-0.005 -0.09 Z" fill="rgba(46, 38, 30, 0.36)" />
        <path d="M-0.03 -0.2 L-0.072 -0.13 L-0.044 -0.142 L-0.02 -0.112 L0.002 -0.14 L0.025 -0.125 Z" fill="#fbfdfe" />
        <path d="M0.07 -0.165 L0.045 -0.132 L0.068 -0.14 L0.092 -0.122 Z" fill="#eef4f8" />
      </g>
      <g id="spr-reeds">
        <path
          d="M-0.02 0 Q-0.03 -0.05 -0.04 -0.085 M0 0 Q0 -0.06 0.004 -0.105 M0.02 0 Q0.032 -0.045 0.05 -0.075 M-0.008 0 Q-0.012 -0.03 -0.02 -0.05"
          fill="none"
          stroke="#56683a"
          strokeWidth="0.011"
          strokeLinecap="round"
        />
        <path d="M-0.04 -0.085 v-0.03 M0.004 -0.105 v-0.034 M0.05 -0.075 v-0.028" stroke="#6a4424" strokeWidth="0.019" strokeLinecap="round" />
      </g>
      <g id="spr-pond">
        <ellipse cx="0" cy="-0.02" rx="0.082" ry="0.034" fill="#6eaecb" stroke="#2f6481" strokeWidth="0.009" />
        <path d="M-0.045 -0.027 q0.02 -0.012 0.04 0 M0.004 -0.012 q0.018 -0.01 0.036 0" fill="none" stroke="#e0f3fa" strokeWidth="0.008" strokeLinecap="round" />
        <path d="M0.064 -0.02 Q0.068 -0.06 0.062 -0.09 M0.08 -0.016 Q0.088 -0.05 0.096 -0.07" fill="none" stroke="#56683a" strokeWidth="0.01" strokeLinecap="round" />
      </g>
      <g id="spr-grass">
        <path
          d="M-0.018 0 L-0.03 -0.036 M0 0 L0 -0.046 M0.018 0 L0.032 -0.034"
          fill="none"
          stroke="rgba(92, 96, 44, 0.5)"
          strokeWidth="0.01"
          strokeLinecap="round"
        />
      </g>
    </>
  );
}

/** A timber (or, in a Deep Freeze, ice) bridge seen from above, lying along the x axis. */
function BridgeMark(props: { readonly icy: boolean }) {
  const deck = props.icy ? "#f1faff" : "#c79c66";
  const plank = props.icy ? "#9fd0ea" : "#8c633a";
  const rail = props.icy ? "#3f7fa6" : "#2c1e12";
  const planks = [-0.11, -0.077, -0.044, -0.011, 0.022, 0.055, 0.088, 0.121];
  return (
    <g className={props.icy ? "ice-bridge-active" : undefined}>
      <rect x={-0.15} y={-0.056} width={0.32} height={0.13} rx={0.02} fill="rgba(8, 16, 26, 0.34)" />
      <rect x={-0.16} y={-0.075} width={0.32} height={0.15} rx={0.022} fill={rail} />
      <rect x={-0.16} y={-0.052} width={0.32} height={0.104} fill={deck} />
      {planks.map((x) => (
        <path key={x} d={`M${x} -0.052 V0.052`} stroke={plank} strokeWidth={0.009} />
      ))}
      <rect x={-0.16} y={-0.075} width={0.32} height={0.15} rx={0.022} fill="none" stroke={CREAM} strokeWidth={0.012} opacity={0.85} />
    </g>
  );
}

/** No way across: a frozen river in ordinary weather. Pulses when the ice is about to set. */
function ClosedSign(props: { readonly forecast: boolean }) {
  if (props.forecast) {
    return (
      <g className="ice-forecast">
        <circle r={0.105} fill="#0b3a5c" stroke="#eaf6ff" strokeWidth={0.022} strokeDasharray="0.045 0.03" />
        <MapGlyph name="snowflake" size={0.14} color="#eaf6ff" />
      </g>
    );
  }
  return (
    <g>
      <circle r={0.092} fill="#b3261e" stroke={CREAM} strokeWidth={0.024} />
      <rect x={-0.054} y={-0.016} width={0.108} height={0.032} rx={0.008} fill={CREAM} />
    </g>
  );
}

/** One badge in the middle of a sea lane: a boat when open, a red cross when blockaded. */
function LaneBadge(props: { readonly blocked: boolean; readonly warning: boolean }) {
  if (props.blocked) {
    return (
      <g>
        <circle r={0.115} fill="#b3261e" stroke={CREAM} strokeWidth={0.024} />
        <path d="M-0.045 -0.045 L0.045 0.045 M0.045 -0.045 L-0.045 0.045" stroke={CREAM} strokeWidth={0.032} strokeLinecap="round" />
      </g>
    );
  }
  return (
    <g>
      {props.warning && (
        <circle r={0.16} fill="none" stroke="#ff7a70" strokeWidth={0.026} strokeDasharray="0.05 0.035" className="blockade-forecast" />
      )}
      <circle r={0.115} fill="#f4ecd4" stroke="#0e1c29" strokeWidth={0.022} />
      <MapGlyph name="boat" size={0.17} color="#0b3a5c" />
    </g>
  );
}
