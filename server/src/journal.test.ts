import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DailyBoard } from "./daily.js";
import { summariseJournal, type JournalLine } from "./journal.js";
import { startGameServer, type RunningServer } from "./server.js";

const servers: RunningServer[] = [];
const dirs: string[] = [];
afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

async function listen(): Promise<{ server: RunningServer; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "frost-journal-"));
  dirs.push(dir);
  const server = await startGameServer({ port: 0, host: "127.0.0.1", dataDir: dir, push: null });
  servers.push(server);
  return { server, dir };
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((res) => res.json());

describe("match journal", () => {
  it("keeps known fields and drops everything else", async () => {
    const { server, dir } = await listen();
    const reply = await post(`${server.url}/log`, {
      lines: [
        { kind: "start", match: "abc123", mode: "campaign", scenario: "first-snow", map: "the-crossing", key: "secret", name: "Somebody" },
        { kind: "end", match: "abc123", mode: "campaign", won: true, round: 7, medal: 2 },
        { kind: "nonsense", match: "abc123", mode: "campaign" },
        { kind: "quit", match: "has spaces", mode: "campaign" },
      ],
    });
    expect(reply).toEqual({ kept: 2 });
    const rows = readFileSync(join(dir, "journal.jsonl"), "utf8").trim().split("\n").map((row) => JSON.parse(row) as JournalLine);
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]!).sort()).toEqual(["at", "kind", "map", "match", "mode", "scenario"]);
    expect(rows[1]).toMatchObject({ kind: "end", won: true, round: 7, medal: 2 });
  });

  it("summarises starts, finishes and where players stop", () => {
    const at = "2026-12-07T00:00:00.000Z";
    const text = summariseJournal([
      { at, kind: "start", match: "a", mode: "campaign", scenario: "iron-pass" },
      { at, kind: "end", match: "a", mode: "campaign", scenario: "iron-pass", won: true, round: 9 },
      { at, kind: "start", match: "b", mode: "campaign", scenario: "iron-pass" },
      { at, kind: "quit", match: "b", mode: "campaign", scenario: "iron-pass", round: 4 },
    ]);
    const row = text.split("\n").find((line) => line.startsWith("battle iron-pass"))!;
    expect(row).toMatch(/\s2\s+50%\s+100%\s+9\s+4$/);
  });
});

describe("daily battle board", () => {
  const key = (n: number) => `player-key-${String(n).padStart(8, "0")}`;

  it("ranks winners by speed, keeps a player's first result, and marks the caller", async () => {
    const { server } = await listen();
    const day = new Date().toISOString().slice(0, 10);
    const enter = (n: number, result: Record<string, unknown>) => post(`${server.url}/daily`, { day, key: key(n), result });
    expect(await enter(1, { name: "Slow", won: true, rounds: 12, land: 14 })).toMatchObject({ kept: true, players: 1 });
    expect(await enter(2, { name: "Fast <b>", won: true, rounds: 8, land: 13 })).toMatchObject({ kept: true });
    expect(await enter(3, { name: "Lost", won: false, rounds: 16, land: 6 })).toMatchObject({ kept: true });
    // A second try does not replace the first.
    expect(await enter(1, { name: "Slow", won: true, rounds: 5, land: 14 })).toMatchObject({ kept: false });
    const board = (await post(`${server.url}/daily`, { day, key: key(1) })) as { standings: { name: string; place: number; you: boolean; rounds: number }[]; players: number };
    expect(board.players).toBe(3);
    expect(board.standings.map((row) => row.name)).toEqual(["Fast b", "Slow", "Lost"]);
    expect(board.standings[1]).toMatchObject({ place: 2, you: true, rounds: 12 });
  });

  it("refuses a result for a day that is not today's", () => {
    const board = new DailyBoard(null);
    const now = Date.UTC(2026, 11, 7, 12);
    expect(board.accepts("2026-12-07", now)).toBe(true);
    expect(board.accepts("2026-12-06", now)).toBe(true);
    expect(board.accepts("2026-11-30", now)).toBe(false);
  });
});
