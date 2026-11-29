/**
 * Stage 5 — CalcBreakdown & Tree Node Power:
 *   Finalizes offence-dependent leech recovery caps, builds transparent Calcs Breakdown rows,
 *   computes passive/ascendancy point totals, and simulates tree node power deltas.
 */
import type {
  Build,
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
} from '@webpob/data';
import type { CalcSetupResult } from './calcSetup.js';
import type { CalcDefenceResult } from './calcDefence.js';
import { collectBuildModCoverage } from './calcCoverage.js';

export function assembleCalcOutput(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  offence: CalcOffenceOutput,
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
  const allocatedPoints = build.tree.allocatedNodeIds.filter((id) => {
    if (id === startNodeId) return false;
    const node = tree.nodes[id];
    if (!node) return false;
    return !node.ascendancyId;
  }).length;
  const ascendancyPoints = build.tree.allocatedNodeIds.filter((id) => {
    if (id === ascStartNodeId) return false;
    const node = tree.nodes[id];
    return Boolean(node?.ascendancyId);
  }).length;

  const coverage = collectBuildModCoverage(build, setup);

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

/**
 * Simulates toggling a passive skill node (allocating shortest path or removing+pruning)
 * to compute live `NodePowerDelta` (`ΔDPS`, `ΔLife`, `ΔES`, `ΔEHP`) for tree hover tooltips.
 */
export function computeNodePowerWithRunner(
  build: Build,
  nodeId: number,
  calculateFn: (b: Build) => CalcOutput,
  baseline?: CalcOutput,
): NodePowerDelta {
  const baseOut = baseline ?? calculateFn(build);
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const startNodeId = tree.classStartNodeIds[build.classId] ?? build.tree.allocatedNodeIds[0] ?? 0;
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const rootIds = ascStartNodeId ? [startNodeId, ascStartNodeId] : [startNodeId];

  const allAllocated = new Set<number>([
    ...build.tree.allocatedNodeIds,
    ...(build.game === 'poe2'
      ? build.activeWeaponSet === 2
        ? build.tree.weaponSet2NodeIds
        : build.tree.weaponSet1NodeIds
      : []),
  ]);

  const isAllocated = allAllocated.has(nodeId);
  let simulatedBuild: Build;

  if (isAllocated) {
    if (rootIds.includes(nodeId)) {
      return { nodeId, isAllocated: true, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const pruned = removeNodeAndPruneDisconnected(tree, [...allAllocated], rootIds, nodeId);
    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: pruned,
        weaponSet1NodeIds: build.tree.weaponSet1NodeIds.filter((id) => pruned.includes(id)),
        weaponSet2NodeIds: build.tree.weaponSet2NodeIds.filter((id) => pruned.includes(id)),
      },
    };
  } else {
    const path = findShortestPathToNode(tree, allAllocated, nodeId);
    if (path.length === 0) {
      return { nodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: [...build.tree.allocatedNodeIds, ...path],
      },
    };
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
