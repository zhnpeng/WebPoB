import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as proxyOnRequest, resolveSafeProxyContentType } from '../../functions/api/proxy';
import { onRequest as timelessLutOnRequest } from '../../functions/api/timeless-lut/[[key]]';
import corsWorker from '../../../cors-proxy/src/worker';

describe('Edge Function security boundaries', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes proxy Content-Type so HTML/SVG/XML never render under WebPoB origin', () => {
    expect(resolveSafeProxyContentType('text/html; charset=utf-8')).toBe('text/plain; charset=utf-8');
    expect(resolveSafeProxyContentType('image/svg+xml')).toBe('text/plain; charset=utf-8');
    expect(resolveSafeProxyContentType('application/xhtml+xml')).toBe('text/plain; charset=utf-8');
    expect(resolveSafeProxyContentType('application/json; charset=utf-8')).toBe('application/json; charset=utf-8');
    expect(resolveSafeProxyContentType('text/plain')).toBe('text/plain; charset=utf-8');
    expect(resolveSafeProxyContentType('Content-type: text/plain')).toBe('text/plain; charset=utf-8');
  });

  it('rejects non-HTTPS schemes, custom ports, URL credentials, and unallowlisted hosts', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('caches', {});

    const forbiddenTargets = [
      'http://pobb.in/abc/raw',
      'https://pobb.in:8443/abc/raw',
      'https://user:secret@pobb.in/abc/raw',
      'https://example.test/internal',
      'http://169.254.169.254/latest/meta-data/',
    ];

    for (const target of forbiddenTargets) {
      const req = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(target)}`);
      const res = await proxyOnRequest({ request: req });
      expect(res.status, target).toBe(403);
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Content-Security-Policy')).toContain('sandbox');

      const workerRes = await corsWorker.fetch(req);
      expect(workerRes.status, `worker:${target}`).toBe(403);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('allows HTTPS redirects inside allowlisted hosts while blocking open redirects to untrusted hosts', async () => {
    vi.stubGlobal('caches', {});
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: 'https://pobb.in/build123/raw' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('<html><script>alert(1)</script>eNrt...</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const allowedRes = await proxyOnRequest({
      request: new Request(
        `https://example.test/api/proxy?url=${encodeURIComponent('https://www.pobb.in/build123')}`,
      ),
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(allowedRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(allowedRes.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    expect(await allowedRes.text()).toContain('eNrt...');

    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: 'https://evil.example.test/steal' },
      }),
    );

    const blockedRedirect = await proxyOnRequest({
      request: new Request(
        `https://example.test/api/proxy?url=${encodeURIComponent('https://pastebin.com/raw/abc')}`,
      ),
    });
    expect(blockedRedirect.status).toBe(403);
    expect(await blockedRedirect.text()).toContain('Redirect target not allowed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects oversized upstream payloads before exhausting Worker memory', async () => {
    vi.stubGlobal('caches', {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('oversized', {
          status: 200,
          headers: {
            'Content-Type': 'text/plain',
            'Content-Length': String(25 * 1024 * 1024),
          },
        }),
      ),
    );

    const res = await proxyOnRequest({
      request: new Request(
        `https://example.test/api/proxy?url=${encodeURIComponent('https://pobb.in/abc/raw')}`,
      ),
    });
    expect(res.status).toBe(413);
  });

  it('marks Cloudflare-challenged upstream 403 responses without caching or returning HTML MIME', async () => {
    vi.stubGlobal('caches', {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><title>Just a moment...</title></html>', {
          status: 403,
          headers: {
            'Content-Type': 'text/html; charset=UTF-8',
            'cf-mitigated': 'challenge',
          },
        }),
      ),
    );

    const res = await proxyOnRequest({
      request: new Request(
        `https://example.test/api/proxy?url=${encodeURIComponent('https://poe.ninja/poe1/pob/raw/sample')}`,
      ),
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('X-WebPoB-Upstream-Challenge')).toBe('cloudflare');
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-WebPoB-Upstream-Challenge');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
  });

  it.each([
    [429, '120', '120'],
    [503, 'Thu, 01 Jan 2026 00:02:00 GMT', 'Thu, 01 Jan 2026 00:02:00 GMT'],
    [429, '-1', null],
    [429, '1'.repeat(65), null],
  ])('sanitizes Retry-After on upstream %i responses', async (status, header, expected) => {
    vi.stubGlobal('caches', {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', {
      status,
      headers: { 'Retry-After': header },
    })));

    const request = new Request('https://example.test/api/proxy');
    const url = new URL(request.url);
    url.searchParams.set('url', 'https://www.pathofexile.com/character-window/get-items');
    const res = await proxyOnRequest({ request: new Request(url) });
    expect(res.status).toBe(status);
    expect(res.headers.get('Retry-After')).toBe(expected);
    expect(res.headers.get('Access-Control-Expose-Headers')).toBe('X-WebPoB-Upstream-Challenge, Retry-After');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each([
    ['text/html; charset=utf-8', '<title>Login</title>'],
    ['text/plain', '  <!DOCTYPE html><html>Login</html>'],
    ['text/plain', '<title>Just a moment...</title>'],
    ['application/json', '<html>Login</html>'],
    ['application/json', '{"error":{"code":3,"message":"Rate limit exceeded"}}'],
    ['application/json', '{truncated'],
  ])('skips edge caching of non-JSON or error character-window payloads served as %s (%s)', async (contentType, body) => {
    const put = vi.fn();
    vi.stubGlobal('caches', { default: { match: vi.fn().mockResolvedValue(undefined), put } });
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { headers: { 'Content-Type': contentType } }));
    vi.stubGlobal('fetch', fetchMock);

    const url = new URL('https://example.test/api/proxy');
    url.searchParams.set('url', 'https://www.pathofexile.com/character-window/get-passive-skills');
    const res = await proxyOnRequest({ request: new Request(url) });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(put).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ cf: { cacheTtl: 0 } }));
  });

  it('caches valid character-window JSON responses at the edge', async () => {
    const put = vi.fn().mockResolvedValue(undefined);
    const match = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('caches', { default: { match, put } });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"hashes":[54447]}', { headers: { 'Content-Type': 'application/json; charset=utf-8' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const url = new URL('https://example.test/api/proxy');
    url.searchParams.set('url', 'https://www.pathofexile.com/character-window/get-passive-skills');
    const res = await proxyOnRequest({ request: new Request(url) });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('public');
    expect(match).toHaveBeenCalledWith(expect.objectContaining({
      url: expect.stringContaining('/api/proxy/character-json-v2'),
    }));
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('bypasses poisoned cached character-window challenge entries and refetches upstream', async () => {
    const poisoned = new Response('<title>Just a moment...</title>', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    const match = vi.fn().mockResolvedValue(poisoned);
    const put = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('caches', { default: { match, put } });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"hashes":[54447]}', { headers: { 'Content-Type': 'application/json; charset=utf-8' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const url = new URL('https://example.test/api/proxy');
    url.searchParams.set('url', 'https://www.pathofexile.com/character-window/get-passive-skills');
    const res = await proxyOnRequest({ request: new Request(url) });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-WebPoB-Cache')).toBe('MISS');
    expect(await res.text()).toBe('{"hashes":[54447]}');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);

    // Valid JSON cache hit still serves HIT without consulting upstream
    fetchMock.mockClear();
    match.mockResolvedValueOnce(new Response('{"hashes":[54447]}', {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }));
    const hitRes = await proxyOnRequest({ request: new Request(url) });
    expect(hitRes.status).toBe(200);
    expect(hitRes.headers.get('X-WebPoB-Cache')).toBe('HIT');
    expect(await hitRes.text()).toBe('{"hashes":[54447]}');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sets nosniff and sandbox CSP headers on Timeless R2 gateway responses', async () => {
    vi.stubGlobal('caches', {});
    const res = await timelessLutOnRequest({
      request: new Request('https://example.test/api/timeless-lut/gv/socket-26725.bin'),
      params: { key: ['gv', 'socket-26725.bin'] },
      env: {
        TIMELESS_LUTS: {
          get: async () => ({
            body: new Response(Uint8Array.of(7, 8, 9)).body!,
            httpEtag: '"etag-1"',
          }),
        },
      },
      waitUntil: () => undefined,
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  it.each([
    'https://poe2db.tw/pob/JsTnqkI30P/raw',
    'https://www.poe2db.tw/pob/JsTnqkI30P/raw',
  ])('allows poe2db.tw host %s in both Pages proxy and CORS worker and normalizes non-standard Content-Type', async (target) => {
    vi.stubGlobal('caches', {});
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response('eNrtSyntheticPoe2dbCode', {
          status: 200,
          headers: { 'Content-Type': 'Content-type: text/plain' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const req = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(target)}`);
    const pagesRes = await proxyOnRequest({ request: req });
    expect(pagesRes.status).toBe(200);
    expect(await pagesRes.text()).toBe('eNrtSyntheticPoe2dbCode');
    expect(pagesRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(pagesRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(pagesRes.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");

    const workerRes = await corsWorker.fetch(req);
    expect(workerRes.status).toBe(200);
    expect(await workerRes.text()).toBe('eNrtSyntheticPoe2dbCode');
    expect(workerRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(workerRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(workerRes.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, target, expect.objectContaining({ redirect: 'manual' }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, target, expect.objectContaining({ redirect: 'manual' }));
  });

  it('blocks spoofed or unsafe poe2db.tw authorities in both Pages proxy and CORS worker without fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('caches', {});

    const forbidden = [
      'https://poe2db.tw.evil.com/pob/JsTnqkI30P/raw',
      'https://notpoe2db.tw/pob/JsTnqkI30P/raw',
      'http://poe2db.tw/pob/JsTnqkI30P/raw',
      'https://poe2db.tw:8443/pob/JsTnqkI30P/raw',
      'https://user:secret@poe2db.tw/pob/JsTnqkI30P/raw',
      'https://poe2db.tw@evil.example.test/pob/JsTnqkI30P/raw',
    ];

    for (const target of forbidden) {
      const req = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(target)}`);
      expect((await proxyOnRequest({ request: req })).status, `pages:${target}`).toBe(403);
      expect((await corsWorker.fetch(req)).status, `worker:${target}`).toBe(403);
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows poe2db.tw HTTPS redirect between allowlisted hosts and blocks redirect to unlisted host', async () => {
    vi.stubGlobal('caches', {});
    const canonical = 'https://poe2db.tw/pob/JsTnqkI30P/raw';
    const wwwUrl = 'https://www.poe2db.tw/pob/JsTnqkI30P/raw';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: canonical } }))
      .mockResolvedValueOnce(new Response('eNrtRedirectedCode', { headers: { 'Content-Type': 'Content-type: text/plain' } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: canonical } }))
      .mockResolvedValueOnce(new Response('eNrtRedirectedCode', { headers: { 'Content-Type': 'Content-type: text/plain' } }));
    vi.stubGlobal('fetch', fetchMock);

    const req = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(wwwUrl)}`);
    const pagesRes = await proxyOnRequest({ request: req });
    expect(pagesRes.status).toBe(200);
    expect(await pagesRes.text()).toBe('eNrtRedirectedCode');
    expect(pagesRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');

    const workerRes = await corsWorker.fetch(req);
    expect(workerRes.status).toBe(200);
    expect(await workerRes.text()).toBe('eNrtRedirectedCode');
    expect(workerRes.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://unlisted.example.test/private' } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://unlisted.example.test/private' } }));
    const blockedReq = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(canonical)}`);
    expect((await proxyOnRequest({ request: blockedReq })).status).toBe(403);
    expect((await corsWorker.fetch(blockedReq)).status).toBe(403);
  });

  it('allows planners.maxroll.gg /profiles/* JSON GET and blocks non-profile paths', async () => {
    vi.stubGlobal('caches', {});
    const allowedTarget = 'https://planners.maxroll.gg/profiles/poe2/fjeurk08';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'fjeurk08', name: 'Sample', data: '{}' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'fjeurk08', name: 'Sample', data: '{}' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const allowedReq = new Request(
      `https://example.test/api/proxy?url=${encodeURIComponent(allowedTarget)}`,
    );
    const pagesRes = await proxyOnRequest({ request: allowedReq });
    expect(pagesRes.status).toBe(200);
    expect(pagesRes.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(pagesRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await pagesRes.text()).toContain('fjeurk08');

    const workerRes = await corsWorker.fetch(allowedReq);
    expect(workerRes.status).toBe(200);
    expect(workerRes.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(await workerRes.text()).toContain('fjeurk08');

    const blockedTargets = [
      'https://planners.maxroll.gg/admin',
      'https://planners.maxroll.gg/',
      'https://planners.maxroll.gg/api/internal',
      'https://planners.maxroll.gg/profiles/../admin',
    ];
    for (const target of blockedTargets) {
      const req = new Request(`https://example.test/api/proxy?url=${encodeURIComponent(target)}`);
      expect((await proxyOnRequest({ request: req })).status, `pages:${target}`).toBe(403);
      expect((await corsWorker.fetch(req)).status, `worker:${target}`).toBe(403);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
