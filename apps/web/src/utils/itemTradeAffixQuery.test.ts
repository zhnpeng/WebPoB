import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Item } from '@webpob/core';
import { registerBaseItems, type CompactBaseItemsPayload } from '@webpob/data';
import { buildItemTradeSearchUrl } from './itemDisplayName';
import {
  buildRareItemTradeQuery,
  computePresetMinValue,
  extractItemTradeAffixes,
  formatTradeCategoryLabel,
  inferItemTradeCategory,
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
  const categoryItem = (baseName: string, overrides: Partial<Item> = {}): Item => ({
    id: 'synthetic', name: 'Synthetic', baseName, rarity: 'RARE', slotType: 'Any',
    quality: 0, implicits: [], explicits: [], ...overrides,
  });

  it.each([
    ['Basket Trap', 'weapon.trap'], ['篮式陷阱', 'weapon.trap'], ['籃式陷阱', 'weapon.trap'],
    ['Kopis', 'weapon.onesword'], ['Claymore', 'weapon.twosword'],
    ['Synthetic One Hand Axe', 'weapon.oneaxe'], ['Synthetic Two Handed Axe', 'weapon.twoaxe'],
    ['Glass Shank', 'weapon.dagger'], ['Synthetic Claw', 'weapon.claw'],
    ['Synthetic Talisman', 'weapon.talisman'], ['未知魔符', 'weapon.talisman'],
  ])('refines %s to %s with or without a weapon slot', (baseName, expected) => {
    for (const slotType of ['Any', 'Weapon 1', 'Weapon 2'] as const) {
      expect(inferItemTradeCategory(categoryItem(baseName, { slotType }), 'poe2')).toBe(expected);
    }
  });

  it.each([
    ['Greater Life Flask', 'flask.life'], ['Greater Mana Flask', 'flask.mana'],
    ['大型生命药剂', 'flask.life'], ['大型生命藥劑', 'flask.life'],
    ['大型魔力药剂', 'flask.mana'], ['大型魔力藥劑', 'flask.mana'],
    ['Quicksilver Flask', 'flask'], ['Hybrid Flask', 'flask'], ['Unknown', 'flask'],
  ])('refines flask %s to %s for both games', (baseName, expected) => {
    for (const game of ['poe1', 'poe2'] as const) {
      expect(inferItemTradeCategory(categoryItem(baseName, { slotType: 'Flask 1' }), game)).toBe(expected);
      if (baseName !== 'Unknown') expect(inferItemTradeCategory(categoryItem(baseName), game)).toBe(expected);
    }
  });

  it.each([
    ['Trapper Hood', 'armour.helmet'], ['Trapsetter Gloves', 'armour.gloves'], ['Strapped Boots', 'armour.boots'],
  ])('does not mistake armour base %s for a Trap weapon', (baseName, expected) => {
    const item = categoryItem(baseName, { explicits: ['25% increased Attack Speed'] });
    expect(inferItemTradeCategory(item, 'poe2')).toBe(expected);
    // Local weapon affix IDs must not leak into armour queries either.
    expect(extractItemTradeAffixes(item, 'poe2')[0]?.statId).toBe('explicit.stat_681332047');
  });

  it.each([
    ['en', 'Trap', 'Talisman'], ['zh-CN', '陷阱', '魔符'], ['zh-TW', '陷阱', '魔符'],
  ] as const)('labels Trap and Talisman categories in %s', (locale, trap, talisman) => {
    expect(formatTradeCategoryLabel('weapon.trap', locale)).toBe(trap);
    expect(formatTradeCategoryLabel('weapon.talisman', locale)).toBe(talisman);
  });

  it('maps Trap suffixes with upstream trade hashes and preserves category overrides', () => {
    const item = categoryItem('Basket Trap', { explicits: [
      '+5 to Level of all Trap Skills', '35% increased Cooldown Recovery Rate for throwing Traps',
      '+2 to Trap Limit', '50% increased Spell Damage', '25% increased Attack Speed',
    ] });
    const affixes = extractItemTradeAffixes(item, 'poe2', '100');
    expect(affixes.map((affix) => [affix.statId, affix.minValue])).toEqual([
      ['explicit.stat_239953100', 5], ['explicit.stat_3417757416', 35],
      ['explicit.stat_1010044143', 2], ['explicit.stat_2974417149', 50],
      ['explicit.stat_210067635', 25],
    ]);
    // Rare searches honor affixes actually present on the item, including Spell Damage;
    // weighted recommendations separately exclude caster-only probes on martial weapons.
    for (const categoryOverride of [undefined, 'weapon']) {
      const query = buildRareItemTradeQuery({ item, game: 'poe2', realm: 'intl', affixes,
        restrictBaseType: false, categoryOverride });
      expect(query.payload.query.filters?.type_filters.filters.category.option).toBe(categoryOverride ?? 'weapon.trap');
      expect(query.payload.query.stats?.[0]?.filters).toEqual(affixes.map((affix) => ({
        id: affix.statId, value: { min: affix.minValue },
      })));
    }
    expect(extractItemTradeAffixes(item, 'poe1').slice(0, 3).every((affix) => !affix.matched)).toBe(true);
  });

  it.each([
    ['陷阱冷却回复速度提高 35%', '陷阱上限 +2'],
    ['陷阱冷卻回復速度提高 35%', '陷阱上限 +2'],
  ])('normalizes localized Trap suffixes: %s', (cooldown, limit) => {
    const affixes = extractItemTradeAffixes(categoryItem('Basket Trap', { explicits: [cooldown, limit] }), 'poe2', '100');
    expect(affixes.map((affix) => [affix.statId, affix.minValue])).toEqual([
      ['explicit.stat_3417757416', 35], ['explicit.stat_1010044143', 2],
    ]);
  });

  it.each([
    ['Unknown Trap', 'Weapon 1', 'weapon.trap'], ['Unknown Talisman', 'Any', 'weapon.talisman'],
    ['Unknown Life Flask', 'Flask 1', 'flask.life'], ['Unknown Mana Flask', 'Flask 2', 'flask.mana'],
    ['Unknown Dagger', 'Weapon 2', 'weapon.dagger'],
  ] as const)('aligns Tencent fallback links for %s with refined categories', (baseName, slotType, category) => {
    const url = buildItemTradeSearchUrl(categoryItem(baseName, { slotType }), 'poe2', { realm: 'tencent' });
    const payload = JSON.parse(new URL(url).searchParams.get('q')!);
    expect(payload.query.filters.type_filters.filters.category.option).toBe(category);
  });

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
    expect(wAffixes[1]!.statId).toBe('explicit.stat_1509134228'); // local weapon % phys
    expect(gAffixes[0]!.statId).toBe('explicit.stat_681332047'); // global IAS
    expect(gAffixes[1]!.statId).toBe('explicit.stat_3680664274'); // PoE 1 Spell Suppression
  });

  it('distinguishes local vs global Critical Chance, Armour, Evasion, ES, Physical %, and Accuracy across PoE 1 & PoE 2', () => {
    // PoE 1 Weapon: local crit, local phys%, local accuracy, vs explicit Global crit
    const poe1Axe: Item = {
      id: 'axe1',
      name: 'Brimstone Cleaver',
      baseName: 'Karui Chopper',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      implicits: [],
      explicits: [
        '30% increased Critical Strike Chance',
        '25% increased Global Critical Strike Chance',
        '150% increased Physical Damage',
        '+320 to Accuracy Rating',
      ],
    };
    const axeAffixes = extractItemTradeAffixes(poe1Axe, 'poe1', '80');
    expect(axeAffixes.map((a) => a.statId)).toEqual([
      'explicit.stat_2375316951', // local weapon crit
      'explicit.stat_587431675', // explicit Global crit
      'explicit.stat_1509134228', // local weapon % phys
      'explicit.stat_691932474', // local weapon accuracy
    ]);

    // PoE 1 Ring / Jewel: global crit, global armour/evasion, global phys%, global accuracy
    const poe1Ring: Item = {
      id: 'ring-global',
      name: 'Gale Band',
      baseName: 'Diamond Ring',
      rarity: 'RARE',
      slotType: 'Ring 1',
      quality: 0,
      implicits: [],
      explicits: [
        '30% increased Critical Strike Chance',
        '+400 to Armour',
        '18% increased Armour',
        '+350 to Evasion Rating',
        '15% increased Evasion Rating',
        '+45 to maximum Energy Shield',
        '16% increased Physical Damage',
        '14% increased Global Physical Damage',
        '+250 to Accuracy Rating',
      ],
    };
    const ringAffixes = extractItemTradeAffixes(poe1Ring, 'poe1', '80');
    expect(ringAffixes.map((a) => a.statId)).toEqual([
      'explicit.stat_587431675', // global crit
      'explicit.stat_809229260', // global flat armour
      'explicit.stat_2866361420', // global % armour
      'explicit.stat_2144192055', // global flat evasion
      'explicit.stat_2106365538', // global % evasion
      'pseudo.pseudo_total_energy_shield', // global flat ES
      'explicit.stat_1509134228', // plain increased Physical Damage
      'explicit.stat_1310194496', // explicit Global Physical Damage
      'explicit.stat_803737631', // global accuracy
    ]);

    // PoE 1 Rare Crimson Jewel: plain increased Physical Damage MUST map to explicit.stat_1509134228 (not Global Physical Damage)
    const poe1Jewel: Item = {
      id: 'jewel-phys',
      name: 'Bramble Tear',
      baseName: 'Crimson Jewel',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [
        '16% increased Physical Damage',
        '12% increased Global Physical Damage',
        '10% increased Critical Strike Chance',
      ],
    };
    expect(extractItemTradeAffixes(poe1Jewel, 'poe1', '100', 'Jewel').map((a) => a.statId)).toEqual([
      'explicit.stat_1509134228',
      'explicit.stat_1310194496',
      'explicit.stat_587431675',
    ]);

    // PoE 1 & PoE 2 Body Armour / Shield: local flat & % armour, evasion, ES
    for (const game of ['poe1', 'poe2'] as const) {
      const chest: Item = {
        id: `chest-${game}`,
        name: 'Titan Shell',
        baseName: game === 'poe1' ? 'Royal Plate' : 'Vile Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 20,
        implicits: [],
        explicits: [
          '+400 to Armour',
          '100% increased Armour',
          '+350 to Evasion Rating',
          '90% increased Evasion Rating',
          '+85 to maximum Energy Shield',
          '110% increased Energy Shield',
        ],
      };
      const chestAffixes = extractItemTradeAffixes(chest, game, '80');
      expect(chestAffixes.map((a) => a.statId), game).toEqual([
        'explicit.stat_3484657501', // local flat armour
        'explicit.stat_1062208444', // local % armour
        'explicit.stat_53045048', // local flat evasion
        'explicit.stat_124859000', // local % evasion
        'explicit.stat_4052037485', // local flat ES
        'explicit.stat_4015621042', // local % ES
      ]);

      // Shield in Weapon 2 is local defensive armour; Quiver in Weapon 2 is global!
      const shield: Item = {
        id: `shield-${game}`,
        name: 'Aegis Ward',
        baseName: 'Titanium Spirit Shield',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 20,
        implicits: [],
        explicits: ['+200 to Armour', '+90 to maximum Energy Shield'],
      };
      expect(extractItemTradeAffixes(shield, game, '80').map((a) => a.statId), `${game} shield`).toEqual([
        'explicit.stat_3484657501',
        'explicit.stat_4052037485',
      ]);

      const quiver: Item = {
        id: `quiver-${game}`,
        name: 'Fletched Arrow',
        baseName: 'Broadhead Quiver',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        implicits: [],
        explicits: ['+180 to Evasion Rating', '+250 to Accuracy Rating'],
      };
      expect(extractItemTradeAffixes(quiver, game, '80').map((a) => a.statId), `${game} quiver`).toEqual([
        'explicit.stat_2144192055', // global evasion
        'explicit.stat_803737631', // global accuracy
      ]);
    }
  });

  it('preserves fractional affix precision without exceeding source rolls in presets and payload', () => {
    expect(computePresetMinValue(0.4, '100')).toBe(0.4);
    expect(computePresetMinValue(0.4, '80')).toBe(0.32);
    expect(computePresetMinValue(1.5, '80')).toBe(1.2);
    expect(computePresetMinValue(0.4, '80')!).toBeLessThanOrEqual(0.4);

    const ring: Item = {
      id: 'frac-ring',
      name: 'Vital Loop',
      baseName: 'Amethyst Ring',
      rarity: 'RARE',
      slotType: 'Ring 1',
      quality: 0,
      implicits: [],
      explicits: ['Regenerate 0.4% of Life per second'],
    };
    const affixes = extractItemTradeAffixes(ring, 'poe1', '80');
    expect(affixes[0]!.rawValue).toBe(0.4);
    expect(affixes[0]!.minValue).toBe(0.32);

    const presetQuery = buildRareItemTradeQuery({
      item: ring,
      game: 'poe1',
      realm: 'intl',
      affixes,
      restrictBaseType: true,
    });
    expect(presetQuery.payload.query.stats![0]!.filters).toEqual([
      { id: 'explicit.stat_836936635', value: { min: 0.32 } },
    ]);

    // Manual decimal edit (e.g. 0.35) is preserved verbatim in payload without flooring to 0
    const manualQuery = buildRareItemTradeQuery({
      item: ring,
      game: 'poe1',
      realm: 'intl',
      affixes: [{ ...affixes[0]!, minValue: 0.35 }],
      restrictBaseType: true,
    });
    expect(manualQuery.payload.query.stats![0]!.filters).toEqual([
      { id: 'explicit.stat_836936635', value: { min: 0.35 } },
    ]);
  });

  it('resolves jewel categories for PoE 2 Ruby/Sapphire/Emerald/Diamond and PoE 1 Abyss/Cluster jewels without false positives', () => {
    for (const baseName of ['Ruby', 'Sapphire', 'Emerald', 'Diamond', 'Time-Lost Ruby', '红玉', '宝钻']) {
      const jewel: Item = {
        id: `p2j-${baseName}`,
        name: 'Prismatic Heart',
        baseName,
        rarity: 'RARE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['+12% to Fire Resistance'],
      };
      expect(inferItemTradeCategory(jewel, 'poe2'), baseName).toBe('jewel');
      const q = buildRareItemTradeQuery({
        item: jewel,
        game: 'poe2',
        realm: 'tencent',
        affixes: extractItemTradeAffixes(jewel, 'poe2', '80', 'Jewel'),
        restrictBaseType: false,
        slotOverride: 'Jewel',
      });
      expect(q.resolvedCategory).toBe('jewel');
      expect(q.payload.query.filters?.type_filters.filters.category.option).toBe('jewel');
    }

    for (const baseName of ['Murderous Eye Jewel', 'Large Cluster Jewel', 'Cobalt Jewel']) {
      const jewel: Item = {
        id: `p1j-${baseName}`,
        name: 'Hypnotic Shard',
        baseName,
        rarity: 'RARE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['+30 to maximum Life'],
      };
      expect(inferItemTradeCategory(jewel, 'poe1'), baseName).toBe('jewel');
    }

    // Lookalike non-jewel bases must NOT resolve to 'jewel'
    const rubyRing: Item = {
      id: 'rr',
      name: 'Flame Loop',
      baseName: 'Ruby Ring',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    expect(inferItemTradeCategory(rubyRing, 'poe2')).toBe('accessory.ring');

    const jewelledGloves: Item = {
      id: 'jg',
      name: 'Gilded Grip',
      baseName: 'Jewelled Gloves',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    expect(inferItemTradeCategory(jewelledGloves, 'poe2')).toBe('armour.gloves');
  });

  it('localizes all Trade category labels in EN, zh-CN, and zh-TW without exposing raw API keys', () => {
    const categories = [
      'weapon',
      'weapon.bow',
      'weapon.wand',
      'armour.chest',
      'armour.helmet',
      'armour.gloves',
      'armour.boots',
      'armour.shield',
      'armour.buckler',
      'armour.focus',
      'armour.quiver',
      'accessory.amulet',
      'accessory.ring',
      'accessory.belt',
      'jewel',
      'flask',
    ];
    for (const cat of categories) {
      const zhCn = formatTradeCategoryLabel(cat, 'zh-CN')!;
      const zhTw = formatTradeCategoryLabel(cat, 'zh-TW')!;
      const en = formatTradeCategoryLabel(cat, 'en')!;
      expect(zhCn, `${cat} zh-CN`).toMatch(/[\u3400-\u9fff]/);
      expect(zhCn, `${cat} zh-CN no raw key`).not.toContain('.');
      expect(zhTw, `${cat} zh-TW`).toMatch(/[\u3400-\u9fff]/);
      expect(zhTw, `${cat} zh-TW no raw key`).not.toContain('.');
      expect(en, `${cat} en no raw key`).not.toContain('.');
    }
    // Unknown category falls back gracefully without leaking dot-key
    expect(formatTradeCategoryLabel('future.exotic_slot', 'zh-CN')).toBe('同部位装备');
    expect(formatTradeCategoryLabel('future.exotic_slot', 'zh-TW')).toBe('同部位裝備');
    expect(formatTradeCategoryLabel('future.exotic_slot', 'en')).toBe('Same Slot');
  });
});
