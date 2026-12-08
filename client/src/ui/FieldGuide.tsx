import { CARD_IDS, CARDS, DOCTRINES, FACTIONS, RULES, doctrineText, type DispatchEvent, type MapGraph, type MatchState, type PlayerId } from "@winter-quarters/core-sim";
import type { ReactNode } from "react";
import { cardRule } from "../game/cardText";
import {
  describeEvent,
  type Standing,
  type VictoryGoal,
  type WeatherReport,
} from "../game/describe";
import { FACTION_THEMES } from "../theme/factions";
import { Icon, type IconName } from "./icons";
import { GoalLine, StandingsTable, type SeatStatus } from "./Scoreboard";
import { Sheet } from "./Sheet";
import { WeatherList } from "./Weather";

export type GuideTab = "rules" | "key" | "standings" | "weather" | "log";

const TABS: readonly { readonly id: GuideTab; readonly label: string; readonly icon: IconName }[] = [
  { id: "rules", label: "How to play", icon: "help" },
  { id: "key", label: "Map key", icon: "map" },
  { id: "standings", label: "Standings", icon: "crown" },
  { id: "weather", label: "Weather", icon: "snowflake" },
  { id: "log", label: "Last round", icon: "list" },
];

const TUTORIAL_KEY = "wq-tutorial-seen";

export function hasSeenTutorial(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTutorialSeen(): void {
  try {
    localStorage.setItem(TUTORIAL_KEY, "1");
  } catch {
    /* private mode: the guide simply shows again next time */
  }
}

interface FieldGuideProps {
  readonly tab: GuideTab | null;
  readonly onTab: (tab: GuideTab) => void;
  readonly onClose: () => void;
  /** Match details. Left out on the home screen, where only the rules and key apply. */
  readonly match?: {
    readonly map: MapGraph;
    readonly state: MatchState;
    readonly you: PlayerId | null;
    readonly standings: readonly Standing[];
    readonly goal: VictoryGoal;
    readonly weather: WeatherReport;
    readonly seatStatus?: ReadonlyMap<PlayerId, SeatStatus>;
    readonly lastEvents: readonly DispatchEvent[];
    readonly lastRound: number | null;
    readonly onWatchAgain: (() => void) | null;
  };
  readonly showKeyboard: boolean;
}

/** Everything a player might want to look up, in one closable place. */
export function FieldGuide(props: FieldGuideProps) {
  const { match } = props;
  const tabs = match ? TABS : TABS.filter((tab) => tab.id === "rules" || tab.id === "key");
  const tab = props.tab && tabs.some((t) => t.id === props.tab) ? props.tab : "rules";
  return (
    <Sheet open={props.tab !== null} title="Field Guide" onClose={props.onClose} wide>
      <div className="guide-tabs" role="tablist" aria-label="Field Guide sections">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "guide-tab active" : "guide-tab"}
            onClick={() => props.onTab(item.id)}
          >
            <Icon name={item.icon} />
            {item.label}
          </button>
        ))}
      </div>
      <div className="guide-pane" role="tabpanel">
        {tab === "rules" && <Rules showKeyboard={props.showKeyboard} goal={match?.goal ?? null} />}
        {tab === "key" && <MapKey />}
        {tab === "standings" && match && (
          <>
            <GoalLine goal={match.goal} full />
            <StandingsTable standings={match.standings} goal={match.goal} seatStatus={match.seatStatus} />
            <p className="fine">
              Control Points: 1 per territory and 3 per landmark. They decide the war if it reaches the final round.
            </p>
          </>
        )}
        {tab === "weather" && match && <WeatherList report={match.weather} />}
        {tab === "log" && match && (
          <RoundLog
            map={match.map}
            state={match.state}
            you={match.you}
            events={match.lastEvents}
            round={match.lastRound}
            onWatchAgain={match.onWatchAgain}
          />
        )}
      </div>
    </Sheet>
  );
}

function Rules(props: { readonly showKeyboard: boolean; readonly goal: VictoryGoal | null }) {
  return (
    <div className="rules">
      <p className="lede">
        Everyone plans in secret, then all orders resolve at once. There are no dice: the bigger effective force wins.
      </p>
      <ol className="rule-steps">
        <li>
          <span className="step-icon">
            <Icon name="plus" />
          </span>
          <div>
            <h3>1. Place your militia</h3>
            <p>
              Each round you raise fresh militia. Tap your own territories to place them, on at most 2 territories. All of
              it must be placed. New militia arrive before anyone marches, so they can attack this same round.
            </p>
          </div>
        </li>
        <li>
          <span className="step-icon">
            <Icon name="march" />
          </span>
          <div>
            <h3>2. Give up to 3 orders (one more with a Command Arsenal, one more for Rangers)</h3>
            <p>
              <strong>March:</strong> tap one of your territories, then a highlighted neighbour. Red outlines are attacks,
              green are moves between your own lands. Choose how many troops go; one always stays behind. The forecast
              tells you exactly how the fight goes on what you can see.
            </p>
            <p>
              <strong>Entrench:</strong> select a territory and press Entrench. It defends at +25% this round and takes no
              blizzard losses. Each territory can carry one order per round.
            </p>
          </div>
        </li>
        <li>
          <span className="step-icon">
            <Icon name="check" />
          </span>
          <div>
            <h3>3. Lock in</h3>
            <p>
              When every commander has locked in, the round plays out in this order: dig in, militia arrive, columns that
              meet head-on clash, moves between friendly lands arrive, then battles. Troops you move or raise defend where
              they land.
            </p>
          </div>
        </li>
      </ol>

      <h3>How fights work</h3>
      <ul className="bullets">
        <li>Each side loses troops equal to the other side's strength. Take the place by destroying every defender with troops to spare.</li>
        <li>
          <strong>Overwhelming force:</strong> an attack with at least double the defenders' strength (entrenchment and forts
          included) loses only half as many troops, rounded up. Mass your columns for the decisive blow.
        </li>
        <li>Attacking over a river bridge costs 15% of your strength.</li>
        <li>Attacking columns of 6 or more lose 1 troop going into dense woods (the fir-speckled territories).</li>
        <li>A Star Fort's defenders fight at +35%.</li>
        <li>Two enemy columns swapping places clash on the road first; only the winner carries on.</li>
      </ul>

      <h3>The six armies</h3>
      <p>Every army fights by the rules above, with one standing advantage of its own.</p>
      <ul className="bullets armies">
        {FACTIONS.map((faction) => (
          <li key={faction}>
            <span className="swatch" style={{ background: FACTION_THEMES[faction].banner }} />
            <strong>
              {FACTION_THEMES[faction].label}: {DOCTRINES[faction].name}.
            </strong>{" "}
            {doctrineText(faction)}
          </li>
        ))}
      </ul>

      <h3>Cards</h3>
      <p>
        One-shot advantages. Everyone can see which cards each commander holds; nobody sees one played until the
        orders are opened. You may play one a round{RULES.cardCostsOrder ? ", and it uses one of your orders" : ""}. {cardRule()}
      </p>
      <ul className="bullets">
        {CARD_IDS.map((card) => (
          <li key={card}>
            <strong>{CARDS[card].name}:</strong> {CARDS[card].text}
          </li>
        ))}
      </ul>

      <h3>Weather</h3>
      <ul className="bullets">
        <li><strong>Blizzard:</strong> a snowed-in territory cannot be marched into or out of. Stacks of 4 or more lose 1 troop unless entrenched.</li>
        <li><strong>Deep Freeze:</strong> frozen rivers become crossings for a round, and bridges cost no penalty.</li>
        <li><strong>Blockade:</strong> a blockaded sea lane only lets 1 or 2 troops through.</li>
        <li>The forecast shows next round's weather one round early. Pulsing frost on the map is a storm on its way.</li>
      </ul>

      <h3>Winning</h3>
      {props.goal ? (
        <p>
          <strong>{props.goal.title}.</strong> {props.goal.rule} {props.goal.notes.join(" ")}
        </p>
      ) : (
        <ul className="bullets">
          <li><strong>Conquest</strong> (2–3 commanders): hold about two thirds of the map, or knock out every rival.</li>
          <li><strong>Landmark Dominion</strong> (4 or more): hold 3 landmarks at the end of a round, from round 4 on.</li>
          <li>From round 12 the Long Winter freezes the outer territories. Round 16 is the last: most Control Points wins.</li>
        </ul>
      )}
      <p>Holding every territory of a region earns bonus militia each round. Select a territory to see its region.</p>

      {props.showKeyboard && (
        <>
          <h3>Keyboard and mouse</h3>
          <ul className="bullets keys">
            <li><kbd>Scroll</kbd> zoom · <kbd>Drag</kbd> pan · hover a territory for details</li>
            <li><kbd>E</kbd> entrench · <kbd>Enter</kbd> confirm a march · <kbd>Esc</kbd> cancel or deselect</li>
            <li><kbd>U</kbd> undo · <kbd>+</kbd> <kbd>−</kbd> zoom · <kbd>0</kbd> whole map · <kbd>R</kbd> turn the map</li>
          </ul>
        </>
      )}
    </div>
  );
}

function KeyRow(props: { readonly mark: ReactNode; readonly title: string; readonly children: ReactNode }) {
  return (
    <li>
      <span className="key-mark">{props.mark}</span>
      <span>
        <strong>{props.title}</strong> {props.children}
      </span>
    </li>
  );
}

function Badge(props: { readonly icon: IconName; readonly tone: string }) {
  return (
    <span className={`key-badge ${props.tone}`}>
      <Icon name={props.icon} />
    </span>
  );
}

/** Small drawings that match what is painted on the board. */
function KeyArt(props: { readonly kind: "woods" | "snow" | "bridge" | "closed" | "ice" | "lane" | "blocked" }) {
  const { kind } = props;
  const land = "#d6c29a";
  const fir = (x: number, y: number) => (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-5 0 L0 -8 L5 0 Z" fill="#2f5f43" stroke="#17301f" strokeWidth="0.6" />
      <path d="M-3.6 -5 L0 -12.5 L3.6 -5 Z" fill="#3b7450" stroke="#17301f" strokeWidth="0.6" />
      <path d="M-1.6 -9.4 L0 -12.5 L1.6 -9.4 Z" fill="#f6fbfd" />
    </g>
  );
  const river = kind === "bridge" || kind === "closed" || kind === "ice";
  const icy = kind === "closed" || kind === "ice";
  const sea = kind === "lane" || kind === "blocked";
  return (
    <svg className="key-art" viewBox="0 0 40 26" aria-hidden="true">
      <rect x="0.75" y="0.75" width="38.5" height="24.5" rx="4" fill={sea ? "#134d70" : kind === "snow" ? "#eef4f8" : land} stroke="#16212e" strokeWidth="1.5" />
      {kind === "woods" && (
        <>
          {fir(10, 16)}
          {fir(21, 22)}
          {fir(31, 15)}
        </>
      )}
      {kind === "snow" && (
        <>
          <rect x="2.5" y="2.5" width="35" height="21" rx="2.5" fill="none" stroke="#9c2434" strokeWidth="2.5" opacity="0.6" />
          {[
            [9, 8, 1.5],
            [20, 6, 1.1],
            [30, 10, 1.6],
            [14, 17, 1.2],
            [25, 18, 1.5],
            [33, 20, 1],
          ].map(([x, y, r]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#fff" stroke="#b9cfe0" strokeWidth="0.5" />
          ))}
        </>
      )}
      {river && (
        <>
          <path d="M20 1.5 V24.5" stroke={icy ? "#4d7491" : "#123a57"} strokeWidth="9" />
          <path d="M20 1.5 V24.5" stroke={icy ? "#eaf5fc" : "#3f9bd0"} strokeWidth="6.5" />
          {icy && <path d="M20 1.5 V24.5" stroke="#8fb4cc" strokeWidth="6.5" strokeDasharray="0.8 3.4" />}
        </>
      )}
      {(kind === "bridge" || kind === "ice") && (
        <>
          <rect x="8" y="8" width="24" height="10" rx="1.6" fill={kind === "ice" ? "#3f7fa6" : "#2c1e12"} />
          <rect x="8" y="9.6" width="24" height="6.8" fill={kind === "ice" ? "#f1faff" : "#c79c66"} />
          <path d="M11 9.6 V16.4 M14 9.6 V16.4 M17 9.6 V16.4 M20 9.6 V16.4 M23 9.6 V16.4 M26 9.6 V16.4 M29 9.6 V16.4" stroke={kind === "ice" ? "#9fd0ea" : "#8c633a"} strokeWidth="0.7" />
        </>
      )}
      {kind === "closed" && (
        <>
          <circle cx="20" cy="13" r="6.5" fill="#b3261e" stroke="#fbf3de" strokeWidth="1.4" />
          <rect x="16" y="11.8" width="8" height="2.4" rx="0.6" fill="#fbf3de" />
        </>
      )}
      {sea && (
        <>
          <path d="M3 13 H37" stroke={kind === "blocked" ? "#ff7a70" : "#f4ecd4"} strokeWidth="2.2" strokeDasharray="4 3" strokeLinecap="round" />
          <circle cx="20" cy="13" r="7" fill={kind === "blocked" ? "#b3261e" : "#f4ecd4"} stroke={kind === "blocked" ? "#fbf3de" : "#0e1c29"} strokeWidth="1.3" />
          {kind === "blocked" ? (
            <path d="M17 10 L23 16 M23 10 L17 16" stroke="#fbf3de" strokeWidth="2" strokeLinecap="round" />
          ) : (
            <path d="M16 14.5 H24 L22.5 17 H17.5 Z M20 8.5 V13.5 M20.6 9 L23.6 13.2 H20.6 Z" fill="#0b3a5c" stroke="#0b3a5c" strokeWidth="0.6" strokeLinejoin="round" />
          )}
        </>
      )}
    </svg>
  );
}

function MapKey() {
  return (
    <div className="map-key">
      <h3>On a territory</h3>
      <ul>
        <KeyRow mark={<span className="key-token">7</span>} title="Troop token.">
          The number is the garrison; the colors are the owner. Grey tokens are neutral.
        </KeyRow>
        <KeyRow mark={<span className="key-plus">+2</span>} title="Militia">
          you are placing there this round.
        </KeyRow>
        <KeyRow mark={<Badge icon="shield" tone="green" />} title="Entrenched:">
          +25% defence and no blizzard losses this round.
        </KeyRow>
        <KeyRow mark={<Badge icon="snowflake" tone="frost" />} title="Snowed in:">
          no marches in or out this round.
        </KeyRow>
        <KeyRow mark={<Badge icon="lock" tone="frost" />} title="Long Winter:">
          frozen for the rest of the war.
        </KeyRow>
        <KeyRow mark={<span className="key-fog">Med</span>} title="Fog:">
          strength hidden. Low is 1–3 troops, Med 4–7, High 8 or more.
        </KeyRow>
        <KeyRow mark={<KeyArt kind="woods" />} title="Dense woods:">
          fir trees. Attacking columns of 6 or more lose 1 troop going in.
        </KeyRow>
        <KeyRow mark={<KeyArt kind="snow" />} title="Blizzard:">
          the ground turns white with falling snow. The owner's colour still rims it.
        </KeyRow>
      </ul>
      <h3>Landmarks</h3>
      <ul>
        <KeyRow mark={<Badge icon="star" tone="gold" />} title="Star Fort:">
          defenders fight at +35%.
        </KeyRow>
        <KeyRow mark={<Badge icon="anchor" tone="gold" />} title="Harbor Port:">
          +1 militia every round.
        </KeyRow>
        <KeyRow mark={<Badge icon="cannon" tone="gold" />} title="Command Arsenal:">
          4 orders a round instead of 3.
        </KeyRow>
      </ul>
      <h3>Crossings</h3>
      <ul>
        <KeyRow mark={<KeyArt kind="bridge" />} title="River bridge:">
          blue water with a timber bridge. Attacking across costs 15% strength.
        </KeyRow>
        <KeyRow mark={<KeyArt kind="closed" />} title="Frozen river:">
          open water, or broken ice with a red no-entry sign. No way over until a Deep Freeze.
        </KeyRow>
        <KeyRow mark={<KeyArt kind="ice" />} title="Ice crossing:">
          a glowing ice bridge, open only during a Deep Freeze.
        </KeyRow>
        <KeyRow mark={<KeyArt kind="lane" />} title="Sea lane:">
          a dashed route with a boat. Counts as a border.
        </KeyRow>
        <KeyRow mark={<KeyArt kind="blocked" />} title="Blockade:">
          a red lane with an X. Only 1–2 troops get through.
        </KeyRow>
      </ul>
      <h3>While planning</h3>
      <ul>
        <KeyRow mark={<span className="key-outline attack" />} title="Red outline:">
          a territory you can attack from the one selected.
        </KeyRow>
        <KeyRow mark={<span className="key-outline move" />} title="Green outline:">
          one of your own you can move troops to, or place militia on.
        </KeyRow>
        <KeyRow mark={<span className="key-line region" />} title="Heavy border:">
          the edge of a region. Hold a whole region for bonus militia.
        </KeyRow>
      </ul>
    </div>
  );
}

function RoundLog(props: {
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly you: PlayerId | null;
  readonly events: readonly DispatchEvent[];
  readonly round: number | null;
  readonly onWatchAgain: (() => void) | null;
}) {
  if (props.events.length === 0) {
    return <p className="quiet">Nothing has happened yet. The first round's dispatches will be listed here.</p>;
  }
  return (
    <div className="round-log">
      <div className="log-head">
        <h3>{props.round ? `Round ${props.round}` : "Last round"}</h3>
        {props.onWatchAgain && (
          <button type="button" className="btn small on-paper" onClick={props.onWatchAgain}>
            <Icon name="play" /> Watch again
          </button>
        )}
      </div>
      <ol>
        {props.events.map((event, index) => {
          const line = describeEvent(event, props.map, props.state, props.you);
          const faction = line.playerId
            ? props.state.players.find((p) => p.playerId === line.playerId)?.faction
            : undefined;
          return (
            <li key={index} className={`log-line ${line.tone}`}>
              <span className="swatch" style={{ background: faction ? FACTION_THEMES[faction].banner : "#8d8672" }} />
              <span>
                <strong>{line.title}.</strong> {line.detail}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
