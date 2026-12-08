import {
  assaultLosses,
  attackerPower,
  defenderPower,
  isOverwhelming,
  previewCasualties,
  resolveBorderClash,
  roundNearest,
} from "./combat.js";
import type { CasualtyPreview, CombatSideResult } from "./combat.js";
import type { BattleSide, DispatchEvent } from "./dispatch-events.js";
import type { PlayerId, TerritoryId } from "./ids.js";
import type { MapGraph } from "./map-graph.js";
import { findBorder } from "./map-graph.js";
import type { MatchState, TerritoryState } from "./match-state.js";
import { doctrineOf } from "./doctrine.js";
import { CARD_NUMBERS, cardDraws, cardsOn, licenceFor, spend, takeCards, type CardId } from "./cards.js";
import { evaluateCardMarch, type MarchLicence } from "./passability.js";
import type { SchemaIssue } from "./schema.js";
import type { TurnOrderPayload } from "./turn-order.js";
import { validateAllOrders } from "./validate-orders.js";
import { evaluateEndOfRound } from "./victory.js";
import { generateWeather } from "./weather.js";

export interface ResolutionInput {
  readonly state: MatchState;
  readonly map: MapGraph;
  readonly orders: readonly TurnOrderPayload[];
}

export type ResolutionResult =
  | { readonly ok: true; readonly state: MatchState; readonly events: readonly DispatchEvent[] }
  | { readonly ok: false; readonly issues: readonly SchemaIssue[] };

interface PendingMarch {
  playerId: PlayerId;
  fromId: TerritoryId;
  toId: TerritoryId;
  troops: number;
  riverCrossing: boolean;
  denseWoods: boolean;
  overWater: boolean;
  /** Sappers ride with this column: the works it attacks count for nothing. */
  sappers: boolean;
}

/** Cards in force this round, by the territory each was played on. */
interface CardsInForce {
  readonly ambush: ReadonlySet<string>;
  readonly redoubt: ReadonlySet<string>;
  readonly rearguard: ReadonlySet<string>;
  readonly winterStores: ReadonlySet<string>;
  /** Territories taken from another commander, counted per captor. */
  readonly conquests: Map<string, number>;
}

interface MutableTerritory {
  territoryId: TerritoryId;
  ownerId: PlayerId | null;
  troopCount: number;
  isEntrenched: boolean;
}

/**
 * Pure round resolution. Same inputs → same next state and ordered dispatch log.
 */
export function resolveRound(input: ResolutionInput): ResolutionResult {
  const validation = validateAllOrders(input.state, input.map, input.orders);
  if (!validation.ok) return { ok: false, issues: validation.issues };

  const events: DispatchEvent[] = [];
  const tiles = new Map<string, MutableTerritory>();
  for (const territory of input.state.territories) {
    tiles.set(territory.territoryId, {
      territoryId: territory.territoryId,
      ownerId: territory.ownerId,
      troopCount: territory.troopCount,
      isEntrenched: false,
    });
  }

  const sortedOrders = [...input.orders].sort((a, b) =>
    a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0,
  );

  // Cards are turned over with the orders. Only the holder of a territory may protect it.
  const cardEvents: DispatchEvent[] = [];
  const played = new Map<string, CardId[]>();
  const byCard = (card: CardId) => {
    const ids = new Set<string>();
    for (const payload of sortedOrders) {
      for (const play of payload.cards ?? []) if (play.card === card) ids.add(`${payload.playerId}|${play.territoryId}`);
    }
    return ids;
  };
  for (const payload of sortedOrders) {
    for (const play of payload.cards ?? []) {
      played.set(payload.playerId, [...(played.get(payload.playerId) ?? []), play.card]);
      cardEvents.push({ type: "EVENT_CARD", playerId: payload.playerId, card: play.card, territoryId: play.territoryId });
    }
  }
  const marchCards = { sappers: byCard("sappers") };
  const ownTiles = (card: CardId) => new Set([...byCard(card)].map((key) => key.split("|")[1]!));
  const inForce: CardsInForce = {
    ambush: ownTiles("ambush"),
    redoubt: ownTiles("redoubt"),
    rearguard: ownTiles("rearguard"),
    winterStores: ownTiles("winter_stores"),
    conquests: new Map(),
  };

  // Step 1 — Entrench, then reinforce.
  for (const payload of sortedOrders) {
    for (const order of payload.tacticalOrders) {
      if (order.type !== "entrench") continue;
      const tile = tiles.get(order.territoryId);
      if (tile === undefined) continue;
      tile.isEntrenched = true;
      events.push({
        type: "EVENT_ENTRENCH",
        playerId: payload.playerId,
        territoryId: order.territoryId,
      });
    }
    // A redoubt is thrown up overnight: the garrison is dug in without an order for it.
    for (const play of payload.cards ?? []) {
      const tile = play.card === "redoubt" ? tiles.get(play.territoryId) : undefined;
      if (tile !== undefined && tile.ownerId === payload.playerId) tile.isEntrenched = true;
    }
  }
  events.sort(compareEntrench);
  events.unshift(...cardEvents);

  const reinforceEvents: DispatchEvent[] = [];
  for (const payload of sortedOrders) {
    for (const placement of [...payload.reinforcements].sort((a, b) =>
      a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
    )) {
      const tile = tiles.get(placement.territoryId);
      if (tile === undefined) continue;
      tile.troopCount += placement.troopCount;
      reinforceEvents.push({
        type: "EVENT_REINFORCE",
        playerId: payload.playerId,
        territoryId: placement.territoryId,
        troopCount: placement.troopCount,
      });
    }
  }
  // A levy musters after the regular militia, in the territory named on the card.
  for (const payload of sortedOrders) {
    for (const play of payload.cards ?? []) {
      if (play.card !== "levy") continue;
      const tile = tiles.get(play.territoryId);
      if (tile === undefined) continue;
      tile.troopCount += CARD_NUMBERS.levyTroops;
      reinforceEvents.push({
        type: "EVENT_REINFORCE",
        playerId: payload.playerId,
        territoryId: play.territoryId,
        troopCount: CARD_NUMBERS.levyTroops,
      });
    }
  }
  events.push(...reinforceEvents);

  // Collect marches and deduct departing troops (garrison already validated).
  const ownerAtStart = new Map(input.state.territories.map((territory) => [territory.territoryId as string, territory.ownerId]));
  const pending: PendingMarch[] = [];
  for (const payload of sortedOrders) {
    for (const order of payload.tacticalOrders) {
      if (order.type !== "march") continue;
      const tile = tiles.get(order.fromId);
      if (tile === undefined) continue;
      tile.troopCount -= order.troopCount;
      const pass = evaluateCardMarch(
        input.map,
        input.state.activeHazards,
        order.fromId,
        order.toId,
        order.troopCount,
        licenceFor(payload.cards, order.fromId),
        (id) => ownerAtStart.get(id) === payload.playerId,
      );
      pending.push({
        playerId: payload.playerId,
        fromId: order.fromId,
        toId: order.toId,
        troops: order.troopCount,
        riverCrossing: pass.riverCrossing,
        denseWoods: pass.denseWoods,
        overWater: pass.overWater === true,
        sappers: marchCards.sappers.has(`${payload.playerId}|${order.fromId}`),
      });
    }
  }
  pending.sort(compareMarch);

  // Step 2 — Head-on border clashes.
  const afterClash: PendingMarch[] = [];
  const consumed = new Set<string>();
  for (let index = 0; index < pending.length; index += 1) {
    const march = pending[index]!;
    const key = marchKey(march);
    if (consumed.has(key)) continue;

    const reverseIndex = pending.findIndex(
      (other, otherIndex) =>
        otherIndex > index &&
        !consumed.has(marchKey(other)) &&
        other.fromId === march.toId &&
        other.toId === march.fromId &&
        other.playerId !== march.playerId,
    );
    if (reverseIndex < 0) {
      afterClash.push(march);
      continue;
    }

    const reverse = pending[reverseIndex]!;
    consumed.add(key);
    consumed.add(marchKey(reverse));

    const border = findBorder(input.map, march.fromId, march.toId);
    const riverCrossing = border?.borderType === "river_bridge";
    const ordered =
      march.fromId < reverse.fromId
        ? { a: march, b: reverse }
        : march.fromId > reverse.fromId
          ? { a: reverse, b: march }
          : march.playerId < reverse.playerId
            ? { a: march, b: reverse }
            : { a: reverse, b: march };

    const clash = resolveBorderClash(
      ordered.a.troops,
      ordered.b.troops,
      riverCrossing === true,
      doctrineOf(input.state, ordered.a.playerId),
      doctrineOf(input.state, ordered.b.playerId),
    );
    events.push({
      type: "EVENT_BORDER_CLASH",
      territoryA: ordered.a.fromId,
      territoryB: ordered.b.fromId,
      sideA: {
        playerId: ordered.a.playerId,
        troopsIn: clash.sideA.troopsIn,
        losses: clash.sideA.losses,
        troopsOut: clash.sideA.troopsOut,
      },
      sideB: {
        playerId: ordered.b.playerId,
        troopsIn: clash.sideB.troopsIn,
        losses: clash.sideB.losses,
        troopsOut: clash.sideB.troopsOut,
      },
      result: clash.result,
    });

    if (clash.result === "a_advances" && clash.sideA.troopsOut > 0) {
      afterClash.push({ ...ordered.a, troops: clash.sideA.troopsOut });
    } else if (clash.result === "b_advances" && clash.sideB.troopsOut > 0) {
      afterClash.push({ ...ordered.b, troops: clash.sideB.troopsOut });
    }
  }

  // Step 3 — Friendly transfers / follow-through into owned land.
  const combatMarches: PendingMarch[] = [];
  for (const march of afterClash.sort(compareMarch)) {
    const dest = tiles.get(march.toId);
    if (dest === undefined) continue;
    if (dest.ownerId === march.playerId) {
      const originAttacked = afterClash.some(
        (other) => other.toId === march.fromId && other.playerId !== march.playerId,
      ) || pending.some(
        (other) => other.toId === march.fromId && other.playerId !== march.playerId,
      );
      dest.troopCount += march.troops;
      events.push({
        type: "EVENT_MARCH_ARRIVE",
        playerId: march.playerId,
        fromId: march.fromId,
        toId: march.toId,
        troopCount: march.troops,
        movement: originAttacked ? "follow_through" : "friendly_transfer",
      });
      continue;
    }
    combatMarches.push(march);
  }

  // A bombardment falls on whoever is still standing there once the columns have left.
  for (const payload of sortedOrders) {
    for (const play of payload.cards ?? []) {
      if (play.card !== "bombardment") continue;
      const tile = tiles.get(play.territoryId);
      if (tile === undefined || tile.ownerId === payload.playerId) continue;
      tile.troopCount = Math.max(1, tile.troopCount - CARD_NUMBERS.bombardLoss);
    }
  }

  // Step 4 — Single and multi-way battles.
  const byTarget = new Map<string, PendingMarch[]>();
  for (const march of combatMarches) {
    const list = byTarget.get(march.toId) ?? [];
    list.push(march);
    byTarget.set(march.toId, list);
  }
  const targets = [...byTarget.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const targetId of targets) {
    const attackers = (byTarget.get(targetId) ?? []).sort(compareMarch);
    const dest = tiles.get(targetId);
    if (dest === undefined || attackers.length === 0) continue;
    resolveBattle(input.map, input.state, tiles, targetId as TerritoryId, dest, attackers, events, inForce);
  }

  // Blizzard / Long Winter attrition on un-entrenched stacks of 4+.
  applyWeatherAttrition(tiles, input.state.activeHazards, input.state, inForce.winterStores);

  for (const tile of tiles.values()) {
    if (tile.troopCount < 1) tile.troopCount = 1;
  }

  const snapshot: TerritoryState[] = [...tiles.values()]
    .sort((a, b) =>
      a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
    )
    .map((tile) => ({
      territoryId: tile.territoryId,
      ownerId: tile.ownerId,
      troopCount: tile.troopCount,
      isEntrenched: tile.isEntrenched,
    }));

  const end = evaluateEndOfRound(input.state, input.map, input.state.players, snapshot);

  // Played cards leave the hand; then whatever the round earned is dealt.
  const draws = cardDraws({
    state: input.state,
    map: input.map,
    players: end.players.map((player) => ({ ...player, cards: spend(player.cards ?? [], played.get(player.playerId) ?? []) })),
    territories: end.territories,
    conquests: inForce.conquests,
  });
  const dealt = cardsOn(input.state)
    ? end.players.map(({ spies: _spent, ...player }) => ({
        ...player,
        ...((played.get(player.playerId) ?? []).includes("spies") ? { spies: true } : {}),
        cards: takeCards(
          spend(player.cards ?? [], played.get(player.playerId) ?? []),
          draws.filter((draw) => draw.playerId === player.playerId).map((draw) => draw.card),
        ),
      }))
    : end.players;

  const nextRound = input.state.roundNumber + 1;
  const weather = generateWeather({
    map: input.map,
    hazardSeed: input.state.hazardSeed,
    roundNumber: nextRound,
    mutators: input.state.mutators,
  });
  events.push({
    type: "EVENT_WEATHER_SHIFT",
    activeHazards: weather.activeHazards,
    forecastHazards: weather.forecastHazards,
  });

  // Clear entrenchments after the round's defense is done.
  const finalTerritories = end.territories.map((territory) => ({
    ...territory,
    isEntrenched: false,
  }));

  const nextState: MatchState = {
    ...input.state,
    roundNumber: nextRound,
    phase: "forecast",
    players: dealt,
    territories: finalTerritories,
    activeHazards: weather.activeHazards,
    forecastHazards: weather.forecastHazards,
    winnerId: end.winnerId,
  };

  return { ok: true, state: nextState, events };
}

/** UI helper: exact outcome from currently visible troops (no hidden orders). */
export function previewMarchAttack(input: {
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly fromId: TerritoryId;
  readonly toId: TerritoryId;
  readonly attackerTroops: number;
  /** What the attacker's own card adds to this march, when one is played on it. */
  readonly licence?: MarchLicence;
  readonly sappers?: boolean;
}): CasualtyPreview | { readonly ok: false; readonly reason: string } {
  const marcher = input.state.territories.find((territory) => territory.territoryId === input.fromId)?.ownerId ?? null;
  const pass = evaluateCardMarch(
    input.map,
    input.state.activeHazards,
    input.fromId,
    input.toId,
    input.attackerTroops,
    input.licence ?? {},
    (id) => marcher !== null && input.state.territories.find((territory) => territory.territoryId === id)?.ownerId === marcher,
  );
  if (!pass.ok) return { ok: false, reason: pass.reason ?? "illegal march" };
  const dest = input.state.territories.find((territory) => territory.territoryId === input.toId);
  if (dest === undefined) return { ok: false, reason: "unknown territory" };
  const node = input.map.territories.find((territory) => territory.id === input.toId);
  const origin = input.state.territories.find((territory) => territory.territoryId === input.fromId);
  return previewCasualties(
    {
      troops: input.attackerTroops,
      riverCrossing: pass.riverCrossing,
      denseWoods: pass.denseWoods,
      overWater: pass.overWater === true,
      doctrine: input.sappers
        ? { ...doctrineOf(input.state, origin?.ownerId ?? null), siege: 1 }
        : doctrineOf(input.state, origin?.ownerId ?? null),
    },
    {
      troops: dest.troopCount,
      entrenched: dest.isEntrenched,
      starFort: node?.landmark === "star_fort",
      doctrine: doctrineOf(input.state, dest.ownerId),
    },
  );
}

function resolveBattle(
  map: MapGraph,
  state: MatchState,
  tiles: Map<string, MutableTerritory>,
  targetId: TerritoryId,
  dest: MutableTerritory,
  attackers: readonly PendingMarch[],
  events: DispatchEvent[],
  cards: CardsInForce,
): void {
  const node = map.territories.find((territory) => territory.id === targetId);
  const byPlayer = new Map<string, PendingMarch[]>();
  for (const march of attackers) {
    const list = byPlayer.get(march.playerId) ?? [];
    list.push(march);
    byPlayer.set(march.playerId, list);
  }
  const playerIds = [...byPlayer.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const attackSides = playerIds.map((playerId) => {
    const marches = byPlayer.get(playerId) ?? [];
    const troops = marches.reduce((sum, march) => sum + march.troops, 0);
    const riverCrossing = marches.some((march) => march.riverCrossing);
    const denseWoods = marches.some((march) => march.denseWoods);
    const doctrine = doctrineOf(state, playerId);
    const overWater = marches.some((march) => march.overWater);
    // An ambush thins the column before it reaches the line; those men count as its losses.
    const ambushed = cards.ambush.has(targetId) ? Math.min(troops, CARD_NUMBERS.ambushLoss) : 0;
    const atk = attackerPower(troops - ambushed, riverCrossing, denseWoods, doctrine, overWater);
    return {
      doctrine,
      siege: marches.some((march) => march.sappers) ? 1 : doctrine.siege,
      playerId: playerId as PlayerId,
      origins: marches.map((march) => ({ fromId: march.fromId, troops: march.troops })),
      troopsIn: troops,
      troopsAfterAttrition: atk.troopsAfterAttrition,
      power: atk.power,
    };
  });

  const defenderDoctrine = doctrineOf(state, dest.ownerId);
  const starFort = node?.landmark === "star_fort" || cards.redoubt.has(targetId);
  const defenderBefore = dest.ownerId;
  const defPower = defenderPower(dest.troopCount, dest.isEntrenched, starFort, defenderDoctrine);
  const attackerPowerSum = attackSides.reduce((sum, side) => sum + side.power, 0);

  // Attackers fight the garrison, not each other. Defender takes the combined assault.
  const defenderResult: CombatSideResult = {
    troopsIn: dest.troopCount,
    troopsAfterAttrition: dest.troopCount,
    effectivePower: defPower,
    losses: Math.min(dest.troopCount, roundNearest(attackerPowerSum)),
    troopsOut: dest.troopCount - Math.min(dest.troopCount, roundNearest(attackerPowerSum)),
    overwhelming: false,
  };
  const attackerResults: CombatSideResult[] = attackSides.map((side) => {
    // Attackers each face the garrison alone, so overwhelming force is judged against it.
    // A siege train sees less of the works than the other columns do.
    const facing = defenderPower(dest.troopCount, dest.isEntrenched, starFort, defenderDoctrine, side.siege);
    const ratio = side.doctrine.overwhelmRatio;
    const overwhelming = isOverwhelming(side.power, facing, ratio);
    const combatLosses = Math.min(side.troopsAfterAttrition, assaultLosses(roundNearest(facing), side.power, facing, ratio));
    const attritionLoss = side.troopsIn - side.troopsAfterAttrition;
    return {
      troopsIn: side.troopsIn,
      troopsAfterAttrition: side.troopsAfterAttrition,
      effectivePower: side.power,
      losses: attritionLoss + combatLosses,
      troopsOut: side.troopsAfterAttrition - combatLosses,
      overwhelming,
    };
  });

  const battleSides: BattleSide[] = [
    {
      playerId: dest.ownerId,
      fromTerritoryId: null,
      troopsIn: defenderResult.troopsIn,
      losses: defenderResult.losses,
      troopsOut: defenderResult.troopsOut,
    },
    ...attackerResults.map((result, index) => {
      const side = attackSides[index]!;
      const primaryOrigin = [...side.origins].sort((a, b) =>
        a.fromId < b.fromId ? -1 : a.fromId > b.fromId ? 1 : 0,
      )[0]!;
      const attackerSide: AttackerBattleSide = {
        playerId: side.playerId,
        fromTerritoryId: primaryOrigin.fromId,
        troopsIn: result.troopsIn,
        losses: result.losses,
        troopsOut: result.troopsOut,
      };
      return attackerSide;
    }),
  ];

  const survivingAttackers = attackerResults
    .map((result, index) => ({
      playerId: attackSides[index]!.playerId,
      troopsOut: result.troopsOut,
      index,
      origins: attackSides[index]!.origins,
    }))
    .filter((entry) => entry.troopsOut > 0)
    .sort((a, b) =>
      b.troopsOut !== a.troopsOut
        ? b.troopsOut - a.troopsOut
        : a.playerId < b.playerId
          ? -1
          : a.playerId > b.playerId
            ? 1
            : 0,
    );

  let result: "capture" | "defender_holds" | "bounce";
  let ownerId = dest.ownerId;
  let garrison = Math.max(1, defenderResult.troopsOut);

  const top = survivingAttackers[0];
  const tiedTop =
    top !== undefined &&
    survivingAttackers.filter((entry) => entry.troopsOut === top.troopsOut).length >= 2;

  if (tiedTop) {
    result = "bounce";
    ownerId = dest.ownerId;
    garrison = 1;
    dest.troopCount = 1;
    for (let index = 0; index < attackSides.length; index += 1) {
      battleSides[index + 1] = bounceHome(
        tiles,
        attackSides[index]!,
        asAttackerSide(battleSides[index + 1]!),
        1,
      );
    }
  } else if (
    top !== undefined &&
    top.troopsOut > defenderResult.troopsOut
  ) {
    result = "capture";
    ownerId = top.playerId;
    garrison = top.troopsOut;
    dest.ownerId = ownerId;
    dest.troopCount = garrison;
    dest.isEntrenched = false;
    if (defenderBefore !== null) {
      cards.conquests.set(top.playerId, (cards.conquests.get(top.playerId) ?? 0) + 1);
      // A rearguard gets half the garrison away to the nearest land its side still holds.
      const retreating = cards.rearguard.has(targetId) ? Math.floor(defenderResult.troopsIn / 2) : 0;
      const refuge =
        retreating > 0
          ? map.edges
              .map((edge) => (edge.fromId === targetId ? edge.toId : edge.toId === targetId ? edge.fromId : null))
              .filter((id): id is TerritoryId => id !== null && tiles.get(id)?.ownerId === defenderBefore)
              .sort()[0]
          : undefined;
      if (refuge !== undefined) {
        tiles.get(refuge)!.troopCount += retreating;
        battleSides[0] = { ...battleSides[0]!, troopsOut: retreating, losses: defenderResult.troopsIn - retreating };
      }
    }
    // Non-winning attackers never enter the tile — survivors march home.
    for (const entry of survivingAttackers) {
      if (entry.playerId === top.playerId) continue;
      battleSides[entry.index + 1] = bounceHome(
        tiles,
        attackSides[entry.index]!,
        asAttackerSide(battleSides[entry.index + 1]!),
        entry.troopsOut,
      );
    }
  } else if (defenderResult.troopsOut > 0 || top === undefined) {
    result = "defender_holds";
    ownerId = dest.ownerId;
    garrison = Math.max(1, defenderResult.troopsOut);
    dest.troopCount = garrison;
    if (defenderResult.troopsOut <= 0) {
      battleSides[0] = {
        ...battleSides[0]!,
        troopsOut: 1,
        losses: Math.max(0, battleSides[0]!.troopsIn - 1),
      };
    }
    // Attackers who failed to take the tile bounce any survivors home.
    for (const entry of survivingAttackers) {
      battleSides[entry.index + 1] = bounceHome(
        tiles,
        attackSides[entry.index]!,
        asAttackerSide(battleSides[entry.index + 1]!),
        entry.troopsOut,
      );
    }
  } else {
    result = "bounce";
    ownerId = dest.ownerId;
    garrison = 1;
    dest.troopCount = 1;
    for (let index = 0; index < attackSides.length; index += 1) {
      battleSides[index + 1] = bounceHome(
        tiles,
        attackSides[index]!,
        asAttackerSide(battleSides[index + 1]!),
        1,
      );
    }
  }

  events.push({
    type: "EVENT_BATTLE_RESULT",
    territoryId: targetId,
    sides: battleSides,
    result,
    ownerId,
    garrison,
  });
}

type AttackerBattleSide = BattleSide & {
  readonly playerId: PlayerId;
  readonly fromTerritoryId: TerritoryId;
};

function asAttackerSide(side: BattleSide): AttackerBattleSide {
  if (side.playerId === null || side.fromTerritoryId === null) {
    throw new Error("expected attacker battle side");
  }
  return side as AttackerBattleSide;
}

/**
 * Return `returning` troops to the attacker's primary origin (stable id order).
 * If that origin was captured this round, fall back to any still-owned tile.
 * When no home remains, the stack is lost and the battle side reports a wipe.
 */
function bounceHome(
  tiles: Map<string, MutableTerritory>,
  side: {
    readonly playerId: PlayerId;
    readonly origins: readonly { readonly fromId: TerritoryId; readonly troops: number }[];
    readonly troopsIn: number;
  },
  battleSide: AttackerBattleSide,
  returning: number,
): AttackerBattleSide {
  if (returning <= 0) {
    return { ...battleSide, troopsOut: 0, losses: side.troopsIn };
  }

  const primary = [...side.origins].sort((a, b) =>
    a.fromId < b.fromId ? -1 : a.fromId > b.fromId ? 1 : 0,
  )[0];
  let home = primary !== undefined ? tiles.get(primary.fromId) : undefined;
  if (home === undefined || home.ownerId !== side.playerId) {
    const fallback = [...tiles.values()]
      .filter((tile) => tile.ownerId === side.playerId)
      .sort((a, b) =>
        a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
      )[0];
    home = fallback;
  }

  if (home === undefined || home.ownerId !== side.playerId) {
    return { ...battleSide, troopsOut: 0, losses: side.troopsIn };
  }

  home.troopCount += returning;
  return {
    ...battleSide,
    troopsOut: returning,
    losses: Math.max(0, side.troopsIn - returning),
  };
}

function applyWeatherAttrition(
  tiles: Map<string, MutableTerritory>,
  hazards: MatchState["activeHazards"],
  state: MatchState,
  supplied: ReadonlySet<string>,
): void {
  const sealed = new Set<string>();
  for (const hazard of hazards) {
    if (hazard.kind === "blizzard" || hazard.kind === "long_winter") {
      for (const id of hazard.territoryIds) sealed.add(id);
    }
  }
  for (const tile of tiles.values()) {
    if (!sealed.has(tile.territoryId)) continue;
    if (tile.isEntrenched || supplied.has(tile.territoryId)) continue;
    if (doctrineOf(state, tile.ownerId).pathfinder) continue;
    if (tile.troopCount >= 4) tile.troopCount -= 1;
    if (tile.troopCount < 1) tile.troopCount = 1;
  }
}

function marchKey(march: PendingMarch): string {
  return `${march.playerId}|${march.fromId}|${march.toId}`;
}

function compareMarch(a: PendingMarch, b: PendingMarch): number {
  if (a.fromId !== b.fromId) return a.fromId < b.fromId ? -1 : 1;
  if (a.toId !== b.toId) return a.toId < b.toId ? -1 : 1;
  if (a.playerId !== b.playerId) return a.playerId < b.playerId ? -1 : 1;
  return 0;
}

function compareEntrench(a: DispatchEvent, b: DispatchEvent): number {
  if (a.type !== "EVENT_ENTRENCH" || b.type !== "EVENT_ENTRENCH") return 0;
  if (a.territoryId !== b.territoryId) return a.territoryId < b.territoryId ? -1 : 1;
  if (a.playerId !== b.playerId) return a.playerId < b.playerId ? -1 : 1;
  return 0;
}
