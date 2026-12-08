/**
 * Cards: one-shot advantages a commander holds in the open and plays in secret with the
 * round's orders. Nothing here is random at the table: which card arrives, and when, follows
 * from the match seed and the board, the same way the weather does.
 */
import type { PlayerId, TerritoryId } from "./ids.js";
import type { LandmarkType, MapGraph } from "./map-graph.js";
import type { MatchState, PlayerStats, TerritoryState } from "./match-state.js";
import { RULES } from "./doctrine.js";
import type { MarchLicence } from "./passability.js";
import { mixSeeds } from "./prng.js";

export const CARD_IDS = [
  "levy",
  "sappers",
  "bombardment",
  "ambush",
  "redoubt",
  "rearguard",
  "guides",
  "forced_march",
  "winter_stores",
  "spies",
] as const;
export type CardId = (typeof CARD_IDS)[number];

/** How cards are earned. */
export const CARD_SOURCES = ["landmark", "supply", "conquest", "underdog", "relief"] as const;
export type CardSource = (typeof CARD_SOURCES)[number];

export interface CardPlay {
  readonly card: CardId;
  /** Every card names one territory: where it lands, which march it rides with, or what it hits. */
  readonly territoryId: TerritoryId;
}

/** What a card's territory has to be. */
export type CardTarget = "own" | "enemy_adjacent";

export interface CardRule {
  readonly name: string;
  readonly target: CardTarget;
  /** The card goes with the march that leaves the territory it is played on. */
  readonly rides?: boolean;
  readonly text: string;
}

export const CARD_NUMBERS = {
  handCap: 2,
  playsPerRound: 1,
  /** Landmark and supply cards arrive on every round divisible by this. */
  every: 3,
  /** The trailing commander draws on every round divisible by this. */
  underdogEvery: 2,
  levyTroops: 3,
  bombardLoss: 2,
  ambushLoss: 2,
};

export const CARDS: Readonly<Record<CardId, CardRule>> = {
  levy: {
    name: "Levy",
    target: "own",
    text: `Raise ${CARD_NUMBERS.levyTroops} extra militia in one of your territories.`,
  },
  sappers: {
    name: "Sappers",
    target: "own",
    rides: true,
    text: "The march leaving this territory ignores the defender's trench and star fort.",
  },
  bombardment: {
    name: "Bombardment",
    target: "enemy_adjacent",
    text: `A territory next to yours loses ${CARD_NUMBERS.bombardLoss} troops before the fighting starts.`,
  },
  ambush: {
    name: "Ambush",
    target: "own",
    text: `Every column attacking one of your territories loses ${CARD_NUMBERS.ambushLoss} troops on the way in.`,
  },
  redoubt: {
    name: "Redoubt",
    target: "own",
    text: "One of your territories is dug in and defends as a star fort this round.",
  },
  rearguard: {
    name: "Rearguard",
    target: "own",
    text: "If the territory falls this round, half its garrison falls back to a neighbour you hold.",
  },
  guides: {
    name: "Guides",
    target: "own",
    rides: true,
    text: "The march leaving this territory crosses thin river ice and blockaded sea lanes at full strength, with no bridge penalty and no woods ambush.",
  },
  forced_march: {
    name: "Forced March",
    target: "own",
    rides: true,
    text: "The march leaving this territory may pass through one territory you hold to reach land two steps away.",
  },
  winter_stores: {
    name: "Winter Stores",
    target: "own",
    text: "One of your territories shrugs off the snow this round: it loses nobody to the cold and its troops may march out.",
  },
  spies: {
    name: "Spies",
    target: "own",
    text: "Spies slip out from one of your territories: next round you see every garrison's true strength through the fog.",
  },
};

/** The cards in play at this table: nothing that the table's weather and fog make useless. */
export function deckOf(mutators: MatchState["mutators"]): readonly CardId[] {
  return CARD_IDS.filter(
    (card) =>
      (card !== "spies" || mutators.wildernessFog) &&
      (card !== "winter_stores" || mutators.blizzards || mutators.longWinter),
  );
}

/** What the cards a commander plays this round let a march from `fromId` do. */
export function licenceFor(plays: readonly CardPlay[] | undefined, fromId: TerritoryId | string): MarchLicence {
  let licence: MarchLicence = {};
  for (const play of plays ?? []) {
    if (play.territoryId !== fromId) continue;
    if (play.card === "guides") licence = { ...licence, guides: true };
    else if (play.card === "forced_march") licence = { ...licence, forcedMarch: true };
    else if (play.card === "winter_stores") licence = { ...licence, winterStores: true };
  }
  return licence;
}

/** What each landmark hands out when landmarks are the source. */
export const LANDMARK_CARDS: Readonly<Record<Exclude<LandmarkType, "none">, readonly CardId[]>> = {
  star_fort: ["redoubt", "ambush", "rearguard", "winter_stores"],
  command_arsenal: ["sappers", "bombardment", "spies"],
  harbor_port: ["levy", "guides", "forced_march"],
};

export function cardsOn(state: Pick<MatchState, "mutators">): boolean {
  return state.mutators.cards === true;
}

export function handOf(state: Pick<MatchState, "players">, playerId: PlayerId | string | null): readonly CardId[] {
  return state.players.find((player) => player.playerId === playerId)?.cards ?? [];
}

/**
 * The card everyone in line for one draws on `round`. Public, so it can be forecast. The
 * match seed shuffles the deck once and the rounds walk through that order, so the same
 * card never comes up twice until the whole deck has been through.
 */
export function supplyCard(hazardSeed: number, round: number, deck: readonly CardId[] = CARD_IDS): CardId {
  const order = [...deck];
  for (let index = order.length - 1; index > 0; index -= 1) {
    const other = mixSeeds(hazardSeed, 0xca2d, index) % (index + 1);
    [order[index], order[other]] = [order[other]!, order[index]!];
  }
  return order[round % order.length]!;
}

function landmarkCard(hazardSeed: number, round: number, landmark: Exclude<LandmarkType, "none">): CardId {
  const options = LANDMARK_CARDS[landmark];
  return options[mixSeeds(hazardSeed, 0xca2d, round, options.length) % options.length]!;
}

/** True when cards are dealt at the end of `round` under the current source. */
export function isPayoutRound(round: number, source: CardSource = RULES.cardSource): boolean {
  if (source === "landmark" || source === "supply" || source === "relief") return round % CARD_NUMBERS.every === 0;
  if (source === "underdog") return round % CARD_NUMBERS.underdogEvery === 0;
  return true;
}

/**
 * The next card to be dealt and the round at whose end it arrives, for every source that
 * deals from the public order. Landmarks hand out their own kinds, so there is none to name.
 */
export function upcomingCard(state: Pick<MatchState, "hazardSeed" | "roundNumber" | "mutators">): { round: number; card: CardId } | null {
  if (!cardsOn(state) || RULES.cardSource === "landmark") return null;
  let round = state.roundNumber;
  while (!isPayoutRound(round)) round += 1;
  return { round, card: supplyCard(state.hazardSeed, round, deckOf(state.mutators)) };
}

export interface CardDraw {
  readonly playerId: PlayerId;
  readonly card: CardId;
}

/**
 * Cards earned at the end of a round, given the board it left. `conquests` counts the
 * territories each commander took from another commander this round.
 */
export function cardDraws(input: {
  readonly state: Pick<MatchState, "hazardSeed" | "roundNumber" | "mutators">;
  readonly map: MapGraph;
  readonly players: readonly PlayerStats[];
  readonly territories: readonly TerritoryState[];
  readonly conquests: ReadonlyMap<string, number>;
}): CardDraw[] {
  if (!cardsOn(input.state)) return [];
  const round = input.state.roundNumber;
  const seed = input.state.hazardSeed;
  const source = RULES.cardSource;
  if (!isPayoutRound(round, source)) return [];
  const deck = deckOf(input.state.mutators);
  const living = input.players.filter((player) => !player.isEliminated);
  const draws: CardDraw[] = [];
  // Nobody is dealt more than a hand at once; a full hand makes room by dropping its oldest card.
  const room = new Map(living.map((player) => [player.playerId as string, CARD_NUMBERS.handCap]));
  const give = (playerId: PlayerId, card: CardId) => {
    const left = room.get(playerId) ?? 0;
    if (left <= 0) return;
    room.set(playerId, left - 1);
    draws.push({ playerId, card });
  };

  if (source === "supply") {
    for (const player of living) give(player.playerId, supplyCard(seed, round, deck));
  } else if (source === "relief") {
    // Everyone draws; whoever holds the least land draws the next card in the order as well.
    const held = new Map<string, number>();
    for (const tile of input.territories) if (tile.ownerId !== null) held.set(tile.ownerId, (held.get(tile.ownerId) ?? 0) + 1);
    const counts = living.map((player) => held.get(player.playerId) ?? 0);
    const fewest = Math.min(...counts);
    const behind = fewest < Math.max(...counts);
    for (const player of living) {
      give(player.playerId, supplyCard(seed, round, deck));
      if (behind && (held.get(player.playerId) ?? 0) === fewest) give(player.playerId, supplyCard(seed, round + 1, deck));
    }
  } else if (source === "conquest") {
    for (const player of living) {
      if ((input.conquests.get(player.playerId) ?? 0) >= 1) give(player.playerId, supplyCard(seed, round, deck));
    }
  } else if (source === "underdog") {
    const held = new Map<string, number>();
    for (const tile of input.territories) if (tile.ownerId !== null) held.set(tile.ownerId, (held.get(tile.ownerId) ?? 0) + 1);
    const counts = living.map((player) => held.get(player.playerId) ?? 0);
    const fewest = Math.min(...counts);
    if (fewest < Math.max(...counts)) {
      for (const player of living) {
        if ((held.get(player.playerId) ?? 0) === fewest) give(player.playerId, supplyCard(seed, round, deck));
      }
    }
  } else {
    const kinds = new Map(input.map.territories.map((node) => [node.id as string, node.landmark]));
    for (const player of living) {
      for (const landmark of ["star_fort", "command_arsenal", "harbor_port"] as const) {
        const holds = input.territories.some(
          (tile) => tile.ownerId === player.playerId && kinds.get(tile.territoryId) === landmark,
        );
        if (holds) give(player.playerId, landmarkCard(seed, round, landmark));
      }
    }
  }
  return draws;
}

/** A hand after its draws: new cards go to the back and the oldest fall off the front. */
export function takeCards(hand: readonly CardId[], drawn: readonly CardId[]): CardId[] {
  return [...hand, ...drawn].slice(-CARD_NUMBERS.handCap);
}

/** Remove one copy of each played card from a hand. */
export function spend(hand: readonly CardId[], played: readonly CardId[]): CardId[] {
  const left = [...hand];
  for (const card of played) {
    const index = left.indexOf(card);
    if (index >= 0) left.splice(index, 1);
  }
  return left;
}
