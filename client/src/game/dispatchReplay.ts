import type { DispatchEvent, PlayerId, TerritoryId } from "@winter-quarters/core-sim";

/** Pull the camera home before dispatch events start rolling. */
export const REPLAY_CAMERA_LEAD_IN_MS = 700;

/** Quiet pause before the first beat, so the eye can settle on the theater. */
export const REPLAY_INTRO_MS = 400;
/** Hold after the last beat so the final outcome can be read before the replay closes. */
export const REPLAY_OUTRO_MS = 900;
/** A round where blood was spilt ends on the tally, which needs longer to read. */
export const REPLAY_TALLY_MS = 3200;
/** A round with nothing to show still pauses long enough to read "Quiet round". */
const QUIET_ROUND_MS = 1800;

/**
 * One moment of the replay.
 *  - reveal: every commander's marches drawn at once; the columns step out and wait on their arrows
 *  - muster / dig / moves: routine events of one kind, shown together
 *  - clash / battle: one fight, on its own
 *  - weather: the turn of the weather
 */
export type BeatKind = "cards" | "reveal" | "muster" | "dig" | "moves" | "clash" | "battle" | "weather";

export interface Beat {
  readonly kind: BeatKind;
  readonly events: readonly DispatchEvent[];
  /** Events that have landed on the board once this beat has played: an index into the log. */
  readonly commits: number;
}

/** A march as it was ordered, recovered from what the log says happened to it. */
export interface RevealedMarch {
  readonly playerId: PlayerId;
  readonly fromId: TerritoryId;
  readonly toId: TerritoryId;
  readonly troops: number;
  /** Indexes into the log of the events that play this march out, in order. */
  readonly events: readonly number[];
  /** Troops left after a border clash, if it fought one. */
  readonly afterClash?: number;
}

const GROUPED: Partial<Record<DispatchEvent["type"], BeatKind>> = {
  EVENT_CARD: "cards",
  EVENT_REINFORCE: "muster",
  EVENT_ENTRENCH: "dig",
  EVENT_MARCH_ARRIVE: "moves",
};

/** How long each kind of beat is on screen (ms). Fights get room to breathe. */
const BEAT_MS: Record<BeatKind, number> = {
  cards: 2400,
  reveal: 1900,
  muster: 1300,
  dig: 1200,
  moves: 1600,
  clash: 2100,
  battle: 2500,
  weather: 1700,
};

/** How far through its beat a beat's outcome appears on the board. */
export const LANDS_AT: Record<BeatKind, number> = {
  cards: 0.3,
  reveal: 1,
  muster: 0.45,
  dig: 0.4,
  moves: 0.72,
  clash: 0.6,
  battle: 0.5,
  weather: 0.3,
};

/**
 * A very busy round would otherwise drag on. Beats shrink together until the whole replay
 * fits this budget, but never below `MIN_BEAT_SCALE` so each one stays readable.
 */
const EVENTS_BUDGET_MS = 20000;
const MIN_BEAT_SCALE = 0.6;

/**
 * Every march in the round, as ordered, with the events that play it out. Battles only
 * record one origin per attacker, and a column that wins a border clash fights again.
 */
export function revealedMarches(events: readonly DispatchEvent[]): RevealedMarch[] {
  const marches: { playerId: PlayerId; fromId: TerritoryId; toId: TerritoryId; troops: number; events: number[]; afterClash?: number }[] = [];
  const note = (index: number, playerId: PlayerId, fromId: TerritoryId, toId: TerritoryId, troops: number) => {
    let march = marches.find((m) => m.playerId === playerId && m.fromId === fromId && m.toId === toId);
    if (!march) {
      march = { playerId, fromId, toId, troops, events: [] };
      marches.push(march);
    }
    march.events.push(index);
    return march;
  };
  events.forEach((event, index) => {
    if (event.type === "EVENT_BORDER_CLASH") {
      note(index, event.sideA.playerId, event.territoryA, event.territoryB, event.sideA.troopsIn).afterClash = event.sideA.troopsOut;
      note(index, event.sideB.playerId, event.territoryB, event.territoryA, event.sideB.troopsIn).afterClash = event.sideB.troopsOut;
    } else if (event.type === "EVENT_MARCH_ARRIVE" && event.movement === "friendly_transfer") {
      note(index, event.playerId, event.fromId, event.toId, event.troopCount);
    } else if (event.type === "EVENT_BATTLE_RESULT") {
      for (const side of event.sides) {
        if (side.fromTerritoryId === null || side.playerId === null) continue;
        note(index, side.playerId, side.fromTerritoryId, event.territoryId, side.troopsIn);
      }
    }
  });
  return marches;
}

/**
 * The columns still standing on their arrows while a beat plays: ordered, not yet resolved,
 * and not part of this beat. A column that has already won a clash shows its survivors.
 */
export function pendingMarches(marches: readonly RevealedMarch[], beat: Beat): RevealedMarch[] {
  const start = beat.commits - beat.events.length;
  const pending: RevealedMarch[] = [];
  for (const march of marches) {
    const last = march.events[march.events.length - 1] ?? -1;
    if (last < beat.commits) continue;
    if (march.events.some((index) => index >= start && index < beat.commits)) continue;
    const fought = march.afterClash !== undefined && (march.events[0] ?? 0) < start;
    pending.push(fought ? { ...march, troops: march.afterClash ?? march.troops } : march);
  }
  return pending;
}

/** Cut the log into beats: routine events of a kind together, each fight alone. */
export function buildBeats(events: readonly DispatchEvent[]): Beat[] {
  const beats: Beat[] = [];
  // Militia and digging in come first; the marches are revealed once those have landed.
  let reveal = revealedMarches(events).length > 0;
  let index = 0;
  while (index < events.length) {
    const event = events[index]!;
    if (reveal && event.type !== "EVENT_REINFORCE" && event.type !== "EVENT_ENTRENCH" && event.type !== "EVENT_CARD") {
      beats.push({ kind: "reveal", events: [], commits: index });
      reveal = false;
    }
    const group = GROUPED[event.type];
    if (group) {
      let end = index + 1;
      while (end < events.length && events[end]!.type === event.type) end += 1;
      beats.push({ kind: group, events: events.slice(index, end), commits: end });
      index = end;
      continue;
    }
    const kind: BeatKind =
      event.type === "EVENT_BORDER_CLASH" ? "clash" : event.type === "EVENT_BATTLE_RESULT" ? "battle" : "weather";
    beats.push({ kind, events: [event], commits: index + 1 });
    index += 1;
  }
  return beats;
}

export interface PlayerTally {
  readonly playerId: PlayerId;
  /** Territories gained minus territories lost this round. */
  readonly land: number;
  readonly lost: number;
}

/** Who gained ground and who bled, for the card that closes the replay. */
export function roundTally(events: readonly DispatchEvent[]): PlayerTally[] {
  const rows = new Map<PlayerId, { land: number; lost: number }>();
  const row = (id: PlayerId) => {
    let entry = rows.get(id);
    if (!entry) {
      entry = { land: 0, lost: 0 };
      rows.set(id, entry);
    }
    return entry;
  };
  for (const event of events) {
    if (event.type === "EVENT_BORDER_CLASH") {
      row(event.sideA.playerId).lost += event.sideA.losses;
      row(event.sideB.playerId).lost += event.sideB.losses;
    } else if (event.type === "EVENT_BATTLE_RESULT") {
      for (const side of event.sides) if (side.playerId !== null) row(side.playerId).lost += side.losses;
      if (event.result === "capture" && event.ownerId !== null) {
        row(event.ownerId).land += 1;
        const defender = event.sides.find((side) => side.fromTerritoryId === null);
        if (defender && defender.playerId !== null) row(defender.playerId).land -= 1;
      }
    }
  }
  return [...rows.entries()]
    .map(([playerId, entry]) => ({ playerId, land: entry.land, lost: entry.lost }))
    .filter((entry) => entry.land !== 0 || entry.lost > 0);
}

export interface ReplayTimeline {
  readonly beats: readonly Beat[];
  /** Start offset of each beat, measured from the start of the replay. */
  readonly starts: readonly number[];
  readonly durations: readonly number[];
  /** When the last beat ends and the tally (if any) goes up. */
  readonly outroAt: number;
  readonly totalMs: number;
}

export function buildTimeline(events: readonly DispatchEvent[]): ReplayTimeline {
  if (events.length === 0) {
    return { beats: [], starts: [], durations: [], outroAt: QUIET_ROUND_MS, totalMs: QUIET_ROUND_MS };
  }
  const beats = buildBeats(events);
  const raw = beats.map((beat) => BEAT_MS[beat.kind]);
  const rawTotal = raw.reduce((sum, ms) => sum + ms, 0);
  const scale = Math.max(MIN_BEAT_SCALE, Math.min(1, EVENTS_BUDGET_MS / rawTotal));
  const durations = raw.map((ms) => Math.round(ms * scale));
  const starts: number[] = [];
  let cursor = REPLAY_INTRO_MS;
  for (const ms of durations) {
    starts.push(cursor);
    cursor += ms;
  }
  const outro = roundTally(events).length > 0 ? REPLAY_TALLY_MS : REPLAY_OUTRO_MS;
  return { beats, starts, durations, outroAt: cursor, totalMs: cursor + outro };
}

/** Index of the beat on screen at `elapsedMs`: -1 before the first, `beats.length` in the outro. */
export function beatAt(timeline: ReplayTimeline, elapsedMs: number): number {
  if (timeline.beats.length > 0 && elapsedMs >= timeline.outroAt) return timeline.beats.length;
  let index = -1;
  for (let i = 0; i < timeline.beats.length; i += 1) {
    if ((timeline.starts[i] ?? Infinity) <= elapsedMs) index = i;
    else break;
  }
  return index;
}

/** How many events have landed on the board at `elapsedMs`. */
export function committedAt(timeline: ReplayTimeline, elapsedMs: number): number {
  let committed = 0;
  for (let i = 0; i < timeline.beats.length; i += 1) {
    const beat = timeline.beats[i]!;
    const landsAt = (timeline.starts[i] ?? 0) + (timeline.durations[i] ?? 0) * LANDS_AT[beat.kind];
    if (elapsedMs < landsAt) break;
    committed = Math.max(committed, beat.commits);
  }
  return committed;
}

/** Where the camera should look during a beat: the fight, or null for the whole map. */
export function beatFocus(beat: Beat): readonly TerritoryId[] | null {
  const event = beat.events[0];
  if (!event) return null;
  if (event.type === "EVENT_BORDER_CLASH") return [event.territoryA, event.territoryB];
  if (event.type === "EVENT_BATTLE_RESULT") {
    const ids = [event.territoryId];
    for (const side of event.sides) if (side.fromTerritoryId) ids.push(side.fromTerritoryId);
    return ids;
  }
  return null;
}
