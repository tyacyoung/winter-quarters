import { describe, expect, it } from "vitest";
import {
  previewCasualties,
  resolveBorderClash,
  resolveMultiWayCombat,
  resolveTwoWayCombat,
} from "./combat.js";

describe("deterministic combat math", () => {
  it("matches the GDD 6 vs 4 entrenched example", () => {
    const preview = previewCasualties(
      { troops: 6 },
      { troops: 4, entrenched: true },
    );
    expect(preview.attacker.effectivePower).toBe(6);
    expect(preview.defender.effectivePower).toBe(5);
    expect(preview.attacker.losses).toBe(5);
    // Damage is 6; only 4 troops are present to lose.
    expect(preview.defender.losses).toBe(4);
    expect(preview.attacker.troopsOut).toBe(1);
    expect(preview.defender.troopsOut).toBe(0);
    expect(preview.outcome).toBe("attacker_wins");
  });

  it("applies the entrenched minimum +1 bonus for a lone defender", () => {
    const [, defender] = resolveTwoWayCombat({ troops: 1 }, { troops: 1, entrenched: true });
    expect(defender.effectivePower).toBe(2);
  });

  it("stacks star fort with entrench additively", () => {
    const [, defender] = resolveTwoWayCombat(
      { troops: 4 },
      { troops: 4, entrenched: true, starFort: true },
    );
    // 4 * (1 + 0.25 + 0.35) = 6.4
    expect(defender.effectivePower).toBeCloseTo(6.4);
  });

  it("applies river crossing penalty and woods attrition before the exchange", () => {
    const [attacker] = resolveTwoWayCombat(
      { troops: 6, riverCrossing: true, denseWoods: true },
      { troops: 1 },
    );
    // 6 → 5 after woods, then *0.85 = 4.25 power; defender deals 1 combat loss
    expect(attacker.troopsAfterAttrition).toBe(5);
    expect(attacker.effectivePower).toBeCloseTo(4.25);
    expect(attacker.losses).toBe(2); // 1 woods + 1 combat
    expect(attacker.troopsOut).toBe(4);
    expect(attacker.troopsOut).toBe(attacker.troopsIn - attacker.losses);
  });

  it("resolves border clash ties as mutual annihilation", () => {
    const clash = resolveBorderClash(3, 3, false);
    expect(clash.result).toBe("mutual_annihilation");
    expect(clash.sideA.troopsOut).toBe(0);
    expect(clash.sideB.troopsOut).toBe(0);
  });

  it("lets the larger border stack advance", () => {
    const clash = resolveBorderClash(5, 3, false);
    expect(clash.result).toBe("a_advances");
    expect(clash.sideA.troopsOut).toBe(2);
    expect(clash.sideB.troopsOut).toBe(0);
  });

  it("uses free-for-all multi-way math for open-field clashes", () => {
    const results = resolveMultiWayCombat([
      { role: "attacker", troops: 4 },
      { role: "attacker", troops: 2 },
    ]);
    // 4 is double 2, so the larger column is overwhelming: it loses 1 instead of 2.
    expect(results[0]?.troopsOut).toBe(3);
    expect(results[0]?.overwhelming).toBe(true);
    expect(results[1]?.troopsOut).toBe(0);
  });

  describe("overwhelming force", () => {
    it("halves an attacker's losses (rounded up) at double the defender's power", () => {
      const preview = previewCasualties({ troops: 6 }, { troops: 3 });
      expect(preview.attacker.overwhelming).toBe(true);
      expect(preview.attacker.losses).toBe(2);
      expect(preview.attacker.troopsOut).toBe(4);
      expect(preview.defender.troopsOut).toBe(0);
    });

    it("counts entrenchment toward the defender's power", () => {
      // Entrenched 3 fights as 4, so 6 is short of double and takes full losses.
      const short = previewCasualties({ troops: 6 }, { troops: 3, entrenched: true });
      expect(short.attacker.overwhelming).toBe(false);
      expect(short.attacker.losses).toBe(4);
      const enough = previewCasualties({ troops: 8 }, { troops: 3, entrenched: true });
      expect(enough.attacker.overwhelming).toBe(true);
      expect(enough.attacker.losses).toBe(2);
    });

    it("leaves even fights and small probes unchanged", () => {
      expect(previewCasualties({ troops: 5 }, { troops: 3 }).attacker.losses).toBe(3);
      expect(previewCasualties({ troops: 2 }, { troops: 1 }).attacker.losses).toBe(1);
    });

    it("never helps a defender", () => {
      const preview = previewCasualties({ troops: 2 }, { troops: 9 });
      expect(preview.defender.overwhelming).toBe(false);
      expect(preview.defender.losses).toBe(2);
    });
  });

  it("is referentially transparent across 100 identical previews", () => {
    const first = previewCasualties(
      { troops: 7, riverCrossing: true },
      { troops: 5, entrenched: true, starFort: true },
    );
    for (let index = 0; index < 100; index += 1) {
      expect(
        previewCasualties(
          { troops: 7, riverCrossing: true },
          { troops: 5, entrenched: true, starFort: true },
        ),
      ).toEqual(first);
    }
  });
});
