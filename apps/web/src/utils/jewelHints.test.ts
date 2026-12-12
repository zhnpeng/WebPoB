import { expect, it } from 'vitest';
import type { Item } from '@webpob/core';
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
