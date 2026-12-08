/**
 * Medal targets for the campaign. A General-level AI stands in for a strong player in the
 * first seat of every battle, as each army in turn, and the rounds it needs to win set the
 * targets: gold is what it manages about one game in four, silver about two in three.
 *
 * Usage: npx tsx scripts/campaign-targets.ts [--seeds 10]
 */
import { CAMPAIGN } from "../../client/src/game/campaign.js";
import { DEFAULT_AI_MUTATORS } from "../src/ai/bootstrap.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import { loadCuratedMap } from "../src/maps/catalog.js";
import { FACTIONS } from "../src/match-state.js";
import { mixSeeds } from "../src/prng.js";
import { simulateAiMatch } from "../src/tournament/simulate.js";

const args = process.argv.slice(2);
const index = args.indexOf("--seeds");
const seeds = index >= 0 ? Number.parseInt(args[index + 1] ?? "10", 10) : 10;

process.stdout.write(`${"battle".padEnd(18)} wins   q25  q66   gold silver (now)\n`);
for (const scenario of CAMPAIGN) {
  const map = loadCuratedMap(scenario.mapId);
  const layout = map.spawnLayouts.find((entry) => entry.playerCount === scenario.commanders);
  if (!layout) continue;
  const rounds: number[] = [];
  let games = 0;
  for (let seed = 0; seed < seeds; seed += 1) {
    for (let army = 0; army < FACTIONS.length; army += 1) {
      const factions = Array.from({ length: scenario.commanders }, (_, seat) => FACTIONS[(army + seat) % FACTIONS.length]!);
      const personalities = Array.from({ length: scenario.commanders }, (_, seat) => AI_PERSONALITIES[(seed + seat) % AI_PERSONALITIES.length]!);
      const result = simulateAiMatch({
        map,
        layout,
        personalities,
        difficulties: ["hard", ...Array.from({ length: scenario.commanders - 1 }, () => scenario.skill)],
        factions,
        hazardSeed: mixSeeds(0xca39, seed, army),
        mutators: { ...DEFAULT_AI_MUTATORS, wildernessFog: scenario.fog },
        rivalHeadStart: scenario.rivalHeadStart,
        maxRounds: 16,
        awardLeaderOnTimeout: true,
      });
      games += 1;
      if (result.winnerSpawnSlot === 0) rounds.push(result.rounds);
    }
  }
  rounds.sort((a, b) => a - b);
  const at = (q: number) => rounds[Math.min(rounds.length - 1, Math.floor(rounds.length * q))] ?? 16;
  process.stdout.write(
    `${scenario.id.padEnd(18)} ${`${Math.round((rounds.length / games) * 100)}%`.padStart(4)}  ${String(at(0.25)).padStart(4)} ${String(at(0.66)).padStart(4)}   ${String(scenario.gold).padStart(4)} ${String(scenario.silver).padStart(6)}\n`,
  );
}
