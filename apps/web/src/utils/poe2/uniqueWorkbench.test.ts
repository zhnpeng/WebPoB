import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateBuild } from '@webpob/calc';
import { createEmptyBuild } from '@webpob/data';
import { ItemsTab } from '../../components/ItemsTab';
import type { Item } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import {
  getBaseItemStats, getItemModsForGame, registerBaseItems, registerCraftMeta, registerItemMods, registerUniques,
} from '@webpob/data';
import {
  catalystCap, catalystCategory, corruptionChoices, corruptionSlots, itemDisplayRows,
  saveUnique, setCorruptedEnchant, setCorruptionMode, uniqueRolls,
} from './uniqueWorkbench';

const store = vi.hoisted(() => ({ build: {}, calc: {}, locale: 'en' }));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

const read = (name: string) => JSON.parse(readFileSync(new URL('../../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
beforeAll(() => {
  registerBaseItems(read('bases'));
  registerCraftMeta(read('craft-meta'));
  registerItemMods(read('item-mods'));
  registerUniques(read('uniques'));
});

const amulet: Item = {
  name: 'Test Unique', nameZh: '测试', id: 'u', rarity: 'UNIQUE', baseName: 'Gold Amulet', slotType: 'Amulet',
  implicits: ['16% increased Rarity of Items found', '{enchant}Allocates Arcane Intensity'],
  explicits: ['+100 to maximum Life', '{mutated}+20 to maximum Mana'], quality: 0,
};

describe('Unique customization', () => {
  it('uses catalog ranges and tags, resolving catalyst and corruption from source once across repeated edits', () => {
    const template = {
      i: [amulet.implicits[0]!], e: amulet.explicits,
      ir: ['(12-20)% increased Rarity of Items found'], er: ['+(80-120) to maximum Life'],
      modTags: { '+100 to maximum Life': 'resource,life' },
    };
    const rows = uniqueRolls(amulet, template);
    expect(rows.map(r => r.roll)).toEqual([.5, undefined, .5, undefined]);
    const item = saveUnique({ ...amulet, corrupted: true, catalyst: 'Flesh', catalystQuality: 20 },
      rows.map(r => ({ ...r, roll: r.roll === undefined ? undefined : 1, multiplier: r.implicit ? undefined : 1.22 })));
    expect(item.implicits[0]).toBe('20% increased Rarity of Items found');
    expect(item.explicits).toEqual(['+175 to maximum Life', '{mutated}+24 to maximum Mana']);
    expect(item.rawText).toContain('{corruptedRange:1.22}');
    expect(item.rawText).toContain('{tags:resource,life}');
    const reparsed = parseItemText(item.rawText!, item.id, 'poe2')!;
    expect(reparsed.explicits[0]).toBe(item.explicits[0]);
    expect(saveUnique(reparsed).explicits).toEqual(item.explicits);
    expect(saveUnique(item).explicits).toEqual(item.explicits);
    const zero = saveUnique({ ...item, catalystQuality: 0 });
    expect(parseItemText(zero.rawText!, item.id, 'poe2')?.explicits[0]).toBe('+146 to maximum Life');
    expect(setCorruptionMode(item, 'clean', 'Amulet').explicits).toEqual(['+144 to maximum Life', '{mutated}+20 to maximum Mana']);
    expect(itemDisplayRows(reparsed, false)[1]?.isMutated).toBe(true);
    expect(itemDisplayRows(item, true)[1]?.isEnchant).toBe(true);
  });

  it('reads raw ranges and respects unscalable mods, decimal precision and divisors', () => {
    const item = parseItemText(['Rarity: UNIQUE', 'Test', 'Gold Amulet', 'Implicits: 0',
      '{range:0.25}+(80-120) to maximum Life', '{unscalable}+50 to Strength', '2.5 Life Regeneration per second',
      '+30 to maximum Mana per 100 Strength', 'Sanctified'].join('\n'), 'test', 'poe2')!;
    const rows = uniqueRolls(item);
    expect(rows[0]?.roll).toBe(.25);
    expect(rows[1]?.multiplier).toBeUndefined();
    const scaled = saveUnique(item, rows.map(r => r.multiplier ? { ...r, multiplier: .78 } : r));
    expect(scaled.explicits).toEqual(['+70 to maximum Life', '{unscalable}+50 to Strength',
      '2 Life Regeneration per second', '+23 to maximum Mana per 100 Strength']);
  });

  it('keeps decimal precision on integral base rolls and never scales a fixed threshold on ranged lines', () => {
    const item = { ...amulet, corrupted: true, explicits: ['{range:0.5}{corruptedRange:1.22}+(0.5-1.5) to Life per 100 Strength'] };
    expect(saveUnique(item).explicits[0]).toBe('+1.2 to Life per 100 Strength');
  });

  it('restores unscaled base stats while retaining identity, sockets and runes', () => {
    const weapon = { ...amulet, baseName: 'Montante', slotType: 'Weapon 1' as const,
      localStatsPrecomputed: true, quality: 30, sockets: 'S S', runes: ['Desert Rune'] };
    const next = saveUnique(weapon);
    expect(next).toMatchObject({ rarity: 'UNIQUE', nameZh: '测试', localStatsPrecomputed: false, id: weapon.id });
    expect(next.weaponStats).toEqual(getBaseItemStats('Montante', 0, 'poe2')?.weapon);
    expect(next.rawText).toContain('Sockets: S S\nRune: Desert Rune');
    expect(next.rawText).not.toContain('Physical Damage:');
  });

  it('uses 20% jewellery and refined jewel catalysts or 40% for Breach Rings', () => {
    expect(catalystCategory(amulet)).toBe('jewellery');
    expect(catalystCap(amulet)).toBe(20);
    expect(catalystCap({ ...amulet, baseName: 'Breach Ring' })).toBe(40);
    expect(catalystCategory({ ...amulet, baseName: 'Ruby', slotType: 'Any' })).toBe('jewel');
  });

  it('filters by ordered spawn weights and trilingual search, prevents duplicate groups and preserves anoints', () => {
    const twice = setCorruptionMode(amulet, 'double', 'Amulet');
    expect(getItemModsForGame('poe2').filter(m => m.p === 'corrupted')).toHaveLength(127);
    const choices = corruptionChoices(twice);
    const resist = choices.find(m => m.id === 'CorruptionAllResistances1')!;
    for (const query of [resist.s[0]!, resist.sz![0]!, resist.stw![0]!]) expect(corruptionChoices(twice, query)).toContain(resist);
    expect(choices.every(m => !!m.w.amulet)).toBe(true);
    const one = setCorruptedEnchant(twice, uniqueRolls(twice), 0, resist);
    expect(one.implicits[2]).toBe('{enchant}+8% to all Elemental Resistances');
    expect(setCorruptedEnchant(one, uniqueRolls(one), 1, resist)).toBe(one);
    const two = setCorruptedEnchant(one, uniqueRolls(one), 1, choices.find(m => m.g !== resist.g));
    expect(two.implicits).toHaveLength(4);
    expect(two.rawText).toContain('Twice Corrupted');
    expect(setCorruptionMode(two, 'corrupted', 'Amulet').implicits).toHaveLength(3);
    const sanctified = setCorruptionMode(two, 'sanctified', 'Amulet');
    expect(sanctified.implicits).toEqual(amulet.implicits);
    expect(sanctified).toMatchObject({ sanctified: true, corrupted: false, doubleCorrupted: false });
  });

  it('supports eight special corruption groups on Glimpse of Chaos', () => {
    let item = { ...amulet, name: 'Glimpse of Chaos', corrupted: true, explicits: ['Can be modified while Corrupted'] } as Item;
    expect(corruptionSlots(item)).toBe(8);
    const choices = corruptionChoices(item);
    expect(choices).toHaveLength(8);
    for (const [index, choice] of choices.entries()) item = setCorruptedEnchant(item, uniqueRolls(item), index, choice);
    expect(item.implicits).toHaveLength(10);
    expect(setCorruptionMode(item, 'clean', 'Helmet').implicits).toEqual(amulet.implicits);
  });
});

it.each(['en', 'zh-CN', 'zh-TW'] as const)('defaults an equipped PoE 2 Unique to its own workbench in %s', locale => {
  const build = createEmptyBuild('poe2');
  const sword: Item = { ...amulet, baseName: 'Montante', slotType: 'Weapon 1', corrupted: true, doubleCorrupted: true,
    implicits: ['{enchant}+1 to Level of all Skills'], explicits: ['{mutated}+50 to maximum Life'] };
  build.items[sword.id] = sword;
  build.equipped['Weapon 1'] = sword.id;
  Object.assign(store, { locale, build, calc: calculateBuild(build) });
  const html = renderToStaticMarkup(createElement(ItemsTab));
  expect(html).toContain('data-testid="unique-workbench"');
  expect(html).toContain('data-testid="unique-corruption-mode-double"');
  expect(html).toContain('data-testid="load-equipped-to-workbench-btn"');
  expect(html).not.toContain('data-testid="rare-workbench"');
  expect(html).toContain(locale === 'en' ? 'Twice Corrupted' : locale === 'zh-CN' ? '双倍腐化' : '雙倍腐化');
  expect(html).toContain(locale === 'en' ? 'Mutated' : locale === 'zh-CN' ? '变异' : '變異');
  expect(html).toContain('data-testid="poe2-artificer-max"');
});
