import { useEffect, useState } from "react";
import { CAMPAIGN, MEDAL_NAMES } from "../game/campaign";
import { cleanName, commanderName, liveStreak, loadDaily, setCommanderName } from "../game/daily";
import { choose, chosenRing, chosenTitle, REWARDS, RING_STYLES, rememberRating, rememberedRating, type Reward } from "../game/rewards";
import { journalOn, setJournalOn } from "../net/journal";
import { medalCounts, rankTitle, type MatchRecord, type Profile } from "../game/profile";
import { fetchRating, type OnlineRating } from "../net/identity";
import { Icon } from "./icons";
import { Sheet } from "./Sheet";

const MAP_NAMES: Record<string, string> = {
  "the-crossing": "The Crossing",
  "horseshoe-bay": "Horseshoe Bay",
  "three-sisters": "Three Sisters",
  "iron-pass": "Iron Pass",
  "four-winds": "Four Winds",
  "great-lake": "Great Lake",
  "five-fingers": "Five Fingers",
  "the-wheel": "The Wheel",
  "the-skerries": "The Skerries",
  "the-causeway": "The Causeway",
  "the-trident": "The Trident",
};

function when(at: number): string {
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function HistoryRow(props: { readonly record: MatchRecord }) {
  const { record } = props;
  return (
    <li className={record.won ? "history-row won" : "history-row lost"}>
      <span className="history-result">{record.won ? "Won" : "Lost"}</span>
      <span className="history-what">
        <strong>{MAP_NAMES[record.mapId] ?? record.mapId}</strong>
        <span>
          {record.detail} · {record.rounds} {record.rounds === 1 ? "round" : "rounds"}
        </span>
      </span>
      <span className="history-when">
        {record.ratingChange !== undefined && record.ratingChange !== 0 && (
          <strong className={record.ratingChange > 0 ? "up" : "down"}>
            {record.ratingChange > 0 ? "+" : "−"}
            {Math.abs(record.ratingChange)}
          </strong>
        )}
        {when(record.at)}
      </span>
    </li>
  );
}

/** The player's record: rank, medals, online rating and recent battles. */
export function ProfileSheet(props: { readonly open: boolean; readonly onClose: () => void; readonly profile: Profile }) {
  const { profile } = props;
  const [rating, setRating] = useState<OnlineRating | null>(null);
  useEffect(() => {
    if (!props.open) return;
    let live = true;
    void fetchRating().then((value) => {
      if (!live) return;
      setRating(value);
      if (value) rememberRating(value.games > 0 ? value.rating : null);
    });
    return () => {
      live = false;
    };
  }, [props.open]);

  const [daily] = useState(loadDaily);
  const [name, setName] = useState(commanderName);
  const [sharing, setSharing] = useState(journalOn);
  const standing = {
    profile,
    daily,
    rating: rating ? (rating.games > 0 ? rating.rating : null) : rememberedRating(),
  };
  const [, repaint] = useState(0);
  const wornTitle = chosenTitle(standing);
  const wornRing = chosenRing(standing);
  const rewardButton = (reward: Reward) => {
    const earned = reward.earned(standing);
    const worn = reward.id === wornTitle.id || reward.id === wornRing.id;
    const ring = RING_STYLES[reward.id.slice(2)];
    return (
      <button
        key={reward.id}
        type="button"
        role="radio"
        aria-checked={worn}
        disabled={!earned}
        className={`reward${worn ? " on" : ""}${earned ? "" : " locked"}`}
        onClick={() => {
          choose(reward);
          repaint((n) => n + 1);
        }}
      >
        {reward.kind === "ring" && (
          <svg viewBox="-20 -20 40 40" className="reward-ring" aria-hidden="true">
            {ring && (
              <circle
                r={13.4}
                fill="none"
                stroke={ring.stroke}
                strokeWidth={10 * ring.width}
                strokeDasharray={ring.dash?.split(" ").map((part) => Number(part) * 10).join(" ")}
                strokeLinecap="round"
              />
            )}
            {ring?.outer && <circle r={15} fill="none" stroke={ring.outer} strokeWidth={0.45} />}
            <circle r={10} fill="#3d5a80" stroke="#f4efe4" strokeWidth={2} />
          </svg>
        )}
        <span>
          <strong>{reward.name}</strong>
          <small>{earned ? (worn ? "Wearing" : "Earned") : reward.how}</small>
        </span>
        {!earned && <Icon name="lock" />}
      </button>
    );
  };

  const medals = medalCounts(profile);
  const cleared = CAMPAIGN.filter((scenario) => profile.campaign[scenario.id]).length;
  const rate = profile.played > 0 ? Math.round((profile.won / profile.played) * 100) : 0;

  return (
    <Sheet open={props.open} title="Your record" onClose={props.onClose} wide>
      <div className="profile">
        <div className="profile-rank">
          <span className="profile-crest">
            <Icon name="medal" />
          </span>
          <div>
            <p className="kicker">Rank</p>
            <h3>{rankTitle(profile)}</h3>
            <p className="quiet">Rank rises with campaign battles won and with wins over stronger AI.</p>
          </div>
        </div>

        <dl className="stat-grid">
          <div>
            <dt>Battles</dt>
            <dd>{profile.played}</dd>
          </div>
          <div>
            <dt>Won</dt>
            <dd>
              {profile.won}
              {profile.played > 0 && <small> {rate}%</small>}
            </dd>
          </div>
          <div>
            <dt>Best streak</dt>
            <dd>{profile.bestStreak}</dd>
          </div>
          <div>
            <dt>Online rating</dt>
            <dd>
              {rating && rating.games > 0 ? rating.rating : "—"}
              {rating && rating.games > 0 && <small> {rating.games} rated</small>}
            </dd>
          </div>
        </dl>
        {(!rating || rating.games === 0) && (
          <p className="quiet">Your rating starts at 1000 and moves after any online war with another person.</p>
        )}

        <h3>Daily battle</h3>
        <p className="quiet">
          {daily.fought === 0
            ? "One battle a day, the same for everybody. Find it at the top of the menu."
            : `${liveStreak(daily)} ${liveStreak(daily) === 1 ? "day" : "days"} running · best ${daily.bestStreak} · ${daily.won} won of ${daily.fought}`}
        </p>
        <label className="name-field">
          <span>Name on the standings</span>
          <input
            type="text"
            value={name}
            maxLength={16}
            placeholder="Commander"
            autoComplete="off"
            onChange={(event) => {
              const value = cleanName(event.target.value);
              setName(value);
              setCommanderName(value);
            }}
          />
        </label>

        <h3>Titles</h3>
        <p className="quiet">Shown beside your name on the daily standings.</p>
        <div className="reward-grid" role="radiogroup" aria-label="Title">
          {REWARDS.filter((reward) => reward.kind === "title").map(rewardButton)}
        </div>

        <h3>Token rings</h3>
        <p className="quiet">Drawn round your own troops on the map. Only you see it for now.</p>
        <div className="reward-grid" role="radiogroup" aria-label="Token ring">
          {REWARDS.filter((reward) => reward.kind === "ring").map(rewardButton)}
        </div>

        <h3>The Winter War</h3>
        <p className="quiet">
          {cleared} of {CAMPAIGN.length} battles won · {medals.gold} gold, {medals.silver} silver, {medals.bronze} bronze
        </p>
        <ol className="medal-strip">
          {CAMPAIGN.map((scenario, index) => {
            const result = profile.campaign[scenario.id];
            const tier = ["none", "bronze", "silver", "gold"][result?.medal ?? 0];
            return (
              <li
                key={scenario.id}
                className={`medal-cell ${tier}`}
                title={`${scenario.title}: ${result ? `${MEDAL_NAMES[result.medal]}, won in ${result.bestRounds} rounds` : "not yet won"}`}
              >
                <Icon name="medal" />
                <span>{index + 1}</span>
              </li>
            );
          })}
        </ol>

        <h3>Wins against the AI</h3>
        <p className="quiet">
          Recruit {profile.aiWins.easy} · Captain {profile.aiWins.normal} · General {profile.aiWins.hard}
        </p>

        <h3>Recent battles</h3>
        {profile.history.length === 0 ? (
          <p className="quiet">Nothing yet. Your battles will be listed here.</p>
        ) : (
          <ul className="history">
            {profile.history.slice(0, 12).map((record) => (
              <HistoryRow key={record.at} record={record} />
            ))}
          </ul>
        )}

        <h3>Helping improve Frost</h3>
        <label className="switch-row">
          <input
            type="checkbox"
            checked={sharing}
            onChange={(event) => {
              setSharing(event.target.checked);
              setJournalOn(event.target.checked);
            }}
          />
          <span>
            Send anonymous match notes: which kind of game was started, whether it was won, and the round it was left on.
            Nothing that identifies you or this device goes with them.
          </span>
        </label>
      </div>
    </Sheet>
  );
}
