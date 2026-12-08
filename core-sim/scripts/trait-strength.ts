/**
 * How much one army's trait is worth: that army against an army with no trait, on every
 * two-player map, in both seats. 50% means the trait does nothing; the armies are meant to
 * sit at the same figure as each other, a few points above 50.
 *
 * Usage: npx tsx scripts/trait-strength.ts [--seeds 24] [--level normal]
 *        [--sweep "royal_crimson.overwhelmRatio=1.6|1.4|1.2;hessian_emerald.entrenchRate=0.45|0.6"]
 */
import { TOURNAMENT_MUTATORS } from "../src/ai/bootstrap.js";
import type { AiDifficulty } from "../src/ai/generate-orders.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import { DOCTRINES, PLAIN_DOCTRINE, type Doctrine } from "../src/doctrine.js";
import { loadAllCuratedMaps } from "../src/maps/catalog.js";
import { FACTIONS, type Faction } from "../src/match-state.js";
import { mixSeeds } from "../src/prng.js";
import { simulateAiMatch } from "../src/tournament/simulate.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1]! : fallback;
};
const seeds = Number.parseInt(flag("seeds", "24"), 10);
const level = flag("level", "normal") as AiDifficulty;
const maps = loadAllCuratedMaps();
const tuned: Record<Faction, Doctrine> = Object.fromEntries(FACTIONS.map((f) => [f, { ...DOCTRINES[f] }])) as Record<Faction, Doctrine>;

function measure(faction: Faction, doctrine: Doctrine): string {
  // The opponent always sits as some other army, stripped of its trait.
  const foe = FACTIONS.find((f) => f !== faction)!;
  for (const f of FACTIONS) Object.assign(DOCTRINES[f], PLAIN_DOCTRINE, { name: tuned[f].name });
  Object.assign(DOCTRINES[faction], doctrine);
  let wins = 0;
  let games = 0;
  const perMap: string[] = [];
  for (const map of maps) {
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2);
    if (!layout) continue;
    let mapWins = 0;
    let mapGames = 0;
    for (let seed = 0; seed < seeds; seed += 1) {
      const personality = AI_PERSONALITIES[seed % AI_PERSONALITIES.length]!;
      for (const swap of [false, true]) {
        const result = simulateAiMatch({ map, layout, personalities: [personality, personality], difficulties: [level, level], factions: swap ? [foe, faction] : [faction, foe], hazardSeed: mixSeeds(0x7a17, seed), mutators: TOURNAMENT_MUTATORS, maxRounds: 40 });
        if (result.winnerSpawnSlot === null) continue;
        mapGames += 1;
        if ((result.winnerSpawnSlot === 0) !== swap) mapWins += 1;
      }
    }
    wins += mapWins;
    games += mapGames;
    perMap.push(`${((mapWins / Math.max(1, mapGames)) * 100).toFixed(0).padStart(3)}`);
  }
  return `${((wins / Math.max(1, games)) * 100).toFixed(1).padStart(5)}%  maps ${perMap.join(" ")}  (${games})`;
}

const sweeps = flag("sweep", "").split(";").filter(Boolean);
if (sweeps.length === 0) {
  for (const faction of FACTIONS) process.stdout.write(`${faction.padEnd(18)} ${tuned[faction].name.padEnd(14)} ${measure(faction, tuned[faction])}\n`);
} else {
  for (const sweep of sweeps) {
    const [path, values] = sweep.split("=");
    const [faction, field] = path!.split(".") as [Faction, keyof Doctrine];
    for (const raw of values!.split("|")) {
      const value = raw === "true" ? true : raw === "false" ? false : Number(raw);
      const doctrine = { ...tuned[faction], [field]: value } as Doctrine;
      process.stdout.write(`${faction.padEnd(18)} ${`${field}=${raw}`.padEnd(22)} ${measure(faction, doctrine)}\n`);
    }
  }
}
