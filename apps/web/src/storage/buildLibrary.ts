import { reconcileBuildBossPresetConfig, type Build, type GameId } from '@webpob/core';

export interface SavedBuildRecord {
  id: string;
  name: string;
  game: GameId;
  classId: string;
  ascendancyId: string;
  level: number;
  dps: number;
  life: number;
  energyShield: number;
  updatedAt: number;
  build: Build;
}

export interface SaveBuildRecordResult {
  ok: boolean;
  storage: 'idb' | 'localStorage' | 'none';
  error?: string;
}

export interface ImportLibraryResult {
  imported: number;
  failed: number;
  skipped: number;
}

const DB_NAME = 'webpob_library_v1';
const STORE_NAME = 'builds';
const FALLBACK_KEY = 'webpob_library_fallback_v1';
const FALLBACK_RECORD_PREFIX = 'webpob_library_rec_v1:';
export const IDB_OPEN_TIMEOUT_MS = 3_000;
export const IDB_TX_TIMEOUT_MS = 5_000;

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore SecurityError
  }
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

function closeDbQuietly(db: IDBDatabase | null | undefined): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // ignore close errors
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        closeDbQuietly(db);
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), IDB_OPEN_TIMEOUT_MS);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        } catch {
          try {
            req.transaction?.abort();
          } catch {
            // ignore
          }
          finish(null);
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          if (db) {
            db.onversionchange = () => closeDbQuietly(db);
          }
          finish(db);
        } catch {
          finish(null);
        }
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw);
}

function isFiniteNumber(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw);
}

function isValidGemInstance(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return (
    typeof raw.instanceId === 'string' &&
    typeof raw.gemId === 'string' &&
    isFiniteNumber(raw.level) &&
    isFiniteNumber(raw.quality) &&
    typeof raw.enabled === 'boolean'
  );
}

function isValidSkillGroup(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  if (
    typeof raw.id !== 'string' ||
    typeof raw.label !== 'string' ||
    typeof raw.enabled !== 'boolean' ||
    !Array.isArray(raw.gems)
  ) {
    return false;
  }
  return raw.gems.every(isValidGemInstance);
}

function isValidItemEntry(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return (
    typeof raw.id === 'string' &&
    typeof raw.baseName === 'string' &&
    typeof raw.name === 'string'
  );
}

function isValidEquippedMap(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return Object.values(raw).every((val) => val === undefined || typeof val === 'string');
}

function isValidTreeSpecEntry(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return (
    Array.isArray(raw.allocatedNodeIds) &&
    raw.allocatedNodeIds.every((n) => isFiniteNumber(n))
  );
}

function isValidItemSetEntry(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return typeof raw.id === 'string' && isValidEquippedMap(raw.equipped);
}

function isValidSkillSetEntry(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  return (
    typeof raw.id === 'string' &&
    Array.isArray(raw.skills) &&
    raw.skills.every(isValidSkillGroup)
  );
}

export function validateAndNormalizeSavedBuildRecord(
  raw: unknown,
  opts?: { allowDefaultUpdatedAt?: boolean },
): SavedBuildRecord | null {
  if (!isPlainObject(raw)) return null;
  const item = raw as Partial<SavedBuildRecord>;
  if (typeof item.id !== 'string' || item.id.trim().length === 0) return null;
  if (typeof item.name !== 'string') return null;
  if (item.game !== 'poe1' && item.game !== 'poe2') return null;
  if (typeof item.classId !== 'string') return null;
  if (typeof item.ascendancyId !== 'string') return null;
  if (!isFiniteNumber(item.level)) return null;
  const dps = isFiniteNumber(item.dps) ? item.dps : 0;
  const life = isFiniteNumber(item.life) ? item.life : 0;
  const energyShield = isFiniteNumber(item.energyShield) ? item.energyShield : 0;

  let updatedAt: number;
  if (isFiniteNumber(item.updatedAt)) {
    updatedAt = item.updatedAt;
  } else if (opts?.allowDefaultUpdatedAt && item.updatedAt === undefined) {
    updatedAt = Date.now();
  } else {
    return null;
  }

  const build = item.build as Partial<Build> | undefined;
  if (!isPlainObject(build)) return null;
  if (build.game !== item.game) return null;
  if (typeof build.classId !== 'string') return null;
  if (!isFiniteNumber(build.level)) return null;
  if (!isValidTreeSpecEntry(build.tree)) return null;
  if (!Array.isArray(build.skills) || !build.skills.every(isValidSkillGroup)) return null;
  if (!isPlainObject(build.items) || !Object.values(build.items).every(isValidItemEntry)) {
    return null;
  }
  if (!isValidEquippedMap(build.equipped)) return null;
  if (build.config !== undefined && !isPlainObject(build.config)) return null;
  if (
    build.treeSpecs !== undefined &&
    (!Array.isArray(build.treeSpecs) || !build.treeSpecs.every(isValidTreeSpecEntry))
  ) {
    return null;
  }
  if (
    build.itemSets !== undefined &&
    (!Array.isArray(build.itemSets) || !build.itemSets.every(isValidItemSetEntry))
  ) {
    return null;
  }
  if (
    build.skillSets !== undefined &&
    (!Array.isArray(build.skillSets) || !build.skillSets.every(isValidSkillSetEntry))
  ) {
    return null;
  }

  return {
    id: item.id,
    name: item.name,
    game: item.game,
    classId: item.classId,
    ascendancyId: item.ascendancyId,
    level: item.level,
    dps,
    life,
    energyShield,
    updatedAt,
    build: reconcileBuildBossPresetConfig(build as Build),
  };
}

function readLegacyFallback(storage: Storage): SavedBuildRecord[] {
  try {
    const raw = storage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: SavedBuildRecord[] = [];
    for (const entry of parsed) {
      const normalized = validateAndNormalizeSavedBuildRecord(entry);
      if (normalized) valid.push(normalized);
    }
    return valid;
  } catch {
    return [];
  }
}

function readPerRecordFallback(storage: Storage): SavedBuildRecord[] {
  const rows: SavedBuildRecord[] = [];
  try {
    const len = storage.length;
    for (let i = 0; i < len; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(FALLBACK_RECORD_PREFIX)) continue;
      try {
        const raw = storage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as unknown;
        const normalized = validateAndNormalizeSavedBuildRecord(parsed);
        if (normalized) {
          rows.push(normalized);
        }
      } catch {
        // skip corrupted per-record entry without impacting others
      }
    }
  } catch {
    // ignore storage enumeration errors
  }
  return rows;
}

function readPerRecordFallbackById(storage: Storage, id: string): SavedBuildRecord | null {
  try {
    const raw = storage.getItem(`${FALLBACK_RECORD_PREFIX}${id}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return validateAndNormalizeSavedBuildRecord(parsed);
  } catch {
    return null;
  }
}

function readNewestFallbackUpdatedAtForId(id: string): number | undefined {
  const storage = getSafeLocalStorage();
  if (!storage) return undefined;
  let newest: number | undefined;
  const perRecord = readPerRecordFallbackById(storage, id);
  if (perRecord) {
    newest = perRecord.updatedAt;
  }
  const legacyRows = readLegacyFallback(storage);
  for (const row of legacyRows) {
    if (row.id === id && (newest === undefined || row.updatedAt > newest)) {
      newest = row.updatedAt;
    }
  }
  return newest;
}

function readFallback(): SavedBuildRecord[] {
  const storage = getSafeLocalStorage();
  if (!storage) return [];
  const legacy = readLegacyFallback(storage);
  const perRecord = readPerRecordFallback(storage);
  return mergeSavedRecords(perRecord, legacy);
}

function writeFallbackRecord(record: SavedBuildRecord): boolean {
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    storage.setItem(`${FALLBACK_RECORD_PREFIX}${record.id}`, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

function deleteFallbackRecord(id: string, maxUpdatedAt?: number): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const key = `${FALLBACK_RECORD_PREFIX}${id}`;
    if (maxUpdatedAt === undefined) {
      storage.removeItem(key);
    } else {
      const raw = storage.getItem(key);
      if (raw !== null) {
        let shouldDelete = true;
        try {
          const parsed = JSON.parse(raw) as { updatedAt?: unknown } | null;
          if (
            parsed &&
            typeof parsed === 'object' &&
            typeof parsed.updatedAt === 'number' &&
            Number.isFinite(parsed.updatedAt) &&
            parsed.updatedAt > maxUpdatedAt
          ) {
            shouldDelete = false;
          }
        } catch {
          // Corrupted JSON entry is safe to delete once IDB succeeds
          shouldDelete = true;
        }
        if (shouldDelete) {
          storage.removeItem(key);
        }
      }
    }
  } catch {
    // ignore
  }
  try {
    const rawLegacy = storage.getItem(FALLBACK_KEY);
    if (rawLegacy) {
      const parsed = JSON.parse(rawLegacy) as unknown;
      if (Array.isArray(parsed)) {
        let changed = false;
        const remaining = parsed.filter((r: unknown) => {
          if (!isPlainObject(r) || r.id !== id) return true;
          if (maxUpdatedAt === undefined) {
            changed = true;
            return false;
          }
          const recUpdatedAt =
            typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : 0;
          if (recUpdatedAt <= maxUpdatedAt) {
            changed = true;
            return false;
          }
          return true;
        });
        if (changed) {
          if (remaining.length === 0) {
            storage.removeItem(FALLBACK_KEY);
          } else {
            storage.setItem(FALLBACK_KEY, JSON.stringify(remaining));
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

function mergeSavedRecords(
  primary: readonly SavedBuildRecord[],
  secondary: readonly SavedBuildRecord[],
): SavedBuildRecord[] {
  const byId = new Map<string, SavedBuildRecord>();
  for (const rec of [...secondary, ...primary]) {
    if (!rec || typeof rec.id !== 'string') continue;
    const existing = byId.get(rec.id);
    if (!existing || (rec.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      byId.set(rec.id, rec);
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

function readAllFromDb(db: IDBDatabase): Promise<SavedBuildRecord[] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (rows: SavedBuildRecord[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(rows);
    };
    let tx: IDBTransaction | null = null;
    const timer = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // ignore abort errors
      }
      finish(null);
    }, IDB_TX_TIMEOUT_MS);
    let validRows: SavedBuildRecord[] | null = null;
    try {
      tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        try {
          const rawRows = Array.isArray(req.result) ? req.result : [];
          const rows: SavedBuildRecord[] = [];
          for (const rawRow of rawRows) {
            const normalized = validateAndNormalizeSavedBuildRecord(rawRow);
            if (normalized) rows.push(normalized);
          }
          validRows = rows;
        } catch {
          validRows = null;
          try {
            tx?.abort();
          } catch {
            // ignore
          }
          finish(null);
        }
      };
      req.onerror = () => finish(null);
      tx.oncomplete = () => finish(validRows);
      tx.onabort = () => finish(null);
      tx.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function migrateFallbackToDb(db: IDBDatabase): Promise<SavedBuildRecord[] | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (rows: SavedBuildRecord[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(rows);
    };
    let tx: IDBTransaction | null = null;
    const timer = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // ignore abort errors
      }
      finish(null);
    }, IDB_TX_TIMEOUT_MS);
    try {
      tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getAllReq = store.getAll();
      let finalRows: SavedBuildRecord[] = [];
      const cleanupTargets: Array<{ id: string; updatedAt: number }> = [];

      getAllReq.onsuccess = () => {
        try {
          if (settled) return;
          const rawRows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
          const idbById = new Map<string, SavedBuildRecord>();
          for (const rawRow of rawRows) {
            const normalized = validateAndNormalizeSavedBuildRecord(rawRow);
            if (normalized) {
              idbById.set(normalized.id, normalized);
            }
          }

          const freshFallback = readFallback();
          for (const rec of freshFallback) {
            const existing = idbById.get(rec.id);
            if (existing && existing.updatedAt > rec.updatedAt) {
              // Respect newer IDB record; mark stale fallback copy for cleanup on commit
              cleanupTargets.push({ id: rec.id, updatedAt: rec.updatedAt });
              continue;
            }
            store.put(rec);
            idbById.set(rec.id, rec);
            cleanupTargets.push({ id: rec.id, updatedAt: rec.updatedAt });
          }

          finalRows = [...idbById.values()];
        } catch {
          try {
            tx?.abort();
          } catch {
            // ignore
          }
          finish(null);
        }
      };
      getAllReq.onerror = () => finish(null);
      tx.oncomplete = () => {
        try {
          if (settled) return;
          for (const item of cleanupTargets) {
            deleteFallbackRecord(item.id, item.updatedAt);
          }
          finish(finalRows);
        } catch {
          finish(finalRows);
        }
      };
      tx.onabort = () => finish(null);
      tx.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export async function listSavedBuilds(opts?: { strict?: boolean }): Promise<SavedBuildRecord[]> {
  const capturedFallback = readFallback();
  const db = await openDb();
  if (!db) {
    if (opts?.strict && typeof indexedDB !== 'undefined') {
      throw new Error('Local database unavailable');
    }
    return mergeSavedRecords([], capturedFallback);
  }
  try {
    const idbRows = await readAllFromDb(db);
    if (idbRows === null) {
      if (opts?.strict) {
        throw new Error('Local database unavailable');
      }
      return mergeSavedRecords([], readFallback());
    }
    if (opts?.strict) {
      return mergeSavedRecords(capturedFallback, idbRows);
    }
    const fallbackRows = readFallback();
    if (fallbackRows.length === 0) {
      return mergeSavedRecords(idbRows, []);
    }
    const migratedRows = await migrateFallbackToDb(db);
    if (migratedRows !== null) {
      return mergeSavedRecords(migratedRows, readFallback());
    }
    return mergeSavedRecords(idbRows, readFallback());
  } finally {
    closeDbQuietly(db);
  }
}

export async function saveBuildRecord(record: SavedBuildRecord): Promise<SaveBuildRecordResult> {
  const saveToFallback = (reason?: string): SaveBuildRecordResult => {
    const newestExistingUpdatedAt = readNewestFallbackUpdatedAtForId(record.id);
    if (newestExistingUpdatedAt !== undefined && newestExistingUpdatedAt > record.updatedAt) {
      return {
        ok: false,
        storage: 'none',
        error: 'Superseded by newer saved record',
      };
    }
    if (writeFallbackRecord(record)) {
      return { ok: true, storage: 'localStorage' };
    }
    return {
      ok: false,
      storage: 'none',
      error: reason ?? 'Both IndexedDB and localStorage writes failed',
    };
  };

  const db = await openDb();
  if (!db) {
    return saveToFallback('IndexedDB unavailable');
  }
  return new Promise((resolve) => {
    let settled = false;
    let superseded = false;
    let wroteRecord = false;
    const finish = (res: SaveBuildRecordResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeDbQuietly(db);
      resolve(res);
    };
    let tx: IDBTransaction | null = null;
    const timer = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // ignore abort errors
      }
      finish(saveToFallback('IndexedDB transaction timed out'));
    }, IDB_TX_TIMEOUT_MS);
    try {
      tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(record.id);
      getReq.onsuccess = () => {
        try {
          if (settled) return;
          const existing = validateAndNormalizeSavedBuildRecord(getReq.result);
          if (existing && existing.updatedAt > record.updatedAt) {
            superseded = true;
            try {
              tx?.abort();
            } catch {
              // ignore abort errors
            }
            finish({
              ok: false,
              storage: 'none',
              error: 'Superseded by newer saved record',
            });
            return;
          }
          wroteRecord = true;
          store.put(record);
        } catch (err) {
          try {
            tx?.abort();
          } catch {
            // ignore abort errors
          }
          finish(saveToFallback(err instanceof Error ? err.message : String(err)));
        }
      };
      getReq.onerror = () =>
        finish(saveToFallback(tx?.error?.message || 'IndexedDB get error'));
      tx.oncomplete = () => {
        try {
          if (superseded || settled) return;
          if (!wroteRecord) {
            finish(saveToFallback('IndexedDB transaction completed before write'));
            return;
          }
          // Only remove fallback copy for this id if it is not newer than this committed IDB write
          deleteFallbackRecord(record.id, record.updatedAt);
          finish({ ok: true, storage: 'idb' });
        } catch {
          finish({ ok: true, storage: 'idb' });
        }
      };
      tx.onerror = () => {
        if (superseded || settled) return;
        finish(saveToFallback(tx?.error?.message || 'IndexedDB transaction error'));
      };
      tx.onabort = () => {
        if (superseded || settled) return;
        finish(saveToFallback(tx?.error?.message || 'IndexedDB transaction aborted'));
      };
    } catch (err) {
      finish(saveToFallback(err instanceof Error ? err.message : String(err)));
    }
  });
}

export async function deleteSavedBuild(id: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') {
    deleteFallbackRecord(id);
    return true;
  }
  const db = await openDb();
  if (!db) {
    return false;
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeDbQuietly(db);
      resolve(ok);
    };
    let tx: IDBTransaction | null = null;
    const timer = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // ignore abort errors
      }
      finish(false);
    }, IDB_TX_TIMEOUT_MS);
    try {
      tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        try {
          if (settled) return;
          deleteFallbackRecord(id);
        } catch {
          // ignore fallback cleanup error after durable IDB delete
        }
        finish(true);
      };
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export async function exportLibraryJson(): Promise<string> {
  const records = await listSavedBuilds();
  return JSON.stringify(
    {
      format: 'webpob-library-v1',
      exportedAt: new Date().toISOString(),
      count: records.length,
      records,
    },
    null,
    2,
  );
}

export async function importLibraryJsonDetailed(jsonStr: string): Promise<ImportLibraryResult> {
  const parsed = JSON.parse(jsonStr) as unknown;
  let list: unknown[];
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (isPlainObject(parsed) && Array.isArray(parsed.records)) {
    list = parsed.records;
  } else {
    throw new Error('Invalid library backup format');
  }

  let imported = 0;
  let failed = 0;
  let skipped = 0;

  for (const item of list) {
    const normalized = validateAndNormalizeSavedBuildRecord(item, {
      allowDefaultUpdatedAt: true,
    });
    if (!normalized) {
      skipped += 1;
      continue;
    }
    const res = await saveBuildRecord(normalized);
    if (res.ok) {
      imported += 1;
    } else {
      failed += 1;
    }
  }

  return { imported, failed, skipped };
}

export async function importLibraryJson(jsonStr: string): Promise<number> {
  return (await importLibraryJsonDetailed(jsonStr)).imported;
}

export async function requestPersistentStorage(): Promise<'persisted' | 'not-persisted' | 'unsupported'> {
  try {
    if (!globalThis.navigator?.storage?.persist) return 'unsupported';
    return await navigator.storage.persist() ? 'persisted' : 'not-persisted';
  } catch {
    return 'not-persisted';
  }
}
