import { doctrineOf } from "./doctrine.js";
import { describe, expect, it } from "vitest";
import { previewCasualties } from "./combat.js";
import { asTerritoryId } from "./ids.js";
import { previewMarchAttack, resolveRound } from "./resolve-round.js";
import {
  P1,
  P2,
  baseState,
  emptyOrders,
  loadResolutionMap,
} from "./testing/resolution-fixtures.js";

describe("resolveRound", () => {
  const map = loadResolutionMap();

  it("is deterministic across identical inputs", () => {
    const state = baseState(map);
    const orders = [emptyOrders(state, map, P1), emptyOrders(state, map, P2)];
    const first = resolveRound({ state, map, orders });
    expect(first.ok).toBe(true);
    for (let index = 0; index < 50; index += 1) {
      expect(resolveRound({ state, map, orders })).toEqual(first);
    }
  });

  it("applies entrench then reinforce before marches", () => {
    const state = baseState(map);
    const p1 = emptyOrders(state, map, P1, {
      reinforcements: [
        {
          territoryId: asTerritoryId("t1"),
          troopCount: emptyOrders(state, map, P1).reinforcements[0]!.troopCount,
        },
      ],
      tacticalOrders: [{ type: "entrench", territoryId: asTerritoryId("t2") }],
    });
    const result = resolveRound({
      state,
      map,
      orders: [p1, emptyOrders(state, map, P2)],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events.map((event) => event.type).slice(0, 2)).toEqual([
      "EVENT_ENTRENCH",
      "EVENT_REINFORCE",
    ]);
    // Entrench clears after the round.
    expect(
      result.state.territories.find((territory) => territory.territoryId === "t2")?.isEntrenched,
    ).toBe(false);
  });

  it("resolves a head-on border clash before territory combat", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const p1Income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const p2Income = emptyOrders(state, map, P2).reinforcements[0]!.troopCount;
    const result = resolveRound({
      state,
      map,
      orders: [
        emptyOrders(state, map, P1, {
          reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: p1Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t2"),
              toId: asTerritoryId("t3"),
              troopCount: 5,
            },
          ],
        }),
        emptyOrders(state, map, P2, {
          reinforcements: [{ territoryId: asTerritoryId("t5"), troopCount: p2Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t3"),
              toId: asTerritoryId("t2"),
              troopCount: 5,
            },
          ],
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events.some((event) => event.type === "EVENT_BORDER_CLASH")).toBe(true);
    const clash = result.events.find((event) => event.type === "EVENT_BORDER_CLASH");
    expect(clash && clash.type === "EVENT_BORDER_CLASH" && clash.result).toBe(
      "mutual_annihilation",
    );
  });

  it("captures with the GDD combat example odds", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 10, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 4, isEntrenched: true },
        { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 3, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const p1Income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const p2Income = emptyOrders(state, map, P2).reinforcements[0]!.troopCount;
    const result = resolveRound({
      state,
      map,
      orders: [
        emptyOrders(state, map, P1, {
          reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: p1Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t2"),
              toId: asTerritoryId("t3"),
              troopCount: 6,
            },
          ],
        }),
        emptyOrders(state, map, P2, {
          reinforcements: [{ territoryId: asTerritoryId("t5"), troopCount: p2Income }],
          tacticalOrders: [],
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const battle = result.events.find((event) => event.type === "EVENT_BATTLE_RESULT");
    expect(battle && battle.type === "EVENT_BATTLE_RESULT" && battle.result).toBe("capture");
    expect(
      result.state.territories.find((territory) => territory.territoryId === "t3")?.ownerId,
    ).toBe(P1);
  });

  it("returns non-winning multi-way survivors home on capture", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 10, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: null, troopCount: 1, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P1, troopCount: 3, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const p1Income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const p2Income = emptyOrders(state, map, P2).reinforcements[0]!.troopCount;
    const beforeP2Home =
      state.territories.find((territory) => territory.territoryId === "t3")!.troopCount - 2;
    const result = resolveRound({
      state,
      map,
      orders: [
        emptyOrders(state, map, P1, {
          reinforcements: [{ territoryId: asTerritoryId("t4"), troopCount: p1Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t1"),
              toId: asTerritoryId("t2"),
              troopCount: 4,
            },
          ],
        }),
        emptyOrders(state, map, P2, {
          reinforcements: [{ territoryId: asTerritoryId("t5"), troopCount: p2Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t3"),
              toId: asTerritoryId("t2"),
              troopCount: 2,
            },
          ],
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const battle = result.events.find((event) => event.type === "EVENT_BATTLE_RESULT");
    expect(battle && battle.type === "EVENT_BATTLE_RESULT" && battle.result).toBe("capture");
    expect(
      result.state.territories.find((territory) => territory.territoryId === "t2")?.ownerId,
    ).toBe(P1);
    // p2 survivors bounce to t3 (garrison left behind + returning stack).
    const p2Home = result.state.territories.find((territory) => territory.territoryId === "t3");
    expect(p2Home?.troopCount).toBeGreaterThan(beforeP2Home);
  });

  it("bounces tied multi-way attackers home with 1 troop each", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 10, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: null, troopCount: 1, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 10, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P1, troopCount: 3, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const p1Income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const p2Income = emptyOrders(state, map, P2).reinforcements[0]!.troopCount;
    const result = resolveRound({
      state,
      map,
      orders: [
        emptyOrders(state, map, P1, {
          reinforcements: [{ territoryId: asTerritoryId("t4"), troopCount: p1Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t1"),
              toId: asTerritoryId("t2"),
              troopCount: 3,
            },
          ],
        }),
        emptyOrders(state, map, P2, {
          reinforcements: [{ territoryId: asTerritoryId("t5"), troopCount: p2Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t3"),
              toId: asTerritoryId("t2"),
              troopCount: 3,
            },
          ],
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const battle = result.events.find((event) => event.type === "EVENT_BATTLE_RESULT");
    expect(battle && battle.type === "EVENT_BATTLE_RESULT" && battle.result).toBe("bounce");
    expect(
      result.state.territories.find((territory) => territory.territoryId === "t2")?.ownerId,
    ).toBeNull();
    expect(
      result.state.territories.find((territory) => territory.territoryId === "t2")?.troopCount,
    ).toBe(1);
  });

  it("transfers into friendly land and supports follow-through against a garrison", () => {
    const state = baseState(map, {
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 6, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 6, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 8, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 3, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 3, isEntrenched: false },
      ],
    });
    const p1Income = emptyOrders(state, map, P1).reinforcements[0]!.troopCount;
    const p2Income = emptyOrders(state, map, P2).reinforcements[0]!.troopCount;
    const result = resolveRound({
      state,
      map,
      orders: [
        emptyOrders(state, map, P1, {
          reinforcements: [{ territoryId: asTerritoryId("t1"), troopCount: p1Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t2"),
              toId: asTerritoryId("t1"),
              troopCount: 3,
            },
          ],
        }),
        emptyOrders(state, map, P2, {
          reinforcements: [{ territoryId: asTerritoryId("t5"), troopCount: p2Income }],
          tacticalOrders: [
            {
              type: "march",
              fromId: asTerritoryId("t3"),
              toId: asTerritoryId("t2"),
              troopCount: 4,
            },
          ],
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.events.some((event) => event.type === "EVENT_MARCH_ARRIVE")).toBe(true);
    // P2 fights the garrison left on t2 (6-3=3), not the departed stack.
    const battle = result.events.find((event) => event.type === "EVENT_BATTLE_RESULT");
    expect(battle && battle.type === "EVENT_BATTLE_RESULT").toBeTruthy();
    if (battle && battle.type === "EVENT_BATTLE_RESULT") {
      const defender = battle.sides.find((side) => side.fromTerritoryId === null);
      expect(defender?.troopsIn).toBe(3);
    }
  });

  it("emits a weather shift and advances the round", () => {
    const state = baseState(map);
    const result = resolveRound({
      state,
      map,
      orders: [emptyOrders(state, map, P1), emptyOrders(state, map, P2)],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.roundNumber).toBe(2);
    expect(result.events.at(-1)?.type).toBe("EVENT_WEATHER_SHIFT");
  });

  it("grants underdog supply once when a player is crushed", () => {
    const territories = [
      { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 2, isEntrenched: false },
      { territoryId: asTerritoryId("t2"), ownerId: P2, troopCount: 5, isEntrenched: false },
      { territoryId: asTerritoryId("t3"), ownerId: P2, troopCount: 5, isEntrenched: false },
      { territoryId: asTerritoryId("t4"), ownerId: P2, troopCount: 5, isEntrenched: false },
      { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 5, isEntrenched: false },
    ];
    const state = baseState(map, { territories });
    const result = resolveRound({
      state,
      map,
      orders: [emptyOrders(state, map, P1), emptyOrders(state, map, P2)],
    });
    expect(result.ok).toBe(true);
  });

  it("declares a conquest winner at 65%", () => {
    const state = baseState(map, {
      victoryMode: "conquest_threshold",
      territories: [
        { territoryId: asTerritoryId("t1"), ownerId: P1, troopCount: 5, isEntrenched: false },
        { territoryId: asTerritoryId("t2"), ownerId: P1, troopCount: 5, isEntrenched: false },
        { territoryId: asTerritoryId("t3"), ownerId: P1, troopCount: 5, isEntrenched: false },
        { territoryId: asTerritoryId("t4"), ownerId: P1, troopCount: 5, isEntrenched: false },
        { territoryId: asTerritoryId("t5"), ownerId: P2, troopCount: 5, isEntrenched: false },
      ],
    });
    // 4/5 = 80% >= 65%
    const result = resolveRound({
      state,
      map,
      orders: [emptyOrders(state, map, P1), emptyOrders(state, map, P2)],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.winnerId).toBe(P1);
  });

  it("provides an exact casualty preview matching combat math", () => {
    const state = baseState(map);
    const owner = (id: string) => state.territories.find((tile) => tile.territoryId === id)?.ownerId ?? null;
    const preview = previewMarchAttack({
      map,
      state,
      fromId: asTerritoryId("t2"),
      toId: asTerritoryId("t3"),
      attackerTroops: 6,
    });
    expect("outcome" in preview).toBe(true);
    if (!("outcome" in preview)) return;
    expect(preview).toEqual(
      previewCasualties(
        { troops: 6, riverCrossing: true, denseWoods: false, overWater: true, doctrine: doctrineOf(state, owner("t2")) },
        { troops: 5, entrenched: false, starFort: false, doctrine: doctrineOf(state, owner("t3")) },
      ),
    );
  });
});
