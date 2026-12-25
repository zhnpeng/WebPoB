import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseItemText } from '@webpob/codec';
import { localizeStatLine, toTraditionalZh } from '@webpob/i18n';
import { resolveCraftingItem } from '../ItemsTab';
import {
  adornedEffectLine, adornedModes, adornedSourceLine, buildTimeLostExplicitLines, buildTimeLostItem, canAddTimeLostMod, filterTimeLostMods,
  POE2_TIME_LOST_MOD_CATALOG, POE2_TIME_LOST_MODS, POE2_WORKSHOP_JEWEL_BASE_NAMES,
  POE2_WORKSHOP_JEWEL_NAMES, POE2_WORKSHOP_KEYSTONE_NAMES, workshopSeedInput,
} from './Poe2JewelWorkshopModal';

it('uses the official CN Emerald base and keeps the TW base label', () => {
  expect(POE2_WORKSHOP_JEWEL_BASE_NAMES.find(entry => entry[0] === 'Emerald')).toEqual(['Emerald', '翡翠', '翠綠']);
});

it.each([
  ['Flesh Crucible', '血肉玄炉', '血肉熔爐'],
  ['Heart of the Well', '泉井之心', '深井之心'],
])('shows the official CN label for %s and retains its TW label', (en, zh, zhTw) => {
  expect(POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === en)).toEqual([en, zh, zhTw]);
});

it.each([
  ['kalguur_keystone_1', '黑镰的训练', '黑镰训练'],
  ['kalguur_keystone_2', '循证的训诫', '循环教义'],
  ['kalguur_keystone_3', '骑士信条', '骑士信条'],
  ['abyss_keystone_1', '血肉牺牲', '血肉献祭'],
  ['abyss_keystone_2', '忠诚牺牲', '忠诚献祭'],
  ['abyss_keystone_3', '心智牺牲', '心智献祭'],
  ['abyss_keystone_4', '鲜血牺牲', '鲜血献祭'],
  ['abyss_keystone_5', '视觉牺牲', '视野献祭'],
])('shows official CN timeless keystone %s without altering TW', (id, zh, oldZh) => {
  expect(POE2_WORKSHOP_KEYSTONE_NAMES[id!]).toEqual({ zh, zhTw: toTraditionalZh(oldZh!) });
});

it('allows clearing and typing 712 without clamping intermediate input', () => {
  let value = '100';
  const input = () => workshopSeedInput(value, next => { value = next; });
  for (const text of ['', '7', '71', '712']) {
    input().onChange({ currentTarget: { value: text } });
    expect(input().value).toBe(text);
  }
  input().onBlur({ currentTarget: { value } });
  expect(value).toBe('712');
});

it.each([['', '100'], ['99', '100'], ['712.5', '712'], ['8001', '8000']])('normalizes %s only on blur', (value, expected) => {
  let next = value;
  workshopSeedInput(value, text => { next = text; }).onBlur({ currentTarget: { value } });
  expect(next).toBe(expected);
});

describe('Time-Lost jewel workshop', () => {
  const roll = (id: string, value: number) => ({
    mod: POE2_TIME_LOST_MOD_CATALOG.find(mod => mod.id === id)!,
    value: String(value),
  });
  const recharge = roll('JewelRadiusEnergyShieldDelay', 6);
  const effect = roll('JewelRadiusSmallNodeEffect', 24);
  const stun = roll('JewelRadiusStunThresholdfromEnergyShield', 1);
  const shield = roll('JewelRadiusEnergyShield', 2);
  const notable = roll('JewelRadiusNotableEffectNew', 20);

  it('matches every positive radius weight and affix side in the item data, including the 1.0 additions', () => {
    type Mod = { id: string; t: string; w: Record<string, number> };
    const { mods }: { mods: Mod[] } = JSON.parse(readFileSync(new URL('../../../public/data/poe2-item-mods.json', import.meta.url), 'utf8'));
    const catalog = POE2_TIME_LOST_MOD_CATALOG;
    expect(catalog.filter(mod => mod.source === 'normal')).toHaveLength(154);
    expect(catalog.filter(mod => mod.source === 'desecrated')).toHaveLength(12);
    expect(new Set(catalog.map(mod => mod.id)).size).toBe(168);
    expect(POE2_TIME_LOST_MODS).toHaveLength(168);
    for (const [base, tags] of [
      ['Ruby', ['str']], ['Emerald', ['dex']], ['Sapphire', ['int']], ['Diamond', ['str', 'int', 'dex']],
    ] as const) {
      const expected = mods.filter(({ id, w }) => !['JewelRadiusMediumSize', 'JewelRadiusLargeSize'].includes(id)
        && (w.radius_jewel || tags.some(tag => w[`${tag}_radius_jewel`])));
      const pool = filterTimeLostMods(base);
      expect(pool.map(m => m.id + m.side).sort()).toEqual(expected.map(m => m.id + m.t).sort());
      expect(pool.slice(0, 2).map(mod => mod.id)).toEqual([effect.mod.id, notable.mod.id]);
      for (const mod of pool.slice(0, 2)) {
        expect(mod).toMatchObject({ min: 16, max: 24, defaultVal: 20, side: 'S', source: 'radius_effect' });
      }
    }
  });

  it.each(['锻造', '鍛造', 'CoW', '小型天赋效果', '效果提高', '小型天賦', 'increased Effect of Small', 'Small Passive'])(
    'finds the effect suffix first from any UI language with %s', query => {
      expect(filterTimeLostMods('Sapphire', query)[0]).toBe(effect.mod);
    });

  it('searches localized names and sources without changing the selected base', () => {
    expect(filterTimeLostMods('Sapphire', '核心天赋')[0]).toBe(notable.mod);
    expect(filterTimeLostMods('Sapphire', '能量護盾開始充能')).toContain(recharge.mod);
    expect(filterTimeLostMods('Ruby', 'Energy Shield Recharge')).not.toContain(recharge.mod);
    for (const query of ['渎灵', '瀆靈', 'Desecrated']) expect(filterTimeLostMods('Sapphire', query)).toHaveLength(12);
  });

  it('recreates the four-affix Issue #45 Sapphire and hands it to Craft over the equipped gear', () => {
    const item = buildTimeLostItem('Sapphire', 'Medium', [recharge, effect, stun]);
    expect(item).toMatchObject({ baseName: 'Time-Lost Sapphire', baseNameZh: '失落的蓝玉', rarity: 'RARE' });
    expect(item.explicits).toEqual([
      'Upgrades Radius to Medium',
      'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
      '24% increased Effect of Small Passive Skills in Radius',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
    ]);
    expect(item.rawText).toContain(['Radius: Medium', '--------', ...item.explicits].join('\n'));
    const gear = { ...item, id: 'gear', baseName: 'Iron Helm' };
    expect(resolveCraftingItem({ item }, gear)).toBe(item);
    expect(resolveCraftingItem(null, gear)).toBe(gear);
    expect(resolveCraftingItem(null)).toBeNull();
  });

  it('counts the two Large lines as one prefix and Small as zero', () => {
    const large = buildTimeLostItem('Sapphire', 'Large', [recharge, effect, stun]);
    expect(large.explicits.slice(0, 2)).toEqual(['Upgrades Radius to Large', '25% reduced Effect of Small Passive Skills in Radius']);
    expect(large.explicits).toHaveLength(5);
    const full = [recharge, shield, effect, stun];
    const small = buildTimeLostItem('Sapphire', 'Small', full);
    expect(small.explicits).toHaveLength(4);
    expect(small.rawText).not.toContain('Upgrades Radius');
    expect(POE2_TIME_LOST_MOD_CATALOG.some(mod => canAddTimeLostMod('Small', full, mod))).toBe(false);
    for (const radius of ['Large', 'Medium'] as const) {
      expect(canAddTimeLostMod(radius, [recharge], shield.mod)).toBe(false);
      expect(() => buildTimeLostItem('Sapphire', radius, full)).toThrow(RangeError);
    }
    expect(canAddTimeLostMod('Small', [effect, stun], notable.mod)).toBe(false);
    expect(canAddTimeLostMod('Small', [effect], effect.mod)).toBe(false);
    expect(() => buildTimeLostItem('Ruby', 'Small', [recharge])).toThrow(RangeError);
    expect(() => buildTimeLostItem('Ruby', 'Small', [])).toThrow(RangeError);
  });

  it('clamps integer rolls and preserves fractional desecrated rolls and their source', () => {
    expect(buildTimeLostExplicitLines('Small', [{ ...effect, value: '1' }, { ...notable, value: '25' }])).toEqual([
      '16% increased Effect of Small Passive Skills in Radius',
      '24% increased Effect of Notable Passive Skills in Radius',
    ]);
    const regen = roll('AbyssModRadiusJewelPrefixRegeneratePercentLifePerSecond', 0.13);
    expect(buildTimeLostExplicitLines('Small', [regen])).toEqual([
      '{desecrated}Notable Passive Skills in Radius also grant Regenerate 0.13% of maximum Life per second',
    ]);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('renders every modifier and upgrade in %s without raw range literals', locale => {
    for (const mod of POE2_TIME_LOST_MOD_CATALOG) {
      const lines = buildTimeLostExplicitLines('Large', [roll(mod.id, mod.max)], locale);
      expect(lines.join('')).not.toMatch(/[a-z{}|]/i);
      expect(lines.join(''), mod.id).not.toMatch(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/);
      expect(lines.at(-1)).toContain(String(mod.max));
    }
    const projLine = buildTimeLostExplicitLines('Small', [roll('JewelRadiusProjectileDamageIfMeleeHitRecently', 3)], locale)[0]!;
    const meleeLine = buildTimeLostExplicitLines('Small', [roll('JewelRadiusMeleeDamageIfProjectileHitRecently', 3)], locale)[0]!;
    for (const line of [projLine, meleeLine]) {
      expect(line).toContain('8 秒');
      expect(line).toContain('3%');
      expect(line).not.toContain('(2-3)%');
    }
  });
});

describe('The Adorned workshop modes', () => {
  it.each([
    ['uncultivated', 'Magic', 13, 127],
    ['cultivated', 'Rare', 3, 29],
  ] as const)('clamps %s effects and marks only cultivated jewels', (mode, rarity, min, max) => {
    expect(adornedModes[mode]).toMatchObject({ min, max, variant: mode === 'cultivated' ? 2 : 1 });
    for (const [input, expected] of [[0, min], [200, max]] as const) {
      const line = adornedEffectLine(input, mode);
      const item = parseItemText(['Rarity: UNIQUE', 'The Adorned', 'Diamond', 'Implicits: 0', line].join('\n'), undefined, 'poe2')!;
      expect(!!item.modLines?.[0]?.mutated).toBe(mode === 'cultivated');
      expect(item.explicits).toEqual([expected + '% increased Effect of Jewel Socket Passive Skills containing Corrupted ' + rarity + ' Jewels']);
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(item.explicits[0]!, locale, 'poe2');
        expect(localized).toContain(expected + '%');
        expect(localized).toContain(mode === 'cultivated' ? '稀有' : '魔法');
        expect(localized).not.toMatch(/[A-Za-z]|\[|\]/);
      }
    }
  });

  it('emits current ranged source lines so 75% Magic never collides with legacy midpoints', () => {
    const source = adornedSourceLine(75, 'uncultivated');
    expect(source).toBe('{range:0.5439}(13-127)% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels');
    const parsed = parseItemText(['Rarity: UNIQUE', 'The Adorned', 'Diamond', 'Implicits: 0', 'Limited to: 1', source].join('\n'), undefined, 'poe2')!;
    expect(parsed.explicits).toEqual(['75% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']);
  });
});
