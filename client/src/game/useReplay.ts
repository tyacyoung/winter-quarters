/**
 * Plays a round's dispatch log back, beat by beat. Owns the clock; the screen only
 * hears about it when a beat starts or an outcome lands on the board.
 */
import type { DispatchEvent, MapGraph, TerritoryId } from "@winter-quarters/core-sim";
import { useEffect, useRef, useState } from "react";
import type { ReplayFx } from "../map/ReplayFxLayer";
import {
  REPLAY_CAMERA_LEAD_IN_MS,
  beatAt,
  beatFocus,
  buildTimeline,
  committedAt,
  pendingMarches,
  revealedMarches,
  type Beat,
} from "./dispatchReplay";
import { playDispatchEvent, playOrdersRevealed } from "./feedback";
import { pulse } from "./haptics";

export interface ReplayPlayback {
  /** Changes for every run, so progress animations restart. */
  readonly runKey: number;
  /** False while the camera pulls back before the first beat. */
  readonly rolling: boolean;
  /** Index of the beat on screen; -1 before the first, `count` while the tally is up. */
  readonly index: number;
  readonly count: number;
  readonly beat: Beat | null;
  /** True once every beat has played and the round's tally is on screen. */
  readonly finished: boolean;
  /** How many events have landed on the board. */
  readonly committed: number;
  /** Troops that have marched out of each territory so far (empty until the reveal). */
  readonly departed: ReadonlyMap<TerritoryId, number>;
  readonly fx: ReplayFx | null;
  /** Territories the camera should close in on, or null for the whole map. */
  readonly focus: readonly TerritoryId[] | null;
  readonly totalMs: number;
}

export function useReplay(input: {
  /** The log to play, or null when no replay is running. */
  readonly events: readonly DispatchEvent[] | null;
  readonly map: MapGraph;
  /** Territories the viewer holds, for the "your border froze" buzz. */
  readonly ownedTerritoryIds: readonly TerritoryId[];
  readonly you: string | null;
  readonly onDone: () => void;
}): ReplayPlayback | null {
  const { events } = input;
  const [played, setPlayed] = useState<{ source: readonly DispatchEvent[]; playback: ReplayPlayback } | null>(null);
  const runs = useRef(0);
  const live = useRef(input);
  live.current = input;

  useEffect(() => {
    if (!events) {
      setPlayed(null);
      return;
    }
    const setPlayback = (playback: ReplayPlayback) => setPlayed({ source: events, playback });
    runs.current += 1;
    const runKey = runs.current;
    const timeline = buildTimeline(events);
    const marches = revealedMarches(events);
    const count = timeline.beats.length;
    const revealIndex = timeline.beats.findIndex((beat) => beat.kind === "reveal");
    const none: ReadonlyMap<TerritoryId, number> = new Map();
    const left = new Map<TerritoryId, number>();
    for (const march of marches) left.set(march.fromId, (left.get(march.fromId) ?? 0) + march.troops);
    const totalMs = timeline.totalMs + REPLAY_CAMERA_LEAD_IN_MS;
    const startAt = performance.now() + REPLAY_CAMERA_LEAD_IN_MS;
    let frameId = 0;
    let lastIndex = -2;
    let lastCommitted = -1;
    let rolling = false;
    setPlayback({
      runKey,
      rolling: false,
      index: -1,
      count,
      beat: null,
      finished: false,
      committed: 0,
      departed: none,
      fx: null,
      focus: null,
      totalMs,
    });

    const tick = (now: number) => {
      const elapsed = now - startAt;
      if (elapsed >= 0) {
        const index = beatAt(timeline, elapsed);
        const beat = index >= 0 && index < count ? timeline.beats[index]! : null;
        const committed = committedAt(timeline, elapsed);
        if (!rolling || index !== lastIndex || committed !== lastCommitted) {
          if (index !== lastIndex && beat) {
            const ctx = live.current;
            const first = beat.events[0];
            if (beat.kind === "reveal") playOrdersRevealed();
            else if (first) playDispatchEvent(first, { map: ctx.map, ownedTerritoryIds: ctx.ownedTerritoryIds, you: ctx.you });
            if (
              first?.type === "EVENT_BATTLE_RESULT" &&
              ctx.you !== null &&
              first.sides.some((side) => side.playerId === ctx.you)
            ) {
              pulse("majorBattle");
            }
          }
          rolling = true;
          lastIndex = index;
          lastCommitted = committed;
          setPlayback({
            runKey,
            rolling: true,
            index,
            count,
            beat,
            finished: count > 0 && index >= count,
            committed,
            departed: revealIndex >= 0 && index >= revealIndex ? left : none,
            fx: beat
              ? {
                  key: runKey * 10_000 + index,
                  kind: beat.kind,
                  events: beat.events,
                  marches: beat.kind === "reveal" ? marches : [],
                  pending: revealIndex >= 0 && index > revealIndex ? pendingMarches(marches, beat) : [],
                  beatMs: timeline.durations[index] ?? 1,
                }
              : null,
            focus: beat ? beatFocus(beat) : null,
            totalMs,
          });
        }
        if (elapsed >= timeline.totalMs) {
          live.current.onDone();
          return;
        }
      }
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [events]);

  // A new log shows nothing of the previous run while its first frame is being set up.
  return events && played?.source === events ? played.playback : null;
}
