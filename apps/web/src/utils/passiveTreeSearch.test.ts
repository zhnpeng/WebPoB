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
});
