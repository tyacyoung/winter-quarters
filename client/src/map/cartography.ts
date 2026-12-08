import type { TerrainType, Vec2 } from "@winter-quarters/core-sim";
import { clearanceToBorder, pointInPolygon } from "./geometry";

/**
 * Hand-drawn cartography on top of the map's straight-edged cells. Presentation only:
 * hit-testing, routing and every rule still read the original polygons. Everything here
 * is seeded from the geometry itself, so a board is drawn the same way every time.
 */

/** One side of a cell, drawn as a wobbly line from one corner to the next. */
export interface OutlineEdge {
  /** Same key on both cells that share this side. */
  readonly key: string;
  /** True when no other cell shares this side: it faces open water. */
  readonly coast: boolean;
  /** Points from this corner to the next, both included. */
  readonly points: readonly Vec2[];
}

const WELD = 2e-3;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Midpoint displacement: a straight side becomes a natural-looking shore or boundary. */
function roughen(a: Vec2, b: Vec2, coast: boolean, seed: number): Vec2[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const levels = length > 0.55 ? 4 : length > 0.28 ? 3 : length > 0.12 ? 2 : length > 0.05 ? 1 : 0;
  const rand = mulberry32(seed);
  let pts: Vec2[] = [a, b];
  let ratio = coast ? 0.13 : 0.075;
  for (let level = 0; level < levels; level += 1) {
    const next: Vec2[] = [];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const p = pts[i]!;
      const q = pts[i + 1]!;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const offset = (rand() * 2 - 1) * ratio;
      next.push(p, { x: (p.x + q.x) / 2 - dy * offset, y: (p.y + q.y) / 2 + dx * offset });
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
    ratio *= coast ? 0.92 : 0.8;
  }
  return pts;
}

/**
 * Turn every cell's polygon into a list of wobbly sides. Sides shared by two cells get
 * the identical line on both, so neighbours still fit together without gaps.
 */
export function organicOutlines(polygons: readonly (readonly Vec2[])[]): OutlineEdge[][] {
  // Weld near-identical corners so both cells agree on where a shared side starts and ends.
  const verts: Vec2[] = [];
  const idOf = (p: Vec2): number => {
    for (let i = 0; i < verts.length; i += 1) {
      const v = verts[i]!;
      if (Math.abs(v.x - p.x) < WELD && Math.abs(v.y - p.y) < WELD) return i;
    }
    verts.push({ x: p.x, y: p.y });
    return verts.length - 1;
  };
  const rings = polygons.map((poly) => {
    const ring: number[] = [];
    for (const p of poly) {
      const id = idOf(p);
      if (ring[ring.length - 1] !== id) ring.push(id);
    }
    if (ring.length > 1 && ring[0] === ring[ring.length - 1]) ring.pop();
    return ring;
  });

  // Where a neighbour's corner sits part-way along a side, split the side there.
  const split = rings.map((ring) => {
    const out: number[] = [];
    for (let i = 0; i < ring.length; i += 1) {
      const ia = ring[i]!;
      const ib = ring[(i + 1) % ring.length]!;
      const a = verts[ia]!;
      const b = verts[ib]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      out.push(ia);
      if (len2 < 1e-9) continue;
      const between: { id: number; t: number }[] = [];
      for (let k = 0; k < verts.length; k += 1) {
        if (k === ia || k === ib) continue;
        const v = verts[k]!;
        const t = ((v.x - a.x) * dx + (v.y - a.y) * dy) / len2;
        if (t <= 0.001 || t >= 0.999) continue;
        const px = a.x + dx * t;
        const py = a.y + dy * t;
        if (Math.hypot(v.x - px, v.y - py) < WELD) between.push({ id: k, t });
      }
      between.sort((m, n) => m.t - n.t);
      for (const m of between) out.push(m.id);
    }
    return out;
  });

  const keyOf = (i: number, j: number) => (i < j ? `${i}|${j}` : `${j}|${i}`);
  const uses = new Map<string, number>();
  for (const ring of split) {
    for (let i = 0; i < ring.length; i += 1) {
      const key = keyOf(ring[i]!, ring[(i + 1) % ring.length]!);
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }

  const lines = new Map<string, Vec2[]>();
  return split.map((ring) =>
    ring.map((ia, i) => {
      const ib = ring[(i + 1) % ring.length]!;
      const key = keyOf(ia, ib);
      const coast = (uses.get(key) ?? 0) < 2;
      let line = lines.get(key);
      if (!line) {
        const lo = Math.min(ia, ib);
        const hi = Math.max(ia, ib);
        const a = verts[lo]!;
        const b = verts[hi]!;
        // Seeded from the side's own position, so adding a map never reshuffles another.
        const seed = hashString(`${a.x.toFixed(2)},${a.y.toFixed(2)},${b.x.toFixed(2)},${b.y.toFixed(2)}`);
        line = roughen(a, b, coast, seed);
        lines.set(key, line);
      }
      return { key, coast, points: ia < ib ? line : [...line].reverse() };
    }),
  );
}

export function outlinePoints(edges: readonly OutlineEdge[]): Vec2[] {
  const out: Vec2[] = [];
  for (const edge of edges) for (let i = 0; i < edge.points.length - 1; i += 1) out.push(edge.points[i]!);
  return out;
}

const f = (n: number) => n.toFixed(3);

export function linePath(points: readonly Vec2[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${f(p.x)} ${f(p.y)}`).join(" ");
}

export interface BorderLine {
  readonly path: string;
  readonly mid: Vec2;
  /** Direction of the line at its middle, in degrees. */
  readonly angle: number;
  readonly length: number;
}

/** The drawn line two neighbouring cells share, or null when they do not touch. */
export function sharedOutline(a: readonly OutlineEdge[], b: readonly OutlineEdge[]): BorderLine | null {
  const theirs = new Set(b.map((edge) => edge.key));
  const flags = a.map((edge) => theirs.has(edge.key));
  if (!flags.some(Boolean)) return null;
  // Start just after a side that is not shared, so a run that wraps the ring stays whole.
  const start = flags.every(Boolean) ? 0 : (flags.findIndex((flag, i) => flag && !flags[(i + a.length - 1) % a.length]) + a.length) % a.length;
  const chains: Vec2[][] = [];
  let current: Vec2[] | null = null;
  for (let step = 0; step < a.length; step += 1) {
    const index = (start + step) % a.length;
    if (!flags[index]) {
      current = null;
      continue;
    }
    const pts = a[index]!.points;
    if (!current) {
      current = [...pts];
      chains.push(current);
    } else {
      current.push(...pts.slice(1));
    }
  }
  const longest = chains.reduce((best, chain) => (pathLength(chain) > pathLength(best) ? chain : best), chains[0]!);
  const length = pathLength(longest);
  const at = pointAlong(longest, length / 2);
  return {
    path: chains.map(linePath).join(" "),
    mid: at.point,
    angle: at.angle,
    length: chains.reduce((sum, chain) => sum + pathLength(chain), 0),
  };
}

function pathLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    total += Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y);
  }
  return total;
}

function pointAlong(points: readonly Vec2[], distance: number): { point: Vec2; angle: number } {
  let left = distance;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p = points[i]!;
    const q = points[i + 1]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (left <= len || i === points.length - 2) {
      const t = len > 0 ? Math.min(1, left / len) : 0;
      // Direction of the whole neighbourhood, not one wobble, so marks sit square.
      const from = points[Math.max(0, i - 2)]!;
      const to = points[Math.min(points.length - 1, i + 3)]!;
      return {
        point: { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t },
        angle: (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI,
      };
    }
    left -= len;
  }
  return { point: points[0] ?? { x: 0, y: 0 }, angle: 0 };
}

export type SpriteKind = "fir" | "peak" | "reeds" | "pond" | "grass";

export interface Sprite {
  readonly kind: SpriteKind;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly flip: boolean;
}

const SCATTER: Record<TerrainType, { spacing: number; keep: number; margin: number }> = {
  woods: { spacing: 0.26, keep: 0.82, margin: 0.09 },
  mountain: { spacing: 0.4, keep: 0.85, margin: 0.13 },
  marsh: { spacing: 0.3, keep: 0.8, margin: 0.12 },
  plains: { spacing: 0.34, keep: 0.5, margin: 0.08 },
};

/**
 * Where a territory's terrain is painted: firs, peaks, reeds or grass, spread over the
 * cell but kept clear of its borders and of the troop token in the middle.
 */
export function scatterTerrain(
  id: string,
  polygon: readonly Vec2[],
  centre: Vec2,
  terrain: TerrainType,
  clear: number,
): Sprite[] {
  const rule = SCATTER[terrain];
  const rand = mulberry32(hashString(`terrain:${id}`));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of polygon) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const sprites: Sprite[] = [];
  let row = 0;
  for (let y = minY; y <= maxY; y += rule.spacing * 0.86, row += 1) {
    for (let x = minX + (row % 2 ? rule.spacing / 2 : 0); x <= maxX; x += rule.spacing) {
      const jx = (rand() - 0.5) * rule.spacing * 0.6;
      const jy = (rand() - 0.5) * rule.spacing * 0.6;
      const size = rand();
      const pick = rand();
      const flip = rand() < 0.5;
      if (rand() > rule.keep) continue;
      const point = { x: x + jx, y: y + jy };
      // A token is wider than it is tall once its corner badges are on.
      if (Math.hypot((point.x - centre.x) * 0.92, point.y - centre.y + 0.04) < clear) continue;
      if (!pointInPolygon(point, polygon)) continue;
      if (clearanceToBorder(point, polygon) < rule.margin) continue;
      const kind: SpriteKind =
        terrain === "woods" ? "fir" : terrain === "mountain" ? "peak" : terrain === "marsh" ? (pick < 0.4 ? "pond" : "reeds") : "grass";
      sprites.push({ kind, x: point.x, y: point.y, scale: 0.82 + size * 0.4, flip });
    }
  }
  return sprites.sort((m, n) => m.y - n.y);
}
