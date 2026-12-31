import { expect, it } from 'vitest';
import type { PassiveTreeData } from '@webpob/core';
import { applyLocaleOverlayToTree, registerLocaleOverlay, type LocaleOverlayPack } from './localeOverlay.js';

function tree(): PassiveTreeData {
  return { game: 'poe2', version: '1_0', classStartNodeIds: {}, nodes: {
    58932: { id: 58932, name: { en: 'Test', zh: '测试', zhTw: '原文' },
      kind: 'notable', x: 0, y: 0, adjacent: [], stats: ['A', 'B'],
      statsZh: ['A', '20%\\完全献祭后'], statsZhTw: ['A', '20%\\完全獻祭後'],
      variantEffects: [{ id: 1, name: { en: 'Alt', zh: '变体' }, stats: ['A', 'B'], statsZh: ['A', '20%\\完全献祭后'] }] },
  } };
}

it('corrects native Chinese lines with no pack, then restores before switching scopes and reapplying', () => {
  const data = tree();
  const node = data.nodes[58932]!;
  const original = structuredClone(data);
  const check = () => {
    for (let i = 0; i < 3; i++) {
      applyLocaleOverlayToTree(data);
      expect(node.statsZh).toEqual(['A', '20%\n完全献祭后']);
      expect(node.statsZhTw).toEqual(['A', '20%\n完全獻祭後']);
      expect(node.variantEffects).toEqual(original.nodes[58932]!.variantEffects);
    }
  };
  check();
  const pack: LocaleOverlayPack = { game: 'poe2', locale: 'zh-TW', source: 'test', generatedAt: '',
    nodes: { 58932: '舊版' }, nodeStats: { 58932: ['甲', '乙'] }, classes: {}, ascendancies: {},
    masteries: {}, gems: {}, bases: {}, uniques: {} };
  registerLocaleOverlay('poe2', 'zh-TW', pack);
  check();
  for (let i = 0; i < 2; i++) {
    data.version = '0_5';
    applyLocaleOverlayToTree(data);
    expect(node.name.zhTw).toBe('舊版');
    expect(node.statsZh).toEqual(original.nodes[58932]!.statsZh);
    expect(node.statsZhTw).toEqual(['甲', '乙']);
    data.version = '1.0';
    check();
    expect(node.name.zhTw).toBe('原文');
  }
  registerLocaleOverlay('poe2', 'zh-TW', { ...pack, treeOverlays: {
    '1_0': { nodes: {}, nodeStats: { 58932: ['A', '20%\\完全獻祭後'] } },
  } });
  check();
});
