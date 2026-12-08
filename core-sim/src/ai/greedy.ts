import { orderCapFor, RULES } from "../doctrine.js";
import { previewMarchAttack } from "../resolve-round.js";
import type { PlayerId, TerritoryId } from "../ids.js";
import type { MapGraph } from "../map-graph.js";
import { findBorder } from "../map-graph.js";
import type { MatchState } from "../match-state.js";
import { ORDER_CAPS, tacticalOrderCap } from "../order-caps.js";
import { evaluateMarchPassability, SCOUT_MARCH_MAX } from "../passability.js";
import {
  playerHoldsCommandArsenal,
  reinforcementIncome,
} from "../reinforcements.js";
import type { TacticalOrder, TurnOrderPayload } from "../turn-order.js";
import { CONQUEST_THRESHOLD_RATIO } from "../victory.js";
import {
  buildAdjacency,
  deepFreezeEdgeKeys,
  edgeKey,
  isChoke,
  isFrontierTile,
  nodeIndex,
  sealedTerritoryIds,
  territoryIndex,
} from "./board-view.js";
import type { AiPersonality, PersonalityWeights } from "./personalities.js";
import { PERSONALITY_WEIGHTS } from "./personalities.js";

export interface GreedyOrdersInput {
  readonly state: MatchState;
  readonly map: MapGraph;
  readonly playerId: PlayerId;
  readonly personality: AiPersonality;
}

interface ScoredReinforcement {
  readonly territoryId: TerritoryId;
  readonly score: number;
}

interface ScoredTactical {
  readonly score: number;
  readonly order: TacticalOrder;
  readonly occupied: TerritoryId;
}

/**
 * Utility-based AI commander. Deterministic for a given MatchState + personality:
 * equal scores break by stable territory / order keys (no Math.random).
 */
export function greedyOrders(input: GreedyOrdersInput): TurnOrderPayload {
  const { state, map, playerId, personality } = input;
  const weights = PERSONALITY_WEIGHTS[personality];
  if (weights === undefined) {
    throw new Error(`unknown AI personality: ${String(personality)}`);
  }
  const tiles = territoryIndex(state);
  const nodes = nodeIndex(map);
  const adjacency = buildAdjacency(map);
  const owned = state.territories
    .filter((tile) => tile.ownerId === playerId)
    .sort((a, b) =>
      a.territoryId < b.territoryId ? -1 : a.territoryId > b.territoryId ? 1 : 0,
    );

  if (owned.length === 0) {
    return {
      playerId,
      roundNumber: state.roundNumber,
      reinforcements: [],
      tacticalOrders: [],
      mapPings: [],
    };
  }

  const activeBlizzard = sealedTerritoryIds(state.activeHazards);
  const forecastBlizzard = sealedTerritoryIds(state.forecastHazards);
  const activeFreeze = deepFreezeEdgeKeys(state.activeHazards);
  const forecastFreeze = deepFreezeEdgeKeys(state.forecastHazards);
  const income = reinforcementIncome(state, map, playerId);

  const reinforcements = pickReinforcements({
    owned,
    income,
    weights,
    tiles,
    nodes,
    adjacency,
    playerId,
    activeBlizzard,
    forecastBlizzard,
    forecastFreeze,
    map,
    state,
  });

  const cap = orderCapFor(state, map, playerId);
  const conquestNeed = Math.ceil(map.territories.length * CONQUEST_THRESHOLD_RATIO);
  const expansionPressure = Math.max(0, conquestNeed - owned.length);
  const candidates = collectTacticalCandidates({
    militia: RULES.militiaMarch
      ? new Map(reinforcements.map((entry) => [entry.territoryId as string, entry.troopCount]))
      : new Map(),
    owned,
    weights,
    tiles,
    nodes,
    adjacency,
    playerId,
    map,
    state,
    activeBlizzard,
    forecastBlizzard,
    activeFreeze,
    forecastFreeze,
    expansionPressure,
  });

  const tacticalOrders = pickTacticalOrders(candidates, cap);

  return {
    playerId,
    roundNumber: state.roundNumber,
    reinforcements,
    tacticalOrders,
    mapPings: [],
  };
}

function pickReinforcements(input: {
  readonly owned: MatchState["territories"];
  readonly income: number;
  readonly weights: PersonalityWeights;
  readonly tiles: Map<string, MatchState["territories"][number]>;
  readonly nodes: ReturnType<typeof nodeIndex>;
  readonly adjacency: Map<string, TerritoryId[]>;
  readonly playerId: PlayerId;
  readonly activeBlizzard: Set<string>;
  readonly forecastBlizzard: Set<string>;
  readonly forecastFreeze: Set<string>;
  readonly map: MapGraph;
  readonly state: MatchState;
}): { territoryId: TerritoryId; troopCount: number }[] {
  if (input.income <= 0 || input.owned.length === 0) return [];

  const scored: ScoredReinforcement[] = input.owned.map((tile) => {
    let score = 0;
    const frontier = isFrontierTile(tile, input.adjacency, input.tiles, input.playerId);
    const node = input.nodes.get(tile.territoryId);
    if (frontier) score += input.weights.reinforceFrontier;
    if (node && node.landmark !== "none") score += input.weights.reinforceLandmark;
    if (frontier && isChoke(tile.territoryId, input.adjacency)) {
      score += input.weights.reinforceChoke;
    }
    if (input.forecastBlizzard.has(tile.territoryId) || input.activeBlizzard.has(tile.territoryId)) {
      score += input.weights.reinforceBlizzardTile;
    }

    // Staging: can this tile launch a lethal attack after income lands?
    let bestAttack = 0;
    for (const toId of input.adjacency.get(tile.territoryId) ?? []) {
      const dest = input.tiles.get(toId);
      if (dest === undefined || dest.ownerId === input.playerId) continue;
      const send = Math.max(1, tile.troopCount + input.income - ORDER_CAPS.minGarrison);
      const preview = previewMarchAttack({
        map: input.map,
        state: input.state,
        fromId: tile.territoryId,
        toId,
        attackerTroops: send,
      });
      if ("ok" in preview && preview.ok === false) continue;
      if (!("outcome" in preview)) continue;
      if (preview.outcome === "attacker_wins") {
        bestAttack = Math.max(bestAttack, 10 + preview.attacker.troopsOut);
      }
      const border = findBorder(input.map, tile.territoryId, toId);
      if (
        border?.borderType === "frozen_river" &&
        input.forecastFreeze.has(edgeKey(tile.territoryId, toId))
      ) {
        score += input.weights.stageFreezeCrossing * 0.5;
      }
    }
    score += bestAttack * (input.weights.reinforceAttackStaging / 10);

    // Prefer evacuating stacks out of forecast blizzards by staging elsewhere.
    if (!input.forecastBlizzard.has(tile.territoryId)) {
      const threatenedNeighbor = (input.adjacency.get(tile.territoryId) ?? []).some((id) =>
        input.forecastBlizzard.has(id),
      );
      if (threatenedNeighbor) score += 2;
    }

    return { territoryId: tile.territoryId, score };
  });

  scored.sort((a, b) =>
    b.score !== a.score
      ? b.score - a.score
      : a.territoryId < b.territoryId
        ? -1
        : a.territoryId > b.territoryId
          ? 1
          : 0,
  );

  const targetCount = Math.min(
    ORDER_CAPS.reinforcementTargets,
    scored.length,
    scored[0]!.score - (scored[1]?.score ?? scored[0]!.score) >= 8 ? 1 : 2,
  );
  const targets = scored.slice(0, Math.max(1, targetCount));

  if (targets.length === 1 || input.income === 1) {
    return [{ territoryId: targets[0]!.territoryId, troopCount: input.income }];
  }

  const primaryShare = Math.max(1, Math.ceil((input.income * 2) / 3));
  const secondaryShare = input.income - primaryShare;
  if (secondaryShare < 1) {
    return [{ territoryId: targets[0]!.territoryId, troopCount: input.income }];
  }
  return [
    { territoryId: targets[0]!.territoryId, troopCount: primaryShare },
    { territoryId: targets[1]!.territoryId, troopCount: secondaryShare },
  ];
}

function collectTacticalCandidates(input: {
  /** Militia that may march with the garrison this round (empty when the rules keep them home). */
  readonly militia: ReadonlyMap<string, number>;
  readonly owned: MatchState["territories"];
  readonly weights: PersonalityWeights;
  readonly tiles: Map<string, MatchState["territories"][number]>;
  readonly nodes: ReturnType<typeof nodeIndex>;
  readonly adjacency: Map<string, TerritoryId[]>;
  readonly playerId: PlayerId;
  readonly map: MapGraph;
  readonly state: MatchState;
  readonly activeBlizzard: Set<string>;
  readonly forecastBlizzard: Set<string>;
  readonly activeFreeze: Set<string>;
  readonly forecastFreeze: Set<string>;
  readonly expansionPressure: number;
}): ScoredTactical[] {
  const candidates: ScoredTactical[] = [];

  for (const tile of input.owned) {
    const node = input.nodes.get(tile.territoryId);
    const frontier = isFrontierTile(tile, input.adjacency, input.tiles, input.playerId);

    // Entrench candidates.
    let entrenchScore = 0;
    if (node && node.landmark !== "none") entrenchScore += input.weights.entrenchLandmark;
    if (frontier) entrenchScore += input.weights.entrenchFrontier;
    if (input.forecastBlizzard.has(tile.territoryId)) {
      entrenchScore += input.weights.entrenchForecastBlizzard;
    }
    if (input.activeBlizzard.has(tile.territoryId) && tile.troopCount >= 4) {
      entrenchScore += input.weights.entrenchForecastBlizzard * 0.5;
    }
    if (entrenchScore > 0) {
      candidates.push({
        score: entrenchScore,
        occupied: tile.territoryId,
        order: { type: "entrench", territoryId: tile.territoryId },
      });
    }

    const maxSend = tile.troopCount + (input.militia.get(tile.territoryId) ?? 0) - ORDER_CAPS.minGarrison;
    if (maxSend < 1) continue;
    for (const toId of input.adjacency.get(tile.territoryId) ?? []) {
      const dest = input.tiles.get(toId);
      if (dest === undefined) continue;
      const destNode = input.nodes.get(toId);
      const border = findBorder(input.map, tile.territoryId, toId);
      const freezeKey = edgeKey(tile.territoryId, toId);

      // Friendly transfer / evacuate.
      if (dest.ownerId === input.playerId) {
        for (const troopCount of transferSizes(maxSend)) {
          const pass = evaluateMarchPassability(
            input.map,
            input.state.activeHazards,
            tile.territoryId,
            toId,
            troopCount,
          );
          if (!pass.ok) continue;
          let score = input.weights.friendlyTransfer;
          if (input.forecastBlizzard.has(tile.territoryId) && !input.forecastBlizzard.has(toId)) {
            score += input.weights.evacuateForecastBlizzard;
          }
          if (
            border?.borderType === "frozen_river" &&
            input.forecastFreeze.has(freezeKey) &&
            !input.activeFreeze.has(freezeKey)
          ) {
            // Staging onto the approach before freeze opens — prefer holding fire.
            score += input.weights.stageFreezeCrossing * 0.25;
          }
          if (
            isFrontierTile(dest, input.adjacency, input.tiles, input.playerId) &&
            !frontier
          ) {
            score += 4;
          }
          candidates.push({
            score,
            occupied: tile.territoryId,
            order: { type: "march", fromId: tile.territoryId, toId, troopCount },
          });
        }
        continue;
      }

      // Hostile / neutral attack.
      const attackSizes = attackTroopSizes(maxSend, destNode?.terrain === "marsh");
      for (const troopCount of attackSizes) {
        const pass = evaluateMarchPassability(
          input.map,
          input.state.activeHazards,
          tile.territoryId,
          toId,
          troopCount,
        );
        if (!pass.ok) continue;

        const preview = previewMarchAttack({
          map: input.map,
          state: input.state,
          fromId: tile.territoryId,
          toId,
          attackerTroops: troopCount,
        });
        if ("ok" in preview && preview.ok === false) continue;
        if (!("outcome" in preview)) continue;

        let score = 0;
        if (preview.outcome === "attacker_wins") {
          score += input.weights.attackLethal;
          if (preview.attacker.troopsOut >= 2) score += input.weights.attackStrongWin;
          score += preview.attacker.troopsOut;
        } else if (preview.outcome === "mutual_wipe") {
          score += input.weights.attackEven + input.expansionPressure;
        } else {
          // Chip damage still useful when racing the conquest clock.
          score +=
            input.weights.attackLosing +
            (input.expansionPressure > 0 ? input.expansionPressure * 0.75 : 0);
        }

        // Neutrals are free expansion for every personality.
        if (dest.ownerId === null && preview.outcome === "attacker_wins") {
          score += 18 + input.expansionPressure * 2;
        } else if (preview.outcome === "attacker_wins") {
          score += input.expansionPressure * 1.5;
        }

        if (
          destNode?.terrain === "marsh" &&
          troopCount <= SCOUT_MARCH_MAX &&
          preview.outcome !== "attacker_wins"
        ) {
          score += input.weights.attackScoutMarsh;
        }

        if (
          border?.borderType === "frozen_river" &&
          input.forecastFreeze.has(freezeKey) &&
          !input.activeFreeze.has(freezeKey)
        ) {
          // River will open next round — prefer staging/entrench over crossing now.
          score += input.weights.stageFreezeCrossing * 0.1;
        }
        if (
          border?.borderType === "frozen_river" &&
          input.activeFreeze.has(freezeKey)
        ) {
          score += input.weights.openFreezeCrossing;
        }
        if (input.forecastBlizzard.has(tile.territoryId)) {
          score += input.weights.evacuateForecastBlizzard * 0.35;
        }
        if (destNode && destNode.landmark !== "none" && preview.outcome === "attacker_wins") {
          score += 6;
        }

        candidates.push({
          score,
          occupied: tile.territoryId,
          order: { type: "march", fromId: tile.territoryId, toId, troopCount },
        });
      }
    }
  }

  return candidates;
}

function pickTacticalOrders(
  candidates: readonly ScoredTactical[],
  cap: number,
): TacticalOrder[] {
  const ranked = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return tacticalKey(a.order) < tacticalKey(b.order)
      ? -1
      : tacticalKey(a.order) > tacticalKey(b.order)
        ? 1
        : 0;
  });

  const used = new Set<string>();
  const orders: TacticalOrder[] = [];
  for (const candidate of ranked) {
    if (orders.length >= cap) break;
    if (candidate.score <= 0) continue;
    if (used.has(candidate.occupied)) continue;
    used.add(candidate.occupied);
    orders.push(candidate.order);
  }
  return orders;
}

function tacticalKey(order: TacticalOrder): string {
  if (order.type === "entrench") return `entrench:${order.territoryId}`;
  return `march:${order.fromId}:${order.toId}:${order.troopCount}`;
}

function transferSizes(maxSend: number): number[] {
  const sizes = new Set<number>();
  sizes.add(maxSend);
  if (maxSend > 1) sizes.add(Math.ceil(maxSend / 2));
  if (maxSend >= 1) sizes.add(1);
  return [...sizes].sort((a, b) => b - a);
}

function attackTroopSizes(maxSend: number, marsh: boolean): number[] {
  const sizes = new Set<number>();
  sizes.add(maxSend);
  if (maxSend > 1) sizes.add(Math.max(1, maxSend - 1));
  if (maxSend >= 3) sizes.add(Math.ceil(maxSend * 0.75));
  if (marsh) {
    sizes.add(1);
    if (maxSend >= 2) sizes.add(2);
  }
  return [...sizes].filter((n) => n >= 1 && n <= maxSend).sort((a, b) => b - a);
}
