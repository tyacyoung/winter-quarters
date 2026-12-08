import { describe, expect, it } from "vitest";
import { LONG_WINTER_END_ROUND } from "./hazards.js";
import { asPlayerId, asTerritoryId } from "./ids.js";
import {
  applyUnderdogSupply,
  evaluateEndOfRound,
  evaluateVictory,
  evaluateWinterArmistice,
  LANDMARK_DOMINION_EARLIEST_ROUND,
  markEliminations,
} from "./victory.js";
import { loadResolutionMap } from "./testing/resolution-fixtures.js";
import { baseState, P1, P2 } from "./testing/resolution-fixtures.js";

describe("victory and underdog", () => {
  const map = loadResolutionMap();

  it("marks players with zero territories eliminated", () => {
    const state = baseState(map);
    const territories = state.territories.map((territory) =>
      territory.ownerId === P2 ? { ...territory, ownerId: P1 } : territory,
    );
    const players = markEliminations(state.players, territories);
    expect(players.find((player) => player.playerId === P2)?.isEliminated).toBe(true);
  });

  it("wins total elimination when one commander remains", () => {
    const state = baseState(map, { victoryMode: "total_elimination" });
    const territories = state.territories.map((territory) => ({
      ...territory,
      ownerId: P1,
    }));
    const players = markEliminations(state.players, territories);
    expect(evaluateVictory(state, map, players, territories)).toBe(P1);
  });

  it("wins conquest at 65% control", () => {
    const state = baseState(map, { victoryMode: "conquest_threshold" });
    const territories = [
      { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t3"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t4"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 2, isEntrenched: false },
    ];
    expect(evaluateVictory(state, map, state.players, territories)).toBe(P1);
  });

  // Map has star_fort t2, arsenal t3, harbor t4 — all three held by P1.
  const threeLandmarks = [
    { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 2, isEntrenched: false },
    { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 2, isEntrenched: false },
    { territoryId: asTerritoryId("t3"), ownerId: P1, troopCount: 2, isEntrenched: false },
    { territoryId: asTerritoryId("t4"), ownerId: P1, troopCount: 2, isEntrenched: false },
    { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 2, isEntrenched: false },
  ];

  it("wins landmark dominion with 3 landmarks", () => {
    const state = baseState(map, {
      victoryMode: "landmark_dominion",
      roundNumber: LANDMARK_DOMINION_EARLIEST_ROUND,
    });
    expect(evaluateVictory(state, map, state.players, threeLandmarks)).toBe(P1);
  });

  it("does not award landmark dominion before rivals have had time to answer", () => {
    for (let round = 1; round < LANDMARK_DOMINION_EARLIEST_ROUND; round += 1) {
      const state = baseState(map, { victoryMode: "landmark_dominion", roundNumber: round });
      expect(evaluateVictory(state, map, state.players, threeLandmarks)).toBeNull();
    }
  });

  it("grants a one-time underdog cache against a 10+ territory leader", () => {
    const leader = asPlayerId("p2");
    const underdog = asPlayerId("p1");
    const players = [
      {
        playerId: underdog,
        faction: "continental_navy" as const,
        isEliminated: false,
        controlledBy: "human" as const,
        underdogCacheGranted: false,
      },
      {
        playerId: leader,
        faction: "royal_crimson" as const,
        isEliminated: false,
        controlledBy: "human" as const,
        underdogCacheGranted: false,
      },
    ];
    const territories = [
      { territoryId: asTerritoryId("u1"), ownerId: underdog, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("u2"), ownerId: underdog, troopCount: 2, isEntrenched: false },
      ...Array.from({ length: 10 }, (_, index) => ({
        territoryId: asTerritoryId(`l${index}`),
        ownerId: leader,
        troopCount: 2,
        isEntrenched: false,
      })),
    ];
    const once = applyUnderdogSupply(players, territories);
    expect(once.grantedTo).toEqual([underdog]);
    expect(once.players.find((player) => player.playerId === underdog)?.underdogCacheGranted).toBe(
      true,
    );
    expect(
      once.territories.find((territory) => territory.territoryId === "u1")?.troopCount,
    ).toBe(5);

    const twice = applyUnderdogSupply(once.players, once.territories);
    expect(twice.grantedTo).toEqual([]);
  });

  it("Winter Armistice awards highest control points at Round 16", () => {
    const state = baseState(map, {
      victoryMode: "total_elimination",
      roundNumber: LONG_WINTER_END_ROUND,
      mutators: {
        blizzards: false,
        freezingRivers: false,
        shiftingBlockades: false,
        wildernessFog: false,
        longWinter: true,
      },
    });
    // P1 holds more territories (+ landmarks on the resolution map) → higher CP.
    const territories = [
      { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t3"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 8, isEntrenched: false },
      { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 8, isEntrenched: false },
    ];
    expect(evaluateWinterArmistice(state, map, state.players, territories)).toBe(P1);
    expect(evaluateEndOfRound(state, map, state.players, territories).winnerId).toBe(P1);
  });

  it("Winter Armistice breaks CP ties with total troops", () => {
    const state = baseState(map, {
      victoryMode: "total_elimination",
      roundNumber: LONG_WINTER_END_ROUND,
      mutators: {
        blizzards: false,
        freezingRivers: false,
        shiftingBlockades: false,
        wildernessFog: false,
        longWinter: true,
      },
    });
    // Each holds one non-landmark → equal CP; P2 has more troops.
    const even = [
      { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 4, isEntrenched: false },
      { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 9, isEntrenched: false },
      { territoryId: asTerritoryId("t2"), ownerId: null, troopCount: 1, isEntrenched: false },
      { territoryId: asTerritoryId("t3"), ownerId: null, troopCount: 1, isEntrenched: false },
      { territoryId: asTerritoryId("t4"), ownerId: null, troopCount: 1, isEntrenched: false },
    ];
    expect(evaluateWinterArmistice(state, map, state.players, even)).toBe(P2);
  });

  it("Winter Armistice does not fire before Round 16 while tiles remain unsealed", () => {
    const state = baseState(map, {
      victoryMode: "total_elimination",
      roundNumber: LONG_WINTER_END_ROUND - 1,
      mutators: {
        blizzards: false,
        freezingRivers: false,
        shiftingBlockades: false,
        wildernessFog: false,
        longWinter: true,
      },
    });
    expect(evaluateVictory(state, map, state.players, state.territories)).toBeNull();
    expect(evaluateWinterArmistice(state, map, state.players, state.territories)).toBeNull();
  });
});
