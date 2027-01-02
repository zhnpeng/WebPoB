import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTimelessJewelData, loadOfficialTimelessJewels, registerTimelessJewelData } from './treeLoader.js';
import { registerDataManifest, resetDataCdnState, type DataManifest } from './manifestResolver.js';

const gameEntry = {
  latestTreeVersion: '1_0',
  trees: {},
  classes: 'poe2-classes.json',
  gems: 'poe2-gems.json',
  bases: 'poe2-bases.json',
  uniques: 'poe2-uniques.json',
  timelessJewels: 'poe2-timeless-jewels.json',
};

const manifest: DataManifest = {
  schemaVersion: 1,
  generatedAt: '2027-01-02T00:00:00Z',
  source: 'test',
  games: { poe1: gameEntry, poe2: gameEntry },
  hashes: { 'poe2-timeless-jewels.json': 'ea6cc5bacb' },
};

const syntheticDataset = {
  game: 'poe2',
  conquerorKeystones: [],
  legionPassives: {},
};

beforeEach(() => {
  vi.useFakeTimers();
  registerTimelessJewelData('poe1', null);
  registerTimelessJewelData('poe2', null);
  registerDataManifest(manifest);
  resetDataCdnState();
  vi.stubGlobal('navigator', { onLine: true });
});

afterEach(() => {
  registerTimelessJewelData('poe1', null);
  registerTimelessJewelData('poe2', null);
  registerDataManifest(null);
  resetDataCdnState();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('loadOfficialTimelessJewels transient retry & inflight deduplication', () => {
  it('automatically retries transient network and 5xx errors and deduplicates concurrent callers', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503, headers: { 'Content-Type': 'text/plain' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(syntheticDataset), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
    vi.stubGlobal('fetch', fetchMock);

    const first = loadOfficialTimelessJewels('poe2', '/data');
    const second = loadOfficialTimelessJewels('poe2', '/data/');

    await vi.advanceTimersByTimeAsync(250);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(600);
    const [res1, res2] = await Promise.all([first, second]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/data/poe2-timeless-jewels.json?v=ea6cc5bacb');
    expect(res1).toEqual(syntheticDataset);
    expect(res2).toBe(res1);
    expect(getTimelessJewelData('poe2')).toEqual(syntheticDataset);
  });

  it('skips retries on deterministic HTTP 404 and returns null immediately', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>()
      .mockResolvedValue(new Response('Not Found', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadOfficialTimelessJewels('poe2', '/data');
    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('skips network fetches and backoff sleeps when navigator.onLine is false', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadOfficialTimelessJewels('poe2', '/data');
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('degrades gracefully to null after exhausting retries and allows subsequent manual retry to recover', async () => {
    const fetchMock = vi.fn<(url: string) => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('cellular packet drop 1'))
      .mockRejectedValueOnce(new TypeError('cellular packet drop 2'))
      .mockRejectedValueOnce(new TypeError('cellular packet drop 3'))
      .mockResolvedValueOnce(new Response(JSON.stringify(syntheticDataset), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
    vi.stubGlobal('fetch', fetchMock);

    const exhaustedPromise = loadOfficialTimelessJewels('poe2', '/data');
    await vi.advanceTimersByTimeAsync(250 + 600);
    await expect(exhaustedPromise).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getTimelessJewelData('poe2')).toBeNull();

    // User clicks in-modal Retry after network recovers:
    const recovered = await loadOfficialTimelessJewels('poe2', '/data');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(recovered).toEqual(syntheticDataset);
    expect(getTimelessJewelData('poe2')).toEqual(syntheticDataset);
  });
});
