import { useEffect, useRef } from "react";

const MOTION_KEY = "frost-effects";

export function effectsOn(): boolean {
  try {
    return localStorage.getItem(MOTION_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Turn the moving weather and water on or off. The board reads this through a class on <html>. */
export function setEffectsOn(value: boolean): void {
  try {
    localStorage.setItem(MOTION_KEY, value ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
  applyEffectsClass();
}

export function applyEffectsClass(): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("still", !effectsOn());
}

interface Flake {
  x: number;
  y: number;
  /** Depth, 0 (far, small, slow) to 1 (near). */
  z: number;
  phase: number;
}

interface Cloud {
  x: number;
  y: number;
  rx: number;
  ry: number;
  speed: number;
}

/**
 * Weather in front of the board: snow that thickens and slants as a storm comes in, and
 * slow cloud shadows. It is one small canvas over the map, so the map itself never repaints
 * for it. Stops while the tab is hidden, when effects are off, or for reduced-motion users.
 */
export function Atmosphere(props: { readonly storm: number; readonly enabled: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const storm = useRef(props.storm);
  storm.current = props.storm;

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host || !props.enabled) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      width = host.clientWidth;
      height = host.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    const flakes: Flake[] = Array.from({ length: 150 }, () => ({
      x: Math.random(),
      y: Math.random(),
      z: Math.random(),
      phase: Math.random() * Math.PI * 2,
    }));
    const clouds: Cloud[] = Array.from({ length: 3 }, (_, i) => ({
      x: Math.random(),
      y: 0.15 + i * 0.3 + Math.random() * 0.1,
      rx: 0.28 + Math.random() * 0.2,
      ry: 0.12 + Math.random() * 0.08,
      speed: 0.006 + Math.random() * 0.005,
    }));

    let frame = 0;
    let last = performance.now();
    let level = storm.current;
    let stopped = false;

    const draw = (now: number) => {
      if (stopped) return;
      frame = requestAnimationFrame(draw);
      // Thirty frames a second is plenty for snow and halves the work.
      if (now - last < 30) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      level += (storm.current - level) * Math.min(1, dt * 0.8);

      ctx.clearRect(0, 0, width, height);

      for (const cloud of clouds) {
        cloud.x += cloud.speed * dt * (1 + level * 3);
        if (cloud.x - cloud.rx > 1.1) {
          cloud.x = -cloud.rx - 0.1;
          cloud.y = Math.random();
        }
        const cx = cloud.x * width;
        const cy = cloud.y * height;
        const rx = cloud.rx * Math.max(width, height);
        const shade = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
        shade.addColorStop(0, `rgba(8, 18, 30, ${0.1 + level * 0.1})`);
        shade.addColorStop(1, "rgba(8, 18, 30, 0)");
        ctx.fillStyle = shade;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, cloud.ry / cloud.rx);
        ctx.translate(-cx, -cy);
        ctx.fillRect(cx - rx, cy - rx, rx * 2, rx * 2);
        ctx.restore();
      }

      // A still day shows a third of the flakes; a blizzard shows them all, driven sideways.
      const count = Math.round(flakes.length * (0.3 + 0.7 * level));
      const fall = 0.035 + level * 0.11;
      const drift = -0.01 - level * 0.16;
      ctx.fillStyle = "#ffffff";
      for (let i = 0; i < count; i += 1) {
        const flake = flakes[i]!;
        const depth = 0.4 + flake.z * 0.6;
        flake.phase += dt * (0.6 + flake.z);
        flake.y += fall * depth * dt * (height > width ? 1 : 1.5);
        flake.x += (drift * depth + Math.sin(flake.phase) * 0.008) * dt;
        if (flake.y > 1.02) {
          flake.y = -0.02;
          flake.x = Math.random() * 1.2;
        }
        if (flake.x < -0.02) flake.x += 1.04;
        const radius = 0.7 + flake.z * 1.5;
        ctx.globalAlpha = 0.28 + flake.z * 0.45;
        ctx.beginPath();
        ctx.arc(flake.x * width, flake.y * height, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const onVisibility = () => {
      cancelAnimationFrame(frame);
      if (document.visibilityState === "visible") {
        last = performance.now();
        frame = requestAnimationFrame(draw);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    frame = requestAnimationFrame(draw);

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      ctx.clearRect(0, 0, width, height);
    };
  }, [props.enabled]);

  return <canvas ref={canvasRef} className="atmosphere" aria-hidden="true" />;
}
