import { Fragment, createContext, useContext, useEffect, useState } from "react";
import type {
  BattleSide,
  CasualtySide,
  DispatchEvent,
  MatchState,
  PlayerId,
  TerritoryId,
} from "@winter-quarters/core-sim";
import { CARDS } from "@winter-quarters/core-sim";
import type { BeatKind, RevealedMarch } from "../game/dispatchReplay";
import { FACTION_THEMES } from "../theme/factions";
import { curvedArrowPath, type TerritoryGeom } from "./geometry";

/** One beat of the Dispatch Replay: what to act out, and for how long. */
export interface ReplayFx {
  /** Unique per beat (not per event index), so repeats across rounds still restart. */
  readonly key: number;
  readonly kind: BeatKind;
  /** The events shown together in this beat (several for routine ones, one for a fight). */
  readonly events: readonly DispatchEvent[];
  /** For the opening beat: every march in the round, drawn at once. */
  readonly marches: readonly RevealedMarch[];
  /** After the opening beat: columns still waiting on their arrows while this beat plays. */
  readonly pending: readonly RevealedMarch[];
  readonly beatMs: number;
}

interface Pt {
  readonly x: number;
  readonly y: number;
}

interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly width: number;
  readonly height: number;
}

interface ReplayFxLayerProps {
  readonly fx: ReplayFx | null;
  readonly geom: ReadonlyMap<TerritoryId, TerritoryGeom>;
  readonly state: MatchState;
  readonly bounds: Bounds;
  /** Badge scale shared with the map tokens, so replay pieces match what they land on. */
  readonly u?: number;
}

const FxScale = createContext(1);

const FONT = "Source Sans 3, sans-serif";
const INK = "#10202f";
const CREAM = "#fff6dc";

// ---------------------------------------------------------------------------------------
// Tiny animation helpers. Everything on screen is a pure function of `t` (0..1 across the
// beat), so a beat always plays identically and never depends on frame timing.
// ---------------------------------------------------------------------------------------

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Progress of `t` through the window [a, b], clamped to 0..1. */
const seg = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const easeOut = (p: number) => 1 - (1 - p) ** 3;
const easeIn = (p: number) => p * p;
const easeInOut = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
const easeOutBack = (p: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (p - 1) ** 3 + c1 * (p - 1) ** 2;
};
/** 0 → 1 over the first `inEnd` of the window, hold, then 1 → 0 after `outStart`. */
const envelope = (p: number, inEnd: number, outStart: number) =>
  p <= 0 || p >= 1 ? 0 : p < inEnd ? p / inEnd : p > outStart ? (1 - p) / (1 - outStart) : 1;
const lerp = (a: Pt, b: Pt, e: number): Pt => ({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e });

function playerColors(state: MatchState, playerId: PlayerId | null): { fill: string; stroke: string } {
  const faction = playerId ? state.players.find((p) => p.playerId === playerId)?.faction : undefined;
  const theme = faction ? FACTION_THEMES[faction] : null;
  return { fill: theme?.medallion ?? "#5b6770", stroke: theme?.stroke ?? "#f4efe4" };
}

/** Point on the same bowed curve `curvedArrowPath` draws. */
function arrowPoint(from: Pt, to: Pt, e: number): Pt {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const off = Math.min(0.55, len * 0.28);
  const cx = mx + (-dy / len) * off;
  const cy = my + (dx / len) * off;
  const u = 1 - e;
  return {
    x: u * u * from.x + 2 * u * e * cx + e * e * to.x,
    y: u * u * from.y + 2 * u * e * cy + e * e * to.y,
  };
}

const STAR_POINTS = Array.from({ length: 16 }, (_, i) => {
  const angle = (i / 16) * Math.PI * 2;
  const r = i % 2 === 0 ? 1 : 0.55;
  return `${(Math.cos(angle) * r).toFixed(3)},${(Math.sin(angle) * r).toFixed(3)}`;
}).join(" ");

// ---------------------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------------------

function Ripple(props: { at: Pt; p: number; color: string; maxR: number; width?: number }) {
  const { at, p, color, maxR } = props;
  if (p <= 0 || p >= 1) return null;
  return (
    <circle
      cx={at.x}
      cy={at.y}
      r={0.12 + easeOut(p) * maxR}
      fill="none"
      stroke={color}
      strokeWidth={props.width ?? 3.5}
      vectorEffect="non-scaling-stroke"
      opacity={(1 - p) * 0.95}
    />
  );
}

function FloatText(props: { at: Pt; p: number; text: string; color: string; size?: number }) {
  const { at, p } = props;
  const u = useContext(FxScale);
  const opacity = envelope(p, 0.2, 0.7);
  if (opacity <= 0) return null;
  return (
    <text
      x={at.x}
      y={at.y - easeOut(p) * 0.4 * u}
      textAnchor="middle"
      fontSize={(props.size ?? 0.27) * u}
      fontWeight={800}
      fontFamily={FONT}
      fill={props.color}
      stroke={INK}
      strokeWidth={0.06 * u}
      strokeLinejoin="round"
      paintOrder="stroke"
      opacity={opacity}
    >
      {props.text}
    </text>
  );
}

function Token(props: {
  at: Pt;
  fill: string;
  stroke: string;
  label: string | number;
  scale?: number;
  opacity?: number;
}) {
  const u = useContext(FxScale);
  const opacity = props.opacity ?? 1;
  if (opacity <= 0) return null;
  return (
    <g transform={`translate(${props.at.x} ${props.at.y}) scale(${(props.scale ?? 1) * u})`} opacity={opacity}>
      <circle r={0.2} fill={props.fill} stroke={props.stroke} strokeWidth={0.05} />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={0.2}
        fontWeight={800}
        fontFamily={FONT}
        fill="#fff"
      >
        {props.label}
      </text>
    </g>
  );
}

function Burst(props: { at: Pt; p: number; color: string; size: number }) {
  const { at, p } = props;
  const u = useContext(FxScale);
  if (p <= 0 || p >= 1) return null;
  const grow = easeOut(clamp01(p / 0.5)) * u;
  const opacity = p < 0.45 ? 1 : (1 - p) / 0.55;
  return (
    <g transform={`translate(${at.x} ${at.y}) rotate(${p * 28})`} opacity={opacity}>
      <polygon
        points={STAR_POINTS}
        transform={`scale(${props.size * grow})`}
        fill={props.color}
        stroke={CREAM}
        strokeWidth={0.05}
        strokeLinejoin="round"
        opacity={0.92}
      />
      <circle r={props.size * grow * 0.4} fill={CREAM} opacity={0.9} />
    </g>
  );
}

function Banner(props: { at: Pt; p: number; text: string; fill: string }) {
  const { at, p } = props;
  const opacity = envelope(p, 0.14, 0.86);
  if (opacity <= 0) return null;
  const u = useContext(FxScale);
  const scale = easeOutBack(clamp01(p / 0.2)) * u;
  const width = 0.4 + props.text.length * 0.16;
  return (
    <g transform={`translate(${at.x} ${at.y}) scale(${scale})`} opacity={opacity}>
      <rect
        x={-width / 2}
        y={-0.2}
        width={width}
        height={0.4}
        rx={0.2}
        fill={props.fill}
        stroke={CREAM}
        strokeWidth={0.04}
      />
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={0.21}
        fontWeight={800}
        letterSpacing={0.03}
        fontFamily={FONT}
        fill="#fff"
      >
        {props.text}
      </text>
    </g>
  );
}

// ---------------------------------------------------------------------------------------
// The layer
// ---------------------------------------------------------------------------------------

export function ReplayFxLayer(props: ReplayFxLayerProps) {
  const { fx } = props;
  const [clock, setClock] = useState({ key: -1, t: 0 });

  useEffect(() => {
    if (!fx) return;
    let frameId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = clamp01((now - start) / fx.beatMs);
      setClock({ key: fx.key, t });
      if (t < 1) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [fx?.key, fx?.beatMs]);

  if (!fx) return null;
  // Until the first frame of a new beat lands, treat it as t = 0 rather than the last beat's end.
  const t = clock.key === fx.key ? clock.t : 0;

  return (
    <g className="replay-fx" pointerEvents="none">
      <FxScale.Provider value={props.u ?? 1}>
        {fx.kind === "reveal" ? (
          <OrdersReveal marches={fx.marches} t={t} layer={props} />
        ) : (
          <>
            {fx.pending.map((march, index) => (
              <MarchArrow key={`wait-${index}`} march={march} draw={1} pop={1} opacity={0.82} layer={props} />
            ))}
            {fx.events.map((event, index) => (
              <Fragment key={index}>{renderEvent(event, t, props)}</Fragment>
            ))}
          </>
        )}
      </FxScale.Provider>
    </g>
  );
}

/** How far along its arrow a column waits until its turn comes. */
const PARK = 0.34;
/** How far along the curve the arrow is drawn; the head stops short of the target's badge. */
const REACH = 0.8;

/**
 * One ordered march: the arrow, and the column standing on it. `draw` runs 0 to 1 as the
 * arrow is drawn out of its territory; `chip` moves the column along from where it waits.
 */
function MarchArrow(props: {
  march: Pick<RevealedMarch, "playerId" | "fromId" | "toId" | "troops">;
  draw: number;
  /** Scale of the column's badge as it steps out, 0 to 1. */
  pop: number;
  opacity: number;
  layer: ReplayFxLayerProps;
  /** Hide the waiting column when the beat is moving it itself. */
  bare?: boolean;
}) {
  const { march, draw, layer } = props;
  const u = useContext(FxScale);
  if (props.opacity <= 0) return null;
  const from = layer.geom.get(march.fromId)?.centroid;
  const to = layer.geom.get(march.toId)?.centroid;
  if (!from || !to) return null;
  const colors = playerColors(layer.state, march.playerId);
  const d = curvedArrowPath(from, to);
  const head = arrowPoint(from, to, REACH * draw);
  const behind = arrowPoint(from, to, Math.max(0, REACH * draw - 0.06));
  const angle = (Math.atan2(head.y - behind.y, head.x - behind.x) * 180) / Math.PI;
  return (
    <g opacity={props.opacity}>
      <path d={d} pathLength={1} fill="none" stroke={CREAM} strokeWidth={0.17 * u} strokeLinecap="round" strokeDasharray={`${REACH * draw} 1`} />
      <path d={d} pathLength={1} fill="none" stroke={colors.fill} strokeWidth={0.1 * u} strokeLinecap="round" strokeDasharray={`${REACH * draw} 1`} />
      {draw > 0.05 && (
        <polygon
          points="0.17,0 -0.09,-0.13 -0.09,0.13"
          transform={`translate(${head.x} ${head.y}) rotate(${angle}) scale(${u})`}
          fill={colors.fill}
          stroke={CREAM}
          strokeWidth={0.035}
          strokeLinejoin="round"
        />
      )}
      {!props.bare && (
        <Token at={arrowPoint(from, to, PARK * draw)} fill={colors.fill} stroke={colors.stroke} label={march.troops} scale={0.85 * props.pop} />
      )}
    </g>
  );
}

/**
 * The opening beat: every commander's marches appear on the map in the same instant, and
 * each column steps out of its territory onto its arrow. They stay there, in view, until
 * the beat that plays each one out.
 */
function OrdersReveal(props: { marches: readonly RevealedMarch[]; t: number; layer: ReplayFxLayerProps }) {
  const { marches, t, layer } = props;
  const draw = easeInOut(seg(t, 0.06, 0.55));
  return (
    <>
      {marches.map((march, index) => (
        <MarchArrow
          key={index}
          march={march}
          draw={draw}
          pop={easeOutBack(seg(t, 0.02, 0.22))}
          opacity={0.82 + 0.18 * (1 - seg(t, 0.7, 1))}
          layer={layer}
        />
      ))}
    </>
  );
}

/** A flash over the whole theater when a fight is decided. */
function Flash(props: { p: number; bounds: Bounds; strength: number }) {
  const opacity = envelope(props.p, 0.25, 0.3) * props.strength;
  if (opacity <= 0) return null;
  const { bounds } = props;
  return (
    <rect
      x={bounds.minX - bounds.width}
      y={bounds.minY - bounds.height}
      width={bounds.width * 3}
      height={bounds.height * 3}
      fill="#fff4d6"
      opacity={opacity}
    />
  );
}

/** Sparks thrown out from the middle of a fight. Positions are fixed, not random. */
function Sparks(props: { at: Pt; p: number; color: string; count: number }) {
  const { at, p } = props;
  const u = useContext(FxScale);
  if (p <= 0 || p >= 1) return null;
  const reach = easeOut(p);
  return (
    <g opacity={1 - p * p}>
      {Array.from({ length: props.count }, (_, i) => {
        const angle = (i / props.count) * Math.PI * 2 + (i % 2) * 0.35;
        const far = (0.45 + ((i * 0.618) % 1) * 0.55) * reach * u;
        return (
          <circle
            key={i}
            cx={at.x + Math.cos(angle) * far}
            cy={at.y + Math.sin(angle) * far + p * p * 0.25 * u}
            r={(0.035 + (i % 3) * 0.012) * u}
            fill={i % 2 === 0 ? props.color : CREAM}
          />
        );
      })}
    </g>
  );
}

function renderEvent(event: DispatchEvent, t: number, props: ReplayFxLayerProps) {
  const { geom, state } = props;
  const at = (id: TerritoryId): Pt | null => geom.get(id)?.centroid ?? null;

  switch (event.type) {
    case "EVENT_CARD": {
      const c = at(event.territoryId);
      if (!c) return null;
      return (
        <>
          <Ripple at={c} p={seg(t, 0.02, 0.6)} color="#ffe9a3" maxR={0.7} />
          <Ripple at={c} p={seg(t, 0.18, 0.85)} color="#ffe9a3" maxR={1.1} width={2.5} />
          <FloatText at={c} p={seg(t, 0.05, 1)} text={CARDS[event.card].name} color="#ffe9a3" />
        </>
      );
    }
    case "EVENT_ENTRENCH": {
      const c = at(event.territoryId);
      if (!c) return null;
      const moundP = seg(t, 0.08, 0.4);
      const moundOpacity = envelope(seg(t, 0.08, 1), 0.1, 0.78);
      return (
        <>
          <Ripple at={c} p={seg(t, 0.05, 0.8)} color="#d9b45a" maxR={0.6} />
          <Ripple at={c} p={seg(t, 0.2, 0.95)} color="#d9b45a" maxR={0.9} />
          {moundOpacity > 0 && (
            <g
              transform={`translate(${c.x} ${c.y - 0.4}) scale(${easeOutBack(moundP)})`}
              opacity={moundOpacity}
            >
              <path
                d="M-0.3 0.1 Q-0.16 -0.24 0 -0.22 Q0.16 -0.24 0.3 0.1 Z"
                fill="#8a6a3a"
                stroke="#3b2c16"
                strokeWidth={0.035}
                strokeLinejoin="round"
              />
              <path d="M-0.18 -0.02 H0.18 M-0.12 0.05 H0.12" stroke="#c9a867" strokeWidth={0.03} strokeLinecap="round" />
            </g>
          )}
          <FloatText at={{ x: c.x, y: c.y - 0.5 }} p={seg(t, 0.35, 1)} text="Dug in" color="#f6e7b8" />
        </>
      );
    }

    case "EVENT_REINFORCE": {
      const c = at(event.territoryId);
      if (!c) return null;
      const colors = playerColors(state, event.playerId);
      const fall = seg(t, 0, 0.4);
      const landed = c.y - 0.42;
      const y = landed - 0.9 * (1 - easeIn(fall));
      return (
        <>
          <Token
            at={{ x: c.x, y }}
            fill={colors.fill}
            stroke={colors.stroke}
            label={event.troopCount}
            scale={0.7 + 0.3 * easeOut(fall)}
            opacity={fall <= 0 ? 0 : 1 - seg(t, 0.6, 0.82)}
          />
          <Ripple at={c} p={seg(t, 0.38, 0.9)} color={colors.stroke} maxR={0.75} />
          <FloatText
            at={{ x: c.x, y: c.y - 0.15 }}
            p={seg(t, 0.4, 1)}
            text={`+${event.troopCount}`}
            color="#c6f0cb"
          />
        </>
      );
    }

    case "EVENT_BORDER_CLASH": {
      const a = at(event.territoryA);
      const b = at(event.territoryB);
      if (!a || !b) return null;
      const mid = lerp(a, b, 0.5);
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      const gap = 0.22;
      const stopA = { x: mid.x - u.x * gap, y: mid.y - u.y * gap };
      const stopB = { x: mid.x + u.x * gap, y: mid.y + u.y * gap };
      const run = easeInOut(seg(t, 0.05, 0.42));
      const tokenOpacity = 1 - seg(t, 0.44, 0.6);
      const waitA = arrowPoint(a, b, PARK);
      const waitB = arrowPoint(b, a, PARK);
      const arrows = 0.82 * (1 - seg(t, 0.2, 0.44));
      const colA = playerColors(state, event.sideA.playerId);
      const colB = playerColors(state, event.sideB.playerId);
      const mutual = event.result === "mutual_annihilation";
      return (
        <>
          <MarchArrow march={{ playerId: event.sideA.playerId, fromId: event.territoryA, toId: event.territoryB, troops: 0 }} draw={1} pop={1} opacity={arrows} layer={props} bare />
          <MarchArrow march={{ playerId: event.sideB.playerId, fromId: event.territoryB, toId: event.territoryA, troops: 0 }} draw={1} pop={1} opacity={arrows} layer={props} bare />
          <Token at={lerp(waitA, stopA, run)} fill={colA.fill} stroke={colA.stroke} label={event.sideA.troopsIn} scale={0.85 + 0.15 * run} opacity={tokenOpacity} />
          <Token at={lerp(waitB, stopB, run)} fill={colB.fill} stroke={colB.stroke} label={event.sideB.troopsIn} scale={0.85 + 0.15 * run} opacity={tokenOpacity} />
          <Flash
            p={seg(t, 0.38, 0.6)}
            bounds={props.bounds}
            strength={Math.min(0.34, 0.1 + (event.sideA.losses + event.sideB.losses) * 0.025)}
          />
          <Burst at={mid} p={seg(t, 0.4, 0.82)} color={mutual ? "#e0553c" : "#f3c64f"} size={0.5} />
          <Sparks
            at={mid}
            p={seg(t, 0.42, 0.95)}
            color={mutual ? "#e0553c" : "#f3c64f"}
            count={Math.min(18, 6 + event.sideA.losses + event.sideB.losses)}
          />
          <Ripple at={mid} p={seg(t, 0.45, 0.95)} color={CREAM} maxR={0.7} />
          {lossFloat(event.sideA, { x: mid.x - u.x * 0.42, y: mid.y - u.y * 0.42 - 0.2 }, t, 0.52, "#ffb199")}
          {lossFloat(event.sideB, { x: mid.x + u.x * 0.42, y: mid.y + u.y * 0.42 - 0.2 }, t, 0.58, "#ffb199")}
          {mutual && <Banner at={{ x: mid.x, y: mid.y - 0.7 }} p={seg(t, 0.55, 1)} text="BOTH WIPED OUT" fill="#9b3b2c" />}
        </>
      );
    }

    case "EVENT_MARCH_ARRIVE": {
      const from = at(event.fromId);
      const to = at(event.toId);
      if (!from || !to) return null;
      const colors = playerColors(state, event.playerId);
      const travel = easeInOut(seg(t, 0.05, 0.72));
      const pos = arrowPoint(from, to, PARK + (1 - PARK) * travel);
      return (
        <>
          <MarchArrow
            march={{ playerId: event.playerId, fromId: event.fromId, toId: event.toId, troops: 0 }}
            draw={1}
            pop={1}
            opacity={0.82 * (1 - seg(t, 0.45, 0.8))}
            layer={props}
            bare
          />
          <Token
            at={pos}
            fill={colors.fill}
            stroke={colors.stroke}
            label={event.troopCount}
            scale={0.85 + 0.15 * travel}
            opacity={1 - seg(t, 0.76, 0.9)}
          />
          <Ripple at={to} p={seg(t, 0.7, 1)} color={colors.stroke} maxR={0.7} />
          <FloatText at={{ x: to.x, y: to.y - 0.15 }} p={seg(t, 0.72, 1)} text={`+${event.troopCount}`} color="#c6f0cb" />
        </>
      );
    }

    case "EVENT_BATTLE_RESULT": {
      const c = at(event.territoryId);
      if (!c) return null;
      const attackers = event.sides.filter((s) => s.fromTerritoryId !== null);
      const defenders = event.sides.filter((s) => s.fromTerritoryId === null);
      const burstColor =
        event.result === "capture" ? "#f3c64f" : event.result === "bounce" ? "#e0553c" : "#8fb7d9";
      const winner = playerColors(state, event.ownerId);
      const banner =
        event.result === "capture"
          ? { text: "CAPTURED", fill: winner.fill }
          : event.result === "bounce"
            ? { text: "BOUNCED", fill: "#9b3b2c" }
            : { text: "HELD", fill: "#3d5a73" };
      const march = easeIn(seg(t, 0.03, 0.34));
      const tokenOpacity = 1 - seg(t, 0.36, 0.5);
      const ringColor =
        event.result === "capture" ? winner.stroke : event.result === "bounce" ? "#ff8a6e" : "#a9d0f0";
      return (
        <>
          {attackers.map((side, i) => {
            const from = side.fromTerritoryId ? at(side.fromTerritoryId) : null;
            if (!from) return null;
            const len = Math.hypot(from.x - c.x, from.y - c.y) || 1;
            // Stop just short of the tile centre, on the side the attackers came from.
            const stop = {
              x: c.x + ((from.x - c.x) / len) * 0.3,
              y: c.y + ((from.y - c.y) / len) * 0.3 + i * 0.05,
            };
            const colors = playerColors(state, side.playerId);
            return (
              <Fragment key={`atk-${side.fromTerritoryId}-${i}`}>
                {side.playerId !== null && side.fromTerritoryId !== null && (
                  <MarchArrow
                    march={{ playerId: side.playerId, fromId: side.fromTerritoryId, toId: event.territoryId, troops: 0 }}
                    draw={1}
                    pop={1}
                    opacity={0.82 * (1 - seg(t, 0.12, 0.36))}
                    layer={props}
                    bare
                  />
                )}
                <Token
                  at={lerp(arrowPoint(from, c, PARK), stop, march)}
                  fill={colors.fill}
                  stroke={colors.stroke}
                  label={side.troopsIn}
                  scale={0.85 + 0.15 * march}
                  opacity={tokenOpacity}
                />
              </Fragment>
            );
          })}
          {defenders.map((side, i) => {
            const colors = playerColors(state, side.playerId);
            return (
              <Token
                key={`def-${i}`}
                at={{ x: c.x, y: c.y - 0.05 }}
                fill={colors.fill}
                stroke={colors.stroke}
                label={side.troopsIn}
                scale={0.8 + 0.2 * easeOutBack(seg(t, 0, 0.18))}
                opacity={t < 0.01 ? 0 : tokenOpacity}
              />
            );
          })}
          <Flash
            p={seg(t, 0.3, 0.52)}
            bounds={props.bounds}
            strength={Math.min(0.34, 0.1 + event.sides.reduce((sum, side) => sum + side.losses, 0) * 0.025)}
          />
          <Burst at={c} p={seg(t, 0.32, 0.76)} color={burstColor} size={0.62} />
          <Sparks
            at={c}
            p={seg(t, 0.34, 0.9)}
            color={burstColor}
            count={Math.min(18, 6 + event.sides.reduce((sum, side) => sum + side.losses, 0))}
          />
          <Ripple at={c} p={seg(t, 0.5, 1)} color={ringColor} maxR={0.9} />
          {event.result === "capture" && (
            <Ripple at={c} p={seg(t, 0.6, 1)} color={winner.fill} maxR={1.2} width={5} />
          )}
          {event.sides.map((side, i) => {
            if (side.losses <= 0) return null;
            const slots: readonly Pt[] = [
              { x: -0.5, y: -0.3 },
              { x: 0.5, y: -0.3 },
              { x: 0, y: 0.5 },
              { x: 0, y: -0.78 },
            ];
            const slot = slots[i % slots.length] as Pt;
            return (
              <FloatText
                key={`loss-${i}`}
                at={{ x: c.x + slot.x, y: c.y + slot.y }}
                p={seg(t, 0.42 + i * 0.07, 1)}
                text={`−${side.losses}`}
                color={side.fromTerritoryId === null ? "#9ad0ff" : "#ffb199"}
              />
            );
          })}
          <Banner at={{ x: c.x, y: c.y - 0.72 }} p={seg(t, 0.58, 1)} text={banner.text} fill={banner.fill} />
        </>
      );
    }

    case "EVENT_WEATHER_SHIFT": {
      // A territory under both a blizzard and the Long Winter is marked once.
      const affected = [
        ...new Set(event.activeHazards.flatMap((h) => ("territoryIds" in h ? [...h.territoryIds] : []))),
      ];
      return (
        <>
          <Snowfall t={t} bounds={props.bounds} />
          {affected.slice(0, 10).map((id, i) => {
            const c = at(id);
            if (!c) return null;
            return (
              <Ripple
                key={`snow-${id}`}
                at={c}
                p={seg(t, 0.15 + i * 0.04, 0.85 + Math.min(i, 5) * 0.02)}
                color="#d7ecff"
                maxR={0.85}
              />
            );
          })}
        </>
      );
    }

    default:
      return null;
  }
}

function lossFloat(side: CasualtySide | BattleSide, at: Pt, t: number, start: number, color: string) {
  if (side.losses <= 0) return null;
  return <FloatText at={at} p={seg(t, start, 1)} text={`−${side.losses}`} color={color} />;
}

/** A gentle flurry drifting down across the whole theater. Positions are fixed, not random. */
function Snowfall(props: { t: number; bounds: Bounds }) {
  const { t, bounds } = props;
  const fade = envelope(t, 0.12, 0.8);
  if (fade <= 0) return null;
  return (
    <g opacity={fade * 0.9}>
      {Array.from({ length: 26 }, (_, i) => {
        const lane = (i * 0.6180339887) % 1;
        const phase = (i * 0.3819660113 + 0.13) % 1;
        const fall = (t * 0.9 + phase) % 1;
        const x = bounds.minX + lane * bounds.width + Math.sin(fall * 9 + i) * 0.12;
        const y = bounds.minY + fall * bounds.height;
        return (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={0.03 + (i % 3) * 0.012}
            fill="#f4f9ff"
            stroke="#9fc4e4"
            strokeWidth={0.008}
          />
        );
      })}
    </g>
  );
}
