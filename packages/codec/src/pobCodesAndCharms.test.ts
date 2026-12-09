import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build, EquipmentSlotId, Item } from '@webpob/core';
import { createSamplePoe2Build } from '@webpob/data';
import {
  buildToPobXml,
  encodeBuildToPobCode,
  fetchRemoteBuildCode,
  importBuildFromCode,
  resolveShareUrl,
  xmlToBuild,
} from './pobCode.js';
import { parseWeGamePoe2Build } from './poe2/wegameImporter.js';

const CHARM_SLOTS = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;
const RAW_ENDPOINT = 'https://api.pob.codes/Build-ID_01/raw';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pob.codes share links (upstream PoB2 #2641)', () => {
  it.each([
    'https://pob.codes/b/Build-ID_01',
    'https://pob.codes/b/Build-ID_01?compareShare=example#skills',
    'https://pob.codes/b/Build-ID_01/',
    'https://pob.codes/b/Build-ID_01/raw',
    'https://www.pob.codes/b/Build-ID_01/raw/',
    'https://pob.codes/Build-ID_01',
    'https://pob.codes/Build-ID_01/',
    'https://www.pob.codes/Build-ID_01',
    'https://pob.codes/Build-ID_01/raw',
    'https://www.pob.codes/Build-ID_01/raw/',
    RAW_ENDPOINT,
    `${RAW_ENDPOINT}/?source=example#skills`,
    '  https://pob.codes/b/Build-ID_01  ',
  ])('resolves %s to the upstream API raw endpoint', (url) => {
    expect(resolveShareUrl(url)).toBe(RAW_ENDPOINT);
  });

  it.each([
    '',
    'not a URL',
    'pob.codes/b/Build-ID_01',
    'https://pob.codes/',
    'https://pob.codes/b/',
    'https://pob.codes/b/invalid.id',
    'https://pob.codes/b/Build-ID_01/extra',
    'https://pob.codes/Build-ID_01/raw/extra',
    'https://api.pob.codes/Build-ID_01',
    'https://pob.codes.example.test/b/Build-ID_01',
    'https://api.pob.codes.example.test/Build-ID_01/raw',
    'https://pob.codes@evil.example.test/b/Build-ID_01',
    'https://user:secret@pob.codes/b/Build-ID_01',
    'https://pob.codes:8443/b/Build-ID_01',
    'http://pob.codes/b/Build-ID_01',
    'ftp://pob.codes/b/Build-ID_01',
  ])('rejects invalid or unsupported share URL %s', (url) => {
    expect(resolveShareUrl(url)).toBeNull();
  });

  it.each([undefined, '/api/proxy'])('fetches raw code with proxy %s', async (proxy) => {
    const code = encodeBuildToPobCode(createSamplePoe2Build());
    const fetchMock = vi.fn().mockResolvedValue(new Response(`  ${code}\n`));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchRemoteBuildCode('https://pob.codes/b/Build-ID_01?compareShare=example#skills', proxy);
    expect(result).toBe(code);
    expect(importBuildFromCode(result).build.game).toBe('poe2');
    expect(fetchMock).toHaveBeenCalledWith(
      proxy ? `/api/proxy/?url=${encodeURIComponent(RAW_ENDPOINT)}` : RAW_ENDPOINT,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('supports retrying a failed direct fetch through the proxy', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('synthetic-pob-code'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchRemoteBuildCode('https://pob.codes/b/Build-ID_01')).rejects.toThrow('Failed to fetch');
    await expect(fetchRemoteBuildCode('https://pob.codes/b/Build-ID_01', '/api/proxy'))
      .resolves.toBe('synthetic-pob-code');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      RAW_ENDPOINT, `/api/proxy/?url=${encodeURIComponent(RAW_ENDPOINT)}`,
    ]);
  });

  it('includes pob.codes in the supported-site error for HTML responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Example</html>')));
    await expect(fetchRemoteBuildCode('https://pob.codes/b/Build-ID_01'))
      .rejects.toThrow('supported share link (pob.codes / pobb.in');
  });
});

function createSixCharmBuild(): Build {
  const items: Record<string, Item> = {};
  const equipped: Partial<Record<EquipmentSlotId, string>> = {};
  const activeFlaskSlots: Partial<Record<EquipmentSlotId, boolean>> = {};
  for (const [index, slot] of CHARM_SLOTS.entries()) {
    const id = `charm-${index + 1}`;
    items[id] = {
      id, name: `Example Charm ${index + 1}`, baseName: 'Thawing Charm',
      rarity: 'RARE', slotType: slot, quality: 0,
      implicits: [], explicits: ['+10 to maximum Life'],
    };
    equipped[slot] = id;
    activeFlaskSlots[slot] = true;
  }
  return { ...createSamplePoe2Build(), items, equipped, activeFlaskSlots };
}

function expectSixCharms(build: Build, active = true): void {
  for (const [index, slot] of CHARM_SLOTS.entries()) {
    expect(build.items[build.equipped[slot]!]!.name).toBe(`Example Charm ${index + 1}`);
    expect(Boolean(build.activeFlaskSlots?.[slot])).toBe(active);
  }
}

describe('PoE 2 six charm slots', () => {
  it('round-trips all six equipped, active charms through XML and compressed PoB codes', () => {
    const build = createSixCharmBuild();
    const xml = buildToPobXml(build);
    for (const [index, slot] of CHARM_SLOTS.entries()) {
      expect(xml).toContain(`<Slot name="${slot}" itemId="${index + 1}" active="true" />`);
    }
    expectSixCharms(xmlToBuild(xml));
    expectSixCharms(importBuildFromCode(encodeBuildToPobCode(build)).build);
  });

  it.each([0, 1])('preserves independent charm activity across ItemSets with active set %s', (activeIndex) => {
    const build = createSixCharmBuild();
    const inactiveFlags = Object.fromEntries(CHARM_SLOTS.map((slot) => [slot, false]));
    build.itemSets = [
      { id: '1', title: 'Active charms', equipped: { ...build.equipped }, activeFlaskSlots: { ...build.activeFlaskSlots } },
      { id: '2', title: 'Inactive charms', equipped: { ...build.equipped }, activeFlaskSlots: inactiveFlags },
    ];
    build.activeItemSetIndex = activeIndex;
    build.activeFlaskSlots = activeIndex === 0 ? build.activeFlaskSlots : inactiveFlags;

    const decoded = importBuildFromCode(encodeBuildToPobCode(build)).build;
    expect(decoded.activeItemSetIndex).toBe(activeIndex);
    expect(decoded.itemSets).toHaveLength(2);
    expectSixCharms(decoded, activeIndex === 0);
    for (const [index, set] of decoded.itemSets!.entries()) {
      expect(Object.keys(set.equipped)).toHaveLength(6);
      expectSixCharms({ ...decoded, equipped: set.equipped, activeFlaskSlots: set.activeFlaskSlots }, index === 0);
    }
  });

  it('reads six active charms from legacy XML without ItemSet wrappers', () => {
    const xml = buildToPobXml(createSixCharmBuild()).replace(/\s*<ItemSet\b[^>]*>/, '').replace(/\s*<\/ItemSet>/, '');
    expectSixCharms(xmlToBuild(xml));
  });

  it('imports six active WeGame charms while ignoring a seventh charm', () => {
    const build = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'SixCharmHero', level: 80, class_name: 'Monk' } },
      equipments: { equipments: Array.from({ length: 7 }, (_, index) => ({
        id: `charm-${index + 1}`, inventoryId: 'Flask',
        name: `Example Charm ${index + 1}`, baseType: 'Thawing Charm', frameType: 2,
      })) },
    });
    expect(Object.keys(build.equipped)).toHaveLength(6);
    expectSixCharms(build);
    expectSixCharms(importBuildFromCode(encodeBuildToPobCode(build)).build);
  });
});

describe('pob.codes proxy integration', async () => {
  // Load the edge entrypoint at runtime; it is outside the codec package's source root.
  const proxyModulePath = '../../../apps/web/functions/api/proxy.ts';
  const { onRequest } = await import(proxyModulePath);
  const proxyRequest = (target: string): Request =>
    new Request(`https://example.test/api/proxy?url=${encodeURIComponent(target)}`);

  it.each([
    'https://pob.codes/b/Build-ID_01',
    'https://www.pob.codes/b/Build-ID_01',
    RAW_ENDPOINT,
  ])('allows the exact pob.codes host %s', async (target) => {
    vi.stubGlobal('caches', {});
    const fetchMock = vi.fn().mockResolvedValue(new Response('synthetic-pob-code'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await onRequest({ request: proxyRequest(target) });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('synthetic-pob-code');
    expect(fetchMock).toHaveBeenCalledWith(target, expect.objectContaining({ redirect: 'manual' }));
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it.each([
    'https://pob.codes.example.test/Build-ID_01/raw',
    'https://api.pob.codes.example.test/Build-ID_01/raw',
    'http://api.pob.codes/Build-ID_01/raw',
    'https://api.pob.codes:8443/Build-ID_01/raw',
    'https://user:secret@api.pob.codes/Build-ID_01/raw',
    'https://pob.codes@evil.example.test/Build-ID_01/raw',
  ])('blocks unsafe authorities %s without fetching', async (target) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('caches', {});
    expect((await onRequest({ request: proxyRequest(target) })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows a redirect to the API raw endpoint and rejects a redirect to an unlisted host', async () => {
    vi.stubGlobal('caches', {});
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: RAW_ENDPOINT } }))
      .mockResolvedValueOnce(new Response('synthetic-pob-code'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await onRequest({ request: proxyRequest('https://www.pob.codes/b/Build-ID_01') });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('synthetic-pob-code');
    expect(fetchMock).toHaveBeenLastCalledWith(RAW_ENDPOINT, expect.objectContaining({ redirect: 'manual' }));

    fetchMock.mockReset().mockResolvedValueOnce(new Response(null, {
      status: 302, headers: { Location: 'https://unlisted.example.test/private' },
    }));
    expect((await onRequest({ request: proxyRequest(RAW_ENDPOINT) })).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
