/**
 * Headless AI match until Winter Armistice. Verifies no soft-lock past Round 16.
 * Usage: npx tsx scripts/playtest-armistice.ts
 */
import { bootstrapAiMatch, seatsFromPersonalities } from "../src/ai/bootstrap.js";
import { generateAiOrders } from "../src/ai/generate-orders.js";
import { LONG_WINTER_END_ROUND, LONG_WINTER_START_ROUND } from "../src/hazards.js";
import { loadLegacyMap as loadCuratedMap } from "../src/maps/legacy.js";
import { controlPoints } from "../src/reinforcements.js";
import { resolveRound } from "../src/resolve-round.js";

const mapIds = ["twin-rivers", "appalachian-ridge", "sound-archipelago"] as const;

for (const mapId of mapIds) {
  const map = loadCuratedMap(mapId);
  const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2);
  if (!layout) throw new Error(`${mapId}: missing 2p layout`);

  const seats = seatsFromPersonalities(["cautious_entrencer", "aggressive_raider"], 2);
  let state = bootstrapAiMatch({
    map,
    layout,
    seats,
    hazardSeed: 42,
    victoryMode: "conquest_threshold",
    mutators: {
      blizzards: true,
      freezingRivers: true,
      shiftingBlockades: true,
      wildernessFog: false,
      longWinter: true,
    },
  });

  for (let guard = 0; guard < 40 && !state.winnerId; guard += 1) {
    const orders = seats.map((seat) =>
      generateAiOrders({
        state,
        map,
        playerId: seat.playerId,
        personality: seat.personality,
      }),
    );
    const result = resolveRound({ state, map, orders });
    if (!result.ok) {
      console.error(mapId, "resolve failed", result.issues);
      process.exit(1);
    }
    state = result.state;
    if (state.roundNumber > LONG_WINTER_END_ROUND + 1) {
      console.error(mapId, "soft-lock: passed Round 16 without a winner");
      process.exit(1);
    }
  }

  if (!state.winnerId) {
    console.error(mapId, "no winner");
    process.exit(1);
  }

  const lw = state.activeHazards.find((h) => h.kind === "long_winter");
  const sealed = lw?.territoryIds.length ?? 0;
  const scores = state.players.map((player) => ({
    id: player.playerId,
    cp: controlPoints(state, map, player.playerId),
  }));
  console.log(
    `${mapId}: winner=${state.winnerId} endedRound=${state.roundNumber} sealed=${sealed}/${map.territories.length} scores=${JSON.stringify(scores)} (LW ${LONG_WINTER_START_ROUND}→${LONG_WINTER_END_ROUND})`,
  );
}

console.log("OK: all maps ended with a winner by Winter Armistice / earlier victory");
