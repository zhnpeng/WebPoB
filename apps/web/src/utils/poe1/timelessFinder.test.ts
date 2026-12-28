import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { createEmptyBuild, findShortestPathToNode, getTreeForGame } from '@webpob/data';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { listSearchableTimelessMods } from '@webpob/calc';
import { chooseTimelessFinderSocket, equipTimelessFinderItem, TimelessJewelFinderModal } from '../../components/poe1/TimelessJewelFinderModal';
import {
  getPoe1ThreadOfHopeRingBounds,
  parsePoe1ThreadOfHopeRingSize,
  POE1_THREAD_OF_HOPE_RING_SIZES,
} from '../jewelRadius';
import { filterTimelessTargetMods, getTimelessModSubtitle } from './timelessModSearch';
import { detectEquippedTimelessJewel, evaluateTimelessSearchGuard, hasSmallPassiveTimelessChanges, isTimelessSmallNodeMod } from './timelessFinderGuards';
import { buildTimelessJewelItemText, listTimelessFinderJewels } from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import {
  computeThreadOfHopeOverlapNotables,
  detectEquippedThreadOfHope,
  formatThreadOfHopeRingSizeLabel,
  listOverlappingThreadOfHopeSockets,
  listTimelessRadiusNotables,
  resolveTimelessTargetNodeIds,
  resolveTimelessWorkerFilterArgs,
} from './timelessThreadOfHope';

const state = { build: createEmptyBuild('poe1'), locale: 'en', transformBuild: vi.fn() };
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
const loadedRender = vi.hoisted(() => ({ ready: false }));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useState: <T,>(initial: T | (() => T)) => {
    // SSR does not run the metadata-loading effect. Start the modal's first state
    // (ready) at true once to verify the actual loaded controls.
    if (loadedRender.ready && initial === false) {
      loadedRender.ready = false;
      return react.useState(true as T);
    }
    return react.useState(initial);
  } };
});

const worker = vi.hoisted(() => ({ postMessage: vi.fn(), onmessage: undefined as unknown,
  buffers: new Map<string, Uint8Array>(),
  metadata: vi.fn<(...args: unknown[]) => Promise<unknown>>(), lut: vi.fn<(file: string, base?: string) => Promise<Uint8Array>>(), runes: vi.fn(async () => ({})) }));
vi.mock('@webpob/data', async importOriginal => {
  const original = await importOriginal<typeof import('@webpob/data')>();
  const fs = await import('node:fs');
  const data = JSON.parse(fs.readFileSync(new URL('../../../public/data/poe1-timeless-jewels.json', import.meta.url), 'utf8'));
  original.registerTimelessJewelData('poe1', data);
  const tree = original.hydrateCompactTree(JSON.parse(fs.readFileSync(new URL('../../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')));
  original.registerTreeData(tree);
  worker.metadata.mockImplementation(async () => data);
  worker.lut.mockImplementation(async file => { const buffer = new Uint8Array([1]); worker.buffers.set(file, buffer); return buffer; });
  return { ...original, loadOfficialTimelessJewels: worker.metadata, loadTimelessLutBuffer: worker.lut,
    getTimelessLutBuffer: (file: string) => worker.buffers.get(file) ?? original.getTimelessLutBuffer(file),
    loadOfficialPoe2Runes: worker.runes,
    ...Object.fromEntries(['loadOfficialClasses', 'loadOfficialGems', 'loadOfficialBaseItems', 'loadOfficialUniques',
      'loadOfficialStatMatcher', 'loadOfficialPassiveMods', 'loadOfficialClusterNotables', 'loadOfficialTree'].map(key => [key, vi.fn(async () => ({}))])) };
});

const item: Item = { id: 'seed', name: 'Lethal Pride', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any',
  quality: 0, implicits: [], explicits: [] };

describe('Timeless finder search readiness', () => {
  const empty = { desired: [], minimum: 0, exactSeed: '', requiredAscendancy: '' };
  const positive = [{ modId: 12, weight: 1, minCount: 1 }];
  const nonPositive = [{ modId: 12, weight: 0, minCount: 1 }, { modId: 13, weight: -1, minCount: 0 }];
  it.each([0, 1, -1])('blocks unqualified searches at minimum %s', minimum => {
    expect(evaluateTimelessSearchGuard({ ...empty, minimum, exactSeed: ' ', requiredAscendancy: ' ' })).toEqual({ allowed: false, reason: 'missing_desired_mods' });
  });
  it('permits exact seed inspection without criteria while flagging overridden positive minimum', () => {
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 0, exactSeed: '104' })).toEqual({ allowed: true, effectiveMinTotalWeight: 0 });
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 5, exactSeed: '104' })).toEqual({ allowed: true, effectiveMinTotalWeight: 0, overriddenMinimum: 5 });
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 5, exactSeed: '104', desired: nonPositive })).toEqual({ allowed: true, effectiveMinTotalWeight: 5 });
  });
  it('preserves positive minimum on ascendancy-only searches and allows non-positive minimum', () => {
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 5, requiredAscendancy: '123' })).toEqual({ allowed: false, reason: 'no_positive_weight_for_minimum' });
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 0, requiredAscendancy: '123' })).toEqual({ allowed: true, effectiveMinTotalWeight: 0 });
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: -1, requiredAscendancy: '123' })).toEqual({ allowed: true, effectiveMinTotalWeight: -1 });
  });
  it('requires a positive weight only for positive minimum scores', () => {
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 1, desired: nonPositive })).toEqual({ allowed: false, reason: 'no_positive_weight_for_minimum' });
    expect(evaluateTimelessSearchGuard({ ...empty, desired: nonPositive })).toEqual({ allowed: true, effectiveMinTotalWeight: 0 });
    expect(evaluateTimelessSearchGuard({ ...empty, minimum: 2, desired: [...nonPositive, ...positive] })).toEqual({ allowed: true, effectiveMinTotalWeight: 2 });
  });
  it('detects the requested socket first and otherwise scans allocated sockets', () => {
    const build = createEmptyBuild('poe1');
    const sockets = [1, 2, 3, 4].map(nodeId => ({ nodeId, label: '', allocated: nodeId !== 1, allocatedNotableCount: 2, totalNotableCount: 14 }));
    build.items.gv = { ...item, id: 'gv', name: 'Glorious Vanity', explicits: ['Bathed in the blood of 104 sacrificed in the name of Doryani'] };
    build.items.lp = { ...item, id: 'lp', explicits: ['Commanded leadership over 10000 warriors under Kaom'] };
    build.items.ordinary = item;
    build.tree.socketedJewels = { 1: 'lp', 2: 'gv', 3: 'lp', 4: 'ordinary' };
    expect(detectEquippedTimelessJewel(build, sockets)).toEqual({ socketNodeId: 2, jewelKey: 'gloriousVanity', conqueror: 'Doryani', seed: 104 });
    expect(detectEquippedTimelessJewel(build, sockets, 3)).toEqual({ socketNodeId: 3, jewelKey: 'lethalPride', conqueror: 'Kaom', seed: 10000 });
    expect(detectEquippedTimelessJewel(build, sockets, 1)?.socketNodeId).toBe(1);
    expect(detectEquippedTimelessJewel(build, sockets, 99)?.socketNodeId).toBe(2);
    expect(detectEquippedTimelessJewel(build, sockets, 4)).toBeNull();
    expect(detectEquippedTimelessJewel(build, [])).toBeNull();
  });
  it.each(['gloriousVanity', 'festeringVengeance', 'extinguishingGrasp', 'balefulDominion', 'destructiveAspiration', 'reclaimedMalevolence'] as const)('recognizes small-passive jewel %s', jewelKey => {
    expect(hasSmallPassiveTimelessChanges(jewelKey)).toBe(true);
  });
  it.each(['lethalPride', 'brutalRestraint', 'militantFaith', 'elegantHubris', 'heroicTragedy'] as const)('recognizes notable-only jewel %s', jewelKey => {
    expect(hasSmallPassiveTimelessChanges(jewelKey)).toBe(false);
  });
  it('classifies small passives by raw id and excludes synthetic totals', () => {
    expect(isTimelessSmallNodeMod({ id: 0, rawId: 'vaal_small_1' })).toBe(true);
    expect(isTimelessSmallNodeMod({ id: 2, rawId: 'vaal_notable_1' })).toBe(false);
    expect(isTimelessSmallNodeMod({ id: 2, rawId: 'vaal_notable' })).toBe(false);
    expect(isTimelessSmallNodeMod({ id: -2, rawId: 'total_strength' })).toBe(false);
  });
  it('detects all supported jewel families from generated item text', () => {
    const build = createEmptyBuild('poe1');
    const socket = { nodeId: 1, label: '', allocated: true, allocatedNotableCount: 2, totalNotableCount: 14 };
    const jewels = listTimelessFinderJewels('en');
    for (const jewel of jewels) {
      const conqueror = jewel.conquerors[0]!.id;
      const parsed = parseItemText(buildTimelessJewelItemText({ jewelKey: jewel.id, seed: jewel.minSeed, conqueror }), 'seed', 'poe1')!;
      build.items.seed = parsed;
      build.tree.socketedJewels = { 1: 'seed' };
      expect(detectEquippedTimelessJewel(build, [socket], undefined, jewels)).toEqual({ socketNodeId: 1, jewelKey: jewel.id, conqueror, seed: jewel.minSeed });
    }
  });
  it.each([
    ['Militant Faith', 'militantFaith', 'Venarius', 'Carved to glorify 2000 new faithful converted by High Templar Venarius', true],
    ['Glorious Vanity', 'gloriousVanity', 'Zerphi', 'Bathed in the blood of 100 sacrificed in the name of Zerphi', false],
    ['Lethal Pride', 'lethalPride', 'Kiloava', 'Commanded leadership over 10000 warriors under Kiloava', false],
    ['Brutal Restraint', 'brutalRestraint', 'Deshret', 'Denoted service of 500 dekhara in the akhara of Deshret', false],
    ['Elegant Hubris', 'elegantHubris', 'Chitus', 'Commissioned 2000 coins to commemorate Chitus', false],
    ['Heroic Tragedy', 'heroicTragedy', 'Olroth', 'Remembrancing 100 songworthy deeds by the line of Olroth', true],
  ] as const)('detects equipped legacy %s (%s) without silently substituting a modern conqueror or altering calc runtime', async (name, jewelKey, legacyConqueror, line, parsedByRuntime) => {
    const { parseTimelessJewel } = await import('@webpob/calc');
    const build = createEmptyBuild('poe1');
    const socket = { nodeId: 1, label: '', allocated: true, allocatedNotableCount: 2, totalNotableCount: 14 };
    const jewels = listTimelessFinderJewels('en');
    build.items.legacy = { ...item, id: 'legacy', name, explicits: [line] };
    build.tree.socketedJewels = { 1: 'legacy' };
    expect(Boolean(parseTimelessJewel(build.items.legacy))).toBe(parsedByRuntime);
    const expectedSeed = Number(line.match(/\b(\d{2,6})\b/)?.[1]);
    expect(detectEquippedTimelessJewel(build, [socket], undefined, jewels)).toEqual({
      socketNodeId: 1,
      jewelKey,
      conqueror: 'any',
      legacyConqueror,
      seed: expectedSeed,
    });
  });
});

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

  it.each([
    ['en', 'Desired modifiers (0 selected)', 'Browse affixes', 'No target affixes selected'],
    ['zh-CN', '已选 0 项', '展开词缀列表', '尚未添加目标词缀'],
    ['zh-TW', '已選 0 項', '展開詞綴列表', '尚未添加目標詞綴'],
  ])('renders localized empty criteria controls in loaded %s UI', (locale, count, toggle, hint) => {
    state.locale = locale!;
    loadedRender.ready = true;
    const html = renderToStaticMarkup(createElement(TimelessJewelFinderModal, { onClose: vi.fn() }));
    expect(html).toContain(count);
    expect(html).toContain(toggle);
    expect(html).toContain(hint);
    expect(html).toContain('data-testid="timeless-desired-empty-hint"');
    expect(html).toContain('data-initial-synced="false"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('data-testid="timeless-exact-seed-input"');
    expect(html).not.toMatch(/timeless\.|\[[^\]|]+\|[^\]]+\]|\{\d+\}|\bundefined\b|\bNaN\b/);
  });

  it('defaults zh-CN trade controls to Tencent CN securable-only and en/zh-TW to International any/securable/online', () => {
    state.locale = 'zh-CN';
    loadedRender.ready = true;
    const cnHtml = renderToStaticMarkup(createElement(TimelessJewelFinderModal, { onClose: vi.fn() }));
    const cnRealmSelect = cnHtml.match(/<select[^>]*data-testid="timeless-trade-realm-select"[\s\S]*?<\/select>/)?.[0] ?? '';
    const cnStatusSelect = cnHtml.match(/<select[^>]*data-testid="timeless-trade-status-select"[\s\S]*?<\/select>/)?.[0] ?? '';
    expect(cnRealmSelect).toContain('<option value="tencent" selected="">腾讯国服</option>');
    expect(cnStatusSelect).toContain('<option value="securable" selected="">立即购买</option>');
    expect(cnStatusSelect).not.toContain('value="any"');
    expect(cnStatusSelect).not.toContain('value="online"');

    for (const locale of ['en', 'zh-TW'] as const) {
      state.locale = locale;
      loadedRender.ready = true;
      const intlHtml = renderToStaticMarkup(createElement(TimelessJewelFinderModal, { onClose: vi.fn() }));
      const realmSelect = intlHtml.match(/<select[^>]*data-testid="timeless-trade-realm-select"[\s\S]*?<\/select>/)?.[0] ?? '';
      const statusSelect = intlHtml.match(/<select[^>]*data-testid="timeless-trade-status-select"[\s\S]*?<\/select>/)?.[0] ?? '';
      expect(realmSelect).toContain('value="intl" selected=""');
      expect(statusSelect).toContain('value="any" selected=""');
      expect(statusSelect).toContain('value="securable"');
      expect(statusSelect).toContain('value="online"');
    }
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
    build.classId = 'Witch';
    build.tree.treeVersion = '3_30';
    build.tree.allocatedNodeIds = [54447];
    build.treeSpecs = [{ ...build.tree, title: 'first' }, { ...build.tree, title: 'active' }];
    build.activeTreeSpecIndex = 1;
    const before = structuredClone(build);
    const next = equipTimelessFinderItem(build, 26725, item);
    expect(next.items.seed).toEqual(item);
    expect(next.tree.socketedJewels?.[26725]).toBe('seed');
    const path = findShortestPathToNode(getTreeForGame('poe1', '3_30'), new Set([54447]), 26725);
    expect(path.length).toBeGreaterThan(1);
    expect(next.tree.allocatedNodeIds).toEqual([54447, ...path]);
    expect(() => equipTimelessFinderItem(build, 54447, item)).toThrow(RangeError);
    expect(next.treeSpecs?.[1]).toEqual(next.tree);
    expect(next.treeSpecs?.[0]).toEqual(before.treeSpecs?.[0]);
    expect(equipTimelessFinderItem(next, 26725, item).tree.allocatedNodeIds.filter(id => id === 26725)).toHaveLength(1);
    expect(build).toEqual(before);
  });

  it('loads no Timeless metadata or LUT for ordinary/inactive specs, then loads the allocated active jewel', async () => {
    vi.stubGlobal('self', worker);
    const { ensureBuildTimelessAssets } = await import('../../workers/calc.worker');
    const build = createEmptyBuild('poe1');
    build.tree.treeVersion = '3_30';
    build.items.seed = { ...item, explicits: ['Commanded leadership over 10000 warriors under Kaom'] };
    await ensureBuildTimelessAssets(build);
    expect(worker.metadata).not.toHaveBeenCalled();
    expect(worker.lut).not.toHaveBeenCalled();
    build.treeSpecs = [{ ...build.tree, socketedJewels: { 26725: item.id } }];
    await ensureBuildTimelessAssets(build);
    expect(worker.metadata).not.toHaveBeenCalled();
    expect(worker.lut).not.toHaveBeenCalled();
    build.tree.allocatedNodeIds = [...build.tree.allocatedNodeIds, 26725];
    build.tree.socketedJewels = { 26725: item.id };
    await ensureBuildTimelessAssets(build);
    expect(worker.metadata).toHaveBeenCalledWith('poe1', '/data');
    expect(worker.lut).toHaveBeenCalledWith('timeless/poe1-lethal-pride.bin', '/data');
    await ensureBuildTimelessAssets(build);
    expect(worker.lut).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('replaces Historic socket references while preserving ordinary jewels and inactive specs', () => {
    const build = createEmptyBuild('poe1');
    build.items.historic = { ...item, id: 'historic', explicits: ['Limited to: 1 Historic'] };
    build.items.ordinary = { ...item, id: 'ordinary', baseName: 'Crimson Jewel', name: 'Thread of Hope' };
    build.items.placeholder = { ...item, id: 'placeholder', name: 'Glorious Vanity' };
    build.tree.socketedJewels = { 1: 'historic', 3: 'ordinary', 61419: 'placeholder' };
    build.treeSpecs = [{ ...build.tree }, { ...build.tree }];
    build.activeTreeSpecIndex = 1;
    const next = equipTimelessFinderItem(build, 26725, item);
    expect(next.tree.socketedJewels).toEqual({ 26725: 'seed', 3: 'ordinary' });
    expect(next.items.placeholder).toEqual(build.items.placeholder);
    expect(next.items.historic).toEqual(build.items.historic);
    expect(next.treeSpecs?.[0]?.socketedJewels).toEqual(build.tree.socketedJewels);
    expect(next.treeSpecs?.[1]).toEqual(next.tree);
  });

  it('maintains unrelated socket contents when replacing a jewel', () => {
    const build: Build = createEmptyBuild('poe1');
    build.tree.socketedJewels = { 1: 'other', 26725: 'old' };
    const next = equipTimelessFinderItem(build, 26725, item);
    expect(next.tree.socketedJewels).toEqual({ 1: 'other', 26725: 'seed' });
  });

  it.each([
    ['Glorious Vanity', 'Bathed in the blood of 100 sacrificed in the name of Doryani', 'r2:gv/socket-26725.bin'],
    ['Festering Vengeance', 'Subjugating 1 souls in the thrall of Tecrod', 'r2:abyss-tecrod/socket-26725.bin'],
  ])('hydrates %s socket shards and re-fetches buffers evicted by the LRU', async (name, mod, file) => {
    vi.stubGlobal('self', worker);
    try {
      const { ensureBuildTimelessAssets } = await import('../../workers/calc.worker');
      const build = createEmptyBuild('poe1');
      build.tree.treeVersion = '3_30';
      build.items.seed = { ...item, name: name!, explicits: [mod!] };
      build.tree.socketedJewels = { 26725: 'seed' };
      build.tree.allocatedNodeIds = [...build.tree.allocatedNodeIds, 26725];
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

  it('defers R2 shards on inactive specs and loads the active socket', async () => {
    vi.stubGlobal('self', worker);
    try {
      const { ensureBuildTimelessAssets } = await import('../../workers/calc.worker');
      const build = createEmptyBuild('poe1');
      build.tree.treeVersion = '3_30';
      build.items.seed = { ...item, name: 'Glorious Vanity', explicits: ['Bathed in the blood of 100 sacrificed in the name of Doryani'] };
      build.tree.socketedJewels = { 6230: 'seed' };
      build.tree.allocatedNodeIds = [...build.tree.allocatedNodeIds, 6230];
      build.treeSpecs = Array.from({ length: 17 }, (_, i) => ({
        ...build.tree, socketedJewels: { [26725 + i]: 'seed' },
      }));
      worker.lut.mockClear();
      await ensureBuildTimelessAssets(build);
      expect(worker.lut.mock.calls.map(([file]) => file)).toEqual(['r2:gv/socket-6230.bin']);
    } finally { vi.unstubAllGlobals(); }
  });

  it('hydrates Zorath path region shards only when an allocated path connects the socket to class start', async () => {
    vi.stubGlobal('self', worker);
    try {
      const { getTreeForGame } = await import('@webpob/data');
      const { resolveTimelessZorathPath } = await import('@webpob/calc');
      const { ensureBuildTimelessAssets } = await import('../../workers/calc.worker');
      const tree = getTreeForGame('poe1', '3_30');
      const build = createEmptyBuild('poe1');
      build.classId = 'Witch';
      build.tree.treeVersion = '3_30';
      build.tree.allocatedNodeIds = [26725];
      build.items.seed = { ...item, name: 'Reclaimed Malevolence', explicits: ['Binding 1 souls to phylacteries to sustain Zorath'] };
      build.tree.socketedJewels = { 26725: 'seed' };
      worker.lut.mockClear();
      await ensureBuildTimelessAssets(build);
      const disconnectedFiles = worker.lut.mock.calls.map(([file]) => file);
      expect(disconnectedFiles).toEqual(['r2:abyss-zorath/ascendancy.bin']);

      const pathNodes = resolveTimelessZorathPath(tree, 26725, 'Witch', []);
      build.tree.allocatedNodeIds = [tree.classStartNodeIds.Witch!, ...pathNodes, 26725];
      worker.buffers.delete('r2:abyss-zorath/ascendancy.bin');
      worker.lut.mockClear();
      await ensureBuildTimelessAssets(build);
      const connectedFiles = worker.lut.mock.calls.map(([file]) => file);
      expect(connectedFiles).toContain('r2:abyss-zorath/ascendancy.bin');
      expect(connectedFiles.some(file => file.startsWith('r2:abyss-zorath/region-'))).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('filters Timeless target affixes with multi-token bilingual search (EN/zh-CN/zh-TW) and relevance ranking', () => {
    const lethalZh = listSearchableTimelessMods('lethalPride', 'zh-CN');
    const faithTw = listSearchableTimelessMods('militantFaith', 'zh-TW');
    const hubrisZh = listSearchableTimelessMods('elegantHubris', 'zh-CN');

    // Empty query returns full catalog
    expect(filterTimelessTargetMods(lethalZh, '   ', 'zh-CN')).toHaveLength(lethalZh.length);

    // Multi-token Simplified Chinese, Traditional Chinese & English cross-locale search on Lethal Pride
    const ddZh = filterTimelessTargetMods(lethalZh, '双倍 伤害', 'zh-CN');
    const ddEn = filterTimelessTargetMods(lethalZh, 'double damage', 'zh-CN');
    const ddTw = filterTimelessTargetMods(lethalZh, '兩倍 傷害', 'zh-CN');
    expect(ddZh.length).toBeGreaterThan(0);
    expect(ddEn.map(m => m.id)).toEqual(ddZh.map(m => m.id));
    expect(ddTw.map(m => m.id)).toEqual(ddZh.map(m => m.id));

    // Pseudo-stats match across EN/zh-CN/zh-TW
    expect(filterTimelessTargetMods(lethalZh, 'strength', 'zh-CN').some(m => m.id === -2)).toBe(true);
    expect(filterTimelessTargetMods(lethalZh, '力量', 'zh-CN').some(m => m.id === -2)).toBe(true);
    expect(filterTimelessTargetMods(faithTw, '奉献', 'zh-TW').some(m => m.id === -4)).toBe(true);
    expect(filterTimelessTargetMods(faithTw, 'devotion', 'zh-TW').some(m => m.id === -4)).toBe(true);

    // Unmatched query returns empty list
    expect(filterTimelessTargetMods(lethalZh, 'nonexistent_affix_xyz', 'zh-CN')).toEqual([]);

    // Relevance ranking prioritizes prefix match on displayName over secondary stat match
    const ranked = filterTimelessTargetMods(
      [
        { id: 1, rawId: 'a', mode: 'add', displayName: '次要词缀', statLines: ['+20 力量'], searchText: '次要词缀 +20 力量 strength' },
        { id: 2, rawId: 'b', mode: 'add', displayName: '总力量', statLines: ['总力量'], searchText: '总力量 total strength' },
        { id: 3, rawId: 'c', mode: 'add', displayName: '力量上限', statLines: ['力量上限'], searchText: '力量上限 strength' },
      ],
      '力量',
      'zh-CN',
    );
    expect(ranked.map(m => m.id)).toEqual([3, 2, 1]);

    // Subtitle omits exact duplicates and preserves distinct stat lines (e.g. EN Elegant Hubris notables)
    expect(getTimelessModSubtitle({ id: -2, rawId: 'totalStrength', mode: 'add', displayName: '总力量', statLines: ['总力量'], searchText: '总力量' })).toBeNull();
    const hubrisEn = listSearchableTimelessMods('elegantHubris', 'en');
    const withDistinctStats = hubrisEn.find(m => getTimelessModSubtitle(m) !== null);
    expect(withDistinctStats).toBeDefined();
    expect(hubrisZh.length).toBeGreaterThan(0);
  });

  it('computes PoE 1 Thread of Hope ring overlaps, auto-detects equipped ring, and resolves quick scope filters', async () => {
    const { getTreeForGame } = await import('@webpob/data');
    const tree = getTreeForGame('poe1');

    // Verify authoritative ring bounds from jewelRadius.ts (3.16+ vs legacy <= 3.15 PoE 1 scales)
    expect(getPoe1ThreadOfHopeRingBounds('Small', '3_30')).toEqual({ inner: 960, outer: 1320 });
    expect(getPoe1ThreadOfHopeRingBounds('Large', '3_30')).toEqual({ inner: 1680, outer: 2040 });
    expect(getPoe1ThreadOfHopeRingBounds('Very Large', '3_30')).toEqual({ inner: 2040, outer: 2400 });
    expect(getPoe1ThreadOfHopeRingBounds('Massive', '3_30')).toEqual({ inner: 2400, outer: 2880 });
    expect(getPoe1ThreadOfHopeRingBounds('Small', '3_15')).toEqual({ inner: 850, outer: 1100 });
    expect(getPoe1ThreadOfHopeRingBounds('Small', '3_16')).toEqual({ inner: 960, outer: 1320 });
    const mkToh = (explicits: string[], name = 'Thread of Hope'): Item => ({
      id: 'toh-sample',
      name,
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits,
    });
    // Full 5-tier EN / zh-CN / zh-TW round-trip matrix between UI labels and ring-size parser
    for (const size of POE1_THREAD_OF_HOPE_RING_SIZES) {
      for (const loc of ['en', 'zh-CN', 'zh-TW'] as const) {
        const label = formatThreadOfHopeRingSizeLabel(size, loc);
        const modLine =
          loc === 'en'
            ? `Only affects Passives in ${label}`
            : loc === 'zh-TW'
              ? `僅影響${label}內的天賦`
              : `仅影响${label}内的天赋`;
        const itemName = loc === 'en' ? 'Thread of Hope' : loc === 'zh-TW' ? '希望之線' : '希望之线';
        expect(parsePoe1ThreadOfHopeRingSize(mkToh([modLine], itemName)), `${size}/${loc}`).toBe(size);
      }
    }
    expect(parsePoe1ThreadOfHopeRingSize(mkToh(['只影响大型环形范围内的天赋']))).toBe('Large');
    expect(parsePoe1ThreadOfHopeRingSize(mkToh(['仅影响极大环形范围内的天赋']))).toBe('Very Large');
    expect(parsePoe1ThreadOfHopeRingSize(mkToh(['僅影響極大範圍圓環內的天賦']))).toBe('Very Large');
    expect(parsePoe1ThreadOfHopeRingSize(mkToh(['只影响巨大环形范围内的天赋']))).toBe('Massive');
    expect(parsePoe1ThreadOfHopeRingSize(mkToh(['仅影响小环内的天赋'], '希望之线'))).toBe('Small');
    expect(parsePoe1ThreadOfHopeRingSize(mkToh(['Unrecognized text'], 'Thread of Hope'))).toBeNull();

    // Pick a jewel socket that has at least one overlapping neighbor for Large Thread of Hope
    const jewelSockets = Object.values(tree.nodes).filter(n => n.kind === 'jewel' && !n.ascendancyId && n.id < 65536);
    let timelessSocketId = 0;
    let overlappingSockets: ReturnType<typeof listOverlappingThreadOfHopeSockets> = [];
    const build = createEmptyBuild('poe1');
    for (const sock of jewelSockets) {
      const candidates = listOverlappingThreadOfHopeSockets(build, tree, sock.id, 'Large', 'zh-CN');
      if (candidates.length > 0) {
        timelessSocketId = sock.id;
        overlappingSockets = candidates;
        break;
      }
    }
    expect(timelessSocketId).toBeGreaterThan(0);
    expect(overlappingSockets.length).toBeGreaterThan(0);

    const tohSocket = overlappingSockets[0]!;
    const overlapIds = computeThreadOfHopeOverlapNotables(tree, timelessSocketId, tohSocket.nodeId, 'Large');
    expect(overlapIds.length).toBe(tohSocket.overlapCount);
    expect(overlapIds.length).toBeGreaterThan(0);

    // Every overlapping notable must strictly lie inside both Timeless Large radius (1800) and ToH Large annulus [1680, 2040]
    const timelessNode = tree.nodes[timelessSocketId]!;
    const tohNode = tree.nodes[tohSocket.nodeId]!;
    for (const id of overlapIds) {
      const n = tree.nodes[id]!;
      expect(n.kind).toBe('notable');
      const dTimeless = Math.hypot(n.x - timelessNode.x, n.y - timelessNode.y);
      const dToh = Math.hypot(n.x - tohNode.x, n.y - tohNode.y);
      expect(dTimeless).toBeLessThanOrEqual(1800 + 1e-6);
      expect(dToh).toBeGreaterThanOrEqual(1680 - 1e-6);
      expect(dToh).toBeLessThanOrEqual(2040 + 1e-6);
    }

    // Auto-detect an equipped Thread of Hope in build
    const tohItem: Item = {
      id: 'item-toh-1',
      name: 'Thread of Hope',
      nameZh: '希望之线',
      baseName: 'Crimson Jewel',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Only affects Passives in Large Ring', 'Passives in Radius can be Allocated without being connected to your tree'],
    };
    const buildWithToh: Build = {
      ...build,
      items: { ...build.items, [tohItem.id]: tohItem },
      tree: {
        ...build.tree,
        allocatedNodeIds: [timelessSocketId, tohSocket.nodeId],
        socketedJewels: { [tohSocket.nodeId]: tohItem.id },
      },
    };
    const detected = detectEquippedThreadOfHope(buildWithToh, tree, timelessSocketId);
    expect(detected).toEqual({
      socketNodeId: tohSocket.nodeId,
      ringSize: 'Large',
      overlapsTimeless: true,
    });

    expect(detectEquippedThreadOfHope({ ...buildWithToh, tree: { ...buildWithToh.tree,
      allocatedNodeIds: [timelessSocketId] } }, tree, timelessSocketId)).toBeNull();

    // Quick scope filter modes produce exact expected subsets
    const radiusNotables = listTimelessRadiusNotables(tree, timelessSocketId, new Set([overlapIds[0]!]), 'zh-CN');
    const overlapSet = new Set(overlapIds);
    const nonOverlapNotable = radiusNotables.find(n => !overlapSet.has(n.nodeId));
    const allocatedIds = new Set(nonOverlapNotable ? [nonOverlapNotable.nodeId] : [overlapIds[0]!]);
    const notablesWithAlloc = listTimelessRadiusNotables(tree, timelessSocketId, allocatedIds, 'zh-CN');

    expect(resolveTimelessTargetNodeIds('toh_only', notablesWithAlloc, overlapSet)).toEqual(
      notablesWithAlloc.filter(n => overlapSet.has(n.nodeId)).map(n => n.nodeId),
    );
    expect(resolveTimelessTargetNodeIds('allocated', notablesWithAlloc, overlapSet)).toEqual(
      notablesWithAlloc.filter(n => allocatedIds.has(n.nodeId)).map(n => n.nodeId),
    );
    expect(resolveTimelessTargetNodeIds('allocated_plus_toh', notablesWithAlloc, overlapSet)).toEqual(
      notablesWithAlloc.filter(n => allocatedIds.has(n.nodeId) || overlapSet.has(n.nodeId)).map(n => n.nodeId),
    );
    expect(resolveTimelessTargetNodeIds('all_in_radius', notablesWithAlloc, overlapSet)).toEqual(
      notablesWithAlloc.map(n => n.nodeId),
    );

    // Worker filter args: starting from `all_in_radius` and manually toggling a notable checkbox
    // MUST force `scope: 'allocated'` so unallocated small passives never pollute Total Str/Dex/Devotion.
    expect(
      resolveTimelessWorkerFilterArgs({
        supportsCircularNodeFilter: true,
        filterMode: 'all_in_radius',
        customSelectedNodeIds: null,
        fallbackScope: 'all_in_radius',
        effectiveNodeIds: [861, 862],
      }),
    ).toEqual({ scope: 'all_in_radius' });

    expect(
      resolveTimelessWorkerFilterArgs({
        supportsCircularNodeFilter: true,
        filterMode: 'all_in_radius',
        customSelectedNodeIds: [861],
        fallbackScope: 'all_in_radius',
        effectiveNodeIds: [861],
      }),
    ).toEqual({ scope: 'allocated', selectedNodeIds: [861] });

    expect(
      resolveTimelessWorkerFilterArgs({
        supportsCircularNodeFilter: true,
        filterMode: 'allocated_plus_toh',
        customSelectedNodeIds: null,
        fallbackScope: 'allocated',
        effectiveNodeIds: [861, 862],
      }),
    ).toEqual({ scope: 'allocated', selectedNodeIds: [861, 862] });

    expect(
      resolveTimelessWorkerFilterArgs({
        supportsCircularNodeFilter: false,
        filterMode: 'all_in_radius',
        customSelectedNodeIds: [861],
        fallbackScope: 'all_in_radius',
        effectiveNodeIds: [861],
      }),
    ).toEqual({ scope: 'all_in_radius' });

    // End-to-end check with real Lethal Pride LUT: `all_in_radius` -> manual single notable `[861]`
    // sends `scope: 'allocated'` so unallocated small passives contribute 0 to Total Strength (-2).
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { inflateRawSync } = await import('node:zlib');
    const { registerTimelessLutBuffer } = await import('@webpob/data');
    const { searchTimelessJewelSeeds } = await import('@webpob/calc');
    const lpFile = 'timeless/poe1-lethal-pride.bin';
    const lpBin = new Uint8Array(
      inflateRawSync(fs.readFileSync(path.resolve(__dirname, '../../../public/data', lpFile))),
    );
    registerTimelessLutBuffer(lpFile, lpBin);
    const manualFilterArgs = resolveTimelessWorkerFilterArgs({
      supportsCircularNodeFilter: true,
      filterMode: 'all_in_radius',
      customSelectedNodeIds: [861],
      fallbackScope: 'all_in_radius',
      effectiveNodeIds: [861],
    });
    const manualSearchRes = searchTimelessJewelSeeds({
      jewelKey: 'lethalPride',
      socketNodeId: 26725,
      tree,
      allocatedNodeIds: new Set([26725, 861]),
      ...manualFilterArgs,
      desiredMods: [{ modId: -2, weight: 1, minCount: 0 }],
      exactSeed: 10000,
      locale: 'zh-CN',
    });
    expect(manualSearchRes).toHaveLength(1);
    expect(manualSearchRes[0]!.totalScore).toBe(0);
  });
});
