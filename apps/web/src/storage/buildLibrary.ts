import type { Build, GameId } from '@webpob/core';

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

const DB_NAME = 'webpob_library_v1';
const STORE_NAME = 'builds';
const FALLBACK_KEY = 'webpob_library_fallback_v1';
const IDB_OPEN_TIMEOUT_MS = 3_000;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        if (db) {
          try {
            db.close();
          } catch {
            // ignore close errors
          }
        }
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
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function readFallback(): SavedBuildRecord[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedBuildRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallback(records: SavedBuildRecord[]): boolean {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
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

export async function listSavedBuilds(): Promise<SavedBuildRecord[]> {
  const fallbackRows = readFallback();
  const db = await openDb();
  if (!db) {
    return mergeSavedRecords([], fallbackRows);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (rows: SavedBuildRecord[]) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(mergeSavedRecords(rows, fallbackRows));
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as SavedBuildRecord[]) ?? [];
        finish(rows);
      };
      req.onerror = () => finish([]);
      tx.onabort = () => finish([]);
      tx.onerror = () => finish([]);
    } catch {
      finish([]);
    }
  });
}

export async function saveBuildRecord(record: SavedBuildRecord): Promise<SaveBuildRecordResult> {
  const saveToFallback = (reason?: string): SaveBuildRecordResult => {
    const existing = readFallback().filter((r) => r.id !== record.id);
    if (writeFallback([record, ...existing])) {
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
    const finish = (res: SaveBuildRecordResult) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve(res);
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => {
        // Keep fallback store in sync if a stale fallback copy existed for this id
        const fallback = readFallback();
        if (fallback.some((r) => r.id === record.id)) {
          writeFallback(fallback.filter((r) => r.id !== record.id));
        }
        finish({ ok: true, storage: 'idb' });
      };
      tx.onerror = () => finish(saveToFallback(tx.error?.message || 'IndexedDB transaction error'));
      tx.onabort = () => finish(saveToFallback(tx.error?.message || 'IndexedDB transaction aborted'));
    } catch (err) {
      finish(saveToFallback(err instanceof Error ? err.message : String(err)));
    }
  });
}

export async function deleteSavedBuild(id: string): Promise<void> {
  const fallback = readFallback();
  if (fallback.some((r) => r.id === id)) {
    writeFallback(fallback.filter((r) => r.id !== id));
  }
  const db = await openDb();
  if (!db) {
    return;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      resolve();
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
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

export async function importLibraryJson(jsonStr: string): Promise<number> {
  const parsed = JSON.parse(jsonStr) as { records?: unknown } | SavedBuildRecord[];
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.records)
      ? (parsed.records as SavedBuildRecord[])
      : [];
  let imported = 0;
  for (const item of list) {
    if (
      item &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      typeof item.name === 'string' &&
      (item.game === 'poe1' || item.game === 'poe2') &&
      item.build &&
      typeof item.build === 'object'
    ) {
      await saveBuildRecord({
        ...item,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      });
      imported++;
    }
  }
  return imported;
}
