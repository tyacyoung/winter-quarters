/**
 * Things to earn. A title goes under the commander's name on the daily standings; a token
 * ring is drawn around the player's own troops on the map. Both are unlocked by the record
 * on this device (medals, wins, streaks) and by the online rating, and cost nothing else.
 */
import { CAMPAIGN } from "./campaign";
import { loadDaily, type DailyState } from "./daily";
import { loadProfile, type Profile } from "./profile";

export interface Standing {
  readonly profile: Profile;
  readonly daily: DailyState;
  /** Online rating, when it is known and at least one rated game has been played. */
  readonly rating: number | null;
}

export interface Reward {
  readonly id: string;
  readonly kind: "title" | "ring";
  readonly name: string;
  /** How it is earned, for the locked state. */
  readonly how: string;
  readonly earned: (standing: Standing) => boolean;
}

export interface RingStyle {
  readonly stroke: string;
  /** Ring width and gap, in token radii. */
  readonly width: number;
  readonly dash?: string;
  /** A second, thinner ring outside the first. */
  readonly outer?: string;
}

export const RING_STYLES: Readonly<Record<string, RingStyle>> = {
  brass: { stroke: "#c9a35a", width: 0.1 },
  frost: { stroke: "#bfe6fb", width: 0.1, dash: "0.32 0.2" },
  laurel: { stroke: "#7fc08a", width: 0.12, dash: "0.5 0.16" },
  ember: { stroke: "#f08a4b", width: 0.1, outer: "#ffd9a8" },
  gold: { stroke: "#ffd76a", width: 0.14, outer: "#fff3c4" },
  star: { stroke: "#ffffff", width: 0.08, dash: "0.08 0.24", outer: "#ffd76a" },
};

const cleared = (profile: Profile) => CAMPAIGN.filter((scenario) => profile.campaign[scenario.id]).length;
const golds = (profile: Profile) => CAMPAIGN.filter((scenario) => profile.campaign[scenario.id]?.medal === 3).length;

export const REWARDS: readonly Reward[] = [
  { id: "t-recruit", kind: "title", name: "Recruit", how: "Yours from the start.", earned: () => true },
  { id: "t-lieutenant", kind: "title", name: "Lieutenant", how: "Win a battle.", earned: (s) => s.profile.won >= 1 },
  { id: "t-captain", kind: "title", name: "Captain", how: "Win two campaign battles.", earned: (s) => cleared(s.profile) >= 2 },
  { id: "t-major", kind: "title", name: "Major", how: "Win four campaign battles.", earned: (s) => cleared(s.profile) >= 4 },
  { id: "t-colonel", kind: "title", name: "Colonel", how: "Win six campaign battles.", earned: (s) => cleared(s.profile) >= 6 },
  { id: "t-general", kind: "title", name: "General", how: "Win the whole Winter War.", earned: (s) => cleared(s.profile) >= CAMPAIGN.length },
  { id: "t-early", kind: "title", name: "Early Riser", how: "Fight the daily battle three days running.", earned: (s) => s.daily.bestStreak >= 3 },
  { id: "t-guard", kind: "title", name: "Old Guard", how: "Fight the daily battle seven days running.", earned: (s) => s.daily.bestStreak >= 7 },
  { id: "t-winter", kind: "title", name: "Winter Soldier", how: "Win ten battles.", earned: (s) => s.profile.won >= 10 },
  { id: "t-giant", kind: "title", name: "Giant Killer", how: "Beat the General AI five times.", earned: (s) => s.profile.aiWins.hard >= 5 },
  { id: "t-gilded", kind: "title", name: "Gilded", how: "Earn four gold medals.", earned: (s) => golds(s.profile) >= 4 },
  { id: "t-marshal", kind: "title", name: "Marshal", how: "Earn gold in every campaign battle.", earned: (s) => golds(s.profile) >= CAMPAIGN.length },
  { id: "t-duellist", kind: "title", name: "Duellist", how: "Reach an online rating of 1100.", earned: (s) => (s.rating ?? 0) >= 1100 },

  { id: "r-none", kind: "ring", name: "Plain", how: "Yours from the start.", earned: () => true },
  { id: "r-brass", kind: "ring", name: "Brass", how: "Win five battles.", earned: (s) => s.profile.won >= 5 },
  { id: "r-frost", kind: "ring", name: "Hoarfrost", how: "Fight the daily battle three days running.", earned: (s) => s.daily.bestStreak >= 3 },
  { id: "r-laurel", kind: "ring", name: "Laurel", how: "Win the whole Winter War.", earned: (s) => cleared(s.profile) >= CAMPAIGN.length },
  { id: "r-ember", kind: "ring", name: "Ember", how: "Win five battles in a row.", earned: (s) => s.profile.bestStreak >= 5 },
  { id: "r-gold", kind: "ring", name: "Gold", how: "Earn four gold medals.", earned: (s) => golds(s.profile) >= 4 },
  { id: "r-star", kind: "ring", name: "Starlight", how: "Win ten daily battles.", earned: (s) => s.daily.won >= 10 },
];

const KEY = "frost-colours";
const RATING_KEY = "frost-rating-seen";

interface Chosen {
  readonly title: string;
  readonly ring: string;
}

function loadChosen(): Chosen {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Chosen>;
    return { title: saved.title ?? "t-recruit", ring: saved.ring ?? "r-none" };
  } catch {
    return { title: "t-recruit", ring: "r-none" };
  }
}

export function choose(reward: Reward): void {
  const next = { ...loadChosen(), [reward.kind]: reward.id };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

/** The rating last fetched on this device, so rewards can be worked out without the network. */
export function rememberRating(rating: number | null): void {
  try {
    if (rating === null) localStorage.removeItem(RATING_KEY);
    else localStorage.setItem(RATING_KEY, String(rating));
  } catch {
    /* private mode */
  }
}

export function rememberedRating(): number | null {
  try {
    const value = Number.parseInt(localStorage.getItem(RATING_KEY) ?? "", 10);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/** Where the player stands right now, from what this device remembers. */
export function currentStanding(): Standing {
  return { profile: loadProfile(), daily: loadDaily(), rating: rememberedRating() };
}

export function earnedIds(standing: Standing): Set<string> {
  return new Set(REWARDS.filter((reward) => reward.earned(standing)).map((reward) => reward.id));
}

function chosenOf(kind: Reward["kind"], standing: Standing): Reward {
  const id = loadChosen()[kind];
  const reward = REWARDS.find((item) => item.id === id && item.kind === kind);
  return reward && reward.earned(standing) ? reward : REWARDS.find((item) => item.kind === kind)!;
}

export function chosenTitle(standing: Standing): Reward {
  return chosenOf("title", standing);
}

export function chosenRing(standing: Standing): Reward {
  return chosenOf("ring", standing);
}

/** The ring to draw round the player's tokens, or null for plain ones. */
export function ringStyle(reward: Reward): RingStyle | null {
  return RING_STYLES[reward.id.slice(2)] ?? null;
}
