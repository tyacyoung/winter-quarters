/**
 * Deterministic combat math. No dice. Preview and resolution share this path.
 */

import { PLAIN_DOCTRINE, type Doctrine } from "./doctrine.js";

export const ENTRENCH_BONUS_RATE = 0.25;
export const ENTRENCH_BONUS_FLOOR = 1;
export const STAR_FORT_BONUS_RATE = 0.35;
export const RIVER_CROSSING_PENALTY = 0.15;
export const WOODS_AMBUSH_THRESHOLD = 6;
export const WOODS_AMBUSH_LOSS = 1;
/** An attacker with at least this multiple of the opposing power takes half losses. */
export const OVERWHELMING_RATIO = 2;

/**
 * Overwhelming force: an attacking stack whose effective power is at least double
 * everything it faces loses only half as many troops (rounded up). Defenders never
 * get this, so massing for a decisive blow beats trading evenly.
 */
export function isOverwhelming(ownPower: number, opposingPower: number, ratio: number = OVERWHELMING_RATIO): boolean {
  return opposingPower > 0 && ownPower >= ratio * opposingPower;
}

export function assaultLosses(rawLosses: number, ownPower: number, opposingPower: number, ratio: number = OVERWHELMING_RATIO): number {
  return isOverwhelming(ownPower, opposingPower, ratio) ? Math.ceil(rawLosses / 2) : rawLosses;
}

export interface CombatSideInput {
  readonly troops: number;
  /** Defender-only modifiers. */
  readonly entrenched?: boolean;
  readonly starFort?: boolean;
  /** Attacker-only modifiers. */
  readonly riverCrossing?: boolean;
  readonly denseWoods?: boolean;
  readonly overWater?: boolean;
  /** The army's standing trait. Neutral garrisons have none. */
  readonly doctrine?: Doctrine;
}

export interface CombatSideResult {
  readonly troopsIn: number;
  /** Troops after woods attrition, before the exchange. */
  readonly troopsAfterAttrition: number;
  readonly effectivePower: number;
  readonly losses: number;
  readonly troopsOut: number;
  /** True when overwhelming force halved this side's losses. */
  readonly overwhelming: boolean;
}

export type PreviewOutcome = "attacker_wins" | "defender_holds" | "mutual_wipe";

export interface CasualtyPreview {
  readonly attacker: CombatSideResult;
  readonly defender: CombatSideResult;
  readonly outcome: PreviewOutcome;
}

/** Round half-away-from-zero to nearest integer (deterministic, no banker's rounding). */
export function roundNearest(value: number): number {
  return Math.round(value);
}

export function applyWoodsAttrition(troops: number, denseWoods: boolean, doctrine: Doctrine = PLAIN_DOCTRINE): number {
  if (!denseWoods || doctrine.pathfinder || troops < WOODS_AMBUSH_THRESHOLD) return troops;
  return Math.max(0, troops - WOODS_AMBUSH_LOSS);
}

export function defenderPower(
  troops: number,
  entrenched: boolean,
  starFort: boolean,
  doctrine: Doctrine = PLAIN_DOCTRINE,
  /** Share of the works the attacker's siege train ignores. */
  siege = 0,
): number {
  if (troops <= 0) return 0;
  let multiplier = 1;
  if (entrenched) multiplier += doctrine.entrenchRate * (1 - siege);
  if (starFort) multiplier += STAR_FORT_BONUS_RATE * (1 - siege);
  let power = troops * multiplier;
  if (entrenched) power = Math.max(power, troops + ENTRENCH_BONUS_FLOOR);
  return power;
}

export function attackerPower(
  troops: number,
  riverCrossing: boolean,
  denseWoods: boolean,
  doctrine: Doctrine = PLAIN_DOCTRINE,
  overWater = false,
): { troopsAfterAttrition: number; power: number } {
  const troopsAfterAttrition = applyWoodsAttrition(troops, denseWoods, doctrine);
  if (troopsAfterAttrition <= 0) return { troopsAfterAttrition: 0, power: 0 };
  const marine = doctrine.waterBonus > 0;
  const crossing = marine ? (overWater || riverCrossing ? 1 + doctrine.waterBonus : 1) : riverCrossing ? 1 - RIVER_CROSSING_PENALTY : 1;
  const power = troopsAfterAttrition * crossing * (1 + doctrine.attackBonus);
  return { troopsAfterAttrition, power };
}

/**
 * Exact casualty preview for a single attacker vs one defender.
 * Matches resolveTwoWayCombat for the same inputs.
 */
export function previewCasualties(
  attacker: CombatSideInput,
  defender: CombatSideInput,
): CasualtyPreview {
  const [attackerResult, defenderResult] = resolveTwoWayCombat(attacker, defender);
  let outcome: PreviewOutcome;
  if (attackerResult.troopsOut > 0 && defenderResult.troopsOut <= 0) outcome = "attacker_wins";
  else if (defenderResult.troopsOut > 0) outcome = "defender_holds";
  else outcome = "mutual_wipe";
  return { attacker: attackerResult, defender: defenderResult, outcome };
}

export function resolveTwoWayCombat(
  attacker: CombatSideInput,
  defender: CombatSideInput,
): [CombatSideResult, CombatSideResult] {
  const doctrine = attacker.doctrine ?? PLAIN_DOCTRINE;
  const atk = attackerPower(
    attacker.troops,
    attacker.riverCrossing === true,
    attacker.denseWoods === true,
    doctrine,
    attacker.overWater === true,
  );
  const defPower = defenderPower(
    defender.troops,
    defender.entrenched === true,
    defender.starFort === true,
    defender.doctrine,
    doctrine.siege,
  );
  const overwhelming = isOverwhelming(atk.power, defPower, doctrine.overwhelmRatio);
  const attackerCombatLosses = Math.min(
    atk.troopsAfterAttrition,
    assaultLosses(roundNearest(defPower), atk.power, defPower, doctrine.overwhelmRatio),
  );
  const defenderLosses = Math.min(defender.troops, roundNearest(atk.power));
  return [
    finalizeSide(attacker.troops, atk.troopsAfterAttrition, atk.power, attackerCombatLosses, overwhelming),
    finalizeSide(defender.troops, defender.troops, defPower, defenderLosses, false),
  ];
}

export interface MultiWaySideInput extends CombatSideInput {
  readonly role: "attacker" | "defender";
}

/**
 * Each side takes losses equal to the sum of every other side's effective power,
 * rounded to the nearest integer, applied simultaneously.
 */
export function resolveMultiWayCombat(sides: readonly MultiWaySideInput[]): CombatSideResult[] {
  const prepared = sides.map((side) => {
    if (side.role === "defender") {
      const power = defenderPower(
        side.troops,
        side.entrenched === true,
        side.starFort === true,
        side.doctrine,
      );
      return { troopsIn: side.troops, afterAttrition: side.troops, power, attacker: false, ratio: OVERWHELMING_RATIO };
    }
    const doctrine = side.doctrine ?? PLAIN_DOCTRINE;
    const atk = attackerPower(
      side.troops,
      side.riverCrossing === true,
      side.denseWoods === true,
      doctrine,
    );
    return { troopsIn: side.troops, afterAttrition: atk.troopsAfterAttrition, power: atk.power, attacker: true, ratio: doctrine.overwhelmRatio };
  });

  return prepared.map((self) => {
    let opposingPower = 0;
    for (const other of prepared) {
      if (other === self) continue;
      opposingPower += other.power;
    }
    const overwhelming = self.attacker && isOverwhelming(self.power, opposingPower, self.ratio);
    const raw = roundNearest(opposingPower);
    const combatLosses = Math.min(self.afterAttrition, overwhelming ? Math.ceil(raw / 2) : raw);
    return finalizeSide(self.troopsIn, self.afterAttrition, self.power, combatLosses, overwhelming);
  });
}

/**
 * `losses` always includes woods attrition so troopsOut === troopsIn - losses
 * for dispatch schema and conservation accounting.
 */
function finalizeSide(
  troopsIn: number,
  troopsAfterAttrition: number,
  effectivePower: number,
  combatLosses: number,
  overwhelming: boolean,
): CombatSideResult {
  const attritionLoss = troopsIn - troopsAfterAttrition;
  return {
    troopsIn,
    troopsAfterAttrition,
    effectivePower,
    losses: attritionLoss + combatLosses,
    troopsOut: troopsAfterAttrition - combatLosses,
    overwhelming,
  };
}

/**
 * Open-field border clash: no fortification or star fort.
 * River penalty applies to both stacks when the border is an unfrozen bridge.
 */
export function resolveBorderClash(
  troopsA: number,
  troopsB: number,
  riverCrossing: boolean,
  doctrineA: Doctrine = PLAIN_DOCTRINE,
  doctrineB: Doctrine = PLAIN_DOCTRINE,
): {
  sideA: CombatSideResult;
  sideB: CombatSideResult;
  result: "a_advances" | "b_advances" | "mutual_annihilation";
} {
  // Two columns meeting on a bridge are hampered equally, so the penalty cancels out.
  // Applying it to both let two equal stacks each limp away from a "tie" with a survivor.
  void riverCrossing;
  const results = resolveMultiWayCombat([
    { troops: troopsA, role: "attacker", doctrine: doctrineA },
    { troops: troopsB, role: "attacker", doctrine: doctrineB },
  ]);
  const sideA = results[0]!;
  const sideB = results[1]!;
  let result: "a_advances" | "b_advances" | "mutual_annihilation";
  if (sideA.troopsOut > 0 && sideB.troopsOut <= 0) result = "a_advances";
  else if (sideB.troopsOut > 0 && sideA.troopsOut <= 0) result = "b_advances";
  else result = "mutual_annihilation";
  return { sideA, sideB, result };
}
