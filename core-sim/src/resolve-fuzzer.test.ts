import { describe, expect, it } from "vitest";
import { parseDispatchLog } from "./dispatch-events.js";
import { loadAllCuratedMaps } from "./maps/catalog.js";
import { resolveRound } from "./resolve-round.js";
import { validateAllOrders } from "./validate-orders.js";
import {
  FUZZ_RUNS,
  buildFuzzMatchState,
  buildFuzzOrders,
  checkResolveIntegrity,
  createFuzzRng,
} from "./testing/fuzzer.js";

describe("resolveRound chaotic fuzzer", () => {
  const maps = loadAllCuratedMaps();

  it(
    `survives ${FUZZ_RUNS} randomized multi-player order combinations across curated maps`,
    () => {
      expect(maps.length).toBe(11);

      let resolved = 0;
      for (let run = 0; run < FUZZ_RUNS; run += 1) {
        const seed = (run * 2654435761) >>> 0;
        const rng = createFuzzRng(seed);
        const map = maps[run % maps.length]!;
        const state = buildFuzzMatchState(map, rng);
        const orders = buildFuzzOrders(state, map, rng);

        const validation = validateAllOrders(state, map, orders);
        expect(
          validation.ok,
          `seed=${seed} map=${map.id} invalid generated orders: ${JSON.stringify(validation.issues)}`,
        ).toBe(true);

        let result: ReturnType<typeof resolveRound>;
        try {
          result = resolveRound({ state, map, orders });
        } catch (error) {
          throw new Error(
            `seed=${seed} map=${map.id} threw ${error instanceof Error ? error.message : String(error)}`,
          );
        }

        expect(
          result.ok,
          `seed=${seed} map=${map.id} resolve rejected: ${JSON.stringify(result)}`,
        ).toBe(true);
        if (!result.ok) continue;
        resolved += 1;

        const failures = checkResolveIntegrity({
          map,
          before: state,
          orders,
          after: result.state,
          events: result.events,
        });
        expect(
          failures,
          `seed=${seed} map=${map.id} round=${state.roundNumber} players=${state.players.length} failures=${JSON.stringify(failures)}`,
        ).toEqual([]);

        // Explicit dispatch schema pass (also covered inside integrity).
        const parsed = parseDispatchLog(
          { roundNumber: state.roundNumber, events: result.events },
          { map, playerIds: state.players.map((player) => player.playerId) },
        );
        expect(parsed.ok, `seed=${seed} dispatch: ${JSON.stringify(parsed)}`).toBe(true);
      }

      expect(resolved).toBe(FUZZ_RUNS);
    },
    120_000,
  );
});
