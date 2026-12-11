import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PassiveNode } from '@webpob/core';
import { hydrateCompactTree, type CompactTreePayload } from '@webpob/data';
import { buildPassiveSearchIndex, filterPassiveSearchIndex } from './passiveTreeSearch';

describe('passiveTreeSearch', () => {
  it('matches English, Simplified/Traditional Chinese, exact #id, and fallback stats', () => {
    const nodes: PassiveNode[] = [
      {
        id: 101,
        name: { en: 'Arcane Surge', zh: '秘术增强', zhTw: '秘術增強' },
        kind: 'notable',
        x: 0,
        y: 0,
        stats: ['+20 to maximum Life'],
        statsZh: ['最大生命 +20'],
        statsZhTw: ['+20 最大生命'],
        adjacent: [],
      },
      {
        id: 202,
        name: { en: 'Fallback Node', zh: '回退节点' },
        kind: 'small',
        x: 10,
        y: 10,
        stats: ['+30 to maximum Life'],
        adjacent: [],
      },
    ];

    const cnIndex = buildPassiveSearchIndex(nodes, 'zh-CN');
    expect(filterPassiveSearchIndex(cnIndex, '')).toEqual([]);
    expect(filterPassiveSearchIndex(cnIndex, '#101').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(cnIndex, '秘術增強').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(cnIndex, '秘术增强').map((n) => n.id)).toEqual([101]);
    expect(filterPassiveSearchIndex(cnIndex, '生命').map((n) => n.id)).toEqual([101, 202]);

    const twIndex = buildPassiveSearchIndex(nodes, 'zh-TW');
    expect(filterPassiveSearchIndex(twIndex, '最大生命').map((n) => n.id)).toEqual([101, 202]);
  });

  it('filters the full 4,982-node PoE 2 1.0 passive tree in well under 50ms per keystroke', () => {
    const raw = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    const tree = hydrateCompactTree(raw);
    const visibleNodes = Object.values(tree.nodes);
    expect(visibleNodes.length).toBeGreaterThan(4500);

    const index = buildPassiveSearchIndex(visibleNodes, 'zh-CN');
    const t0 = performance.now();
    const hits = filterPassiveSearchIndex(index, '暴击');
    const elapsedMs = performance.now() - t0;

    expect(hits.length).toBeGreaterThan(50);
    expect(elapsedMs).toBeLessThan(50);
  });

  it('retains TW fallback search vocabulary (distinct CN/TW wording) in EN, zh-CN, and zh-TW before overlay loads', () => {
    const raw = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    const tree = hydrateCompactTree(raw);
    const node1709 = tree.nodes[1709]!;
    expect(node1709).toBeDefined();
    expect(node1709.stats).toContain('6% increased Hazard Area of Effect');

    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const idx = buildPassiveSearchIndex([node1709], locale);
      expect(filterPassiveSearchIndex(idx, '危險').map((n) => n.id)).toEqual([1709]);
      expect(filterPassiveSearchIndex(idx, '危害').map((n) => n.id)).toEqual([1709]);
    }
  });

  it('indexes active Tattoo nodeOverrides, PoE 2 attributeOverrides, Warband variants, and chosen masteries', () => {
    const strNode: PassiveNode = {
      id: 301,
      name: { en: 'Strength', zh: '力量' },
      kind: 'small',
      x: 0,
      y: 0,
      stats: ['+10 to Strength'],
      adjacent: [],
    };
    const attrNode: PassiveNode = {
      id: 722,
      name: { en: 'Attribute', zh: '属性' },
      kind: 'small',
      x: 10,
      y: 0,
      stats: ['+5 to any Attribute'],
      adjacent: [],
    };
    const rawTree = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    const realTree = hydrateCompactTree(rawTree);
    const warbandNode = realTree.nodes[635]!;
    expect(warbandNode.variantEffects?.length).toBeGreaterThanOrEqual(3);
    const firstVariant = warbandNode.variantEffects![0]!;

    const masteryNode: PassiveNode = {
      id: 404,
      name: { en: 'Life Mastery', zh: '生命专精' },
      kind: 'mastery',
      x: 30,
      y: 0,
      stats: [],
      masteryEffects: [
        { id: 9001, stats: ['+30 to maximum Life'], statsZh: ['最大生命 +30'], statsZhTw: ['+30 最大生命'] },
        { id: 9002, stats: ['15% increased maximum Life if there are no Life Modifiers on Equipped Body Armour'] },
      ],
      adjacent: [],
    };

    const withOverrides = buildPassiveSearchIndex([strNode, attrNode, warbandNode, masteryNode], 'zh-CN', {
      nodeOverrides: {
        301: { name: 'Tattoo of the Rongokurai Warrior', stats: ['6% increased Armour'] },
      },
      attributeOverrides: { 722: 'dex' },
      masteryEffects: { 635: String(firstVariant.id), 404: '+30 to maximum Life' },
    });
    expect(filterPassiveSearchIndex(withOverrides, 'Rongokurai').map((n) => n.id)).toEqual([301]);
    expect(filterPassiveSearchIndex(withOverrides, '6% increased Armour').map((n) => n.id)).toEqual([301]);
    expect(filterPassiveSearchIndex(withOverrides, '+10 to Strength')).toEqual([]);
    expect(filterPassiveSearchIndex(withOverrides, '+5 to Dexterity').map((n) => n.id)).toEqual([722]);
    expect(filterPassiveSearchIndex(withOverrides, '敏捷').map((n) => n.id)).toEqual([722]);
    expect(filterPassiveSearchIndex(withOverrides, '+5 to any Attribute')).toEqual([]);
    expect(filterPassiveSearchIndex(withOverrides, firstVariant.name.en).map((n) => n.id)).toEqual([635]);
    expect(filterPassiveSearchIndex(withOverrides, firstVariant.stats[0]!).map((n) => n.id)).toEqual([635]);
    expect(filterPassiveSearchIndex(withOverrides, '+30 to maximum Life').map((n) => n.id)).toEqual([404]);
    expect(filterPassiveSearchIndex(withOverrides, '最大生命').map((n) => n.id)).toEqual([404]);

    // Removing the override restores the original Strength node searchability
    const withoutOverrides = buildPassiveSearchIndex([strNode, attrNode], 'zh-CN', {});
    expect(filterPassiveSearchIndex(withoutOverrides, 'Rongokurai')).toEqual([]);
    expect(filterPassiveSearchIndex(withoutOverrides, '+10 to Strength').map((n) => n.id)).toEqual([301]);
  });
});
