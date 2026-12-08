/**
 * The match journal: anonymous notes on how games go, so tuning can rest on what players
 * do rather than on guesses. A line says a match of some kind started, ended or was left,
 * and on which round. It carries no player key, name or address; `match` is a random id
 * the page makes up for one game, only so a start can be paired with its ending.
 */
import { appendFileSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";

const MAX_BYTES = 20 * 1024 * 1024;
const KINDS = ["start", "end", "quit"] as const;
const MODES = ["tutorial", "campaign", "skirmish", "daily", "practice", "pass", "quick", "friends"] as const;
const LEVELS = ["easy", "normal", "hard"] as const;

export interface JournalLine {
  readonly at: string;
  readonly kind: (typeof KINDS)[number];
  readonly match: string;
  readonly mode: (typeof MODES)[number];
  readonly map?: string;
  readonly scenario?: string;
  readonly level?: (typeof LEVELS)[number];
  readonly faction?: string;
  readonly commanders?: number;
  readonly round?: number;
  readonly won?: boolean;
  readonly medal?: number;
}

const word = (value: unknown, max = 40): string | undefined =>
  typeof value === "string" && /^[a-z0-9_-]+$/i.test(value) && value.length <= max ? value : undefined;
const count = (value: unknown, max: number): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : undefined;

/** Keep only the fields the journal knows, in the shapes it expects. Anything else is dropped. */
export function parseJournalLine(value: unknown, now: Date): JournalLine | null {
  if (typeof value !== "object" || value === null) return null;
  const input = value as Record<string, unknown>;
  const kind = KINDS.find((entry) => entry === input["kind"]);
  const mode = MODES.find((entry) => entry === input["mode"]);
  const match = word(input["match"], 24);
  if (!kind || !mode || !match) return null;
  const line: Record<string, unknown> = { at: now.toISOString(), kind, match, mode };
  const map = word(input["map"]);
  const scenario = word(input["scenario"]);
  const faction = word(input["faction"]);
  const level = LEVELS.find((entry) => entry === input["level"]);
  const commanders = count(input["commanders"], 6);
  const round = count(input["round"], 99);
  const medal = count(input["medal"], 3);
  if (map) line["map"] = map;
  if (scenario) line["scenario"] = scenario;
  if (faction) line["faction"] = faction;
  if (level) line["level"] = level;
  if (commanders !== undefined) line["commanders"] = commanders;
  if (round !== undefined) line["round"] = round;
  if (medal !== undefined) line["medal"] = medal;
  if (typeof input["won"] === "boolean") line["won"] = input["won"];
  return line as unknown as JournalLine;
}

export class Journal {
  private readonly file: string | null;
  private bytes = 0;

  constructor(file: string | null) {
    this.file = file;
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      this.bytes = statSync(file).size;
    } catch {
      this.bytes = 0;
    }
  }

  /** Returns how many lines were kept. A full journal keeps none rather than growing forever. */
  write(values: readonly unknown[], now = new Date()): number {
    if (!this.file || this.bytes > MAX_BYTES) return 0;
    const lines = values
      .slice(0, 20)
      .map((value) => parseJournalLine(value, now))
      .filter((line): line is JournalLine => line !== null);
    if (lines.length === 0) return 0;
    const text = lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
    try {
      appendFileSync(this.file, text);
      this.bytes += Buffer.byteLength(text);
    } catch {
      return 0;
    }
    return lines.length;
  }
}

interface Group {
  started: number;
  ended: number;
  won: number;
  quitRounds: number[];
  rounds: number[];
  medals: number[];
}

/** Read journal lines into a plain-text summary: how many start, finish, win and where they stop. */
export function summariseJournal(lines: readonly JournalLine[]): string {
  const matches = new Map<string, { start?: JournalLine; end?: JournalLine; quit?: JournalLine }>();
  for (const line of lines) {
    const entry = matches.get(line.match) ?? {};
    if (line.kind === "start") entry.start = line;
    else if (line.kind === "end") entry.end = line;
    else entry.quit = line;
    matches.set(line.match, entry);
  }
  const groups = new Map<string, Group>();
  const group = (key: string): Group => {
    let entry = groups.get(key);
    if (!entry) {
      entry = { started: 0, ended: 0, won: 0, quitRounds: [], rounds: [], medals: [] };
      groups.set(key, entry);
    }
    return entry;
  };
  for (const entry of matches.values()) {
    const first = entry.start ?? entry.end ?? entry.quit;
    if (!first) continue;
    const keys = [`mode ${first.mode}`];
    if (first.scenario) keys.push(`battle ${first.scenario}`);
    if (first.mode === "skirmish" && first.level) keys.push(`skirmish vs ${first.level}`);
    if (first.faction) keys.push(`army ${first.faction}`);
    for (const key of keys) {
      const g = group(key);
      g.started += 1;
      if (entry.end) {
        g.ended += 1;
        if (entry.end.won) g.won += 1;
        if (entry.end.round !== undefined) g.rounds.push(entry.end.round);
        if (entry.end.medal !== undefined) g.medals.push(entry.end.medal);
      } else if (entry.quit?.round !== undefined) {
        g.quitRounds.push(entry.quit.round);
      }
    }
  }
  const median = (values: number[]) => {
    if (values.length === 0) return "-";
    const sorted = [...values].sort((a, b) => a - b);
    return String(sorted[Math.floor(sorted.length / 2)]);
  };
  const pct = (part: number, whole: number) => (whole === 0 ? "  -" : `${Math.round((part / whole) * 100)}%`.padStart(4));
  const rows = [...groups.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const out = [`${matches.size} matches in the journal`, "", `${"group".padEnd(30)} started finished   won  median rounds  left on round (median)`];
  for (const [key, g] of rows) {
    out.push(
      `${key.padEnd(30)} ${String(g.started).padStart(7)} ${pct(g.ended, g.started).padStart(8)} ${pct(g.won, g.ended).padStart(5)}  ${median(g.rounds).padStart(13)}  ${median(g.quitRounds).padStart(8)}`,
    );
  }
  return out.join("\n");
}
