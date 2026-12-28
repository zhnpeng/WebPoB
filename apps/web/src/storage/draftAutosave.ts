import type { Build, GameId, Locale } from '@webpob/core';

export type BuildData = Build;

export type DraftSnapshotReason =
  | 'autosave'
  | 'periodic'
  | 'before-replace'
  | 'before-reload'
  | 'manual';

export type DraftSnapshotSlotType = 'latest' | 'history';

export type AutosaveStatus = 'idle' | 'saved' | 'fallback-idb' | 'error';

export interface DraftSnapshotRecord {
  id: string;
  savedAt: number;
  reason: DraftSnapshotReason;
  slotType?: DraftSnapshotSlotType;
  game: GameId;
  buildId?: string;
  buildName: string;
  classId: string;
  ascendancyId: string;
  level: number;
  allocatedCount: number;
  itemCount: number;
  fingerprint: string;
  locale?: Locale;
  durable?: boolean;
  build: BuildData;
}

export interface TabDraftPayload {
  build: BuildData;
  locale: Locale;
  savedAt: number;
  storageFallback?: boolean;
}

export interface SaveDraftSnapshotOptions {
  locale?: Locale;
  forceHistory?: boolean;
  now?: number;
  skipLatestSlot?: boolean;
}

const DB_NAME = 'webpob_drafts_v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const PERSISTED_STATE_STORAGE_KEY = 'webpob_state_v1';
const PROTECTED_MANUAL_COUNT = 6;
const PROTECTED_BEFORE_REPLACE_COUNT = 6;

export const HISTORY_MIN_INTERVAL_MS = 120_000;
export const MAX_HISTORY_CHECKPOINTS = 60;
export const IDB_OPEN_TIMEOUT_MS = 3_000;
export const IDB_TX_TIMEOUT_MS = 5_000;

export const TAB_DRAFT_STORAGE_KEY = 'webpob_tab_draft_v1';
export const IMPORTED_URL_SIG_STORAGE_KEY = 'webpob_imported_url_sig_v1';
export const PRESERVE_DRAFT_RELOAD_STORAGE_KEY = 'webpob_preserve_draft_reload_v1';
export const EXPLICIT_RESET_STORAGE_KEY = 'webpob_explicit_reset_v1';
export const BEFORE_REPLACE_RESCUE_STORAGE_KEY = 'webpob_before_replace_rescue_v1';
export const BEFORE_REPLACE_RESCUE_PREFIX = 'webpob_before_replace_rescue_v1:';
export const MAX_RESCUE_RECORDS = 5;
export const LATEST_RECOVERY_ID_PREFIX = 'latest_recovery_';
export const CLEAR_EPOCH_META_ID = '__meta_clear_epoch__';
const CLEAR_EPOCH_LS_STORAGE_KEY = 'webpob_draft_clear_epoch_v1';

interface ClearEpochMetaRecord {
  id: typeof CLEAR_EPOCH_META_ID;
  savedAt: number;
  epoch: number;
}

const UNORDERED_NUMBER_ARRAY_KEYS = new Set([
  'allocatedNodeIds',
  'weaponSet1NodeIds',
  'weaponSet2NodeIds',
  'weaponSet3NodeIds',
  'clusterNodeIds',
]);

interface PendingAutosaveSlot {
  opGen: number;
  fingerprint: string;
  build: BuildData;
  opts?: SaveDraftSnapshotOptions;
  waiters: Array<(rec: DraftSnapshotRecord | null) => void>;
}

// In-memory fallback used when IndexedDB is unavailable (SSR, strict privacy mode, Vitest Node env).
let memorySnapshots: DraftSnapshotRecord[] = [];
const memorySnapshotClearEpochs = new Map<string, number>();
let knownClearEpoch = 0;
let knownClearSavedAt = 0;
let idCounter = 0;
let preserveDraftLatchForCurrentLoad = false;
let snapshotWriteQueue: Promise<unknown> = Promise.resolve();
let clearGeneration = 0;
let pendingAutosaveSlot: PendingAutosaveSlot | null = null;
let snapshotRevision = 0;
let clearAndDeleteRevision = 0;
const snapshotListeners = new Set<() => void>();

function isMetaRecord(raw: unknown): raw is ClearEpochMetaRecord {
  return Boolean(
    raw &&
      typeof raw === 'object' &&
      (raw as { id?: unknown }).id === CLEAR_EPOCH_META_ID,
  );
}

function memoryRecordKey(rec: DraftSnapshotRecord): string {
  return `${rec.id}:${rec.savedAt}`;
}

function getMemoryRecordClearEpoch(rec: DraftSnapshotRecord): number {
  return memorySnapshotClearEpochs.get(memoryRecordKey(rec)) ?? 0;
}

function setMemoryRecordClearEpoch(rec: DraftSnapshotRecord, epoch: number): void {
  memorySnapshotClearEpochs.set(memoryRecordKey(rec), epoch);
}

function pruneMemoryClearEpochMap(): void {
  const active = new Set(memorySnapshots.map(memoryRecordKey));
  for (const key of memorySnapshotClearEpochs.keys()) {
    if (!active.has(key)) {
      memorySnapshotClearEpochs.delete(key);
    }
  }
}

function isMemoryRecordObsoleteByClearMeta(
  mem: DraftSnapshotRecord,
  meta: ClearEpochMetaRecord | null,
): boolean {
  if (!meta) return false;
  return getMemoryRecordClearEpoch(mem) < meta.epoch || mem.savedAt <= meta.savedAt;
}

function pruneObsoleteMemorySnapshots(meta: ClearEpochMetaRecord | null): boolean {
  if (!meta || memorySnapshots.length === 0) return false;
  const next = memorySnapshots.filter((m) => !isMemoryRecordObsoleteByClearMeta(m, meta));
  if (next.length === memorySnapshots.length) return false;
  memorySnapshots = next;
  pruneMemoryClearEpochMap();
  return true;
}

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

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore SecurityError in sandboxed/private contexts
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

function cloneSnapshotRecord(record: DraftSnapshotRecord, durableOverride?: boolean): DraftSnapshotRecord {
  return {
    ...record,
    ...(durableOverride !== undefined ? { durable: durableOverride } : {}),
    build: cloneBuildData(record.build),
  };
}

function normalizeLocale(raw: unknown): Locale {
  if (raw === 'en' || raw === 'zh-TW' || raw === 'zh-CN') return raw;
  return 'zh-CN';
}

export function isValidBuild(raw: unknown): raw is BuildData {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<BuildData>;
  return (
    (candidate.game === 'poe1' || candidate.game === 'poe2') &&
    typeof candidate.tree === 'object' &&
    candidate.tree !== null &&
    Array.isArray(candidate.tree.allocatedNodeIds)
  );
}

function readPersistedClearMeta(): { epoch: number; savedAt: number } | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(CLEAR_EPOCH_LS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { epoch?: unknown; savedAt?: unknown } | null;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.epoch === 'number' &&
      Number.isFinite(parsed.epoch) &&
      typeof parsed.savedAt === 'number' &&
      Number.isFinite(parsed.savedAt)
    ) {
      return { epoch: parsed.epoch, savedAt: parsed.savedAt };
    }
    return null;
  } catch {
    return null;
  }
}

function getEffectiveClearMeta(): { epoch: number; savedAt: number } {
  const persisted = readPersistedClearMeta();
  const epoch = Math.max(knownClearEpoch, persisted?.epoch ?? 0);
  const savedAt = Math.max(knownClearSavedAt, persisted?.savedAt ?? 0);
  knownClearEpoch = epoch;
  knownClearSavedAt = savedAt;
  return { epoch, savedAt };
}

function syncKnownClearMeta(epoch: number, savedAt: number): void {
  const persisted = readPersistedClearMeta();
  const nextEpoch = Math.max(knownClearEpoch, persisted?.epoch ?? 0, epoch);
  const nextSavedAt = Math.max(knownClearSavedAt, persisted?.savedAt ?? 0, savedAt);
  knownClearEpoch = nextEpoch;
  knownClearSavedAt = nextSavedAt;
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(
      CLEAR_EPOCH_LS_STORAGE_KEY,
      JSON.stringify({ epoch: nextEpoch, savedAt: nextSavedAt }),
    );
  } catch {
    // ignore storage quota/security errors
  }
}

function readLocalStorageBuild(): BuildData | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(PERSISTED_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { build?: unknown } | null;
    if (parsed && typeof parsed === 'object' && isValidBuild(parsed.build)) {
      return parsed.build;
    }
    return null;
  } catch {
    return null;
  }
}

function hasValidLocalStorageBuild(): boolean {
  return readLocalStorageBuild() !== null;
}

function isLatestSlot(record: DraftSnapshotRecord): boolean {
  return record.slotType === 'latest' || record.id.startsWith(LATEST_RECOVERY_ID_PREFIX);
}

function getLatestSlotId(game: GameId): string {
  return `${LATEST_RECOVERY_ID_PREFIX}${game}`;
}

function notifySnapshotsChanged(): void {
  snapshotRevision += 1;
  for (const listener of [...snapshotListeners]) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

export function getDraftSnapshotRevision(): number {
  return snapshotRevision;
}

export function getDraftClearAndDeleteRevision(): number {
  return clearAndDeleteRevision;
}

export function subscribeDraftSnapshotsChanged(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

export function resetDraftAutosaveInternalStateForTest(): void {
  clearGeneration += 1;
  if (pendingAutosaveSlot) {
    const waiters = pendingAutosaveSlot.waiters;
    pendingAutosaveSlot.waiters = [];
    pendingAutosaveSlot = null;
    for (const w of waiters) w(null);
  }
  memorySnapshots = [];
  memorySnapshotClearEpochs.clear();
  knownClearEpoch = 0;
  knownClearSavedAt = 0;
  idCounter = 0;
  preserveDraftLatchForCurrentLoad = false;
  snapshotWriteQueue = Promise.resolve();
  snapshotRevision = 0;
  clearAndDeleteRevision = 0;
  snapshotListeners.clear();
}

/**
 * Marks that the user explicitly reset or created a new build in this tab session,
 * preventing cold-start durable recovery from resurrecting the discarded build.
 */
export function markExplicitBuildReset(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(EXPLICIT_RESET_STORAGE_KEY, '1');
  } catch {
    // ignore storage failures
  }
}

export function consumeExplicitBuildReset(): boolean {
  const storage = getSafeSessionStorage();
  if (!storage) return false;
  try {
    const active = storage.getItem(EXPLICIT_RESET_STORAGE_KEY) === '1';
    if (active) {
      storage.removeItem(EXPLICIT_RESET_STORAGE_KEY);
    }
    return active;
  } catch {
    return false;
  }
}

/**
 * Extracts and safely URL-decodes the PoB share code from a `#pob=...` URL hash.
 * Supports both raw Base64URL codes (`#pob=eNrt...==`) and percent-encoded hashes
 * produced by `encodeURIComponent` or chat/browser link wrappers (`#pob=eNrt...%3D%3D`, `%2B`, `%2F`).
 * Falls back to the trimmed raw payload if percent-decoding encounters a malformed `%` sequence.
 */
export function decodeHashPobCode(hash: string): string {
  const safeHash = typeof hash === 'string' ? hash : '';
  if (!safeHash.toLowerCase().startsWith('#pob=')) return '';
  const raw = safeHash.slice(5).trim();
  if (!raw) return '';
  if (!/%[0-9A-Fa-f]{2}/.test(raw)) return raw;
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw;
  }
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

  const pobVal = decodeHashPobCode(safeHash);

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

interface LocalImportedUrlMeta {
  sig: string;
  buildId: string | null;
}

function readLocalImportedUrlMeta(): LocalImportedUrlMeta | null {
  const local = getSafeLocalStorage();
  if (!local) return null;
  try {
    const raw = local.getItem(IMPORTED_URL_SIG_STORAGE_KEY);
    if (!raw || !raw.trim()) return null;
    if (raw.trimStart().startsWith('{')) {
      const parsed = JSON.parse(raw) as { sig?: unknown; buildId?: unknown } | null;
      if (parsed && typeof parsed === 'object' && typeof parsed.sig === 'string' && parsed.sig.trim()) {
        const buildId =
          typeof parsed.buildId === 'string' && parsed.buildId.trim() ? parsed.buildId.trim() : null;
        return { sig: parsed.sig, buildId };
      }
      return null;
    }
    // Legacy raw string payload (unbound to any buildId)
    return { sig: raw, buildId: null };
  } catch {
    return null;
  }
}

export function markUrlImported(signature: string | null, buildId?: string): void {
  if (!signature || !signature.trim()) {
    clearImportedUrlSignature();
    return;
  }
  const session = getSafeSessionStorage();
  if (session) {
    try {
      session.setItem(IMPORTED_URL_SIG_STORAGE_KEY, signature);
    } catch {
      // ignore storage failures
    }
  }
  const explicitId = typeof buildId === 'string' ? buildId.trim() : '';
  const lsBuild = !explicitId ? readLocalStorageBuild() : null;
  const effectiveBuildId =
    explicitId ||
    (lsBuild && typeof lsBuild.id === 'string' ? lsBuild.id.trim() : '');
  const local = getSafeLocalStorage();
  if (local && effectiveBuildId) {
    try {
      local.setItem(
        IMPORTED_URL_SIG_STORAGE_KEY,
        JSON.stringify({ sig: signature, buildId: effectiveBuildId }),
      );
    } catch {
      // ignore storage failures
    }
  }
}

export function getImportedUrlSignature(): string | null {
  const session = getSafeSessionStorage();
  if (session) {
    try {
      const val = session.getItem(IMPORTED_URL_SIG_STORAGE_KEY);
      if (val && val.trim()) return val;
    } catch {
      // fall through to localStorage
    }
  }
  const localMeta = readLocalImportedUrlMeta();
  return localMeta?.sig ?? null;
}

export function clearImportedUrlSignature(): void {
  const session = getSafeSessionStorage();
  if (session) {
    try {
      session.removeItem(IMPORTED_URL_SIG_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  const local = getSafeLocalStorage();
  if (local) {
    try {
      local.removeItem(IMPORTED_URL_SIG_STORAGE_KEY);
    } catch {
      // ignore
    }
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

interface TabDraftStaleSentinel {
  __stale: true;
  savedAt: number;
}

function writeTabDraftStaleSentinel(storage: Storage, savedAt: number): void {
  try {
    storage.removeItem(TAB_DRAFT_STORAGE_KEY);
  } catch {
    // ignore secondary removal errors
  }
  try {
    const sentinel: TabDraftStaleSentinel = { __stale: true, savedAt };
    storage.setItem(TAB_DRAFT_STORAGE_KEY, JSON.stringify(sentinel));
  } catch {
    // ignore secondary sentinel write errors
  }
}

export function writeTabDraft(
  build: BuildData,
  locale: Locale,
  opts?: {
    storageFallback?: boolean;
    preSerializedBuildJson?: string;
    savedAt?: number;
    nonDestructiveOnError?: boolean;
  },
): boolean {
  const storage = getSafeSessionStorage();
  if (!storage) return false;
  const savedAt =
    typeof opts?.savedAt === 'number' && Number.isFinite(opts.savedAt) ? opts.savedAt : Date.now();
  try {
    if (typeof opts?.preSerializedBuildJson === 'string' && opts.preSerializedBuildJson.length > 0) {
      const raw = `{"build":${opts.preSerializedBuildJson},"locale":${JSON.stringify(locale)},"savedAt":${savedAt}${opts.storageFallback ? ',"storageFallback":true' : ''}}`;
      storage.setItem(TAB_DRAFT_STORAGE_KEY, raw);
      return true;
    }
    const payload: TabDraftPayload = {
      build,
      locale,
      savedAt,
      ...(opts?.storageFallback ? { storageFallback: true } : {}),
    };
    storage.setItem(TAB_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    if (!opts?.nonDestructiveOnError) {
      writeTabDraftStaleSentinel(storage, savedAt);
    }
    return false;
  }
}

export function readTabDraft(): TabDraftPayload | null {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(TAB_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as (Partial<TabDraftPayload> & { __stale?: unknown }) | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.__stale === true ||
      !isValidBuild(parsed.build)
    ) {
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

export function readTabDraftStaleAt(): number | null {
  const storage = getSafeSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(TAB_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { __stale?: unknown; savedAt?: unknown } | null;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.__stale === true &&
      typeof parsed.savedAt === 'number' &&
      Number.isFinite(parsed.savedAt)
    ) {
      return parsed.savedAt;
    }
    return null;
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

  // Step 1 (Same tab): tab-local sessionStorage signature
  const session = getSafeSessionStorage();
  let sessionSig: string | null = null;
  if (session) {
    try {
      const val = session.getItem(IMPORTED_URL_SIG_STORAGE_KEY);
      if (val && val.trim()) sessionSig = val;
    } catch {
      sessionSig = null;
    }
  }
  const tabDraft = readTabDraft();
  if (sessionSig && sessionSig === currentSig) {
    return tabDraft !== null || hasValidLocalStorageBuild();
  }

  // Step 2 (Cross-tab / wiped sessionStorage):
  // If this tab already has its own sessionStorage draft without a matching session signature,
  // never let another tab's shared localStorage signature hijack an explicit URL import.
  if (tabDraft !== null) {
    return false;
  }

  const localMeta = readLocalImportedUrlMeta();
  if (!localMeta || localMeta.sig !== currentSig || !localMeta.buildId) {
    return false;
  }
  const lsBuild = readLocalStorageBuild();
  return Boolean(lsBuild && typeof lsBuild.id === 'string' && lsBuild.id.trim() === localMeta.buildId);
}

interface StoredBeforeReplaceRescue extends DraftSnapshotRecord {
  rescueClearEpoch?: number;
}

interface BeforeReplaceRescueEntry {
  storageKey: string;
  record: DraftSnapshotRecord;
  clearEpoch: number;
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown; message?: unknown };
  if (candidate.name === 'QuotaExceededError' || candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (candidate.code === 22 || candidate.code === 1014) {
    return true;
  }
  if (typeof candidate.message === 'string' && /quota/i.test(candidate.message)) {
    return true;
  }
  return false;
}

function listBeforeReplaceRescueStorageKeys(storage: Storage): string[] {
  const keys: string[] = [];
  try {
    const len = storage.length;
    for (let i = 0; i < len; i++) {
      const key = storage.key(i);
      if (
        key &&
        (key === BEFORE_REPLACE_RESCUE_STORAGE_KEY ||
          key.startsWith(BEFORE_REPLACE_RESCUE_PREFIX))
      ) {
        keys.push(key);
      }
    }
  } catch {
    // Fallback check for legacy key if enumeration fails
    try {
      if (storage.getItem(BEFORE_REPLACE_RESCUE_STORAGE_KEY) !== null) {
        keys.push(BEFORE_REPLACE_RESCUE_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }
  return keys;
}

function parseBeforeReplaceRescueRaw(
  storageKey: string,
  raw: string,
): BeforeReplaceRescueEntry | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBeforeReplaceRescue> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (typeof parsed.id !== 'string' || parsed.id.trim().length === 0) return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    if (!isValidBuild(parsed.build)) return null;
    if (parsed.game !== parsed.build.game) return null;
    const fingerprint =
      typeof parsed.fingerprint === 'string' && parsed.fingerprint.trim().length > 0
        ? parsed.fingerprint
        : computeBuildFingerprint(parsed.build);
    const clearEpoch =
      typeof parsed.rescueClearEpoch === 'number' && Number.isFinite(parsed.rescueClearEpoch)
        ? parsed.rescueClearEpoch
        : 0;
    const record: DraftSnapshotRecord = {
      id: parsed.id,
      savedAt: parsed.savedAt,
      reason: 'before-replace',
      slotType: 'history',
      game: parsed.build.game,
      buildId: typeof parsed.buildId === 'string' ? parsed.buildId : parsed.build.id,
      buildName:
        typeof parsed.buildName === 'string'
          ? parsed.buildName
          : parsed.build.name?.trim() || '',
      classId: typeof parsed.classId === 'string' ? parsed.classId : parsed.build.classId,
      ascendancyId:
        typeof parsed.ascendancyId === 'string' ? parsed.ascendancyId : parsed.build.ascendancyId,
      level:
        typeof parsed.level === 'number' && Number.isFinite(parsed.level)
          ? parsed.level
          : parsed.build.level,
      allocatedCount:
        typeof parsed.allocatedCount === 'number' && Number.isFinite(parsed.allocatedCount)
          ? parsed.allocatedCount
          : countAllocatedNodes(parsed.build),
      itemCount:
        typeof parsed.itemCount === 'number' && Number.isFinite(parsed.itemCount)
          ? parsed.itemCount
          : Object.keys(parsed.build.items ?? {}).length,
      fingerprint,
      locale: normalizeLocale(parsed.locale),
      durable: true,
      build: cloneBuildData(parsed.build),
    };
    return { storageKey, record, clearEpoch };
  } catch {
    return null;
  }
}

function readAllBeforeReplaceRescueEntries(): BeforeReplaceRescueEntry[] {
  const storage = getSafeLocalStorage();
  if (!storage) return [];
  const keys = listBeforeReplaceRescueStorageKeys(storage);
  const entries: BeforeReplaceRescueEntry[] = [];
  for (const key of keys) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const entry = parseBeforeReplaceRescueRaw(key, raw);
      if (entry) {
        entries.push(entry);
      }
    } catch {
      // isolate corrupt or unreadable key without affecting sibling rescues
    }
  }
  entries.sort((a, b) => {
    if (b.record.savedAt !== a.record.savedAt) return b.record.savedAt - a.record.savedAt;
    return b.record.id.localeCompare(a.record.id);
  });
  return entries;
}

function isRescueObsoleteByClearMeta(
  entry: BeforeReplaceRescueEntry,
  meta: ClearEpochMetaRecord | null,
): boolean {
  if (!meta) return false;
  return entry.clearEpoch < meta.epoch || entry.record.savedAt <= meta.savedAt;
}

function removeRescueStorageKeys(keys: Iterable<string>): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

function removeRescueStorageKeyIfNotNewer(storageKey: string, maxSavedAt: number): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(storageKey);
    if (raw === null) return;
    const parsed = parseBeforeReplaceRescueRaw(storageKey, raw);
    if (!parsed || parsed.record.savedAt <= maxSavedAt) {
      storage.removeItem(storageKey);
    }
  } catch {
    // ignore
  }
}

function pruneObsoleteBeforeReplaceRescues(
  meta: ClearEpochMetaRecord | null,
): BeforeReplaceRescueEntry[] {
  const entries = readAllBeforeReplaceRescueEntries();
  if (!meta) return entries;
  const valid: BeforeReplaceRescueEntry[] = [];
  const obsoleteKeys: string[] = [];
  for (const entry of entries) {
    if (isRescueObsoleteByClearMeta(entry, meta)) {
      obsoleteKeys.push(entry.storageKey);
    } else {
      valid.push(entry);
    }
  }
  if (obsoleteKeys.length > 0) {
    removeRescueStorageKeys(obsoleteKeys);
  }
  return valid;
}

function deleteBeforeReplaceRescueById(id: string): boolean {
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  const entries = readAllBeforeReplaceRescueEntries();
  const keysToRemove: string[] = [];
  for (const entry of entries) {
    if (entry.record.id === id) {
      keysToRemove.push(entry.storageKey);
    }
  }
  const directKey = `${BEFORE_REPLACE_RESCUE_PREFIX}${id}`;
  if (!keysToRemove.includes(directKey)) {
    try {
      if (storage.getItem(directKey) !== null) {
        keysToRemove.push(directKey);
      }
    } catch {
      // ignore
    }
  }
  if (keysToRemove.length === 0) return false;
  removeRescueStorageKeys(keysToRemove);
  return true;
}

function deleteBeforeReplaceRescuesByFingerprint(fingerprint: string): boolean {
  const entries = readAllBeforeReplaceRescueEntries();
  const keysToRemove = entries
    .filter((entry) => entry.record.fingerprint === fingerprint)
    .map((entry) => entry.storageKey);
  if (keysToRemove.length === 0) return false;
  removeRescueStorageKeys(keysToRemove);
  return true;
}

/**
 * Synchronously persists a durable `before-replace` rescue snapshot to localStorage
 * under bounded per-record keys so repeated replacements while IndexedDB is offline
 * preserve multiple prior builds across cold reloads.
 */
export function writeBeforeReplaceRescue(build: BuildData, locale: Locale): boolean {
  if (!isValidBuild(build)) return false;
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    const clonedBuild = cloneBuildData(build);
    const fingerprint = computeBuildFingerprint(clonedBuild);
    const existingEntries = readAllBeforeReplaceRescueEntries();
    const maxExistingSavedAt = existingEntries.reduce(
      (max, entry) => (entry.record.savedAt > max ? entry.record.savedAt : max),
      0,
    );
    const { epoch: effectiveClearEpoch, savedAt: effectiveClearSavedAt } = getEffectiveClearMeta();
    const minFloor = Math.max(effectiveClearSavedAt, maxExistingSavedAt);
    const now = Date.now() <= minFloor ? minFloor + 1 : Date.now();

    const matchingFpEntries = existingEntries.filter(
      (entry) => entry.record.fingerprint === fingerprint,
    );
    const reusablePrefixedEntry = matchingFpEntries.find(
      (entry) => entry.storageKey === `${BEFORE_REPLACE_RESCUE_PREFIX}${entry.record.id}`,
    );

    let id: string;
    if (reusablePrefixedEntry) {
      id = reusablePrefixedEntry.record.id;
    } else {
      idCounter += 1;
      id = `ls_rescue_before_replace_${clonedBuild.game}_${now}_${idCounter}`;
    }
    const targetKey = `${BEFORE_REPLACE_RESCUE_PREFIX}${id}`;

    const record: DraftSnapshotRecord = {
      id,
      savedAt: now,
      reason: 'before-replace',
      slotType: 'history',
      game: clonedBuild.game,
      buildId: clonedBuild.id,
      buildName: clonedBuild.name?.trim() || '',
      classId: clonedBuild.classId,
      ascendancyId: clonedBuild.ascendancyId,
      level: clonedBuild.level,
      allocatedCount: countAllocatedNodes(clonedBuild),
      itemCount: Object.keys(clonedBuild.items ?? {}).length,
      fingerprint,
      locale: normalizeLocale(locale),
      durable: true,
      build: clonedBuild,
    };

    const payload: StoredBeforeReplaceRescue = {
      ...record,
      rescueClearEpoch: effectiveClearEpoch,
    };
    const serialized = JSON.stringify(payload);

    // On QuotaExceededError, first reclaim any corrupt/unparseable rescue keys, then evict
    // oldest sibling rescues one-by-one with a rollback stack in case the write still fails.
    const evictableOldestFirst = existingEntries
      .filter((entry) => entry.storageKey !== targetKey)
      .reverse();
    const evictedRollbackStack: Array<{ key: string; raw: string }> = [];
    let reclaimedCorruptKeys = false;

    const restoreEvicted = (): void => {
      for (let i = evictedRollbackStack.length - 1; i >= 0; i--) {
        const item = evictedRollbackStack[i]!;
        try {
          storage.setItem(item.key, item.raw);
        } catch {
          // best-effort restore newest-first
        }
      }
    };

    const reclaimCorruptRescueKeys = (): boolean => {
      let removedAny = false;
      const allKeys = listBeforeReplaceRescueStorageKeys(storage);
      for (const key of allKeys) {
        if (key === targetKey) continue;
        try {
          const raw = storage.getItem(key);
          if (raw === null || parseBeforeReplaceRescueRaw(key, raw) === null) {
            storage.removeItem(key);
            removedAny = true;
          }
        } catch {
          // ignore
        }
      }
      return removedAny;
    };

    let wrote = false;
    while (!wrote) {
      try {
        storage.setItem(targetKey, serialized);
        wrote = true;
      } catch (err) {
        if (!isQuotaExceededError(err)) {
          restoreEvicted();
          return false;
        }
        if (!reclaimedCorruptKeys) {
          reclaimedCorruptKeys = true;
          if (reclaimCorruptRescueKeys()) {
            continue;
          }
        }
        if (evictableOldestFirst.length === 0) {
          restoreEvicted();
          return false;
        }
        const oldest = evictableOldestFirst.shift()!;
        let rawBeforeEvict: string | null = null;
        try {
          rawBeforeEvict = storage.getItem(oldest.storageKey);
        } catch {
          rawBeforeEvict = null;
        }
        try {
          storage.removeItem(oldest.storageKey);
          if (rawBeforeEvict !== null) {
            evictedRollbackStack.push({ key: oldest.storageKey, raw: rawBeforeEvict });
          }
        } catch {
          restoreEvicted();
          return false;
        }
      }
    }

    // Clean up any duplicate-fingerprint keys (e.g. migrating legacy single-key entry)
    for (const dup of matchingFpEntries) {
      if (dup.storageKey !== targetKey) {
        try {
          storage.removeItem(dup.storageKey);
        } catch {
          // ignore
        }
      }
    }

    // Enforce bounded MAX_RESCUE_RECORDS by pruning only the oldest excess keys
    const afterEntries = readAllBeforeReplaceRescueEntries();
    if (afterEntries.length > MAX_RESCUE_RECORDS) {
      const excessKeys = afterEntries
        .filter((entry) => entry.storageKey !== targetKey)
        .slice(MAX_RESCUE_RECORDS - 1)
        .map((entry) => entry.storageKey);
      removeRescueStorageKeys(excessKeys);
    }

    notifySnapshotsChanged();
    return true;
  } catch {
    return false;
  }
}

export function readAllBeforeReplaceRescues(): DraftSnapshotRecord[] {
  const entries = readAllBeforeReplaceRescueEntries();
  const seenFingerprints = new Set<string>();
  const records: DraftSnapshotRecord[] = [];
  for (const entry of entries) {
    if (seenFingerprints.has(entry.record.fingerprint)) continue;
    seenFingerprints.add(entry.record.fingerprint);
    records.push(entry.record);
  }
  return records;
}

export function readBeforeReplaceRescue(): DraftSnapshotRecord | null {
  return readAllBeforeReplaceRescues()[0] ?? null;
}

export function clearBeforeReplaceRescue(): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  const keys = listBeforeReplaceRescueStorageKeys(storage);
  if (!keys.includes(BEFORE_REPLACE_RESCUE_STORAGE_KEY)) {
    keys.push(BEFORE_REPLACE_RESCUE_STORAGE_KEY);
  }
  removeRescueStorageKeys(keys);
}

function canonicalizeValue(val: unknown, key?: string): string {
  if (val === null) return 'null';
  const t = typeof val;
  if (t === 'number') return Number.isFinite(val as number) ? String(val) : 'null';
  if (t === 'boolean') return val ? 'true' : 'false';
  if (t === 'string') return JSON.stringify(val);
  if (Array.isArray(val)) {
    if (key && UNORDERED_NUMBER_ARRAY_KEYS.has(key)) {
      const sorted = [...val].sort((a, b) => Number(a) - Number(b));
      let out = '[';
      for (let i = 0; i < sorted.length; i++) {
        if (i > 0) out += ',';
        const item = sorted[i];
        out += item === undefined ? 'null' : canonicalizeValue(item);
      }
      return `${out}]`;
    }
    let out = '[';
    for (let i = 0; i < val.length; i++) {
      if (i > 0) out += ',';
      const item = val[i];
      out += item === undefined ? 'null' : canonicalizeValue(item);
    }
    return `${out}]`;
  }
  if (t === 'object') {
    const obj = val as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    let out = '{';
    let first = true;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!;
      const v = obj[k];
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      if (!first) out += ',';
      first = false;
      out += `${JSON.stringify(k)}:${canonicalizeValue(v, k)}`;
    }
    return `${out}}`;
  }
  return 'null';
}

/**
 * Fast, deterministic, complete canonical build content fingerprint (zero crypto overhead).
 * Covers every persistable field on `Build`.
 */
export function computeBuildFingerprint(build: BuildData): string {
  const canonical = canonicalizeValue(build);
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

function closeDbQuietly(db: IDBDatabase | null | undefined): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // ignore close errors
  }
}

function openDraftDb(): Promise<IDBDatabase | null> {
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
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('savedAt', 'savedAt', { unique: false });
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

function sortNewestFirst(rows: DraftSnapshotRecord[]): DraftSnapshotRecord[] {
  return [...rows].sort((a, b) => {
    if (b.savedAt !== a.savedAt) return b.savedAt - a.savedAt;
    const aLatest = isLatestSlot(a) ? 1 : 0;
    const bLatest = isLatestSlot(b) ? 1 : 0;
    if (aLatest !== bLatest) return aLatest - bLatest;
    return b.id.localeCompare(a.id);
  });
}

const VALID_DRAFT_SNAPSHOT_REASONS = new Set<DraftSnapshotReason>([
  'autosave',
  'periodic',
  'before-replace',
  'before-reload',
  'manual',
]);

function normalizeDbSnapshotRow(raw: unknown): DraftSnapshotRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<DraftSnapshotRecord>;
  if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0) return null;
  if (typeof candidate.savedAt !== 'number' || !Number.isFinite(candidate.savedAt)) return null;
  if (!isValidBuild(candidate.build)) return null;

  const build = candidate.build;
  if (
    candidate.game !== undefined &&
    candidate.game !== null &&
    (candidate.game as string) !== '' &&
    candidate.game !== build.game
  ) {
    return null;
  }
  const game: GameId = build.game;

  const reason: DraftSnapshotReason =
    typeof candidate.reason === 'string' &&
    VALID_DRAFT_SNAPSHOT_REASONS.has(candidate.reason as DraftSnapshotReason)
      ? (candidate.reason as DraftSnapshotReason)
      : 'autosave';

  const slotType: DraftSnapshotSlotType =
    candidate.slotType === 'latest' || candidate.id.startsWith(LATEST_RECOVERY_ID_PREFIX)
      ? 'latest'
      : 'history';

  const fingerprint =
    typeof candidate.fingerprint === 'string' && candidate.fingerprint.trim().length > 0
      ? candidate.fingerprint
      : computeBuildFingerprint(build);

  const buildId =
    typeof candidate.buildId === 'string' && candidate.buildId.trim().length > 0
      ? candidate.buildId
      : typeof build.id === 'string'
        ? build.id
        : undefined;

  const buildName =
    typeof candidate.buildName === 'string'
      ? candidate.buildName
      : typeof build.name === 'string'
        ? build.name.trim()
        : '';

  const classId =
    typeof candidate.classId === 'string'
      ? candidate.classId
      : typeof build.classId === 'string'
        ? build.classId
        : '';

  const ascendancyId =
    typeof candidate.ascendancyId === 'string'
      ? candidate.ascendancyId
      : typeof build.ascendancyId === 'string'
        ? build.ascendancyId
        : '';

  const level =
    typeof candidate.level === 'number' && Number.isFinite(candidate.level)
      ? candidate.level
      : typeof build.level === 'number' && Number.isFinite(build.level)
        ? build.level
        : 1;

  const allocatedCount =
    typeof candidate.allocatedCount === 'number' && Number.isFinite(candidate.allocatedCount)
      ? candidate.allocatedCount
      : countAllocatedNodes(build);

  const itemCount =
    typeof candidate.itemCount === 'number' && Number.isFinite(candidate.itemCount)
      ? candidate.itemCount
      : build.items && typeof build.items === 'object'
        ? Object.keys(build.items).length
        : 0;

  const locale =
    candidate.locale === 'en' || candidate.locale === 'zh-TW' || candidate.locale === 'zh-CN'
      ? candidate.locale
      : undefined;

  return {
    id: candidate.id,
    savedAt: candidate.savedAt,
    reason,
    slotType,
    game,
    ...(buildId !== undefined ? { buildId } : {}),
    buildName,
    classId,
    ascendancyId,
    level,
    allocatedCount,
    itemCount,
    fingerprint,
    ...(locale ? { locale } : {}),
    durable: true,
    build,
  };
}

function splitDbRows(rawRows: unknown): {
  snapshots: DraftSnapshotRecord[];
  clearMeta: ClearEpochMetaRecord | null;
} {
  const list = Array.isArray(rawRows) ? rawRows : [];
  const snapshots: DraftSnapshotRecord[] = [];
  let clearMeta: ClearEpochMetaRecord | null = null;
  for (const row of list) {
    if (isMetaRecord(row)) {
      if (
        typeof row.epoch === 'number' &&
        Number.isFinite(row.epoch) &&
        typeof row.savedAt === 'number' &&
        Number.isFinite(row.savedAt)
      ) {
        clearMeta = {
          id: CLEAR_EPOCH_META_ID,
          epoch: row.epoch,
          savedAt: row.savedAt,
        };
      }
      continue;
    }
    const normalized = normalizeDbSnapshotRow(row);
    if (normalized) {
      snapshots.push(normalized);
    }
  }
  return {
    snapshots: sortNewestFirst(snapshots),
    clearMeta,
  };
}

function readAllFromDbWithMeta(
  db: IDBDatabase,
): Promise<{ snapshots: DraftSnapshotRecord[]; clearMeta: ClearEpochMetaRecord | null } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (
      res: { snapshots: DraftSnapshotRecord[]; clearMeta: ClearEpochMetaRecord | null } | null,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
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
      tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        try {
          finish(splitDbRows(req.result));
        } catch {
          try {
            tx?.abort();
          } catch {
            // ignore
          }
          finish(null);
        }
      };
      req.onerror = () => finish(null);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

function mergeRecordsForMigration(
  dbRows: readonly DraftSnapshotRecord[],
  memRows: readonly DraftSnapshotRecord[],
  opts?: { markMemoryDurable?: boolean },
): {
  combined: DraftSnapshotRecord[];
  toPutFromMemory: DraftSnapshotRecord[];
  conflictLatestIds: Set<string>;
} {
  const markMemoryDurable = opts?.markMemoryDurable ?? true;
  const byId = new Map<string, DraftSnapshotRecord>();
  const historyFingerprints = new Set<string>();

  for (const row of dbRows) {
    if (isMetaRecord(row)) continue;
    const normalized: DraftSnapshotRecord = { ...row, durable: true };
    byId.set(normalized.id, normalized);
    if (!isLatestSlot(normalized)) {
      historyFingerprints.add(normalized.fingerprint);
    }
  }

  const toPutFromMemory: DraftSnapshotRecord[] = [];
  const conflictLatestIds = new Set<string>();

  // Pass 1: merge non-latest history records first so historyFingerprints is complete
  const nonLatestMem = memRows.filter((m) => !isLatestSlot(m));
  const latestMem = memRows.filter((m) => isLatestSlot(m));

  for (const mem of nonLatestMem) {
    const existing = byId.get(mem.id);
    if (!existing || mem.savedAt > existing.savedAt) {
      const promoted: DraftSnapshotRecord = {
        ...mem,
        durable: markMemoryDurable,
        build: cloneBuildData(mem.build),
      };
      byId.set(promoted.id, promoted);
      toPutFromMemory.push(promoted);
      historyFingerprints.add(promoted.fingerprint);
    }
  }

  // Pass 2: merge per-game latest slots, preserving displaced differing edits as history checkpoints
  for (const mem of latestMem) {
    const existing = byId.get(mem.id);
    if (!existing) {
      const promoted: DraftSnapshotRecord = {
        ...mem,
        durable: markMemoryDurable,
        build: cloneBuildData(mem.build),
      };
      byId.set(promoted.id, promoted);
      toPutFromMemory.push(promoted);
      continue;
    }

    if (existing.fingerprint === mem.fingerprint) {
      if (mem.savedAt > existing.savedAt) {
        const promoted: DraftSnapshotRecord = {
          ...mem,
          durable: markMemoryDurable,
          build: cloneBuildData(mem.build),
        };
        byId.set(promoted.id, promoted);
        toPutFromMemory.push(promoted);
      }
      continue;
    }

    // Distinct fingerprint conflict on the same per-game latest slot:
    // keep the newer savedAt record in the latest slot and promote the displaced older edit to history!
    conflictLatestIds.add(mem.id);
    const memWins = mem.savedAt > existing.savedAt;
    const displaced = memWins ? existing : mem;

    if (memWins) {
      const winnerRecord: DraftSnapshotRecord = {
        ...mem,
        durable: markMemoryDurable,
        build: cloneBuildData(mem.build),
      };
      byId.set(winnerRecord.id, winnerRecord);
      toPutFromMemory.push(winnerRecord);
    }

    if (!historyFingerprints.has(displaced.fingerprint)) {
      idCounter += 1;
      const promotedHistory: DraftSnapshotRecord = {
        ...displaced,
        id: `draft_snap_${displaced.savedAt}_${idCounter}_${Math.random().toString(36).slice(2, 7)}`,
        slotType: 'history',
        durable: memWins ? true : markMemoryDurable,
        build: cloneBuildData(displaced.build),
      };
      byId.set(promotedHistory.id, promotedHistory);
      toPutFromMemory.push(promotedHistory);
      historyFingerprints.add(promotedHistory.fingerprint);
    }
  }

  return {
    combined: sortNewestFirst([...byId.values()]),
    toPutFromMemory,
    conflictLatestIds,
  };
}

function computeHistoryTrimIds(
  historyNewestFirst: readonly DraftSnapshotRecord[],
  newlyWrittenHistoryId: string | null,
): string[] {
  if (historyNewestFirst.length <= MAX_HISTORY_CHECKPOINTS) return [];

  const protectedIds = new Set<string>();
  if (newlyWrittenHistoryId) {
    protectedIds.add(newlyWrittenHistoryId);
  }

  let hasPoe1Latest = false;
  let hasPoe2Latest = false;
  let manualCount = 0;
  let beforeReplaceCount = 0;

  for (const rec of historyNewestFirst) {
    if (rec.game === 'poe1' && !hasPoe1Latest) {
      hasPoe1Latest = true;
      protectedIds.add(rec.id);
    } else if (rec.game === 'poe2' && !hasPoe2Latest) {
      hasPoe2Latest = true;
      protectedIds.add(rec.id);
    }
    if (rec.reason === 'manual' && manualCount < PROTECTED_MANUAL_COUNT) {
      manualCount += 1;
      protectedIds.add(rec.id);
    } else if (rec.reason === 'before-replace' && beforeReplaceCount < PROTECTED_BEFORE_REPLACE_COUNT) {
      beforeReplaceCount += 1;
      protectedIds.add(rec.id);
    }
  }

  const excess = historyNewestFirst.length - MAX_HISTORY_CHECKPOINTS;
  const oldestFirst = [...historyNewestFirst].reverse();
  const toDelete: string[] = [];

  for (const rec of oldestFirst) {
    if (toDelete.length >= excess) break;
    if (!protectedIds.has(rec.id)) {
      toDelete.push(rec.id);
    }
  }

  // Fallback only if protected records alone somehow exceed cap
  if (toDelete.length < excess) {
    for (const rec of oldestFirst) {
      if (toDelete.length >= excess) break;
      if (rec.id !== newlyWrittenHistoryId && !toDelete.includes(rec.id)) {
        toDelete.push(rec.id);
      }
    }
  }

  return toDelete;
}

interface TwoTierWritePlan {
  latestRecord: DraftSnapshotRecord | null;
  historyRecord: DraftSnapshotRecord | null;
  toDeleteIds: string[];
  returnedRecord: DraftSnapshotRecord;
}

function getNormalizedRecordBuildId(rec: DraftSnapshotRecord): string {
  if (typeof rec.buildId === 'string' && rec.buildId.trim().length > 0) {
    return rec.buildId.trim();
  }
  if (typeof rec.build?.id === 'string' && rec.build.id.trim().length > 0) {
    return rec.build.id.trim();
  }
  return '';
}

function buildTwoTierWritePlan(
  existingAll: readonly DraftSnapshotRecord[],
  clonedBuild: BuildData,
  reason: DraftSnapshotReason,
  fingerprint: string,
  durable: boolean,
  opts?: SaveDraftSnapshotOptions,
  minClearSavedAt = 0,
): TwoTierWritePlan {
  const maxExistingSavedAt = existingAll.reduce((max, r) => (r.savedAt > max ? r.savedAt : max), 0);
  const minFloor = Math.max(maxExistingSavedAt, knownClearSavedAt, minClearSavedAt);
  const now =
    typeof opts?.now === 'number' && Number.isFinite(opts.now)
      ? opts.now
      : Date.now() <= minFloor
        ? minFloor + 1
        : Date.now();

  const skipLatest = opts?.skipLatestSlot === true;
  const commonFields = {
    savedAt: now,
    reason,
    game: clonedBuild.game,
    buildId: clonedBuild.id,
    buildName: clonedBuild.name?.trim() || '',
    classId: clonedBuild.classId,
    ascendancyId: clonedBuild.ascendancyId,
    level: clonedBuild.level,
    allocatedCount: countAllocatedNodes(clonedBuild),
    itemCount: Object.keys(clonedBuild.items ?? {}).length,
    fingerprint,
    ...(opts?.locale ? { locale: opts.locale } : {}),
    durable,
    build: clonedBuild,
  };

  // Tier 1: per-game latest recovery slot (omitted when skipLatestSlot is requested)
  const latestRecord: DraftSnapshotRecord | null = skipLatest
    ? null
    : {
        id: getLatestSlotId(clonedBuild.game),
        slotType: 'latest',
        ...commonFields,
      };

  // Tier 2: history checkpoint
  const existingHistory = sortNewestFirst(existingAll.filter((r) => !isLatestSlot(r)));
  const newestGameHistory = existingHistory.find((r) => r.game === clonedBuild.game) ?? null;
  const normalizedBuildId =
    typeof clonedBuild.id === 'string' && clonedBuild.id.trim().length > 0
      ? clonedBuild.id.trim()
      : '';
  const newestBuildHistory = normalizedBuildId
    ? (existingHistory.find(
        (r) => r.game === clonedBuild.game && getNormalizedRecordBuildId(r) === normalizedBuildId,
      ) ?? null)
    : newestGameHistory;

  let historyRecord: DraftSnapshotRecord | null = null;
  let nextHistory: DraftSnapshotRecord[] = existingHistory;

  if (reason === 'manual' || reason === 'before-replace') {
    if (newestGameHistory && newestGameHistory.fingerprint === fingerprint) {
      historyRecord = {
        ...newestGameHistory,
        ...commonFields,
        slotType: 'history',
        ...(opts?.locale
          ? { locale: opts.locale }
          : newestGameHistory.locale
            ? { locale: newestGameHistory.locale }
            : {}),
      };
      nextHistory = sortNewestFirst([
        historyRecord,
        ...existingHistory.filter((r) => r.id !== newestGameHistory.id),
      ]);
    } else {
      idCounter += 1;
      historyRecord = {
        id: `draft_snap_${now}_${idCounter}_${Math.random().toString(36).slice(2, 7)}`,
        slotType: 'history',
        ...commonFields,
      };
      nextHistory = sortNewestFirst([historyRecord, ...existingHistory]);
    }
  } else if (reason === 'before-reload') {
    if (!newestGameHistory || newestGameHistory.fingerprint !== fingerprint) {
      idCounter += 1;
      historyRecord = {
        id: `draft_snap_${now}_${idCounter}_${Math.random().toString(36).slice(2, 7)}`,
        slotType: 'history',
        ...commonFields,
      };
      nextHistory = sortNewestFirst([historyRecord, ...existingHistory]);
    }
  } else {
    // autosave / periodic: evaluate 2-minute interval per (game, buildId) and tolerate backward clock skew
    const refHistory = newestBuildHistory;
    const shouldAppendHistory =
      opts?.forceHistory === true ||
      !refHistory ||
      (refHistory.fingerprint !== fingerprint &&
        (skipLatest ||
          now - refHistory.savedAt >= HISTORY_MIN_INTERVAL_MS ||
          now < refHistory.savedAt));

    if (shouldAppendHistory) {
      idCounter += 1;
      historyRecord = {
        id: `draft_snap_${now}_${idCounter}_${Math.random().toString(36).slice(2, 7)}`,
        slotType: 'history',
        ...commonFields,
      };
      nextHistory = sortNewestFirst([historyRecord, ...existingHistory]);
    }
  }

  const toDeleteIds = computeHistoryTrimIds(nextHistory, historyRecord?.id ?? null);
  const fallbackExisting =
    reason === 'before-reload' ? newestGameHistory : newestBuildHistory ?? newestGameHistory;
  const returnedRecord =
    historyRecord ??
    latestRecord ??
    fallbackExisting ?? {
      id: `draft_snap_${now}_${++idCounter}_${Math.random().toString(36).slice(2, 7)}`,
      slotType: 'history',
      ...commonFields,
    };

  return {
    latestRecord,
    historyRecord,
    toDeleteIds,
    returnedRecord,
  };
}

function formatSnapshotsForList(allRows: readonly DraftSnapshotRecord[]): DraftSnapshotRecord[] {
  const historyRows = sortNewestFirst(allRows.filter((r) => !isLatestSlot(r)));
  const latestRows = allRows.filter((r) => isLatestSlot(r));

  const visibleLatest: DraftSnapshotRecord[] = [];
  for (const latest of latestRows) {
    const gameHistory = historyRows.filter((h) => h.game === latest.game);
    const coveredByNewerOrEqualSameFp = gameHistory.some(
      (h) => h.fingerprint === latest.fingerprint && h.savedAt >= latest.savedAt,
    );
    const newestGameHistory = gameHistory[0] ?? null;
    const coveredByNewestGameHistory =
      newestGameHistory !== null &&
      newestGameHistory.fingerprint === latest.fingerprint &&
      latest.reason !== 'before-reload';

    if (!coveredByNewerOrEqualSameFp && !coveredByNewestGameHistory) {
      visibleLatest.push(latest);
    }
  }

  return sortNewestFirst([...historyRows, ...visibleLatest]).map((r) => cloneSnapshotRecord(r));
}

function writeMemoryFallbackSnapshot(
  clonedBuild: BuildData,
  reason: DraftSnapshotReason,
  fingerprint: string,
  opGen: number,
  opts?: SaveDraftSnapshotOptions,
): DraftSnapshotRecord | null {
  if (opGen !== clearGeneration) return null;
  const { epoch: effectiveEpoch, savedAt: effectiveClearSavedAt } = getEffectiveClearMeta();
  const plan = buildTwoTierWritePlan(
    memorySnapshots,
    clonedBuild,
    reason,
    fingerprint,
    false,
    opts,
    effectiveClearSavedAt,
  );
  const deleteSet = new Set<string>(plan.toDeleteIds);
  if (plan.latestRecord) {
    deleteSet.add(plan.latestRecord.id);
  }
  if (plan.historyRecord) {
    deleteSet.add(plan.historyRecord.id);
  }
  const remaining = memorySnapshots.filter((r) => !deleteSet.has(r.id));
  const next = [
    ...(plan.latestRecord ? [plan.latestRecord] : []),
    ...(plan.historyRecord ? [plan.historyRecord] : []),
    ...remaining,
  ];
  memorySnapshots = sortNewestFirst(next);
  if (plan.latestRecord) {
    setMemoryRecordClearEpoch(plan.latestRecord, effectiveEpoch);
  }
  if (plan.historyRecord) {
    setMemoryRecordClearEpoch(plan.historyRecord, effectiveEpoch);
  }
  pruneMemoryClearEpochMap();
  notifySnapshotsChanged();
  return cloneSnapshotRecord(plan.returnedRecord, false);
}

function mergeRescueIntoList(
  rows: DraftSnapshotRecord[],
  rescue: DraftSnapshotRecord | null,
): DraftSnapshotRecord[] {
  if (!rescue) return rows;
  if (
    rows.some(
      (r) => r.durable === true && !isLatestSlot(r) && r.fingerprint === rescue.fingerprint,
    )
  ) {
    return rows;
  }
  const filtered = rows.filter(
    (r) => !(r.durable !== true && !isLatestSlot(r) && r.fingerprint === rescue.fingerprint),
  );
  return [...filtered, { ...rescue, durable: true }];
}

function mergeRescuesIntoList(
  rows: DraftSnapshotRecord[],
  rescues: readonly DraftSnapshotRecord[],
): DraftSnapshotRecord[] {
  let result = rows;
  for (const rescue of rescues) {
    result = mergeRescueIntoList(result, rescue);
  }
  return result;
}

async function migrateRescuesToIdb(): Promise<DraftSnapshotRecord[] | null> {
  const opGen = clearGeneration;
  const run = async (): Promise<DraftSnapshotRecord[] | null> => {
    if (opGen !== clearGeneration) return null;
    const snapshotEntries = readAllBeforeReplaceRescueEntries();
    if (snapshotEntries.length === 0) {
      return null;
    }
    const db = await openDraftDb();
    if (!db) return null;
    if (opGen !== clearGeneration) {
      closeDbQuietly(db);
      return null;
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (rows: DraftSnapshotRecord[] | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        closeDbQuietly(db);
        resolve(rows);
      };
      let tx: IDBTransaction | null = null;
      const timer = setTimeout(() => {
        try {
          tx?.abort();
        } catch {
          // ignore
        }
        finish(null);
      }, IDB_TX_TIMEOUT_MS);

      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getAllReq = store.getAll();
        let finalRows: DraftSnapshotRecord[] = [];
        const keysToRemoveOnCommit: Array<{ storageKey: string; savedAt: number }> = [];

        getAllReq.onsuccess = () => {
          try {
            if (settled) return;
            if (opGen !== clearGeneration) {
              try {
                tx?.abort();
              } catch {
                // ignore
              }
              finish(null);
              return;
            }
            const { snapshots: dbRows, clearMeta } = splitDbRows(getAllReq.result);
            if (clearMeta) {
              syncKnownClearMeta(clearMeta.epoch, clearMeta.savedAt);
            }

            // Combine entries captured before open with any current LS entries, keyed by storageKey
            const entryByKey = new Map<string, BeforeReplaceRescueEntry>();
            for (const e of snapshotEntries) {
              entryByKey.set(e.storageKey, e);
            }
            for (const e of readAllBeforeReplaceRescueEntries()) {
              const existing = entryByKey.get(e.storageKey);
              if (!existing || e.record.savedAt >= existing.record.savedAt) {
                entryByKey.set(e.storageKey, e);
              }
            }
            const allEntries = [...entryByKey.values()].sort((a, b) => {
              if (b.record.savedAt !== a.record.savedAt) return b.record.savedAt - a.record.savedAt;
              return b.record.id.localeCompare(a.record.id);
            });

            // Only durable HISTORY rows count as backing up a rescue — never volatile latest_recovery_${game}
            const existingHistoryFingerprints = new Set(
              dbRows
                .filter((r) => !isLatestSlot(r) && r.durable === true)
                .map((r) => r.fingerprint),
            );
            const promotedList: DraftSnapshotRecord[] = [];

            for (const entry of allEntries) {
              if (isRescueObsoleteByClearMeta(entry, clearMeta)) {
                // Obsolete rescue predating IDB clear epoch -> remove on commit and NEVER write to IDB!
                keysToRemoveOnCommit.push({
                  storageKey: entry.storageKey,
                  savedAt: entry.record.savedAt,
                });
                continue;
              }
              if (existingHistoryFingerprints.has(entry.record.fingerprint)) {
                keysToRemoveOnCommit.push({
                  storageKey: entry.storageKey,
                  savedAt: entry.record.savedAt,
                });
                continue;
              }
              const promoted: DraftSnapshotRecord = {
                ...entry.record,
                reason: 'before-replace',
                slotType: 'history',
                durable: true,
                build: cloneBuildData(entry.record.build),
              };
              promotedList.push(promoted);
              existingHistoryFingerprints.add(promoted.fingerprint);
              keysToRemoveOnCommit.push({
                storageKey: entry.storageKey,
                savedAt: entry.record.savedAt,
              });
            }

            if (promotedList.length === 0) {
              finalRows = dbRows.map((r) => ({ ...r, durable: true }));
              return;
            }

            const combined = sortNewestFirst([
              ...promotedList,
              ...dbRows.map((r) => ({ ...r, durable: true })),
            ]);
            const historyOnly = sortNewestFirst(combined.filter((r) => !isLatestSlot(r)));
            const trimIds = computeHistoryTrimIds(historyOnly, promotedList[0]?.id ?? null);
            const trimSet = new Set(trimIds);

            for (const promoted of promotedList) {
              if (!trimSet.has(promoted.id)) {
                store.put(promoted);
              }
            }
            for (const oldId of trimIds) {
              store.delete(oldId);
            }
            finalRows = combined.filter((r) => !trimSet.has(r.id));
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
            for (const item of keysToRemoveOnCommit) {
              removeRescueStorageKeyIfNotNewer(item.storageKey, item.savedAt);
            }
            notifySnapshotsChanged();
            finish(finalRows);
          } catch {
            finish(null);
          }
        };
        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch {
        finish(null);
      }
    });
  };

  const task = snapshotWriteQueue.then(run, run);
  snapshotWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

async function migrateMemorySnapshotsToIdb(): Promise<DraftSnapshotRecord[] | null> {
  if (memorySnapshots.length === 0) return null;
  const opGen = clearGeneration;
  const run = async (): Promise<DraftSnapshotRecord[] | null> => {
    if (opGen !== clearGeneration || memorySnapshots.length === 0) return null;
    const db = await openDraftDb();
    if (!db) return null;
    if (opGen !== clearGeneration) {
      closeDbQuietly(db);
      return null;
    }

    const snapshotOfMem = [...memorySnapshots];
    return new Promise((resolve) => {
      let settled = false;
      const finish = (rows: DraftSnapshotRecord[] | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        closeDbQuietly(db);
        resolve(rows);
      };
      let tx: IDBTransaction | null = null;
      const timer = setTimeout(() => {
        try {
          tx?.abort();
        } catch {
          // ignore
        }
        finish(null);
      }, IDB_TX_TIMEOUT_MS);

      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getAllReq = store.getAll();
        let finalRows: DraftSnapshotRecord[] = [];
        const migratedKeys = new Set<string>();

        getAllReq.onsuccess = () => {
          try {
            if (settled) return;
            if (opGen !== clearGeneration) {
              try {
                tx?.abort();
              } catch {
                // ignore
              }
              finish(null);
              return;
            }
            const { snapshots: dbRows, clearMeta } = splitDbRows(getAllReq.result);
            if (clearMeta) {
              syncKnownClearMeta(clearMeta.epoch, clearMeta.savedAt);
            }

            // Discard obsolete memory records predating another tab's clear epoch
            const validMem = snapshotOfMem.filter(
              (mem) => !isMemoryRecordObsoleteByClearMeta(mem, clearMeta),
            );

            const { combined, toPutFromMemory } = mergeRecordsForMigration(dbRows, validMem, {
              markMemoryDurable: true,
            });
            const historyOnly = sortNewestFirst(combined.filter((r) => !isLatestSlot(r)));
            const trimIds = computeHistoryTrimIds(historyOnly, null);
            const trimSet = new Set(trimIds);

            for (const rec of toPutFromMemory) {
              if (!trimSet.has(rec.id)) {
                store.put(rec);
              }
            }
            for (const oldId of trimIds) {
              store.delete(oldId);
            }
            for (const mem of snapshotOfMem) {
              migratedKeys.add(memoryRecordKey(mem));
            }
            finalRows = combined.filter((r) => !trimSet.has(r.id));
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
            memorySnapshots = memorySnapshots.filter((r) => !migratedKeys.has(memoryRecordKey(r)));
            pruneMemoryClearEpochMap();
            notifySnapshotsChanged();
            finish(finalRows);
          } catch {
            finish(null);
          }
        };
        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch {
        finish(null);
      }
    });
  };

  const task = snapshotWriteQueue.then(run, run);
  snapshotWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export async function listDraftSnapshots(): Promise<DraftSnapshotRecord[]> {
  const rescuesAtStart = readAllBeforeReplaceRescues();
  const db = await openDraftDb();
  if (!db) {
    return formatSnapshotsForList(
      mergeRescuesIntoList(
        memorySnapshots.map((r) => ({ ...r, durable: false })),
        rescuesAtStart,
      ),
    );
  }
  const dbRead = await readAllFromDbWithMeta(db);
  closeDbQuietly(db);
  if (!dbRead) {
    return formatSnapshotsForList(
      mergeRescuesIntoList(
        memorySnapshots.map((r) => ({ ...r, durable: false })),
        readAllBeforeReplaceRescues(),
      ),
    );
  }

  const { snapshots: rows, clearMeta } = dbRead;
  if (clearMeta) {
    syncKnownClearMeta(clearMeta.epoch, clearMeta.savedAt);
    if (pruneObsoleteMemorySnapshots(clearMeta)) {
      notifySnapshotsChanged();
    }
  }

  let effectiveRows: DraftSnapshotRecord[] = rows.map((r) => ({ ...r, durable: true }));

  if (memorySnapshots.length > 0) {
    const migrated = await migrateMemorySnapshotsToIdb();
    if (migrated) {
      effectiveRows = migrated.map((r) => ({ ...r, durable: true }));
    } else {
      // Migration failed (e.g., IDB read-only or write failed) — merge unmigrated non-obsolete memory rows
      const validMem = memorySnapshots.filter(
        (mem) => !isMemoryRecordObsoleteByClearMeta(mem, clearMeta),
      );
      const { combined } = mergeRecordsForMigration(rows, validMem, {
        markMemoryDurable: false,
      });
      effectiveRows = combined;
    }
  }

  // Never delete LS rescue keys directly outside snapshotWriteQueue; always delegate cleanup
  // and migration to migrateRescuesToIdb() so keys are only removed in tx.oncomplete after
  // verifying durable history coverage.
  const allRescueEntries = readAllBeforeReplaceRescueEntries();
  if (allRescueEntries.length > 0) {
    const migratedWithRescues = await migrateRescuesToIdb();
    if (migratedWithRescues) {
      effectiveRows = migratedWithRescues.map((r) => ({ ...r, durable: true }));
    } else {
      const remainingValidRescues = readAllBeforeReplaceRescueEntries()
        .filter((entry) => !isRescueObsoleteByClearMeta(entry, clearMeta))
        .map((entry) => entry.record);
      effectiveRows = mergeRescuesIntoList(effectiveRows, remainingValidRescues);
    }
  }

  return formatSnapshotsForList(effectiveRows);
}

/**
 * Reads the newest durable recovery snapshot directly from IndexedDB and durable
 * localStorage `before-replace` rescue records.
 * Never reads transient in-memory fallback records.
 */
export async function readLatestDurableRecoverySnapshot(
  game?: GameId,
): Promise<DraftSnapshotRecord | null> {
  const selectNewest = (rows: DraftSnapshotRecord[]): DraftSnapshotRecord | null => {
    const filtered = game ? rows.filter((r) => r.game === game) : rows;
    if (filtered.length === 0) return null;
    const sortedAll = sortNewestFirst(filtered);
    const latestSlots = sortNewestFirst(filtered.filter((r) => isLatestSlot(r)));
    const newestAll = sortedAll[0];
    const newestLatest = latestSlots[0];
    const chosen =
      newestLatest && (!newestAll || newestLatest.savedAt >= newestAll.savedAt)
        ? newestLatest
        : newestAll;
    return chosen ? cloneSnapshotRecord(chosen, true) : null;
  };

  const db = await openDraftDb();
  if (!db) {
    return selectNewest(readAllBeforeReplaceRescues());
  }
  const dbRead = await readAllFromDbWithMeta(db);
  closeDbQuietly(db);
  if (!dbRead) {
    return selectNewest(readAllBeforeReplaceRescues());
  }

  const { snapshots: rows, clearMeta } = dbRead;
  if (clearMeta) {
    syncKnownClearMeta(clearMeta.epoch, clearMeta.savedAt);
  }

  const validRescues = pruneObsoleteBeforeReplaceRescues(clearMeta).map((e) => e.record);
  const dbFingerprints = new Set(rows.map((r) => r.fingerprint));
  const extraRescues = validRescues.filter((r) => !dbFingerprints.has(r.fingerprint));

  return selectNewest([...rows, ...extraRescues]);
}

async function executeWriteSnapshot(
  clonedBuild: BuildData,
  reason: DraftSnapshotReason,
  fingerprint: string,
  opGen: number,
  opts?: SaveDraftSnapshotOptions,
): Promise<DraftSnapshotRecord | null> {
  if (opGen !== clearGeneration) return null;

  const db = await openDraftDb();
  if (!db) {
    return writeMemoryFallbackSnapshot(clonedBuild, reason, fingerprint, opGen, opts);
  }
  if (opGen !== clearGeneration) {
    closeDbQuietly(db);
    return null;
  }

  const memAtStart = [...memorySnapshots];

  const durableResult = await new Promise<DraftSnapshotRecord | null>((resolve) => {
    let settled = false;
    const finish = (rec: DraftSnapshotRecord | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      closeDbQuietly(db);
      resolve(rec);
    };
    let tx: IDBTransaction | null = null;
    const timer = setTimeout(() => {
      try {
        tx?.abort();
      } catch {
        // ignore
      }
      finish(null);
    }, IDB_TX_TIMEOUT_MS);

    try {
      tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getAllReq = store.getAll();
      let writtenReturn: DraftSnapshotRecord | null = null;
      const migratedMemKeys = new Set<string>();
      const rescuesToRemoveOnCommit: Array<{ storageKey: string; savedAt: number }> = [];

      getAllReq.onsuccess = () => {
        try {
          if (settled) return;
          if (opGen !== clearGeneration) {
            try {
              tx?.abort();
            } catch {
              // ignore
            }
            finish(null);
            return;
          }

          const { snapshots: dbRows, clearMeta } = splitDbRows(getAllReq.result);
          if (clearMeta) {
            syncKnownClearMeta(clearMeta.epoch, clearMeta.savedAt);
          }

          const validMem = memAtStart.filter(
            (mem) => !isMemoryRecordObsoleteByClearMeta(mem, clearMeta),
          );
          const { combined, toPutFromMemory, conflictLatestIds } = mergeRecordsForMigration(
            dbRows,
            validMem,
            { markMemoryDurable: true },
          );

          // Migrate non-obsolete localStorage before-replace rescues inside this same readwrite tx,
          // and discard any obsolete rescues predating clearMeta. Only durable HISTORY rows count
          // as backing up a rescue — never volatile latest_recovery_${game}.
          const extraPromoted: DraftSnapshotRecord[] = [];
          const existingHistoryFingerprints = new Set(
            combined
              .filter((r) => !isLatestSlot(r) && r.durable === true)
              .map((r) => r.fingerprint),
          );
          const rescueEntries = readAllBeforeReplaceRescueEntries();
          for (const entry of rescueEntries) {
            if (isRescueObsoleteByClearMeta(entry, clearMeta)) {
              rescuesToRemoveOnCommit.push({
                storageKey: entry.storageKey,
                savedAt: entry.record.savedAt,
              });
              continue;
            }
            if (reason === 'before-replace' && entry.record.fingerprint === fingerprint) {
              rescuesToRemoveOnCommit.push({
                storageKey: entry.storageKey,
                savedAt: entry.record.savedAt,
              });
              continue;
            }
            if (existingHistoryFingerprints.has(entry.record.fingerprint)) {
              rescuesToRemoveOnCommit.push({
                storageKey: entry.storageKey,
                savedAt: entry.record.savedAt,
              });
              continue;
            }
            const promotedRescue: DraftSnapshotRecord = {
              ...entry.record,
              reason: 'before-replace',
              slotType: 'history',
              durable: true,
              build: cloneBuildData(entry.record.build),
            };
            combined.push(promotedRescue);
            extraPromoted.push(promotedRescue);
            existingHistoryFingerprints.add(promotedRescue.fingerprint);
            rescuesToRemoveOnCommit.push({
              storageKey: entry.storageKey,
              savedAt: entry.record.savedAt,
            });
          }

          // Before overwriting latest_recovery_${game} (when not skipping latest slot):
          // promote any displaced latest slot whose fingerprint isn't covered by history yet
          // either from a migration conflict OR from another tab/buildId (online multi-tab).
          const targetLatestId = getLatestSlotId(clonedBuild.game);
          if (opts?.skipLatestSlot !== true) {
            const existingLatest = combined.find((r) => r.id === targetLatestId);
            if (existingLatest && existingLatest.fingerprint !== fingerprint) {
              const existingBuildId = getNormalizedRecordBuildId(existingLatest);
              const incomingBuildId =
                typeof clonedBuild.id === 'string' && clonedBuild.id.trim().length > 0
                  ? clonedBuild.id.trim()
                  : '';
              const isCrossBuildDisplacement = Boolean(
                existingBuildId && incomingBuildId && existingBuildId !== incomingBuildId,
              );
              if (conflictLatestIds.has(targetLatestId) || isCrossBuildDisplacement) {
                const hasHistoryForExisting = combined.some(
                  (r) => !isLatestSlot(r) && r.fingerprint === existingLatest.fingerprint,
                );
                if (!hasHistoryForExisting) {
                  idCounter += 1;
                  const promotedLatest: DraftSnapshotRecord = {
                    ...existingLatest,
                    id: `draft_snap_${existingLatest.savedAt}_${idCounter}_${Math.random().toString(36).slice(2, 7)}`,
                    slotType: 'history',
                    durable: true,
                    build: cloneBuildData(existingLatest.build),
                  };
                  combined.push(promotedLatest);
                  extraPromoted.push(promotedLatest);
                }
              }
            }
          }

          const plan = buildTwoTierWritePlan(
            combined,
            clonedBuild,
            reason,
            fingerprint,
            true,
            opts,
          );

          const trimSet = new Set<string>(plan.toDeleteIds);
          for (const memRec of [...toPutFromMemory, ...extraPromoted]) {
            if (
              memRec.id !== plan.latestRecord?.id &&
              memRec.id !== plan.historyRecord?.id &&
              !trimSet.has(memRec.id)
            ) {
              store.put(memRec);
            }
          }
          for (const mem of memAtStart) {
            migratedMemKeys.add(memoryRecordKey(mem));
          }

          if (plan.latestRecord) {
            store.put(plan.latestRecord);
          }
          if (plan.historyRecord) {
            store.put(plan.historyRecord);
          }
          for (const oldId of plan.toDeleteIds) {
            store.delete(oldId);
          }

          writtenReturn = plan.returnedRecord;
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
          if (migratedMemKeys.size > 0) {
            memorySnapshots = memorySnapshots.filter(
              (r) => !migratedMemKeys.has(memoryRecordKey(r)),
            );
            pruneMemoryClearEpochMap();
          }
          for (const item of rescuesToRemoveOnCommit) {
            removeRescueStorageKeyIfNotNewer(item.storageKey, item.savedAt);
          }
          if (reason === 'before-replace') {
            deleteBeforeReplaceRescuesByFingerprint(fingerprint);
          }
          if (writtenReturn) {
            notifySnapshotsChanged();
          }
          finish(writtenReturn ? cloneSnapshotRecord(writtenReturn, true) : null);
        } catch {
          finish(null);
        }
      };
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });

  if (durableResult) {
    return durableResult;
  }
  if (opGen !== clearGeneration) {
    return null;
  }
  // IDB write failed/aborted/timed out — fall back to non-durable memory store
  return writeMemoryFallbackSnapshot(clonedBuild, reason, fingerprint, opGen, opts);
}

export function saveDraftSnapshot(
  build: BuildData,
  reason: DraftSnapshotReason,
  opts?: SaveDraftSnapshotOptions,
): Promise<DraftSnapshotRecord | null> {
  if (!isValidBuild(build)) return Promise.resolve(null);

  const opGen = clearGeneration;
  const fingerprint = computeBuildFingerprint(build);
  const cloned = cloneBuildData(build);

  if (reason === 'autosave' && !opts?.forceHistory && !opts?.skipLatestSlot) {
    if (pendingAutosaveSlot) {
      if (
        pendingAutosaveSlot.opGen === opGen &&
        pendingAutosaveSlot.fingerprint === fingerprint &&
        pendingAutosaveSlot.opts?.now === opts?.now
      ) {
        if (opts?.locale && !pendingAutosaveSlot.opts?.locale) {
          pendingAutosaveSlot.opts = { ...pendingAutosaveSlot.opts, locale: opts.locale };
        }
        return new Promise<DraftSnapshotRecord | null>((resolve) => {
          pendingAutosaveSlot!.waiters.push(resolve);
        });
      }
      // Newer autosave supersedes queued, not-yet-started autosave -> old callers receive null
      const supersededWaiters = pendingAutosaveSlot.waiters;
      pendingAutosaveSlot.opGen = opGen;
      pendingAutosaveSlot.fingerprint = fingerprint;
      pendingAutosaveSlot.build = cloned;
      pendingAutosaveSlot.opts = opts;
      pendingAutosaveSlot.waiters = [];
      for (const w of supersededWaiters) w(null);
      return new Promise<DraftSnapshotRecord | null>((resolve) => {
        pendingAutosaveSlot!.waiters.push(resolve);
      });
    }

    const slot: PendingAutosaveSlot = {
      opGen,
      fingerprint,
      build: cloned,
      opts,
      waiters: [],
    };
    pendingAutosaveSlot = slot;
    const promise = new Promise<DraftSnapshotRecord | null>((resolve) => {
      slot.waiters.push(resolve);
    });

    const run = async (): Promise<void> => {
      if (pendingAutosaveSlot === slot) {
        pendingAutosaveSlot = null;
      }
      const currentWaiters = slot.waiters;
      slot.waiters = [];
      if (currentWaiters.length === 0) return;
      let safeResult: DraftSnapshotRecord | null = null;
      try {
        if (slot.opGen !== clearGeneration) {
          return;
        }
        const result = await executeWriteSnapshot(
          slot.build,
          'autosave',
          slot.fingerprint,
          slot.opGen,
          slot.opts,
        );
        safeResult = result && result.fingerprint === slot.fingerprint ? result : null;
      } catch {
        safeResult = null;
      } finally {
        for (const w of currentWaiters) {
          try {
            w(safeResult ? cloneSnapshotRecord(safeResult) : null);
          } catch {
            try {
              w(null);
            } catch {
              // ignore
            }
          }
        }
      }
    };

    snapshotWriteQueue = snapshotWriteQueue.then(run, run);
    return promise;
  }

  // Non-coalesced reasons (manual / before-replace / before-reload / periodic / forceHistory / skipLatestSlot):
  // detach any earlier pending autosave so future autosaves cannot jump ahead of this write.
  pendingAutosaveSlot = null;

  const run = async (): Promise<DraftSnapshotRecord | null> => {
    try {
      if (opGen !== clearGeneration) return null;
      const result = await executeWriteSnapshot(cloned, reason, fingerprint, opGen, opts);
      return result && result.fingerprint === fingerprint ? result : null;
    } catch {
      return null;
    }
  };

  const task = snapshotWriteQueue.then(run, run);
  snapshotWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

function removeFromMemorySnapshots(id: string): { removed: boolean; hadOnlyNonDurable: boolean } {
  const target = memorySnapshots.find((r) => r.id === id);
  const toRemove = new Set<string>([id]);
  if (target && !isLatestSlot(target)) {
    const latestId = getLatestSlotId(target.game);
    const matchingLatest = memorySnapshots.find(
      (r) => r.id === latestId && r.fingerprint === target.fingerprint,
    );
    if (matchingLatest) {
      toRemove.add(latestId);
    }
  }
  const beforeLen = memorySnapshots.length;
  memorySnapshots = memorySnapshots.filter((r) => !toRemove.has(r.id));
  pruneMemoryClearEpochMap();
  const removed = memorySnapshots.length < beforeLen;
  const hadOnlyNonDurable = removed && target !== undefined && target.durable !== true;
  return { removed, hadOnlyNonDurable };
}

export function deleteDraftSnapshot(id: string): Promise<boolean> {
  if (id === CLEAR_EPOCH_META_ID) {
    return Promise.resolve(false);
  }
  // Detach pending autosave so newer autosaves queue after this delete
  pendingAutosaveSlot = null;

  const run = async (): Promise<boolean> => {
    if (typeof indexedDB === 'undefined') {
      deleteBeforeReplaceRescueById(id);
      removeFromMemorySnapshots(id);
      clearAndDeleteRevision += 1;
      notifySnapshotsChanged();
      return true;
    }

    const db = await openDraftDb();
    if (!db) {
      const matchesRescue = deleteBeforeReplaceRescueById(id);
      const memResult = removeFromMemorySnapshots(id);
      if (matchesRescue || (memResult.removed && memResult.hadOnlyNonDurable)) {
        clearAndDeleteRevision += 1;
        notifySnapshotsChanged();
        return true;
      }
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
          // ignore
        }
        finish(false);
      }, IDB_TX_TIMEOUT_MS);

      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getAllReq = store.getAll();
        let targetFingerprint: string | null = null;

        getAllReq.onsuccess = () => {
          try {
            if (settled) return;
            const { snapshots: rows } = splitDbRows(getAllReq.result);
            const target = rows.find((r) => r.id === id);
            targetFingerprint = target?.fingerprint ?? null;
            store.delete(id);
            if (target && !isLatestSlot(target)) {
              const latestId = getLatestSlotId(target.game);
              const matchingLatest = rows.find(
                (r) => r.id === latestId && r.fingerprint === target.fingerprint,
              );
              if (matchingLatest) {
                store.delete(latestId);
              }
            }
          } catch {
            try {
              tx?.abort();
            } catch {
              // ignore
            }
            finish(false);
          }
        };

        getAllReq.onerror = () => finish(false);
        tx.oncomplete = () => {
          try {
            if (settled) return;
            removeFromMemorySnapshots(id);
            deleteBeforeReplaceRescueById(id);
            if (targetFingerprint) {
              deleteBeforeReplaceRescuesByFingerprint(targetFingerprint);
            }
            clearAndDeleteRevision += 1;
            notifySnapshotsChanged();
            finish(true);
          } catch {
            finish(false);
          }
        };
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  };

  const task = snapshotWriteQueue.then(run, run);
  snapshotWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

export function clearDraftSnapshots(): Promise<boolean> {
  clearGeneration += 1;
  if (pendingAutosaveSlot) {
    const waiters = pendingAutosaveSlot.waiters;
    pendingAutosaveSlot.waiters = [];
    pendingAutosaveSlot = null;
    for (const w of waiters) w(null);
  }

  const run = async (): Promise<boolean> => {
    const hadLocalRecords =
      memorySnapshots.length > 0 || readAllBeforeReplaceRescueEntries().length > 0;
    memorySnapshots = [];
    memorySnapshotClearEpochs.clear();
    clearBeforeReplaceRescue();
    if (typeof indexedDB === 'undefined') {
      const { epoch, savedAt } = getEffectiveClearMeta();
      syncKnownClearMeta(epoch + 1, Math.max(Date.now(), savedAt + 1));
      clearAndDeleteRevision += 1;
      notifySnapshotsChanged();
      return true;
    }

    const db = await openDraftDb();
    if (!db) {
      if (hadLocalRecords) {
        clearAndDeleteRevision += 1;
      }
      notifySnapshotsChanged();
      return false;
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let incrementedClearRev = false;
      const bumpClearRevOnce = () => {
        if (!incrementedClearRev) {
          incrementedClearRev = true;
          clearAndDeleteRevision += 1;
        }
      };
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        closeDbQuietly(db);
        if (ok || hadLocalRecords) {
          bumpClearRevOnce();
        }
        resolve(ok);
      };
      let tx: IDBTransaction | null = null;
      const timer = setTimeout(() => {
        try {
          tx?.abort();
        } catch {
          // ignore
        }
        finish(false);
      }, IDB_TX_TIMEOUT_MS);

      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getAllReq = store.getAll();
        let nextEpoch = knownClearEpoch + 1;
        let nextSavedAt = Math.max(Date.now(), knownClearSavedAt + 1);

        getAllReq.onsuccess = () => {
          try {
            if (settled) return;
            const rawAll = Array.isArray(getAllReq.result) ? getAllReq.result : [];
            const { clearMeta } = splitDbRows(rawAll);
            for (const raw of rawAll) {
              if (
                !isMetaRecord(raw) &&
                raw &&
                typeof raw === 'object' &&
                typeof (raw as { id?: unknown }).id === 'string'
              ) {
                store.delete((raw as { id: string }).id);
              }
            }
            nextEpoch = Math.max(knownClearEpoch, clearMeta?.epoch ?? 0) + 1;
            nextSavedAt = Math.max(
              Date.now(),
              (clearMeta?.savedAt ?? 0) + 1,
              knownClearSavedAt + 1,
            );
            const nextMeta: ClearEpochMetaRecord = {
              id: CLEAR_EPOCH_META_ID,
              epoch: nextEpoch,
              savedAt: nextSavedAt,
            };
            store.put(nextMeta);
          } catch {
            try {
              tx?.abort();
            } catch {
              // ignore
            }
            finish(false);
          }
        };

        getAllReq.onerror = () => finish(false);
        tx.oncomplete = () => {
          try {
            if (settled) return;
            syncKnownClearMeta(nextEpoch, nextSavedAt);
            clearBeforeReplaceRescue();
            bumpClearRevOnce();
            notifySnapshotsChanged();
            finish(true);
          } catch {
            finish(false);
          }
        };
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  };

  const task = snapshotWriteQueue.then(run, run);
  snapshotWriteQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}
