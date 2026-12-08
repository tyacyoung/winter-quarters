import {
  STARTING_NEUTRAL_TROOPS,
  STARTING_PLAYER_TROOPS,
  loadCuratedMap,
} from "@winter-quarters/core-sim";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GRACE_MS, MATCH_START_COUNTDOWN_MS, QUICK_PLAY_MS } from "./constants.js";
import type { AuthoritativeMatch } from "./match.js";
import type { PlayerView, ServerMessage } from "./protocol.js";
import { startGameServer, type RunningServer } from "./server.js";
import { serveClient } from "./static.js";

const servers: RunningServer[] = [];

afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});

describe("multiplayer server", () => {
  it("binds IPv4 when asked for the IPv6 any-address", async () => {
    for (const requested of ["::", "[::]"]) {
      const server = await listen({ host: requested });
      expect(server.host).toBe("0.0.0.0");
      const health = await fetch(`${server.url}/health`);
      expect(health.status).toBe(200);
    }
  });

  it("uses a 35s Quick Play clock and a 2s grace buffer", async () => {
    const server = await listen();
    const health = await fetch(`${server.url}/health`).then((res) => res.json() as Promise<{ quickPlayMs: number; graceMs: number }>);
    expect(health.quickPlayMs).toBe(QUICK_PLAY_MS);
    expect(health.graceMs).toBe(GRACE_MS);
    expect(QUICK_PLAY_MS).toBe(35_000);
    expect(GRACE_MS).toBe(2_000);
  });

  it("hides locked orders until both players lock in, then broadcasts dispatch", async () => {
    const server = await listen();
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    expect(created.code).toHaveLength(4);

    const listing = await fetch(`${server.url}/rooms/${created.code}`).then((res) => res.json() as Promise<Record<string, unknown>>);
    expect(JSON.stringify(listing)).not.toContain("tacticalOrders");
    expect(JSON.stringify(listing)).not.toContain("reinforcements");

    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    const viewB = await b.state();
    expect(viewA.you).not.toBe(viewB.you);
    expect(viewA.phase).toBe("planning");
    expect(viewA.yourOrders).toBeNull();

    const mine = viewA.territories.find((territory) => territory.ownerId === viewA.you);
    expect(mine?.troopCount).toBe(STARTING_PLAYER_TROOPS);
    a.send({
      type: "lock_orders",
      orders: {
        playerId: viewA.you,
        roundNumber: viewA.roundNumber,
        reinforcements: [{ territoryId: mine!.territoryId, troopCount: viewA.income }],
        tacticalOrders: [{ type: "entrench", territoryId: mine!.territoryId }],
        mapPings: [],
      },
    });
    const locked = await a.state();
    expect(locked.yourOrders?.tacticalOrders).toEqual([
      { type: "entrench", territoryId: mine!.territoryId },
    ]);

    const leaked = b.messages.some((message) => {
      const text = JSON.stringify(message);
      return text.includes("tacticalOrders") || text.includes("reinforcements");
    });
    expect(leaked).toBe(false);
    const seen = await b.state();
    expect(seen.seats.find((seat) => seat.playerId === viewA.you)?.locked).toBe(true);
    expect(seen.yourOrders).toBeNull();

    const enemyHome = viewB.territories.find((territory) => territory.ownerId === viewB.you);
    b.send({
      type: "lock_orders",
      orders: {
        playerId: viewB.you,
        roundNumber: viewB.roundNumber,
        reinforcements: [{ territoryId: enemyHome!.territoryId, troopCount: viewB.income }],
        tacticalOrders: [],
        mapPings: [],
      },
    });
    const dispatchA = (await a.message((message) => message.type === "state" && message.events.length > 0)) as PlayerView;
    const dispatchB = (await b.message((message) => message.type === "state" && message.events.length > 0)) as PlayerView;
    expect(dispatchA.phase).toBe("dispatch");
    expect(dispatchB.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(dispatchB)).not.toContain("tacticalOrders");
    expect(dispatchA.events.some((event) => event.type === "EVENT_ENTRENCH" && event.playerId === viewA.you)).toBe(true);
    expect(dispatchB.yourOrders).toBeNull();
  });

  it("scrubs non-adjacent troop counts to Low/Med/High when Wilderness Fog is on", async () => {
    const server = await listen();
    const created = await postRoom(server, {
      mapId: "the-crossing",
      playerCount: 2,
      mutators: { wildernessFog: true },
    });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const view = await a.state();
    expect(view.mutators.wildernessFog).toBe(true);

    const map = loadCuratedMap("the-crossing");
    const owned = new Set(
      view.territories.filter((territory) => territory.ownerId === view.you).map((territory) => territory.territoryId),
    );
    const bordered = new Set<string>();
    for (const edge of map.edges) {
      if (owned.has(edge.fromId)) bordered.add(edge.toId);
      if (owned.has(edge.toId)) bordered.add(edge.fromId);
    }

    const own = view.territories.find((territory) => territory.ownerId === view.you);
    expect(own?.troopCount).toBe(STARTING_PLAYER_TROOPS);
    expect(own?.fog).toBeNull();

    const farEnemy = view.territories.find(
      (territory) =>
        territory.ownerId !== null &&
        territory.ownerId !== view.you &&
        !bordered.has(territory.territoryId),
    );
    expect(farEnemy).toBeDefined();
    expect(farEnemy?.troopCount).toBeNull();
    expect(farEnemy?.fog).toBe("med");

    const near = view.territories.find(
      (territory) => territory.ownerId !== view.you && bordered.has(territory.territoryId),
    );
    expect(near?.troopCount).toBe(STARTING_NEUTRAL_TROOPS);
    expect(near?.fog).toBeNull();

    const other = await b.state();
    const otherFar = other.territories.find((territory) => territory.territoryId === farEnemy?.territoryId);
    expect(otherFar?.troopCount).toBe(STARTING_PLAYER_TROOPS);
    expect(otherFar?.fog).toBeNull();
  });

  it("holds a dropped Friends seat, then hands it to the defensive AI and resolves the round", async () => {
    const server = await listen({ reconnectMs: 1_000 });
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    const viewB = await b.state();
    b.ws.close();

    // The seat is marked away but stays the commander's own while the window is open.
    const held = (await a.message(
      (message) =>
        message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && !seat.connected),
    )) as PlayerView;
    expect(held.seats.find((seat) => seat.playerId === viewB.you)?.controlledBy).toBe("human");

    const mine = viewA.territories.find((territory) => territory.ownerId === viewA.you);
    a.send({
      type: "lock_orders",
      orders: {
        playerId: viewA.you,
        roundNumber: viewA.roundNumber,
        reinforcements: [{ territoryId: mine!.territoryId, troopCount: viewA.income }],
        tacticalOrders: [],
        mapPings: [],
      },
    });
    // The table waits for the missing commander instead of playing their turn for them.
    const sealed = (await a.message((message) => message.type === "state" && message.yourOrders !== null)) as PlayerView;
    expect(sealed.events).toEqual([]);
    expect(sealed.roundNumber).toBe(viewA.roundNumber);
    server.tick(500);

    server.tick(1_001);
    const dispatch = (await a.message((message) => message.type === "state" && message.events.length > 0)) as PlayerView;
    expect(dispatch.seats.find((seat) => seat.playerId === viewB.you)?.controlledBy).toBe("bot");
    expect(
      dispatch.events.some((event) => event.type === "EVENT_REINFORCE" && event.playerId === viewB.you),
    ).toBe(true);
    expect(JSON.stringify(dispatch)).not.toContain("tacticalOrders");
  });

  it("syncs the full table when a disconnected player resumes with their token", async () => {
    const server = await listen();
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    const viewB = await b.state();
    b.ws.close();
    await a.message(
      (message) =>
        message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && !seat.connected),
    );

    const resumed = await connect(server);
    resumed.send({ type: "resume", token: viewB.token });
    const back = await resumed.state();
    expect(back.you).toBe(viewB.you);
    expect(back.matchId).toBe(viewA.matchId);
    expect(back.territories.length).toBe(viewB.territories.length);
    expect(back.seats.find((seat) => seat.playerId === viewB.you)?.controlledBy).toBe("human");
    expect(back.yourOrders).toBeNull();

    const seen = (await a.message(
      (message) =>
        message.type === "state" &&
        message.seats.some((seat) => seat.playerId === viewB.you && seat.controlledBy === "human" && seat.connected),
    )) as PlayerView;
    expect(seen.token).toBe(viewA.token);
    expect(seen.yourOrders).toBeNull();
  });

  it("puts every table back after a restart, and the same seat keys still work", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "frost-tables-"));
    try {
      const first = await listen({ dataDir });
      const created = await postRoom(first, { mapId: "the-crossing", playerCount: 2 });
      const [a, b] = await Promise.all([connect(first), connect(first)]);
      a.send({ type: "join_room", code: created.code });
      b.send({ type: "join_room", code: created.code });
      const viewA = await a.state();
      const viewB = await b.state();
      for (const [socket, view] of [[a, viewA], [b, viewB]] as const) {
        const mine = view.territories.find((territory) => territory.ownerId === view.you);
        socket.send({
          type: "lock_orders",
          orders: {
            playerId: view.you,
            roundNumber: view.roundNumber,
            reinforcements: [{ territoryId: mine!.territoryId, troopCount: view.income }],
            tacticalOrders: [],
            mapPings: [],
          },
        });
      }
      const next = (await a.message(
        (message) => message.type === "state" && message.phase === "planning" && message.roundNumber === viewA.roundNumber + 1,
      )) as PlayerView;
      // A second room that nobody has filled yet must survive too.
      const waiting = await postRoom(first, { mapId: "iron-pass", playerCount: 2 });
      servers.splice(servers.indexOf(first), 1);
      await first.close();

      const second = await listen({ dataDir });
      const back = await connect(second);
      back.send({ type: "resume", token: viewB.token });
      const resumed = await back.state();
      expect(resumed.you).toBe(viewB.you);
      expect(resumed.matchId).toBe(viewA.matchId);
      expect(resumed.roundNumber).toBe(next.roundNumber);
      expect(resumed.territories.find((t) => t.ownerId === viewB.you)).toBeDefined();
      // The other commander has not come back yet: their seat is held, not given to the AI.
      const other = resumed.seats.find((seat) => seat.playerId === viewA.you);
      expect(other?.controlledBy).toBe("human");
      expect(other?.away).toBe(true);

      const listing = await fetch(`${second.url}/rooms/${waiting.code}`);
      expect(listing.status).toBe(200);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("seats a commander who comes back with only the room code", async () => {
    const server = await listen();
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    await a.state();
    const viewB = await b.state();

    // While both are present, the code lets nobody else in.
    const stranger = await connect(server);
    stranger.send({ type: "join_room", code: created.code });
    const refused = await stranger.message((message) => message.type === "error");
    expect(refused).toMatchObject({ message: "room is already full" });

    b.ws.close();
    await a.message(
      (message) => message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && seat.away),
    );
    const newPhone = await connect(server);
    newPhone.send({ type: "join_room", code: created.code });
    const back = await newPhone.state();
    expect(back.you).toBe(viewB.you);
    expect(back.token).not.toBe(viewB.token);

    // The key from the lost device no longer opens the seat.
    const oldPhone = await connect(server);
    oldPhone.send({ type: "resume", token: viewB.token });
    expect(await oldPhone.message((message) => message.type === "error")).toMatchObject({ message: "unknown seat" });
  });

  it("lets the table call in the AI for a commander who has been away a while", async () => {
    const server = await listen({ coverAfterMs: 1_000 });
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    const viewB = await b.state();
    b.ws.close();
    await a.message(
      (message) => message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && seat.away),
    );

    a.send({ type: "cover", playerId: viewB.you });
    expect(await a.message((message) => message.type === "error")).toMatchObject({
      message: "give them a little longer to come back",
    });

    server.tick(1_500);
    await a.message(
      (message) => message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && seat.coverable),
    );
    a.send({ type: "cover", playerId: viewB.you });
    const covered = (await a.message(
      (message) =>
        message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && seat.controlledBy === "bot"),
    )) as PlayerView;
    expect(covered.seats.find((seat) => seat.playerId === viewB.you)?.away).toBe(false);

    // They get the seat back the moment they return.
    const back = await connect(server);
    back.send({ type: "resume", token: viewB.token });
    const resumed = await back.state();
    expect(resumed.seats.find((seat) => seat.playerId === viewB.you)?.controlledBy).toBe("human");
    expect(viewA.matchId).toBe(resumed.matchId);
  });

  it("hands the seat over at once when a commander leaves on purpose", async () => {
    const server = await listen();
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    await a.state();
    const viewB = await b.state();
    b.send({ type: "leave" });

    const taken = (await a.message(
      (message) =>
        message.type === "state" &&
        message.seats.some((seat) => seat.playerId === viewB.you && seat.controlledBy === "bot" && !seat.connected),
    )) as PlayerView;
    expect(taken.seats.find((seat) => seat.playerId === viewB.you)?.controlledBy).toBe("bot");
  });

  it("relays emotes to the whole table, with a cooldown", async () => {
    const server = await listen();
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    await b.state();
    a.send({ type: "emote", emote: "salute" });
    a.send({ type: "emote", emote: "laugh" });
    const got = (await b.message((message) => message.type === "emote")) as Extract<ServerMessage, { type: "emote" }>;
    expect(got.playerId).toBe(viewA.you);
    expect(got.emote).toBe("salute");
    await a.message((message) => message.type === "emote");
    a.send({ type: "emote", emote: "not-a-thing" });
    expect(await a.message((message) => message.type === "error")).toMatchObject({ message: "unknown emote" });
    // The second emote fell inside the cooldown and was dropped.
    expect(b.messages.filter((message) => message.type === "emote")).toHaveLength(1);
  });

  it("deals a fresh war to the same table when everyone asks for a rematch", async () => {
    const dealt: AuthoritativeMatch[] = [];
    const server = await listen({ onMatch: (match) => dealt.push(match) });
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const first = await a.state();
    await b.state();
    const old = dealt[0]!;
    old.state = { ...old.state, winnerId: first.you };
    old.publish("planning");
    const over = await a.message((message) => message.type === "state" && message.winnerId !== null);
    expect((over as PlayerView).recap).not.toBeNull();

    a.send({ type: "rematch" });
    const voted = (await b.message(
      (message) => message.type === "state" && message.rematchVotes.length === 1,
    )) as PlayerView;
    expect(voted.rematchVotes).toEqual([first.you]);
    b.send({ type: "rematch" });

    const fresh = (await a.message(
      (message) => message.type === "state" && message.matchId !== first.matchId,
    )) as PlayerView;
    expect(fresh.roundNumber).toBe(1);
    expect(fresh.winnerId).toBeNull();
    expect(fresh.token).not.toBe(first.token);
    expect(fresh.seats.every((seat) => seat.controlledBy === "human")).toBe(true);
    expect(dealt).toHaveLength(2);
  });

  it("accepts a Quick Play lock during the grace buffer and rejects one after it", async () => {
    const server = await listen({ now: 0, quickPlayMs: 1_000, graceMs: 200, quickPlayPlayers: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "quick_play", mapId: "the-crossing" });
    b.send({ type: "quick_play", mapId: "the-crossing" });
    const viewA = await a.state();
    const viewB = await b.state();
    expect(viewA.deadline).toBe(1_000);
    expect(viewA.graceUntil).toBe(1_200);

    server.tick(1_100);
    const mine = viewA.territories.find((territory) => territory.ownerId === viewA.you);
    const theirs = viewB.territories.find((territory) => territory.ownerId === viewB.you);
    a.send({
      type: "lock_orders",
      orders: {
        playerId: viewA.you,
        roundNumber: viewA.roundNumber,
        reinforcements: [{ territoryId: mine!.territoryId, troopCount: viewA.income }],
        tacticalOrders: [],
        mapPings: [],
      },
    });
    b.send({
      type: "lock_orders",
      orders: {
        playerId: viewB.you,
        roundNumber: viewB.roundNumber,
        reinforcements: [{ territoryId: theirs!.territoryId, troopCount: viewB.income }],
        tacticalOrders: [],
        mapPings: [],
      },
    });
    const dispatch = (await a.message((message) => message.type === "state" && message.phase === "dispatch")) as PlayerView;
    expect(dispatch.events.length).toBeGreaterThan(0);

    const late = await listen({ now: 0, quickPlayMs: 1_000, graceMs: 200, quickPlayPlayers: 2 });
    const [c, d] = await Promise.all([connect(late), connect(late)]);
    c.send({ type: "quick_play", mapId: "iron-pass" });
    d.send({ type: "quick_play", mapId: "iron-pass" });
    const lateView = await c.state();
    await d.state();
    late.tick(1_201);
    const timedOut = (await c.message((message) => message.type === "state" && message.phase === "dispatch")) as PlayerView;
    expect(timedOut.events.some((event) => event.type === "EVENT_REINFORCE")).toBe(true);
    const reopened = (await c.message(
      (message) => message.type === "state" && message.phase === "planning" && message.roundNumber === lateView.roundNumber + 1,
    )) as PlayerView;
    expect(reopened.deadline).toBe(1_201 + 1_000);
    const home = lateView.territories.find((territory) => territory.ownerId === lateView.you);
    c.send({
      type: "lock_orders",
      orders: {
        playerId: lateView.you,
        roundNumber: lateView.roundNumber,
        reinforcements: [{ territoryId: home!.territoryId, troopCount: lateView.income }],
        tacticalOrders: [],
        mapPings: [],
      },
    });
    const error = await c.message((message) => message.type === "error");
    expect(error.type === "error" ? error.message : "").toMatch(/round number/);
  });

  it("rates a finished war between commanders whose devices identified themselves", async () => {
    let table: AuthoritativeMatch | null = null;
    const server = await listen({ onMatch: (match) => (table = match) });
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "identify", key: "device-key-of-commander-a" });
    b.send({ type: "identify", key: "device-key-of-commander-b" });
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    const viewB = await b.state();
    expect(viewA.seats.every((seat) => seat.rating === 1000)).toBe(true);
    expect(viewA.ratingChange).toBeNull();

    // Hand A all but one territory, so the round that follows decides the war.
    const match = table!;
    const lastStand = viewB.territories.find((territory) => territory.ownerId === viewB.you)!.territoryId;
    match.state = {
      ...match.state,
      territories: match.state.territories.map((territory) =>
        territory.territoryId === lastStand
          ? { ...territory, ownerId: viewB.you }
          : { ...territory, ownerId: viewA.you, troopCount: 3 },
      ),
    };
    for (const [socket, view, home] of [
      [a, viewA, viewA.territories.find((territory) => territory.ownerId === viewA.you)!.territoryId],
      [b, viewB, lastStand],
    ] as const) {
      const income = match.view(view.you).income;
      socket.send({
        type: "lock_orders",
        orders: {
          playerId: view.you,
          roundNumber: view.roundNumber,
          reinforcements: [{ territoryId: home, troopCount: income }],
          tacticalOrders: [],
          mapPings: [],
        },
      });
    }
    const endA = (await a.message((message) => message.type === "state" && message.winnerId !== null)) as PlayerView;
    const endB = (await b.message((message) => message.type === "state" && message.winnerId !== null)) as PlayerView;
    expect(endA.winnerId).toBe(viewA.you);
    expect(endA.ratingChange).toEqual({ before: 1000, after: 1016 });
    expect(endB.ratingChange).toEqual({ before: 1000, after: 984 });

    const mine = await fetch(`${server.url}/rating`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "device-key-of-commander-a" }),
    }).then((res) => res.json() as Promise<{ rating: number; games: number; wins: number }>);
    expect(mine).toEqual({ rating: 1016, games: 1, wins: 1 });
  });

  it("pushes a notice to an absent commander the table is waiting on", async () => {
    const sent: { endpoint: string; title: string; body: string }[] = [];
    const server = await listen({
      push: {
        publicKey: "test-key",
        send: async (subscription, message) => {
          sent.push({ endpoint: subscription.endpoint, title: message.title, body: message.body });
          return "sent";
        },
      },
    });
    const key = await fetch(`${server.url}/push/key`).then((res) => res.json() as Promise<{ key: string }>);
    expect(key.key).toBe("test-key");

    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    b.send({ type: "join_room", code: created.code });
    const viewA = await a.state();
    const viewB = await b.state();

    // A subscription may only point at a real push service, never at an address of the sender's choosing.
    b.send({ type: "push", subscription: { endpoint: "http://127.0.0.1:9/x", keys: { p256dh: "p", auth: "a" } } });
    expect((await b.message((message) => message.type === "error")).type).toBe("error");
    const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
    b.send({ type: "push", subscription: { endpoint, keys: { p256dh: "p", auth: "a" } } });
    const subscribed = (await b.message((message) => message.type === "state" && message.notifying)) as PlayerView;
    expect(subscribed.notifying).toBe(true);
    expect(viewB.notifying).toBe(false);

    b.ws.close();
    await a.message(
      (message) => message.type === "state" && message.seats.some((seat) => seat.playerId === viewB.you && !seat.connected),
    );
    expect(sent).toEqual([]);
    const mine = viewA.territories.find((territory) => territory.ownerId === viewA.you);
    a.send({
      type: "lock_orders",
      orders: {
        playerId: viewA.you,
        roundNumber: viewA.roundNumber,
        reinforcements: [{ territoryId: mine!.territoryId, troopCount: viewA.income }],
        tacticalOrders: [],
        mapPings: [],
      },
    });
    await a.message((message) => message.type === "state" && message.yourOrders !== null);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.endpoint).toBe(endpoint);
    expect(sent[0]!.title).toContain("waiting on you");
  });

  it("shows a 3-2-1 countdown after a friends table fills", async () => {
    const server = await listen({ startCountdownMs: MATCH_START_COUNTDOWN_MS });
    const created = await postRoom(server, { mapId: "the-crossing", playerCount: 2 });
    const [a, b] = await Promise.all([connect(server), connect(server)]);
    a.send({ type: "join_room", code: created.code });
    const waiting = (await a.message((message) => message.type === "room")) as Extract<
      ServerMessage,
      { type: "room" }
    >;
    expect(waiting.seated).toBe(1);
    expect(waiting.countdown).toBeNull();
    b.send({ type: "join_room", code: created.code });
    const ready = (await a.message(
      (message) => message.type === "room" && message.countdown === 3,
    )) as Extract<ServerMessage, { type: "room" }>;
    expect(ready.seated).toBe(2);
    server.tick(1_000);
    await a.message((message) => message.type === "room" && message.countdown === 2);
    server.tick(2_000);
    await a.message((message) => message.type === "room" && message.countdown === 1);
    server.tick(MATCH_START_COUNTDOWN_MS);
    const view = await a.state();
    expect(view.phase).toBe("planning");
  });

  it("counts the shared table down once someone starts the war, and seats a late arrival", async () => {
    const server = await listen({ startCountdownMs: MATCH_START_COUNTDOWN_MS });
    const [a, b, c] = await Promise.all([connect(server), connect(server), connect(server)]);
    a.send({ type: "join_open" });
    b.send({ type: "join_open" });
    await a.message((message) => message.type === "room" && message.seated === 2);
    a.send({ type: "start_open", mapId: "five-fingers" });
    await b.message((message) => message.type === "room" && message.countdown === 3);
    c.send({ type: "join_open" });
    await c.message((message) => message.type === "room" && message.seated === 3 && message.countdown === 3);
    server.tick(MATCH_START_COUNTDOWN_MS);
    const views = await Promise.all([a.state(), b.state(), c.state()]);
    expect(new Set(views.map((view) => view.you)).size).toBe(3);
  });

  it("serves the client bundle and the JSON API on one port", async () => {
    const root = mkdtempSync(join(tmpdir(), "wq-client-"));
    try {
      mkdirSync(join(root, "assets"));
      writeFileSync(join(root, "index.html"), "<!doctype html><title>Winter Quarters</title>");
      writeFileSync(join(root, "assets", "app.js"), "console.log('quarters');\n");
      const server = await listen({ clientDist: root });

      const home = await fetch(`${server.url}/`);
      expect(home.status).toBe(200);
      expect(home.headers.get("content-type")).toContain("text/html");
      expect(await home.text()).toContain("Winter Quarters");

      const asset = await fetch(`${server.url}/assets/app.js`);
      expect(asset.status).toBe(200);
      expect(asset.headers.get("content-type")).toContain("javascript");
      expect(asset.headers.get("cache-control")).toContain("immutable");

      const health = await fetch(`${server.url}/health`);
      expect(health.status).toBe(200);
      expect((await health.json()) as { ok: boolean }).toEqual({
        ok: true,
        quickPlayMs: QUICK_PLAY_MS,
        graceMs: GRACE_MS,
      });

      const missing = await fetch(`${server.url}/missing.js`);
      expect(missing.status).toBe(404);

      const escaped = await rawGet(server.url, "/%2e%2e/%2e%2e/package.json");
      expect(escaped.status).not.toBe(200);

      const blocked = fakeResponse();
      expect(serveClient(root, { method: "GET" } as IncomingMessage, blocked.res, "/%2e%2e/%2e%2e/package.json")).toBe(
        true,
      );
      expect(blocked.status).toBe(400);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

async function listen(
  options: Parameters<typeof startGameServer>[0] = {},
): Promise<RunningServer> {
  const server = await startGameServer({
    autoTick: false,
    now: 0,
    nextCode: sequentialCodes(),
    // Tables deal at once unless a test asks for the 3-2-1.
    startCountdownMs: 0,
    ...options,
  });
  servers.push(server);
  return server;
}

function fakeResponse(): { status: number; res: ServerResponse } {
  const box = { status: 0, res: null as unknown as ServerResponse };
  box.res = {
    writeHead(code: number) {
      box.status = code;
      return box.res;
    },
    end() {
      return box.res;
    },
    headersSent: false,
  } as unknown as ServerResponse;
  return box;
}

function rawGet(url: string, path: string): Promise<{ status: number }> {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: parsed.hostname, port: parsed.port, path, method: "GET" },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function sequentialCodes(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `R${String(n).padStart(3, "0")}`;
  };
}

async function postRoom(
  server: RunningServer,
  body: { mapId: string; playerCount: number; mutators?: { wildernessFog: boolean } },
): Promise<{ code: string }> {
  const res = await fetch(`${server.url}/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return res.json() as Promise<{ code: string }>;
}

interface TableSocket {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[];
  send(message: Record<string, unknown>): void;
  state(): Promise<PlayerView>;
  message(pred: (message: ServerMessage) => boolean): Promise<ServerMessage>;
}

function connect(server: RunningServer): Promise<TableSocket> {
  const ws = new WebSocket(server.url.replace("http", "ws"));
  const messages: ServerMessage[] = [];
  let cursor = 0;
  const waiters: {
    pred: (message: ServerMessage) => boolean;
    resolve: (message: ServerMessage) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }[] = [];

  function deliver(message: ServerMessage): void {
    for (let index = 0; index < waiters.length; index += 1) {
      const waiter = waiters[index]!;
      if (!waiter.pred(message)) continue;
      clearTimeout(waiter.timer);
      waiters.splice(index, 1);
      waiter.resolve(message);
      return;
    }
  }

  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as ServerMessage;
    messages.push(message);
    deliver(message);
  });

  const client: TableSocket = {
    ws,
    messages,
    send(message) {
      ws.send(JSON.stringify(message));
    },
    state() {
      return client.message((message): message is PlayerView => message.type === "state") as Promise<PlayerView>;
    },
    message(pred) {
      for (; cursor < messages.length; cursor += 1) {
        const message = messages[cursor]!;
        if (pred(message)) {
          cursor += 1;
          return Promise.resolve(message);
        }
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`timed out waiting. saw ${messages.map((message) => message.type).join(",")}`)),
          2_000,
        );
        waiters.push({
          pred,
          timer,
          resolve: (message) => {
            cursor = messages.indexOf(message) + 1;
            resolve(message);
          },
          reject,
        });
      });
    },
  };
  return new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve(client));
    ws.addEventListener("error", () => reject(new Error("socket failed")));
  });
}
