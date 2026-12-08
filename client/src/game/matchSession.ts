import {
  AI_PERSONALITIES,
  bootstrapAiMatch,
  generateAiOrders,
  loadCuratedMap,
  reinforcementIncome,
  emptyRecap,
  recordRound,
  resolveRound,
  seatsFromPersonalities,
  orderCapFor as armyOrderCap,
  type AiDifficulty,
  type AiPersonality,
  type CuratedMapId,
  type DispatchEvent,
  type Faction,
  type MapGraph,
  type MatchRecap,
  type MatchState,
  type PlayerId,
  type TurnOrderPayload,
  type VictoryMode,
  FACTIONS,
  DEFAULT_AI_MUTATORS,
  HAZARD_SEED_MAX,
  mixSeeds,
  hashString,
} from "@winter-quarters/core-sim";
import { FACTION_THEMES } from "../theme/factions";
import { draftBlocker, emptyDraft, toPayload, type OrderDraft } from "./orderDraft.js";

export type GameMode = "solo" | "pass_and_play";

export type SessionScreen =
  | "setup"
  | "planning"
  | "pass_curtain"
  | "replay"
  | "victory";

export interface SeatConfig {
  readonly playerId: PlayerId;
  readonly faction: Faction;
  readonly controlledBy: "human" | "bot";
  readonly personality: AiPersonality;
  readonly label: string;
}

export interface MatchSession {
  readonly screen: SessionScreen;
  readonly mode: GameMode;
  readonly mapId: CuratedMapId;
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly seats: readonly SeatConfig[];
  readonly humanSeatOrder: readonly PlayerId[];
  readonly currentHumanIndex: number;
  readonly draft: OrderDraft;
  readonly lockedOrders: ReadonlyMap<PlayerId, TurnOrderPayload>;
  readonly lastEvents: readonly DispatchEvent[];
  /** The board the last round was planned on, so its replay can start from there. */
  readonly replayFrom: MatchState | null;
  /** Running tally for the end-of-war recap. */
  readonly recap: MatchRecap;
  readonly passToPlayerId: PlayerId | null;
  readonly error: string | null;
  /** The options this match was started with, so "Play again" can deal the same table. */
  readonly options: SetupOptions;
}

export type TableSize = 2 | 3 | 4 | 5 | 6;

export interface SetupOptions {
  readonly mode: GameMode;
  readonly mapId: CuratedMapId;
  readonly playerCount: TableSize;
  readonly humanCount: number;
  /** Colors for the first human seat. The remaining factions fill the other seats in order. */
  readonly humanFaction?: Faction;
  readonly victoryMode?: VictoryMode;
  readonly hazardSeed?: number;
  /** Wilderness Fog: rival strength beyond your borders shows only as Low, Med or High. On by default. */
  readonly wildernessFog?: boolean;
  /** How well the AI commanders play. Defaults to "normal". */
  readonly aiDifficulty?: AiDifficulty;
  /** The guided first battle: a coach card follows the player through the opening rounds. */
  readonly tutorial?: boolean;
  /** A campaign battle: its id, for medals and the record. */
  readonly scenarioId?: string;
  /** Campaign handicap: extra troops on every rival starting territory. */
  readonly rivalHeadStart?: number;
  /** Cards are dealt and may be played. On by default. */
  readonly cards?: boolean;
  /** The daily battle for this UTC day, and whether this is the attempt that counts. */
  readonly daily?: string;
  readonly dailyCounts?: boolean;
}

/**
 * A fresh weather seed per match. The seed is an *input* to the deterministic sim, so the
 * clock and Math.random are fair game here; they are never used during resolution.
 */
function freshHazardSeed(mapId: string): number {
  const entropy = Math.floor(Math.random() * 0x100000000) >>> 0;
  return mixSeeds(hashString(mapId), Date.now() >>> 0, entropy) % (HAZARD_SEED_MAX + 1);
}

export function createMatchSession(options: SetupOptions): MatchSession {
  const map = loadCuratedMap(options.mapId);
  const layout = map.spawnLayouts.find((l) => l.playerCount === options.playerCount);
  if (!layout) {
    const available = map.spawnLayouts.map((l) => l.playerCount).join(", ");
    throw new Error(`No ${options.playerCount}p spawn on ${options.mapId} (have ${available})`);
  }

  const humanCount = Math.max(1, Math.min(options.humanCount, options.playerCount));
  const botSeats = seatsFromPersonalities(AI_PERSONALITIES, options.playerCount);
  const factionOrder: readonly Faction[] = options.humanFaction
    ? [options.humanFaction, ...FACTIONS.filter((f) => f !== options.humanFaction)]
    : FACTIONS;

  const seats: SeatConfig[] = botSeats.map((seat, index: number) => {
    const faction = (factionOrder[index % factionOrder.length] ?? "continental_navy") as Faction;
    const isHuman = index < humanCount;
    return {
      playerId: seat.playerId,
      faction,
      controlledBy: isHuman ? ("human" as const) : ("bot" as const),
      personality: seat.personality,
      label: FACTION_THEMES[faction].commander,
    };
  });

  const hazardSeed = options.hazardSeed ?? freshHazardSeed(options.mapId);
  const state = bootstrapAiMatch({
    map,
    layout,
    seats: seats.map((s) => ({
      playerId: s.playerId,
      personality: s.personality,
      faction: s.faction,
    })),
    hazardSeed,
    victoryMode: options.victoryMode ??
      (options.playerCount >= 4 ? "landmark_dominion" : "conquest_threshold"),
    mutators: {
      ...DEFAULT_AI_MUTATORS,
      longWinter: true,
      wildernessFog: options.wildernessFog ?? true,
      cards: options.cards ?? true,
    },
  });

  // Mark humans in match state controllers.
  const players = state.players.map((p) => {
    const seat = seats.find((s) => s.playerId === p.playerId);
    return {
      ...p,
      controlledBy: seat?.controlledBy === "human" ? ("human" as const) : ("bot" as const),
      faction: seat?.faction ?? p.faction,
      // The guided battle hands the player a card to learn with.
      ...(options.tutorial && seat?.controlledBy === "human" && state.mutators.cards ? { cards: ["levy" as const] } : {}),
    };
  });
  const headStart = options.rivalHeadStart ?? 0;
  const rivals = new Set(seats.filter((s) => s.controlledBy === "bot").map((s) => s.playerId));
  const territories =
    headStart > 0
      ? state.territories.map((t) =>
          t.ownerId && rivals.has(t.ownerId) ? { ...t, troopCount: t.troopCount + headStart } : t,
        )
      : state.territories;
  const patched: MatchState = { ...state, players, territories };

  const humanSeatOrder = seats.filter((s) => s.controlledBy === "human").map((s) => s.playerId);
  const firstHuman = humanSeatOrder[0]!;
  const budget = reinforcementIncome(patched, map, firstHuman);
  // Pass & Play starts behind the curtain — withhold draft budget until reveal.
  const startBehindCurtain = options.mode === "pass_and_play";

  return {
    screen: startBehindCurtain ? "pass_curtain" : "planning",
    mode: options.mode,
    mapId: options.mapId,
    map,
    state: patched,
    seats,
    humanSeatOrder,
    currentHumanIndex: 0,
    draft: emptyDraft(startBehindCurtain ? 0 : budget),
    lockedOrders: new Map(),
    lastEvents: [],
    replayFrom: null,
    recap: emptyRecap(patched),
    passToPlayerId: startBehindCurtain ? firstHuman : null,
    error: null,
    options: { ...options, hazardSeed: undefined },
  };
}

function isAlive(state: MatchState, playerId: PlayerId): boolean {
  const player = state.players.find((p) => p.playerId === playerId);
  if (!player || player.isEliminated) return false;
  return state.territories.some((t) => t.ownerId === playerId);
}

/** Index of the first human seat at or after `from` that still holds territory, or -1. */
function nextLivingHumanIndex(session: MatchSession, from: number): number {
  for (let i = from; i < session.humanSeatOrder.length; i += 1) {
    if (isAlive(session.state, session.humanSeatOrder[i]!)) return i;
  }
  return -1;
}

/** True once every human commander at this table has been knocked out. */
export function humansEliminated(session: MatchSession): boolean {
  return nextLivingHumanIndex(session, 0) < 0;
}

export function currentHumanId(session: MatchSession): PlayerId {
  return session.humanSeatOrder[session.currentHumanIndex] ?? session.humanSeatOrder[0]!;
}

export function currentSeat(session: MatchSession): SeatConfig {
  const id = currentHumanId(session);
  return session.seats.find((s) => s.playerId === id) ?? session.seats[0]!;
}

export function orderCapFor(session: MatchSession, playerId: PlayerId): number {
  return armyOrderCap(session.state, session.map, playerId);
}

export function revealPassCurtain(session: MatchSession): MatchSession {
  const playerId = currentHumanId(session);
  const budget = reinforcementIncome(session.state, session.map, playerId);
  return {
    ...session,
    screen: "planning",
    draft: emptyDraft(budget),
    passToPlayerId: null,
    error: null,
  };
}

export function setDraft(session: MatchSession, draft: OrderDraft): MatchSession {
  return { ...session, draft, error: null };
}

function lockCurrentHuman(session: MatchSession): MatchSession {
  const playerId = currentHumanId(session);
  const payload = toPayload(session.draft, playerId, session.state.roundNumber);
  const locked = new Map(session.lockedOrders);
  locked.set(playerId, payload);

  // Knocked-out commanders are skipped: they have nothing to order.
  const nextHumanIndex = nextLivingHumanIndex(session, session.currentHumanIndex + 1);
  if (nextHumanIndex >= 0 && session.mode === "pass_and_play") {
    return {
      ...session,
      lockedOrders: locked,
      currentHumanIndex: nextHumanIndex,
      screen: "pass_curtain",
      passToPlayerId: session.humanSeatOrder[nextHumanIndex]!,
      draft: emptyDraft(0),
      error: null,
    };
  }

  return resolveLockedRound({ ...session, lockedOrders: locked });
}

/** What still stops this draft from being sealed, in the player's words. Null when ready. */
export function lockBlocker(session: MatchSession): string | null {
  return draftBlocker(session.draft, orderCapFor(session, currentHumanId(session)));
}

export function lockInOrders(session: MatchSession): MatchSession {
  // With every human knocked out the table plays on by itself (spectating).
  if (humansEliminated(session)) return resolveLockedRound(session);
  const blocker = lockBlocker(session);
  if (blocker) return { ...session, error: blocker };
  return lockCurrentHuman(session);
}

function resolveLockedRound(session: MatchSession): MatchSession {
  const orders: TurnOrderPayload[] = [];
  for (const seat of session.seats) {
    // The rules engine rejects any payload from an eliminated commander, so they sit out.
    if (!isAlive(session.state, seat.playerId)) continue;
    if (seat.controlledBy === "human") {
      const locked = session.lockedOrders.get(seat.playerId);
      if (locked) {
        orders.push(locked);
        continue;
      }
    }
    orders.push(
      generateAiOrders({
        state: session.state,
        map: session.map,
        playerId: seat.playerId,
        personality: seat.personality,
        difficulty: session.options.aiDifficulty,
      }),
    );
  }

  const result = resolveRound({ state: session.state, map: session.map, orders });
  if (!result.ok) {
    const first = nextLivingHumanIndex(session, 0);
    const firstId = first >= 0 ? session.humanSeatOrder[first]! : null;
    return {
      ...session,
      error:
        [...new Set(result.issues.map((i) => i.message))].join("; ") || "Resolution failed",
      lockedOrders: new Map(),
      currentHumanIndex: Math.max(0, first),
      // In Pass & Play the round restarts with the first commander, behind the curtain.
      screen: session.mode === "pass_and_play" && firstId ? "pass_curtain" : "planning",
      passToPlayerId: session.mode === "pass_and_play" ? firstId : null,
      draft:
        session.mode === "pass_and_play"
          ? emptyDraft(0)
          : session.draft,
    };
  }

  return {
    ...session,
    state: result.state,
    lastEvents: result.events,
    replayFrom: session.state,
    recap: recordRound(session.recap, session.state.roundNumber, result.events, result.state),
    lockedOrders: new Map(),
    currentHumanIndex: 0,
    draft: emptyDraft(0),
    // Always play the dispatch — the final round's battles decide the match.
    screen: "replay",
    passToPlayerId: null,
    error: null,
  };
}

export function finishReplay(session: MatchSession): MatchSession {
  if (session.state.winnerId) {
    return { ...session, screen: "victory" };
  }
  const first = nextLivingHumanIndex(session, 0);
  if (first < 0) {
    // Spectating: no human left to plan, so planning is just a "next round" prompt.
    return { ...session, screen: "planning", currentHumanIndex: 0, draft: emptyDraft(0) };
  }
  const firstHuman = session.humanSeatOrder[first]!;
  if (session.mode === "pass_and_play") {
    return {
      ...session,
      screen: "pass_curtain",
      currentHumanIndex: first,
      passToPlayerId: firstHuman,
      draft: emptyDraft(0),
    };
  }
  return {
    ...session,
    screen: "planning",
    currentHumanIndex: first,
    draft: emptyDraft(reinforcementIncome(session.state, session.map, firstHuman)),
  };
}
