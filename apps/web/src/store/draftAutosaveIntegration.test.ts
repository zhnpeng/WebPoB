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

    const { installDraftAutosaveLifecycle, PERIODIC_SNAPSHOT_INTERVAL_MS, useWebPobStore: store } = await import('./useWebPobStore');
    expect(PERIODIC_SNAPSHOT_INTERVAL_MS).toBe(120_000);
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

  it('saveCurrentBuildToLibrary promotes sample IDs once without resetting camera epoch, updates in-place on repeated saves, preserves identity across undo/redo, and supports asNewCopy', async () => {
    const { useWebPobStore: store } = await import('./useWebPobStore');
    const { listSavedBuilds } = await import('../storage/buildLibrary');

    const initialEpoch = store.getState().buildSessionEpoch;
    store.getState().setBuildMeta({ name: 'Manual Save Test Build' });

    const firstRes = await store.getState().saveCurrentBuildToLibrary();
    expect(firstRes.ok).toBe(true);
    const first = firstRes.record;
    expect(first.id).toMatch(/^saved_/);
    expect(first.name).toBe('Manual Save Test Build');
    expect(store.getState().build.id).toBe(first.id);
    expect(store.getState().buildSessionEpoch).toBe(initialEpoch);
    expect(store.getState().lastManualSavedAt).toBeTypeOf('number');
    expect(store.getState().lastManualSavedName).toBe('Manual Save Test Build');
    expect(store.getState().libraryRevision).toBeGreaterThanOrEqual(1);

    // Second save updates the exact same record cleanly (no duplicate entry)
    store.getState().setBuildMeta({ level: 96 });
    const secondRes = await store.getState().saveCurrentBuildToLibrary();
    expect(secondRes.ok).toBe(true);
    expect(secondRes.record.id).toBe(first.id);
    expect(secondRes.record.level).toBe(96);
    const savedAfterUpdate = await listSavedBuilds();
    expect(savedAfterUpdate.filter((r) => r.id === first.id)).toHaveLength(1);
    expect(savedAfterUpdate.find((r) => r.id === first.id)?.level).toBe(96);

    // Save -> Undo ALL the way back to starter (first edit) -> Save MUST keep the exact same library ID (Finding #6)
    store.getState().undo(); // back to before level=96
    expect(store.getState().build.id).toBe(first.id);
    store.getState().undo(); // back to original starter sample entry!
    expect(store.getState().build.id).toBe(first.id);
    const afterUndoStarterSave = await store.getState().saveCurrentBuildToLibrary();
    expect(afterUndoStarterSave.ok).toBe(true);
    expect(afterUndoStarterSave.record.id).toBe(first.id);
    store.getState().redo();
    expect(store.getState().build.id).toBe(first.id);
    store.getState().redo();
    expect(store.getState().build.id).toBe(first.id);
    const afterRedoSave = await store.getState().saveCurrentBuildToLibrary();
    expect(afterRedoSave.ok).toBe(true);
    expect(afterRedoSave.record.id).toBe(first.id);
    const savedAfterUndoRedo = await listSavedBuilds();
    expect(savedAfterUndoRedo.filter((r) => r.id === first.id)).toHaveLength(1);

    // Save as copy creates a distinct entry without changing active build ID
    const copyRes = await store.getState().saveCurrentBuildToLibrary({ asNewCopy: true });
    expect(copyRes.ok).toBe(true);
    expect(copyRes.record.id).not.toBe(first.id);
    expect(copyRes.record.name).toContain('Manual Save Test Build');
    expect(store.getState().build.id).toBe(first.id);
    const savedAfterCopy = await listSavedBuilds();
    expect(savedAfterCopy.length).toBeGreaterThanOrEqual(2);
  });

  it('delayed saveBuildRecord never overwrites newer edits/locale in browser storage and fails honestly when all storage writes fail', async () => {
    // 1. Failing both IDB (undefined) and localStorage must return ok: false and never announce success (Finding #2)
    const throwingLocalStorage: Storage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    vi.stubGlobal('localStorage', throwingLocalStorage);
    const { useWebPobStore: failStore } = await import('./useWebPobStore');
    const failRes = await failStore.getState().saveCurrentBuildToLibrary();
    expect(failRes.ok).toBe(false);
    expect(failRes.storage).toBe('none');
    expect(failStore.getState().lastManualSavedAt).toBeNull();
    expect(failStore.getState().lastManualSaveError).toBeTruthy();

    // 2. Delayed saveBuildRecord completion (after save actually entered!) must NOT overwrite newer build edits or locale in localStorage OR sessionStorage (Finding #1)
    vi.resetModules();
    const freshLs = createMemoryStorage();
    const freshSs = createMemoryStorage();
    vi.stubGlobal('localStorage', freshLs);
    vi.stubGlobal('sessionStorage', freshSs);
    let signalEnteredSave!: () => void;
    const enteredSave = new Promise<void>((resolve) => {
      signalEnteredSave = resolve;
    });
    let releaseSave!: () => void;
    const delayedSaveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    let capturedSavedName = '';
    vi.doMock('../storage/buildLibrary', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/buildLibrary')>();
      return {
        ...actual,
        saveBuildRecord: async (rec: import('../storage/buildLibrary').SavedBuildRecord) => {
          capturedSavedName = rec.name;
          signalEnteredSave();
          await delayedSaveGate;
          return actual.saveBuildRecord(rec);
        },
      };
    });
    const { useWebPobStore: raceStore } = await import('./useWebPobStore');
    const { TAB_DRAFT_STORAGE_KEY } = await import('../storage/draftAutosave');
    raceStore.getState().setLocale('en');
    raceStore.getState().setBuildMeta({ name: 'Before save' });
    const pendingSave = raceStore.getState().saveCurrentBuildToLibrary();

    // Wait until saveBuildRecord has actually captured "Before save" and is suspended mid-write
    await enteredSave;
    expect(capturedSavedName).toBe('Before save');

    // Now edit build AND change locale while IDB library save is still pending
    raceStore.getState().setBuildMeta({ name: 'New edits while IDB pending' });
    raceStore.getState().setLocale('zh-CN');
    releaseSave();
    const res = await pendingSave;
    expect(res.ok).toBe(true);

    const persistedLs = JSON.parse(freshLs.getItem('webpob_state_v1')!) as {
      build: { name: string };
      locale: string;
    };
    expect(persistedLs.build.name).toBe('New edits while IDB pending');
    expect(persistedLs.locale).toBe('zh-CN');

    const persistedSs = JSON.parse(freshSs.getItem(TAB_DRAFT_STORAGE_KEY)!) as {
      build: { name: string };
      locale: string;
    };
    expect(persistedSs.build.name).toBe('New edits while IDB pending');
    expect(persistedSs.locale).toBe('zh-CN');
    vi.doUnmock('../storage/buildLibrary');
  });

  it('real installDraftAutosaveLifecycle flush hook rejects memory-only snapshots as non-durable and re-flushes edits made while awaiting IDB', async () => {
    // Case 1: IDB unavailable + localStorage/sessionStorage throwing -> memory-only snapshot MUST NOT confirm refresh!
    vi.resetModules();
    const throwingStorage: Storage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    const reloadSpy = vi.fn();
    vi.stubGlobal('localStorage', throwingStorage);
    vi.stubGlobal('sessionStorage', throwingStorage);
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      location: { href: 'https://example.test/', search: '', hash: '', origin: 'https://example.test', reload: reloadSpy },
      history: { replaceState: vi.fn() },
      localStorage: throwingStorage,
      sessionStorage: throwingStorage,
    });

    const { installDraftAutosaveLifecycle, useWebPobStore: noStorageStore } = await import('./useWebPobStore');
    const { refreshAppPreservingBuild } = await import('../utils/updateChecker');
    const teardown = installDraftAutosaveLifecycle();
    try {
      noStorageStore.getState().setBuildMeta({ name: 'Unsavable Build' });
      const refreshed = await refreshAppPreservingBuild(noStorageStore.getState().build, 'zh-CN');
      expect(refreshed).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
    } finally {
      teardown();
    }

    // Case 2: Edits made while refresh awaits a delayed durable IDB commit -> loop re-flushes newer build B before confirming
    vi.resetModules();
    vi.stubGlobal('localStorage', throwingStorage);
    vi.stubGlobal('sessionStorage', throwingStorage);
    const savedBeforeReloadNames: string[] = [];
    let releaseFirstIdb!: () => void;
    let enteredFirstIdb!: () => void;
    const firstIdbEntered = new Promise<void>((r) => { enteredFirstIdb = r; });
    const firstIdbGate = new Promise<void>((r) => { releaseFirstIdb = r; });

    vi.doMock('../storage/draftAutosave', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
      return {
        ...actual,
        saveDraftSnapshot: async (build: import('@webpob/core').Build, reason: import('../storage/draftAutosave').DraftSnapshotReason) => {
          if (reason === 'before-reload') {
            savedBeforeReloadNames.push(build.name);
            if (savedBeforeReloadNames.length === 1) {
              enteredFirstIdb();
              await firstIdbGate;
            }
          }
          return {
            id: `durable_${Date.now()}_${savedBeforeReloadNames.length}`,
            savedAt: Date.now(),
            reason,
            game: build.game,
            buildName: build.name,
            classId: build.classId,
            ascendancyId: build.ascendancyId,
            level: build.level,
            allocatedCount: build.tree.allocatedNodeIds.length,
            itemCount: Object.keys(build.items).length,
            fingerprint: actual.computeBuildFingerprint(build),
            durable: true,
            build,
          };
        },
      };
    });

    const reloadSpy2 = vi.fn();
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      location: { href: 'https://example.test/', search: '', hash: '', origin: 'https://example.test', reload: reloadSpy2 },
      history: { replaceState: vi.fn() },
      localStorage: throwingStorage,
      sessionStorage: throwingStorage,
    });

    const { installDraftAutosaveLifecycle: install2, useWebPobStore: store2 } = await import('./useWebPobStore');
    const { refreshAppPreservingBuild: refresh2 } = await import('../utils/updateChecker');
    const teardown2 = install2();
    try {
      store2.getState().setBuildMeta({ name: 'Build A Before Refresh' });
      const pendingRefresh = refresh2(store2.getState().build, 'zh-CN');
      await firstIdbEntered;
      // Edit while IDB commit for A is still in-flight!
      store2.getState().setBuildMeta({ name: 'Build B During Refresh' });
      releaseFirstIdb();
      const ok = await pendingRefresh;
      expect(ok).toBe(true);
      expect(savedBeforeReloadNames).toEqual(['Build A Before Refresh', 'Build B During Refresh']);
      expect(reloadSpy2).toHaveBeenCalledTimes(1);
    } finally {
      teardown2();
      vi.doUnmock('../storage/draftAutosave');
    }
  });

  it('saveCurrentBuildToLibrary ID promotion preserves pending calculation completion (Finding #4)', async () => {
    vi.resetModules();
    let resolveWorkerCalc!: (output: unknown) => void;
    const calcDeferred = new Promise((resolve) => {
      resolveWorkerCalc = resolve;
    });
    vi.doMock('../workers/calcWorkerClient', () => ({
      calculateBuildInWorker: vi.fn(() => calcDeferred),
      pickBestSkillInWorker: vi.fn(),
      warmCalcWorker: vi.fn(),
    }));
    const { useWebPobStore: calcStore } = await import('./useWebPobStore');
    const { createEmptyCalcOutput } = await import('../utils/emptyCalcOutput');

    // Trigger edit -> schedules pending calc on ephemeral draft-* ID
    calcStore.getState().setBuildMeta({ name: 'Pending Calc Build' });
    expect(calcStore.getState().calcReady).toBe(false);
    expect(calcStore.getState().build.id).toMatch(/^draft-/);

    // Immediately press Ctrl+S / Save while worker calculation is still in flight -> promotes ID to saved_*
    const saveRes = await calcStore.getState().saveCurrentBuildToLibrary();
    expect(saveRes.ok).toBe(true);
    expect(calcStore.getState().build.id).toMatch(/^saved_/);

    // Worker finishes -> result MUST still be accepted (calcReady=true, DPS=12345)
    const mockOutput = createEmptyCalcOutput(calcStore.getState().build);
    mockOutput.offence.totalDps = 12345;
    resolveWorkerCalc(mockOutput);
    await new Promise((r) => setTimeout(r, 20));

    expect(calcStore.getState().calcReady).toBe(true);
    expect(calcStore.getState().calc.offence.totalDps).toBe(12345);
    vi.doUnmock('../workers/calcWorkerClient');
  });
});
