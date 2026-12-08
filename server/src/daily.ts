/**
 * The daily battle's leaderboard. Everyone fights the same battle on a given UTC day; a
 * device's first result for the day is the one that counts. Results are reported by the
 * page, not replayed here, so the board is for bragging among friends, not for prizes.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const KEEP_DAYS = 21;
const BOARD_SIZE = 25;

export interface DailyResult {
  readonly name: string;
  readonly title: string;
  readonly won: boolean;
  readonly rounds: number;
  /** Territories held when the war ended. */
  readonly land: number;
  readonly at: number;
}

export interface DailyStanding extends DailyResult {
  readonly place: number;
  readonly you: boolean;
}

export function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** A display name: letters, digits, spaces and a little punctuation, at most 16 characters. */
export function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const name = value.replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);
  return name.length >= 2 ? name : fallback;
}

/** Winners first, fastest first; then the defeated, by how much they still held. */
function better(a: DailyResult, b: DailyResult): number {
  if (a.won !== b.won) return a.won ? -1 : 1;
  if (a.won) return a.rounds - b.rounds || b.land - a.land || a.at - b.at;
  return b.land - a.land || b.rounds - a.rounds || a.at - b.at;
}

export class DailyBoard {
  private readonly days = new Map<string, Map<string, DailyResult>>();
  private readonly file: string | null;

  constructor(file: string | null) {
    this.file = file;
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, Record<string, DailyResult>>;
      for (const [day, entries] of Object.entries(saved)) {
        if (!isDay(day)) continue;
        this.days.set(day, new Map(Object.entries(entries)));
      }
    } catch {
      // First boot, or an unreadable file: the board starts empty.
    }
  }

  /** Only today's battle and yesterday's (for players west of the date line) can be entered. */
  accepts(day: string, now: number): boolean {
    return day === dayOf(now) || day === dayOf(now - 86_400_000) || day === dayOf(now + 86_400_000);
  }

  /** Record a result unless this player already has one for the day. Returns whether it was kept. */
  submit(day: string, ref: string, result: DailyResult): boolean {
    let entries = this.days.get(day);
    if (!entries) {
      entries = new Map();
      this.days.set(day, entries);
    }
    if (entries.has(ref)) return false;
    entries.set(ref, result);
    for (const old of [...this.days.keys()].sort().slice(0, -KEEP_DAYS)) this.days.delete(old);
    this.save();
    return true;
  }

  board(day: string, ref: string | null): { standings: DailyStanding[]; players: number } {
    const entries = [...(this.days.get(day) ?? new Map<string, DailyResult>()).entries()].sort((a, b) => better(a[1], b[1]));
    const standings: DailyStanding[] = [];
    entries.forEach(([key, result], index) => {
      const you = key === ref;
      if (index < BOARD_SIZE || you) standings.push({ ...result, place: index + 1, you });
    });
    return { standings, players: entries.length };
  }

  private save(): void {
    if (!this.file) return;
    const out: Record<string, Record<string, DailyResult>> = {};
    for (const [day, entries] of this.days) out[day] = Object.fromEntries(entries);
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      writeFileSync(temp, JSON.stringify(out));
      renameSync(temp, this.file);
    } catch {
      // A read-only disk loses the board on restart, nothing worse.
    }
  }
}
