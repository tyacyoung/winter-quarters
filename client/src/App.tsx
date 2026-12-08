import { fogBandsFor, upcomingCard } from "@winter-quarters/core-sim";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  createMatchSession,
  currentHumanId,
  finishReplay,
  humansEliminated,
  lockBlocker,
  lockInOrders,
  orderCapFor,
  revealPassCurtain,
  setDraft,
  type MatchSession,
  type SetupOptions,
} from "./game/matchSession";
import { MEDAL_NAMES, medalFor, scenarioById, CAMPAIGN, scenarioOptions } from "./game/campaign";
import { dayLabel, finishDaily, type DailyOutcome } from "./game/daily";
import { placeReinforcement } from "./game/orderDraft";
import { recordMatch } from "./game/profile";
import { chosenTitle, currentStanding, earnedIds, REWARDS, type Reward } from "./game/rewards";
import { useMatchJournal, type JournalMatch } from "./net/journal";
import { DailyBoard } from "./ui/DailyBoard";
import { bootOnline, createRoom, joinOpenTable, joinRoom, leaveOnline, quickPlay, useOnlineTable } from "./net/onlineTable";
import { HomeScreen } from "./ui/HomeScreen";
import { Icon } from "./ui/icons";
import type { MatchMode, RoundRecord } from "./ui/MatchScreen";
import { normalizeRoomCode, OnlineLobby } from "./ui/OnlineLobby";
import { PassCurtain } from "./ui/PassCurtain";

// The match itself (the map, the replay, the sound) is most of the code. The menu does not
// need it, so it arrives as its own file: fetched while the menu is on screen, ready by the
// time anyone presses Start.
const loadMatchScreen = () => import("./ui/MatchScreen");
const loadOnlineMatch = () => import("./ui/OnlineMatch");
const MatchScreen = lazy(() => loadMatchScreen().then((module) => ({ default: module.MatchScreen })));
const OnlineMatch = lazy(() => loadOnlineMatch().then((module) => ({ default: module.OnlineMatch })));

function Loading() {
  return (
    <div className="loading" role="status">
      <p>Unrolling the map…</p>
    </div>
  );
}

/** A room code carried in an invite link (`/?join=ABCD`), read once at startup. */
function readInviteCode(): string {
  if (typeof window === "undefined") return "";
  const code = normalizeRoomCode(new URLSearchParams(window.location.search).get("join") ?? "");
  if (code) window.history.replaceState(null, "", window.location.pathname);
  return code.length === 4 ? code : "";
}

export default function App() {
  const net = useOnlineTable();
  const [session, setSession] = useState<MatchSession | null>(null);
  const [matchNo, setMatchNo] = useState(0);
  const [inviteCode] = useState(readInviteCode);

  useEffect(() => {
    bootOnline();
    // Warm the match code once the menu has painted.
    const warm = window.setTimeout(() => {
      void loadMatchScreen();
      void loadOnlineMatch();
    }, 600);
    return () => window.clearTimeout(warm);
  }, []);

  const start = (options: SetupOptions) => {
    setSession(createMatchSession(options));
    setMatchNo((n) => n + 1);
  };

  usePlaytestBridge(session, setSession, start);

  if (net.phase === "connecting" || net.phase === "queued" || net.phase === "room") {
    return <OnlineLobby snap={net} onLeave={leaveOnline} />;
  }
  if (net.phase === "table") {
    return (
      <Suspense fallback={<Loading />}>
        <OnlineMatch snap={net} />
      </Suspense>
    );
  }
  if (!session) {
    return (
      <HomeScreen
        onStart={start}
        onQuickPlay={quickPlay}
        onCreateRoom={createRoom}
        onJoinOpen={joinOpenTable}
        onJoinRoom={joinRoom}
        notice={net.error}
        inviteCode={inviteCode}
      />
    );
  }
  return (
    <Suspense fallback={<Loading />}>
    <LocalMatch
      key={matchNo}
      session={session}
      setSession={setSession}
      onPlayAgain={() => start({ ...session.options, tutorial: false, dailyCounts: false })}
      onStart={start}
    />
    </Suspense>
  );
}

function LocalMatch(props: {
  readonly session: MatchSession;
  readonly setSession: (update: (session: MatchSession | null) => MatchSession | null) => void;
  readonly onPlayAgain: () => void;
  readonly onStart: (options: SetupOptions) => void;
}) {
  const { session, setSession } = props;

  // The war is decided: add it to the record, once. Shared-device games have no single "you".
  // The tutorial is the first campaign battle with a coach alongside, so winning it counts.
  const scenario = scenarioById(session.options.scenarioId) ?? (session.options.tutorial ? CAMPAIGN[0] : undefined);
  const decided = session.screen === "victory" && session.state.winnerId !== null;
  const solo = session.mode === "solo";
  const won = session.state.winnerId === session.humanSeatOrder[0];
  const rounds = session.recap.rounds;
  const medal = scenario && won ? medalFor(scenario, rounds) : 0;
  const daily = session.options.daily;
  const dailyCounts = daily !== undefined && session.options.dailyCounts === true;
  const [dailyEntry, setDailyEntry] = useState<(DailyOutcome & { title: string }) | null>(null);
  const [unlocked, setUnlocked] = useState<readonly Reward[]>([]);

  const journalMatch = useMemo(
    (): JournalMatch => ({
      mode: session.options.tutorial
        ? "tutorial"
        : daily
          ? dailyCounts
            ? "daily"
            : "practice"
          : scenario
            ? "campaign"
            : solo
              ? "skirmish"
              : "pass",
      map: session.mapId,
      scenario: scenario?.id,
      level: session.options.aiDifficulty ?? "normal",
      faction: session.seats[0]?.faction,
      commanders: session.seats.length,
    }),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useMatchJournal(journalMatch, session.state.roundNumber, decided ? { won: solo && won, medal: medal || undefined } : null);

  const recorded = useRef(false);
  useEffect(() => {
    if (!decided || !solo || recorded.current) return;
    recorded.current = true;
    const skill = session.options.aiDifficulty ?? "normal";
    const before = earnedIds(currentStanding());
    if (daily && dailyCounts) {
      const outcome: DailyOutcome = {
        won,
        rounds,
        land: session.state.territories.filter((tile) => tile.ownerId === session.humanSeatOrder[0]).length,
      };
      finishDaily(daily, outcome);
      setDailyEntry({ ...outcome, title: chosenTitle(currentStanding()).name });
    }
    window.setTimeout(() => {
      const after = earnedIds(currentStanding());
      setUnlocked(REWARDS.filter((reward) => after.has(reward.id) && !before.has(reward.id)));
    }, 0);
    recordMatch({
      kind: scenario ? "campaign" : "solo",
      mapId: session.mapId,
      commanders: session.seats.length,
      won,
      rounds,
      detail: scenario
        ? scenario.title
        : daily
          ? dailyCounts
            ? "Daily battle"
            : "Daily battle, practice"
          : `${{ easy: "Recruit", normal: "Captain", hard: "General" }[skill]} AI`,
      aiLevel: scenario ? undefined : skill,
      scenarioId: scenario?.id,
      medal,
    });
  }, [decided]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextScenario = scenario && won ? CAMPAIGN[CAMPAIGN.indexOf(scenario) + 1] : undefined;
  const earnedNote =
    unlocked.length > 0 ? (
      <p className="honour unlocked">
        <Icon name="star" /> <strong>Earned</strong>
        <span>
          {unlocked.map((reward) => `${reward.name} ${reward.kind === "ring" ? "token ring" : "title"}`).join(", ")}. Wear it
          from your record on the menu.
        </span>
      </p>
    ) : null;
  const campaignHonours =
    scenario && decided ? (
      <div className={`honour campaign ${["", "bronze", "silver", "gold"][medal]}`}>
        <p>
          <Icon name="medal" />{" "}
          {won ? (
            <>
              <strong>{MEDAL_NAMES[medal]} medal</strong>
              <span>
                {scenario.title}, won in {rounds} {rounds === 1 ? "round" : "rounds"}.
                {medal < 3 && ` Gold is ${scenario.gold} rounds or fewer.`}
              </span>
            </>
          ) : (
            <>
              <strong>{scenario.title}</strong>
              <span>No medal this time. Any win opens the next battle.</span>
            </>
          )}
        </p>
        {nextScenario && (
          <button
            type="button"
            className="btn primary"
            onClick={() => props.onStart(scenarioOptions(nextScenario, session.seats[0]!.faction))}
          >
            <Icon name="play" /> Next battle: {nextScenario.title}
          </button>
        )}
      </div>
    ) : null;
  const dailyHonours =
    daily && decided ? (
      <div className="honour campaign daily">
        <p>
          <Icon name="flag" /> <strong>Daily battle · {dayLabel(daily)}</strong>
          <span>
            {dailyCounts
              ? won
                ? `Won in ${rounds} ${rounds === 1 ? "round" : "rounds"}. This is your result for today.`
                : "Lost. This is your result for today; play again for practice."
              : "A practice run: your first attempt today is the one on the standings."}
          </span>
        </p>
        {(!dailyCounts || dailyEntry) && <DailyBoard day={daily} entry={dailyCounts ? (dailyEntry ?? undefined) : undefined} />}
      </div>
    ) : null;
  const honours =
    campaignHonours || dailyHonours || earnedNote ? (
      <>
        {campaignHonours}
        {dailyHonours}
        {earnedNote}
      </>
    ) : null;

  const shared = session.mode === "pass_and_play";
  const humanId = currentHumanId(session);
  const spectating = session.screen === "planning" && humansEliminated(session);

  const mode: MatchMode =
    session.screen === "pass_curtain"
      ? "curtain"
      : session.screen === "replay"
        ? "replay"
        : session.screen === "victory"
          ? "victory"
          : spectating
            ? "spectate"
            : "planning";

  // Around a shared device nobody is "you" while the round plays back or the war ends.
  const you = shared && mode !== "planning" ? null : humanId;

  // Wilderness Fog for whoever is looking. A shared screen during playback has no single
  // viewer, so the replay there shows every count.
  const fogBands = useMemo(
    () => (you ? fogBandsFor(session.state, session.map, you) : undefined),
    [session.state, session.map, you],
  );

  const lastRound = useMemo((): RoundRecord | null => {
    if (!session.replayFrom) return null;
    return {
      events: session.lastEvents,
      before: {
        state: session.replayFrom,
        fogBands: you ? fogBandsFor(session.replayFrom, session.map, you) : undefined,
      },
      round: session.replayFrom.roundNumber,
    };
  }, [session.lastEvents, session.replayFrom, session.map, you]);

  const lastHuman =
    session.humanSeatOrder
      .slice(session.currentHumanIndex + 1)
      .every((id) => !session.state.territories.some((t) => t.ownerId === id));
  const passSeat = session.seats.find((seat) => seat.playerId === session.passToPlayerId);

  return (
    <>
      <MatchScreen
        map={session.map}
        state={session.state}
        fogBands={fogBands}
        you={you}
        mode={mode}
        turnKey={`${session.state.roundNumber}:${session.currentHumanIndex}:${session.screen}`}
        draft={session.draft}
        setDraft={(draft) => setSession((s) => (s ? setDraft(s, draft) : s))}
        orderCap={orderCapFor(session, humanId)}
        lockBlocker={mode === "planning" ? lockBlocker(session) : null}
        lockLabel={shared && !lastHuman ? "Lock in and pass" : "Lock in orders"}
        onLock={() => setSession((s) => (s ? lockInOrders(s) : s))}
        signalsEnabled={false}
        lastRound={lastRound}
        onReplayDone={() => setSession((s) => (s && s.screen === "replay" ? finishReplay(s) : s))}
        notice={session.error}
        shared={shared}
        onSpectateNext={spectating ? () => setSession((s) => (s ? lockInOrders(s) : s)) : undefined}
        leave={{
          title: "Leave this campaign?",
          body: "The match will be abandoned. It can't be resumed later.",
          confirmLabel: "Leave",
          exitLabel: session.screen === "victory" ? "Back to menu" : "Leave match",
          onLeave: () => setSession(() => null),
        }}
        onPlayAgain={props.onPlayAgain}
        recap={session.recap}
        honours={honours}
        nextCard={upcomingCard(session.state)}
        teach={!shared && !session.options.tutorial}
        tutorial={session.options.tutorial === true}
      />
      {session.screen === "pass_curtain" && passSeat && (
        <PassCurtain
          seat={passSeat}
          round={session.state.roundNumber}
          onReveal={() => setSession((s) => (s && s.screen === "pass_curtain" ? revealPassCurtain(s) : s))}
        />
      )}
    </>
  );
}

/**
 * Development-only bridge (`window.__wqPlaytest`) so automated playtests can drive whole
 * matches without fighting SVG coordinates. Never present in a production build.
 */
function usePlaytestBridge(
  session: MatchSession | null,
  setSession: (update: (session: MatchSession | null) => MatchSession | null) => void,
  start: (options: SetupOptions) => void,
): void {
  const live = useRef(session);
  live.current = session;
  const startRef = useRef(start);
  startRef.current = start;

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

    /** Spend every militia on the first one or two owned territories. */
    const dump = (s: MatchSession): MatchSession => {
      const humanId = currentHumanId(s);
      const owned = s.state.territories
        .filter((t) => t.ownerId === humanId)
        .map((t) => t.territoryId)
        .sort();
      let draft = s.draft;
      for (const id of owned.slice(0, 2)) {
        if (draft.reinforceRemaining <= 0) break;
        draft = placeReinforcement(draft, id, draft.reinforceRemaining);
      }
      return setDraft(s, draft);
    };

    const api = {
      snapshot() {
        const s = live.current;
        if (!s) return { screen: "setup" as const };
        const humanId = currentHumanId(s);
        return {
          screen: s.screen,
          round: s.state.roundNumber,
          winnerId: s.state.winnerId,
          error: s.error,
          humanId,
          spectating: humansEliminated(s),
          reinforceRemaining: s.draft.reinforceRemaining,
          reinforceBudget: s.draft.reinforceBudget,
          orders: s.draft.tacticalOrders.length,
          owned: s.state.territories.filter((t) => t.ownerId === humanId).map((t) => t.territoryId),
          players: s.state.players.map((p) => ({
            id: p.playerId,
            faction: p.faction,
            eliminated: p.isEliminated,
            territories: s.state.territories.filter((t) => t.ownerId === p.playerId).length,
          })),
        };
      },
      start(options: SetupOptions) {
        startRef.current(options);
      },
      reveal() {
        setSession((s) => (s && s.screen === "pass_curtain" ? revealPassCurtain(s) : s));
      },
      dumpReinforcements() {
        setSession((s) => (s && s.screen === "planning" ? dump(s) : s));
      },
      lock() {
        setSession((s) => (s ? lockInOrders(s) : s));
      },
      skipReplay() {
        setSession((s) => (s && s.screen === "replay" ? finishReplay(s) : s));
      },
      /** Rewrite the live session (e.g. to stage an elimination or a late-game board). */
      patch(update: (session: MatchSession) => MatchSession) {
        setSession((s) => (s ? update(s) : s));
      },
      /** Advance through curtains, planning and replays until victory or `maxSteps`. */
      async playUntil(maxSteps = 120, stopAtRound = Number.POSITIVE_INFINITY) {
        for (let i = 0; i < maxSteps; i += 1) {
          await wait(0);
          const s = live.current;
          if (!s || s.screen === "victory" || s.state.winnerId) break;
          if (s.screen === "planning" && s.state.roundNumber >= stopAtRound) break;
          if (s.screen === "pass_curtain") setSession((c) => (c ? revealPassCurtain(c) : c));
          else if (s.screen === "replay") setSession((c) => (c && c.screen === "replay" ? finishReplay(c) : c));
          else if (s.screen === "planning") setSession((c) => (c ? lockInOrders(dump(c)) : c));
          await wait(30);
        }
        return api.snapshot();
      },
    };
    const host = window as unknown as { __wqPlaytest?: typeof api };
    host.__wqPlaytest = api;
    return () => {
      delete host.__wqPlaytest;
    };
  }, [setSession]);
}
