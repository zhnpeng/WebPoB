import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';

afterEach(() => vi.unstubAllGlobals());

async function runWorkerMaxrollImport(
  plannerPayload: Record<string, unknown>,
  opts?: { failLegacyTree503?: boolean },
): Promise<{
  response: { id: number; ok: boolean; build?: Build; error?: string };
  requestedUrls: string[];
}> {
  vi.resetModules();
  const dataRoot = path.resolve('apps/web/public/data');
  const requestedUrls: string[] = [];

  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const cleanPath = raw.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!;
    requestedUrls.push(cleanPath);
    if (raw.includes('planners.maxroll.gg/profiles/poe2/')) {
      return new Response(JSON.stringify(plannerPayload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (opts?.failLegacyTree503 && cleanPath === '/data/poe2-tree-0_5.json') {
      return new Response('Service Unavailable', { status: 503 });
    }
    if (cleanPath.startsWith('/data/')) {
      const filePath = path.join(dataRoot, cleanPath.slice('/data/'.length));
      if (fs.existsSync(filePath)) {
        return new Response(fs.readFileSync(filePath, 'utf8'), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    }
    return new Response('Not Found', { status: 404 });
  }));

  let posted: { id: number; ok: boolean; build?: Build; error?: string } | undefined;
  let onMessage: ((event: MessageEvent) => Promise<void> | void) | null = null;
  vi.stubGlobal('self', {
    postMessage: (msg: { id: number; ok: boolean; build?: Build; error?: string }) => {
      posted = msg;
    },
    set onmessage(fn: ((event: MessageEvent) => Promise<void> | void) | null) {
      onMessage = fn;
    },
    get onmessage() {
      return onMessage;
    },
  });

  await import('./importPob.worker');
  expect(onMessage).toBeTypeOf('function');
  await onMessage!({
    data: {
      id: 1,
      kind: 'maxroll-planner',
      input: 'https://maxroll.gg/poe2/planner/nwgl0t0i',
      proxy: '',
    },
  } as MessageEvent);
  expect(posted).toBeDefined();
  return { response: posted!, requestedUrls };
}

describe('importPob.worker Maxroll PoE 2 tree version routing', () => {
  it.each([
    ['season "404"', { id: 'nwgl0t0i', season: '404', name: 'Legacy Season', data: JSON.stringify({ activeProfile: 0, profiles: [{ name: 'Main', class: 'Mercenary', ascendancy: 'Gemling Legionnaire', level: 93 }] }) }],
    ['profile.version 404', { id: 'nwgl0t0i', name: 'Legacy Version', data: JSON.stringify({ activeProfile: 0, profiles: [{ name: 'Main', class: 'Mercenary', ascendancy: 'Gemling Legionnaire', level: 93, version: 404 }] }) }],
  ])('loads /data/poe2-tree-0_5.json and returns treeVersion 0_5 for %s', async (_label, payload) => {
    const { response, requestedUrls } = await runWorkerMaxrollImport(payload);
    expect(requestedUrls).toContain('/data/poe2-tree-0_5.json');
    expect(requestedUrls.some(u => u.includes('/0_5/'))).toBe(false);
    expect(response.ok).toBe(true);
    expect(response.build?.tree.treeVersion).toBe('0_5');
  });

  it('rejects a 404 legacy planner when /data/poe2-tree-0_5.json returns 503 instead of falling back to 1_0', async () => {
    const payload = {
      id: 'nwgl0t0i',
      season: '404',
      name: 'Legacy 503',
      data: JSON.stringify({ activeProfile: 0, profiles: [{ name: 'Main', class: 'Mercenary', ascendancy: 'Gemling Legionnaire', level: 93, version: 404 }] }),
    };
    const { response, requestedUrls } = await runWorkerMaxrollImport(payload, { failLegacyTree503: true });
    expect(requestedUrls).toContain('/data/poe2-tree-0_5.json');
    expect(response.ok).toBe(false);
    expect(response.error).toContain('0_5');
  });

  it('returns treeVersion 1_0 for current season 405 planners', async () => {
    const payload = {
      id: 'curr405',
      season: '405',
      name: 'Current 1.0',
      data: JSON.stringify({ activeProfile: 0, profiles: [{ name: 'Main', class: 'Mercenary', ascendancy: 'Gemling Legionnaire', level: 93, version: 405 }] }),
    };
    const { response } = await runWorkerMaxrollImport(payload);
    expect(response.ok).toBe(true);
    expect(response.build?.tree.treeVersion).toBe('1_0');
  });
});
