import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { instantiateUniqueItem, registerItemMods, registerUniques, type CompactItemModEntry } from '@webpob/data';
import type { CultivableUnique } from '@webpob/craft';
import { parseItemText } from '@webpob/codec';
import { UniqueWorkbenchPanel } from '../../components/poe2/UniqueWorkbenchPanel';
import { cultivationOptions, saveUnique, searchCultivatedModifiers, setCorruptionMode, setCultivatedModifier,
  setDivineRoll, uniqueRolls } from './uniqueWorkbench';

const store = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

const entry: CultivableUnique = {
  en: 'Example', zh: '示例', zhTw: '範例', b: 'Gold Amulet', s: 'Amulet',
  e: ['+10 to Strength', '+20 to Dexterity', '+30 to Intelligence', '+100 to maximum Life'],
  er: ['+(5-15) to Strength', '+(15-25) to Dexterity', '+(25-35) to Intelligence', '+(90-110) to maximum Life'],
  cultivated: { mods: ['UniqueMutatedMana', 'UniqueMutatedSpeed', 'UniqueMutatedFire'], mutatable: [0, 1, 3] },
};
const mod = (id: string, en: string, zh: string, tw: string): CompactItemModEntry => ({
  id, t: 'E', p: 'cultivated' as CompactItemModEntry['p'], lv: 1, g: id, w: {}, s: [en], sz: [zh], stw: [tw],
});
const mana = mod('UniqueMutatedMana', '+(100-200) to maximum Mana', '+(100-200) 魔力上限', '+(100-200) 最大魔力');
const speed = mod('UniqueMutatedSpeed', '(5-10)% increased Attack Speed', '攻击速度提高 (5-10)%', '增加(5-10)%攻擊速度');
const fire = mod('UniqueMutatedFire', '+(15-25)% to Fire Resistance', '+(15-25)% 火焰抗性', '+(15-25)% 火焰抗性');

beforeAll(() => {
  registerUniques({ game: 'poe2', count: 1, uniques: [entry] });
  registerItemMods({ game: 'poe2', mods: [mana, speed, fire], schemaVersion: 1, essences: [], counts: {}, source: 'test', generatedAt: '' });
});

describe('Unique cultivation editor', () => {
  it.each(['Attack Speed', '攻击速度', '攻擊速度'])('searches %s', query => {
    const { choices } = cultivationOptions(instantiateUniqueItem('poe2', entry));
    expect(searchCultivatedModifiers(choices, query)).toEqual([speed]);
  });
  it('protects unmutatable stats, prevents duplicate and third choices, and restores individual or all slots', () => {
    const initial = instantiateUniqueItem('poe2', entry);
    const rows = uniqueRolls(initial);
    expect(setCultivatedModifier(initial, rows, 2, mana.id)).toBe(initial);
    const first = setCultivatedModifier(initial, rows, 0, mana.id);
    expect(first.corrupted).toBe(true);
    expect(first.modLines?.filter(m => m.mutated)).toHaveLength(1);
    expect(setCultivatedModifier(first, uniqueRolls(first), 1, mana.id)).toBe(first);
    const both = setCultivatedModifier(first, uniqueRolls(first), 1, speed.id);
    expect(both.modLines?.filter(m => m.mutated)).toHaveLength(2);
    expect(setCultivatedModifier(both, uniqueRolls(both), 3, fire.id)).toBe(both);
    const restored = setCultivatedModifier(both, uniqueRolls(both), 0);
    expect(restored.explicits[0]).toBe(entry.e[0]);
    expect(restored.modLines?.filter(m => m.mutated)).toHaveLength(1);
    const clean = setCorruptionMode(both, 'clean', 'Amulet');
    expect(clean.explicits).toEqual(entry.e);
    expect(clean.rawText).not.toContain('{mutated}');
  });
  it.each([[0, .78, 78], [1, 1.22, 244]])('preserves a %s Divine ratio at multiplier %s after serialization', (roll, multiplier, expected) => {
    const initial = instantiateUniqueItem('poe2', entry);
    const item = setCultivatedModifier(initial, uniqueRolls(initial), 1, mana.id);
    const rows = uniqueRolls(item);
    rows[1] = { ...setDivineRoll(rows[1]!, roll), multiplier };
    const saved = saveUnique(item, rows);
    expect(saved.explicits[1]).toBe('+' + expected + ' to maximum Mana');
    const parsed = parseItemText(saved.rawText!, undefined, 'poe2')!;
    expect(uniqueRolls(parsed)[1]).toMatchObject({ roll, multiplier });
    expect(setCorruptionMode(parsed, 'clean', 'Amulet').explicits).toEqual(entry.e);
  });
  it.each([['en', 'Vaal Cultivation Orb', 'Attack Speed'], ['zh-CN', '瓦尔培育宝珠', '攻击速度'], ['zh-TW', '瓦爾栽培寶珠', '攻擊速度']])(
    'renders localized options in %s', (locale, title, text) => {
      store.locale = locale!;
      const html = renderToStaticMarkup(createElement(UniqueWorkbenchPanel, { item: instantiateUniqueItem('poe2', entry), slot: 'Amulet' }));
      expect(html).toContain(title);
      expect(html).toContain(text);
      expect(html).not.toContain('data-testid="unique-cultivation-2"');
    });
});
