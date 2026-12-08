import { orderCapFor, type MapPing, type PlayerId } from "@winter-quarters/core-sim";
import { useEffect, useMemo, useState } from "react";
import { recordMatch } from "../game/profile";
import { draftBlocker, emptyDraft, toPayload, type OrderDraft } from "../game/orderDraft";
import {
  coverSeat,
  disableNotifications,
  enableNotifications,
  finishOnlineReplay,
  leaveOnline,
  lockOnlineOrders,
  requestRematch,
  sendEmote,
  type OnlineSnapshot,
  type TableModel,
} from "../net/onlineTable";
import { useMatchJournal, type JournalMatch } from "../net/journal";
import { pushState } from "../net/push";
import { presentTable } from "../net/tableState";
import { setSeatNames } from "../game/describe";
import { FACTION_THEMES } from "../theme/factions";
import type { RematchState } from "./MatchPanels";
import { Icon } from "./icons";
import { MatchScreen, type MatchMode, type RoundRecord } from "./MatchScreen";
import type { SeatStatus } from "./Scoreboard";

export function OnlineMatch(props: { readonly snap: OnlineSnapshot }) {
  const table = props.snap.table;
  if (!table) return null;
  // Keyed by match so a new table never inherits the last one's draft or open panels.
  return <LiveTable key={table.view.matchId} snap={props.snap} table={table} />;
}

function LiveTable(props: { readonly snap: OnlineSnapshot; readonly table: TableModel }) {
  const { snap, table } = props;
  const view = table.view;
  const presented = useMemo(() => presentTable(view), [view]);
  // Names belong to this table only: a local war afterwards shows plain army names again.
  useEffect(() => () => setSeatNames(new Map()), []);
  const [plan, setPlan] = useState<{ round: number; draft: OrderDraft }>(() => ({
    round: view.roundNumber,
    draft: emptyDraft(view.income),
  }));

  // A new round opens with a fresh draft sized to this round's income.
  const stale = table.screen === "planning" && view.yourOrders === null && plan.round !== view.roundNumber;
  const draft = stale ? emptyDraft(view.income) : plan.draft;
  if (stale) setPlan({ round: view.roundNumber, draft });

  const you = view.you;
  const eliminated = presented.state.players.find((player) => player.playerId === you)?.isEliminated === true;
  const mode: MatchMode =
    table.screen === "victory"
      ? "victory"
      : table.screen === "replay"
        ? "replay"
        : table.screen === "holding"
          ? "holding"
          : eliminated
            ? "spectate"
            : view.yourOrders !== null
              ? "sealed"
              : "planning";

  const orderCap = orderCapFor(presented.state, presented.map, you);

  const publicPings = useMemo((): readonly MapPing[] => {
    return view.publicPings.map((ping) => ({ kind: ping.kind, territoryId: ping.territoryId }));
  }, [view.publicPings]);

  const seatStatus = useMemo(() => {
    const status = new Map<PlayerId, SeatStatus>();
    for (const seat of view.seats) {
      const fielded = presented.state.territories.some((tile) => tile.ownerId === seat.playerId);
      status.set(seat.playerId, {
        locked: seat.locked,
        connected: seat.connected || seat.controlledBy === "bot",
        // The AI gives its orders at resolution and the fallen give none: only people are waited on.
        pending: seat.controlledBy === "human" && !seat.locked && fielded,
        away: seat.away === true,
        coverable: seat.coverable === true,
        rating: seat.rating ?? null,
      });
    }
    return status;
  }, [view.seats, presented.state.territories]);

  const rematch = useMemo((): RematchState | undefined => {
    if (view.winnerId === null) return undefined;
    const votes = new Set(view.rematchVotes ?? []);
    const name = (faction: string) => FACTION_THEMES[faction as keyof typeof FACTION_THEMES]?.short ?? "A commander";
    const others = view.seats.filter((seat) => seat.playerId !== you);
    return {
      voted: votes.has(you),
      waitingOn: others.filter((seat) => seat.connected && !votes.has(seat.playerId)).map((seat) => name(seat.faction)),
      askers: others.filter((seat) => votes.has(seat.playerId)).map((seat) => name(seat.faction)),
      onRequest: requestRematch,
    };
  }, [view.winnerId, view.rematchVotes, view.seats, you]);

  // A Friends war can run for days in a background tab: say so in the tab when it is your move.
  const yourMove = mode === "planning";
  useEffect(() => {
    const base = "Frost";
    document.title = yourMove ? `● Your orders · ${base}` : base;
    return () => {
      document.title = base;
    };
  }, [yourMove]);

  const friends = view.deadline === null;

  // The war is decided: add it to this device's record, once.
  const decided = table.screen === "victory" && view.winnerId !== null;
  const change = view.ratingChange ?? null;
  useEffect(() => {
    if (!decided) return;
    const stamp = `frost-recorded:${view.matchId}:${view.token}`;
    try {
      if (sessionStorage.getItem(stamp)) return;
      sessionStorage.setItem(stamp, "1");
    } catch {
      /* without storage a reload may count the war twice; better than not at all */
    }
    recordMatch({
      kind: "online",
      mapId: view.mapId,
      commanders: view.seats.length,
      won: view.winnerId === you,
      rounds: view.recap?.rounds ?? view.roundNumber - 1,
      detail: friends ? "Friends table" : "Quick match",
      rating: change?.after,
      ratingChange: change ? change.after - change.before : undefined,
    });
  }, [decided]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live tables are journalled; a Friends table is opened and closed for days, so "left" means little there.
  const journalMatch = useMemo(
    (): JournalMatch | null =>
      friends ? null : { mode: "quick", map: view.mapId, commanders: view.seats.length },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useMatchJournal(journalMatch, view.roundNumber, decided ? { won: view.winnerId === you } : null);

  const honours = change ? (
    <p className={change.after >= change.before ? "honour up" : "honour down"}>
      <Icon name="chart" /> Online rating <strong>{change.after}</strong>
      <span>
        {change.after >= change.before ? "+" : "−"}
        {Math.abs(change.after - change.before)}
      </span>
    </p>
  ) : null;
  const notifications = useMemo(
    () => (friends ? { state: pushState(), enable: enableNotifications, disable: disableNotifications } : undefined),
    [friends],
  );
  const emotes = useMemo(() => ({ flashes: snap.emotes, send: sendEmote }), [snap.emotes]);

  const last = table.lastRound;
  const lastRound = useMemo((): RoundRecord | null => {
    if (!last) return null;
    return { events: last.events, before: last.before ? presentTable(last.before) : null, round: last.round };
  }, [last]);

  return (
    <MatchScreen
      map={presented.map}
      state={presented.state}
      fogBands={presented.fogBands}
      you={you}
      mode={mode}
      turnKey={`${view.matchId}:${view.roundNumber}:${table.screen}`}
      draft={draft}
      setDraft={(next) => setPlan({ round: view.roundNumber, draft: next })}
      orderCap={orderCap}
      lockBlocker={mode === "planning" ? draftBlocker(draft, orderCap) : null}
      lockLabel="Lock in orders"
      onLock={() => lockOnlineOrders(toPayload(draft, you, view.roundNumber))}
      signalsEnabled
      publicPings={publicPings}
      sealedOrders={view.yourOrders}
      lastRound={lastRound}
      onReplayDone={finishOnlineReplay}
      subtitle={snap.code ? `Room ${snap.code}` : view.deadline !== null ? "Live table" : null}
      seatStatus={seatStatus}
      clock={view.deadline !== null ? { deadline: view.deadline, graceUntil: view.graceUntil } : null}
      offline={snap.link === "closed"}
      notice={snap.error}
      shared={false}
      onCover={friends ? coverSeat : undefined}
      invite={snap.code ? { code: snap.code, url: `${window.location.origin}/?join=${snap.code}` } : null}
      leave={{
        title: "Leave the table?",
        body: friends
          ? "Leaving gives your commander to the AI for good. To take a break, just close the tab instead: this table has no clock, your seat is held, and opening Frost again puts you straight back."
          : "Your commander passes to the defensive AI, and this device won't be able to rejoin.",
        confirmLabel: "Leave",
        exitLabel: table.screen === "victory" ? "Back to menu" : "Leave table",
        onLeave: leaveOnline,
      }}
      recap={view.recap ?? null}
      honours={honours}
      nextCard={view.nextCard ?? null}
      notifications={notifications}
      rematch={rematch}
      emotes={emotes}
      teach
    />
  );
}
