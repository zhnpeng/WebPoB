import { readFileSync } from 'node:fs';
import type { Item } from '@webpob/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createEmptyBuild, getItemModsForGame, getUniquesForGame, instantiateUniqueItem,
  registerBaseItems, registerCraftMeta, registerItemMods, registerUniques, type CompactItemModEntry } from '@webpob/data';
import { buildCraftDataContext, createUniqueCraftingItem, exportCraftingItemToCore, type CultivableUnique } from '@webpob/craft';
import { buildToPobXml, parseItemText, xmlToBuild } from '@webpob/codec';
import { UniqueWorkbenchPanel } from '../../components/poe2/UniqueWorkbenchPanel';
import { buildAdornedWorkshopItem } from '../../components/poe2/Poe2JewelWorkshopModal';
import { applyUniqueVariantToItem, getUniqueVariantOptions } from './itemVariantSwitch';
import { cultivationOptions, localizedUniqueLine, saveUnique, searchCultivatedModifiers, setCorruptionMode, setCultivatedModifier,
  setDivineRoll, uniqueRolls, withCultivationStatus } from './uniqueWorkbench';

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

describe('catalog cultivation in the Unique workbench', () => {
  beforeAll(() => {
    const read = (name: string) => JSON.parse(readFileSync(
      new URL('../../../public/data/poe2-' + name + '.json', import.meta.url), 'utf8'));
    registerBaseItems(read('bases'));
    registerCraftMeta(read('craft-meta'));
    registerUniques(read('uniques'));
    registerItemMods(read('item-mods'));
  });
  const find = (name: string) => getUniquesForGame('poe2').find(u => u.en === name)!;
  const unique = (name: string, variant?: string) => instantiateUniqueItem('poe2', find(name), 0, variant);
  const mutate = (item: Item, index: number, mod?: string) => setCultivatedModifier(item, uniqueRolls(item), index, mod);
  const roundTrip = (item: Item) => {
    const build = createEmptyBuild('poe2');
    build.items[item.id] = item;
    build.equipped['Weapon 1'] = item.id;
    const shared = xmlToBuild(buildToPobXml(build));
    return shared.items[shared.equipped['Weapon 1']!]!;
  };

  it('matches the exact allowed indices across all 47 cultivation variants', () => {
    let checked = 0;
    for (const u of getUniquesForGame('poe2')) for (const v of u.variants ?? []) {
      if (!v.cultivated) continue;
      const item = instantiateUniqueItem('poe2', u, 0, v.id);
      const options = cultivationOptions(item);
      expect(options.slots.filter(s => !s.mutated).map(s => s.baselineIndex), u.en + ' ' + v.en)
        .toEqual(v.cultivated.mutatable ?? []);
      checked++;
    }
    expect(checked).toBe(47);
    expect(cultivationOptions(unique('The Covenant', 'variant-1')).slots.map(s => s.index)).toEqual([0, 1]);
    expect(cultivationOptions(unique('The Adorned', '2')).slots).toEqual([]);
  });

  it("restores each slot of every Atziri's Splendour variant to its own original stat", () => {
    const u = find("Atziri's Splendour");
    for (const v of u.variants!) {
      const item = unique(u.en, v.id);
      const { slots, choices } = cultivationOptions(item);
      expect(slots.map(s => s.index)).toEqual([1, 2, 3, 4, 5]);
      for (const { index } of slots) {
        const changed = mutate(item, index, choices[0]!.id);
        expect(cultivationOptions(changed).slots.find(s => s.mutated)?.baselineIndex).toBe(index);
        const restored = mutate(changed, index);
        expect(restored.explicits, v.en + ' ' + index).toEqual(v.e);
        if (v.en === 'Gloves') {
          expect(restored.explicits[2]).toBe('Has no Attribute Requirements');
          expect(restored.explicits.join(' ')).not.toContain('also a Helmet');
        }
      }
    }
  });

  it.each([
    ['Rearguard', 'IncreasedAttackSpeed1', '9% increased Attack Speed'],
    ['Rearguard', 'LocalEvasionRating1', '+175 to Evasion Rating'],
    ["Viper's Pledge", 'LocalPhysicalDamage2', 'Adds 38 to 69 Physical Damage'],
    ["Saitha's Spear", 'GlobalFireGemLevel1', '+3 to Level of all Fire Skills'],
  ] as const)('retains %s %s and prevents duplicate choices on re-import', (name, suffix, line) => {
    const id = 'UniqueMutatedVaal' + suffix;
    const item = unique(name);
    const { slots, choices } = cultivationOptions(item);
    const first = slots[0]!.index, other = slots[1]!.index;
    const changed = mutate(item, first, id);
    const template = choices.find(m => m.id === id)!.s[0]!;
    expect(changed.rawText).toContain('{mutated}' + template);
    expect(changed.explicits[first]).toBe(line);
    const rolled = parseItemText(changed.rawText!.replace(/\{range:[^}]+\}\{mutated\}.*/, '{mutated}' + line), undefined, 'poe2')!;
    for (const saved of [changed, saveUnique(changed), roundTrip(changed), rolled]) {
      const options = cultivationOptions(saved);
      expect(options.slots.find(s => s.mutated)?.mod?.id).toBe(id);
      expect(options.explicit[first]!.source).toBe('{mutated}' + template);
      expect(mutate(saved, other, id)).toBe(saved);
    }
  });

  it("keeps Serpent's Egg signed Divine roll and multiplier stable while editing another slot", () => {
    const item = unique("Serpent's Egg");
    const { slots } = cultivationOptions(item);
    const first = slots[0]!.index, other = slots[1]!.index;
    const id = 'UniqueMutatedVaalChargeDuration';
    const changed = mutate(item, first, id);
    const rows = uniqueRolls(changed).map(row => row.cultivatedModId === id ? { ...setDivineRoll(row, 0), multiplier: .78 } : row);
    const saved = saveUnique(changed, rows);
    const line = '47% increased Endurance, Frenzy and Power Charge Duration';
    expect(saved.rawText).toContain('{range:0}{corruptedRange:0.78}{mutated}(-60-60)% reduced');
    const both = mutate(saved, other, 'UniqueMutatedVaalChargeChanceToNotConsume');
    expect(cultivationOptions(both).slots.filter(s => s.mutated)).toHaveLength(2);
    for (const next of [saved, roundTrip(saved), both, mutate(both, other)]) {
      expect(next.explicits[first]).toBe(line);
      expect(cultivationOptions(next).explicit[first]).toMatchObject({ roll: 0, multiplier: .78, cultivatedModId: id });
    }
    const plain = parseItemText(saved.rawText!.replace(/\{range:0\}.*Duration/, '{mutated}60% increased Endurance, Frenzy and Power Charge Duration'), undefined, 'poe2')!;
    expect(cultivationOptions(plain).explicit[first]?.roll).toBe(0);
  });

  it('synchronizes The Adorned across the slot, preset, XML and clean reset', () => {
    const item = unique('The Adorned');
    const id = 'UniqueMutatedVaalCorruptedRareJewelModEffect';
    const slot = mutate(item, 0, id);
    const preset = applyUniqueVariantToItem('poe2', item, 'cultivated');
    for (const changed of [slot, preset, unique('The Adorned', 'cultivated')]) {
      expect(changed).toMatchObject({ variant: 2, selectedVariant: 2, corrupted: true });
      expect(getUniqueVariantOptions('poe2', changed)?.currentVariantId).toBe('cultivated');
      expect(cultivationOptions(changed).slots[0]?.mod?.id).toBe(id);
      for (const reset of [mutate(changed, 0), setCorruptionMode(changed, 'clean', 'Any'),
        setCorruptionMode(roundTrip(changed), 'clean', 'Any')]) {
        expect(reset).toMatchObject({ variant: 1, selectedVariant: 1, explicits: item.explicits });
        expect(getUniqueVariantOptions('poe2', reset)?.currentVariantId).toBe('1');
        expect(reset.rawText).toContain('(13-127)%');
        expect(reset.rawText).not.toContain('{mutated}');
      }
    }
  });

  it('recognizes exported per-player Life wording as one Rathpith Globe mutation', () => {
    const item = unique('Rathpith Globe');
    const id = 'UniqueMutatedVaalMinionDamageAndCritPerLife1';
    const index = cultivationOptions(item).slots[0]!.index;
    const changed = mutate(item, index, id);
    const imported = parseItemText(changed.rawText!.replaceAll('per 100 of your maximum Life', 'per 100 player maximum Life'), undefined, 'poe2')!;
    for (const candidate of [changed, imported, roundTrip(changed)]) {
      expect(cultivationOptions(candidate).slots.filter(s => s.mutated)).toMatchObject([{ index, length: 3, mod: { id } }]);
    }
  });

  it.each(['zh-CN', 'zh-TW'] as const)('keeps divisors in place for all 231 Cultivated modifiers in %s', locale => {
    const mods = getItemModsForGame('poe2').filter(m => m.p === 'cultivated');
    expect(mods).toHaveLength(231);
    for (const m of mods) for (const source of m.s) {
      const line = source.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, a, b) => String((Number(a) + Number(b)) / 2));
      const localized = localizedUniqueLine(line, locale, m);
      expect(localized, m.id).not.toMatch(/[A-Za-z]{3,}|[\[\]{}|]/);
      expect(localized, m.id).toMatch(/[\u3400-\u9fff]/);
      if (line.includes('per 100')) {
        expect(localized, m.id).toMatch(/每有?\s*100\s*(?:点|點|最大)/);
        expect(localized, m.id).toContain(line.match(/\d+%/)![0]);
      }
    }
    const globe = cultivationOptions(unique('Rathpith Globe')).choices;
    for (const [id, first, second] of [
      ['UniqueMutatedVaalMinionDamageAndCritPerLife1', 2, 7],
      ['UniqueMutatedVaalDamageOverTimeAndDecayPerLife1', 7, 3],
    ] as const) {
      const mutation = globe.find(m => m.id === id)!;
      expect(mutation.s.slice(1).map(line => localizedUniqueLine(line, locale, mutation).match(/\d+/g)))
        .toEqual([['100', String(first)], ['100', String(second)]]);
    }
    const rage = cultivationOptions(unique('Hateforge')).choices.find(m => m.id === 'UniqueMutatedVaalMaximumRagePerGlorySkillUsed')!;
    const rolled = rage.s[0]!.replace('(8-10)', '9');
    expect(localizedUniqueLine(rolled, locale, rage).match(/\d+/g)).toEqual(['20', '9']);
    // Exercise the catalog fallback with an unknown stat outside the dictionary.
    const fallback = mod('Example', '+(8-10) custom points per 100 Life', '每 100 点生命获得 +(8-10) 点', '每 100 點生命獲得 +(8-10) 點');
    expect(localizedUniqueLine('+9 custom points per 100 Life', locale, fallback).match(/\d+/g)).toEqual(['100', '9']);
    const signedFallback = mod('SignedExample', '(-20-20)% reduced Custom Trap Throw Delay', '自定义陷阱投掷延迟缩短 (-20-20)%', '減少(-20-20)%自訂陷阱投擲延遲');
    expect(localizedUniqueLine('20% increased Custom Trap Throw Delay', locale, signedFallback))
      .toContain(locale === 'zh-CN' ? '延长 20%' : '增加20%');
  });

  it("retains current Atziri's Contempt cultivation slots across Current selection, save and share while distinguishing Pre 1.0.0", () => {
    const fresh = unique("Atziri's Contempt");
    for (const candidate of [fresh, applyUniqueVariantToItem('poe2', fresh, 'current'), saveUnique(fresh), roundTrip(fresh)]) {
      expect(getUniqueVariantOptions('poe2', candidate)?.currentVariantId).toBe('current');
      const opts = cultivationOptions(candidate);
      expect(opts.slots.map(s => s.index)).toEqual([0, 1, 2, 3, 4]);
      expect(opts.choices).toHaveLength(4);
    }
    const legacy = applyUniqueVariantToItem('poe2', fresh, 'version-1');
    expect(getUniqueVariantOptions('poe2', legacy)?.currentVariantId).toBe('version-1');
    expect(cultivationOptions(legacy).slots).toEqual([]);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('preserves increased vs reduced polarity in %s for all signed Cultivated rolls', locale => {
    for (const [itemName, modId, expectedPositiveEn] of [
      ['Soul Mantle', 'UniqueMutatedVaalTotemDuration', '30% increased Totem Duration'],
      ['Seed of Cataclysm', 'UniqueMutatedVaalCastSpeedIfCriticalStrikeDealtRecently', "15% increased Cast Speed if you've dealt a Critical Hit Recently"],
      ['Snakepit', 'UniqueMutatedVaalSpellSkillProjectileSpeed', '30% increased Projectile Speed for Spell Skills'],
      ['Powertread', 'UniqueMutatedVaalCriticalStrikeMultiplierIfConsumedPowerChargeRecently', "60% increased Critical Damage Bonus if you've consumed a Power Charge Recently"],
    ] as const) {
      const base = unique(itemName);
      const slot = cultivationOptions(base).slots[0]!.index;
      const mutated = mutate(base, slot, modId);
      const rows = uniqueRolls(mutated);
      const minSaved = saveUnique(mutated, rows.map((r, idx) => idx === rows.findIndex(x => !x.implicit) + slot ? setDivineRoll(r, 0) : r));
      const choice = cultivationOptions(minSaved).choices.find(c => c.id === modId)!;
      const minLine = minSaved.explicits.find(l => l.toLowerCase().includes('increased'))!;
      expect(minLine.toLowerCase()).toBe(expectedPositiveEn.toLowerCase());
      const rendered = localizedUniqueLine(minLine, locale, choice);
      expect(rendered).not.toMatch(/缩短|降低|减少|減少|減緩/);
      expect(rendered).toMatch(/延长|提高|增加/);
    }
  });

  it('preserves The Adorned 75% Magic workshop roll and labels all nine custom mutations distinctly', () => {
    const workshop75 = buildAdornedWorkshopItem(75, 'uncultivated');
    for (const candidate of [workshop75, roundTrip(workshop75)]) {
      expect(getUniqueVariantOptions('poe2', candidate)?.currentVariantId).toBe('1');
      expect(cultivationOptions(candidate).slots).toHaveLength(1);
      expect(uniqueRolls(candidate).find(r => !r.implicit && r.roll !== undefined)?.source).toContain('(13-127)%');
    }

    const preset = applyUniqueVariantToItem('poe2', unique('The Adorned'), 'cultivated');
    const choices = cultivationOptions(preset).choices;
    expect(choices).toHaveLength(10);
    for (const choice of choices) {
      const assigned = mutate(preset, 0, choice.id);
      const expectedVariantId = choice.id === 'UniqueMutatedVaalCorruptedRareJewelModEffect' ? 'cultivated' : 'cultivated-custom';
      for (const candidate of [assigned, roundTrip(assigned)]) {
        expect(getUniqueVariantOptions('poe2', candidate)?.currentVariantId, choice.id).toBe(expectedVariantId);
        expect(cultivationOptions(candidate).slots[0]?.mod?.id, choice.id).toBe(choice.id);
      }
      const restored = mutate(assigned, 0);
      expect(getUniqueVariantOptions('poe2', restored)?.currentVariantId, choice.id).toBe('1');
    }
  });

  it('clears corrupted when the last cultivated slot is removed on non-Adorned Vaal Uniques, but keeps corrupted while any {mutated} line or doubleCorrupted/sanctified/enchant remains (P0-10)', () => {
    const base = unique('Ligurium Talisman');
    const { slots, choices } = cultivationOptions(base);
    const firstIdx = slots[0]!.index;
    const secondIdx = slots[1]!.index;

    // Single cultivated slot cleared -> corrupted returns to false.
    const one = mutate(base, firstIdx, choices[0]!.id);
    expect(one.corrupted).toBe(true);
    const clearedOne = mutate(one, firstIdx);
    expect(clearedOne.corrupted).toBeFalsy();
    expect(clearedOne.rawText).not.toContain('Corrupted');

    // Two cultivated slots -> clearing first keeps corrupted: true; clearing second clears corrupted: false.
    const two = mutate(one, secondIdx, choices[1]!.id);
    const afterFirstClear = mutate(two, firstIdx);
    expect(afterFirstClear.corrupted).toBe(true);
    expect(afterFirstClear.modLines?.some(m => m.mutated)).toBe(true);
    const afterSecondClear = mutate(afterFirstClear, secondIdx);
    expect(afterSecondClear.corrupted).toBeFalsy();

    // Clearing a cultivated slot on a double-corrupted item preserves doubleCorrupted + corrupted.
    const doubleOne = { ...one, doubleCorrupted: true };
    const clearedDouble = mutate(doubleOne, firstIdx);
    expect(clearedDouble).toMatchObject({ corrupted: true, doubleCorrupted: true });

    // Direct guard on withCultivationStatus: never clears corrupted while {mutated} or sanctified exist.
    expect(withCultivationStatus(two, false, uniqueRolls(two)).corrupted).toBe(true);
    expect(withCultivationStatus({ ...base, corrupted: true, sanctified: true }, false, uniqueRolls(base)))
      .toMatchObject({ corrupted: true, sanctified: true });
  });

  it('preserves cultivated + sanctified multipliers on Ligurium Talisman from Simulator and PoB XML without clamping (P0-9)', () => {
    const ctx = buildCraftDataContext()!;
    const base = createUniqueCraftingItem(find('Ligurium Talisman'), ctx);
    const modId = 'UniqueMutatedVaalSelfSacrificedGainedAsEnergyShield1';
    base.sanctified = true;
    base.uniqueExplicits![0] = {
      template: 'Recover (300-400)% of Sacrificed Life as Energy Shield',
      line: 'Recover 400% of Sacrificed Life as Energy Shield',
      range: 1,
      modTags: ['defences', 'resource', 'mutatedunique_vaal', 'life', 'energy_shield'],
      unscalable: false,
      unmutatable: false,
      corruptedMultiplier: 1,
      sanctifiedMultiplier: 1.2,
      isMutated: true,
      cultivatedModId: modId,
      baselineIndex: 0,
    };
    const exported = exportCraftingItemToCore(base);
    expect(exported.explicits[0]).toBe('Recover 480% of Sacrificed Life as Energy Shield');

    // 1. Direct from Simulator (with craftState)
    const savedFromSim = saveUnique(exported);
    expect(savedFromSim.explicits[0]).toBe('Recover 480% of Sacrificed Life as Energy Shield');
    expect(savedFromSim.rawText).toContain('{corruptedRange:1.2}');
    expect(savedFromSim.modLines?.find(m => m.mutated)).toMatchObject({ corruptedRange: 1.2, cultivatedModId: modId });

    // 2. Without craftState (corruptionSource only, missing corruptedRange)
    const stripped = { ...exported, craftState: undefined };
    const savedStripped = saveUnique(stripped);
    expect(savedStripped.explicits[0]).toBe('Recover 480% of Sacrificed Life as Energy Shield');
    expect(savedStripped.rawText).toContain('{corruptedRange:1.2}');

    // 3. Plain PoB XML without {corruptedRange:...} or {range:...}
    const plainXml = parseItemText([
      'Rarity: UNIQUE', 'Ligurium Talisman', 'Lapis Amulet', 'Implicits: 2',
      'Grants Skill: Level 10 Self Sacrifice', '+12 to Intelligence',
      '{mutated}Recover 480% of Sacrificed Life as Energy Shield',
      '+32 to Spirit', '+25 to Intelligence', 'Life Regeneration is applied to Energy Shield instead', 'Sanctified',
    ].join('\n'), undefined, 'poe2')!;
    const savedXml = saveUnique(plainXml);
    expect(savedXml.explicits[0]).toBe('Recover 480% of Sacrificed Life as Energy Shield');
    expect(savedXml.rawText).toContain('{corruptedRange:1.2}');
    expect(savedXml.modLines?.find(m => m.mutated)).toMatchObject({ corruptedRange: 1.2, cultivatedModId: modId });
  });
});
