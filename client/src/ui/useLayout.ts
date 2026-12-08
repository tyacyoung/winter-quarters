import { useSyncExternalStore } from "react";

/**
 * Which arrangement the match screen uses.
 *  - "wide": map on the left, a command sidebar on the right (desktops, tablets, phones
 *    held sideways).
 *  - "compact": map in the middle, controls docked under the thumb (phones held upright).
 */
export type Layout = "wide" | "compact";

function read(): Layout {
  if (typeof window === "undefined") return "wide";
  const { innerWidth: width, innerHeight: height } = window;
  return (width >= 720 && width > height) || width >= 1000 ? "wide" : "compact";
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  window.addEventListener("orientationchange", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    window.removeEventListener("orientationchange", onChange);
  };
}

export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, read, () => "wide" as const);
}
