import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  calculateBuild,
  countAllocatedPoe2SocketTribute,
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
import {
  createPoe2TimelessJewelItem,
  equipPoe2TimelessFinderItem,
  getPoe2ActiveAllocatedNodeSet,
} from './poe2TimelessFinderHelpers';
import {
  Poe2TimelessImpactCache,
  runPoe2TimelessLiveSearch,
  sameTimelessInput,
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

  it('plans unallocated selected notables for both mixed-radius and explicit custom targets', () => {
    const build = makeBuild();
    // Allocate a single notable (#34617) inside socket #344 alongside 13 unallocated notables in radius.
    const allocOnly = runPoe2TimelessLiveSearch({
      build: { ...build, tree: { ...build.tree, allocatedNodeIds: [tree.classStartNodeIds[build.classId]!, 34617] } },
      options: { jewelKey: 'heroicTragedy', conqueror: 'Vorana', socketNodeId: 344, scope: 'allocated', exactSeed: 100, desiredMods: [] },
      tree, dataset,
    });
    const mixedAll = runPoe2TimelessLiveSearch({
      build: { ...build, tree: { ...build.tree, allocatedNodeIds: [tree.classStartNodeIds[build.classId]!, 34617] } },
      options: { jewelKey: 'heroicTragedy', conqueror: 'Vorana', socketNodeId: 344, scope: 'all_in_radius', exactSeed: 100, desiredMods: [] },
      tree, dataset,
    });
    expect(mixedAll[0]?.notableChanges.length).toBeGreaterThan(allocOnly[0]?.notableChanges.length ?? 0);
    expect(mixedAll[0]?.impact?.ehpDeltaPct).not.toBe(allocOnly[0]?.impact?.ehpDeltaPct);

    // Explicit unallocated target #58016 yields identical live impact regardless of nominal scope.
    const customInAll = runPoe2TimelessLiveSearch({
      build,
      options: { jewelKey: 'heroicTragedy', conqueror: 'Vorana', socketNodeId: 344, scope: 'all_in_radius', selectedNodeIds: [58016], exactSeed: 100, desiredMods: [] },
      tree, dataset,
    });
    const customInAllocated = runPoe2TimelessLiveSearch({
      build,
      options: { jewelKey: 'heroicTragedy', conqueror: 'Vorana', socketNodeId: 344, scope: 'allocated', selectedNodeIds: [58016], exactSeed: 100, desiredMods: [] },
      tree, dataset,
    });
    expect(customInAllocated[0]?.impact?.ehpDeltaPct).toBeCloseTo(customInAll[0]!.impact!.ehpDeltaPct, 5);
    expect(customInAllocated[0]!.impact!.ehpDeltaPct).toBeGreaterThan(0);
  });

  it('resolves and records a concrete conqueror & keystone when Any Conqueror hits an allocated keystone in radius', () => {
    const build = makeBuild();
    build.classId = 'Sorceress';
    build.tree.allocatedNodeIds = [tree.classStartNodeIds.Sorceress!];
    // Allocate socket #344 and Wildsurge Incantation keystone #49363 inside socket #344's Very Large radius.
    const withKeystone = runPoe2TimelessLiveSearch({
      build: { ...build, tree: { ...build.tree, allocatedNodeIds: [tree.classStartNodeIds.Sorceress!, 344, 49363] } },
      options: { jewelKey: 'heroicTragedy', conqueror: 'any', socketNodeId: 344, scope: 'all_in_radius', selectedNodeIds: [58016], exactSeed: 100, desiredMods: [] },
      tree, dataset,
    });
    const first = withKeystone[0]!;
    expect(first.simulatedConqueror).toBeDefined();
    expect(first.keystoneReplaces?.[0]?.targetKeystoneNodeId).toBe(49363);

    // Explicitly simulating that resolved conqueror produces the exact same impact.
    const explicit = runPoe2TimelessLiveSearch({
      build: { ...build, tree: { ...build.tree, allocatedNodeIds: [tree.classStartNodeIds.Sorceress!, 344, 49363] } },
      options: { jewelKey: 'heroicTragedy', conqueror: first.simulatedConqueror, socketNodeId: 344, scope: 'all_in_radius', selectedNodeIds: [58016], exactSeed: 100, desiredMods: [] },
      tree, dataset,
    });
    expect(first.impact?.ehpDeltaPct).toBeCloseTo(explicit[0]!.impact!.ehpDeltaPct, 5);
    expect(first.impact?.lifeDelta).toBe(explicit[0]!.impact!.lifeDelta);

    // Budget break after the first 5 live-scored rows must still propagate resolved conqueror & keystone metadata to rows 6..20 and 21+.
    const budgeted = runPoe2TimelessLiveSearch({
      build: { ...build, tree: { ...build.tree, allocatedNodeIds: [tree.classStartNodeIds.Sorceress!, 344, 49363] } },
      options: {
        jewelKey: 'heroicTragedy',
        conqueror: 'any',
        socketNodeId: 344,
        scope: 'all_in_radius',
        selectedNodeIds: [58016],
        desiredMods: [{ passiveId: 'kalguur_notable1', weight: 1, minCount: 1 }],
      },
      tree,
      dataset,
      budgetMs: 0,
    });
    expect(budgeted.length).toBeGreaterThan(20);
    expect(budgeted.slice(0, 5).every(row => row.impact !== undefined)).toBe(true);
    expect(budgeted.slice(5, 20).every(row => row.impact === undefined)).toBe(true);
    for (const row of budgeted) {
      expect(row.simulatedConqueror).toBe(first.simulatedConqueror);
      expect(row.keystoneReplaces?.[0]?.targetKeystoneNodeId).toBe(49363);
    }
  });

  it('does not double-count Tribute when Undying Hate is already equipped in the target socket', () => {
    const base = makeBuild();
    base.classId = 'Sorceress';
    base.tree.allocatedNodeIds = [tree.classStartNodeIds.Sorceress!];
    const item = createPoe2TimelessJewelItem({ jewelKey: 'undyingHate', seed: 712, conqueror: 'Kurgal', dataset });
    // Equip Undying Hate in socket #344 (which allocates a path with small passives inside radius).
    const equipped = equipPoe2TimelessFinderItem(base, 344, item, dataset, tree);
    const impacts = scorePoe2TimelessModImpacts({ build: equipped, jewelKey: 'undyingHate', socketNodeId: 344, tree, dataset });
    const { rawStatsEn } = listPoe2TimelessModRawStats('undyingHate', tree.version, dataset)
      .find(entry => entry.id === 'abyss_notable_25')!;
    const before = calculateBuild(equipped);
    const after = calculateBuild({
      ...equipped,
      config: { ...equipped.config, customMods: [equipped.config.customMods, ...rawStatsEn].filter(Boolean).join('\n') },
    });
    expect(impacts.abyss_notable_25!.ehpDelta).toBeCloseTo(after.defence.effectiveHitPool - before.defence.effectiveHitPool, 5);
  });
});

describe('PoE 2 Timeless score cache', () => {
  function probes() {
    const cache = new Poe2TimelessImpactCache();
    const writes = vi.spyOn(cache, 'set');
    const data = structuredClone(dataset);
    const pool = data.poe2SolverByTree!['1_0']!.pools['7'];
    pool.splice(2);
    const params = { build: makeBuild(), tree, dataset: data, cache, jewelKey: 'undyingHate' as const, socketNodeId: 344 };
    const score = (overrides: Partial<Parameters<typeof scorePoe2TimelessModImpacts>[0]> = {}) =>
      scorePoe2TimelessModImpacts({ ...params, ...overrides });
    return { score, writes, pool, build: params.build };
  }

  it('distinguishes missing keys, sparse arrays, signed zero and property order', () => {
    expect(sameTimelessInput({}, { value: undefined })).toBe(false);
    expect(sameTimelessInput([undefined], Array(1))).toBe(false);
    expect(sameTimelessInput([], Array(1))).toBe(false);
    expect(sameTimelessInput([0], [-0])).toBe(false);
    expect(sameTimelessInput([0], { 0: 0 })).toBe(false);
    expect(sameTimelessInput({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(sameTimelessInput([NaN, undefined, -0], [NaN, undefined, -0])).toBe(true);
  });

  it('snapshots inputs and results, then recomputes for weapon set, config, allocations and equipped Undying Hate', () => {
    const { score, writes, build } = probes();
    const initial = score();
    const original = structuredClone(initial);
    Object.values(initial)[0]!.lifeDelta = -999;
    const hit = score({ build: structuredClone(build) });
    expect(hit).toStrictEqual(original);
    Object.values(hit)[0]!.lifeDelta = 999;
    expect(score()).toStrictEqual(original);
    expect(writes).toHaveBeenCalledTimes(1);
    build.activeWeaponSet = build.activeWeaponSet === 1 ? 2 : 1;
    score();
    expect(writes).toHaveBeenCalledTimes(2);
    build.config.rawInputs = { value: -0 };
    score();
    build.config.rawInputs.value = 0;
    score();
    expect(writes).toHaveBeenCalledTimes(4);
    build.tree.allocatedNodeIds.push(344);
    score();
    expect(writes).toHaveBeenCalledTimes(5);
    const item = createPoe2TimelessJewelItem({ jewelKey: 'undyingHate', seed: 712, conqueror: 'Kurgal', dataset });
    build.items[item.id] = item;
    build.tree.socketedJewels = { 344: item.id };
    score();
    expect(writes).toHaveBeenCalledTimes(6);
    expect(writes.mock.calls.at(-1)![1].baseBuild.config.customMods).toBe(build.config.customMods);
  });

  it('shares equal Tribute across sockets but misses when the normalized Tribute changes', () => {
    const { score, writes, build } = probes();
    const small = Object.values(tree.nodes).find(node => countAllocatedPoe2SocketTribute(tree, 344, [node.id]) > 0)!;
    build.tree.allocatedNodeIds = [small.id];
    const distant = Object.values(tree.nodes).filter(node => node.kind === 'jewel' && !node.ascendancyId &&
      countAllocatedPoe2SocketTribute(tree, node.id, [small.id]) === 0);
    score({ socketNodeId: distant[0]!.id });
    score({ socketNodeId: distant[1]!.id });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[0]![1].baseBuild.config.customMods).toContain('+40 to Tribute');
    score();
    expect(writes).toHaveBeenCalledTimes(2);
    expect(writes.mock.calls[1]![1].baseBuild.config.customMods).toMatch(/\+[35] to Tribute/);
  });

  it('bounds the LRU at four entries and includes the ordered stat table, tree version, locale and jewel', () => {
    const { score, writes, pool } = probes();
    score();
    pool.reverse();
    score();
    score({ locale: 'en' });
    score({ locale: 'zh-CN' });
    expect(writes).toHaveBeenCalledTimes(4);
    pool.reverse();
    score(); // Promote the oldest table, so the reversed table is evicted first.
    score({ tree: { ...tree, version: '1_0_1' } });
    score();
    expect(writes).toHaveBeenCalledTimes(5);
    pool.reverse();
    score();
    expect(writes).toHaveBeenCalledTimes(6);
    score({ jewelKey: 'heroicTragedy' });
    expect(writes).toHaveBeenCalledTimes(7);
  });
});
