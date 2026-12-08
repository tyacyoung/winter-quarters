/**
 * Army balance: every pair of armies meets on every two-player map, in both seats, with
 * the same weather for each seating. Reports each army's share of decided games, per map
 * and overall, plus the head-to-head table.
 *
 * Usage: npx tsx scripts/faction-balance.ts [--seeds 4] [--level normal] [--maps id,id]
 *        [--set faction.field=value,...] [--rule militiaMarch=true,startTroops=6] [--ffa 4]
 */
import { TOURNAMENT_MUTATORS } from "../src/ai/bootstrap.js";
import type { AiDifficulty } from "../src/ai/generate-orders.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import { DOCTRINES, RULES } from "../src/doctrine.js";
import { loadAllCuratedMaps } from "../src/maps/catalog.js";
import { FACTIONS, type Faction } from "../src/match-state.js";
import { mixSeeds } from "../src/prng.js";
import { simulateAiMatch } from "../src/tournament/simulate.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1]! : fallback;
};
const seeds = Number.parseInt(flag("seeds", "4"), 10);
const level = flag("level", "normal") as AiDifficulty;
const only = flag("maps", "");
const ffa = Number.parseInt(flag("ffa", "0"), 10);
for (const entry of flag("set", "").split(",").filter(Boolean)) {
  const [path, value] = entry.split("=");
  const [faction, field] = path!.split(".");
  (DOCTRINES[faction as Faction] as unknown as Record<string, unknown>)[field!] = value === "true" ? true : value === "false" ? false : Number(value);
}
for (const entry of flag("rule", "").split(",").filter(Boolean)) {
  const [field, value] = entry.split("=");
  (RULES as unknown as Record<string, unknown>)[field!] = value === "true" ? true : value === "false" ? false : Number(value);
}
const maps = loadAllCuratedMaps().filter((map) => only === "" || only.split(",").includes(map.id));
const started = Date.now();

const tally = () => new Map<Faction, { games: number; wins: number }>(FACTIONS.map((f) => [f, { games: 0, wins: 0 }]));
const overall = tally();
const versus = new Map<string, { games: number; wins: number }>();
let rounds = 0;
let games = 0;
let draws = 0;
const short = (f: Faction) => f.split("_")[1]!.slice(0, 7).padEnd(7);
const rate = (entry: { games: number; wins: number }) => (entry.games === 0 ? "  -" : `${((entry.wins / entry.games) * 100).toFixed(0).padStart(3)}`);

for (const map of maps) {
  const perMap = tally();
  if (ffa > 0) {
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === ffa);
    if (!layout) continue;
    // Rotate the six armies through the seats so each sits everywhere equally often.
    for (let turn = 0; turn < FACTIONS.length; turn += 1) {
      for (let seed = 0; seed < seeds; seed += 1) {
        const seated = Array.from({ length: ffa }, (_, seat) => FACTIONS[(turn + seat * (seed % 2 === 0 ? 1 : 5)) % FACTIONS.length]!);
        if (new Set(seated).size < ffa) continue;
        const personality = AI_PERSONALITIES[seed % AI_PERSONALITIES.length]!;
        const result = simulateAiMatch({ map, layout, personalities: [personality], difficulties: [level], factions: seated, hazardSeed: mixSeeds(0xfac7, seed, turn), mutators: { ...TOURNAMENT_MUTATORS, cards: process.argv.includes("--cards") }, maxRounds: 40 });
        games += 1;
        rounds += result.rounds;
        if (result.winnerSpawnSlot === null) draws += 1;
        seated.forEach((faction, seat) => {
          for (const book of [overall, perMap]) {
            const entry = book.get(faction)!;
            entry.games += 1;
            if (result.winnerSpawnSlot === seat) entry.wins += 1;
          }
        });
      }
    }
  } else {
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2);
    if (!layout) continue;
    for (const a of FACTIONS) {
      for (const b of FACTIONS) {
        if (a === b) continue;
        for (let seed = 0; seed < seeds; seed += 1) {
          const personality = AI_PERSONALITIES[seed % AI_PERSONALITIES.length]!;
          const result = simulateAiMatch({ map, layout, personalities: [personality, personality], difficulties: [level, level], factions: [a, b], hazardSeed: mixSeeds(0xfac7, seed), mutators: { ...TOURNAMENT_MUTATORS, cards: process.argv.includes("--cards") }, maxRounds: 40 });
          games += 1;
          rounds += result.rounds;
          if (result.winnerSpawnSlot === null) {
            draws += 1;
            continue;
          }
          const winner = result.winnerSpawnSlot === 0 ? a : b;
          for (const book of [overall, perMap]) {
            book.get(a)!.games += 1;
            book.get(b)!.games += 1;
            book.get(winner)!.wins += 1;
          }
          for (const [x, y] of [[a, b], [b, a]] as const) {
            const key = `${x}>${y}`;
            const entry = versus.get(key) ?? { games: 0, wins: 0 };
            entry.games += 1;
            if (winner === x) entry.wins += 1;
            versus.set(key, entry);
          }
        }
      }
    }
  }
  process.stdout.write(`${map.id.padEnd(18)} ${FACTIONS.map((f) => `${short(f)}${rate(perMap.get(f)!)}`).join("  ")}\n`);
}
const even = ffa > 0 ? 100 / ffa : 50;
process.stdout.write(`${"OVERALL".padEnd(18)} ${FACTIONS.map((f) => `${short(f)}${rate(overall.get(f)!)}`).join("  ")}\n`);
if (ffa === 0) {
  process.stdout.write("\nhead to head (row beats column, %)\n");
  process.stdout.write(`${"".padEnd(9)}${FACTIONS.map((f) => short(f)).join(" ")}\n`);
  for (const a of FACTIONS) {
    process.stdout.write(`${short(a)}  ${FACTIONS.map((b) => (a === b ? "   -   " : `${rate(versus.get(`${a}>${b}`) ?? { games: 0, wins: 0 })}    `)).join(" ")}\n`);
  }
}
const spread = Math.max(...FACTIONS.map((f) => Math.abs((overall.get(f)!.wins / Math.max(1, overall.get(f)!.games)) * 100 - even)));
process.stdout.write(
  `\n${games} games at ${level}, even share ${even.toFixed(0)}%, widest gap ${spread.toFixed(1)} points; ${draws} drawn; avg ${(rounds / Math.max(1, games)).toFixed(1)} rounds; ${((Date.now() - started) / 1000).toFixed(0)}s\n`,
);
