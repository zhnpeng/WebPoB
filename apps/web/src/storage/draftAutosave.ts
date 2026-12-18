import type { Build, GameId, Locale } from '@webpob/core';

export type BuildData = Build;

export type DraftSnapshotReason =
  | 'autosave'
  | 'periodic'
  | 'before-replace'
  | 'before-reload'
  | 'manual';

export type AutosaveStatus = 'idle' | 'saved' | 'fallback-idb' | 'error';

export interface DraftSnapshotRecord {
  id: string;
  savedAt: number;
  reason: DraftSnapshotReason;
  game: GameId;
  buildName: string;
  classId: string;
  ascendancyId: string;
  level: number;
  allocatedCount: number;
  itemCount: number;
  fingerprint: string;
  durable?: boolean;
  build: BuildData;
}

export interface TabDraftPayload {
  build: BuildData;
  locale: Locale;
  savedAt: number;
  storageFallback?: boolean;
}

const DB_NAME = 'webpob_drafts_v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const MAX_SNAPSHOTS = 15;

export const TAB_DRAFT_STORAGE_KEY = 'webpob_tab_draft_v1';
export const IMPORTED_URL_SIG_STORAGE_KEY = 'webpob_imported_url_sig_v1';
export const PRESERVE_DRAFT_RELOAD_STORAGE_KEY = 'webpob_preserve_draft_reload_v1';

// In-memory fallback used when IndexedDB is unavailable (SSR, strict privacy mode, Vitest Node env).
let memorySnapshots: DraftSnapshotRecord[] = [];
let idCounter = 0;
let preserveDraftLatchForCurrentLoad = false;
let snapshotWriteQueue: Promise<unknown> = Promise.resolve();
let inFlightWriteFingerprint: string | null = null;

function djb2Hex(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // ignore SecurityError in sandboxed/private contexts
  }
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis && globalThis.sessionStorage) {
      return globalThis.sessionStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

function cloneBuildData(build: BuildData): BuildData {
  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(build);
    }
  } catch {
    // fallback to JSON clone
  }
  return JSON.parse(JSON.stringify(build)) as BuildData;
}

function normalizeLocale(raw: unknown): Locale {
  if (raw === 'en' || raw === 'zh-TW' || raw === 'zh-CN') return raw;
  return 'zh-CN';
}

function isValidBuild(raw: unknown): raw is BuildData {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<BuildData>;
  return (
    (candidate.game === 'poe1' || candidate.game === 'poe2') &&
    typeof candidate.tree === 'object' &&
    candidate.tree !== null &&
    Array.isArray(candidate.tree.allocatedNodeIds)
  );
}

/**
 * Extracts a compact, deterministic signature from `?import=...` and/or `#pob=...` URL components.
 * Returns `null` if neither import parameter is present.
 */
export function computeUrlImportSignature(search: string, hash: string): string | null {
  const safeSearch = typeof search === 'string' ? search : '';
  const safeHash = typeof hash === 'string' ? hash : '';
  let rawImport = '';
  if (safeSearch) {
    try {
      const normalizedSearch = safeSearch.startsWith('?') ? safeSearch : `?${safeSearch}`;
      rawImport = new URLSearchParams(normalizedSearch).get('import')?.trim() ?? '';
    } catch {
      rawImport = '';
    }
  }
  // Support unencoded WeGame PoE 2 share URLs (?import=https://www.wegame.com.cn/helper/poe2/#/share/...)
  const effectiveImport =
    rawImport &&
    /wegame\.com\.cn\/helper\/poe2\/?$/i.test(rawImport) &&
    safeHash.startsWith('#/share/')
      ? `${rawImport}${safeHash}`
      : rawImport;

  const pobVal = safeHash.startsWith('#pob=') ? safeHash.slice(5).trim() : '';

  if (!effectiveImport && !pobVal) return null;

  const parts: string[] = [];
  if (effectiveImport) {
    if (effectiveImport.length <= 160) {
      parts.push(`import:${effectiveImport}`);
    } else {
      parts.push(
        `import:${effectiveImport.length}:${effectiveImport.slice(0, 32)}:${effectiveImport.slice(-16)}:${djb2Hex(effectiveImport)}`,
      );
    }
  }
  if (pobVal) {
    parts.push(
      `pob:${pobVal.length}:${pobVal.slice(0, 16)}:${pobVal.slice(-16)}:${djb2Hex(pobVal)}:${fnv1aHex(pobVal)}`,
    );
  }
  return parts.join('|');
}

export function markUrlImported(signature: string | null): void {
  if (!signature || !signature.trim()) {
    clearImportedUrlSignature();
    return;
  }
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(IMPORTED_URL_SIG_STORAGE_KEY, signature);
  } catch {
    // ignore storage failures
  }
}

export function getImportedUrlSignature(): string | null {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const val = storage.getItem(IMPORTED_URL_SIG_STORAGE_KEY);
    return val && val.trim() ? val : null;
  } catch {
    return null;
  }
}

export function clearImportedUrlSignature(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(IMPORTED_URL_SIG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function markPreserveDraftAcrossReload(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(PRESERVE_DRAFT_RELOAD_STORAGE_KEY, '1');
  } catch {
    // ignore
  }
}

export function hasPreserveDraftAcrossReload(): boolean {
  if (preserveDraftLatchForCurrentLoad) return true;
  const storage = getSafeSessionStorage();
  if (!storage) return false;
  try {
    return storage.getItem(PRESERVE_DRAFT_RELOAD_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function consumePreserveDraftAcrossReload(): boolean {
  const storage = getSafeSessionStorage();
  if (!storage) return preserveDraftLatchForCurrentLoad;
  try {
    const active = storage.getItem(PRESERVE_DRAFT_RELOAD_STORAGE_KEY) === '1';
    if (active) {
      storage.removeItem(PRESERVE_DRAFT_RELOAD_STORAGE_KEY);
      preserveDraftLatchForCurrentLoad = true;
    }
    return active || preserveDraftLatchForCurrentLoad;
  } catch {
    return preserveDraftLatchForCurrentLoad;
  }
}

export function clearPreserveDraftLatch(): void {
  preserveDraftLatchForCurrentLoad = false;
}

export function writeTabDraft(
  build: BuildData,
  locale: Locale,
  opts?: { storageFallback?: boolean },
): boolean {
  const storage = getSafeSessionStorage();
  if (!storage) return false;
  const payload: TabDraftPayload = {
    build,
    locale,
    savedAt: Date.now(),
    ...(opts?.storageFallback ? { storageFallback: true } : {}),
  };
  try {
    storage.setItem(TAB_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function readTabDraft(): TabDraftPayload | null {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(TAB_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TabDraftPayload>;
    if (!parsed || typeof parsed !== 'object' || !isValidBuild(parsed.build)) {
      return null;
    }
    return {
      build: parsed.build,
      locale: normalizeLocale(parsed.locale),
      savedAt: typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0,
      ...(parsed.storageFallback ? { storageFallback: true } : {}),
    };
  } catch {
    return null;
  }
}

export function clearTabDraft(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(TAB_DRAFT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function shouldSkipAlreadyImportedUrl(search: string, hash: string): boolean {
  if (hasPreserveDraftAcrossReload()) return true;
  const currentSig = computeUrlImportSignature(search, hash);
  if (!currentSig) return false;
  const importedSig = getImportedUrlSignature();
  if (!importedSig || currentSig !== importedSig) return false;
  return readTabDraft() !== null;
}

function stableEntries(record: Record<string, unknown> | undefined): string {
  if (!record) return '';
  const keys = Object.keys(record).sort();
  return keys.map((k) => `${k}=${JSON.stringify(record[k])}`).join(',');
}

/**
 * Fast, deterministic build content fingerprint (zero crypto overhead).
 */
export function computeBuildFingerprint(build: BuildData): string {
  const tree = build.tree;
  const alloc = [...(tree.allocatedNodeIds ?? [])].sort((a, b) => a - b).join(',');
  const ws1 = [...(tree.weaponSet1NodeIds ?? [])].sort((a, b) => a - b).join(',');
  const ws2 = [...(tree.weaponSet2NodeIds ?? [])].sort((a, b) => a - b).join(',');
  const ws3 = [...(tree.weaponSet3NodeIds ?? [])].sort((a, b) => a - b).join(',');
  const clusters = [...(tree.clusterNodeIds ?? [])].sort((a, b) => a - b).join(',');

  const skillsStr = (build.skills ?? [])
    .map((group) => {
      const gems = (group.gems ?? [])
        .map(
          (g) =>
            `${g.gemId}:${g.level}:${g.quality}:${g.enabled ? 1 : 0}:${g.count ?? 1}:${g.stageCount ?? 0}:${g.skillPart ?? 0}:${g.statSetIndex ?? 0}:${g.skillMinion ?? ''}`,
        )
        .join(';');
      return `${group.id}|${group.label}|${group.enabled ? 1 : 0}|${group.slot ?? ''}|${(group.weaponSets ?? []).join(',')}|${group.mainActiveSkillIndex ?? ''}|${group.includeInFullDps ? 1 : 0}|${gems}`;
    })
    .join('#');

  const equippedKeys = Object.keys(build.equipped ?? {}).sort();
  const equippedStr = equippedKeys.map((slot) => `${slot}=${build.equipped[slot as keyof typeof build.equipped] ?? ''}`).join(',');

  const itemKeys = Object.keys(build.items ?? {}).sort();
  const itemsStr = itemKeys
    .map((id) => {
      const it = build.items[id];
      if (!it) return id;
      const mods = [
        ...(it.implicits ?? []),
        ...(it.explicits ?? []),
        ...(it.runes ?? []),
      ].join('|');
      return `${id}:${it.name}:${it.baseName}:${it.rarity}:${it.quality}:${it.corrupted ? 1 : 0}:${mods}`;
    })
    .join('#');

  const notes = build.notes ?? '';
  const notesSummary = `${notes.length}:${djb2Hex(notes)}`;
  const configStr = stableEntries(build.config as unknown as Record<string, unknown>);
  const masteryStr = stableEntries(tree.masteryEffects as unknown as Record<string, unknown>);
  const jewelsStr = stableEntries(tree.socketedJewels as unknown as Record<string, unknown>);
  const attrOverrideStr = stableEntries(tree.attributeOverrides as unknown as Record<string, unknown>);
  const nodeOverrideStr = stableEntries(tree.nodeOverrides as unknown as Record<string, unknown>);
  const flaskStr = stableEntries(build.activeFlaskSlots as unknown as Record<string, unknown>);
  const treeSpecsStr = (build.treeSpecs ?? [])
    .map((s) => `${s.title ?? ''}:${s.treeVersion ?? ''}:${s.allocatedNodeIds.length}`)
    .join('|');
  const itemSetsStr = (build.itemSets ?? [])
    .map((s) => `${s.id}:${s.title ?? ''}:${s.weaponSet ?? ''}:${stableEntries(s.equipped as Record<string, unknown>)}`)
    .join('|');
  const skillSetsStr = (build.skillSets ?? [])
    .map((s) => `${s.id}:${s.title ?? ''}:${s.mainSkillGroupId ?? ''}:${s.skills.length}`)
    .join('|');

  const canonical = [
    build.game,
    build.name ?? '',
    build.classId,
    build.ascendancyId,
    build.secondaryAscendancyId ?? '',
    String(build.level),
    String(build.activeWeaponSet),
    build.bandit ?? '',
    build.mainSkillGroupId ?? '',
    tree.treeVersion ?? '',
    alloc,
    ws1,
    ws2,
    ws3,
    clusters,
    masteryStr,
    jewelsStr,
    attrOverrideStr,
    nodeOverrideStr,
    String(build.treeSpecs?.length ?? 0),
    String(build.activeTreeSpecIndex ?? 0),
    treeSpecsStr,
    String(build.activeItemSetIndex ?? 0),
    itemSetsStr,
    String(build.activeSkillSetIndex ?? 0),
    skillSetsStr,
    String(build.skills?.length ?? 0),
    skillsStr,
    equippedStr,
    flaskStr,
    String(itemKeys.length),
    itemsStr,
    notesSummary,
    configStr,
  ].join('\u001f');

  return `${build.game}:${djb2Hex(canonical)}:${fnv1aHex(canonical)}:${canonical.length}`;
}

function countAllocatedNodes(build: BuildData): number {
  const unique = new Set<number>([
    ...(build.tree?.allocatedNodeIds ?? []),
    ...(build.tree?.weaponSet1NodeIds ?? []),
    ...(build.tree?.weaponSet2NodeIds ?? []),
    ...(build.tree?.weaponSet3NodeIds ?? []),
  ]);
  return unique.size;
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function sortNewestFirst(rows: DraftSnapshotRecord[]): DraftSnapshotRecord[] {
  return [...rows].sort((a, b) => b.savedAt - a.savedAt);
}

async function readAllFromDb(db: IDBDatabase): Promise<DraftSnapshotRecord[] | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as DraftSnapshotRecord[]) : [];
        resolve(sortNewestFirst(rows));
      };
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listDraftSnapshots(): Promise<DraftSnapshotRecord[]> {
  const db = await openDraftDb();
  if (!db) {
    return sortNewestFirst(memorySnapshots).map((r) => ({
      ...r,
      durable: false,
      build: cloneBuildData(r.build),
    }));
  }
  const rows = await readAllFromDb(db);
  try {
    db.close();
  } catch {
    // ignore
  }
  if (!rows) {
    return sortNewestFirst(memorySnapshots).map((r) => ({
      ...r,
      durable: false,
      build: cloneBuildData(r.build),
    }));
  }
  return rows.map((r) => ({ ...r, durable: true }));
}

export async function saveDraftSnapshot(
  build: BuildData,
  reason: DraftSnapshotReason,
): Promise<DraftSnapshotRecord | null> {
  if (!isValidBuild(build)) return null;

  const fingerprint = computeBuildFingerprint(build);
  if (
    inFlightWriteFingerprint === fingerprint &&
    reason !== 'before-replace' &&
    reason !== 'manual'
  ) {
    return snapshotWriteQueue.then(async () => {
      const list = await listDraftSnapshots();
      return list[0] ?? null;
    });
  }

  const cloned = cloneBuildData(build);
  const runWrite = async (): Promise<DraftSnapshotRecord | null> => {
    inFlightWriteFingerprint = fingerprint;
    try {
      const existing = await listDraftSnapshots();
      const latest = existing[0];
      const now = latest && Date.now() <= latest.savedAt ? latest.savedAt + 1 : Date.now();

      let recordToWrite: DraftSnapshotRecord;
      let toDeleteIds: string[] = [];

      if (latest && latest.fingerprint === fingerprint) {
        if (reason === 'before-replace' || reason === 'manual') {
          recordToWrite = {
            ...latest,
            savedAt: now,
            reason,
            game: cloned.game,
            buildName: cloned.name?.trim() || '',
            classId: cloned.classId,
            ascendancyId: cloned.ascendancyId,
            level: cloned.level,
            allocatedCount: countAllocatedNodes(cloned),
            itemCount: Object.keys(cloned.items ?? {}).length,
            build: cloned,
          };
        } else {
          // Consecutive identical snapshot for autosave/periodic/before-reload: skip creating duplicate
          return latest;
        }
      } else {
        idCounter += 1;
        recordToWrite = {
          id: `draft_snap_${now}_${idCounter}_${Math.random().toString(36).slice(2, 7)}`,
          savedAt: now,
          reason,
          game: cloned.game,
          buildName: cloned.name?.trim() || '',
          classId: cloned.classId,
          ascendancyId: cloned.ascendancyId,
          level: cloned.level,
          allocatedCount: countAllocatedNodes(cloned),
          itemCount: Object.keys(cloned.items ?? {}).length,
          fingerprint,
          build: cloned,
        };
        const combined = sortNewestFirst([recordToWrite, ...existing]);
        if (combined.length > MAX_SNAPSHOTS) {
          toDeleteIds = combined.slice(MAX_SNAPSHOTS).map((r) => r.id);
        }
      }

      const db = await openDraftDb();
      if (!db) {
        const memRecord: DraftSnapshotRecord = { ...recordToWrite, durable: false };
        const remaining = memorySnapshots.filter(
          (r) => r.id !== memRecord.id && !toDeleteIds.includes(r.id),
        );
        memorySnapshots = sortNewestFirst([memRecord, ...remaining]).slice(0, MAX_SNAPSHOTS);
        return { ...memRecord, build: cloneBuildData(memRecord.build) };
      }

      return new Promise((resolve) => {
        const closeQuietly = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
        };
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          const durableRecord: DraftSnapshotRecord = { ...recordToWrite, durable: true };
          store.put(durableRecord);
          for (const oldId of toDeleteIds) {
            store.delete(oldId);
          }
          tx.oncomplete = () => {
            closeQuietly();
            resolve(durableRecord);
          };
          tx.onerror = () => {
            closeQuietly();
            resolve(null);
          };
          tx.onabort = () => {
            closeQuietly();
            resolve(null);
          };
        } catch {
          closeQuietly();
          resolve(null);
        }
      });
    } finally {
      if (inFlightWriteFingerprint === fingerprint) {
        inFlightWriteFingerprint = null;
      }
    }
  };

  const task = snapshotWriteQueue.then(runWrite, runWrite);
  snapshotWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export async function deleteDraftSnapshot(id: string): Promise<void> {
  memorySnapshots = memorySnapshots.filter((r) => r.id !== id);
  const db = await openDraftDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      tx.onerror = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

export async function clearDraftSnapshots(): Promise<void> {
  memorySnapshots = [];
  const db = await openDraftDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      tx.onerror = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}
