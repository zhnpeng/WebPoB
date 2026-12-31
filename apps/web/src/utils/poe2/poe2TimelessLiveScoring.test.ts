import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  calculateBuild,
  listPoe2TimelessModRawStats,
  searchPoe2TimelessJewelSeeds,
} from '@webpob/calc';
import type { TimelessJewelDataset } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerTimelessJewelData,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { getPoe2ActiveAllocatedNodeSet } from './poe2TimelessFinderHelpers';
import {
  runPoe2TimelessLiveSearch,
  scorePoe2TimelessModImpacts,
  type Poe2TimelessModImpact,
  type Poe2TimelessSearchOptions,
} from './poe2TimelessLiveScoring';

const readData = <T,>(file: string): T => JSON.parse(readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
const tree = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json'));
const dataset = readData<TimelessJewelDataset>('poe2-timeless-jewels.json');
const options: Poe2TimelessSearchOptions = {
  jewelKey: 'heroicTragedy', socketNodeId: 344, scope: 'all_in_radius', desiredMods: [],
};

beforeAll(() => {
  registerTreeData(tree);
  registerTimelessJewelData('poe2', dataset);
});

function makeBuild() {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = tree.version;
  build.tree.allocatedNodeIds = [tree.classStartNodeIds[build.classId]!];
  build.config.customMods = '+250 to maximum Energy Shield';
  return build;
}

describe('PoE 2 Timeless Jewel live scoring', () => {
  it('uses planning Tribute for each Undying Hate probe while retaining existing custom modifiers', () => {
    const build = makeBuild();
    const impacts = scorePoe2TimelessModImpacts({ build, jewelKey: 'undyingHate', socketNodeId: 344, tree, dataset });
    expect(Object.keys(impacts)).toHaveLength(29);
    const baselineMods = `${build.config.customMods}\n+40 to Tribute`;
    const { rawStatsEn } = listPoe2TimelessModRawStats('undyingHate', tree.version, dataset)
      .find(entry => entry.id === 'abyss_notable_25')!;
    const baseline = calculateBuild({ ...build, config: { ...build.config, customMods: baselineMods } });
    const probe = calculateBuild({ ...build, config: { ...build.config, customMods: [baselineMods, ...rawStatsEn].join('\n') } });
    const ehpDelta = probe.defence.effectiveHitPool - baseline.defence.effectiveHitPool;
    expect(ehpDelta).toBeGreaterThan(0);
    expect(impacts.abyss_notable_25).toMatchObject({
      ehpDelta, ehpDeltaPct: ehpDelta / baseline.defence.effectiveHitPool * 100,
    });
    expect(Object.values(impacts).every(impact => Object.values(impact).every(Number.isFinite))).toBe(true);
    expect(build.config.customMods).toBe('+250 to maximum Energy Shield');
  });

  it('preserves seed score order and evaluates the first five planned seeds even with an exhausted budget', () => {
    const build = makeBuild();
    const desiredMods = [{ passiveId: 'kalguur_notable35', weight: 2 }];
    const scoreOptions = { ...options, desiredMods, limit: 9 };
    const search = searchPoe2TimelessJewelSeeds({
      ...scoreOptions, tree, dataset, allocatedNodeIds: getPoe2ActiveAllocatedNodeSet(build),
    });
    const live = runPoe2TimelessLiveSearch({ build, options: scoreOptions, tree, dataset, budgetMs: 0 });
    expect(live.map(({ impact: _impact, ...match }) => match)).toEqual(search);
    expect(live.filter(match => match.impact)).toHaveLength(5);
    expect(live.some(match => match.impact?.ehpDelta && match.impact.ehpDelta > 0)).toBe(true);
    expect(live[0]?.notableChanges.every(change => !change.allocated)).toBe(true);
    expect(build.tree.allocatedNodeIds).toEqual([tree.classStartNodeIds[build.classId]]);
  });

  it.each(['dps', 'ehp'] as const)('combines both metric shortlists and ranks by evaluated %s impact', rankBy => {
    const build = makeBuild();
    const zero: Poe2TimelessModImpact = { dpsDelta: 0, dpsDeltaPct: 0, ehpDelta: 0, ehpDeltaPct: 0, lifeDelta: 0 };
    const modImpacts = {
      kalguur_notable26: { ...zero, dpsDeltaPct: 10 },
      kalguur_notable35: { ...zero, ehpDeltaPct: 20 },
      outsidePool: { ...zero, dpsDeltaPct: 1000, ehpDeltaPct: 1000 },
    };
    const baseSearch = { ...options, tree, dataset, allocatedNodeIds: getPoe2ActiveAllocatedNodeSet(build) };
    const primary = rankBy === 'dps' ? 'kalguur_notable26' : 'kalguur_notable35';
    const secondary = rankBy === 'dps' ? 'kalguur_notable35' : 'kalguur_notable26';
    const primarySeeds = searchPoe2TimelessJewelSeeds({ ...baseSearch, limit: 24, desiredMods: [{ passiveId: primary, weight: 1 }] }).map(match => match.seed);
    const secondarySeeds = searchPoe2TimelessJewelSeeds({ ...baseSearch, limit: 10, desiredMods: [{ passiveId: secondary, weight: 1 }] }).map(match => match.seed);
    const live = runPoe2TimelessLiveSearch({ build, options: { ...options, rankBy, modImpacts }, tree, dataset, budgetMs: 0 });
    expect(new Set(live.map(match => match.seed))).toEqual(new Set([...new Set([...primarySeeds, ...secondarySeeds])].slice(0, 30)));
    expect(live.slice(0, 5).every(match => match.impact)).toBe(true);
    expect(live.slice(0, 5).some(match => !primarySeeds.includes(match.seed))).toBe(true);
    const metric = rankBy === 'dps' ? 'dpsDeltaPct' : 'ehpDeltaPct';
    const values = live.slice(0, 5).map(match => match.impact![metric]);
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });

  it('falls back to 20 valid seeds when no pool notable has a positive score', () => {
    const build = makeBuild();
    build.skills = [];
    const live = runPoe2TimelessLiveSearch({
      build, options: { ...options, rankBy: 'dps' }, tree, dataset, modImpacts: {}, budgetMs: 0,
    });
    expect(live).toHaveLength(20);
    expect(new Set(live.map(match => match.seed)).size).toBe(20);
    expect(live[0]?.impact).toMatchObject({ dpsDelta: 0, dpsDeltaPct: 0 });
  });
});
