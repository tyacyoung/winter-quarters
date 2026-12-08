/**
 * Planning helpers shared by every way of playing (solo, pass and play, online): which
 * marches are open, and what a march will do, in the player's words. Presentation only;
 * the rules engine still has the final say when orders are sealed.
 */
import {
  RIVER_CROSSING_PENALTY,
  SCOUT_MARCH_MAX,
  STAR_FORT_BONUS_RATE,
  WOODS_AMBUSH_LOSS,
  WOODS_AMBUSH_THRESHOLD,
  doctrineOf,
  CARDS,
  evaluateCardMarch,
  licenceFor,
  previewMarchAttack,
  type CardPlay,
  type MapGraph,
  type MatchState,
  type PlayerId,
  type TerritoryId,
} from "@winter-quarters/core-sim";
import { fogRange, sealKind, territoryName, type FogBand } from "./describe";

/** Turn the rules engine's terse refusals into something a player can act on. */
export function plainReason(reason: string | undefined, state: MatchState, fromId: TerritoryId, toId: TerritoryId): string {
  const text = reason ?? "That march is blocked this round.";
  if (text.includes("no marches out")) {
    return sealKind(state.activeHazards, fromId) === "long_winter"
      ? "This territory is frozen by the Long Winter: nothing marches out."
      : "This territory is snowed in: no marches out this round.";
  }
  if (text.includes("no marches in")) {
    return sealKind(state.activeHazards, toId) === "long_winter"
      ? "That territory is frozen by the Long Winter: nothing marches in."
      : "That territory is snowed in: no marches in this round.";
  }
  if (text.includes("frozen river")) return "The river ice is too thin to cross. It only opens during a Deep Freeze.";
  if (text.includes("blockaded")) return `That sea lane is blockaded: only ${SCOUT_MARCH_MAX} troops or fewer can slip through.`;
  if (text.includes("not adjacent")) return "Those territories don't share a border or a crossing.";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The rules engine's verdict on a march, with whatever the drafted card adds to it. */
function cardMarch(
  map: MapGraph,
  state: MatchState,
  fromId: TerritoryId,
  toId: TerritoryId,
  troops: number,
  card: CardPlay | null | undefined,
) {
  const marcher = state.territories.find((t) => t.territoryId === fromId)?.ownerId ?? null;
  return evaluateCardMarch(
    map,
    state.activeHazards,
    fromId,
    toId,
    troops,
    licenceFor(card ? [card] : [], fromId),
    (id) => marcher !== null && state.territories.find((t) => t.territoryId === id)?.ownerId === marcher,
  );
}

export type MarchRoute =
  | { readonly ok: true; readonly cap: number; readonly scoutOnly: boolean }
  | { readonly ok: false; readonly reason: string };

/** Largest legal column for a from→to march this round, or why it cannot go at all. */
export function marchRoute(
  map: MapGraph,
  state: MatchState,
  fromId: TerritoryId,
  toId: TerritoryId,
  available: number,
  /** The card in this round's draft, which may open a march the weather or the map forbids. */
  card?: CardPlay | null,
): MarchRoute {
  const check = (troops: number) => cardMarch(map, state, fromId, toId, troops, card);
  const full = check(Math.max(1, available));
  if (!full.ok && full.reason?.includes("not adjacent")) {
    return { ok: false, reason: "Those territories don't share a border or a crossing." };
  }
  if (available < 1) {
    return { ok: false, reason: "No troops to spare here: one must always stay behind as a garrison." };
  }
  if (full.ok) return { ok: true, cap: available, scoutOnly: false };
  const scout = Math.min(available, SCOUT_MARCH_MAX);
  if (scout < available && check(scout).ok) {
    return { ok: true, cap: scout, scoutOnly: true };
  }
  return { ok: false, reason: plainReason(full.reason, state, fromId, toId) };
}

export interface MarchForecast {
  readonly tone: "good" | "bad" | "plain";
  /** The outcome in one sentence. */
  readonly headline: string;
  /** What is tilting the fight, and any caveats. */
  readonly notes: readonly string[];
}

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const troopWord = (n: number) => (n === 1 ? "troop" : "troops");

/** What sending `troops` from→to will do if nobody else interferes. */
export function marchForecast(input: {
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly you: PlayerId;
  readonly fromId: TerritoryId;
  readonly toId: TerritoryId;
  readonly troops: number;
  /** Largest column this march could carry, for the "needs N" hint. */
  readonly maxTroops: number;
  readonly fogBands?: Readonly<Record<string, FogBand>>;
  /** The card in this round's draft: the forecast counts it when it rides with this march. */
  readonly card?: CardPlay | null;
}): MarchForecast {
  const { map, state, you, fromId, toId, troops } = input;
  const riding = input.card && input.card.territoryId === fromId ? input.card : null;
  const licence = licenceFor(riding ? [riding] : [], fromId);
  const sappers = riding?.card === "sappers";
  const preview = (attackerTroops: number) => previewMarchAttack({ map, state, fromId, toId, attackerTroops, licence, sappers });
  const place = territoryName(map, toId);
  const dest = state.territories.find((t) => t.territoryId === toId);
  const node = map.territories.find((t) => t.id === toId);
  if (!dest || !node) return { tone: "plain", headline: "", notes: [] };

  if (dest.ownerId === you) {
    return {
      tone: "plain",
      headline: `Move ${troops} ${troopWord(troops)} to ${place}.`,
      notes: [`They arrive before any battle is fought, so they help defend ${place} this round.`],
    };
  }

  const pass = cardMarch(map, state, fromId, toId, troops, riding);
  const notes: string[] = [];
  if (riding?.card === "guides") notes.push(`${CARDS.guides.name}: no bridge penalty and no ambush in the woods for this column.`);
  if (pass.ok && "viaId" in pass && pass.viaId) {
    notes.push(`${CARDS.forced_march.name}: the column goes by way of ${territoryName(map, pass.viaId)}.`);
  }
  // The army's own trait first, where it changes this march.
  const mine = doctrineOf(state, you);
  const theirs = doctrineOf(state, dest.ownerId);
  if (pass.ok && mine.waterBonus > 0 && pass.overWater) {
    notes.push(`${mine.name}: your attack over water is ${pct(mine.waterBonus)} stronger.`);
  } else if (pass.ok && pass.riverCrossing) {
    notes.push(`Bridge crossing: your attack is ${pct(RIVER_CROSSING_PENALTY)} weaker.`);
  }
  if (mine.attackBonus > 0) notes.push(`${mine.name}: your attack is ${pct(mine.attackBonus)} stronger.`);
  if (pass.ok && pass.denseWoods && mine.pathfinder) {
    notes.push(`${mine.name}: no ambush in these woods.`);
  } else if (pass.ok && pass.denseWoods) {
    notes.push(
      troops >= WOODS_AMBUSH_THRESHOLD
        ? `Dense woods: columns of ${WOODS_AMBUSH_THRESHOLD} or more lose ${WOODS_AMBUSH_LOSS} on the way in.`
        : `Dense woods: keep the column under ${WOODS_AMBUSH_THRESHOLD} to avoid an ambush.`,
    );
  }
  if (sappers) notes.push(`${CARDS.sappers.name}: their trench and star fort count for nothing against this column.`);
  else if (node.landmark === "star_fort") notes.push(`Star Fort: defenders fight at +${pct(STAR_FORT_BONUS_RATE)}.`);

  const fog = input.fogBands?.[toId];
  if (fog) {
    return {
      tone: "plain",
      headline: `Attack ${place} with ${troops}. Fog hides the garrison: ${fogRange(fog)}.`,
      notes,
    };
  }

  if (dest.ownerId === null && dest.troopCount <= 0) {
    return { tone: "good", headline: `Claim ${place} unopposed.`, notes };
  }

  const outcome = preview(troops);
  if (!("outcome" in outcome)) {
    return { tone: "bad", headline: plainReason(outcome.reason, state, fromId, toId), notes: [] };
  }

  // The smallest column that would take the place, and the smallest that would be
  // overwhelming (half losses), so the slider has goals.
  let needed: number | null = null;
  let crushing: number | null = null;
  for (let n = 1; n <= input.maxTroops; n += 1) {
    const trial = preview(n);
    if (!("outcome" in trial)) continue;
    if (needed === null && trial.outcome === "attacker_wins") needed = n;
    if (crushing === null && trial.attacker.overwhelming) crushing = n;
    if (needed !== null && crushing !== null) break;
  }
  if (outcome.attacker.overwhelming) {
    notes.unshift(
      mine.overwhelmRatio < 2
        ? `${mine.name}: ${mine.overwhelmRatio}× their strength is overwhelming, so you lose only half as many.`
        : "Overwhelming force: double their strength, so you lose only half as many.",
    );
  } else if (crushing !== null) {
    notes.push(`Send ${crushing} for overwhelming force: half the losses.`);
  }
  const caveat = sappers
    ? "Forecast from what you can see now. Reinforcements, other marches or a card of theirs can change it."
    : `Forecast from what you can see now. Reinforcements, other marches, a card of theirs, or digging in (+${pct(theirs.entrenchRate)}) can change it.`;

  if (outcome.outcome === "attacker_wins") {
    const left = outcome.attacker.troopsOut;
    if (needed !== null && needed < troops) notes.push(`${needed} would be enough to take it.`);
    notes.push(caveat);
    return {
      tone: "good",
      headline: `Capture ${place}: ${left} of ${troops} survive.`,
      notes,
    };
  }
  notes.unshift(
    needed !== null
      ? `You need at least ${needed} to take it.`
      : `Even all ${input.maxTroops} available can't take it this round.`,
  );
  notes.push(caveat);
  if (outcome.outcome === "mutual_wipe") {
    return {
      tone: "bad",
      headline: `Wiped out: ${place} holds with 1 survivor.`,
      notes,
    };
  }
  return {
    tone: "bad",
    headline: `Attack fails: you lose ${outcome.attacker.losses}, they keep ${outcome.defender.troopsOut} of ${outcome.defender.troopsOut + outcome.defender.losses}.`,
    notes,
  };
}
