import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { findUniqueTemplate, instantiateUniqueItem, registerUniques, type CompactUniquesPayload } from './uniques.js';

it('offers only the current Grip of Kulemak modifiers in the unique ring catalog', () => {
  const file = new URL('../../../apps/web/public/data/poe2-uniques.json', import.meta.url);
  registerUniques(JSON.parse(readFileSync(file, 'utf8')) as CompactUniquesPayload);
  const ring = findUniqueTemplate('poe2', 'Grip of Kulemak', 'Abyssal Signet')!;
  expect(ring).toMatchObject({
    s: 'Ring 1', zh: '库勒马克的掌握', zhTw: '骷髏馬克的掌握',
    i: ['Inflict Abyssal Wasting on Hit'],
  });
  const removed = [
    'Amanamu Reduced Movement Penalty', 'Kurgal Abyssal Wasting Volatility',
    'Amanamu You And Ally Cooldown Presence', 'Amanamu Faster Cursed Activation',
    'Kurgal Mana Regen While Surrounded', 'Kurgal Meta Skills Generate Increased Energy',
    'Kurgal Triggered Skills Deal Increased Damage', 'Kurgal Abyssal Wasting Accuracy Rating Plus Percent',
    'Ulaman Life Regen While Surrounded', 'Ulaman You And Ally Accuracy Rating Percent',
    'Kurgal Abyssal Wasting Instant Mana Leech Percent', 'Ulaman Abyssal Wasting Instant Life Leech Percent',
  ];
  const variants = ring.variants!;
  expect(variants).toHaveLength(81);
  expect(variants.filter(v => removed.includes(v.en))).toEqual([]);
  expect(variants.every(v => /[\u4e00-\u9fff]/.test(v.zh ?? '') && /[\u4e00-\u9fff]/.test(v.zhTw ?? ''))).toBe(true);
  expect(variants.flatMap(v => v.e).join('\n')).not.toMatch(/(?:Life|Mana) Leeched .+ is Instant/);
  const hybrid = variants.find(v => v.en === 'Amanamu Hybrid Armour And Armour Elemental')!;
  expect(instantiateUniqueItem('poe2', ring, 0, hybrid.id).explicits).toEqual([
    ...ring.e, '35% increased Armour', '+25% of Armour also applies to Elemental Damage',
  ]);
});
