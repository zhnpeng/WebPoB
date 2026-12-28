import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import {
  deleteSavedBuild,
  IDB_TX_TIMEOUT_MS,
  importLibraryJson,
  importLibraryJsonDetailed,
  listSavedBuilds,
  saveBuildRecord,
  validateAndNormalizeSavedBuildRecord,
  type SavedBuildRecord,
} from './buildLibrary';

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

function makeRecord(id: string, game: 'poe1' | 'poe2', name: string, updatedAt = 1_700_000_000_000): SavedBuildRecord {
  const build = { ...createEmptyBuild(game), id, name };
  return {
    id,
    name,
    game,
    classId: build.classId,
    ascendancyId: build.ascendancyId,
    level: build.level,
    dps: 12345,
    life: 4000,
    energyShield: 1000,
    updatedAt,
    build,
  };
}

interface HangingFakeIdb {
  indexedDB: IDBFactory;
  stores: Map<string, Map<string, unknown>>;
  closedDbCount: number;
  abortedTxCount: number;
  lastOpenedDb: IDBDatabase | null;
  failOpen: boolean;
  hangReadonly: boolean;
  hangReadwrite: boolean;
  failReadwrite: boolean;
  onReadonlyGetAll?: () => Promise<void> | void;
}

function createFakeLibraryIdb(
  opts: {
    failOpen?: boolean;
    hangReadonly?: boolean;
    hangReadwrite?: boolean;
    failReadwrite?: boolean;
    onReadonlyGetAll?: () => Promise<void> | void;
  } = {},
): HangingFakeIdb {
  const stores = new Map<string, Map<string, unknown>>();
  const state: HangingFakeIdb = {
    indexedDB: null as unknown as IDBFactory,
    stores,
    closedDbCount: 0,
    abortedTxCount: 0,
    lastOpenedDb: null,
    failOpen: Boolean(opts.failOpen),
    hangReadonly: Boolean(opts.hangReadonly),
    hangReadwrite: Boolean(opts.hangReadwrite),
    failReadwrite: Boolean(opts.failReadwrite),
    onReadonlyGetAll: opts.onReadonlyGetAll,
  };

  function makeDb(): IDBDatabase {
    const db: Record<string, unknown> = {
      onversionchange: null,
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore: (name: string) => {
        if (!stores.has(name)) stores.set(name, new Map());
        return {};
      },
      close: () => {
        state.closedDbCount += 1;
      },
      transaction: (storeName: string, mode: IDBTransactionMode = 'readonly') => {
        const backing = stores.get(storeName) ?? new Map<string, unknown>();
        if (!stores.has(storeName)) stores.set(storeName, backing);
        let staged = new Map<string, unknown>(backing);
        let aborted = false;
        let completed = false;
        let pendingOps = 0;

        const tx: Record<string, unknown> = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort: () => {
            if (aborted || completed) return;
            aborted = true;
            staged = new Map(backing);
            state.abortedTxCount += 1;
            queueMicrotask(() => {
              if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
            });
          },
        };

        const scheduleFinalize = () => {
          if (pendingOps > 0 || aborted || completed) return;
          if (mode === 'readonly' && state.hangReadonly) return;
          if (mode === 'readwrite' && state.hangReadwrite) return;
          queueMicrotask(() => {
            if (pendingOps > 0 || aborted || completed) return;
            if (mode === 'readwrite' && state.failReadwrite) {
              completed = true;
              tx.error = new Error('Simulated IDB readwrite failure');
              if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
              return;
            }
            if (mode === 'readwrite') {
              backing.clear();
              for (const [k, v] of staged.entries()) {
                backing.set(k, structuredClone(v));
              }
            }
            completed = true;
            if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
          });
        };

        tx.objectStore = () => ({
          get: (id: string) => {
            const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
            pendingOps += 1;
            if (mode === 'readonly' && state.hangReadonly) return req;
            if (mode === 'readwrite' && state.hangReadwrite) return req;
            queueMicrotask(() => {
              if (aborted) return;
              const val = staged.get(id);
              req.result = val !== undefined ? structuredClone(val) : undefined;
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
          getAll: () => {
            const req: Record<string, unknown> = { result: null, onsuccess: null, onerror: null };
            pendingOps += 1;
            if (mode === 'readonly' && state.hangReadonly) return req;
            if (mode === 'readwrite' && state.hangReadwrite) return req;
            const gate =
              mode === 'readonly' && state.onReadonlyGetAll
                ? Promise.resolve().then(() => state.onReadonlyGetAll?.())
                : Promise.resolve();
            void gate.then(() => {
              if (aborted) return;
              req.result = [...staged.values()].map((v) => structuredClone(v));
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
          put: (rec: SavedBuildRecord) => {
            const req: Record<string, unknown> = { result: rec.id, onsuccess: null, onerror: null };
            pendingOps += 1;
            if (mode === 'readwrite' && state.hangReadwrite) return req;
            queueMicrotask(() => {
              if (aborted) return;
              staged.set(rec.id, structuredClone(rec));
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
          delete: (id: string) => {
            const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
            pendingOps += 1;
            if (mode === 'readwrite' && state.hangReadwrite) return req;
            queueMicrotask(() => {
              if (aborted) return;
              staged.delete(id);
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
        });

        return tx as unknown as IDBTransaction;
      },
    };
    return db as unknown as IDBDatabase;
  }

  state.indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (state.failOpen) {
          if (typeof req.onerror === 'function') (req.onerror as () => void)();
          return;
        }
        const db = makeDb();
        state.lastOpenedDb = db;
        req.result = db;
        if (!stores.has('builds') && typeof req.onupgradeneeded === 'function') {
          (req.onupgradeneeded as () => void)();
        }
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return state;
}

describe('buildLibrary hardening (M3, M5, M6)', () => {
  let localMem: Storage;

  beforeEach(() => {
    vi.useRealTimers();
    localMem = createMemoryStorage();
    vi.stubGlobal('localStorage', localMem);
    vi.stubGlobal('indexedDB', undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('M3: falls back to localStorage cleanly when IDB readwrite/readonly/delete transactions hang', async () => {
    vi.useFakeTimers();
    try {
      const fakeIdb = createFakeLibraryIdb({ hangReadwrite: true, hangReadonly: true });
      vi.stubGlobal('indexedDB', fakeIdb.indexedDB);

      const rec = makeRecord('saved_timeout_1', 'poe2', 'Timeout Safe Build', 1_700_000_000_100);
      const savePromise = saveBuildRecord(rec);
      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      const saveRes = await savePromise;
      expect(saveRes).toEqual({ ok: true, storage: 'localStorage' });
      expect(fakeIdb.closedDbCount).toBeGreaterThanOrEqual(1);

      // listSavedBuilds times out cleanly on hanging readonly tx and still returns localStorage fallback!
      const listPromise = listSavedBuilds();
      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      const listed = await listPromise;
      expect(listed).toHaveLength(1);
      expect(listed[0]!.id).toBe('saved_timeout_1');

      // P1-4: deleteSavedBuild times out cleanly on hanging IDB delete, returns false,
      // and preserves localStorage fallback until IDB actually commits!
      const delPromise = deleteSavedBuild('saved_timeout_1');
      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      expect(await delPromise).toBe(false);

      const listWhileStillHanging = listSavedBuilds();
      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      expect(await listWhileStillHanging).toHaveLength(1);

      // Once IDB recovers, deleteSavedBuild commits, removes fallback in tx.oncomplete, and returns true!
      fakeIdb.hangReadwrite = false;
      fakeIdb.hangReadonly = false;
      expect(await deleteSavedBuild('saved_timeout_1')).toBe(true);
      expect(await listSavedBuilds()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('M6: writes fallback records to disjoint per-record keys so concurrent tabs never clobber each other, while merging legacy fallback array', async () => {
    // Seed a legacy fallback record (pre-M6 format)
    const legacyRec = makeRecord('legacy_1', 'poe1', 'Legacy Saved Build', 1_700_000_000_010);
    localMem.setItem('webpob_library_fallback_v1', JSON.stringify([legacyRec]));

    // Simulate Tab A saving X and Tab B saving Y concurrently against shared localStorage
    const recX = makeRecord('tab_a_x', 'poe1', 'Tab A Build X', 1_700_000_000_200);
    const recY = makeRecord('tab_b_y', 'poe2', 'Tab B Build Y', 1_700_000_000_300);

    const [resX, resY] = await Promise.all([saveBuildRecord(recX), saveBuildRecord(recY)]);
    expect(resX).toEqual({ ok: true, storage: 'localStorage' });
    expect(resY).toEqual({ ok: true, storage: 'localStorage' });

    // Verify disjoint keys exist independently
    expect(localMem.getItem('webpob_library_rec_v1:tab_a_x')).not.toBeNull();
    expect(localMem.getItem('webpob_library_rec_v1:tab_b_y')).not.toBeNull();

    const all = await listSavedBuilds();
    expect(all.map((r) => r.id)).toEqual(['tab_b_y', 'tab_a_x', 'legacy_1']);

    // When IDB becomes healthy and saves tab_a_x, only tab_a_x's fallback key is cleaned up; tab_b_y stays untouched!
    const healthyIdb = createFakeLibraryIdb();
    vi.stubGlobal('indexedDB', healthyIdb.indexedDB);
    const idbRes = await saveBuildRecord({ ...recX, name: 'Tab A Updated in IDB', updatedAt: 1_700_000_000_500 });
    expect(idbRes).toEqual({ ok: true, storage: 'idb' });
    expect(localMem.getItem('webpob_library_rec_v1:tab_a_x')).toBeNull();
    expect(localMem.getItem('webpob_library_rec_v1:tab_b_y')).not.toBeNull();

    // Deleting legacy_1 removes it from legacy array cleanly
    await deleteSavedBuild('legacy_1');
    const remaining = await listSavedBuilds();
    expect(remaining.map((r) => r.id)).toEqual(['tab_a_x', 'tab_b_y']);
    expect(localMem.getItem('webpob_library_fallback_v1')).toBeNull();
  });

  it('M5: validates imported records strictly, isolates malformed entries, and reports storage failures honestly', async () => {
    const validRec = makeRecord('valid_1', 'poe2', 'Valid Import Build', 1_700_000_000_500);
    const mismatchedGame = {
      ...makeRecord('bad_game', 'poe1', 'Mismatched Game'),
      build: createEmptyBuild('poe2'), // build.game !== record.game
    };
    const missingTreeNodes = {
      ...makeRecord('bad_tree', 'poe2', 'Missing Tree Nodes'),
      build: { ...createEmptyBuild('poe2'), tree: { title: 'Broken', treeVersion: '1_0' } },
    };
    const badSkills = {
      ...makeRecord('bad_skills', 'poe2', 'Bad Skills'),
      build: { ...createEmptyBuild('poe2'), skills: 'not-an-array' },
    };
    const badItems = {
      ...makeRecord('bad_items', 'poe2', 'Bad Items'),
      build: { ...createEmptyBuild('poe2'), items: [] },
    };
    const badEquipped = {
      ...makeRecord('bad_equipped', 'poe2', 'Bad Equipped'),
      build: { ...createEmptyBuild('poe2'), equipped: null },
    };
    const emptyId = { ...makeRecord('', 'poe1', 'Empty ID') };

    const mixedPayload = JSON.stringify({
      format: 'webpob-library-v1',
      records: [
        validRec,
        mismatchedGame,
        missingTreeNodes,
        badSkills,
        badItems,
        badEquipped,
        emptyId,
        null,
        'garbage',
      ],
    });

    const detailed = await importLibraryJsonDetailed(mixedPayload);
    expect(detailed).toEqual({ imported: 1, failed: 0, skipped: 8 });
    const stored = await listSavedBuilds();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).toBe('valid_1');

    // Now test failing storage (no IDB + throwing localStorage): MUST report imported: 0, failed: 1!
    const throwingStorage: Storage = {
      get length() { return 0; },
      clear: () => {},
      getItem: () => null,
      key: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', throwingStorage);

    const failPayload = JSON.stringify({ records: [validRec] });
    const failDetailed = await importLibraryJsonDetailed(failPayload);
    expect(failDetailed).toEqual({ imported: 0, failed: 1, skipped: 0 });
    expect(await importLibraryJson(failPayload)).toBe(0);
  });

  it('Finding #8: slow older IDB save never deletes a newer same-ID fallback record written by another tab', async () => {
    let releaseSlowPut!: () => void;
    const slowPutGate = new Promise<void>((resolve) => {
      releaseSlowPut = resolve;
    });
    let putEnteredResolve!: () => void;
    const putEntered = new Promise<void>((resolve) => {
      putEnteredResolve = resolve;
    });

    const stores = new Map<string, Map<string, unknown>>([['builds', new Map()]]);
    const slowIdb: IDBFactory = {
      open: () => {
        const req: Record<string, unknown> = {
          result: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          const backing = stores.get('builds')!;
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_storeName: string, mode: IDBTransactionMode = 'readonly') => {
              const tx: Record<string, unknown> = {
                error: null,
                oncomplete: null,
                onerror: null,
                onabort: null,
                abort: () => {},
                objectStore: () => ({
                  get: (id: string) => {
                    const getReq: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      const val = backing.get(id);
                      getReq.result = val !== undefined ? structuredClone(val) : undefined;
                      if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  getAll: () => {
                    const getReq: Record<string, unknown> = { result: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      getReq.result = [...backing.values()].map((v) => structuredClone(v));
                      if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  put: (rec: SavedBuildRecord) => {
                    if (mode === 'readwrite') {
                      putEnteredResolve();
                      void slowPutGate.then(() => {
                        backing.set(rec.id, structuredClone(rec));
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    }
                    return {};
                  },
                  delete: () => ({}),
                }),
              };
              return tx as unknown as IDBTransaction;
            },
          } as unknown as IDBDatabase;
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    vi.stubGlobal('indexedDB', slowIdb);

    // 1. Tab A begins saving older version (updatedAt = 1000) to slow IDB
    const recOlder = makeRecord('shared_id', 'poe2', 'Tab A Older v1', 1_700_000_001_000);
    const slowSavePromise = saveBuildRecord(recOlder);
    await putEntered;

    // 2. While Tab A's IDB tx is still in-flight, Tab B saves NEWER version (updatedAt = 2000) to fallback
    const recNewer = makeRecord('shared_id', 'poe2', 'Tab B Newer v2', 1_700_000_002_000);
    localMem.setItem('webpob_library_rec_v1:shared_id', JSON.stringify(recNewer));
    localMem.setItem('webpob_library_fallback_v1', JSON.stringify([recNewer]));

    // 3. Tab A's slow IDB tx completes -> MUST NOT delete Tab B's newer fallback records!
    releaseSlowPut();
    const slowRes = await slowSavePromise;
    expect(slowRes).toEqual({ ok: true, storage: 'idb' });
    expect(localMem.getItem('webpob_library_rec_v1:shared_id')).not.toBeNull();
    expect(localMem.getItem('webpob_library_fallback_v1')).not.toBeNull();

    // 4. listSavedBuilds() returns Tab B's newer version (not Tab A's stale IDB copy!)
    const listed = await listSavedBuilds();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.name).toBe('Tab B Newer v2');
    expect(listed[0]!.updatedAt).toBe(1_700_000_002_000);
  });

  it('Finding #10 & P2-5: sanitizes non-finite dps/life/energyShield to 0 for legacy builds while strictly isolating structurally corrupted records', async () => {
    const validRec = makeRecord('valid_strict', 'poe2', 'Valid Strict Record', 1_700_000_005_000);

    // 1. Legacy builds with missing/non-finite dps/life/energyShield sanitize safely to 0 (never crash .toLocaleString()),
    //    while structurally corrupted records (badNodes, non-finite level) are skipped!
    const missingDps = { ...makeRecord('no_dps', 'poe2', 'Missing DPS', 1_700_000_003_000) } as Record<string, unknown>;
    delete missingDps.dps;
    const missingLife = {
      ...makeRecord('no_life', 'poe2', 'Missing Life', 1_700_000_002_000),
      life: undefined,
      energyShield: Number.NaN,
    };
    const badLevel = { ...makeRecord('bad_level', 'poe2', 'Bad Level'), level: Number.NaN };
    const badNodes = {
      ...makeRecord('bad_nodes', 'poe2', 'Bad Allocated Node IDs'),
      build: {
        ...createEmptyBuild('poe2'),
        tree: { ...createEmptyBuild('poe2').tree, allocatedNodeIds: ['not-a-number'] },
      },
    };

    const importRes = await importLibraryJsonDetailed(
      JSON.stringify({ records: [missingDps, missingLife, badLevel, badNodes] }),
    );
    expect(importRes).toEqual({ imported: 2, failed: 0, skipped: 2 });
    const importedLegacy = await listSavedBuilds();
    expect(importedLegacy.find((r) => r.id === 'no_dps')?.dps).toBe(0);
    expect(importedLegacy.find((r) => r.id === 'no_life')?.life).toBe(0);
    expect(importedLegacy.find((r) => r.id === 'no_life')?.energyShield).toBe(0);
    for (const r of importedLegacy) {
      expect(r.dps.toLocaleString()).toBeTruthy();
      expect(r.life.toLocaleString()).toBeTruthy();
      expect(r.energyShield.toLocaleString()).toBeTruthy();
    }

    // 2. Structurally corrupted records in per-record fallback, legacy fallback, AND IDB are isolated cleanly
    localMem.clear();
    const healthyIdb = createFakeLibraryIdb();
    healthyIdb.stores.set(
      'builds',
      new Map<string, unknown>([
        ['valid_strict', validRec],
        ['corrupt_idb_bad_level', badLevel],
        ['corrupt_idb_null_build', { ...makeRecord('null_build', 'poe1', 'Null Build'), build: null }],
      ]),
    );
    vi.stubGlobal('indexedDB', healthyIdb.indexedDB);

    localMem.setItem('webpob_library_rec_v1:corrupt_fb', JSON.stringify(badLevel));
    localMem.setItem('webpob_library_fallback_v1', JSON.stringify([badNodes, { id: 'partial_only' }]));

    const listed = await listSavedBuilds();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.id).toBe('valid_strict');
    expect(listed[0]!.dps.toLocaleString()).toBeTruthy();
    expect(listed[0]!.life.toLocaleString()).toBeTruthy();
  });

  it('Round-2 H4: failed/aborted older IDB save never overwrites a newer fallback record written by another tab', async () => {
    let failSlowPut!: () => void;
    const slowPutGate = new Promise<void>((resolve) => {
      failSlowPut = resolve;
    });
    let putEnteredResolve!: () => void;
    const putEntered = new Promise<void>((resolve) => {
      putEnteredResolve = resolve;
    });

    const stores = new Map<string, Map<string, unknown>>([['builds', new Map()]]);
    const failingSlowIdb: IDBFactory = {
      open: () => {
        const req: Record<string, unknown> = {
          result: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          const backing = stores.get('builds')!;
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => ({}),
            close: () => {},
            transaction: (_storeName: string, mode: IDBTransactionMode = 'readonly') => {
              const tx: Record<string, unknown> = {
                error: new Error('Simulated IDB write failure'),
                oncomplete: null,
                onerror: null,
                onabort: null,
                abort: () => {},
                objectStore: () => ({
                  get: (id: string) => {
                    const getReq: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      const val = backing.get(id);
                      getReq.result = val !== undefined ? structuredClone(val) : undefined;
                      if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  getAll: () => {
                    const getReq: Record<string, unknown> = { result: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      getReq.result = [...backing.values()].map((v) => structuredClone(v));
                      if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  put: () => {
                    if (mode === 'readwrite') {
                      putEnteredResolve();
                      void slowPutGate.then(() => {
                        if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                      });
                    }
                    return {};
                  },
                  delete: () => ({}),
                }),
              };
              return tx as unknown as IDBTransaction;
            },
          } as unknown as IDBDatabase;
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    vi.stubGlobal('indexedDB', failingSlowIdb);

    // 1. Tab A starts older save (updatedAt = 1000) to IDB -> suspended mid-tx
    const recOlder = makeRecord('h4_shared', 'poe2', 'Tab A Older v1', 1_000);
    const tabAPromise = saveBuildRecord(recOlder);
    await putEntered;

    // 2. While Tab A is suspended, Tab B writes NEWER fallback (updatedAt = 2000)
    const recNewer = makeRecord('h4_shared', 'poe2', 'Tab B Newer v2', 2_000);
    localMem.setItem('webpob_library_rec_v1:h4_shared', JSON.stringify(recNewer));

    // 3. Tab A's IDB tx fails -> saveToFallback MUST refuse to clobber 2000!
    failSlowPut();
    const tabARes = await tabAPromise;
    expect(tabARes).toEqual({
      ok: false,
      storage: 'none',
      error: 'Superseded by newer saved record',
    });

    // 4. listSavedBuilds() keeps Tab B's newer record (updatedAt = 2000)
    const listed = await listSavedBuilds();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.name).toBe('Tab B Newer v2');
    expect(listed[0]!.updatedAt).toBe(2_000);

    // 5. Same version guard also protects newer entries stored in legacy FALLBACK_KEY array
    vi.stubGlobal('indexedDB', undefined);
    localMem.clear();
    const legacyNewer = makeRecord('h4_legacy', 'poe1', 'Legacy Newer v2', 5_000);
    localMem.setItem('webpob_library_fallback_v1', JSON.stringify([legacyNewer]));
    const staleOverLegacy = await saveBuildRecord(makeRecord('h4_legacy', 'poe1', 'Stale v1', 4_000));
    expect(staleOverLegacy).toEqual({
      ok: false,
      storage: 'none',
      error: 'Superseded by newer saved record',
    });
    const afterLegacy = await listSavedBuilds();
    expect(afterLegacy).toHaveLength(1);
    expect(afterLegacy[0]!.name).toBe('Legacy Newer v2');
    expect(afterLegacy[0]!.updatedAt).toBe(5_000);
  });

  it('Round-2 M1: deeply validates skills, gems, items, equipped, config, treeSpecs, itemSets, and skillSets on import and read', async () => {
    const baseBuild = createEmptyBuild('poe2');

    const corruptedRecords = [
      // skills contains null element
      {
        ...makeRecord('bad_skill_null', 'poe2', 'Null Skill'),
        build: { ...baseBuild, skills: [null] },
      },
      // skill group missing enabled boolean
      {
        ...makeRecord('bad_skill_shape', 'poe2', 'Bad Skill Shape'),
        build: { ...baseBuild, skills: [{ id: 'sg1', label: 'Main', enabled: 'yes', gems: [] }] },
      },
      // gem has non-finite level / missing fields
      {
        ...makeRecord('bad_gem_level', 'poe2', 'Bad Gem Level'),
        build: {
          ...baseBuild,
          skills: [
            {
              id: 'sg1',
              label: 'Main',
              enabled: true,
              gems: [{ instanceId: 'g1', gemId: 'poe2_spark', level: null, quality: 0, enabled: true }],
            },
          ],
        },
      },
      // gem is null
      {
        ...makeRecord('bad_gem_null', 'poe2', 'Null Gem'),
        build: {
          ...baseBuild,
          skills: [{ id: 'sg1', label: 'Main', enabled: true, gems: [null] }],
        },
      },
      // items entry missing baseName
      {
        ...makeRecord('bad_item_entry', 'poe2', 'Bad Item Entry'),
        build: {
          ...baseBuild,
          items: { item1: { id: 'item1', name: 'Broken Wand' } },
        },
      },
      // equipped contains non-string value
      {
        ...makeRecord('bad_equipped_val', 'poe2', 'Bad Equipped Value'),
        build: {
          ...baseBuild,
          equipped: { 'Weapon 1': 12345 },
        },
      },
      // config is an array instead of plain object
      {
        ...makeRecord('bad_config_array', 'poe2', 'Bad Config Array'),
        build: {
          ...baseBuild,
          config: [],
        },
      },
      // treeSpecs contains invalid allocatedNodeIds
      {
        ...makeRecord('bad_tree_specs', 'poe2', 'Bad TreeSpecs'),
        build: {
          ...baseBuild,
          treeSpecs: [{ title: 'Spec 1', treeVersion: '1_0', allocatedNodeIds: ['not-a-num'] }],
        },
      },
      // itemSets contains non-plain equipped
      {
        ...makeRecord('bad_item_sets', 'poe2', 'Bad ItemSets'),
        build: {
          ...baseBuild,
          itemSets: [{ id: 'set-1', title: 'Main', equipped: null }],
        },
      },
      // skillSets contains corrupted skill group
      {
        ...makeRecord('bad_skill_sets', 'poe2', 'Bad SkillSets'),
        build: {
          ...baseBuild,
          skillSets: [{ id: 'ss-1', title: 'Main', mainSkillGroupId: 'sg1', skills: [null] }],
        },
      },
    ];

    // Single { skills: [null] } import specifically returns { imported: 0, failed: 0, skipped: 1 }
    const singleNullSkillRes = await importLibraryJsonDetailed(
      JSON.stringify({ records: [corruptedRecords[0]] }),
    );
    expect(singleNullSkillRes).toEqual({ imported: 0, failed: 0, skipped: 1 });

    // All corrupted records are skipped and never enter the library
    const allBadRes = await importLibraryJsonDetailed(JSON.stringify({ records: corruptedRecords }));
    expect(allBadRes).toEqual({ imported: 0, failed: 0, skipped: corruptedRecords.length });
    expect(await listSavedBuilds()).toHaveLength(0);

    // A fully-populated valid record with treeSpecs, itemSets, skillSets, items, equipped, config imports cleanly
    const richValid = makeRecord('rich_valid', 'poe2', 'Rich Valid Build', 1_700_000_010_000);
    richValid.build = {
      ...baseBuild,
      id: 'rich_valid',
      name: 'Rich Valid Build',
      items: {
        w1: {
          id: 'w1',
          name: 'Storm Wand',
          baseName: 'Siphoning Wand',
          rarity: 'RARE',
          slotType: 'Weapon 1',
          quality: 20,
          implicits: [],
          explicits: [],
        },
      },
      equipped: { 'Weapon 1': 'w1' },
      treeSpecs: [baseBuild.tree],
      itemSets: [{ id: 'is-1', title: 'Default', equipped: { 'Weapon 1': 'w1' } }],
      skillSets: [{ id: 'ss-1', title: 'Default', mainSkillGroupId: 'sg_1', skills: baseBuild.skills }],
    };
    const validRes = await importLibraryJsonDetailed(JSON.stringify({ records: [richValid] }));
    expect(validRes).toEqual({ imported: 1, failed: 0, skipped: 0 });
    expect((await listSavedBuilds()).map((r) => r.id)).toEqual(['rich_valid']);
  });

  it('P1-4: preserves newer fallback record on failed IDB delete, prevents stale IDB put via check-then-put, reads fallback fresh after IDB, and migrates fallback into IDB', async () => {
    const fakeIdb = createFakeLibraryIdb();
    vi.stubGlobal('indexedDB', fakeIdb.indexedDB);

    // 1. Delete safety: IDB holds older v1 (1000), LS fallback holds newer v2 (2000).
    //    If IDB open or delete tx fails, deleteSavedBuild MUST return false and keep newer v2 in LS!
    const v1 = makeRecord('del_safe_1', 'poe2', 'Older IDB v1', 1_000);
    const v2 = makeRecord('del_safe_1', 'poe2', 'Newer Fallback v2', 2_000);
    fakeIdb.stores.set('builds', new Map<string, unknown>([['del_safe_1', v1]]));
    localMem.setItem('webpob_library_rec_v1:del_safe_1', JSON.stringify(v2));

    fakeIdb.failOpen = true;
    expect(await deleteSavedBuild('del_safe_1')).toBe(false);
    expect(localMem.getItem('webpob_library_rec_v1:del_safe_1')).not.toBeNull();

    fakeIdb.failOpen = false;
    fakeIdb.failReadwrite = true;
    expect(await deleteSavedBuild('del_safe_1')).toBe(false);
    expect(localMem.getItem('webpob_library_rec_v1:del_safe_1')).not.toBeNull();

    // When IDB recovers and delete succeeds, BOTH IDB and LS fallback are deleted and deleteSavedBuild returns true
    fakeIdb.failReadwrite = false;
    expect(await deleteSavedBuild('del_safe_1')).toBe(true);
    expect(fakeIdb.stores.get('builds')!.has('del_safe_1')).toBe(false);
    expect(localMem.getItem('webpob_library_rec_v1:del_safe_1')).toBeNull();

    // When indexedDB is undefined in runtime, deleteSavedBuild cleans LS fallback and returns true
    vi.stubGlobal('indexedDB', undefined);
    localMem.setItem('webpob_library_rec_v1:no_idb_del', JSON.stringify(makeRecord('no_idb_del', 'poe1', 'Offline Only', 1_000)));
    expect(await deleteSavedBuild('no_idb_del')).toBe(true);
    expect(localMem.getItem('webpob_library_rec_v1:no_idb_del')).toBeNull();

    // 2. Check-then-put inside IDB readwrite tx: older save NEVER overwrites newer IDB record or writes fallback
    vi.stubGlobal('indexedDB', fakeIdb.indexedDB);
    const newerIdb = makeRecord('ctp_1', 'poe2', 'Newer IDB Record', 5_000);
    expect(await saveBuildRecord(newerIdb)).toEqual({ ok: true, storage: 'idb' });

    const staleSave = makeRecord('ctp_1', 'poe2', 'Stale Overwrite Attempt', 4_000);
    expect(await saveBuildRecord(staleSave)).toEqual({
      ok: false,
      storage: 'none',
      error: 'Superseded by newer saved record',
    });
    expect((fakeIdb.stores.get('builds')!.get('ctp_1') as SavedBuildRecord).name).toBe('Newer IDB Record');
    expect(localMem.getItem('webpob_library_rec_v1:ctp_1')).toBeNull();

    // 3. listSavedBuilds() reads fallback FRESH after IDB finishes + opportunistically migrates fallback into IDB
    //    (respecting existing.updatedAt > rec.updatedAt) and cleans migrated fallback keys on commit!
    fakeIdb.stores.set(
      'builds',
      new Map<string, unknown>([
        ['mig_keep_idb', makeRecord('mig_keep_idb', 'poe2', 'Newer In IDB', 3_000)],
        ['mig_promote_fb', makeRecord('mig_promote_fb', 'poe2', 'Older In IDB', 1_000)],
      ]),
    );
    localMem.clear();
    localMem.setItem(
      'webpob_library_rec_v1:mig_keep_idb',
      JSON.stringify(makeRecord('mig_keep_idb', 'poe2', 'Stale In Fallback', 2_000)),
    );
    localMem.setItem(
      'webpob_library_rec_v1:mig_promote_fb',
      JSON.stringify(makeRecord('mig_promote_fb', 'poe2', 'Newer In Fallback', 4_000)),
    );

    // Also write a concurrent fallback record DURING the readonly IDB getAll to verify fresh fallback read!
    let injectedConcurrent = false;
    fakeIdb.onReadonlyGetAll = () => {
      if (!injectedConcurrent) {
        injectedConcurrent = true;
        localMem.setItem(
          'webpob_library_rec_v1:concurrent_fb',
          JSON.stringify(makeRecord('concurrent_fb', 'poe1', 'Written During IDB Read', 5_000)),
        );
      }
    };

    const listedAfterMigration = await listSavedBuilds();
    fakeIdb.onReadonlyGetAll = undefined;

    expect(listedAfterMigration.map((r) => [r.id, r.name])).toEqual([
      ['concurrent_fb', 'Written During IDB Read'],
      ['mig_promote_fb', 'Newer In Fallback'],
      ['mig_keep_idb', 'Newer In IDB'],
    ]);

    // Verify IDB now durably holds all 3 latest versions and LS fallback keys were cleaned up on commit!
    const idbBuilds = fakeIdb.stores.get('builds')!;
    expect((idbBuilds.get('concurrent_fb') as SavedBuildRecord).name).toBe('Written During IDB Read');
    expect((idbBuilds.get('mig_promote_fb') as SavedBuildRecord).name).toBe('Newer In Fallback');
    expect((idbBuilds.get('mig_keep_idb') as SavedBuildRecord).name).toBe('Newer In IDB');
    expect(localMem.getItem('webpob_library_rec_v1:concurrent_fb')).toBeNull();
    expect(localMem.getItem('webpob_library_rec_v1:mig_promote_fb')).toBeNull();
    expect(localMem.getItem('webpob_library_rec_v1:mig_keep_idb')).toBeNull();
  });

  it('P2-5: attaches db.onversionchange, sanitizes non-finite stats in validator, and rejects invalid library backup formats', async () => {
    // 1. db.onversionchange closes DB cleanly
    const fakeIdb = createFakeLibraryIdb();
    vi.stubGlobal('indexedDB', fakeIdb.indexedDB);
    await listSavedBuilds();
    expect(typeof fakeIdb.lastOpenedDb?.onversionchange).toBe('function');
    const closedBefore = fakeIdb.closedDbCount;
    fakeIdb.lastOpenedDb?.onversionchange?.({} as IDBVersionChangeEvent);
    expect(fakeIdb.closedDbCount).toBe(closedBefore + 1);

    // 2. validateAndNormalizeSavedBuildRecord sanitizes NaN / Infinity / null / undefined dps/life/energyShield to 0
    const rawLegacy = {
      ...makeRecord('legacy_nan', 'poe1', 'Legacy Stats', 1_700_000_000_000),
      dps: Number.POSITIVE_INFINITY,
      life: Number.NaN,
      energyShield: null,
    };
    const normalized = validateAndNormalizeSavedBuildRecord(rawLegacy);
    expect(normalized).not.toBeNull();
    expect(normalized?.dps).toBe(0);
    expect(normalized?.life).toBe(0);
    expect(normalized?.energyShield).toBe(0);

    // 3. importLibraryJsonDetailed throws on non-Array / non-{ records: Array } payloads
    await expect(importLibraryJsonDetailed('{}')).rejects.toThrow('Invalid library backup format');
    await expect(importLibraryJsonDetailed('{"records":"bad"}')).rejects.toThrow(
      'Invalid library backup format',
    );
    await expect(importLibraryJsonDetailed('null')).rejects.toThrow('Invalid library backup format');
    await expect(importLibraryJsonDetailed('"hello"')).rejects.toThrow('Invalid library backup format');
    await expect(importLibraryJsonDetailed('123')).rejects.toThrow('Invalid library backup format');
  });

  it('reconciles legacy v0.9.88 native boss preset penetrations when restoring from localStorage startup or Build Library snapshots while preserving custom/Desktop overrides', async () => {
    const legacyMaven = makeRecord('v0988_maven_saved', 'poe1', 'Saved v0.9.88 Maven', 1_700_000_001_000);
    legacyMaven.build.config = {
      ...legacyMaven.build.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: {
        bossSkillPreset: 'uber_maven_memory_game',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyHitRollMode: 'Max',
        _prePresetEnemyLevel: 84,
        _prePresetEnemyIsBoss: 'None',
        _prePresetRawEnemyIsBoss: '',
        enemyPhysicalDamage: 0,
        enemyFireDamage: 34000,
        enemyColdDamage: 34000,
        enemyLightningDamage: 34000,
        enemyChaosDamage: 0,
        enemyFirePen: 15,
        enemyColdPen: 15,
        enemyLightningPen: 15,
      },
    };
    const normalizedMaven = validateAndNormalizeSavedBuildRecord(legacyMaven)!;
    expect(normalizedMaven.build.config.rawInputs).toEqual({
      bossSkillPreset: 'uber_maven_memory_game',
      enemyIsBoss: 'Uber',
      __enemyIsUber: true,
      enemyDamageType: 'Spell',
      enemyHitRollMode: 'Max',
      _prePresetEnemyLevel: 84,
      _prePresetEnemyIsBoss: 'None',
      _prePresetRawEnemyIsBoss: '',
      enemyPhysicalDamage: 0,
      enemyFireDamage: 34000,
      enemyColdDamage: 34000,
      enemyLightningDamage: 34000,
      enemyChaosDamage: 0,
    });

    // Positive controls: genuine custom hits and Desktop skill overrides survive library normalization untouched
    const customRec = makeRecord('custom_pen_saved', 'poe1', 'Custom Pen', 1_700_000_002_000);
    customRec.build.config = {
      ...customRec.build.config,
      rawInputs: { bossSkillPreset: 'custom', enemyFireDamage: 34000, enemyFirePen: 15 },
    };
    expect(validateAndNormalizeSavedBuildRecord(customRec)!.build.config.rawInputs).toEqual({
      bossSkillPreset: 'custom',
      enemyFireDamage: 34000,
      enemyFirePen: 15,
    });

    const desktopRec = makeRecord('desktop_pen_saved', 'poe1', 'Desktop Override', 1_700_000_003_000);
    desktopRec.build.config = {
      ...desktopRec.build.config,
      rawInputs: { presetBossSkills: 'Maven Memory Game', enemyIsBoss: 'Uber', __enemyIsUber: true, enemyFirePen: 15 },
    };
    expect(validateAndNormalizeSavedBuildRecord(desktopRec)!.build.config.rawInputs).toEqual({
      presetBossSkills: 'Maven Memory Game',
      enemyIsBoss: 'Uber',
      __enemyIsUber: true,
      enemyFirePen: 15,
    });

    // Cold startup from localStorage `webpob_state_v1` reconciles persisted Build before first render/export/edit
    vi.resetModules();
    localMem.setItem(
      'webpob_state_v1',
      JSON.stringify({ build: legacyMaven.build, locale: 'en', savedAt: 1_700_000_001_000 }),
    );
    const { useWebPobStore: coldStore } = await import('../store/useWebPobStore');
    expect(coldStore.getState().build.config.rawInputs).toEqual(normalizedMaven.build.config.rawInputs);
    const rewrittenState = JSON.parse(localMem.getItem('webpob_state_v1')!);
    expect(rewrittenState.build.config.rawInputs).toEqual(normalizedMaven.build.config.rawInputs);
  });
});
