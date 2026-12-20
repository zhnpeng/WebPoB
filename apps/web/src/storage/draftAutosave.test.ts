import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, getSampleBuild } from '@webpob/data';
import { decodePobCodeToXml, encodeBuildToPobCode } from '@webpob/codec';
import type { Build, Item } from '@webpob/core';
import {
  BEFORE_REPLACE_RESCUE_PREFIX,
  BEFORE_REPLACE_RESCUE_STORAGE_KEY,
  CLEAR_EPOCH_META_ID,
  clearBeforeReplaceRescue,
  clearDraftSnapshots,
  clearImportedUrlSignature,
  clearPreserveDraftLatch,
  clearTabDraft,
  computeBuildFingerprint,
  computeUrlImportSignature,
  consumeExplicitBuildReset,
  consumePreserveDraftAcrossReload,
  decodeHashPobCode,
  deleteDraftSnapshot,
  getDraftClearAndDeleteRevision,
  getDraftSnapshotRevision,
  getImportedUrlSignature,
  hasPreserveDraftAcrossReload,
  HISTORY_MIN_INTERVAL_MS,
  IDB_OPEN_TIMEOUT_MS,
  IDB_TX_TIMEOUT_MS,
  isValidBuild,
  LATEST_RECOVERY_ID_PREFIX,
  listDraftSnapshots,
  markExplicitBuildReset,
  markPreserveDraftAcrossReload,
  markUrlImported,
  MAX_HISTORY_CHECKPOINTS,
  MAX_RESCUE_RECORDS,
  readAllBeforeReplaceRescues,
  readBeforeReplaceRescue,
  readLatestDurableRecoverySnapshot,
  readTabDraft,
  readTabDraftStaleAt,
  resetDraftAutosaveInternalStateForTest,
  saveDraftSnapshot,
  shouldSkipAlreadyImportedUrl,
  subscribeDraftSnapshotsChanged,
  TAB_DRAFT_STORAGE_KEY,
  writeBeforeReplaceRescue,
  writeTabDraft,
} from './draftAutosave';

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

interface FakeIdbOptions {
  failOpen?: boolean;
  blockOpen?: boolean;
  hangOpen?: boolean;
  hangReadonlyTx?: boolean;
  hangReadwriteTx?: boolean;
  failReadwriteTx?: boolean;
  abortReadwriteTx?: boolean;
  throwOnPut?: boolean;
  onTxStart?: (mode: IDBTransactionMode, txIndex: number) => Promise<void> | void;
}

interface FakeIdbController {
  indexedDB: IDBFactory;
  stores: Map<string, Map<string, unknown>>;
  closedDbCount: number;
  openCount: number;
  txCount: number;
  lastOpenedDb: IDBDatabase | null;
  options: FakeIdbOptions;
  resolveLateOpens: () => void;
}

function createFakeIndexedDB(initialOptions: FakeIdbOptions = {}): FakeIdbController {
  const stores = new Map<string, Map<string, unknown>>();
  const pendingLateOpens: Array<() => void> = [];

  const controller: FakeIdbController = {
    indexedDB: null as unknown as IDBFactory,
    stores,
    closedDbCount: 0,
    openCount: 0,
    txCount: 0,
    lastOpenedDb: null,
    options: { ...initialOptions },
    resolveLateOpens: () => {
      const fns = pendingLateOpens.splice(0, pendingLateOpens.length);
      for (const fn of fns) fn();
    },
  };

  function makeDb(): IDBDatabase {
    const db = {
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore: (name: string) => {
        if (!stores.has(name)) {
          stores.set(name, new Map());
        }
        return {
          createIndex: () => ({}),
        };
      },
      close: () => {
        controller.closedDbCount += 1;
      },
      transaction: (storeName: string, mode: IDBTransactionMode = 'readonly') => {
        controller.txCount += 1;
        const txIdx = controller.txCount;
        const backing = stores.get(storeName) ?? new Map<string, unknown>();
        if (!stores.has(storeName)) stores.set(storeName, backing);

        // Transactional copy for readwrite rollback on abort/error
        let staged = new Map<string, unknown>(backing);
        let aborted = false;
        let completed = false;
        let pendingOps = 0;

        const tx: Record<string, unknown> = {
          error: null,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          abort: () => {
            if (aborted || completed) return;
            aborted = true;
            staged = new Map(backing);
            queueMicrotask(() => {
              if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
            });
          },
        };

        const gatePromise = Promise.resolve().then(() => controller.options.onTxStart?.(mode, txIdx));

        const scheduleFinalize = () => {
          if (pendingOps > 0 || aborted || completed) return;
          if (mode === 'readonly' && controller.options.hangReadonlyTx) return;
          if (mode === 'readwrite' && controller.options.hangReadwriteTx) return;

          void gatePromise.then(() => {
            if (aborted || completed || pendingOps > 0) return;
            if (mode === 'readwrite' && controller.options.failReadwriteTx) {
              completed = true;
              tx.error = new Error('Simulated IDB readwrite error');
              if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
              return;
            }
            if (mode === 'readwrite' && controller.options.abortReadwriteTx) {
              aborted = true;
              if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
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
          getAll: () => {
            const req: Record<string, unknown> = {
              result: null,
              onsuccess: null,
              onerror: null,
            };
            pendingOps += 1;
            if (mode === 'readonly' && controller.options.hangReadonlyTx) {
              return req;
            }
            if (mode === 'readwrite' && controller.options.hangReadwriteTx) {
              return req;
            }
            void gatePromise.then(() => {
              if (aborted) return;
              const rows = [...staged.values()].map((v) => structuredClone(v));
              req.result = rows;
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
          put: (value: { id: string }) => {
            if (controller.options.throwOnPut) {
              throw new Error('Simulated synchronous store.put failure');
            }
            const req: Record<string, unknown> = { result: value.id, onsuccess: null, onerror: null };
            pendingOps += 1;
            queueMicrotask(() => {
              if (aborted) return;
              staged.set(value.id, structuredClone(value));
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
          delete: (key: string) => {
            const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
            pendingOps += 1;
            queueMicrotask(() => {
              if (aborted) return;
              staged.delete(key);
              pendingOps -= 1;
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinalize();
            });
            return req;
          },
          clear: () => {
            const req: Record<string, unknown> = { result: undefined, onsuccess: null, onerror: null };
            pendingOps += 1;
            queueMicrotask(() => {
              if (aborted) return;
              staged.clear();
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

  controller.indexedDB = {
    open: () => {
      controller.openCount += 1;
      const req: Record<string, unknown> = {
        result: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };

      const completeOpen = () => {
        const db = makeDb();
        controller.lastOpenedDb = db;
        req.result = db;
        if (!stores.has('snapshots') && typeof req.onupgradeneeded === 'function') {
          (req.onupgradeneeded as () => void)();
        }
        if (typeof req.onsuccess === 'function') {
          (req.onsuccess as () => void)();
        }
      };

      if (controller.options.hangOpen) {
        pendingLateOpens.push(completeOpen);
        return req as unknown as IDBOpenDBRequest;
      }

      queueMicrotask(() => {
        if (controller.options.failOpen) {
          if (typeof req.onerror === 'function') (req.onerror as () => void)();
          return;
        }
        if (controller.options.blockOpen) {
          if (typeof req.onblocked === 'function') (req.onblocked as () => void)();
          return;
        }
        completeOpen();
      });

      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return controller;
}

describe('draftAutosave storage primitives & hardening', () => {
  let fakeIdb: FakeIdbController;
  let sessionMem: Storage;
  let localMem: Storage;

  beforeEach(async () => {
    vi.useRealTimers();
    resetDraftAutosaveInternalStateForTest();
    sessionMem = createMemoryStorage();
    localMem = createMemoryStorage();
    fakeIdb = createFakeIndexedDB();
    vi.stubGlobal('sessionStorage', sessionMem);
    vi.stubGlobal('localStorage', localMem);
    vi.stubGlobal('indexedDB', fakeIdb.indexedDB);
    await clearDraftSnapshots();
    clearTabDraft();
    clearImportedUrlSignature();
    consumePreserveDraftAcrossReload();
    clearPreserveDraftLatch();
    consumeExplicitBuildReset();
  });

  afterEach(async () => {
    vi.useRealTimers();
    resetDraftAutosaveInternalStateForTest();
    vi.unstubAllGlobals();
  });

  it('uses two-tier storage: frequent 2.5s autosaves update latest slot in-place without bloating history, while 2-minute intervals append history checkpoints (M1)', async () => {
    const base = createEmptyBuild('poe2');
    const t0 = 1_700_000_000_000;

    // First autosave creates BOTH latest_recovery_poe2 AND initial history checkpoint
    const first = await saveDraftSnapshot({ ...base, name: 'Edit 0', level: 50 }, 'autosave', {
      now: t0,
      locale: 'zh-CN',
    });
    expect(first).not.toBeNull();
    expect(first?.durable).toBe(true);
    expect(first?.slotType).toBe('history');
    expect(first?.locale).toBe('zh-CN');

    // 10 rapid 2.5s autosaves within 25s (< HISTORY_MIN_INTERVAL_MS = 120s)
    for (let i = 1; i <= 10; i++) {
      const rec = await saveDraftSnapshot(
        { ...base, name: `Rapid Edit ${i}`, level: 50 + i },
        'autosave',
        { now: t0 + i * 2_500 },
      );
      expect(rec).not.toBeNull();
      expect(rec?.durable).toBe(true);
      expect(rec?.slotType).toBe('latest');
      expect(rec?.id).toBe(`${LATEST_RECOVERY_ID_PREFIX}poe2`);
      expect(rec?.buildName).toBe(`Rapid Edit ${i}`);
    }

    // Store should hold only 1 history checkpoint + 1 latest slot (not 11 history records!), excluding clear-epoch meta
    const rawStore = fakeIdb.stores.get('snapshots')!;
    const snapshotEntries = [...rawStore.values()].filter(
      (r) => (r as { id?: string }).id !== CLEAR_EPOCH_META_ID,
    );
    expect(snapshotEntries).toHaveLength(2);
    const listedMid = await listDraftSnapshots();
    expect(listedMid).toHaveLength(2);
    expect(listedMid[0]!.buildName).toBe('Rapid Edit 10');
    expect(listedMid[0]!.slotType).toBe('latest');
    expect(listedMid[1]!.buildName).toBe('Edit 0');
    expect(listedMid[1]!.slotType).toBe('history');

    // After HISTORY_MIN_INTERVAL_MS (2 minutes), next autosave creates a new history checkpoint
    const afterInterval = await saveDraftSnapshot(
      { ...base, name: 'Checkpoint After 2m', level: 80 },
      'autosave',
      { now: t0 + HISTORY_MIN_INTERVAL_MS },
    );
    expect(afterInterval?.slotType).toBe('history');
    expect(afterInterval?.buildName).toBe('Checkpoint After 2m');

    // latest_recovery_poe2 now matches the new history checkpoint -> hidden in list for cleanliness
    const listedAfter = await listDraftSnapshots();
    expect(listedAfter).toHaveLength(2);
    expect(listedAfter[0]!.buildName).toBe('Checkpoint After 2m');
    expect(listedAfter[0]!.slotType).toBe('history');
    expect(listedAfter[1]!.buildName).toBe('Edit 0');
  });

  it('enforces 60-checkpoint protected retention atomically: preserves per-game latest, newest 6 manual, and newest 6 before-replace checkpoints (M1 + L2)', async () => {
    const poe1Base = createEmptyBuild('poe1');
    const poe2Base = createEmptyBuild('poe2');
    let now = 1_700_000_000_000;

    // 1. Oldest PoE 1 checkpoint (must be protected as newest PoE 1 history even after 70 PoE 2 saves!)
    const poe1Only = await saveDraftSnapshot(
      { ...poe1Base, name: 'Protected PoE 1 Build', level: 92 },
      'autosave',
      { now: (now += HISTORY_MIN_INTERVAL_MS) },
    );
    expect(poe1Only?.slotType).toBe('history');

    // 2. 7 manual checkpoints (oldest 1 evictable, newest 6 protected)
    const manualIds: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const rec = await saveDraftSnapshot(
        { ...poe2Base, name: `Manual #${i}`, level: 60 + i },
        'manual',
        { now: (now += 1_000) },
      );
      manualIds.push(rec!.id);
    }

    // 3. 7 before-replace checkpoints (oldest 1 evictable, newest 6 protected)
    const beforeReplaceIds: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const rec = await saveDraftSnapshot(
        { ...poe2Base, name: `BeforeReplace #${i}`, level: 70 + i },
        'before-replace',
        { now: (now += 1_000) },
      );
      beforeReplaceIds.push(rec!.id);
    }

    // 4. Push 65 more PoE 2 history checkpoints (spaced by 2m) to exceed MAX_HISTORY_CHECKPOINTS (60)
    for (let i = 1; i <= 65; i++) {
      await saveDraftSnapshot(
        { ...poe2Base, name: `Periodic #${i}`, level: 10 + (i % 80), notes: `step-${i}` },
        'periodic',
        { now: (now += HISTORY_MIN_INTERVAL_MS) },
      );
    }

    const rawRecords = ([...fakeIdb.stores.get('snapshots')!.values()] as Array<{
      id: string;
      slotType?: string;
      reason: string;
      game: string;
    }>).filter((r) => r.id !== CLEAR_EPOCH_META_ID);
    const historyRecords = rawRecords.filter(
      (r) => r.slotType !== 'latest' && !r.id.startsWith(LATEST_RECOVERY_ID_PREFIX),
    );
    const latestRecords = rawRecords.filter(
      (r) => r.slotType === 'latest' || r.id.startsWith(LATEST_RECOVERY_ID_PREFIX),
    );

    // Exactly MAX_HISTORY_CHECKPOINTS history records + both per-game latest slots intact
    expect(historyRecords).toHaveLength(MAX_HISTORY_CHECKPOINTS);
    expect(latestRecords.map((r) => r.id).sort()).toEqual([
      `${LATEST_RECOVERY_ID_PREFIX}poe1`,
      `${LATEST_RECOVERY_ID_PREFIX}poe2`,
    ]);

    const retainedIds = new Set(historyRecords.map((r) => r.id));
    // Newest PoE 1 history protected!
    expect(retainedIds.has(poe1Only!.id)).toBe(true);
    // Newest 6 manual protected, oldest manual (#1) evicted!
    expect(retainedIds.has(manualIds[0]!)).toBe(false);
    for (let i = 1; i < 7; i++) {
      expect(retainedIds.has(manualIds[i]!)).toBe(true);
    }
    // Newest 6 before-replace protected, oldest before-replace (#1) evicted!
    expect(retainedIds.has(beforeReplaceIds[0]!)).toBe(false);
    for (let i = 1; i < 7; i++) {
      expect(retainedIds.has(beforeReplaceIds[i]!)).toBe(true);
    }
  });

  it('deduplicates consecutive identical snapshots while updating manual/before-replace in place', async () => {
    const build = getSampleBuild('poe2');
    const first = await saveDraftSnapshot(build, 'autosave');
    expect(first).not.toBeNull();
    expect(first?.slotType).toBe('history');

    // Consecutive identical periodic does not duplicate in list
    await saveDraftSnapshot(build, 'periodic');
    expect(await listDraftSnapshots()).toHaveLength(1);

    // Consecutive identical manual updates savedAt and reason in place without creating a duplicate
    const third = await saveDraftSnapshot(build, 'manual');
    expect(third?.id).toBe(first?.id);
    expect(third?.reason).toBe('manual');
    expect(third!.savedAt).toBeGreaterThan(first!.savedAt);
    expect(await listDraftSnapshots()).toHaveLength(1);

    // Consecutive identical before-replace also updates in place without duplicating
    const fourth = await saveDraftSnapshot(build, 'before-replace');
    expect(fourth?.id).toBe(first?.id);
    expect(fourth?.reason).toBe('before-replace');
    expect(fourth!.savedAt).toBeGreaterThan(third!.savedAt);
    expect(await listDraftSnapshots()).toHaveLength(1);
  });

  it('prevents H4 queue attribution corruption on A -> B -> A, A + 65 B writes, and cross-game concurrent writes', async () => {
    let releaseFirstTx!: () => void;
    const firstTxGate = new Promise<void>((resolve) => {
      releaseFirstTx = resolve;
    });
    let firstTxEnteredResolve!: () => void;
    const firstTxEntered = new Promise<void>((resolve) => {
      firstTxEnteredResolve = resolve;
    });

    let blockedOnce = false;
    fakeIdb.options.onTxStart = (mode) => {
      if (mode === 'readwrite' && !blockedOnce) {
        blockedOnce = true;
        firstTxEnteredResolve();
        return firstTxGate;
      }
      return undefined;
    };

    const buildA = { ...createEmptyBuild('poe1'), id: 'build-a', name: 'Build A PoE1', level: 81 };
    const buildB = { ...createEmptyBuild('poe2'), id: 'build-b', name: 'Build B PoE2', level: 92 };
    const fpA = computeBuildFingerprint(buildA);
    const fpB = computeBuildFingerprint(buildB);

    // Launch A (manual, paused mid-tx), then B (before-reload), then A (before-reload)
    const pA1 = saveDraftSnapshot(buildA, 'manual');
    await firstTxEntered;

    const pB1 = saveDraftSnapshot(buildB, 'before-reload');
    const pA2 = saveDraftSnapshot(buildA, 'before-reload');

    // Also enqueue 65 rapid B manual/periodic writes behind them
    const bPromises: Array<Promise<Awaited<ReturnType<typeof saveDraftSnapshot>>>> = [];
    for (let i = 0; i < 65; i++) {
      bPromises.push(
        saveDraftSnapshot(
          { ...buildB, notes: `burst-${i}` },
          i % 2 === 0 ? 'before-reload' : 'periodic',
        ),
      );
    }

    releaseFirstTx();
    const [rA1, rB1, rA2, ...rBs] = await Promise.all([pA1, pB1, pA2, ...bPromises]);

    expect(rA1?.fingerprint).toBe(fpA);
    expect(rA1?.game).toBe('poe1');
    expect(rA1?.build.name).toBe('Build A PoE1');

    expect(rB1?.fingerprint).toBe(fpB);
    expect(rB1?.game).toBe('poe2');
    expect(rB1?.build.name).toBe('Build B PoE2');

    expect(rA2?.fingerprint).toBe(fpA);
    expect(rA2?.game).toBe('poe1');
    expect(rA2?.build.name).toBe('Build A PoE1');

    for (let i = 0; i < 65; i++) {
      const expectedFp = computeBuildFingerprint({ ...buildB, notes: `burst-${i}` });
      expect(rBs[i]?.fingerprint).toBe(expectedFp);
      expect(rBs[i]?.game).toBe('poe2');
    }
  });

  it('coalesces pending not-yet-started autosaves in O(1) without returning newer build to superseded caller (M2)', async () => {
    let releaseTx!: () => void;
    const txGate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });
    let txEnteredResolve!: () => void;
    const txEntered = new Promise<void>((resolve) => {
      txEnteredResolve = resolve;
    });

    let blocked = false;
    fakeIdb.options.onTxStart = (mode) => {
      if (mode === 'readwrite' && !blocked) {
        blocked = true;
        txEnteredResolve();
        return txGate;
      }
      return undefined;
    };

    const build0 = { ...createEmptyBuild('poe2'), name: 'In-Flight Manual', level: 70 };
    const build1 = { ...createEmptyBuild('poe2'), name: 'Pending Autosave 1', level: 71 };
    const build2 = { ...createEmptyBuild('poe2'), name: 'Pending Autosave 2', level: 72 };
    const build3 = { ...createEmptyBuild('poe2'), name: 'Pending Autosave 3', level: 73 };

    const txCountBefore = fakeIdb.txCount;
    const p0 = saveDraftSnapshot(build0, 'manual');
    await txEntered;

    // Queue 3 distinct autosaves while p0 is in-flight, plus a duplicate of build3
    const p1 = saveDraftSnapshot(build1, 'autosave');
    const p2 = saveDraftSnapshot(build2, 'autosave');
    const p3a = saveDraftSnapshot(build3, 'autosave');
    const p3b = saveDraftSnapshot(build3, 'autosave');

    releaseTx();
    const [r0, r1, r2, r3a, r3b] = await Promise.all([p0, p1, p2, p3a, p3b]);

    expect(r0?.buildName).toBe('In-Flight Manual');
    // Superseded queued autosaves MUST resolve to null (never to build3!)
    expect(r1).toBeNull();
    expect(r2).toBeNull();
    // Both callers for build3 get build3's exact record
    const fp3 = computeBuildFingerprint(build3);
    expect(r3a?.fingerprint).toBe(fp3);
    expect(r3b?.fingerprint).toBe(fp3);
    // Only 2 readwrite transactions ran (p0 + coalesced build3), NOT 5!
    expect(fakeIdb.txCount - txCountBefore).toBe(2);
  });

  it('computes complete canonical fingerprints sensitive to every persistable Build field (H5)', () => {
    const baseItem: Item = {
      id: 'item-1',
      name: 'Storm Wand',
      baseName: 'Siphoning Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      sockets: 'S S',
      socketCount: 2,
      jewelSocketCount: 0,
      filledSocketCount: 1,
      runes: ['Iron Rune'],
      catalyst: 'Turbulent',
      catalystQuality: 20,
      weaponStats: {
        physicalMin: 10,
        physicalMax: 25,
        attacksPerSecond: 1.5,
        critChance: 8,
        weaponType: 'Wand',
        twoHanded: false,
        reloadTime: 1.2,
      },
      armourStats: {
        armour: 100,
        evasion: 120,
        energyShield: 80,
        ward: 50,
      },
      implicits: ['+10 to Intelligence'],
      explicits: ['20% increased Spell Damage'],
      modLines: [{ line: '20% increased Spell Damage', bucket: 'explicit', crafted: false }],
      grantedSkills: [{ name: 'Power Siphon', level: 12 }],
      variant: 1,
      localStatsPrecomputed: false,
    };

    const base: Build = {
      ...getSampleBuild('poe2'),
      items: { 'item-1': baseItem },
      equipped: { 'Weapon 1': 'item-1' },
      tree: {
        ...getSampleBuild('poe2').tree,
        allocatedNodeIds: [54447, 102, 101],
        weaponSet1NodeIds: [202, 201],
        allocationOrder: [101, 102],
        ascendancyAllocationOrder: [60011, 60012],
      },
      treeSpecs: [
        { ...getSampleBuild('poe2').tree, title: 'Main', allocatedNodeIds: [54447, 101] },
        { ...getSampleBuild('poe2').tree, title: 'Leveling', allocatedNodeIds: [54447, 500] },
      ],
      activeTreeSpecIndex: 0,
      itemSets: [
        {
          id: 'set-1',
          title: 'Main Gear',
          equipped: { 'Weapon 1': 'item-1' },
          activeFlaskSlots: { 'Flask 1': true },
        },
        {
          id: 'set-2',
          title: 'Boss Gear',
          equipped: {},
          activeFlaskSlots: { 'Flask 1': false },
        },
      ],
      activeItemSetIndex: 0,
      skillSets: [
        {
          id: 'ss-1',
          title: 'Clear',
          mainSkillGroupId: 'sg-1',
          skills: [
            {
              id: 'sg-1',
              label: 'Spark',
              enabled: true,
              gems: [
                {
                  instanceId: 'g-1',
                  gemId: 'Spark',
                  level: 20,
                  quality: 20,
                  enabled: true,
                  skillPart: 1,
                  statSetIndex: 1,
                  stageCount: 1,
                  skillMinion: 'Skeleton',
                  skillMinionSkill: 1,
                },
              ],
            },
          ],
        },
        {
          id: 'ss-2',
          title: 'Bossing',
          mainSkillGroupId: 'sg-2',
          skills: [
            {
              id: 'sg-2',
              label: 'Arc',
              enabled: true,
              gems: [{ instanceId: 'g-2', gemId: 'Arc', level: 18, quality: 0, enabled: true }],
            },
          ],
        },
      ],
      activeSkillSetIndex: 0,
    };

    const fpBase = computeBuildFingerprint(base);

    // Identical clone + reordered unordered node arrays + undefined keys -> MUST produce SAME fingerprint
    const reorderedSame = structuredClone(base);
    reorderedSame.tree.allocatedNodeIds = [101, 54447, 102];
    reorderedSame.tree.weaponSet1NodeIds = [201, 202];
    (reorderedSame.items['item-1'] as unknown as Record<string, unknown>).extraUndefined = undefined;
    expect(computeBuildFingerprint(reorderedSame)).toBe(fpBase);

    // Every single field mutation below MUST change the fingerprint!
    const mutate = (fn: (b: Build) => void): string => {
      const copy = structuredClone(base);
      fn(copy);
      return computeBuildFingerprint(copy);
    };

    expect(mutate((b) => { b.items['item-1']!.weaponStats!.physicalMax = 26; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.weaponStats!.reloadTime = 1.5; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.armourStats!.energyShield = 81; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.sockets = 'S S S'; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.catalyst = 'Abrasive'; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.catalystQuality = 15; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.modLines![0]!.crafted = true; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.grantedSkills![0]!.level = 13; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.variant = 2; })).not.toBe(fpBase);
    expect(mutate((b) => { b.items['item-1']!.localStatsPrecomputed = true; })).not.toBe(fpBase);

    // Skill metadata fields
    expect(mutate((b) => { b.skillSets![0]!.skills[0]!.gems[0]!.skillPart = 2; })).not.toBe(fpBase);
    expect(mutate((b) => { b.skillSets![0]!.skills[0]!.gems[0]!.statSetIndex = 2; })).not.toBe(fpBase);
    expect(mutate((b) => { b.skillSets![0]!.skills[0]!.gems[0]!.stageCount = 5; })).not.toBe(fpBase);
    expect(mutate((b) => { b.skillSets![0]!.skills[0]!.gems[0]!.skillMinion = 'Zombie'; })).not.toBe(fpBase);
    expect(mutate((b) => { b.skillSets![0]!.skills[0]!.gems[0]!.skillMinionSkill = 2; })).not.toBe(fpBase);

    // Ordered allocation sequences (reordering MUST change fingerprint!)
    expect(mutate((b) => { b.tree.allocationOrder = [102, 101]; })).not.toBe(fpBase);
    expect(mutate((b) => { b.tree.ascendancyAllocationOrder = [60012, 60011]; })).not.toBe(fpBase);

    // Inactive treeSpecs, inactive skillSets, and itemSets.activeFlaskSlots
    expect(mutate((b) => { b.treeSpecs![1]!.allocatedNodeIds = [54447, 501]; })).not.toBe(fpBase);
    expect(mutate((b) => { b.skillSets![1]!.skills[0]!.gems[0]!.level = 19; })).not.toBe(fpBase);
    expect(mutate((b) => { b.itemSets![1]!.activeFlaskSlots = { 'Flask 1': true }; })).not.toBe(fpBase);
  });

  it('handles hanging IDB open and hanging readwrite tx via timeouts and closes late-resolving DB connections (M3)', async () => {
    vi.useFakeTimers();
    try {
      // 1. Hanging IDB open times out cleanly and closes late DB connection when it eventually resolves
      fakeIdb.options.hangOpen = true;
      const b1 = { ...createEmptyBuild('poe2'), name: 'Timeout Open Build' };
      const savePromise = saveDraftSnapshot(b1, 'manual');

      await vi.advanceTimersByTimeAsync(IDB_OPEN_TIMEOUT_MS + 50);
      const res1 = await savePromise;
      expect(res1).not.toBeNull();
      expect(res1?.durable).toBe(false);
      expect(res1?.buildName).toBe('Timeout Open Build');

      const closedBefore = fakeIdb.closedDbCount;
      fakeIdb.resolveLateOpens();
      expect(fakeIdb.closedDbCount).toBe(closedBefore + 1);

      // 2. Hanging readwrite tx times out cleanly and falls back to memory (durable: false)
      fakeIdb.options.hangOpen = false;
      fakeIdb.options.hangReadwriteTx = true;
      const b2 = { ...createEmptyBuild('poe2'), name: 'Timeout Tx Build', level: 88 };
      const saveTxPromise = saveDraftSnapshot(b2, 'manual');

      await vi.advanceTimersByTimeAsync(IDB_TX_TIMEOUT_MS + 50);
      const res2 = await saveTxPromise;
      expect(res2).not.toBeNull();
      expect(res2?.durable).toBe(false);
      expect(res2?.buildName).toBe('Timeout Tx Build');
      expect(fakeIdb.closedDbCount).toBeGreaterThan(closedBefore + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents save followed by clearDraftSnapshots from resurrecting cleared saves and returns honest booleans (M4)', async () => {
    let releaseTx!: () => void;
    const txGate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });
    let txEnteredResolve!: () => void;
    const txEntered = new Promise<void>((resolve) => {
      txEnteredResolve = resolve;
    });

    let blocked = false;
    fakeIdb.options.onTxStart = (mode) => {
      if (mode === 'readwrite' && !blocked) {
        blocked = true;
        txEnteredResolve();
        return txGate;
      }
      return undefined;
    };

    const a = { ...createEmptyBuild('poe1'), name: 'Build A', level: 80 };
    const b = { ...createEmptyBuild('poe2'), name: 'Build B', level: 90 };

    // Start save A (pauses in tx), queue save B behind it, then call clearDraftSnapshots()
    const pA = saveDraftSnapshot(a, 'manual');
    await txEntered;
    const pB = saveDraftSnapshot(b, 'autosave');
    const pClear = clearDraftSnapshots();

    releaseTx();
    const [, rB, clearedOk] = await Promise.all([pA, pB, pClear]);

    expect(rB).toBeNull();
    expect(clearedOk).toBe(true);
    expect(await listDraftSnapshots()).toHaveLength(0);
    expect(await readLatestDurableRecoverySnapshot()).toBeNull();

    // Test deleteDraftSnapshot removes individual record cleanly without zombie latest slot
    const recA = await saveDraftSnapshot(a, 'manual');
    const recB = await saveDraftSnapshot(b, 'manual');
    expect(await listDraftSnapshots()).toHaveLength(2);

    const delOk = await deleteDraftSnapshot(recA!.id);
    expect(delOk).toBe(true);
    const afterDelete = await listDraftSnapshots();
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]!.id).toBe(recB!.id);

    // Honest false return when IDB fails on delete/clear
    fakeIdb.options.failOpen = true;
    expect(await deleteDraftSnapshot(recB!.id)).toBe(false);
    expect(await clearDraftSnapshots()).toBe(false);
  });

  it('migrates non-durable memory fallback snapshots into IDB automatically upon IDB recovery without losing drafts (H7)', async () => {
    // 1. IDB fails -> saves land in memory fallback (durable: false)
    fakeIdb.options.failOpen = true;
    const b1 = { ...createEmptyBuild('poe2'), name: 'Offline Fallback 1', level: 77 };
    const savedOffline = await saveDraftSnapshot(b1, 'manual');
    expect(savedOffline?.durable).toBe(false);

    // readLatestDurableRecoverySnapshot MUST NOT return memory-only records (H1)
    expect(await readLatestDurableRecoverySnapshot()).toBeNull();

    // listDraftSnapshots shows the memory fallback record
    const listWhileOffline = await listDraftSnapshots();
    expect(listWhileOffline).toHaveLength(1);
    expect(listWhileOffline[0]!.durable).toBe(false);
    expect(listWhileOffline[0]!.buildName).toBe('Offline Fallback 1');

    // 2. IDB recovers -> listDraftSnapshots migrates memory records into IDB as durable: true!
    fakeIdb.options.failOpen = false;
    const listAfterRecover = await listDraftSnapshots();
    expect(listAfterRecover).toHaveLength(1);
    expect(listAfterRecover[0]!.durable).toBe(true);
    expect(listAfterRecover[0]!.buildName).toBe('Offline Fallback 1');

    // Durable recovery now finds the migrated record directly in IDB!
    const durableRec = await readLatestDurableRecoverySnapshot('poe2');
    expect(durableRec).not.toBeNull();
    expect(durableRec?.durable).toBe(true);
    expect(durableRec?.buildName).toBe('Offline Fallback 1');

    // 3. Also test migration during subsequent saveDraftSnapshot after offline period
    fakeIdb.options.failOpen = true;
    const b2 = { ...createEmptyBuild('poe1'), name: 'Offline Fallback 2', level: 85 };
    const savedOffline2 = await saveDraftSnapshot(b2, 'manual');
    expect(savedOffline2?.durable).toBe(false);

    fakeIdb.options.failOpen = false;
    const b3 = { ...createEmptyBuild('poe2'), name: 'Online Save 3', level: 95 };
    const savedOnline = await saveDraftSnapshot(b3, 'manual');
    expect(savedOnline?.durable).toBe(true);

    const allAfter = await listDraftSnapshots();
    expect(allAfter.map((r) => r.buildName)).toEqual([
      'Online Save 3',
      'Offline Fallback 2',
      'Offline Fallback 1',
    ]);
    expect(allAfter.every((r) => r.durable === true)).toBe(true);
  });

  it('supports H1 durable recovery filtering, explicit reset markers, and M7 revision subscriptions', async () => {
    const rev0 = getDraftSnapshotRevision();
    let notifications = 0;
    const unsub = subscribeDraftSnapshotsChanged(() => {
      notifications += 1;
    });

    const poe1 = { ...createEmptyBuild('poe1'), name: 'PoE1 Durable', level: 90 };
    const poe2 = { ...createEmptyBuild('poe2'), name: 'PoE2 Durable', level: 88 };

    await saveDraftSnapshot(poe1, 'autosave');
    await saveDraftSnapshot(poe2, 'autosave');

    expect(getDraftSnapshotRevision()).toBe(rev0 + 2);
    expect(notifications).toBe(2);

    const latestPoe1 = await readLatestDurableRecoverySnapshot('poe1');
    expect(latestPoe1?.game).toBe('poe1');
    expect(latestPoe1?.slotType).toBe('latest');
    expect(latestPoe1?.durable).toBe(true);
    expect(latestPoe1?.buildName).toBe('PoE1 Durable');

    const latestAny = await readLatestDurableRecoverySnapshot();
    expect(latestAny?.game).toBe('poe2');
    expect(latestAny?.buildName).toBe('PoE2 Durable');

    unsub();
    await clearDraftSnapshots();
    expect(notifications).toBe(2);

    // Explicit reset marker (H1)
    expect(consumeExplicitBuildReset()).toBe(false);
    markExplicitBuildReset();
    expect(consumeExplicitBuildReset()).toBe(true);
    expect(consumeExplicitBuildReset()).toBe(false);
  });

  it('writes tab draft with preSerializedBuildJson without re-stringifying build (M2)', () => {
    const build = { ...createEmptyBuild('poe2'), id: 'draft-poe2-fast', name: 'Fast Tab Draft' };
    const preJson = JSON.stringify(build);
    expect(
      writeTabDraft(build, 'zh-TW', {
        storageFallback: true,
        preSerializedBuildJson: preJson,
        savedAt: 1_700_000_123_456,
      }),
    ).toBe(true);

    const loaded = readTabDraft();
    expect(loaded).not.toBeNull();
    expect(loaded?.build.id).toBe('draft-poe2-fast');
    expect(loaded?.build.name).toBe('Fast Tab Draft');
    expect(loaded?.locale).toBe('zh-TW');
    expect(loaded?.storageFallback).toBe(true);
    expect(loaded?.savedAt).toBe(1_700_000_123_456);

    clearTabDraft();
    expect(readTabDraft()).toBeNull();
  });

  it('persists URL import signature durably across sessionStorage wipes when localStorage still holds the build (H3)', () => {
    const searchA = '?import=https%3A%2F%2Fpobb.in%2FbuildA';
    const searchB = '?import=https%3A%2F%2Fpobb.in%2FbuildB';
    const build = { ...createEmptyBuild('poe2'), id: 'draft-poe2-url', name: 'URL Imported Build' };

    expect(shouldSkipAlreadyImportedUrl(searchA, '')).toBe(false);

    const sigA = computeUrlImportSignature(searchA, '');
    markUrlImported(sigA, build.id);
    expect(getImportedUrlSignature()).toBe(sigA);
    writeTabDraft(build, 'zh-CN');
    localMem.setItem('webpob_state_v1', JSON.stringify({ build, locale: 'zh-CN' }));

    // Same URL A -> skipped
    expect(shouldSkipAlreadyImportedUrl(searchA, '')).toBe(true);
    // Brand new URL B -> allowed
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(false);

    // Wipe sessionStorage completely (simulating reopened tab / mobile browser reload)
    sessionMem.clear();
    expect(readTabDraft()).toBeNull();
    // Signature falls back to localStorage AND valid webpob_state_v1 exists -> STILL skipped!
    expect(getImportedUrlSignature()).toBe(sigA);
    expect(shouldSkipAlreadyImportedUrl(searchA, '')).toBe(true);

    // If localStorage build is ALSO cleared -> NOT skipped (allows fresh URL import)
    localMem.removeItem('webpob_state_v1');
    expect(shouldSkipAlreadyImportedUrl(searchA, '')).toBe(false);

    // clearImportedUrlSignature clears BOTH sessionStorage and localStorage
    clearImportedUrlSignature();
    expect(getImportedUrlSignature()).toBeNull();

    // Preserve-draft reload latch still works cleanly
    markPreserveDraftAcrossReload();
    expect(hasPreserveDraftAcrossReload()).toBe(true);
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(true);
    expect(consumePreserveDraftAcrossReload()).toBe(true);
    expect(hasPreserveDraftAcrossReload()).toBe(true);
    clearPreserveDraftLatch();
    expect(hasPreserveDraftAcrossReload()).toBe(false);
    expect(shouldSkipAlreadyImportedUrl(searchB, '')).toBe(false);
  });

  it('computes compact deterministic URL import signatures even for huge 6KB #pob hashes', () => {
    expect(computeUrlImportSignature('', '')).toBeNull();
    expect(computeUrlImportSignature('?lang=zh-CN&exp=all', '#notes')).toBeNull();

    const sigImport = computeUrlImportSignature('?lang=zh-CN&import=https%3A%2F%2Fpobb.in%2Fabc123', '');
    expect(sigImport).toBe('import:https://pobb.in/abc123');

    const hugeCodeA = `${'A'.repeat(3000)}X${'B'.repeat(3000)}`;
    const hugeCodeB = `${'A'.repeat(3000)}Y${'B'.repeat(3000)}`;
    const sigA = computeUrlImportSignature('', `#pob=${hugeCodeA}`);
    const sigB = computeUrlImportSignature('', `#pob=${hugeCodeB}`);
    expect(sigA).not.toBeNull();
    expect(sigA!.length).toBeLessThan(120);
    expect(sigA).not.toBe(sigB);
  });

  it('decodes raw and percent-encoded #pob= hashes identically and falls back cleanly on malformed percent sequences', () => {
    expect(decodeHashPobCode('')).toBe('');
    expect(decodeHashPobCode('#notes')).toBe('');
    expect(decodeHashPobCode('#pob=   ')).toBe('');
    expect(decodeHashPobCode('#pob=eNrtABC-_==')).toBe('eNrtABC-_==');
    expect(decodeHashPobCode('#POB=eNrtABC%2B%2F%3D%3D')).toBe('eNrtABC+/==');
    expect(decodeHashPobCode('#pob=%20eNrtABC%3D%20')).toBe('eNrtABC=');
    // Malformed percent sequence falls back safely instead of throwing
    expect(decodeHashPobCode('#pob=eNrt%E0%A4%A')).toBe('eNrt%E0%A4%A');

    // Signature parity between raw and percent-encoded #pob= URLs
    const rawCode = 'eNrtABC123+/==';
    const encodedCode = encodeURIComponent(rawCode);
    expect(encodedCode).toContain('%3D');
    expect(computeUrlImportSignature('', `#pob=${encodedCode}`)).toBe(
      computeUrlImportSignature('', `#pob=${rawCode}`),
    );

    // End-to-end round-trip with a real encoded PoB build including percent-encoded '=' padding
    const sample = getSampleBuild('poe2');
    const pobCode = encodeBuildToPobCode(sample);
    const extracted = decodeHashPobCode(`#pob=${encodeURIComponent(pobCode)}`);
    expect(extracted).toBe(pobCode);
    expect(decodePobCodeToXml(extracted)).toContain('<PathOfBuilding');

    // Explicitly verify a real PoB code ending with '=' (%3D after encodeURIComponent)
    const paddedSample = { ...sample, name: `${sample.name} PadCheck!` };
    const codeWithPadding =
      encodeBuildToPobCode(paddedSample).endsWith('=')
        ? encodeBuildToPobCode(paddedSample)
        : `${pobCode}=`;
    const encodedWithPercent3D = encodeURIComponent(codeWithPadding);
    expect(encodedWithPercent3D).toContain('%3D');
    expect(decodeHashPobCode(`#pob=${encodedWithPercent3D}`)).toBe(codeWithPadding);
    if (encodeBuildToPobCode(paddedSample).endsWith('=')) {
      expect(decodePobCodeToXml(decodeHashPobCode(`#pob=${encodedWithPercent3D}`))).toContain(
        '<PathOfBuilding',
      );
    }
  });

  it('Finding #4: promotes displaced latest-slot edit into history during memory migration so neither Tab A nor Tab B loses edits', async () => {
    const base = createEmptyBuild('poe2');
    const t0 = Date.now() + 10_000;

    // 1. Tab A goes offline (IDB unavailable) and creates v1 (history + latest), then rapid v2 (updates memory latest only)
    fakeIdb.options.failOpen = true;
    const v1 = { ...base, id: 'tab-a-build', name: 'Tab A v1 History', level: 70 };
    const v2 = { ...base, id: 'tab-a-build', name: 'Tab A v2 Final Edit', level: 75 };
    const r1 = await saveDraftSnapshot(v1, 'autosave', { now: t0 });
    const r2 = await saveDraftSnapshot(v2, 'autosave', { now: t0 + 2_500 });
    expect(r1?.durable).toBe(false);
    expect(r1?.slotType).toBe('history');
    expect(r2?.durable).toBe(false);
    expect(r2?.slotType).toBe('latest');

    // 2. Meanwhile Tab B writes a NEWER v3 directly into IDB's latest_recovery_poe2 slot
    const v3 = { ...base, id: 'tab-b-build', name: 'Tab B v3 Newer Latest', level: 92 };
    const v3Fp = computeBuildFingerprint(v3);
    const snapStore = fakeIdb.stores.get('snapshots')!;
    snapStore.set(`${LATEST_RECOVERY_ID_PREFIX}poe2`, {
      id: `${LATEST_RECOVERY_ID_PREFIX}poe2`,
      savedAt: t0 + 5_000,
      reason: 'autosave',
      slotType: 'latest',
      game: 'poe2',
      buildId: v3.id,
      buildName: v3.name,
      classId: v3.classId,
      ascendancyId: v3.ascendancyId,
      level: v3.level,
      allocatedCount: v3.tree.allocatedNodeIds.length,
      itemCount: 0,
      fingerprint: v3Fp,
      durable: true,
      build: v3,
    });

    // 3. Tab A's IDB recovers -> migration runs via listDraftSnapshots()
    fakeIdb.options.failOpen = false;
    const listed = await listDraftSnapshots();
    const names = listed.map((r) => r.buildName);
    // v1 (history), v2 (promoted to history!), and v3 (kept in latest_recovery_poe2) MUST ALL be preserved!
    expect(names).toContain('Tab A v1 History');
    expect(names).toContain('Tab A v2 Final Edit');
    expect(names).toContain('Tab B v3 Newer Latest');
    expect(listed.every((r) => r.durable === true)).toBe(true);

    const v2Rec = listed.find((r) => r.buildName === 'Tab A v2 Final Edit');
    const v3Rec = listed.find((r) => r.buildName === 'Tab B v3 Newer Latest');
    expect(v2Rec?.slotType).toBe('history');
    expect(v3Rec?.slotType).toBe('latest');
    expect(v3Rec?.id).toBe(`${LATEST_RECOVERY_ID_PREFIX}poe2`);

    // 4. Also verify saveDraftSnapshot() migration conflict preserves displaced older latest AND conflict winner
    await clearDraftSnapshots();
    const t1 = Date.now() + 20_000;
    fakeIdb.options.failOpen = true;
    await saveDraftSnapshot({ ...base, name: 'SaveMig A v1', level: 60 }, 'autosave', { now: t1 });
    await saveDraftSnapshot({ ...base, name: 'SaveMig A v2', level: 65 }, 'autosave', { now: t1 + 2_500 });

    const bV3 = { ...base, name: 'SaveMig B v3', level: 88 };
    fakeIdb.stores.get('snapshots')!.set(`${LATEST_RECOVERY_ID_PREFIX}poe2`, {
      id: `${LATEST_RECOVERY_ID_PREFIX}poe2`,
      savedAt: t1 + 4_000,
      reason: 'autosave',
      slotType: 'latest',
      game: 'poe2',
      buildId: bV3.id,
      buildName: bV3.name,
      classId: bV3.classId,
      ascendancyId: bV3.ascendancyId,
      level: bV3.level,
      allocatedCount: bV3.tree.allocatedNodeIds.length,
      itemCount: 0,
      fingerprint: computeBuildFingerprint(bV3),
      durable: true,
      build: bV3,
    });

    fakeIdb.options.failOpen = false;
    await saveDraftSnapshot({ ...base, name: 'SaveMig A v4', level: 95 }, 'autosave', { now: t1 + 6_000 });
    const afterSaveMig = await listDraftSnapshots();
    const afterNames = afterSaveMig.map((r) => r.buildName);
    expect(afterNames).toContain('SaveMig A v1');
    expect(afterNames).toContain('SaveMig A v2');
    expect(afterNames).toContain('SaveMig B v3');
    expect(afterNames).toContain('SaveMig A v4');
  });

  it('Finding #5: discards obsolete cross-tab memory drafts after another tab calls clearDraftSnapshots()', async () => {
    const base = createEmptyBuild('poe2');

    // 1. Tab B goes offline and stores a non-durable memory fallback snapshot
    fakeIdb.options.failOpen = true;
    const staleMemBuild = { ...base, name: 'Tab B Stale Offline Draft', level: 77 };
    const memSaved = await saveDraftSnapshot(staleMemBuild, 'manual');
    expect(memSaved?.durable).toBe(false);
    expect((await listDraftSnapshots()).map((r) => r.buildName)).toEqual(['Tab B Stale Offline Draft']);

    // 2. Tab A (separate tab sharing the same IndexedDB) clears all draft snapshots
    fakeIdb.options.failOpen = false;
    const snapStore = fakeIdb.stores.get('snapshots')!;
    const prevMeta = snapStore.get(CLEAR_EPOCH_META_ID) as { epoch: number; savedAt: number } | undefined;
    for (const key of [...snapStore.keys()]) {
      if (key !== CLEAR_EPOCH_META_ID) snapStore.delete(key);
    }
    snapStore.set(CLEAR_EPOCH_META_ID, {
      id: CLEAR_EPOCH_META_ID,
      epoch: (prevMeta?.epoch ?? 0) + 1,
      savedAt: Math.max(Date.now(), (prevMeta?.savedAt ?? 0) + 1, (memSaved?.savedAt ?? 0) + 1),
    });

    // 3. Tab B reconnects and calls listDraftSnapshots() -> obsolete memory draft MUST be discarded and never resurrect!
    const listedAfterClear = await listDraftSnapshots();
    expect(listedAfterClear).toHaveLength(0);
    expect(await readLatestDurableRecoverySnapshot()).toBeNull();

    // 4. Repeat scenario where Tab B triggers migration via saveDraftSnapshot() directly
    fakeIdb.options.failOpen = true;
    const staleMemBuild2 = { ...base, name: 'Tab B Stale Offline Draft 2', level: 78 };
    const memSaved2 = await saveDraftSnapshot(staleMemBuild2, 'manual');
    expect(memSaved2?.durable).toBe(false);

    // Tab A clears IDB again (bumping clear epoch)
    fakeIdb.options.failOpen = false;
    const prevMeta2 = snapStore.get(CLEAR_EPOCH_META_ID) as { epoch: number; savedAt: number };
    for (const key of [...snapStore.keys()]) {
      if (key !== CLEAR_EPOCH_META_ID) snapStore.delete(key);
    }
    snapStore.set(CLEAR_EPOCH_META_ID, {
      id: CLEAR_EPOCH_META_ID,
      epoch: prevMeta2.epoch + 1,
      savedAt: Math.max(Date.now(), prevMeta2.savedAt + 1, (memSaved2?.savedAt ?? 0) + 1),
    });

    // Tab B saves a fresh post-clear build -> ONLY the fresh build is persisted; stale memory draft MUST NOT resurrect!
    const freshBuild = { ...base, name: 'Tab B Fresh Post-Clear Build', level: 99 };
    const savedFresh = await saveDraftSnapshot(freshBuild, 'manual');
    expect(savedFresh?.durable).toBe(true);
    const listedAfterSave = await listDraftSnapshots();
    expect(listedAfterSave.map((r) => r.buildName)).toEqual(['Tab B Fresh Post-Clear Build']);
  });

  it('Finding #7: scopes localStorage URL signature to buildId so Tab B with unrelated draft Y never skips explicit URL X', () => {
    const urlX = '?import=https%3A%2F%2Fpobb.in%2FbuildX';
    const sigX = computeUrlImportSignature(urlX, '');
    const buildA = { ...createEmptyBuild('poe2'), id: 'build-a-from-url-x', name: 'Build A (URL X)' };
    const buildY = { ...createEmptyBuild('poe1'), id: 'build-y-tab-b', name: 'Tab B Unrelated Draft Y' };
    const buildZ = { ...createEmptyBuild('poe2'), id: 'build-z-other', name: 'Different Persisted Build Z' };

    // 1. Tab A imports URL X -> writes sessionStorage sig + localStorage { sig, buildId: buildA.id }
    localMem.setItem('webpob_state_v1', JSON.stringify({ build: buildA, locale: 'zh-CN' }));
    writeTabDraft(buildA, 'zh-CN');
    markUrlImported(sigX, buildA.id);
    expect(shouldSkipAlreadyImportedUrl(urlX, '')).toBe(true);

    // 2. Tab B has its OWN sessionStorage (unrelated tabDraft Y, no session import signature for X),
    //    while sharing localStorage with Tab A -> opening URL X in Tab B MUST NOT be skipped!
    const tabBSession = createMemoryStorage();
    vi.stubGlobal('sessionStorage', tabBSession);
    writeTabDraft(buildY, 'zh-CN');
    expect(shouldSkipAlreadyImportedUrl(urlX, '')).toBe(false);

    // 3. Tab A loses sessionStorage on F5 / mobile reload while localStorage still holds buildA -> MUST be skipped!
    const wipedSession = createMemoryStorage();
    vi.stubGlobal('sessionStorage', wipedSession);
    expect(readTabDraft()).toBeNull();
    expect(shouldSkipAlreadyImportedUrl(urlX, '')).toBe(true);

    // 4. If localStorage was later replaced by a different build Z -> MUST NOT be skipped even with empty sessionStorage!
    localMem.setItem('webpob_state_v1', JSON.stringify({ build: buildZ, locale: 'zh-CN' }));
    expect(shouldSkipAlreadyImportedUrl(urlX, '')).toBe(false);
  });

  it('Finding #1 support: writes synchronous before-replace localStorage rescue, surfaces & migrates it, and cleans up on IDB commit/delete/clear', async () => {
    const rev0 = getDraftSnapshotRevision();
    const buildPrev = { ...createEmptyBuild('poe2'), id: 'prev-build', name: 'Pre-Replace Precious Build', level: 94 };

    // 1. Synchronous write to localStorage rescue slot while IDB is offline
    fakeIdb.options.failOpen = true;
    expect(writeBeforeReplaceRescue(buildPrev, 'zh-CN')).toBe(true);
    expect(getDraftSnapshotRevision()).toBe(rev0 + 1);

    const readBack = readBeforeReplaceRescue();
    expect(readBack).not.toBeNull();
    expect(localMem.getItem(`${BEFORE_REPLACE_RESCUE_PREFIX}${readBack!.id}`)).not.toBeNull();
    expect(readBack?.reason).toBe('before-replace');
    expect(readBack?.slotType).toBe('history');
    expect(readBack?.durable).toBe(true);
    expect(readBack?.buildName).toBe('Pre-Replace Precious Build');

    // 2. While IDB is offline, listDraftSnapshots() surfaces the rescue record as durable: true
    const offlineList = await listDraftSnapshots();
    expect(offlineList).toHaveLength(1);
    expect(offlineList[0]!.durable).toBe(true);
    expect(offlineList[0]!.buildName).toBe('Pre-Replace Precious Build');

    // 3. When IDB comes back online, listDraftSnapshots() migrates it durably into IDB and clears LS rescue key
    fakeIdb.options.failOpen = false;
    const onlineList = await listDraftSnapshots();
    expect(onlineList).toHaveLength(1);
    expect(onlineList[0]!.durable).toBe(true);
    expect(onlineList[0]!.buildName).toBe('Pre-Replace Precious Build');
    expect(readBeforeReplaceRescue()).toBeNull();

    // 4. When saveDraftSnapshot(build, 'before-replace') commits to IDB, matching LS rescue key is cleared with no duplicate
    const buildPrev2 = { ...createEmptyBuild('poe1'), id: 'prev-build-2', name: 'Pre-Replace Build 2', level: 89 };
    expect(writeBeforeReplaceRescue(buildPrev2, 'en')).toBe(true);
    expect(readBeforeReplaceRescue()).not.toBeNull();
    await saveDraftSnapshot(buildPrev2, 'before-replace', { locale: 'en' });
    expect(readBeforeReplaceRescue()).toBeNull();
    const afterCommitList = await listDraftSnapshots();
    expect(afterCommitList.filter((r) => r.buildName === 'Pre-Replace Build 2')).toHaveLength(1);

    // 5. deleteDraftSnapshot(rescueId) removes LS rescue key cleanly even if IDB is offline
    const buildPrev3 = { ...createEmptyBuild('poe2'), id: 'prev-build-3', name: 'Rescue To Delete', level: 80 };
    fakeIdb.options.failOpen = true;
    expect(writeBeforeReplaceRescue(buildPrev3, 'zh-CN')).toBe(true);
    const rescue3 = readBeforeReplaceRescue()!;
    expect(await deleteDraftSnapshot(rescue3.id)).toBe(true);
    expect(readBeforeReplaceRescue()).toBeNull();

    // 6. clearDraftSnapshots() clears LS rescue key cleanly
    fakeIdb.options.failOpen = false;
    expect(writeBeforeReplaceRescue(buildPrev3, 'zh-CN')).toBe(true);
    expect(readBeforeReplaceRescue()).not.toBeNull();
    expect(await clearDraftSnapshots()).toBe(true);
    expect(readBeforeReplaceRescue()).toBeNull();
    clearBeforeReplaceRescue();
  });

  it('Round-2 H1: preserves multiple before-replace rescues (A -> B -> C) across offline cold restart, bounds to 5, evicts oldest on quota, and cleans keys selectively', async () => {
    fakeIdb.options.failOpen = true;

    const buildA = { ...createEmptyBuild('poe2'), id: 'build-a', name: 'Rescue Build A', level: 81 };
    const buildB = { ...createEmptyBuild('poe2'), id: 'build-b', name: 'Rescue Build B', level: 88 };
    const buildC = { ...createEmptyBuild('poe1'), id: 'build-c', name: 'Rescue Build C', level: 94 };

    // Continuous A -> B -> C replacements while IDB is completely offline
    expect(writeBeforeReplaceRescue(buildA, 'zh-CN')).toBe(true);
    expect(writeBeforeReplaceRescue(buildB, 'zh-CN')).toBe(true);
    // Re-writing same fingerprint B updates in place without consuming a second slot
    expect(writeBeforeReplaceRescue(buildB, 'en')).toBe(true);

    // Seed a corrupt key alongside valid rescues to verify isolation
    localMem.setItem(`${BEFORE_REPLACE_RESCUE_PREFIX}corrupt_key`, '{not-valid-json');

    // Simulate cold reload (reset module memory state, keep localStorage intact, IDB still offline)
    resetDraftAutosaveInternalStateForTest();

    const rescuesAfterColdReload = readAllBeforeReplaceRescues();
    expect(rescuesAfterColdReload.map((r) => r.buildName)).toEqual([
      'Rescue Build B',
      'Rescue Build A',
    ]);
    expect(rescuesAfterColdReload[0]!.locale).toBe('en');

    const offlineListed = await listDraftSnapshots();
    expect(offlineListed.map((r) => r.buildName)).toEqual(['Rescue Build B', 'Rescue Build A']);
    expect(offlineListed.every((r) => r.durable === true)).toBe(true);

    // readLatestDurableRecoverySnapshot surfaces durable LS rescue even when IDB is offline
    const durableOffline = await readLatestDurableRecoverySnapshot('poe2');
    expect(durableOffline?.buildName).toBe('Rescue Build B');
    expect(durableOffline?.durable).toBe(true);

    // Deleting A's rescue removes ONLY A's key, keeping B intact
    const rescueA = rescuesAfterColdReload.find((r) => r.buildName === 'Rescue Build A')!;
    expect(await deleteDraftSnapshot(rescueA.id)).toBe(true);
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual(['Rescue Build B']);

    // Re-add A and test bounded MAX_RESCUE_RECORDS (5): writing 7 distinct rescues keeps only newest 5
    clearBeforeReplaceRescue();
    for (let i = 1; i <= MAX_RESCUE_RECORDS + 2; i++) {
      expect(
        writeBeforeReplaceRescue(
          { ...createEmptyBuild('poe2'), id: `bounded-${i}`, name: `Bounded Rescue #${i}`, level: 50 + i },
          'zh-CN',
        ),
      ).toBe(true);
    }
    const boundedRescues = readAllBeforeReplaceRescues();
    expect(boundedRescues).toHaveLength(MAX_RESCUE_RECORDS);
    expect(boundedRescues.map((r) => r.buildName)).toEqual([
      'Bounded Rescue #7',
      'Bounded Rescue #6',
      'Bounded Rescue #5',
      'Bounded Rescue #4',
      'Bounded Rescue #3',
    ]);

    // Legacy single-key entry is still readable and cleaned on clearBeforeReplaceRescue()
    clearBeforeReplaceRescue();
    localMem.setItem(
      BEFORE_REPLACE_RESCUE_STORAGE_KEY,
      JSON.stringify({
        id: 'legacy_rescue_1',
        savedAt: 1_700_000_000_001,
        reason: 'before-replace',
        slotType: 'history',
        game: 'poe1',
        buildId: buildC.id,
        buildName: buildC.name,
        classId: buildC.classId,
        ascendancyId: buildC.ascendancyId,
        level: buildC.level,
        allocatedCount: buildC.tree.allocatedNodeIds.length,
        itemCount: 0,
        fingerprint: computeBuildFingerprint(buildC),
        locale: 'en',
        durable: true,
        build: buildC,
      }),
    );
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual(['Rescue Build C']);

    // QuotaExceededError on setItem evicts oldest rescue key(s) one by one and retries!
    const quotaMap = new Map<string, string>();
    const quotaStorage: Storage = {
      get length() {
        return quotaMap.size;
      },
      clear: () => quotaMap.clear(),
      getItem: (k: string) => quotaMap.get(k) ?? null,
      key: (i: number) => [...quotaMap.keys()][i] ?? null,
      removeItem: (k: string) => {
        quotaMap.delete(k);
      },
      setItem: (k: string, v: string) => {
        // Allow at most 2 keys simultaneously
        if (!quotaMap.has(k) && quotaMap.size >= 2) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        quotaMap.set(k, String(v));
      },
    };
    vi.stubGlobal('localStorage', quotaStorage);

    expect(writeBeforeReplaceRescue(buildA, 'zh-CN')).toBe(true);
    expect(writeBeforeReplaceRescue(buildB, 'zh-CN')).toBe(true);
    expect(writeBeforeReplaceRescue(buildC, 'en')).toBe(true);
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual([
      'Rescue Build C',
      'Rescue Build B',
    ]);

    // When IDB comes back online and saveDraftSnapshot(B, 'before-replace') commits,
    // both B and C are durably stored in IDB and their LS keys are cleaned without duplicates
    vi.stubGlobal('localStorage', localMem);
    clearBeforeReplaceRescue();
    expect(writeBeforeReplaceRescue(buildA, 'zh-CN')).toBe(true);
    expect(writeBeforeReplaceRescue(buildB, 'zh-CN')).toBe(true);

    fakeIdb.options.failOpen = false;
    const committedB = await saveDraftSnapshot(buildB, 'before-replace', { locale: 'zh-CN' });
    expect(committedB?.durable).toBe(true);
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);
    const finalList = await listDraftSnapshots();
    expect(finalList.map((r) => r.buildName)).toEqual(['Rescue Build B', 'Rescue Build A']);
    expect(finalList.every((r) => r.durable === true)).toBe(true);
  });

  it('Round-2 M3: rescue migration obeys IDB __meta_clear_epoch__ inside readwrite tx and never resurrects cleared rescues', async () => {
    const base = createEmptyBuild('poe2');
    const snapStore = fakeIdb.stores.get('snapshots')!;

    // 1. Write rescue while IDB is offline (epoch 0)
    fakeIdb.options.failOpen = true;
    const staleRescueBuild = { ...base, id: 'stale-rescue', name: 'Stale Pre-Clear Rescue', level: 82 };
    expect(writeBeforeReplaceRescue(staleRescueBuild, 'zh-CN')).toBe(true);
    const staleRescue = readBeforeReplaceRescue()!;
    expect(staleRescue.buildName).toBe('Stale Pre-Clear Rescue');

    // 2. Another tab calls clearDraftSnapshots() on IDB -> bumps __meta_clear_epoch__
    fakeIdb.options.failOpen = false;
    const prevMeta = snapStore.get(CLEAR_EPOCH_META_ID) as { epoch: number; savedAt: number } | undefined;
    for (const key of [...snapStore.keys()]) {
      if (key !== CLEAR_EPOCH_META_ID) snapStore.delete(key);
    }
    snapStore.set(CLEAR_EPOCH_META_ID, {
      id: CLEAR_EPOCH_META_ID,
      epoch: (prevMeta?.epoch ?? 0) + 1,
      savedAt: Math.max(Date.now(), (prevMeta?.savedAt ?? 0) + 1, staleRescue.savedAt + 1),
    });

    // readLatestDurableRecoverySnapshot MUST check clearMeta and discard obsolete rescue!
    expect(await readLatestDurableRecoverySnapshot()).toBeNull();
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);

    // 3. Race test: rescue exists, migration is suspended opening IDB while another tab clears IDB!
    resetDraftAutosaveInternalStateForTest();
    localMem.clear();
    // Seed current IDB clear epoch = 1
    const epoch1SavedAt = Date.now() - 10_000;
    snapStore.clear();
    snapStore.set(CLEAR_EPOCH_META_ID, {
      id: CLEAR_EPOCH_META_ID,
      epoch: 1,
      savedAt: epoch1SavedAt,
    });
    // Sync knownClearEpoch = 1 via listDraftSnapshots()
    expect(await listDraftSnapshots()).toHaveLength(0);

    // Write rescue R1 at epoch 1
    const raceRescueBuild = { ...base, id: 'race-rescue', name: 'In-Flight Cleared Rescue', level: 85 };
    expect(writeBeforeReplaceRescue(raceRescueBuild, 'zh-CN')).toBe(true);
    const raceRescue = readBeforeReplaceRescue()!;

    // Allow listDraftSnapshots()'s initial readonly read to complete, then suspend
    // migrateRescuesToIdb()'s openDraftDb() call via hangOpen while another tab clears IDB!
    const openCountBefore = fakeIdb.openCount;
    let armedHangOnNextOpen = false;
    fakeIdb.options.onTxStart = (mode) => {
      if (mode === 'readonly' && !armedHangOnNextOpen) {
        armedHangOnNextOpen = true;
        fakeIdb.options.hangOpen = true;
      }
      return undefined;
    };

    const listPromise = listDraftSnapshots();
    await vi.waitFor(() => expect(fakeIdb.openCount).toBe(openCountBefore + 2));

    // While rescue migration is suspended opening IDB, another tab clears IDB (bumping epoch -> 2)
    snapStore.set(CLEAR_EPOCH_META_ID, {
      id: CLEAR_EPOCH_META_ID,
      epoch: 2,
      savedAt: Math.max(Date.now(), raceRescue.savedAt + 100),
    });

    // Resume migration openDraftDb() -> readwrite tx MUST read updated __meta_clear_epoch__ (2),
    // discard R1 (epoch 1 < 2), delete its LS key, and NEVER write R1 to IDB!
    fakeIdb.options.hangOpen = false;
    fakeIdb.options.onTxStart = undefined;
    fakeIdb.resolveLateOpens();

    const listedAfterRace = await listPromise;
    expect(listedAfterRace).toHaveLength(0);
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);
    expect(await readLatestDurableRecoverySnapshot()).toBeNull();

    // Verify IDB store has ONLY the meta record (zero resurrected snapshots!)
    const nonMetaKeys = [...snapStore.keys()].filter((k) => k !== CLEAR_EPOCH_META_ID);
    expect(nonMetaKeys).toHaveLength(0);

    // 4. A fresh rescue written AFTER the clear (epoch 2, savedAt > meta.savedAt) migrates cleanly!
    const postClearBuild = { ...base, id: 'post-clear-rescue', name: 'Post-Clear Fresh Rescue', level: 96 };
    expect(writeBeforeReplaceRescue(postClearBuild, 'en')).toBe(true);
    const listedPostClear = await listDraftSnapshots();
    expect(listedPostClear.map((r) => r.buildName)).toEqual(['Post-Clear Fresh Rescue']);
    expect(listedPostClear[0]!.durable).toBe(true);
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);
  });

  it('P0-1: never treats volatile latest_recovery_${game} as durable history backup for before-replace rescues, and delegates list cleanup to serialized migration', async () => {
    const base = createEmptyBuild('poe2');
    const t0 = 1_700_000_000_000;

    // 1. Create initial history V0, then rapid autosave V1 (ONLY in volatile latest_recovery_poe2, NO history row!)
    const v0 = { ...base, id: 'p0-build', name: 'V0 History', level: 70 };
    const v1 = { ...base, id: 'p0-build', name: 'V1 Latest Only', level: 75 };
    const v2 = { ...base, id: 'p0-build-new', name: 'V2 Replacement', level: 90 };

    const r0 = await saveDraftSnapshot(v0, 'autosave', { now: t0 });
    const r1 = await saveDraftSnapshot(v1, 'autosave', { now: t0 + 2_500 });
    expect(r0?.slotType).toBe('history');
    expect(r1?.slotType).toBe('latest');

    // 2. Write synchronous LS rescue for V1, then immediately autosave replacement V2 into IDB
    expect(writeBeforeReplaceRescue(v1, 'zh-CN')).toBe(true);
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual(['V1 Latest Only']);

    const r2 = await saveDraftSnapshot(v2, 'autosave', { now: t0 + 5_000 });
    expect(r2?.durable).toBe(true);
    // LS rescue was promoted into durable IDB HISTORY before latest_recovery_poe2 was overwritten!
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);

    const listed = await listDraftSnapshots();
    const v1History = listed.find((r) => r.buildName === 'V1 Latest Only');
    expect(v1History).toBeDefined();
    expect(v1History?.slotType).toBe('history');
    expect(v1History?.reason).toBe('before-replace');
    expect(v1History?.durable).toBe(true);
    expect(listed.map((r) => r.buildName)).toContain('V2 Replacement');
    expect(listed.map((r) => r.buildName)).toContain('V0 History');

    // 3. listDraftSnapshots() when V3 is ONLY in latest_recovery_poe2 + LS rescue, and IDB readwrite fails:
    //    MUST NOT delete LS rescue outside snapshotWriteQueue and mergeRescueIntoList MUST keep surfacing V3!
    await clearDraftSnapshots();
    const v3Base = { ...base, id: 'p0-build-3', name: 'V3 Base', level: 60 };
    const v3Edit = { ...base, id: 'p0-build-3', name: 'V3 Volatile Latest', level: 65 };
    await saveDraftSnapshot(v3Base, 'autosave', { now: t0 + 10_000 });
    const latestV3 = await saveDraftSnapshot(v3Edit, 'autosave', { now: t0 + 12_500 });
    expect(latestV3?.slotType).toBe('latest');
    expect(writeBeforeReplaceRescue(v3Edit, 'zh-CN')).toBe(true);

    fakeIdb.options.failReadwriteTx = true;
    const listedWhenWriteFails = await listDraftSnapshots();
    // Rescue key MUST remain in localStorage because readwrite tx failed!
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual(['V3 Volatile Latest']);
    // mergeRescueIntoList surfaces the durable before-replace history record despite volatile latest_recovery_poe2
    const surfacedV3 = listedWhenWriteFails.find((r) => r.buildName === 'V3 Volatile Latest');
    expect(surfacedV3?.slotType).toBe('history');
    expect(surfacedV3?.reason).toBe('before-replace');
    expect(surfacedV3?.durable).toBe(true);

    // 4. Once readwrite tx recovers, listDraftSnapshots() migrates V3 into a durable IDB history row and cleans LS key in tx.oncomplete
    fakeIdb.options.failReadwriteTx = false;
    const listedAfterRecover = await listDraftSnapshots();
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);
    const snapStore = fakeIdb.stores.get('snapshots')!;
    const durableV3History = [...snapStore.values()].find(
      (r) =>
        (r as { id?: string; slotType?: string; buildName?: string }).id !== CLEAR_EPOCH_META_ID &&
        (r as { slotType?: string }).slotType === 'history' &&
        (r as { buildName?: string }).buildName === 'V3 Volatile Latest',
    );
    expect(durableV3History).toBeDefined();
    expect(listedAfterRecover.find((r) => r.buildName === 'V3 Volatile Latest')?.slotType).toBe(
      'history',
    );

    // 5. Even if a rescue IS already covered by durable history in IDB, listDraftSnapshots() MUST NOT
    //    delete LS keys directly when readwrite tx fails (serialized cleanup only in tx.oncomplete)
    expect(writeBeforeReplaceRescue(v3Base, 'zh-CN')).toBe(true);
    fakeIdb.options.failReadwriteTx = true;
    await listDraftSnapshots();
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual(['V3 Base']);

    fakeIdb.options.failReadwriteTx = false;
    await listDraftSnapshots();
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);
  });

  it('P0-2: writes stale sentinel on tabDraft QuotaExceededError, exports isValidBuild, and exposes readTabDraftStaleAt', () => {
    const v1 = { ...createEmptyBuild('poe2'), id: 'tab-v1', name: 'Older V1 Draft', level: 55 };
    const v2 = { ...createEmptyBuild('poe2'), id: 'tab-v2', name: 'Newer V2 Draft', level: 95 };

    expect(isValidBuild(v1)).toBe(true);
    expect(isValidBuild(null)).toBe(false);
    expect(isValidBuild({ game: 'poe2' })).toBe(false);
    expect(isValidBuild({ game: 'invalid', tree: { allocatedNodeIds: [] } })).toBe(false);

    // 1. Initial V1 succeeds
    const map = new Map<string, string>();
    let maxBytes = Number.POSITIVE_INFINITY;
    const boundedSession: Storage = {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => map.get(k) ?? null,
      key: (i: number) => [...map.keys()][i] ?? null,
      removeItem: (k: string) => {
        map.delete(k);
      },
      setItem: (k: string, v: string) => {
        if (String(v).length > maxBytes) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        map.set(k, String(v));
      },
    };
    vi.stubGlobal('sessionStorage', boundedSession);

    expect(writeTabDraft(v1, 'zh-CN', { savedAt: 1_000 })).toBe(true);
    expect(readTabDraft()?.build.name).toBe('Older V1 Draft');
    expect(readTabDraftStaleAt()).toBeNull();

    // 2. Quota tightens so full V2 fails, while tiny stale sentinel succeeds -> V1 is purged and replaced by sentinel!
    maxBytes = 100;
    expect(writeTabDraft(v2, 'zh-CN', { savedAt: 2_500 })).toBe(false);
    expect(readTabDraft()).toBeNull();
    expect(readTabDraftStaleAt()).toBe(2_500);
    expect(JSON.parse(boundedSession.getItem(TAB_DRAFT_STORAGE_KEY)!)).toEqual({
      __stale: true,
      savedAt: 2_500,
    });

    // 3. clearTabDraft removes sentinel cleanly
    clearTabDraft();
    expect(readTabDraftStaleAt()).toBeNull();

    // 4. Even if sentinel write ALSO throws, stale V1 is still removed and writeTabDraft returns false safely
    maxBytes = Number.POSITIVE_INFINITY;
    expect(writeTabDraft(v1, 'zh-CN', { savedAt: 3_000 })).toBe(true);
    maxBytes = 0;
    expect(writeTabDraft(v2, 'zh-CN', { savedAt: 4_000 })).toBe(false);
    expect(readTabDraft()).toBeNull();
    expect(readTabDraftStaleAt()).toBeNull();
  });

  it('P1-2 & P2-5: promotes online cross-build latest_recovery_${game} displacement, scopes 2m interval by (game, buildId), supports skipLatestSlot, and tolerates backward clock skew', async () => {
    const baseA = { ...createEmptyBuild('poe2'), id: 'multi-tab-a', name: 'Tab A', level: 70 };
    const baseB = { ...createEmptyBuild('poe2'), id: 'multi-tab-b', name: 'Tab B', level: 80 };
    const t0 = 1_700_000_000_000;

    // 1. Online cross-build displacement promotes Tab A's volatile latest edit to durable history
    await saveDraftSnapshot({ ...baseA, name: 'Tab A v1' }, 'autosave', { now: t0 });
    const a2 = await saveDraftSnapshot({ ...baseA, name: 'Tab A v2 Unsaved History', level: 72 }, 'autosave', {
      now: t0 + 2_500,
    });
    expect(a2?.slotType).toBe('latest');

    // Tab B saves a different buildId for the same game ('poe2')
    const b1 = await saveDraftSnapshot({ ...baseB, name: 'Tab B v1', level: 81 }, 'autosave', {
      now: t0 + 5_000,
    });
    expect(b1?.slotType).toBe('history');

    const listedAfterCrossTab = await listDraftSnapshots();
    const promotedA2 = listedAfterCrossTab.find((r) => r.buildName === 'Tab A v2 Unsaved History');
    expect(promotedA2).toBeDefined();
    expect(promotedA2?.slotType).toBe('history');
    expect(promotedA2?.durable).toBe(true);

    // 2. Per-(game, buildId) 2-minute history interval prevents Tab B from starving Tab A!
    // Tab B saves at t0 + 110_000 (just 10s before Tab A's 2-minute mark)
    await saveDraftSnapshot({ ...baseB, name: 'Tab B v2', level: 82 }, 'autosave', {
      now: t0 + 110_000,
    });
    // Tab A's last history was A2 at t0 + 2_500 -> at t0 + 2_500 + HISTORY_MIN_INTERVAL_MS, Tab A MUST get a new history checkpoint!
    const a3 = await saveDraftSnapshot({ ...baseA, name: 'Tab A v3 After 2m', level: 74 }, 'autosave', {
      now: t0 + 2_500 + HISTORY_MIN_INTERVAL_MS,
    });
    expect(a3?.slotType).toBe('history');
    expect(a3?.buildName).toBe('Tab A v3 After 2m');

    // 3. skipLatestSlot: true writes history checkpoint WITHOUT overwriting latest_recovery_poe2
    const copyBuild = { ...createEmptyBuild('poe2'), id: 'library-copy-1', name: 'Saved Copy', level: 99 };
    const copyRes = await saveDraftSnapshot(copyBuild, 'manual', {
      now: t0 + 300_000,
      skipLatestSlot: true,
    });
    expect(copyRes?.slotType).toBe('history');
    expect(copyRes?.buildName).toBe('Saved Copy');

    const rawLatestOnline = fakeIdb.stores
      .get('snapshots')!
      .get(`${LATEST_RECOVERY_ID_PREFIX}poe2`) as { buildName?: string } | undefined;
    expect(rawLatestOnline?.buildName).toBe('Tab A v3 After 2m');

    // Also verify skipLatestSlot: true in offline memory fallback does not clobber memory latest slot
    fakeIdb.options.failOpen = true;
    const offlineActive = { ...baseA, name: 'Offline Active Latest', level: 76 };
    await saveDraftSnapshot(offlineActive, 'autosave', { now: t0 + 310_000 });
    const offlineCopy = { ...createEmptyBuild('poe2'), id: 'offline-copy', name: 'Offline Copy', level: 98 };
    const offlineCopyRes = await saveDraftSnapshot(offlineCopy, 'manual', {
      now: t0 + 320_000,
      skipLatestSlot: true,
    });
    expect(offlineCopyRes?.slotType).toBe('history');
    expect(offlineCopyRes?.durable).toBe(false);
    const offlineListed = await listDraftSnapshots();
    expect(offlineListed.some((r) => r.buildName === 'Offline Active Latest')).toBe(true);
    expect(offlineListed.some((r) => r.buildName === 'Offline Copy')).toBe(true);

    // 4. Backward clock skew (P2-5): now < refHistory.savedAt still creates a history checkpoint instead of freezing
    fakeIdb.options.failOpen = false;
    await clearDraftSnapshots();
    const skewBase = { ...createEmptyBuild('poe1'), id: 'clock-skew-build', name: 'Clock Skew v1', level: 85 };
    const skewT0 = 1_700_000_500_000;
    const s1 = await saveDraftSnapshot(skewBase, 'autosave', { now: skewT0 });
    expect(s1?.slotType).toBe('history');

    const s2 = await saveDraftSnapshot({ ...skewBase, name: 'Clock Skew v2', level: 86 }, 'autosave', {
      now: skewT0 - 60_000,
    });
    expect(s2?.slotType).toBe('history');
    expect(s2?.buildName).toBe('Clock Skew v2');
  });

  it('P1-3: preserves post-clear offline memory drafts when Tab B reads clear epoch from localStorage', async () => {
    const base = createEmptyBuild('poe2');

    // 1. Tab A saves then clears snapshots (persisting clear epoch + savedAt to BOTH IDB and localStorage)
    await saveDraftSnapshot({ ...base, name: 'Pre-Clear Build', level: 70 }, 'manual');
    expect(await clearDraftSnapshots()).toBe(true);

    // 2. Simulate Tab B with fresh in-memory clear state (knownClearEpoch = 0) sharing localStorage + IDB
    resetDraftAutosaveInternalStateForTest();

    // 3. Tab B goes offline and saves a brand-new post-clear draft
    fakeIdb.options.failOpen = true;
    const postClear = { ...base, id: 'tab-b-post-clear', name: 'Tab B Post-Clear Offline Edit', level: 93 };
    const memSaved = await saveDraftSnapshot(postClear, 'manual');
    expect(memSaved?.durable).toBe(false);

    // 4. Tab B reconnects to IDB -> post-clear offline draft MUST migrate durably (NOT be discarded!)
    fakeIdb.options.failOpen = false;
    const listed = await listDraftSnapshots();
    expect(listed.map((r) => r.buildName)).toEqual(['Tab B Post-Clear Offline Edit']);
    expect(listed[0]!.durable).toBe(true);
  });

  it('P1-5 & P2-5: skips corrupt IDB rows, normalizes legacy rows, fails fast on IDB callback throws, resolves coalesced waiters on error, and closes DB on versionchange', async () => {
    const validBuild = {
      ...createEmptyBuild('poe2'),
      id: 'legacy-valid',
      name: 'Legacy Minimal Build',
      level: 88,
    };
    const snapStore = fakeIdb.stores.get('snapshots')!;
    // Corrupt rows + minimal valid legacy row omitting optional fields
    snapStore.set('empty-id', { id: '   ', savedAt: 1_000, build: validBuild });
    snapStore.set('nan-saved-at', { id: 'nan-saved-at', savedAt: Number.NaN, build: validBuild });
    snapStore.set('corrupt-build', { id: 'corrupt-build', savedAt: 2_000, build: { game: 'poe2' } });
    snapStore.set('null-row', null);
    snapStore.set('legacy_min', {
      id: 'legacy_min',
      savedAt: 1_700_000_000_500,
      build: validBuild,
    });

    const listed = await listDraftSnapshots();
    expect(listed).toHaveLength(1);
    expect(listed[0]!.id).toBe('legacy_min');
    expect(listed[0]!.game).toBe('poe2');
    expect(listed[0]!.buildName).toBe('Legacy Minimal Build');
    expect(listed[0]!.fingerprint).toBe(computeBuildFingerprint(validBuild));
    expect(listed[0]!.allocatedCount).toBe(validBuild.tree.allocatedNodeIds.length);
    expect(listed[0]!.itemCount).toBe(0);
    expect(listed[0]!.durable).toBe(true);

    // P2-5: openDraftDb attaches db.onversionchange which closes DB cleanly
    expect(typeof fakeIdb.lastOpenedDb?.onversionchange).toBe('function');
    const closedBefore = fakeIdb.closedDbCount;
    fakeIdb.lastOpenedDb?.onversionchange?.({} as IDBVersionChangeEvent);
    expect(fakeIdb.closedDbCount).toBe(closedBefore + 1);

    // P1-5: synchronous throw inside IDB onsuccess callback fails fast (no 5s stall) and falls back cleanly
    fakeIdb.options.throwOnPut = true;
    const startMs = Date.now();
    const fastFallback = await saveDraftSnapshot(
      { ...validBuild, id: 'throw-put-test', name: 'Fast Fallback On Throw' },
      'autosave',
    );
    expect(Date.now() - startMs).toBeLessThan(1_000);
    expect(fastFallback?.durable).toBe(false);
    expect(fastFallback?.buildName).toBe('Fast Fallback On Throw');
    fakeIdb.options.throwOnPut = false;

    // P1-5: coalesced autosave waiters ALWAYS resolve (even if clone/storage throws unexpectedly)
    const circularSafe = { ...createEmptyBuild('poe2'), id: 'coalesce-safe', name: 'Coalesced Safe' };
    const origStructuredClone = globalThis.structuredClone;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let enteredResolve!: () => void;
    const entered = new Promise<void>((r) => {
      enteredResolve = r;
    });
    let blockedOnce = false;
    fakeIdb.options.onTxStart = (mode) => {
      if (mode === 'readwrite' && !blockedOnce) {
        blockedOnce = true;
        enteredResolve();
        return firstGate;
      }
      return undefined;
    };

    const p0 = saveDraftSnapshot({ ...validBuild, name: 'Blocker' }, 'manual');
    await entered;
    const pWait1 = saveDraftSnapshot(circularSafe, 'autosave');
    const pWait2 = saveDraftSnapshot(circularSafe, 'autosave');

    // Force an error inside executeWriteSnapshot/run by making structuredClone throw once when coalesced slot executes
    let shouldThrowClone = true;
    vi.stubGlobal('structuredClone', (val: unknown) => {
      if (shouldThrowClone && (val as { id?: string })?.id === 'coalesce-safe') {
        shouldThrowClone = false;
        throw new Error('Simulated unexpected clone failure');
      }
      return origStructuredClone(val);
    });

    fakeIdb.options.onTxStart = undefined;
    releaseFirst();
    const [, w1, w2] = await Promise.all([p0, pWait1, pWait2]);
    vi.stubGlobal('structuredClone', origStructuredClone);
    // Both waiters resolved cleanly (never hung!)
    expect(w1 === null || w1.buildName === 'Coalesced Safe').toBe(true);
    expect(w2 === null || w2.buildName === 'Coalesced Safe').toBe(true);
  });

  it('P1-6: reclaims corrupt rescue keys before evicting valid siblings and rolls back evicted rescues if quota still fails', () => {
    const buildA = { ...createEmptyBuild('poe2'), id: 'q-a', name: 'Valid Rescue A', level: 80 };
    const buildB = { ...createEmptyBuild('poe2'), id: 'q-b', name: 'Valid Rescue B', level: 85 };

    // 1. Corrupt key is reclaimed FIRST on QuotaExceededError, preserving valid sibling A!
    const keyBoundedMap = new Map<string, string>();
    const keyBoundedStorage: Storage = {
      get length() {
        return keyBoundedMap.size;
      },
      clear: () => keyBoundedMap.clear(),
      getItem: (k: string) => keyBoundedMap.get(k) ?? null,
      key: (i: number) => [...keyBoundedMap.keys()][i] ?? null,
      removeItem: (k: string) => {
        keyBoundedMap.delete(k);
      },
      setItem: (k: string, v: string) => {
        if (!keyBoundedMap.has(k) && keyBoundedMap.size >= 2) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        keyBoundedMap.set(k, String(v));
      },
    };
    vi.stubGlobal('localStorage', keyBoundedStorage);

    expect(writeBeforeReplaceRescue(buildA, 'zh-CN')).toBe(true);
    keyBoundedMap.set(`${BEFORE_REPLACE_RESCUE_PREFIX}corrupt_garbage`, '{broken-json');
    expect(writeBeforeReplaceRescue(buildB, 'zh-CN')).toBe(true);
    expect(keyBoundedMap.has(`${BEFORE_REPLACE_RESCUE_PREFIX}corrupt_garbage`)).toBe(false);
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual([
      'Valid Rescue B',
      'Valid Rescue A',
    ]);

    // 2. If setItem STILL fails after exhausting all evictions, evicted rescues are restored newest-first!
    const byteMap = new Map<string, string>();
    const totalChars = () => [...byteMap.values()].reduce((sum, v) => sum + v.length, 0);
    const MAX_CHARS = 8_000;
    const byteBoundedStorage: Storage = {
      get length() {
        return byteMap.size;
      },
      clear: () => byteMap.clear(),
      getItem: (k: string) => byteMap.get(k) ?? null,
      key: (i: number) => [...byteMap.keys()][i] ?? null,
      removeItem: (k: string) => {
        byteMap.delete(k);
      },
      setItem: (k: string, v: string) => {
        const prevLen = byteMap.get(k)?.length ?? 0;
        if (totalChars() - prevLen + String(v).length > MAX_CHARS) {
          throw new DOMException('QuotaExceededError', 'QuotaExceededError');
        }
        byteMap.set(k, String(v));
      },
    };
    vi.stubGlobal('localStorage', byteBoundedStorage);

    expect(writeBeforeReplaceRescue(buildA, 'zh-CN')).toBe(true);
    expect(writeBeforeReplaceRescue(buildB, 'zh-CN')).toBe(true);

    const giantBuild = {
      ...createEmptyBuild('poe2'),
      id: 'q-giant',
      name: 'Giant Unfittable Build',
      notes: 'X'.repeat(MAX_CHARS + 500),
    };
    expect(writeBeforeReplaceRescue(giantBuild, 'zh-CN')).toBe(false);
    // Both previously evicted valid rescues MUST be restored!
    expect(readAllBeforeReplaceRescues().map((r) => r.buildName)).toEqual([
      'Valid Rescue B',
      'Valid Rescue A',
    ]);
  });

  it('P2-1 & P2-2: tracks clear/delete revision separately from writes, allows deleting offline non-durable memory drafts, and deletes matching-fingerprint LS rescues on online delete', async () => {
    const revStart = getDraftClearAndDeleteRevision();
    const buildA = { ...createEmptyBuild('poe2'), id: 'p2-a', name: 'P2 Build A', level: 82 };

    // Normal writes MUST NOT increment getDraftClearAndDeleteRevision()
    const savedA = await saveDraftSnapshot(buildA, 'manual');
    expect(savedA).not.toBeNull();
    expect(writeBeforeReplaceRescue(buildA, 'zh-CN')).toBe(true);
    expect(getDraftClearAndDeleteRevision()).toBe(revStart);

    // Online delete of IDB record ALSO deletes any LS rescue with the SAME fingerprint (even different id!)
    expect(readAllBeforeReplaceRescues()).toHaveLength(1);
    expect(await deleteDraftSnapshot(savedA!.id)).toBe(true);
    expect(readAllBeforeReplaceRescues()).toHaveLength(0);
    expect(getDraftClearAndDeleteRevision()).toBe(revStart + 1);

    // Offline delete of a non-durable in-memory record removes it, notifies listeners, increments revision, and returns true!
    fakeIdb.options.failOpen = true;
    const offlineBuild = { ...createEmptyBuild('poe1'), id: 'p2-offline', name: 'Offline Memory Draft', level: 74 };
    const memRec = await saveDraftSnapshot(offlineBuild, 'manual');
    expect(memRec?.durable).toBe(false);
    expect(getDraftClearAndDeleteRevision()).toBe(revStart + 1);

    let notified = 0;
    const unsub = subscribeDraftSnapshotsChanged(() => {
      notified += 1;
    });
    expect(await deleteDraftSnapshot(memRec!.id)).toBe(true);
    unsub();
    expect(notified).toBe(1);
    expect(getDraftClearAndDeleteRevision()).toBe(revStart + 2);
    expect(await listDraftSnapshots()).toHaveLength(0);

    // clearDraftSnapshots() increments clear/delete revision when online
    fakeIdb.options.failOpen = false;
    await saveDraftSnapshot(buildA, 'manual');
    const beforeClearRev = getDraftClearAndDeleteRevision();
    expect(await clearDraftSnapshots()).toBe(true);
    expect(getDraftClearAndDeleteRevision()).toBe(beforeClearRev + 1);
  });
});
