import { describe, expect, it } from "vitest";
import { CARD_IDS, CARD_NUMBERS, LANDMARK_CARDS, cardDraws, deckOf, supplyCard, takeCards, type CardId, type CardPlay } from "./cards.js";
import { visibleTerritories } from "./visibility.js";
import { RULES } from "./doctrine.js";
import { asTerritoryId } from "./ids.js";
import type { MatchState } from "./match-state.js";
import { resolveRound } from "./resolve-round.js";
import { P1, P2, baseState, defaultMutators, emptyOrders, loadResolutionMap } from "./testing/resolution-fixtures.js";
import { parseTurnOrderPayload, type TacticalOrder } from "./turn-order.js";
import { validateOrders } from "./validate-orders.js";

const t = asTerritoryId;
const map = loadResolutionMap();

/** P1 holds t1 and t2, P2 holds t3, t4 and t5; each holds the given cards. */
function table(p1: readonly CardId[], p2: readonly CardId[] = [], round = 1): MatchState {
  const state = baseState(map, { mutators: { ...defaultMutators, blizzards: false, cards: true }, roundNumber: round });
  return {
    ...state,
    activeHazards: [],
    players: state.players.map((player) => ({ ...player, cards: player.playerId === P1 ? p1 : p2 })),
  };
}

function play(
  state: MatchState,
  p1: { orders?: TacticalOrder[]; card?: CardPlay },
  p2: { orders?: TacticalOrder[]; card?: CardPlay } = {},
) {
  const result = resolveRound({
    state,
    map,
    orders: [
      emptyOrders(state, map, P1, { tacticalOrders: p1.orders ?? [], ...(p1.card ? { cards: [p1.card] } : {}) }),
      emptyOrders(state, map, P2, { tacticalOrders: p2.orders ?? [], ...(p2.card ? { cards: [p2.card] } : {}) }),
    ],
  });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  const tile = (id: string) => result.state.territories.find((entry) => entry.territoryId === id)!;
  const battle = result.events.find((event) => event.type === "EVENT_BATTLE_RESULT");
  return { ...result, tile, battle: battle?.type === "EVENT_BATTLE_RESULT" ? battle : null };
}

const assault: TacticalOrder = { type: "march", fromId: t("t1"), toId: t("t4"), troopCount: 8 };

describe("cards", () => {
  it("levy raises extra militia where it is played and leaves the hand", () => {
    const plain = play(table(["levy"]), {});
    const levied = play(table(["levy"]), { card: { card: "levy", territoryId: t("t2") } });
    expect(levied.tile("t2").troopCount).toBe(plain.tile("t2").troopCount + CARD_NUMBERS.levyTroops);
    expect(levied.state.players[0]!.cards).toEqual([]);
    expect(levied.events[0]).toMatchObject({ type: "EVENT_CARD", card: "levy", playerId: P1 });
    expect(plain.state.players[0]!.cards).toEqual(["levy"]);
  });

  it("bombardment thins a neighbouring garrison before the fighting", () => {
    const plain = play(table(["bombardment"]), {});
    const shelled = play(table(["bombardment"]), { card: { card: "bombardment", territoryId: t("t4") } });
    expect(shelled.tile("t4").troopCount).toBe(plain.tile("t4").troopCount - CARD_NUMBERS.bombardLoss);
  });

  it("ambush costs every attacking column troops on the way in", () => {
    const plain = play(table([], ["ambush"]), { orders: [assault] });
    const ambushed = play(table([], ["ambush"]), { orders: [assault] }, { card: { card: "ambush", territoryId: t("t4") } });
    const losses = (run: typeof plain) => run.battle!.sides.find((side) => side.playerId === P1)!.losses;
    expect(losses(ambushed)).toBeGreaterThanOrEqual(losses(plain) + 1);
  });

  it("redoubt makes a territory defend as a star fort", () => {
    const plain = play(table([], ["redoubt"]), { orders: [assault] });
    const dug = play(table([], ["redoubt"]), { orders: [assault] }, { card: { card: "redoubt", territoryId: t("t4") } });
    const losses = (run: typeof plain) => run.battle!.sides.find((side) => side.playerId === P1)!.losses;
    expect(losses(dug)).toBeGreaterThan(losses(plain));
  });

  it("rearguard gets half a fallen garrison away to a neighbour", () => {
    const plain = play(table([], ["rearguard"]), { orders: [assault] });
    const covered = play(table([], ["rearguard"]), { orders: [assault] }, { card: { card: "rearguard", territoryId: t("t4") } });
    expect(plain.battle!.result).toBe("capture");
    expect(covered.battle!.result).toBe("capture");
    const garrison = covered.battle!.sides[0]!.troopsIn;
    expect(covered.tile("t3").troopCount).toBe(plain.tile("t3").troopCount + Math.floor(garrison / 2));
  });

  it("sappers make a march ignore the trench in front of it", () => {
    const state = table(["sappers"]);
    const held: MatchState = {
      ...state,
      territories: state.territories.map((tile) => (tile.territoryId === "t4" ? { ...tile, troopCount: 7 } : tile)),
    };
    const storm: TacticalOrder = { ...assault, troopCount: 9 };
    const dig: TacticalOrder = { type: "entrench", territoryId: t("t4") };
    const plain = play(held, { orders: [storm] }, { orders: [dig] });
    const sapped = play(held, { orders: [storm], card: { card: "sappers", territoryId: t("t1") } }, { orders: [dig] });
    const losses = (run: typeof plain) => run.battle!.sides.find((side) => side.playerId === P1)!.losses;
    expect(losses(sapped)).toBeLessThan(losses(plain));
  });

  it("guides take a march through the woods and over the bridge unharmed", () => {
    // P2 (no Marines) crosses the bridge into the woods at t2.
    const state = table([], ["guides"]);
    const bridge: TacticalOrder = { type: "march", fromId: t("t3"), toId: t("t2"), troopCount: 10 };
    const plain = play(state, {}, { orders: [bridge] });
    const guided = play(state, {}, { orders: [bridge], card: { card: "guides", territoryId: t("t3") } });
    const losses = (run: typeof plain) => run.battle!.sides.find((side) => side.playerId === P2)!.losses;
    expect(losses(guided)).toBeLessThan(losses(plain));
  });

  it("a forced march passes through friendly land to strike two steps away", () => {
    const state = table(["forced_march"]);
    const far: TacticalOrder = { type: "march", fromId: t("t1"), toId: t("t3"), troopCount: 4 };
    expect(validateOrders(state, map, emptyOrders(state, map, P1, { tacticalOrders: [far] })).ok).toBe(false);
    const forced = play(state, { orders: [far], card: { card: "forced_march", territoryId: t("t1") } });
    expect(forced.battle!.territoryId).toBe("t3");
    expect(forced.battle!.sides.find((side) => side.playerId === P1)!.troopsIn).toBe(4);
  });

  it("guides take a march over thin river ice", () => {
    const state = table(["guides"]);
    const ice: TacticalOrder = { type: "march", fromId: t("t2"), toId: t("t4"), troopCount: 3 };
    expect(validateOrders(state, map, emptyOrders(state, map, P1, { tacticalOrders: [ice] })).ok).toBe(false);
    const guided = play(state, { orders: [ice], card: { card: "guides", territoryId: t("t2") } });
    expect(guided.battle!.territoryId).toBe("t4");
  });

  it("winter stores keep a snowed-in garrison whole and let it march", () => {
    const state: MatchState = { ...table(["winter_stores"]), activeHazards: [{ kind: "blizzard", territoryIds: [t("t1")] }] };
    const plain = play(state, {});
    const stocked = play(state, { card: { card: "winter_stores", territoryId: t("t1") } });
    expect(stocked.tile("t1").troopCount).toBe(plain.tile("t1").troopCount + 1);
    expect(validateOrders(state, map, emptyOrders(state, map, P1, { tacticalOrders: [assault] })).ok).toBe(false);
    const out = { ...assault, troopCount: 4 };
    expect(
      validateOrders(state, map, emptyOrders(state, map, P1, { tacticalOrders: [out], cards: [{ card: "winter_stores", territoryId: t("t1") }] })).ok,
    ).toBe(true);
  });

  it("spies lift the fog for the round after they are sent", () => {
    const state = table(["spies"]);
    const foggy: MatchState = { ...state, mutators: { ...state.mutators, wildernessFog: true } };
    const hidden = (at: MatchState) => visibleTerritories(at, map, P1).find((tile) => tile.territoryId === "t5")!.troopCount;
    expect(hidden(foggy)).toBeNull();
    const sent = play(foggy, { card: { card: "spies", territoryId: t("t1") } });
    expect(hidden(sent.state)).not.toBeNull();
    const after = play(sent.state, {});
    expect(hidden(after.state)).toBeNull();
  });

  it("a redoubt digs the garrison in as well", () => {
    const dug = play(table([], ["redoubt"]), { orders: [assault] }, { card: { card: "redoubt", territoryId: t("t4") } });
    const trench = play(table([], ["redoubt"]), { orders: [assault] }, { orders: [{ type: "entrench", territoryId: t("t4") }] });
    const losses = (run: typeof dug) => run.battle!.sides.find((side) => side.playerId === P1)!.losses;
    expect(losses(dug)).toBeGreaterThanOrEqual(losses(trench));
  });

  describe("playing one", () => {
    const state = table(["sappers"]);
    const check = (extras: Parameters<typeof emptyOrders>[3]) => validateOrders(state, map, emptyOrders(state, map, P1, extras));

    it("needs the card in hand", () => {
      expect(check({ cards: [{ card: "levy", territoryId: t("t1") }] }).ok).toBe(false);
    });

    it("needs the right kind of territory", () => {
      expect(check({ cards: [{ card: "sappers", territoryId: t("t4") }] }).ok).toBe(false);
      expect(check({ tacticalOrders: [assault], cards: [{ card: "sappers", territoryId: t("t1") }] }).ok).toBe(true);
      const bomber = table(["bombardment"]);
      const at = (id: string) =>
        validateOrders(bomber, map, emptyOrders(bomber, map, P1, { cards: [{ card: "bombardment", territoryId: t(id) }] })).ok;
      expect(at("t4")).toBe(true);
      expect(at("t2")).toBe(false);
      expect(at("t5")).toBe(false);
    });

    it("uses an order when the rules say so", () => {
      const full = {
        tacticalOrders: [
          assault,
          { type: "entrench", territoryId: t("t2") } as const,
        ],
        cards: [{ card: "sappers", territoryId: t("t1") } as const],
      };
      // P1's army here is the Navy: three orders a round.
      const three = { ...full, tacticalOrders: [...full.tacticalOrders] };
      const was = RULES.cardCostsOrder;
      try {
        RULES.cardCostsOrder = true;
        expect(check(three).ok).toBe(true);
        const levy = table(["levy"]);
        const packed = emptyOrders(levy, map, P1, {
          tacticalOrders: [assault, { type: "entrench", territoryId: t("t2") }],
          cards: [{ card: "levy", territoryId: t("t2") }],
        });
        expect(validateOrders(levy, map, packed).ok).toBe(true);
      } finally {
        RULES.cardCostsOrder = was;
      }
    });

    it("is refused in a match without cards", () => {
      const off = { ...state, mutators: { ...state.mutators, cards: false } };
      const orders = emptyOrders(off, map, P1, { tacticalOrders: [assault], cards: [{ card: "sappers", territoryId: t("t1") }] });
      expect(validateOrders(off, map, orders).ok).toBe(false);
    });

    it("survives the wire", () => {
      const parsed = parseTurnOrderPayload(
        { playerId: "p1", roundNumber: 1, reinforcements: [], tacticalOrders: [], mapPings: [], cards: [{ card: "levy", territoryId: "t1" }] },
        { map, playerIds: [P1, P2], holdsCommandArsenal: false },
      );
      expect(parsed.ok && parsed.value.cards).toEqual([{ card: "levy", territoryId: "t1" }]);
      const bad = parseTurnOrderPayload(
        { playerId: "p1", roundNumber: 1, reinforcements: [], tacticalOrders: [], mapPings: [], cards: [{ card: "nuke", territoryId: "t1" }] },
        { map, playerIds: [P1, P2], holdsCommandArsenal: false },
      );
      expect(bad.ok).toBe(false);
    });
  });

  describe("earning them", () => {
    it("a full hand drops its oldest card for a new one", () => {
      expect(takeCards(["levy", "ambush"], ["guides"])).toEqual(["ambush", "guides"]);
      expect(takeCards([], ["guides"])).toEqual(["guides"]);
    });

    it("the supply order goes through the whole deck before it repeats", () => {
      const seen = new Set(Array.from({ length: CARD_IDS.length }, (_, round) => supplyCard(1234, round + 1)));
      expect(seen.size).toBe(CARD_IDS.length);
    });

    it("leaves out cards the table has no use for", () => {
      expect(deckOf({ ...defaultMutators, wildernessFog: false })).not.toContain("spies");
      expect(deckOf({ ...defaultMutators, wildernessFog: true })).toContain("spies");
      expect(deckOf({ ...defaultMutators, blizzards: false, longWinter: false })).not.toContain("winter_stores");
    });

    it("landmarks pay out their own kind of card on every third round", () => {
      const was = RULES.cardSource;
      try {
        RULES.cardSource = "landmark";
        const draw = (round: number) => {
          const state = table([], [], round);
          return cardDraws({ state, map, players: state.players, territories: state.territories, conquests: new Map() });
        };
        expect(draw(2)).toEqual([]);
        const dealt = draw(3);
        const mine = dealt.filter((entry) => entry.playerId === P1).map((entry) => entry.card);
        expect(mine).toHaveLength(1);
        expect(LANDMARK_CARDS.star_fort).toContain(mine[0]);
        // P2 holds an arsenal and a harbor: one card from each.
        expect(dealt.filter((entry) => entry.playerId === P2)).toHaveLength(2);
      } finally {
        RULES.cardSource = was;
      }
    });

    it("deals nothing when the match has no cards", () => {
      const state = { ...table([], [], 3), mutators: { ...defaultMutators } };
      expect(cardDraws({ state, map, players: state.players, territories: state.territories, conquests: new Map() })).toEqual([]);
    });
  });
});
