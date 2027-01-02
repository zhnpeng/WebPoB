import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  calculateBuild,
  countAllocatedPoe2SocketTribute,
  estimatePoe2SocketTribute,
  listPoe2TimelessModRawStats,
  runCalcSetup,
  searchPoe2TimelessJewelSeeds,
} from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import type { Build, TimelessJewelDataset } from '@webpob/core';
import {
  createEmptyBuild,
  findShortestPathToNode,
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
  replacePoe2TimelessPassiveGrants,
  runPoe2TimelessLiveSearch,
  sameTimelessInput,
  scorePoe2TimelessModImpacts,
  type Poe2TimelessModImpact,
  type Poe2TimelessSearchOptions,
} from './poe2TimelessLiveScoring';

const readData = <T,>(file: string): T => JSON.parse(readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
const tree = hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json'));
const dataset = readData<TimelessJewelDataset>('poe2-timeless-jewels.json');
const timelessSolver = dataset.poe2SolverByTree![tree.version]!;
const ancientBastionDataset: TimelessJewelDataset = {
  ...dataset,
  poe2SolverByTree: {
    [tree.version]: {
      ...timelessSolver,
      pools: { ...timelessSolver.pools, '7': timelessSolver.pools['7'].filter(({ id }) => id === 'abyss_notable_25') },
    },
  },
};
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

  it.each(['score', 'dps', 'ehp'] as const)('scores the pasted Strength grant in %s mode like direct equip', rankBy => {
    const socketNodeId = 38615;
    const build = makeBuild();
    build.classId = 'Monk';
    const start = tree.classStartNodeIds.Monk!;
    build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree, new Set([start]), socketNodeId)];
    const desecratedPassiveGrants = ['{desecrated}Conquered Attribute Passive Skills also grant +8 to Strength'];
    const params = { jewelKey: 'undyingHate', conqueror: 'Amanamu', dataset, desecratedPassiveGrants } as const;
    const item = createPoe2TimelessJewelItem({ ...params, seed: 100 });
    const equipped = equipPoe2TimelessFinderItem(build, socketNodeId, item, dataset, tree);
    const equippedDelta = calculateBuild(equipped).defence.str - calculateBuild(build).defence.str;
    expect(equippedDelta).toBe(8);
    const [row] = runPoe2TimelessLiveSearch({
      build, tree, dataset,
      options: { ...params, socketNodeId, scope: 'allocated', desiredMods: [], exactSeed: 100, rankBy },
    });
    expect(row?.seed).toBe(100);
    expect(row?.impact?.strDexIntDelta.str).toBe(equippedDelta);
  });

  it('uses extra Tribute from each conquered grant scope for per-notable sensitivity', () => {
    const socketNodeId = 38615;
    const build = makeBuild();
    build.classId = 'Monk';
    const start = tree.classStartNodeIds.Monk!;
    build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree, new Set([start]), socketNodeId)];
    const params = { build, jewelKey: 'undyingHate', socketNodeId, tree, dataset } as const;
    const before = scorePoe2TimelessModImpacts(params);
    const after = scorePoe2TimelessModImpacts({
      ...params, desecratedPassiveGrants: [
        '{desecrated}Conquered Attribute Passive Skills also grant +100 to Tribute',
        'Conquered Small Passive Skills also grant +10 to Tribute',
        'Conquered Notable Passive Skills also grant +10 to Tribute',
        'Conquered Passive Skills also grant +10 to Tribute',
      ],
    });
    expect(after.abyss_notable_25!.ehpDelta).toBeGreaterThan(before.abyss_notable_25!.ehpDelta);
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

  it('matches Ancient Bastion sensitivity after lowering or clearing the equipped Tribute roll', () => {
    const socketNodeId = 38615;
    const build = makeBuild();
    build.classId = 'Monk';
    const start = tree.classStartNodeIds.Monk!;
    build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree, new Set([start]), socketNodeId)];
    build.config.customMods += '\n+7 to Tribute';
    const plusFive = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const plusFour = plusFive.replace('+5', '+4');
    const params = { jewelKey: 'undyingHate', socketNodeId, tree, dataset } as const;
    const equip = (desecratedPassiveGrants: string[]) => equipPoe2TimelessFinderItem(build, socketNodeId,
      createPoe2TimelessJewelItem({ ...params, seed: 100, conqueror: 'Amanamu', desecratedPassiveGrants }), dataset, tree);
    const sensitivity = (equipped: Build, desecratedPassiveGrants?: string[]) =>
      scorePoe2TimelessModImpacts({ ...params, build: equipped, dataset: ancientBastionDataset,
        desecratedPassiveGrants }).abyss_notable_25!.ehpDelta;
    const tribute = (equipped: Build) => runCalcSetup(equipped).db.getEvalContext().stats.Tribute;
    const original = equip([plusFive]);
    const lowered = equip([plusFour]);
    const cleared = equip([]);
    expect([tribute(original), tribute(lowered), tribute(cleared)]).toEqual([30, 29, 25]);
    const originalDelta = sensitivity(original);
    const loweredDelta = sensitivity(original, [plusFour]);
    const clearedDelta = sensitivity(original, []);
    expect(originalDelta).toBe(11);
    expect(loweredDelta).toBe(7);
    expect(loweredDelta).toBe(sensitivity(lowered));
    expect(loweredDelta).toBeLessThan(originalDelta);
    expect(clearedDelta).toBe(sensitivity(cleared));
    expect(clearedDelta).toBeLessThan(originalDelta);
    expect(tribute(original)).toBe(30);
  });

  it('replaces every physical grant in the active jewel and its raw text while preserving the other mods', () => {
    const socketNodeId = 38615;
    const build = makeBuild();
    build.classId = 'Monk';
    const start = tree.classStartNodeIds.Monk!;
    build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree, new Set([start]), socketNodeId)];
    build.config.customMods += '\n+7 to Tribute';
    const plusFive = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const plusFour = plusFive.replace('+5', '+4');
    const otherMods = [
      '{crafted}+10 to maximum Energy Shield', 'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals', '{desecrated}One Conquered Notable Passive Skill becomes Kingslayer',
    ];
    const inactiveMod = '+15 to maximum Energy Shield';
    const original = parseItemText([
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant Group: 1=1', 'Implicits: 2',
      `{desecrated}${plusFive}`, ...otherMods, `{group:1}{variant:1}{desecrated}${plusFive}`,
      `{group:1}{variant:2}{desecrated}${plusFour}`, `{group:1}{variant:2}${inactiveMod}`,
    ].join('\n'), 'imported', 'poe2')!;
    build.tree.socketedJewels = { [socketNodeId]: original.id };
    build.items[original.id] = original;
    const tribute = (candidate: Build) => runCalcSetup(candidate).db.getEvalContext().stats.Tribute;
    expect(tribute(build)).toBe(35);

    for (const [grants, expected] of [[[plusFive], 30], [[plusFour], 29], [[], 25]] as const) {
      const updated = replacePoe2TimelessPassiveGrants(original, grants);
      expect(updated.rawText).toContain('Implicits: 1\n{crafted}+10 to maximum Energy Shield');
      for (const mod of otherMods) expect(updated.rawText).toContain(mod);
      expect(updated.implicits).toEqual(['+10 to maximum Energy Shield']);
      expect(updated.modLines!.filter(mod => mod.line.includes('also grant')))
        .toEqual(grants.map(line => expect.objectContaining({ line, desecrated: true })));
      expect(updated.rawText!.split('\n').filter(line => line.includes('also grant')))
        .toEqual(grants.map(line => '{desecrated}' + line));

      for (const item of [updated, parseItemText(updated.rawText!, original.id, 'poe2')!]) {
        expect(item.explicits).not.toContain(inactiveMod);
        expect(tribute({ ...build, items: { [item.id]: item } })).toBe(expected);
      }
      const alternate = parseItemText(updated.rawText!.replace('Selected Variant Group: 1=1', 'Selected Variant Group: 1=2'), 'alt', 'poe2')!;
      expect(alternate.explicits).toContain(inactiveMod);
    }
    expect(tribute(build)).toBe(35);
  });

  it.each([false, true])('accounts for the previous socket when moving the jewel (ignoreLimits=%s)', ignoreJewelLimits => {
    const build = makeBuild();
    build.classId = 'Monk';
    const start = tree.classStartNodeIds.Monk!;
    const oldSocket = 38615;
    build.tree.allocatedNodeIds = [start, ...findShortestPathToNode(tree, new Set([start]), oldSocket)];
    build.config.rawInputs = { ...build.config.rawInputs, ignoreJewelLimits };
    const params = { jewelKey: 'undyingHate', socketNodeId: 344, tree, dataset } as const;
    const item = createPoe2TimelessJewelItem({
      ...params, seed: 100, conqueror: 'Amanamu',
      desecratedPassiveGrants: ['Conquered Attribute Passive Skills also grant +100 to Tribute'],
    });
    const equipped = equipPoe2TimelessFinderItem(build, oldSocket, item, dataset, tree);
    const targetTribute = estimatePoe2SocketTribute(tree, params.socketNodeId, getPoe2ActiveAllocatedNodeSet(equipped));
    expect(runCalcSetup(equipped).db.getEvalContext().stats.Tribute).toBeGreaterThan(targetTribute);
    const expectedBuild = ignoreJewelLimits ? equipped : build;
    const baseline = { ...expectedBuild, config: { ...expectedBuild.config,
      customMods: `${expectedBuild.config.customMods}\n+${targetTribute} to Tribute` } };
    const { rawStatsEn } = listPoe2TimelessModRawStats('undyingHate', tree.version, dataset)
      .find(entry => entry.id === 'abyss_notable_25')!;
    const probe = { ...baseline, config: { ...baseline.config, customMods: [baseline.config.customMods, ...rawStatsEn].join('\n') } };
    expect(scorePoe2TimelessModImpacts({ ...params, build: equipped, dataset: ancientBastionDataset }).abyss_notable_25!.ehpDelta)
      .toBe(calculateBuild(probe).defence.effectiveHitPool - calculateBuild(baseline).defence.effectiveHitPool);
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
