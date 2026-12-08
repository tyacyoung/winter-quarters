import { DEFAULT_AI_MUTATORS, type PlayerId } from "@winter-quarters/core-sim";
import { describe, expect, it } from "vitest";
import { FRIENDS_RECONNECT_MS, GRACE_MS, QUICK_PLAY_MS } from "./constants.js";
import { AuthoritativeMatch } from "./match.js";

function table(playerCount: number, live = false): AuthoritativeMatch {
  return new AuthoritativeMatch({
    matchId: "test",
    mapId: "three-sisters",
    playerCount,
    mutators: DEFAULT_AI_MUTATORS,
    live,
    quickPlayMs: QUICK_PLAY_MS,
    graceMs: GRACE_MS,
    now: 0,
    hazardSeed: 7,
  });
}

/** Knock a seat out the way a lost last territory does: no tiles, flagged eliminated. */
function eliminate(match: AuthoritativeMatch, playerId: PlayerId): void {
  match.state = {
    ...match.state,
    territories: match.state.territories.map((territory) =>
      territory.ownerId === playerId ? { ...territory, ownerId: null, troopCount: 1 } : territory,
    ),
    players: match.state.players.map((player) =>
      player.playerId === playerId ? { ...player, isEliminated: true } : player,
    ),
  };
}

function placeAllMilitia(match: AuthoritativeMatch, playerId: PlayerId) {
  const view = match.view(playerId);
  const home = view.territories.find((territory) => territory.ownerId === playerId);
  return {
    playerId,
    roundNumber: view.roundNumber,
    reinforcements: [{ territoryId: home!.territoryId, troopCount: view.income }],
    tacticalOrders: [],
    mapPings: [],
  };
}

describe("authoritative match with a knocked-out commander", () => {
  it("keeps resolving rounds after a seat is eliminated", () => {
    const match = table(3);
    for (const seat of match.seats) seat.connected = true;
    const [a, b, c] = match.seats.map((seat) => seat.playerId) as [PlayerId, PlayerId, PlayerId];
    eliminate(match, c);
    const startRound = match.state.roundNumber;

    expect(match.lock(a, placeAllMilitia(match, a), 1)).toBeNull();
    // The table must not wait on the eliminated seat: the second living lock resolves.
    expect(match.lock(b, placeAllMilitia(match, b), 2)).toBeNull();
    expect(match.state.roundNumber).toBe(startRound + 1);
    expect(match.phase).toBe("planning");
  });

  it("refuses orders from an eliminated commander with a plain reason", () => {
    const match = table(3);
    for (const seat of match.seats) seat.connected = true;
    const c = match.seats[2]!.playerId;
    eliminate(match, c);
    const reason = match.lock(
      c,
      { playerId: c, roundNumber: match.state.roundNumber, reinforcements: [], tacticalOrders: [], mapPings: [] },
      1,
    );
    expect(reason).toBe("your commander has been eliminated");
  });

  it("resolves a live table on the clock even with an eliminated seat", () => {
    const match = table(3, true);
    for (const seat of match.seats) seat.connected = true;
    eliminate(match, match.seats[2]!.playerId);
    const startRound = match.state.roundNumber;
    match.tick(QUICK_PLAY_MS + GRACE_MS + 1);
    expect(match.state.roundNumber).toBe(startRound + 1);
  });
});

describe("authoritative match with a dropped connection", () => {
  it("waits for a dropped Friends commander and gives the seat back on resume", () => {
    const match = table(2);
    const [first, second] = match.seats.map((seat) => seat.playerId) as [PlayerId, PlayerId];
    match.seats.forEach((seat) => (seat.connected = true));
    match.disconnect(second, 1_000);
    expect(match.lock(first, placeAllMilitia(match, first), 2_000)).toBeNull();
    expect(match.state.roundNumber).toBe(1);

    match.tick(60_000);
    expect(match.state.roundNumber).toBe(1);
    expect(match.view(first).seats.find((seat) => seat.playerId === second)?.controlledBy).toBe("human");

    match.resume(second, null as never);
    expect(match.lock(second, placeAllMilitia(match, second), 61_000)).toBeNull();
    expect(match.state.roundNumber).toBe(2);
  });

  it("lets the defensive AI play for a Friends commander who stays away", () => {
    const match = table(2);
    const [first, second] = match.seats.map((seat) => seat.playerId) as [PlayerId, PlayerId];
    match.seats.forEach((seat) => (seat.connected = true));
    match.disconnect(second, 0);
    expect(match.lock(first, placeAllMilitia(match, first), 10)).toBeNull();
    match.tick(FRIENDS_RECONNECT_MS);
    expect(match.state.roundNumber).toBe(1);
    match.tick(FRIENDS_RECONNECT_MS + 1);
    expect(match.state.roundNumber).toBe(2);
    expect(match.view(first).seats.find((seat) => seat.playerId === second)?.controlledBy).toBe("bot");
  });

  it("hands a live seat to the AI the moment its connection drops", () => {
    const match = table(2, true);
    const [first, second] = match.seats.map((seat) => seat.playerId) as [PlayerId, PlayerId];
    match.seats.forEach((seat) => (seat.connected = true));
    match.disconnect(second, 0);
    expect(match.view(first).seats.find((seat) => seat.playerId === second)?.controlledBy).toBe("bot");
    expect(match.lock(first, placeAllMilitia(match, first), 10)).toBeNull();
    expect(match.state.roundNumber).toBe(2);
  });
});

describe("after the war", () => {
  function finished(): { match: AuthoritativeMatch; a: PlayerId; b: PlayerId } {
    const match = table(2);
    for (const seat of match.seats) seat.connected = true;
    const [a, b] = match.seats.map((seat) => seat.playerId) as [PlayerId, PlayerId];
    match.state = { ...match.state, winnerId: a };
    return { match, a, b };
  }

  it("refuses a rematch while the war is still on", () => {
    const match = table(2);
    expect(match.voteRematch(match.seats[0]!.playerId)).toMatch(/isn't over/);
  });

  it("is ready for a rematch once everyone still at the table asks", () => {
    const { match, a, b } = finished();
    expect(match.voteRematch(a)).toBeNull();
    expect(match.rematchReady()).toBe(false);
    expect(match.voteRematch(b)).toBeNull();
    expect(match.rematchReady()).toBe(true);
  });

  it("does not wait on a commander who has gone", () => {
    const { match, a, b } = finished();
    match.voteRematch(a);
    match.leave(b, 10);
    expect(match.rematchReady()).toBe(true);
  });

  it("sends the recap only once the war is decided", () => {
    const live = table(2);
    expect(live.view(live.seats[0]!.playerId).recap).toBeNull();
    const { match, a } = finished();
    const recap = match.view(a).recap;
    expect(recap).not.toBeNull();
    expect(Object.keys(recap!.territoryHistory)).toHaveLength(2);
  });
});
