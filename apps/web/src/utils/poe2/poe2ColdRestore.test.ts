import fs from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { poe2TreeCompatibilityError } from './poe2TreeCompatibility';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})), pickBestSkillInWorker: vi.fn(), warmCalcWorker: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['switch', 'version then spec', 'older first'], ['switch', 'version then spec', 'latest first'],
  ['delete', 'version then spec', 'older first'], ['delete', 'version then spec', 'latest first'],
  ['switch', 'spec then version', 'older first'], ['switch', 'spec then version', 'latest first'],
  ['delete', 'spec then version', 'older first'], ['delete', 'spec then version', 'latest first'],
] as const)('keeps the latest cross-action request: %s / %s / %s', async (activation, direction, order) => {
  vi.resetModules();
  const data = await import('@webpob/data');
  const releases: Record<string, () => void> = {};
  const gates = Object.fromEntries(['0_4', '0_5'].map(version => [version, new Promise<void>(resolve => { releases[version] = resolve; })]));
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
    requests.push(file);
    const version = /poe2-tree-(0_[45])\.json$/.exec(file)?.[1];
    if (version) await gates[version];
    try { return new Response(fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8')); }
    catch { return new Response('', { status: 404 }); }
  }));
  await data.loadOfficialTree('poe2', '/data', '1_0');
  await data.loadOfficialClasses('poe2');
  const build = data.createEmptyBuild('poe2');
  build.id = 'cross-action-selection';
  build.classId = 'Sorceress';
  build.ascendancyId = '';
  build.treeSpecs = [{ ...build.tree, treeVersion: '0_5', title: 'Saved historical spec' }, { ...build.tree, title: 'Current' }];
  build.tree = build.treeSpecs[1]!;
  build.activeTreeSpecIndex = 1;
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'webpob_state_v1' ? JSON.stringify({ build, locale: 'en' }) : null, setItem: vi.fn() });
  const { useWebPobStore: store } = await import('../../store/useWebPobStore');
  const before = store.getState();
  const loader = vi.spyOn(data, 'loadOfficialTree');
  const selectSpec = () => {
    if (activation === 'switch') store.getState().switchTreeSpec(0);
    else store.getState().deleteTreeSpec(1);
    return loader.mock.results.at(-1)!.value as Promise<unknown>;
  };
  const versionFirst = direction === 'version then spec';
  const older = versionFirst ? store.getState().setTreeVersion('0_4') : selectSpec();
  await vi.waitFor(() => expect(requests).toContain(`poe2-tree-${versionFirst ? '0_4' : '0_5'}.json`));
  const latest = versionFirst ? selectSpec() : store.getState().setTreeVersion('0_4');
  await vi.waitFor(() => expect(requests).toContain(`poe2-tree-${versionFirst ? '0_5' : '0_4'}.json`));
  expect(data.hasOfficialTreeLoaded('poe2', '0_4')).toBe(false);
  expect(data.hasOfficialTreeLoaded('poe2', '0_5')).toBe(false);
  expect(store.getState().build).toBe(before.build);
  try {
    if (order === 'older first') {
      releases[versionFirst ? '0_4' : '0_5']!();
      await older;
      expect(store.getState().build).toBe(before.build);
      expect(store.getState().past).toBe(before.past);
      releases[versionFirst ? '0_5' : '0_4']!();
      await latest;
    } else {
      releases[versionFirst ? '0_5' : '0_4']!();
      await latest;
      const settled = store.getState();
      releases[versionFirst ? '0_4' : '0_5']!();
      await older;
      expect(store.getState().build).toBe(settled.build);
      expect(store.getState().past).toBe(settled.past);
    }
    const after = store.getState();
    expect(after.build.tree.treeVersion).toBe(versionFirst ? '0_5' : '0_4');
    expect(after.build.activeTreeSpecIndex).toBe(versionFirst ? 0 : 1);
    expect(after.build.treeSpecs).toHaveLength(versionFirst && activation === 'delete' ? 1 : 2);
    expect(after.past).toHaveLength(1);
    expect(after.past[0]).toBe(before.build);
    expect(after.treeVersionError).toBeNull();
  } finally {
    releases['0_4']!();
    releases['0_5']!();
    loader.mockRestore();
  }
});

it.each(['compatible', 'incompatible', 'edited', 'latest selection', 'unavailable'] as const)(
  'validates unloaded saved specs against exact data and guards %s activation', async mode => {
    vi.resetModules();
    const data = await import('@webpob/data');
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    let historicalRequested = false;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
      if (file === 'poe2-tree-0_5.json') {
        historicalRequested = true;
        await delayed;
        if (mode === 'unavailable') return new Response('', { status: 503 });
      }
      try { return new Response(fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8')); }
      catch { return new Response('', { status: 404 }); }
    }));
    await data.loadOfficialTree('poe2', '/data', '1_0');
    await data.loadOfficialClasses('poe2');
    const build = data.createEmptyBuild('poe2');
    build.id = 'saved-spec-activation';
    build.classId = mode === 'incompatible' ? 'Duelist' : 'Sorceress';
    build.ascendancyId = mode === 'incompatible' ? 'Master at Arms' : '';
    build.treeSpecs = [{ ...build.tree, treeVersion: '0_5', title: 'Historical' }, { ...build.tree, title: 'Current' }];
    build.tree = build.treeSpecs[1]!;
    build.activeTreeSpecIndex = 1;
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'webpob_state_v1' ? JSON.stringify({ build, locale: 'en' }) : null, setItem: vi.fn() });
    const { useWebPobStore: store } = await import('../../store/useWebPobStore');
    const loader = vi.spyOn(data, 'loadOfficialTree');
    const before = store.getState();
    expect(data.hasOfficialTreeLoaded('poe2', '0_5')).toBe(false);
    expect(before.switchTreeSpec(0)).toBeUndefined();
    expect(store.getState().build).toBe(before.build);
    expect(store.getState().past).toBe(before.past);
    await vi.waitFor(() => expect(historicalRequested).toBe(true));
    const pending = loader.mock.results[0]!.value as Promise<unknown>;
    if (mode === 'edited') store.getState().setBuildMeta({ name: 'User edit while loading' });
    if (mode === 'latest selection') store.getState().switchTreeSpec(1);
    const expected = store.getState();
    release();
    await pending;
    await Promise.resolve();
    await Promise.resolve();
    const after = store.getState();
    if (mode === 'compatible') {
      expect(after.build.activeTreeSpecIndex).toBe(0);
      expect(after.build.tree.treeVersion).toBe('0_5');
      expect(data.getTreeForGame('poe2', '0_5').version).toBe('0_5');
      expect(after.past.at(-1)).toBe(before.build);
      expect(after.build.treeSpecs![1]).toBe(before.build.treeSpecs![1]);
    } else {
      expect(after.build).toBe(expected.build);
      expect(after.build.treeSpecs).toBe(expected.build.treeSpecs);
      expect(after.past).toBe(expected.past);
      expect(after.future).toBe(expected.future);
      expect(after.treeRevision).toBe(expected.treeRevision);
      if (mode === 'incompatible' || mode === 'unavailable') expect(after.treeVersionError).toBe(poe2TreeCompatibilityError(after.locale));
    }
    if (mode === 'unavailable') expect(data.hasOfficialTreeLoaded('poe2', '0_5')).toBe(false);
    loader.mockRestore();
  },
);

it('ignores a delayed restored-tree hydration after a newer imported build has settled', async () => {
  vi.resetModules();
  const data = await import('@webpob/data');
  const worker = await import('../../workers/calcWorkerClient');
  vi.mocked(worker.calculateBuildInWorker).mockClear();
  const historical = data.createEmptyBuild('poe2');
  historical.id = 'delayed-restoration';
  historical.tree = { ...historical.tree, treeVersion: '0_5', allocatedNodeIds: [54447, 151] };
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'webpob_state_v1' ? JSON.stringify({ build: historical, locale: 'en' }) : null, setItem: vi.fn() });
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
    requests.push(file);
    if (file === 'poe2-tree-0_5.json') await delayed;
    try { return new Response(fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8')); }
    catch { return new Response('', { status: 404 }); }
  }));
  const { useWebPobStore: store } = await import('../../store/useWebPobStore');
  const restoring = store.getState().ensureOfficialDataLoaded('poe2', '0_5');
  await vi.waitFor(() => expect(requests).toContain('poe2-tree-0_5.json'));
  const imported = { ...historical, id: 'new-import', tree: { ...historical.tree, treeVersion: '1_0' } };
  await store.getState().replaceBuild(imported);
  const settled = store.getState().build;
  expect(settled.tree.treeVersion).toBe('1_0');
  expect(store.getState().calcReady).toBe(true);
  release();
  await restoring;
  expect(store.getState().build).toBe(settled);
  expect(store.getState().past).toEqual([]);
  expect(store.getState().dataLoading).toBe(false);
  expect(store.getState().calcReady).toBe(true);
  expect(vi.mocked(worker.calculateBuildInWorker).mock.calls.every(([build]) => build.id === 'new-import' && build.tree.treeVersion === '1_0')).toBe(true);
});

it('cold restores persisted 0.5 from real assets before rendering or calculating, retaining specs and allocations', async () => {
  vi.resetModules();
  const data = await import('@webpob/data');
  const worker = await import('../../workers/calcWorkerClient');
  vi.mocked(worker.calculateBuildInWorker).mockClear();
  const build = data.createEmptyBuild('poe2');
  build.id = 'persisted-historical-build';
  build.tree = { ...build.tree, treeVersion: '0_5', allocatedNodeIds: [54447, 151] };
  build.treeSpecs = [{ ...build.tree, title: 'Saved historical spec' }, { ...build.tree, treeVersion: '1_0', title: 'Other version' }];
  build.activeTreeSpecIndex = 0;
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'webpob_state_v1' ? JSON.stringify({ build, locale: 'en' }) : null, setItem: vi.fn() });
  let release!: () => void;
  const treeResponse = new Promise<void>(resolve => { release = resolve; });
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
    requests.push(file);
    if (file === 'poe2-tree-0_5.json') await treeResponse;
    try { return new Response(fs.readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8')); }
    catch { return new Response('', { status: 404 }); }
  }));
  const { useWebPobStore: store } = await import('../../store/useWebPobStore');
  const restored = store.getState().build;
  expect(restored.tree.treeVersion).toBe('0_5');
  expect(store.getState().dataLoading).toBe(true);
  expect(data.hasOfficialTreeLoaded('poe2', '0_5')).toBe(false);
  // This is the actual startup action; even callers omitting a version must honor restoration.
  const boot = store.getState().ensureOfficialDataLoaded(restored.game);
  await vi.waitFor(() => expect(requests).toContain('poe2-tree-0_5.json'));
  expect(worker.calculateBuildInWorker).not.toHaveBeenCalled();
  expect(store.getState().calcReady).toBe(false);
  release();
  await boot;
  const current = store.getState();
  expect(data.getTreeForGame('poe2', current.build.tree.treeVersion).version).toBe('0_5');
  expect(data.getTreeForGame('poe2', '0_5').nodes[151]?.name.en).toBe('Accuracy');
  expect(current.build.tree.allocatedNodeIds).toEqual([54447, 151]);
  expect(current.build.treeSpecs?.[1]).toBe(restored.treeSpecs?.[1]);
  expect(current.past).toEqual([]);
  expect(current.dataLoading).toBe(false);
  expect(current.calcReady).toBe(true);
  expect(worker.calculateBuildInWorker).toHaveBeenCalledWith(current.build, current.locale);
  expect(requests).not.toContain('poe2-tree-1_0.json');
  store.getState().createNewBuild('poe2');
  expect(store.getState().build.tree.treeVersion).toBe('1_0');
  await store.getState().ensureOfficialDataLoaded('poe2');
  expect(data.getTreeForGame('poe2', store.getState().build.tree.treeVersion).version).toBe('1_0');
});
