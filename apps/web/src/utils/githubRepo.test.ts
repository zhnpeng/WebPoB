import { describe, expect, it, vi } from 'vitest';
import {
  fetchGitHubStarCount,
  formatGitHubStarCount,
  GITHUB_REPO_URL,
  GITHUB_STAR_CACHE_KEY,
  readCachedGitHubStars,
  writeCachedGitHubStars,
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
});
