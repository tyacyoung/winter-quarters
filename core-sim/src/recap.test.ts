import { describe, expect, it } from "vitest";
import { bootstrapAiMatch, seatsFromPersonalities } from "./ai/bootstrap.js";
import { generateAiOrders } from "./ai/generate-orders.js";
import { AI_PERSONALITIES } from "./ai/personalities.js";
import { asPlayerId } from "./ids.js";
import { loadCuratedMap } from "./maps/catalog.js";
import { loadLegacyMap } from "./maps/legacy.js";
import { emptyRecap, recordRound, turningPoint, type MatchRecap } from "./recap.js";
import { resolveRound } from "./resolve-round.js";

describe("match recap", () => {
  it("follows a whole AI war", () => {
    const map = loadLegacyMap("twin-rivers");
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2)!;
    const seats = seatsFromPersonalities(AI_PERSONALITIES, 2);
    let state = bootstrapAiMatch({ map, layout, seats, hazardSeed: 99 });
    let recap = emptyRecap(state);
    let neutralLosses = 0;
    let allLosses = 0;
    while (state.winnerId === null && recap.rounds < 30) {
      const orders = seats
        .filter((seat) => state.territories.some((tile) => tile.ownerId === seat.playerId))
        .map((seat) => generateAiOrders({ state, map, playerId: seat.playerId, personality: seat.personality }));
      const next = resolveRound({ state, map, orders });
      expect(next.ok).toBe(true);
      if (!next.ok) return;
      for (const event of next.events) {
        if (event.type === "EVENT_BATTLE_RESULT") {
          for (const side of event.sides) {
            allLosses += side.losses;
            if (side.playerId === null) neutralLosses += side.losses;
          }
        } else if (event.type === "EVENT_BORDER_CLASH") {
          allLosses += event.sideA.losses + event.sideB.losses;
        }
      }
      recap = recordRound(recap, state.roundNumber, next.events, next.state);
      state = next.state;
    }

    for (const seat of seats) {
      const history = recap.territoryHistory[seat.playerId]!;
      expect(history).toHaveLength(recap.rounds + 1);
      expect(history[history.length - 1]).toBe(state.territories.filter((t) => t.ownerId === seat.playerId).length);
    }
    const playerLosses = recap.players.reduce((sum, line) => sum + line.troopsLost, 0);
    expect(playerLosses + neutralLosses).toBe(allLosses);
    expect(recap.biggestBattle).not.toBeNull();
    for (const line of recap.players) expect(line.peakTerritories).toBe(Math.max(...recap.territoryHistory[line.playerId]!));
    // JSON round-trips unchanged, so the server can send it as is.
    expect(JSON.parse(JSON.stringify(recap))).toEqual(recap);
  });

  it("finds the round the eventual leader pulled ahead for good", () => {
    const a = asPlayerId("p1");
    const b = asPlayerId("p2");
    const recap: MatchRecap = {
      rounds: 5,
      territoryHistory: { [a]: [3, 4, 3, 5, 6, 7], [b]: [3, 3, 4, 4, 3, 2] },
      players: [],
      biggestBattle: null,
    };
    expect(turningPoint(recap, a)).toEqual({ round: 3, playerId: a });
    expect(turningPoint(recap, b)).toBeNull();
  });
});
