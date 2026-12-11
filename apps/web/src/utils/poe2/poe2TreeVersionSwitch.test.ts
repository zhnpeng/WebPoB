import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import { createEmptyBuild, getAscendancyStartNodeId, getClassesForGame, getTreeForGame, hydrateCompactTree, loadOfficialClasses, type CompactTreePayload } from '@webpob/data';
import { getPoe2ClassesForTree, poe2TreeCompatibilityError } from './poe2TreeCompatibility';
import { useWebPobStore } from '../../store/useWebPobStore';
import { calculateBuildInWorker } from '../../workers/calcWorkerClient';
import { resolvePoe2PortraitFile, type AscendancyArtManifest } from '../ascendancyArt';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})),
  pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));

const readData = (file: string) => JSON.parse(fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'));
const trees = Object.fromEntries(['1_0', '0_5'].map(version => [version, hydrateCompactTree(readData(`poe2-tree-${version}.json`) as CompactTreePayload)]));
const art = readData('ascendancy-art.json') as AscendancyArtManifest;
const fetchData = vi.fn(async (input: RequestInfo | URL) => {
  const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
  try {
    return new Response(JSON.stringify(readData(file)), { headers: { 'Content-Type': 'application/json' } });
  } catch {
    return new Response('', { status: 404 });
  }
});

function buildFor(version: string): Build {
  const build = createEmptyBuild('poe2');
  build.id = 'tree-version-regression';
  build.classId = 'Sorceress';
  build.ascendancyId = '';
  build.tree = { ...build.tree, treeVersion: version, allocatedNodeIds: [trees[version]!.classStartNodeIds.Sorceress!] };
  build.treeSpecs = [{ ...build.tree, title: 'Inactive spec' }, { ...build.tree, title: 'Active spec' }];
  build.activeTreeSpecIndex = 1;
  return build;
}

describe('PoE 2 official tree version transitions', () => {
  beforeAll(async () => {
    vi.stubGlobal('fetch', fetchData);
    await loadOfficialClasses('poe2');
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => vi.mocked(calculateBuildInWorker).mockClear());

  it('imports a historical 0.5 build through its exact official file and keeps its version', async () => {
    await useWebPobStore.getState().replaceBuild(buildFor('0_5'));
    expect(fetchData.mock.calls.some(([url]) => String(url).includes('poe2-tree-0_5.json'))).toBe(true);
    expect(useWebPobStore.getState().build.tree.treeVersion).toBe('0_5');
    expect(useWebPobStore.getState().build.treeSpecs![1]!.treeVersion).toBe('0_5');
    expect(getTreeForGame('poe2', '0_5').version).toBe('0_5');
  });

  it.each([['0_5', '1_0'], ['1_0', '0_5']])('switches %s → %s and prunes all node-keyed state while preserving overlap', async (from, to) => {
    const target = trees[to]!;
    const shared = Object.values(target.nodes).find(node => node.kind === 'small' && trees[from]!.nodes[node.id])!.id;
    const invalid = 999999999;
    const build = buildFor(from);
    build.tree = { ...build.tree, allocatedNodeIds: [shared, invalid], weaponSet1NodeIds: [shared, invalid], weaponSet2NodeIds: [shared, invalid],
      attributeOverrides: { [shared]: 'str', [invalid]: 'int' }, masteryEffects: { [shared]: 'Synthetic effect', [invalid]: 'Removed effect' },
      socketedJewels: { [shared]: 'kept-jewel', [invalid]: 'removed-jewel' },
    };
    useWebPobStore.setState({ build, treeRevision: 10, past: [], future: [] });
    const inactive = build.treeSpecs![0];
    await useWebPobStore.getState().setTreeVersion(` v${to.replace('_', '.')} `);
    const state = useWebPobStore.getState();
    expect(state.build.tree.treeVersion).toBe(to);
    expect(state.build.treeSpecs![1]).toEqual(state.build.tree);
    expect(state.build.treeSpecs![1]!.title).toBe('Active spec');
    expect(state.build.treeSpecs![0]).toBe(inactive);
    expect(state.build.tree.allocatedNodeIds).toEqual([shared, target.classStartNodeIds.Sorceress]);
    expect(state.build.tree.weaponSet1NodeIds).toEqual([shared]);
    expect(state.build.tree.weaponSet2NodeIds).toEqual([shared]);
    expect(state.build.tree.attributeOverrides).toEqual({ [shared]: 'str' });
    expect(state.build.tree.masteryEffects).toEqual({ [shared]: 'Synthetic effect' });
    expect(state.build.tree.socketedJewels).toEqual({ [shared]: 'kept-jewel' });
    expect(state.treeRevision).toBe(11);
    expect(calculateBuildInWorker).toHaveBeenCalledTimes(1);
    expect(calculateBuildInWorker).toHaveBeenCalledWith(state.build, state.locale);
    await state.setTreeVersion(to);
    expect(useWebPobStore.getState().build).toBe(state.build);
    expect(useWebPobStore.getState().treeRevision).toBe(11);
    expect(calculateBuildInWorker).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Duelist', 'Knight', 50986, 'knight'],
    ['Duelist', 'Master at Arms', 50986, 'master-at-arms'],
    ['Shadow', 'Assassin', 44683, 'assassin'],
    ['Shadow', 'Infiltrator', 44683, 'infiltrator'],
  ] as const)('switches to %s / %s with its 1.0 class start and portrait', async (classId, ascendancyId, startId, portrait) => {
    await useWebPobStore.getState().replaceBuild(buildFor('1_0'));
    useWebPobStore.getState().setBuildMeta({ classId });
    useWebPobStore.getState().setBuildMeta({ ascendancyId });
    const build = useWebPobStore.getState().build;
    const tree = getTreeForGame('poe2', build.tree.treeVersion);
    expect(tree.version).toBe('1_0');
    expect(tree.classStartNodeIds[classId]).toBe(startId);
    expect(tree.nodes[startId]?.kind).toBe('start');
    expect(build.classId).toBe(classId);
    expect(build.ascendancyId).toBe(ascendancyId);
    expect(build.tree.allocatedNodeIds).toContain(startId);
    expect(resolvePoe2PortraitFile(art, ascendancyId, classId)).toBe(`poe2-asc/${portrait}.jpg`);
    expect(resolvePoe2PortraitFile(art, undefined, classId)).toBe(`poe2-asc/${classId.toLowerCase()}.jpg`);
  });

  it('keeps the latest selection when a pending switch is superseded by the current version', async () => {
    const build = buildFor('1_0');
    useWebPobStore.setState({ build, treeRevision: 20 });
    const pending = useWebPobStore.getState().setTreeVersion('0_5');
    await useWebPobStore.getState().setTreeVersion('1_0');
    await pending;
    expect(useWebPobStore.getState().build).toBe(build);
    expect(useWebPobStore.getState().treeRevision).toBe(20);
    expect(calculateBuildInWorker).not.toHaveBeenCalled();
  });

  it('discards a pending version switch if the active spec changes', async () => {
    const build = buildFor('1_0');
    useWebPobStore.setState({ build, treeRevision: 30 });
    const pending = useWebPobStore.getState().setTreeVersion('0_5');
    const selectedBuild = { ...build, activeTreeSpecIndex: 0 };
    useWebPobStore.setState({ build: selectedBuild });
    await pending;
    expect(useWebPobStore.getState().build).toBe(selectedBuild);
    expect(useWebPobStore.getState().treeRevision).toBe(30);
    expect(calculateBuildInWorker).not.toHaveBeenCalled();
  });

  it.each([['Duelist', 'Knight'], ['Duelist', 'Master at Arms'], ['Shadow', 'Assassin'], ['Shadow', 'Infiltrator']])(
    'rejects a 0.5 downgrade of %s / %s without changing build, specs or history', async (classId, ascendancyId) => {
      const build = { ...buildFor('1_0'), classId, ascendancyId };
      const past = [buildFor('0_5')];
      useWebPobStore.setState({ build, past, future: [], treeRevision: 40 });
      await expect(useWebPobStore.getState().setTreeVersion('0_5')).rejects.toThrow('passive tree version');
      const state = useWebPobStore.getState();
      expect(state.build).toBe(build);
      expect(state.past).toBe(past);
      expect(state.treeRevision).toBe(40);
      expect(state.treeVersionError).toBe(poe2TreeCompatibilityError(state.locale));
      expect(calculateBuildInWorker).not.toHaveBeenCalled();
    },
  );

  it('uses truthful historical class/ascendancy options and class-change defaults', async () => {
    await useWebPobStore.getState().replaceBuild(buildFor('0_5'));
    const classes = getPoe2ClassesForTree(getClassesForGame('poe2'), trees['0_5']!);
    expect(classes.flatMap(c => c.ascendancies.map(a => a.id))).not.toEqual(expect.arrayContaining(['Knight']));
    expect(classes.flatMap(c => c.ascendancies.map(a => a.id))).not.toContain('Master at Arms');
    expect(classes.flatMap(c => c.ascendancies.map(a => a.id))).not.toContain('Assassin');
    expect(classes.flatMap(c => c.ascendancies.map(a => a.id))).not.toContain('Infiltrator');
    for (const classId of ['Duelist', 'Shadow']) {
      const prior = useWebPobStore.getState().build;
      useWebPobStore.getState().setBuildMeta({ classId });
      const next = useWebPobStore.getState().build;
      const available = classes.find(c => c.id === classId);
      if (!available) expect(next).toBe(prior);
      else expect(next.ascendancyId).toBe(available.ascendancies[0]?.id ?? '');
      const beforeInvalid = useWebPobStore.getState().build;
      useWebPobStore.getState().setBuildMeta({ ascendancyId: classId === 'Duelist' ? 'Knight' : 'Assassin' });
      expect(useWebPobStore.getState().build).toBe(beforeInvalid);
    }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('provides readable compatibility feedback in %s', locale => {
    const text = poe2TreeCompatibilityError(locale);
    expect(text.length).toBeGreaterThan(20);
    expect(text).not.toMatch(/\[.*\|.*\]|topbar\./);
    if (locale !== 'en') expect(text).toMatch(/[\u4e00-\u9fff]/);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('rejects saved historical spec activation after the actual class-switch sequence in %s', async locale => {
    await useWebPobStore.getState().replaceBuild(buildFor('0_5'));
    await useWebPobStore.getState().setTreeVersion('1_0');
    useWebPobStore.getState().setBuildMeta({ classId: 'Duelist' });
    useWebPobStore.getState().setBuildMeta({ ascendancyId: 'Master at Arms' });
    useWebPobStore.setState({ locale });
    const before = useWebPobStore.getState();
    expect(before.build.treeSpecs![0]!.treeVersion).toBe('0_5');
    expect(before.build.activeTreeSpecIndex).toBe(1);
    expect(before.build.ascendancyId).toBe('Master at Arms');
    vi.mocked(calculateBuildInWorker).mockClear();
    expect(before.switchTreeSpec(0)).toBeUndefined();
    const after = useWebPobStore.getState();
    expect(after.build).toBe(before.build);
    expect(after.build.treeSpecs).toBe(before.build.treeSpecs);
    expect(after.past).toBe(before.past);
    expect(after.future).toBe(before.future);
    expect(after.treeRevision).toBe(before.treeRevision);
    expect(after.treeVersionError).toBe(poe2TreeCompatibilityError(locale));
    expect(calculateBuildInWorker).not.toHaveBeenCalled();
  });

  it('rejects deleting the active spec when the automatic replacement is incompatible', async () => {
    await useWebPobStore.getState().replaceBuild(buildFor('0_5'));
    await useWebPobStore.getState().setTreeVersion('1_0');
    useWebPobStore.getState().setBuildMeta({ classId: 'Duelist' });
    useWebPobStore.getState().setBuildMeta({ ascendancyId: 'Knight' });
    const before = useWebPobStore.getState();
    before.deleteTreeSpec(1);
    const after = useWebPobStore.getState();
    expect(after.build).toBe(before.build);
    expect(after.build.treeSpecs).toBe(before.build.treeSpecs);
    expect(after.past).toBe(before.past);
    expect(after.future).toBe(before.future);
    expect(after.treeVersionError).toBe(poe2TreeCompatibilityError(after.locale));
  });

  it('cleans the actual shipped Warband choice branches through transformBuild without allocating effect IDs', async () => {
    await useWebPobStore.getState().replaceBuild(buildFor('1_0'));
    const tree = getTreeForGame('poe2', '1_0');
    expect(tree.nodes[635]?.variantEffects?.map(e => e.id)).toEqual([19007, 19993, 20051]);
    const branch = Object.values(tree.nodes).find(n => n.unlockConstraint?.nodes.includes(19007))!;
    expect(branch).toBeDefined();
    const current = useWebPobStore.getState().build;
    const prior = { ...current, classId: 'Duelist', ascendancyId: 'Master at Arms', tree: { ...current.tree,
      allocatedNodeIds: [tree.classStartNodeIds.Duelist!, getAscendancyStartNodeId(tree, 'Master at Arms')!, 635, branch.id],
      weaponSet1NodeIds: [branch.id], weaponSet2NodeIds: [branch.id], masteryEffects: { 635: '19007' },
    } };
    useWebPobStore.setState({ build: prior, past: [], future: [] });
    useWebPobStore.getState().transformBuild(cur => ({ ...cur, tree: { ...cur.tree, masteryEffects: { 635: '19993' } } }));
    const state = useWebPobStore.getState();
    expect(state.build.tree.masteryEffects[635]).toBe('19993');
    expect(state.build.tree.allocatedNodeIds).not.toContain(branch.id);
    expect(state.build.tree.weaponSet1NodeIds).toEqual([]);
    expect(state.build.tree.weaponSet2NodeIds).toEqual([]);
    expect(state.build.tree.allocatedNodeIds).not.toEqual(expect.arrayContaining([19007, 19993, 20051]));
    expect(state.past[0]).toBe(prior);
  });
});
