import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalcOutput } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';

const mocks = vi.hoisted(() => ({ calculate: vi.fn(), warm: vi.fn(), treeLoaded: vi.fn(() => true), tree: vi.fn() }));
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: mocks.calculate,
  warmCalcWorker: mocks.warm,
  bootCalcWorkerEarly: vi.fn(),
}));
vi.mock('@webpob/data', async importOriginal => {
  const data = await importOriginal<typeof import('@webpob/data')>();
  return { ...data, hasOfficialTreeLoaded: mocks.treeLoaded, loadOfficialTree: mocks.tree,
    ...Object.fromEntries(['loadDataManifest', 'loadOfficialClasses', 'loadOfficialGems', 'loadOfficialBaseItems',
      'loadOfficialUniques', 'loadOfficialStatMatcher', 'loadOfficialPassiveMods', 'loadOfficialClusterNotables']
      .map(key => [key, vi.fn(async () => null)])) };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function location(search: string, hash = '') {
  vi.stubGlobal('window', { location: { search, hash, origin: 'http://127.0.0.1' }, requestIdleCallback: vi.fn() });
}

describe('URL imports and worker calculation settlement', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    mocks.calculate.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.treeLoaded.mockReset().mockReturnValue(true);
    mocks.tree.mockReset();
    location('?import=example');
  });

  it('recognizes URL imports without requiring a browser and excludes ordinary routes', async () => {
    const { hasPendingUrlBuildImport } = await import('../store/useWebPobStore');
    for (const loc of [{ search: '?import=https%3A%2F%2Fexample.test', hash: '' }, { search: '?import=', hash: '' },
      { search: '?lang=zh-TW', hash: '#pob=encoded' }]) expect(hasPendingUrlBuildImport(loc)).toBe(true);
    expect(hasPendingUrlBuildImport({ search: '?lang=en', hash: '' })).toBe(false);
    expect(hasPendingUrlBuildImport({ search: '', hash: '#notes' })).toBe(false);
    vi.unstubAllGlobals();
    expect(hasPendingUrlBuildImport()).toBe(false);
  });

  it.each([['?import=example', ''], ['', '#pob=encoded']])('skips initial starter calculation for %s %s', async (search, hash) => {
    location(search!, hash);
    await import('../store/useWebPobStore');
    await Promise.resolve();
    expect(mocks.calculate).not.toHaveBeenCalled();
  });

  it('still calculates the starter on a normal page load', async () => {
    location('');
    await import('../store/useWebPobStore');
    await Promise.resolve();
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
  });

  it('clears the old build calculation synchronously until the imported build worker resolves', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const next = { ...createEmptyBuild('poe1'), id: 'imported-build' };
    const old = createEmptyCalcOutput(store.getState().build);
    old.offence.totalDps = 83021.31;
    old.defence.life = 2426;
    store.setState({ calc: old, calcReady: true });
    const calculation = deferred<CalcOutput>();
    mocks.calculate.mockReturnValueOnce(calculation.promise);
    const replacing = store.getState().replaceBuild(next);
    expect(store.getState()).toMatchObject({ build: { id: next.id }, calcReady: false,
      calc: { offence: { totalDps: 0 }, defence: { life: 0, energyShield: 0 } } });
    const output = createEmptyCalcOutput(next);
    output.offence.totalDps = 12532606.32;
    output.defence.life = 4538;
    calculation.resolve(output);
    await replacing;
    expect(store.getState().calc).toBe(output);
    expect(store.getState().calcReady).toBe(true);
  });

  it('marks same-build recalculations pending and ignores out-of-order worker results', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    store.setState({ calcReady: true });
    const first = deferred<CalcOutput>(), latest = deferred<CalcOutput>();
    mocks.calculate.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise);
    store.getState().updateConfig({ powerCharges: 1 });
    expect(store.getState().calcReady).toBe(false);
    store.getState().updateConfig({ powerCharges: 2 });
    first.resolve(createEmptyCalcOutput(store.getState().build));
    await Promise.resolve();
    expect(store.getState().calcReady).toBe(false);
    const result = createEmptyCalcOutput(store.getState().build);
    result.defence.life = 5000;
    latest.resolve(result);
    await Promise.resolve();
    expect(store.getState()).toMatchObject({ calcReady: true, calc: { defence: { life: 5000 } } });
  });

  it('does not upgrade or calculate a starter sample while URL assets load', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const initial = store.getState().build;
    mocks.treeLoaded.mockReturnValue(false);
    mocks.tree.mockResolvedValue({ version: 'new-version', nodes: {}, classStartNodeIds: {} });
    await store.getState().ensureOfficialDataLoaded('poe1');
    expect(store.getState().build).toBe(initial);
    expect(store.getState().dataLoading).toBe(false);
    expect(mocks.calculate).not.toHaveBeenCalled();
  });

  it('keeps the current calculation unready when its worker rejects', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      store.setState({ calcReady: true });
      mocks.calculate.mockRejectedValueOnce(new Error('Synthetic worker failure'));
      await store.getState().replaceBuild({ ...createEmptyBuild('poe1'), id: 'failed-import' });
      expect(store.getState()).toMatchObject({ calcReady: false, calc: { offence: { totalDps: 0 } } });
    } finally { warning.mockRestore(); }
  });

  it('holds dataLoading until the loaded build calculation settles', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const build = { ...createEmptyBuild('poe1'), id: 'imported' };
    build.tree.allocatedNodeIds = [1];
    store.setState({ build });
    mocks.treeLoaded.mockReturnValue(false);
    mocks.tree.mockResolvedValue({ version: build.tree.treeVersion, nodes: { 1: {} }, classStartNodeIds: {} });
    const calculation = deferred<CalcOutput>();
    mocks.calculate.mockReturnValueOnce(calculation.promise);
    const loading = store.getState().ensureOfficialDataLoaded('poe1');
    await vi.waitFor(() => expect(mocks.calculate).toHaveBeenCalledTimes(1));
    expect(store.getState()).toMatchObject({ dataLoading: true, calcReady: false });
    calculation.resolve(createEmptyCalcOutput(build));
    await loading;
    expect(store.getState()).toMatchObject({ dataLoading: false, calcReady: true });
  });
});
