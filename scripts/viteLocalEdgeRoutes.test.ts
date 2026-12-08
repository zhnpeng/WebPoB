import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { localEdgeRoutesPlugin } from '../apps/web/tooling/localEdgeRoutes';
import * as productionProxy from '../apps/web/functions/api/proxy';

const upstream = 'https://pobb.in/example-build';
const wegame = 'https://www.wegame.com.cn/api/v1/wegame.pallas.poe2.Profile/GetRoleInfo';
const proxyPath = (url: string) => `/api/proxy?url=${encodeURIComponent(url)}`;
const servers: ReturnType<typeof createServer>[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  })));
});

// Each real HTTP server installs the actual plugin hook before an HTML fallback,
// as Vite does. Only the external upstream fetch is replaced with fixtures.
async function serve(hook: 'configureServer' | 'configurePreviewServer') {
  type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
  let middleware: Middleware | undefined;
  let lastRequest: IncomingMessage | undefined;
  let lastResponse: ServerResponse | undefined;
  let fallbackCalls = 0;
  const plugin = localEdgeRoutesPlugin('{"version":"test"}\n');
  const configure = plugin[hook] as (server: unknown) => void;
  configure({ middlewares: { use(fn: Middleware) { middleware = fn; } } });
  const server = createServer((req, res) => {
    lastRequest = req;
    lastResponse = res;
    middleware!(req, res, () => {
      fallbackCalls++;
      res.setHeader('Content-Type', 'text/html');
      res.end('<html>SPA fallback</html>');
    });
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP fixture');
  const send = (path: string, options: { method?: string; body?: string; headers?: Record<string, string> } = {}) =>
    new Promise<{ status: number; headers: IncomingMessage['headers']; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: address.port, path,
        method: options.method ?? 'GET', headers: options.headers }, res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end(options.body);
    });
  return { send, port: address.port, get request() { return lastRequest!; },
    get response() { return lastResponse!; }, get fallbackCalls() { return fallbackCalls; } };
}

describe.each(['configureServer', 'configurePreviewServer'] as const)('local edge adapter: %s', hook => {
  it('intercepts exact/trailing-slash routes, preserves version metadata and leaves other paths to Vite', async () => {
    const app = await serve(hook);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const path of ['/api/proxy', '/api/proxy/', '/api/proxy///?other=1']) {
      const response = await app.send(path);
      expect(response.status).toBe(400);
      expect(response.headers['content-type']).toContain('application/json');
      expect(JSON.parse(response.body).error).toContain('Missing');
    }
    const denied = await app.send(proxyPath('https://example.test/private'));
    expect(denied.status).toBe(403);
    expect(denied.headers['content-type']).toContain('application/json');
    expect(app.fallbackCalls).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    const version = await app.send('/version.json?fresh=1');
    expect(JSON.parse(version.body)).toEqual({ version: 'test' });
    expect(version.headers['cache-control']).toContain('no-store');
    for (const path of ['/api/proxy-extra', '/api/proxy/nested', '/some-view']) {
      expect((await app.send(path)).body).toContain('SPA fallback');
    }
    expect(app.fallbackCalls).toBe(3);
  });

  it('converts real GET responses and delegates credential stripping and redirect validation', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, {
      status: 302, headers: { location: 'https://poe.ninja/poe1/pob/example' },
    })).mockResolvedValueOnce(new Response('fixture 雪', {
      status: 200, headers: { 'Content-Type': 'text/html', 'Content-Encoding': 'gzip',
        'Content-Length': '999', 'Set-Cookie': 'synthetic=discard' },
    }));
    vi.stubGlobal('fetch', fetch);
    const app = await serve(hook);
    const response = await app.send(proxyPath(upstream), {
      headers: { Cookie: 'synthetic=private', Authorization: 'Bearer synthetic', Origin: 'https://example.test' },
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('fixture 雪');
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(response.headers['content-length']).not.toBe('999');
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of fetch.mock.calls) {
      const headers = new Headers(init.headers);
      expect(headers.has('cookie')).toBe(false);
      expect(headers.has('authorization')).toBe(false);
      expect(init.redirect).toBe('manual');
    }
    fetch.mockReset().mockResolvedValue(new Response(null, { status: 302,
      headers: { location: 'https://example.test/denied' } }));
    const denied = await app.send(proxyPath(upstream));
    expect(denied.status).toBe(403);
    expect(JSON.parse(denied.body).error).toContain('Redirect target not allowed');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(app.fallbackCalls).toBe(0);
  });

  it('preserves bounded public WeGame POST bodies and production request limits', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{"error_code":0,"data":{"example":true}}', {
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetch);
    const app = await serve(hook);
    const body = JSON.stringify({ share_code: 'SYNTHETIC', description: '测试' });
    const response = await app.send(proxyPath(wegame), { method: 'POST', body,
      headers: { 'Content-Type': 'application/json', Cookie: 'synthetic=private' } });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).data.example).toBe(true);
    expect(fetch.mock.calls[0]![1].body).toBe(body);
    expect(fetch.mock.calls[0]![1].method).toBe('POST');
    expect(new Headers(fetch.mock.calls[0]![1].headers).has('cookie')).toBe(false);
    for (const size of [4097, 65 * 1024]) {
      const oversized = await app.send(proxyPath(wegame), { method: 'POST', body: 'x'.repeat(size) });
      expect(oversized.status).toBe(413);
      expect(oversized.headers['content-type']).toContain('application/json');
      expect(JSON.parse(oversized.body).error).toContain('too large');
    }
    const denied = await app.send(proxyPath('https://www.wegame.com.cn/api/private'), { method: 'POST', body });
    expect(denied.status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(app.fallbackCalls).toBe(0);
  });

  it('delegates streamed upstream size enforcement and returns provider failures as non-HTML', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
      cancel() { cancelled = true; },
    });
    const fetch = vi.fn().mockResolvedValueOnce(new Response(stream))
      .mockRejectedValueOnce(new Error('synthetic upstream unavailable'));
    vi.stubGlobal('fetch', fetch);
    const app = await serve(hook);
    const large = await app.send(proxyPath(upstream));
    expect(large.status).toBe(413);
    expect(JSON.parse(large.body).error).toBe('Upstream response too large');
    expect(cancelled).toBe(true);
    const failure = await app.send(proxyPath(upstream));
    expect(failure.status).toBe(504);
    expect(failure.headers['content-type']).toContain('application/json');
    expect(app.fallbackCalls).toBe(0);
  });

  it('keeps preflight and unsupported-method responses ahead of the SPA', async () => {
    const app = await serve(hook);
    const preflight = await app.send('/api/proxy/', { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.body).toBe('');
    expect(preflight.headers['access-control-allow-methods']).toContain('POST');
    const response = await app.send(proxyPath(upstream), { method: 'PUT', body: '{}' });
    expect(response.status).toBe(405);
    expect(JSON.parse(response.body).error).toContain('PUT');
    expect(app.fallbackCalls).toBe(0);
  });

  it('handles request stream errors without exposing exception details or falling through', async () => {
    const app = await serve(hook);
    const response = new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: app.port, path: proxyPath(wegame), method: 'POST' }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => { req.end(); resolve({ status: res.statusCode!, body }); });
      });
      req.on('error', reject);
      req.write('{');
    });
    await vi.waitFor(() => expect(app.request).toBeDefined());
    app.request.emit('error', new Error('synthetic transport internals'));
    expect(await response).toEqual({ status: 400, body: '{"error":"Request body could not be read"}' });
    expect(app.fallbackCalls).toBe(0);
  });

  it('handles aborted uploads and drops late responses after a client disconnect', async () => {
    const app = await serve(hook);
    const handler = vi.spyOn(productionProxy, 'onRequest');
    const upload = request({ host: '127.0.0.1', port: app.port, path: proxyPath(wegame), method: 'POST' });
    upload.on('error', () => undefined);
    upload.write('{');
    await vi.waitFor(() => expect(app.request).toBeDefined());
    const aborted = once(app.request, 'aborted');
    upload.destroy();
    await aborted;
    expect(handler).not.toHaveBeenCalled();

    let finish!: (response: Response) => void;
    let webRequest!: Request;
    handler.mockImplementation(({ request }) => {
      webRequest = request;
      return new Promise(resolve => { finish = resolve; });
    });
    const client = request({ host: '127.0.0.1', port: app.port, path: proxyPath(upstream) });
    client.on('error', () => undefined);
    client.end();
    await vi.waitFor(() => expect(webRequest).toBeDefined());
    const serverResponse = app.response;
    const closed = once(serverResponse, 'close');
    const end = vi.spyOn(serverResponse, 'end');
    client.destroy();
    await closed;
    expect(webRequest.signal.aborted).toBe(true);
    let cancelled = false;
    finish(new Response(new ReadableStream({ cancel() { cancelled = true; } })));
    await vi.waitFor(() => expect(cancelled).toBe(true));
    expect(end).not.toHaveBeenCalled();
    expect(app.fallbackCalls).toBe(0);
  });

  it('uses a stable safe JSON error for unexpected handler or response conversion failures', async () => {
    const handler = vi.spyOn(productionProxy, 'onRequest');
    const broken = new Response('already consumed');
    await broken.text();
    handler.mockRejectedValueOnce(new Error('synthetic implementation detail')).mockResolvedValueOnce(broken);
    const app = await serve(hook);
    for (let i = 0; i < 2; i++) {
      const response = await app.send(proxyPath(upstream));
      expect(response.status).toBe(502);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toBe('{"error":"Local proxy request failed"}');
    }
    expect(app.fallbackCalls).toBe(0);
  });
});
