import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput } from '@webpob/core';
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
    const matchesCurrent = () =>
      expect(saved()).toEqual({
        build: store.getState().build,
        locale: store.getState().locale,
        savedAt: expect.any(Number),
      });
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
    expect(JSON.parse(values.get('webpob_state_v1')!)).toEqual({
      build: store.getState().build,
      locale: 'en',
      savedAt: expect.any(Number),
    });
  });

  it('coalesces rapid passive node toggles while a calculation is in-flight so only initial + latest run', async () => {
    const { registerTreeData } = await import('@webpob/data');
    registerTreeData({
      game: 'poe2',
      version: 'coalesce_test',
      isOfficialFull: true,
      classStartNodeIds: { Duelist: 1 },
      nodes: {
        1: { id: 1, name: { en: 'Start', zh: '起点' }, kind: 'start', classStartId: 'Duelist', x: 0, y: 0, stats: [], adjacent: [2] },
        2: { id: 2, name: { en: 'N2', zh: 'N2' }, kind: 'small', x: 10, y: 0, stats: [], adjacent: [1, 3] },
        3: { id: 3, name: { en: 'N3', zh: 'N3' }, kind: 'small', x: 20, y: 0, stats: [], adjacent: [2, 4] },
        4: { id: 4, name: { en: 'N4', zh: 'N4' }, kind: 'small', x: 30, y: 0, stats: [], adjacent: [3, 5] },
        5: { id: 5, name: { en: 'N5', zh: 'N5' }, kind: 'small', x: 40, y: 0, stats: [], adjacent: [4] },
      },
    });
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = createEmptyBuild('poe2');
    const startBuild = {
      ...base,
      id: 'rapid-passives',
      classId: 'Duelist',
      tree: { ...base.tree, treeVersion: 'coalesce_test', allocatedNodeIds: [1] },
    };
    store.setState({ build: startBuild, calcReady: true, dataLoading: false });

    const first = deferred<CalcOutput>();
    const final = deferred<CalcOutput>();
    mocks.calculate.mockReturnValueOnce(first.promise).mockReturnValueOnce(final.promise);

    store.getState().togglePassiveNode(2);
    store.getState().togglePassiveNode(3);
    store.getState().togglePassiveNode(4);
    store.getState().togglePassiveNode(5);

    // Only the first click dispatched immediately; clicks 2..4 coalesced into a single pending slot.
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().build.tree.allocatedNodeIds).toEqual([1, 2, 3, 4, 5]);
    expect(store.getState().calcReady).toBe(false);

    first.resolve(createEmptyCalcOutput(startBuild));
    await vi.waitFor(() => expect(mocks.calculate).toHaveBeenCalledTimes(2));
    expect(mocks.calculate.mock.calls[1]![0].tree.allocatedNodeIds).toEqual([1, 2, 3, 4, 5]);

    const finalOut = createEmptyCalcOutput(store.getState().build);
    finalOut.offence.totalDps = 321;
    final.resolve(finalOut);
    await vi.waitFor(() => expect(store.getState().calcReady).toBe(true));
    expect(store.getState().calc).toBe(finalOut);
  });

  it('deduplicates ensureOfficialDataLoaded calculation when the same build is already in flight', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = { ...createEmptyBuild('poe2'), id: 'dedup-build' };
    const inFlight = deferred<CalcOutput>();
    mocks.calculate.mockReturnValueOnce(inFlight.promise);

    const replacing = store.getState().replaceBuild(base);
    expect(mocks.calculate).toHaveBeenCalledTimes(1);

    const ensurePromise = store.getState().ensureOfficialDataLoaded('poe2', base.tree.treeVersion);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.calculate).toHaveBeenCalledTimes(1);

    const out = createEmptyCalcOutput(base);
    inFlight.resolve(out);
    await Promise.all([replacing, ensurePromise]);
    expect(store.getState().calcReady).toBe(true);
    expect(store.getState().calc).toBe(out);
  });

  it('runs pickBestSkillInWorker during replaceBuild even when commitBuild normalizes/clones the imported build', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = createEmptyBuild('poe2');
    const imported = {
      ...base,
      id: 'wegame-normalized-import',
      mainSkillGroupId: 'sg1',
      activeWeaponSet: 1 as const,
      // Presence of skillSets causes normalizeActiveBuildSets inside commitBuild to return a new object reference!
      skillSets: [{ id: 'set1', title: 'Main', skills: [], mainSkillGroupId: '' }],
      skills: [
        { id: 'sg1', label: 'Parry', enabled: true, gems: [] },
        { id: 'sg2', label: 'Charged Slash', enabled: true, gems: [] },
      ],
    };
    const initialOut = createEmptyCalcOutput(imported);
    const bestOut = createEmptyCalcOutput(imported);
    bestOut.offence.totalDps = 2500;
    mocks.calculate.mockResolvedValueOnce(initialOut);
    mocks.pickBest.mockResolvedValueOnce({
      mainSkillGroupId: 'sg2',
      activeWeaponSet: 2,
      totalDps: 2500,
      skillName: { en: 'Charged Slash', zh: '充能挥砍' },
      changed: true,
      output: bestOut,
    });

    await store.getState().replaceBuild(imported, { autoPickBestSkill: true });
    expect(mocks.pickBest).toHaveBeenCalledTimes(1);
    expect(store.getState().build.mainSkillGroupId).toBe('sg2');
    expect(store.getState().build.activeWeaponSet).toBe(2);
    expect(store.getState().calc).toBe(bestOut);
    expect(store.getState().calcReady).toBe(true);
  });

  it('records calcError on worker failure and recovers cleanly via retryCalc', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mocks.calculate.mockRejectedValueOnce(new Error('Worker crashed'));
      await store.getState().replaceBuild({ ...createEmptyBuild('poe2'), id: 'retry-target' });
      expect(store.getState().calcReady).toBe(false);
      expect(store.getState().calcError).toContain('Worker crashed');

      const recovered = createEmptyCalcOutput(store.getState().build);
      recovered.defence.life = 999;
      mocks.calculate.mockResolvedValueOnce(recovered);
      await store.getState().retryCalc();
      expect(store.getState()).toMatchObject({ calcReady: true, calcError: null, calc: recovered });
    } finally { warn.mockRestore(); }
  });

  it('syncs default enemy level and defences when character level changes unless enemy config was customized', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const base = createEmptyBuild('poe2');
    mocks.calculate.mockResolvedValue(createEmptyCalcOutput(base));
    store.setState({ build: { ...base, level: 90 }, calcReady: true });

    // Dropping from Lv.90 generic default to Lv.18 campaign switches to Lv.18 normal monster defaults
    store.getState().setBuildMeta({ level: 18 });
    expect(store.getState().build.config).toMatchObject({
      enemyIsBoss: 'None',
      enemyLevel: 18,
      enemyArmour: 73,
      enemyEvasion: 144,
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
    });

    // Raising to Lv.80 endgame switches back to Guardian defaults
    store.getState().setBuildMeta({ level: 80 });
    expect(store.getState().build.config).toMatchObject({
      enemyIsBoss: 'Guardian',
      enemyLevel: 80,
      enemyFireResist: 30,
    });

    // Customizing enemyLevel / enemyArmour manually prevents automatic overwrite on subsequent level edits
    store.getState().updateConfig({ enemyLevel: 65, enemyArmour: 9999 });
    store.getState().setBuildMeta({ level: 25 });
    expect(store.getState().build.config).toMatchObject({
      enemyLevel: 65,
      enemyArmour: 9999,
    });
  });

  it('reconciles same-character re-imports through replaceBuild and preserves disabled groups, supports, and main skill selection', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const firstImport: Build = {
      ...createEmptyBuild('poe2'),
      id: 'char-import-1',
      name: 'ParryTester',
      mainSkillGroupId: 'sg_sword_parry',
      skills: [
        {
          id: 'sg_dagger_parry',
          label: 'Weapon 2 (Parry)',
          enabled: false,
          slot: 'Weapon 2',
          weaponSets: [1],
          source: 'Item:Weapon 2:Parrying Dagger',
          gems: [
            { instanceId: 'g1', gemId: 'poe2_parry', skillIdAttr: 'ParryDaggerPlayer', level: 20, quality: 0, enabled: true, fromItem: true },
            { instanceId: 's1', gemId: 'poe2_minionpactsupport', level: 1, quality: 0, enabled: false },
          ],
        },
        {
          id: 'sg_sword_parry',
          label: 'Weapon 1 Swap (Parry)',
          enabled: true,
          slot: 'Weapon 1 Swap',
          weaponSets: [2],
          source: 'Item:Weapon 1 Swap:Balanced Longsword',
          gems: [
            { instanceId: 'g2', gemId: 'poe2_parry', skillIdAttr: 'ParrySwordTwoHandPlayer', level: 20, quality: 0, enabled: true, fromItem: true },
          ],
        },
      ],
    };
    mocks.calculate.mockResolvedValue(createEmptyCalcOutput(firstImport));
    await store.getState().replaceBuild(firstImport);
    mocks.pickBest.mockClear();

    // Re-import the same character with reversed skill order and omitted locally-kept support
    const reimport: Build = {
      ...createEmptyBuild('poe2'),
      id: 'char-import-2',
      name: 'ParryTester',
      mainSkillGroupId: 'ggg_sg_2',
      skills: [
        {
          id: 'ggg_sg_1',
          label: 'Weapon 1 Swap (Parry)',
          enabled: true,
          slot: 'Weapon 1 Swap',
          weaponSets: [2],
          source: 'Item:Weapon 1 Swap:Balanced Longsword',
          gems: [
            { instanceId: 'ng1', gemId: 'poe2_parry', skillIdAttr: 'ParrySwordTwoHandPlayer', level: 20, quality: 0, enabled: true, fromItem: true },
          ],
        },
        {
          id: 'ggg_sg_2',
          label: 'Weapon 2 (Parry)',
          enabled: true,
          slot: 'Weapon 2',
          weaponSets: [1],
          source: 'Item:Weapon 2:Parrying Dagger',
          gems: [
            { instanceId: 'ng2', gemId: 'poe2_parry', skillIdAttr: 'ParryDaggerPlayer', level: 20, quality: 0, enabled: true, fromItem: true },
          ],
        },
      ],
    };
    await store.getState().replaceBuild(reimport, { autoPickBestSkill: true, reconcileCharacterSkills: true });

    const state = store.getState().build;
    expect(mocks.pickBest).not.toHaveBeenCalled();
    expect(state.mainSkillGroupId).toBe('sg_sword_parry');
    const daggerGroup = state.skills.find((g) => g.gems[0]?.skillIdAttr === 'ParryDaggerPlayer');
    expect(daggerGroup).toBeDefined();
    expect(daggerGroup?.id).toBe('sg_dagger_parry');
    expect(daggerGroup?.enabled).toBe(false);
    expect(daggerGroup?.gems.find((g) => g.gemId === 'poe2_minionpactsupport')).toMatchObject({
      gemId: 'poe2_minionpactsupport',
      enabled: false,
    });

    // Importing a different character name must NOT carry over prior skills or suppress autoPickBestSkill
    const otherChar: Build = {
      ...reimport,
      id: 'char-import-other',
      name: 'DifferentHero',
    };
    mocks.pickBest.mockResolvedValueOnce({
      mainSkillGroupId: 'ggg_sg_1',
      activeWeaponSet: 2,
      totalDps: 500,
      skillName: { en: 'Parry', zh: '招架' },
      changed: true,
      output: createEmptyCalcOutput(otherChar),
    });
    await store.getState().replaceBuild(otherChar, { autoPickBestSkill: true, reconcileCharacterSkills: true });
    expect(mocks.pickBest).toHaveBeenCalledTimes(1);
    const otherDagger = store.getState().build.skills.find((g) => g.gems[0]?.skillIdAttr === 'ParryDaggerPlayer');
    expect(otherDagger?.enabled).toBe(true);
    expect(otherDagger?.gems.some((g) => g.gemId === 'poe2_minionpactsupport')).toBe(false);
  });

  it('holds calcReady false during replaceBuild while autoPickBestSkill is still evaluating in the worker', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const imported: Build = {
      ...createEmptyBuild('poe2'),
      id: 'wegame-spirit-walker-settlement',
      mainSkillGroupId: 'sg_barrage',
      activeWeaponSet: 2,
      skills: [
        { id: 'sg_barrage', label: 'Barrage', enabled: true, gems: [] },
        { id: 'sg_twister', label: 'Twister', enabled: true, gems: [] },
      ],
    };
    const initialCalc = deferred<CalcOutput>();
    const pickDeferred = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(initialCalc.promise);
    mocks.pickBest.mockReturnValueOnce(pickDeferred.promise);

    const replacing = store.getState().replaceBuild(imported, { autoPickBestSkill: true });
    const observedReadyTransitions: boolean[] = [];
    const unsubscribe = store.subscribe((state, prev) => {
      if (state.calcReady !== prev.calcReady) {
        observedReadyTransitions.push(state.calcReady);
      }
    });
    const zeroDpsOut = createEmptyCalcOutput(imported);
    zeroDpsOut.offence.totalDps = 0;
    initialCalc.resolve(zeroDpsOut);
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));

    // Must NOT expose calcReady=true on the temporary 0-DPS utility skill (not even transiently to synchronous subscribers),
    // and overlapping ensureOfficialDataLoaded for the same build must await the pending picker instead of launching a 2nd calc.
    expect(store.getState().calcReady).toBe(false);
    expect(observedReadyTransitions).toEqual([]);
    expect(store.getState().build.mainSkillGroupId).toBe('sg_barrage');

    const overlappingDataLoad = store.getState().ensureOfficialDataLoaded('poe2', imported.tree.treeVersion);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(false);

    const twisterOut = createEmptyCalcOutput(imported);
    twisterOut.offence.totalDps = 8632.15;
    pickDeferred.resolve({
      mainSkillGroupId: 'sg_twister',
      activeWeaponSet: 2,
      totalDps: 8632.15,
      skillName: { en: 'Twister', zh: '旋龙' },
      changed: true,
      output: twisterOut,
    });
    await Promise.all([replacing, overlappingDataLoad]);
    unsubscribe();

    expect(store.getState().calcReady).toBe(true);
    expect(observedReadyTransitions).toEqual([true]);
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().build.mainSkillGroupId).toBe('sg_twister');
    expect(store.getState().calc.offence.totalDps).toBe(8632.15);

    // Also verify calcReady settles to true when pickBest returns changed=false
    const unchangedBuild: Build = { ...imported, id: 'wegame-unchanged' };
    mocks.calculate.mockResolvedValueOnce(twisterOut);
    mocks.pickBest.mockResolvedValueOnce({
      mainSkillGroupId: 'sg_barrage',
      activeWeaponSet: 2,
      totalDps: 0,
      skillName: { en: 'Barrage', zh: '弹幕' },
      changed: false,
      output: zeroDpsOut,
    });
    await store.getState().replaceBuild(unchangedBuild, { autoPickBestSkill: true });
    expect(store.getState().calcReady).toBe(true);
  });

  it('preserves calcReady=false and calcError (keeping Retry operable) when initial replaceBuild calculation fails under autoPickBestSkill', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const imported: Build = {
        ...createEmptyBuild('poe2'),
        id: 'wegame-initial-calc-fail',
        mainSkillGroupId: 'sg1',
        skills: [
          { id: 'sg1', label: 'Skill 1', enabled: true, gems: [] },
          { id: 'sg2', label: 'Skill 2', enabled: true, gems: [] },
        ],
      };

      // Case 1: initial worker calculation rejects (even if picker mock would return unchanged)
      mocks.calculate.mockRejectedValueOnce(new Error('Initial worker crash'));
      mocks.pickBest.mockResolvedValueOnce({
        mainSkillGroupId: 'sg1',
        activeWeaponSet: 1,
        totalDps: 0,
        skillName: { en: 'Skill 1', zh: '技能 1' },
        changed: false,
        output: createEmptyCalcOutput(imported),
      });
      await store.getState().replaceBuild(imported, { autoPickBestSkill: true });
      expect(mocks.pickBest).not.toHaveBeenCalled();
      expect(store.getState().calcReady).toBe(false);
      expect(store.getState().calcError).toBe('Initial worker crash');

      // Case 2: initial worker calculation rejects (even if picker mock would reject)
      const imported2: Build = { ...imported, id: 'wegame-initial-calc-fail-2' };
      mocks.calculate.mockRejectedValueOnce(new Error('Second worker crash'));
      mocks.pickBest.mockRejectedValueOnce(new Error('Picker crash'));
      await store.getState().replaceBuild(imported2, { autoPickBestSkill: true });
      expect(mocks.pickBest).not.toHaveBeenCalled();
      expect(store.getState().calcReady).toBe(false);
      expect(store.getState().calcError).toBe('Second worker crash');

      // Recovery via Retry button (retryCalc) clears calcError and marks calculation ready
      const recoveredOut = createEmptyCalcOutput(imported2);
      recoveredOut.offence.totalDps = 12345;
      mocks.calculate.mockResolvedValueOnce(recoveredOut);
      await store.getState().retryCalc();
      expect(store.getState().calcReady).toBe(true);
      expect(store.getState().calcError).toBeNull();
      expect(store.getState().calc).toBe(recoveredOut);
    } finally {
      warn.mockRestore();
    }
  });

  it('gives setShowAllocationOrder replacement calculations independent readiness ownership in both completion orders', async () => {
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    const makeImported = (id: string): Build => ({
      ...createEmptyBuild('poe2'),
      id,
      mainSkillGroupId: 'sg1',
      skills: [
        { id: 'sg1', label: 'Skill 1', enabled: true, gems: [] },
        { id: 'sg2', label: 'Skill 2', enabled: true, gems: [] },
      ],
    });

    // Order A: replacement calc resolves BEFORE stale picker resolves
    const importedA = makeImported('alloc-order-a');
    const initCalcA = deferred<CalcOutput>();
    const allocCalcA = deferred<CalcOutput>();
    const pickA = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(initCalcA.promise).mockReturnValueOnce(allocCalcA.promise);
    mocks.pickBest.mockReturnValueOnce(pickA.promise);

    const replacingA = store.getState().replaceBuild(importedA, { autoPickBestSkill: true });
    initCalcA.resolve(createEmptyCalcOutput(importedA));
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));

    store.getState().setShowAllocationOrder(true);
    expect(store.getState().calcReady).toBe(false);

    const allocOutA = createEmptyCalcOutput(store.getState().build);
    allocOutA.offence.totalDps = 3333;
    allocCalcA.resolve(allocOutA);
    await vi.waitFor(() => expect(store.getState().calcReady).toBe(true));
    expect(store.getState().calc).toBe(allocOutA);

    const stalePickOutA = createEmptyCalcOutput(importedA);
    stalePickOutA.offence.totalDps = 9999;
    pickA.resolve({
      mainSkillGroupId: 'sg2',
      activeWeaponSet: 1,
      totalDps: 9999,
      skillName: { en: 'Skill 2', zh: '技能 2' },
      changed: true,
      output: stalePickOutA,
    });
    await replacingA;
    expect(store.getState().calcReady).toBe(true);
    expect(store.getState().calc).toBe(allocOutA);
    expect(store.getState().build.mainSkillGroupId).toBe('sg1');

    // Order B: stale picker resolves BEFORE replacement calc resolves
    store.getState().setShowAllocationOrder(false);
    const importedB = makeImported('alloc-order-b');
    const initCalcB = deferred<CalcOutput>();
    const allocCalcB = deferred<CalcOutput>();
    const pickB = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.pickBest.mockClear();
    mocks.calculate.mockReset().mockReturnValueOnce(initCalcB.promise).mockReturnValueOnce(allocCalcB.promise);
    mocks.pickBest.mockReturnValueOnce(pickB.promise);

    const replacingB = store.getState().replaceBuild(importedB, { autoPickBestSkill: true });
    initCalcB.resolve(createEmptyCalcOutput(importedB));
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));

    store.getState().setShowAllocationOrder(true);
    pickB.resolve({
      mainSkillGroupId: 'sg2',
      activeWeaponSet: 1,
      totalDps: 9999,
      skillName: { en: 'Skill 2', zh: '技能 2' },
      changed: true,
      output: stalePickOutA,
    });
    await replacingB;
    // Must stay pending until allocCalcB resolves
    expect(store.getState().calcReady).toBe(false);

    const allocOutB = createEmptyCalcOutput(store.getState().build);
    allocOutB.offence.totalDps = 4444;
    allocCalcB.resolve(allocOutB);
    await vi.waitFor(() => expect(store.getState().calcReady).toBe(true));
    expect(store.getState().calc).toBe(allocOutB);
    expect(store.getState().build.mainSkillGroupId).toBe('sg1');
  });

  it('deduplicates concurrent cold-cache zh-TW overlay fetches and runs autoPickBestSkill when original calc finishes first', async () => {
    let overlayFetches = 0;
    const overlayFetchDeferred = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown) => {
        const url = String(input);
        if (url.includes('manifest.json')) {
          return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
        }
        if (url.includes('poe2-i18n-zh-TW.json')) {
          overlayFetches += 1;
          return overlayFetchDeferred.promise;
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      }),
    );

    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    // Put store in zh-TW without resolving the cold overlay fetch yet
    store.setState({ locale: 'zh-TW' });
    mocks.calculate.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.pickBest.mockReset().mockImplementation(() => new Promise(() => {}));

    const imported: Build = {
      ...createEmptyBuild('poe2'),
      id: 'tw-cold-orig-first',
      mainSkillGroupId: 'sg_aura',
      skills: [
        { id: 'sg_aura', label: 'Aura', enabled: true, gems: [] },
        { id: 'sg_twister', label: 'Twister', enabled: true, gems: [] },
      ],
    };
    const origCalc = deferred<CalcOutput>();
    const replacementCalc = deferred<CalcOutput>();
    const pickDeferred = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(origCalc.promise).mockReturnValueOnce(replacementCalc.promise);
    mocks.pickBest.mockReturnValueOnce(pickDeferred.promise);

    const replacing = store.getState().replaceBuild(imported, { autoPickBestSkill: true });
    // Two concurrent data loads hit cold-cache zh-TW overlay simultaneously
    const loadA = store.getState().ensureOfficialDataLoaded('poe2', imported.tree.treeVersion);
    const loadB = store.getState().ensureOfficialDataLoaded('poe2', imported.tree.treeVersion);
    await vi.waitFor(() => expect(overlayFetches).toBe(1));

    // Deliver cold overlay while origCalc is still pending -> schedules exactly ONE replacement calc (2 total, never 3)
    overlayFetchDeferred.resolve({
      ok: true,
      json: async () => ({
        game: 'poe2',
        locale: 'zh-TW',
        source: 'test',
        generatedAt: '2026-12-26T00:00:00.000Z',
        classes: {},
        ascendancies: {},
        nodes: {},
        nodeStats: {},
        masteries: {},
        gems: {},
        bases: {},
        uniques: {},
      }),
    } as Response);
    await vi.waitFor(() => expect(mocks.calculate).toHaveBeenCalledTimes(2));

    // Original calculation resolves FIRST -> replaceBuild must follow replacementCalc instead of exiting early
    origCalc.resolve(createEmptyCalcOutput(imported));
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getState().calcReady).toBe(false);
    expect(mocks.pickBest).not.toHaveBeenCalled();

    // Replacement calculation resolves -> now autoPickBestSkill runs exactly once
    replacementCalc.resolve(createEmptyCalcOutput(imported));
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));
    expect(store.getState().calcReady).toBe(false);

    const pickedOut = createEmptyCalcOutput(imported);
    pickedOut.offence.totalDps = 8632.15;
    pickDeferred.resolve({
      mainSkillGroupId: 'sg_twister',
      activeWeaponSet: 1,
      totalDps: 8632.15,
      skillName: { en: 'Twister', zh: '旋龍' },
      changed: true,
      output: pickedOut,
    });
    await Promise.all([replacing, loadA, loadB]);

    expect(overlayFetches).toBe(1);
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
    expect(mocks.pickBest).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(true);
    expect(store.getState().build.mainSkillGroupId).toBe('sg_twister');
    expect(store.getState().calc.offence.totalDps).toBe(8632.15);
  });

  it('runs autoPickBestSkill on cold-cache zh-TW overlay when replacement calc finishes before original calc', async () => {
    let overlayFetches = 0;
    const overlayFetchDeferred = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown) => {
        const url = String(input);
        if (url.includes('manifest.json')) {
          return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
        }
        if (url.includes('poe1-i18n-zh-TW.json')) {
          overlayFetches += 1;
          return overlayFetchDeferred.promise;
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      }),
    );

    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    store.setState({ locale: 'zh-TW' });
    mocks.calculate.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.pickBest.mockReset().mockImplementation(() => new Promise(() => {}));

    const imported: Build = {
      ...createEmptyBuild('poe1'),
      id: 'tw-cold-repl-first',
      mainSkillGroupId: 'sg_aura',
      skills: [
        { id: 'sg_aura', label: 'Aura', enabled: true, gems: [] },
        { id: 'sg_arc', label: 'Arc', enabled: true, gems: [] },
      ],
    };
    const origCalc = deferred<CalcOutput>();
    const replacementCalc = deferred<CalcOutput>();
    const pickDeferred = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(origCalc.promise).mockReturnValueOnce(replacementCalc.promise);
    mocks.pickBest.mockReturnValueOnce(pickDeferred.promise);

    const replacing = store.getState().replaceBuild(imported, { autoPickBestSkill: true });
    const loading = store.getState().ensureOfficialDataLoaded('poe1', imported.tree.treeVersion);
    await vi.waitFor(() => expect(overlayFetches).toBe(1));

    overlayFetchDeferred.resolve({
      ok: true,
      json: async () => ({
        game: 'poe1',
        locale: 'zh-TW',
        source: 'test',
        generatedAt: '2026-12-26T00:00:00.000Z',
        classes: {},
        ascendancies: {},
        nodes: {},
        nodeStats: {},
        masteries: {},
        gems: {},
        bases: {},
        uniques: {},
      }),
    } as Response);
    await vi.waitFor(() => expect(mocks.calculate).toHaveBeenCalledTimes(2));

    // Replacement calculation resolves FIRST while origCalc is still pending
    replacementCalc.resolve(createEmptyCalcOutput(imported));
    origCalc.resolve(createEmptyCalcOutput(imported));
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));
    expect(store.getState().calcReady).toBe(false);

    const pickedOut = createEmptyCalcOutput(imported);
    pickedOut.offence.totalDps = 9250;
    pickDeferred.resolve({
      mainSkillGroupId: 'sg_arc',
      activeWeaponSet: 1,
      totalDps: 9250,
      skillName: { en: 'Arc', zh: '電弧' },
      changed: true,
      output: pickedOut,
    });
    await Promise.all([replacing, loading]);

    expect(overlayFetches).toBe(1);
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
    expect(mocks.pickBest).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(true);
    expect(store.getState().build.mainSkillGroupId).toBe('sg_arc');
    expect(store.getState().calc.offence.totalDps).toBe(9250);
  });

  it('deduplicates cached zh-TW overlay during overlapping ensureOfficialDataLoaded across both pre-calc and mid-pick timings', async () => {
    const dataMod = await import('@webpob/data');
    dataMod.registerLocaleOverlay('poe2', 'zh-TW', {
      game: 'poe2',
      locale: 'zh-TW',
      source: 'test',
      generatedAt: '2026-12-26T00:00:00.000Z',
      classes: {},
      ascendancies: {},
      nodes: {},
      nodeStats: {},
      masteries: {},
      gems: {},
      bases: {},
      uniques: {},
    });
    const { useWebPobStore: store } = await import('../store/useWebPobStore');
    // Put store in zh-TW before importing
    mocks.calculate.mockResolvedValueOnce(createEmptyCalcOutput(store.getState().build));
    store.getState().setLocale('zh-TW');
    await Promise.resolve();
    mocks.calculate.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.pickBest.mockReset().mockImplementation(() => new Promise(() => {}));

    const makeTwImport = (id: string): Build => ({
      ...createEmptyBuild('poe2'),
      id,
      mainSkillGroupId: 'sg_aura',
      skills: [
        { id: 'sg_aura', label: 'Aura', enabled: true, gems: [] },
        { id: 'sg_twister', label: 'Twister', enabled: true, gems: [] },
      ],
    });

    // Timing 1: ensureOfficialDataLoaded starts BEFORE initial calculation resolves
    const tw1 = makeTwImport('tw-overlap-pre-calc');
    const init1 = deferred<CalcOutput>();
    const pick1 = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(init1.promise);
    mocks.pickBest.mockReturnValueOnce(pick1.promise);

    const replacing1 = store.getState().replaceBuild(tw1, { autoPickBestSkill: true });
    const loading1 = store.getState().ensureOfficialDataLoaded('poe2', tw1.tree.treeVersion);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.calculate).toHaveBeenCalledTimes(1);

    init1.resolve(createEmptyCalcOutput(tw1));
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(false);

    const pickedOut1 = createEmptyCalcOutput(tw1);
    pickedOut1.offence.totalDps = 8632.15;
    pick1.resolve({
      mainSkillGroupId: 'sg_twister',
      activeWeaponSet: 1,
      totalDps: 8632.15,
      skillName: { en: 'Twister', zh: '旋龍' },
      changed: true,
      output: pickedOut1,
    });
    await Promise.all([replacing1, loading1]);
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(true);
    expect(store.getState().build.mainSkillGroupId).toBe('sg_twister');

    // Timing 2: ensureOfficialDataLoaded starts AFTER initial calculation resolves (during deferred pick)
    mocks.calculate.mockReset().mockImplementation(() => new Promise(() => {}));
    mocks.pickBest.mockReset().mockImplementation(() => new Promise(() => {}));
    const tw2 = makeTwImport('tw-overlap-mid-pick');
    const init2 = deferred<CalcOutput>();
    const pick2 = deferred<{
      mainSkillGroupId: string;
      activeWeaponSet: 1 | 2;
      totalDps: number;
      skillName: { en: string; zh: string };
      changed: boolean;
      output: CalcOutput;
    }>();
    mocks.calculate.mockReturnValueOnce(init2.promise);
    mocks.pickBest.mockReturnValueOnce(pick2.promise);

    const replacing2 = store.getState().replaceBuild(tw2, { autoPickBestSkill: true });
    init2.resolve(createEmptyCalcOutput(tw2));
    await vi.waitFor(() => expect(mocks.pickBest).toHaveBeenCalledTimes(1));

    const loading2 = store.getState().ensureOfficialDataLoaded('poe2', tw2.tree.treeVersion);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(false);

    const pickedOut2 = createEmptyCalcOutput(tw2);
    pickedOut2.offence.totalDps = 9100;
    pick2.resolve({
      mainSkillGroupId: 'sg_twister',
      activeWeaponSet: 1,
      totalDps: 9100,
      skillName: { en: 'Twister', zh: '旋龍' },
      changed: true,
      output: pickedOut2,
    });
    await Promise.all([replacing2, loading2]);
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(store.getState().calcReady).toBe(true);
    expect(store.getState().build.mainSkillGroupId).toBe('sg_twister');
  });
});
