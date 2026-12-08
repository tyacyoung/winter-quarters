/**
 * Opening pace: plays the same games under different opening rules and reports how fast
 * the war gets going and whether it stays fair. Armies are identical here (doctrines off)
 * so only the rule under test moves the numbers.
 *
 * Usage: npx tsx scripts/opening-balance.ts [--seeds 12] [--variants "base;militiaMarch=true;startTroops=8"]
 *
 * Columns:
 *   contact   round of the first fight between two commanders
 *   land@3    territories the two commanders hold between them after round 3
 *   rounds    length of the war
 *   seat1     share of decided mirror games won from the first seat (50 is fair)
 *   skill     share won by the General against the Captain (higher: skill matters more)
 */
import { TOURNAMENT_MUTATORS } from "../src/ai/bootstrap.js";
import type { AiDifficulty } from "../src/ai/generate-orders.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import { DOCTRINES, PLAIN_DOCTRINE, RULES } from "../src/doctrine.js";
import { loadAllCuratedMaps } from "../src/maps/catalog.js";
import { FACTIONS } from "../src/match-state.js";
import { mixSeeds } from "../src/prng.js";
import { simulateAiMatch } from "../src/tournament/simulate.js";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1]! : fallback;
};
const seeds = Number.parseInt(flag("seeds", "12"), 10);
const variants = flag("variants", "base;militiaMarch=true;startTroops=8;militiaMarch=true,startTroops=8;incomeFloor=4").split(";");
const maps = loadAllCuratedMaps();
const defaults = { ...RULES };

process.stdout.write(`${"variant".padEnd(38)} contact  land@3  rounds  seat1  skill   games\n`);
for (const variant of variants) {
  Object.assign(RULES, defaults, { doctrines: false });
  PLAIN_DOCTRINE.incomeFloor = 3;
  for (const entry of variant.split(",")) {
    if (entry === "base") continue;
    const [field, value] = entry.split("=");
    if (field === "incomeFloor") PLAIN_DOCTRINE.incomeFloor = Number(value);
    else (RULES as unknown as Record<string, unknown>)[field!] = value === "true" ? true : value === "false" ? false : Number(value);
  }
  void DOCTRINES;
  void FACTIONS;
  let games = 0;
  let contact = 0;
  let land = 0;
  let rounds = 0;
  let seat1 = 0;
  let decided = 0;
  let skillWins = 0;
  let skillGames = 0;
  for (const map of maps) {
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2);
    if (!layout) continue;
    for (let seed = 0; seed < seeds; seed += 1) {
      const personality = AI_PERSONALITIES[seed % AI_PERSONALITIES.length]!;
      const play = (difficulties: readonly AiDifficulty[]) => {
        let firstContact = 0;
        let landAt3 = 0;
        let round = 0;
        const result = simulateAiMatch({
          map,
          layout,
          personalities: [personality, personality],
          difficulties,
          hazardSeed: mixSeeds(0x09e7, seed),
          mutators: TOURNAMENT_MUTATORS,
          maxRounds: 40,
          observe: (state, events) => {
            round += 1;
            if (round === 3) landAt3 = state.territories.filter((tile) => tile.ownerId !== null).length;
            if (firstContact > 0) return;
            for (const event of events) {
              if (event.type === "EVENT_BORDER_CLASH") firstContact = round;
              else if (event.type === "EVENT_BATTLE_RESULT" && event.sides.every((side) => side.playerId !== null)) firstContact = round;
            }
          },
        });
        return { result, firstContact: firstContact || result.rounds, landAt3 };
      };
      const mirror = play(["normal", "normal"]);
      games += 1;
      contact += mirror.firstContact;
      land += mirror.landAt3;
      rounds += mirror.result.rounds;
      if (mirror.result.winnerSpawnSlot !== null) {
        decided += 1;
        if (mirror.result.winnerSpawnSlot === 0) seat1 += 1;
      }
      for (const swap of [false, true]) {
        const ladder = play(swap ? ["normal", "hard"] : ["hard", "normal"]);
        if (ladder.result.winnerSpawnSlot === null) continue;
        skillGames += 1;
        if ((ladder.result.winnerSpawnSlot === 0) !== swap) skillWins += 1;
      }
    }
  }
  const avg = (sum: number) => (sum / Math.max(1, games)).toFixed(1).padStart(6);
  process.stdout.write(
    `${variant.padEnd(38)} ${avg(contact)}  ${avg(land)}  ${avg(rounds)}  ${((seat1 / Math.max(1, decided)) * 100).toFixed(0).padStart(4)}%  ${((skillWins / Math.max(1, skillGames)) * 100).toFixed(0).padStart(4)}%  ${String(games + skillGames).padStart(6)}\n`,
  );
}
Object.assign(RULES, defaults);
PLAIN_DOCTRINE.incomeFloor = 3;
