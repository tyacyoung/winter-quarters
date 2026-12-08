/**
 * Plain-language readings of the match: who is winning, what a territory is, what the
 * weather is doing, and what just happened. Presentation only; nothing here feeds back
 * into the rules engine.
 */
import type { Beat } from "./dispatchReplay";
import {
  CARDS,
  cardsOn,
  type CardId,
  CONQUEST_THRESHOLD_RATIO,
  LANDMARK_DOMINION_DEADLINE_ROUND,
  LANDMARK_DOMINION_EARLIEST_ROUND,
  landmarkDominionThreshold,
  LONG_WINTER_END_ROUND,
  LONG_WINTER_START_ROUND,
  controlPoints,
  countLandmarks,
  reinforcementIncome,
  type DispatchEvent,
  type Faction,
  type Hazard,
  type LandmarkType,
  type MapGraph,
  type MatchState,
  type PlayerId,
  type TerrainType,
  type TerritoryId,
} from "@winter-quarters/core-sim";
import { FACTION_THEMES } from "../theme/factions";

export type FogBand = "low" | "med" | "high";

export function factionShort(faction: Faction): string {
  return FACTION_THEMES[faction].short;
}

export function playerFaction(state: MatchState, playerId: PlayerId | null): Faction | null {
  if (!playerId) return null;
  return state.players.find((p) => p.playerId === playerId)?.faction ?? null;
}

/** "You" for the viewer, otherwise the faction's short name; "Neutral" for no owner. */
/** Names the commanders at an online table have given themselves, by seat. Empty offline. */
let seatNames: ReadonlyMap<string, string> = new Map();

export function setSeatNames(names: ReadonlyMap<string, string>): void {
  seatNames = names;
}

/** The name a commander gave themselves, if any. */
export function givenName(playerId: PlayerId): string | null {
  return seatNames.get(playerId) ?? null;
}

export function playerName(state: MatchState, playerId: PlayerId | null, you: PlayerId | null): string {
  if (!playerId) return "Neutral";
  if (you && playerId === you) return "You";
  const given = seatNames.get(playerId);
  if (given) return given;
  const faction = playerFaction(state, playerId);
  return faction ? factionShort(faction) : "Unknown";
}

// ---------------------------------------------------------------------------------------
// Round & victory
// ---------------------------------------------------------------------------------------

export interface RoundInfo {
  readonly round: number;
  /** The hard final round when Long Winter is on, else null. */
  readonly finalRound: number | null;
  readonly longWinterActive: boolean;
  readonly roundsLeft: number | null;
}

export function roundInfo(state: Pick<MatchState, "roundNumber" | "mutators">): RoundInfo {
  if (!state.mutators.longWinter) {
    return { round: state.roundNumber, finalRound: null, longWinterActive: false, roundsLeft: null };
  }
  // Resolution advances roundNumber past the cap when Winter Armistice fires.
  const round = Math.min(state.roundNumber, LONG_WINTER_END_ROUND);
  return {
    round,
    finalRound: LONG_WINTER_END_ROUND,
    longWinterActive: round >= LONG_WINTER_START_ROUND,
    roundsLeft: LONG_WINTER_END_ROUND - round,
  };
}

export interface VictoryGoal {
  readonly mode: MatchState["victoryMode"];
  readonly title: string;
  /** One line: what ends the war. */
  readonly rule: string;
  /** Extra lines: deadlines and tie-breaks. */
  readonly notes: readonly string[];
  /** What each standing is measured in for the progress bar. */
  readonly unit: "territories" | "landmarks";
  readonly target: number;
  /** The round after which Control Points can decide the war, or null when they never do. */
  readonly pointsRound: number | null;
  /** That round is two rounds away or nearer: the scoreboard shows points. */
  readonly pointsNear: boolean;
}

/** "13 territories + 3 landmarks × 3 = 22 points": how a Control Point score is made up. */
export function pointsSum(row: Pick<Standing, "territories" | "landmarks" | "points">): string {
  const land = `${row.territories} ${row.territories === 1 ? "territory" : "territories"}`;
  const marks = row.landmarks > 0 ? ` + ${row.landmarks} ${row.landmarks === 1 ? "landmark" : "landmarks"} × 3` : "";
  return `${land}${marks} = ${row.points} ${row.points === 1 ? "point" : "points"}`;
}

export function victoryGoal(map: MapGraph, state: MatchState): VictoryGoal {
  const landmarkTotal = map.territories.filter((t) => t.landmark !== "none").length;
  const notes: string[] = [];
  if (state.mutators.longWinter) {
    notes.push(
      `From round ${LONG_WINTER_START_ROUND} the Long Winter seals a few more territories at the edge of the map each round. Round ${LONG_WINTER_END_ROUND} is the last: the most Control Points wins (1 per territory, 3 per landmark).`,
    );
  }
  const winterRound = state.mutators.longWinter ? LONG_WINTER_END_ROUND : null;
  const points = (round: number | null) => ({
    pointsRound: round,
    pointsNear: round !== null && state.roundNumber >= round - 2,
  });
  if (state.victoryMode === "conquest_threshold") {
    const target = Math.ceil(map.territories.length * CONQUEST_THRESHOLD_RATIO);
    return {
      mode: state.victoryMode,
      title: "Conquest",
      rule: `Hold ${target} of the ${map.territories.length} territories, or knock out every rival.`,
      notes,
      unit: "territories",
      target,
      ...points(winterRound),
    };
  }
  if (state.victoryMode === "landmark_dominion") {
    notes.unshift(
      `From the end of round ${LANDMARK_DOMINION_DEADLINE_ROUND}, whoever has the most Control Points wins outright (1 per territory, 3 per landmark). A tie plays on.`,
    );
    return {
      mode: state.victoryMode,
      title: "Landmark Dominion",
      rule: `Hold ${landmarkDominionThreshold(map)} of the ${landmarkTotal} landmarks at the end of round ${LANDMARK_DOMINION_EARLIEST_ROUND} or any later round.`,
      notes,
      unit: "landmarks",
      target: landmarkDominionThreshold(map),
      ...points(LANDMARK_DOMINION_DEADLINE_ROUND),
    };
  }
  return {
    mode: state.victoryMode,
    title: "Total Elimination",
    rule: "Be the last commander standing.",
    notes,
    unit: "territories",
    target: map.territories.length,
    ...points(winterRound),
  };
}

export interface Standing {
  readonly playerId: PlayerId;
  readonly faction: Faction;
  readonly name: string;
  readonly isYou: boolean;
  readonly isBot: boolean;
  readonly eliminated: boolean;
  readonly territories: number;
  readonly landmarks: number;
  /** Null when Wilderness Fog hides some of this commander's stacks. */
  readonly troops: number | null;
  readonly points: number;
  readonly income: number;
  /** 0..1 toward the victory goal. */
  readonly progress: number;
  /** Cards in hand, oldest first. */
  readonly cards: readonly CardId[];
}

export function computeStandings(
  map: MapGraph,
  state: MatchState,
  you: PlayerId | null,
  fogBands?: Readonly<Record<string, FogBand>>,
): Standing[] {
  const goal = victoryGoal(map, state);
  const rows = state.players.map((player): Standing => {
    const owned = state.territories.filter((t) => t.ownerId === player.playerId);
    const landmarks = countLandmarks(state, map, player.playerId);
    const fogged = fogBands ? owned.some((t) => fogBands[t.territoryId] !== undefined) : false;
    const measure = goal.unit === "landmarks" ? landmarks : owned.length;
    return {
      playerId: player.playerId,
      faction: player.faction,
      name: playerName(state, player.playerId, you),
      isYou: you !== null && player.playerId === you,
      isBot: player.controlledBy === "bot",
      eliminated: player.isEliminated || owned.length === 0,
      territories: owned.length,
      landmarks,
      troops: fogged ? null : owned.reduce((sum, t) => sum + t.troopCount, 0),
      points: controlPoints(state, map, player.playerId),
      income: owned.length === 0 ? 0 : reinforcementIncome(state, map, player.playerId),
      progress: Math.max(0, Math.min(1, measure / Math.max(1, goal.target))),
      cards: cardsOn(state) && owned.length > 0 ? (player.cards ?? []) : [],
    };
  });
  // Ranked by the number the scoreboard shows (progress to the goal), then Control Points.
  const lead = (row: Standing) => (goal.unit === "landmarks" ? row.landmarks : row.territories);
  return rows.sort((a, b) => {
    if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
    return lead(b) - lead(a) || b.points - a.points || b.territories - a.territories;
  });
}

// ---------------------------------------------------------------------------------------
// Territories
// ---------------------------------------------------------------------------------------

export const TERRAIN_LABEL: Record<TerrainType, string> = {
  plains: "Plains",
  woods: "Dense woods",
  marsh: "Marsh",
  mountain: "Mountain",
};

export const LANDMARK_LABEL: Record<Exclude<LandmarkType, "none">, string> = {
  star_fort: "Star Fort",
  harbor_port: "Harbor Port",
  command_arsenal: "Command Arsenal",
};

export const LANDMARK_EFFECT: Record<Exclude<LandmarkType, "none">, string> = {
  star_fort: "Defenders fight at +35% strength.",
  harbor_port: "+1 militia every round.",
  command_arsenal: "+1 order every round (4 instead of 3).",
};

export type SealKind = "blizzard" | "long_winter" | null;

export function sealKind(hazards: readonly Hazard[], id: TerritoryId): SealKind {
  let seal: SealKind = null;
  for (const hazard of hazards) {
    if (hazard.kind === "long_winter" && hazard.territoryIds.includes(id)) return "long_winter";
    if (hazard.kind === "blizzard" && hazard.territoryIds.includes(id)) seal = "blizzard";
  }
  return seal;
}

export interface TerritoryInfo {
  readonly id: TerritoryId;
  readonly name: string;
  readonly regionName: string;
  /** e.g. "West Valley: 4 of 6 held · +3 militia when complete" — null without a viewer. */
  readonly regionLine: string | null;
  readonly terrain: TerrainType;
  readonly landmark: Exclude<LandmarkType, "none"> | null;
  readonly ownerId: PlayerId | null;
  readonly ownerFaction: Faction | null;
  readonly ownerName: string;
  /** Exact count, or null under Wilderness Fog. */
  readonly troops: number | null;
  readonly fog: FogBand | null;
  readonly entrenched: boolean;
  readonly seal: SealKind;
  readonly forecastBlizzard: boolean;
}

export function territoryInfo(
  map: MapGraph,
  state: MatchState,
  id: TerritoryId,
  you: PlayerId | null,
  fogBands?: Readonly<Record<string, FogBand>>,
): TerritoryInfo | null {
  const node = map.territories.find((t) => t.id === id);
  const tile = state.territories.find((t) => t.territoryId === id);
  if (!node || !tile) return null;
  const region = map.regions.find((r) => r.id === node.regionId);
  const fog = fogBands?.[id] ?? null;
  let regionLine: string | null = null;
  if (region) {
    const inRegion = map.territories.filter((t) => t.regionId === region.id);
    const bonus = `+${region.bonusReinforcements} militia`;
    if (you) {
      const held = inRegion.filter(
        (t) => state.territories.find((s) => s.territoryId === t.id)?.ownerId === you,
      ).length;
      regionLine =
        held === inRegion.length
          ? `You hold all of ${region.name}: ${bonus} each round.`
          : `${region.name}: you hold ${held} of ${inRegion.length}. All of it earns ${bonus} a round.`;
    } else {
      regionLine = `${region.name}: holding all ${inRegion.length} earns ${bonus} a round.`;
    }
  }
  return {
    id,
    name: territoryName(map, id),
    regionName: region?.name ?? "",
    regionLine,
    terrain: node.terrain,
    landmark: node.landmark === "none" ? null : node.landmark,
    ownerId: tile.ownerId,
    ownerFaction: playerFaction(state, tile.ownerId),
    ownerName: playerName(state, tile.ownerId, you),
    troops: fog ? null : tile.troopCount,
    fog,
    entrenched: tile.isEntrenched,
    seal: sealKind(state.activeHazards, id),
    forecastBlizzard:
      sealKind(state.activeHazards, id) === null &&
      sealKind(state.forecastHazards, id) !== null,
  };
}

// Most curated maps were cut from a grid, so their territories carry grid references
// ("Twin Rivers 2-1") instead of names. Nobody can say "attack Twin Rivers 2-1" across a
// table, so those get a proper place name here; anything authored by hand is kept.
const PLACE_PREFIXES = [
  "Alder", "Ashby", "Barrow", "Birch", "Carver's", "Cedar", "Dunmore", "Eagle", "Elm", "Fairfax",
  "Fox", "Gray's", "Hale's", "Hawk", "Iron", "Juniper", "Kettle", "Linden", "Miller's", "Morgan's",
  "Nettle", "Oak", "Otter", "Pike's", "Quaker", "Raven", "Rook", "Stone", "Thistle", "Tanner's",
  "Union", "Vane's", "Wolf", "Yarrow", "Willow", "Hobb's", "Cooper's", "Drake's", "Badger", "Heron",
  "Sutter's",
] as const;

const PLACE_SUFFIXES: Record<TerrainType, readonly string[]> = {
  plains: ["Field", "Common", "Meadow", "Farm", "Green", "Heath", "Mill", "Orchard"],
  woods: ["Woods", "Hollow", "Pines", "Thicket", "Grove", "Copse"],
  marsh: ["Marsh", "Fen", "Bog", "Reeds", "Flats", "Slough"],
  mountain: ["Ridge", "Knob", "Heights", "Crag", "Bluff", "Summit"],
};

function textHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const placeNameCache = new WeakMap<MapGraph, ReadonlyMap<TerritoryId, string>>();

/** Every territory's display name: stable for a given map, the same on every device. */
function placeNames(map: MapGraph): ReadonlyMap<TerritoryId, string> {
  const cached = placeNameCache.get(map);
  if (cached) return cached;
  const names = new Map<TerritoryId, string>();
  const count = PLACE_PREFIXES.length;
  const seed = textHash(map.id);
  // The prefix list has a prime length, so any stride visits every prefix once before repeating.
  const stride = 1 + (seed % (count - 1));
  let next = seed % count;
  const unnamed = map.territories.filter((t) => /\d/.test(t.name)).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const node of map.territories) if (!/\d/.test(node.name)) names.set(node.id, node.name);
  for (const node of unnamed) {
    const prefix = PLACE_PREFIXES[next % count] ?? "Old";
    next += stride;
    const suffixes = PLACE_SUFFIXES[node.terrain];
    const suffix = suffixes[textHash(node.id) % suffixes.length] ?? "Field";
    names.set(node.id, `${prefix} ${suffix}`);
  }
  placeNameCache.set(map, names);
  return names;
}

export function territoryName(map: MapGraph, id: TerritoryId): string {
  return placeNames(map).get(id) ?? id;
}

export function fogWord(band: FogBand): string {
  return band === "low" ? "Low" : band === "med" ? "Med" : "High";
}

export function fogRange(band: FogBand): string {
  return band === "low" ? "1–3 troops" : band === "med" ? "4–7 troops" : "8+ troops";
}

// ---------------------------------------------------------------------------------------
// Weather
// ---------------------------------------------------------------------------------------

export type WeatherKind = Hazard["kind"];

export interface WeatherItem {
  readonly kind: WeatherKind;
  readonly when: "now" | "next";
  /** Short chip label. */
  readonly label: string;
  /** One-sentence explanation. */
  readonly detail: string;
}

function hazardSize(hazard: Hazard): number {
  return "territoryIds" in hazard ? hazard.territoryIds.length : hazard.edges.length;
}

function hazardKey(hazard: Hazard): string {
  if ("territoryIds" in hazard) return [...hazard.territoryIds].sort().join(",");
  return hazard.edges
    .map((e) => (e.fromId < e.toId ? `${e.fromId}|${e.toId}` : `${e.toId}|${e.fromId}`))
    .sort()
    .join(",");
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describeHazard(hazard: Hazard, when: "now" | "next", changed: boolean): WeatherItem {
  const n = hazardSize(hazard);
  const next = when === "next";
  switch (hazard.kind) {
    case "blizzard":
      return {
        kind: hazard.kind,
        when,
        label: next ? (changed ? "Blizzard moving" : "Blizzard") : "Blizzard",
        detail: next
          ? `Next round a blizzard seals ${plural(n, "territory", "territories")} (pulsing frost on the map). Move out or entrench.`
          : `${plural(n, "territory is", "territories are")} snowed in: no marches in or out, and stacks of 4 or more lose 1 troop unless entrenched.`,
      };
    case "deep_freeze":
      return {
        kind: hazard.kind,
        when,
        label: "Deep Freeze",
        detail: next
          ? `Next round the rivers freeze solid: ${plural(n, "ice crossing opens", "ice crossings open")} for one round.`
          : `Rivers are frozen solid this round: ${plural(n, "ice crossing is", "ice crossings are")} open, and bridges cost no attack penalty.`,
      };
    case "sea_blockade":
      return {
        kind: hazard.kind,
        when,
        label: next ? "Blockade shifting" : "Blockade",
        detail: next
          ? `Next round ${plural(n, "sea lane is", "sea lanes are")} blockaded.`
          : `${plural(n, "sea lane is", "sea lanes are")} blockaded: only scouting parties of 1–2 troops can slip through.`,
      };
    case "long_winter":
      return {
        kind: hazard.kind,
        when,
        label: next ? "Winter closing in" : "Long Winter",
        detail: next
          ? `Next round the Long Winter spreads to ${plural(n, "territory", "territories")}.`
          : `${plural(n, "outer territory is", "outer territories are")} frozen for the rest of the war: no marches in or out.`,
      };
  }
}

export interface WeatherReport {
  readonly now: readonly WeatherItem[];
  /** Only what will be different next round. */
  readonly next: readonly WeatherItem[];
  /** Hazards active now that end after this round. */
  readonly clearing: readonly WeatherItem[];
}

export function weatherReport(state: Pick<MatchState, "activeHazards" | "forecastHazards">): WeatherReport {
  const now = state.activeHazards.filter((h) => hazardSize(h) > 0);
  const forecast = state.forecastHazards.filter((h) => hazardSize(h) > 0);
  const next: WeatherItem[] = [];
  for (const hazard of forecast) {
    const current = now.find((h) => h.kind === hazard.kind);
    if (current && hazardKey(current) === hazardKey(hazard)) continue;
    next.push(describeHazard(hazard, "next", current !== undefined));
  }
  const clearing: WeatherItem[] = [];
  for (const hazard of now) {
    if (forecast.some((h) => h.kind === hazard.kind)) continue;
    const base = describeHazard(hazard, "now", false);
    clearing.push({
      kind: hazard.kind,
      when: "next",
      label: `${base.label} ends`,
      detail:
        hazard.kind === "deep_freeze"
          ? "The ice breaks up after this round: frozen crossings close again."
          : hazard.kind === "blizzard"
            ? "The blizzard blows itself out after this round."
            : "This lifts after the round.",
    });
  }
  return { now: now.map((h) => describeHazard(h, "now", false)), next, clearing };
}

// ---------------------------------------------------------------------------------------
// Dispatch events
// ---------------------------------------------------------------------------------------

export type EventTone = "neutral" | "gain" | "loss" | "clash" | "weather";

export interface EventLine {
  readonly title: string;
  readonly detail: string | null;
  readonly tone: EventTone;
  /** Whose colors to show beside the line, if any. */
  readonly playerId: PlayerId | null;
}

export function describeEvent(
  event: DispatchEvent,
  map: MapGraph,
  state: MatchState,
  you: PlayerId | null,
): EventLine {
  const who = (id: PlayerId | null) => playerName(state, id, you);
  const where = (id: TerritoryId) => territoryName(map, id);
  const verb = (id: PlayerId | null, yours: string, theirs: string) =>
    you && id === you ? yours : theirs;

  switch (event.type) {
    case "EVENT_CARD":
      return {
        title: `${who(event.playerId)} ${verb(event.playerId, "play", "plays")} ${CARDS[event.card].name} at ${where(event.territoryId)}`,
        detail: CARDS[event.card].text,
        tone: "clash",
        playerId: event.playerId,
      };
    case "EVENT_ENTRENCH":
      return {
        title: `${who(event.playerId)} ${verb(event.playerId, "dig", "digs")} in at ${where(event.territoryId)}`,
        detail: null,
        tone: "neutral",
        playerId: event.playerId,
      };
    case "EVENT_REINFORCE":
      return {
        title: `${who(event.playerId)} ${verb(event.playerId, "raise", "raises")} +${event.troopCount} militia at ${where(event.territoryId)}`,
        detail: null,
        tone: "neutral",
        playerId: event.playerId,
      };
    case "EVENT_BORDER_CLASH": {
      const a = who(event.sideA.playerId);
      const b = who(event.sideB.playerId);
      const title = `${a} and ${b} collide between ${where(event.territoryA)} and ${where(event.territoryB)}`;
      if (event.result === "mutual_annihilation") {
        return { title, detail: "Both columns are wiped out.", tone: "clash", playerId: null };
      }
      const winner = event.result === "a_advances" ? event.sideA : event.sideB;
      return {
        title,
        detail: `${who(winner.playerId)} ${verb(winner.playerId, "break", "breaks")} through with ${winner.troopsOut}.`,
        tone: you && winner.playerId === you ? "gain" : "clash",
        playerId: winner.playerId,
      };
    }
    case "EVENT_MARCH_ARRIVE":
      return {
        title: `${who(event.playerId)} ${verb(event.playerId, "move", "moves")} ${event.troopCount} from ${where(event.fromId)} to ${where(event.toId)}`,
        detail: null,
        tone: "neutral",
        playerId: event.playerId,
      };
    case "EVENT_BATTLE_RESULT": {
      const defender = event.sides.find((s) => s.fromTerritoryId === null) ?? null;
      const attackers = event.sides.filter((s) => s.fromTerritoryId !== null);
      const attackerNames = [...new Set(attackers.map((s) => who(s.playerId)))].join(" and ");
      const place = where(event.territoryId);
      const losses = event.sides
        .filter((s) => s.losses > 0)
        .map((s) => `${who(s.playerId)} −${s.losses}`)
        .join(", ");
      if (event.result === "capture") {
        const mine = you !== null && event.ownerId === you;
        const lost = you !== null && defender?.playerId === you;
        return {
          title: `${who(event.ownerId)} ${verb(event.ownerId, "capture", "captures")} ${place}`,
          detail: `${event.garrison} ${event.garrison === 1 ? "troop holds" : "troops hold"} it. Losses: ${losses || "none"}.`,
          tone: mine ? "gain" : lost ? "loss" : "clash",
          playerId: event.ownerId,
        };
      }
      if (event.result === "bounce") {
        return {
          title: `Attackers tie at ${place} and fall back`,
          detail: `${attackerNames} cancel each other out. Losses: ${losses || "none"}.`,
          tone: "clash",
          playerId: null,
        };
      }
      const held = you !== null && defender?.playerId === you;
      const repelled = you !== null && attackers.some((s) => s.playerId === you);
      return {
        title: `${who(defender?.playerId ?? null)} ${verb(defender?.playerId ?? null, "hold", "holds")} ${place}`,
        detail: `${attackerNames}'s attack is thrown back. Losses: ${losses || "none"}.`,
        tone: held ? "gain" : repelled ? "loss" : "clash",
        playerId: defender?.playerId ?? null,
      };
    }
    case "EVENT_WEATHER_SHIFT": {
      const report = weatherReport(event);
      const now = report.now.map((item) => item.label);
      return {
        title: "The weather turns",
        detail: now.length > 0 ? `Now in effect: ${[...new Set(now)].join(", ")}.` : "Clear skies across the theater.",
        tone: "weather",
        playerId: null,
      };
    }
  }
}

/** The caption for one beat of the replay, which may cover several routine events at once. */
export function describeBeat(
  beat: Beat,
  marches: number,
  map: MapGraph,
  state: MatchState,
  you: PlayerId | null,
): EventLine {
  const who = (id: PlayerId | null) => playerName(state, id, you);
  const single = beat.events.length === 1 ? beat.events[0]! : null;
  if (beat.kind === "reveal") {
    return {
      title: "The columns step off",
      detail: `${marches} ${marches === 1 ? "column is" : "columns are"} on the march. Each waits on its arrow until its turn.`,
      tone: "clash",
      playerId: null,
    };
  }
  if (single) return describeEvent(single, map, state, you);

  /** "You: a, b. Crimson: c." from one phrase per event, in seat order. */
  const perPlayer = (phrase: (event: DispatchEvent) => { playerId: PlayerId; text: string } | null): string => {
    const lines = new Map<PlayerId, string[]>();
    for (const event of beat.events) {
      const entry = phrase(event);
      if (!entry) continue;
      lines.set(entry.playerId, [...(lines.get(entry.playerId) ?? []), entry.text]);
    }
    return state.players
      .filter((player) => lines.has(player.playerId))
      .map((player) => `${who(player.playerId)}: ${lines.get(player.playerId)!.join(", ")}.`)
      .join(" ");
  };

  if (beat.kind === "cards") {
    return {
      title: "Cards are turned over",
      detail: perPlayer((event) =>
        event.type === "EVENT_CARD"
          ? { playerId: event.playerId, text: `${CARDS[event.card].name} at ${territoryName(map, event.territoryId)}` }
          : null,
      ),
      tone: "clash",
      playerId: null,
    };
  }
  if (beat.kind === "muster") {
    return {
      title: "Militia muster",
      detail: perPlayer((event) =>
        event.type === "EVENT_REINFORCE"
          ? { playerId: event.playerId, text: `+${event.troopCount} at ${territoryName(map, event.territoryId)}` }
          : null,
      ),
      tone: "neutral",
      playerId: null,
    };
  }
  if (beat.kind === "dig") {
    return {
      title: "Earthworks go up",
      detail: perPlayer((event) =>
        event.type === "EVENT_ENTRENCH"
          ? { playerId: event.playerId, text: territoryName(map, event.territoryId) }
          : null,
      ),
      tone: "neutral",
      playerId: null,
    };
  }
  return {
    title: "Columns move up behind the lines",
    detail: perPlayer((event) =>
      event.type === "EVENT_MARCH_ARRIVE"
        ? { playerId: event.playerId, text: `${event.troopCount} to ${territoryName(map, event.toId)}` }
        : null,
    ),
    tone: "neutral",
    playerId: null,
  };
}
