import type { Build, CalcOutput, GameId, PassiveTreeData, TreeSpec } from '@webpob/core';

export function resolveTreeSpecCompareIndex(
  specCount: number,
  activeIdx: number,
  compareIdx: number | null,
): number | null {
  return compareIdx !== null &&
    Number.isInteger(compareIdx) &&
    compareIdx >= 0 &&
    compareIdx < specCount &&
    compareIdx !== activeIdx
    ? compareIdx
    : null;
}

/** Independent snapshot: worker inputs must never alias editable tree state. */
export function buildBuildForTreeSpec(build: Build, spec: TreeSpec): Build {
  const { tree: _tree, treeSpecs: _specs, activeTreeSpecIndex: _index, ...metadata } = build;
  const tree = structuredClone(spec);
  if (build.game === 'poe1') metadata.secondaryAscendancyId = spec.secondaryAscendancyId;
  return { ...structuredClone(metadata), tree, treeSpecs: [tree], activeTreeSpecIndex: 0 };
}

const canonicalizeIds = (ids: readonly number[], tree?: PassiveTreeData) =>
  new Set(ids.map((id) => (tree ? (tree.nodes[id]?.shadowOfNodeId ?? id) : id)));

export function collectCanonicalSpecNodeSet(spec: TreeSpec, tree?: PassiveTreeData): Set<number> {
  return canonicalizeIds(
    [...spec.allocatedNodeIds, ...spec.weaponSet1NodeIds, ...spec.weaponSet2NodeIds, ...(spec.weaponSet3NodeIds ?? [])],
    tree,
  );
}

const symmetricCount = (a: readonly number[], b: readonly number[], tree?: PassiveTreeData) => {
  const x = canonicalizeIds(a, tree),
    y = canonicalizeIds(b, tree);
  return [...x].filter((id) => !y.has(id)).length + [...y].filter((id) => !x.has(id)).length;
};
export function computeTreeSpecNodeDiff(
  currentTree: TreeSpec,
  compareSpec: TreeSpec,
  tree?: PassiveTreeData,
) {
  const current = collectCanonicalSpecNodeSet(currentTree, tree),
    baseline = collectCanonicalSpecNodeSet(compareSpec, tree);
  const added = new Set([...current].filter((id) => !baseline.has(id)));
  const removed = new Set([...baseline].filter((id) => !current.has(id)));
  const shared = new Set([...current].filter((id) => baseline.has(id)));
  const starts = new Set(Object.values(tree?.classStartNodeIds ?? {}));
  const respecPoints = [...removed].filter(
    (id) => !starts.has(id) && tree?.nodes[id]?.kind !== 'start',
  ).length;
  return {
    added,
    removed,
    shared,
    respecPoints,
    ws1ChangedCount: symmetricCount(currentTree.weaponSet1NodeIds, compareSpec.weaponSet1NodeIds, tree),
    ws2ChangedCount: symmetricCount(currentTree.weaponSet2NodeIds, compareSpec.weaponSet2NodeIds, tree),
    ws3ChangedCount: symmetricCount(currentTree.weaponSet3NodeIds ?? [], compareSpec.weaponSet3NodeIds ?? [], tree),
  };
}

export type CompareCategory = 'offence' | 'defence' | 'resists' | 'attributes';
export interface StatCompareRow {
  id: string;
  category: CompareCategory;
  current: number;
  baseline: number;
  delta: number;
  deltaPct: number | null;
  format: 'number' | 'percent' | 'points';
  higherIsBetter: boolean;
}
export function diffCalcOutputs(
  currentCalc: CalcOutput,
  compareCalc: CalcOutput,
  game: GameId,
): StatCompareRow[] {
  const result: StatCompareRow[] = [];
  const add = (
    id: string,
    category: CompareCategory,
    current: number,
    baseline: number,
    format: StatCompareRow['format'] = 'number',
  ) => {
    const delta = current - baseline;
    if (!Number.isFinite(current) || !Number.isFinite(baseline) || Math.abs(delta) <= 1e-6) return;
    result.push({
      id,
      category,
      current,
      baseline,
      delta,
      deltaPct: baseline === 0 ? null : (delta / Math.abs(baseline)) * 100,
      format,
      higherIsBetter: true,
    });
  };
  const c = currentCalc.offence,
    b = compareCalc.offence;
  add('totalDps', 'offence', c.fullDps ?? c.totalDps, b.fullDps ?? b.totalDps);
  for (const key of ['hitDps', 'averageHit', 'critChance', 'critMultiplier', 'hitChance'] as const)
    add(
      key,
      'offence',
      c[key],
      b[key],
      ['critChance', 'critMultiplier', 'hitChance'].includes(key) ? 'percent' : 'number',
    );
  const d = currentCalc.defence,
    e = compareCalc.defence;
  for (const key of [
    'effectiveHitPool',
    'life',
    'energyShield',
    'manaUnreserved',
    'mana',
    'armour',
    'evasion',
    'blockChance',
    'spellBlockChance',
  ] as const)
    add(key, 'defence', d[key], e[key], key.endsWith('Chance') ? 'percent' : 'number');
  if (game === 'poe1')
    add(
      'spellSuppressionChance',
      'defence',
      d.spellSuppressionChance,
      e.spellSuppressionChance,
      'percent',
    );
  if (game === 'poe2')
    for (const key of ['spirit', 'spiritUnreserved'] as const) add(key, 'defence', d[key], e[key]);
  for (const key of ['fireResist', 'coldResist', 'lightningResist', 'chaosResist'] as const)
    add(key, 'resists', d[key], e[key], 'percent');
  for (const key of ['str', 'dex', 'int'] as const)
    add(key, 'attributes', d[key], e[key], 'points');
  return result;
}
