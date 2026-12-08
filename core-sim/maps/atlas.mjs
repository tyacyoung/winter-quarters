/**
 * Map painter. A map is described the way you would sketch it: land shapes, rivers and
 * lakes cut out of them, and one named site per territory. The painter grows each site
 * outward over the land until it meets its neighbours, so territories never cross water,
 * then traces the result into polygons. Borders, crossings and anchors all come from
 * the picture, so the drawn map and the rules graph cannot disagree.
 *
 * Run: node maps/atlas.mjs            (every map in atlas-maps.mjs)
 *      node maps/atlas.mjs the-crossing
 * Set ATLAS_PREVIEW=/some/dir to also write a labelled SVG of each map.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ATLAS } from "./atlas-maps.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const RES = 0.02;
const WATER = -1;

// ---------------------------------------------------------------------------------------
// Noise
// ---------------------------------------------------------------------------------------

function hash2(ix, iy, seed) {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal noise in [-1, 1]. */
function fbm(x, y, seed, octaves = 3) {
  let sum = 0;
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += (valueNoise(x, y, seed + o * 17) * 2 - 1) * amp;
    total += amp;
    x *= 2.03;
    y *= 2.03;
    amp *= 0.5;
  }
  return sum / total;
}

function seedOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 100000;
}

// ---------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------

/** Distance from p to segment a-b, and how far along it the nearest point lies. */
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return { d: Math.hypot(px - ax - dx * t, py - ay - dy * t), t };
}

/** Signed distance to a chain of round-ended strokes [[x, y, radius], ...]. Negative inside. */
function blobDist(points, px, py) {
  if (points.length === 1) return Math.hypot(px - points[0][0], py - points[0][1]) - points[0][2];
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [ax, ay, ar] = points[i];
    const [bx, by, br] = points[i + 1];
    const { d, t } = segDist(px, py, ax, ay, bx, by);
    best = Math.min(best, d - (ar + (br - ar) * t));
  }
  return best;
}

function polyDist(points, px, py) {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
    best = Math.min(best, segDist(px, py, ax, ay, bx, by).d);
  }
  return inside ? -best : best;
}

function shapeDist(shape, px, py) {
  if (shape.blob) return blobDist(shape.blob, px, py);
  if (shape.poly) return polyDist(shape.poly, px, py) - (shape.r ?? 0);
  throw new Error("unknown shape");
}

/** Smooth curve through control points [[x, y, width?], ...]. */
function spline(points, step = 0.04) {
  const out = [];
  const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k += 1) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a, b, cc, d) =>
        0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
      out.push([
        c(p0[0], p1[0], p2[0], p3[0]),
        c(p0[1], p1[1], p2[1], p3[1]),
        (p1[2] ?? 0) + ((p2[2] ?? 0) - (p1[2] ?? 0)) * t,
      ]);
    }
  }
  const last = points[points.length - 1];
  out.push([last[0], last[1], last[2] ?? 0]);
  return out;
}

// ---------------------------------------------------------------------------------------
// Painting
// ---------------------------------------------------------------------------------------

class Heap {
  constructor() {
    this.keys = [];
    this.vals = [];
  }
  get size() {
    return this.keys.length;
  }
  push(key, val) {
    const { keys, vals } = this;
    let i = keys.length;
    keys.push(key);
    vals.push(val);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      vals[i] = vals[parent];
      i = parent;
    }
    keys[i] = key;
    vals[i] = val;
  }
  pop() {
    const { keys, vals } = this;
    const top = vals[0];
    const key = keys.pop();
    const val = vals.pop();
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child += 1;
        if (keys[child] >= key) break;
        keys[i] = keys[child];
        vals[i] = vals[child];
        i = child;
      }
      keys[i] = key;
      vals[i] = val;
    }
    return top;
  }
}

/**
 * Every copy of a point under the map's symmetry. Noise is summed over the copies, so a
 * map sketched evenly is painted evenly: no side gets a kinder coastline by luck.
 */
function copiesOf(symmetry) {
  if (!symmetry) return [(x, y) => [x, y]];
  if (symmetry.mirror !== undefined) return [(x, y) => [x, y], (x, y) => [2 * symmetry.mirror - x, y]];
  const { turns, cx, cy, flip } = symmetry;
  const out = [];
  for (let k = 0; k < turns; k += 1) {
    const a = (k * 2 * Math.PI) / turns;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    out.push((x, y) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
    // `flip` adds the mirror images too, so the map has no left- or right-handedness.
    if (flip) out.push((x, y) => [cx - (x - cx) * cos - (y - cy) * sin, cy - (x - cx) * sin + (y - cy) * cos]);
  }
  return out;
}

function paint(spec) {
  const copies = copiesOf(spec.symmetry);
  const even = (x, y, scale, seed) => {
    let sum = 0;
    for (const copy of copies) {
      const [px, py] = copy(x, y);
      sum += fbm(px * scale, py * scale, seed);
    }
    return sum / Math.sqrt(copies.length);
  };
  const [width, height] = spec.size;
  const W = Math.round(width / RES);
  const H = Math.round(height / RES);
  const seed = seedOf(spec.id);
  const coast = spec.coast ?? 0.07;
  const rivers = (spec.rivers ?? []).map((river) => ({ ...river, line: spline(river.path) }));

  const land = new Uint8Array(W * H);
  for (let j = 0; j < H; j += 1) {
    for (let i = 0; i < W; i += 1) {
      const x = (i + 0.5) * RES;
      const y = (j + 0.5) * RES;
      let d = Infinity;
      for (const shape of spec.land) d = Math.min(d, shapeDist(shape, x, y));
      for (const shape of spec.cut ?? []) d = Math.max(d, -shapeDist(shape, x, y));
      for (const shape of spec.islands ?? []) d = Math.min(d, shapeDist(shape, x, y));
      d += even(x, y, 0.9, seed) * coast + even(x, y, 3.1, seed + 5) * coast * 0.45;
      let wet = d > 0;
      if (!wet) {
        for (const river of rivers) {
          const wobble = even(x, y, 4, seed + 9) * 0.025;
          for (let k = 0; k < river.line.length - 1 && !wet; k += 1) {
            const a = river.line[k];
            const b = river.line[k + 1];
            const { d: rd, t } = segDist(x, y, a[0], a[1], b[0], b[1]);
            if (rd < (a[2] + (b[2] - a[2]) * t) / 2 + wobble) wet = true;
          }
          if (wet) break;
        }
      }
      // Keep a rim of open water so no land touches the edge of the sheet.
      if (i < 3 || j < 3 || i >= W - 3 || j >= H - 3) wet = true;
      land[j * W + i] = wet ? 0 : 1;
    }
  }

  // Grow every site over the land at once. Uneven ground makes the borders wander.
  const label = new Int16Array(W * H).fill(WATER);
  const dist = new Float32Array(W * H).fill(Infinity);
  const heap = new Heap();
  spec.sites.forEach((site, index) => {
    const i = Math.floor(site.x / RES);
    const j = Math.floor(site.y / RES);
    if (!land[j * W + i]) throw new Error(`${spec.id}: site ${site.id} is in the water`);
    dist[j * W + i] = -(site.grow ?? 0);
    heap.push(dist[j * W + i], (j * W + i) * 64 + index);
  });
  const rough = spec.rough ?? 0.75;
  const steps = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];
  while (heap.size > 0) {
    const packed = heap.pop();
    const index = packed % 64;
    const cell = (packed - index) / 64;
    if (label[cell] !== WATER) continue;
    label[cell] = index;
    const ci = cell % W;
    const cj = (cell - ci) / W;
    for (const [di, dj, len] of steps) {
      const ni = ci + di;
      const nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const next = nj * W + ni;
      if (!land[next] || label[next] !== WATER) continue;
      // No squeezing diagonally between two water cells.
      if (di !== 0 && dj !== 0 && (!land[cj * W + ni] || !land[nj * W + ci])) continue;
      const cost = 1 + rough * Math.max(0, Math.min(1, even((ni + 0.5) * RES, (nj + 0.5) * RES, 2.4, seed + 21) * 0.5 + 0.5));
      const nd = dist[cell] + len * cost * RES;
      if (nd < dist[next]) {
        dist[next] = nd;
        heap.push(nd, next * 64 + index);
      }
    }
  }

  tidy(label, W, H);
  return { W, H, label, rivers };
}

/** Remove diagonal-only contacts and stray fragments so every territory is one clean shape. */
function tidy(label, W, H) {
  for (let pass = 0; pass < 12; pass += 1) {
    let changed = false;
    for (let j = 0; j < H - 1; j += 1) {
      for (let i = 0; i < W - 1; i += 1) {
        const a = label[j * W + i];
        const b = label[j * W + i + 1];
        const c = label[(j + 1) * W + i];
        const d = label[(j + 1) * W + i + 1];
        if (a === d && b === c && a !== b) {
          // Give the corner to the land (or the lower index) so the tie always breaks the same way.
          const keep = a === WATER ? b : b === WATER ? a : Math.min(a, b);
          if (a !== keep) label[j * W + i] = keep;
          else label[j * W + i + 1] = keep;
          changed = true;
        }
      }
    }
    // Keep only the largest piece of each territory.
    const comp = new Int32Array(W * H).fill(-1);
    const sizes = [];
    const owner = [];
    for (let start = 0; start < W * H; start += 1) {
      if (label[start] === WATER || comp[start] !== -1) continue;
      const id = sizes.length;
      const stack = [start];
      comp[start] = id;
      let size = 0;
      while (stack.length) {
        const cell = stack.pop();
        size += 1;
        const ci = cell % W;
        for (const next of [cell - 1, cell + 1, cell - W, cell + W]) {
          if (next < 0 || next >= W * H) continue;
          if (Math.abs((next % W) - ci) > 1) continue;
          if (comp[next] !== -1 || label[next] !== label[start]) continue;
          comp[next] = id;
          stack.push(next);
        }
      }
      sizes.push(size);
      owner.push(label[start]);
    }
    const best = new Map();
    sizes.forEach((size, id) => {
      const current = best.get(owner[id]);
      if (current === undefined || size > sizes[current]) best.set(owner[id], id);
    });
    for (let cell = 0; cell < W * H; cell += 1) {
      if (label[cell] === WATER || best.get(label[cell]) === comp[cell]) continue;
      // A stray scrap joins whichever neighbour it touches, or sinks.
      let adopt = WATER;
      for (const next of [cell - 1, cell + 1, cell - W, cell + W]) {
        if (next < 0 || next >= W * H) continue;
        if (label[next] !== WATER && label[next] !== label[cell] && best.get(label[next]) === comp[next]) {
          adopt = label[next];
          break;
        }
      }
      label[cell] = adopt;
      changed = true;
    }
    if (!changed) return;
  }
}

// ---------------------------------------------------------------------------------------
// Tracing
// ---------------------------------------------------------------------------------------

function trace(W, H, label) {
  const CW = W + 1;
  const at = (i, j) => (i < 0 || j < 0 || i >= W || j >= H ? WATER : label[j * W + i]);
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  };
  /** Per territory: directed boundary steps, walking clockwise around it. */
  const steps = new Map();
  const step = (owner, from, to) => {
    if (owner === WATER) return;
    if (!steps.has(owner)) steps.set(owner, new Map());
    const map = steps.get(owner);
    if (!map.has(from)) map.set(from, []);
    map.get(from).push(to);
  };
  const shared = new Map();
  const touch = (a, b) => {
    if (a === WATER || b === WATER) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    shared.set(key, (shared.get(key) ?? 0) + RES);
  };
  for (let j = -1; j < H; j += 1) {
    for (let i = -1; i < W; i += 1) {
      const here = at(i, j);
      const right = at(i + 1, j);
      const below = at(i, j + 1);
      if (here !== right) {
        const a = j * CW + i + 1;
        const b = (j + 1) * CW + i + 1;
        if (j >= 0) {
          link(a, b);
          step(here, a, b);
          step(right, b, a);
          touch(here, right);
        }
      }
      if (here !== below) {
        const c = (j + 1) * CW + i;
        const d = (j + 1) * CW + i + 1;
        if (i >= 0) {
          link(c, d);
          step(here, d, c);
          step(below, c, d);
          touch(here, below);
        }
      }
    }
  }

  // Smooth and thin every stretch of border between two meeting points, once, so the
  // territories on either side end up with exactly the same line.
  const pos = new Map();
  const xy = (corner) => [(corner % CW) * RES, Math.floor(corner / CW) * RES];
  const done = new Set();
  const edgeKey = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
  const finish = (chain, closed) => {
    let pts = chain.map(xy);
    for (let pass = 0; pass < 7; pass += 1) {
      const next = pts.map((p) => [p[0], p[1]]);
      const n = pts.length;
      for (let k = 0; k < n; k += 1) {
        if (!closed && (k === 0 || k === n - 1)) continue;
        const a = pts[closed ? (k - 1 + n) % n : k - 1];
        const b = pts[closed ? (k + 1) % n : k + 1];
        next[k] = [(a[0] + 2 * pts[k][0] + b[0]) / 4, (a[1] + 2 * pts[k][1] + b[1]) / 4];
      }
      pts = next;
    }
    const keep = new Uint8Array(pts.length);
    const simplify = (lo, hi) => {
      keep[lo] = 1;
      keep[hi] = 1;
      let worst = 0;
      let index = -1;
      for (let k = lo + 1; k < hi; k += 1) {
        const d = segDist(pts[k][0], pts[k][1], pts[lo][0], pts[lo][1], pts[hi][0], pts[hi][1]).d;
        if (d > worst) {
          worst = d;
          index = k;
        }
      }
      if (worst > 0.007 && index > 0) {
        simplify(lo, index);
        simplify(index, hi);
      }
    };
    if (closed) {
      const mid = pts.length >> 1;
      simplify(0, mid);
      simplify(mid, pts.length - 1);
    } else {
      simplify(0, pts.length - 1);
    }
    chain.forEach((corner, k) => {
      if (keep[k]) pos.set(corner, pts[k]);
    });
  };
  for (const [corner, around] of adj) {
    if (around.length === 2) continue;
    for (const first of around) {
      if (done.has(edgeKey(corner, first))) continue;
      const chain = [corner, first];
      done.add(edgeKey(corner, first));
      let prev = corner;
      let cur = first;
      while (adj.get(cur).length === 2) {
        const [m, n] = adj.get(cur);
        const next = m === prev ? n : m;
        done.add(edgeKey(cur, next));
        chain.push(next);
        prev = cur;
        cur = next;
      }
      finish(chain, false);
    }
  }
  for (const [corner, around] of adj) {
    if (around.length !== 2 || done.has(edgeKey(corner, around[0]))) continue;
    const chain = [corner];
    let prev = corner;
    let cur = around[0];
    done.add(edgeKey(corner, cur));
    while (cur !== corner) {
      chain.push(cur);
      const [m, n] = adj.get(cur);
      const next = m === prev ? n : m;
      done.add(edgeKey(cur, next));
      prev = cur;
      cur = next;
    }
    finish(chain, true);
  }

  const polygons = new Map();
  for (const [owner, map] of steps) {
    let best = null;
    let bestArea = 0;
    const used = new Set();
    for (const [start, targets] of map) {
      for (const target of targets) {
        if (used.has(start * 4194304 + target)) continue;
        const ring = [start];
        let from = start;
        let to = target;
        for (;;) {
          used.add(from * 4194304 + to);
          if (to === start) break;
          ring.push(to);
          const options = map.get(to) ?? [];
          const next = options.find((option) => !used.has(to * 4194304 + option));
          if (next === undefined) break;
          from = to;
          to = next;
        }
        const pts = ring.filter((corner) => pos.has(corner)).map((corner) => pos.get(corner));
        const area = Math.abs(shoelace(pts));
        if (area > bestArea) {
          bestArea = area;
          best = pts;
        }
      }
    }
    polygons.set(owner, best);
  }
  return { polygons, shared };
}

function shoelace(pts) {
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

/** The roomiest spot in each territory: where its troop token sits. */
function anchors(W, H, label, count) {
  const depth = new Float32Array(W * H);
  const big = 1e9;
  for (let cell = 0; cell < W * H; cell += 1) depth[cell] = label[cell] === WATER ? 0 : big;
  const relax = (cell, other, cost) => {
    if (other < 0 || other >= W * H) return;
    const d = label[other] === label[cell] ? depth[other] + cost : cost / 2;
    if (d < depth[cell]) depth[cell] = d;
  };
  for (let j = 0; j < H; j += 1) {
    for (let i = 0; i < W; i += 1) {
      const cell = j * W + i;
      if (label[cell] === WATER) continue;
      if (i > 0) relax(cell, cell - 1, 1);
      if (j > 0) relax(cell, cell - W, 1);
      if (i > 0 && j > 0) relax(cell, cell - W - 1, Math.SQRT2);
      if (i < W - 1 && j > 0) relax(cell, cell - W + 1, Math.SQRT2);
    }
  }
  for (let j = H - 1; j >= 0; j -= 1) {
    for (let i = W - 1; i >= 0; i -= 1) {
      const cell = j * W + i;
      if (label[cell] === WATER) continue;
      if (i < W - 1) relax(cell, cell + 1, 1);
      if (j < H - 1) relax(cell, cell + W, 1);
      if (i < W - 1 && j < H - 1) relax(cell, cell + W + 1, Math.SQRT2);
      if (i > 0 && j < H - 1) relax(cell, cell + W - 1, Math.SQRT2);
    }
  }
  const out = Array.from({ length: count }, () => ({ x: 0, y: 0, room: 0 }));
  for (let cell = 0; cell < W * H; cell += 1) {
    const owner = label[cell];
    if (owner === WATER) continue;
    if (depth[cell] > out[owner].room) {
      out[owner] = { x: ((cell % W) + 0.5) * RES, y: (Math.floor(cell / W) + 0.5) * RES, room: depth[cell] };
    }
  }
  return out.map((a) => ({ x: a.x, y: a.y, room: a.room * RES }));
}

/** Which territories face each other across each river, and for how long a stretch. */
function riverPairs(W, H, label, river) {
  const facing = new Map();
  const probe = (x, y, nx, ny, reach) => {
    for (let s = 0; s <= reach; s += RES / 2) {
      const i = Math.floor((x + nx * s) / RES);
      const j = Math.floor((y + ny * s) / RES);
      if (i < 0 || j < 0 || i >= W || j >= H) return WATER;
      if (label[j * W + i] !== WATER) return label[j * W + i];
    }
    return WATER;
  };
  for (let k = 0; k < river.line.length - 1; k += 1) {
    const a = river.line[k];
    const b = river.line[k + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const nx = -(b[1] - a[1]) / len;
    const ny = (b[0] - a[0]) / len;
    const reach = a[2] / 2 + 0.16;
    const left = probe(a[0], a[1], nx, ny, reach);
    const right = probe(a[0], a[1], -nx, -ny, reach);
    if (left === WATER || right === WATER || left === right) continue;
    const key = left < right ? `${left}|${right}` : `${right}|${left}`;
    facing.set(key, (facing.get(key) ?? 0) + len);
  }
  return facing;
}

// ---------------------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------------------

const round3 = (n) => Math.round(n * 1000) / 1000;

export function buildMap(spec) {
  const notes = [];
  const { W, H, label, rivers } = paint(spec);
  const { polygons, shared } = trace(W, H, label);
  const spots = anchors(W, H, label, spec.sites.length);
  const index = new Map(spec.sites.map((site, i) => [site.id, i]));
  const idAt = (i) => spec.sites[i].id;

  const territories = spec.sites.map((site, i) => {
    const pts = polygons.get(i);
    if (!pts) throw new Error(`${spec.id}: ${site.id} has no land`);
    const area = Math.abs(shoelace(pts));
    if (area < 0.6) notes.push(`${site.id} is small (${area.toFixed(2)})`);
    if (spots[i].room < 0.3) notes.push(`${site.id} is narrow (room ${spots[i].room.toFixed(2)})`);
    return {
      id: site.id,
      name: site.name,
      regionId: site.region,
      terrain: site.terrain ?? "plains",
      landmark: site.landmark ?? "none",
      polygon: pts.map(([x, y]) => ({ x: round3(x), y: round3(y) })),
      labelAnchor: { x: round3(spots[i].x), y: round3(spots[i].y) },
    };
  });

  const edges = [];
  const have = new Map();
  const add = (a, b, borderType) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (have.has(key)) {
      if (have.get(key) === "land" && borderType !== "land") notes.push(`${key} already touch; ${borderType} ignored`);
      return;
    }
    have.set(key, borderType);
    edges.push({ fromId: a, toId: b, borderType });
  };
  for (const [key, length] of shared) {
    const [a, b] = key.split("|").map(Number);
    if (length < 0.12) {
      notes.push(`${idAt(a)} and ${idAt(b)} barely touch (${length.toFixed(2)}): left unjoined`);
      continue;
    }
    if (length < 0.3) notes.push(`${idAt(a)} and ${idAt(b)} share a short border (${length.toFixed(2)})`);
    add(idAt(a), idAt(b), "land");
  }
  const bridges = new Set((spec.bridges ?? []).map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));
  const wanted = new Set(bridges);
  for (const river of rivers) {
    for (const [key, length] of riverPairs(W, H, label, river)) {
      const [a, b] = key.split("|").map((n) => idAt(Number(n)));
      const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (bridges.has(pair)) {
        wanted.delete(pair);
        add(a, b, "river_bridge");
      } else if (river.freeze !== false && length >= (river.minFacing ?? 0.3)) {
        add(a, b, "frozen_river");
      }
    }
  }
  for (const pair of wanted) {
    // A bridge the river probe did not find (a lake narrows, a strait): take the author's word.
    const [a, b] = pair.split("|");
    notes.push(`bridge ${pair} is not across a river: added as drawn`);
    add(a, b, "river_bridge");
  }
  for (const [a, b] of spec.fords ?? []) add(a, b, "frozen_river");
  for (const [a, b] of spec.lanes ?? []) add(a, b, "sea_lane");
  for (const edge of edges) {
    if (!index.has(edge.fromId) || !index.has(edge.toId)) throw new Error(`${spec.id}: unknown id in ${edge.fromId}|${edge.toId}`);
  }
  edges.sort((m, n) => (m.fromId + m.toId < n.fromId + n.toId ? -1 : 1));

  const map = {
    id: spec.id,
    name: spec.name,
    regions: spec.regions.map(([id, name, bonusReinforcements]) => ({ id, name, bonusReinforcements })),
    territories,
    edges,
    spawnLayouts: Object.entries(spec.spawns).map(([playerCount, slots]) => ({
      playerCount: Number(playerCount),
      slots,
    })),
  };
  return { map, notes, spots };
}

function preview(spec, map) {
  const [width, height] = spec.size;
  const s = 110;
  const palette = ["#e7c98f", "#b9d4a3", "#d9b3a0", "#a9c6d8", "#d8c4e0", "#e3dc9a"];
  const regionIndex = new Map(map.regions.map((r, i) => [r.id, i]));
  const at = new Map(map.territories.map((t) => [t.id, t.labelAnchor]));
  const slotOf = new Map();
  for (const layout of map.spawnLayouts) {
    layout.slots.forEach((slot, i) => slot.forEach((id) => slotOf.set(`${layout.playerCount}:${id}`, i + 1)));
  }
  const colour = { land: "#00000030", river_bridge: "#8a4b12", frozen_river: "#3aa0e0", sea_lane: "#d02090" };
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * s}" height="${height * s}" viewBox="0 0 ${width} ${height}">`;
  out += `<rect width="${width}" height="${height}" fill="#17506f"/>`;
  for (const t of map.territories) {
    const d = t.polygon.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
    out += `<path d="${d}Z" fill="${palette[regionIndex.get(t.regionId) % palette.length]}" stroke="#222" stroke-width="0.02"/>`;
  }
  for (const e of map.edges) {
    const a = at.get(e.fromId);
    const b = at.get(e.toId);
    out += `<path d="M${a.x} ${a.y}L${b.x} ${b.y}" stroke="${colour[e.borderType]}" stroke-width="${e.borderType === "land" ? 0.02 : 0.05}" ${e.borderType === "frozen_river" ? 'stroke-dasharray="0.06 0.06"' : ""}/>`;
  }
  for (const t of map.territories) {
    const marks = map.spawnLayouts.map((l) => slotOf.get(`${l.playerCount}:${t.id}`) ?? "-").join("");
    const tag = { none: "", star_fort: "★", harbor_port: "⚓", command_arsenal: "✪" }[t.landmark];
    out += `<text x="${t.labelAnchor.x}" y="${t.labelAnchor.y}" font-size="0.17" text-anchor="middle" font-family="sans-serif" font-weight="700">${t.id}${tag}</text>`;
    out += `<text x="${t.labelAnchor.x}" y="${t.labelAnchor.y + 0.17}" font-size="0.12" text-anchor="middle" font-family="sans-serif">${t.terrain.slice(0, 2)} ${marks}</text>`;
  }
  return `${out}</svg>`;
}

function check(map) {
  const problems = [];
  const adj = new Map(map.territories.map((t) => [t.id, new Set()]));
  for (const e of map.edges) {
    adj.get(e.fromId).add(e.toId);
    adj.get(e.toId).add(e.fromId);
  }
  const seen = new Set([map.territories[0].id]);
  const queue = [map.territories[0].id];
  while (queue.length) for (const n of adj.get(queue.pop())) if (!seen.has(n)) (seen.add(n), queue.push(n));
  if (seen.size !== map.territories.length) problems.push("map is not connected");
  for (const layout of map.spawnLayouts) {
    const owner = new Map();
    layout.slots.forEach((slot, i) => slot.forEach((id) => {
      if (!adj.has(id)) problems.push(`${layout.playerCount}p: unknown ${id}`);
      if (owner.has(id)) problems.push(`${layout.playerCount}p: ${id} used twice`);
      owner.set(id, i);
    }));
    if (new Set(layout.slots.map((slot) => slot.length)).size !== 1) problems.push(`${layout.playerCount}p: unequal slots`);
    for (const e of map.edges) {
      const a = owner.get(e.fromId);
      const b = owner.get(e.toId);
      if (a !== undefined && b !== undefined && a !== b) problems.push(`${layout.playerCount}p: ${e.fromId} touches ${e.toId}`);
    }
    for (const slot of layout.slots) {
      const inside = new Set(slot);
      const reach = new Set([slot[0]]);
      const stack = [slot[0]];
      while (stack.length) for (const n of adj.get(stack.pop()) ?? []) if (inside.has(n) && !reach.has(n)) (reach.add(n), stack.push(n));
      if (reach.size !== slot.length) problems.push(`${layout.playerCount}p: cluster ${slot.join(",")} is split`);
    }
  }
  return problems;
}

const only = process.argv.slice(2);
for (const spec of ATLAS) {
  if (only.length && !only.includes(spec.id)) continue;
  const { map, notes } = buildMap(spec);
  const problems = check(map);
  const count = (type) => map.edges.filter((e) => e.borderType === type).length;
  console.log(
    `${spec.id}: ${map.territories.length} territories, ${count("land")} land, ${count("river_bridge")} bridges, ${count("frozen_river")} frozen, ${count("sea_lane")} lanes`,
  );
  for (const note of notes) console.log(`  note: ${note}`);
  for (const problem of problems) console.log(`  PROBLEM: ${problem}`);
  writeFileSync(join(root, `${spec.id}.json`), `${JSON.stringify(map)}\n`);
  if (process.env.ATLAS_PREVIEW) writeFileSync(join(process.env.ATLAS_PREVIEW, `${spec.id}.svg`), preview(spec, map));
}
