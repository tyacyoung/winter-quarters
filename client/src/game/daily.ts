/**
 * The daily battle: one table a day, the same for everybody. The map, the rivals, the
 * weather and the army you are handed all come from the date, so two players comparing
 * notes fought the same war. The first attempt of the day is the one that counts; anything
 * after that is practice.
 *
 * What this device remembers (the attempt, the result, the streak and the commander's name)
 * lives in localStorage. The standings live on the server, which is told the result by the
 * page and takes it on trust.
 */
import {
  FACTIONS,
  HAZARD_SEED_MAX,
  hashString,
  loadCuratedMap,
  mixSeeds,
  CURATED_MAP_IDS,
  type AiDifficulty,
  type CuratedMapId,
  type Faction,
} from "@winter-quarters/core-sim";
import { gameServerHttp, playerKey } from "../net/identity";
import type { SetupOptions, TableSize } from "./matchSession";

const KEY = "frost-daily";
const NAME_KEY = "frost-name";
const DAY_MS = 86_400_000;

/** The UTC date, as the server names its boards. */
export function dayOf(time: number = Date.now()): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function dayLabel(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  return date.toLocaleDateString(undefined, { month: "long", day: "numeric", timeZone: "UTC" });
}

export interface DailyBattle {
  readonly day: string;
  readonly mapId: CuratedMapId;
  readonly commanders: TableSize;
  readonly skill: AiDifficulty;
  readonly fog: boolean;
  readonly faction: Faction;
  readonly hazardSeed: number;
}

/** Captain most days, General about two days in seven. */
const SKILL_WHEEL: readonly AiDifficulty[] = ["normal", "normal", "hard", "normal", "normal", "hard", "normal"];

export function dailyBattle(day: string): DailyBattle {
  const seed = hashString(`frost-daily:${day}`);
  const pick = (salt: number, count: number) => mixSeeds(seed, salt) % count;
  const mapId = CURATED_MAP_IDS[pick(1, CURATED_MAP_IDS.length)]!;
  const sizes = loadCuratedMap(mapId)
    .spawnLayouts.map((layout) => layout.playerCount)
    .filter((count) => count >= 2 && count <= 4);
  return {
    day,
    mapId,
    commanders: (sizes[pick(2, sizes.length)] ?? 2) as TableSize,
    skill: SKILL_WHEEL[pick(3, SKILL_WHEEL.length)]!,
    fog: pick(4, 3) !== 0,
    faction: FACTIONS[pick(5, FACTIONS.length)]!,
    hazardSeed: mixSeeds(seed, 6) % (HAZARD_SEED_MAX + 1),
  };
}

export function dailyOptions(battle: DailyBattle, counts: boolean): SetupOptions {
  return {
    mode: "solo",
    mapId: battle.mapId,
    playerCount: battle.commanders,
    humanCount: 1,
    humanFaction: battle.faction,
    wildernessFog: battle.fog,
    aiDifficulty: battle.skill,
    hazardSeed: battle.hazardSeed,
    daily: battle.day,
    dailyCounts: counts,
  };
}

export interface DailyOutcome {
  readonly won: boolean;
  readonly rounds: number;
  /** Territories held when the war ended. */
  readonly land: number;
}

export interface DailyState {
  /** The last day an attempt was begun: that day's attempt is spent, finished or not. */
  readonly attempted: string | null;
  /** The last day a counted battle was fought to the end, and how it went. */
  readonly lastDay: string | null;
  readonly lastResult: DailyOutcome | null;
  /** Days in a row with a counted battle fought to the end. */
  readonly streak: number;
  readonly bestStreak: number;
  readonly fought: number;
  readonly won: number;
}

const EMPTY: DailyState = { attempted: null, lastDay: null, lastResult: null, streak: 0, bestStreak: 0, fought: 0, won: 0 };

export function loadDaily(): DailyState {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<DailyState>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

function saveDaily(state: DailyState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode: every attempt is practice */
  }
}

/** The streak as it stands on `day`: it lapses once a whole day goes by without a battle. */
export function liveStreak(state: DailyState, day: string = dayOf()): number {
  if (!state.lastDay) return 0;
  const yesterday = dayOf(Date.parse(`${day}T12:00:00Z`) - DAY_MS);
  return state.lastDay === day || state.lastDay === yesterday ? state.streak : 0;
}

/** Whether a battle started now would be the one that counts. */
export function attemptOpen(state: DailyState, day: string): boolean {
  return state.attempted !== day;
}

/** Spend the day's attempt. Returns whether this battle is the counted one. */
export function beginDaily(day: string): boolean {
  const state = loadDaily();
  if (!attemptOpen(state, day)) return false;
  saveDaily({ ...state, attempted: day });
  return true;
}

/** Enter the counted battle's result in the local record. */
export function finishDaily(day: string, outcome: DailyOutcome): DailyState {
  const state = loadDaily();
  if (state.lastDay === day) return state;
  const streak = liveStreak(state, day) + 1;
  const next: DailyState = {
    ...state,
    attempted: day,
    lastDay: day,
    lastResult: outcome,
    streak,
    bestStreak: Math.max(state.bestStreak, streak),
    fought: state.fought + 1,
    won: state.won + (outcome.won ? 1 : 0),
  };
  saveDaily(next);
  return next;
}

/** The name shown on the standings. Empty until the player chooses one. */
export function commanderName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function cleanName(value: string): string {
  return value.replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").slice(0, 16);
}

export function setCommanderName(value: string): void {
  try {
    localStorage.setItem(NAME_KEY, cleanName(value).trim());
  } catch {
    /* private mode */
  }
}

export interface DailyStanding extends DailyOutcome {
  readonly place: number;
  readonly name: string;
  readonly title: string;
  readonly you: boolean;
}

export interface DailyStandings {
  readonly day: string;
  readonly kept: boolean;
  readonly players: number;
  readonly standings: readonly DailyStanding[];
}

/** Read the day's standings, entering a result on the way if one is given. */
export async function fetchStandings(
  day: string,
  entry?: DailyOutcome & { readonly title: string },
): Promise<DailyStandings | null> {
  try {
    const res = await fetch(`${gameServerHttp()}/daily`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        day,
        key: playerKey() ?? undefined,
        result: entry ? { ...entry, name: commanderName() || "Commander" } : undefined,
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<DailyStandings>;
    if (!Array.isArray(body.standings)) return null;
    return { day, kept: body.kept === true, players: body.players ?? body.standings.length, standings: body.standings };
  } catch {
    return null;
  }
}
