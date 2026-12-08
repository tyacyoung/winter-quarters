/**
 * End-of-war recap, accumulated round by round from the dispatch log. Pure and
 * JSON-serialisable so the server can keep it with a match and send it to clients,
 * and local tables build exactly the same thing.
 */

import type { DispatchEvent } from "./dispatch-events.js";
import type { PlayerId, TerritoryId } from "./ids.js";
import type { MatchState } from "./match-state.js";

export interface RecapBattleSide {
  readonly playerId: PlayerId | null;
  readonly troopsIn: number;
  readonly losses: number;
}

export interface RecapBattle {
  readonly round: number;
  /** Where it was fought. A border clash names the territory the first column marched from. */
  readonly territoryId: TerritoryId;
  readonly kind: "battle" | "clash";
  readonly sides: readonly RecapBattleSide[];
  readonly totalLosses: number;
  /** Who holds the ground afterwards (battles only). */
  readonly ownerId: PlayerId | null;
  /** True when the ground changed hands. */
  readonly captured: boolean;
}

export interface RecapPlayer {
  readonly playerId: PlayerId;
  readonly captures: number;
  readonly territoriesLost: number;
  readonly troopsLost: number;
  readonly troopsDefeated: number;
  readonly peakTerritories: number;
  readonly peakRound: number;
}

export interface MatchRecap {
  /** Rounds resolved so far. */
  readonly rounds: number;
  /** Territories held by each player at the start (index 0) and after every round. */
  readonly territoryHistory: Readonly<Record<string, readonly number[]>>;
  readonly players: readonly RecapPlayer[];
  readonly biggestBattle: RecapBattle | null;
}

export interface TurningPoint {
  readonly round: number;
  readonly playerId: PlayerId;
}

function territoryCounts(state: MatchState): Map<string, number> {
  const counts = new Map<string, number>();
  for (const player of state.players) counts.set(player.playerId, 0);
  for (const tile of state.territories) {
    if (tile.ownerId !== null) counts.set(tile.ownerId, (counts.get(tile.ownerId) ?? 0) + 1);
  }
  return counts;
}

export function emptyRecap(state: MatchState): MatchRecap {
  const counts = territoryCounts(state);
  const territoryHistory: Record<string, number[]> = {};
  const players: RecapPlayer[] = state.players.map((player) => {
    const held = counts.get(player.playerId) ?? 0;
    territoryHistory[player.playerId] = [held];
    return {
      playerId: player.playerId,
      captures: 0,
      territoriesLost: 0,
      troopsLost: 0,
      troopsDefeated: 0,
      peakTerritories: held,
      peakRound: 0,
    };
  });
  return { rounds: 0, territoryHistory, players, biggestBattle: null };
}

interface Tally {
  captures: number;
  territoriesLost: number;
  troopsLost: number;
  troopsDefeated: number;
}

/** Split `amount` across `count` takers as evenly as whole troops allow (earlier takers get the remainder). */
function share(amount: number, count: number, index: number): number {
  if (count <= 0) return 0;
  const base = Math.floor(amount / count);
  return base + (index < amount % count ? 1 : 0);
}

/** Fold one resolved round into the recap. `after` is the board once the round settled. */
export function recordRound(
  recap: MatchRecap,
  round: number,
  events: readonly DispatchEvent[],
  after: MatchState,
): MatchRecap {
  const tallies = new Map<string, Tally>();
  const tally = (playerId: PlayerId | null): Tally | null => {
    if (playerId === null) return null;
    let entry = tallies.get(playerId);
    if (!entry) {
      entry = { captures: 0, territoriesLost: 0, troopsLost: 0, troopsDefeated: 0 };
      tallies.set(playerId, entry);
    }
    return entry;
  };

  let biggest = recap.biggestBattle;
  const consider = (battle: RecapBattle) => {
    if (battle.totalLosses <= 0) return;
    // Ties go to the later fight: the war's climax, not its opening skirmish.
    if (!biggest || battle.totalLosses >= biggest.totalLosses) biggest = battle;
  };

  for (const event of events) {
    if (event.type === "EVENT_BORDER_CLASH") {
      const a = tally(event.sideA.playerId)!;
      const b = tally(event.sideB.playerId)!;
      a.troopsLost += event.sideA.losses;
      b.troopsLost += event.sideB.losses;
      a.troopsDefeated += event.sideB.losses;
      b.troopsDefeated += event.sideA.losses;
      consider({
        round,
        territoryId: event.territoryA,
        kind: "clash",
        sides: [
          { playerId: event.sideA.playerId, troopsIn: event.sideA.troopsIn, losses: event.sideA.losses },
          { playerId: event.sideB.playerId, troopsIn: event.sideB.troopsIn, losses: event.sideB.losses },
        ],
        totalLosses: event.sideA.losses + event.sideB.losses,
        ownerId: null,
        captured: false,
      });
    } else if (event.type === "EVENT_BATTLE_RESULT") {
      const defender = event.sides.find((side) => side.fromTerritoryId === null) ?? null;
      const attackers = event.sides.filter((side) => side.fromTerritoryId !== null);
      const attackerLosses = attackers.reduce((sum, side) => sum + side.losses, 0);
      if (defender) {
        const entry = tally(defender.playerId);
        if (entry) {
          entry.troopsLost += defender.losses;
          entry.troopsDefeated += attackerLosses;
        }
      }
      attackers.forEach((side, index) => {
        const entry = tally(side.playerId)!;
        entry.troopsLost += side.losses;
        entry.troopsDefeated += share(defender?.losses ?? 0, attackers.length, index);
      });
      const captured = defender !== null && event.ownerId !== defender.playerId;
      if (captured) {
        const taker = tally(event.ownerId);
        if (taker) taker.captures += 1;
        const loser = tally(defender.playerId);
        if (loser) loser.territoriesLost += 1;
      }
      consider({
        round,
        territoryId: event.territoryId,
        kind: "battle",
        sides: event.sides.map((side) => ({ playerId: side.playerId, troopsIn: side.troopsIn, losses: side.losses })),
        totalLosses: event.sides.reduce((sum, side) => sum + side.losses, 0),
        ownerId: event.ownerId,
        captured,
      });
    }
  }

  const counts = territoryCounts(after);
  const territoryHistory: Record<string, readonly number[]> = {};
  for (const [playerId, history] of Object.entries(recap.territoryHistory)) {
    territoryHistory[playerId] = [...history, counts.get(playerId) ?? 0];
  }
  const players = recap.players.map((line) => {
    const delta = tallies.get(line.playerId);
    const held = counts.get(line.playerId) ?? 0;
    const peak = held > line.peakTerritories;
    return {
      ...line,
      captures: line.captures + (delta?.captures ?? 0),
      territoriesLost: line.territoriesLost + (delta?.territoriesLost ?? 0),
      troopsLost: line.troopsLost + (delta?.troopsLost ?? 0),
      troopsDefeated: line.troopsDefeated + (delta?.troopsDefeated ?? 0),
      peakTerritories: peak ? held : line.peakTerritories,
      peakRound: peak ? round : line.peakRound,
    };
  });

  return { rounds: recap.rounds + 1, territoryHistory, players, biggestBattle: biggest };
}

/**
 * The round after which `playerId` (normally the winner) held strictly the most
 * territories for the rest of the war. Null when they never led outright at the end.
 */
export function turningPoint(recap: MatchRecap, playerId: PlayerId): TurningPoint | null {
  const mine = recap.territoryHistory[playerId];
  if (!mine || mine.length < 2) return null;
  const rivals = Object.entries(recap.territoryHistory).filter(([id]) => id !== playerId);
  const leads = (index: number) => rivals.every(([, history]) => (mine[index] ?? 0) > (history[index] ?? 0));
  let from = -1;
  for (let index = mine.length - 1; index >= 1; index -= 1) {
    if (!leads(index)) break;
    from = index;
  }
  if (from === -1) return null;
  return { round: from, playerId };
}
