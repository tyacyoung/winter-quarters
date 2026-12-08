import type { MapGraph, MapPing, MatchState, PlayerId, TerritoryId } from "@winter-quarters/core-sim";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from "react";
import {
  LANDMARK_EFFECT,
  LANDMARK_LABEL,
  TERRAIN_LABEL,
  fogRange,
  territoryInfo,
  type FogBand,
} from "../game/describe";
import { chosenRing, currentStanding, ringStyle } from "../game/rewards";
import { FACTION_THEMES } from "../theme/factions";
import { Icon } from "../ui/icons";
import {
  bestQuarterTurn,
  buildTerritoryIndex,
  hitTestTerritory,
  mapFrame,
  type QuarterTurn,
  type Rect,
} from "./geometry";
import { MapContent, type DraftArrow, type TargetKind } from "./MapContent";
import type { ReplayFx } from "./ReplayFxLayer";

export type { DraftArrow, TargetKind } from "./MapContent";

/** What the rest of the interface can ask the map to do (keyboard shortcuts, menus). */
export interface MapViewHandle {
  zoomBy(factor: number): void;
  resetView(): void;
  toggleTurn(): void;
}

interface MapViewProps {
  readonly ref?: Ref<MapViewHandle>;
  /** Moving weather and water on the board. */
  readonly effects?: boolean;
  /** Draw each faction's tokens in its own shape. */
  readonly shapes?: boolean;
  readonly map: MapGraph;
  readonly state: MatchState;
  /** The commander looking at the map, for "You" wording in the hover card. */
  readonly you: PlayerId | null;
  readonly selectedId: TerritoryId | null;
  readonly targets: ReadonlyMap<TerritoryId, TargetKind>;
  readonly draftArrows: readonly DraftArrow[];
  readonly mapPings: readonly MapPing[];
  readonly reinforceById: ReadonlyMap<TerritoryId, number>;
  readonly entrenchIds: ReadonlySet<TerritoryId>;
  /** Wilderness Fog bands. Tiles listed here show Low/Med/High instead of a count. */
  readonly fogBands?: Readonly<Record<string, FogBand>>;
  /** The Dispatch Replay beat to act out on the map (null outside the replay). */
  readonly replayFx: ReplayFx | null;
  /** Whether a tap does something right now. Only changes the cursor. */
  readonly interactive: boolean;
  /** When this changes, the camera eases back to the whole map (used before a replay). */
  readonly homeToken?: string | number | null;
  /** During a replay: territories to close in on (a fight), or null for the whole map. */
  readonly focusIds?: readonly TerritoryId[] | null;
  readonly onTapTerritory: (id: TerritoryId) => void;
  readonly onTapWater: () => void;
}

interface Camera {
  /** Zoom relative to "whole map fits": 1 is fully zoomed out. */
  readonly k: number;
  /** Offset of the view centre from the frame centre, in map units. */
  readonly ox: number;
  readonly oy: number;
}

interface View {
  readonly frame: Rect;
  readonly width: number;
  readonly height: number;
  /** Pixels per map unit when the whole map fits. */
  readonly fit: number;
}

const HOME: Camera = { k: 1, ox: 0, oy: 0 };
const MAX_ZOOM = 3.5;
const EMPTY_FRAME: Rect = { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keep the zoom in range and the map on the table: it can never be dragged out of sight. */
function clampCamera(camera: Camera, view: View): Camera {
  const k = clamp(camera.k, 1, MAX_ZOOM);
  const scale = view.fit * k;
  const maxX = Math.max(0, (view.frame.width - view.width / scale) / 2);
  const maxY = Math.max(0, (view.frame.height - view.height / scale) / 2);
  return { k, ox: clamp(camera.ox, -maxX, maxX), oy: clamp(camera.oy, -maxY, maxY) };
}

/** Zoom to `k` while keeping the map point under screen position (sx, sy) where it is. */
function zoomAt(camera: Camera, view: View, sx: number, sy: number, k: number): Camera {
  const next = clamp(k, 1, MAX_ZOOM);
  const s1 = view.fit * camera.k;
  const s2 = view.fit * next;
  const dx = sx - view.width / 2;
  const dy = sy - view.height / 2;
  return clampCamera(
    { k: next, ox: camera.ox + dx / s1 - dx / s2, oy: camera.oy + dy / s1 - dy / s2 },
    view,
  );
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface Gesture {
  mode: "idle" | "tap" | "pan" | "pinch";
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  pinchDist: number;
  pinchMidX: number;
  pinchMidY: number;
}

export function MapView(props: MapViewProps) {
  const { map, state, onTapTerritory, onTapWater } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // --- Which way up the board lies -------------------------------------------------------
  // Chosen once per map and screen orientation (so resizing never flips it mid-turn), and
  // overridable with the compass button.
  const orientationKey = `${map.id}:${size.width > size.height ? "wide" : "tall"}`;
  const autoTurn = useRef<{ key: string; turn: QuarterTurn } | null>(null);
  if (size.width > 0 && size.height > 0 && autoTurn.current?.key !== orientationKey) {
    autoTurn.current = { key: orientationKey, turn: bestQuarterTurn(map, size.width, size.height) };
  }
  const [manualTurn, setManualTurn] = useState<{ key: string; turn: QuarterTurn } | null>(null);
  const turn: QuarterTurn =
    manualTurn && manualTurn.key === orientationKey ? manualTurn.turn : (autoTurn.current?.turn ?? 0);

  const geom = useMemo(() => buildTerritoryIndex(map, turn), [map, turn]);
  const frame = useMemo(() => mapFrame(map, turn), [map, turn]);
  // The ring the player has earned and chosen, read once when the match opens.
  const ringChoice = useMemo(() => ringStyle(chosenRing(currentStanding())), []);
  const ring = useMemo(
    () => (ringChoice && props.you ? { ownerId: props.you, style: ringChoice } : null),
    [ringChoice, props.you],
  );

  /** Closest two troop tokens ever sit, in map units: the ceiling on how big a token may be. */
  const spacing = useMemo(() => {
    const centres = [...geom.values()].map((g) => g.centroid);
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < centres.length; i += 1) {
      for (let j = i + 1; j < centres.length; j += 1) {
        const a = centres[i]!;
        const b = centres[j]!;
        best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
    return Number.isFinite(best) ? best : 1;
  }, [geom]);

  const ready = size.width > 0 && size.height > 0;
  const view: View = useMemo(
    () =>
      ready
        ? {
            frame,
            width: size.width,
            height: size.height,
            fit: Math.min(size.width / frame.width, size.height / frame.height),
          }
        : { frame: EMPTY_FRAME, width: 1, height: 1, fit: 1 },
    [ready, frame, size.width, size.height],
  );

  const [rawCamera, setCamera] = useState<Camera>(HOME);
  const camera = clampCamera(rawCamera, view);
  const scale = view.fit * camera.k;

  const viewRef = useRef(view);
  const cameraRef = useRef(camera);
  viewRef.current = view;
  cameraRef.current = camera;

  // --- Camera moves ----------------------------------------------------------------------
  const animation = useRef(0);
  const stopAnimation = useCallback(() => cancelAnimationFrame(animation.current), []);
  const easeTo = useCallback(
    (target: Camera, ms = 240) => {
      stopAnimation();
      const to = clampCamera(target, viewRef.current);
      if (prefersReducedMotion()) {
        setCamera(to);
        return;
      }
      const from = cameraRef.current;
      const started = performance.now();
      const step = (now: number) => {
        const p = Math.min(1, (now - started) / ms);
        const e = 1 - (1 - p) ** 3;
        setCamera({
          k: from.k + (to.k - from.k) * e,
          ox: from.ox + (to.ox - from.ox) * e,
          oy: from.oy + (to.oy - from.oy) * e,
        });
        if (p < 1) animation.current = requestAnimationFrame(step);
      };
      animation.current = requestAnimationFrame(step);
    },
    [stopAnimation],
  );
  useEffect(() => stopAnimation, [stopAnimation]);

  // A new board, or the same board turned, starts from the whole-map view.
  useEffect(() => {
    stopAnimation();
    setCamera(HOME);
  }, [map.id, turn, stopAnimation]);

  const homeToken = props.homeToken;
  const firstHome = useRef(true);
  useEffect(() => {
    if (firstHome.current) {
      firstHome.current = false;
      return;
    }
    easeTo(HOME);
  }, [homeToken, easeTo]);

  // The replay closes in on each fight, then pulls back out.
  const focusKey = props.focusIds ? props.focusIds.join("|") : "";
  const hadFocus = useRef(false);
  useEffect(() => {
    if (focusKey === "") {
      if (hadFocus.current) easeTo(HOME, 520);
      hadFocus.current = false;
      return;
    }
    const points = focusKey
      .split("|")
      .map((id) => geom.get(id as TerritoryId)?.centroid)
      .filter((point): point is { x: number; y: number } => point !== undefined);
    if (points.length === 0) return;
    const v = viewRef.current;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const spanX = Math.max(...xs) - Math.min(...xs) + 2.6;
    const spanY = Math.max(...ys) - Math.min(...ys) + 2.6;
    // Close enough to feel the fight, never so close that an attacker's origin is cut off.
    const k = clamp(Math.min(v.width / (spanX * v.fit), v.height / (spanY * v.fit)), 1, 1.9);
    hadFocus.current = true;
    easeTo(
      {
        k,
        ox: (Math.max(...xs) + Math.min(...xs)) / 2 - (v.frame.minX + v.frame.maxX) / 2,
        oy: (Math.max(...ys) + Math.min(...ys)) / 2 - (v.frame.minY + v.frame.maxY) / 2,
      },
      520,
    );
  }, [focusKey, geom, easeTo]);

  const zoomBy = useCallback(
    (factor: number) => {
      const v = viewRef.current;
      const c = cameraRef.current;
      easeTo(zoomAt(c, v, v.width / 2, v.height / 2, c.k * factor));
    },
    [easeTo],
  );
  const resetView = useCallback(() => easeTo(HOME), [easeTo]);
  const toggleTurn = useCallback(() => {
    setManualTurn({ key: orientationKey, turn: turn === 1 ? 0 : 1 });
  }, [orientationKey, turn]);
  useImperativeHandle(props.ref, () => ({ zoomBy, resetView, toggleTurn }), [zoomBy, resetView, toggleTurn]);

  // --- Pointer input ---------------------------------------------------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<Gesture>({
    mode: "idle",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    pinchDist: 1,
    pinchMidX: 0,
    pinchMidY: 0,
  });
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState<{ id: TerritoryId; x: number; y: number } | null>(null);

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };

  const territoryAt = useCallback(
    (sx: number, sy: number): TerritoryId | null => {
      const v = viewRef.current;
      const c = cameraRef.current;
      const s = v.fit * c.k;
      const fcx = (v.frame.minX + v.frame.maxX) / 2;
      const fcy = (v.frame.minY + v.frame.maxY) / 2;
      const point = { x: (sx - v.width / 2) / s + fcx + c.ox, y: (sy - v.height / 2) / s + fcy + c.oy };
      return hitTestTerritory(map, point, geom);
    },
    [map, geom],
  );

  const beginPinch = () => {
    const [a, b] = [...pointers.current.values()];
    if (!a || !b) return;
    const g = gesture.current;
    g.mode = "pinch";
    g.pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    g.pinchMidX = (a.x + b.x) / 2;
    g.pinchMidY = (a.y + b.y) / 2;
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    stopAnimation();
    setHover(null);
    const point = localPoint(event);
    pointers.current.set(event.pointerId, point);
    event.currentTarget.setPointerCapture(event.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 1) {
      g.mode = "tap";
      g.startX = g.lastX = point.x;
      g.startY = g.lastY = point.y;
    } else if (pointers.current.size === 2) {
      beginPinch();
      setDragging(true);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const point = localPoint(event);
    const g = gesture.current;
    if (!pointers.current.has(event.pointerId)) {
      // Not pressed: a mouse just passing over. Show what it is pointing at.
      if (event.pointerType !== "mouse") return;
      const id = territoryAt(point.x, point.y);
      setHover((prev) =>
        id === null ? (prev === null ? prev : null) : { id, x: point.x, y: point.y },
      );
      return;
    }
    pointers.current.set(event.pointerId, point);
    const v = viewRef.current;
    const c = cameraRef.current;

    if (g.mode === "pinch") {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const zoomed = zoomAt(c, v, midX, midY, c.k * (dist / g.pinchDist));
      const s = v.fit * zoomed.k;
      setCamera(
        clampCamera(
          { k: zoomed.k, ox: zoomed.ox - (midX - g.pinchMidX) / s, oy: zoomed.oy - (midY - g.pinchMidY) / s },
          v,
        ),
      );
      g.pinchDist = dist;
      g.pinchMidX = midX;
      g.pinchMidY = midY;
      return;
    }

    if (g.mode === "tap") {
      const slop = event.pointerType === "mouse" ? 4 : 10;
      if (Math.hypot(point.x - g.startX, point.y - g.startY) < slop) return;
      g.mode = "pan";
      setDragging(true);
    }
    if (g.mode === "pan") {
      const s = v.fit * c.k;
      setCamera(clampCamera({ k: c.k, ox: c.ox - (point.x - g.lastX) / s, oy: c.oy - (point.y - g.lastY) / s }, v));
      g.lastX = point.x;
      g.lastY = point.y;
    }
  };

  const endPointer = (event: ReactPointerEvent<SVGSVGElement>, cancelled: boolean) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = localPoint(event);
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    if (pointers.current.size === 0) {
      const wasTap = g.mode === "tap" && !cancelled;
      g.mode = "idle";
      setDragging(false);
      if (wasTap) {
        const id = territoryAt(point.x, point.y);
        if (id) onTapTerritory(id);
        else onTapWater();
      }
      return;
    }
    // One finger lifted out of a pinch: carry on as a drag, and never read it as a tap.
    const remaining = [...pointers.current.values()][0];
    if (remaining) {
      g.mode = "pan";
      g.lastX = remaining.x;
      g.lastY = remaining.y;
    }
  };

  // Wheel zoom needs a real (non-passive) listener so the page never scrolls instead.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      stopAnimation();
      const rect = svg.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 320 : 1;
      // Trackpad pinches arrive as ctrl+wheel with small deltas; make them feel direct.
      const factor = Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.012 : 0.0016));
      const c = cameraRef.current;
      setCamera(zoomAt(c, viewRef.current, event.clientX - rect.left, event.clientY - rect.top, c.k * factor));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [stopAnimation]);

  // --- Token size ------------------------------------------------------------------------
  // Tokens are sized for the screen, not the map: never smaller than a comfortable read on
  // a phone, growing gently as you zoom in, and never so big that neighbours collide.
  const u = useMemo(() => {
    if (!ready) return 1;
    const restRadius = clamp(0.2 * view.fit, 14.5, 25);
    const radius = (restRadius * camera.k ** 0.4) / scale;
    const capped = Math.min(radius, spacing * 0.31);
    return Math.max(0.3, Math.round(capped / 0.2 / 0.02) * 0.02);
  }, [ready, view.fit, camera.k, scale, spacing]);

  const fcx = (frame.minX + frame.maxX) / 2;
  const fcy = (frame.minY + frame.maxY) / 2;
  const tx = view.width / 2 - (fcx + camera.ox) * scale;
  const ty = view.height / 2 - (fcy + camera.oy) * scale;

  const moved = camera.k > 1.01 || Math.abs(camera.ox) > 0.01 || Math.abs(camera.oy) > 0.01;
  const hoverId = hover && !dragging ? hover.id : null;
  const info = hoverId ? territoryInfo(map, state, hoverId, props.you, props.fogBands) : null;
  const cursor = dragging ? "grabbing" : hoverId && props.interactive ? "pointer" : camera.k > 1.01 ? "grab" : "default";

  return (
    <div className="map-view" ref={hostRef}>
      <svg
        ref={svgRef}
        className="map-svg"
        width={size.width}
        height={size.height}
        role="img"
        aria-label={`${map.name} campaign map`}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endPointer(event, false)}
        onPointerCancel={(event) => endPointer(event, true)}
        onPointerLeave={() => setHover(null)}
      >
        {ready && (
          <g transform={`translate(${tx} ${ty}) scale(${scale})`}>
            <MapContent
              map={map}
              geom={geom}
              frame={frame}
              state={state}
              selectedId={props.selectedId}
              hoverId={hoverId}
              targets={props.targets}
              draftArrows={props.draftArrows}
              mapPings={props.mapPings}
              reinforceById={props.reinforceById}
              entrenchIds={props.entrenchIds}
              fogBands={props.fogBands}
              replayFx={props.replayFx}
              u={u}
              effects={props.effects}
              shapes={props.shapes}
              ring={ring}
            />
          </g>
        )}
      </svg>

      {info && hover && (
        <div
          className="map-tip"
          role="presentation"
          style={{
            left: Math.min(hover.x + 16, Math.max(8, size.width - 236)),
            top: hover.y + 22 + 120 > size.height ? Math.max(8, hover.y - 132) : hover.y + 22,
          }}
        >
          <div className="map-tip-head">
            <span
              className="swatch"
              style={{ background: info.ownerFaction ? FACTION_THEMES[info.ownerFaction].banner : "#8d8672" }}
            />
            <strong>{info.name}</strong>
          </div>
          <div className="map-tip-line">
            {info.ownerName}
            {" · "}
            {info.troops !== null
              ? `${info.troops} ${info.troops === 1 ? "troop" : "troops"}`
              : info.fog
                ? fogRange(info.fog)
                : "unknown strength"}
            {info.entrenched ? " · entrenched" : ""}
          </div>
          <div className="map-tip-line dim">
            {info.regionName}
            {info.terrain !== "plains" ? ` · ${TERRAIN_LABEL[info.terrain]}` : ""}
          </div>
          {info.landmark && (
            <div className="map-tip-line gold">
              {LANDMARK_LABEL[info.landmark]}: {LANDMARK_EFFECT[info.landmark]}
            </div>
          )}
          {info.seal && (
            <div className="map-tip-line frost">
              {info.seal === "blizzard" ? "Snowed in by a blizzard" : "Sealed by the Long Winter"}: no marches in or out.
            </div>
          )}
          {info.forecastBlizzard && <div className="map-tip-line frost">Storm arrives next round.</div>}
        </div>
      )}

      <div className="map-controls">
        <button type="button" className="map-btn zoom-btn" onClick={() => zoomBy(1.5)} aria-label="Zoom in" title="Zoom in (+)">
          <Icon name="plus" />
        </button>
        <button type="button" className="map-btn zoom-btn" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out" title="Zoom out (−)">
          <Icon name="minus" />
        </button>
        {moved && (
          <button type="button" className="map-btn" onClick={resetView} aria-label="Show the whole map" title="Show the whole map (0)">
            <Icon name="recenter" />
          </button>
        )}
        <button
          type="button"
          className="map-btn compass-btn"
          onClick={toggleTurn}
          aria-label="Turn the map a quarter"
          title="Turn the map (R)"
        >
          {/* The needle and its N swing together, so a turned map shows which way is north. */}
          <svg viewBox="-14 -14 28 28" width="30" height="30" aria-hidden="true">
            <g transform={`rotate(${turn * 90})`}>
              <path d="M0 -5.5 L3.8 3 H-3.8 Z" fill="currentColor" />
              <path d="M0 11 L3.8 3 H-3.8 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              <text
                y={-10}
                transform={`rotate(${-turn * 90} 0 -10)`}
                textAnchor="middle"
                dominantBaseline="central"
                className="compass-n"
              >
                N
              </text>
            </g>
          </svg>
        </button>
      </div>
    </div>
  );
}
