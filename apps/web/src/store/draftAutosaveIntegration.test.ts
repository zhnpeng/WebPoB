import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';

const workerMocks = vi.hoisted(() => ({
  calculate: vi.fn(),
  pickBest: vi.fn(),
  warm: vi.fn(),
}));

vi.mock('../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: workerMocks.calculate,
  pickBestSkillInWorker: workerMocks.pickBest,
  warmCalcWorker: workerMocks.warm,
}));

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

async function registerSyntheticPoe2Tree(version = '1_0') {
  const { registerTreeData } = await import('@webpob/data');
  registerTreeData({
    game: 'poe2',
    version,
    isOfficialFull: true,
    classStartNodeIds: {
      Sorceress: 54447,
      Mercenary: 50986,
    },
    nodes: {
      54447: { id: 54447, name: { en: 'Sorceress Start', zh: '女巫起点' }, kind: 'start', classStartId: 'Sorceress', x: 0, y: 0, stats: [], adjacent: [101] },
      101: { id: 101, name: { en: 'Spell Damage', zh: '法术伤害' }, kind: 'small', x: 10, y: 0, stats: ['10% increased Spell Damage'], adjacent: [54447, 102] },
      102: { id: 102, name: { en: 'Cast Speed', zh: '施法速度' }, kind: 'small', x: 20, y: 0, stats: ['5% increased Cast Speed'], adjacent: [101] },
      50986: { id: 50986, name: { en: 'Mercenary Start', zh: '佣兵起点' }, kind: 'start', classStartId: 'Mercenary', x: 100, y: 0, stats: [], adjacent: [201] },
      201: { id: 201, name: { en: 'Projectile Damage', zh: '投射物伤害' }, kind: 'small', x: 110, y: 0, stats: ['12% increased Projectile Damage'], adjacent: [50986, 202] },
      202: { id: 202, name: { en: 'Crossbow Reload', zh: '弩装填速度' }, kind: 'notable', x: 120, y: 0, stats: ['15% increased Reload Speed'], adjacent: [201] },
      60001: { id: 60001, name: { en: 'Stormweaver', zh: '风暴编织者' }, kind: 'start', ascendancyId: 'Stormweaver', x: 0, y: 50, stats: [], adjacent: [] },
      60002: { id: 60002, name: { en: 'Tactician', zh: '战术家' }, kind: 'start', ascendancyId: 'Tactician', x: 100, y: 50, stats: [], adjacent: [60012] },
      60012: { id: 60012, name: { en: 'Watch How I Do It', zh: '看我怎么打' }, kind: 'notable', ascendancyId: 'Tactician', x: 110, y: 50, stats: ['20% increased Pin Buildup'], adjacent: [60002] },
      60003: { id: 60003, name: { en: 'Witchhunter', zh: '猎巫人' }, kind: 'start', ascendancyId: 'Witchhunter', x: 100, y: 80, stats: [], adjacent: [] },
    },
  });
}

describe('draftAutosave store integration (Issue #41)', () => {
  let sharedLocalStorage: Storage;
  let tabSessionStorage: Storage;

  beforeEach(async () => {
    vi.resetModules();
    sharedLocalStorage = createMemoryStorage();
    tabSessionStorage = createMemoryStorage();
    vi.stubGlobal('localStorage', sharedLocalStorage);
    vi.stubGlobal('sessionStorage', tabSessionStorage);
    workerMocks.calculate.mockImplementation(async (build) => createEmptyCalcOutput(build));
    workerMocks.pickBest.mockResolvedValue({ changed: false, totalDps: 0 });
    const { clearDraftSnapshots } = await import('../storage/draftAutosave');
    await clearDraftSnapshots();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('promotes starter sample to a draft ID on first user edit while keeping untouched samples intact', async () => {
    await registerSyntheticPoe2Tree('1_0');
    const { useWebPobStore } = await import('./useWebPobStore');

    useWebPobStore.getState().loadSampleBuild('poe2');
    expect(useWebPobStore.getState().build.id).toBe('sample-poe2-spark');

    // First passive tree edit promotes sample-poe2-spark -> draft-poe2-<ts>
    useWebPobStore.getState().togglePassiveNode(101);
    const afterEdit = useWebPobStore.getState().build;
    expect(afterEdit.id).toMatch(/^draft-poe2-\d+$/);
    expect(afterEdit.tree.allocatedNodeIds).toContain(101);
    expect(useWebPobStore.getState().autosaveStatus).toBe('saved');
    expect(useWebPobStore.getState().lastAutosavedAt).toBeGreaterThan(0);
  });

  it('protects Tab 1 draft against Tab 2 overwriting shared localStorage', async () => {
    await registerSyntheticPoe2Tree('1_0');
    const { useWebPobStore: tab1Store } = await import('./useWebPobStore');

    // Tab 1 creates and edits Build A
    const buildA = { ...createEmptyBuild('poe2'), id: 'tab1-build-a', name: 'Tab 1 Mercenary' };
    await tab1Store.getState().replaceBuild(buildA);
    tab1Store.getState().updateConfig({ powerCharges: 5 });
    expect(tab1Store.getState().build.name).toBe('Tab 1 Mercenary');

    // Tab 2 opens in another tab and overwrites shared localStorage with Build B
    const buildB = { ...createEmptyBuild('poe1'), id: 'tab2-build-b', name: 'Tab 2 Arc Witch' };
    sharedLocalStorage.setItem('webpob_state_v1', JSON.stringify({ build: buildB, locale: 'en' }));

    // Tab 1 reloads (same sessionStorage, shared localStorage now holds Build B)
    vi.resetModules();
    const { useWebPobStore: tab1Reloaded } = await import('./useWebPobStore');
    expect(tab1Reloaded.getState().build.id).toBe('tab1-build-a');
    expect(tab1Reloaded.getState().build.name).toBe('Tab 1 Mercenary');
    expect(tab1Reloaded.getState().build.config.powerCharges).toBe(5);
  });

  it('respects explicit localStorage clear when neither preserveReload nor storageFallback is set', async () => {
    const { useWebPobStore: store } = await import('./useWebPobStore');
    await store.getState().replaceBuild({ ...createEmptyBuild('poe2'), id: 'custom-temp', name: 'Temp' });
    expect(tabSessionStorage.getItem('webpob_tab_draft_v1')).not.toBeNull();

    // Simulate E2E harness clearing localStorage explicitly
    sharedLocalStorage.clear();

    vi.resetModules();
    const { useWebPobStore: reloaded } = await import('./useWebPobStore');
    expect(reloaded.getState().build.id).toBe('sample-poe1-arc');
    expect(tabSessionStorage.getItem('webpob_tab_draft_v1')).toBeNull();
  });

  it('falls back to sessionStorage + IndexedDB snapshots on localStorage QuotaExceededError and recovers on reload', async () => {
    const quotaError = new Error('Storage quota exceeded');
    quotaError.name = 'QuotaExceededError';
    const quotaBrokenLocalStorage: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw quotaError;
      },
    };
    vi.stubGlobal('localStorage', quotaBrokenLocalStorage);

    const { useWebPobStore: store } = await import('./useWebPobStore');
    const { listDraftSnapshots, readTabDraft } = await import('../storage/draftAutosave');

    store.getState().updateConfig({ frenzyCharges: 6 });

    expect(store.getState().autosaveStatus).toBe('fallback-idb');
    expect(store.getState().autosaveError).toBe('QuotaExceededError');

    const tabDraft = readTabDraft();
    expect(tabDraft?.storageFallback).toBe(true);
    expect(tabDraft?.build.config.frenzyCharges).toBe(6);

    // Wait for async IDB fallback snapshot write to settle
    await new Promise((r) => setTimeout(r, 20));
    const snapshots = await listDraftSnapshots();
    expect(snapshots.length).toBeGreaterThanOrEqual(1);
    expect(snapshots[0]!.build.config.frenzyCharges).toBe(6);

    // Reloading the tab with localStorage still returning null recovers via tabDraft.storageFallback!
    vi.resetModules();
    const { useWebPobStore: reloaded } = await import('./useWebPobStore');
    expect(reloaded.getState().build.config.frenzyCharges).toBe(6);
    expect(reloaded.getState().autosaveStatus).toBe('fallback-idb');
  });

  it('saves a before-replace snapshot when replacing an edited build and supports restoring it', async () => {
    const { useWebPobStore: store } = await import('./useWebPobStore');
    const { listDraftSnapshots } = await import('../storage/draftAutosave');

    const edited = { ...createEmptyBuild('poe2'), id: 'draft-poe2-edited', name: 'My Handcrafted Tactician', level: 88 };
    await store.getState().replaceBuild(edited);
    store.getState().updateConfig({ enduranceCharges: 3 });

    const replacement = { ...createEmptyBuild('poe1'), id: 'imported-new', name: 'Imported PoE 1 Build', level: 95 };
    await store.getState().replaceBuild(replacement);
    await new Promise((r) => setTimeout(r, 20));

    const snapshots = await listDraftSnapshots();
    const backedUp = snapshots.find((s) => s.buildName === 'My Handcrafted Tactician');
    expect(backedUp).toBeDefined();
    expect(backedUp?.reason).toBe('before-replace');
    expect(backedUp?.build.config.enduranceCharges).toBe(3);
    expect(store.getState().autosaveSnapshotCount).toBe(snapshots.length);

    // Restore from the snapshot; current build is also backed up as before-replace
    await store.getState().restoreDraftFromSnapshot(backedUp!.build);
    expect(store.getState().build.name).toBe('My Handcrafted Tactician');
    expect(store.getState().build.config.enduranceCharges).toBe(3);

    const afterRestore = await listDraftSnapshots();
    expect(afterRestore.some((s) => s.buildName === 'Imported PoE 1 Build' && s.reason === 'before-replace')).toBe(true);
  });

  it('preserves Issue #41 scenario: editing starter PoE 2 build to Mercenary/Tactician + passives across reload', async () => {
    await registerSyntheticPoe2Tree('1_0');
    const { useWebPobStore: store } = await import('./useWebPobStore');

    // Start on PoE 2 starter sample (Sorceress / Stormweaver)
    store.getState().loadSampleBuild('poe2');
    expect(store.getState().build.id).toBe('sample-poe2-spark');
    expect(store.getState().build.classId).toBe('Sorceress');

    // User switches class to Mercenary -> ascendancy Tactician -> allocates passives + ascendancy node
    store.getState().setBuildMeta({ classId: 'Mercenary' });
    store.getState().setBuildMeta({ ascendancyId: 'Tactician' });
    store.getState().togglePassiveNode(201);
    store.getState().togglePassiveNode(202);
    store.getState().togglePassiveNode(60012);

    const beforeReload = store.getState().build;
    expect(beforeReload.id).toMatch(/^draft-poe2-\d+$/);
    expect(beforeReload.classId).toBe('Mercenary');
    expect(beforeReload.ascendancyId).toBe('Tactician');
    expect(beforeReload.tree.allocatedNodeIds).toEqual(expect.arrayContaining([50986, 201, 202, 60002, 60012]));

    // Flush explicitly before reload and verify snapshot count updates
    await store.getState().flushDraftNow('manual');
    expect(store.getState().autosaveSnapshotCount).toBeGreaterThanOrEqual(1);

    // Simulate reload (re-import store module with same localStorage & sessionStorage)
    vi.resetModules();
    await registerSyntheticPoe2Tree('1_0');
    const { useWebPobStore: reloaded } = await import('./useWebPobStore');
    const afterReload = reloaded.getState().build;

    expect(afterReload.id).toBe(beforeReload.id);
    expect(afterReload.game).toBe('poe2');
    expect(afterReload.classId).toBe('Mercenary');
    expect(afterReload.ascendancyId).toBe('Tactician');
    expect(afterReload.tree.allocatedNodeIds).toEqual(expect.arrayContaining([50986, 201, 202, 60002, 60012]));
  });

  it('installs lifecycle hooks that flush drafts synchronously without blocking beforeunload', async () => {
    const listeners = new Map<string, Set<EventListener>>();
    const mockWindow = {
      addEventListener: (type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
      location: { search: '', hash: '', origin: 'http://localhost:4173', href: 'http://localhost:4173/' },
    };
    vi.stubGlobal('window', mockWindow);

    const { installDraftAutosaveLifecycle, useWebPobStore: store } = await import('./useWebPobStore');
    const { flushRegisteredDrafts } = await import('../utils/lazyWithRetry');
    const { listDraftSnapshots } = await import('../storage/draftAutosave');

    const cleanup = installDraftAutosaveLifecycle();
    try {
      store.getState().updateConfig({ powerCharges: 11 });
      // Trigger stale-asset flush hook
      flushRegisteredDrafts();
      await new Promise((r) => setTimeout(r, 20));
      const snaps = await listDraftSnapshots();
      expect(snaps.some((s) => s.reason === 'before-reload' && s.build.config.powerCharges === 11)).toBe(true);

      // Verify beforeunload/pagehide do NOT call preventDefault AND do NOT resurrect
      // an explicitly cleared localStorage key when nothing changed since last persist.
      localStorage.clear();
      const preventDefault = vi.fn();
      const evt = { preventDefault } as unknown as Event;
      for (const fn of listeners.get('beforeunload') ?? []) {
        fn(evt);
      }
      for (const fn of listeners.get('pagehide') ?? []) {
        fn(evt);
      }
      expect(preventDefault).not.toHaveBeenCalled();
      expect(localStorage.getItem('webpob_state_v1')).toBeNull();
    } finally {
      cleanup();
    }
    expect(listeners.get('beforeunload')?.size ?? 0).toBe(0);
  });
});
