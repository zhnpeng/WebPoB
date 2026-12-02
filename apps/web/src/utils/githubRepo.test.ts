import { describe, expect, it, vi } from 'vitest';
import {
  fetchGitHubStarCount,
  formatGitHubStarCount,
  GITHUB_REPO_URL,
  GITHUB_STAR_CACHE_KEY,
  readCachedGitHubStars,
  scheduleIdleGitHubStarFetch,
  writeCachedGitHubStars,
  type IdleStarScheduleWindow,
  type StorageLike,
} from './githubRepo';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('githubRepo Star button helpers', () => {
  it('points to the official public WebPoB GitHub repository', () => {
    expect(GITHUB_REPO_URL).toBe('https://github.com/zhnpeng/WebPoB');
  });

  it('formats stargazer counts cleanly across magnitudes', () => {
    expect(formatGitHubStarCount(null)).toBeNull();
    expect(formatGitHubStarCount(undefined)).toBeNull();
    expect(formatGitHubStarCount(-1)).toBeNull();
    expect(formatGitHubStarCount(Number.NaN)).toBeNull();
    expect(formatGitHubStarCount(0)).toBe('0');
    expect(formatGitHubStarCount(42)).toBe('42');
    expect(formatGitHubStarCount(999)).toBe('999');
    expect(formatGitHubStarCount(1000)).toBe('1k');
    expect(formatGitHubStarCount(1250)).toBe('1.3k');
    expect(formatGitHubStarCount(12_345)).toBe('12k');
    expect(formatGitHubStarCount(1_200_000)).toBe('1.2m');
  });

  it('returns fresh cached star counts without issuing a network request', async () => {
    const storage = createMemoryStorage();
    writeCachedGitHubStars(storage, 168, 10_000);
    const fetchSpy = vi.fn();

    const result = await fetchGitHubStarCount({
      storage,
      fetchImpl: fetchSpy as unknown as typeof fetch,
      now: 10_000 + 5_000,
      ttlMs: 60_000,
      bypassDedupe: true,
    });

    expect(result).toBe(168);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches live stargazer count when cache is stale and persists to storage', async () => {
    const storage = createMemoryStorage();
    writeCachedGitHubStars(storage, 12, 1_000);
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json; charset=utf-8' },
      json: async () => ({ stargazers_count: 256 }),
    });

    const result = await fetchGitHubStarCount({
      storage,
      fetchImpl: fetchSpy as unknown as typeof fetch,
      now: 100_000,
      ttlMs: 60_000,
      bypassDedupe: true,
    });

    expect(result).toBe(256);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(readCachedGitHubStars(storage)).toEqual({ count: 256, fetchedAt: 100_000 });
  });

  it('falls back gracefully to stale cached count or null when upstream is unavailable', async () => {
    const storageWithStale = createMemoryStorage({
      [GITHUB_STAR_CACHE_KEY]: JSON.stringify({ count: 88, fetchedAt: 1_000 }),
    });
    const unavailableFetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ stargazers_count: null, unavailable: true }),
    });

    const staleFallback = await fetchGitHubStarCount({
      storage: storageWithStale,
      fetchImpl: unavailableFetch as unknown as typeof fetch,
      now: 500_000,
      ttlMs: 60_000,
      bypassDedupe: true,
    });
    expect(staleFallback).toBe(88);

    const emptyStorage = createMemoryStorage();
    const networkErrorFetch = vi.fn().mockRejectedValue(new Error('offline'));
    const nullFallback = await fetchGitHubStarCount({
      storage: emptyStorage,
      fetchImpl: networkErrorFetch as unknown as typeof fetch,
      now: 500_000,
      ttlMs: 60_000,
      bypassDedupe: true,
    });
    expect(nullFallback).toBeNull();
  });

  it('defers cold star fetch until after window.load + idle callback, and resolves cached counts synchronously', async () => {
    const cachedStorage = createMemoryStorage();
    writeCachedGitHubStars(cachedStorage, 512, 10_000);
    const cachedFetch = vi.fn();
    let syncVal: number | null = null;
    scheduleIdleGitHubStarFetch(
      (n) => {
        syncVal = n;
      },
      {
        storage: cachedStorage,
        fetchImpl: cachedFetch as unknown as typeof fetch,
        now: 12_000,
        ttlMs: 60_000,
      },
    );
    expect(syncVal).toBe(512);
    expect(cachedFetch).not.toHaveBeenCalled();

    // Cold storage while document is still loading: must NOT fire before load + idle!
    const coldStorage = createMemoryStorage();
    let loadHandler: (() => void) | null = null;
    let timerCb: (() => void) | null = null;
    let idleCb: (() => void) | null = null;
    const mockWin: IdleStarScheduleWindow = {
      document: { readyState: 'loading' },
      addEventListener: (type, cb) => {
        if (type === 'load') loadHandler = cb;
      },
      removeEventListener: (type, cb) => {
        if (type === 'load' && loadHandler === cb) loadHandler = null;
      },
      requestIdleCallback: (cb) => {
        idleCb = cb;
        return 1;
      },
      cancelIdleCallback: () => {
        idleCb = null;
      },
      setTimeout: ((cb: () => void) => {
        timerCb = cb;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      }) as unknown as typeof setTimeout,
      clearTimeout: (() => {
        timerCb = null;
      }) as typeof clearTimeout,
    };

    const liveFetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ stargazers_count: 345 }),
    });
    let resolvedStar: number | null = null;
    scheduleIdleGitHubStarFetch(
      (n) => {
        resolvedStar = n;
      },
      {
        storage: coldStorage,
        fetchImpl: liveFetch as unknown as typeof fetch,
        now: 50_000,
        win: mockWin,
        bypassDedupe: true,
      },
    );

    // Before window.load: zero fetch calls, zero timers
    expect(liveFetch).not.toHaveBeenCalled();
    expect(timerCb).toBeNull();
    expect(loadHandler).toBeTypeOf('function');

    // Simulate window.load -> schedules post-load timer, still zero fetch calls
    loadHandler!();
    expect(liveFetch).not.toHaveBeenCalled();
    expect(timerCb).toBeTypeOf('function');

    // Simulate delay timer -> schedules requestIdleCallback, still zero fetch calls
    timerCb!();
    expect(liveFetch).not.toHaveBeenCalled();
    expect(idleCb).toBeTypeOf('function');

    // Simulate browser idle -> finally fetches and resolves star count
    idleCb!();
    await vi.waitFor(() => expect(resolvedStar).toBe(345));
    expect(liveFetch).toHaveBeenCalledTimes(1);
  });
});
