import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateBuild } from '@webpob/calc';
import { ItemsTab } from '../../components/ItemsTab';
import type { Item } from '@webpob/core';
import { buildToPobXml, parseItemText, xmlToBuild } from '@webpob/codec';
import {
  createEmptyBuild, getUniquesForGame, instantiateUniqueItem,
  getBaseItemStats, getItemModsForGame, registerBaseItems, registerCraftMeta, registerItemMods, registerUniques,
} from '@webpob/data';
import { withAmuletAnoint } from '../anointPlanner';
import {
  catalystCap, catalystCategory, corruptionChoices, corruptionSlots, itemDisplayRows,
  saveUnique, setCorruptedEnchant, setCorruptionMode, setDivineRoll, uniqueRolls,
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
  implicits: ['16% increased Rarity of Items found', 'Allocates Arcane Intensity'],
  explicits: ['+100 to maximum Life', '{mutated}+20 to maximum Mana'], quality: 0,
};

function catalogItem(name: string) {
  return instantiateUniqueItem('poe2', getUniquesForGame('poe2').find(u => u.en === name)!);
}

function roundTripAmulet(item: Item) {
  const build = createEmptyBuild('poe2');
  build.items[item.id] = item;
  build.equipped.Amulet = item.id;
  const restored = xmlToBuild(buildToPobXml(build));
  return restored.items[restored.equipped.Amulet!]!;
}

function scale(item: Item, multiplier = 1.22) {
  return saveUnique(item, uniqueRolls(item).map(row =>
    row.multiplier === undefined ? row : { ...row, multiplier }));
}

describe('Unique customization', () => {
  it('invalidates simulator snapshots on save, anoint and anoint removal', () => {
    const item = { ...catalogItem('Astramentis'), craftState: { uniqueExplicits: [] } };
    expect(saveUnique(item)).toHaveProperty('craftState', undefined);
    const build = createEmptyBuild('poe2');
    build.items[item.id] = item;
    build.equipped.Amulet = item.id;
    for (const name of ['Arcane Intensity', null]) {
      expect(withAmuletAnoint(build, name).items[item.id]).toHaveProperty('craftState', undefined);
    }
    expect(item.craftState).toBeDefined();
  });

  it.each([true, false])('preserves independent Dreadroar endpoints until that slider moves (tagged %s)', tagged => {
    const damage = 'Adds 8 to 22 Physical Damage to Attacks';
    const template = 'Adds (8-13) to (17-22) Physical Damage to Attacks';
    const item = parseItemText(['Rarity: UNIQUE', 'Dreadroar', 'Bloodstone Amulet', 'Implicits: 0',
      tagged ? '{range:0,1}' + template : damage, '35% increased Armour'].join('\n'), undefined, 'poe2')!;
    const saved = saveUnique(item);
    expect(saved.explicits[0]).toBe(damage);
    expect(saved.rawText).toContain('{range:0,1}' + template);
    const rows = uniqueRolls(saved);
    expect(rows[0]?.rolls).toEqual([0, 1]);
    const other = saveUnique(saved, [rows[0]!, setDivineRoll(rows[1]!, 1)]);
    expect(other.explicits).toEqual([damage, '40% increased Armour']);
    const max = saveUnique(saved, [setDivineRoll(rows[0]!, 1), rows[1]!]);
    expect(max.rawText).toContain('{range:1,1}');
    expect(max.explicits[0]).toBe('Adds 13 to 22 Physical Damage to Attacks');
    expect(saveUnique(saved, [setDivineRoll(rows[0]!, 0), rows[1]!]).explicits[0])
      .toBe('Adds 8 to 17 Physical Damage to Attacks');
    const scaled = scale({ ...saved, corrupted: true });
    expect(uniqueRolls(roundTripAmulet(scaled))[0]?.rolls).toEqual([0, 1]);
  });

  it('uses the codec for fixed and ranged values on the same Grasp of Undeath line', () => {
    const saved = scale({ ...catalogItem('Grasp of Undeath'), corrupted: true });
    const parsed = parseItemText(saved.rawText!, undefined, 'poe2')!;
    expect(saved.explicits).toContain('Spells you cast remove 122% of your maximum Life from a nearby Minion to deal 61% more Damage');
    expect(saved.implicits).toEqual(parsed.implicits);
    expect(saved.explicits).toEqual(parsed.explicits);
    expect(saved.modLines).toEqual(parsed.modLines);
    expect(saveUnique(parsed).explicits).toEqual(saved.explicits);
  });

  it('keeps a baked unscalable value outside the catalog range intact', () => {
    const line = '{tags:attribute}{unscalable}+120 to all Attributes';
    const item = parseItemText(['Rarity: UNIQUE', 'Astramentis', 'Stellar Amulet', 'Catalyst: Adaptive',
      'CatalystQuality: 20', 'Implicits: 0', line].join('\n'), undefined, 'poe2')!;
    const saved = saveUnique(item);
    expect(saved.explicits).toEqual(['+120 to all Attributes']);
    expect(saved.rawText).toContain(line);
    expect(uniqueRolls(saved)[0]?.roll).toBeUndefined();
  });

  it('preserves Adaptive Catalyst max rolls through reparse, XML and unrelated edits', () => {
    const item = { ...catalogItem('Astramentis'), catalyst: 'Adaptive', catalystQuality: 20 };
    const max = saveUnique(item, uniqueRolls(item).map(r => r.roll === undefined ? r : setDivineRoll(r, 1)));
    for (const saved of [max, parseItemText(max.rawText!, undefined, 'poe2')!, roundTripAmulet(max)]) {
      expect(saveUnique(saved).implicits[0]).toBe('+8 to all Attributes');
      expect(saveUnique(saved).explicits[0]).toBe('+120 to all Attributes');
    }
    expect(saveUnique({ ...max, catalystQuality: 0 }).explicits[0]).toBe('+100 to all Attributes');
  });

  it.each(['corrupted', 'sanctified'] as const)('restores Astramentis after %s XML and re-edit', mode => {
    const item = setCorruptionMode(catalogItem('Astramentis'), mode, 'Amulet');
    const scaled = scale(item);
    expect(scaled.explicits).toEqual(['+92 to all Attributes', '-5 Physical Damage taken from Attack Hits']);
    for (const restored of [parseItemText(scaled.rawText!, undefined, 'poe2')!, roundTripAmulet(scaled)]) {
      const edited = saveUnique(restored);
      expect(edited.explicits).toEqual(scaled.explicits);
      expect(setCorruptionMode(edited, 'clean', 'Amulet').explicits)
        .toEqual(['+75 to all Attributes', '-4 Physical Damage taken from Attack Hits']);
    }
  });

  it("restores Xoph's Blood negative resistance after scaling and XML", () => {
    const item = { ...catalogItem("Xoph's Blood"), corrupted: true };
    const saved = scale(item);
    expect(saved.explicits).toContainEqual(expect.stringMatching(/^Enemies in your Presence have -3[01]% to Fire Resistance$/));
    expect(saved.explicits).toEqual(parseItemText(saved.rawText!, undefined, 'poe2')!.explicits);
    const restored = saveUnique(roundTripAmulet(saved));
    expect(restored.explicits).toEqual(saved.explicits);
    expect(setCorruptionMode(restored, 'clean', 'Amulet').explicits)
      .toContain('Enemies in your Presence have -25% to Fire Resistance');
  });

  it('recovers source metadata after an anoint clears raw text', () => {
    const item = scale({ ...catalogItem('Astramentis'), corrupted: true });
    const build = createEmptyBuild('poe2');
    build.items[item.id] = item;
    build.equipped.Amulet = item.id;
    const anointed = withAmuletAnoint(build, 'Arcane Intensity').items[item.id]!;
    const saved = saveUnique(anointed);
    expect(saved.implicits).toContain('Allocates Arcane Intensity');
    expect(saved.explicits).toEqual(item.explicits);
    expect(setCorruptionMode(saved, 'clean', 'Amulet').explicits).toEqual(catalogItem('Astramentis').explicits);
  });

  it('infers signed ranges around fixed values and pads a single tagged ratio like the codec', () => {
    const source = '-(20-30)% per 100 Strength and +(1-3) Charm Slots';
    const line = '-25% per 100 Strength and +1 Charm Slot';
    const item = { ...amulet, implicits: [], explicits: [line] };
    expect(uniqueRolls(item, { e: [line], er: [source] })[0]?.rolls).toEqual([.5, 0]);
    expect(uniqueRolls({ ...item, rawText: '{range:0.75}' + source })[0]?.rolls).toEqual([.75, .75]);
  });

  it.each(['Darkness Enthroned', 'Pragmatism'])('matches singular and plural Charm Slot templates on %s', name => {
    const item = catalogItem(name);
    const charm = uniqueRolls(item).find(row => row.text.includes('Charm Slots'))!;
    expect(charm.roll).toBeDefined();
    expect(charm.source).toMatch(/\(1-[23]\) Charm Slot/);
  });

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
    expect(item.explicits).toEqual(['+175 to maximum Life', '+24 to maximum Mana']);
    expect(item.modLines?.at(-1)).toMatchObject({ mutated: true });
    expect(item.rawText).toContain('{corruptedRange:1.22}');
    expect(item.rawText).toContain('{tags:resource,life}');
    const reparsed = parseItemText(item.rawText!, item.id, 'poe2')!;
    expect(reparsed.explicits[0]).toBe(item.explicits[0]);
    expect(saveUnique(reparsed).explicits).toEqual(item.explicits);
    expect(saveUnique(item).explicits).toEqual(item.explicits);
    const zero = saveUnique({ ...item, catalystQuality: 0 });
    expect(parseItemText(zero.rawText!, item.id, 'poe2')?.explicits[0]).toBe('+146 to maximum Life');
    expect(setCorruptionMode(item, 'clean', 'Amulet').explicits).toEqual(['+144 to maximum Life', '+20 to maximum Mana']);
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
    expect(scaled.modLines?.[1]).toMatchObject({ unscalable: true });
    expect(scaled.explicits).toEqual(['+70 to maximum Life', '+50 to Strength',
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
    expect(one.implicits[2]).toBe('+8% to all Elemental Resistances');
    expect(one.modLines?.[2]).toMatchObject({ bucket: 'enchant' });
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
    implicits: ['{enchant}+1 to Level of all Skills'], explicits: ['{mutated}+50 to maximum Life'],
    rawText: 'Implicits: 1\n{enchant}+1 to Level of all Skills\n{mutated}+(40-60) to maximum Life' };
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
  expect(html).toContain(locale === 'en' ? 'Max rolls' : locale === 'zh-CN' ? '一键满值' : '一鍵滿值');
  expect(html).toContain(locale === 'en' ? 'Mid rolls' : locale === 'zh-CN' ? '居中默认' : '置中預設');
  expect(html).toContain(locale === 'en' ? 'Vaal Infuser' : locale === 'zh-CN' ? '瓦尔助能装置' : '瓦爾助能裝置');
  expect(html).toContain('data-testid="poe2-artificer-max"');
});
