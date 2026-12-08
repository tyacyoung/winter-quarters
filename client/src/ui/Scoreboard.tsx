import { CARDS, type PlayerId } from "@winter-quarters/core-sim";
import type { Standing, VictoryGoal } from "../game/describe";
import { FACTION_THEMES } from "../theme/factions";
import { Icon } from "./icons";

/** Online-only: who has sealed orders and who has dropped off. */
export interface SeatStatus {
  readonly locked: boolean;
  readonly connected: boolean;
  /** The table is still waiting on this commander's orders this round. */
  readonly pending: boolean;
  /** Their seat is being held while they are away (Friends tables). */
  readonly away?: boolean;
  /** Away long enough that the AI can be asked to play this round for them. */
  readonly coverable?: boolean;
  /** Their online rating, when known. */
  readonly rating?: number | null;
}

interface ScoreProps {
  readonly standings: readonly Standing[];
  readonly goal: VictoryGoal;
  readonly seatStatus?: ReadonlyMap<PlayerId, SeatStatus>;
}

function measure(row: Standing, goal: VictoryGoal): number {
  return goal.unit === "landmarks" ? row.landmarks : row.territories;
}

/** One-line scoreboard for the phone: a pill per commander, tap for the full table. */
export function StandingsStrip(props: ScoreProps & { readonly onOpen: () => void }) {
  const { goal } = props;
  return (
    <button
      type="button"
      className="standings-strip"
      onClick={props.onOpen}
      aria-label={`Standings. ${goal.title}: ${goal.rule} Tap for details.`}
    >
      <span className="goal-chip" aria-hidden="true">
        <Icon name="crown" />
        {goal.target}
        <Icon name={goal.unit === "landmarks" ? "star" : "flag"} />
      </span>
      {props.standings.map((row) => {
        const status = props.seatStatus?.get(row.playerId);
        return (
          <span
            key={row.playerId}
            className={`score-pill${row.isYou ? " you" : ""}${row.eliminated ? " out" : ""}`}
            style={{ ["--c" as string]: FACTION_THEMES[row.faction].banner }}
          >
            <span className="swatch" />
            <span className="score-name">{row.name}</span>
            <strong>{measure(row, goal)}</strong>
            {goal.pointsNear && !row.eliminated && <span className="pill-pts">{row.points} pts</span>}
            {row.cards.length > 0 && (
              <span className="hand-pips" aria-label={`${row.cards.length} ${row.cards.length === 1 ? "card" : "cards"}`}>
                {row.cards.map((card, index) => (
                  <i key={`${card}-${index}`} />
                ))}
              </span>
            )}
            {status?.locked && <Icon name="check" className="locked-tick" />}
            {status && !status.connected && !row.isBot && <Icon name="wifiOff" className="away-mark" />}
            <span className="score-bar" style={{ ["--p" as string]: row.progress }} />
          </span>
        );
      })}
    </button>
  );
}

/** The full table: sidebar on wide screens, Field Guide and the final screen everywhere. */
export function StandingsTable(props: ScoreProps & { readonly winnerId?: PlayerId | null }) {
  const { goal } = props;
  return (
    <ul className="standings">
      {props.standings.map((row) => {
        const status = props.seatStatus?.get(row.playerId);
        const value = measure(row, goal);
        return (
          <li
            key={row.playerId}
            className={`standing${row.isYou ? " you" : ""}${row.eliminated ? " out" : ""}`}
            style={{ ["--c" as string]: FACTION_THEMES[row.faction].banner }}
          >
            <span className="swatch" />
            <div className="standing-main">
              <div className="standing-top">
                <span className="standing-name">
                  {row.isYou
                    ? `You (${FACTION_THEMES[row.faction].short})`
                    : row.name !== FACTION_THEMES[row.faction].short
                      ? `${row.name} (${FACTION_THEMES[row.faction].short})`
                      : row.name}
                  {row.isBot && <span className="tag">AI</span>}
                  {status?.rating != null && !row.isBot && (
                    <span className="tag" title="Online rating">
                      {status.rating}
                    </span>
                  )}
                  {props.winnerId === row.playerId && (
                    <span className="tag gold">
                      <Icon name="crown" /> Winner
                    </span>
                  )}
                  {status && !status.connected && !row.isBot && (
                    <span className="tag warn">
                      <Icon name="wifiOff" /> away
                    </span>
                  )}
                </span>
                <span className="standing-score">
                  {row.eliminated ? (
                    "Eliminated"
                  ) : (
                    <>
                      <strong>{value}</strong>
                      <span className="of"> / {goal.target}</span>
                      {status?.locked && <Icon name="check" className="locked-tick" title="Orders sealed" />}
                    </>
                  )}
                </span>
              </div>
              {!row.eliminated && (
                <>
                  <div className="standing-bar">
                    <span style={{ width: `${row.progress * 100}%` }} />
                  </div>
                  <div className="standing-sub">
                    <span title="Territories held">
                      <Icon name="flag" /> {row.territories}
                    </span>
                    <span title="Landmarks held">
                      <Icon name="star" /> {row.landmarks}
                    </span>
                    <span title="Troops in the field">
                      <Icon name="soldier" /> {row.troops ?? "?"}
                    </span>
                    <span title="Militia raised each round">+{row.income} / round</span>
                    <span className={goal.pointsNear ? "pts hot" : "pts"} title="Control Points: 1 per territory, 3 per landmark">
                      {row.points} pts
                    </span>
                  </div>
                  {row.cards.length > 0 && (
                    <div className="standing-cards">
                      {row.cards.map((card, index) => (
                        <span key={`${card}-${index}`} className="card-tag" title={CARDS[card].text}>
                          {CARDS[card].name}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function GoalLine(props: { readonly goal: VictoryGoal; readonly full?: boolean }) {
  return (
    <div className="goal-line">
      <p className="goal-rule">
        <Icon name="crown" /> <strong>{props.goal.title}.</strong> {props.goal.rule}
      </p>
      {props.full && props.goal.notes.map((note) => <p key={note} className="goal-note">{note}</p>)}
    </div>
  );
}
