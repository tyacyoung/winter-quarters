/**
 * Skill ladder: seats two AI levels against each other on every two-player map, swapping
 * seats every match so neither level keeps the same side.
 *
 * Usage: npx tsx scripts/ai-ladder.ts [--matches 40] [--pair hard,normal] [--maps id,id]
 */
import { TOURNAMENT_MUTATORS } from "../src/ai/bootstrap.js";
import type { AiDifficulty } from "../src/ai/generate-orders.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import { loadAllCuratedMaps } from "../src/maps/catalog.js";
import { mixSeeds } from "../src/prng.js";
import { simulateAiMatch } from "../src/tournament/simulate.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1]! : fallback;
};
const matches = Number.parseInt(flag("matches", "40"), 10);
const pairs = flag("pair", "normal,easy;hard,normal;hard,easy")
  .split(";")
  .map((pair) => pair.split(",") as [AiDifficulty, AiDifficulty]);
const only = flag("maps", "");
const maps = loadAllCuratedMaps().filter((map) => only === "" || only.split(",").includes(map.id));

for (const [a, b] of pairs) {
  let winsA = 0;
  let winsB = 0;
  let draws = 0;
  let rounds = 0;
  let firstSeat = 0;
  const started = Date.now();
  for (const map of maps) {
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2);
    if (!layout) continue;
    let mapA = 0;
    let mapB = 0;
    for (let index = 0; index < matches; index += 1) {
      const swap = index % 2 === 1;
      const personality = AI_PERSONALITIES[index % AI_PERSONALITIES.length]!;
      const result = simulateAiMatch({
        map,
        layout,
        personalities: [personality, personality],
        difficulties: swap ? [b, a] : [a, b],
        hazardSeed: mixSeeds(0xa11ce, index >> 1),
        mutators: { ...TOURNAMENT_MUTATORS, cards: process.argv.includes("--cards") },
        maxRounds: 40,
      });
      rounds += result.rounds;
      if (result.winnerSpawnSlot === 0) firstSeat += 1;
      if (result.winnerSpawnSlot === null) draws += 1;
      else if ((result.winnerSpawnSlot === 0) !== swap) {
        winsA += 1;
        mapA += 1;
      } else {
        winsB += 1;
        mapB += 1;
      }
    }
    process.stdout.write(`  ${map.id}: ${a} ${mapA} - ${mapB} ${b}\n`);
  }
  const total = winsA + winsB + draws;
  process.stdout.write(
    `${a} vs ${b}: ${winsA}-${winsB} (${draws} drawn), ${((winsA / Math.max(1, winsA + winsB)) * 100).toFixed(0)}% for ${a}; ` +
      `seat 1 won ${((firstSeat / total) * 100).toFixed(0)}%; avg ${(rounds / total).toFixed(1)} rounds; ${((Date.now() - started) / 1000).toFixed(0)}s\n`,
  );
}
