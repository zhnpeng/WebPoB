import fs from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, hydrateCompactTree, loadOfficialClasses, type CompactTreePayload } from '@webpob/data';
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
});
