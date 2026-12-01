import { describe, expect, it } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import {
  buildBuildForTreeSpec,
  computeTreeSpecDelta,
  computeTreeSpecNodeDiff,
  resolveTreeSpecCompareIndex,
} from './treeSpecDiff';

describe('Multi-spec tree comparison utilities', () => {
  it('resolves valid comparison indices and disables self or single-spec comparisons', () => {
    expect(resolveTreeSpecCompareIndex(1, 0, 0)).toBeNull();
    expect(resolveTreeSpecCompareIndex(2, 1, 1)).toBeNull();
    expect(resolveTreeSpecCompareIndex(2, 1, null)).toBeNull();
    expect(resolveTreeSpecCompareIndex(2, 1, 5)).toBeNull();
    expect(resolveTreeSpecCompareIndex(2, 1, 0)).toBe(0);
    expect(resolveTreeSpecCompareIndex(3, 0, 2)).toBe(2);
  });

  it('builds an immutable comparison Build substituting the target tree spec', () => {
    const base = createEmptyBuild('poe2');
    const altSpec = {
      title: 'Crit Spec',
      treeVersion: '0_5',
      allocatedNodeIds: [54447, 1001, 1002],
      weaponSet1NodeIds: [2001],
      weaponSet2NodeIds: [3001],
      masteryEffects: { 1002: '20% increased Damage' },
      socketedJewels: { 9001: 'jewel-1' },
      attributeOverrides: { 1001: 'str' as const },
    };
    const cmpBuild = buildBuildForTreeSpec(base, altSpec);
    expect(cmpBuild.tree.title).toBe('Crit Spec');
    expect(cmpBuild.tree.allocatedNodeIds).toEqual([54447, 1001, 1002]);
    expect(cmpBuild.tree.weaponSet1NodeIds).toEqual([2001]);
    expect(cmpBuild.tree.weaponSet2NodeIds).toEqual([3001]);
    expect(cmpBuild.tree.socketedJewels).toEqual({ 9001: 'jewel-1' });
    // Mutating the comparison copy must not mutate the source spec
    cmpBuild.tree.allocatedNodeIds.push(9999);
    expect(altSpec.allocatedNodeIds).toEqual([54447, 1001, 1002]);
  });

  it('computes live percentage DPS and EHP deltas (preferring fullDps and guarding zero baselines)', () => {
    const sample = createEmptyBuild('poe2');
    const cur = createEmptyCalcOutput(sample);
    const cmp = createEmptyCalcOutput(sample);

    cur.offence.totalDps = 100_000;
    cur.offence.fullDps = 125_000;
    cur.defence.effectiveHitPool = 44_000;

    cmp.offence.totalDps = 90_000;
    cmp.offence.fullDps = 100_000;
    cmp.defence.effectiveHitPool = 50_000;

    const delta = computeTreeSpecDelta(cur, cmp);
    expect(delta.dpsPct).toBeCloseTo(25.0, 3);
    expect(delta.ehpPct).toBeCloseTo(-12.0, 3);

    // Zero baseline safety
    const zeroCmp = createEmptyCalcOutput(sample);
    const fromZero = computeTreeSpecDelta(cur, zeroCmp);
    expect(fromZero.dpsPct).toBe(100);
    expect(fromZero.ehpPct).toBe(100);
    expect(computeTreeSpecDelta(zeroCmp, zeroCmp)).toMatchObject({ dpsPct: 0, ehpPct: 0 });
  });

  it('computes added and removed node sets across shared and weapon-set allocations', () => {
    const currentTree = {
      title: 'Spec 2',
      treeVersion: '0_5',
      allocatedNodeIds: [1, 2, 3, 4],
      weaponSet1NodeIds: [10],
      weaponSet2NodeIds: [20],
      masteryEffects: {},
    };
    const compareSpec = {
      title: 'Spec 1',
      treeVersion: '0_5',
      allocatedNodeIds: [1, 2, 5],
      weaponSet1NodeIds: [11],
      weaponSet2NodeIds: [20],
      masteryEffects: {},
    };

    const { added, removed } = computeTreeSpecNodeDiff(currentTree, compareSpec);
    expect([...added].sort((a, b) => a - b)).toEqual([3, 4, 10]);
    expect([...removed].sort((a, b) => a - b)).toEqual([5, 11]);
    expect(computeTreeSpecNodeDiff(currentTree, null)).toEqual({ added: new Set(), removed: new Set() });
  });
});
