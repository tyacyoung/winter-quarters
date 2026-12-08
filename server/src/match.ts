import { randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import {
  emptyRecap,
  generateAiOrders,
  recordRound,
  loadCuratedMap,
  parseTurnOrderPayload,
  playerHoldsCommandArsenal,
  reinforcementIncome,
  resolveRound,
  seatsFromPersonalities,
  validateOrders,
  bootstrapAiMatch,
  doctrineOf,
  upcomingCard,
  type CuratedMapId,
  type DispatchEvent,
  type Emote,
  type MatchRecap,
  type MapGraph,
  type MatchState,
  type Mutators,
  type PlayerId,
  type TurnOrderPayload,
  type VictoryMode,
} from "@winter-quarters/core-sim";
import { EMOTE_COOLDOWN_MS, FRIENDS_COVER_AFTER_MS, FRIENDS_RECONNECT_MS } from "./constants.js";
import { visibleTerritories } from "./fog.js";
import type { PlayerView, PublicPing, PublicSeat } from "./protocol.js";
import type { PushSubscription } from "./push.js";
import type { RatingChange } from "./ratings.js";

/** Why a commander who is not at the table is being told about it. */
export type NoticeKind = "round" | "last" | "over";

export interface MatchSeat {
  readonly playerId: PlayerId;
  token: string;
  socket: WebSocket | null;
  connected: boolean;
  /** Friends tables: the seat is held for a dropped commander until this time. */
  awayUntil: number | null;
  /** When the held seat's commander dropped off. */
  awaySince: number | null;
  /** The table has been told this seat may now be covered by the AI. */
  coverAnnounced: boolean;
  orders: TurnOrderPayload | null;
  /** Last emote time, for the per-seat cooldown. */
  lastEmoteAt: number;
  /** Who is sitting here, as a hash of their device key. Used for the online rating. */
  playerRef: string | null;
  /** What this commander calls themselves. Shown to the table next to their colours. */
  name: string | null;
  /** Where to reach this commander when they are away from the table. */
  push: PushSubscription | null;
  /** The last notice sent, as `round:kind`, so nobody is told the same thing twice. */
  noticed: string | null;
}

export interface MatchOptions {
  readonly matchId: string;
  readonly mapId: CuratedMapId;
  readonly playerCount: number;
  readonly mutators: Mutators;
  readonly live: boolean;
  readonly quickPlayMs: number;
  readonly graceMs: number;
  /** How long a Friends table waits for a dropped commander. Defaults to two minutes. */
  readonly reconnectMs?: number;
  /** How long a Friends commander must be away before others may call in the AI. */
  readonly coverAfterMs?: number;
  readonly now: number;
  readonly hazardSeed: number;
  /** A table saved before a restart. When given, nothing is dealt afresh. */
  readonly restore?: MatchSnapshot;
  /** Called when a commander who is not connected should hear about the table. */
  readonly notify?: (match: AuthoritativeMatch, seat: MatchSeat, kind: NoticeKind) => void;
  /** Called once, when the war is decided. */
  readonly onFinish?: (match: AuthoritativeMatch) => void;
  /** The current online rating of a player, for the scoreboard. */
  readonly ratingOf?: (playerRef: string) => number;
}

/** Everything needed to put a table back exactly as it was. Holds seat tokens: keep it private. */
export interface MatchSnapshot {
  readonly matchId: string;
  readonly mapId: CuratedMapId;
  readonly playerCount: number;
  readonly mutators: Mutators;
  readonly live: boolean;
  readonly state: MatchState;
  readonly seats: readonly {
    readonly playerId: PlayerId;
    readonly token: string;
    readonly orders: TurnOrderPayload | null;
    readonly playerRef?: string | null;
    readonly name?: string | null;
    readonly push?: PushSubscription | null;
  }[];
  readonly ratingChanges?: readonly (readonly [PlayerId, RatingChange])[];
  readonly phase: "planning" | "dispatch";
  readonly pings: readonly PublicPing[];
  readonly events: readonly DispatchEvent[];
  readonly recap: MatchRecap;
  readonly rematchVotes: readonly PlayerId[];
  readonly lastActiveAt: number;
}

/**
 * Authoritative table. Combat and order legality stay in core-sim.
 * This object only decides who may lock, when the clock expires, and
 * what each socket is allowed to see.
 */
export class AuthoritativeMatch {
  readonly matchId: string;
  readonly mapId: CuratedMapId;
  readonly map: MapGraph;
  readonly live: boolean;
  readonly quickPlayMs: number;
  readonly graceMs: number;
  readonly reconnectMs: number;
  readonly coverAfterMs: number;
  /** The last time anyone at the table did anything. Idle tables are eventually forgotten. */
  lastActiveAt: number;
  private clock: number;
  state: MatchState;
  readonly seats: MatchSeat[];
  phase: "planning" | "dispatch" = "planning";
  deadline: number | null = null;
  graceUntil: number | null = null;
  private pings: PublicPing[] = [];
  private events: readonly DispatchEvent[] = [];
  /** Running tally for the end-of-war recap; sent once the war is decided. */
  private recap: MatchRecap;
  /** Seats that asked for a rematch once the war ended. */
  readonly rematchVotes = new Set<PlayerId>();
  /** Settings a rematch reuses. */
  readonly playerCount: number;
  readonly mutators: Mutators;
  /** How the war moved each rated commander's rating. Empty until it is decided. */
  readonly ratingChanges = new Map<PlayerId, RatingChange>();
  private readonly notify: MatchOptions["notify"];
  private readonly onFinish: MatchOptions["onFinish"];
  private readonly ratingOf: MatchOptions["ratingOf"];

  constructor(options: MatchOptions) {
    this.notify = options.notify;
    this.onFinish = options.onFinish;
    this.ratingOf = options.ratingOf;
    this.matchId = options.matchId;
    this.mapId = options.mapId;
    this.map = loadCuratedMap(options.mapId);
    this.live = options.live;
    this.quickPlayMs = options.quickPlayMs;
    this.graceMs = options.graceMs;
    this.reconnectMs = options.reconnectMs ?? FRIENDS_RECONNECT_MS;
    this.coverAfterMs = options.coverAfterMs ?? FRIENDS_COVER_AFTER_MS;
    this.lastActiveAt = options.restore?.lastActiveAt ?? options.now;
    this.clock = options.now;
    this.playerCount = options.playerCount;
    this.mutators = options.mutators;
    const saved = options.restore;
    if (saved) {
      this.state = saved.state;
      this.seats = saved.seats.map((seat) => ({
        playerId: seat.playerId,
        token: seat.token,
        socket: null,
        connected: false,
        // Nobody is connected right after a restart. Friends seats are held for their
        // commanders; a live table's clock simply starts the round again.
        awayUntil: null,
        awaySince: null,
        coverAnnounced: false,
        orders: seat.orders,
        lastEmoteAt: Number.NEGATIVE_INFINITY,
        playerRef: seat.playerRef ?? null,
        name: seat.name ?? null,
        push: seat.push ?? null,
        noticed: null,
      }));
      for (const [playerId, change] of saved.ratingChanges ?? []) this.ratingChanges.set(playerId, change);
      this.phase = "planning";
      this.pings = saved.pings.map((ping) => ({ ...ping }));
      this.events = [];
      this.recap = saved.recap;
      for (const playerId of saved.rematchVotes) this.rematchVotes.add(playerId);
      if (!this.live && this.state.winnerId === null) {
        for (const seat of this.seats) {
          if (this.controller(seat.playerId) !== "human") continue;
          seat.awayUntil = options.now + this.reconnectMs;
          seat.awaySince = options.now;
        }
      }
      this.openClock(options.now);
      return;
    }
    const layout = this.map.spawnLayouts.find((entry) => entry.playerCount === options.playerCount);
    if (!layout) {
      throw new Error(`No ${options.playerCount}-player layout on ${options.mapId}`);
    }
    const victoryMode: VictoryMode = options.playerCount >= 4 ? "landmark_dominion" : "conquest_threshold";
    const seats = seatsFromPersonalities(["cautious_entrencer"], options.playerCount);
    const boot = bootstrapAiMatch({
      map: this.map,
      layout,
      seats,
      hazardSeed: options.hazardSeed,
      victoryMode,
      mutators: options.mutators,
    });
    this.state = {
      ...boot,
      players: boot.players.map((player) => ({ ...player, controlledBy: "human" as const })),
    };
    this.seats = seats.map((seat) => ({
      playerId: seat.playerId,
      token: randomBytes(16).toString("hex"),
      socket: null,
      connected: false,
      awayUntil: null,
      awaySince: null,
      coverAnnounced: false,
      orders: null,
      lastEmoteAt: Number.NEGATIVE_INFINITY,
      playerRef: null,
      name: null,
      push: null,
      noticed: null,
    }));
    this.recap = emptyRecap(this.state);
    this.openClock(options.now);
  }

  snapshot(): MatchSnapshot {
    return {
      matchId: this.matchId,
      mapId: this.mapId,
      playerCount: this.playerCount,
      mutators: this.mutators,
      live: this.live,
      state: this.state,
      seats: this.seats.map((seat) => ({
        playerId: seat.playerId,
        token: seat.token,
        orders: seat.orders,
        playerRef: seat.playerRef,
        name: seat.name,
        push: seat.push,
      })),
      ratingChanges: [...this.ratingChanges],
      phase: this.phase,
      pings: this.pings,
      events: this.events,
      recap: this.recap,
      rematchVotes: [...this.rematchVotes],
      lastActiveAt: this.lastActiveAt,
    };
  }

  /** True while at least one person is connected to the table. */
  occupied(): boolean {
    return this.seats.some((seat) => seat.connected);
  }

  over(): boolean {
    return this.winner() !== null;
  }

  /**
   * Someone arrived with the room code after the war began: seat them where a commander is
   * missing, so a player whose device lost its seat (or who switched device) can come back.
   * Returns null when every seat has somebody in it.
   */
  claimVacantSeat(): MatchSeat | null {
    if (this.winner() !== null) return null;
    const vacant = this.seats
      .filter((seat) => !seat.connected && !this.eliminated(seat.playerId))
      .sort((a, b) => Number(b.awayUntil !== null) - Number(a.awayUntil !== null));
    const seat = vacant[0];
    if (!seat) return null;
    // The old device's key stops working: one commander, one seat.
    seat.token = randomBytes(16).toString("hex");
    // Whoever takes the seat now is who it is rated and notified for.
    seat.push = null;
    seat.playerRef = null;
    seat.name = null;
    return seat;
  }

  /**
   * Another commander asks the AI to play for one who has been away a while, so the round
   * is not held up. The absent commander takes the seat back whenever they return.
   */
  cover(byPlayerId: PlayerId, targetId: PlayerId, now: number): string | null {
    this.clock = now;
    if (!this.seat(byPlayerId)) return "unknown player";
    const seat = this.seat(targetId);
    if (!seat) return "unknown player";
    if (seat.awayUntil === null || seat.awaySince === null) return "that commander is not away";
    if (now - seat.awaySince < this.coverAfterMs) return "give them a little longer to come back";
    this.lastActiveAt = now;
    this.handOver(seat, now);
    return null;
  }

  bind(index: number, socket: WebSocket): MatchSeat {
    const seat = this.seats[index];
    if (!seat) throw new Error("seat index out of range");
    seat.socket = socket;
    seat.connected = true;
    seat.awayUntil = null;
    seat.awaySince = null;
    seat.coverAnnounced = false;
    return seat;
  }

  /** A seat nobody took (a rematch someone skipped): the defensive AI commands it from the start. */
  botSeat(playerId: PlayerId): void {
    this.state = withController(this.state, playerId, "bot");
  }

  seatByToken(token: string): MatchSeat | undefined {
    return this.seats.find((seat) => seat.token === token);
  }

  seatBySocket(socket: WebSocket): MatchSeat | undefined {
    return this.seats.find((seat) => seat.socket === socket);
  }

  /**
   * A dropped connection. On a live (clocked) table the defensive AI takes the garrison at
   * once, because the clock will not wait. An Async Friends table has no clock, so the seat
   * is held for `reconnectMs` and the table waits; only a commander still away after that
   * loses the seat to the AI. Orders already locked this round are kept either way, and a
   * resume takes the seat back while the round is still open and unlocked.
   */
  disconnect(playerId: PlayerId, now: number): void {
    const seat = this.seat(playerId);
    if (!seat) return;
    this.clock = now;
    this.lastActiveAt = now;
    seat.connected = false;
    seat.socket = null;
    if (!this.live && this.winner() === null && this.controller(playerId) === "human") {
      seat.awayUntil = now + this.reconnectMs;
      seat.awaySince = now;
      seat.coverAnnounced = false;
      this.publish("planning");
      return;
    }
    this.handOver(seat, now);
  }

  /** The commander chose to leave: the defensive AI takes the seat immediately. */
  leave(playerId: PlayerId, now: number): void {
    const seat = this.seat(playerId);
    if (!seat) return;
    seat.connected = false;
    seat.socket = null;
    this.handOver(seat, now);
  }

  private handOver(seat: MatchSeat, now: number): void {
    seat.awayUntil = null;
    seat.awaySince = null;
    seat.coverAnnounced = false;
    this.state = withController(this.state, seat.playerId, "bot");
    if (this.phase === "planning" && this.winner() === null && this.everyHumanLocked()) {
      this.resolve(now);
      return;
    }
    this.publish("planning");
  }

  resume(playerId: PlayerId, socket: WebSocket, now: number = this.clock): void {
    const seat = this.seat(playerId);
    if (!seat) return;
    this.clock = now;
    this.lastActiveAt = now;
    seat.socket = socket;
    seat.connected = true;
    seat.awayUntil = null;
    seat.awaySince = null;
    seat.coverAnnounced = false;
    if (this.phase === "planning" && seat.orders === null && this.winner() === null) {
      this.state = withController(this.state, playerId, "human");
    }
    this.publish(this.phase);
  }

  lock(playerId: PlayerId, orders: unknown, now: number): string | null {
    this.clock = now;
    this.lastActiveAt = now;
    if (this.winner() !== null) return "match is already over";
    if (this.phase !== "planning") return "orders are closed until the next planning phase";
    if (this.graceUntil !== null && now > this.graceUntil) return "planning is closed";
    const seat = this.seat(playerId);
    if (!seat) return "unknown player";
    if (this.eliminated(playerId)) return "your commander has been eliminated";
    const player = this.state.players.find((entry) => entry.playerId === playerId);
    if (player?.controlledBy !== "human") return "a defensive AI is commanding this seat";
    if (seat.orders) return "orders are already locked";

    const parsed = parseTurnOrderPayload(orders, {
      map: this.map,
      playerIds: this.seats.map((entry) => entry.playerId),
      holdsCommandArsenal: playerHoldsCommandArsenal(this.state, this.map, playerId),
      extraOrders: doctrineOf(this.state, playerId).extraOrders,
    });
    if (!parsed.ok) return parsed.issues.map((issue) => issue.message).join("; ");
    if (parsed.value.playerId !== playerId) return "orders must be for your own seat";
    const checked = validateOrders(this.state, this.map, parsed.value);
    if (!checked.ok) return checked.issues.map((issue) => issue.message).join("; ");

    seat.orders = parsed.value;
    for (const ping of parsed.value.mapPings) {
      this.pings.push({ playerId, kind: ping.kind, territoryId: ping.territoryId });
    }
    if (this.everyHumanLocked()) this.resolve(now);
    else {
      this.publish("planning");
      this.nudgeLast();
    }
    return null;
  }

  /** Territories held, for placing the commanders once the war is over. */
  holdings(playerId: PlayerId): number {
    return this.state.territories.filter((territory) => territory.ownerId === playerId).length;
  }

  /** Tell a commander who is away, once per round and reason. */
  private tell(seat: MatchSeat, kind: NoticeKind): void {
    if (!this.notify || seat.connected || !seat.push) return;
    const stamp = `${this.state.roundNumber}:${kind}`;
    if (seat.noticed === stamp) return;
    seat.noticed = stamp;
    this.notify(this, seat, kind);
  }

  /** When one absent commander is all the table is waiting for, say so. */
  private nudgeLast(): void {
    const owing = this.seats.filter(
      (seat) =>
        this.controller(seat.playerId) === "human" && !this.eliminated(seat.playerId) && seat.orders === null,
    );
    if (owing.length === 1) this.tell(owing[0]!, "last");
  }

  /**
   * A quick reaction flashed to everyone at the table. Returns an error for an unknown
   * seat, and silently drops emotes inside the per-seat cooldown so nobody can spam.
   */
  emote(playerId: PlayerId, emote: Emote, now: number): string | null {
    const seat = this.seat(playerId);
    if (!seat) return "unknown player";
    if (now - seat.lastEmoteAt < EMOTE_COOLDOWN_MS) return null;
    seat.lastEmoteAt = now;
    for (const entry of this.seats) {
      if (!entry.socket || entry.socket.readyState !== WebSocket.OPEN) continue;
      sendJson(entry.socket, { type: "emote", playerId, emote, at: now });
    }
    return null;
  }

  /** Ask for a rematch once the war is over. Returns an error when that isn't possible yet. */
  voteRematch(playerId: PlayerId): string | null {
    if (this.winner() === null) return "the war isn't over yet";
    if (!this.seat(playerId)) return "unknown player";
    this.rematchVotes.add(playerId);
    this.publish(this.phase);
    return null;
  }

  /** Every commander still at the table has asked for a rematch (and at least one has). */
  rematchReady(): boolean {
    if (this.winner() === null || this.rematchVotes.size === 0) return false;
    return this.seats.every((seat) => !seat.connected || this.rematchVotes.has(seat.playerId));
  }

  tick(now: number): void {
    this.clock = now;
    if (this.winner() !== null) return;
    // Friends tables: a commander still away after the reconnect window loses the seat.
    let news = false;
    for (const seat of this.seats) {
      if (seat.awayUntil !== null && now > seat.awayUntil) this.handOver(seat, now);
      else if (seat.awaySince !== null && !seat.coverAnnounced && now - seat.awaySince >= this.coverAfterMs) {
        seat.coverAnnounced = true;
        news = true;
      }
    }
    // Tell the table the moment an absent commander can be covered.
    if (news) this.publish(this.phase);
    if (this.phase !== "planning" || this.graceUntil === null) return;
    if (now > this.graceUntil) this.resolve(now);
  }

  private resolve(now: number): void {
    if (this.phase !== "planning") return;
    // core-sim rejects any payload from an eliminated commander, so only living seats
    // submit. Without this filter one knockout would stall every later round.
    const orders = this.seats
      .filter((seat) => !this.eliminated(seat.playerId))
      .map((seat) => {
        if (seat.orders) return seat.orders;
        return generateAiOrders({
          state: this.state,
          map: this.map,
          playerId: seat.playerId,
          personality: "cautious_entrencer",
          difficulty: "normal",
        });
      });
    const result = resolveRound({ state: this.state, map: this.map, orders });
    if (!result.ok) {
      this.sendAll({
        type: "error",
        message: result.issues.map((issue) => issue.message).join("; ") || "resolution failed",
      });
      return;
    }
    this.recap = recordRound(this.recap, this.state.roundNumber, result.events, result.state);
    this.state = result.state;
    this.events = result.events;
    this.phase = "dispatch";
    if (result.state.winnerId !== null) {
      this.onFinish?.(this);
      this.publish("dispatch");
      for (const seat of this.seats) this.tell(seat, "over");
      return;
    }
    this.publish("dispatch");
    this.openPlanning(now);
    this.publish("planning");
    for (const seat of this.seats) {
      if (this.controller(seat.playerId) === "human" && !this.eliminated(seat.playerId)) this.tell(seat, "round");
    }
  }

  private openPlanning(now: number): void {
    for (const seat of this.seats) seat.orders = null;
    this.pings = [];
    this.events = [];
    this.phase = "planning";
    this.openClock(now);
  }

  private openClock(now: number): void {
    if (!this.live) {
      this.deadline = null;
      this.graceUntil = null;
      return;
    }
    this.deadline = now + this.quickPlayMs;
    this.graceUntil = this.deadline + this.graceMs;
  }

  private everyHumanLocked(): boolean {
    // A knocked-out commander has nothing to lock, so the table never waits on them.
    // A seat held for a reconnecting commander still owes orders, so the table waits on it.
    const humans = this.seats.filter(
      (seat) =>
        this.controller(seat.playerId) === "human" &&
        (seat.connected || seat.awayUntil !== null) &&
        !this.eliminated(seat.playerId),
    );
    if (humans.length === 0) return true;
    return humans.every((seat) => seat.orders !== null);
  }

  private eliminated(playerId: PlayerId): boolean {
    const player = this.state.players.find((entry) => entry.playerId === playerId);
    if (!player || player.isEliminated) return true;
    return !this.state.territories.some((territory) => territory.ownerId === playerId);
  }

  private controller(playerId: PlayerId): "human" | "bot" {
    return this.state.players.find((player) => player.playerId === playerId)?.controlledBy ?? "bot";
  }

  private winner(): PlayerId | null {
    return this.state.winnerId;
  }

  private seat(playerId: PlayerId): MatchSeat | undefined {
    return this.seats.find((seat) => seat.playerId === playerId);
  }

  view(playerId: PlayerId, phase: "planning" | "dispatch" = this.phase): PlayerView {
    const seat = this.seat(playerId);
    if (!seat) throw new Error("unknown viewer");
    const seats: PublicSeat[] = this.seats.map((entry) => {
      const player = this.state.players.find((candidate) => candidate.playerId === entry.playerId);
      return {
        playerId: entry.playerId,
        faction: player?.faction ?? "continental_navy",
        controlledBy: player?.controlledBy ?? "bot",
        connected: entry.connected,
        locked: entry.orders !== null,
        away: entry.awayUntil !== null,
        coverable:
          entry.awaySince !== null &&
          entry.orders === null &&
          this.clock - entry.awaySince >= this.coverAfterMs,
        rating: entry.playerRef && this.ratingOf ? this.ratingOf(entry.playerRef) : null,
        cards: player?.cards ?? [],
        ...(entry.name && player?.controlledBy !== "bot" ? { name: entry.name } : {}),
        ...(player?.spies ? { spies: true } : {}),
      };
    });
    return {
      type: "state",
      phase,
      matchId: this.matchId,
      mapId: this.mapId,
      victoryMode: this.state.victoryMode,
      mutators: this.state.mutators,
      you: playerId,
      token: seat.token,
      roundNumber: this.state.roundNumber,
      income: reinforcementIncome(this.state, this.map, playerId),
      deadline: this.deadline,
      graceUntil: this.graceUntil,
      yourOrders: phase === "planning" ? seat.orders : null,
      publicPings: this.pings.map((ping) => ({ ...ping })),
      seats,
      nextCard: upcomingCard(this.state),
      territories: visibleTerritories(this.state, this.map, playerId),
      activeHazards: this.state.activeHazards,
      forecastHazards: this.state.forecastHazards,
      winnerId: this.state.winnerId,
      events: phase === "dispatch" ? this.events : [],
      recap: this.state.winnerId !== null ? this.recap : null,
      rematchVotes: [...this.rematchVotes],
      ratingChange: this.ratingChanges.get(playerId) ?? null,
      notifying: seat.push !== null,
    };
  }

  publish(phase: "planning" | "dispatch"): void {
    for (const seat of this.seats) {
      if (!seat.socket || seat.socket.readyState !== WebSocket.OPEN) continue;
      sendJson(seat.socket, this.view(seat.playerId, phase));
    }
  }

  private sendAll(message: { type: "error"; message: string }): void {
    for (const seat of this.seats) {
      if (!seat.socket || seat.socket.readyState !== WebSocket.OPEN) continue;
      sendJson(seat.socket, message);
    }
  }
}

function withController(state: MatchState, playerId: PlayerId, controlledBy: "human" | "bot"): MatchState {
  return {
    ...state,
    players: state.players.map((player) =>
      player.playerId === playerId ? { ...player, controlledBy } : player,
    ),
  };
}

export function sendJson(socket: WebSocket, message: unknown): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(message));
}
