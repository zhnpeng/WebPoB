import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild } from '@webpob/data';
import {
  deleteSavedBuild,
  IDB_TX_TIMEOUT_MS,
  importLibraryJson,
  importLibraryJsonDetailed,
  listSavedBuilds,
  saveBuildRecord,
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
  hangReadonly: boolean;
  hangReadwrite: boolean;
}

function createFakeLibraryIdb(opts: { hangReadonly?: boolean; hangReadwrite?: boolean } = {}): HangingFakeIdb {
  const stores = new Map<string, Map<string, unknown>>();
  const state: HangingFakeIdb = {
    indexedDB: null as unknown as IDBFactory,
    stores,
    closedDbCount: 0,
    abortedTxCount: 0,
    hangReadonly: Boolean(opts.hangReadonly),
    hangReadwrite: Boolean(opts.hangReadwrite),
  };

  function makeDb(): IDBDatabase {
    return {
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
        let aborted = false;
        const tx: Record<string, unknown> = {
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort: () => {
            if (aborted) return;
            aborted = true;
            state.abortedTxCount += 1;
            queueMicrotask(() => {
              if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
            });
          },
          objectStore: () => ({
            getAll: () => {
              const req: Record<string, unknown> = { result: null, onsuccess: null, onerror: null };
              if (mode === 'readonly' && state.hangReadonly) return req;
              queueMicrotask(() => {
                if (aborted) return;
                req.result = [...backing.values()].map((v) => structuredClone(v));
                if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              });
              return req;
            },
            put: (rec: SavedBuildRecord) => {
              if (mode === 'readwrite' && state.hangReadwrite) return {};
              queueMicrotask(() => {
                if (aborted) return;
                backing.set(rec.id, structuredClone(rec));
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
              return {};
            },
            delete: (id: string) => {
              if (mode === 'readwrite' && state.hangReadwrite) return {};
              queueMicrotask(() => {
                if (aborted) return;
                backing.delete(id);
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
              return {};
            },
          }),
        };
        return tx as unknown as IDBTransaction;
      },
    } as unknown as IDBDatabase;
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
        const db = makeDb();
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

      // deleteSavedBuild removes fallback immediately and times out cleanly on hanging IDB delete
      const delPromise = deleteSavedBuild('saved_timeout_1');
      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      await delPromise;

      const listAfterPromise = listSavedBuilds();
      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      expect(await listAfterPromise).toHaveLength(0);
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

  it('Finding #10: strictly validates numeric/structural fields on import, fallback, and IDB reads without crashing', async () => {
    const validRec = makeRecord('valid_strict', 'poe2', 'Valid Strict Record', 1_700_000_005_000);

    // 1. Missing/non-finite dps or life on import -> imported: 0, skipped: N
    const missingDps = { ...makeRecord('no_dps', 'poe2', 'Missing DPS') } as Record<string, unknown>;
    delete missingDps.dps;
    const missingLife = { ...makeRecord('no_life', 'poe2', 'Missing Life'), life: undefined };
    const badNodes = {
      ...makeRecord('bad_nodes', 'poe2', 'Bad Allocated Node IDs'),
      build: {
        ...createEmptyBuild('poe2'),
        tree: { ...createEmptyBuild('poe2').tree, allocatedNodeIds: ['not-a-number'] },
      },
    };

    const importRes = await importLibraryJsonDetailed(
      JSON.stringify({ records: [missingDps, missingLife, badNodes] }),
    );
    expect(importRes).toEqual({ imported: 0, failed: 0, skipped: 3 });

    // 2. Structurally corrupted records in per-record fallback, legacy fallback, AND IDB are isolated cleanly
    const healthyIdb = createFakeLibraryIdb();
    healthyIdb.stores.set(
      'builds',
      new Map<string, unknown>([
        ['valid_strict', validRec],
        ['corrupt_idb_no_dps', missingDps],
        ['corrupt_idb_null_build', { ...makeRecord('null_build', 'poe1', 'Null Build'), build: null }],
      ]),
    );
    vi.stubGlobal('indexedDB', healthyIdb.indexedDB);

    localMem.setItem('webpob_library_rec_v1:corrupt_fb', JSON.stringify(missingLife));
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
});
