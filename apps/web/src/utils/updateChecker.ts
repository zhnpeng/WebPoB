import { useEffect, useRef, useState } from 'react';
import type { Build, Locale } from '@webpob/core';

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

/**
 * Passively checks `/version.json` in the background and exposes `AvailableUpdate | null`.
 * Never auto-reloads and never auto-opens any modal.
 */
export function useAppUpdateChecker({
  currentVersion,
  currentGitSha,
  enabled = true,
  initialDelayMs = DEFAULT_INITIAL_DELAY_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  minCheckGapMs = DEFAULT_MIN_CHECK_GAP_MS,
}: UseAppUpdateCheckerOptions): AvailableUpdate | null {
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null);
  const lastCheckAtRef = useRef(0);
  const inflightRef = useRef(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof fetch !== 'function') return;
    let cancelled = false;

    const runCheck = async (force: boolean) => {
      if (cancelled || inflightRef.current) return;
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < minCheckGapMs) return;
      inflightRef.current = true;
      lastCheckAtRef.current = now;
      try {
        const remote = await fetchLatestVersionPayload();
        if (cancelled) return;
        const detected = detectAppUpdate({ version: currentVersion, gitSha: currentGitSha }, remote);
        if (detected) {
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
        }
      } finally {
        inflightRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void runCheck(true);
    }, initialDelayMs);

    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void runCheck(false);
      }
    }, pollIntervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runCheck(false);
      }
    };

    const handleOnline = () => {
      void runCheck(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [currentVersion, currentGitSha, enabled, initialDelayMs, pollIntervalMs, minCheckGapMs]);

  return availableUpdate;
}

/**
 * Safely preserves the user's current build before reloading (only called on explicit user click).
 */
export async function refreshAppPreservingBuild(build: Build, locale: Locale): Promise<void> {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ build, locale }));
  } catch {
    // ignore storage quota errors
  }

  try {
    if (window.location.hash.startsWith('#pob=')) {
      const { encodeBuildToPobCode } = await import('@webpob/codec');
      const code = encodeBuildToPobCode(build);
      window.history.replaceState(null, '', `#pob=${code}`);
    }
  } catch {
    try {
      if (window.location.hash.startsWith('#pob=')) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
      }
    } catch {
      // ignore history errors
    }
  }

  window.location.reload();
}
