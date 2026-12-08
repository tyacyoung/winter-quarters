import { describe, expect, it } from "vitest";
import { asTerritoryId } from "./ids.js";
import {
  P1,
  P2,
  baseState,
  emptyOrders,
  loadResolutionMap,
} from "./testing/resolution-fixtures.js";
import { resolveRound } from "./resolve-round.js";
import { validateOrders } from "./validate-orders.js";

describe("validateOrders", () => {
  const map = loadResolutionMap();

  it("accepts a legal empty-tactics reinforce-only payload", () => {
    const state = baseState(map);
    const orders = emptyOrders(state, map, P1);
    expect(validateOrders(state, map, orders).ok).toBe(true);
  });

  describe("a territory that takes militia", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 4, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 4, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 5, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 3, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const ordersMarching = (troopCount: number) =>
      emptyOrders(state, map, P1, {
        reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: income }],
        tacticalOrders: [{ type: "march", fromId: asTerritoryId("t1"), toId: asTerritoryId("t2"), troopCount }],
      });

    it("may still march with the troops that were already there", () => {
      expect(validateOrders(state, map, ordersMarching(3)).ok).toBe(true);
    });

    it("may send the new militia too, as long as one troop stays", () => {
      expect(validateOrders(state, map, ordersMarching(3 + income)).ok).toBe(true);
      const result = validateOrders(state, map, ordersMarching(4 + income));
      expect(result.ok).toBe(false);
      expect(result.issues.some((issue) => issue.message.includes("garrison"))).toBe(true);
    });

    it("keeps the new militia at home when the march leaves", () => {
      const resolved = resolveRound({
        state,
        map,
        orders: [ordersMarching(3), emptyOrders(state, map, P2)],
      });
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) return;
      const tile = (id: string) => resolved.state.territories.find((t) => t.territoryId === id)!;
      expect(tile("t1").troopCount).toBe(1 + income);
      expect(tile("t2").troopCount).toBe(4 + 3);
    });
  });

  it("rejects marches that leave no garrison", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 2, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 4, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 5, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 3, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const base = emptyOrders(state, map, P1);
    const reinforceOnT2 = {
      territoryId: asTerritoryId("t2"),
      troopCount: base.reinforcements[0]!.troopCount,
    };
    const orders = emptyOrders(state, map, P1, {
      reinforcements: [reinforceOnT2],
      tacticalOrders: [
        { type: "march", fromId: asTerritoryId("t1"), toId: asTerritoryId("t2"), troopCount: 2 },
      ],
    });
    const result = validateOrders(state, map, orders);
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes("garrison"))).toBe(true);
  });

  it("rejects marches across a closed frozen river", () => {
    const state = baseState(map);
    const base = emptyOrders(state, map, P1);
    const orders = emptyOrders(state, map, P1, {
      reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: base.reinforcements[0]!.troopCount }],
      tacticalOrders: [
        { type: "march", fromId: asTerritoryId("t2"), toId: asTerritoryId("t4"), troopCount: 1 },
      ],
    });
    const result = validateOrders(state, map, orders);
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes("frozen river"))).toBe(true);
  });

  it("rejects heavy marches across a blockaded sea lane but allows scouts", () => {
    const state = baseState(map, {
      activeHazards: [
        {
          kind: "sea_blockade",
          edges: [{ fromId: asTerritoryId("t3"), toId: asTerritoryId("t4") }],
        },
      ],
    });
    const base = emptyOrders(state, map, P2);
    const heavy = emptyOrders(state, map, P2, {
      reinforcements: [{ territoryId: asTerritoryId("t4"), troopCount: base.reinforcements[0]!.troopCount }],
      tacticalOrders: [
        { type: "march", fromId: asTerritoryId("t3"), toId: asTerritoryId("t4"), troopCount: 3 },
      ],
    });
    expect(validateOrders(state, map, heavy).ok).toBe(false);

    const scout = emptyOrders(state, map, P2, {
      reinforcements: [{ territoryId: asTerritoryId("t4"), troopCount: base.reinforcements[0]!.troopCount }],
      tacticalOrders: [
        { type: "march", fromId: asTerritoryId("t3"), toId: asTerritoryId("t4"), troopCount: 2 },
      ],
    });
    expect(validateOrders(state, map, scout).ok).toBe(true);
  });

  it("rejects marches out of a blizzard-sealed territory", () => {
    const state = baseState(map, {
      activeHazards: [
        { kind: "blizzard", territoryIds: [asTerritoryId("t1"), asTerritoryId("t2")] },
      ],
    });
    const base = emptyOrders(state, map, P1);
    const orders = emptyOrders(state, map, P1, {
      reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: base.reinforcements[0]!.troopCount }],
      tacticalOrders: [
        { type: "march", fromId: asTerritoryId("t2"), toId: asTerritoryId("t3"), troopCount: 1 },
      ],
    });
    expect(validateOrders(state, map, orders).ok).toBe(false);
  });

  it("rejects a fourth tactical order without a Command Arsenal", () => {
    const state = baseState(map);
    const income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const result = validateOrders(
      state,
      map,
      emptyOrders(state, map, P1, {
        reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: income }],
        tacticalOrders: [
          { type: "entrench", territoryId: asTerritoryId("t1") },
          { type: "entrench", territoryId: asTerritoryId("t2") },
          {
            type: "march",
            fromId: asTerritoryId("t1"),
            toId: asTerritoryId("t4"),
            troopCount: 1,
          },
          {
            type: "march",
            fromId: asTerritoryId("t2"),
            toId: asTerritoryId("t3"),
            troopCount: 1,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.message.includes("at most 3"))).toBe(true);
  });
});
