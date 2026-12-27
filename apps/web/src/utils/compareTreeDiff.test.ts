import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, GameId, Item, Locale, PassiveNode, TreeSpec } from '@webpob/core';
import * as data from '@webpob/data';
import { createEmptyBuild, hydrateCompactTree, registerTreeData } from '@webpob/data';
import { CompareTreeView, keyboardCamera, loadComparisonTree } from '../components/CompareTreeView';
import { canGraftReferenceTreeSpec, computeCrossBuildTreeDiff, graftReferenceTreeSpec } from './compareTreeDiff';
import { canAllocateDisconnectedNode } from './passiveJumpAlloc';

function resolvedDiff(current: Build, reference: Build, locale: Locale) {
  const diff = computeCrossBuildTreeDiff(current, reference, locale);
  if (!diff.resolved) throw new Error('Expected both trees to be resolved');
  return diff;
}

function node(id: number, en: string, kind: PassiveNode['kind'], extra: Partial<PassiveNode> = {}): PassiveNode {
  return { id, name: { en, zh: en }, kind, stats: [], x: id * 80, y: 0, adjacent: [], ...extra };
}

const version = 'compare_1';
beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const nodes = [
      node(1, 'Witch', 'start'), node(2, 'Ranger', 'start'),
      node(3, 'Alpha', 'small', { ascendancyId: 'Alpha' }),
      node(4, 'Beta', 'small', { ascendancyId: 'Beta' }),
      node(5, 'Beta power', 'notable', { ascendancyId: 'Beta' }),
      node(6, 'Armour', 'notable', {
        name: { en: '[Armour|Armour]', zh: '[Armour|护甲]', zhTw: '[Armour|護甲]' },
        stats: ['[Armour|Armour]'], statsZh: ['[Armour|护甲]提高 6%'], statsZhTw: ['增加 6% [Armour|護甲]'],
      }),
      node(7, 'Shadow', 'small', { shadowOfNodeId: 6, isClassOptionShadow: true }),
      node(8, 'Crown', 'keystone'), node(9, 'Travel', 'small', { stats: ['+5 to any Attribute'] }),
      node(10, 'Mastery', 'mastery', { masteryEffects: [
        { id: 100, stats: ['+5 to Strength'], statsZh: ['+5 力量'] },
        { id: 101, stats: ['+5 to Dexterity'], statsZh: ['+5 敏捷'] },
      ] }),
      node(11, 'Jewel Socket', 'jewel'),
      node(12, 'bloodline_test', 'small', { ascendancyId: 'bloodline_test' }),
      node(13, 'Bloodline passive', 'notable', { ascendancyId: 'bloodline_test' }),
      node(14, 'Alpha power', 'notable', { ascendancyId: 'Alpha' }),
      node(15, 'Choice', 'small', { variantEffects: [{ id: 502, name: { en: 'Fire', zh: '火焰' }, stats: ['Fire'] }] }),
      node(16, 'Speed', 'small'),
      node(17, 'Choice of class', 'notable', { classOptions: {
        Witch: { name: 'Power', nameZh: '威力', nameZhTw: '威力', stats: ['Armour'],
          statsZh: ['护甲'], statsZhTw: ['護甲'] },
      } }),
    ];
    for (const historical of [false, true]) {
      const data = Object.fromEntries(nodes.map(n => [n.id, n]));
      if (historical || game === 'poe2') {
        data[8] = node(8, 'Another name', 'keystone');
        data[20] = node(20, ' CROWN ', 'keystone');
      }
      registerTreeData({ game, version: historical ? 'compare_0' : version, nodes: data, isOfficialFull: true,
        classStartNodeIds: { Witch: 1, Ranger: 2 } });
    }
  }
});

function build(ids: number[], game: GameId = 'poe1', patch: Partial<TreeSpec> = {}): Build {
  return {
    ...createEmptyBuild(game), classId: 'Witch', ascendancyId: 'Alpha', items: {},
    tree: { title: 'Test', treeVersion: version, allocatedNodeIds: ids, weaponSet1NodeIds: [],
      weaponSet2NodeIds: [], masteryEffects: {}, ...patch },
  };
}

function jewel(id: string, mod = '+3 to Strength'): Item {
  return { id, name: 'Test Jewel', baseName: 'Ruby', rarity: 'RARE', quality: 0, slotType: 'Any',
    implicits: [], explicits: [mod] };
}

function render(current: Build, effectiveReference: Build, locale: Locale = 'en') {
  return renderToStaticMarkup(createElement(CompareTreeView, {
    current, reference: current, effectiveReference, locale, onTransformBuild: () => false,
  }));
}

describe('cross-build passive comparison', () => {
  it('rejects built-in samples even when their version matches the request', () => {
    const lookup = vi.spyOn(data, 'getTreeForGame').mockImplementation(game => game === 'poe1' ? data.POE1_TREE : data.POE2_TREE);
    try {
      const current = build([1006], 'poe1', { treeVersion: data.POE1_TREE.version });
      const reference = build([94], 'poe2', { treeVersion: data.POE2_TREE.version });
      expect(computeCrossBuildTreeDiff(current, reference, 'en')).toMatchObject({
        currentTreeResolved: false, referenceTreeResolved: false, resolved: false,
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it('does not require an official flag for an exact registered synthetic tree', () => {
    registerTreeData({ game: 'poe1', version: 'synthetic_2', nodes: { 6: node(6, 'Test', 'notable') }, classStartNodeIds: {} });
    const a = build([6], 'poe1', { treeVersion: 'vsynthetic.2' });
    expect(resolvedDiff(a, a, 'en').sharedCount).toBe(1);
  });

  it('withholds fallback counts and loads exact official trees in both directions and across versions', async () => {
    const a = build([1006], 'poe1', { treeVersion: '3_29' });
    const b = build([94], 'poe2', { treeVersion: '0_5' });
    const c = build([94], 'poe2', { treeVersion: '1_0' });
    const snapshot = structuredClone([a, b, c]);
    const fetchData = vi.fn(async (url: string) => {
      const file = new URL(url, 'https://example.test').pathname;
      return new Response(readFileSync(new URL('../../public' + file, import.meta.url), 'utf8'));
    });
    vi.stubGlobal('fetch', fetchData);
    try {
      const cold = computeCrossBuildTreeDiff(a, b, 'en');
      expect(cold).toMatchObject({ currentTreeResolved: false, referenceTreeResolved: false, overlaySupported: false });
      expect(cold).not.toHaveProperty('currentTotalPoints');
      expect(cold).not.toHaveProperty('referenceTotalPoints');
      expect(render(a, b)).toContain('role="status"');
      expect(render(a, b)).not.toContain('passives');
      expect(render(b, a, 'zh-CN')).toContain('正在加载天赋树数据');
      await loadComparisonTree(b.game, b.tree.treeVersion);
      expect(computeCrossBuildTreeDiff(b, a, 'en')).toMatchObject({ currentTreeResolved: true, referenceTreeResolved: false });
      expect(computeCrossBuildTreeDiff(c, b, 'en')).toMatchObject({ currentTreeResolved: false, referenceTreeResolved: true });
      expect(render(c, b, 'zh-TW')).toContain('正在載入天賦樹資料');
      await Promise.all([loadComparisonTree(a.game, a.tree.treeVersion), loadComparisonTree(c.game, c.tree.treeVersion)]);
      for (const [current, reference] of [[a, b], [b, a], [b, c]] as const) {
        const diff = resolvedDiff(current, reference, 'en');
        expect(diff.currentTree.version).toBe(current.tree.treeVersion);
        expect(diff.referenceTree.version).toBe(reference.tree.treeVersion);
        expect(diff).toMatchObject({ currentTotalPoints: 1, referenceTotalPoints: 1, overlaySupported: false });
      }
      await loadComparisonTree('poe1', 'unlisted');
      const unknown = build([1006], 'poe1', { treeVersion: 'unlisted' });
      expect(computeCrossBuildTreeDiff(unknown, unknown, 'en')).toMatchObject({ resolved: false, overlaySupported: false });
      expect([a, b, c]).toEqual(snapshot);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('deduplicates shadows and excludes class and ascendancy roots from both directions', () => {
    const a = build([1, 3, 7, 6, 8, 14], 'poe2');
    const b = build([2, 4, 6, 5], 'poe2', { treeVersion: 'vcompare.1' });
    b.ascendancyId = 'Beta';
    const diff = resolvedDiff(a, b, 'en');
    expect(diff.overlaySupported).toBe(true);
    expect(diff.shared).toEqual(new Set([6]));
    expect(diff.added).toEqual(new Set([5]));
    expect(diff.removed).toEqual(new Set([8, 14]));
    expect(diff).toMatchObject({ currentTotalPoints: 2, referenceTotalPoints: 1,
      currentAscendancyPoints: 1, referenceAscendancyPoints: 1, modifiedCount: 0 });
    expect(diff.addedNotableEntries[0]?.reference?.name).toBe('Beta power');
  });

  it('counts moves between shared and all three weapon sets once each, including shadows', () => {
    const a = build([7], 'poe2', { weaponSet1NodeIds: [8], weaponSet2NodeIds: [9], weaponSet3NodeIds: [16] });
    const b = build([16], 'poe2', { weaponSet1NodeIds: [6], weaponSet2NodeIds: [8], weaponSet3NodeIds: [9] });
    const diff = resolvedDiff(a, b, 'zh-CN');
    expect(diff).toMatchObject({ addedCount: 0, removedCount: 0, sharedCount: 0, modifiedCount: 4,
      currentTotalPoints: 2, referenceTotalPoints: 2,
      currentWeaponSetCounts: { ws1: 1, ws2: 1, ws3: 1 } });
    expect(diff.modifiedEntries.map(e => e.changes[0])).toEqual([
      '通用 → 武器组 I', '武器组 I → 武器组 II', '武器组 II → 武器组 III', '武器组 III → 通用',
    ]);
    expect(resolvedDiff(a, b, 'zh-TW').modifiedEntries[0]?.changes).toEqual(['通用 → 武器組 I']);
  });

  it('projects class choices independently and prefers official locale stats over marked-up text', () => {
    const a = build([6, 17], 'poe2');
    const b = build([7, 17], 'poe2');
    b.classId = 'Ranger';
    const diff = resolvedDiff(a, b, 'zh-TW');
    expect(diff.current.allocated.get(17)).toMatchObject({ name: '威力', stats: ['護甲'] });
    expect(diff.reference.allocated.get(17)?.name).toBe('Choice of class');
    expect(diff.reference.allocated.get(6)?.stats).toEqual(['增加 6% 護甲']);
    expect(diff.overlaySupported).toBe(true);
    expect(canGraftReferenceTreeSpec(a, b, 'zh-TW').ok).toBe(false);
  });

  it('localizes mastery, attribute and variant changes', () => {
    const a = build([10], 'poe1', { masteryEffects: { 10: '100' } });
    const b = build([10], 'poe1', { masteryEffects: { 10: '101' } });
    const diff = resolvedDiff(a, b, 'zh-CN');
    expect(diff.modifiedEntries[0]).toMatchObject({ current: { stats: ['+5 力量'] }, reference: { stats: ['+5 敏捷'] } });
    const c = build([9, 15], 'poe2', { attributeOverrides: { 9: 'str' } });
    const d = build([9, 15], 'poe2', { attributeOverrides: { 9: 'dex' }, masteryEffects: { 15: '502' } });
    const delta = resolvedDiff(c, d, 'zh-TW');
    expect(delta.modified).toEqual(new Set([9, 15]));
    expect(delta.modifiedEntries[0]?.changes).toEqual(['力量 → 敏捷']);
    expect(delta.modifiedEntries[1]?.reference?.stats).toContain('火焰');
  });

  it.each([
    { name: 'Tattoo of the Rongokurai Warrior', stats: ['6% increased Armour'] },
    { name: 'Runegraft of the Fortress', stats: ['40% increased Defences'] },
    { name: 'Conquered', stats: ['+4 to Strength'], conqueredBy: 'Test' },
  ])('detects name and stat changes in $name', override => {
    const a = build([9]);
    const b = build([9], 'poe1', { nodeOverrides: { 9: override } });
    expect(resolvedDiff(a, b, 'en').modified.has(9)).toBe(true);
    a.tree.nodeOverrides = { 9: { ...override, stats: ['+1 to Strength'] } };
    expect(resolvedDiff(a, b, 'en').modified.has(9)).toBe(true);
  });

  it('uses normalized jewel content instead of local item IDs and PoB tags', () => {
    const a = build([11], 'poe1', { socketedJewels: { 11: 'a' } });
    const b = build([11], 'poe1', { socketedJewels: { 11: 'b' } });
    a.items.a = jewel('a');
    b.items.b = { ...jewel('b', '{crafted}+3 to Strength'), name: ' TEST  JEWEL ' };
    expect(resolvedDiff(a, b, 'en').sharedCount).toBe(1);
    b.items.b = jewel('b', '+4 to Strength');
    const diff = resolvedDiff(a, b, 'en');
    expect(diff.modified).toEqual(new Set([11]));
    expect(diff.jewelEntries[0]?.reference?.stats).toContain('+4 to Strength');
    b.tree.socketedJewels = {};
    expect(resolvedDiff(a, b, 'en').modifiedCount).toBe(1);
  });

  it.each(['poe1', 'poe2'] as const)('matches structural entries by name despite colliding IDs in %s', game => {
    const a = build([6, 8, 9, 11], 'poe1', { socketedJewels: { 11: 'a' } });
    a.items.a = jewel('a');
    const b = build([8, 20, 9], game, { treeVersion: game === 'poe1' ? 'compare_0' : version });
    const diff = resolvedDiff(a, b, 'en');
    expect(diff.overlaySupported).toBe(false);
    expect(diff.shared.size + diff.added.size + diff.removed.size + diff.modified.size).toBe(0);
    expect(diff.sharedNotableEntries[0]).toMatchObject({ current: { id: 8 }, reference: { id: 20 } });
    expect(diff.addedNotableEntries[0]?.reference?.id).toBe(8);
    expect(diff.removedNotableEntries[0]?.current?.id).toBe(6);
    expect(diff.jewelEntries[0]?.change).toBe('removed');
    expect(diff.entries).toHaveLength(4);
  });
});

describe('grafting a reference spec', () => {
  it.each([false, true])('drops Intuitive Leap allocations and their mastery unless connected, activate=%s', activate => {
    const tree = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../public/data/poe1-tree-3_30.json', import.meta.url), 'utf8')));
    registerTreeData(tree);
    const path = [54447, 57264, 37569, 36542, 4397, 31875, 60398, 7388, 47251, 10490, 33479, 63976, 6204, 48423, 6230];
    const current = build([54447], 'poe1', { treeVersion: tree.version });
    const reference = build([...path, 1006], 'poe1', { treeVersion: tree.version, socketedJewels: { 6230: 'leap' } });
    current.ascendancyId = reference.ascendancyId = '';
    reference.items.leap = { ...jewel('leap', 'Radius: Small'), name: 'Intuitive Leap', rarity: 'UNIQUE', baseName: 'Viridian Jewel' };
    expect(canAllocateDisconnectedNode(reference, tree, 1006, new Set(path))).toBe(true);
    const exact = graftReferenceTreeSpec(current, reference, { activate, locale: 'en' });
    expect(exact.treeSpecs!.at(-1)!.allocatedNodeIds).toEqual(path);

    reference.tree.allocatedNodeIds.push(13191, 41522);
    reference.tree.masteryEffects = { 41522: '17852' };
    reference.tree.attributeOverrides = { 13191: 'dex' };
    reference.tree.nodeOverrides = { 13191: { name: 'Tattoo', stats: [] }, 7614: { name: 'Tattoo', stats: [] } };
    const snapshot = structuredClone([current, reference]);
    const next = graftReferenceTreeSpec(current, reference, { activate, locale: 'en' });
    const spec = next.treeSpecs!.at(-1)!;
    expect(next.tree).toBe(activate ? spec : current.tree);
    expect(spec.socketedJewels).toBeUndefined();
    expect(spec.allocatedNodeIds).toEqual(path);
    expect(spec.masteryEffects).toEqual({});
    expect(spec.attributeOverrides).toEqual({});
    expect(spec.nodeOverrides).toEqual({});
    expect([current, reference]).toEqual(snapshot);

    // 7614 connects 13191 and Potency of Will to the normal path at 33479.
    reference.tree.allocatedNodeIds.push(7614);
    const connected = graftReferenceTreeSpec(current, reference, { activate, locale: 'en' }).treeSpecs!.at(-1)!;
    expect(connected.allocatedNodeIds).toEqual(reference.tree.allocatedNodeIds);
    expect(connected.masteryEffects).toEqual({ 41522: '17852' });
  });

  it.each([
    ['en', 'same game', 'tree version', 'base class'],
    ['zh-CN', '同一游戏', '天赋树版本', '基础职业'],
    ['zh-TW', '同一遊戲', '天賦樹版本', '基礎職業'],
  ] as const)('rejects unsafe copies in %s without changing the build', (locale, game, tree, base) => {
    const a = build([1]);
    const other = build([1]);
    other.classId = 'Ranger';
    for (const [b, reason] of [[build([], 'poe2'), game], [build([], 'poe1', { treeVersion: 'compare_0' }), tree], [other, base]] as const) {
      const result = canGraftReferenceTreeSpec(a, b, locale);
      expect(result).toEqual({ ok: false, reason: expect.stringContaining(reason) });
      if (!result.ok && locale === 'zh-TW') expect(result.reason).not.toMatch(/[戏赋树础业复载]|\[.+\|/);
      expect(graftReferenceTreeSpec(a, b, { activate: true, locale })).toBe(a);
    }
  });

  it.each(['', 'unloaded'])('requires a non-empty loaded version (%s)', treeVersion => {
    const a = build([], 'poe1', { treeVersion });
    expect(canGraftReferenceTreeSpec(a, a, 'en').ok).toBe(false);
  });

  it.each([false, true])('prunes foreign item effects and incompatible nodes, activate=%s', activate => {
    const a = build([1, 3, 14]);
    a.treeSpecs = [build([]).tree, build([1]).tree];
    a.activeTreeSpecIndex = 1;
    a.secondaryAscendancyId = 'bloodline_old';
    const b = build([2, 4, 5, 6, 8, 9, 10, 11, 12, 13, 65536, 888], 'poe1', {
      title: ' A\u0000B ', secondaryAscendancyId: 'bloodline_test', socketedJewels: { 11: 'foreign' },
      clusterNodeIds: [65536], weaponSet3NodeIds: [16], masteryEffects: { 10: '100', 5: '101' },
      attributeOverrides: { 9: 'str', 888: 'int' }, allocationOrder: [8, 9], ascendancyAllocationOrder: [5],
      nodeOverrides: {
        9: { name: 'Tattoo', stats: ['A'] }, 10: { name: 'Runegraft', stats: ['B'] },
        8: { name: 'Conquered', stats: ['C'], conqueredBy: 'Test' }, 888: { stats: [] },
      },
    });
    b.ascendancyId = 'Beta';
    const snapshot = structuredClone([a, b]);
    expect(canGraftReferenceTreeSpec(a, b, 'en')).toEqual({ ok: true, omittedForeignAscendancy: true, omittedJewelsOrClusters: true });
    const next = graftReferenceTreeSpec(a, b, { activate, locale: 'en' });
    const spec = next.treeSpecs![2]!;
    expect(next.treeSpecs).toHaveLength(3);
    expect(next.treeSpecs![1]).toBe(a.tree);
    expect(next.activeTreeSpecIndex).toBe(activate ? 2 : 1);
    expect(next.tree).toBe(activate ? spec : a.tree);
    expect(next.secondaryAscendancyId).toBe(activate ? 'bloodline_test' : 'bloodline_old');
    expect(new Set(spec.allocatedNodeIds)).toEqual(new Set([1, 3, 6, 8, 9, 10, 11, 12, 13]));
    expect(spec).toMatchObject({ title: 'AB (Compared)', weaponSet3NodeIds: [], secondaryAscendancyId: 'bloodline_test' });
    expect(spec.masteryEffects).toEqual({ 10: '100' });
    expect(spec.attributeOverrides).toEqual({ 9: 'str' });
    expect(Object.keys(spec.nodeOverrides!)).toEqual(['9', '10']);
    for (const key of ['allocationOrder', 'ascendancyAllocationOrder', 'clusterNodeIds', 'socketedJewels'] as const)
      expect(spec[key]).toBeUndefined();
    spec.nodeOverrides![9]!.stats.push('changed');
    expect([a, b]).toEqual(snapshot);
  });

  it('keeps configuration attached to the canonical allocation when copying a shadow', () => {
    const a = build([], 'poe2');
    const b = build([7, 6], 'poe2', { masteryEffects: { 7: '100' }, attributeOverrides: { 6: 'dex' } });
    const copy = graftReferenceTreeSpec(a, b, { activate: true, locale: 'zh-TW' });
    expect(copy.tree.title).toBe('Test (對比)');
    expect(copy.tree.allocatedNodeIds).toEqual([6, 1, 3]);
    expect(copy.tree.masteryEffects).toEqual({ 6: '100' });
    expect(copy.tree.attributeOverrides).toEqual({ 6: 'dex' });
    expect(resolvedDiff(copy, b, 'en').modifiedCount).toBe(0);
  });

  it('clears invalid Bloodlines, retains valid third-set nodes and caps copied titles', () => {
    const a = build([1]);
    const b = build([12, 13], 'poe1', { secondaryAscendancyId: 'bloodline_missing' });
    const next = graftReferenceTreeSpec(a, b, { activate: true, locale: 'en' });
    expect(next.tree.allocatedNodeIds).toEqual([1, 3]);
    expect(next.tree.secondaryAscendancyId).toBeUndefined();
    const c = build([], 'poe2', { title: 'a'.repeat(80), weaponSet3NodeIds: [6, 5, 65536] });
    const copied = graftReferenceTreeSpec(build([], 'poe2'), c, { activate: true, locale: 'zh-TW' });
    expect(copied.tree.title).toHaveLength(40);
    expect(copied.tree.weaponSet3NodeIds).toEqual([6]);
  });
});

describe('comparison view', () => {
  it('pans in screen space and zooms each focusable tree with the keyboard', () => {
    const html = render(build([8]), build([8], 'poe2'));
    expect(html.match(/<canvas[^>]*tabindex="0"/gi)).toHaveLength(2);
    const camera = { x: 0, y: 0, spanX: 1000, spanY: 800, zoom: 1 };
    for (const [key, x, y] of [['ArrowLeft', -20, 0], ['ArrowRight', 20, 0], ['ArrowUp', 0, -20], ['ArrowDown', 0, 20]] as const) {
      expect(keyboardCamera(camera, key, 2)).toEqual({ ...camera, x, y });
    }
    for (const key of ['+', '=']) {
      const zoomed = keyboardCamera(camera, key, 2)!;
      expect(zoomed.zoom).toBeGreaterThan(1);
      expect(keyboardCamera(zoomed, '-', 2)?.zoom).toBeCloseTo(1);
    }
    expect(keyboardCamera(camera, 'Tab', 2)).toBeUndefined();
  });

  it.each([['en', 'Armour'], ['zh-CN', '护甲'], ['zh-TW', '護甲']] as const)('renders localized overlay controls in %s', (locale, name) => {
    const html = render(build([]), build([6]), locale);
    expect(html).toContain(name);
    expect(html).not.toMatch(/\[[^\]]+\|/);
    expect(html).toContain('data-testid="compare-tree-mode-overlay" aria-pressed="true"');
    expect(html.match(/<canvas/g)).toHaveLength(1);
    for (const id of ['view', 'mode-split', 'search', 'fit', 'copy-spec', 'copy-and-use'])
      expect(html).toContain('data-testid="compare-tree-' + id + '"');
  });
  it('renders independent canvases and disables overlay and both copy actions for different games', () => {
    const html = render(build([8]), build([8], 'poe2'), 'zh-TW');
    expect(html.match(/<canvas/g)).toHaveLength(2);
    expect(html).toContain('同一遊戲');
    for (const id of ['mode-overlay', 'copy-spec', 'copy-and-use'])
      expect(html).toContain('data-testid="compare-tree-' + id + '" disabled=""');
  });
});
