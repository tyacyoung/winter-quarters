import { describe, expect, it } from "vitest";
import { loadCuratedMap } from "../maps/catalog.js";
import { loadLegacyMap } from "../maps/legacy.js";
import { resolveRound } from "../resolve-round.js";
import { validateOrders } from "../validate-orders.js";
import { bootstrapAiMatch, seatsFromPersonalities } from "./bootstrap.js";
import { AI_DIFFICULTIES, generateAiOrders } from "./generate-orders.js";
import { simulateAiMatch } from "../tournament/simulate.js";
import { CURATED_MAP_IDS } from "../maps/catalog.js";
import { AI_PERSONALITIES } from "./personalities.js";
import type { AiPersonality } from "./personalities.js";

describe("generateAiOrders", () => {
  const map = loadLegacyMap("twin-rivers");
  const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2)!;

  function start(personalities: readonly AiPersonality[]) {
    const seats = seatsFromPersonalities(personalities, layout.playerCount);
    const state = bootstrapAiMatch({
      map,
      layout,
      seats,
      hazardSeed: 0xc0ffee,
    });
    return { state, seats };
  }

  it("emits schema-valid orders for every personality", () => {
    for (const personality of AI_PERSONALITIES) {
      const { state, seats } = start([personality, "aggressive_raider"]);
      const orders = generateAiOrders({
        state,
        map,
        playerId: seats[0]!.playerId,
        personality,
      });
      const validation = validateOrders(state, map, orders);
      expect(validation.ok, `${personality}: ${JSON.stringify(validation.issues)}`).toBe(true);
      expect(orders.playerId).toBe(seats[0]!.playerId);
      expect(orders.roundNumber).toBe(state.roundNumber);
    }
  });

  it("is deterministic for the same state and personality", () => {
    const { state, seats } = start(["weather_opportunist", "cautious_entrencer"]);
    const first = generateAiOrders({
      state,
      map,
      playerId: seats[0]!.playerId,
      personality: "weather_opportunist",
    });
    for (let index = 0; index < 20; index += 1) {
      expect(
        generateAiOrders({
          state,
          map,
          playerId: seats[0]!.playerId,
          personality: "weather_opportunist",
        }),
      ).toEqual(first);
    }
  });

  it("biases Cautious Entrencher toward entrench orders on openers", () => {
    const { state, seats } = start(["cautious_entrencer", "aggressive_raider"]);
    const orders = generateAiOrders({
      state,
      map,
      playerId: seats[0]!.playerId,
      personality: "cautious_entrencer",
      difficulty: "easy",
    });
    const entrenches = orders.tacticalOrders.filter((order) => order.type === "entrench");
    expect(entrenches.length).toBeGreaterThan(0);
  });

  it("biases Aggressive Raider toward marches when lethal targets exist", () => {
    const { state, seats } = start(["aggressive_raider", "cautious_entrencer"]);
    // Pump a border stack so lethal odds appear.
    const playerId = seats[0]!.playerId;
    const owned = state.territories.filter((tile) => tile.ownerId === playerId);
    const frontier = owned[0]!;
    const boosted = {
      ...state,
      territories: state.territories.map((tile) =>
        tile.territoryId === frontier.territoryId
          ? { ...tile, troopCount: 12 }
          : tile,
      ),
    };
    const orders = generateAiOrders({
      state: boosted,
      map,
      playerId,
      personality: "aggressive_raider",
    });
    const marches = orders.tacticalOrders.filter((order) => order.type === "march");
    expect(marches.length).toBeGreaterThan(0);
  });

  it("marches from the start when a commander holds only two territories", () => {
    // Four- and six-commander tables start everyone on two territories. Militia may land
    // on both, and the garrisons already there must still be able to march.
    const frontier = loadLegacyMap("frozen-frontier");
    for (const spawn of frontier.spawnLayouts.filter((entry) => entry.playerCount >= 4)) {
      const seats = seatsFromPersonalities(AI_PERSONALITIES, spawn.playerCount);
      let state = bootstrapAiMatch({ map: frontier, layout: spawn, seats, hazardSeed: 0xc0ffee });
      let marches = 0;
      for (let round = 0; round < 3; round += 1) {
        const orders = seats.map((seat) =>
          generateAiOrders({ state, map: frontier, playerId: seat.playerId, personality: seat.personality }),
        );
        for (const payload of orders) {
          expect(validateOrders(state, frontier, payload).ok).toBe(true);
          marches += payload.tacticalOrders.filter((order) => order.type === "march").length;
        }
        const next = resolveRound({ state, map: frontier, orders });
        expect(next.ok).toBe(true);
        if (!next.ok) return;
        state = next.state;
      }
      expect(marches).toBeGreaterThan(seats.length);
    }
  });

  it("emits legal, repeatable orders at every level, fog on or off", () => {
    for (const fog of [true, false]) {
      for (const difficulty of AI_DIFFICULTIES) {
        const crossing = loadCuratedMap("the-crossing");
        const spawn = crossing.spawnLayouts[0]!;
        const seats = seatsFromPersonalities(AI_PERSONALITIES, spawn.playerCount);
        let state = bootstrapAiMatch({
          map: crossing,
          layout: spawn,
          seats,
          hazardSeed: 0xf06,
          mutators: {
            blizzards: true,
            freezingRivers: true,
            shiftingBlockades: true,
            wildernessFog: fog,
            longWinter: true,
          },
        });
        for (let round = 0; round < 8 && state.winnerId === null; round += 1) {
          const orders = seats
            .filter((seat) => state.players.find((p) => p.playerId === seat.playerId)?.isEliminated === false)
            .map((seat) => {
              const input = { state, map: crossing, playerId: seat.playerId, personality: seat.personality, difficulty };
              const payload = generateAiOrders(input);
              expect(generateAiOrders(input)).toEqual(payload);
              const check = validateOrders(state, crossing, payload);
              expect(check.ok, `${difficulty}: ${JSON.stringify(check.issues)}`).toBe(true);
              return payload;
            });
          const next = resolveRound({ state, map: crossing, orders });
          expect(next.ok).toBe(true);
          if (!next.ok) return;
          state = next.state;
        }
      }
    }
  });

  it("each level beats the one below it", () => {
    const ladder = [
      ["normal", "easy"],
      ["hard", "normal"],
    ] as const;
    for (const [better, worse] of ladder) {
      let wins = 0;
      let games = 0;
      for (const id of CURATED_MAP_IDS) {
        const board = loadCuratedMap(id);
        const spawn = board.spawnLayouts.find((entry) => entry.playerCount === 2);
        if (!spawn) continue;
        for (let match = 0; match < 4; match += 1) {
          const swap = match % 2 === 1;
          const result = simulateAiMatch({
            map: board,
            layout: spawn,
            personalities: ["weather_opportunist", "weather_opportunist"],
            difficulties: swap ? [worse, better] : [better, worse],
            hazardSeed: 0x1adde2 + (match >> 1),
            maxRounds: 40,
          });
          games += 1;
          if (result.winnerSpawnSlot === (swap ? 1 : 0)) wins += 1;
        }
      }
      expect(wins / games, `${better} over ${worse}: ${wins}/${games}`).toBeGreaterThan(0.6);
    }
  }, 60_000);
});
