import { useEffect, useState } from "react";
import { fetchStandings, type DailyOutcome, type DailyStandings } from "../game/daily";

/**
 * The day's standings. Given an `entry` it reports that result first (the server keeps a
 * device's first result of the day and ignores the rest), then shows where it landed.
 */
export function DailyBoard(props: { readonly day: string; readonly entry?: DailyOutcome & { readonly title: string } }) {
  const [board, setBoard] = useState<DailyStandings | null | "failed">(null);
  const { day, entry } = props;
  useEffect(() => {
    let live = true;
    setBoard(null);
    void fetchStandings(day, entry).then((value) => {
      if (live) setBoard(value ?? "failed");
    });
    return () => {
      live = false;
    };
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  if (board === null) return <p className="quiet">Fetching the standings…</p>;
  if (board === "failed") return <p className="quiet">The standings can't be reached just now.</p>;
  if (board.standings.length === 0) return <p className="quiet">Nobody has finished today's battle yet. Be the first.</p>;
  return (
    <>
      <ol className="daily-board">
        {board.standings.map((row) => (
          <li key={`${row.place}-${row.name}`} className={row.you ? "daily-row you" : "daily-row"}>
            <span className="daily-place">{row.place}</span>
            <span className="daily-who">
              <strong>{row.name}</strong>
              {row.title && <span>{row.title}</span>}
            </span>
            <span className="daily-how">
              {row.won ? `Won in ${row.rounds}` : `Fell, round ${row.rounds}`}
              <small>{row.land} held</small>
            </span>
          </li>
        ))}
      </ol>
      <p className="quiet">
        {board.players} {board.players === 1 ? "commander has" : "commanders have"} fought today. Fastest win first.
      </p>
    </>
  );
}
