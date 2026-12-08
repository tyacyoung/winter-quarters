import type {
  DispatchEvent,
  Emote,
  MapGraph,
  MapPing,
  MatchRecap,
  MatchState,
  PlayerId,
  TerritoryId,
  TurnOrderPayload,
} from "@winter-quarters/core-sim";
import { CARDS, handOf, type CardId } from "@winter-quarters/core-sim";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

const NO_CARDS: readonly CardId[] = [];
import {
  computeStandings,
  playerFaction,
  roundInfo,
  victoryGoal,
  weatherReport,
  type FogBand,
} from "../game/describe";
import {
  isMuted,
  playCardsDealt,
  playDefeat,
  playHonour,
  playRefusal,
  playRivalSealed,
  playRoundOpens,
  playSealStamp,
  playVictory,
  playWoodClick,
  toggleMute,
} from "../game/feedback";
import { pulse } from "../game/haptics";
import { getEffectsVolume, setEffectsVolume } from "../game/feedback";
import { getMusicVolume, isMusicOn, refreshAudio, setMood, setMusicOn, setMusicVolume, setStorm } from "../game/music";
import type { OrderDraft } from "../game/orderDraft";
import { boardAt, entrenchedSoFar, eventTerritories, type Board } from "../game/replayBoard";
import { usePlanning } from "../game/usePlanning";
import { useReplay } from "../game/useReplay";
import { MapView, type DraftArrow, type MapViewHandle, type TargetKind } from "../map/MapView";
import { FACTION_THEMES, setShapesOn, shapesOn } from "../theme/factions";
import { FieldGuide, hasSeenTutorial, markTutorialSeen, type GuideTab } from "./FieldGuide";
import { Atmosphere, effectsOn, setEffectsOn } from "./Atmosphere";
import { Coach } from "./Coach";
import { Icon } from "./icons";
import { ReplayPanel, StatusPanel, TurnClock, VictoryPanel, type RematchState } from "./MatchPanels";
import { EmoteBar, EmoteFeed, type EmoteFlashView } from "./Emotes";
import { PlanningDock } from "./PlanningDock";
import { GoalLine, StandingsStrip, StandingsTable, type SeatStatus } from "./Scoreboard";
import { Confirm, Sheet } from "./Sheet";
import { ToastStack, useToasts } from "./Toasts";
import { useLayout } from "./useLayout";
import { WeatherChips } from "./Weather";

/**
 * What the table is doing right now:
 *  - planning: this commander is giving orders
 *  - sealed:   their orders are in; waiting on the others (online)
 *  - replay:   the round is being played back
 *  - holding:  between rounds, waiting for the server
 *  - spectate: knocked out, watching the rest of the war
 *  - victory:  it is over
 *  - curtain:  hidden behind the pass-and-play curtain
 */
export type MatchMode = "planning" | "sealed" | "replay" | "holding" | "spectate" | "victory" | "curtain";

export interface RoundRecord {
  readonly events: readonly DispatchEvent[];
  /** The board the round was planned on (null if this device never saw it). */
  readonly before: Board | null;
  readonly round: number;
}

export interface MatchScreenProps {
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly fogBands?: Readonly<Record<string, FogBand>>;
  /** The commander this screen belongs to. */
  readonly you: PlayerId | null;
  readonly mode: MatchMode;
  /** Changes whenever a new commander, or a new round, starts planning. */
  readonly turnKey: string;

  readonly draft: OrderDraft;
  readonly setDraft: (draft: OrderDraft) => void;
  readonly orderCap: number;
  readonly lockBlocker: string | null;
  readonly lockLabel: string;
  readonly onLock: () => void;
  readonly signalsEnabled: boolean;
  /** Signals other commanders have already made public. */
  readonly publicPings?: readonly MapPing[];
  /** This commander's sealed orders, drawn on the map while waiting. */
  readonly sealedOrders?: TurnOrderPayload | null;

  /** The round being replayed while `mode` is "replay", and afterwards for "watch again". */
  readonly lastRound: RoundRecord | null;
  readonly onReplayDone: () => void;

  /** Shown under the map name, e.g. a room code. */
  readonly subtitle?: string | null;
  readonly seatStatus?: ReadonlyMap<PlayerId, SeatStatus>;
  readonly clock?: { readonly deadline: number | null; readonly graceUntil: number | null } | null;
  /** The connection dropped and is being re-established. */
  readonly offline?: boolean;
  /** A message from the rules engine or the server, shown as a toast. */
  readonly notice?: string | null;
  /** Several people share this device (pass and play). */
  readonly shared: boolean;
  /** Offered while spectating a local match: play the next round out. */
  readonly onSpectateNext?: () => void;
  readonly leave: {
    readonly title: string;
    readonly body: string;
    readonly confirmLabel: string;
    readonly exitLabel: string;
    readonly onLeave: () => void;
  };
  readonly onPlayAgain?: () => void;
  /** The end-of-war recap, shown on the result screen. */
  readonly recap?: MatchRecap | null;
  /** Online rematch vote, offered on the result screen instead of `onPlayAgain`. */
  readonly rematch?: RematchState;
  /** Online tables: quick reactions to flash at everyone. */
  readonly emotes?: { readonly flashes: readonly EmoteFlashView[]; readonly send: (emote: Emote) => void };
  /** Open the rules the first time someone plays. */
  readonly teach?: boolean;
  /** The guided first battle: show the coach. */
  readonly tutorial?: boolean;
  /** Friends tables: ask the AI to play this round for a commander who is away. */
  readonly onCover?: (playerId: PlayerId) => void;
  /** Friends tables: the room code and link that bring a commander back to this table. */
  readonly invite?: { readonly code: string; readonly url: string } | null;
  /** Shown on the result screen under the headline: a campaign medal, a rating change. */
  readonly honours?: ReactNode;
  /** The next card to be dealt and when, if the table knows. */
  readonly nextCard?: { readonly round: number; readonly card: CardId } | null;
  /** Friends tables: push notifications for this seat. */
  readonly notifications?: {
    readonly state: "unsupported" | "install" | "blocked" | "off" | "on";
    readonly enable: () => Promise<boolean>;
    readonly disable: () => void;
  };
}

const NO_PINGS: readonly MapPing[] = [];
const NO_ARROWS: readonly DraftArrow[] = [];

export function MatchScreen(props: MatchScreenProps) {
  const { map, state, you, mode } = props;
  const layout = useLayout();
  const toaster = useToasts();
  const mapRef = useRef<MapViewHandle>(null);
  const [guide, setGuide] = useState<GuideTab | null>(() => (props.teach && !hasSeenTutorial() ? "rules" : null));
  const [menuOpen, setMenuOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [muted, setMuted] = useState(isMuted);
  const [music, setMusic] = useState(isMusicOn);
  const [musicVolume, setMusicVolumeState] = useState(getMusicVolume);
  const [effectsVolume, setEffectsVolumeState] = useState(getEffectsVolume);
  const [effects, setEffects] = useState(effectsOn);
  const [shapes, setShapes] = useState(shapesOn);
  const notifications = props.notifications;
  const [notifyState, setNotifyState] = useState(notifications?.state ?? "unsupported");
  const turnOnNotifications = () => {
    if (!notifications) return;
    if (notifyState === "install") {
      toaster.notify("On an iPhone or iPad, add Frost to your Home Screen first (Share, then Add to Home Screen), then turn this on there.", "info");
      return;
    }
    if (notifyState === "blocked") {
      toaster.notify("Notifications for Frost are blocked in this browser. Allow them in the site settings, then try again.", "info");
      return;
    }
    void notifications.enable().then((ok) => {
      setNotifyState(ok ? "on" : Notification.permission === "denied" ? "blocked" : "off");
      toaster.notify(
        ok ? "Done. You'll get a notification when this table needs your orders." : "Notifications were not turned on.",
        "info",
      );
    });
  };
  const [rewatch, setRewatch] = useState(false);
  const [coach, setCoach] = useState<{ read: number; done: boolean }>({ read: 0, done: false });

  const closeGuide = () => {
    markTutorialSeen();
    setGuide(null);
  };

  // --- Replay ----------------------------------------------------------------------------
  const replaying = mode === "replay" || rewatch;
  const record = replaying ? props.lastRound : null;
  const onReplayDone = props.onReplayDone;
  const owned = useMemo(
    () => state.territories.filter((t) => t.ownerId === you).map((t) => t.territoryId),
    [state.territories, you],
  );
  const playback = useReplay({
    events: record ? record.events : null,
    map,
    ownedTerritoryIds: owned,
    you,
    onDone: () => {
      if (rewatch) setRewatch(false);
      else onReplayDone();
    },
  });
  // A real replay supersedes a "watch again" that was still running.
  if (rewatch && mode !== "planning" && mode !== "sealed" && mode !== "spectate" && mode !== "victory") {
    setRewatch(false);
  }
  const skipReplay = () => {
    if (rewatch) setRewatch(false);
    else onReplayDone();
  };

  const board: Board = useMemo(() => {
    const after: Board = { state, fogBands: props.fogBands };
    if (!record || !record.before) return after;
    return boardAt(record.before, after, record.events, playback?.committed ?? 0, playback?.departed);
  }, [state, props.fogBands, record, playback?.committed, playback?.departed]);

  // --- Planning --------------------------------------------------------------------------
  const planningLive = mode === "planning" && !rewatch;
  const planning = usePlanning({
    active: planningLive,
    map,
    state,
    you,
    draft: props.draft,
    setDraft: props.setDraft,
    orderCap: props.orderCap,
    fogBands: props.fogBands,
    turnKey: props.turnKey,
    notify: toaster.notify,
    nextCard: props.nextCard,
  });

  const notice = props.notice;
  const notify = toaster.notify;

  // Say so when a new round opens with a card that was not in hand the round before.
  const hand = you ? handOf(state, you) : NO_CARDS;
  const seenHand = useRef<{ round: number; hand: readonly CardId[] } | null>(null);
  const [banner, setBanner] = useState(0);
  const planningNow = mode === "planning";
  useEffect(() => {
    if (!planningNow || !you) return;
    const before = seenHand.current;
    seenHand.current = { round: state.roundNumber, hand };
    if (!before || before.round >= state.roundNumber) return;
    if (state.mutators.wildernessFog && state.players.find((player) => player.playerId === you)?.spies) {
      notify("Your spies are back: the fog hides nothing from you this round.", "info");
    }
    const old = [...before.hand];
    const fresh = hand.filter((card) => {
      const index = old.indexOf(card);
      if (index < 0) return true;
      old.splice(index, 1);
      return false;
    });
    if (fresh.length > 0) playCardsDealt();
    else playRoundOpens();
    setBanner(state.roundNumber);
    if (fresh.length > 0) {
      notify(`New ${fresh.length === 1 ? "card" : "cards"}: ${fresh.map((card) => CARDS[card].name).join(" and ")}. Find ${fresh.length === 1 ? "it" : "them"} under Cards.`, "info");
    }
  }, [planningNow, state.roundNumber]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!notice) return;
    playRefusal();
    notify(notice, "error");
  }, [notice, notify]);

  // --- What the map shows ----------------------------------------------------------------
  const sealed = mode === "sealed" ? (props.sealedOrders ?? null) : null;
  const replayTargets = useMemo(() => {
    const lit = new Map<TerritoryId, TargetKind>();
    // The opening beat lights nothing: the arrows are the story.
    for (const event of playback?.beat?.events ?? []) {
      for (const id of eventTerritories(event)) lit.set(id, "replay");
    }
    return lit;
  }, [playback?.beat]);

  const sealedArrows = useMemo((): readonly DraftArrow[] => {
    if (!sealed) return NO_ARROWS;
    return sealed.tacticalOrders.flatMap((order) =>
      order.type === "march"
        ? [{ fromId: order.fromId, toId: order.toId, troopCount: order.troopCount, previewLabel: `${order.troopCount}`, committed: true }]
        : [],
    );
  }, [sealed]);
  const sealedMilitia = useMemo(
    () => new Map((sealed?.reinforcements ?? []).map((r) => [r.territoryId, r.troopCount] as const)),
    [sealed],
  );
  const sealedEntrench = useMemo(() => {
    const ids = new Set<TerritoryId>();
    for (const order of sealed?.tacticalOrders ?? []) if (order.type === "entrench") ids.add(order.territoryId);
    return ids;
  }, [sealed]);
  const replayEntrench = useMemo(
    () => (record ? entrenchedSoFar(record.events, playback?.committed ?? 0) : new Set<TerritoryId>()),
    [record, playback?.committed],
  );

  const publicPings = props.publicPings ?? NO_PINGS;
  const draftPings = props.draft.mapPings;
  const mapPings = useMemo((): readonly MapPing[] => {
    if (replaying || mode === "victory" || mode === "curtain") return NO_PINGS;
    if (!planningLive) return publicPings;
    // While planning, the draft is the truth for this commander's own signals.
    const taken = new Set(draftPings.map((ping) => ping.territoryId));
    return [...publicPings.filter((ping) => !taken.has(ping.territoryId)), ...draftPings];
  }, [replaying, mode, planningLive, publicPings, draftPings]);

  // --- Readouts --------------------------------------------------------------------------
  const goal = useMemo(() => victoryGoal(map, state), [map, state]);
  const standings = useMemo(
    () => computeStandings(map, board.state, you, board.fogBands),
    [map, board, you],
  );
  const weather = useMemo(() => weatherReport(board.state), [board.state]);
  const round = roundInfo(board.state);

  // --- Score and wind --------------------------------------------------------------------
  const won = state.winnerId !== null && (you === null || state.winnerId === you);
  useEffect(() => {
    setMood(replaying ? "replay" : mode === "victory" ? (won ? "victory" : "defeat") : "planning");
  }, [replaying, mode, won]);
  // The verdict gets its own call on the horns, once, when the result screen opens.
  const decided = mode === "victory" && !replaying;
  useEffect(() => {
    if (!decided) return;
    if (won) playVictory();
    else playDefeat();
    if (won && props.honours) playHonour();
  }, [decided, won]);
  // At an online table, hear a rival seal their orders while you are still thinking.
  const sealedRivals = props.seatStatus
    ? [...props.seatStatus].filter(([id, seat]) => id !== you && seat.locked).length
    : 0;
  const sealedBefore = useRef(0);
  useEffect(() => {
    if (mode === "planning" && sealedRivals > sealedBefore.current) playRivalSealed();
    sealedBefore.current = sealedRivals;
  }, [sealedRivals, mode]);
  const stormLevel = weather.now.some((item) => item.kind === "blizzard" || item.kind === "long_winter")
    ? 1
    : weather.now.some((item) => item.kind === "deep_freeze")
      ? 0.45
      : 0.1;
  useEffect(() => setStorm(stormLevel), [stormLevel]);
  useEffect(
    () => () => {
      setMood("menu");
      setStorm(0);
    },
    [],
  );

  const yourFaction = playerFaction(state, you);
  const yourTheme = yourFaction ? FACTION_THEMES[yourFaction] : null;

  // --- Keyboard --------------------------------------------------------------------------
  const anySheet = guide !== null || menuOpen || leaveOpen;
  const keys = useRef({ planning, planningLive, replaying, skipReplay, anySheet });
  keys.current = { planning, planningLive, replaying, skipReplay, anySheet };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const k = keys.current;
      if (k.anySheet || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLInputElement && target.type !== "range") return;
      const key = event.key.toLowerCase();
      if (key === "+" || key === "=") mapRef.current?.zoomBy(1.4);
      else if (key === "-" || key === "_") mapRef.current?.zoomBy(1 / 1.4);
      else if (key === "0") mapRef.current?.resetView();
      else if (key === "r" && !event.ctrlKey) mapRef.current?.toggleTurn();
      else if (key === "?") setGuide("rules");
      else if (k.replaying) {
        if (key === "escape" || key === " ") k.skipReplay();
        else return;
      } else if (!k.planningLive) return;
      else if (key === "escape") k.planning.pending ? k.planning.cancelPending() : k.planning.clearSelection();
      else if (key === "enter" && k.planning.pending) k.planning.commitPending();
      else if (key === "e" && k.planning.selection?.own) k.planning.entrench();
      else if (key === "u" || (key === "z" && event.ctrlKey)) k.planning.undo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // --- Dock ------------------------------------------------------------------------------
  const [stamp, setStamp] = useState(0);
  const lock = () => {
    playSealStamp();
    pulse("lockIn");
    setStamp((n) => n + 1);
    props.onLock();
  };

  let dock: ReactNode = null;
  if (replaying && record) {
    dock = (
      <ReplayPanel
        playback={playback}
        events={record.events}
        round={record.round}
        map={map}
        state={state}
        you={you}
        onSkip={skipReplay}
      />
    );
  } else if (mode === "planning") {
    dock = (
      <PlanningDock
        planning={planning}
        draft={props.draft}
        map={map}
        signalsEnabled={props.signalsEnabled}
        lockBlocker={props.lockBlocker}
        lockLabel={props.lockLabel}
        onLock={lock}
        notify={toaster.notify}
      />
    );
  } else if (mode === "victory") {
    dock = (
      <VictoryPanel
        state={state}
        map={map}
        recap={props.recap}
        rematch={props.rematch}
        standings={standings}
        goal={goal}
        seatStatus={props.seatStatus}
        shared={props.shared}
        onPlayAgain={props.onPlayAgain}
        honours={props.honours}
        onExit={props.leave.onLeave}
        exitLabel={props.leave.exitLabel}
      />
    );
  } else if (mode === "sealed") {
    const owed = standings.filter((row) => props.seatStatus?.get(row.playerId)?.pending);
    const away = owed.filter((row) => props.seatStatus?.get(row.playerId)?.connected === false);
    const coverable = away.filter((row) => props.seatStatus?.get(row.playerId)?.coverable);
    const held = away.some((row) => props.seatStatus?.get(row.playerId)?.away);
    const names = (rows: typeof standings) => {
      const list = rows.map((row) => FACTION_THEMES[row.faction].short);
      return list.length <= 2 ? list.join(" and ") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
    };
    const onCover = props.onCover;
    dock = (
      <StatusPanel
        icon="check"
        title="Orders sealed"
        body={
          owed.length === 0
            ? "The round is about to resolve."
            : away.length === owed.length
              ? held
                ? `Waiting on ${names(away)}, who ${away.length === 1 ? "is" : "are"} away. This table has no clock and every seat is held, so you can close Frost too and come back when they have moved.`
                : `Waiting on ${names(away)}, whose connection dropped.`
              : `Waiting on ${names(owed)}. Your orders are drawn on the map.`
        }
        selection={planning.selection}
      >
        {notifications && notifyState !== "on" && notifyState !== "unsupported" && (
          <div className="dock-actions">
            <button type="button" className="btn grow" onClick={turnOnNotifications}>
              <Icon name="bell" /> Notify me when it's my move
            </button>
          </div>
        )}
        {onCover && coverable.length > 0 && (
          <div className="dock-actions">
            {coverable.map((row) => (
              <button key={row.playerId} type="button" className="btn grow" onClick={() => onCover(row.playerId)}>
                <Icon name="soldier" /> Let the AI play this round for {FACTION_THEMES[row.faction].short}
              </button>
            ))}
          </div>
        )}
      </StatusPanel>
    );
  } else if (mode === "holding") {
    dock = (
      <StatusPanel
        icon="clock"
        title="Between rounds"
        body="Waiting for the next round to open."
        selection={planning.selection}
      />
    );
  } else if (mode === "spectate") {
    dock = (
      <StatusPanel
        icon="eye"
        title="Your commander has fallen"
        body={
          props.onSpectateNext
            ? "The war goes on without you. Watch it play out, or leave the field."
            : "The war goes on without you. You can keep watching the table."
        }
        selection={planning.selection}
      >
        <div className="dock-actions">
          <button type="button" className="btn ghost" onClick={() => setLeaveOpen(true)}>
            Leave
          </button>
          {props.onSpectateNext && (
            <button type="button" className="btn primary grow" onClick={props.onSpectateNext}>
              <Icon name="play" /> Watch the next round
            </button>
          )}
        </div>
      </StatusPanel>
    );
  }

  const roundLabel = (
    <span className="round-label">
      Round <strong>{round.round}</strong>
      {round.finalRound !== null && <span className="of"> of {round.finalRound}</span>}
    </span>
  );
  const youPill = yourTheme && (
    <span className="you-pill" style={{ ["--c" as string]: yourTheme.banner }} title={`You command ${yourTheme.label}`}>
      <span className="swatch" />
      {props.shared ? yourTheme.short : `You: ${yourTheme.short}`}
    </span>
  );
  const soundButton = (
    <button
      type="button"
      className="icon-btn"
      aria-pressed={!muted}
      aria-label={muted ? "Turn sound on" : "Turn sound off"}
      title={muted ? "Sound is off" : "Sound is on"}
      onClick={() => {
        const next = toggleMute();
        setMuted(next);
        refreshAudio();
        if (!next) playWoodClick();
      }}
    >
      <Icon name={muted ? "mute" : "sound"} />
    </button>
  );
  const helpButton = (
    <button type="button" className="icon-btn" aria-label="Field Guide: how to play" title="How to play (?)" onClick={() => setGuide("rules")}>
      <Icon name="help" />
    </button>
  );
  const menuButton = (
    <button type="button" className="icon-btn" aria-label="Menu" title="Menu" onClick={() => setMenuOpen(true)}>
      <Icon name="menu" />
    </button>
  );
  const clock = props.clock && mode === "planning" ? <TurnClock deadline={props.clock.deadline} graceUntil={props.clock.graceUntil} /> : null;

  return (
    <div
      className={`match ${layout} mode-${replaying ? "replay" : mode}`}
      style={{ ["--you" as string]: yourTheme?.banner ?? "#c9a227" }}
      inert={mode === "curtain" ? true : undefined}
    >
      {layout === "compact" && (
        <>
          <header className="topbar">
            {menuButton}
            <div className="topbar-title">
              <strong>{map.name}</strong>
              <span>
                {roundLabel}
                {props.subtitle ? ` · ${props.subtitle}` : ""}
              </span>
            </div>
            {clock}
            {youPill}
            {helpButton}
          </header>
          <div className="statusbar">
            <StandingsStrip
              standings={standings}
              goal={goal}
              seatStatus={props.seatStatus}
              onOpen={() => setGuide("standings")}
            />
            <WeatherChips report={weather} onOpen={() => setGuide("weather")} />
          </div>
        </>
      )}

      <main className="stage">
        <MapView
          ref={mapRef}
          map={map}
          state={board.state}
          you={you}
          selectedId={replaying ? null : planning.selectedId}
          targets={replaying ? replayTargets : planning.targets}
          draftArrows={replaying ? NO_ARROWS : sealed ? sealedArrows : planning.draftArrows}
          mapPings={mapPings}
          reinforceById={replaying ? EMPTY_MILITIA : sealed ? sealedMilitia : planning.reinforceById}
          entrenchIds={replaying ? replayEntrench : sealed ? sealedEntrench : planning.entrenchIds}
          fogBands={board.fogBands}
          replayFx={playback?.fx ?? null}
          interactive={!replaying && mode !== "curtain"}
          homeToken={playback?.runKey ?? null}
          focusIds={replaying ? (playback?.focus ?? null) : null}
          effects={effects}
          shapes={shapes}
          onTapTerritory={(id) => {
            if (!replaying) planning.tapTerritory(id);
          }}
          onTapWater={() => {
            if (!replaying) planning.tapWater();
          }}
        />
        <Atmosphere storm={stormLevel} enabled={effects && mode !== "curtain"} />
        {layout === "wide" && (
          <div className="stage-weather">
            <WeatherChips report={weather} onOpen={() => setGuide("weather")} />
          </div>
        )}
        {props.offline && (
          <div className="stage-banner" role="status">
            <Icon name="wifiOff" /> Connection lost. Reconnecting…
          </div>
        )}
        {props.emotes && (
          <>
            <EmoteFeed flashes={props.emotes.flashes} standings={standings} />
            {mode !== "curtain" && <EmoteBar onSend={props.emotes.send} />}
          </>
        )}
        {props.tutorial && !coach.done && !anySheet && (
          <Coach
            round={state.roundNumber}
            mode={replaying ? "replay" : mode === "planning" ? "planning" : "other"}
            draft={props.draft}
            planning={planning}
            read={coach.read}
            onNext={() => setCoach((c) => ({ ...c, read: c.read + 1 }))}
            onSkip={() => {
              markTutorialSeen();
              setCoach((c) => ({ ...c, done: true }));
            }}
            goalRule={goal.rule}
            yourName={yourTheme?.label ?? "this army"}
          />
        )}
        <ToastStack toaster={toaster} />
        {banner > 0 && mode === "planning" && banner === state.roundNumber && (
          <div className={goal.pointsNear ? "round-banner long" : "round-banner"} key={`banner-${banner}`} aria-hidden="true">
            <span>
              {round.roundsLeft === 0 ? "Final round" : `Round ${banner}`}
              {goal.pointsNear && goal.pointsRound !== null && (
                <small>
                  {banner >= goal.pointsRound
                    ? "Most points wins when this round ends"
                    : `Most points wins after round ${goal.pointsRound}`}
                </small>
              )}
            </span>
          </div>
        )}
        {stamp > 0 && (
          <div className="seal-stamp" key={`stamp-${stamp}`} aria-hidden="true">
            <span>
              <Icon name="lock" />
            </span>
            <em>Orders sealed</em>
          </div>
        )}
        {decided && won && <Confetti />}
      </main>

      {layout === "wide" ? (
        <aside className="side">
          <header className="side-head">
            <div className="side-title">
              <span className="brand">Frost</span>
              <strong>{map.name}</strong>
            </div>
            <div className="side-tools">
              {helpButton}
              {soundButton}
              {menuButton}
            </div>
          </header>
          <div className="side-round">
            {roundLabel}
            {props.subtitle && <span className="subtitle">{props.subtitle}</span>}
            {clock}
            {youPill}
          </div>
          <div className="side-info">
            <GoalLine goal={goal} />
            <StandingsTable standings={standings} goal={goal} seatStatus={props.seatStatus} />
            {/* Short screens (a phone on its side) swap the table for this one-line strip. */}
            <div className="side-strip">
              <StandingsStrip
                standings={standings}
                goal={goal}
                seatStatus={props.seatStatus}
                onOpen={() => setGuide("standings")}
              />
            </div>
          </div>
          <div className="side-dock">{dock}</div>
        </aside>
      ) : (
        <div className="dock-wrap">{dock}</div>
      )}

      <FieldGuide
        tab={guide}
        onTab={setGuide}
        onClose={closeGuide}
        showKeyboard={layout === "wide"}
        match={{
          map,
          state,
          you,
          standings,
          goal,
          weather,
          seatStatus: props.seatStatus,
          lastEvents: props.lastRound?.events ?? [],
          lastRound: props.lastRound?.round ?? null,
          onWatchAgain:
            props.lastRound && !replaying && mode !== "curtain" && mode !== "holding"
              ? () => {
                  closeGuide();
                  planning.clearSelection();
                  setRewatch(true);
                }
              : null,
        }}
      />

      <Sheet open={menuOpen} title="Menu" onClose={() => setMenuOpen(false)} kind="dialog">
        <div className="menu-list">
          <button type="button" className="menu-item" onClick={() => setMenuOpen(false)}>
            <Icon name="play" /> Back to the map
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setMenuOpen(false);
              setGuide("rules");
            }}
          >
            <Icon name="help" /> How to play
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setMenuOpen(false);
              setGuide("key");
            }}
          >
            <Icon name="map" /> Map key
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setMenuOpen(false);
              setGuide("log");
            }}
          >
            <Icon name="list" /> Last round's dispatches
          </button>
          {props.invite && (
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                const invite = props.invite!;
                setMenuOpen(false);
                navigator.clipboard
                  .writeText(invite.url)
                  .then(() => toaster.notify(`Link copied. It brings any commander of room ${invite.code} back to this table.`, "info"))
                  .catch(() => toaster.notify(`Share this link: ${invite.url}`, "info"));
              }}
            >
              <Icon name="share" /> Copy the link to this table
            </button>
          )}
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              const next = toggleMute();
              setMuted(next);
              refreshAudio();
              if (!next) playWoodClick();
            }}
          >
            <Icon name={muted ? "mute" : "sound"} /> Sound: {muted ? "off" : "on"}
          </button>
          {!muted && (
            <label className="menu-volume">
              <span>Effects volume</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(effectsVolume * 100)}
                aria-label="Effects volume"
                onChange={(event) => {
                  const next = Number(event.target.value) / 100;
                  setEffectsVolume(next);
                  setEffectsVolumeState(next);
                  playWoodClick();
                }}
              />
              <span className="menu-volume-value">{Math.round(effectsVolume * 100)}%</span>
            </label>
          )}
          <button
            type="button"
            className="menu-item"
            disabled={muted}
            onClick={() => {
              setMusicOn(!music);
              setMusic(!music);
            }}
          >
            <Icon name="music" /> Music: {muted || !music ? "off" : "on"}
          </button>
          {!muted && music && (
            <label className="menu-volume">
              <span>Music volume</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(musicVolume * 100)}
                aria-label="Music volume"
                onChange={(event) => {
                  const next = Number(event.target.value) / 100;
                  setMusicVolume(next);
                  setMusicVolumeState(next);
                }}
              />
              <span className="menu-volume-value">{Math.round(musicVolume * 100)}%</span>
            </label>
          )}
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setEffectsOn(!effects);
              setEffects(!effects);
            }}
          >
            <Icon name="snowflake" /> Moving weather and water: {effects ? "on" : "off"}
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setShapesOn(!shapes);
              setShapes(!shapes);
            }}
          >
            <Icon name="eye" /> A shape for each army (colour-blind aid): {shapes ? "on" : "off"}
          </button>
          {notifications && notifyState !== "unsupported" && (
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                if (notifyState === "on") {
                  notifications.disable();
                  setNotifyState("off");
                } else turnOnNotifications();
              }}
            >
              <Icon name="bell" /> Notify me when it's my move: {notifyState === "on" ? "on" : "off"}
            </button>
          )}
          <button
            type="button"
            className="menu-item danger"
            onClick={() => {
              setMenuOpen(false);
              if (mode === "victory") props.leave.onLeave();
              else setLeaveOpen(true);
            }}
          >
            <Icon name="exit" /> {props.leave.exitLabel}
          </button>
        </div>
      </Sheet>

      <Confirm
        open={leaveOpen}
        title={props.leave.title}
        body={props.leave.body}
        confirmLabel={props.leave.confirmLabel}
        cancelLabel="Stay"
        danger
        onConfirm={() => {
          setLeaveOpen(false);
          props.leave.onLeave();
        }}
        onCancel={() => setLeaveOpen(false)}
      />
    </div>
  );
}

const EMPTY_MILITIA: ReadonlyMap<TerritoryId, number> = new Map();

const CONFETTI = ["#ffd76a", "#fff3c4", "#c9a35a", "#bfe6fb", "#ffffff"];

/** A handful of gold leaf and snow thrown over the map when the war is won. */
function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, index) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.7,
        fall: 1.8 + Math.random() * 1.6,
        drift: (Math.random() * 2 - 1) * 60,
        turn: (Math.random() * 2 - 1) * 540,
        size: 6 + Math.random() * 7,
        colour: CONFETTI[index % CONFETTI.length]!,
      })),
    [],
  );
  return (
    <div className="confetti" aria-hidden="true">
      {pieces.map((piece, index) => (
        <i
          key={index}
          style={{
            left: `${piece.left}%`,
            width: piece.size,
            height: piece.size * 0.6,
            background: piece.colour,
            animationDelay: `${piece.delay}s`,
            animationDuration: `${piece.fall}s`,
            ["--drift" as string]: `${piece.drift}px`,
            ["--turn" as string]: `${piece.turn}deg`,
          }}
        />
      ))}
    </div>
  );
}
