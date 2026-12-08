/**
 * Cards: plays the same games under each way of earning cards, with a card either costing
 * an order or riding free, and reports what each does to the war.
 *
 * Usage: npx tsx scripts/card-balance.ts [--seeds 12] [--variants "none;landmark,order;supply,free"] [--ffa 4]
 *
 * Columns:
 *   rounds    length of the war
 *   seat1     share of decided Captain mirror games won from the first seat (50 is fair)
 *   skill     share won by the General against the Captain (higher: skill matters more)
 *   played    cards played per commander per game
 *   idle      cards still in hand at the end, per commander
 *   w-l       cards the winner drew, less the loser (above 0: cards go to whoever is ahead)
 *   turn      share of decided games won by the commander who held less land after round 4
 */
import { TOURNAMENT_MUTATORS } from "../src/ai/bootstrap.js";
import type { AiDifficulty } from "../src/ai/generate-orders.js";
import { AI_PERSONALITIES } from "../src/ai/personalities.js";
import type { CardSource } from "../src/cards.js";
import { RULES } from "../src/doctrine.js";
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
const ffa = Number.parseInt(flag("ffa", "0"), 10);
const variants = flag(
  "variants",
  "none;landmark,order;landmark,free;supply,order;supply,free;conquest,order;conquest,free;underdog,order;underdog,free",
).split(";");
const maps = loadAllCuratedMaps();
const defaults = { ...RULES };

process.stdout.write(`${"variant".padEnd(18)} rounds  seat1  skill  played   idle    w-l   turn   games\n`);
for (const variant of variants) {
  const [source, cost] = variant.split(",");
  const on = source !== "none";
  Object.assign(RULES, defaults);
  if (on) {
    RULES.cardSource = source as CardSource;
    RULES.cardCostsOrder = cost !== "free";
  }
  const byCard = new Map<string, number>();
  const tally = { games: 0, rounds: 0, seat1: 0, decided: 0, skillWins: 0, skillGames: 0, played: 0, idle: 0, seats: 0, gap: 0, turned: 0, turnable: 0 };
  for (const map of maps) {
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === (ffa || 2));
    if (!layout) continue;
    const count = layout.playerCount;
    for (let seed = 0; seed < seeds; seed += 1) {
      const personalities = Array.from({ length: count }, (_, seat) => AI_PERSONALITIES[(seed + (ffa ? seat : 0)) % AI_PERSONALITIES.length]!);
      const factions = Array.from({ length: count }, (_, seat) => FACTIONS[(seed + seat) % FACTIONS.length]!);
      const play = (difficulties: readonly AiDifficulty[]) => {
        const drawn = new Map<string, number>();
        const played = new Map<string, number>();
        const hands = new Map<string, number>();
        let round = 0;
        let behindAt4: string[] = [];
        let last: Parameters<NonNullable<Parameters<typeof simulateAiMatch>[0]["observe"]>>[0] | null = null;
        const result = simulateAiMatch({
          map,
          layout,
          personalities,
          difficulties,
          factions,
          hazardSeed: mixSeeds(0xca2d5, seed),
          mutators: { ...TOURNAMENT_MUTATORS, cards: on },
          maxRounds: 40,
          observe: (state, events) => {
            round += 1;
            last = state;
            const spent = new Map<string, number>();
            for (const event of events) {
              if (event.type !== "EVENT_CARD") continue;
              spent.set(event.playerId, (spent.get(event.playerId) ?? 0) + 1);
              played.set(event.playerId, (played.get(event.playerId) ?? 0) + 1);
              byCard.set(event.card, (byCard.get(event.card) ?? 0) + 1);
            }
            for (const player of state.players) {
              const now = player.cards?.length ?? 0;
              const gained = now - (hands.get(player.playerId) ?? 0) + (spent.get(player.playerId) ?? 0);
              drawn.set(player.playerId, (drawn.get(player.playerId) ?? 0) + gained);
              hands.set(player.playerId, now);
            }
            if (round === 4) {
              const land = state.players.map((player) => ({
                id: player.playerId as string,
                held: state.territories.filter((tile) => tile.ownerId === player.playerId).length,
              }));
              const most = Math.max(...land.map((entry) => entry.held));
              behindAt4 = land.filter((entry) => entry.held < most).map((entry) => entry.id);
            }
          },
        });
        const state = last as unknown as { players: readonly { playerId: string; cards?: readonly string[] }[] } | null;
        const ids = state?.players.map((player) => player.playerId) ?? [];
        const winner = result.winnerSpawnSlot === null ? null : (ids[result.winnerSpawnSlot] ?? null);
        return { result, drawn, played, behindAt4, ids, winner, idle: state?.players.reduce((sum, player) => sum + (player.cards?.length ?? 0), 0) ?? 0 };
      };
      const mirror = play(Array.from({ length: count }, () => "normal" as const));
      tally.games += 1;
      tally.rounds += mirror.result.rounds;
      tally.seats += count;
      tally.idle += mirror.idle;
      for (const id of mirror.ids) tally.played += mirror.played.get(id) ?? 0;
      if (mirror.winner !== null) {
        tally.decided += 1;
        if (mirror.result.winnerSpawnSlot === 0) tally.seat1 += 1;
        const losers = mirror.ids.filter((id) => id !== mirror.winner);
        tally.gap += (mirror.drawn.get(mirror.winner) ?? 0) - losers.reduce((sum, id) => sum + (mirror.drawn.get(id) ?? 0), 0) / Math.max(1, losers.length);
        if (mirror.behindAt4.length > 0) {
          tally.turnable += 1;
          if (mirror.behindAt4.includes(mirror.winner)) tally.turned += 1;
        }
      }
      if (ffa) continue;
      for (const swap of [false, true]) {
        const ladder = play(swap ? ["normal", "hard"] : ["hard", "normal"]);
        if (ladder.result.winnerSpawnSlot === null) continue;
        tally.skillGames += 1;
        if ((ladder.result.winnerSpawnSlot === 0) !== swap) tally.skillWins += 1;
      }
    }
  }
  const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(0)}%` : "-").padStart(5);
  const num = (value: number) => value.toFixed(2).padStart(6);
  process.stdout.write(
    `${variant.padEnd(18)} ${(tally.rounds / Math.max(1, tally.games)).toFixed(1).padStart(6)}  ${pct(tally.seat1, tally.decided)}  ${pct(tally.skillWins, tally.skillGames)}  ${num(tally.played / Math.max(1, tally.seats))} ${num(tally.idle / Math.max(1, tally.seats))} ${num(tally.gap / Math.max(1, tally.decided))}  ${pct(tally.turned, tally.turnable)}  ${String(tally.games + tally.skillGames).padStart(6)}\n`,
  );
  if (on) process.stdout.write(`${"".padEnd(18)} ${[...byCard.entries()].sort((a, b) => b[1] - a[1]).map(([card, count]) => `${card} ${count}`).join(", ")}\n`);
}
Object.assign(RULES, defaults);
