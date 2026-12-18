import { expect, it } from 'vitest';
import type { Item, PassiveTreeData } from '@webpob/core';
import { createEmptyBuild, getTreeForGame } from '@webpob/data';
import { getJewelTransparencyHint } from './jewelHints';

it.each([
  ['en', 'Black Scythe Training'],
  ['zh-CN', '黑镰的训练'],
  ['zh-TW', '黑鐮的訓練'],
] as const)('uses the Vorana keystone in both %s hint fields', (locale, expected) => {
  const jewel: Item = {
    id: 'vorana', name: 'Heroic Tragedy', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
    slotType: 'Any', quality: 0, implicits: [], explicits: ['Remembrancing 712 songworthy deeds by the line of Vorana'],
  };
  const hint = getJewelTransparencyHint(jewel, 7960, createEmptyBuild('poe2'), getTreeForGame('poe2'), locale);
  expect(hint?.shortBadge).toContain(expected);
  expect(hint?.detailText).toContain(expected);
});

it.each([
  ['1_0', 1260, true],
  ['1_0', 1260.01, false],
  ['1_0', 1500, false],
  ['0_5', 1260, true],
  ['0_5', 1500, true],
  ['0_5', 1800, true],
  ['0_5', 1800.01, false],
] as const)('uses the %s timeless radius for a keystone at %ipx', (version, distance, replaced) => {
  const jewel: Item = {
    id: 'vorana', name: 'Heroic Tragedy', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
    slotType: 'Any', quality: 0, implicits: [], explicits: ['Remembrancing 712 songworthy deeds by the line of Vorana'],
  };
  const tree: PassiveTreeData = {
    game: 'poe2', version, classStartNodeIds: {}, nodes: {
      1: { id: 1, name: { en: 'Jewel Socket', zh: '珠宝插槽' }, kind: 'jewel', x: 0, y: 0, stats: [], adjacent: [] },
      2: { id: 2, name: { en: 'Boundary Keystone', zh: '边界基石' }, kind: 'keystone', x: distance, y: 0, stats: [], adjacent: [] },
    },
  };
  const build = createEmptyBuild('poe2');
  build.tree.allocatedNodeIds = [1, 2];
  const hint = getJewelTransparencyHint(jewel, 1, build, tree, 'en');
  expect(hint).not.toBeNull();
  expect(hint!.detailText.includes('Boundary Keystone')).toBe(replaced);
  expect(hint!.detailText.includes('Leader keystone active')).toBe(replaced);
});

it('detects Olroth CN alias and Heroic Tragedy TW name, and avoids raw Allocates in Chinese Megalomaniac hints', () => {
  const olrothTw: Item = {
    id: 'olroth', name: 'Heroic Tragedy', nameZhTw: '英雄悲劇', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
    slotType: 'Any', quality: 0, implicits: [], explicits: ['铭记奥尔罗斯血脉的 512 项功绩'],
  };
  const olrothHint = getJewelTransparencyHint(olrothTw, 7960, createEmptyBuild('poe2'), getTreeForGame('poe2'), 'zh-TW');
  expect(olrothHint).not.toBeNull();

  const mega: Item = {
    id: 'mega', name: 'Megalomaniac', nameZh: '妄想症', nameZhTw: '妄想症', baseName: 'Diamond', rarity: 'UNIQUE',
    slotType: 'Any', quality: 0, implicits: [], explicits: [],
  };
  for (const locale of ['zh-CN', 'zh-TW'] as const) {
    const hint = getJewelTransparencyHint(mega, 7960, createEmptyBuild('poe2'), getTreeForGame('poe2'), locale);
    expect(hint).not.toBeNull();
    expect(hint!.detailText).not.toContain('Allocates');
  }
});
