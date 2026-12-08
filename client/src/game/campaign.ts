import type { AiDifficulty, CuratedMapId, Faction } from "@winter-quarters/core-sim";
import type { SetupOptions, TableSize } from "./matchSession";

/** 0 none, 1 bronze, 2 silver, 3 gold. */
export type Medal = 0 | 1 | 2 | 3;
export const MEDAL_NAMES = ["No medal", "Bronze", "Silver", "Gold"] as const;

export interface Scenario {
  readonly id: string;
  readonly title: string;
  /** One line under the title in the list. */
  readonly tagline: string;
  /** The dispatch read before the battle. */
  readonly briefing: string;
  readonly mapId: CuratedMapId;
  readonly commanders: TableSize;
  readonly skill: AiDifficulty;
  readonly fog: boolean;
  /** Extra troops on every rival starting territory. */
  readonly rivalHeadStart?: number;
  /** Win in this many rounds or fewer for gold, and for silver. Any win earns bronze. */
  readonly gold: number;
  readonly silver: number;
}

/**
 * The Winter War: eight battles, each a little harder than the last. The round targets come
 * from simulated games, where a strong player beats each table inside the gold target about
 * one game in four and inside the silver target about two in three.
 */
export const CAMPAIGN: readonly Scenario[] = [
  {
    id: "first-snow",
    title: "First Snow",
    tagline: "One green rival across the river.",
    briefing:
      "The river is still open and the enemy has only just made camp. Take the fords before the snow closes them, and push until two thirds of the valley is yours.",
    mapId: "the-crossing",
    commanders: 2,
    skill: "easy",
    fog: false,
    gold: 4,
    silver: 6,
  },
  {
    id: "the-horseshoe",
    title: "The Horseshoe",
    tagline: "A bay between you, and fog on the far shore.",
    briefing:
      "Scouts report campfires around the bay but cannot count them. Beyond your own borders you will see only whether a garrison is light or heavy. The sea lanes are the short way round; the coast road is the safe one.",
    mapId: "horseshoe-bay",
    commanders: 2,
    skill: "easy",
    fog: true,
    gold: 7,
    silver: 9,
  },
  {
    id: "iron-pass",
    title: "Iron Pass",
    tagline: "A captain who thinks before marching.",
    briefing:
      "The pass is narrow and the commander holding the far end is no recruit, and plays each round out before committing. Expect whatever you threaten to be reinforced. Threaten two places at once.",
    mapId: "iron-pass",
    commanders: 2,
    skill: "normal",
    fog: false,
    gold: 8,
    silver: 11,
  },
  {
    id: "three-sisters",
    title: "Three Sisters",
    tagline: "Two rivals, and neither is your friend.",
    briefing:
      "Three armies winter among the Three Sisters. Whoever fights first bleeds for the benefit of the third. Let them meet each other, then take what the survivor cannot hold.",
    mapId: "three-sisters",
    commanders: 3,
    skill: "easy",
    fog: true,
    gold: 10,
    silver: 15,
  },
  {
    id: "four-winds",
    title: "Four Winds",
    tagline: "Four armies. The landmarks decide it.",
    briefing:
      "With four commanders on the field no one conquers the map. The war goes to whoever holds enough landmarks at the end of a round, from round four on. Count theirs as carefully as your own.",
    mapId: "four-winds",
    commanders: 4,
    skill: "easy",
    fog: true,
    gold: 14,
    silver: 15,
  },
  {
    id: "great-lake",
    title: "The Great Lake",
    tagline: "Two captains, one frozen shore.",
    briefing:
      "Two seasoned captains share the lake with you, and the ice will open roads that do not exist today. Read the forecast: a river that freezes next round is a door, for you or for them.",
    mapId: "great-lake",
    commanders: 3,
    skill: "normal",
    fog: true,
    gold: 12,
    silver: 15,
  },
  {
    id: "the-long-winter",
    title: "The Long Winter",
    tagline: "Six armies. Outlast them.",
    briefing:
      "Every army on the continent has come to the lake. You cannot beat five captains; you can be the one still standing on the landmarks when the Long Winter seals the field. Pick your wars.",
    mapId: "great-lake",
    commanders: 6,
    skill: "normal",
    fog: true,
    gold: 13,
    silver: 15,
  },
  {
    id: "the-general",
    title: "The General",
    tagline: "The best commander in the field, with a head start.",
    briefing:
      "You are back at the river where it began. The general across it has had the autumn to prepare: every enemy camp is stronger than yours, and your best reply has been weighed before a single column moves. Win here and the Winter War is won.",
    mapId: "the-crossing",
    commanders: 2,
    skill: "hard",
    fog: true,
    rivalHeadStart: 2,
    gold: 6,
    silver: 9,
  },
];

export function scenarioById(id: string | undefined): Scenario | null {
  return CAMPAIGN.find((scenario) => scenario.id === id) ?? null;
}

export function scenarioOptions(scenario: Scenario, faction: Faction): SetupOptions {
  return {
    mode: "solo",
    mapId: scenario.mapId,
    playerCount: scenario.commanders,
    humanCount: 1,
    humanFaction: faction,
    wildernessFog: scenario.fog,
    aiDifficulty: scenario.skill,
    rivalHeadStart: scenario.rivalHeadStart,
    scenarioId: scenario.id,
  };
}

/** The medal a win in `rounds` rounds earns. */
export function medalFor(scenario: Scenario, rounds: number): Medal {
  if (rounds <= scenario.gold) return 3;
  if (rounds <= scenario.silver) return 2;
  return 1;
}
