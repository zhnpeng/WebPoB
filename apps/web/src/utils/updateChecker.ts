import { useCallback, useEffect, useRef, useState } from 'react';
import type { Build, Locale } from '@webpob/core';
import {
  clearImportedUrlSignature,
  markPreserveDraftAcrossReload,
  writeTabDraft,
} from '../storage/draftAutosave';
import { flushRegisteredDrafts } from './lazyWithRetry';

export interface ChangelogEntry {
  version: string;
  date?: string;
  notes: Partial<Record<Locale, string[]>>;
}

export interface RemoteVersionPayload {
  version: string;
  gitSha?: string;
  gitTag?: string;
  branch?: string;
  builtAt?: string;
  changelog?: ChangelogEntry[];
}

export interface AvailableUpdate {
  currentVersion: string;
  currentGitSha: string;
  latestVersion: string;
  latestGitSha: string;
  builtAt: string;
  isSameVersionHotfix: boolean;
  entries: ChangelogEntry[];
}

const STORAGE_KEY = 'webpob_state_v1';
export const LAST_SEEN_VERSION_STORAGE_KEY = 'webpob_last_seen_version_v1';
const DEFAULT_INITIAL_DELAY_MS = 3_000;
const DEFAULT_POLL_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_MIN_CHECK_GAP_MS = 60_000;

export function normalizeVersionString(raw: string): string {
  return String(raw ?? '').trim().replace(/^v/i, '');
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = normalizeVersionString(a)
    .split(/[-+]/)[0]!
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const pb = normalizeVersionString(b)
    .split(/[-+]/)[0]!
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff > 0) return 1;
    if (diff < 0) return -1;
  }
  return 0;
}

function normalizeStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizeRemoteVersionPayload(raw: unknown): RemoteVersionPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.version === 'string' ? normalizeVersionString(obj.version) : '';
  if (!version || !/^\d+\.\d+\.\d+/.test(version)) return null;

  const changelog: ChangelogEntry[] = [];
  if (Array.isArray(obj.changelog)) {
    for (const item of obj.changelog) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const entryVersion = typeof rec.version === 'string' ? normalizeVersionString(rec.version) : '';
      if (!entryVersion || !rec.notes || typeof rec.notes !== 'object') continue;
      const notesRec = rec.notes as Record<string, unknown>;
      const zhCn = normalizeStringList(notesRec['zh-CN']);
      const zhTw = normalizeStringList(notesRec['zh-TW']);
      const en = normalizeStringList(notesRec.en);
      if (!zhCn && !zhTw && !en) continue;
      changelog.push({
        version: entryVersion,
        date: typeof rec.date === 'string' && rec.date.trim() ? rec.date.trim() : undefined,
        notes: {
          ...(zhCn ? { 'zh-CN': zhCn } : {}),
          ...(zhTw ? { 'zh-TW': zhTw } : {}),
          ...(en ? { en } : {}),
        },
      });
    }
  }

  return {
    version,
    gitSha: typeof obj.gitSha === 'string' ? obj.gitSha.trim() : '',
    gitTag: typeof obj.gitTag === 'string' ? obj.gitTag.trim() : '',
    branch: typeof obj.branch === 'string' ? obj.branch.trim() : '',
    builtAt: typeof obj.builtAt === 'string' ? obj.builtAt.trim() : '',
    changelog,
  };
}

export function detectAppUpdate(
  current: { version: string; gitSha: string },
  remote: RemoteVersionPayload | null,
): AvailableUpdate | null {
  if (!remote) return null;
  const curVer = normalizeVersionString(current.version);
  const remVer = normalizeVersionString(remote.version);
  if (!curVer || !remVer) return null;

  const curSha = String(current.gitSha ?? '').trim();
  const remSha = String(remote.gitSha ?? '').trim();
  const cmp = compareSemver(remVer, curVer);

  const sortedChangelog = [...(remote.changelog ?? [])].sort((a, b) => compareSemver(b.version, a.version));

  if (cmp > 0) {
    // Collect all release notes strictly newer than currentVersion and up to latestVersion
    const deltaEntries = sortedChangelog.filter(
      (entry) => compareSemver(entry.version, curVer) > 0 && compareSemver(entry.version, remVer) <= 0,
    );
    const fallbackLatest = sortedChangelog.find((entry) => compareSemver(entry.version, remVer) === 0);
    return {
      currentVersion: curVer,
      currentGitSha: curSha,
      latestVersion: remVer,
      latestGitSha: remSha,
      builtAt: remote.builtAt ?? '',
      isSameVersionHotfix: false,
      entries: deltaEntries.length > 0 ? deltaEntries : fallbackLatest ? [fallbackLatest] : [],
    };
  }

  // Same semver but newer build SHA (e.g., hotfix / staging deploy); ignore 'dev' placeholder
  const validShaDiff =
    cmp === 0 &&
    curSha.length > 0 &&
    remSha.length > 0 &&
    curSha !== 'dev' &&
    remSha !== 'dev' &&
    curSha !== remSha;

  if (validShaDiff) {
    const matched = sortedChangelog.find((entry) => compareSemver(entry.version, remVer) === 0);
    return {
      currentVersion: curVer,
      currentGitSha: curSha,
      latestVersion: remVer,
      latestGitSha: remSha,
      builtAt: remote.builtAt ?? '',
      isSameVersionHotfix: true,
      entries: matched ? [matched] : [],
    };
  }

  return null;
}

export function getLocalizedReleaseNotes(entry: ChangelogEntry, locale: Locale): string[] {
  const order: Locale[] =
    locale === 'zh-TW'
      ? ['zh-TW', 'zh-CN', 'en']
      : locale === 'en'
        ? ['en', 'zh-CN', 'zh-TW']
        : ['zh-CN', 'zh-TW', 'en'];
  for (const key of order) {
    const list = entry.notes[key];
    if (list && list.length > 0) return list;
  }
  return [];
}

export function readLastSeenVersion(
  storage?: Pick<Storage, 'getItem'> | null,
): string | null {
  try {
    const target = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    if (!target) return null;
    const raw = target.getItem(LAST_SEEN_VERSION_STORAGE_KEY);
    if (!raw) return null;
    const normalized = normalizeVersionString(raw);
    return /^\d+\.\d+\.\d+/.test(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

export function markVersionSeen(
  version: string,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const normalized = normalizeVersionString(version);
  if (!normalized || !/^\d+\.\d+\.\d+/.test(normalized)) return;
  try {
    const target = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    target?.setItem(LAST_SEEN_VERSION_STORAGE_KEY, normalized);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function hasUnseenCurrentVersion(
  currentVersion: string,
  lastSeenVersion: string | null,
): boolean {
  const cur = normalizeVersionString(currentVersion);
  if (!cur || !/^\d+\.\d+\.\d+/.test(cur)) return false;
  const seen = lastSeenVersion ? normalizeVersionString(lastSeenVersion) : '';
  if (!seen || !/^\d+\.\d+\.\d+/.test(seen)) return true;
  return compareSemver(cur, seen) > 0;
}

export function resolveModalChangelogEntries(
  currentVersion: string,
  bundledChangelog: readonly ChangelogEntry[],
  availableUpdate: AvailableUpdate | null,
): ChangelogEntry[] {
  if (availableUpdate) return availableUpdate.entries;
  const cur = normalizeVersionString(currentVersion);
  const validCur = /^\d+\.\d+\.\d+/.test(cur);
  return [...bundledChangelog]
    .filter((entry) => {
      const ver = normalizeVersionString(entry.version);
      if (!/^\d+\.\d+\.\d+/.test(ver)) return false;
      return !validCur || compareSemver(ver, cur) <= 0;
    })
    .sort((a, b) => compareSemver(b.version, a.version))
    .slice(0, 8);
}

export async function fetchLatestVersionPayload(
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteVersionPayload | null> {
  try {
    const res = await fetchImpl(`/version.json?_=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') ?? '';
    if (ct && !ct.toLowerCase().includes('json')) return null;
    const data: unknown = await res.json();
    return normalizeRemoteVersionPayload(data);
  } catch {
    return null;
  }
}

export interface UseAppUpdateCheckerOptions {
  currentVersion: string;
  currentGitSha: string;
  enabled?: boolean;
  initialDelayMs?: number;
  pollIntervalMs?: number;
  minCheckGapMs?: number;
}

export type UpdateCheckFeedback = 'idle' | 'up-to-date' | 'error';

export interface ManualCheckFeedbackGuard {
  beginRequest: () => number;
  invalidate: () => void;
  shouldApply: (token: number) => boolean;
}

export function createManualCheckFeedbackGuard(): ManualCheckFeedbackGuard {
  let generation = 0;
  return {
    beginRequest: () => {
      generation += 1;
      return generation;
    },
    invalidate: () => {
      generation += 1;
    },
    shouldApply: (token: number) => token === generation,
  };
}

export interface ExecuteUpdateCheckParams {
  current: { version: string; gitSha: string };
  manual: boolean;
  fetchVersion: () => Promise<RemoteVersionPayload | null>;
  feedbackGuard: ManualCheckFeedbackGuard;
  isMounted: () => boolean;
  onUpdate: (detected: AvailableUpdate) => void;
  onFeedback: (feedback: UpdateCheckFeedback) => void;
  onCheckingChange: (checking: boolean) => void;
}

export async function executeUpdateCheck({
  current,
  manual,
  fetchVersion,
  feedbackGuard,
  isMounted,
  onUpdate,
  onFeedback,
  onCheckingChange,
}: ExecuteUpdateCheckParams): Promise<AvailableUpdate | null> {
  const feedbackToken = manual ? feedbackGuard.beginRequest() : -1;
  if (manual && isMounted()) {
    onCheckingChange(true);
    onFeedback('idle');
  }
  try {
    const remote = await fetchVersion();
    if (!isMounted()) return null;
    if (!remote) {
      if (manual && feedbackGuard.shouldApply(feedbackToken)) {
        onFeedback('error');
      }
      return null;
    }
    const detected = detectAppUpdate(current, remote);
    if (detected) {
      onUpdate(detected);
      if (manual && feedbackGuard.shouldApply(feedbackToken)) {
        onFeedback('idle');
      }
      return detected;
    }
    if (manual && feedbackGuard.shouldApply(feedbackToken)) {
      onFeedback('up-to-date');
    }
    return null;
  } finally {
    if (manual && isMounted() && feedbackGuard.shouldApply(feedbackToken)) {
      onCheckingChange(false);
    }
  }
}

export interface AppUpdateStatus {
  availableUpdate: AvailableUpdate | null;
  checking: boolean;
  checkFeedback: UpdateCheckFeedback;
  checkNow: () => Promise<AvailableUpdate | null>;
  clearCheckFeedback: () => void;
}

/**
 * Passively checks `/version.json` in the background and exposes update status + manual `checkNow`.
 * Never auto-reloads and never auto-opens any modal.
 */
export function useAppUpdateStatus({
  currentVersion,
  currentGitSha,
  enabled = true,
  initialDelayMs = DEFAULT_INITIAL_DELAY_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  minCheckGapMs = DEFAULT_MIN_CHECK_GAP_MS,
}: UseAppUpdateCheckerOptions): AppUpdateStatus {
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<UpdateCheckFeedback>('idle');
  const lastCheckAtRef = useRef(0);
  const inflightFetchRef = useRef<Promise<RemoteVersionPayload | null> | null>(null);
  const feedbackGuardRef = useRef<ManualCheckFeedbackGuard>(createManualCheckFeedbackGuard());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const performCheck = useCallback(
    async (force: boolean, manual: boolean): Promise<AvailableUpdate | null> => {
      if (!enabled || typeof window === 'undefined' || typeof fetch !== 'function') return null;
      const now = Date.now();
      if (!force && !manual && (inflightFetchRef.current || now - lastCheckAtRef.current < minCheckGapMs)) {
        return null;
      }
      const getFetchPromise = () => {
        if (!inflightFetchRef.current) {
          lastCheckAtRef.current = now;
          const next = fetchLatestVersionPayload().finally(() => {
            if (inflightFetchRef.current === next) {
              inflightFetchRef.current = null;
            }
          });
          inflightFetchRef.current = next;
        }
        return inflightFetchRef.current;
      };
      return executeUpdateCheck({
        current: { version: currentVersion, gitSha: currentGitSha },
        manual,
        fetchVersion: getFetchPromise,
        feedbackGuard: feedbackGuardRef.current,
        isMounted: () => mountedRef.current,
        onUpdate: (detected) => {
          setAvailableUpdate((prev) => {
            if (
              prev &&
              prev.latestVersion === detected.latestVersion &&
              prev.latestGitSha === detected.latestGitSha &&
              prev.entries.length === detected.entries.length
            ) {
              return prev;
            }
            return detected;
          });
        },
        onFeedback: setCheckFeedback,
        onCheckingChange: setChecking,
      });
    },
    [currentGitSha, currentVersion, enabled, minCheckGapMs],
  );

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof fetch !== 'function') return;

    const initialTimer = window.setTimeout(() => {
      void performCheck(true, false);
    }, initialDelayMs);

    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void performCheck(false, false);
      }
    }, pollIntervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void performCheck(false, false);
      }
    };

    const handleOnline = () => {
      void performCheck(false, false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [enabled, initialDelayMs, performCheck, pollIntervalMs]);

  const checkNow = useCallback(() => performCheck(true, true), [performCheck]);
  const clearCheckFeedback = useCallback(() => {
    feedbackGuardRef.current.invalidate();
    setChecking(false);
    setCheckFeedback('idle');
  }, []);

  return { availableUpdate, checking, checkFeedback, checkNow, clearCheckFeedback };
}

/**
 * Passively checks `/version.json` in the background and exposes `AvailableUpdate | null`.
 * Never auto-reloads and never auto-opens any modal.
 */
export function useAppUpdateChecker(options: UseAppUpdateCheckerOptions): AvailableUpdate | null {
  return useAppUpdateStatus(options).availableUpdate;
}

/**
 * Pure helper that strips stale `?import=...` query parameters and `#pob=...` hashes
 * while preserving user preferences like `?lang=...`, `?exp=...`, and non-PoB hashes.
 */
export function buildCleanReloadUrl(href: string): string {
  const stripStaleParams = (url: URL) => {
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase() === 'import') {
        url.searchParams.delete(key);
      }
    }
    if (url.hash.toLowerCase().startsWith('#pob=') || url.hash.startsWith('#/share/')) {
      url.hash = '';
    }
  };

  try {
    const url = new URL(href);
    stripStaleParams(url);
    return url.toString();
  } catch {
    try {
      const url = new URL(href, 'http://localhost');
      stripStaleParams(url);
      return `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return href;
    }
  }
}

/**
 * Safely preserves the user's current build before reloading (only called on explicit user click).
 * Synchronously flushes drafts, marks preserve-across-reload, strips stale `?import=` & `#pob=`,
 * and reloads without ever dynamically importing chunks that may be stale after a deploy.
 */
export function refreshAppPreservingBuild(build?: Build, locale?: Locale): void {
  flushRegisteredDrafts();

  if (build && typeof window !== 'undefined') {
    try {
      let resolvedLocale = locale;
      if (!resolvedLocale) {
        const existingRaw = window.localStorage.getItem(STORAGE_KEY);
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw) as { locale?: Locale } | null;
          if (parsed?.locale) resolvedLocale = parsed.locale;
        }
      }
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(resolvedLocale ? { build, locale: resolvedLocale } : { build }),
      );
      writeTabDraft(build, resolvedLocale ?? 'zh-CN');
    } catch {
      writeTabDraft(build, locale ?? 'zh-CN', { storageFallback: true });
    }
  }

  markPreserveDraftAcrossReload();
  clearImportedUrlSignature();

  if (typeof window === 'undefined') return;

  try {
    const cleanUrl = buildCleanReloadUrl(window.location.href);
    if (cleanUrl !== window.location.href) {
      window.history.replaceState(null, '', cleanUrl);
    }
  } catch {
    // ignore history errors
  }

  window.location.reload();
}
