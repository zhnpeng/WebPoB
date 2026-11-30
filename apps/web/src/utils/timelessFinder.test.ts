import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chooseTimelessFinderSocket, equipTimelessFinderItem, TimelessJewelFinderModal } from '../components/TimelessJewelFinderModal';

const state = { build: createEmptyBuild('poe1'), locale: 'en', transformBuild: vi.fn() };
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));

const worker = vi.hoisted(() => ({ postMessage: vi.fn(), onmessage: undefined as unknown,
  buffers: new Map<string, Uint8Array>(),
  metadata: vi.fn<(...args: unknown[]) => Promise<unknown>>(), lut: vi.fn<(file: string, base?: string) => Promise<Uint8Array>>(), runes: vi.fn(async () => ({})) }));
vi.mock('@webpob/data', async importOriginal => {
  const original = await importOriginal<typeof import('@webpob/data')>();
  const fs = await import('node:fs');
  const data = JSON.parse(fs.readFileSync(new URL('../../public/data/poe1-timeless-jewels.json', import.meta.url), 'utf8'));
  original.registerTimelessJewelData('poe1', data);
  const tree = original.hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')));
  original.registerTreeData(tree);
  worker.metadata.mockImplementation(async () => data);
  worker.lut.mockImplementation(async file => { const buffer = new Uint8Array([1]); worker.buffers.set(file, buffer); return buffer; });
  return { ...original, loadOfficialTimelessJewels: worker.metadata, loadTimelessLutBuffer: worker.lut,
    getTimelessLutBuffer: (file: string) => worker.buffers.get(file) ?? null,
    loadOfficialPoe2Runes: worker.runes,
    ...Object.fromEntries(['loadOfficialClasses', 'loadOfficialGems', 'loadOfficialBaseItems', 'loadOfficialUniques',
      'loadOfficialStatMatcher', 'loadOfficialPassiveMods', 'loadOfficialClusterNotables', 'loadOfficialTree'].map(key => [key, vi.fn(async () => ({}))])) };
});

const item: Item = { id: 'seed', name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any',
  quality: 0, implicits: [], explicits: [] };

describe('Timeless finder frontend integration', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it.each([
    ['en', 'Timeless Jewel Finder', 'Loading seed tables'],
    ['zh-CN', '永恒珠宝查找器', '加载'],
    ['zh-TW', '永恆珠寶搜尋器', '載入'],
  ])('renders accessible localized loading UI in %s', (locale, title, loading) => {
    state.locale = locale!;
    const html = renderToStaticMarkup(createElement(TimelessJewelFinderModal, { onClose: vi.fn() }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain(title);
    expect(html).toContain(loading);
    expect(html).not.toMatch(/timeless\.|\[[^\]|]+\|[^\]]+\]|\{\d+\}|\bundefined\b|\bNaN\b/);
  });

  it('targets requested sockets and uses all-radius scope when an allocated branch has no allocated notables', () => {
    const sockets = [
      { nodeId: 1, label: '', allocated: false, allocatedNotableCount: 5, totalNotableCount: 8 },
      { nodeId: 2, label: '', allocated: true, allocatedNotableCount: 0, totalNotableCount: 8 },
      { nodeId: 3, label: '', allocated: true, allocatedNotableCount: 4, totalNotableCount: 8 },
    ];
    expect(chooseTimelessFinderSocket(sockets)).toEqual({ socketNodeId: 3, scope: 'allocated' });
    expect(chooseTimelessFinderSocket(sockets, 2)).toEqual({ socketNodeId: 2, scope: 'all_in_radius' });
    expect(chooseTimelessFinderSocket(sockets, 1)).toEqual({ socketNodeId: 1, scope: 'allocated' });
    expect(chooseTimelessFinderSocket([])).toBeNull();
  });

  it('atomically sockets and allocates a seed, synchronizes only the active spec, and preserves the original', () => {
    const build = createEmptyBuild('poe1');
    build.treeSpecs = [{ ...build.tree, title: 'first' }, { ...build.tree, title: 'active' }];
    build.activeTreeSpecIndex = 1;
    const before = structuredClone(build);
    const next = equipTimelessFinderItem(build, 26725, item);
    expect(next.items.seed).toEqual(item);
    expect(next.tree.socketedJewels?.[26725]).toBe('seed');
    expect(next.tree.allocatedNodeIds).toContain(26725);
    expect(next.treeSpecs?.[1]).toEqual(next.tree);
    expect(next.treeSpecs?.[0]).toEqual(before.treeSpecs?.[0]);
    expect(equipTimelessFinderItem(next, 26725, item).tree.allocatedNodeIds.filter(id => id === 26725)).toHaveLength(1);
    expect(build).toEqual(before);
  });

  it('loads no Timeless metadata or LUT for ordinary builds, but loads referenced jewels including alternate specs', async () => {
    vi.stubGlobal('self', worker);
    const { ensureBuildTimelessAssets } = await import('../workers/calc.worker');
    const build = createEmptyBuild('poe1');
    build.items.seed = item;
    await ensureBuildTimelessAssets(build);
    expect(worker.metadata).not.toHaveBeenCalled();
    expect(worker.lut).not.toHaveBeenCalled();
    build.treeSpecs = [{ ...build.tree, socketedJewels: { 26725: item.id } }];
    await ensureBuildTimelessAssets(build);
    expect(worker.metadata).toHaveBeenCalledWith('poe1', '/data');
    expect(worker.lut).toHaveBeenCalledWith('timeless/poe1-lethal-pride.bin', '/data');
    await ensureBuildTimelessAssets(build);
    expect(worker.lut).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('maintains unrelated socket contents when replacing a jewel', () => {
    const build: Build = createEmptyBuild('poe1');
    build.tree.socketedJewels = { 1: 'other', 2: 'old' };
    const next = equipTimelessFinderItem(build, 2, item);
    expect(next.tree.socketedJewels).toEqual({ 1: 'other', 2: 'seed' });
  });

  it.each([
    ['Glorious Vanity', 'Bathed in the blood of 100 sacrificed in the name of Doryani', 'r2:gv/socket-26725.bin'],
    ['Festering Vengeance', 'Subjugating 1 souls in the thrall of Tecrod', 'r2:abyss-tecrod/socket-26725.bin'],
  ])('hydrates %s socket shards and re-fetches buffers evicted by the LRU', async (name, mod, file) => {
    vi.stubGlobal('self', worker);
    try {
      const { ensureBuildTimelessAssets } = await import('../workers/calc.worker');
      const build = createEmptyBuild('poe1');
      build.tree.treeVersion = '3_30';
      build.items.seed = { ...item, name: name!, explicits: [mod!] };
      build.tree.socketedJewels = { 26725: 'seed' };
      await ensureBuildTimelessAssets(build);
      expect(worker.lut).toHaveBeenCalledWith(file, '/data');
      worker.lut.mockClear();
      await ensureBuildTimelessAssets(build);
      expect(worker.lut).not.toHaveBeenCalled();
      worker.buffers.delete(file!);
      await ensureBuildTimelessAssets(build);
      expect(worker.lut).toHaveBeenCalledWith(file, '/data');
    } finally { vi.unstubAllGlobals(); }
  });

  it('hydrates both Zorath ascendancy and path region shards', async () => {
    vi.stubGlobal('self', worker);
    try {
      const { ensureBuildTimelessAssets } = await import('../workers/calc.worker');
      const build = createEmptyBuild('poe1');
      build.tree.treeVersion = '3_30';
      build.tree.allocatedNodeIds = [26725];
      build.items.seed = { ...item, name: 'Reclaimed Malevolence', explicits: ['Binding 1 souls to phylacteries to sustain Zorath'] };
      build.tree.socketedJewels = { 26725: 'seed' };
      await ensureBuildTimelessAssets(build);
      const files = worker.lut.mock.calls.map(([file]) => file);
      expect(files).toContain('r2:abyss-zorath/ascendancy.bin');
      expect(files.some(file => file.startsWith('r2:abyss-zorath/region-'))).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('loads PoE 2 rune metadata before browser worker calculation', async () => {
    vi.stubGlobal('self', worker);
    try {
      await import('../workers/calc.worker');
      await (worker.onmessage as (event: { data: unknown }) => Promise<void>)({ data: {
        type: 'CALC_BUILD', requestId: 99, build: createEmptyBuild('poe2'), locale: 'en',
      } });
      expect(worker.runes).toHaveBeenCalledWith('/data');
      expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'CALC_BUILD_RESULT', requestId: 99 }));
    } finally { vi.unstubAllGlobals(); }
  });
});
