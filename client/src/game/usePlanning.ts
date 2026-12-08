/**
 * The planning controller: one place that turns taps into a draft of orders, for every
 * way of playing. The screens stay presentational and never touch the draft themselves.
 */
import {
  CARDS,
  RULES,
  cardsOn,
  handOf,
  isTerritorySealed,
  type CardId,
  type CardPlay,
  type MapGraph,
  type MapPingKind,
  type MatchState,
  type PlayerId,
  type TacticalOrder,
  type TerritoryId,
} from "@winter-quarters/core-sim";
import { useMemo, useState } from "react";
import type { DraftArrow, TargetKind } from "../map/MapContent";
import { territoryInfo, territoryName, type FogBand, type TerritoryInfo } from "./describe";
import {
  playCardArm,
  playCardBack,
  playCardSet,
  playEntrenchSet,
  playMarchDrawn,
  playMarchSet,
  playMilitia,
  playPingDrop,
  playPlanningTap,
  playRefusal,
  playSliderTick,
  playTabTurn,
  playUndo,
} from "./feedback";
import {
  PING_CAP,
  addEntrench,
  adjustPendingTroops,
  beginMarch,
  canUndo,
  cancelPendingMarch,
  commitMarch,
  orderFor,
  ordersUsed,
  placeMapPing,
  playCard,
  placeReinforcement,
  reinforceBlockReason,
  reinforcedCount,
  removeLastOrder,
  removeMapPing,
  removeOrderAt,
  troopsAvailable,
  withdrawCard,
  withdrawReinforcement,
  type OrderDraft,
} from "./orderDraft";
import { cardNews, type NextCard } from "./cardText";
import { marchForecast, marchRoute, type MarchForecast } from "./planning";

export type PlanTab = "militia" | "orders" | "cards" | "signals";

export interface PlanningInput {
  /** Planning is live and this viewer may give orders. */
  readonly active: boolean;
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly you: PlayerId | null;
  readonly draft: OrderDraft;
  readonly setDraft: (draft: OrderDraft) => void;
  readonly orderCap: number;
  readonly fogBands?: Readonly<Record<string, FogBand>>;
  /** Changes whenever a new commander, or a new round, starts planning. */
  readonly turnKey: string;
  readonly notify: (message: string) => void;
  /** The next card to be dealt, when the table knows it. */
  readonly nextCard?: NextCard | null;
}

export interface PendingMarch {
  readonly fromId: TerritoryId;
  readonly toId: TerritoryId;
  readonly fromName: string;
  readonly toName: string;
  readonly troops: number;
  readonly max: number;
  /** A blockade limits this lane to a scouting party. */
  readonly scoutOnly: boolean;
  readonly forecast: MarchForecast;
}

export interface Selection {
  readonly info: TerritoryInfo;
  readonly own: boolean;
  /** The order this territory already carries this round, if any. */
  readonly queued: { readonly order: TacticalOrder; readonly index: number } | null;
  readonly militia: number;
  readonly available: number;
  readonly sealed: boolean;
  readonly targetCount: number;
  /** Why Entrench is unavailable, or null when it can be ordered. */
  readonly entrenchBlock: string | null;
}

export interface Planning {
  readonly tab: PlanTab;
  readonly setTab: (tab: PlanTab) => void;
  readonly pingKind: MapPingKind;
  readonly setPingKind: (kind: MapPingKind) => void;
  readonly used: number;
  readonly cap: number;
  readonly selectedId: TerritoryId | null;
  readonly selection: Selection | null;
  readonly pending: PendingMarch | null;
  readonly targets: ReadonlyMap<TerritoryId, TargetKind>;
  readonly draftArrows: readonly DraftArrow[];
  readonly reinforceById: ReadonlyMap<TerritoryId, number>;
  readonly entrenchIds: ReadonlySet<TerritoryId>;
  readonly canUndo: boolean;
  /** Cards in hand this round, oldest first. Empty when the match has no cards. */
  readonly hand: readonly CardId[];
  readonly cardsEnabled: boolean;
  /** The card picked up and waiting for a territory. */
  readonly armed: CardId | null;
  /** The card already committed this round. */
  readonly card: CardPlay | null;
  /** How the next card is earned. */
  readonly cardNews: string;
  armCard(card: CardId | null): void;
  removeCard(): void;
  tapTerritory(id: TerritoryId): void;
  tapWater(): void;
  entrench(): void;
  removeOrder(index: number): void;
  setPendingTroops(troops: number): void;
  commitPending(): void;
  cancelPending(): void;
  addMilitia(id: TerritoryId, amount: number): void;
  takeMilitia(id: TerritoryId, amount?: number): void;
  removePing(id: TerritoryId): void;
  undo(): void;
  clearSelection(): void;
}

const NO_TARGETS: ReadonlyMap<TerritoryId, TargetKind> = new Map();
const NO_ARROWS: readonly DraftArrow[] = [];

interface Tools {
  readonly key: string;
  readonly tab: PlanTab;
  readonly pingKind: MapPingKind;
  readonly inspectId: TerritoryId | null;
  readonly armed: CardId | null;
}

export function usePlanning(input: PlanningInput): Planning {
  const { map, state, you, draft, setDraft, orderCap, fogBands } = input;
  const say = input.notify;
  /** A tap the table refuses: say why, with a knock. */
  const notify = (text: string) => {
    playRefusal();
    say(text);
  };
  const active = input.active && you !== null;

  const fresh = (): Tools => ({
    key: input.turnKey,
    tab: draft.reinforceRemaining > 0 ? "militia" : "orders",
    pingKind: "target",
    inspectId: null,
    armed: null,
  });
  const [stored, setTools] = useState<Tools>(fresh);
  // A new turn starts with clean tools; done during render so no stale frame is painted.
  const tools = stored.key === input.turnKey ? stored : fresh();
  if (tools !== stored) setTools(tools);

  const tab = tools.tab;
  const used = ordersUsed(draft);
  const cardsEnabled = cardsOn(state);
  const hand = useMemo(() => (active && you && cardsEnabled ? handOf(state, you) : []), [active, you, cardsEnabled, state]);
  const armed = tab === "cards" && tools.armed && hand.includes(tools.armed) ? tools.armed : null;

  /** Where a card may be played, given the orders drafted so far. */
  const cardSites = useMemo(() => {
    const sites = new Set<TerritoryId>();
    if (!armed || !you) return sites;
    const kind = CARDS[armed].target;
    const owned = new Set(state.territories.filter((tile) => tile.ownerId === you).map((tile) => tile.territoryId));
    if (kind === "own") return owned;
    for (const edge of map.edges) {
      if (owned.has(edge.fromId) && !owned.has(edge.toId)) sites.add(edge.toId);
      if (owned.has(edge.toId) && !owned.has(edge.fromId)) sites.add(edge.fromId);
    }
    return sites;
  }, [armed, you, state, map]);
  const fromId = active && tab === "orders" ? draft.selectedFromId : null;
  const toId = fromId ? draft.pendingMarchToId : null;

  const ownerOf = (id: TerritoryId) => state.territories.find((t) => t.territoryId === id)?.ownerId ?? null;

  // --- What the map lights up ------------------------------------------------------------
  const targets = useMemo(() => {
    if (!active || !you) return NO_TARGETS;
    const lit = new Map<TerritoryId, TargetKind>();
    if (tab === "militia") {
      if (draft.reinforceRemaining <= 0) return NO_TARGETS;
      for (const tile of state.territories) {
        if (tile.ownerId === you && reinforceBlockReason(draft, tile.territoryId) === null) {
          lit.set(tile.territoryId, "place");
        }
      }
      return lit;
    }
    if (tab === "cards") {
      if (!armed) return NO_TARGETS;
      for (const id of cardSites) lit.set(id, CARDS[armed].target === "enemy_adjacent" ? "attack" : "place");
      return lit;
    }
    if (tab !== "orders" || !fromId || orderFor(draft, fromId)) return NO_TARGETS;
    const available = troopsAvailable(state, fromId, draft);
    if (available < 1) return NO_TARGETS;
    // Every territory is tried, not only the neighbours: a Forced March reaches further.
    for (const tile of state.territories) {
      const other = tile.territoryId;
      if (other === fromId || !marchRoute(map, state, fromId, other, available, draft.card).ok) continue;
      lit.set(other, tile.ownerId === you ? "move" : "attack");
    }
    return lit;
  }, [active, you, tab, draft, state, map, fromId, armed, cardSites]);

  const pending = useMemo((): PendingMarch | null => {
    if (!active || !you || !fromId || !toId) return null;
    const route = marchRoute(map, state, fromId, toId, troopsAvailable(state, fromId, draft), draft.card);
    if (!route.ok) return null;
    const troops = Math.max(1, Math.min(route.cap, draft.pendingMarchTroops));
    return {
      fromId,
      toId,
      fromName: territoryName(map, fromId),
      toName: territoryName(map, toId),
      troops,
      max: route.cap,
      scoutOnly: route.scoutOnly,
      forecast: marchForecast({ map, state, you, fromId, toId, troops, maxTroops: route.cap, fogBands, card: draft.card }),
    };
  }, [active, you, fromId, toId, map, state, draft, fogBands]);

  const draftArrows = useMemo((): readonly DraftArrow[] => {
    if (!active) return NO_ARROWS;
    const arrows: DraftArrow[] = [];
    for (const order of draft.tacticalOrders) {
      if (order.type !== "march") continue;
      arrows.push({
        fromId: order.fromId,
        toId: order.toId,
        troopCount: order.troopCount,
        previewLabel: `${order.troopCount}`,
        committed: true,
      });
    }
    if (pending) {
      arrows.push({
        fromId: pending.fromId,
        toId: pending.toId,
        troopCount: pending.troops,
        previewLabel: `${pending.troops}`,
        committed: false,
        tone: pending.forecast.tone,
      });
    }
    return arrows;
  }, [active, draft.tacticalOrders, pending]);

  const reinforceById = useMemo(
    () => new Map(active ? draft.reinforcements.map((r) => [r.territoryId, r.troopCount] as const) : []),
    [active, draft.reinforcements],
  );
  const entrenchIds = useMemo(() => {
    const ids = new Set<TerritoryId>();
    if (!active) return ids;
    for (const order of draft.tacticalOrders) if (order.type === "entrench") ids.add(order.territoryId);
    return ids;
  }, [active, draft.tacticalOrders]);

  // --- The territory the dock is talking about -------------------------------------------
  const selectedId = fromId ?? tools.inspectId;
  const selection = useMemo((): Selection | null => {
    if (!selectedId) return null;
    const info = territoryInfo(map, state, selectedId, you, fogBands);
    if (!info) return null;
    const own = active && you !== null && info.ownerId === you;
    const queued = own ? orderFor(draft, selectedId) : null;
    const entrenchBlock = !own
      ? "Not your territory."
      : queued
        ? "This territory already has an order."
        : used >= orderCap
          ? `All ${orderCap} orders are used. Remove one first.`
          : null;
    return {
      info,
      own,
      queued,
      militia: own ? reinforcedCount(draft, selectedId) : 0,
      available: own ? troopsAvailable(state, selectedId, draft) : 0,
      sealed: isTerritorySealed(selectedId, state.activeHazards),
      targetCount: own && selectedId === fromId ? targets.size : 0,
      entrenchBlock,
    };
  }, [selectedId, map, state, you, fogBands, active, draft, used, orderCap, fromId, targets]);

  // --- Actions ---------------------------------------------------------------------------
  const set = (patch: Partial<Tools>) => setTools({ ...tools, ...patch });
  const clearMarch = (d: OrderDraft): OrderDraft =>
    d.selectedFromId || d.pendingMarchToId ? cancelPendingMarch(d) : d;

  const tapTerritory = (id: TerritoryId) => {
    if (!active || !you) {
      // Not giving orders (spectating, sealed, between rounds): taps just inspect.
      set({ inspectId: tools.inspectId === id ? null : id });
      return;
    }
    const mine = ownerOf(id) === you;

    if (tab === "signals") {
      const existing = draft.mapPings.find((ping) => ping.territoryId === id);
      if (existing && existing.kind === tools.pingKind) {
        setDraft(removeMapPing(draft, id));
        return;
      }
      const next = placeMapPing(draft, tools.pingKind, id);
      if (next === draft) {
        notify(`Only ${PING_CAP} signals a round. Tap one to remove it first.`);
        return;
      }
      playPingDrop();
      setDraft(next);
      return;
    }

    if (tab === "cards") {
      if (!armed) {
        set({ inspectId: tools.inspectId === id ? null : id });
        return;
      }
      if (!cardSites.has(id)) {
        const kind = CARDS[armed].target;
        notify(
          kind === "own"
            ? CARDS[armed].rides
              ? `${CARDS[armed].name} goes on one of your own territories, with the march that leaves it.`
              : `${CARDS[armed].name} is played on one of your own territories.`
            : `${CARDS[armed].name} hits a territory next to one of yours.`,
        );
        return;
      }
      playCardSet();
      const next = playCard(draft, { card: armed, territoryId: id });
      const marching = draft.tacticalOrders.some((order) => order.type === "march" && order.fromId === id);
      if (CARDS[armed].rides && !marching && !orderFor(draft, id)) {
        // The card waits on its march: go straight to ordering one from here.
        setDraft({ ...next, selectedFromId: id });
        set({ armed: null, inspectId: null, tab: "orders" });
        say(`${CARDS[armed].name} is ready at ${territoryName(map, id)}. Now tap where its march goes.`);
        return;
      }
      setDraft(next);
      set({ armed: null, inspectId: null });
      return;
    }

    if (tab === "militia") {
      if (!mine) {
        notify("Militia can only go on your own territories.");
        return;
      }
      const reason = reinforceBlockReason(draft, id);
      if (reason) {
        notify(reason);
        return;
      }
      const next = placeReinforcement(clearMarch(draft), id, 1);
      playMilitia();
      setDraft(next);
      // The last militia placed: move straight on to giving orders.
      if (next.reinforceRemaining <= 0) set({ tab: "orders", inspectId: null });
      return;
    }

    // Orders.
    if (fromId && fromId === id) {
      setDraft(cancelPendingMarch(draft));
      return;
    }
    if (fromId && !orderFor(draft, fromId)) {
      const available = troopsAvailable(state, fromId, draft);
      const route = marchRoute(map, state, fromId, id, available, draft.card);
      if (route.ok) {
        playMarchDrawn();
        // Switching target keeps the troop count the player already dialled in.
        setDraft(beginMarch({ ...draft, pendingMarchTroops: toId ? draft.pendingMarchTroops : 0 }, fromId, id, route.cap));
        set({ inspectId: null });
        return;
      }
      // A neighbour that cannot be reached this round: say why instead of silently ignoring.
      const adjacent = map.edges.some(
        (e) => (e.fromId === fromId && e.toId === id) || (e.toId === fromId && e.fromId === id),
      );
      if (adjacent && !mine) {
        notify(route.reason);
        return;
      }
    }
    playPlanningTap();
    if (mine) {
      setDraft({ ...draft, selectedFromId: id, pendingMarchToId: null, pendingMarchTroops: 0 });
      set({ inspectId: null });
    } else {
      setDraft(clearMarch(draft));
      set({ inspectId: id });
    }
  };

  const clearSelection = () => {
    if (active && (draft.selectedFromId || draft.pendingMarchToId)) setDraft(cancelPendingMarch(draft));
    if (tools.inspectId) set({ inspectId: null });
  };

  return {
    tab,
    setTab: (next) => {
      if (next === tab) return;
      playTabTurn();
      if (active) setDraft(clearMarch(draft));
      set({ tab: next, inspectId: null, armed: null });
    },
    hand,
    cardsEnabled,
    armed,
    card: active ? (draft.card ?? null) : null,
    cardNews: cardNews(state.roundNumber, input.nextCard ?? null),
    armCard: (card) => {
      if (!active) return;
      if (card && !draft.card && RULES.cardCostsOrder && used >= orderCap) {
        notify(`A card uses one of your ${orderCap} orders, and all of them are given. Remove one first.`);
        return;
      }
      playCardArm();
      set({ armed: card === armed ? null : card, inspectId: null });
    },
    removeCard: () => {
      if (!active) return;
      playCardBack();
      setDraft(withdrawCard(draft));
    },
    pingKind: tools.pingKind,
    setPingKind: (kind) => set({ pingKind: kind }),
    used,
    cap: orderCap,
    selectedId: active && tab !== "orders" ? null : selectedId,
    selection: tab === "orders" || !active ? selection : null,
    pending,
    targets,
    draftArrows,
    reinforceById,
    entrenchIds,
    canUndo: active && canUndo(draft),
    tapTerritory,
    tapWater: clearSelection,
    clearSelection,
    entrench: () => {
      if (!active || !fromId || !selection) return;
      if (selection.entrenchBlock) {
        notify(selection.entrenchBlock);
        return;
      }
      playEntrenchSet();
      setDraft(addEntrench(draft, fromId));
    },
    removeOrder: (index) => {
      if (!active) return;
      playUndo();
      setDraft(removeOrderAt(draft, index));
    },
    setPendingTroops: (troops) => {
      if (!active || !pending) return;
      const next = Math.max(1, Math.min(pending.max, troops));
      if (next !== pending.troops) playSliderTick(pending.max > 1 ? (next - 1) / (pending.max - 1) : 1);
      setDraft(adjustPendingTroops(draft, troops, pending.max));
    },
    commitPending: () => {
      if (!active || !pending) return;
      if (used >= orderCap) {
        notify(`All ${orderCap} orders are used. Remove one to give another.`);
        return;
      }
      playMarchSet();
      setDraft(commitMarch({ ...draft, pendingMarchTroops: pending.troops }));
    },
    cancelPending: () => {
      if (!active) return;
      // Step back to the origin, still selected, so another target is one tap away.
      setDraft({ ...draft, pendingMarchToId: null, pendingMarchTroops: 0 });
    },
    addMilitia: (id, amount) => {
      if (!active) return;
      const reason = reinforceBlockReason(draft, id);
      if (reason) {
        notify(reason);
        return;
      }
      const next = placeReinforcement(clearMarch(draft), id, amount);
      playMilitia();
      setDraft(next);
      if (next.reinforceRemaining <= 0 && tab === "militia") set({ tab: "orders", inspectId: null });
    },
    takeMilitia: (id, amount) => {
      if (!active) return;
      playUndo();
      setDraft(withdrawReinforcement(draft, id, amount));
    },
    removePing: (id) => {
      if (!active) return;
      setDraft(removeMapPing(draft, id));
    },
    undo: () => {
      if (!active) return;
      if (draft.card && !draft.pendingMarchToId && !draft.selectedFromId) playCardBack();
      else playUndo();
      const next = removeLastOrder(draft);
      setDraft(next);
      // Taking militia back re-opens the militia step.
      if (next.reinforceRemaining > 0 && draft.reinforceRemaining <= 0) set({ tab: "militia" });
    },
  };
}
