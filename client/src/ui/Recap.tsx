import { turningPoint, type MapGraph, type MatchRecap, type PlayerId } from "@winter-quarters/core-sim";
import { territoryName, type Standing } from "../game/describe";
import { FACTION_THEMES } from "../theme/factions";
import { Icon } from "./icons";

const CHART_W = 300;
const CHART_H = 96;

function who(standings: readonly Standing[], playerId: PlayerId | null, capital = false): string {
  if (playerId === null) return capital ? "The neutral garrison" : "the neutral garrison";
  const row = standings.find((entry) => entry.playerId === playerId);
  if (!row) return capital ? "A commander" : "a commander";
  if (row.isYou) return capital ? "You" : "you";
  return FACTION_THEMES[row.faction].short;
}

/** Territories held by every commander, round by round. */
function TerritoryChart(props: {
  readonly recap: MatchRecap;
  readonly standings: readonly Standing[];
  readonly winnerId: PlayerId | null;
}) {
  const rounds = props.recap.rounds;
  const histories = props.standings
    .map((row) => ({ row, history: props.recap.territoryHistory[row.playerId] ?? [] }))
    .filter((entry) => entry.history.length > 0);
  const top = Math.max(1, ...histories.flatMap((entry) => entry.history));
  const x = (index: number) => (rounds === 0 ? 0 : (index / rounds) * CHART_W);
  const y = (value: number) => CHART_H - 4 - (value / top) * (CHART_H - 10);
  // The winner is drawn last so its line sits on top.
  const ordered = [...histories].sort(
    (a, b) => Number(a.row.playerId === props.winnerId) - Number(b.row.playerId === props.winnerId),
  );

  return (
    <figure className="recap-chart">
      <figcaption>Territories held</figcaption>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" role="img" aria-label="Territories held by each commander over the war">
        {[0.25, 0.5, 0.75, 1].map((step) => (
          <line key={step} className="recap-grid" x1={0} x2={CHART_W} y1={y(top * step)} y2={y(top * step)} />
        ))}
        {ordered.map(({ row, history }) => (
          <polyline
            key={row.playerId}
            className={row.playerId === props.winnerId ? "recap-line lead" : "recap-line"}
            style={{ ["--c" as string]: FACTION_THEMES[row.faction].banner }}
            points={history.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(" ")}
          />
        ))}
      </svg>
      <div className="recap-axis">
        <span>Start</span>
        <span>Round {rounds}</span>
      </div>
    </figure>
  );
}

export function RecapPanel(props: {
  readonly recap: MatchRecap;
  readonly map: MapGraph;
  readonly standings: readonly Standing[];
  readonly winnerId: PlayerId | null;
}) {
  const { recap, standings, winnerId, map } = props;
  const turn = winnerId ? turningPoint(recap, winnerId) : null;
  const battle = recap.biggestBattle;
  const byCaptures = [...recap.players].sort((a, b) => b.captures - a.captures);
  const raider = byCaptures[0] && byCaptures[0].captures > 0 && byCaptures[0].captures !== byCaptures[1]?.captures ? byCaptures[0] : null;

  const highlights: { icon: "crown" | "swords" | "flag"; text: string }[] = [];
  if (turn) {
    const name = who(standings, turn.playerId, true);
    highlights.push({
      icon: "crown",
      text:
        turn.round <= 1
          ? `${name} led from the first round and never gave it up.`
          : `Turning point, round ${turn.round}: ${name} took the lead for good.`,
    });
  }
  if (battle) {
    const place = territoryName(map, battle.territoryId);
    const outcome =
      battle.kind === "clash"
        ? "on the road"
        : battle.captured
          ? `${who(standings, battle.ownerId)} took it`
          : `${who(standings, battle.ownerId)} held`;
    highlights.push({
      icon: "swords",
      text: `Bloodiest fight, round ${battle.round} at ${place}: ${battle.totalLosses} fell, ${outcome}.`,
    });
  }
  if (raider) {
    highlights.push({
      icon: "flag",
      text: `Most ground taken: ${who(standings, raider.playerId)}, ${raider.captures} ${raider.captures === 1 ? "territory" : "territories"}.`,
    });
  }

  const rows = standings
    .map((row) => ({ row, line: recap.players.find((entry) => entry.playerId === row.playerId) }))
    .filter((entry): entry is { row: Standing; line: NonNullable<typeof entry.line> } => entry.line !== undefined);

  return (
    <section className="recap" aria-label="War recap">
      <h3>
        <Icon name="chart" /> War recap · {recap.rounds} {recap.rounds === 1 ? "round" : "rounds"}
      </h3>
      {recap.rounds > 0 && <TerritoryChart recap={recap} standings={standings} winnerId={winnerId} />}
      {highlights.length > 0 && (
        <ul className="recap-highlights">
          {highlights.map((item) => (
            <li key={item.text}>
              <Icon name={item.icon} /> <span>{item.text}</span>
            </li>
          ))}
        </ul>
      )}
      <table className="recap-table">
        <thead>
          <tr>
            <th scope="col">Commander</th>
            <th scope="col" title="Territories captured">Taken</th>
            <th scope="col" title="Territories lost">Lost</th>
            <th scope="col" title="Enemy troops defeated">Felled</th>
            <th scope="col" title="Own troops lost">Fallen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, line }) => (
            <tr key={row.playerId} className={row.playerId === winnerId ? "lead" : undefined}>
              <th scope="row">
                <span className="swatch" style={{ ["--c" as string]: FACTION_THEMES[row.faction].banner }} />
                {row.isYou ? "You" : FACTION_THEMES[row.faction].short}
              </th>
              <td>{line.captures}</td>
              <td>{line.territoriesLost}</td>
              <td>{line.troopsDefeated}</td>
              <td>{line.troopsLost}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
