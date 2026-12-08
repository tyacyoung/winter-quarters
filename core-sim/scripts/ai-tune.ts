/**
 * Tuning bench: plays one set of strategist settings against another on every two-player
 * map, swapping seats each match.
 *
 * Usage: npx tsx scripts/ai-tune.ts '{"caution":0.6}' ['{"danger":1.5}'] [--matches 20]
 * Each JSON argument overrides the General's settings; the second defaults to no change.
 */
import { bootstrapAiMatch, seatsFromPersonalities, TOURNAMENT_MUTATORS } from "../src/ai/bootstrap.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import { strategistOrders } from "../src/ai/strategist.js";
import type { StrategistSettings } from "../src/ai/strategist.js";
import { loadAllCuratedMaps } from "../src/maps/catalog.js";
import { mixSeeds } from "../src/prng.js";
import { resolveRound } from "../src/resolve-round.js";

const BASE: StrategistSettings = {
  passes: 3,
  rivals: ["raider", "turtle", "counter"],
  massedAttacks: true,
  starts: 2,
  caution: 0.35,
  danger: 1,
  reach: 0.8,
};
const args = process.argv.slice(2);
const json = args.filter((arg) => arg.startsWith("{"));
const index = args.indexOf("--matches");
const matches = index >= 0 ? Number.parseInt(args[index + 1]!, 10) : 20;
const settings: StrategistSettings[] = [
  { ...BASE, ...(JSON.parse(json[0] ?? "{}") as Partial<StrategistSettings>) },
  { ...BASE, ...(JSON.parse(json[1] ?? "{}") as Partial<StrategistSettings>) },
];

let wins = [0, 0];
let draws = 0;
for (const map of loadAllCuratedMaps()) {
  const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2);
  if (!layout) continue;
  const tally = [0, 0];
  for (let match = 0; match < matches; match += 1) {
    const swap = match % 2 === 1;
    const personality = AI_PERSONALITIES[(match >> 1) % AI_PERSONALITIES.length]!;
    const seats = seatsFromPersonalities([personality], 2);
    let state = bootstrapAiMatch({
      map,
      layout,
      seats,
      hazardSeed: mixSeeds(0xbeef, match >> 1),
      mutators: TOURNAMENT_MUTATORS,
    });
    for (let round = 0; round < 40 && state.winnerId === null; round += 1) {
      const orders = seats.map((seat, slot) =>
        strategistOrders({
          state,
          map,
          playerId: seat.playerId,
          personality,
          settings: settings[swap ? 1 - slot : slot]!,
        }),
      );
      const result = resolveRound({ state, map, orders });
      if (!result.ok) throw new Error(JSON.stringify(result.issues));
      state = result.state;
    }
    if (state.winnerId === null) {
      draws += 1;
      continue;
    }
    const slot = seats.findIndex((seat) => seat.playerId === state.winnerId);
    const who = swap ? 1 - slot : slot;
    wins[who]! += 1;
    tally[who]! += 1;
  }
  process.stdout.write(`  ${map.id}: ${tally[0]} - ${tally[1]}\n`);
}
process.stdout.write(`A ${wins[0]} - ${wins[1]} B (${draws} drawn)\n`);
