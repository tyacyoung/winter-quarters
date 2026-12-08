/**
 * What makes each army play differently, and the switches the balance scripts flip.
 *
 * A doctrine is one standing advantage. Every number here is read by the same combat and
 * income code that the forecast, the AI and the server use, so a trait can never mean one
 * thing in the preview and another in the resolution.
 */
import type { PlayerId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import type { Faction, MatchState } from "./match-state.js";
import { tacticalOrderCap } from "./order-caps.js";

export interface Doctrine {
  readonly name: string;
  /** Militia raised a round, however little land is held. */
  incomeFloor: number;
  /** An attack this many times the defence takes half losses. */
  overwhelmRatio: number;
  /** Extra defence from digging in. */
  entrenchRate: number;
  /** Share of a defender's trench and star-fort bonus this army's attacks ignore. */
  siege: number;
  /** Dense woods and blizzards cost this army nothing. */
  pathfinder: boolean;
  /** Extra strength attacking over a bridge, a frozen river or a sea lane, in place of the bridge penalty. */
  waterBonus: number;
  /** Extra strength on the attack. */
  attackBonus: number;
  /** Tactical orders a round beyond the usual limit. */
  extraOrders: number;
  /** Militia are raised as if this many more territories were held. */
  incomeLand: number;
}

export const PLAIN_DOCTRINE: Doctrine = {
  name: "",
  incomeFloor: 3,
  overwhelmRatio: 2,
  entrenchRate: 0.25,
  siege: 0,
  pathfinder: false,
  waterBonus: 0,
  attackBonus: 0,
  extraOrders: 0,
  incomeLand: 0,
};

/** Tuned with `scripts/faction-balance.ts`; see docs/gdd.md for the measured win rates. */
export const DOCTRINES: Record<Faction, Doctrine> = {
  continental_navy: { ...PLAIN_DOCTRINE, name: "Marines", waterBonus: 0.25 },
  royal_crimson: { ...PLAIN_DOCTRINE, name: "Volley Fire", overwhelmRatio: 1.3 },
  hessian_emerald: { ...PLAIN_DOCTRINE, name: "Drilled Lines", entrenchRate: 0.45 },
  bourbon_ivory: { ...PLAIN_DOCTRINE, name: "Royal Purse", incomeLand: 1 },
  frontier_ochre: { ...PLAIN_DOCTRINE, name: "Rangers", extraOrders: 1 },
  burgundy_guard: { ...PLAIN_DOCTRINE, name: "Shock Columns", attackBonus: 0.18 },
};

/**
 * Rules the balance scripts vary. Production code never writes to this; the values here are
 * the rules of the game.
 */
export const RULES = {
  /** Armies have doctrines. Off, every army is identical. */
  doctrines: true,
  /** Militia may march the round they are placed. */
  militiaMarch: true,
  /** Troops on each starting territory. */
  startTroops: 6,
  /** How cards are earned, in matches that have cards switched on. */
  cardSource: "relief" as "landmark" | "supply" | "conquest" | "underdog" | "relief",
  /** Playing a card uses one of the round's orders. */
  cardCostsOrder: true,
};

export function doctrineOfFaction(faction: Faction | null | undefined): Doctrine {
  if (!RULES.doctrines || faction === null || faction === undefined) return PLAIN_DOCTRINE;
  return DOCTRINES[faction] ?? PLAIN_DOCTRINE;
}

export function doctrineOf(state: Pick<MatchState, "players">, playerId: PlayerId | string | null): Doctrine {
  if (playerId === null) return PLAIN_DOCTRINE;
  return doctrineOfFaction(state.players.find((player) => player.playerId === playerId)?.faction);
}

const pct = (rate: number) => `${Math.round(rate * 100)}%`;

/** One sentence a player can act on, written from the numbers above. */
export function doctrineText(faction: Faction): string {
  const d = DOCTRINES[faction];
  const base = PLAIN_DOCTRINE;
  const parts: string[] = [];
  if (d.incomeFloor !== base.incomeFloor) parts.push(`Raises at least ${d.incomeFloor} militia a round instead of ${base.incomeFloor}`);
  if (d.overwhelmRatio !== base.overwhelmRatio) parts.push(`Takes half losses when attacking at ${d.overwhelmRatio}× the defence instead of ${base.overwhelmRatio}×`);
  if (d.entrenchRate !== base.entrenchRate) parts.push(`Digging in adds ${pct(d.entrenchRate)} to defence instead of ${pct(base.entrenchRate)}`);
  if (d.siege > 0) parts.push(`Attacks ignore ${pct(d.siege)} of the defender's trench and star-fort bonus`);
  if (d.pathfinder) parts.push("No ambush in dense woods and no losses to blizzards");
  if (d.waterBonus > 0) parts.push(`Attacks over a bridge, frozen river or sea lane are ${pct(d.waterBonus)} stronger, with no bridge penalty`);
  if (d.attackBonus > 0) parts.push(`Attacks are ${pct(d.attackBonus)} stronger`);
  if (d.extraOrders > 0) parts.push(`Gives ${d.extraOrders === 1 ? "one more order" : `${d.extraOrders} more orders`} a round than anyone else`);
  if (d.incomeLand > 0) parts.push(`Raises militia as if holding ${d.incomeLand} more territories`);
  return parts.length > 0 ? `${parts.join(". ")}.` : "No special trait.";
}

/** How many tactical orders a commander may give this round: the usual limit, the Arsenal, the army. */
export function orderCapFor(state: MatchState, map: MapGraph, playerId: PlayerId): number {
  const holdsArsenal = map.territories.some(
    (node) => node.landmark === "command_arsenal" && state.territories.find((tile) => tile.territoryId === node.id)?.ownerId === playerId,
  );
  return tacticalOrderCap(holdsArsenal) + doctrineOf(state, playerId).extraOrders;
}
