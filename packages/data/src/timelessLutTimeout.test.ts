import { afterEach, describe, expect, it, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { loadTimelessLutBuffer } from './treeLoader.js';
import { configureDataCdnBase, fetchVersionedDataBytes, resetDataCdnState, TimelessTimeoutError, type DataManifest } from './manifestResolver.js';

afterEach(() => {
  vi.unstubAllGlobals();
  resetDataCdnState();
});

describe('Timeless LUT timeout', () => {
  it.each(['headers', 'body'])('aborts stalled R2 %s and permits retry', async phase => {
    const file = `r2:gv/timeout-${phase}.bin`;
    const compressed = deflateRawSync(Uint8Array.of(1, 2, 3));
    let signal: AbortSignal | undefined;
    const cancel = vi.fn();
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(async (_url, init) => {
        signal = init.signal!;
        if (phase === 'headers') return new Promise<Response>(() => {});
        return new Response(new ReadableStream({ cancel }));
      }).mockResolvedValueOnce(new Response(compressed));
    vi.stubGlobal('fetch', fetchMock);
    const first = loadTimelessLutBuffer(file, '/data', 20);
    const second = loadTimelessLutBuffer(file, '/data', 20);
    await expect(Promise.all([first, second])).rejects.toBeInstanceOf(TimelessTimeoutError);
    expect(signal?.aborted).toBe(true);
    if (phase === 'body') expect(cancel).toHaveBeenCalled();
    expect(await loadTimelessLutBuffer(file)).toEqual(Uint8Array.of(1, 2, 3));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('times out the same-origin body after CDN failure', async () => {
    configureDataCdnBase('https://cdn.example.test');
    const file = 'timeless/test.bin';
    const game = { latestTreeVersion: '1', trees: {}, classes: '', gems: '', bases: '', uniques: '' };
    const manifest: DataManifest = { schemaVersion: 1, generatedAt: '', source: 'test', games: { poe1: game, poe2: game }, hashes: { [file]: 'abc123' } };
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(new ReadableStream()))
      .mockRejectedValueOnce(new Error('CDN unavailable'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchVersionedDataBytes('/data', file, manifest, 20)).rejects.toBeInstanceOf(TimelessTimeoutError);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cdn.example.test/data/timeless/test.bin?v=abc123');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/data/timeless/test.bin?v=abc123');
    expect(fetchMock.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  });
});
