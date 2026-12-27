import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreeSpec, PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild,
  findShortestPathToNode,
  getTreeForGame,
  getAscendancyStartNodeId,
  hydrateCompactTree,
  registerTreeData,
  type CompactTreePayload,
} from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import {
  buildBuildForTreeSpec,
  collectCanonicalSpecNodeSet,
  computeTreeSpecNodeDiff,
  diffCalcOutputs,
  resolveTreeSpecCompareIndex,
} from './treeSpecCompare';
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build) => createEmptyCalcOutput(build)),
}));
import { useWebPobStore } from '../store/useWebPobStore';
const spec = (ids: number[], ws1: number[] = [], ws2: number[] = []): TreeSpec => ({
  title: 'Synthetic',
  treeVersion: 'test',
  allocatedNodeIds: ids,
  weaponSet1NodeIds: ws1,
  weaponSet2NodeIds: ws2,
  masteryEffects: {},
});

describe('tree spec comparison engine', () => {
  it.each([null, -1, 2, 0, 0.5, NaN])('rejects unavailable baseline %s', (index) =>
    expect(resolveTreeSpecCompareIndex(2, 0, index)).toBeNull(),
  );
  it('resolves a valid baseline', () => expect(resolveTreeSpecCompareIndex(2, 0, 1)).toBe(1));
  it('filters identical outputs and numerical noise', () => {
    const a = createEmptyCalcOutput(createEmptyBuild('poe1'));
    expect(diffCalcOutputs(a, structuredClone(a), 'poe1')).toEqual([]);
    const b = structuredClone(a);
    b.defence.life += 1e-8;
    expect(diffCalcOutputs(a, b, 'poe1')).toEqual([]);
  });
  it('computes signed changes, zero baselines, percentages and Full DPS precedence', () => {
    const a = createEmptyCalcOutput(createEmptyBuild('poe1')),
      b = structuredClone(a);
    a.offence.fullDps = 150;
    b.offence.fullDps = 100;
    a.offence.totalDps = 9999;
    a.defence.life = 50;
    b.defence.life = 100;
    a.defence.fireResist = 20;
    b.defence.fireResist = -10;
    a.defence.str = 5;
    b.defence.str = 0;
    const rows = diffCalcOutputs(a, b, 'poe1');
    expect(rows.find((r) => r.id === 'totalDps')).toMatchObject({
      current: 150,
      baseline: 100,
      delta: 50,
      deltaPct: 50,
      category: 'offence',
    });
    expect(rows.find((r) => r.id === 'life')).toMatchObject({
      delta: -50,
      deltaPct: -50,
      higherIsBetter: true,
    });
    expect(rows.find((r) => r.id === 'fireResist')).toMatchObject({
      delta: 30,
      deltaPct: 300,
      format: 'percent',
    });
    expect(rows.find((r) => r.id === 'str')).toMatchObject({
      deltaPct: null,
      format: 'points',
      category: 'attributes',
    });
  });
  it('retains small real changes on large DPS values', () => {
    const b = createEmptyCalcOutput(createEmptyBuild('poe1')),
      a = structuredClone(b);
    b.offence.totalDps = 1e9;
    a.offence.totalDps = 1e9 + 1;
    expect(diffCalcOutputs(a, b, 'poe1')[0]?.delta).toBe(1);
  });
  it('covers every required stat and gates game-specific stats', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const b = createEmptyCalcOutput(createEmptyBuild(game)),
        a = structuredClone(b);
      for (const key of [
        'totalDps',
        'hitDps',
        'averageHit',
        'critChance',
        'critMultiplier',
        'hitChance',
      ] as const)
        a.offence[key] += 10;
      for (const key of [
        'effectiveHitPool',
        'life',
        'energyShield',
        'manaUnreserved',
        'mana',
        'spirit',
        'spiritUnreserved',
        'armour',
        'evasion',
        'blockChance',
        'spellBlockChance',
        'spellSuppressionChance',
        'fireResist',
        'coldResist',
        'lightningResist',
        'chaosResist',
        'str',
        'dex',
        'int',
      ] as const)
        a.defence[key] += 10;
      const rows = diffCalcOutputs(a, b, game);
      expect(rows).toHaveLength(game === 'poe1' ? 23 : 24);
      expect(rows.some((r) => r.id === 'spirit')).toBe(game === 'poe2');
      expect(rows.some((r) => r.id === 'spellSuppressionChance')).toBe(game === 'poe1');
    }
  });
  it('counts PoE 1 removals without class or ascendancy roots', () => {
    const tree = {
      nodes: { 1: { kind: 'start' }, 2: { kind: 'start' } },
      classStartNodeIds: { Test: 1 },
    } as unknown as PassiveTreeData;
    const result = computeTreeSpecNodeDiff(spec([3, 5]), spec([1, 2, 3, 4]), tree);
    expect([...result.added]).toEqual([5]);
    expect([...result.removed]).toEqual([1, 2, 4]);
    expect([...result.shared]).toEqual([3]);
    expect(result.respecPoints).toBe(1);
  });
  it('unions PoE 2 weapon sets, counts removed nodes once, and detects set reassignment', () => {
    const a = spec([1, 2], [3, 4], [6]),
      b = spec([1, 3], [2, 5], [5, 6]);
    const result = computeTreeSpecNodeDiff(a, b);
    expect([...result.added]).toEqual([4]);
    expect([...result.removed]).toEqual([5]);
    expect(result.respecPoints).toBe(1);
    expect(result.ws1ChangedCount).toBe(4);
    expect(result.ws2ChangedCount).toBe(1);
    expect(computeTreeSpecNodeDiff(spec([1], [2]), spec([1, 2])).respecPoints).toBe(0);
  });
  it('deeply snapshots every tree field without mutating the build or baseline', () => {
    const build = createEmptyBuild('poe2');
    const baseline = {
      ...spec([1], [2], [3]),
      masteryEffects: { 4: 'effect' },
      socketedJewels: { 5: 'jewel' },
      attributeOverrides: { 6: 'str' as const },
      clusterNodeIds: [7],
      nodeOverrides: { 8: { stats: ['synthetic'] } },
    };
    const original = structuredClone({ build, baseline });
    const snapshot = buildBuildForTreeSpec(build, baseline);
    snapshot.tree.allocatedNodeIds.push(9);
    snapshot.tree.masteryEffects[4] = 'changed';
    snapshot.tree.socketedJewels![5] = 'changed';
    snapshot.tree.attributeOverrides![6] = 'dex';
    snapshot.tree.nodeOverrides![8]!.stats.push('changed');
    expect({ build, baseline }).toEqual(original);
    expect(snapshot.treeSpecs![0]).toBe(snapshot.tree);
  });
  it('sets and clears the PoE 1 bloodline from the baseline without editing the active build', () => {
    const build = createEmptyBuild('poe1');
    const baseline = { ...spec([1]), secondaryAscendancyId: 'bloodline_aul' };
    expect(buildBuildForTreeSpec(build, baseline).secondaryAscendancyId).toBe('bloodline_aul');
    expect(build.secondaryAscendancyId).toBeUndefined();
    build.secondaryAscendancyId = 'bloodline_aul';
    expect(buildBuildForTreeSpec(build, spec([2])).secondaryAscendancyId).toBeUndefined();
    expect(build.secondaryAscendancyId).toBe('bloodline_aul');
  });
  it('keeps the baseline worker key stable across active clicks and spec switches', () => {
    const build = createEmptyBuild('poe2'),
      baseline = spec([1, 2]);
    const first = JSON.stringify(buildBuildForTreeSpec(build, baseline));
    build.tree.allocatedNodeIds.push(999);
    build.activeTreeSpecIndex = 5;
    build.treeSpecs = [build.tree, baseline];
    expect(JSON.stringify(buildBuildForTreeSpec(build, baseline))).toBe(first);
    build.config.customMods = '+100 to maximum Life';
    expect(JSON.stringify(buildBuildForTreeSpec(build, baseline))).not.toBe(first);
  });
});

describe('tree spec store management', () => {
  beforeEach(() => {
    useWebPobStore.setState({
      build: createEmptyBuild('poe2'),
      past: [],
      future: [],
      ensureOfficialDataLoaded: vi.fn(async () => {}),
    });
  });
  it.each(['poe1', 'poe2'] as const)(
    'creates only class and ascendancy roots for a blank %s spec',
    (game) => {
      const build = createEmptyBuild(game);
      build.ascendancyId = game === 'poe1' ? 'Elementalist' : 'Stormweaver';
      build.tree.treeVersion = 'synthetic-spec-roots';
      const node = {
        name: { en: 'Synthetic', zh: '合成' },
        kind: 'start' as const,
        x: 0,
        y: 0,
        stats: [],
        adjacent: [],
      };
      registerTreeData({
        game,
        version: build.tree.treeVersion,
        classStartNodeIds: { [build.classId]: 101 },
        nodes: {
          101: { ...node, id: 101 },
          102: {
            ...node,
            id: 102,
            name: { en: build.ascendancyId, zh: '合成' },
            ascendancyId: build.ascendancyId.toLowerCase(),
          },
        },
      });
      const tree = getTreeForGame(game, build.tree.treeVersion);
      build.tree.masteryEffects = { 123: 'synthetic' };
      build.tree.socketedJewels = { 12: 'synthetic' };
      useWebPobStore.setState({ build });
      useWebPobStore.getState().addTreeSpec('Blank', false);
      const next = useWebPobStore.getState().build;
      const roots = [
        tree.classStartNodeIds[build.classId],
        getAscendancyStartNodeId(tree, build.ascendancyId),
      ].filter((id) => id !== undefined);
      expect(next.tree.allocatedNodeIds).toEqual([...new Set(roots)]);
      expect(next.tree.allocatedNodeIds).toEqual([101, 102]);
      expect(next.tree.masteryEffects).toEqual({});
      expect(next.tree.socketedJewels).toBeUndefined();
      expect(next.tree.weaponSet1NodeIds).toEqual([]);
      expect(next.tree.weaponSet2NodeIds).toEqual([]);
    },
  );
  it('clones allocations, jewels, masteries and attribute choices independently', () => {
    const state = useWebPobStore.getState();
    const old = state.build;
    old.tree.masteryEffects = { 3: 'effect' };
    old.tree.socketedJewels = { 4: 'jewel' };
    old.tree.attributeOverrides = { 5: 'dex' };
    state.addTreeSpec('Clone', true);
    const next = useWebPobStore.getState().build;
    expect(next.tree).toEqual({ ...old.tree, title: 'Clone' });
    expect(next.tree.allocatedNodeIds).not.toBe(old.tree.allocatedNodeIds);
    expect(next.tree.masteryEffects).not.toBe(old.tree.masteryEffects);
    expect(next.tree.socketedJewels).not.toBe(old.tree.socketedJewels);
  });
  it('sanitizes names, synchronizes active spec and preserves blank names', () => {
    const state = useWebPobStore.getState();
    state.addTreeSpec('Second');
    state.renameTreeSpec(1, ' \n' + 'a'.repeat(60));
    expect(useWebPobStore.getState().build.tree.title).toBe('a'.repeat(40));
    state.renameTreeSpec(1, ' ');
    state.renameTreeSpec(0, 'First');
    state.renameTreeSpec(99, 'Invalid');
    expect(useWebPobStore.getState().build.tree.title).toBe('a'.repeat(40));
    expect(useWebPobStore.getState().build.treeSpecs![0]!.title).toBe('First');
  });
  it('tracks active identity across moves, unrelated deletion, switch, undo and redo', () => {
    const state = useWebPobStore.getState();
    state.addTreeSpec('Second');
    state.addTreeSpec('Third');
    state.reorderTreeSpecs(2, 0);
    expect(useWebPobStore.getState().build.activeTreeSpecIndex).toBe(0);
    expect(useWebPobStore.getState().build.tree.title).toBe('Third');
    state.reorderTreeSpecs(2, 0);
    expect(useWebPobStore.getState().build.activeTreeSpecIndex).toBe(1);
    state.deleteTreeSpec(0);
    expect(useWebPobStore.getState().build.tree.title).toBe('Third');
    expect(useWebPobStore.getState().build.activeTreeSpecIndex).toBe(0);
    state.switchTreeSpec(1);
    const title = useWebPobStore.getState().build.tree.title;
    state.undo();
    expect(useWebPobStore.getState().build.tree.title).toBe('Third');
    state.redo();
    expect(useWebPobStore.getState().build.tree.title).toBe(title);
    state.reorderTreeSpecs(-1, 0);
    state.reorderTreeSpecs(0, 99);
    expect(useWebPobStore.getState().build.tree.title).toBe(title);
  });
  it('cannot delete the final spec', () => {
    const original = useWebPobStore.getState().build;
    useWebPobStore.getState().deleteTreeSpec(0);
    expect(useWebPobStore.getState().build).toBe(original);
  });

  it('canonicalizes PoE 2 legacy shadow node IDs across spec diff, weapon-set counts, and store toggle/undo/redo', () => {
    const poe2TreePath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../public/data/poe2-tree-0_5.json',
    );
    const poe2Tree = hydrateCompactTree(
      JSON.parse(fs.readFileSync(poe2TreePath, 'utf8')) as CompactTreePayload,
    );
    registerTreeData(poe2Tree);
    expect(poe2Tree.nodes[54594]?.shadowOfNodeId).toBe(5777);

    // 1. Equivalent specs where Spec A stores legacy shadow #54594 and Spec B stores canonical #5777
    //    must report zero diff, zero respecPoints, zero ws1/ws2 changes, and identical canonical edge sets.
    const druidStart = poe2Tree.classStartNodeIds.Druid!;
    const pathTo5777 = findShortestPathToNode(poe2Tree, new Set([druidStart]), 5777);
    expect(pathTo5777.length).toBeGreaterThan(0);
    const prefix = [druidStart, ...pathTo5777.slice(0, -1)];

    const specAliasWs1 = spec(prefix, [54594], []);
    const specCanonWs1 = spec(prefix, [5777], []);
    const eqWs1Diff = computeTreeSpecNodeDiff(specAliasWs1, specCanonWs1, poe2Tree);
    expect(eqWs1Diff.added.size).toBe(0);
    expect(eqWs1Diff.removed.size).toBe(0);
    expect(eqWs1Diff.respecPoints).toBe(0);
    expect(eqWs1Diff.ws1ChangedCount).toBe(0);
    expect(eqWs1Diff.ws2ChangedCount).toBe(0);
    expect(eqWs1Diff.shared.has(5777)).toBe(true);
    expect([...collectCanonicalSpecNodeSet(specAliasWs1, poe2Tree)]).toEqual(
      [...collectCanonicalSpecNodeSet(specCanonWs1, poe2Tree)],
    );

    const eqWs2Diff = computeTreeSpecNodeDiff(spec(prefix, [], [54594]), spec(prefix, [], [5777]), poe2Tree);
    expect(eqWs2Diff.added.size).toBe(0);
    expect(eqWs2Diff.removed.size).toBe(0);
    expect(eqWs2Diff.ws2ChangedCount).toBe(0);

    const addedAliasDiff = computeTreeSpecNodeDiff(spec([...prefix, 54594]), spec(prefix), poe2Tree);
    expect(addedAliasDiff.added.has(5777)).toBe(true);
    expect(addedAliasDiff.added.has(54594)).toBe(false);
    expect(collectCanonicalSpecNodeSet(spec([...prefix, 54594]), poe2Tree).has(5777)).toBe(true);

    // 2. Store togglePassiveNode on legacy shadow #54594 across shared / set1 / set2 modes:
    //    clicking canonical #5777 must cleanly deallocate #54594, re-allocate canonical #5777, and support undo/redo.
    const makeDruidState = (allocatedNodeIds: number[], ws1: number[] = [], ws2: number[] = []) => {
      const base = createEmptyBuild('poe2');
      const build = {
        ...base,
        classId: 'Druid',
        ascendancyId: 'Oracle',
        tree: {
          ...base.tree,
          treeVersion: '0_5',
          allocatedNodeIds,
          weaponSet1NodeIds: ws1,
          weaponSet2NodeIds: ws2,
        },
      };
      useWebPobStore.setState({
        build,
        past: [],
        future: [],
        treePaintMode: 'shared',
      });
    };

    // 2a. Shared mode
    makeDruidState([...prefix, 54594]);
    useWebPobStore.getState().togglePassiveNode(5777);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(54594);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(5777);
    useWebPobStore.getState().togglePassiveNode(5777);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(5777);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(54594);
    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(5777);
    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).toContain(54594);
    useWebPobStore.getState().redo();
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(54594);
    expect(useWebPobStore.getState().build.tree.allocatedNodeIds).not.toContain(5777);

    // 2b. Weapon Set 1 mode
    makeDruidState(prefix, [54594], []);
    useWebPobStore.getState().setTreePaintMode('set1');
    useWebPobStore.getState().togglePassiveNode(5777);
    expect(useWebPobStore.getState().build.tree.weaponSet1NodeIds).toEqual([]);
    useWebPobStore.getState().togglePassiveNode(5777);
    expect(useWebPobStore.getState().build.tree.weaponSet1NodeIds).toEqual([5777]);
    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build.tree.weaponSet1NodeIds).toEqual([]);
    useWebPobStore.getState().redo();
    expect(useWebPobStore.getState().build.tree.weaponSet1NodeIds).toEqual([5777]);

    // 2c. Weapon Set 2 mode
    makeDruidState(prefix, [], [54594]);
    useWebPobStore.getState().setTreePaintMode('set2');
    useWebPobStore.getState().togglePassiveNode(5777);
    expect(useWebPobStore.getState().build.tree.weaponSet2NodeIds).toEqual([]);
    useWebPobStore.getState().togglePassiveNode(5777);
    expect(useWebPobStore.getState().build.tree.weaponSet2NodeIds).toEqual([5777]);
    useWebPobStore.getState().undo();
    expect(useWebPobStore.getState().build.tree.weaponSet2NodeIds).toEqual([]);
    useWebPobStore.getState().redo();
    expect(useWebPobStore.getState().build.tree.weaponSet2NodeIds).toEqual([5777]);
  });
});
