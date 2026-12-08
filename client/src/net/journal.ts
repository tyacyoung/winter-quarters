/**
 * Anonymous notes to the match journal: a game of some kind started, ended or was left, and
 * on which round. No player key, name or rating goes with them; `match` is a random id made
 * up for one game so its start can be paired with its ending. The switch is in the record
 * sheet and is saved under `frost-journal`.
 */
import { useEffect, useRef } from "react";
import { gameServerHttp } from "./identity";

const KEY = "frost-journal";

export type JournalMode = "tutorial" | "campaign" | "skirmish" | "daily" | "practice" | "pass" | "quick" | "friends";

export interface JournalMatch {
  readonly mode: JournalMode;
  readonly map: string;
  readonly scenario?: string;
  readonly level?: string;
  readonly faction?: string;
  readonly commanders: number;
}

export function journalOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
}

export function setJournalOn(value: boolean): void {
  try {
    localStorage.setItem(KEY, value ? "1" : "0");
  } catch {
    /* private mode: stays on for this visit */
  }
}

function send(line: Record<string, unknown>): void {
  if (!journalOn() || import.meta.env.MODE === "test") return;
  const body = JSON.stringify({ lines: [line] });
  const url = `${gameServerHttp()}/log`;
  try {
    // A beacon survives the page being closed, which is exactly when "left on round 4" is sent.
    if (navigator.sendBeacon?.(url, new Blob([body], { type: "application/json" }))) return;
  } catch {
    /* fall through to fetch */
  }
  void fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => undefined);
}

function matchId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Journal one match for as long as the calling screen is mounted: its start, then either
 * how it ended or the round on which the player left it.
 */
export function useMatchJournal(
  match: JournalMatch | null,
  round: number,
  outcome: { readonly won: boolean; readonly medal?: number } | null,
): void {
  const live = useRef({ round, ended: false, left: false, id: "" });
  live.current.round = round;
  const ready = match !== null;

  useEffect(() => {
    if (!match) return;
    const state = live.current;
    state.id = matchId();
    state.ended = false;
    state.left = false;
    send({ kind: "start", match: state.id, ...match });
    const leave = () => {
      if (state.ended || state.left) return;
      state.left = true;
      send({ kind: "quit", match: state.id, mode: match.mode, map: match.map, scenario: match.scenario, level: match.level, round: state.round });
    };
    const onHide = () => leave();
    // Coming back to a match that was only put in the background lets a later exit be noted again.
    const onShow = () => {
      state.left = false;
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      leave();
    };
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const decided = outcome !== null;
  useEffect(() => {
    if (!match || !outcome || live.current.ended) return;
    live.current.ended = true;
    send({ kind: "end", match: live.current.id, ...match, won: outcome.won, medal: outcome.medal, round: live.current.round });
  }, [decided]); // eslint-disable-line react-hooks/exhaustive-deps
}
