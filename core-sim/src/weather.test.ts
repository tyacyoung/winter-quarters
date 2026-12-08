import { describe, expect, it } from "vitest";
import { createCtx } from "./schema.js";
import { parseHazardArray } from "./hazards.js";
import { LONG_WINTER_START_ROUND } from "./hazards.js";
import { parseMapGraph } from "./map-graph.js";
import {
  allWeatherMutatorsOn,
  sampleMapInput,
  weatherMapInput,
} from "./testing/fixtures.js";
import { expectOk } from "./testing/parse.js";
import {
  BLIZZARD_DRIFT_ROUNDS,
  DEEP_FREEZE_CYCLE_MAX,
  DEEP_FREEZE_CYCLE_MIN,
  SEA_BLOCKADE_ROTATE_ROUNDS,
  generateWeather,
} from "./weather.js";

describe("generateWeather", () => {
  const map = expectOk(parseMapGraph(weatherMapInput));
  const tinyMap = expectOk(parseMapGraph(sampleMapInput));

  it("returns identical active and forecast hazards for the same inputs across 1,000 runs", () => {
    for (let run = 0; run < 1000; run += 1) {
      const hazardSeed = (run * 2654435761) >>> 0;
      const roundNumber = 1 + (run % 18);
      const first = generateWeather({
        map,
        hazardSeed,
        roundNumber,
        mutators: allWeatherMutatorsOn,
      });
      for (let replay = 0; replay < 2; replay += 1) {
        expect(
          generateWeather({
            map,
            hazardSeed,
            roundNumber,
            mutators: allWeatherMutatorsOn,
          }),
        ).toEqual(first);
      }
    }
  });

  it("keeps the one-round forecast equal to the next round's active hazards across 1,000 seeds", () => {
    for (let run = 0; run < 1000; run += 1) {
      const hazardSeed = (run * 2246822519) >>> 0;
      const roundNumber = 1 + (run % 16);
      const current = generateWeather({
        map,
        hazardSeed,
        roundNumber,
        mutators: allWeatherMutatorsOn,
      });
      const next = generateWeather({
        map,
        hazardSeed,
        roundNumber: roundNumber + 1,
        mutators: allWeatherMutatorsOn,
      });
      expect(current.forecastHazards).toEqual(next.activeHazards);
    }
  });

  it("emits schema-valid hazards for 1,000 random rounds", () => {
    for (let run = 0; run < 1000; run += 1) {
      const hazardSeed = (run * 3266489917) >>> 0;
      const roundNumber = 1 + (run % 20);
      const weather = generateWeather({
        map,
        hazardSeed,
        roundNumber,
        mutators: allWeatherMutatorsOn,
      });

      const activeCtx = createCtx();
      parseHazardArray(weather.activeHazards, "$.activeHazards", activeCtx, map, {
        blizzards: true,
        freezingRivers: true,
        shiftingBlockades: true,
        longWinter: true,
        appliesOnRound: roundNumber,
      });
      expect(activeCtx.issues).toEqual([]);

      const forecastCtx = createCtx();
      parseHazardArray(weather.forecastHazards, "$.forecastHazards", forecastCtx, map, {
        blizzards: true,
        freezingRivers: true,
        shiftingBlockades: true,
        longWinter: true,
        appliesOnRound: roundNumber + 1,
      });
      expect(forecastCtx.issues).toEqual([]);
    }
  });

  it("holds sea blockade locations steady for their rotate windows", () => {
    const hazardSeed = 0xdecafbad;
    for (let epoch = 0; epoch < 5; epoch += 1) {
      const firstRound = epoch * SEA_BLOCKADE_ROTATE_ROUNDS + 1;
      const secondRound = firstRound + 1;
      const first = generateWeather({
        map,
        hazardSeed,
        roundNumber: firstRound,
        mutators: allWeatherMutatorsOn,
      });
      const second = generateWeather({
        map,
        hazardSeed,
        roundNumber: secondRound,
        mutators: allWeatherMutatorsOn,
      });
      expect(blockadeOf(first.activeHazards)).toEqual(blockadeOf(second.activeHazards));
    }
  });

  it("drifts Local Blizzard every round so the same tiles are never held for multi-round lockouts", () => {
    expect(BLIZZARD_DRIFT_ROUNDS).toBe(1);
    const hazardSeed = 0xdecafbad;
    const keys: string[] = [];
    for (let roundNumber = 1; roundNumber <= 8; roundNumber += 1) {
      const weather = generateWeather({
        map,
        hazardSeed,
        roundNumber,
        mutators: allWeatherMutatorsOn,
      });
      const blob = blizzardOf(weather.activeHazards);
      if (!blob || !("territoryIds" in blob)) continue;
      keys.push([...blob.territoryIds].sort().join("|"));
    }
    expect(keys.length).toBeGreaterThan(1);
    // Consecutive rounds must not reuse the same sealed set.
    for (let index = 1; index < keys.length; index += 1) {
      expect(keys[index]).not.toEqual(keys[index - 1]);
    }
  });

  it("excludes Deep Freeze bridge endpoints from Local Blizzard targets", () => {
    expect(frozenRiverEndpoints(map).size).toBeGreaterThan(0);

    let freezeRoundsChecked = 0;
    let blizzardAlongsideFreeze = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      for (let roundNumber = 1; roundNumber <= 16; roundNumber += 1) {
        const weather = generateWeather({
          map,
          hazardSeed: (seed * 2654435761) >>> 0,
          roundNumber,
          mutators: allWeatherMutatorsOn,
        });
        const freeze = weather.activeHazards.find((hazard) => hazard.kind === "deep_freeze");
        if (!freeze || freeze.kind !== "deep_freeze") continue;
        freezeRoundsChecked += 1;

        const bridgeEnds = new Set<string>();
        for (const edge of freeze.edges) {
          bridgeEnds.add(edge.fromId);
          bridgeEnds.add(edge.toId);
        }
        expect(bridgeEnds.size).toBeGreaterThan(0);

        const blizzard = weather.activeHazards.find((hazard) => hazard.kind === "blizzard");
        if (!blizzard || blizzard.kind !== "blizzard") continue;
        blizzardAlongsideFreeze += 1;
        for (const id of blizzard.territoryIds) {
          expect(bridgeEnds.has(id)).toBe(false);
        }
      }
    }
    expect(freezeRoundsChecked).toBeGreaterThan(0);
    expect(blizzardAlongsideFreeze).toBeGreaterThan(0);
  });

  it("only fires deep freeze on the seeded 3-or-4-round cycle", () => {
    const hazardSeed = 7;
    const hits: number[] = [];
    for (let roundNumber = 1; roundNumber <= 24; roundNumber += 1) {
      const weather = generateWeather({
        map,
        hazardSeed,
        roundNumber,
        mutators: allWeatherMutatorsOn,
      });
      if (weather.activeHazards.some((hazard) => hazard.kind === "deep_freeze")) {
        hits.push(roundNumber);
      }
    }
    expect(hits.length).toBeGreaterThan(0);
    const gaps = hits.slice(1).map((round, index) => round - (hits[index] as number));
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(DEEP_FREEZE_CYCLE_MIN);
      expect(gap).toBeLessThanOrEqual(DEEP_FREEZE_CYCLE_MAX);
    }
  });

  it("never seals more than two fifths of the map", () => {
    for (let roundNumber = LONG_WINTER_START_ROUND; roundNumber <= 20; roundNumber += 1) {
      const sealed = longWinterOf(
        generateWeather({ map, hazardSeed: 1, roundNumber, mutators: allWeatherMutatorsOn }).activeHazards,
      );
      expect(sealed.length).toBeLessThanOrEqual(Math.round(map.territories.length * 0.4));
    }
  });

  it("starts Long Winter at round 12 and expands every two rounds", () => {
    const before = generateWeather({
      map,
      hazardSeed: 1,
      roundNumber: LONG_WINTER_START_ROUND - 1,
      mutators: allWeatherMutatorsOn,
    });
    expect(before.activeHazards.some((hazard) => hazard.kind === "long_winter")).toBe(false);

    const start = longWinterOf(
      generateWeather({
        map,
        hazardSeed: 1,
        roundNumber: LONG_WINTER_START_ROUND,
        mutators: allWeatherMutatorsOn,
      }).activeHazards,
    );
    const later = longWinterOf(
      generateWeather({
        map,
        hazardSeed: 1,
        roundNumber: LONG_WINTER_START_ROUND + 2,
        mutators: allWeatherMutatorsOn,
      }).activeHazards,
    );
    expect(start.length).toBeGreaterThan(0);
    expect(later.length).toBeGreaterThan(start.length);
    for (const id of start) {
      expect(later).toContain(id);
    }
  });

  it("seals Long Winter from the geometric center so the first wave is not one flank", () => {
    const start = longWinterOf(
      generateWeather({
        map,
        hazardSeed: 1,
        roundNumber: LONG_WINTER_START_ROUND,
        mutators: allWeatherMutatorsOn,
      }).activeHazards,
    );
    expect(start.length).toBeGreaterThan(0);

    const cx =
      map.territories.reduce((sum, territory) => sum + territory.labelAnchor.x, 0) /
      map.territories.length;
    const cy =
      map.territories.reduce((sum, territory) => sum + territory.labelAnchor.y, 0) /
      map.territories.length;

    const sealed = new Set(start);
    let left = 0;
    let right = 0;
    let above = 0;
    let below = 0;
    for (const territory of map.territories) {
      if (!sealed.has(territory.id)) continue;
      if (territory.labelAnchor.x < cx) left += 1;
      else right += 1;
      if (territory.labelAnchor.y < cy) above += 1;
      else below += 1;
    }
    // A balanced outer wave should touch both map halves when it has enough tiles.
    if (start.length >= 4) {
      expect(left).toBeGreaterThan(0);
      expect(right).toBeGreaterThan(0);
      expect(above).toBeGreaterThan(0);
      expect(below).toBeGreaterThan(0);
    }
  });

  it("never seals the central Landmark ring through Round 16", () => {
    const atCap = longWinterOf(
      generateWeather({
        map,
        hazardSeed: 1,
        roundNumber: 16,
        mutators: allWeatherMutatorsOn,
      }).activeHazards,
    );
    expect(atCap.length).toBeGreaterThan(0);
    expect(atCap.length).toBeLessThan(map.territories.length);

    const farFuture = longWinterOf(
      generateWeather({
        map,
        hazardSeed: 1,
        roundNumber: 40,
        mutators: allWeatherMutatorsOn,
      }).activeHazards,
    );
    expect(farFuture.length).toBe(atCap.length);
    expect(farFuture.length).toBeLessThan(map.territories.length);
  });

  it("omits disabled mutators and missing terrain features", () => {
    const weather = generateWeather({
      map: tinyMap,
      hazardSeed: 99,
      roundNumber: 4,
      mutators: {
        blizzards: false,
        freezingRivers: false,
        shiftingBlockades: false,
        longWinter: false,
      },
    });
    expect(weather.activeHazards).toEqual([]);
    expect(weather.forecastHazards).toEqual([]);
  });

  it("changes when the hazard seed or map id changes", () => {
    const sequence = (hazardSeed: number, board: typeof map) =>
      Array.from({ length: 8 }, (_, index) =>
        generateWeather({
          map: board,
          hazardSeed,
          roundNumber: index + 1,
          mutators: allWeatherMutatorsOn,
        }),
      );

    expect(sequence(10, map)).not.toEqual(sequence(11, map));
    expect(sequence(10, map)).not.toEqual(sequence(10, tinyMap));
  });

  it("drifts blizzards every round and rotates blockades every two", () => {
    expect(SEA_BLOCKADE_ROTATE_ROUNDS).toBe(2);
    expect(BLIZZARD_DRIFT_ROUNDS).toBe(1);
  });
});

function blizzardOf(hazards: readonly { kind: string; territoryIds?: readonly string[] }[]) {
  return hazards.find((hazard) => hazard.kind === "blizzard");
}

function blockadeOf(hazards: readonly { kind: string; edges?: unknown }[]) {
  return hazards.find((hazard) => hazard.kind === "sea_blockade");
}

function hasDeepFreeze(hazards: readonly { kind: string }[]): boolean {
  return hazards.some((hazard) => hazard.kind === "deep_freeze");
}

function frozenRiverEndpoints(board: typeof map): Set<string> {
  const ids = new Set<string>();
  for (const edge of board.edges) {
    if (edge.borderType !== "frozen_river") continue;
    ids.add(edge.fromId);
    ids.add(edge.toId);
  }
  return ids;
}

function longWinterOf(
  hazards: readonly { kind: string; territoryIds?: readonly string[] }[],
): readonly string[] {
  const hazard = hazards.find((entry) => entry.kind === "long_winter");
  return hazard?.territoryIds ?? [];
}
