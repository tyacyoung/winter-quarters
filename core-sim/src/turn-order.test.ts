import { describe, expect, it } from "vitest";
import { parseMapGraph } from "./map-graph.js";
import { parseTurnOrderPayload } from "./turn-order.js";
import { sampleMapInput, samplePlayerIds, sampleTurnOrderInput } from "./testing/fixtures.js";
import { expectIssue, expectOk } from "./testing/parse.js";

describe("parseTurnOrderPayload", () => {
  const map = expectOk(parseMapGraph(sampleMapInput));
  const context = {
    map,
    playerIds: samplePlayerIds,
    holdsCommandArsenal: false,
  };

  it("accepts a payload within the base order caps", () => {
    const payload = expectOk(parseTurnOrderPayload(sampleTurnOrderInput(), context));
    expect(payload.reinforcements).toHaveLength(1);
    expect(payload.tacticalOrders[0]?.type).toBe("march");
  });

  it("rejects more than two reinforcement targets", () => {
    const input = sampleTurnOrderInput({
      reinforcements: [
        { territoryId: "t1", troopCount: 1 },
        { territoryId: "t2", troopCount: 1 },
        { territoryId: "t3", troopCount: 1 },
      ],
      tacticalOrders: [],
    });
    expectIssue(parseTurnOrderPayload(input, context), "$.reinforcements", "at most 2");
  });

  it("rejects a fourth tactical order without a Command Arsenal", () => {
    const input = sampleTurnOrderInput({
      reinforcements: [],
      tacticalOrders: [
        { type: "entrench", territoryId: "t1" },
        { type: "entrench", territoryId: "t2" },
        { type: "entrench", territoryId: "t3" },
        { type: "entrench", territoryId: "t4" },
      ],
    });
    expectIssue(parseTurnOrderPayload(input, context), "$.tacticalOrders", "at most 3");
  });

  it("allows four tactical orders while a Command Arsenal is held", () => {
    const input = sampleTurnOrderInput({
      reinforcements: [],
      tacticalOrders: [
        { type: "entrench", territoryId: "t1" },
        { type: "entrench", territoryId: "t2" },
        { type: "entrench", territoryId: "t3" },
        { type: "entrench", territoryId: "t4" },
      ],
    });
    expectOk(
      parseTurnOrderPayload(input, {
        ...context,
        holdsCommandArsenal: true,
      }),
    );
  });

  it("accepts a march from a territory that received reinforcements", () => {
    const input = sampleTurnOrderInput({
      reinforcements: [{ territoryId: "t2", troopCount: 1 }],
      tacticalOrders: [{ type: "march", fromId: "t2", toId: "t3", troopCount: 1 }],
    });
    expectOk(parseTurnOrderPayload(input, context));
  });

  it("rejects two actions from the same territory", () => {
    const input = sampleTurnOrderInput({
      reinforcements: [],
      tacticalOrders: [
        { type: "entrench", territoryId: "t2" },
        { type: "march", fromId: "t2", toId: "t3", troopCount: 1 },
      ],
    });
    expectIssue(parseTurnOrderPayload(input, context), "$.tacticalOrders[1]", "already ordered");
  });

  it("rejects a march across a missing border", () => {
    const input = sampleTurnOrderInput({
      reinforcements: [],
      tacticalOrders: [{ type: "march", fromId: "t1", toId: "t4", troopCount: 1 }],
    });
    expectIssue(parseTurnOrderPayload(input, context), "$.tacticalOrders[0]", "not adjacent");
  });

  it("rejects more than two map pings", () => {
    const input = sampleTurnOrderInput({
      mapPings: [
        { kind: "target", territoryId: "t1" },
        { kind: "truce", territoryId: "t2" },
        { kind: "watch", territoryId: "t3" },
      ],
    });
    expectIssue(parseTurnOrderPayload(input, context), "$.mapPings", "at most 2");
  });
});
