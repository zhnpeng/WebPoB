import { describe, expect, it, vi } from 'vitest';
import { installLocalTimelessFixtures } from './timelessE2eFixtures.mjs';

const mockCdp = () => {
  const events = new Map<string, (event: unknown) => void>();
  return {
    send: vi.fn(async () => ({})),
    on: (method: string, handler: (event: unknown) => void) => events.set(method, handler),
    events,
  };
};
describe('local Timeless browser fixtures', () => {
  it.each(['https://staging.example.test', 'https://webpob.pages.dev', 'http://localhost.example.test'])(
    'always leaves remote acceptance on real R2 for %s', async origin => {
      const cdp = mockCdp(), fetchImpl = vi.fn(), readFixtures = vi.fn();
      expect(await installLocalTimelessFixtures(cdp, origin, { fetchImpl, readFixtures })).toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(readFixtures).not.toHaveBeenCalled();
      expect(cdp.send).not.toHaveBeenCalled();
    },
  );
  it('keeps configured local R2 intact', async () => {
    const cdp = mockCdp(), readFixtures = vi.fn();
    expect(await installLocalTimelessFixtures(cdp, 'http://127.0.0.1:4173', {
      fetchImpl: vi.fn(async () => ({ ok: true, status: 200 })), readFixtures,
    })).toBe(false);
    expect(readFixtures).not.toHaveBeenCalled();
    expect(cdp.send).not.toHaveBeenCalled();
  });
  it('only supplies known cells on the same loopback origin', async () => {
    const cdp = mockCdp();
    const session = await installLocalTimelessFixtures(cdp, 'http://127.0.0.1:4173', {
      fetchImpl: vi.fn(async () => ({ ok: false, status: 404 })),
      readFixtures: () => ({ 'r2:gv/socket-6230.bin': 'cHVibGlj' }),
    });
    const handler = cdp.events.get('Fetch.requestPaused')!;
    handler({ requestId: 'known', request: { url: 'http://127.0.0.1:4173/api/timeless-lut/gv/socket-6230.bin' } });
    await vi.waitFor(() => expect(cdp.send).toHaveBeenCalledWith('Fetch.fulfillRequest', expect.objectContaining({
      requestId: 'known', responseCode: 200, body: 'cHVibGlj',
      responseHeaders: expect.arrayContaining([{ name: 'X-WebPoB-E2E-Fixture', value: 'timeless-v1' }]),
    })));
    for (const [requestId, url] of [
      ['unknown', 'http://127.0.0.1:4173/api/timeless-lut/gv/socket-1.bin'],
      ['external', 'https://example.test/api/timeless-lut/gv/socket-6230.bin'],
      ['unrelated', 'http://127.0.0.1:4173/api/proxy'],
    ]) {
      handler({ requestId, request: { url } });
      await vi.waitFor(() => expect(cdp.send).toHaveBeenCalledWith('Fetch.continueRequest', { requestId }));
    }
    expect(session.errors).toEqual([]);
  });
  it('reports route faults instead of substituting fixtures', async () => {
    const cdp = mockCdp();
    await expect(installLocalTimelessFixtures(cdp, 'http://localhost:4173', {
      fetchImpl: vi.fn(async () => ({ ok: false, status: 503 })),
    })).rejects.toThrow('HTTP 503');
    expect(cdp.send).not.toHaveBeenCalled();
  });
  it('collects transport failures without unhandled rejections', async () => {
    const cdp = mockCdp();
    const session = await installLocalTimelessFixtures(cdp, 'http://localhost:4173', {
      fetchImpl: vi.fn(async () => ({ ok: false, status: 404 })),
      readFixtures: () => ({ 'r2:gv/socket-6230.bin': 'cHVibGlj' }),
    });
    cdp.send.mockRejectedValueOnce(new Error('closed browser'));
    cdp.events.get('Fetch.requestPaused')!({ requestId: 'known', request: {
      url: 'http://localhost:4173/api/timeless-lut/gv/socket-6230.bin',
    } });
    await vi.waitFor(() => expect(session.errors).toEqual(['Error: closed browser']));
  });
});
