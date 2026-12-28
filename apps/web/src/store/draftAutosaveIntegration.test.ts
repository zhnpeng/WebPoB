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
    vi.useRealTimers();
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
    vi.doMock('../workers/calcWorkerClient', () => ({
      calculateBuildInWorker: workerMocks.calculate,
      pickBestSkillInWorker: workerMocks.pickBest,
      warmCalcWorker: workerMocks.warm,
    }));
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
      idbDurable: false,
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
    const baseEmptyPoe2 = createEmptyBuild('poe2');
    const savedBuild = {
      ...baseEmptyPoe2,
      id: 'draft-idb-survives-bg-upgrade',
      name: 'IDB Survives Starter Upgrade',
      level: 94,
      tree: {
        ...baseEmptyPoe2.tree,
        allocatedNodeIds: [54447],
      },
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

      // Background official data load upgrades starter sample WITHOUT bumping buildSessionEpoch or buildMutationSeq (P1-8)!
      await coldStore.getState().ensureOfficialDataLoaded('poe1');
      expect(coldStore.getState().buildSessionEpoch).toBe(0);
      expect(coldStore.getState().getBuildMutationSeq()).toBe(0);
      expect(coldStore.getState().build.tree.allocatedNodeIds).toContain(54447);

      releaseIdbRead();
      await recoveryPromise;

      expect(coldStore.getState().recoverableDraft?.build.id).toBe('draft-idb-survives-bg-upgrade');
      expect(coldStore.getState().recoverableDraft?.buildName).toBe('IDB Survives Starter Upgrade');
    } finally {
      vi.doUnmock('../storage/draftAutosave');
    }

    // Case 2: preserveReload mode — background starter upgrade runs while IDB recovery is in flight -> STILL auto-restores!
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
      expect(autoStore.getState().buildSessionEpoch).toBe(0);
      expect(autoStore.getState().getBuildMutationSeq()).toBe(0);
      expect(autoStore.getState().build.tree.allocatedNodeIds).toContain(54447);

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

  it('P0-2: invalidates stale localStorage on QuotaExceededError, prefers newer same-build tier, and recovers newer IDB snapshot when hydrated from fallback/stale tier', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    // Part A: V1 persisted in LS+SS -> LS hits quota on V2 -> LS stale V1 is invalidated to sentinel
    // so a fresh tab (empty SS) NEVER silently shadows V2 with old V1 and recovers V2 from IDB!
    let rejectLargeLsWrites = false;
    const rawLsMap = new Map<string, string>();
    const quotaCappedLs: Storage = {
      get length() {
        return rawLsMap.size;
      },
      clear: () => rawLsMap.clear(),
      getItem: (k: string) => rawLsMap.get(k) ?? null,
      key: (i: number) => [...rawLsMap.keys()][i] ?? null,
      removeItem: (k: string) => {
        rawLsMap.delete(k);
      },
      setItem: (k: string, v: string) => {
        if (rejectLargeLsWrites && k === 'webpob_state_v1' && v.length > 100) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        rawLsMap.set(k, String(v));
      },
    };
    vi.stubGlobal('localStorage', quotaCappedLs);

    const { useWebPobStore: storeA } = await loadStore();
    await storeA.getState().replaceBuild({
      ...createEmptyBuild('poe2'),
      id: 'split-brain-build',
      name: 'Build V1',
      level: 80,
    });
    expect(JSON.parse(rawLsMap.get('webpob_state_v1')!).build.name).toBe('Build V1');
    expect(JSON.parse(rawLsMap.get('webpob_state_v1')!).savedAt).toBeTypeOf('number');

    // Now localStorage quota triggers on V2 while SS and IDB succeed
    rejectLargeLsWrites = true;
    storeA.getState().setBuildMeta({ name: 'Build V2 After LS Quota', level: 92 });
    await new Promise((r) => setTimeout(r, 30));

    // Stale V1 in localStorage was invalidated and replaced with compact __stale sentinel!
    const lsRawAfterQuota = JSON.parse(rawLsMap.get('webpob_state_v1')!) as {
      __stale?: boolean;
      savedAt?: number;
      build?: unknown;
    };
    expect(lsRawAfterQuota.__stale).toBe(true);
    expect(lsRawAfterQuota.build).toBeUndefined();
    expect(lsRawAfterQuota.savedAt).toBeTypeOf('number');

    // Fresh tab (empty sessionStorage): MUST NOT load stale V1; surfaces V2 from IDB!
    tabSessionStorage.clear();
    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    vi.stubGlobal('localStorage', quotaCappedLs);
    const { useWebPobStore: freshTabStore, checkRecoverableIdbDraft: checkFreshTab } = await loadStore();
    await checkFreshTab();
    expect(freshTabStore.getState().build.name).not.toBe('Build V1');
    expect(freshTabStore.getState().recoverableDraft?.buildName).toBe('Build V2 After LS Quota');

    // Part B: Same build ID in both SS (older savedAt=1000) and LS (newer savedAt=2000) -> LS V2 wins
    const buildV1 = { ...createEmptyBuild('poe1'), id: 'same-build-id', name: 'Older SS V1', level: 70 };
    const buildV2 = { ...createEmptyBuild('poe1'), id: 'same-build-id', name: 'Newer LS V2', level: 85 };
    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: buildV2, locale: 'zh-CN', savedAt: 2000 }),
    );
    tabSessionStorage.setItem(
      'webpob_tab_draft_v1',
      JSON.stringify({ build: buildV1, locale: 'zh-CN', savedAt: 1000 }),
    );
    vi.resetModules();
    vi.stubGlobal('localStorage', sharedLocalStorage);
    vi.stubGlobal('sessionStorage', tabSessionStorage);
    const { useWebPobStore: newerLsStore } = await loadStore();
    expect(newerLsStore.getState().build.name).toBe('Newer LS V2');
    expect(newerLsStore.getState().build.level).toBe(85);

    // Part C: Non-default hydration from older SS V1 (savedAt=1000) with LS __stale sentinel (savedAt=3000)
    // and newer durable IDB V2 (savedAt=3000) -> checkRecoverableIdbDraft surfaces V2 banner!
    const fakeIdbC = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdbC);
    const { saveDraftSnapshot: saveIdbC } = await import('../storage/draftAutosave');
    const idbNewerV2 = { ...createEmptyBuild('poe2'), id: 'fallback-split-1', name: 'IDB Newer V2', level: 95 };
    await saveIdbC(idbNewerV2, 'autosave', { locale: 'zh-CN', now: 3000 });

    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    sharedLocalStorage.setItem('webpob_state_v1', JSON.stringify({ __stale: true, savedAt: 3000 }));
    tabSessionStorage.setItem(
      'webpob_tab_draft_v1',
      JSON.stringify({
        build: { ...idbNewerV2, name: 'Stale SS V1', level: 80 },
        locale: 'zh-CN',
        savedAt: 1000,
      }),
    );
    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdbC);
    vi.stubGlobal('localStorage', sharedLocalStorage);
    vi.stubGlobal('sessionStorage', tabSessionStorage);
    const { useWebPobStore: splitStore, checkRecoverableIdbDraft: checkSplit } = await loadStore();
    expect(splitStore.getState().build.name).toBe('Stale SS V1');
    expect(splitStore.getState().autosaveStatus).toBe('fallback-idb');
    await checkSplit();
    expect(splitStore.getState().recoverableDraft?.buildName).toBe('IDB Newer V2');
    expect(splitStore.getState().recoverableDraft?.level).toBe(95);
  });

  it('P1-7: ignores corrupt localStorage build cleanly on startup and never lets corrupt build brick preserveBuildForExplicitReset', async () => {
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: { game: 'poe2', tree: null }, locale: 'zh-CN' }),
    );
    vi.resetModules();
    const { useWebPobStore: store, preserveBuildForExplicitReset } = await loadStore();
    // Startup falls back cleanly to default starter instead of crashing
    expect(store.getState().build.id).toBe('sample-poe1-arc');

    // Even when BOTH localStorage and IndexedDB fail, corrupt build returns true so explicit reset is never bricked
    const throwingLs: Storage = {
      ...createMemoryStorage(),
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);
    vi.stubGlobal('indexedDB', undefined);
    const corruptBuild = { game: 'poe2', tree: null } as unknown as import('@webpob/core').Build;
    expect(await preserveBuildForExplicitReset(corruptBuild, 'zh-CN')).toBe(true);
  });

  it('P1-8 & P2-3: untouched starter hydration skips passive hide/unload writes and beforeunload keeps pending autosave debounce alive', async () => {
    vi.useFakeTimers();
    try {
      const winListeners = new Map<string, Set<EventListener>>();
      const docListeners = new Map<string, Set<EventListener>>();
      let visibilityState: DocumentVisibilityState = 'visible';
      vi.stubGlobal('window', {
        addEventListener: (type: string, fn: EventListener) => {
          if (!winListeners.has(type)) winListeners.set(type, new Set());
          winListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: EventListener) => {
          winListeners.get(type)?.delete(fn);
        },
        location: { search: '', hash: '', origin: 'http://localhost:4173', href: 'http://localhost:4173/' },
      });
      vi.stubGlobal('document', {
        documentElement: { lang: 'zh-CN' },
        readyState: 'complete',
        get visibilityState() {
          return visibilityState;
        },
        addEventListener: (type: string, fn: EventListener) => {
          if (!docListeners.has(type)) docListeners.set(type, new Set());
          docListeners.get(type)!.add(fn);
        },
        removeEventListener: (type: string, fn: EventListener) => {
          docListeners.get(type)?.delete(fn);
        },
      });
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

      const savedCalls: Array<{ reason: string; name: string }> = [];
      let failHideSaveOnce = false;
      vi.doMock('../storage/draftAutosave', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
        return {
          ...actual,
          saveDraftSnapshot: async (
            build: import('@webpob/core').Build,
            reason: import('../storage/draftAutosave').DraftSnapshotReason,
          ) => {
            savedCalls.push({ reason, name: build.name });
            if (failHideSaveOnce && reason === 'before-reload') {
              failHideSaveOnce = false;
              return null;
            }
            return {
              id: `snap_${savedCalls.length}`,
              savedAt: Date.now(),
              reason,
              slotType: 'latest' as const,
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

      const { installDraftAutosaveLifecycle, useWebPobStore: store } = await loadStore();
      const cleanup = installDraftAutosaveLifecycle();
      try {
        // Background starter hydration must NOT bump buildMutationSeq/buildSessionEpoch or write storage on hide
        await store.getState().ensureOfficialDataLoaded('poe1');
        expect(store.getState().buildSessionEpoch).toBe(0);
        expect(store.getState().getBuildMutationSeq()).toBe(0);

        visibilityState = 'hidden';
        for (const fn of docListeners.get('visibilitychange') ?? []) fn(new Event('visibilitychange'));
        for (const fn of winListeners.get('pagehide') ?? []) fn(new Event('pagehide'));
        await Promise.resolve();
        expect(sharedLocalStorage.getItem('webpob_state_v1')).toBeNull();
        expect(tabSessionStorage.getItem('webpob_tab_draft_v1')).toBeNull();
        expect(savedCalls).toHaveLength(0);

        // User edits -> schedules 2.5s debounce -> beforeunload (syncOnly) MUST NOT cancel debounce!
        store.getState().setBuildMeta({ name: 'Edited Pending Debounce' });
        for (const fn of winListeners.get('beforeunload') ?? []) fn(new Event('beforeunload'));
        await vi.advanceTimersByTimeAsync(2_600);
        expect(savedCalls).toEqual([{ reason: 'autosave', name: 'Edited Pending Debounce' }]);

        // Failed passive hide save MUST reset lastPassiveIdbTriggeredBuildRef so next pagehide retries!
        store.getState().setBuildMeta({ name: 'Retry On Hide' });
        failHideSaveOnce = true;
        visibilityState = 'hidden';
        for (const fn of docListeners.get('visibilitychange') ?? []) fn(new Event('visibilitychange'));
        await Promise.resolve();
        await Promise.resolve();
        expect(savedCalls.filter((c) => c.name === 'Retry On Hide')).toHaveLength(1);

        // Second hide/pagehide retries because first returned null (non-durable)
        for (const fn of winListeners.get('pagehide') ?? []) fn(new Event('pagehide'));
        await Promise.resolve();
        await Promise.resolve();
        expect(savedCalls.filter((c) => c.name === 'Retry On Hide')).toHaveLength(2);

        // Teardown clears any pending autosave debounce timer
        store.getState().setBuildMeta({ name: 'Cancelled By Teardown' });
      } finally {
        cleanup();
      }
      await vi.advanceTimersByTimeAsync(3_000);
      expect(savedCalls.some((c) => c.name === 'Cancelled By Teardown')).toBe(false);
    } finally {
      vi.doUnmock('../storage/draftAutosave');
      vi.useRealTimers();
    }
  });

  it('P1-10 & P2-4: flushDraftNow reports idbDurable honestly, manual save errors are localized, failed save rolls back ID promotion & reschedules autosave, IDB save lifts error status, and asNewCopy passes skipLatestSlot', async () => {
    // 1. flushDraftNow idbDurable is false when LS succeeds but IDB is unavailable
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    const { useWebPobStore: lsOnlyStore } = await loadStore();
    lsOnlyStore.getState().setBuildMeta({ name: 'LS Only Manual Flush' });
    const lsFlush = await lsOnlyStore.getState().flushDraftNow('manual');
    expect(lsFlush).toEqual({
      ok: true,
      durable: true,
      idbDurable: false,
      storage: 'localStorage',
    });

    // 2. Failed saveCurrentBuildToLibrary localizes error (no raw English in zh-CN/zh-TW), rolls back
    //    ephemeral ID promotion when unedited mid-save, and reschedules debounced autosave
    vi.resetModules();
    const throwingLs: Storage = {
      ...createMemoryStorage(),
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingLs);
    vi.stubGlobal('indexedDB', undefined);
    const { useWebPobStore: failLocStore } = await loadStore();
    failLocStore.getState().setLocale('zh-TW');
    failLocStore.getState().setBuildMeta({ name: 'Save Fail Localized' });
    const promotedDraftId = failLocStore.getState().build.id;
    expect(promotedDraftId).toMatch(/^draft-/);

    const failRes = await failLocStore.getState().saveCurrentBuildToLibrary();
    expect(failRes.ok).toBe(false);
    // Ephemeral draft-* ID rolled back cleanly (not left as phantom saved_*)
    expect(failLocStore.getState().build.id).toBe(promotedDraftId);
    // Error message is localized Traditional Chinese with no raw English storage error leak
    const errMsg = failLocStore.getState().lastManualSaveError ?? '';
    expect(errMsg).toContain('儲存失敗');
    expect(errMsg).not.toContain('IndexedDB unavailable');
    expect(errMsg).not.toContain('Unable to write');

    // 2b. Superseded library save error localizes in zh-CN AND reschedules cleared autosave debounce
    vi.useFakeTimers();
    try {
      vi.resetModules();
      vi.stubGlobal('localStorage', sharedLocalStorage);
      vi.stubGlobal('sessionStorage', tabSessionStorage);
      vi.stubGlobal('indexedDB', undefined);
      sharedLocalStorage.clear();
      tabSessionStorage.clear();

      const rescheduledAutosaves: string[] = [];
      vi.doMock('../storage/buildLibrary', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../storage/buildLibrary')>();
        return {
          ...actual,
          saveBuildRecord: async () => ({
            ok: false,
            storage: 'none' as const,
            error: 'Superseded by newer saved record',
          }),
        };
      });
      vi.doMock('../storage/draftAutosave', async (importOriginal) => {
        const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
        return {
          ...actual,
          saveDraftSnapshot: async (
            build: import('@webpob/core').Build,
            reason: import('../storage/draftAutosave').DraftSnapshotReason,
          ) => {
            rescheduledAutosaves.push(`${reason}:${build.name}`);
            return {
              id: `resched_${rescheduledAutosaves.length}`,
              savedAt: Date.now(),
              reason,
              slotType: 'latest' as const,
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

      const { useWebPobStore: supStore } = await loadStore();
      supStore.getState().setLocale('zh-CN');
      supStore.getState().setBuildMeta({ name: 'Superseded Retry Build' });
      const origDraftId = supStore.getState().build.id;
      const supRes = await supStore.getState().saveCurrentBuildToLibrary();
      expect(supRes.ok).toBe(false);
      expect(supStore.getState().build.id).toBe(origDraftId);
      const zhCnErr = supStore.getState().lastManualSaveError ?? '';
      expect(zhCnErr).toContain('保存已取消');
      expect(zhCnErr).not.toContain('Superseded');

      // Pending autosave debounce was rescheduled after the failed library save
      await vi.advanceTimersByTimeAsync(2_600);
      expect(rescheduledAutosaves).toContain('autosave:Superseded Retry Build');
    } finally {
      vi.doUnmock('../storage/buildLibrary');
      vi.doUnmock('../storage/draftAutosave');
      vi.useRealTimers();
    }

    // 3. Successful IDB library save when LS+SS throw QuotaExceededError lifts autosaveStatus to fallback-idb
    //    AND asNewCopy passes skipLatestSlot: true so active build's latest_recovery slot is untouched
    vi.resetModules();
    const fakeIdb = createFakeIndexedDB();
    const throwingStorage: Storage = {
      ...createMemoryStorage(),
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingStorage);
    vi.stubGlobal('sessionStorage', throwingStorage);
    vi.stubGlobal('indexedDB', fakeIdb);

    const capturedSaveOpts: Array<{ buildId: string; skipLatestSlot?: boolean }> = [];
    vi.doMock('../storage/draftAutosave', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../storage/draftAutosave')>();
      return {
        ...actual,
        saveDraftSnapshot: async (
          build: import('@webpob/core').Build,
          reason: import('../storage/draftAutosave').DraftSnapshotReason,
          opts?: import('../storage/draftAutosave').SaveDraftSnapshotOptions,
        ) => {
          capturedSaveOpts.push({ buildId: build.id, skipLatestSlot: opts?.skipLatestSlot });
          return actual.saveDraftSnapshot(build, reason, opts);
        },
      };
    });

    try {
      const { useWebPobStore: idbStore } = await loadStore();
      const { listDraftSnapshots } = await import('../storage/draftAutosave');
      idbStore.getState().setBuildMeta({ name: 'IDB Rescued Manual Save' });
      const manualRes = await idbStore.getState().saveCurrentBuildToLibrary();
      expect(manualRes.ok).toBe(true);
      expect(manualRes.storage).toBe('idb');
      expect(idbStore.getState().autosaveStatus).toBe('fallback-idb');
      expect(idbStore.getState().autosaveIdbConfirmed).toBe(true);

      const idbFlush = await idbStore.getState().flushDraftNow('manual');
      expect(idbFlush.idbDurable).toBe(true);
      expect(idbFlush.storage).toBe('idb');

      // Save as copy MUST pass skipLatestSlot: true and NOT overwrite active latest_recovery slot!
      const activeId = idbStore.getState().build.id;
      const copyRes = await idbStore.getState().saveCurrentBuildToLibrary({ asNewCopy: true });
      expect(copyRes.ok).toBe(true);
      const copyCall = capturedSaveOpts.find((c) => c.buildId === copyRes.record.id);
      expect(copyCall?.skipLatestSlot).toBe(true);

      const latestSlot = await new Promise<import('../storage/draftAutosave').DraftSnapshotRecord | undefined>(
        (resolve) => {
          const openReq = fakeIdb.open('webpob_drafts_v1', 1);
          openReq.onsuccess = () => {
            const db = openReq.result;
            const getReq = db
              .transaction('snapshots', 'readonly')
              .objectStore('snapshots')
              .get(`latest_recovery_${idbStore.getState().build.game}`);
            getReq.onsuccess = () =>
              resolve(getReq.result as import('../storage/draftAutosave').DraftSnapshotRecord | undefined);
          };
        },
      );
      expect(latestSlot?.build.id).toBe(activeId);
      const allSnapshots = await listDraftSnapshots();
      expect(allSnapshots.some((s) => s.build.id === copyRes.record.id && s.slotType === 'history')).toBe(true);
    } finally {
      vi.doUnmock('../storage/draftAutosave');
    }
  });

  it('P2-1 & P2-6: invalidates store durable fingerprint caches after clearDraftSnapshots and guards cold-start auto-restore against mid-restore edits', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    // Part A: P2-1 clear/delete revision invalidates cached fingerprints so syncFlushBuildForReload re-writes snapshot
    const {
      installDraftAutosaveLifecycle,
      syncFlushBuildForReload,
      useWebPobStore: storeA,
    } = await loadStore();
    const { clearDraftSnapshots, listDraftSnapshots } = await import('../storage/draftAutosave');
    const cleanup = installDraftAutosaveLifecycle();
    try {
      storeA.getState().setBuildMeta({ name: 'Before Clear Build' });
      await storeA.getState().flushDraftNow('manual');
      expect((await listDraftSnapshots()).length).toBeGreaterThanOrEqual(1);

      // User clears all snapshots in BuildLibraryModal
      await clearDraftSnapshots();
      expect(await listDraftSnapshots()).toHaveLength(0);

      // Without editing the build again, syncFlushBuildForReload MUST NOT skip via stale fingerprint cache!
      const ok = await syncFlushBuildForReload();
      expect(ok).toBe(true);
      const afterClearFlush = await listDraftSnapshots();
      expect(afterClearFlush.some((s) => s.buildName === 'Before Clear Build' && s.durable)).toBe(true);
    } finally {
      cleanup();
    }

    // Part B: P2-6 checkRecoverableIdbDraft auto-restore does not overwrite mid-restore user edit's status
    const fakeIdbB = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdbB);
    const { saveDraftSnapshot, markPreserveDraftAcrossReload } = await import('../storage/draftAutosave');
    const recoveredBuild = {
      ...createEmptyBuild('poe1'),
      id: 'cold-auto-1',
      name: 'Recovered Build',
      level: 91,
    };
    await saveDraftSnapshot(recoveredBuild, 'autosave', { locale: 'zh-CN' });

    sharedLocalStorage.clear();
    tabSessionStorage.clear();
    markPreserveDraftAcrossReload();

    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdbB);
    let resolveCalc!: (out: import('@webpob/core').CalcOutput) => void;
    let enteredCalc!: () => void;
    const calcEntered = new Promise<void>((r) => { enteredCalc = r; });
    const calcDeferred = new Promise<import('@webpob/core').CalcOutput>((r) => { resolveCalc = r; });
    workerMocks.calculate.mockImplementation((build: import('@webpob/core').Build) => {
      if (build.id === 'cold-auto-1' && build.name === 'Recovered Build') {
        enteredCalc();
        return calcDeferred;
      }
      return Promise.resolve(createEmptyCalcOutput(build));
    });

    const { useWebPobStore: storeB, checkRecoverableIdbDraft } = await loadStore();
    const checkPromise = checkRecoverableIdbDraft();
    await calcEntered;
    // User edits the build right while replaceBuild is still awaiting calcPromise!
    storeB.getState().setBuildMeta({ name: 'User Edited Mid Restore' });
    resolveCalc(createEmptyCalcOutput(storeB.getState().build));
    await checkPromise;

    expect(storeB.getState().build.name).toBe('User Edited Mid Restore');
    // autosaveIdbConfirmed must NOT be falsely flipped to true for the unbacked newer edit
    expect(storeB.getState().autosaveIdbConfirmed).toBe(false);
  });

  it('prevents background tree hydration, visibilitychange, and periodic timers from overwriting a newer recoverable IDB V2 snapshot with stale fallback V1 (Review H1)', async () => {
    vi.useFakeTimers();
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    const buildV1 = {
      ...createEmptyBuild('poe2'),
      id: 'same-build-h1',
      name: 'Stale Fallback V1',
      tree: {
        ...createEmptyBuild('poe2').tree,
        treeVersion: '1_0',
        allocatedNodeIds: [54447],
      },
    };
    const buildV2 = {
      ...buildV1,
      name: 'Newer IDB V2',
      level: 97,
    };

    // Seed IndexedDB latest_recovery_poe2 with V2 (at t = 3000) while localStorage holds a stale
    // sentinel and sessionStorage holds older fallback V1 (at t = 1000).
    const { saveDraftSnapshot, readLatestDurableRecoverySnapshot, TAB_DRAFT_STORAGE_KEY } =
      await import('../storage/draftAutosave');
    const savedV2 = await saveDraftSnapshot(buildV2, 'autosave', { locale: 'zh-CN', now: 3_000 });
    expect(savedV2?.durable).toBe(true);

    sharedLocalStorage.setItem('webpob_state_v1', JSON.stringify({ __stale: true, savedAt: 3_000 }));
    sharedLocalStorage.setItem('webpob_poe2_tree_epoch', '1_0');
    tabSessionStorage.setItem(
      TAB_DRAFT_STORAGE_KEY,
      JSON.stringify({ build: buildV1, locale: 'zh-CN', savedAt: 1_000, storageFallback: true }),
    );

    const docListeners = new Map<string, Set<() => void>>();
    let visibilityState: 'visible' | 'hidden' = 'visible';
    vi.stubGlobal('document', {
      documentElement: { lang: 'zh-CN' },
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (type: string, cb: () => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(cb);
      },
      removeEventListener: (type: string, cb: () => void) => {
        docListeners.get(type)?.delete(cb);
      },
    });
    vi.stubGlobal('window', {
      localStorage: sharedLocalStorage,
      sessionStorage: tabSessionStorage,
      location: { search: '', hash: '', href: 'https://example.test/' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    vi.doMock('@webpob/data', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@webpob/data')>();
      return {
        ...actual,
        hasOfficialTreeLoaded: () => false,
        loadDataManifest: async () => ({ hashes: {}, games: { poe2: { latestTreeVersion: '1_0' } } }),
        loadOfficialClasses: async () => [],
        loadOfficialTree: async () => ({
          version: '1_0',
          isOfficialFull: true,
          classStartNodeIds: { Sorceress: 54447 },
          nodes: { 54447: { id: 54447, name: 'Start', out: [] } },
        }),
      };
    });

    try {
      const {
        useWebPobStore: store,
        installDraftAutosaveLifecycle,
        checkRecoverableIdbDraft,
        PERIODIC_SNAPSHOT_INTERVAL_MS,
      } = await loadStore();
      const cleanup = installDraftAutosaveLifecycle();
      try {
        expect(store.getState().build.name).toBe('Stale Fallback V1');
        await checkRecoverableIdbDraft();
        expect(store.getState().recoverableDraft?.build.name).toBe('Newer IDB V2');

        // 1. Background official tree load commits the hydrated V1 without user interaction.
        await store.getState().ensureOfficialDataLoaded('poe2', '1_0');

        // 2. User switches tabs (visibilitychange -> hidden) and leaves tab open past debounce + periodic interval.
        visibilityState = 'hidden';
        for (const cb of docListeners.get('visibilitychange') ?? []) cb();
        await vi.advanceTimersByTimeAsync(PERIODIC_SNAPSHOT_INTERVAL_MS + 5_000);
        await Promise.resolve();

        // IndexedDB latest_recovery_poe2 MUST still hold V2 (never overwritten by stale V1)
        const latestAfter = await readLatestDurableRecoverySnapshot('poe2');
        expect(latestAfter?.build.name).toBe('Newer IDB V2');
        expect(latestAfter?.build.level).toBe(97);
        // Recovery banner remains available for 1-click restore
        expect(store.getState().recoverableDraft?.build.name).toBe('Newer IDB V2');
        // Stale sentinel in localStorage was not overwritten by passive V1 flush
        expect(JSON.parse(sharedLocalStorage.getItem('webpob_state_v1') || '{}')).toMatchObject({
          __stale: true,
        });
      } finally {
        cleanup();
      }
    } finally {
      vi.doUnmock('@webpob/data');
      vi.useRealTimers();
    }
  });

  it('reconciles a legacy boss-preset tab draft in place without overwriting a newer different-ID shared draft in localStorage (R9-P1-1A)', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    const buildA = {
      ...createEmptyBuild('poe1'),
      id: 'buildA',
      name: 'Older A',
      level: 100,
    };
    buildA.config = {
      ...buildA.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: {
        bossSkillPreset: 'uber_maven_memory_game',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyFireDamage: 34000,
        enemyColdDamage: 34000,
        enemyLightningDamage: 34000,
        enemyFirePen: 15,
        enemyColdPen: 15,
        enemyLightningPen: 15,
      },
    };
    const buildB = {
      ...createEmptyBuild('poe1'),
      id: 'buildB',
      name: 'Newer B',
      level: 97,
      notes: 'Newer edits',
    };

    const { TAB_DRAFT_STORAGE_KEY } = await import('../storage/draftAutosave');
    tabSessionStorage.setItem(
      TAB_DRAFT_STORAGE_KEY,
      JSON.stringify({ build: buildA, locale: 'en', savedAt: 1_000, storageFallback: false }),
    );
    sharedLocalStorage.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: buildB, locale: 'en', savedAt: 3_000 }),
    );

    const { useWebPobStore: storeTab1 } = await loadStore();
    expect(storeTab1.getState().build.id).toBe('buildA');
    expect(storeTab1.getState().build.name).toBe('Older A');
    expect(storeTab1.getState().build.config.rawInputs).not.toHaveProperty('enemyFirePen');
    expect(storeTab1.getState().build.config.rawInputs).not.toHaveProperty('enemyColdPen');
    expect(storeTab1.getState().build.config.rawInputs).not.toHaveProperty('enemyLightningPen');

    // Before any user interaction, shared localStorage MUST retain Newer B at savedAt = 3000
    const sharedAfter = JSON.parse(sharedLocalStorage.getItem('webpob_state_v1')!);
    expect(sharedAfter.savedAt).toBe(3_000);
    expect(sharedAfter.build.id).toBe('buildB');
    expect(sharedAfter.build.name).toBe('Newer B');
    expect(sharedAfter.build.level).toBe(97);
    expect(sharedAfter.build.notes).toBe('Newer edits');

    // Session tab draft keeps its original savedAt = 1000 with reconciled rawInputs
    const tabAfter = JSON.parse(tabSessionStorage.getItem(TAB_DRAFT_STORAGE_KEY)!);
    expect(tabAfter.savedAt).toBe(1_000);
    expect(tabAfter.storageFallback).toBeUndefined();
    expect(tabAfter.build.id).toBe('buildA');
    expect(tabAfter.build.config.rawInputs).not.toHaveProperty('enemyFirePen');

    // A fresh session without Tab 1's sessionStorage opens Newer B
    tabSessionStorage.clear();
    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    const { useWebPobStore: storeFreshSession } = await loadStore();
    expect(storeFreshSession.getState().build.id).toBe('buildB');
    expect(storeFreshSession.getState().build.name).toBe('Newer B');
    expect(storeFreshSession.getState().build.level).toBe(97);
    expect(storeFreshSession.getState().build.notes).toBe('Newer edits');
  });

  it('preserves empty localStorage, storageFallback, and IndexedDB recovery prompt when reconciling a fallback tab draft (R9-P1-1B absent storage)', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    const buildA = {
      ...createEmptyBuild('poe1'),
      id: 'same-build-r9',
      name: 'Older A',
      level: 100,
    };
    buildA.config = {
      ...buildA.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: {
        bossSkillPreset: 'uber_maven_memory_game',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyFireDamage: 34000,
        enemyColdDamage: 34000,
        enemyLightningDamage: 34000,
        enemyFirePen: 15,
        enemyColdPen: 15,
        enemyLightningPen: 15,
      },
    };
    const buildB = {
      ...structuredClone(buildA),
      name: 'Newer B',
      level: 97,
      notes: 'Newer edits',
    };

    const { saveDraftSnapshot, TAB_DRAFT_STORAGE_KEY } = await import('../storage/draftAutosave');
    const savedV2 = await saveDraftSnapshot(buildB, 'autosave', { locale: 'en', now: 3_000 });
    expect(savedV2?.durable).toBe(true);

    sharedLocalStorage.removeItem('webpob_state_v1');
    tabSessionStorage.setItem(
      TAB_DRAFT_STORAGE_KEY,
      JSON.stringify({ build: buildA, locale: 'en', savedAt: 1_000, storageFallback: true }),
    );

    const { useWebPobStore: store, checkRecoverableIdbDraft } = await loadStore();
    expect(store.getState().build.name).toBe('Older A');
    expect(store.getState().build.config.rawInputs).not.toHaveProperty('enemyFirePen');
    expect(sharedLocalStorage.getItem('webpob_state_v1')).toBeNull();

    const tabAfter = JSON.parse(tabSessionStorage.getItem(TAB_DRAFT_STORAGE_KEY)!);
    expect(tabAfter.savedAt).toBe(1_000);
    expect(tabAfter.storageFallback).toBe(true);
    expect(tabAfter.build.config.rawInputs).not.toHaveProperty('enemyFirePen');

    await checkRecoverableIdbDraft();
    expect(store.getState().recoverableDraft?.build.name).toBe('Newer B');
    expect(store.getState().recoverableDraft?.build.level).toBe(97);
    expect(store.getState().recoverableDraft?.build.config.rawInputs).not.toHaveProperty('enemyFirePen');
  });

  it('preserves localStorage __stale sentinel and IndexedDB recovery prompt across two startups when reconciling a fallback tab draft (R9-P1-1B stale marker)', async () => {
    const fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('indexedDB', fakeIdb);

    const buildA = {
      ...createEmptyBuild('poe1'),
      id: 'same-build-r9-stale',
      name: 'Older A',
      level: 100,
    };
    buildA.config = {
      ...buildA.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: {
        bossSkillPreset: 'uber_maven_memory_game',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyFireDamage: 34000,
        enemyColdDamage: 34000,
        enemyLightningDamage: 34000,
        enemyFirePen: 15,
        enemyColdPen: 15,
        enemyLightningPen: 15,
      },
    };
    const buildB = {
      ...structuredClone(buildA),
      name: 'Newer B',
      level: 97,
      notes: 'Newer edits',
    };

    const { saveDraftSnapshot, TAB_DRAFT_STORAGE_KEY } = await import('../storage/draftAutosave');
    const savedV2 = await saveDraftSnapshot(buildB, 'autosave', { locale: 'en', now: 3_000 });
    expect(savedV2?.durable).toBe(true);

    sharedLocalStorage.setItem('webpob_state_v1', JSON.stringify({ __stale: true, savedAt: 3_000 }));
    tabSessionStorage.setItem(
      TAB_DRAFT_STORAGE_KEY,
      JSON.stringify({ build: buildA, locale: 'en', savedAt: 1_000, storageFallback: true }),
    );

    // First startup
    const { useWebPobStore: storeVisit1, checkRecoverableIdbDraft: checkVisit1 } = await loadStore();
    expect(storeVisit1.getState().build.name).toBe('Older A');
    expect(storeVisit1.getState().build.config.rawInputs).not.toHaveProperty('enemyFirePen');
    expect(JSON.parse(sharedLocalStorage.getItem('webpob_state_v1')!)).toEqual({ __stale: true, savedAt: 3_000 });
    await checkVisit1();
    expect(storeVisit1.getState().recoverableDraft?.build.name).toBe('Newer B');

    // Navigate away and back in the same tab without accepting or dismissing the recovery prompt
    vi.resetModules();
    vi.stubGlobal('indexedDB', fakeIdb);
    const { useWebPobStore: storeVisit2, checkRecoverableIdbDraft: checkVisit2 } = await loadStore();
    expect(JSON.parse(sharedLocalStorage.getItem('webpob_state_v1')!)).toEqual({ __stale: true, savedAt: 3_000 });
    expect(JSON.parse(tabSessionStorage.getItem(TAB_DRAFT_STORAGE_KEY)!)).toMatchObject({
      savedAt: 1_000,
      storageFallback: true,
    });
    await checkVisit2();
    expect(storeVisit2.getState().recoverableDraft?.build.name).toBe('Newer B');
    expect(storeVisit2.getState().recoverableDraft?.build.level).toBe(97);
  });
});
