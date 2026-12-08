import type {
  CardPlay,
  EntrenchOrder,
  MapPing,
  MapPingKind,
  MarchOrder,
  MatchState,
  PlayerId,
  ReinforcementPlacement,
  TacticalOrder,
  TerritoryId,
  TurnOrderPayload,
} from "@winter-quarters/core-sim";
import { CARD_NUMBERS, CARDS, ORDER_CAPS, RULES } from "@winter-quarters/core-sim";

export interface OrderDraft {
  readonly reinforcements: ReinforcementPlacement[];
  readonly tacticalOrders: TacticalOrder[];
  readonly mapPings: MapPing[];
  readonly selectedFromId: TerritoryId | null;
  readonly pendingMarchToId: TerritoryId | null;
  readonly pendingMarchTroops: number;
  readonly reinforceBudget: number;
  readonly reinforceRemaining: number;
  /** The card being played this round, if any. */
  readonly card?: CardPlay | null;
}

export const PING_CAP = ORDER_CAPS.mapPings;
export const REINFORCE_TARGET_CAP = ORDER_CAPS.reinforcementTargets;

export function emptyDraft(reinforceBudget: number): OrderDraft {
  return {
    reinforcements: [],
    tacticalOrders: [],
    mapPings: [],
    selectedFromId: null,
    pendingMarchToId: null,
    pendingMarchTroops: 0,
    reinforceBudget,
    reinforceRemaining: reinforceBudget,
  };
}

/** Territories that already spent their one tactical order this round. Taking militia does not count. */
export function occupiedTerritories(draft: OrderDraft): Set<TerritoryId> {
  const used = new Set<TerritoryId>();
  for (const order of draft.tacticalOrders) {
    if (order.type === "entrench") used.add(order.territoryId);
    else {
      used.add(order.fromId);
    }
  }
  return used;
}

/** The tactical order already queued for this territory, with its slot in the list. */
export function orderFor(
  draft: OrderDraft,
  territoryId: TerritoryId,
): { readonly order: TacticalOrder; readonly index: number } | null {
  for (let index = 0; index < draft.tacticalOrders.length; index += 1) {
    const order = draft.tacticalOrders[index]!;
    const origin = order.type === "entrench" ? order.territoryId : order.fromId;
    if (origin === territoryId) return { order, index };
  }
  return null;
}

export function reinforcedCount(draft: OrderDraft, territoryId: TerritoryId): number {
  return draft.reinforcements.find((r) => r.territoryId === territoryId)?.troopCount ?? 0;
}

/** Orders spent so far: marches and trenches, plus the card when a card costs one. */
export function ordersUsed(draft: OrderDraft): number {
  return draft.tacticalOrders.length + (draft.card && RULES.cardCostsOrder ? 1 : 0);
}

/** Kept as a seam: taking an order away never takes the card with it. */
function keepCard(draft: OrderDraft): OrderDraft {
  return draft;
}

/** Cards that can open a march the map or the weather would otherwise forbid. */
const OPENS_MARCH = new Set<string>(["guides", "forced_march", "winter_stores"]);

export function playCard(draft: OrderDraft, card: CardPlay): OrderDraft {
  return { ...draft, card, selectedFromId: null, pendingMarchToId: null, pendingMarchTroops: 0 };
}

export function withdrawCard(draft: OrderDraft): OrderDraft {
  if (!draft.card) return draft;
  const levied = draft.card.card === "levy" ? draft.card.territoryId : null;
  const opened = OPENS_MARCH.has(draft.card.card) ? draft.card.territoryId : null;
  const next = { ...draft, card: null };
  // A march that may have needed the card to be legal is called off with it.
  if (opened) {
    return { ...next, tacticalOrders: next.tacticalOrders.filter((order) => order.type !== "march" || order.fromId !== opened) };
  }
  if (!levied) return next;
  // A column that counted on the levy shrinks by as many, or is called off.
  return {
    ...next,
    tacticalOrders: next.tacticalOrders.flatMap((order) => {
      if (order.type !== "march" || order.fromId !== levied) return [order];
      return order.troopCount > CARD_NUMBERS.levyTroops ? [{ ...order, troopCount: order.troopCount - CARD_NUMBERS.levyTroops }] : [];
    }),
  };
}

export function toPayload(
  draft: OrderDraft,
  playerId: PlayerId,
  roundNumber: number,
): TurnOrderPayload {
  return {
    playerId,
    roundNumber,
    reinforcements: draft.reinforcements,
    tacticalOrders: draft.tacticalOrders,
    mapPings: draft.mapPings,
    ...(draft.card ? { cards: [draft.card] } : {}),
  };
}

export function troopsAvailable(
  state: MatchState,
  territoryId: TerritoryId,
  draft: OrderDraft,
): number {
  const tile = state.territories.find((t) => t.territoryId === territoryId);
  if (!tile) return 0;
  // Militia placed this round arrive before any column leaves, so they can march too.
  const levy = draft.card?.card === "levy" && draft.card.territoryId === territoryId ? CARD_NUMBERS.levyTroops : 0;
  const militia = RULES.militiaMarch ? reinforcedCount(draft, territoryId) + levy : 0;
  return Math.max(0, tile.troopCount + militia - ORDER_CAPS.minGarrison);
}

export function addEntrench(draft: OrderDraft, territoryId: TerritoryId): OrderDraft {
  // A reinforced territory may still dig in; only a second tactical order is refused.
  if (orderFor(draft, territoryId)) return draft;
  const order: EntrenchOrder = { type: "entrench", territoryId };
  return {
    ...draft,
    tacticalOrders: [...draft.tacticalOrders, order],
    selectedFromId: null,
    pendingMarchToId: null,
    pendingMarchTroops: 0,
  };
}

export function beginMarch(
  draft: OrderDraft,
  fromId: TerritoryId,
  toId: TerritoryId,
  maxTroops: number,
): OrderDraft {
  const troops = Math.max(1, Math.min(maxTroops, draft.pendingMarchTroops || maxTroops));
  return {
    ...draft,
    selectedFromId: fromId,
    pendingMarchToId: toId,
    pendingMarchTroops: troops,
  };
}

export function commitMarch(draft: OrderDraft): OrderDraft {
  if (!draft.selectedFromId || !draft.pendingMarchToId || draft.pendingMarchTroops < 1) {
    return draft;
  }
  if (occupiedTerritories(draft).has(draft.selectedFromId)) return draft;
  const order: MarchOrder = {
    type: "march",
    fromId: draft.selectedFromId,
    toId: draft.pendingMarchToId,
    troopCount: draft.pendingMarchTroops,
  };
  return {
    ...draft,
    tacticalOrders: [...draft.tacticalOrders, order],
    selectedFromId: null,
    pendingMarchToId: null,
    pendingMarchTroops: 0,
  };
}

export function cancelPendingMarch(draft: OrderDraft): OrderDraft {
  return {
    ...draft,
    selectedFromId: null,
    pendingMarchToId: null,
    pendingMarchTroops: 0,
  };
}

/** Why militia cannot go on this territory right now, or null when it can. */
export function reinforceBlockReason(draft: OrderDraft, territoryId: TerritoryId): string | null {
  if (draft.reinforceRemaining <= 0) return "All militia are already placed.";
  const isTarget = draft.reinforcements.some((r) => r.territoryId === territoryId);
  if (!isTarget && draft.reinforcements.length >= REINFORCE_TARGET_CAP) {
    return `Militia can go to at most ${REINFORCE_TARGET_CAP} territories per round.`;
  }
  return null;
}

export function placeReinforcement(
  draft: OrderDraft,
  territoryId: TerritoryId,
  amount: number,
): OrderDraft {
  if (amount <= 0) return draft;
  if (reinforceBlockReason(draft, territoryId)) return draft;
  const spend = Math.min(amount, draft.reinforceRemaining);
  const prev = reinforcedCount(draft, territoryId);
  // Keep a target's position stable so the list never jumps under the player's thumb.
  const reinforcements =
    prev > 0
      ? draft.reinforcements.map((r) =>
          r.territoryId === territoryId ? { territoryId, troopCount: prev + spend } : r,
        )
      : [...draft.reinforcements, { territoryId, troopCount: spend }];
  return {
    ...draft,
    reinforcements,
    reinforceRemaining: draft.reinforceRemaining - spend,
  };
}

/** Take militia back off a territory (all of it when `amount` is omitted). */
export function withdrawReinforcement(
  draft: OrderDraft,
  territoryId: TerritoryId,
  amount?: number,
): OrderDraft {
  const prev = reinforcedCount(draft, territoryId);
  if (prev <= 0) return draft;
  const take = Math.min(prev, amount ?? prev);
  const left = prev - take;
  // A column leaving here may have counted on these militia: shrink it by as many.
  const tacticalOrders = draft.tacticalOrders.flatMap((order) => {
    if (order.type !== "march" || order.fromId !== territoryId) return [order];
    return order.troopCount > take ? [{ ...order, troopCount: order.troopCount - take }] : [];
  });
  return keepCard({
    ...draft,
    tacticalOrders,
    reinforcements:
      left > 0
        ? draft.reinforcements.map((r) =>
            r.territoryId === territoryId ? { territoryId, troopCount: left } : r,
          )
        : draft.reinforcements.filter((r) => r.territoryId !== territoryId),
    reinforceRemaining: draft.reinforceRemaining + take,
  });
}

export function placeMapPing(
  draft: OrderDraft,
  kind: MapPingKind,
  territoryId: TerritoryId,
): OrderDraft {
  const withoutSame = draft.mapPings.filter((ping) => ping.territoryId !== territoryId);
  if (withoutSame.length >= PING_CAP && withoutSame.length === draft.mapPings.length) {
    return draft;
  }
  const next = [...withoutSame, { kind, territoryId }];
  if (next.length > PING_CAP) return draft;
  return { ...draft, mapPings: next };
}

export function removeMapPing(draft: OrderDraft, territoryId: TerritoryId): OrderDraft {
  return { ...draft, mapPings: draft.mapPings.filter((ping) => ping.territoryId !== territoryId) };
}

export function removeOrderAt(draft: OrderDraft, index: number): OrderDraft {
  if (index < 0 || index >= draft.tacticalOrders.length) return draft;
  return keepCard({
    ...draft,
    tacticalOrders: draft.tacticalOrders.filter((_, i) => i !== index),
  });
}

export function removeLastOrder(draft: OrderDraft): OrderDraft {
  if (draft.pendingMarchToId || draft.selectedFromId) return cancelPendingMarch(draft);
  if (draft.card) return withdrawCard(draft);
  if (draft.tacticalOrders.length > 0) {
    return { ...draft, tacticalOrders: draft.tacticalOrders.slice(0, -1) };
  }
  if (draft.reinforcements.length > 0) {
    const last = draft.reinforcements[draft.reinforcements.length - 1]!;
    return {
      ...draft,
      reinforcements: draft.reinforcements.slice(0, -1),
      reinforceRemaining: draft.reinforceRemaining + last.troopCount,
    };
  }
  if (draft.mapPings.length > 0) {
    return { ...draft, mapPings: draft.mapPings.slice(0, -1) };
  }
  return draft;
}

/** What still stops this draft from being sealed, in the player's words. Null when ready. */
export function draftBlocker(draft: OrderDraft, orderCap: number): string | null {
  if (ordersUsed(draft) > orderCap) {
    return draft.card && draft.tacticalOrders.length <= orderCap
      ? `A card uses one of your ${orderCap} orders. Remove an order or take the card back.`
      : `You can give at most ${orderCap} orders this round.`;
  }
  const card = draft.card;
  if (card && CARDS[card.card].rides && !draft.tacticalOrders.some((order) => order.type === "march" && order.fromId === card.territoryId)) {
    return `${CARDS[card.card].name} goes with a march: order one from the territory it is on, or take the card back.`;
  }
  if (draft.reinforceRemaining > 0) {
    const n = draft.reinforceRemaining;
    return `Place your remaining ${n} militia first: every round's militia must be placed.`;
  }
  return null;
}

/** True when Undo has something to take back. */
export function canUndo(draft: OrderDraft): boolean {
  return (
    draft.selectedFromId !== null ||
    Boolean(draft.card) ||
    draft.tacticalOrders.length > 0 ||
    draft.reinforcements.length > 0 ||
    draft.mapPings.length > 0
  );
}

export function adjustPendingTroops(
  draft: OrderDraft,
  next: number,
  maxTroops: number,
): OrderDraft {
  return {
    ...draft,
    pendingMarchTroops: Math.max(1, Math.min(maxTroops, next)),
  };
}
