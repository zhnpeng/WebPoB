import type { Build, CalcOutput } from '@webpob/core';

export type TreeSpecSnapshot = Build['tree'];

export interface TreeSpecDelta {
  dpsPct: number;
  ehpPct: number;
  currentDps: number;
  compareDps: number;
  currentEhp: number;
  compareEhp: number;
}

/**
 * Resolves a valid comparison tree spec index that differs from `activeIdx`, or `null` when comparison is inactive.
 */
export function resolveTreeSpecCompareIndex(
  specCount: number,
  activeIdx: number,
  compareSpecIdx: number | null,
): number | null {
  if (specCount <= 1 || compareSpecIdx === null) return null;
  if (compareSpecIdx < 0 || compareSpecIdx >= specCount || compareSpecIdx === activeIdx) {
    return null;
  }
  return compareSpecIdx;
}

/**
 * Constructs an immutable `Build` snapshot substituting `spec` as the active passive tree
 * so the calculation worker can evaluate the baseline comparison spec cleanly.
 */
export function buildBuildForTreeSpec(build: Build, spec: TreeSpecSnapshot): Build {
  return {
    ...build,
    tree: {
      ...spec,
      allocatedNodeIds: [...spec.allocatedNodeIds],
      weaponSet1NodeIds: [...spec.weaponSet1NodeIds],
      weaponSet2NodeIds: [...spec.weaponSet2NodeIds],
      masteryEffects: { ...spec.masteryEffects },
      ...(spec.socketedJewels ? { socketedJewels: { ...spec.socketedJewels } } : {}),
      ...(spec.attributeOverrides ? { attributeOverrides: { ...spec.attributeOverrides } } : {}),
    },
  };
}

/**
 * Computes percentage DPS and EHP delta of `currentCalc` relative to `compareCalc`.
 */
export function computeTreeSpecDelta(
  currentCalc: CalcOutput,
  compareCalc: CalcOutput,
): TreeSpecDelta {
  const currentDps = currentCalc.offence.fullDps ?? currentCalc.offence.totalDps;
  const compareDps = compareCalc.offence.fullDps ?? compareCalc.offence.totalDps;
  const currentEhp = currentCalc.defence.effectiveHitPool;
  const compareEhp = compareCalc.defence.effectiveHitPool;

  const dpsPct =
    compareDps > 0
      ? ((currentDps - compareDps) / compareDps) * 100
      : currentDps > 0
        ? 100
        : 0;
  const ehpPct =
    compareEhp > 0
      ? ((currentEhp - compareEhp) / compareEhp) * 100
      : currentEhp > 0
        ? 100
        : 0;

  return {
    dpsPct,
    ehpPct,
    currentDps,
    compareDps,
    currentEhp,
    compareEhp,
  };
}

/**
 * Computes added and removed node ID sets comparing `currentTree` against `compareSpec`.
 */
export function computeTreeSpecNodeDiff(
  currentTree: TreeSpecSnapshot,
  compareSpec: TreeSpecSnapshot | null,
): { added: Set<number>; removed: Set<number> } {
  const added = new Set<number>();
  const removed = new Set<number>();
  if (!compareSpec) return { added, removed };

  const curSet = new Set<number>([
    ...currentTree.allocatedNodeIds,
    ...currentTree.weaponSet1NodeIds,
    ...currentTree.weaponSet2NodeIds,
  ]);
  const cmpSet = new Set<number>([
    ...compareSpec.allocatedNodeIds,
    ...compareSpec.weaponSet1NodeIds,
    ...compareSpec.weaponSet2NodeIds,
  ]);

  for (const id of curSet) {
    if (!cmpSet.has(id)) added.add(id);
  }
  for (const id of cmpSet) {
    if (!curSet.has(id)) removed.add(id);
  }
  return { added, removed };
}
