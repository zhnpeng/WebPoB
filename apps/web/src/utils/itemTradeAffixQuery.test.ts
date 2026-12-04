import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { registerBaseItems, type CompactBaseItemsPayload } from '@webpob/data';
import {
  buildRareItemTradeQuery,
  computePresetMinValue,
  extractItemTradeAffixes,
  listVerifiedTradeAffixStatIds,
} from './itemTradeAffixQuery';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../public/data');

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const payload = JSON.parse(
      fs.readFileSync(path.join(dataDir, `${game}-bases.json`), 'utf8'),
    ) as CompactBaseItemsPayload;
    registerBaseItems(payload);
  }
});

describe('itemTradeAffixQuery (Rare/Magic item affix-based Trade search)', () => {
  it('extracts and maps PoE 1 rare item implicits, explicits, and crafted affixes in EN, zh-CN, and zh-TW', () => {
    const poe1RingEn: Item = {
      id: 'r1',
      name: 'Vortex Coil',
      baseName: 'Amethyst Ring',
      rarity: 'RARE',
      slotType: 'Ring 1',
      quality: 0,
      implicits: ['+23% to Chaos Resistance'],
      explicits: [
        '+78 to maximum Life',
        '+42% to Fire Resistance',
        'Adds 25 to 45 Physical Damage to Attacks',
        '{crafted}+30 to Strength',
        'Completely Unknown Obscure Legacy Mod 999',
      ],
    };

    const affixes = extractItemTradeAffixes(poe1RingEn, 'poe1', '80');
    const matched = affixes.filter((a) => a.matched);
    const unmatched = affixes.filter((a) => !a.matched);

    expect(matched.map((m) => m.statId)).toEqual([
      'pseudo.pseudo_total_chaos_resistance',
      'pseudo.pseudo_total_life',
      'pseudo.pseudo_total_fire_resistance',
      'explicit.stat_3032590688',
      'pseudo.pseudo_total_strength',
    ]);
    expect(matched[0]!.origin).toBe('implicit');
    expect(matched[4]!.origin).toBe('crafted');

    // 80% preset floor checks (including range midpoint (25+45)/2 = 35 -> floor(35*0.8) = 28)
    expect(matched[0]!.minValue).toBe(18); // floor(23 * 0.8)
    expect(matched[1]!.minValue).toBe(62); // floor(78 * 0.8)
    expect(matched[2]!.minValue).toBe(33); // floor(42 * 0.8)
    expect(matched[3]!.rawValue).toBe(35);
    expect(matched[3]!.isRange).toBe(true);
    expect(matched[3]!.minValue).toBe(28);
    expect(matched[4]!.minValue).toBe(24); // floor(30 * 0.8)

    // Unmatched obscure line is safely excluded from enabled filters
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]!.enabled).toBe(false);
    expect(unmatched[0]!.statId).toBeUndefined();

    // Chinese (Simplified & Traditional) normalization parity
    const poe1RingZh: Item = {
      ...poe1RingEn,
      implicits: ['混沌抗性 +23%'],
      explicits: ['最大生命 +78', '火焰抗性 +42%', '最大能量護盾 +50'],
    };
    const zhAffixes = extractItemTradeAffixes(poe1RingZh, 'poe1', '100');
    expect(zhAffixes.filter((a) => a.matched).map((a) => [a.statId, a.minValue])).toEqual([
      ['pseudo.pseudo_total_chaos_resistance', 23],
      ['pseudo.pseudo_total_life', 78],
      ['pseudo.pseudo_total_fire_resistance', 42],
      ['pseudo.pseudo_total_energy_shield', 50],
    ]);
  });

  it('computes 100%, 80%, and no-min presets accurately', () => {
    expect(computePresetMinValue(85, '100')).toBe(85);
    expect(computePresetMinValue(85, '80')).toBe(68);
    expect(computePresetMinValue(85, 'none')).toBeUndefined();
    expect(computePresetMinValue(1, '80')).toBe(1);
  });

  it('merges duplicate pseudo stat IDs across implicit/explicit/crafted and builds valid Tencent CN & Global PoE 1 queries', () => {
    const belt: Item = {
      id: 'b1',
      name: 'Goliath Tether',
      baseName: 'Leather Belt',
      rarity: 'RARE',
      slotType: 'Belt',
      quality: 0,
      implicits: ['+40 to maximum Life'],
      explicits: ['+90 to maximum Life', '+35% to Cold Resistance'],
    };

    const affixes = extractItemTradeAffixes(belt, 'poe1', '80');
    const cnQuery = buildRareItemTradeQuery({
      item: belt,
      game: 'poe1',
      realm: 'tencent',
      league: 'Standard',
      affixes,
      restrictBaseType: true,
    });

    expect(cnQuery.tradeUrl).toContain('https://poe.game.qq.com/trade/search/%E6%B0%B8%E4%B9%85?q=');
    expect(cnQuery.payload.query.status.option).toBe('securable');
    expect(cnQuery.payload.query.type).toBe('皮革腰带');
    expect(cnQuery.payload.query.stats).toHaveLength(1);
    const filters = cnQuery.payload.query.stats![0]!.filters;
    // Implicit floor(40*0.8)=32 + Explicit floor(90*0.8)=72 -> single merged pseudo_total_life min 104
    expect(filters).toEqual([
      { id: 'pseudo.pseudo_total_life', value: { min: 104 } },
      { id: 'pseudo.pseudo_total_cold_resistance', value: { min: 28 } },
    ]);

    // Global realm + unrestricted base falls back to category filter (`accessory.belt`)
    const intlAnyBase = buildRareItemTradeQuery({
      item: belt,
      game: 'poe1',
      realm: 'intl',
      affixes: extractItemTradeAffixes(belt, 'poe1', 'none'),
      restrictBaseType: false,
    });
    expect(intlAnyBase.tradeUrl).toContain('https://www.pathofexile.com/trade/search?q=');
    expect(intlAnyBase.payload.query.status.option).toBe('any');
    expect(intlAnyBase.payload.query.type).toBeUndefined();
    expect(intlAnyBase.payload.query.filters?.type_filters.filters.category.option).toBe('accessory.belt');
    // Preset 'none' omits `value.min`
    expect(intlAnyBase.payload.query.stats![0]!.filters).toEqual([
      { id: 'pseudo.pseudo_total_life' },
      { id: 'pseudo.pseudo_total_cold_resistance' },
    ]);
  });

  it('supports PoE 2 rare items (Spirit, +Spell Skill Levels, Gain Extra Ele) with Tencent CN Trade2 securable contract', () => {
    const poe2Wand: Item = {
      id: 'w2',
      name: 'Tempest Branch',
      baseName: 'Siphoning Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      implicits: [],
      explicits: [
        '+4 to Level of all Lightning Spell Skills',
        '75% increased Spell Damage',
        '22% increased Cast Speed',
        'Gain 18% of Damage as Extra Lightning Damage',
        '+45 to Spirit',
        'Unrecognized PoE 2 Experimental Mod',
      ],
    };

    const affixes = extractItemTradeAffixes(poe2Wand, 'poe2', '80');
    const matched = affixes.filter((a) => a.matched);
    expect(matched.map((m) => m.statId)).toEqual([
      'explicit.stat_1545858329',
      'explicit.stat_2974417149',
      'explicit.stat_2891184298',
      'explicit.stat_3278136794',
      'explicit.stat_3981240776',
    ]);

    const cnTrade2 = buildRareItemTradeQuery({
      item: poe2Wand,
      game: 'poe2',
      realm: 'tencent',
      affixes,
      restrictBaseType: true,
    });
    expect(cnTrade2.tradeUrl.startsWith('https://poe.game.qq.com/trade2/search/poe2?q=')).toBe(true);
    expect(cnTrade2.payload.query.status.option).toBe('securable');
    expect(cnTrade2.payload.query.type).toBeTruthy();
    expect(cnTrade2.activeFilterCount).toBe(5);
    // Every emitted stat ID must belong to the verified PoE 2 catalog
    const verifiedPoe2 = new Set(listVerifiedTradeAffixStatIds('poe2'));
    for (const f of cnTrade2.payload.query.stats![0]!.filters) {
      expect(verifiedPoe2.has(f.id)).toBe(true);
    }
  });

  it('uses local weapon attack speed stat ID on weapons and global attack speed on gloves', () => {
    const weapon: Item = {
      id: 'w1',
      name: 'Doom Edge',
      baseName: 'Gemini Claw',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      implicits: [],
      explicits: ['25% increased Attack Speed', '140% increased Physical Damage'],
    };
    const gloves: Item = {
      id: 'g1',
      name: 'Viper Grip',
      baseName: 'Warlock Gloves',
      rarity: 'RARE',
      slotType: 'Gloves',
      quality: 20,
      implicits: [],
      explicits: ['16% increased Attack Speed', '+14% chance to Suppress Spell Damage'],
    };

    const wAffixes = extractItemTradeAffixes(weapon, 'poe1', '80');
    const gAffixes = extractItemTradeAffixes(gloves, 'poe1', '80');
    expect(wAffixes[0]!.statId).toBe('explicit.stat_210067635'); // local weapon IAS
    expect(gAffixes[0]!.statId).toBe('explicit.stat_681332047'); // global IAS
    expect(gAffixes[1]!.statId).toBe('explicit.stat_3680664274'); // PoE 1 Spell Suppression
  });
});
