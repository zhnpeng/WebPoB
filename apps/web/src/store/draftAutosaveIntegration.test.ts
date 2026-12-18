import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, getSampleBuild } from '@webpob/data';
import { createEmptyCalcOutput } from '../utils/emptyCalcOutput';

vi.setConfig({ testTimeout: 15_000 });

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

function createFakeIndexedDB(): IDBFactory {
  const dbs = new Map<string, Map<string, Map<string, unknown>>>();

  const makeStoreNames = (stores: Map<string, Map<string, unknown>>) => ({
    contains: (name: string) => stores.has(name),
  });

  return {
    open: (dbName: string) => {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      const isNew = !dbs.has(dbName);
      if (isNew) {
        dbs.set(dbName, new Map());
      }
      const stores = dbs.get(dbName)!;

      const db = {
        objectStoreNames: makeStoreNames(stores),
        createObjectStore: (storeName: string) => {
          if (!stores.has(storeName)) {
            stores.set(storeName, new Map());
          }
          return {
            createIndex: () => ({}),
          };
        },
        transaction: (storeName: string | string[]) => {
          const names = Array.isArray(storeName) ? storeName : [storeName];
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore: (name: string) => {
              const targetName = stores.has(name) ? name : names[0]!;
              if (!stores.has(targetName)) {
                stores.set(targetName, new Map());
              }
              const storeMap = stores.get(targetName)!;
              return {
                put: (value: Record<string, unknown>, explicitKey?: string) => {
                  const key = String(explicitKey ?? value.id ?? '');
                  const clone = structuredClone(value);
                  storeMap.set(key, clone);
                  const putReq: Record<string, unknown> = { result: key, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (typeof putReq.onsuccess === 'function') (putReq.onsuccess as () => void)();
                  });
                  return putReq;
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {
                    result: storeMap.has(String(key)) ? structuredClone(storeMap.get(String(key))) : undefined,
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                getAll: () => {
                  const getAllReq: Record<string, unknown> = {
                    result: [...storeMap.values()].map((v) => structuredClone(v)),
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    if (typeof getAllReq.onsuccess === 'function') (getAllReq.onsuccess as () => void)();
                  });
                  return getAllReq;
                },
                delete: (key: string) => {
                  storeMap.delete(String(key));
                  const delReq: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (typeof delReq.onsuccess === 'function') (delReq.onsuccess as () => void)();
                  });
                  return delReq;
                },
                clear: () => {
                  storeMap.clear();
                  const clrReq: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (typeof clrReq.onsuccess === 'function') (clrReq.onsuccess as () => void)();
                  });
                  return clrReq;
                },
              };
            },
          };
          queueMicrotask(() => {
            queueMicrotask(() => {
              if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
            });
          });
          return tx;
        },
        close: () => {},
      };

      req.result = db;
      queueMicrotask(() => {
        if (isNew && typeof req.onupgradeneeded === 'function') {
          (req.onupgradeneeded as () => void)();
        }
        if (typeof req.onsuccess === 'function') {
          (req.onsuccess as () => void)();
        }
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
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

  const cleanupPendingTimers: Array<() => void> = [];
  const trackStoreCleanup = (mod: { clearPendingAutosaveForTest?: () => void }) => {
    if (typeof mod.clearPendingAutosaveForTest === 'function') {
      cleanupPendingTimers.push(mod.clearPendingAutosaveForTest);
    }
  };
  const loadStore = async () => {
    const mod = await import('./useWebPobStore');
    trackStoreCleanup(mod);
    return mod;
  };

  beforeEach(async () => {
    while (cleanupPendingTimers.length > 0) {
      cleanupPendingTimers.pop()?.();
    }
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
    while (cleanupPendingTimers.length > 0) {
      cleanupPendingTimers.pop()?.();
    }
    vi.unstubAllGlobals();
  });

  it('promotes starter sample to a draft ID on first user edit while keeping untouched samples intact', async () => {
    await registerSyntheticPoe2Tree('1_0');
    const { useWebPobStore } = await loadStore();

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
    const { useWebPobStore: tab1Store } = await loadStore();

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
    const { useWebPobStore: tab1Reloaded } = await loadStore();
    expect(tab1Reloaded.getState().build.id).toBe('tab1-build-a');
    expect(tab1Reloaded.getState().build.name).toBe('Tab 1 Mercenary');
    expect(tab1Reloaded.getState().build.config.powerCharges).toBe(5);
  });

  it('preserves valid sessionStorage tabDraft when localStorage is missing or throws, and clears it only on explicit build reset (H1)', async () => {
    const { useWebPobStore: store } = await loadStore();
    await store.getState().replaceBuild({ ...createEmptyBuild('poe2'), id: 'custom-temp', name: 'Temp Tab Draft' });
    expect(tabSessionStorage.getItem('webpob_tab_draft_v1')).not.toBeNull();

    // 1. Missing localStorage (e.g. cleared by browser eviction or another tab) -> MUST preserve tabDraft
    sharedLocalStorage.clear();
    vi.resetModules();
    const { useWebPobStore: reloadedMissingLs } = await loadStore();
    expect(reloadedMissingLs.getState().build.id).toBe('custom-temp');
    expect(reloadedMissingLs.getState().build.name).toBe('Temp Tab Draft');
    expect(reloadedMissingLs.getState().autosaveStatus).toBe('saved');
    expect(reloadedMissingLs.getState().autosaveTabSessionOk).toBe(true);
    expect(tabSessionStorage.getItem('webpob_tab_draft_v1')).not.toBeNull();

    // 2. Throwing localStorage (SecurityError) -> MUST preserve tabDraft in fallback-idb mode
    const securityBrokenLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => {
        throw new DOMException('Access denied', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('Access denied', 'SecurityError');
      },
    };
    vi.stubGlobal('localStorage', securityBrokenLs);
    vi.resetModules();
    const { useWebPobStore: reloadedThrowingLs } = await loadStore();
    expect(reloadedThrowingLs.getState().build.id).toBe('custom-temp');
    expect(reloadedThrowingLs.getState().autosaveStatus).toBe('fallback-idb');
    expect(reloadedThrowingLs.getState().autosaveTabSessionOk).toBe(true);

    // 3. Explicit user build reset (markExplicitBuildReset) -> DOES discard tabDraft cleanly
    vi.stubGlobal('localStorage', sharedLocalStorage);
    sharedLocalStorage.clear();
    const { markExplicitBuildReset } = await import('../storage/draftAutosave');
    markExplicitBuildReset();
    vi.resetModules();
    const { useWebPobStore: reloadedAfterReset } = await loadStore();
    expect(reloadedAfterReset.getState().build.id).toBe('sample-poe1-arc');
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

    const { useWebPobStore: store } = await loadStore();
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
    const { useWebPobStore: reloaded } = await loadStore();
    expect(reloaded.getState().build.config.frenzyCharges).toBe(6);
    expect(reloaded.getState().autosaveStatus).toBe('fallback-idb');
  });

  it('saves a before-replace snapshot when replacing an edited build and supports restoring it', async () => {
    const { useWebPobStore: store } = await loadStore();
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
    const { useWebPobStore: store } = await loadStore();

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
    const { useWebPobStore: reloaded } = await loadStore();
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

    const { installDraftAutosaveLifecycle, PERIODIC_SNAPSHOT_INTERVAL_MS, useWebPobStore: store } = await loadStore();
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
    const { useWebPobStore: store } = await loadStore();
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
    const { useWebPobStore: failStore } = await loadStore();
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
    const raceStoreMod = await loadStore();
    trackStoreCleanup(raceStoreMod);
    const { useWebPobStore: raceStore } = raceStoreMod;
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

    const { installDraftAutosaveLifecycle, useWebPobStore: noStorageStore } = await loadStore();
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

    const { installDraftAutosaveLifecycle: install2, useWebPobStore: store2 } = await loadStore();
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
    const calcStoreMod = await loadStore();
    trackStoreCleanup(calcStoreMod);
    const { useWebPobStore: calcStore } = calcStoreMod;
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

  it('recovers durable IDB snapshot on cold startup via recoverableDraft banner and auto-restores during preserveReload (H1)', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    // Seed a durable snapshot in fake IndexedDB, then wipe localStorage & sessionStorage
    const { saveDraftSnapshot, markPreserveDraftAcrossReload } = await import('../storage/draftAutosave');
    const savedBuild = {
      ...createEmptyBuild('poe2'),
      id: 'draft-idb-only-1',
      name: 'IDB Survived Build',
      level: 92,
    };
    const rec = await saveDraftSnapshot(savedBuild, 'autosave', { locale: 'zh-CN' });
    expect(rec?.durable).toBe(true);

    // Case 1: Cold startup with empty LS & SS (no preserveReload) -> surfaces recoverableDraft banner
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    const { useWebPobStore: coldStore, checkRecoverableIdbDraft } = await loadStore();
    await checkRecoverableIdbDraft();
    expect(coldStore.getState().build.id).toBe('sample-poe1-arc');
    expect(coldStore.getState().recoverableDraft?.build.id).toBe('draft-idb-only-1');
    expect(coldStore.getState().recoverableDraft?.buildName).toBe('IDB Survived Build');

    // Clicking 1-click accept restores the build and clears the banner
    const accepted = await coldStore.getState().acceptRecoverableDraft();
    expect(accepted).toBe(true);
    expect(coldStore.getState().build.id).toBe('draft-idb-only-1');
    expect(coldStore.getState().build.level).toBe(92);
    expect(coldStore.getState().recoverableDraft).toBeNull();

    // Case 2: preserveReload active during IDB-only fallback mode -> seamlessly auto-restores build
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    const throwingLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);
    markPreserveDraftAcrossReload();

    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    const { useWebPobStore: autoRestoreStore, checkRecoverableIdbDraft: checkAuto } = await loadStore();
    await checkAuto();
    expect(autoRestoreStore.getState().build.id).toBe('draft-idb-only-1');
    expect(autoRestoreStore.getState().build.name).toBe('IDB Survived Build');
    expect(autoRestoreStore.getState().autosaveStatus).toBe('fallback-idb');
    expect(autoRestoreStore.getState().autosaveIdbConfirmed).toBe(true);
    expect(autoRestoreStore.getState().recoverableDraft).toBeNull();
  });

  it('aborts stale restoreDraftFromSnapshot if user edits build while before-replace backup awaits IDB (H6)', async () => {
    vi.resetModules();
    let enteredBackup!: () => void;
    let releaseBackup!: () => void;
    const backupEntered = new Promise<void>((r) => {
      enteredBackup = r;
    });
    const backupGate = new Promise<void>((r) => {
      releaseBackup = r;
    });

    vi.doMock('../storage/draftAutosave', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
      return {
        ...actual,
        saveDraftSnapshot: async (
          build: import('@webpob/core').Build,
          reason: import('../storage/draftAutosave').DraftSnapshotReason,
          opts?: import('../storage/draftAutosave').SaveDraftSnapshotOptions,
        ) => {
          if (reason === 'before-replace') {
            enteredBackup();
            await backupGate;
          }
          return actual.saveDraftSnapshot(build, reason, opts);
        },
      };
    });

    try {
      const { useWebPobStore: store } = await loadStore();
      await store.getState().replaceBuild({
        ...createEmptyBuild('poe2'),
        id: 'current-build',
        name: 'Current Live Build',
      });
      const olderSnapshot = {
        ...createEmptyBuild('poe1'),
        id: 'old-snap',
        name: 'Older Snapshot',
      };

      const pendingRestore = store.getState().restoreDraftFromSnapshot(olderSnapshot);
      await backupEntered;

      // User makes a newer edit while before-replace IDB backup is still suspended
      store.getState().setBuildMeta({ name: 'Newer User Edit Wins' });
      releaseBackup();

      const result = await pendingRestore;
      expect(result.ok).toBe(false);
      expect(result.aborted).toBe(true);
      expect(store.getState().build.name).toBe('Newer User Edit Wins');
      expect(store.getState().build.id).toBe('current-build');
    } finally {
      vi.doUnmock('../storage/draftAutosave');
    }
  });

  it('reports honest error state without bumping lastAutosavedAt when all storage layers fail (H7)', async () => {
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
    vi.stubGlobal('localStorage', throwingStorage);
    vi.stubGlobal('sessionStorage', throwingStorage);
    vi.stubGlobal('indexedDB', undefined);

    vi.resetModules();
    const { useWebPobStore: store } = await loadStore();
    expect(store.getState().lastAutosavedAt).toBeNull();

    store.getState().setBuildMeta({ name: 'All Storage Blocked' });
    await new Promise((r) => setTimeout(r, 20));

    expect(store.getState().autosaveStatus).toBe('error');
    expect(store.getState().lastAutosavedAt).toBeNull();
    expect(store.getState().autosaveTabSessionOk).toBe(false);
    expect(store.getState().autosaveIdbConfirmed).toBe(false);

    const flushRes = await store.getState().flushDraftNow('manual');
    expect(flushRes).toEqual({
      ok: false,
      durable: false,
      storage: 'memory',
    });
    expect(store.getState().autosaveStatus).toBe('error');
    expect(store.getState().lastAutosavedAt).toBeNull();
  });

  it('keeps root-level flush hook alive after App unmount and preserves live build from ErrorBoundary.handleSafeRefresh (H8)', async () => {
    const reloadSpy = vi.fn();
    const replaceSpy = vi.fn();
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      location: {
        href: 'https://example.test/?lang=zh-CN',
        search: '?lang=zh-CN',
        hash: '',
        origin: 'https://example.test',
        reload: reloadSpy,
        replace: replaceSpy,
      },
      history: { replaceState: vi.fn() },
      localStorage: sharedLocalStorage,
      sessionStorage: tabSessionStorage,
    });

    const { installDraftAutosaveLifecycle, useWebPobStore: store } = await loadStore();
    const { forceHardRefreshApp, resetStaleAssetRecoveryForTest } = await import('../utils/lazyWithRetry');
    const { ErrorBoundary } = await import('../components/ErrorBoundary');

    // Simulate main.tsx root install + App.tsx effect install, then App crash unmount
    const rootCleanup = installDraftAutosaveLifecycle();
    const appCleanup = installDraftAutosaveLifecycle();
    try {
      store.getState().setBuildMeta({ name: 'Unsaved Crash Survivor' });
      // App unmounts on crash -> only appCleanup runs; rootCleanup stays alive
      appCleanup();

      // 1. forceHardRefreshApp MUST still confirm via surviving root flush hook
      const hardOk = await forceHardRefreshApp();
      expect(hardOk).toBe(true);
      expect(replaceSpy).toHaveBeenCalledTimes(1);

      // 2. ErrorBoundary.handleSafeRefresh passes live store build/locale and persists before reload
      sharedLocalStorage.clear();
      const boundary = new ErrorBoundary({
        scope: 'root',
        locale: 'zh-CN',
        children: null,
      });
      boundary.setState = vi.fn();
      await (boundary as unknown as { handleSafeRefresh: () => Promise<void> }).handleSafeRefresh();
      expect(reloadSpy).toHaveBeenCalledTimes(1);
      const persisted = JSON.parse(sharedLocalStorage.getItem('webpob_state_v1')!) as {
        build: { name: string };
      };
      expect(persisted.build.name).toBe('Unsaved Crash Survivor');
    } finally {
      rootCleanup();
      resetStaleAssetRecoveryForTest();
    }
  });

  it('fires 2.5s debounce, 500ms fallback debounce, and 2-minute periodic snapshot timers accurately under fake timers (M8)', async () => {
    vi.useFakeTimers();
    const recordedSaves: Array<{ reason: string; name: string }> = [];
    let forceNonDurableNext = false;

    try {
      vi.resetModules();
      vi.doMock('../storage/draftAutosave', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
        return {
          ...actual,
          saveDraftSnapshot: async (
            build: import('@webpob/core').Build,
            reason: import('../storage/draftAutosave').DraftSnapshotReason,
          ) => {
            recordedSaves.push({ reason, name: build.name });
            const durable = !forceNonDurableNext;
            return {
              id: `snap_${recordedSaves.length}`,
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
              durable,
              build,
            };
          },
        };
      });

      const { installDraftAutosaveLifecycle, PERIODIC_SNAPSHOT_INTERVAL_MS, useWebPobStore: store } =
        await loadStore();
      const cleanup = installDraftAutosaveLifecycle();

      try {
        // 1. Standard 2.5s debounce
        store.getState().setBuildMeta({ name: 'Debounce 2.5s Edit' });
        await vi.advanceTimersByTimeAsync(2_400);
        expect(recordedSaves).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(150);
        expect(recordedSaves).toEqual([{ reason: 'autosave', name: 'Debounce 2.5s Edit' }]);

        // 2. 500ms fallback debounce when localStorage fails while already in fallback-idb mode
        const quotaLs: Storage = {
          ...createMemoryStorage(),
          setItem: () => {
            throw new DOMException('QuotaExceededError', 'QuotaExceededError');
          },
        };
        vi.stubGlobal('localStorage', quotaLs);

        // First edit enters fallback-idb -> saves immediately
        store.getState().setBuildMeta({ name: 'Fallback Immediate' });
        await vi.advanceTimersByTimeAsync(10);
        expect(recordedSaves).toHaveLength(2);
        expect(recordedSaves[1]).toEqual({ reason: 'autosave', name: 'Fallback Immediate' });

        // Second edit while already in fallback-idb -> debounced 500ms
        store.getState().setBuildMeta({ name: 'Fallback Debounced 500ms' });
        await vi.advanceTimersByTimeAsync(450);
        expect(recordedSaves).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(100);
        expect(recordedSaves).toHaveLength(3);
        expect(recordedSaves[2]).toEqual({ reason: 'autosave', name: 'Fallback Debounced 500ms' });

        // 3. 2-minute periodic timer fires when latest build does not yet have a durable snapshot
        vi.stubGlobal('localStorage', sharedLocalStorage);
        forceNonDurableNext = true;
        store.getState().setBuildMeta({ name: 'Needs Periodic Retry' });
        await vi.advanceTimersByTimeAsync(2_600);
        expect(recordedSaves[3]).toEqual({ reason: 'autosave', name: 'Needs Periodic Retry' });

        // Now allow durable write; advance to next 2-minute periodic tick
        forceNonDurableNext = false;
        await vi.advanceTimersByTimeAsync(PERIODIC_SNAPSHOT_INTERVAL_MS);
        expect(
          recordedSaves.some((s) => s.reason === 'periodic' && s.name === 'Needs Periodic Retry'),
        ).toBe(true);
      } finally {
        cleanup();
      }
    } finally {
      vi.doUnmock('../storage/draftAutosave');
      vi.useRealTimers();
    }
  });

  it('guards destructive replace/restore/switchGame with sync LS rescue and aborts when both LS and IDB fail (Finding #1)', async () => {
    // Part A: IDB broken (undefined) + localStorage works -> replaceBuild & switchGame write durable LS rescue visible in listDraftSnapshots()
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    await registerSyntheticPoe2Tree('1_0');
    const lsOnlyMod = await loadStore();
    trackStoreCleanup(lsOnlyMod);
    const { useWebPobStore: lsOnlyStore } = lsOnlyMod;
    const { listDraftSnapshots } = await import('../storage/draftAutosave');

    const editedBuildA = {
      ...createEmptyBuild('poe2'),
      id: 'draft-ls-rescue-a',
      name: 'LS Rescued Build A',
      level: 85,
    };
    await lsOnlyStore.getState().replaceBuild(editedBuildA);
    lsOnlyStore.getState().setBuildMeta({ level: 89 });

    // Destructive replaceBuild while IDB is unavailable -> LS rescue preserves Build A
    await lsOnlyStore.getState().replaceBuild({
      ...createEmptyBuild('poe2'),
      id: 'draft-ls-rescue-b',
      name: 'Replacement Build B',
      level: 91,
    });
    const snapsAfterReplace = await listDraftSnapshots();
    expect(
      snapsAfterReplace.some(
        (s) => s.buildName === 'LS Rescued Build A' && s.level === 89 && s.reason === 'before-replace',
      ),
    ).toBe(true);

    // Destructive switchGame while IDB is unavailable -> LS rescue preserves Replacement Build B
    lsOnlyStore.getState().setBuildMeta({ level: 92 });
    lsOnlyStore.getState().switchGame('poe1');
    expect(lsOnlyStore.getState().build.game).toBe('poe1');
    const snapsAfterSwitch = await listDraftSnapshots();
    expect(
      snapsAfterSwitch.some(
        (s) => s.buildName === 'Replacement Build B' && s.level === 92 && s.reason === 'before-replace',
      ),
    ).toBe(true);

    // Part B: BOTH localStorage and IDB fail -> replaceBuild, restoreDraftFromSnapshot, and switchGame MUST ABORT and preserve current build + undo history
    lsOnlyMod.clearPendingAutosaveForTest();
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    await registerSyntheticPoe2Tree('1_0');
    const failAllMod = await loadStore();
    trackStoreCleanup(failAllMod);
    const { useWebPobStore: failAllStore } = failAllMod;
    await failAllStore.getState().replaceBuild({
      ...createEmptyBuild('poe2'),
      id: 'draft-precious',
      name: 'Precious Unbacked Build',
      level: 80,
    });
    failAllStore.getState().setBuildMeta({ level: 88 });
    expect(failAllStore.getState().past.length).toBe(1);

    const brokenLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', brokenLs);

    // 1. replaceBuild aborts
    await failAllStore.getState().replaceBuild({
      ...createEmptyBuild('poe1'),
      id: 'incoming-overwrite',
      name: 'Incoming Overwrite',
    });
    expect(failAllStore.getState().build.id).toBe('draft-precious');
    expect(failAllStore.getState().build.level).toBe(88);
    expect(failAllStore.getState().past.length).toBe(1);
    expect(failAllStore.getState().autosaveStatus).toBe('error');
    expect(failAllStore.getState().lastManualSaveError).toBeTruthy();

    // 2. restoreDraftFromSnapshot aborts with reason: 'backup-failed'
    const restoreRes = await failAllStore.getState().restoreDraftFromSnapshot({
      ...createEmptyBuild('poe1'),
      id: 'older-snap',
      name: 'Older Snapshot',
    });
    expect(restoreRes).toEqual({
      ok: false,
      backedUpDurable: false,
      aborted: true,
      reason: 'backup-failed',
    });
    expect(failAllStore.getState().build.id).toBe('draft-precious');
    expect(failAllStore.getState().past.length).toBe(1);

    // 3. switchGame aborts asynchronously when IDB also fails
    failAllStore.getState().switchGame('poe1');
    await new Promise((r) => setTimeout(r, 20));
    expect(failAllStore.getState().build.id).toBe('draft-precious');
    expect(failAllStore.getState().build.game).toBe('poe2');
    expect(failAllStore.getState().past.length).toBe(1);

    // 4. restoreDraftFromSnapshot honors guard.isCancelled / expectedMutationSeq with reason: 'stale'
    const cancelledRes = await failAllStore.getState().restoreDraftFromSnapshot(
      { ...createEmptyBuild('poe1'), id: 'cancelled-snap', name: 'Cancelled Snap' },
      { isCancelled: () => true },
    );
    expect(cancelledRes).toEqual({
      ok: false,
      backedUpDurable: false,
      aborted: true,
      reason: 'stale',
    });
  });

  it('keeps cold-start IDB recovery alive when background starter-sample upgrade bumps buildSessionEpoch (Finding #3)', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    const { saveDraftSnapshot, markPreserveDraftAcrossReload } = await import('../storage/draftAutosave');
    const savedBuild = {
      ...createEmptyBuild('poe2'),
      id: 'draft-idb-survives-bg-upgrade',
      name: 'IDB Survives Starter Upgrade',
      level: 94,
    };
    const rec = await saveDraftSnapshot(savedBuild, 'autosave', { locale: 'zh-CN' });
    expect(rec?.durable).toBe(true);

    // Helper: serve real public/data JSON assets so ensureOfficialDataLoaded('poe1')
    // executes the real starter-sample upgrade path (`commitBuild(upgraded, { clearHistory: true, backgroundHydration: true })`)
    const stubOfficialTreeFetch = () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
          try {
            return new Response(
              fs.readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          } catch {
            return new Response('', { status: 404 });
          }
        }),
      );
    };

    // Case 1: Banner mode (no preserveReload) — IDB read delayed while background starter upgrade runs & bumps buildSessionEpoch
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    stubOfficialTreeFetch();

    let releaseIdbRead!: () => void;
    let enteredIdbRead!: () => void;
    const idbReadEntered = new Promise<void>((r) => {
      enteredIdbRead = r;
    });
    const idbReadGate = new Promise<void>((r) => {
      releaseIdbRead = r;
    });

    vi.doMock('../storage/draftAutosave', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
      return {
        ...actual,
        readLatestDurableRecoverySnapshot: async () => {
          enteredIdbRead();
          await idbReadGate;
          return actual.readLatestDurableRecoverySnapshot();
        },
      };
    });

    try {
      const { useWebPobStore: coldStore, checkRecoverableIdbDraft } = await loadStore();
      const recoveryPromise = checkRecoverableIdbDraft();
      await idbReadEntered;

      // Background official data load upgrades starter sample and bumps buildSessionEpoch!
      await coldStore.getState().ensureOfficialDataLoaded('poe1');
      expect(coldStore.getState().buildSessionEpoch).toBeGreaterThan(0);

      releaseIdbRead();
      await recoveryPromise;

      expect(coldStore.getState().recoverableDraft?.build.id).toBe('draft-idb-survives-bg-upgrade');
      expect(coldStore.getState().recoverableDraft?.buildName).toBe('IDB Survives Starter Upgrade');
    } finally {
      vi.doUnmock('../storage/draftAutosave');
    }

    // Case 2: preserveReload mode — background starter upgrade bumps buildSessionEpoch while IDB recovery is in flight -> STILL auto-restores!
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    const throwingLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);
    markPreserveDraftAcrossReload();

    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    stubOfficialTreeFetch();

    let releaseIdbRead2!: () => void;
    let enteredIdbRead2!: () => void;
    const idbReadEntered2 = new Promise<void>((r) => {
      enteredIdbRead2 = r;
    });
    const idbReadGate2 = new Promise<void>((r) => {
      releaseIdbRead2 = r;
    });

    vi.doMock('../storage/draftAutosave', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
      return {
        ...actual,
        readLatestDurableRecoverySnapshot: async () => {
          enteredIdbRead2();
          await idbReadGate2;
          return actual.readLatestDurableRecoverySnapshot();
        },
      };
    });

    try {
      const { useWebPobStore: autoStore, checkRecoverableIdbDraft: checkAuto } = await loadStore();
      const recoveryPromise2 = checkAuto();
      await idbReadEntered2;

      await autoStore.getState().ensureOfficialDataLoaded('poe1');
      expect(autoStore.getState().buildSessionEpoch).toBeGreaterThan(0);

      releaseIdbRead2();
      await recoveryPromise2;

      expect(autoStore.getState().build.id).toBe('draft-idb-survives-bg-upgrade');
      expect(autoStore.getState().build.name).toBe('IDB Survives Starter Upgrade');
      expect(autoStore.getState().autosaveStatus).toBe('fallback-idb');
      expect(autoStore.getState().autosaveIdbConfirmed).toBe(true);
    } finally {
      vi.doUnmock('../storage/draftAutosave');
    }
  });

  it('2-minute periodic timer writes a durable history checkpoint for v2 even when autosave already wrote v2 to latest slot (Finding #12)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));

    try {
      vi.resetModules();
      const fakeIdb = createFakeIndexedDB();
      vi.stubGlobal('indexedDB', fakeIdb);

      const {
        installDraftAutosaveLifecycle,
        PERIODIC_SNAPSHOT_INTERVAL_MS,
        useWebPobStore: store,
      } = await loadStore();
      const { listDraftSnapshots } = await import('../storage/draftAutosave');

      const cleanup = installDraftAutosaveLifecycle();
      try {
        // t = 0s: User edits to v1 -> 2.5s debounce writes BOTH latest AND history checkpoint for v1
        store.getState().setBuildMeta({ name: 'Checkpoint v1' });
        await vi.advanceTimersByTimeAsync(2_700);
        await Promise.resolve();
        await Promise.resolve();

        const snapsAfterV1 = await listDraftSnapshots();
        expect(
          snapsAfterV1.some((s) => s.buildName === 'Checkpoint v1' && s.slotType === 'history' && s.durable),
        ).toBe(true);

        // t = 30s: User edits to v2 -> 2.5s debounce writes durable 'latest' ONLY (within 2-min history throttle)
        await vi.advanceTimersByTimeAsync(27_350);
        store.getState().setBuildMeta({ name: 'Checkpoint v2' });
        await vi.advanceTimersByTimeAsync(2_650);

        const snapsAfterV2 = await listDraftSnapshots();
        expect(
          snapsAfterV2.some((s) => s.buildName === 'Checkpoint v2' && s.slotType === 'latest' && s.durable),
        ).toBe(true);
        expect(
          snapsAfterV2.some((s) => s.buildName === 'Checkpoint v2' && s.slotType === 'history'),
        ).toBe(false);

        // Advance past the 2-minute interval so periodicTimer runs after HISTORY_MIN_INTERVAL_MS from v1 history
        await vi.advanceTimersByTimeAsync(PERIODIC_SNAPSHOT_INTERVAL_MS * 2 + 50);
        cleanup();
        vi.useRealTimers();

        await vi.waitFor(async () => {
          const snapsAfterPeriodic = await listDraftSnapshots();
          const v2History = snapsAfterPeriodic.find(
            (s) => s.buildName === 'Checkpoint v2' && s.slotType === 'history' && s.durable,
          );
          expect(v2History).toBeDefined();
          expect(v2History?.reason).toBe('periodic');
        });
      } finally {
        cleanup();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('protects legacy edited builds that kept a starter sample ID across reload on all destructive actions (R2-H1)', async () => {
    const legacyEditedStarter = {
      ...getSampleBuild('poe2'),
      id: 'sample-poe2-spark',
      name: 'Legacy Edited Spark',
      level: 96,
      config: { ...getSampleBuild('poe2').config, powerCharges: 9 },
    };

    // Part A: IDB unavailable + localStorage working -> replaceBuild writes a before-replace rescue even with past === []
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: legacyEditedStarter, locale: 'zh-CN' }),
    );
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    await registerSyntheticPoe2Tree('1_0');

    const modA = await loadStore();
    trackStoreCleanup(modA);
    const { useWebPobStore: storeA } = modA;
    const { listDraftSnapshots: listA } = await import('../storage/draftAutosave');

    expect(storeA.getState().build.id).toBe('sample-poe2-spark');
    expect(storeA.getState().build.name).toBe('Legacy Edited Spark');
    expect(storeA.getState().past).toHaveLength(0);

    await storeA.getState().replaceBuild({
      ...createEmptyBuild('poe1'),
      id: 'incoming-build-a',
      name: 'Incoming Replacement',
    });
    const snapsA = await listA();
    expect(
      snapsA.some(
        (s) =>
          s.buildName === 'Legacy Edited Spark' &&
          s.level === 96 &&
          s.reason === 'before-replace',
      ),
    ).toBe(true);

    // Part B: BOTH localStorage and IDB failing -> all destructive actions MUST ABORT and preserve legacy edited starter!
    modA.clearPendingAutosaveForTest();
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: legacyEditedStarter, locale: 'zh-CN' }),
    );
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    await registerSyntheticPoe2Tree('1_0');

    const modB = await loadStore();
    trackStoreCleanup(modB);
    const { useWebPobStore: storeB } = modB;
    expect(storeB.getState().build.id).toBe('sample-poe2-spark');
    expect(storeB.getState().build.name).toBe('Legacy Edited Spark');
    expect(storeB.getState().past).toHaveLength(0);

    const throwingLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);

    await storeB.getState().replaceBuild({
      ...createEmptyBuild('poe1'),
      id: 'blocked-replace',
      name: 'Blocked Replace',
    });
    expect(storeB.getState().build.name).toBe('Legacy Edited Spark');
    expect(storeB.getState().build.level).toBe(96);

    storeB.getState().switchGame('poe1');
    await new Promise((r) => setTimeout(r, 20));
    expect(storeB.getState().build.name).toBe('Legacy Edited Spark');
    expect(storeB.getState().build.game).toBe('poe2');

    storeB.getState().loadSampleBuild('poe2');
    await new Promise((r) => setTimeout(r, 20));
    expect(storeB.getState().build.name).toBe('Legacy Edited Spark');
    expect(storeB.getState().build.level).toBe(96);

    storeB.getState().createNewBuild('poe2');
    await new Promise((r) => setTimeout(r, 20));
    expect(storeB.getState().build.name).toBe('Legacy Edited Spark');
    expect(storeB.getState().build.level).toBe(96);
  });

  it('never overwrites a legacy edited PoE 2 0_5 build keeping sample-poe2-spark during ensureOfficialDataLoaded (R2-H3)', async () => {
    const baseSample = getSampleBuild('poe2');
    const legacyEdited05 = {
      ...baseSample,
      id: 'sample-poe2-spark',
      name: 'My Custom 0.5 Spark Build',
      level: 96,
      tree: {
        ...baseSample.tree,
        treeVersion: '0_5',
        // Intentionally includes an unmapped / legacy node ID so `some(id => !tree.nodes[id])` triggers
        allocatedNodeIds: [54447, 999999],
      },
    };

    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: legacyEdited05, locale: 'zh-CN' }),
    );
    vi.resetModules();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
        try {
          return new Response(
            fs.readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        } catch {
          return new Response('', { status: 404 });
        }
      }),
    );

    const mod = await loadStore();
    trackStoreCleanup(mod);
    const { useWebPobStore: store } = mod;

    expect(store.getState().build.id).toBe('sample-poe2-spark');
    expect(store.getState().build.name).toBe('My Custom 0.5 Spark Build');
    expect(store.getState().build.level).toBe(96);

    await store.getState().ensureOfficialDataLoaded('poe2', '0_5');

    const after = store.getState().build;
    expect(after.id).toBe('sample-poe2-spark');
    expect(after.name).toBe('My Custom 0.5 Spark Build');
    expect(after.level).toBe(96);
    expect(after.tree.treeVersion).toBe('0_5');
    expect(after.tree.allocatedNodeIds).toContain(54447);
  });

  it('preserveBuildForExplicitReset saves a reset-surviving LS rescue when IDB fails and returns false when both LS and IDB fail (R2-H2)', async () => {
    // Case 1: LS works + IDB unavailable -> rescue survives removing webpob_state_v1, markExplicitBuildReset(), and reload
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    const { preserveBuildForExplicitReset } = await loadStore();
    const { markExplicitBuildReset, listDraftSnapshots } = await import('../storage/draftAutosave');

    const editedBuild = {
      ...createEmptyBuild('poe2'),
      id: 'draft-pre-reset-1',
      name: 'Pre-Reset Precious Build',
      level: 93,
    };
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: editedBuild, locale: 'zh-CN' }),
    );

    const preserved = await preserveBuildForExplicitReset(editedBuild, 'zh-CN');
    expect(preserved).toBe(true);

    // Simulate explicit reset + reload
    markExplicitBuildReset();
    sharedLocalStorage.removeItem('webpob_state_v1');

    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    const { useWebPobStore: reloadedStore } = await loadStore();
    const { listDraftSnapshots: listAfterReload } = await import('../storage/draftAutosave');

    // Active build resets to default starter sample...
    expect(reloadedStore.getState().build.id).toBe('sample-poe1-arc');
    // ...while the pre-reset build survives in localStorage rescue and is recoverable!
    const recoveredSnaps = await listAfterReload();
    expect(
      recoveredSnaps.some(
        (s) =>
          s.buildName === 'Pre-Reset Precious Build' &&
          s.level === 93 &&
          s.reason === 'before-replace' &&
          s.durable === true,
      ),
    ).toBe(true);

    // Case 2: BOTH LS and IDB fail -> returns false for edited build, true for untouched starter
    const throwingLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    const { preserveBuildForExplicitReset: preserveWhenBroken } = await loadStore();
    expect(await preserveWhenBroken(editedBuild, 'zh-CN')).toBe(false);
    expect(await preserveWhenBroken(getSampleBuild('poe1'), 'zh-CN')).toBe(true);
    expect(await listDraftSnapshots()).toBeDefined();
  });

  it('preserves valid weapon-set passives when shared allocatedNodeIds is empty during ensureOfficialDataLoaded, and backs up before repairing zero-valid builds (R3-H3)', async () => {
    const { getSampleBuild } = await import('@webpob/data');
    const baseSample = getSampleBuild('poe2');
    const stubTreeFetch = () =>
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const file = new URL(String(input), 'https://example.test').pathname.replace(/^\/data\//, '');
          try {
            return new Response(
              fs.readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          } catch {
            return new Response('', { status: 404 });
          }
        }),
      );

    // Case 1: allocatedNodeIds=[], valid weaponSet1NodeIds=[54447, 44871] -> MUST keep weaponSet1NodeIds intact!
    const wsOnlyBuild = {
      ...baseSample,
      id: 'sample-poe2-spark',
      tree: {
        ...baseSample.tree,
        treeVersion: '0_5',
        allocatedNodeIds: [],
        weaponSet1NodeIds: [54447, 44871],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
      },
    };
    sharedLocalStorage.setItem('webpob_state_v1', JSON.stringify({ build: wsOnlyBuild, locale: 'zh-CN' }));
    vi.resetModules();
    stubTreeFetch();

    const mod1 = await loadStore();
    trackStoreCleanup(mod1);
    await mod1.useWebPobStore.getState().ensureOfficialDataLoaded('poe2', '0_5');
    expect(mod1.useWebPobStore.getState().build.tree.weaponSet1NodeIds).toEqual([54447, 44871]);

    // Case 2: Zero valid nodes in shared AND all weapon sets -> MUST back up before destructive repair!
    const allInvalidBuild = {
      ...baseSample,
      id: 'draft-all-invalid-05',
      name: 'Invalid Nodes Build',
      tree: {
        ...baseSample.tree,
        treeVersion: '0_5',
        allocatedNodeIds: [999991],
        weaponSet1NodeIds: [999992],
        weaponSet2NodeIds: [],
        weaponSet3NodeIds: [],
      },
    };
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    sharedLocalStorage.setItem('webpob_state_v1', JSON.stringify({ build: allInvalidBuild, locale: 'zh-CN' }));
    vi.resetModules();
    stubTreeFetch();

    const mod2 = await loadStore();
    trackStoreCleanup(mod2);
    const { listDraftSnapshots: listAfterRepair } = await import('../storage/draftAutosave');
    await mod2.useWebPobStore.getState().ensureOfficialDataLoaded('poe2', '0_5');
    const snaps = await listAfterRepair();
    expect(snaps.some((s) => s.buildName === 'Invalid Nodes Build' && s.reason === 'before-replace' && s.durable)).toBe(true);
  });

  it('aborts replaceBuild when caller isCancelled becomes true while awaiting IDB before-replace backup (R3-M2)', async () => {
    vi.resetModules();
    const throwingLs: Storage = {
      ...createMemoryStorage(),
      getItem: () => null,
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);

    let enteredIdb!: () => void;
    let releaseIdb!: () => void;
    const idbEntered = new Promise<void>((r) => {
      enteredIdb = r;
    });
    const idbGate = new Promise<void>((r) => {
      releaseIdb = r;
    });

    vi.doMock('../storage/draftAutosave', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
      return {
        ...actual,
        saveDraftSnapshot: async (
          build: import('@webpob/core').Build,
          reason: import('../storage/draftAutosave').DraftSnapshotReason,
        ) => {
          if (reason === 'before-replace') {
            enteredIdb();
            await idbGate;
          }
          return {
            id: `durable_${Date.now()}`,
            savedAt: Date.now(),
            reason,
            slotType: 'history' as const,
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

    try {
      const mod = await loadStore();
      trackStoreCleanup(mod);
      const { useWebPobStore: store } = mod;

      // Edit current build A so before-replace backup is required and awaits IDB (LS throws)
      store.getState().setBuildMeta({ name: 'Active Build A' });
      const expectedMutationSeq = store.getState().getBuildMutationSeq();
      const expectedSessionEpoch = store.getState().buildSessionEpoch;

      let modalOpen = true;
      const buildB = { ...createEmptyBuild('poe1'), id: 'saved-build-b', name: 'Saved Build B' };
      const pendingLoad = store.getState().replaceBuild(buildB, {
        expectedMutationSeq,
        expectedSessionEpoch,
        isCancelled: () => !modalOpen,
      });

      await idbEntered;
      // User closes/unmounts modal while IDB backup is still pending!
      modalOpen = false;
      releaseIdb();
      await pendingLoad;

      // Build A MUST remain active (load B was cleanly cancelled!)
      expect(store.getState().build.name).toBe('Active Build A');
      expect(store.getState().build.id).not.toBe('saved-build-b');
    } finally {
      vi.doUnmock('../storage/draftAutosave');
    }
  });

  it('ensureOfficialDataLoaded({ forUrlImport: true }) never bumps buildMutationSeq or mutates outgoing custom build during URL import preload', async () => {
    const customPoe2 = {
      ...createEmptyBuild('poe2'),
      id: 'existing-custom-poe2',
      name: 'Existing Custom PoE 2 Build',
      tree: {
        ...createEmptyBuild('poe2').tree,
        treeVersion: '1_0',
        allocatedNodeIds: [50459],
      },
    };
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: customPoe2, locale: 'zh-CN' }),
    );
    sharedLocalStorage.setItem('webpob_poe2_tree_epoch', '1_0');

    vi.resetModules();
    vi.doMock('@webpob/data', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@webpob/data')>();
      return {
        ...actual,
        hasOfficialTreeLoaded: () => false,
        loadDataManifest: async () => ({ hashes: {}, games: {} }),
        loadOfficialClasses: async () => [],
        loadOfficialTree: async () => ({
          version: '1_0',
          classStartNodeIds: { Shadow: 50459 },
          nodes: { 50459: { id: 50459, name: 'Shadow Start', out: [] } },
        }),
      };
    });

    try {
      const mod = await loadStore();
      trackStoreCleanup(mod);
      const { useWebPobStore: store } = mod;

      expect(store.getState().build.id).toBe('existing-custom-poe2');
      const seqBefore = store.getState().getBuildMutationSeq();
      const epochBefore = store.getState().buildSessionEpoch;

      // URL import preload for the same game/version MUST NOT commit the outgoing custom build
      // or bump buildMutationSeq (otherwise App.tsx abortIfStale() would falsely cancel ?import=).
      await store.getState().ensureOfficialDataLoaded('poe2', 'latest', { forUrlImport: true });

      expect(store.getState().getBuildMutationSeq()).toBe(seqBefore);
      expect(store.getState().buildSessionEpoch).toBe(epochBefore);
      expect(store.getState().build.id).toBe('existing-custom-poe2');

      // Subsequent replaceBuild from URL importer with expectedMutationSeq MUST succeed.
      const imported = {
        ...createEmptyBuild('poe2'),
        id: 'url-imported-build',
        name: 'Imported From Share Link',
      };
      const replaced = await store.getState().replaceBuild(imported, {
        expectedMutationSeq: seqBefore,
        expectedSessionEpoch: epochBefore,
      });
      expect(replaced).toBe(true);
      expect(store.getState().build.id).toBe('url-imported-build');
    } finally {
      vi.doUnmock('@webpob/data');
    }
  });
});
