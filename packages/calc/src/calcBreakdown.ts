/**
 * Stage 5 — CalcBreakdown & Tree Node Power:
 *   Finalizes offence-dependent leech recovery caps, builds transparent Calcs Breakdown rows,
 *   computes passive/ascendancy point totals, and simulates tree node power deltas.
 */
import type {
  Build,
  Mod,
  CalcOffenceOutput,
  CalcOutput,
  NodePowerDelta,
  StatBreakdownRow,
} from '@webpob/core';
import {
  findShortestPathToNode,
  getAscendancyStartNodeId,
  getTreeForGame,
  removeNodeAndPruneDisconnected,
  resolveCanonicalPassiveNodeId,
} from '@webpob/data';
import type { CalcSetupResult } from './calcSetup.js';
import type { CalcDefenceResult } from './calcDefence.js';
import { calculateBuild, prepareBuildOffenceRunner, arePreparedNodeModsSafe, canReusePassiveNodeStats } from './engine.js';
import { parseModLines } from './modParser.js';
import { collectBuildModCoverage } from './calcCoverage.js';

export function assembleCalcOutput(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  offence: CalcOffenceOutput,
  cachedCoverage?: CalcOutput['coverage'],
): CalcOutput {
  const { db, ruleset, tree, warnings } = setup;
  const {
    defence,
    str,
    dex,
    int,
    strStat,
    dexStat,
    intStat,
    life,
    lifeEval,
    energyShield,
    esEval,
    ward,
    wardEval,
    mana,
    manaEval,
    spirit,
    spiritEval,
    armour,
    armourEval,
    evasion,
    evasionEval,
    moveSpeedEval,
    momPct,
  } = def;

  // Leech rates are capped by the standard PoE maximum recovery per second.
  const lifeLeechPct = db.sum('BASE', 'LifeLeech');
  if (lifeLeechPct > 0 && offence.hitDps > 0) {
    const rawLifeLeech = offence.hitDps * (lifeLeechPct / 100);
    const capLifeLeech = life * 0.2 * (1 + db.sum('INC', 'LifeMaxLeechRateInc') / 100);
    defence.lifeLeechRate = Math.round(Math.min(rawLifeLeech, capLifeLeech));
  }
  const esLeechPct = db.sum('BASE', 'EsLeech');
  if (esLeechPct > 0 && offence.hitDps > 0) {
    const rawEsLeech = offence.hitDps * (esLeechPct / 100);
    const capEsLeech = energyShield * 0.1 * (1 + db.sum('INC', 'EsMaxLeechRateInc') / 100);
    defence.esLeechRate = Math.round(Math.min(rawEsLeech, capEsLeech));
  }

  // 9. Build transparent Calcs Breakdown rows
  const breakdowns: StatBreakdownRow[] = [
    { label: 'Maximum Life', labelZh: '最大生命', ...lifeEval, total: life },
    { label: 'Maximum Energy Shield', labelZh: '最大能量护盾', ...esEval, total: energyShield },
    ...(ward > 0 ? [{ label: 'Ward', labelZh: '结界', ...wardEval, total: ward }] : []),
    { label: 'Maximum Mana', labelZh: '最大魔力', ...manaEval, total: mana },
    ...(ruleset.supportsSpirit
      ? [{ label: 'Spirit', labelZh: '精魂', ...spiritEval, total: spirit }]
      : []),
    { label: 'Armour', labelZh: '护甲', ...armourEval, total: armour },
    { label: 'Evasion Rating', labelZh: '闪避值', ...evasionEval, total: evasion },
    { label: 'Strength', labelZh: '力量', ...strStat, total: str },
    { label: 'Dexterity', labelZh: '敏捷', ...dexStat, total: dex },
    { label: 'Intelligence', labelZh: '智慧', ...intStat, total: int },
    { label: 'Movement Speed (%)', labelZh: '移动速度 (%)', ...moveSpeedEval, total: defence.movementSpeedPct },
    ...(momPct > 0
      ? [
          {
            label: 'Mind Over Matter (%)',
            labelZh: '心灵升华魔力承伤 (%)',
            ...db.calcStat('DamageTakenFromManaBeforeLife'),
            total: momPct,
          },
        ]
      : []),
  ];

  // Exclude start node and ascendancy nodes from main passive point count (just like PoB)
  const startNodeId = tree.classStartNodeIds[build.classId];
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStartNodeId =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const canonicalAllocated = [
    ...new Set(build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))),
  ];
  const allocatedPoints = canonicalAllocated.filter((id) => {
    if (id === startNodeId) return false;
    const node = tree.nodes[id];
    if (!node) return false;
    return !node.ascendancyId;
  }).length;
  const ascendancyPoints = canonicalAllocated.filter((id) => {
    if (id === ascStartNodeId || id === secondaryAscStartNodeId) return false;
    const node = tree.nodes[id];
    return Boolean(node?.ascendancyId);
  }).length;

  const coverage = cachedCoverage ?? collectBuildModCoverage(build, setup);

  return {
    game: build.game,
    offence,
    defence,
    breakdowns,
    allocatedPoints,
    ascendancyPoints,
    weaponSet1Points: build.tree.weaponSet1NodeIds.length,
    weaponSet2Points: build.tree.weaponSet2NodeIds.length,
    warnings,
    coverage,
  };
}

function createNodePowerContext(build: Build) {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const startNodeId = tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const rootIds = ascStartNodeId ? [startNodeId, ascStartNodeId] : [startNodeId];

  const allAllocated = new Set<number>([
    ...build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)),
    ...(build.game === 'poe2'
      ? (build.activeWeaponSet === 2
          ? build.tree.weaponSet2NodeIds
          : build.tree.weaponSet1NodeIds
        ).map((id) => resolveCanonicalPassiveNodeId(tree, id))
      : []),
  ]);

  return { tree, rootIds, allAllocated };
}

/**
 * Simulates toggling a passive skill node (allocating shortest path or removing+pruning)
 * to compute live `NodePowerDelta` (`ΔDPS`, `ΔLife`, `ΔES`, `ΔEHP`) for tree hover tooltips.
 */
export function computeNodePowerWithRunner(
  build: Build,
  nodeId: number,
  calculateFn: (b: Build) => CalcOutput,
  baseline?: CalcOutput,
  context = createNodePowerContext(build),
): NodePowerDelta {
  const baseOut = baseline ?? calculateFn(build);
  const { tree, rootIds, allAllocated } = context;

  const isAllocated = allAllocated.has(nodeId);
  let simulatedBuild: Build;

  if (isAllocated) {
    if (rootIds.includes(nodeId)) {
      return { nodeId, isAllocated: true, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const pruned = removeNodeAndPruneDisconnected(tree, [...allAllocated], rootIds, nodeId);
    const prunedSet = new Set(pruned);
    const nextShared = build.tree.allocatedNodeIds.filter((id) => prunedSet.has(id));
    const sharedChanged = nextShared.length !== build.tree.allocatedNodeIds.length;

    let nextWs1: number[];
    let nextWs2: number[];
    if (build.game === 'poe2') {
      if (build.activeWeaponSet === 2) {
        nextWs2 = build.tree.weaponSet2NodeIds.filter((id) => prunedSet.has(id));
        if (sharedChanged && build.tree.weaponSet1NodeIds.length > 0) {
          const ws1Pruned = new Set(
            removeNodeAndPruneDisconnected(
              tree,
              [...build.tree.allocatedNodeIds, ...build.tree.weaponSet1NodeIds],
              rootIds,
              nodeId,
            ),
          );
          nextWs1 = build.tree.weaponSet1NodeIds.filter((id) => ws1Pruned.has(id));
        } else {
          nextWs1 = build.tree.weaponSet1NodeIds;
        }
      } else {
        nextWs1 = build.tree.weaponSet1NodeIds.filter((id) => prunedSet.has(id));
        if (sharedChanged && build.tree.weaponSet2NodeIds.length > 0) {
          const ws2Pruned = new Set(
            removeNodeAndPruneDisconnected(
              tree,
              [...build.tree.allocatedNodeIds, ...build.tree.weaponSet2NodeIds],
              rootIds,
              nodeId,
            ),
          );
          nextWs2 = build.tree.weaponSet2NodeIds.filter((id) => ws2Pruned.has(id));
        } else {
          nextWs2 = build.tree.weaponSet2NodeIds;
        }
      }
    } else {
      nextWs1 = build.tree.weaponSet1NodeIds.filter((id) => prunedSet.has(id));
      nextWs2 = build.tree.weaponSet2NodeIds.filter((id) => prunedSet.has(id));
    }

    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: nextShared,
        weaponSet1NodeIds: nextWs1,
        weaponSet2NodeIds: nextWs2,
      },
    };
  } else {
    const path = findShortestPathToNode(tree, allAllocated, nodeId);
    if (path.length === 0) {
      return { nodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const pathSet = new Set(path);
    const sharedSet = new Set(build.tree.allocatedNodeIds);
    const activeWsNodes =
      build.game === 'poe2'
        ? build.activeWeaponSet === 2
          ? build.tree.weaponSet2NodeIds
          : build.tree.weaponSet1NodeIds
        : [];
    const attachesToShared = path.some((id) =>
      (tree.nodes[id]?.adjacent ?? []).some((neighbor) => sharedSet.has(neighbor)),
    );
    const allocateIntoActiveWeaponSet =
      build.game === 'poe2' && activeWsNodes.length > 0 && !attachesToShared;

    if (allocateIntoActiveWeaponSet) {
      if (build.activeWeaponSet === 2) {
        simulatedBuild = {
          ...build,
          tree: {
            ...build.tree,
            weaponSet1NodeIds: build.tree.weaponSet1NodeIds.filter((id) => !pathSet.has(id)),
            weaponSet2NodeIds: [...new Set([...build.tree.weaponSet2NodeIds, ...path])],
          },
        };
      } else {
        simulatedBuild = {
          ...build,
          tree: {
            ...build.tree,
            weaponSet1NodeIds: [...new Set([...build.tree.weaponSet1NodeIds, ...path])],
            weaponSet2NodeIds: build.tree.weaponSet2NodeIds.filter((id) => !pathSet.has(id)),
          },
        };
      }
    } else {
      simulatedBuild = {
        ...build,
        tree: {
          ...build.tree,
          allocatedNodeIds: [...new Set([...build.tree.allocatedNodeIds, ...path])],
          ...(build.game === 'poe2'
            ? {
                weaponSet1NodeIds: build.tree.weaponSet1NodeIds.filter((id) => !pathSet.has(id)),
                weaponSet2NodeIds: build.tree.weaponSet2NodeIds.filter((id) => !pathSet.has(id)),
              }
            : {}),
        },
      };
    }
  }

  const nextOut = calculateFn(simulatedBuild);
  const dpsDelta = nextOut.offence.totalDps - baseOut.offence.totalDps;
  const dpsDeltaPct =
    baseOut.offence.totalDps > 0
      ? Math.round((dpsDelta / baseOut.offence.totalDps) * 1000) / 10
      : 0;

  return {
    nodeId,
    isAllocated,
    dpsDelta,
    dpsDeltaPct,
    lifeDelta: nextOut.defence.life - baseOut.defence.life,
    esDelta: nextOut.defence.energyShield - baseOut.defence.energyShield,
    ehpDelta: nextOut.defence.effectiveHitPool - baseOut.defence.effectiveHitPool,
  };
}

/** Batch advisor: reuse the prepared player for plain offensive paths, fully simulate every other node. */
export function computeNodePowerBatch(
  build: Build,
  candidateNodeIds: readonly number[],
  baseline?: CalcOutput,
): Map<number, NodePowerDelta> {
  if (candidateNodeIds.length === 0) return new Map();
  const runner = prepareBuildOffenceRunner(build, baseline);
  const baseOut = baseline ?? runner.baseline;
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const allocated = new Set([...build.tree.allocatedNodeIds, ...(build.game === 'poe2'
    ? build.activeWeaponSet === 2 ? build.tree.weaponSet2NodeIds : build.tree.weaponSet1NodeIds : [])]);
  const context = createNodePowerContext(build);
  const parsed = new Map<number, Mod[] | null>();
  const getPlainMods = (id: number): Mod[] | null => {
    if (parsed.has(id)) return parsed.get(id)!;
    const node = tree.nodes[id];
    let mods: Mod[] | null = null;
    if (canReusePassiveNodeStats(node)) {
      // Match CalcSetup's legacy passive parser context; speed/reservation clauses are excluded by the allowlist.
      const candidate = parseModLines(node.stats, `Tree: ${node.name.en}`);
      if (arePreparedNodeModsSafe(candidate)) mods = candidate;
    }
    parsed.set(id, mods);
    return mods;
  };
  const calculateCandidate = (candidate: Build): CalcOutput => {
    if (
      runner.canReuseNodes &&
      candidate.tree.weaponSet1NodeIds === build.tree.weaponSet1NodeIds &&
      candidate.tree.weaponSet2NodeIds === build.tree.weaponSet2NodeIds &&
      build.tree.allocatedNodeIds.every((id) => candidate.tree.allocatedNodeIds.includes(id))
    ) {
      const added = candidate.tree.allocatedNodeIds.filter((id) => !allocated.has(id));
      const mods = added.map(getPlainMods);
      if (mods.length && mods.every((value): value is Mod[] => value !== null)) {
        return runner.evaluateNodeMods(candidate, mods.flat());
      }
    }
    return calculateBuild(candidate);
  };
  const results = new Map<number, NodePowerDelta>();
  for (const nodeId of candidateNodeIds) {
    if (!results.has(nodeId)) results.set(nodeId, computeNodePowerWithRunner(build, nodeId, calculateCandidate, baseOut, context));
  }
  return results;
}
