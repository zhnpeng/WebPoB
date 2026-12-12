import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalcOutput } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';

const mocks = vi.hoisted(() => ({
  calculate: vi.fn(),
  pickBest: vi.fn(),
  warm: vi.fn(),
  treeLoaded: vi.fn(() => true),
  tree: vi.fn(),
}));
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: mocks.calculate,
  pickBestSkillInWorker: mocks.pickBest,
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
    mocks.pickBest.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.treeLoaded.mockReset().mockReturnValue(true);
    mocks.tree.mockReset();
    location('?import=example');
  });

  it('recognizes URL imports without requiring a browser and excludes ordinary routes', async () => {
    const { hasPendingUrlBuildImport } = await import('../store/useWebPobStore');
    for (const loc of [{ search: '?import=https%3A%2F%2Fexample.test', hash: '' }, { search: '?import=', hash: '' },
      { search: '?lang=zh-CN&import=https://poe2db.tw/pob/JsTnqkI30P', hash: '' },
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

  it('discards stale pickBestSkillInWorker result during replaceBuild if user edits config before worker settles', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = createEmptyBuild('poe2');
    const imported = {
      ...base,
      id: 'wegame-race-build',
      mainSkillGroupId: 'sg1',
      activeWeaponSet: 1 as const,
      skills: [
        { id: 'sg1', label: 'Skill 1', enabled: true, gems: [] },
        { id: 'sg2', label: 'Skill 2', enabled: true, gems: [] },
      ],
    };
    const initialCalc = deferred<CalcOutput>();
    const userEditCalc = deferred<CalcOutput>();
    const pickDeferred = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate
      .mockReturnValueOnce(initialCalc.promise)
      .mockReturnValueOnce(userEditCalc.promise);
    mocks.pickBest.mockReturnValueOnce(pickDeferred.promise);

    const replacing = store.getState().replaceBuild(imported, { autoPickBestSkill: true });
    const initialOut = createEmptyCalcOutput(imported);
    initialOut.offence.totalDps = 1000;
    initialCalc.resolve(initialOut);
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));

    // User modifies config while worker is still choosing best skill
    store.getState().updateConfig({ powerCharges: 3 });
    expect(store.getState().build.config.powerCharges).toBe(3);

    // Stale pickBest result arrives AFTER user edit -> must be discarded and not cancel userEditCalc!
    const staleOut = createEmptyCalcOutput(imported);
    staleOut.offence.totalDps = 99999;
    pickDeferred.resolve({
      mainSkillGroupId: 'sg2',
      activeWeaponSet: 2,
      totalDps: 99999,
      skillName: { en: 'Stale Skill', zh: '过期技能' },
      changed: true,
      output: staleOut,
    });
    await replacing;

    expect(store.getState().build.mainSkillGroupId).toBe('sg1');
    expect(store.getState().build.config.powerCharges).toBe(3);
    expect(store.getState().calc).not.toBe(staleOut);
    expect(store.getState().calcReady).toBe(false);

    // User's latest calculation still settles normally (not cancelled by stale ++calcSeq)
    const freshOut = createEmptyCalcOutput(store.getState().build);
    freshOut.offence.totalDps = 42000;
    userEditCalc.resolve(freshOut);
    await vi.waitFor(() => expect(store.getState().calcReady).toBe(true));
    expect(store.getState().calc).toBe(freshOut);
  });

  it('discards stale autoPickBestDpsSkill result if user edits build mid-flight', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = {
      ...createEmptyBuild('poe2'),
      id: 'manual-pick-race',
      mainSkillGroupId: 'sg1',
      activeWeaponSet: 1 as const,
      skills: [
        { id: 'sg1', label: 'Skill 1', enabled: true, gems: [] },
        { id: 'sg2', label: 'Skill 2', enabled: true, gems: [] },
      ],
    };
    store.setState({ build: base, calcReady: true });

    const userEditCalc = deferred<CalcOutput>();
    const pickDeferred = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(userEditCalc.promise);
    mocks.pickBest.mockReturnValueOnce(pickDeferred.promise);

    const picking = store.getState().autoPickBestDpsSkill();
    store.getState().updateConfig({ frenzyCharges: 4 });

    const staleOut = createEmptyCalcOutput(base);
    staleOut.offence.totalDps = 88888;
    pickDeferred.resolve({
      mainSkillGroupId: 'sg2',
      activeWeaponSet: 2,
      totalDps: 88888,
      skillName: { en: 'Stale Skill', zh: '过期技能' },
      changed: true,
      output: staleOut,
    });
    const res = await picking;
    expect(res).toBeNull();
    expect(store.getState().build.mainSkillGroupId).toBe('sg1');
    expect(store.getState().build.config.frenzyCharges).toBe(4);
    expect(store.getState().calc).not.toBe(staleOut);

    const freshOut = createEmptyCalcOutput(store.getState().build);
    freshOut.offence.totalDps = 55000;
    userEditCalc.resolve(freshOut);
    await vi.waitFor(() => expect(store.getState().calcReady).toBe(true));
    expect(store.getState().calc).toBe(freshOut);
  });

  it('runs auto-pick on single-skill builds that have a second weapon set (WS1/WS2 swap)', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const swapBuild = {
      ...createEmptyBuild('poe2'),
      id: 'single-skill-swap',
      mainSkillGroupId: 'sg1',
      activeWeaponSet: 1 as const,
      equipped: { 'Weapon 1 Swap': 'swap_staff' },
      skills: [{ id: 'sg1', label: 'Only Skill', enabled: true, gems: [] }],
    };
    const initialOut = createEmptyCalcOutput(swapBuild);
    const ws2Out = createEmptyCalcOutput(swapBuild);
    ws2Out.offence.totalDps = 75000;
    mocks.calculate.mockResolvedValueOnce(initialOut);
    mocks.pickBest.mockResolvedValueOnce({
      mainSkillGroupId: 'sg1',
      activeWeaponSet: 2,
      totalDps: 75000,
      skillName: { en: 'Only Skill', zh: '单技能' },
      changed: true,
      output: ws2Out,
    });

    await store.getState().replaceBuild(swapBuild, { autoPickBestSkill: true });
    expect(mocks.pickBest).toHaveBeenCalledTimes(1);
    expect(store.getState().build.activeWeaponSet).toBe(2);
    expect(store.getState().calc).toBe(ws2Out);
  });

  it.each(['poe1', 'poe2'] as const)('keeps every published build pending and fences edit/history/set/clear/locale races for %s', async game => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = createEmptyBuild(game);
    const secondTree = { ...base.tree, treeVersion: 'synthetic-history', allocatedNodeIds: [2] };
    store.setState({ build: { ...base, treeSpecs: [base.tree, secondTree], activeTreeSpecIndex: 0,
      itemSets: [{ id: 'i1', title: 'One', equipped: {} }, { id: 'i2', title: 'Two', equipped: {} }],
      skillSets: [{ id: 's1', title: 'One', skills: [], mainSkillGroupId: '' }, { id: 's2', title: 'Two', skills: [], mainSkillGroupId: '' }] },
      calcReady: true });
    const incoherent: boolean[] = [];
    const stop = store.subscribe((state, previous) => {
      if (state.build !== previous.build || state.locale !== previous.locale) incoherent.push(state.calcReady);
    });
    const actions = [() => store.getState().updateConfig({ powerCharges: 1 }),
      () => store.getState().undo(), () => store.getState().redo(),
      () => store.getState().switchTreeSpec(1), () => store.getState().switchItemSet(1),
      () => store.getState().switchSkillSet(1), () => store.getState().setLocale('zh-CN'),
      () => { void store.getState().replaceBuild({ ...createEmptyBuild(game), id: 'next-import' }); },
      () => store.getState().createNewBuild(game),
      () => store.getState().switchGame(game === 'poe1' ? 'poe2' : 'poe1')];
    const requests: Array<ReturnType<typeof deferred<CalcOutput>>> = [];
    for (const action of actions) {
      const pending = deferred<CalcOutput>();
      requests.push(pending);
      mocks.calculate.mockReturnValueOnce(pending.promise);
      action();
      expect(store.getState().calcReady).toBe(false);
    }
    const latest = createEmptyCalcOutput(store.getState().build);
    latest.defence.life = 1234;
    requests.at(-1)!.resolve(latest);
    await Promise.resolve();
    for (const stale of requests.slice(0, -1).reverse()) {
      stale.resolve(createEmptyCalcOutput(base));
      await Promise.resolve();
      expect(store.getState().calc).toBe(latest);
    }
    expect(store.getState().calcReady).toBe(true);
    expect(incoherent.every(ready => !ready)).toBe(true);
    stop();
  });

  it('invalidates an outstanding calculation when hydration begins and rejects stale-version hydration', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = { ...createEmptyBuild('poe1'), id: 'hydrated' };
    store.setState({ build: base, calcReady: true });
    const oldCalc = deferred<CalcOutput>(), freshCalc = deferred<CalcOutput>();
    mocks.calculate.mockReturnValueOnce(oldCalc.promise).mockReturnValueOnce(freshCalc.promise);
    store.getState().updateConfig({ powerCharges: 1 });
    mocks.treeLoaded.mockReturnValue(false);
    const tree = deferred<{ version: string; nodes: Record<number, object>; classStartNodeIds: Record<string, number> }>();
    mocks.tree.mockReturnValue(tree.promise);
    const hydration = store.getState().ensureOfficialDataLoaded('poe1', base.tree.treeVersion);
    oldCalc.resolve(createEmptyCalcOutput(base));
    await Promise.resolve();
    expect(store.getState().calcReady).toBe(false);
    store.getState().transformBuild(build => ({ ...build, tree: { ...build.tree, treeVersion: 'new-requested-version' } }));
    tree.resolve({ version: base.tree.treeVersion, nodes: {}, classStartNodeIds: { Witch: 1 } });
    await hydration;
    expect(store.getState().build.tree.treeVersion).toBe('new-requested-version');
    const output = createEmptyCalcOutput(store.getState().build);
    freshCalc.resolve(output);
    await Promise.resolve();
    expect(store.getState().calc).toBe(output);
    expect(store.getState().calcReady).toBe(true);
  });

  it('handles fire-and-forget calculation failure and later recovery without a stale rejection clearing ready output', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const stale = deferred<CalcOutput>();
      mocks.calculate.mockReturnValueOnce(stale.promise).mockRejectedValueOnce(new Error('post failed'));
      store.getState().updateConfig({ powerCharges: 1 });
      store.getState().updateConfig({ powerCharges: 2 });
      await Promise.resolve();
      await Promise.resolve();
      expect(store.getState().calcReady).toBe(false);
      const output = createEmptyCalcOutput(store.getState().build);
      mocks.calculate.mockResolvedValueOnce(output);
      store.getState().updateConfig({ powerCharges: 3 });
      await Promise.resolve();
      stale.reject(new Error('late failed worker'));
      await Promise.resolve();
      await Promise.resolve();
      expect(store.getState()).toMatchObject({ calcReady: true, calc: output });
    } finally { warn.mockRestore(); }
  });

  it.each(['poe1', 'poe2'] as const)('persists the latest build and locale synchronously across history, clear and reload for %s', async game => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); } });
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    mocks.calculate.mockResolvedValue(createEmptyCalcOutput(createEmptyBuild(game)));
    await store.getState().replaceBuild({ ...createEmptyBuild(game), id: 'persistent-build' });
    const saved = () => JSON.parse(values.get('webpob_state_v1')!);
    const matchesCurrent = () => expect(saved()).toEqual({ build: store.getState().build, locale: store.getState().locale });
    store.getState().updateConfig({ powerCharges: 17 });
    store.getState().setLocale('zh-CN');
    matchesCurrent();
    store.getState().undo();
    matchesCurrent();
    expect(saved().build.config.powerCharges).not.toBe(17);
    store.getState().redo();
    matchesCurrent();
    expect(saved().build.config.powerCharges).toBe(17);
    store.getState().setLocale('zh-TW');
    matchesCurrent();
    // There is no pending persistence timer to flush on pagehide/unmount.
    const latest = saved();
    vi.resetModules();
    const { useWebPobStore: reloaded } = await import('../store/useWebPobStore');
    expect(reloaded.getState().build).toEqual(latest.build);
    expect(reloaded.getState().locale).toBe('zh-TW');
    reloaded.getState().createNewBuild(game);
    expect(saved().build).toEqual(reloaded.getState().build);
    expect(saved().locale).toBe('zh-TW');
  });

  it('settles manual auto-pick rejection without leaking an unhandled UI promise or changing the current calculation', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const build = { ...createEmptyBuild('poe2'), skills: [{ id: 'skill', label: 'Skill', enabled: true, gems: [] }] };
    const output = createEmptyCalcOutput(build);
    store.setState({ build, calc: output, calcReady: false });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mocks.pickBest.mockRejectedValueOnce(new Error('worker failed'));
      await expect(store.getState().autoPickBestDpsSkill()).resolves.toBeNull();
      expect(store.getState().calc).toBe(output);
      expect(store.getState().calcReady).toBe(false);
      mocks.calculate.mockResolvedValueOnce(output);
      store.getState().updateConfig({ powerCharges: 1 });
      await Promise.resolve();
      expect(store.getState().calcReady).toBe(true);
    } finally { warn.mockRestore(); }
  });

  it.each(['quota', 'unavailable'] as const)('keeps edits/history/locale usable with %s storage and saves latest state when storage recovers', async failure => {
    let broken = true;
    const values = new Map<string, string>();
    const storage = { getItem: () => null, setItem: (key: string, value: string) => {
      if (broken) throw new Error('Synthetic quota');
      values.set(key, value);
    } };
    if (failure === 'quota') vi.stubGlobal('localStorage', storage);
    else vi.stubGlobal('localStorage', undefined);
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    store.getState().updateConfig({ powerCharges: 4 });
    store.getState().setLocale('zh-CN');
    store.getState().undo();
    store.getState().redo();
    expect(store.getState().build.config.powerCharges).toBe(4);
    broken = false;
    vi.stubGlobal('localStorage', storage);
    store.getState().setLocale('en');
    expect(JSON.parse(values.get('webpob_state_v1')!)).toEqual({ build: store.getState().build, locale: 'en' });
  });
});
