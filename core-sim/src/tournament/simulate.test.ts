import { describe, expect, it } from "vitest";
import { loadAllCuratedMaps, loadCuratedMap } from "../maps/catalog.js";
import { loadLegacyMap } from "../maps/legacy.js";
import {
  formatTournamentReport,
  runTournament,
  simulateAiMatch,
} from "./simulate.js";

describe("AI-vs-AI tournament", () => {
  it("simulates a full match without illegal orders", () => {
    const map = loadLegacyMap("star-fort-crossroads");
    const layout = map.spawnLayouts.find((entry) => entry.playerCount === 2)!;
    const result = simulateAiMatch({
      map,
      layout,
      personalities: ["cautious_entrencer", "aggressive_raider"],
      hazardSeed: 42,
      maxRounds: 25,
    });
    expect(result.mapId).toBe(map.id);
    expect(result.rounds).toBeGreaterThan(0);
    expect(result.rounds).toBeLessThanOrEqual(25);
    expect(result.seatPersonalities).toEqual([
      "cautious_entrencer",
      "aggressive_raider",
    ]);
  });

  it("runs a compact tournament across all curated maps with spawn telemetry", () => {
    const maps = loadAllCuratedMaps();
    expect(maps).toHaveLength(11);
    const report = runTournament({
      maps,
      matchesPerMap: 3,
      maxRounds: 30,
      seed: 0xbadc0de,
      playerCount: 2,
    });
    expect(report.matchesPlayed).toBe(11 * 3);
    expect(report.maps).toHaveLength(11);
    for (const map of report.maps) {
      expect(map.spawnWinRates).toHaveLength(map.playerCount);
      expect(map.avgRounds).toBeGreaterThan(0);
      const winSum = map.spawnWinRates.reduce((sum, slot) => sum + slot.wins, 0);
      expect(winSum + map.draws).toBe(map.matches);
    }
    const text = formatTournamentReport(report);
    expect(text).toContain("Winter Quarters AI-vs-AI tournament");
    expect(text).toContain("Spawn slot");
  }, 120_000);
});
