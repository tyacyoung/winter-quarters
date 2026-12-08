import { describe, expect, it } from "vitest";
import { attackerPower, defenderPower, isOverwhelming } from "./combat.js";
import { DOCTRINES, PLAIN_DOCTRINE, RULES, doctrineOf, doctrineText, orderCapFor } from "./doctrine.js";
import { FACTIONS, type Faction } from "./match-state.js";
import { reinforcementIncome } from "./reinforcements.js";
import { P1, P2, baseState, loadResolutionMap } from "./testing/resolution-fixtures.js";

describe("army doctrines", () => {
  const map = loadResolutionMap();
  const as = (faction: Faction) => {
    const state = baseState(map);
    return { ...state, players: state.players.map((p) => (p.playerId === P1 ? { ...p, faction } : p)) };
  };

  it("gives every army exactly one trait, in words", () => {
    for (const faction of FACTIONS) {
      const changed = (Object.keys(PLAIN_DOCTRINE) as (keyof typeof PLAIN_DOCTRINE)[]).filter(
        (key) => key !== "name" && DOCTRINES[faction][key] !== PLAIN_DOCTRINE[key],
      );
      expect(changed, faction).toHaveLength(1);
      expect(DOCTRINES[faction].name).not.toBe("");
      expect(doctrineText(faction)).not.toBe("No special trait.");
    }
  });

  it("Rangers give one more order", () => {
    expect(orderCapFor(as("frontier_ochre"), map, P1)).toBe(orderCapFor(as("continental_navy"), map, P1) + 1);
    expect(orderCapFor(as("frontier_ochre"), map, P2)).toBe(orderCapFor(as("continental_navy"), map, P2));
  });

  it("Royal Purse counts one more territory towards militia", () => {
    const eleven = (faction: Faction) => {
      const state = as(faction);
      const tiles = Array.from({ length: 11 }, (_, i) => ({ ...state.territories[0]!, territoryId: `x${i}` as never }));
      return { ...state, territories: tiles };
    };
    expect(reinforcementIncome(eleven("continental_navy"), { ...map, regions: [], territories: [] }, P1)).toBe(3);
    expect(reinforcementIncome(eleven("bourbon_ivory"), { ...map, regions: [], territories: [] }, P1)).toBe(4);
  });

  it("Volley Fire overwhelms at a lower ratio, Shock Columns hit harder, Drilled Lines dig deeper, Marines cross water", () => {
    expect(isOverwhelming(14, 10)).toBe(false);
    expect(isOverwhelming(14, 10, DOCTRINES.royal_crimson.overwhelmRatio)).toBe(true);
    expect(attackerPower(10, false, false, DOCTRINES.burgundy_guard, false).power).toBeGreaterThan(attackerPower(10, false, false, PLAIN_DOCTRINE, false).power);
    expect(defenderPower(10, true, false, DOCTRINES.hessian_emerald, 0)).toBeGreaterThan(defenderPower(10, true, false, PLAIN_DOCTRINE, 0));
    expect(attackerPower(10, false, false, DOCTRINES.continental_navy, true).power).toBeGreaterThan(attackerPower(10, false, false, PLAIN_DOCTRINE, true).power);
    expect(attackerPower(10, false, false, DOCTRINES.continental_navy, false).power).toBe(attackerPower(10, false, false, PLAIN_DOCTRINE, false).power);
  });

  it("can be switched off for balance runs", () => {
    RULES.doctrines = false;
    try {
      expect(doctrineOf(as("frontier_ochre"), P1)).toBe(PLAIN_DOCTRINE);
    } finally {
      RULES.doctrines = true;
    }
  });
});
