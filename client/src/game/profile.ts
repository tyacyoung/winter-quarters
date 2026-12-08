/**
 * The player's record on this device: battles fought, campaign medals and recent matches.
 * It lives in localStorage; the online rating is the one thing the server keeps.
 */

import type { AiDifficulty } from "@winter-quarters/core-sim";
import { CAMPAIGN, type Medal } from "./campaign";

const KEY = "frost-profile";
const HISTORY = 30;

export type MatchKind = "solo" | "campaign" | "online";

export interface MatchRecord {
  /** Milliseconds since the epoch. */
  readonly at: number;
  readonly kind: MatchKind;
  readonly mapId: string;
  readonly commanders: number;
  readonly won: boolean;
  readonly rounds: number;
  /** "Captain AI", a scenario title, "Friends table"... */
  readonly detail: string;
  /** Online rated games: the rating after the game and how far it moved. */
  readonly rating?: number;
  readonly ratingChange?: number;
}

export interface CampaignResult {
  readonly medal: Medal;
  readonly bestRounds: number;
}

export interface Profile {
  readonly played: number;
  readonly won: number;
  readonly streak: number;
  readonly bestStreak: number;
  /** Wins against each AI level in free solo games. */
  readonly aiWins: Readonly<Record<AiDifficulty, number>>;
  readonly online: { readonly played: number; readonly won: number };
  readonly campaign: Readonly<Record<string, CampaignResult>>;
  readonly history: readonly MatchRecord[];
}

const EMPTY: Profile = {
  played: 0,
  won: 0,
  streak: 0,
  bestStreak: 0,
  aiWins: { easy: 0, normal: 0, hard: 0 },
  online: { played: 0, won: 0 },
  campaign: {},
  history: [],
};

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const saved = JSON.parse(raw) as Partial<Profile>;
    return {
      ...EMPTY,
      ...saved,
      aiWins: { ...EMPTY.aiWins, ...saved.aiWins },
      online: { ...EMPTY.online, ...saved.online },
      campaign: { ...saved.campaign },
      history: Array.isArray(saved.history) ? saved.history : [],
    };
  } catch {
    return EMPTY;
  }
}

function saveProfile(profile: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    /* private mode: the record just isn't kept */
  }
}

export interface MatchOutcome extends Omit<MatchRecord, "at"> {
  readonly aiLevel?: AiDifficulty;
  /** Campaign battles: which one, and the medal this result earned (0 for a loss). */
  readonly scenarioId?: string;
  readonly medal?: Medal;
}

/** Add a finished match to the record and return the updated profile. */
export function recordMatch(outcome: MatchOutcome): Profile {
  const before = loadProfile();
  const streak = outcome.won ? before.streak + 1 : 0;
  const { aiLevel, scenarioId, medal, ...record } = outcome;

  let campaign = before.campaign;
  if (scenarioId && outcome.won) {
    const old = before.campaign[scenarioId];
    campaign = {
      ...before.campaign,
      [scenarioId]: {
        medal: Math.max(old?.medal ?? 0, medal ?? 1) as Medal,
        bestRounds: Math.min(old?.bestRounds ?? Number.POSITIVE_INFINITY, outcome.rounds),
      },
    };
  }

  const next: Profile = {
    played: before.played + 1,
    won: before.won + (outcome.won ? 1 : 0),
    streak,
    bestStreak: Math.max(before.bestStreak, streak),
    aiWins:
      outcome.kind === "solo" && outcome.won && aiLevel
        ? { ...before.aiWins, [aiLevel]: before.aiWins[aiLevel] + 1 }
        : before.aiWins,
    online:
      outcome.kind === "online"
        ? { played: before.online.played + 1, won: before.online.won + (outcome.won ? 1 : 0) }
        : before.online,
    campaign,
    history: [{ ...record, at: Date.now() }, ...before.history].slice(0, HISTORY),
  };
  saveProfile(next);
  return next;
}

/** How many campaign battles are open: every one that is won, plus the next. */
export function unlockedCount(profile: Profile): number {
  let open = 1;
  for (const scenario of CAMPAIGN) {
    if (profile.campaign[scenario.id]) open += 1;
    else break;
  }
  return Math.min(open, CAMPAIGN.length);
}

export function medalCounts(profile: Profile): { gold: number; silver: number; bronze: number } {
  const medals = CAMPAIGN.map((scenario) => profile.campaign[scenario.id]?.medal ?? 0);
  return {
    gold: medals.filter((m) => m === 3).length,
    silver: medals.filter((m) => m === 2).length,
    bronze: medals.filter((m) => m === 1).length,
  };
}

/** A rank earned by playing, shown on the profile. */
export function rankTitle(profile: Profile): string {
  const cleared = CAMPAIGN.filter((scenario) => profile.campaign[scenario.id]).length;
  if (cleared >= CAMPAIGN.length) return "General";
  if (cleared >= 6 || profile.aiWins.hard >= 3) return "Colonel";
  if (cleared >= 4 || profile.aiWins.hard >= 1) return "Major";
  if (cleared >= 2 || profile.aiWins.normal >= 1) return "Captain";
  if (profile.won >= 1) return "Lieutenant";
  return "Recruit";
}
