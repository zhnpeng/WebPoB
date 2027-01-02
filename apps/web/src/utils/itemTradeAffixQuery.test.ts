import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Item } from '@webpob/core';
import { createSamplePoe2Build, getTreeForGame, registerTreeData, registerBaseItems, type CompactBaseItemsPayload } from '@webpob/data';
import { buildToPobXml, xmlToBuild, parseItemText } from '@webpob/codec';
import { matchPoe2AllocatesNotable, matchPoe2TradeSiteStat, POE2_ALLOCATES_OPTIONS, POE2_TRADE_STAT_TEMPLATES } from './poe2/poe2TradeSiteStats';
import { RareItemTradeModal } from '../components/RareItemTradeModal';
import { useWebPobStore } from '../store/useWebPobStore';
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

vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: vi.fn() }));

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
    ['Anemic Flask', 'flask.mana'], ['贫血药剂', 'flask.mana'], ['貧血藥劑', 'flask.mana'],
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
      expect(query.payload.query.filters?.type_filters?.filters.category.option).toBe(categoryOverride ?? 'weapon.trap');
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
    ['en', '+35% to Cold Resistance (implicit)', '35% increased Global Critical Strike Chance'],
    ['zh-CN', '+35% 冰霜抗性（基底）', '全域暴击率提高 35%（增幅）'],
    ['zh-TW', '+35% 冰冷抗性（固有）', '增加35%全域暴擊率'],
  ] as const)('builds equivalent PoE 1 affix filters from %s item mods in both realms', (_, resistance, crit) => {
    const item = categoryItem('Diamond Ring', { explicits: [resistance, crit] });
    const affixes = extractItemTradeAffixes(item, 'poe1', '100');
    expect(affixes.map(({ canonicalEn, origin }) => [canonicalEn, origin])).toEqual([
      ['+35% to Cold Resistance', 'implicit'], ['35% increased Global Critical Strike Chance', 'explicit'],
    ]);
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game: 'poe1', realm, affixes, restrictBaseType: true });
      expect(payload.query.stats?.[0]?.filters).toEqual([
        { id: 'pseudo.pseudo_total_cold_resistance', value: { min: 35 } },
        { id: 'explicit.stat_587431675', value: { min: 35 } },
      ]);
    }
  });

  it.each([
    ['en', '+2% to maximum Fire Resistance', '8% of Physical Damage from Hits taken as Fire Damage',
      '+14% chance to Suppress Spell Damage', '12% increased Mana Reservation Efficiency of Skills'],
    ['zh-CN', '最大火焰抗性提高 2%', '受到的物理伤害有 8% 转化为火焰伤害',
      '法术伤害压制几率 +14%', '魔力保留效能提高 12%'],
    ['zh-TW', '最大火焰抗性+2%', '受到的物理傷害有 8% 轉化為火焰傷害',
      '+14% 機率壓抑法術傷害', '增加12%魔力保留效用'],
  ] as const)('extracts common PoE 1 %s implicit and explicit item modifiers', (_, maxRes, takenAs, suppression, reservation) => {
    const item = categoryItem('Hubris Circlet', { implicits: [maxRes, takenAs, suppression], explicits: [reservation] });
    const affixes = extractItemTradeAffixes(item, 'poe1', '100');
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game: 'poe1', realm, affixes, restrictBaseType: true });
      expect(payload.query.stats?.[0]?.filters).toEqual([
        { id: 'implicit.stat_4095671657', value: { min: 2 } },
        { id: 'implicit.stat_3342989455', value: { min: 8 } },
        { id: 'implicit.stat_3680664274', value: { min: 14 } },
        { id: 'explicit.stat_4237190083', value: { min: 12 } },
      ]);
    }
  });

  it.each([
    ['en', '+2 to Level of all Melee Skills (desecrated)', '35% increased Critical Strike Chance (fractured)',
      '15% increased Reload Speed', '18% increased Projectile Speed', '+12% to Critical Damage Bonus'],
    ['zh-CN', '所有近战技能等级 +2（渎灵）', '击中暴击率提高 35%（破溃）',
      '装填速度提高 15%', '投射物速度提高 18%', '+12% 暴击伤害加成'],
    ['zh-TW', '全部近戰技能的等級+2（瀆靈）', '增加35%暴擊率（破潰）',
      '增加15%裝填速度', '增加18%投射物速度', '+12%的暴擊傷害加成'],
  ] as const)('builds equivalent PoE 2 affix filters from %s item mods in both realms', (_, ...explicits) => {
    const item = categoryItem('Siege Crossbow', { explicits });
    const affixes = extractItemTradeAffixes(item, 'poe2', '100');
    expect(affixes.slice(0, 2)).toMatchObject([
      { origin: 'desecrated', canonicalEn: '+2 to Level of all Melee Skills' },
      { origin: 'fractured', canonicalEn: '35% increased Critical Hit Chance' },
    ]);
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game: 'poe2', realm, affixes, restrictBaseType: true });
      expect(payload.query.stats?.[0]?.filters).toEqual([
        { id: 'desecrated.stat_9187492', value: { min: 2 } },
        { id: 'fractured.stat_2375316951', value: { min: 35 } },
        { id: 'explicit.stat_710476746', value: { min: 15 } },
        { id: 'explicit.stat_3759663284', value: { min: 18 } },
        { id: 'explicit.stat_2694482655', value: { min: 12 } },
      ]);
    }
  });

  it('keeps PoE 2 attack and spell critical chance distinct from local weapon critical chance', () => {
    const item = categoryItem('Iron Spear', {
      explicits: ['该武器的暴击率提高 35%', '攻擊暴擊率提高 25%', '法術暴擊率提高 15%'],
    });
    expect(extractItemTradeAffixes(item, 'poe2').map(({ statId }) => statId)).toEqual([
      'explicit.stat_2375316951', 'explicit.stat_2194114101', 'explicit.stat_737908626',
    ]);
  });

  it('recovers localized PoE 2 origins and uses only confirmed origin-specific IDs', () => {
    const item = categoryItem('Siege Crossbow', {
      explicits: ['+2 to Level of all Melee Skills', '15% increased Reload Speed', '19% increased Reload Speed'],
      rawText: '全部近戰技能的等級+2（瀆靈）\n增加15%裝填速度（瀆靈）\n增加19%裝填速度（破潰）',
    });
    const affixes = extractItemTradeAffixes(item, 'poe2');
    expect(affixes).toMatchObject([
      { origin: 'desecrated', statId: 'desecrated.stat_9187492', matched: true },
      { origin: 'desecrated', statId: 'desecrated.stat_710476746', matched: true },
      { origin: 'fractured', matched: false, enabled: false },
    ]);
    expect(affixes[2]?.statId).toBeUndefined();
    expect(listVerifiedTradeAffixStatIds('poe2')).toEqual(expect.arrayContaining([
      'desecrated.stat_9187492', 'desecrated.stat_710476746', 'fractured.stat_2375316951',
    ]));
    expect(listVerifiedTradeAffixStatIds('poe2')).not.toContain('fractured.stat_710476746');
  });

  it('matches local shield block, global block, Deflection, and Runic Ward in PoE 2', () => {
    const shield = categoryItem('Royal Tower Shield', { explicits: ['格挡几率提高 15%'] });
    const jewel = categoryItem('Ruby', { explicits: ['增加5%格擋率'] });
    const armour = categoryItem('Vile Robe', {
      implicits: ['+48最大符文保護（固定）'],
      explicits: ['偏转值提高 20%（渎灵）', '符文结界提高 34%', '符文结界提高 4%（镶嵌物）', '符文結界提高 7%（鑲嵌物）'],
    });
    expect(extractItemTradeAffixes(shield, 'poe2')[0]?.statId).toBe('explicit.stat_2481353198');
    expect(extractItemTradeAffixes(jewel, 'poe2')[0]?.statId).toBe('explicit.stat_4147897060');
    expect(extractItemTradeAffixes(armour, 'poe2').map(({ statId }) => statId)).toEqual([
      'implicit.stat_3336230913', 'desecrated.stat_3040571529', 'explicit.stat_830161081',
    ]);
  });

  it.each([
    ['Glacial Fortress', 'armour.towershield', '15% increased Block Chance', 'explicit.stat_2481353198'],
    ['Chiseled Targe', 'armour.targe', '15% increased Armour and Evasion', 'explicit.stat_2451402625'],
    ['Blacksteel Crest Shield', 'armour.crestshield', '15% increased Block Chance', 'explicit.stat_2481353198'],
    ['Leather Buckler', 'armour.buckler', '15% increased Block Chance', 'explicit.stat_2481353198'],
    ['Crystal Focus', 'armour.focus', '15% increased Spell Damage', 'explicit.stat_2974417149'],
    ['Crescent Quarterstaff', 'weapon.warstaff', '15% increased Attack Speed', 'explicit.stat_210067635'],
  ])('keeps verified Trade2 implicit and explicit IDs and skips runes on %s', (base, category, mod, statId) => {
    const weapon = category === 'weapon.warstaff';
    const item = categoryItem(base, {
      implicits: [weapon ? '+12% to Critical Damage Bonus' : '+12 to maximum Runic Ward'],
      explicits: [mod, '{rune}+20 to maximum Life'],
    });
    const implicitId = weapon ? 'implicit.stat_2694482655' : 'implicit.stat_3336230913';
    const affixes = extractItemTradeAffixes(item, 'poe2', '100');
    expect(affixes).toMatchObject([
      { origin: 'implicit', statId: implicitId, matched: true },
      { origin: 'explicit', statId, matched: true },
    ]);
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game: 'poe2', realm, affixes, restrictBaseType: false });
      expect(payload.query.filters?.type_filters?.filters.category.option).toBe(category);
      expect(payload.query.stats?.[0]?.filters).toEqual([
        { id: implicitId, value: { min: 12 } }, { id: statId, value: { min: 15 } },
      ]);
    }
  });

  it.each([
    [{ baseNameZh: '冰川要塞' }, 'armour.towershield'],
    [{ baseNameZhTw: '冰川堡壘' }, 'armour.towershield'],
    [{ baseNameZh: '庄严护卫' }, 'armour.targe'],
    [{ baseNameZhTw: '古老護衛盾' }, 'armour.targe'],
    [{ baseNameZhTw: '黃金聖炎' }, 'armour.shield'],
  ] as const)('resolves localized offhand metadata from %o before applying name hints', (names, category) => {
    for (const base of ['', '自訂名稱']) {
      const item = categoryItem(base, names);
      expect(inferItemTradeCategory(item, 'poe2')).toBe(category);
      expect(inferItemTradeCategory(item, 'poe2', 'Weapon 2 Swap')).toBe(category);
      expect(extractItemTradeAffixes({ ...item, explicits: ['15% increased Block Chance'] }, 'poe2')[0]?.statId)
        .toBe('explicit.stat_2481353198');
    }
  });

  it.each([
    ['Synthetic Tower Shield', '塔盾', '塔盾', 'armour.towershield'],
    ['Synthetic Targe', '圆盾', '圓盾', 'armour.targe'],
    ['Synthetic Crest Shield', '纹章盾', '紋章盾', 'armour.crestshield'],
    ['Synthetic Buckler', '轻盾', '輕盾', 'armour.buckler'],
    ['Synthetic Shield', '盾牌', '盾牌', 'armour.shield'],
  ])('uses localized fallback hints for %s while preserving PoE 1 shields', (en, cn, tw, category) => {
    for (const name of [en, '虚构' + cn, '虛構' + tw]) {
      const item = categoryItem(name);
      for (const slot of [undefined, 'Weapon 2'] as const) {
        expect(inferItemTradeCategory(item, 'poe2', slot)).toBe(category);
        expect(inferItemTradeCategory(item, 'poe1', slot)).toBe('armour.shield');
      }
    }
    expect(formatTradeCategoryLabel(category, 'en')).toBe(en.replace('Synthetic ', ''));
    expect(formatTradeCategoryLabel(category, 'zh-CN')).toBe(cn);
    expect(formatTradeCategoryLabel(category, 'zh-TW')).toBe(tw);
  });

  it.each([
    ['poe1', '瓦爾法衣', 'Vaal Regalia', '瓦尔法衣', 'Body Armour'],
    ['poe2', '符鍛短劍', 'Runeforged Shortsword', '符文短剑', 'Weapon 1'],
  ] as const)('uses the %s realm type when only the traditional base field identifies the base', (game, baseNameZhTw, en, cn, slotType) => {
    const item = categoryItem('自訂名稱', { baseNameZhTw, slotType });
    for (const [realm, type] of [['intl', en], ['tencent', cn]] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game, realm, affixes: [], restrictBaseType: true });
      expect(payload.query.type).toBe(type);
      expect(payload.query.filters?.type_filters).toBeUndefined();
    }
  });

  it.each([
    ['Montante (Bejewelled)', 'Montante', '蒙坦特剑'],
    ['Runeforged Shortsword (#1)', 'Runeforged Shortsword', '符文短剑'],
  ] as const)('strips the catalog suffix from %s in realm query types', (baseName, en, cn) => {
    const item = categoryItem(baseName);
    for (const [realm, type] of [['intl', en], ['tencent', cn]] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game: 'poe2', realm, affixes: [], restrictBaseType: true });
      expect(payload.query.type).toBe(type);
    }
  });

  it.each([
    ['poe1', '虛構法衣', 'Body Armour', 'armour.chest'],
    ['poe2', '虛構法器', 'Any', 'armour.focus'],
    ['poe2', '帝王塔盾', 'Any', 'armour.towershield'],
    ['poe2', '虛構長矛', 'Weapon 1', 'weapon.spear'],
    ['poe2', 'Custom Item', 'Helmet', 'armour.helmet'],
    ['poe1', 'New Item', 'Boots', 'armour.boots'],
  ] as const)('uses the %s category on both realms for unsupported base %s', (game, baseName, slotType, category) => {
    const item = categoryItem(baseName, { slotType });
    for (const realm of ['intl', 'tencent'] as const) {
      const { payload } = buildRareItemTradeQuery({ item, game, realm, affixes: [], restrictBaseType: true });
      expect(payload.query.type).toBeUndefined();
      expect(payload.query.filters?.type_filters?.filters.category.option).toBe(category);
    }
  });

  it('upgrades retired PoE 2 tiered spear base 專家獵手長矛 to 1.0 Hunting Spear on both realms', () => {
    const item = categoryItem('專家獵手長矛', { slotType: 'Weapon 1' });
    expect(buildRareItemTradeQuery({ item, game: 'poe2', realm: 'intl', affixes: [], restrictBaseType: true }).payload.query.type).toBe('Hunting Spear');
    expect(buildRareItemTradeQuery({ item, game: 'poe2', realm: 'tencent', affixes: [], restrictBaseType: true }).payload.query.type).toBe('狩猎长矛');
  });

  it('uses the official shared Tencent label when two focus bases have the same localized name', () => {
    const item = categoryItem('鹿角法器');
    const query = (realm: 'intl' | 'tencent') => buildRareItemTradeQuery({ item, game: 'poe2', realm, affixes: [], restrictBaseType: true }).payload.query;
    expect(query('tencent').type).toBe('鹿角法器');
    expect(query('intl').type).toBeUndefined();
    expect(query('intl').filters?.type_filters?.filters.category.option).toBe('armour.focus');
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
    expect(intlAnyBase.payload.query.filters?.type_filters?.filters.category.option).toBe('accessory.belt');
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
      expect(q.payload.query.filters?.type_filters?.filters.category.option).toBe('jewel');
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
      'weapon.warstaff',
      'armour.chest',
      'armour.helmet',
      'armour.gloves',
      'armour.boots',
      'armour.shield',
      'armour.towershield',
      'armour.targe',
      'armour.crestshield',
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
    expect(formatTradeCategoryLabel('charm', 'zh-CN')).toBe('咒符');
    expect(formatTradeCategoryLabel('charm', 'zh-TW')).toBe('護符');
    expect(formatTradeCategoryLabel('charm', 'en')).toBe('Charm');
    // Unknown category falls back gracefully without leaking dot-key
    expect(formatTradeCategoryLabel('future.exotic_slot', 'zh-CN')).toBe('同部位装备');
    expect(formatTradeCategoryLabel('future.exotic_slot', 'zh-TW')).toBe('同部位裝備');
    expect(formatTradeCategoryLabel('future.exotic_slot', 'en')).toBe('Same Slot');
  });
});

describe('PoE 2 v0.26.0 verified trade catalog and retained origins', () => {
  const duration = 'Notable Passive Skills in Radius also grant 12% increased Skill Effect Duration';
  const daggers = 'Small Passive Skills in Radius also grant 10% increased Damage with Daggers';
  const item = (explicits: string[], implicits: string[] = []): Item => ({
    id: 'trade-regression', name: 'Synthetic Jewel', baseName: 'Time-Lost Diamond',
    rarity: 'RARE', slotType: 'Any', quality: 0, implicits, explicits,
  });
  const filters = (source: Item, realm: 'intl' | 'tencent', game: 'poe1' | 'poe2' = 'poe2') =>
    buildRareItemTradeQuery({ item: source, game, realm,
      affixes: extractItemTradeAffixes(source, game), restrictBaseType: false,
    }).payload.query.stats?.[0]?.filters;

  it('retains all upstream anoint options and 213 Time-Lost templates', () => {
    expect(POE2_ALLOCATES_OPTIONS).toHaveLength(960);
    expect(new Set(POE2_ALLOCATES_OPTIONS.map(([name]) => name)).size).toBe(958);
    const radius = POE2_TRADE_STAT_TEMPLATES.filter(([text]) => /^(Small|Notable) Passive Skills in Radius also grant /.test(text));
    expect(radius).toHaveLength(213);
    for (const [template, origins] of POE2_TRADE_STAT_TEMPLATES) {
      const line = template.replace(/#/g, '10');
      for (const [origin, suffix] of Object.entries(origins)) {
        expect(matchPoe2TradeSiteStat(line, origin as Parameters<typeof matchPoe2TradeSiteStat>[1])?.statId, `${origin}: ${template}`)
          .toBe(`${origin}.${suffix}`);
      }
    }
  });

  it.each(['tagged', 'clipboard', 'plain implicit', 'plain explicit'])(
    'emits Greatsword as an option without a numeric value: %s', variant => {
      const source = variant === 'clipboard'
        ? parseItemText('Item Class: Amulets\nRarity: Rare\nSynthetic Pendant\nGold Amulet\n--------\nItem Level: 80\n--------\nAllocates Greatsword (enchant)\n--------\n+15 to Spirit', 'trade-regression', 'poe2')!
        : { ...item(variant === 'plain explicit' ? ['Allocates Greatsword'] : [],
          variant === 'tagged' ? ['{enchant}Allocates Greatsword'] : variant === 'plain implicit' ? ['Allocates Greatsword'] : []), baseName: 'Gold Amulet' };
      const row = extractItemTradeAffixes(source, 'poe2').find(row => row.canonicalEn === 'Allocates Greatsword')!;
      expect(row).toMatchObject({ matched: true, origin: 'enchant', statId: 'enchant.stat_2954116742|10048', isOptionOnly: true });
      expect(row.rawValue).toBeUndefined();
      expect(row.minValue).toBeUndefined();
      for (const realm of ['intl', 'tencent'] as const) {
        expect(filters(source, realm)).toContainEqual({ id: 'enchant.stat_2954116742|10048' });
        // Even a stale/manual minimum must never reach an option-only trade filter.
        expect(buildRareItemTradeQuery({ item: source, game: 'poe2', realm,
          affixes: [{ ...row, minValue: 10048 }], restrictBaseType: false,
        }).payload.query.stats![0]!.filters).toEqual([{ id: 'enchant.stat_2954116742|10048' }]);
      }
    });

  it('matches Spirit and the verified desecrated/crafted Time-Lost origins in both realms', () => {
    const source = item(['+15 to Spirit', `{desecrated}${daggers}`, `{crafted}${duration}`]);
    for (const row of extractItemTradeAffixes(source, 'poe2')) {
      expect(row.labelZh).toMatch(/[\u3400-\u9fff]/);
      expect(row.labelZh).not.toMatch(/[a-z]/i);
    }
    for (const realm of ['intl', 'tencent'] as const) {
      expect(filters(source, realm)).toEqual([
        { id: 'explicit.stat_3981240776', value: { min: 12 } },
        { id: 'desecrated.stat_1441232665', value: { min: 8 } },
        { id: 'crafted.stat_3113764475', value: { min: 9 } },
      ]);
    }
  });

  it('disambiguates identical text by origin and rejects an unverified crafted prefix', () => {
    const source = item([duration, `{desecrated}${duration}`, `{crafted}${duration}`, `{fractured}${duration}`, `{crafted}${daggers}`]);
    const rows = extractItemTradeAffixes(source, 'poe2');
    expect(rows.map(row => row.statId)).toEqual([
      'explicit.stat_3113764475', 'desecrated.stat_3113764475',
      'crafted.stat_3113764475', 'fractured.stat_3113764475', undefined,
    ]);
    expect(rows[4]).toMatchObject({ origin: 'crafted', matched: false, enabled: false });
    for (const realm of ['intl', 'tencent'] as const) {
      expect(filters(source, realm)).toEqual(['explicit', 'desecrated', 'crafted', 'fractured']
        .map(origin => ({ id: `${origin}.stat_3113764475`, value: { min: 9 } })));
    }
  });

  it.each([
    ['enchant', '附魔', '附魔', 'Allocates Greatsword', 'enchant.stat_2954116742|10048'],
    ['desecrated', '亵渎', '褻瀆', daggers, 'desecrated.stat_1441232665'],
    ['crafted', '工艺', '工藝', duration, 'crafted.stat_3113764475'],
    ['fractured', '分裂', '分裂', duration, 'fractured.stat_3113764475'],
  ])('retains %s brace, clipboard, CN/TW and XML origins', (origin, cn, tw, line, statId) => {
    for (const tagged of [`{${origin}}${line}`, `${line} (${origin})`, `${line}（${cn}）`, `${line}（${tw}）`]) {
      expect(extractItemTradeAffixes(item([tagged]), 'poe2')[0]).toMatchObject({ origin, statId });
      // Simulates an importer stripping annotations from the mod arrays.
      expect(extractItemTradeAffixes({ ...item([line]), rawText: tagged }, 'poe2')[0]).toMatchObject({ origin, statId });
    }
    const clipboard = `Item Class: Jewels\nRarity: Rare\nSynthetic Jewel\nTime-Lost Diamond\n--------\nItem Level: 80\n--------\n${line} (${origin})`;
    const parsed = parseItemText(clipboard, 'trade-regression', 'poe2')!;
    expect(parsed).toBeTruthy();
    expect(extractItemTradeAffixes(parsed, 'poe2')[0]).toMatchObject({ origin, statId });
    // Export preserves tags present in mod arrays; imported tags survive in rawText.
    // Re-exporting an imported item does not currently reattach stripped metadata.
    const pobItem = item([`{${origin}}${line}`]);
    const build = createSamplePoe2Build();
    build.items = { [pobItem.id]: pobItem };
    build.equipped = {};
    const restored = xmlToBuild(buildToPobXml(build));
    const restoredItem = Object.values(restored.items)[0]!;
    expect(extractItemTradeAffixes(restoredItem, 'poe2')[0]).toMatchObject({ origin, statId });
  });

  it('consumes repeated raw-text origins in order, including already tagged mod arrays', () => {
    const source = { ...item([duration, `{crafted}${duration}`, duration]),
      rawText: [`${duration} (desecrated)`, `${duration} (crafted)`, `${duration} (fractured)`].join('\n') };
    expect(extractItemTradeAffixes(source, 'poe2').map(row => row.origin)).toEqual(['desecrated', 'crafted', 'fractured']);
    expect(extractItemTradeAffixes({ ...item([duration, duration]), rawText: `${duration}\n${duration} (fractured)` }, 'poe2')
      .map(row => row.origin)).toEqual(['explicit', 'fractured']);
  });

  it('skips rune/scourge annotations even when they carry an enchant tag', () => {
    expect(extractItemTradeAffixes(item(['{enchant}{rune}Allocates Greatsword', '{scourge}Allocates Greatsword']), 'poe2')).toEqual([]);
  });

  it('matches localized notable names from a tree loaded after catalog initialization', () => {
    const previous = getTreeForGame('poe2');
    const node = Object.values(previous.nodes).find(node => node.kind === 'notable')!;
    const customTree = { ...previous, isOfficialFull: true, nodes: { ...previous.nodes,
      10048: { ...node, id: 10048, name: { en: 'Greatsword', zh: '合成巨剑', zhTw: '合成巨劍' } },
    } };
    try {
      registerTreeData(customTree);
      for (const line of ['Allocates 合成巨剑', '配置 合成巨剑', '配置 合成巨劍']) {
        expect(matchPoe2AllocatesNotable(line)?.statId).toBe('enchant.stat_2954116742|10048');
        expect(extractItemTradeAffixes(item([], [line]), 'poe2')[0]?.statId).toBe('enchant.stat_2954116742|10048');
      }
    } finally {
      registerTreeData(previous);
    }
  });

  it('uses only placeholder rolls, preserves literal numbers, and treats suffixes as options', () => {
    expect(matchPoe2TradeSiteStat('20% increased Damage over Time per 100 maximum Life', 'explicit'))
      .toMatchObject({ statId: 'explicit.stat_1855381243', rawValue: 20 });
    expect(matchPoe2TradeSiteStat('Grants Greater Aegis Affinity', 'explicit'))
      .toMatchObject({ statId: 'explicit.stat_2541588780|11', isOptionOnly: true });
    expect(matchPoe2TradeSiteStat('Grants Greater Aegis Affinity', 'explicit')?.rawValue).toBeUndefined();
    for (const roll of ['10-20', '10–20', '10 to 20', '(10-20)']) {
      expect(matchPoe2TradeSiteStat(daggers.replace('10%', `${roll}%`), 'explicit'))
        .toMatchObject({ rawValue: 15, isRange: true });
    }
  });

  it('keeps PoE 1 isolated from the PoE 2 catalog', () => {
    const source = item([duration, `{desecrated}${daggers}`, '20% increased Damage over Time per 100 maximum Life'], ['Allocates Greatsword']);
    expect(extractItemTradeAffixes(source, 'poe1').every(row => !row.matched)).toBe(true);
    for (const realm of ['intl', 'tencent'] as const) expect(filters(source, realm, 'poe1')).toBeUndefined();
  });

  it.each([
    ['en', 'Enchant', 'Desecrated', 'Fractured', 'Exact'],
    ['zh-CN', '附魔', '渎灵', '破溃', '精准匹配'],
    ['zh-TW', '附魔', '褻瀆', '分裂', '精準匹配'],
  ] as const)('renders origin badges and option pills without numeric option inputs in %s', (locale, enchant, desecrated, fractured, exact) => {
    const source = item([`{desecrated}${daggers}`, `{crafted}${duration}`, `{fractured}${duration}`], ['{enchant}Allocates Greatsword']);
    vi.mocked(useWebPobStore).mockReturnValue({ build: createSamplePoe2Build(), locale });
    const html = renderToStaticMarkup(createElement(RareItemTradeModal, {
      item: source, initialRealm: 'intl', onClose: () => {},
    }));
    for (const label of [enchant, desecrated, fractured, exact]) expect(html).toContain(label);
    expect(html.match(/type="number"/g)).toHaveLength(3);
    const optionRow = html.split('data-testid="rare-trade-matched-row"')[1]!.split('data-testid="rare-trade-matched-row"')[0]!;
    expect(optionRow).toContain(exact);
    expect(optionRow).not.toContain('type="number"');
  });

  it('keeps query.resolvedType bound to trade realm while displayType follows UI locale', () => {
    const regalia: Item = {
      id: 'reg',
      name: 'Storm Shroud',
      baseName: 'Vaal Regalia',
      baseNameZh: '瓦尔法衣',
      baseNameZhTw: '瓦爾法衣',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      implicits: [],
      explicits: ['+80 to maximum Life', '已汙染', '已複製', '未鑑定'],
    };
    const affixes = extractItemTradeAffixes(regalia, 'poe1');
    expect(affixes.every(a => !/已汙染|已複製|未鑑定/.test(a.rawLine))).toBe(true);

    const enOnTencent = buildRareItemTradeQuery({
      item: regalia, game: 'poe1', realm: 'tencent', locale: 'en', affixes, restrictBaseType: true,
    });
    expect(enOnTencent.resolvedType).toBe('瓦尔法衣');
    expect(enOnTencent.displayType).toBe('Vaal Regalia');

    const cnOnIntl = buildRareItemTradeQuery({
      item: regalia, game: 'poe1', realm: 'intl', locale: 'zh-CN', affixes, restrictBaseType: true,
    });
    expect(cnOnIntl.resolvedType).toBe('Vaal Regalia');
    expect(cnOnIntl.displayType).toBe('瓦尔法衣');

    const twOnIntl = buildRareItemTradeQuery({
      item: regalia, game: 'poe1', realm: 'intl', locale: 'zh-TW', affixes, restrictBaseType: true,
    });
    expect(twOnIntl.resolvedType).toBe('Vaal Regalia');
    expect(twOnIntl.displayType).toBe('瓦爾法衣');
  });

  it('preserves clipboard EN, zh-CN, and zh-TW desecrated/crafted origins across XML round-trip on both realms', () => {
    const cases: Array<[string, string]> = [
      ['en', `Rarity: RARE\nTest Diamond\nTime-Lost Diamond\n--------\n+15 to Spirit\n${daggers} (desecrated)\n${duration} (crafted)`],
      ['zh-CN', '稀缺度: 稀有\n测试宝钻\n失落的宝钻\n--------\n+15 精魂\n范围内小型天赋还会使匕首伤害提高 10%（亵渎）\n范围内核心天赋还会使技能效果持续时间延长 12%（工艺）'],
      ['zh-TW', '稀有度: 稀有\n測試寶鑽\n失落的寶鑽\n--------\n+15 精魂\n範圍內小型天賦還會使匕首傷害提高 10%（褻瀆）\n範圍內核心天賦還會使技能效果持續時間延長 12%（工藝）'],
    ];
    for (const [label, raw] of cases) {
      const parsed = parseItemText(raw, `tl_${label}`, 'poe2')!;
      const build = createSamplePoe2Build();
      build.items = { [parsed.id]: parsed };
      build.equipped = {};
      const exportedXml = buildToPobXml(build);
      expect(exportedXml, `${label} XML desecrated`).toContain(`{desecrated}${daggers}`);
      expect(exportedXml, `${label} XML crafted`).toContain(`{crafted}${duration}`);
      const roundTripped = Object.values(xmlToBuild(exportedXml).items)[0]!;
      const expected = [
        { id: 'explicit.stat_3981240776', value: { min: 12 } },
        { id: 'desecrated.stat_1441232665', value: { min: 8 } },
        { id: 'crafted.stat_3113764475', value: { min: 9 } },
      ];
      for (const candidate of [parsed, roundTripped]) {
        for (const realm of ['intl', 'tencent'] as const) {
          expect(filters(candidate, realm, 'poe2'), `${label}/${realm}`).toEqual(expected);
        }
      }
    }
  });

  it('aligns recovered trade origins with rolled ranges, catalysts, active variants, and disabled lines', () => {
    const ranged = parseItemText(
      `Rarity: RARE\nRange Jewel\nTime-Lost Diamond\nImplicits: 0\n{desecrated}{range:1}Small Passive Skills in Radius also grant (8-12)% increased Damage with Daggers`,
      'tl_range',
      'poe2',
    )!;
    expect(extractItemTradeAffixes(ranged, 'poe2', '100')[0]).toMatchObject({
      origin: 'desecrated',
      statId: 'desecrated.stat_1441232665',
      rawValue: 12,
      minValue: 12,
    });

    const catalyst = parseItemText(
      `Rarity: RARE\nCatalyst Jewel\nTime-Lost Diamond\nCatalyst: Attack\nCatalystQuality: 20\nImplicits: 0\n{tags:attack}{desecrated}Small Passive Skills in Radius also grant 10% increased Damage with Daggers`,
      'tl_cat',
      'poe2',
    )!;
    expect(extractItemTradeAffixes(catalyst, 'poe2', '100')[0]).toMatchObject({
      origin: 'desecrated',
      statId: 'desecrated.stat_1441232665',
      rawValue: 12,
      minValue: 12,
    });

    const variant = parseItemText(
      `Rarity: UNIQUE\nVariant Diamond\nTime-Lost Diamond\nVariant: Pre 1.0\nVariant: Current 1.0\nSelected Variant: 2\nImplicits: 0\n{variant:1}{crafted}${daggers}\n{variant:2}{desecrated}${daggers}`,
      'tl_var',
      'poe2',
    )!;
    expect(extractItemTradeAffixes(variant, 'poe2', '80')).toEqual([
      expect.objectContaining({ origin: 'desecrated', statId: 'desecrated.stat_1441232665', matched: true, minValue: 8 }),
    ]);

    const disabled = parseItemText(
      `Rarity: RARE\nDisabled Diamond\nTime-Lost Diamond\nImplicits: 0\n{disabled}{crafted}${daggers}\n{desecrated}${daggers}`,
      'tl_dis',
      'poe2',
    )!;
    expect(extractItemTradeAffixes(disabled, 'poe2', '80')).toEqual([
      expect.objectContaining({ origin: 'desecrated', statId: 'desecrated.stat_1441232665', matched: true, minValue: 8 }),
    ]);

    const dupVariant = parseItemText(
      `Rarity: UNIQUE\nDuplicate Diamond\nTime-Lost Diamond\nAllow Duplicate Variants: true\nVariant: A\nVariant: B\nSelected Variant: 2\nSelected Alt Variant: 2\nImplicits: 0\n{variant:2}{desecrated}${daggers}\n{fractured}${daggers}`,
      'tl_dup_var',
      'poe2',
    )!;
    const dupBuild = createSamplePoe2Build();
    dupBuild.items = { [dupVariant.id]: dupVariant };
    dupBuild.equipped = {};
    const dupXml = buildToPobXml(dupBuild);
    const dupRoundTripped = Object.values(xmlToBuild(dupXml).items)[0]!;
    for (const candidate of [dupVariant, dupRoundTripped]) {
      expect(extractItemTradeAffixes(candidate, 'poe2', '80').map(row => row.origin)).toEqual([
        'desecrated',
        'desecrated',
        'fractured',
      ]);
      for (const realm of ['intl', 'tencent'] as const) {
        expect(filters(candidate, realm, 'poe2')).toEqual([
          { id: 'desecrated.stat_1441232665', value: { min: 16 } },
          { id: 'fractured.stat_1441232665', value: { min: 8 } },
        ]);
      }
    }
  });

  it('does not treat modifiers starting with property keywords like Critical as item metadata', () => {
    const spear = parseItemText(
      'Rarity: RARE\nTest Spear\nIron Spear\nImplicits: 0\nCritical Strikes have Culling Strike (fractured)',
      'poe2_crit_frac',
      'poe2',
    )!;
    const headerless: Item = {
      ...item(['Critical Strikes have Culling Strike']),
      baseName: 'Iron Spear',
      rawText: 'Critical Strikes have Culling Strike (fractured)',
    };
    const build = createSamplePoe2Build();
    build.items = { [spear.id]: spear };
    build.equipped = {};
    const exportedXml = buildToPobXml(build);
    expect(exportedXml).toContain('{fractured}Critical Strikes have Culling Strike');
    const roundTripped = Object.values(xmlToBuild(exportedXml).items)[0]!;
    for (const candidate of [spear, headerless, roundTripped]) {
      expect(extractItemTradeAffixes(candidate, 'poe2', '80')).toEqual([
        expect.objectContaining({
          origin: 'fractured',
          statId: 'fractured.stat_2996445420',
          matched: true,
          rawValue: undefined,
          minValue: undefined,
        }),
      ]);
      for (const realm of ['intl', 'tencent'] as const) {
        expect(filters(candidate, realm, 'poe2')).toEqual([{ id: 'fractured.stat_2996445420' }]);
      }
    }
  });

  it('preserves PoE 1 fractured affix trade searches for both brace-tagged and clipboard items', () => {
    const braceRing: Item = {
      ...item(['{fractured}7% increased Attack Speed']),
      id: 'poe1_frac_brace',
      name: 'Fractured Loop',
      baseName: 'Iron Ring',
      slotType: 'Ring 1',
      rawText: 'Rarity: RARE\nFractured Loop\nIron Ring\nImplicits: 0\n{fractured}7% increased Attack Speed',
    };
    const clipRing = parseItemText(
      'Rarity: RARE\nFractured Loop\nIron Ring\n--------\n7% increased Attack Speed (fractured)',
      'poe1_frac',
      'poe1',
    )!;
    for (const ring of [braceRing, clipRing]) {
      const affixes = extractItemTradeAffixes(ring, 'poe1', '80', 'Ring 1');
      expect(affixes[0]).toMatchObject({
        matched: true,
        enabled: true,
        origin: 'fractured',
        statId: 'explicit.stat_681332047',
        minValue: 5,
      });
      for (const realm of ['intl', 'tencent'] as const) {
        expect(filters(ring, realm, 'poe1')).toEqual([{ id: 'explicit.stat_681332047', value: { min: 5 } }]);
      }
    }
  });

  it('classifies non-keyword PoE 2 shield bases cleanly even before base items finish loading', () => {
    const mk = (baseName: string, slotType: Item['slotType'] = 'Any'): Item => ({
      id: 'cold', name: 'Cold', baseName, rarity: 'RARE', slotType, quality: 0, implicits: [], explicits: [],
    });
    const fullPoe2Bases = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf8'),
    ) as CompactBaseItemsPayload;
    registerBaseItems({ game: 'poe2', count: 0, bases: {} });
    try {
      for (const [baseName, expected] of [
        ['Glacial Fortress', 'armour.towershield'],
        ['Runemastered Glacial Fortress', 'armour.towershield'],
        ['冰川要塞', 'armour.towershield'],
        ['冰川堡壘', 'armour.towershield'],
        ['Venerable Defender', 'armour.targe'],
        ['Runemastered Venerable Defender', 'armour.targe'],
        ['庄严护卫', 'armour.targe'],
        ['古老護衛盾', 'armour.targe'],
        ['Golden Flame', 'armour.shield'],
        ['黄金圣炎', 'armour.shield'],
        ['黃金聖炎', 'armour.shield'],
      ] as const) {
        expect(inferItemTradeCategory(mk(baseName, 'Weapon 2'), 'poe2'), baseName).toBe(expected);
        expect(inferItemTradeCategory(mk(baseName), 'poe2'), `${baseName} (Any)`).toBe(expected);
      }
    } finally {
      registerBaseItems(fullPoe2Bases);
    }
  });
});
