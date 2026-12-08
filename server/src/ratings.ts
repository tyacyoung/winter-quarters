import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const STARTING_RATING = 1000;
const K = 32;

export interface RatingEntry {
  readonly rating: number;
  readonly games: number;
  readonly wins: number;
}

export interface RatingChange {
  readonly before: number;
  readonly after: number;
}

/**
 * A device proves who it is with a random key it made up and keeps. Only a hash of the key
 * is ever stored or attached to a seat, so the file cannot be used to play as someone else.
 */
export function playerRef(key: string): string {
  return createHash("sha256").update(`frost-player:${key}`).digest("hex").slice(0, 32);
}

export function isPlayerKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

/**
 * Elo for tables of any size: a finished war counts as a duel between every pair of rated
 * commanders, with the swing divided so a six-way war moves a rating about as far as a duel.
 */
export class RatingBook {
  private readonly entries = new Map<string, RatingEntry>();
  private readonly file: string | null;

  constructor(file: string | null) {
    this.file = file;
    if (!file) return;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, RatingEntry>;
      for (const [ref, entry] of Object.entries(saved)) {
        if (typeof entry?.rating !== "number" || typeof entry.games !== "number") continue;
        this.entries.set(ref, { rating: entry.rating, games: entry.games, wins: entry.wins ?? 0 });
      }
    } catch {
      // First boot, or an unreadable file: everyone starts fresh.
    }
  }

  get(ref: string): RatingEntry {
    return this.entries.get(ref) ?? { rating: STARTING_RATING, games: 0, wins: 0 };
  }

  /** `place` is 1 for the winner; equal places are a draw between those two. */
  settle(results: readonly { readonly ref: string; readonly place: number }[]): Map<string, RatingChange> {
    const changes = new Map<string, RatingChange>();
    const unique = results.filter((entry, index) => results.findIndex((other) => other.ref === entry.ref) === index);
    if (unique.length < 2) return changes;
    const before = new Map(unique.map((entry) => [entry.ref, this.get(entry.ref)] as const));
    for (const me of unique) {
      const mine = before.get(me.ref)!;
      let delta = 0;
      for (const other of unique) {
        if (other.ref === me.ref) continue;
        const theirs = before.get(other.ref)!;
        const expected = 1 / (1 + Math.pow(10, (theirs.rating - mine.rating) / 400));
        const score = me.place < other.place ? 1 : me.place > other.place ? 0 : 0.5;
        delta += score - expected;
      }
      const after = Math.round(mine.rating + (K * delta) / (unique.length - 1));
      this.entries.set(me.ref, {
        rating: after,
        games: mine.games + 1,
        wins: mine.wins + (me.place === 1 ? 1 : 0),
      });
      changes.set(me.ref, { before: mine.rating, after });
    }
    this.save();
    return changes;
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.entries)), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch (error) {
      console.error("could not save ratings", error);
    }
  }
}
