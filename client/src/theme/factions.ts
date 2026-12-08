import type { Faction } from "@winter-quarters/core-sim";

export interface FactionTheme {
  readonly id: Faction;
  readonly label: string;
  /** One word, for tight spots: scoreboard rows, replay captions. */
  readonly short: string;
  readonly commander: string;
  readonly fill: string;
  readonly stroke: string;
  readonly medallion: string;
  /** Opaque warm parchment tinted with faction color — no ocean bleed-through. */
  readonly landFill: string;
  /** Saturated banner color that reads on both the dark chrome and parchment paper. */
  readonly banner: string;
}

export const FACTION_THEMES: Record<Faction, FactionTheme> = {
  continental_navy: {
    id: "continental_navy",
    label: "Continental Navy",
    short: "Navy",
    commander: "Navy Commander",
    fill: "#1e3a5f",
    stroke: "#c9a227",
    medallion: "#243f66",
    landFill: "#9aabbc",
    banner: "#4f7fc0",
  },
  royal_crimson: {
    id: "royal_crimson",
    label: "Royal Crimson",
    short: "Crimson",
    commander: "Crimson Commander",
    fill: "#8b1e2d",
    stroke: "#f0d5a8",
    medallion: "#9c2434",
    landFill: "#d8998b",
    banner: "#cf4257",
  },
  hessian_emerald: {
    id: "hessian_emerald",
    label: "Hessian Emerald",
    short: "Emerald",
    commander: "Emerald Commander",
    fill: "#2f5d3a",
    stroke: "#d4af37",
    medallion: "#356844",
    landFill: "#a3b89a",
    banner: "#4c9a63",
  },
  bourbon_ivory: {
    id: "bourbon_ivory",
    label: "Bourbon Ivory",
    short: "Ivory",
    commander: "Ivory Commander",
    fill: "#6b5344",
    stroke: "#f7f1e6",
    medallion: "#7a6252",
    // Saturated mustard gold — must not read as navy gray, neutral parchment, or washed-out cream.
    landFill: "#d9ac45",
    banner: "#dcae45",
  },
  frontier_ochre: {
    id: "frontier_ochre",
    label: "Frontier Ochre",
    short: "Ochre",
    commander: "Ochre Commander",
    fill: "#a85a2a",
    stroke: "#2b2b2b",
    medallion: "#b86530",
    // Clearly orange: must not be mistaken for neutral parchment or Ivory's mustard.
    landFill: "#e0995c",
    banner: "#d9803c",
  },
  burgundy_guard: {
    id: "burgundy_guard",
    label: "Burgundy Guard",
    short: "Burgundy",
    commander: "Burgundy Commander",
    // Pushed toward plum so it never reads as Royal Crimson on a six-player board.
    fill: "#5a2149",
    stroke: "#d4d4dc",
    medallion: "#642a55",
    landFill: "#b88cb2",
    banner: "#a8589c",
  },
};

/** Opaque parchment-region fills (neutral territories). */
export const REGION_FILLS = [
  "#d2c8a4",
  "#d6c29a",
  "#c9c5b0",
  "#d4bda4",
  "#c8c6a8",
  "#d5c7a0",
] as const;

// --- Shapes: telling factions apart without colour -----------------------------------

const SHAPES_KEY = "frost-shapes";

export function shapesOn(): boolean {
  try {
    return localStorage.getItem(SHAPES_KEY) === "1";
  } catch {
    return false;
  }
}

/** Give every faction its own token shape, for players who cannot rely on colour. */
export function setShapesOn(value: boolean): void {
  try {
    localStorage.setItem(SHAPES_KEY, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
  applyShapesClass();
}

export function applyShapesClass(): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("shapes", shapesOn());
}

export const FACTION_SHAPE_NAMES: Record<Faction, string> = {
  continental_navy: "circle",
  royal_crimson: "square",
  hessian_emerald: "diamond",
  bourbon_ivory: "hexagon",
  frontier_ochre: "shield",
  burgundy_guard: "star",
};

function polygon(points: readonly (readonly [number, number])[], r: number): string {
  return `${points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${(x * r).toFixed(3)} ${(y * r).toFixed(3)}`).join(" ")} Z`;
}

function ring(count: number, radius: (index: number) => number, turn = -Math.PI / 2): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const angle = turn + (i * Math.PI * 2) / count;
    return [Math.cos(angle) * radius(i), Math.sin(angle) * radius(i)];
  });
}

/**
 * The outline of a faction's token, centred on the origin and about `r` in radius. Each has
 * roughly the same area as the circle, so no army looks bigger than another.
 */
export function factionShapePath(faction: Faction, r: number): string {
  switch (faction) {
    case "royal_crimson":
      return polygon(
        [
          [-0.9, -0.9],
          [0.9, -0.9],
          [0.9, 0.9],
          [-0.9, 0.9],
        ],
        r,
      );
    case "hessian_emerald":
      return polygon(ring(4, () => 1.3), r);
    case "bourbon_ivory":
      return polygon(ring(6, () => 1.1, 0), r);
    case "frontier_ochre":
      return polygon(
        [
          [-0.95, -0.95],
          [0.95, -0.95],
          [0.95, 0.25],
          [0, 1.25],
          [-0.95, 0.25],
        ],
        r,
      );
    case "burgundy_guard":
      return polygon(ring(16, (i) => (i % 2 === 0 ? 1.22 : 0.96)), r);
    default: {
      const k = r;
      return `M${-k} 0 A${k} ${k} 0 1 0 ${k} 0 A${k} ${k} 0 1 0 ${-k} 0 Z`;
    }
  }
}
