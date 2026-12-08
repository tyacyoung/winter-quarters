import {
  AI_DIFFICULTIES,
  CONQUEST_THRESHOLD_RATIO,
  CURATED_MAP_IDS,
  DOCTRINES,
  FACTIONS,
  doctrineText,
  LANDMARK_DOMINION_EARLIEST_ROUND,
  landmarkDominionThreshold,
  loadCuratedMap,
  type AiDifficulty,
  type CuratedMapId,
  type Faction,
} from "@winter-quarters/core-sim";
import { useEffect, useMemo, useState } from "react";
import { CAMPAIGN, MEDAL_NAMES, scenarioOptions } from "../game/campaign";
import { attemptOpen, beginDaily, dailyBattle, dailyOptions, dayLabel, dayOf, liveStreak, loadDaily } from "../game/daily";
import type { SetupOptions, TableSize } from "../game/matchSession";
import { loadProfile, rankTitle, unlockedCount } from "../game/profile";
import { installState, onInstallChange, promptInstall } from "../net/push";
import { FACTION_THEMES } from "../theme/factions";
import { TUTORIAL_HAZARD_SEED } from "./Coach";
import { FieldGuide, hasSeenTutorial, type GuideTab } from "./FieldGuide";
import { Icon, type IconName } from "./icons";
import { playerNameChoice, savePlayerName } from "../net/identity";
import { MapThumb } from "./MapThumb";
import { DailyBoard } from "./DailyBoard";
import { ProfileSheet } from "./ProfileSheet";
import { Sheet } from "./Sheet";
import { useLayout } from "./useLayout";

const MAP_BLURBS: Record<CuratedMapId, string> = {
  "the-crossing": "Two banks, three bridges and a fort on the island between. A good first map.",
  "horseshoe-bay": "The long way round by land, or a short, risky hop across the bay.",
  "three-sisters": "Three islands, the batteries between them and one rock everyone wants.",
  "iron-pass": "Two countries joined by a single mountain road. Hold it, or sail around.",
  "four-winds": "Four capes round one fort, with a key between each pair. Made for four.",
  "great-lake": "A ring of country round an inland sea, cut in three by its rivers. Seats six.",
  "five-fingers": "Five peninsulas off one palm, with a rock between each pair of fingertips. Seats five.",
  "the-wheel": "One round country cut in quarters by rivers. Cross at the fort in the hub or along the rim.",
  "the-skerries": "Six home islands, a ring of rocks and one keep. Everything goes by boat. Seats six.",
  "the-causeway": "Two long islands facing each other over a strait, with three stepping stones between.",
  "the-trident": "Three broad headlands off one fort, and an islet in every bay. Made for three.",
};

const SKILLS: Record<AiDifficulty, { readonly title: string; readonly blurb: string }> = {
  easy: { title: "Recruit", blurb: "Takes what is in front of it and never sees you coming." },
  normal: { title: "Captain", blurb: "Plans each round properly, but expects you to sit still." },
  hard: { title: "General", blurb: "Weighs what you are likely to do before it moves. Hard to beat." },
};

type PlayMode = "campaign" | "solo" | "pass_and_play" | "friends" | "quick";

const MODES: readonly { readonly id: PlayMode; readonly title: string; readonly blurb: string; readonly icon: IconName }[] = [
  { id: "campaign", title: "Campaign", blurb: "The Winter War: eight battles, each harder, with medals to earn.", icon: "medal" },
  { id: "solo", title: "Skirmish", blurb: "You against AI commanders, on any map, at any skill.", icon: "soldier" },
  { id: "pass_and_play", title: "Pass & Play", blurb: "One device passed around the table. Orders stay secret.", icon: "share" },
  { id: "friends", title: "Friends online", blurb: "Everyone on their own device. Whoever is here plays together. No clock.", icon: "signal" },
  { id: "quick", title: "Quick match", blurb: "A live 4-commander table with 35-second turns.", icon: "clock" },
];

interface HomeScreenProps {
  readonly onStart: (options: SetupOptions) => void;
  readonly onQuickPlay: (mapId: CuratedMapId) => void;
  readonly onCreateRoom: (options: { mapId: CuratedMapId; playerCount: number; wildernessFog: boolean; cards: boolean }) => void;
  readonly onJoinRoom: (code: string) => void;
  /** Sit down at the one shared table. The map and rules apply if this player starts the war. */
  readonly onJoinOpen: (options: { mapId: CuratedMapId; wildernessFog: boolean; cards: boolean }) => void;
  readonly notice?: string | null;
  /** A room code that arrived in an invite link. */
  readonly inviteCode?: string;
}

interface Saved {
  readonly mode: PlayMode;
  readonly mapId: CuratedMapId;
  readonly seats: number;
  readonly humans: number;
  readonly faction: Faction;
  readonly fog: boolean;
  /** Play with cards. On unless switched off. */
  readonly cards?: boolean;
  readonly skill: AiDifficulty;
  /** The campaign battle last looked at. */
  readonly scenario?: string;
  /** Saves from before fog became the default carry no version and start with fog on. */
  readonly fogVersion?: number;
}

const SAVE_KEY = "wq-setup";
const DEFAULTS: Saved = {
  mode: "campaign",
  mapId: "the-crossing",
  seats: 3,
  humans: 2,
  faction: "continental_navy",
  fog: true,
  skill: "normal",
  fogVersion: 2,
};

function loadSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) ?? "null") as Partial<Saved> | null;
    if (!raw || typeof raw !== "object") return DEFAULTS;
    return {
      mode: MODES.some((m) => m.id === raw.mode) ? (raw.mode as PlayMode) : DEFAULTS.mode,
      mapId: (CURATED_MAP_IDS as readonly string[]).includes(raw.mapId ?? "") ? (raw.mapId as CuratedMapId) : DEFAULTS.mapId,
      seats: typeof raw.seats === "number" ? raw.seats : DEFAULTS.seats,
      humans: typeof raw.humans === "number" ? raw.humans : DEFAULTS.humans,
      faction: (FACTIONS as readonly string[]).includes(raw.faction ?? "") ? (raw.faction as Faction) : DEFAULTS.faction,
      fog: raw.fogVersion === 2 ? raw.fog !== false : true,
      skill: (AI_DIFFICULTIES as readonly string[]).includes(raw.skill ?? "") ? (raw.skill as AiDifficulty) : DEFAULTS.skill,
      fogVersion: 2,
    };
  } catch {
    return DEFAULTS;
  }
}

function save(value: Saved): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(value));
  } catch {
    /* private mode: choices just aren't remembered */
  }
}

function tableSizes(mapId: CuratedMapId): number[] {
  return loadCuratedMap(mapId)
    .spawnLayouts.map((layout) => layout.playerCount)
    .filter((n) => n >= 2 && n <= 6)
    .sort((a, b) => a - b);
}

/** The largest table the map offers that is no bigger than `wanted` (or its smallest). */
function fitSeats(sizes: readonly number[], wanted: number): number {
  const fitting = sizes.filter((n) => n <= wanted);
  return fitting[fitting.length - 1] ?? sizes[0] ?? 2;
}

export function HomeScreen(props: HomeScreenProps) {
  const layout = useLayout();
  const [choice, setChoice] = useState<Saved>(loadSaved);
  const [guide, setGuide] = useState<GuideTab | null>(null);
  const [name, setName] = useState(playerNameChoice);
  const [profileOpen, setProfileOpen] = useState(false);
  const [install, setInstall] = useState(installState);
  const [installHelp, setInstallHelp] = useState(false);
  useEffect(() => onInstallChange(() => setInstall(installState())), []);
  const [profile] = useState(loadProfile);
  const open = unlockedCount(profile);
  const scenarioIndex = Math.min(
    open - 1,
    Math.max(0, choice.scenario ? CAMPAIGN.findIndex((s) => s.id === choice.scenario) : open - 1),
  );
  const scenario = CAMPAIGN[scenarioIndex]!;
  const earned = profile.campaign[scenario.id];

  const maps = useMemo(() => CURATED_MAP_IDS.map((id) => ({ id, map: loadCuratedMap(id), sizes: tableSizes(id) })), []);
  const current = maps.find((entry) => entry.id === choice.mapId) ?? maps[0]!;
  const sizes = current.sizes;
  const mode = choice.mode;

  const seats = mode === "quick" ? 4 : fitSeats(sizes, choice.seats);
  const humans = mode === "pass_and_play" ? Math.max(2, Math.min(choice.humans, seats)) : 1;
  const quickReady = sizes.includes(4);
  const aiSeats = mode === "solo" || mode === "pass_and_play" ? seats - humans : 0;

  const update = (patch: Partial<Saved>) => {
    const next = { ...choice, ...patch };
    setChoice(next);
    save(next);
  };

  const goal =
    seats >= 4
      ? `Landmark Dominion: hold ${landmarkDominionThreshold(current.map)} landmarks at the end of a round (round ${LANDMARK_DOMINION_EARLIEST_ROUND} or later).`
      : `Conquest: hold ${Math.ceil(current.map.territories.length * CONQUEST_THRESHOLD_RATIO)} of ${current.map.territories.length} territories.`;

  const start = () => {
    if (mode === "campaign") {
      props.onStart(scenarioOptions(scenario, choice.faction));
      return;
    }
    if (mode === "quick") {
      if (quickReady) props.onQuickPlay(current.id);
      return;
    }
    if (mode === "friends") {
      props.onJoinOpen({ mapId: current.id, wildernessFog: choice.fog, cards: choice.cards !== false });
      return;
    }
    props.onStart({
      mode,
      mapId: current.id,
      playerCount: seats as TableSize,
      humanCount: humans,
      humanFaction: choice.faction,
      wildernessFog: choice.fog,
      cards: choice.cards !== false,
      aiDifficulty: choice.skill,
    });
  };

  const [newcomer] = useState(() => !hasSeenTutorial());

  const [today] = useState(() => dayOf());
  const [dailyState] = useState(loadDaily);
  const [boardOpen, setBoardOpen] = useState(false);
  const battle = useMemo(() => dailyBattle(today), [today]);
  const dailyMap = maps.find((entry) => entry.id === battle.mapId)!.map;
  const dailyOpen = attemptOpen(dailyState, today);
  const dailyDone = dailyState.lastDay === today ? dailyState.lastResult : null;
  const streak = liveStreak(dailyState, today);
  const startDaily = () => props.onStart(dailyOptions(battle, beginDaily(today)));
  const startTutorial = () =>
    props.onStart({
      mode: "solo",
      mapId: "the-crossing",
      playerCount: 2,
      humanCount: 1,
      humanFaction: choice.faction,
      wildernessFog: false,
      aiDifficulty: "easy",
      hazardSeed: TUTORIAL_HAZARD_SEED,
      tutorial: true,
    });

  const startLabel =
    mode === "campaign"
      ? "Start the battle"
      : mode === "quick"
        ? "Find a table"
        : mode === "friends"
          ? "Join the table"
          : "Start the match";
  const summary =
    mode === "campaign"
      ? `Battle ${scenarioIndex + 1} of ${CAMPAIGN.length} · ${scenario.title}`
      : mode === "quick"
      ? `${current.map.name} · 4 commanders · live`
      : mode === "friends"
      ? `${current.map.name} · everyone at the table`
      : `${current.map.name} · ${seats} commanders${mode === "pass_and_play" ? ` (${humans} people${seats > humans ? `, ${seats - humans} AI` : ""})` : mode === "solo" ? ` (you + ${seats - 1} ${SKILLS[choice.skill].title} AI)` : ""}`;

  return (
    <div className="home">
      <div className="home-inner">
        <header className="home-head">
          <div>
            <p className="brand">Secret orders · no dice · one long winter</p>
            <h1>Frost</h1>
          </div>
          <div className="home-head-actions">
            {install !== "none" && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  if (install === "prompt") void promptInstall();
                  else setInstallHelp((shown) => !shown);
                }}
              >
                <Icon name="download" /> Install
              </button>
            )}
            <button type="button" className="btn ghost" onClick={() => setProfileOpen(true)}>
              <Icon name="medal" /> {rankTitle(profile)}
            </button>
            {!newcomer && (
              <button type="button" className="btn ghost" onClick={startTutorial}>
                <Icon name="flag" /> Tutorial
              </button>
            )}
            <button type="button" className="btn ghost" onClick={() => setGuide("rules")}>
              <Icon name="help" /> How to play
            </button>
          </div>
        </header>

        {installHelp && (
          <p className="banner info" role="status">
            To put Frost on your Home Screen: tap the Share button in Safari, then <strong>Add to Home Screen</strong>. It
            opens full screen, and notifications for your tables work from there.
          </p>
        )}

        {props.notice && (
          <p className="banner error" role="alert">
            {props.notice}
          </p>
        )}

        {newcomer && !props.inviteCode && (
          <section className="invite paper">
            <div>
              <p className="kicker">New to Frost?</p>
              <p>
                Learn by playing. A guided first battle against an easy rival, about <strong>three minutes</strong>.
              </p>
            </div>
            <button type="button" className="btn primary" onClick={startTutorial}>
              <Icon name="play" /> Play the tutorial
            </button>
          </section>
        )}

        {!newcomer && !props.inviteCode && (
          <section className="invite paper daily-card">
            <span className="map-thumb-wrap">
              <MapThumb map={dailyMap} />
            </span>
            <div className="daily-card-text">
              <p className="kicker">
                Daily battle · {dayLabel(today)}
                {streak > 0 && (
                  <span className="streak-chip">
                    <Icon name="snowflake" /> {streak} {streak === 1 ? "day" : "days"} running
                  </span>
                )}
              </p>
              <p>
                <strong>{dailyMap.name}</strong> against {battle.commanders - 1} {SKILLS[battle.skill].title}{" "}
                {battle.commanders === 2 ? "rival" : "rivals"}
                {battle.fog ? ", in fog" : ""}. Today everyone commands the{" "}
                <strong>{FACTION_THEMES[battle.faction].label}</strong> ({DOCTRINES[battle.faction].name}).
              </p>
              <p className="daily-card-note">
                {dailyDone
                  ? `Your result: ${dailyDone.won ? `won in ${dailyDone.rounds} ${dailyDone.rounds === 1 ? "round" : "rounds"}` : `lost in round ${dailyDone.rounds}`}. A new battle arrives at midnight UTC.`
                  : dailyOpen
                    ? "Same map, same weather, same rivals for everybody. Your first attempt is the one that counts."
                    : "Today's attempt was left unfinished, so it is spent. You can still play for practice."}
              </p>
            </div>
            <div className="daily-card-actions">
              <button type="button" className={dailyOpen ? "btn primary" : "btn paper-btn"} onClick={startDaily}>
                <Icon name="play" /> {dailyOpen ? "Fight today's battle" : "Practise it again"}
              </button>
              <button type="button" className="btn paper-btn" onClick={() => setBoardOpen(true)}>
                <Icon name="chart" /> Standings
              </button>
            </div>
          </section>
        )}

        {props.inviteCode && (
          <section className="invite paper">
            <div>
              <p className="kicker">You're invited</p>
              <p>
                A friend is holding a seat for you in room <strong className="code">{props.inviteCode}</strong>.
              </p>
            </div>
            <button type="button" className="btn primary" onClick={() => props.onJoinRoom(props.inviteCode!)}>
              Join the table
            </button>
          </section>
        )}

        <div className="home-grid">
          <div className="home-col">
            <section className="panel">
              <h2>
                <span className="step-no">1</span> How do you want to play?
              </h2>
              <div className="mode-grid" role="radiogroup" aria-label="Game mode">
                {MODES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={mode === item.id}
                    className={mode === item.id ? "mode-card on" : "mode-card"}
                    onClick={() => update({ mode: item.id })}
                  >
                    <span className="mode-icon">
                      <Icon name={item.icon} />
                    </span>
                    <span className="mode-text">
                      <strong>{item.title}</strong>
                      <span>{item.blurb}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {mode === "campaign" && (
              <section className="panel briefing">
                <h2>
                  <span className="step-no">3</span> Your orders
                </h2>
                <div className="briefing-head">
                  <span className="map-thumb-wrap">
                    <MapThumb map={maps.find((entry) => entry.id === scenario.mapId)!.map} />
                  </span>
                  <div>
                    <p className="kicker">
                      Battle {scenarioIndex + 1} · {maps.find((entry) => entry.id === scenario.mapId)!.map.name}
                    </p>
                    <h3>{scenario.title}</h3>
                    <p className="briefing-facts">
                      {scenario.commanders - 1} {SKILLS[scenario.skill].title} {scenario.commanders === 2 ? "rival" : "rivals"}
                      {scenario.fog ? " · Wilderness Fog" : ""}
                      {scenario.rivalHeadStart ? ` · rivals start ${scenario.rivalHeadStart} stronger` : ""}
                    </p>
                  </div>
                </div>
                <p className="briefing-text">{scenario.briefing}</p>
                <ul className="medal-targets">
                  <li className={earned && earned.medal >= 3 ? "medal-row gold got" : "medal-row gold"}>
                    <Icon name="medal" /> <strong>Gold</strong> Win by round {scenario.gold}
                  </li>
                  <li className={earned && earned.medal >= 2 ? "medal-row silver got" : "medal-row silver"}>
                    <Icon name="medal" /> <strong>Silver</strong> Win by round {scenario.silver}
                  </li>
                  <li className={earned ? "medal-row bronze got" : "medal-row bronze"}>
                    <Icon name="medal" /> <strong>Bronze</strong> Win the war
                  </li>
                </ul>
                {earned && (
                  <p className="panel-note">
                    Your best: {MEDAL_NAMES[earned.medal]}, won in {earned.bestRounds} {earned.bestRounds === 1 ? "round" : "rounds"}.
                  </p>
                )}
                <div className="field">
                  <span className="field-label">Your army</span>
                  <div className="faction-row" role="radiogroup" aria-label="Army">
                    {FACTIONS.map((faction) => (
                      <button
                        key={faction}
                        type="button"
                        role="radio"
                        aria-checked={choice.faction === faction}
                        aria-label={FACTION_THEMES[faction].label}
                        title={FACTION_THEMES[faction].label}
                        className={choice.faction === faction ? "faction-dot on" : "faction-dot"}
                        style={{ ["--c" as string]: FACTION_THEMES[faction].banner }}
                        onClick={() => update({ faction })}
                      />
                    ))}
                    <span className="field-note">
                      <strong>{FACTION_THEMES[choice.faction].label}: {DOCTRINES[choice.faction].name}.</strong>{" "}
                      {doctrineText(choice.faction)}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {mode !== "campaign" && (
            <section className="panel">
              <h2>
                <span className="step-no">3</span> Set the table
              </h2>
              {mode === "quick" ? (
                <p className="panel-note">
                  The match starts as soon as 4 commanders are waiting on <strong>{current.map.name}</strong>. Each round
                  you have 35 seconds to give orders. Playing with people you know? Use <em>Friends online</em> instead.
                  {!quickReady && " This map has no 4-commander table: pick another."}
                </p>
              ) : (
                <>
                  {mode === "friends" && (
                    <label className="field name-field">
                      <span className="field-label">Your name</span>
                      <input
                        value={name}
                        maxLength={16}
                        autoComplete="nickname"
                        autoCapitalize="words"
                        spellCheck={false}
                        placeholder="What the table calls you"
                        aria-label="Your name"
                        onChange={(event) => setName(savePlayerName(event.target.value))}
                      />
                    </label>
                  )}
                  {mode === "friends" ? (
                    <p className="panel-note">
                      <Icon name="signal" /> Everyone who joins lands at the same table. Whoever starts the war picks the
                      map, and the war is dealt to everyone there.
                    </p>
                  ) : (
                  <div className="field">
                    <span className="field-label">Commanders</span>
                    <div className="seg" role="radiogroup" aria-label="Number of commanders">
                      {sizes.map((n) => (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={seats === n}
                          className={seats === n ? "seg-btn on" : "seg-btn"}
                          onClick={() => update({ seats: n })}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                  )}

                  {mode === "pass_and_play" && (
                    <div className="field">
                      <span className="field-label">People playing</span>
                      <div className="seg" role="radiogroup" aria-label="Number of people">
                        {Array.from({ length: seats - 1 }, (_, i) => i + 2).map((n) => (
                          <button
                            key={n}
                            type="button"
                            role="radio"
                            aria-checked={humans === n}
                            className={humans === n ? "seg-btn on" : "seg-btn"}
                            onClick={() => update({ humans: n })}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                      <span className="field-note">
                        {seats > humans ? `${seats - humans} AI ${seats - humans === 1 ? "fills" : "fill"} the rest.` : "No AI."}
                      </span>
                    </div>
                  )}

                  {aiSeats > 0 && (
                    <div className="field">
                      <span className="field-label">AI skill</span>
                      <div className="seg" role="radiogroup" aria-label="AI skill">
                        {AI_DIFFICULTIES.map((level) => (
                          <button
                            key={level}
                            type="button"
                            role="radio"
                            aria-checked={choice.skill === level}
                            className={choice.skill === level ? "seg-btn on" : "seg-btn"}
                            onClick={() => update({ skill: level })}
                          >
                            {SKILLS[level].title}
                          </button>
                        ))}
                      </div>
                      <span className="field-note">{SKILLS[choice.skill].blurb}</span>
                    </div>
                  )}

                  {mode !== "friends" && (
                    <div className="field">
                      <span className="field-label">{mode === "solo" ? "Your army" : "First player's army"}</span>
                      <div className="faction-row" role="radiogroup" aria-label="Army">
                        {FACTIONS.map((faction) => (
                          <button
                            key={faction}
                            type="button"
                            role="radio"
                            aria-checked={choice.faction === faction}
                            aria-label={FACTION_THEMES[faction].label}
                            title={FACTION_THEMES[faction].label}
                            className={choice.faction === faction ? "faction-dot on" : "faction-dot"}
                            style={{ ["--c" as string]: FACTION_THEMES[faction].banner }}
                            onClick={() => update({ faction })}
                          />
                        ))}
                        <span className="field-note">
                      <strong>{FACTION_THEMES[choice.faction].label}: {DOCTRINES[choice.faction].name}.</strong>{" "}
                      {doctrineText(choice.faction)}
                    </span>
                      </div>
                    </div>
                  )}

                  <label className="toggle">
                    <input type="checkbox" checked={choice.fog} onChange={(event) => update({ fog: event.target.checked })} />
                    <span>
                      <strong>Wilderness Fog</strong>
                      <small>
                        {mode === "pass_and_play"
                          ? "Rival strength beyond your borders shows only as Low, Med or High. The shared replay still shows every count."
                          : "Rival strength beyond your borders shows only as Low, Med or High."}
                      </small>
                    </span>
                  </label>

                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={choice.cards !== false}
                      onChange={(event) => update({ cards: event.target.checked })}
                    />
                    <span>
                      <strong>Cards</strong>
                      <small>
                        One-shot advantages such as Sappers, Ambush and Levy. Everyone can see who holds what; nobody
                        sees a card played until the orders are opened.
                      </small>
                    </span>
                  </label>

                  <p className="panel-note">
                    <Icon name="crown" /> {goal} The war ends by round 16 at the latest.
                  </p>
                </>
              )}
            </section>
            )}

{/* Room codes are gone: everyone shares one table. */}
          </div>

          {mode === "campaign" && (
            <section className="panel map-panel">
              <h2>
                <span className="step-no">2</span> The Winter War
              </h2>
              <ol className="scenario-list" role="radiogroup" aria-label="Campaign battle">
                {CAMPAIGN.map((item, index) => {
                  const locked = index >= open;
                  const result = profile.campaign[item.id];
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={index === scenarioIndex}
                        disabled={locked}
                        className={index === scenarioIndex ? "scenario-card on" : "scenario-card"}
                        onClick={() => update({ scenario: item.id })}
                      >
                        <span className="scenario-no">{locked ? <Icon name="lock" /> : index + 1}</span>
                        <span className="scenario-text">
                          <strong>{item.title}</strong>
                          <span>{locked ? "Win the battle before it to open this one." : item.tagline}</span>
                        </span>
                        {result && (
                          <span
                            className={`scenario-medal ${["", "bronze", "silver", "gold"][result.medal]}`}
                            title={`${MEDAL_NAMES[result.medal]} medal`}
                          >
                            <Icon name="medal" title={`${MEDAL_NAMES[result.medal]} medal`} />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {mode !== "campaign" && (
          <section className="panel map-panel">
            <h2>
              <span className="step-no">2</span> Choose a battlefield
            </h2>
            <div className="map-grid" role="radiogroup" aria-label="Map">
              {maps.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="radio"
                  aria-checked={current.id === entry.id}
                  className={current.id === entry.id ? "map-card on" : "map-card"}
                  onClick={() => update({ mapId: entry.id })}
                >
                  <span className="map-thumb-wrap">
                    <MapThumb map={entry.map} />
                  </span>
                  <span className="map-card-text">
                    <strong>{entry.map.name}</strong>
                    <span>{MAP_BLURBS[entry.id]}</span>
                    <small>
                      {entry.map.territories.length} territories · {entry.sizes.join(", ")} commanders
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </section>
          )}
        </div>
      </div>

      <div className="home-start">
        <div className="home-start-inner">
          <p className="start-summary">
            <strong>{MODES.find((m) => m.id === mode)?.title}</strong>
            <span>{summary}</span>
          </p>
          <button type="button" className="btn primary big" disabled={mode === "quick" && !quickReady} onClick={start}>
            <Icon name="play" /> {startLabel}
          </button>
        </div>
      </div>

      <Sheet open={boardOpen} title={`Daily battle · ${dayLabel(today)}`} onClose={() => setBoardOpen(false)}>
        <div className="profile">{boardOpen && <DailyBoard day={today} />}</div>
      </Sheet>
      <ProfileSheet open={profileOpen} onClose={() => setProfileOpen(false)} profile={profile} />
      <FieldGuide tab={guide} onTab={setGuide} onClose={() => setGuide(null)} showKeyboard={layout === "wide"} />
    </div>
  );
}
