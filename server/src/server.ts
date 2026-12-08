import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join as joinPath } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import {
  CURATED_MAP_IDS,
  DEFAULT_AI_MUTATORS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  isEmote,
  loadCuratedMap,
  type CuratedMapId,
  type Mutators,
  type PlayerId,
} from "@winter-quarters/core-sim";
import { randomRoomCode } from "./codes.js";
import {
  EMPTY_ROOM_TTL_MS,
  FINISHED_TABLE_TTL_MS,
  FRIENDS_TABLE_TTL_MS,
  GRACE_MS,
  LIVE_TABLE_TTL_MS,
  MATCH_START_COUNTDOWN_MS,
  QUICK_PLAY_MS,
} from "./constants.js";
import { AuthoritativeMatch, sendJson, type MatchSeat, type MatchSnapshot, type NoticeKind } from "./match.js";
import { createPushService, parseSubscription, type PushService, type PushSubscription } from "./push.js";
import { RatingBook, isPlayerKey, playerRef } from "./ratings.js";
import { DailyBoard, cleanName, dayOf, isDay } from "./daily.js";
import { Journal } from "./journal.js";
import type { ClientMessage, ServerMessage } from "./protocol.js";
import { resolveClientDist, serveClient } from "./static.js";

export interface GameServerOptions {
  readonly port?: number;
  readonly host?: string;
  /** Frozen clock for tests. Production leaves this unset and ticks with Date.now. */
  readonly now?: number;
  readonly autoTick?: boolean;
  readonly quickPlayMs?: number;
  readonly graceMs?: number;
  /** How long an Async Friends table holds a dropped commander's seat before the AI steps in. */
  readonly reconnectMs?: number;
  /** How long a Friends commander must be away before others may call in the AI. */
  readonly coverAfterMs?: number;
  /**
   * Folder where tables are saved so a restart does not end anyone's war. Unset: nothing is
   * saved (tests, throwaway servers).
   */
  readonly dataDir?: string;
  /** Push notifications. Defaults to a real service when `dataDir` is set; null turns them off. */
  readonly push?: PushService | null;
  /** The address push services may write to about this server (a URL or mailto:). */
  readonly pushContact?: string;
  /** Humans required to start a Live Quick Play table. The public default is 4. */
  readonly quickPlayPlayers?: number;
  /** The 3-2-1 before a full table is dealt. Zero deals at once. */
  readonly startCountdownMs?: number;
  readonly nextCode?: () => string;
  readonly nextHazardSeed?: () => number;
  /** Vite `client/dist`. When present, the same port serves the game UI. */
  readonly clientDist?: string;
  /** Called with every table the server deals. Tests use it to reach a match directly. */
  readonly onMatch?: (match: AuthoritativeMatch) => void;
}

export interface RunningServer {
  readonly port: number;
  readonly host: string;
  readonly url: string;
  readonly clientDist: string | null;
  /** Advance the authoritative clock. Live tables resolve after deadline + grace. */
  tick(now: number): void;
  /** Write the tables to disk now (they are also saved about once a second). */
  save(): void;
  close(): Promise<void>;
}

/** A commander's name as the table will see it: one line, no control characters, at most 16 characters. */
function commanderName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 16);
  return name.length > 0 ? name : null;
}

/** What the shared open table is called on the wire. Not a joinable room code. */
const OPEN_TABLE_CODE = "OPEN";

interface SeatBinding {
  match: AuthoritativeMatch;
  playerId: PlayerId;
}

interface WaitingRoom {
  code: string;
  mapId: CuratedMapId;
  playerCount: number;
  mutators: Mutators;
  live: boolean;
  sockets: WebSocket[];
  match: AuthoritativeMatch | null;
  createdAt: number;
  /** When set, the table is full and the 3-2-1 countdown is running. */
  countdownEndsAt: number | null;
  lastCountdownSec: number | null;
}

interface SavedTables {
  readonly version: 1;
  readonly matchSerial: number;
  readonly matches: readonly MatchSnapshot[];
  readonly rooms: readonly {
    readonly code: string;
    readonly mapId: CuratedMapId;
    readonly playerCount: number;
    readonly mutators: Mutators;
    readonly live: boolean;
    readonly matchId: string | null;
    readonly createdAt: number;
  }[];
}

const SAVE_EVERY_MS = 1_000;

interface QueueEntry {
  socket: WebSocket;
  mapId: CuratedMapId;
}

interface PendingQuickStart {
  mapId: CuratedMapId;
  sockets: WebSocket[];
  countdownEndsAt: number;
  lastCountdownSec: number | null;
}

/**
 * HTTP + WebSocket table server. Quick Play is a public queue with a 35s
 * clock and a 2s grace buffer. Async Friends tables use a 4-character code
 * and resolve when the last human locks in.
 */
export async function startGameServer(options: GameServerOptions = {}): Promise<RunningServer> {
  const quickPlayMs = options.quickPlayMs ?? QUICK_PLAY_MS;
  const graceMs = options.graceMs ?? GRACE_MS;
  const quickPlayPlayers = options.quickPlayPlayers ?? 4;
  const startCountdownMs = options.startCountdownMs ?? MATCH_START_COUNTDOWN_MS;
  const nextCode = options.nextCode ?? (() => randomRoomCode());
  // A fresh seed per table, so two wars never share their weather. Tests pass their own.
  const nextHazardSeed = options.nextHazardSeed ?? (() => randomInt(1, 0xffffffff));
  let now = options.now ?? Date.now();
  let matchSerial = 1;

  const matches = new Set<AuthoritativeMatch>();
  const rooms = new Map<string, WaitingRoom>();
  const queues = new Map<string, QueueEntry[]>();
  /** Everyone waiting at the one shared table, in the order they sat down. */
  const openTable: WebSocket[] = [];
  const pendingQuickStarts: PendingQuickStart[] = [];
  /** Set once someone at the open table has started the war: the 3-2-1 before it is dealt. */
  let openStart: { endsAt: number; lastSec: number; request: Record<string, unknown> } | null = null;
  const binding = new WeakMap<WebSocket, SeatBinding>();
  const host = ipv4Host(options.host ?? "127.0.0.1");
  const clientDist = resolveClientDist(options.clientDist);

  const httpServer = createServer((req, res) => {
    void handleHttp(req, res);
  });
  const wss = new WebSocketServer({ server: httpServer, host });
  wss.on("error", (error) => {
    console.error(error);
  });

  const ratings = new RatingBook(options.dataDir ? joinPath(options.dataDir, "ratings.json") : null);
  const daily = new DailyBoard(options.dataDir ? joinPath(options.dataDir, "daily.json") : null);
  const journal = new Journal(options.dataDir ? joinPath(options.dataDir, "journal.jsonl") : null);
  const push: PushService | null =
    options.push !== undefined
      ? options.push
      : options.dataDir
        ? createPushService(options.dataDir, options.pushContact ?? "https://frost.kokomo.quest")
        : null;
  /** What a connection has told us about itself before (or after) it takes a seat. */
  const callers = new WeakMap<WebSocket, { ref: string | null; push: PushSubscription | null; name?: string | null }>();

  /** Carry a connection's identity and push address onto the seat it now holds. */
  function seatCaller(socket: WebSocket, match: AuthoritativeMatch, playerId: PlayerId): void {
    binding.set(socket, { match, playerId });
    const seat = match.seats.find((entry) => entry.playerId === playerId);
    const caller = callers.get(socket);
    if (!seat || !caller) return;
    // A seat keeps the first identity it was given: a war is rated for who started it.
    if (caller.ref && seat.playerRef === null && !match.over()) seat.playerRef = caller.ref;
    if (caller.push) seat.push = caller.push;
    if (caller.name) seat.name = caller.name;
  }

  function notify(match: AuthoritativeMatch, seat: MatchSeat, kind: NoticeKind): void {
    const target = seat.push;
    if (!push || !target) return;
    const where = match.map.name;
    const message =
      kind === "over"
        ? { title: "Frost: the war is over", body: `The war on ${where} has been decided. See how it ended.` }
        : kind === "last"
          ? { title: "Frost: they are waiting on you", body: `Every other commander on ${where} has sealed their orders.` }
          : { title: "Frost: your orders are needed", body: `Round ${match.state.roundNumber} has begun on ${where}.` };
    void push
      .send(target, { ...message, tag: `frost-${match.matchId}`, url: "/" })
      .then((outcome) => {
        if (outcome === "gone" && seat.push === target) seat.push = null;
      });
  }

  /** Rate a finished war between the commanders whose devices identified themselves. */
  function settleRatings(match: AuthoritativeMatch): void {
    const rated = match.seats.filter((seat) => seat.playerRef !== null);
    if (new Set(rated.map((seat) => seat.playerRef)).size < 2) return;
    const winner = match.state.winnerId;
    const holdings = (seat: MatchSeat) => (seat.playerId === winner ? Number.POSITIVE_INFINITY : match.holdings(seat.playerId));
    const results = rated.map((seat) => ({
      ref: seat.playerRef!,
      place: 1 + rated.filter((other) => holdings(other) > holdings(seat)).length,
    }));
    const changes = ratings.settle(results);
    for (const seat of rated) {
      const change = changes.get(seat.playerRef!);
      if (change) match.ratingChanges.set(seat.playerId, change);
    }
  }

  const matchHooks = { notify, onFinish: settleRatings, ratingOf: (ref: string) => ratings.get(ref).rating };

  const saveFile = options.dataDir ? joinPath(options.dataDir, "tables.json") : null;
  let lastSaved = "";
  let lastSaveAt = Number.NEGATIVE_INFINITY;

  function restoreTables(): void {
    if (!saveFile) return;
    let saved: SavedTables;
    try {
      saved = JSON.parse(readFileSync(saveFile, "utf8")) as SavedTables;
    } catch {
      return; // First boot, or an unreadable file: start with no tables.
    }
    if (saved?.version !== 1 || !Array.isArray(saved.matches) || !Array.isArray(saved.rooms)) return;
    const byId = new Map<string, AuthoritativeMatch>();
    for (const snapshot of saved.matches) {
      try {
        if (!isCuratedMapId(snapshot.mapId)) continue;
        const match = new AuthoritativeMatch({
          matchId: snapshot.matchId,
          mapId: snapshot.mapId,
          playerCount: snapshot.playerCount,
          mutators: snapshot.mutators,
          live: snapshot.live,
          quickPlayMs,
          graceMs,
          reconnectMs: options.reconnectMs,
          coverAfterMs: options.coverAfterMs,
          now,
          hazardSeed: snapshot.state.hazardSeed,
          restore: snapshot,
          ...matchHooks,
        });
        matches.add(match);
        byId.set(match.matchId, match);
        options.onMatch?.(match);
      } catch (error) {
        console.error("could not restore table", snapshot?.matchId, error);
      }
    }
    for (const room of saved.rooms) {
      if (!isCuratedMapId(room.mapId) || typeof room.code !== "string") continue;
      const match = room.matchId ? (byId.get(room.matchId) ?? null) : null;
      if (room.matchId && !match) continue;
      rooms.set(room.code, {
        code: room.code,
        mapId: room.mapId,
        playerCount: room.playerCount,
        mutators: room.mutators,
        live: room.live,
        sockets: [],
        match,
        createdAt: room.createdAt,
        countdownEndsAt: null,
        lastCountdownSec: null,
      });
    }
    if (Number.isInteger(saved.matchSerial)) matchSerial = Math.max(matchSerial, saved.matchSerial);
  }

  function saveTables(force = false): void {
    if (!saveFile) return;
    if (!force && now - lastSaveAt < SAVE_EVERY_MS) return;
    lastSaveAt = now;
    const payload: SavedTables = {
      version: 1,
      matchSerial,
      matches: [...matches].map((match) => match.snapshot()),
      rooms: [...rooms.values()].map((room) => ({
        code: room.code,
        mapId: room.mapId,
        playerCount: room.playerCount,
        mutators: room.mutators,
        live: room.live,
        matchId: room.match?.matchId ?? null,
        createdAt: room.createdAt,
      })),
    };
    const text = JSON.stringify(payload);
    if (text === lastSaved) return;
    try {
      mkdirSync(options.dataDir!, { recursive: true });
      // Seat tokens live in this file, so only the server's own user may read it.
      writeFileSync(`${saveFile}.tmp`, text, { mode: 0o600 });
      renameSync(`${saveFile}.tmp`, saveFile);
      lastSaved = text;
    } catch (error) {
      console.error("could not save tables", error);
    }
  }

  /** Forget tables nobody is coming back to. */
  function prune(): void {
    for (const match of matches) {
      if (match.occupied()) continue;
      const idle = now - match.lastActiveAt;
      const limit = match.over() ? FINISHED_TABLE_TTL_MS : match.live ? LIVE_TABLE_TTL_MS : FRIENDS_TABLE_TTL_MS;
      if (idle <= limit) continue;
      matches.delete(match);
      for (const [code, room] of rooms) if (room.match === match) rooms.delete(code);
    }
    for (const [code, room] of rooms) {
      if (room.match || room.sockets.length > 0) continue;
      if (now - room.createdAt > EMPTY_ROOM_TTL_MS) rooms.delete(code);
    }
  }

  function handleTick(next: number): void {
    now = next;
    for (const match of matches) match.tick(now);
    for (const room of rooms.values()) {
      if (room.match || room.countdownEndsAt === null) continue;
      if (room.sockets.length < room.playerCount) {
        // Someone left during the countdown: back to waiting.
        room.countdownEndsAt = null;
        room.lastCountdownSec = null;
        broadcastRoom(room);
        continue;
      }
      const remainingMs = room.countdownEndsAt - now;
      const sec = Math.max(1, Math.ceil(remainingMs / 1000));
      if (remainingMs <= 0) {
        beginRoomMatch(room);
        continue;
      }
      if (room.lastCountdownSec !== sec) {
        room.lastCountdownSec = sec;
        broadcastRoom(room);
      }
    }
    for (let index = pendingQuickStarts.length - 1; index >= 0; index -= 1) {
      const pending = pendingQuickStarts[index]!;
      const remainingMs = pending.countdownEndsAt - now;
      const sec = Math.max(1, Math.ceil(remainingMs / 1000));
      if (remainingMs <= 0) {
        pendingQuickStarts.splice(index, 1);
        beginQuickMatch(pending.mapId, pending.sockets);
        continue;
      }
      if (pending.lastCountdownSec !== sec) {
        pending.lastCountdownSec = sec;
        broadcastQueued(pending.mapId, pending.sockets.length, quickPlayPlayers, sec);
      }
    }
    if (openStart) {
      const remainingMs = openStart.endsAt - now;
      const sec = Math.max(1, Math.ceil(remainingMs / 1000));
      if (remainingMs <= 0) {
        const request = openStart.request;
        openStart = null;
        const error = dealOpenTable(request);
        if (error) {
          for (const waiting of openTable) sendJson(waiting, { type: "error", message: error });
          announceOpenTable();
        }
      } else if (openStart.lastSec !== sec) {
        openStart.lastSec = sec;
        announceOpenTable();
      }
    }
    prune();
    saveTables();
  }

  restoreTables();

  const timer =
    options.autoTick === false
      ? null
      : setInterval(() => handleTick(Date.now()), 200);
  timer?.unref();

  async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/health") {
        return json(res, 200, { ok: true, quickPlayMs: QUICK_PLAY_MS, graceMs: GRACE_MS });
      }
      if (req.method === "POST" && url.pathname === "/rooms") {
        const body = await readJson(req);
        const room = openRoom(body);
        if (typeof room === "string") return json(res, 400, { error: room });
        return json(res, 201, {
          code: room.code,
          mapId: room.mapId,
          playerCount: room.playerCount,
          mode: room.live ? "live" : "async",
        });
      }
      if (req.method === "GET" && url.pathname === "/push/key") {
        return json(res, 200, { key: push?.publicKey ?? null });
      }
      if (req.method === "POST" && url.pathname === "/rating") {
        const body = await readJson(req);
        const key = isRecord(body) ? body["key"] : null;
        if (!isPlayerKey(key)) return json(res, 400, { error: "key is required" });
        return json(res, 200, ratings.get(playerRef(key)));
      }
      if (req.method === "POST" && url.pathname === "/log") {
        const body = await readJson(req);
        const lines = isRecord(body) && Array.isArray(body["lines"]) ? body["lines"] : [];
        return json(res, 200, { kept: journal.write(lines) });
      }
      if (req.method === "POST" && url.pathname === "/daily") {
        // One route for reading the board and for entering a result, so a key never rides in a URL.
        const body = await readJson(req);
        const input = isRecord(body) ? body : {};
        const day = isDay(input["day"]) ? input["day"] : dayOf(Date.now());
        const ref = isPlayerKey(input["key"]) ? playerRef(input["key"]) : null;
        let kept = false;
        const result = isRecord(input["result"]) ? input["result"] : null;
        if (result && ref && daily.accepts(day, Date.now())) {
          const rounds = result["rounds"];
          const land = result["land"];
          if (typeof rounds === "number" && Number.isInteger(rounds) && rounds >= 1 && rounds <= 40 &&
              typeof land === "number" && Number.isInteger(land) && land >= 0 && land <= 200) {
            kept = daily.submit(day, ref, {
              name: cleanName(result["name"], "Commander"),
              title: cleanName(result["title"], ""),
              won: result["won"] === true,
              rounds,
              land,
              at: Date.now(),
            });
          }
        }
        return json(res, 200, { day, kept, ...daily.board(day, ref) });
      }
      const roomMatch = url.pathname.match(/^\/rooms\/([A-Za-z0-9]{4})$/);
      if (req.method === "GET" && roomMatch) {
        const room = rooms.get(roomMatch[1]!.toUpperCase());
        if (!room) return json(res, 404, { error: "unknown room" });
        return json(res, 200, {
          code: room.code,
          mapId: room.mapId,
          playerCount: room.playerCount,
          seated: room.match ? room.match.seats.filter((seat) => seat.connected).length : room.sockets.length,
          needed: room.playerCount,
        });
      }
      if (clientDist && serveClient(clientDist, req, res, url.pathname)) return;
      json(res, 404, { error: "not found" });
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    }
  }

  function openRoom(body: unknown): WaitingRoom | string {
    if (!isRecord(body)) return "expected a JSON object";
    const mapId = body["mapId"];
    if (!isCuratedMapId(mapId)) return "unknown map";
    const playerCount = body["playerCount"];
    if (typeof playerCount !== "number" || !Number.isInteger(playerCount)) return "playerCount is required";
    if (playerCount < MIN_PLAYERS || playerCount > MAX_PLAYERS) {
      return `playerCount must be ${MIN_PLAYERS} to ${MAX_PLAYERS}`;
    }
    const map = loadCuratedMap(mapId);
    if (!map.spawnLayouts.some((layout) => layout.playerCount === playerCount)) {
      return `no ${playerCount}-player layout on ${mapId}`;
    }
    const mode = body["mode"] === "live" ? "live" : "async";
    const mutators = mergeMutators(body["mutators"]);
    let code = nextCode().toUpperCase();
    for (let attempt = 0; attempt < 8 && rooms.has(code); attempt += 1) code = nextCode().toUpperCase();
    if (rooms.has(code)) return "could not allocate a room code";
    if (code.length !== 4) return "room codes must be 4 characters";
    const room: WaitingRoom = {
      code,
      mapId,
      playerCount,
      mutators,
      live: mode === "live",
      sockets: [],
      match: null,
      createdAt: now,
      countdownEndsAt: null,
      lastCountdownSec: null,
    };
    rooms.set(code, room);
    return room;
  }

  wss.on("connection", (socket) => {
    socket.on("message", (raw) => {
      let message: unknown;
      try {
        message = JSON.parse(String(raw));
      } catch {
        sendJson(socket, { type: "error", message: "invalid JSON" } satisfies ServerMessage);
        return;
      }
      handleSocket(socket, message);
    });
    socket.on("close", () => {
      const seat = binding.get(socket);
      if (!seat) {
        for (const queue of queues.values()) {
          const index = queue.findIndex((entry) => entry.socket === socket);
          if (index >= 0) queue.splice(index, 1);
        }
        for (const room of rooms.values()) {
          if (!room.sockets.includes(socket)) continue;
          room.sockets = room.sockets.filter((waiting) => waiting !== socket);
          if (!room.match) {
            room.countdownEndsAt = null;
            room.lastCountdownSec = null;
            broadcastRoom(room);
          }
        }
        for (let index = pendingQuickStarts.length - 1; index >= 0; index -= 1) {
          const pending = pendingQuickStarts[index]!;
          if (!pending.sockets.includes(socket)) continue;
          // A commander left during the countdown: the rest go back to the front of the queue.
          pendingQuickStarts.splice(index, 1);
          const queue = queues.get(pending.mapId) ?? [];
          const rest = pending.sockets.filter((waiting) => waiting !== socket);
          queue.unshift(...rest.map((waiting) => ({ socket: waiting, mapId: pending.mapId })));
          queues.set(pending.mapId, queue);
          broadcastQueued(pending.mapId, queue.length, quickPlayPlayers, null);
        }
        const at = openTable.indexOf(socket);
        if (at >= 0) {
          openTable.splice(at, 1);
          announceOpenTable();
        }
        return;
      }
      if (seat.match.seatBySocket(socket)?.playerId === seat.playerId) {
        seat.match.disconnect(seat.playerId, now);
        maybeRematch(seat.match);
      }
    });
  });

  function handleSocket(socket: WebSocket, message: unknown): void {
    if (!isRecord(message) || typeof message["type"] !== "string") {
      sendJson(socket, { type: "error", message: "unknown message" });
      return;
    }
    const type = message["type"];
    if (type === "name") {
      const caller = callers.get(socket) ?? { ref: null, push: null };
      callers.set(socket, caller);
      caller.name = commanderName(message["name"]);
      const held = binding.get(socket);
      const seat = held?.match.seatBySocket(socket);
      if (held && seat && seat.playerId === held.playerId) {
        seat.name = caller.name;
        held.match.publish(held.match.phase);
      }
      if (openTable.includes(socket)) announceOpenTable();
      return;
    }
    if (type === "identify" || type === "push") {
      const caller = callers.get(socket) ?? { ref: null, push: null };
      callers.set(socket, caller);
      const held = binding.get(socket);
      const seat = held?.match.seatBySocket(socket);
      if (type === "identify") {
        const key = message["key"];
        if (!isPlayerKey(key)) {
          sendJson(socket, { type: "error", message: "key is required" });
          return;
        }
        caller.ref = playerRef(key);
        // A seat keeps the first identity it was given: a war is rated for who started it.
        if (held && seat && seat.playerRef === null && !held.match.over()) {
          seat.playerRef = caller.ref;
          held.match.publish(held.match.phase);
        }
        return;
      }
      const raw = message["subscription"];
      const subscription = raw === null ? null : parseSubscription(raw);
      if (raw !== null && !subscription) {
        sendJson(socket, { type: "error", message: "that push subscription is not one this server can use" });
        return;
      }
      caller.push = subscription;
      if (held && seat) {
        seat.push = subscription;
        sendJson(socket, held.match.view(seat.playerId));
      }
      return;
    }
    if (type === "resume") {
      const token = message["token"];
      if (typeof token !== "string") {
        sendJson(socket, { type: "error", message: "token is required" });
        return;
      }
      for (const match of matches) {
        const seat = match.seatByToken(token);
        if (!seat) continue;
        const previous = seat.socket;
        seatCaller(socket, match, seat.playerId);
        match.resume(seat.playerId, socket, now);
        if (previous && previous !== socket) {
          binding.delete(previous);
          previous.close();
        }
        return;
      }
      sendJson(socket, { type: "error", message: "unknown seat" });
      return;
    }
    if (type === "leave") {
      // Leaving on purpose gives the seat up at once; a dropped socket gets a reconnect window.
      const seat = binding.get(socket);
      if (seat && seat.match.seatBySocket(socket)?.playerId === seat.playerId) {
        binding.delete(socket);
        seat.match.leave(seat.playerId, now);
        maybeRematch(seat.match);
      }
      return;
    }
    if (binding.get(socket) && (type === "emote" || type === "rematch" || type === "cover")) {
      const seat = binding.get(socket)!;
      if (seat.match.seatBySocket(socket)?.playerId !== seat.playerId) return;
      if (type === "cover") {
        const target = message["playerId"];
        const error =
          typeof target === "string"
            ? seat.match.cover(seat.playerId, target as PlayerId, now)
            : "playerId is required";
        if (error) sendJson(socket, { type: "error", message: error });
        return;
      }
      if (type === "emote") {
        const emote = message["emote"];
        if (!isEmote(emote)) {
          sendJson(socket, { type: "error", message: "unknown emote" });
          return;
        }
        const error = seat.match.emote(seat.playerId, emote, now);
        if (error) sendJson(socket, { type: "error", message: error });
        return;
      }
      const error = seat.match.voteRematch(seat.playerId);
      if (error) sendJson(socket, { type: "error", message: error });
      else maybeRematch(seat.match);
      return;
    }
    if (binding.get(socket) && type === "lock_orders") {
      const seat = binding.get(socket)!;
      if (seat.match.seatBySocket(socket)?.playerId !== seat.playerId) {
        sendJson(socket, { type: "error", message: "this seat is attached to another connection" });
        return;
      }
      const error = seat.match.lock(seat.playerId, message["orders"], now);
      if (error) sendJson(socket, { type: "error", message: error });
      return;
    }
    if (type === "quick_play") {
      const mapId = message["mapId"];
      if (!isCuratedMapId(mapId)) {
        sendJson(socket, { type: "error", message: "unknown map" });
        return;
      }
      enqueue(socket, mapId);
      return;
    }
    if (type === "create_room") {
      const room = openRoom(message);
      if (typeof room === "string") {
        sendJson(socket, { type: "error", message: room });
        return;
      }
      joinRoom(socket, room);
      return;
    }
    if (type === "join_room") {
      const code = typeof message["code"] === "string" ? message["code"].toUpperCase() : "";
      const room = rooms.get(code);
      if (!room) {
        sendJson(socket, { type: "error", message: "unknown room" });
        return;
      }
      joinRoom(socket, room);
      return;
    }
    if (type === "join_open") {
      if (binding.get(socket)) return;
      if (!openTable.includes(socket)) openTable.push(socket);
      announceOpenTable();
      return;
    }
    if (type === "start_open") {
      if (openStart) return;
      const error = openTable.includes(socket) ? planOpenTable(message).error : "sit down at the table first";
      if (error) {
        sendJson(socket, { type: "error", message: error });
        return;
      }
      if (startCountdownMs <= 0) {
        dealOpenTable(message);
        return;
      }
      openStart = { endsAt: now + startCountdownMs, lastSec: Math.ceil(startCountdownMs / 1000), request: message };
      announceOpenTable();
      return;
    }
    sendJson(socket, { type: "error", message: "unknown message" });
  }

  /** Tell everyone at the open table how many commanders are waiting. */
  function announceOpenTable(): void {
    for (const waiting of openTable) {
      sendJson(waiting, {
        type: "room",
        code: OPEN_TABLE_CODE,
        mapId: "",
        playerCount: MAX_PLAYERS,
        seated: openTable.length,
        open: true,
        countdown: openStart ? Math.max(1, Math.ceil((openStart.endsAt - now) / 1000)) : null,
        names: openTable.map((entry) => callers.get(entry)?.name ?? null),
      } satisfies ServerMessage);
    }
  }

  /**
   * Which map a war for everyone now at the open table would be played on. The map the
   * starter asked for is used when it seats that many; otherwise the first map that does.
   */
  function planOpenTable(
    message: Record<string, unknown>,
  ): { error: string } | { error: null; mapId: CuratedMapId; seats: number } {
    const humans = openTable.length;
    if (humans < 2) return { error: "wait for another commander to arrive" };
    if (humans > MAX_PLAYERS) return { error: `the table seats at most ${MAX_PLAYERS}` };
    const seatsOn = (id: CuratedMapId): number | null => {
      const sizes = loadCuratedMap(id)
        .spawnLayouts.map((layout) => layout.playerCount)
        .filter((n) => n >= humans && n <= MAX_PLAYERS)
        .sort((a, b) => a - b);
      return sizes[0] ?? null;
    };
    const asked = message["mapId"];
    const order = [...(isCuratedMapId(asked) ? [asked] : []), ...CURATED_MAP_IDS];
    const mapId = order.find((id) => seatsOn(id) !== null);
    if (mapId === undefined) return { error: `no map seats ${humans} commanders` };
    return { error: null, mapId, seats: seatsOn(mapId)! };
  }

  /**
   * Deal a war to everyone at the open table once the countdown ends. Whoever arrived or
   * left during it is counted; spare seats go to the AI.
   */
  function dealOpenTable(message: Record<string, unknown>): string | null {
    const plan = planOpenTable(message);
    if (plan.error !== null) return plan.error;
    const match = createMatch(plan.mapId, plan.seats, mergeMutators(message["mutators"]), false);
    const starters = openTable.splice(0, openTable.length);
    starters.forEach((waiting, index) => {
      const seat = match.bind(index, waiting);
      seatCaller(waiting, match, seat.playerId);
    });
    for (const seat of match.seats.slice(starters.length)) match.botSeat(seat.playerId);
    match.publish("planning");
    return null;
  }

  function enqueue(socket: WebSocket, mapId: CuratedMapId): void {
    const queue = queues.get(mapId) ?? [];
    if (!queue.some((entry) => entry.socket === socket)) queue.push({ socket, mapId });
    queues.set(mapId, queue);
    if (queue.length < quickPlayPlayers) {
      broadcastQueued(mapId, queue.length, quickPlayPlayers, null);
      return;
    }
    const starters = queue.splice(0, quickPlayPlayers).map((entry) => entry.socket);
    if (startCountdownMs <= 0) {
      beginQuickMatch(mapId, starters);
      return;
    }
    const pending: PendingQuickStart = {
      mapId,
      sockets: starters,
      countdownEndsAt: now + startCountdownMs,
      lastCountdownSec: Math.ceil(startCountdownMs / 1000),
    };
    pendingQuickStarts.push(pending);
    broadcastQueued(mapId, starters.length, quickPlayPlayers, pending.lastCountdownSec);
  }

  function beginQuickMatch(mapId: CuratedMapId, sockets: readonly WebSocket[]): void {
    const match = createMatch(mapId, quickPlayPlayers, { ...DEFAULT_AI_MUTATORS }, true);
    sockets.forEach((socket, index) => {
      const seat = match.bind(index, socket);
      seatCaller(socket, match, seat.playerId);
    });
    match.publish("planning");
  }

  function broadcastQueued(
    mapId: string,
    waiting: number,
    needed: number,
    countdown: number | null,
  ): void {
    const message = {
      type: "queued",
      mapId,
      waiting,
      needed,
      countdown,
    } satisfies ServerMessage;
    const queue = queues.get(mapId) ?? [];
    for (const entry of queue) sendJson(entry.socket, message);
    for (const pending of pendingQuickStarts) {
      if (pending.mapId !== mapId) continue;
      for (const socket of pending.sockets) sendJson(socket, message);
    }
  }

  function joinRoom(socket: WebSocket, room: WaitingRoom): void {
    if (room.match) {
      // The war has begun. Someone arriving with the code now is a commander coming back
      // on a device that has no seat key (a new phone, cleared storage): seat them where
      // one is missing.
      const seat = binding.get(socket) ? null : room.match.claimVacantSeat();
      if (!seat) {
        sendJson(socket, {
          type: "error",
          message: room.match.over() ? "that war is already over" : "room is already full",
        });
        return;
      }
      seatCaller(socket, room.match, seat.playerId);
      room.match.resume(seat.playerId, socket, now);
      return;
    }
    if (room.countdownEndsAt !== null) {
      sendJson(socket, { type: "error", message: "room is already full" });
      return;
    }
    if (room.sockets.includes(socket)) return;
    if (room.sockets.length >= room.playerCount) {
      sendJson(socket, { type: "error", message: "room is already full" });
      return;
    }
    room.sockets.push(socket);
    broadcastRoom(room);
    if (room.sockets.length < room.playerCount) return;
    if (startCountdownMs <= 0) {
      beginRoomMatch(room);
      return;
    }
    room.countdownEndsAt = now + startCountdownMs;
    room.lastCountdownSec = Math.ceil(startCountdownMs / 1000);
    broadcastRoom(room);
  }

  function beginRoomMatch(room: WaitingRoom): void {
    if (room.match) return;
    room.countdownEndsAt = null;
    room.lastCountdownSec = null;
    const match = createMatch(room.mapId, room.playerCount, room.mutators, room.live);
    room.match = match;
    room.sockets.forEach((waiting, index) => {
      const seat = match.bind(index, waiting);
      seatCaller(waiting, match, seat.playerId);
    });
    match.publish("planning");
  }

  /**
   * Once everyone still connected to a finished table has asked, deal a fresh war with the
   * same map, size and rules. Voters keep their order; any seat whose commander left goes
   * to the defensive AI. The old table is retired.
   */
  function maybeRematch(old: AuthoritativeMatch): void {
    if (!matches.has(old) || !old.rematchReady()) return;
    const voters = old.seats.filter(
      (seat) => seat.connected && seat.socket && old.rematchVotes.has(seat.playerId),
    );
    if (voters.length === 0) return;
    const match = createMatch(old.mapId, old.playerCount, old.mutators, old.live);
    voters.forEach((seat, index) => {
      const fresh = match.bind(index, seat.socket!);
      seatCaller(seat.socket!, match, fresh.playerId);
    });
    for (const seat of match.seats.slice(voters.length)) match.botSeat(seat.playerId);
    for (const room of rooms.values()) if (room.match === old) room.match = match;
    matches.delete(old);
    match.publish("planning");
  }

  function broadcastRoom(room: WaitingRoom): void {
    const countdown =
      room.countdownEndsAt === null
        ? null
        : Math.max(1, Math.ceil((room.countdownEndsAt - now) / 1000));
    const message = {
      type: "room",
      code: room.code,
      mapId: room.mapId,
      playerCount: room.playerCount,
      seated: room.sockets.length,
      countdown: room.countdownEndsAt === null ? null : countdown,
    } satisfies ServerMessage;
    for (const socket of room.sockets) sendJson(socket, message);
  }

  function createMatch(
    mapId: CuratedMapId,
    playerCount: number,
    mutators: Mutators,
    live: boolean,
  ): AuthoritativeMatch {
    const match = new AuthoritativeMatch({
      matchId: `m${matchSerial++}`,
      mapId,
      playerCount,
      mutators,
      live,
      quickPlayMs,
      graceMs,
      reconnectMs: options.reconnectMs,
      coverAfterMs: options.coverAfterMs,
      now,
      hazardSeed: nextHazardSeed(),
      ...matchHooks,
    });
    matches.add(match);
    options.onMatch?.(match);
    return match;
  }

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(options.port ?? 0, host, () => resolve());
  });
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const advertise = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;

  return {
    port,
    host,
    url: `http://${advertise}:${port}`,
    clientDist,
    tick: handleTick,
    save: () => saveTables(true),
    async close() {
      if (timer) clearInterval(timer);
      saveTables(true);
      for (const client of wss.clients) client.close();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

/** Node cannot resolve bracketed `[::]`. Bind the IPv4 any-address instead. */
export function ipv4Host(value: string | undefined): string {
  const host = value?.trim();
  if (!host || host === "::" || host === "[::]") return "0.0.0.0";
  return host;
}

function mergeMutators(value: unknown): Mutators {
  const base = { ...DEFAULT_AI_MUTATORS };
  if (!isRecord(value)) return base;
  for (const key of ["blizzards", "freezingRivers", "shiftingBlockades", "wildernessFog", "longWinter", "cards"] as const) {
    const flag = value[key];
    if (typeof flag === "boolean") base[key] = flag;
  }
  return base;
}

function isCuratedMapId(value: unknown): value is CuratedMapId {
  return typeof value === "string" && (CURATED_MAP_IDS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      if (chunks.reduce((sum, part) => sum + part.length, 0) > 100_000) {
        reject(new Error("body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (text.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text) as unknown);
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}
