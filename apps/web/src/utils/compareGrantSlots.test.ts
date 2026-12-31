import { expect, it } from 'vitest';
import { gemDiffs } from './compareItemsAndSkills.js';

const gem = { gemId: 'poe2_spark', enabled: true, level: 20, quality: 0, instanceId: 'spark' };

it('compares sparse switches with the XML defaults in numerical order', () => {
  expect(gemDiffs(gem, { ...gem, enableGlobalSlots: { 1: true, 2: false, 9: false } }, 'en')).toEqual([]);
  const edited = { ...gem, enableGlobal2: false, enableGlobalSlots: { 10: true, 2: true, 4: true } };
  expect(gemDiffs(gem, edited, 'en')).toEqual([
    'Secondary effect Disabled → Enabled', 'Effect 4 Disabled → Enabled', 'Effect 10 Disabled → Enabled',
  ]);
  expect(gemDiffs(gem, edited, 'zh-CN')[1]).toBe('技能效果 4 禁用 → 启用');
  expect(gemDiffs(gem, edited, 'zh-TW')[1]).toBe('技能效果 4 停用 → 啟用');
});
