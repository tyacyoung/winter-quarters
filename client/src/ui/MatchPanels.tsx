import {
  LONG_WINTER_END_ROUND,
  type DispatchEvent,
  type MapGraph,
  type MatchRecap,
  type MatchState,
  type PlayerId,
} from "@winter-quarters/core-sim";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { describeBeat, playerName, pointsSum, type Standing, type VictoryGoal } from "../game/describe";
import { revealedMarches, roundTally } from "../game/dispatchReplay";
import type { ReplayPlayback } from "../game/useReplay";
import type { Selection } from "../game/usePlanning";
import { FACTION_THEMES } from "../theme/factions";
import { Icon } from "./icons";
import { TerritoryFacts } from "./PlanningDock";
import { RecapPanel } from "./Recap";
import { StandingsTable, type SeatStatus } from "./Scoreboard";

// --- Replay --------------------------------------------------------------------------------

/** Narrates the Dispatch Replay: what is happening right now, in plain words. */
export function ReplayPanel(props: {
  readonly playback: ReplayPlayback | null;
  readonly events: readonly DispatchEvent[];
  readonly round: number;
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly you: PlayerId | null;
  readonly onSkip: () => void;
}) {
  const { playback } = props;
  const marches = useMemo(() => revealedMarches(props.events).length, [props.events]);
  const tally = useMemo(() => {
    const order = (id: PlayerId) => (id === props.you ? -1 : props.state.players.findIndex((p) => p.playerId === id));
    return [...roundTally(props.events)].sort((a, b) => order(a.playerId) - order(b.playerId));
  }, [props.events, props.you, props.state.players]);
  const line = playback?.beat ? describeBeat(playback.beat, marches, props.map, props.state, props.you) : null;
  const faction = line?.playerId ? props.state.players.find((p) => p.playerId === line.playerId)?.faction : undefined;
  const quiet = props.events.length === 0;
  const finished = playback?.finished === true;
  return (
    <section className="dock replay-dock" aria-label="Dispatch replay">
      <div className="replay-head">
        <span className="kicker">Round {props.round} · {finished && tally.length > 0 ? "The tally" : "Dispatches"}</span>
        {!quiet && playback && !finished && (
          <span className="replay-count">
            {Math.max(0, playback.index + 1)} / {playback.count}
          </span>
        )}
      </div>
      <div className="replay-line" aria-live="polite">
        {finished ? (
          tally.length > 0 ? (
            <ul className="tally">
              {tally.map((row) => {
                const rowFaction = props.state.players.find((p) => p.playerId === row.playerId)?.faction;
                return (
                  <li key={row.playerId}>
                    {rowFaction && <span className="swatch" style={{ background: FACTION_THEMES[rowFaction].banner }} />}
                    <strong>{playerName(props.state, row.playerId, props.you)}</strong>
                    {row.land !== 0 && (
                      <span className={row.land > 0 ? "tally-chip gain" : "tally-chip loss"}>
                        <Icon name="flag" /> {row.land > 0 ? `+${row.land}` : `−${-row.land}`}
                      </span>
                    )}
                    {row.lost > 0 && (
                      <span className="tally-chip">
                        <Icon name="soldier" /> −{row.lost}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="replay-caption neutral">
              <p className="replay-title">No blood spilt</p>
              <p className="replay-detail">Nobody fought this round.</p>
            </div>
          )
        ) : line ? (
          // Keyed so each beat's caption slides in fresh.
          <div key={playback?.index} className={`replay-caption ${line.tone}`}>
            <p className="replay-title">
              {faction && <span className="swatch" style={{ background: FACTION_THEMES[faction].banner }} />}
              {line.title}
            </p>
            {line.detail && <p className="replay-detail">{line.detail}</p>}
          </div>
        ) : (
          <div className="replay-caption neutral">
            <p className="replay-title">{quiet ? "A quiet round" : "Orders are opened…"}</p>
            <p className="replay-detail">
              {quiet ? "Nobody moved. The weather turns." : "Everything resolves at once. Watch the map."}
            </p>
          </div>
        )}
      </div>
      <div className="replay-foot">
        <div className="meter" aria-hidden="true">
          {playback && (
            <span key={playback.runKey} className="meter-fill" style={{ animationDuration: `${playback.totalMs}ms` }} />
          )}
        </div>
        <button type="button" className="btn ghost" onClick={props.onSkip}>
          <Icon name="skip" /> Skip
        </button>
      </div>
    </section>
  );
}

// --- Waiting / watching ----------------------------------------------------------------------

export function StatusPanel(props: {
  readonly icon: "check" | "clock" | "eye";
  readonly title: string;
  readonly body: string;
  readonly selection: Selection | null;
  readonly children?: ReactNode;
}) {
  return (
    <section className="dock status-dock">
      <div className="status-head">
        <span className="status-icon">
          <Icon name={props.icon} />
        </span>
        <div>
          <h2>{props.title}</h2>
          <p>{props.body}</p>
        </div>
      </div>
      {props.selection && (
        <div className="territory-card">
          <TerritoryFacts info={props.selection.info} />
        </div>
      )}
      {props.children}
    </section>
  );
}

// --- Turn clock (live tables) ----------------------------------------------------------------

export function TurnClock(props: { readonly deadline: number | null; readonly graceUntil: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (props.deadline === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [props.deadline]);

  if (props.deadline === null) return null;
  const remaining = props.deadline - now;
  if (remaining > 0) {
    const seconds = Math.ceil(remaining / 1000);
    return (
      <span className={seconds <= 10 ? "turn-clock urgent" : "turn-clock"} aria-label={`${seconds} seconds left`}>
        <Icon name="clock" /> {seconds}s
      </span>
    );
  }
  const grace = (props.graceUntil ?? props.deadline) - now;
  return (
    <span className="turn-clock urgent">
      <Icon name="clock" /> {grace > 0 ? "Last call" : "Resolving"}
    </span>
  );
}

// --- The end ---------------------------------------------------------------------------------

/** True when nobody reached the goal and Control Points settled the war. */
function wonOnPoints(goal: VictoryGoal, winner: Standing | undefined, rivalsLeft: number): boolean {
  if (!winner || rivalsLeft === 0) return false;
  return (goal.unit === "landmarks" ? winner.landmarks : winner.territories) < goal.target;
}

function victoryReason(state: MatchState, goal: VictoryGoal, winner: Standing | undefined, rivalsLeft: number): string {
  if (!winner) return "The war is over.";
  if (rivalsLeft === 0) return "Every rival commander has been knocked out.";
  if (wonOnPoints(goal, winner, rivalsLeft)) {
    const what = goal.unit === "landmarks" ? `${goal.target} landmarks` : `${goal.target} territories`;
    return state.mutators.longWinter && state.roundNumber > LONG_WINTER_END_ROUND
      ? `Nobody held ${what} by the end of round ${LONG_WINTER_END_ROUND}, the last round, so the war went to the most Control Points.`
      : `Nobody held ${what} by the end of round ${goal.pointsRound ?? state.roundNumber - 1}, so the war went to the most Control Points.`;
  }
  return goal.unit === "landmarks"
    ? `Landmark Dominion: ${winner.landmarks} landmarks held at the end of the round.`
    : `Conquest: ${winner.territories} of the map's territories held.`;
}

/** The sum behind each commander's score, shown when points settled the war. */
function PointsBreakdown(props: { readonly standings: readonly Standing[]; readonly winnerId: PlayerId | null }) {
  const rows = props.standings.filter((row) => !row.eliminated).sort((a, b) => b.points - a.points);
  return (
    <div className="points-breakdown">
      <p className="points-rule">
        A territory is worth 1 point and a landmark 3 more.
        {rows.length > 1 && rows[0]!.points === rows[1]!.points && " Level on points: the tie goes to the larger army, then to the earlier seat."}
      </p>
      <ul>
        {rows.map((row) => (
          <li key={row.playerId} className={row.playerId === props.winnerId ? "top" : undefined}>
            <span className="swatch" style={{ background: FACTION_THEMES[row.faction].banner }} />
            <strong>{row.name}</strong>
            <span>{pointsSum(row)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface RematchState {
  /** This seat has already asked. */
  readonly voted: boolean;
  /** Names of commanders still to answer, once this seat has asked. */
  readonly waitingOn: readonly string[];
  /** Names of other commanders who have asked. */
  readonly askers: readonly string[];
  readonly onRequest: () => void;
}

export function VictoryPanel(props: {
  readonly state: MatchState;
  readonly map: MapGraph;
  readonly recap?: MatchRecap | null;
  /** Online: everyone still at the table must ask before a new war is dealt. */
  readonly rematch?: RematchState;
  readonly standings: readonly Standing[];
  readonly goal: VictoryGoal;
  readonly seatStatus?: ReadonlyMap<PlayerId, SeatStatus>;
  /** Several people share this screen: announce the winner by name rather than "you". */
  readonly shared: boolean;
  readonly onPlayAgain?: () => void;
  /** A campaign medal or a rating change, shown under the headline. */
  readonly honours?: ReactNode;
  readonly onExit: () => void;
  readonly exitLabel: string;
}) {
  const winner = props.standings.find((row) => row.playerId === props.state.winnerId);
  const rivalsLeft = props.standings.filter((row) => !row.eliminated && row.playerId !== winner?.playerId).length;
  const won = !props.shared && winner?.isYou === true;
  const name = winner ? FACTION_THEMES[winner.faction].label : "Nobody";
  const title = props.shared || !winner ? `${name} wins the war` : won ? "Victory" : "Defeat";
  return (
    <section
      className={`dock victory-dock ${won ? "won" : "lost"}`}
      style={{ ["--c" as string]: winner ? FACTION_THEMES[winner.faction].banner : "#c9a227" }}
      aria-label="Final result"
    >
      <div className="victory-head">
        <span className="victory-crest">
          <Icon name="crown" />
        </span>
        <div>
          <p className="kicker">The campaign is decided</p>
          <h2>{title}</h2>
          {!props.shared && winner && !won && <p className="victory-who">{name} holds the field.</p>}
          <p className="victory-why">{victoryReason(props.state, props.goal, winner, rivalsLeft)}</p>
        </div>
      </div>
      {wonOnPoints(props.goal, winner, rivalsLeft) && (
        <PointsBreakdown standings={props.standings} winnerId={props.state.winnerId} />
      )}
      {props.honours}
      <StandingsTable
        standings={props.standings}
        goal={props.goal}
        seatStatus={props.seatStatus}
        winnerId={props.state.winnerId}
      />
      {props.recap && (
        <RecapPanel recap={props.recap} map={props.map} standings={props.standings} winnerId={props.state.winnerId} />
      )}
      <div className="dock-actions">
        {props.rematch && !props.rematch.voted && props.rematch.askers.length > 0 && (
          <p className="rematch-note">
            <Icon name="swords" /> {listNames(props.rematch.askers)} {props.rematch.askers.length === 1 ? "wants" : "want"} a rematch.
          </p>
        )}
        <button
          type="button"
          className={props.onPlayAgain || props.rematch ? "btn ghost" : "btn primary grow"}
          onClick={props.onExit}
        >
          {props.exitLabel}
        </button>
        {props.rematch ? (
          <button
            type="button"
            className="btn primary grow"
            disabled={props.rematch.voted}
            aria-live="polite"
            onClick={props.rematch.onRequest}
          >
            {props.rematch.voted ? (
              <>Waiting for {listNames(props.rematch.waitingOn) || "the table"}…</>
            ) : (
              <>
                <Icon name="swords" /> Rematch
              </>
            )}
          </button>
        ) : (
          props.onPlayAgain && (
            <button type="button" className="btn primary grow" onClick={props.onPlayAgain}>
              <Icon name="swords" /> Rematch
            </button>
          )
        )}
      </div>
    </section>
  );
}

function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
