/** Words about cards that more than one screen needs. */
import { CARD_NUMBERS, CARDS, RULES, isPayoutRound, type CardId } from "@winter-quarters/core-sim";

/** The next round at whose end cards are dealt, counting this one. */
export function nextPayout(round: number): number {
  let at = round;
  while (!isPayoutRound(at) && at < round + 12) at += 1;
  return at;
}

export interface NextCard {
  readonly round: number;
  readonly card: CardId;
}

/** How the next card is earned, in one or two sentences. */
export function cardNews(round: number, next: NextCard | null): string {
  const at = next?.round ?? nextPayout(round);
  const when = at === round ? "the end of this round" : `the end of round ${at}`;
  const what = next ? CARDS[next.card].name : "a card";
  const how =
    RULES.cardSource === "landmark"
      ? `Each kind of landmark you hold at ${when} gives you a card.`
      : RULES.cardSource === "supply"
        ? `Next: every commander draws ${what} at ${when}.`
        : RULES.cardSource === "relief"
          ? `Next: every commander draws ${what} at ${when}, and whoever holds the least land draws a second card.`
          : RULES.cardSource === "conquest"
            ? `Take a territory from a rival this round and you draw ${what}.`
            : `Next: whoever holds the least land at ${when} draws ${what}.`;
  return `${how} A hand holds ${CARD_NUMBERS.handCap}: a new card pushes out your oldest.`;
}

/** The standing rule for earning cards, for the guide. */
export function cardRule(): string {
  const every = CARD_NUMBERS.every;
  const how =
    RULES.cardSource === "landmark"
      ? `At the end of every ${ordinal(every)} round, each kind of landmark you hold gives you a card: a Star Fort a defensive one, a Command Arsenal an attacking one, a Harbor Port a supply one.`
      : RULES.cardSource === "supply"
        ? `At the end of every ${ordinal(every)} round, every commander draws the same card. The Cards tab names it in advance.`
        : RULES.cardSource === "relief"
          ? `At the end of every ${ordinal(every)} round, every commander draws the same card, and whoever holds the least land draws a second. The Cards tab names the next card in advance.`
        : RULES.cardSource === "conquest"
          ? "Take a territory from a rival and you draw a card at the end of that round."
          : `At the end of every ${ordinal(CARD_NUMBERS.underdogEvery)} round, whoever holds the least land draws a card.`;
  return `${how} A hand holds ${CARD_NUMBERS.handCap}: a new card pushes out your oldest.`;
}

function ordinal(n: number): string {
  return n === 2 ? "second" : n === 3 ? "third" : n === 4 ? "fourth" : `${n}th`;
}

/** How a card is drawn: its emblem and which kind of play it is. */
export type CardKind = "attack" | "defence" | "supply";
export const CARD_LOOK: Readonly<Record<CardId, { readonly icon: "soldier" | "swords" | "cannon" | "tree" | "shield" | "flag" | "bridge" | "march" | "snowflake" | "eye"; readonly kind: CardKind }>> = {
  levy: { icon: "soldier", kind: "supply" },
  sappers: { icon: "swords", kind: "attack" },
  bombardment: { icon: "cannon", kind: "attack" },
  ambush: { icon: "tree", kind: "defence" },
  redoubt: { icon: "shield", kind: "defence" },
  rearguard: { icon: "flag", kind: "defence" },
  guides: { icon: "bridge", kind: "attack" },
  forced_march: { icon: "march", kind: "attack" },
  winter_stores: { icon: "snowflake", kind: "defence" },
  spies: { icon: "eye", kind: "supply" },
};
export const CARD_KIND_WORD: Readonly<Record<CardKind, string>> = { attack: "Attack", defence: "Defence", supply: "Supply" };
