export const GITHUB_REPO_OWNER = 'zhnpeng';
export const GITHUB_REPO_NAME = 'WebPoB';
export const GITHUB_REPO_SLUG = `${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`;
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_SLUG}`;
export const GITHUB_REPO_API_URL = `https://api.github.com/repos/${GITHUB_REPO_SLUG}`;
export const GITHUB_STAR_PROXY_PATH = `/api/proxy?url=${encodeURIComponent(GITHUB_REPO_API_URL)}`;

export const GITHUB_STAR_CACHE_KEY = 'webpob:github-stars:v1';
export const GITHUB_STAR_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export interface CachedGitHubStars {
  count: number;
  fetchedAt: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Formats a GitHub stargazer count following industry conventions (`buttons.github.io` / Shadcn):
 * - `0..999` -> exact integer (`"0"`, `"42"`, `"999"`)
 * - `1,000..9,999` -> 1 decimal (`"1.2k"`, `"1k"` when `.0`)
 * - `10,000..999,999` -> rounded integer `k` (`"12k"`, `"128k"`)
 * - `>= 1,000,000` -> 1 decimal `m` (`"1.2m"`)
 */
export function formatGitHubStarCount(count: number | null | undefined): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
    return null;
  }
  const n = Math.floor(count);
  if (n < 1000) {
    return String(n);
  }
  if (n < 10_000) {
    const k = (n / 1000).toFixed(1).replace(/\.0$/, '');
    return `${k}k`;
  }
  if (n < 1_000_000) {
    return `${Math.round(n / 1000)}k`;
  }
  const m = (n / 1_000_000).toFixed(1).replace(/\.0$/, '');
  return `${m}m`;
}

export function readCachedGitHubStars(
  storage: StorageLike | null | undefined,
): CachedGitHubStars | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(GITHUB_STAR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedGitHubStars>;
    if (
      typeof parsed.count === 'number' &&
      Number.isFinite(parsed.count) &&
      parsed.count >= 0 &&
      typeof parsed.fetchedAt === 'number' &&
      Number.isFinite(parsed.fetchedAt)
    ) {
      return { count: Math.floor(parsed.count), fetchedAt: parsed.fetchedAt };
    }
  } catch {
    // Ignore storage read / JSON parse errors (private mode, quota, corrupted state)
  }
  return null;
}

export function writeCachedGitHubStars(
  storage: StorageLike | null | undefined,
  count: number,
  now: number = Date.now(),
): void {
  if (!storage || !Number.isFinite(count) || count < 0) return;
  try {
    const payload: CachedGitHubStars = { count: Math.floor(count), fetchedAt: now };
    storage.setItem(GITHUB_STAR_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota / private-browsing write errors
  }
}

let inflightStarRequest: Promise<number | null> | null = null;

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export interface FetchGitHubStarOptions {
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
  now?: number;
  ttlMs?: number;
  endpoint?: string;
  bypassDedupe?: boolean;
}

/**
 * Resolves the live GitHub star count for `zhnpeng/WebPoB`:
 * 1. Returns fresh `localStorage` entry immediately within `ttlMs` (default 1 hour).
 * 2. Otherwise queries WebPoB's edge-cached `/api/proxy` endpoint (never throwing or logging console errors).
 * 3. Falls back to stale cached count or `null` when offline / unavailable.
 */
export async function fetchGitHubStarCount(
  options: FetchGitHubStarOptions = {},
): Promise<number | null> {
  const storage = options.storage !== undefined ? options.storage : getDefaultStorage();
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? GITHUB_STAR_CACHE_TTL_MS;
  const cached = readCachedGitHubStars(storage);

  if (cached && now - cached.fetchedAt < ttlMs) {
    return cached.count;
  }

  const runFetch = async (): Promise<number | null> => {
    const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
    if (!fetchFn) {
      return cached?.count ?? null;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
    try {
      const res = await fetchFn(options.endpoint ?? GITHUB_STAR_PROXY_PATH, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) {
        return cached?.count ?? null;
      }
      const contentType = res.headers?.get?.('content-type') ?? '';
      if (contentType && !contentType.toLowerCase().includes('json')) {
        return cached?.count ?? null;
      }
      const data = (await res.json()) as { stargazers_count?: unknown };
      if (typeof data?.stargazers_count === 'number' && Number.isFinite(data.stargazers_count) && data.stargazers_count >= 0) {
        const count = Math.floor(data.stargazers_count);
        writeCachedGitHubStars(storage, count, now);
        return count;
      }
      return cached?.count ?? null;
    } catch {
      return cached?.count ?? null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  if (options.bypassDedupe) {
    return runFetch();
  }
  if (!inflightStarRequest) {
    inflightStarRequest = runFetch().finally(() => {
      inflightStarRequest = null;
    });
  }
  return inflightStarRequest;
}
