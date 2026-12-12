import fs from 'node:fs';

/** Supply deterministic LUT cells only when a loopback preview has no R2 route. */
export async function installLocalTimelessFixtures(cdp, baseUrl, {
  fetchImpl = fetch,
  readFixtures = () => JSON.parse(fs.readFileSync(new URL('../fixtures/oracle/timeless-r2-golden-shards.json', import.meta.url), 'utf8')),
} = {}) {
  const base = new URL(baseUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) return false;
  const probe = await fetchImpl(new URL('/api/timeless-lut/gv/socket-6230.bin', base), {
    method: 'HEAD', signal: AbortSignal.timeout(10_000),
  });
  if (probe.ok) return false;
  if (probe.status !== 404) throw new Error(`Local Timeless route returned HTTP ${probe.status}`);
  const fixtures = readFixtures();
  const errors = [];
  const handleRequest = async event => {
    const url = new URL(event.request.url);
    const key = 'r2:' + url.pathname.slice('/api/timeless-lut/'.length);
    const body = url.origin === base.origin && url.pathname.startsWith('/api/timeless-lut/')
      ? fixtures[key] : undefined;
    if (typeof body !== 'string') {
      await cdp.send('Fetch.continueRequest', { requestId: event.requestId });
      return;
    }
    await cdp.send('Fetch.fulfillRequest', {
      requestId: event.requestId, responseCode: 200,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/octet-stream' },
        { name: 'X-WebPoB-E2E-Fixture', value: 'timeless-v1' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      body,
    });
  };
  cdp.on('Fetch.requestPaused', event => {
    void handleRequest(event).catch(error => errors.push(String(error)));
  });
  await cdp.send('Fetch.enable', {
    patterns: [{ urlPattern: base.origin + '/api/timeless-lut/*', requestStage: 'Request' }],
  });
  return { errors };
}
