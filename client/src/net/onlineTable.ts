import { useSyncExternalStore } from "react";
import type { CuratedMapId, Emote, PlayerId } from "@winter-quarters/core-sim";
import {
  gameServerWs,
  parseServerMessage,
  type ClientMessage,
  type PlayerView,
  type ServerMessage,
} from "./messages.js";
import { playerKey, playerNameChoice } from "./identity.js";
import { currentSubscription, disablePush, enablePush } from "./push.js";
import { clearSeatToken, loadSeatCode, loadSeatToken, saveSeatToken } from "./seatStore.js";

export interface TableModel {
  readonly view: PlayerView;
  readonly screen: "planning" | "replay" | "holding" | "victory";
  readonly replayEvents: PlayerView["events"];
  readonly queuedPlanning: PlayerView | null;
  readonly replayDone: boolean;
  /** The most recent round's dispatch, kept for the log and for "watch again". */
  readonly lastRound: LastRound | null;
}

export interface LastRound {
  readonly events: PlayerView["events"];
  /** The table as this seat saw it while planning that round (null after a rejoin). */
  readonly before: PlayerView | null;
  readonly round: number;
}

export interface OnlineSnapshot {
  readonly phase: "off" | "connecting" | "queued" | "room" | "table";
  readonly link: "idle" | "connecting" | "open" | "closed";
  readonly error: string | null;
  readonly statusLine: string;
  readonly resuming: boolean;
  readonly queued: {
    readonly mapId: string;
    readonly waiting: number;
    readonly needed: number;
    readonly countdown?: number | null;
  } | null;
  readonly room: {
    readonly code: string;
    readonly mapId: string;
    readonly playerCount: number;
    readonly seated: number;
    readonly open?: boolean;
    readonly names?: readonly (string | null)[];
    readonly countdown?: number | null;
  } | null;
  readonly code: string | null;
  readonly table: TableModel | null;
  /** Recent emotes from the table, newest last. `seenAt` is this device's clock. */
  readonly emotes: readonly EmoteFlash[];
}

export interface EmoteFlash {
  readonly id: number;
  readonly playerId: PlayerId;
  readonly emote: Emote;
  readonly seenAt: number;
}

let emoteSerial = 0;

const INITIAL: OnlineSnapshot = {
  phase: "off",
  link: "idle",
  error: null,
  statusLine: "",
  resuming: false,
  queued: null,
  room: null,
  code: null,
  table: null,
  emotes: [],
};

let snapshot: OnlineSnapshot = INITIAL;
const listeners = new Set<() => void>();

function emit(next: OnlineSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

class GameConnection {
  private ws: WebSocket | null = null;
  private token: string | null = null;
  private lastHello: ClientMessage | null = null;
  private pendingLock: ClientMessage | null = null;
  private closedByUser = false;
  private retry: ReturnType<typeof setTimeout> | null = null;

  hello(message: ClientMessage): void {
    this.closedByUser = false;
    this.token = null;
    this.lastHello = message;
    this.pendingLock = null;
    clearSeatToken();
    this.reopen();
  }

  resume(token: string): void {
    this.closedByUser = false;
    this.token = token;
    this.lastHello = null;
    this.pendingLock = null;
    this.reopen();
  }

  /** Fire-and-forget frames that don't need replaying after a reconnect. */
  say(message: ClientMessage): void {
    this.transmit(message);
  }

  lock(orders: unknown): void {
    const message: ClientMessage = { type: "lock_orders", orders };
    this.pendingLock = message;
    this.transmit(message);
  }

  /** Once seated in a room, a dropped connection should rejoin that room, not open another. */
  rejoinWith(code: string): void {
    if (this.lastHello && this.lastHello.type !== "join_open") this.lastHello = { type: "join_room", code };
  }

  settleLock(): void {
    this.pendingLock = null;
  }

  forget(): void {
    this.token = null;
    this.lastHello = null;
    this.pendingLock = null;
    clearSeatToken();
  }

  leave(): void {
    this.closedByUser = true;
    this.token = null;
    this.lastHello = null;
    this.pendingLock = null;
    clearSeatToken();
    if (this.retry) clearTimeout(this.retry);
    // Tell the table this is deliberate, so the AI takes over now instead of everyone
    // waiting out the reconnect window. Queued frames are flushed before the close.
    this.transmit({ type: "leave" });
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    emit(INITIAL);
  }

  /** Pull a fresh table after the app returns. The seat token is the only credential. */
  sync(): void {
    if (this.closedByUser) return;
    if (!this.token) {
      const stored = loadSeatToken();
      if (stored) this.token = stored;
    }
    if (!this.token && !this.lastHello) return;
    const ws = this.ws;
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      this.open();
      return;
    }
    if (ws.readyState === WebSocket.OPEN && this.token) {
      this.transmit({ type: "resume", token: this.token });
    }
  }

  private reopen(): void {
    if (this.retry) clearTimeout(this.retry);
    const previous = this.ws;
    this.ws = null;
    previous?.close();
    this.open();
  }

  private open(): void {
    emit({ ...snapshot, link: "connecting" });
    const ws = new WebSocket(gameServerWs());
    this.ws = ws;
    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      emit({ ...snapshot, link: "open", error: null });
      // Say who this device is first, so the seat it is about to take is rated for it.
      const key = playerKey();
      if (key) this.transmit({ type: "identify", key });
      const name = playerNameChoice().trim();
      if (name) this.transmit({ type: "name", name });
      void currentSubscription().then((subscription) => {
        if (subscription && this.ws === ws) this.transmit({ type: "push", subscription });
      });
      if (this.token) this.transmit({ type: "resume", token: this.token });
      else if (this.lastHello) this.transmit(this.lastHello);
      if (this.pendingLock) this.transmit(this.pendingLock);
    });
    ws.addEventListener("message", (event) => {
      if (this.ws !== ws) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.data)) as unknown;
      } catch {
        return;
      }
      const message = parseServerMessage(parsed);
      if (!message) return;
      accept(message, (token) => {
        this.token = token;
      });
    });
    ws.addEventListener("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closedByUser) return;
      emit({
        ...snapshot,
        link: "closed",
        statusLine: this.token ? "Reconnecting…" : "Connection lost",
      });
      if (this.token || this.lastHello) {
        this.retry = setTimeout(() => this.open(), 1000);
      }
    });
  }

  private transmit(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }
}

const connection = new GameConnection();
let booted = false;

export function bootOnline(): void {
  if (booted) return;
  booted = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") connection.sync();
  });
  const token = loadSeatToken();
  if (!token) return;
  emit({
    ...INITIAL,
    phase: "connecting",
    link: "connecting",
    resuming: true,
    code: loadSeatCode(),
    statusLine: "Rejoining your table…",
  });
  connection.resume(token);
}

export function quickPlay(mapId: CuratedMapId): void {
  emit({
    ...INITIAL,
    phase: "connecting",
    link: "connecting",
    statusLine: "Finding a live table…",
  });
  connection.hello({ type: "quick_play", mapId });
}

export function createRoom(options: {
  mapId: CuratedMapId;
  playerCount: number;
  wildernessFog: boolean;
  cards: boolean;
}): void {
  emit({
    ...INITIAL,
    phase: "connecting",
    link: "connecting",
    statusLine: "Opening a friends table…",
  });
  connection.hello({
    type: "create_room",
    mapId: options.mapId,
    playerCount: options.playerCount,
    mode: "async",
    mutators: { wildernessFog: options.wildernessFog, cards: options.cards },
  });
}

export function joinRoom(code: string): void {
  emit({
    ...INITIAL,
    phase: "connecting",
    link: "connecting",
    code: code.toUpperCase(),
    statusLine: "Joining the table…",
  });
  connection.hello({ type: "join_room", code: code.toUpperCase() });
}

/** What this player picked on the home screen, used if they are the one who starts the war. */
let openChoice: { mapId: CuratedMapId; wildernessFog: boolean; cards: boolean } | null = null;

/** Sit down at the one shared table with whoever else is there. */
export function joinOpenTable(options: { mapId: CuratedMapId; wildernessFog: boolean; cards: boolean }): void {
  openChoice = options;
  emit({
    ...INITIAL,
    phase: "connecting",
    link: "connecting",
    statusLine: "Joining the table…",
  });
  connection.hello({ type: "join_open" });
}

/** Tell the table what to call this player. */
export function sendName(name: string): void {
  connection.say({ type: "name", name: name.trim() });
}

/** Deal the war to everyone waiting at the shared table. */
export function startOpenTable(): void {
  if (!openChoice) return;
  connection.say({
    type: "start_open",
    mapId: openChoice.mapId,
    mutators: { wildernessFog: openChoice.wildernessFog, cards: openChoice.cards },
  });
}

export function openTableMap(): CuratedMapId | null {
  return openChoice?.mapId ?? null;
}

export function leaveOnline(): void {
  connection.leave();
}

/** Flash a quick reaction to everyone at the table. */
export function sendEmote(emote: Emote): void {
  connection.say({ type: "emote", emote });
}

/** Ask the AI to play this round for a commander who has been away a while. */
export function coverSeat(playerId: PlayerId): void {
  connection.say({ type: "cover", playerId });
}

/** Turn on "tell me when it's my move". Resolves false if the browser or the player said no. */
export async function enableNotifications(): Promise<boolean> {
  const subscription = await enablePush();
  if (!subscription) return false;
  connection.say({ type: "push", subscription });
  return true;
}

export function disableNotifications(): void {
  disablePush();
  connection.say({ type: "push", subscription: null });
}

/** After the war: ask to play again with the same table. */
export function requestRematch(): void {
  connection.say({ type: "rematch" });
}

export function lockOnlineOrders(orders: unknown): void {
  connection.lock(orders);
}

export function finishOnlineReplay(): void {
  const table = snapshot.table;
  if (!table) return;
  if (table.view.winnerId !== null) {
    emit({
      ...snapshot,
      table: { ...table, screen: "victory", replayEvents: [], replayDone: true },
    });
    return;
  }
  if (table.queuedPlanning) {
    emit({
      ...snapshot,
      error: null,
      table: {
        view: table.queuedPlanning,
        screen: table.queuedPlanning.winnerId ? "victory" : "planning",
        replayEvents: [],
        queuedPlanning: null,
        replayDone: false,
        lastRound: table.lastRound,
      },
    });
    return;
  }
  emit({
    ...snapshot,
    table: { ...table, screen: "holding", replayDone: true, replayEvents: table.view.events },
  });
}

function accept(message: ServerMessage, remember: (token: string) => void): void {
  if (message.type === "error") {
    connection.settleLock();
    if (message.message === "unknown seat") {
      connection.forget();
      emit({
        ...INITIAL,
        error: "That table has already closed.",
      });
      return;
    }
    if (snapshot.phase === "connecting" || snapshot.phase === "off") {
      emit({ ...INITIAL, error: message.message });
      return;
    }
    emit({ ...snapshot, error: message.message });
    return;
  }
  if (message.type === "emote") {
    const flash: EmoteFlash = {
      id: (emoteSerial += 1),
      playerId: message.playerId,
      emote: message.emote,
      seenAt: Date.now(),
    };
    emit({ ...snapshot, emotes: [...snapshot.emotes.slice(-11), flash] });
    return;
  }
  if (message.type === "queued") {
    emit({
      ...snapshot,
      phase: "queued",
      error: null,
      resuming: false,
      statusLine: `Waiting for commanders · ${message.waiting}/${message.needed}`,
      queued: message,
      table: null,
    });
    return;
  }
  if (message.type === "room") {
    connection.rejoinWith(message.code);
    emit({
      ...snapshot,
      phase: "room",
      error: null,
      resuming: false,
      code: message.open ? null : message.code,
      room: message,
      statusLine: message.open ? "Waiting at the table" : `Share code ${message.code}`,
      table: null,
    });
    return;
  }
  remember(message.token);
  saveSeatToken(message.token, snapshot.code);
  if (message.yourOrders) connection.settleLock();
  emit({ ...snapshot, ...reduceTable(snapshot, message), error: null, resuming: false });
}

function reduceTable(
  current: OnlineSnapshot,
  view: PlayerView,
): Pick<OnlineSnapshot, "phase" | "table" | "statusLine" | "code" | "queued" | "room"> {
  const code = current.code;
  const sameMatch = current.table && current.table.view.matchId === view.matchId ? current.table : null;
  const lastRound = sameMatch?.lastRound ?? null;
  // Once this device knows the war is over, later views of the same table only carry news
  // (rematch votes, someone leaving). Keep whatever is on screen, whether that is the final
  // replay still playing or the result, instead of replaying or cutting the replay short.
  if (sameMatch && sameMatch.view.winnerId !== null && view.winnerId !== null) {
    return {
      phase: "table",
      code,
      queued: null,
      room: current.room,
      statusLine: "Campaign decided",
      table: {
        ...sameMatch,
        view: { ...view, events: sameMatch.view.events },
        queuedPlanning: sameMatch.queuedPlanning ? view : null,
      },
    };
  }
  if (view.winnerId !== null && view.phase !== "dispatch") {
    return {
      phase: "table",
      code,
      queued: null,
      room: current.room,
      statusLine: "Campaign decided",
      table: {
        view,
        screen: "victory",
        replayEvents: view.events,
        queuedPlanning: null,
        replayDone: true,
        lastRound,
      },
    };
  }
  if (view.phase === "dispatch" && view.events.length > 0) {
    const live = current.table;
    if (
      live &&
      live.screen === "replay" &&
      !live.replayDone &&
      live.view.matchId === view.matchId &&
      live.view.roundNumber === view.roundNumber
    ) {
      return {
        phase: "table",
        code,
        queued: null,
        room: current.room,
        statusLine: "Dispatch",
        table: { ...live, view },
      };
    }
    return {
      phase: "table",
      code,
      queued: null,
      room: current.room,
      statusLine: "Dispatch",
      table: {
        view,
        screen: "replay",
        replayEvents: view.events,
        queuedPlanning: null,
        replayDone: false,
        lastRound: {
          events: view.events,
          // The planning view this seat held is the board the round was fought on.
          before:
            sameMatch && sameMatch.view.phase === "planning" && sameMatch.view.roundNumber < view.roundNumber
              ? sameMatch.view
              : null,
          round: Math.max(1, view.roundNumber - 1),
        },
      },
    };
  }
  const live = current.table;
  if (live && live.screen === "replay" && !live.replayDone) {
    return {
      phase: "table",
      code,
      queued: null,
      room: current.room,
      statusLine: "Dispatch",
      table: { ...live, queuedPlanning: view },
    };
  }
  return {
    phase: "table",
    code,
    queued: null,
    room: current.room,
    statusLine: view.deadline === null ? "Async table" : "Live table",
    table: {
      view,
      screen: view.winnerId ? "victory" : "planning",
      replayEvents: [],
      queuedPlanning: null,
      replayDone: false,
      lastRound,
    },
  };
}

export function useOnlineTable(): OnlineSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
