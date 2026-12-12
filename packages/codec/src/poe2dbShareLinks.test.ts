import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSamplePoe2Build } from '@webpob/data';
import {
  encodeBuildToPobCode,
  fetchRemoteBuildCode,
  importBuildFromCode,
  resolveShareUrl,
} from './pobCode.js';

const RAW_ENDPOINT = 'https://poe2db.tw/pob/JsTnqkI30P/raw';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('poe2db.tw share links', () => {
  it.each([
    'https://poe2db.tw/pob/JsTnqkI30P',
    'https://www.poe2db.tw/pob/JsTnqkI30P',
    'https://POE2DB.TW/pob/JsTnqkI30P',
    'https://poe2db.tw/cn/pob/JsTnqkI30P',
    'https://poe2db.tw/tw/pob/JsTnqkI30P',
    'https://poe2db.tw/us/pob/JsTnqkI30P',
    'https://poe2db.tw/zh-tw/pob/JsTnqkI30P',
    'https://poe2db.tw/zh-cn/pob/JsTnqkI30P',
    RAW_ENDPOINT,
    'https://www.poe2db.tw/cn/pob/JsTnqkI30P/raw/',
    'https://poe2db.tw/pob/JsTnqkI30P/',
    'https://poe2db.tw/pob/JsTnqkI30P?lang=cn#skills',
    'https://poe2db.tw/cn/pob/JsTnqkI30P/raw?source=share#tree',
    '  https://poe2db.tw/pob/JsTnqkI30P  ',
  ])('resolves %s to the canonical raw endpoint', (url) => {
    expect(resolveShareUrl(url)).toBe(RAW_ENDPOINT);
  });

  it.each([
    '',
    'poe2db.tw/pob/JsTnqkI30P',
    'https://poe2db.tw/',
    'https://poe2db.tw/pob',
    'https://poe2db.tw/pob/',
    'https://poe2db.tw/cn/pob/',
    'https://poe2db.tw/pob/raw',
    'https://poe2db.tw/pob/RAW',
    'https://poe2db.tw/cn/pob/raw',
    'https://poe2db.tw/pob/api',
    'https://poe2db.tw/pob/API',
    'https://poe2db.tw/pob/api/gen',
    'https://poe2db.tw/pob/api/paste',
    'https://poe2db.tw/pob/gen',
    'https://poe2db.tw/pob/paste',
    'https://poe2db.tw/pob/.',
    'https://poe2db.tw/pob/..',
    'https://poe2db.tw/pob/%2e%2e',
    'https://poe2db.tw/pob/%2f',
    'https://poe2db.tw/pob/%00',
    'https://poe2db.tw/pob/a..b',
    'https://poe2db.tw/pob/.foo',
    'https://poe2db.tw/pob/invalid.id',
    'https://poe2db.tw/pob/JsTnqkI30P/extra',
    'https://poe2db.tw/pob/JsTnqkI30P/raw/extra',
    'https://poe2db.tw/cn/Unique_item',
    'https://poe2db.tw/foo/pob/JsTnqkI30P',
    'https://poe2db.tw:8443/pob/JsTnqkI30P',
    'https://user@poe2db.tw/pob/JsTnqkI30P',
    'https://user:secret@poe2db.tw/pob/JsTnqkI30P',
    'https://poe2db.tw.evil.com/pob/JsTnqkI30P',
    'https://notpoe2db.tw/pob/JsTnqkI30P',
    'https://poe2db.tw@evil.example.test/pob/JsTnqkI30P',
    'http://poe2db.tw/pob/JsTnqkI30P',
    'ftp://poe2db.tw/pob/JsTnqkI30P',
  ])('rejects invalid or unsafe poe2db.tw share URL %s', (url) => {
    expect(resolveShareUrl(url)).toBeNull();
  });

  it.each([undefined, '/api/proxy'])('fetches and decodes a PoE 2 build with proxy %s', async (proxy) => {
    const code = encodeBuildToPobCode(createSamplePoe2Build());
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(`  ${code}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchRemoteBuildCode('https://poe2db.tw/cn/pob/JsTnqkI30P?tab=tree#skills', proxy);
    expect(result).toBe(code);
    expect(importBuildFromCode(result).build.game).toBe('poe2');
    expect(fetchMock).toHaveBeenCalledWith(
      proxy ? `/api/proxy/?url=${encodeURIComponent(RAW_ENDPOINT)}` : RAW_ENDPOINT,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('includes poe2db.tw in the supported-site error for HTML responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<!DOCTYPE html><html><body>Not found</body></html>')));
    await expect(fetchRemoteBuildCode('https://poe2db.tw/pob/JsTnqkI30P'))
      .rejects.toThrow('poe2db.tw');
  });
});
