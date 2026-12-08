import type { ReactNode } from "react";

/**
 * One hand-drawn icon set for the whole game. Every glyph lives on a 24-unit grid centred
 * on the origin (-12..12), so the same drawing serves an HTML button (`<Icon>`) and a badge
 * inside the map SVG (`<MapGlyph>`). Strokes and fills use `currentColor`.
 */
const line = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;
const solid = { fill: "currentColor", stroke: "none" } as const;

export const GLYPHS = {
  // --- Landmarks -----------------------------------------------------------------------
  star: (
    <polygon
      {...solid}
      points="0,-9.5 2.4,-3.3 9,-2.9 3.9,1.3 5.6,7.7 0,4.1 -5.6,7.7 -3.9,1.3 -9,-2.9 -2.4,-3.3"
    />
  ),
  anchor: (
    <g {...line}>
      <circle cx="0" cy="-7" r="2.3" />
      <path d="M0 -4.7 V8.5 M-4.2 -1.5 H4.2 M-8.5 2.5 Q-7.5 8.5 0 8.5 Q7.5 8.5 8.5 2.5" />
    </g>
  ),
  cannon: (
    <g>
      <path d="M-8 1 L8.5 -6" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
      <circle cx="-2.5" cy="5" r="4.4" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="-2.5" cy="5" r="1.1" {...solid} />
    </g>
  ),
  // --- Orders and status ---------------------------------------------------------------
  shield: (
    <path {...solid} d="M0 -10 L8 -6.8 V-0.5 C8 5 4.2 8.4 0 10.5 C-4.2 8.4 -8 5 -8 -0.5 V-6.8 Z" />
  ),
  snowflake: (
    <g {...line}>
      <path d="M0 -9.5 V9.5 M-8.2 -4.75 L8.2 4.75 M-8.2 4.75 L8.2 -4.75" />
      <path d="M-2.6 -7.2 L0 -5 L2.6 -7.2 M-2.6 7.2 L0 5 L2.6 7.2" />
    </g>
  ),
  lock: (
    <g>
      <rect x="-6.5" y="-1.5" width="13" height="10.5" rx="2.2" {...solid} />
      <path d="M-4 -1.5 V-4.6 A4 4 0 0 1 4 -4.6 V-1.5" {...line} strokeWidth={2.4} />
    </g>
  ),
  boat: (
    <g {...solid}>
      <path d="M1 -9.5 L8.2 3 H1 Z" />
      <path d="M-1 -6 L-6.2 3 H-1 Z" opacity="0.78" />
      <path d="M-9 5 H9 L6 9.6 H-6 Z" />
    </g>
  ),
  bridge: (
    <g {...line} strokeWidth={2.4}>
      <path d="M-9 4 Q0 -9.5 9 4" />
      <path d="M-10.5 4 H10.5 M-5 4 V8.6 M5 4 V8.6" />
    </g>
  ),
  soldier: (
    <g {...solid}>
      <circle cx="0" cy="-5.6" r="3.6" />
      <path d="M-7 9.5 C-7 2.5 -4 -0.6 0 -0.6 C4 -0.6 7 2.5 7 9.5 Z" />
    </g>
  ),
  march: (
    <g {...line} strokeWidth={2.4}>
      <path d="M-9 0 H8 M2.8 -5.6 L8.6 0 L2.8 5.6" />
    </g>
  ),
  // --- Signals -------------------------------------------------------------------------
  swords: (
    <g {...line} strokeWidth={2.2}>
      <path d="M-8.5 8.5 L8 -8 M8.5 8.5 L-8 -8" />
      <path d="M-8.2 3.2 L-3.2 8.2 M8.2 3.2 L3.2 8.2" />
    </g>
  ),
  flag: (
    <g>
      <path d="M-6 10 V-9.5" {...line} />
      <path d="M-6 -9 H8 L4.2 -4.4 L8 0.2 H-6 Z" {...solid} />
    </g>
  ),
  eye: (
    <g>
      <path d="M-10.5 0 Q0 -9.5 10.5 0 Q0 9.5 -10.5 0 Z" {...line} />
      <circle cx="0" cy="0" r="3.3" {...solid} />
    </g>
  ),
  signal: (
    <g>
      <circle cx="0" cy="0" r="2.6" {...solid} />
      <circle cx="0" cy="0" r="6.4" {...line} />
      <circle cx="0" cy="0" r="10.2" {...line} opacity="0.5" strokeWidth={1.6} />
    </g>
  ),
  // --- Terrain -------------------------------------------------------------------------
  tree: (
    <g>
      <path d="M0 -10 L7.5 3 H-7.5 Z" {...solid} />
      <path d="M0 3 V9.5" {...line} strokeWidth={2.6} />
    </g>
  ),
  mountain: <path {...line} d="M-10.5 8 L-3.5 -6.5 L0.8 1 L4 -3.2 L10.5 8 Z" />,
  // --- Interface -----------------------------------------------------------------------
  menu: <path {...line} strokeWidth={2.2} d="M-8.5 -6 H8.5 M-8.5 0 H8.5 M-8.5 6 H8.5" />,
  close: <path {...line} strokeWidth={2.4} d="M-7 -7 L7 7 M7 -7 L-7 7" />,
  plus: <path {...line} strokeWidth={2.4} d="M0 -8 V8 M-8 0 H8" />,
  minus: <path {...line} strokeWidth={2.4} d="M-8 0 H8" />,
  check: <path {...line} strokeWidth={2.6} d="M-8 0.5 L-2.5 6 L8.5 -6.5" />,
  recenter: (
    <g {...line}>
      <path d="M-9.5 -4.5 V-9.5 H-4.5 M4.5 -9.5 H9.5 V-4.5 M9.5 4.5 V9.5 H4.5 M-4.5 9.5 H-9.5 V4.5" />
      <circle cx="0" cy="0" r="2.2" {...solid} />
    </g>
  ),
  rotate: (
    <g {...line}>
      <path d="M8.6 -2.2 A9 9 0 1 0 6.2 6.6" />
      <path d="M9.4 -9 V-2 H2.4" />
    </g>
  ),
  undo: (
    <g {...line} strokeWidth={2.2}>
      <path d="M-8 -3 H3.5 A5.75 5.75 0 0 1 3.5 8.5 H-3" />
      <path d="M-3.4 -8 L-8.4 -3 L-3.4 2" />
    </g>
  ),
  help: (
    <g>
      <path {...line} strokeWidth={2.4} d="M-4.6 -4.2 A4.7 4.7 0 1 1 1.8 0.3 C0.4 1.2 0 2 0 3.8" />
      <circle cx="0" cy="8.2" r="1.5" {...solid} />
    </g>
  ),
  music: (
    <g>
      <path {...line} d="M-4 6.5 V-7 L7 -9.5 V4" />
      <ellipse {...solid} cx="-6.6" cy="6.6" rx="3" ry="2.3" />
      <ellipse {...solid} cx="4.4" cy="4.1" rx="3" ry="2.3" />
    </g>
  ),
  medal: (
    <g>
      <path {...line} d="M-5 -10 L-1.5 -2.5 M5 -10 L1.5 -2.5" />
      <circle {...line} cx="0" cy="3.5" r="6" />
      <circle {...solid} cx="0" cy="3.5" r="2.2" />
    </g>
  ),
  bell: (
    <g>
      <path {...line} d="M-7 5.5 C-5 3.5 -5.5 -1 -5 -3 A5 5 0 0 1 5 -3 C5.5 -1 5 3.5 7 5.5 Z" />
      <path {...line} d="M-1.8 8.8 A2 2 0 0 0 1.8 8.8 M0 -9.6 V-8" />
    </g>
  ),
  download: (
    <g>
      <path {...line} d="M0 -9 V3.5 M-4.5 -0.5 L0 4 L4.5 -0.5 M-8 8.5 H8" />
    </g>
  ),
  sound: (
    <g>
      <path {...solid} d="M-9.5 -3.2 H-5.5 L-0.5 -8 V8 L-5.5 3.2 H-9.5 Z" />
      <path {...line} d="M3.6 -4 A5.6 5.6 0 0 1 3.6 4 M6.8 -7.2 A10 10 0 0 1 6.8 7.2" />
    </g>
  ),
  mute: (
    <g>
      <path {...solid} d="M-9.5 -3.2 H-5.5 L-0.5 -8 V8 L-5.5 3.2 H-9.5 Z" />
      <path {...line} strokeWidth={2.2} d="M4 -3.6 L10 3.6 M10 -3.6 L4 3.6" />
    </g>
  ),
  map: (
    <g {...line}>
      <path d="M-9.5 -6.5 L-3.2 -9 L3.2 -6.5 L9.5 -9 V6.5 L3.2 9 L-3.2 6.5 L-9.5 9 Z" />
      <path d="M-3.2 -9 V6.5 M3.2 -6.5 V9" />
    </g>
  ),
  crown: <path {...solid} d="M-9.5 7 L-9.5 -5 L-4.4 0.2 L0 -8.5 L4.4 0.2 L9.5 -5 L9.5 7 Z" />,
  clock: (
    <g {...line}>
      <circle cx="0" cy="0" r="9" />
      <path d="M0 -5 V0 L3.6 2.4" />
    </g>
  ),
  list: (
    <g>
      <path {...line} strokeWidth={2.2} d="M-3.5 -6 H9 M-3.5 0 H9 M-3.5 6 H9" />
      <circle cx="-8" cy="-6" r="1.5" {...solid} />
      <circle cx="-8" cy="0" r="1.5" {...solid} />
      <circle cx="-8" cy="6" r="1.5" {...solid} />
    </g>
  ),
  skip: (
    <g {...solid}>
      <path d="M-10 -7.5 L-0.5 0 L-10 7.5 Z" />
      <path d="M0.5 -7.5 L10 0 L0.5 7.5 Z" />
    </g>
  ),
  play: <path {...solid} d="M-6 -8.5 L8.5 0 L-6 8.5 Z" />,
  copy: (
    <g {...line}>
      <rect x="-4" y="-4" width="13" height="13" rx="2.4" />
      <path d="M-4 4.5 H-6.5 A2.4 2.4 0 0 1 -9 2 V-6.5 A2.4 2.4 0 0 1 -6.5 -9 H2 A2.4 2.4 0 0 1 4.5 -6.5 V-4" />
    </g>
  ),
  share: (
    <g {...line} strokeWidth={2.2}>
      <path d="M0 4 V-9 M-4.5 -4.8 L0 -9.3 L4.5 -4.8" />
      <path d="M-8.5 0.5 V7 A2.2 2.2 0 0 0 -6.3 9.2 H6.3 A2.2 2.2 0 0 0 8.5 7 V0.5" />
    </g>
  ),
  chevronRight: <path {...line} strokeWidth={2.4} d="M-3.5 -7 L3.5 0 L-3.5 7" />,
  chevronLeft: <path {...line} strokeWidth={2.4} d="M3.5 -7 L-3.5 0 L3.5 7" />,
  chevronDown: <path {...line} strokeWidth={2.4} d="M-7 -3.5 L0 3.5 L7 -3.5" />,
  exit: (
    <g {...line} strokeWidth={2.2}>
      <path d="M-1 -9 H-7 A2 2 0 0 0 -9 -7 V7 A2 2 0 0 0 -7 9 H-1" />
      <path d="M-2.5 0 H9 M4.5 -4.6 L9.1 0 L4.5 4.6" />
    </g>
  ),
  info: (
    <g>
      <circle cx="0" cy="0" r="9.2" {...line} />
      <path d="M0 -1 V5.2" {...line} strokeWidth={2.4} />
      <circle cx="0" cy="-4.8" r="1.5" {...solid} />
    </g>
  ),
  wifiOff: (
    <g {...line}>
      <path d="M-9 -3 A13 13 0 0 1 9 -3 M-5.4 1.4 A7.8 7.8 0 0 1 5.4 1.4" />
      <circle cx="0" cy="6" r="1.6" {...solid} />
      <path d="M-9 9 L9 -9" strokeWidth={2.2} />
    </g>
  ),
  smile: (
    <g {...line}>
      <circle cx="0" cy="0" r="9" />
      <path d="M-4.6 2.6 Q0 7 4.6 2.6" />
      <circle cx="-3.4" cy="-2.6" r="1.3" {...solid} />
      <circle cx="3.4" cy="-2.6" r="1.3" {...solid} />
    </g>
  ),
  chart: (
    <g {...line}>
      <path d="M-9 -9 V9 H9" />
      <path d="M-5.5 4.5 L-1.5 -0.5 L2 2.5 L7.5 -5.5" />
    </g>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof GLYPHS;

interface IconProps {
  readonly name: IconName;
  /** CSS pixels. Defaults to 1em so the icon tracks the surrounding text size. */
  readonly size?: number | string;
  readonly className?: string;
  readonly title?: string;
}

/** An icon for the HTML interface. Decorative unless a `title` is given. */
export function Icon(props: IconProps) {
  const size = props.size ?? "1em";
  return (
    <svg
      className={props.className ? `icon ${props.className}` : "icon"}
      viewBox="-12 -12 24 24"
      width={size}
      height={size}
      aria-hidden={props.title ? undefined : true}
      role={props.title ? "img" : undefined}
      aria-label={props.title}
      focusable="false"
    >
      {GLYPHS[props.name]}
    </svg>
  );
}

/** The same glyph inside the map SVG, `size` map units across and centred on the origin. */
export function MapGlyph(props: { readonly name: IconName; readonly size: number; readonly color: string }) {
  return (
    <g transform={`scale(${props.size / 24})`} color={props.color}>
      {GLYPHS[props.name]}
    </g>
  );
}
