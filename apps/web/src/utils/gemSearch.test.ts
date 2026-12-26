import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameId, GemDefinition, Locale } from '@webpob/core';
import { getGemsForGame, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { getLocalizedGemStatLines, localizeGemTag } from './skillsDpsAndSpectre';
import { buildGemDetailViewModel, cleanGemText, isPublicGem, localizeWeaponRequirement, resolveEngravingCatalogView } from './gemEngravingModel';
import { gemMatchesClassFilter, getGemClassFilterOptions, resolveGemArchetypeBadge, searchGemsCatalog } from './gemSearch';

function makeGem(
  id: string,
  en: string,
  zh: string,
  category: 'active' | 'support' = 'active',
  tags: string[] = ['spell'],
): GemDefinition {
  return {
    id,
    game: 'poe2',
    category,
    color: 'blue',
    name: { en, zh },
    tags,
    modFlags: 0,
    keywordFlags: 0,
    stats: [],
  };
}

describe('searchGemsCatalog', () => {
  it('preserves match ranking, localized ties and counts across cached queries and locale switches', () => {
    const gems: GemDefinition[] = [
      { ...makeGem('tag', 'Storm', '风暴', 'support', ['Lightning']), gemClasses: ['Warrior', 'Monk'] },
      { ...makeGem('inside', 'Super Spark', '超级电球'), gemClasses: ['Warrior'] },
      { ...makeGem('prefix', 'Spark Nova', '电球新星'), gemClasses: ['Warrior'], uncutTier: 3 },
      { ...makeGem('exact', 'Spark', '电球'), gemClasses: ['Warrior'] },
      { ...makeGem('other', 'Spark Wave', '电球波'), gemClasses: ['Monk'] },
    ];
    const queries = ['電球', 'Spark', '奇塔弗鐵匠', 'Smith of Kitava', '閃電', ''];
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      for (const query of queries) {
        const options = { locale, classFilter: 'warrior', preferActive: true };
        const cold = searchGemsCatalog(structuredClone(gems), query, options);
        for (let i = 0; i < 2; i++) {
          const warm = searchGemsCatalog(gems, query, options);
          expect(warm).toEqual(cold);
          expect(warm.items.every(gem => gems.includes(gem))).toBe(true);
        }
        if (query === '電球' || query === 'Spark') {
          expect(cold.items.map(gem => gem.id)).toEqual(['exact', 'prefix', 'inside']);
          expect(cold.classCounts).toMatchObject({ all: 4, Warrior: 3, Monk: 1 });
          expect(cold).toMatchObject({ totalMatched: 3, totalAcrossClasses: 4, totalActive: 3, totalSupport: 0 });
        } else if (query === '閃電') {
          expect(cold.items).toEqual([gems[0]]);
        } else {
          expect(cold.classCounts.Warrior).toBe(4);
          expect(cold.totalSupport).toBe(1);
          if (!query) expect(cold.items[0]?.id).toBe('prefix');
        }
      }
    }
  });

  it('reindexes a Traditional Chinese name added by a late locale overlay', () => {
    const gem = makeGem('spark', 'Spark', '电球');
    expect(searchGemsCatalog([gem], '電弧', { locale: 'zh-TW' }).items).toEqual([]);
    gem.name.zhTw = '電弧';
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      expect(searchGemsCatalog([gem], '电弧', { locale }).items).toEqual([gem]);
    }
  });

  it('reuses normalized metadata across keystrokes on a frozen 900-gem catalog', () => {
    let tagReads = 0;
    const gems = Array.from({ length: 900 }, (_, i) => {
      const gem = makeGem(`gem_${i}`, `Spark ${i}`, `电球${i}`, 'active', ['Lightning', 'Spell']);
      const tags = Object.freeze(gem.tags);
      Object.freeze(gem.name);
      Object.defineProperty(gem, 'tags', { get() { tagReads++; return tags; } });
      return Object.freeze(gem);
    });
    Object.freeze(gems);
    const before = JSON.stringify(gems);
    searchGemsCatalog(gems, 's', { locale: 'en' });
    tagReads = 0;
    // Count work instead of relying on a machine-specific timing threshold.
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      for (const query of ['sp', 'spa', 'spark', '電球', '閃電 法術']) {
        expect(searchGemsCatalog(gems, query, { locale }).totalMatched).toBe(900);
      }
    }
    expect(tagReads).toBe(0);
    expect(JSON.stringify(gems)).toBe(before);
  });

  it('finds active gems beyond index 120 without truncation loss', () => {
    const synthetic: GemDefinition[] = [];
    for (let i = 0; i < 200; i++) {
      synthetic.push(makeGem(`gem_${i}`, `Alpha Skill ${i}`, `测试技能${i}`, 'active'));
    }
    synthetic.push(makeGem('comet', 'Comet', '彗星', 'active', ['spell', 'cold']));

    const res = searchGemsCatalog(synthetic, '彗星', { category: 'active', locale: 'zh-CN' });
    expect(res.items.map((g) => g.id)).toEqual(['comet']);
    expect(res.totalActive).toBe(1);
    expect(res.totalSupport).toBe(0);
  });

  it('ranks exact and prefix matches above substring matches in both ZH and EN', () => {
    const list = [
      makeGem('super_spark', 'Super Spark Wave', '超级电球波', 'active', ['spell', 'lightning']),
      makeGem('spark_nova', 'Spark Nova', '电球新星', 'active', ['spell', 'lightning']),
      makeGem('spark', 'Spark', '电球', 'active', ['spell', 'lightning']),
    ];

    const zh = searchGemsCatalog(list, '电球', { locale: 'zh-CN' });
    expect(zh.items.map((g) => g.id)).toEqual(['spark', 'spark_nova', 'super_spark']);

    const en = searchGemsCatalog(list, 'spark', { locale: 'en' });
    expect(en.items.map((g) => g.id)).toEqual(['spark', 'spark_nova', 'super_spark']);
  });

  it('supports multi-token and Chinese tag alias queries', () => {
    const list = [
      makeGem('fireball', 'Fireball', '火球', 'active', ['spell', 'fire', 'projectile']),
      makeGem('ice_nova', 'Ice Nova', '冰霜新星', 'active', ['spell', 'cold', 'area']),
      makeGem('added_fire', 'Added Fire Damage Support', '附加火焰伤害辅助', 'support', ['fire', 'support']),
    ];

    const fireSpell = searchGemsCatalog(list, '火焰 法术', { locale: 'zh-CN' });
    expect(fireSpell.items.map((g) => g.id)).toEqual(['fireball']);

    const fireAll = searchGemsCatalog(list, '火焰', { category: 'all', locale: 'zh-CN' });
    expect(fireAll.totalActive).toBe(1);
    expect(fireAll.totalSupport).toBe(1);

    const fireSupportOnly = searchGemsCatalog(list, '火焰', { category: 'support', locale: 'zh-CN' });
    expect(fireSupportOnly.items.map((g) => g.id)).toEqual(['added_fire']);
  });

  it('searches real PoE 1 and PoE 2 gem catalogs cleanly', () => {
    const poe1 = getGemsForGame('poe1');
    const poe2 = getGemsForGame('poe2');
    expect(poe1.length).toBeGreaterThan(0);
    expect(poe2.length).toBeGreaterThan(0);

    const poe1Active = searchGemsCatalog(poe1, '', { category: 'active', locale: 'zh-CN' });
    expect(poe1Active.totalActive).toBeGreaterThan(0);
    expect(poe1Active.items.every((g) => g.category === 'active')).toBe(true);

    const poe2Active = searchGemsCatalog(poe2, '', { category: 'active', locale: 'en' });
    expect(poe2Active.totalActive).toBeGreaterThan(0);
    expect(poe2Active.items.every((g) => g.category === 'active')).toBe(true);
  });

  it('supports International Traditional Chinese (zh-TW) gem names and tag aliases', () => {
    const list: GemDefinition[] = [
      {
        ...makeGem('spark', 'Spark', '电球', 'active', ['spell', 'lightning']),
        name: { en: 'Spark', zh: '电球', zhTw: '電球' },
      },
      {
        ...makeGem('lightning_warp', 'Lightning Warp', '闪电传送', 'active', ['spell', 'lightning']),
        name: { en: 'Lightning Warp', zh: '闪电传送', zhTw: '閃電傳送' },
      },
    ];

    const byTwName = searchGemsCatalog(list, '電球', { locale: 'zh-TW' });
    expect(byTwName.items.map((g) => g.id)).toEqual(['spark']);

    const byTwTag = searchGemsCatalog(list, '閃電 法術', { locale: 'zh-TW' });
    expect(byTwTag.items.map((g) => g.id).sort()).toEqual(['lightning_warp', 'spark']);
  });
});

const locales: Locale[] = ['zh-CN', 'en', 'zh-TW'];
const games: GameId[] = ['poe1', 'poe2'];
const classIds = {
  poe1: ['Marauder', 'Duelist', 'Ranger', 'Shadow', 'Witch', 'Templar', 'Scion'],
  poe2: ['Sorceress', 'Witch', 'Druid', 'Warrior', 'Duelist', 'Monk', 'Shadow', 'Ranger', 'Mercenary', 'Huntress'],
};

describe('class options and deterministic fallback', () => {
  it.each(games)('provides ordered, localized %s options and attribute colors', (game) => {
    for (const locale of locales) {
      const options = getGemClassFilterOptions(game, locale);
      expect(options.map(({ id }) => id)).toEqual(['all', ...classIds[game]]);
      expect(options[0]).toEqual({ id: 'all', label: locale === 'en' ? 'All Classes' : '全部流派', shortLabel: locale === 'en' ? 'All' : '全部', colors: ['white'] });
      for (const option of options.slice(1)) {
        expect(option.label).toBe(`${option.shortLabel}${locale === 'en' ? ' · ' : '·'}${option.archetypeLabel}`);
        expect(option.colors.length).toBeGreaterThan(0);
        if (locale !== 'en') expect(option.label).not.toMatch(/[a-zA-Z\[\]|]/);
      }
    }
    expect(getGemClassFilterOptions(game, 'zh-TW')[1]?.label).toBe(game === 'poe1' ? '野蠻人·力' : '魔巫·元素');
  });

  it('honors explicit classes, including empty arrays, before fallback', () => {
    const gem = { ...makeGem('explicit', 'Explicit', '明确'), gemClasses: ['Monk'] };
    expect(gemMatchesClassFilter(gem, 'monk')).toBe(true);
    expect(gemMatchesClassFilter(gem, 'Sorceress')).toBe(false);
    expect(gemMatchesClassFilter({ ...gem, gemClasses: [] }, 'Monk')).toBe(false);
    expect(gemMatchesClassFilter(gem, '')).toBe(true);
    expect(gemMatchesClassFilter(gem, 'all')).toBe(true);
    expect(gemMatchesClassFilter(gem, 'unknown')).toBe(false);
  });

  it.each([
    [[100, 0, 0], ['Marauder', 'Duelist', 'Templar', 'Scion']],
    [[50, 50, 0], ['Duelist', 'Scion']],
    [[0, 100, 0], ['Duelist', 'Ranger', 'Shadow', 'Scion']],
    [[0, 50, 50], ['Shadow', 'Scion']],
    [[0, 0, 100], ['Shadow', 'Witch', 'Templar', 'Scion']],
    [[50, 0, 50], ['Templar', 'Scion']],
    [[33, 33, 34], classIds.poe1],
  ] as Array<[[number, number, number], string[]]>)('resolves PoE 1 attribute weights %j', (attrWeights, expected) => {
    const gem = { ...makeGem('attributes', 'Attributes', '属性'), game: 'poe1' as const, attrWeights };
    expect(classIds.poe1.filter((id) => gemMatchesClassFilter(gem, id))).toEqual(expected);
  });

  it.each([
    [{ weaponRequirements: 'Quarterstaff' }, ['Monk']],
    [{ weaponRequirements: 'Spear' }, ['Huntress']],
    [{ weaponRequirements: 'Crossbow' }, ['Mercenary']],
    [{ weaponRequirements: 'Bow' }, ['Ranger']],
    [{ weaponRequirements: 'One Hand Mace, Two Hand Mace' }, ['Warrior']],
    [{ weaponRequirements: 'Armoured Shield' }, ['Warrior']],
    [{ weaponRequirements: 'Talisman' }, ['Druid']],
    [{ gemType: 'Shapeshift' }, ['Druid']],
    [{ gemType: 'Banner' }, ['Mercenary']],
    [{ gemType: 'Warcry' }, ['Warrior']],
    [{ tags: ['grenade'] }, ['Mercenary']],
    [{ tags: ['ammunition'] }, ['Mercenary']],
    [{ tags: ['cold'] }, ['Sorceress']],
    [{ tags: ['minion'] }, ['Witch']],
    [{ attrWeights: [50, 0, 50] }, ['Druid']],
    [{ attrWeights: [75, 0, 25] }, ['Druid', 'Warrior']],
    [{ attrWeights: [25, 0, 75] }, ['Sorceress', 'Witch']],
    [{ attrWeights: [50, 50, 0] }, ['Duelist', 'Mercenary']],
    [{ attrWeights: [0, 50, 50] }, ['Monk', 'Shadow']],
    [{ attrWeights: [0, 100, 0] }, ['Ranger', 'Huntress']],
    [{ attrWeights: [0, 0, 100], tags: ['physical'] }, ['Witch']],
  ] as Array<[Partial<GemDefinition>, string[]]>)('resolves PoE 2 metadata %j', (metadata, expected) => {
    const gem = { ...makeGem('metadata', 'Metadata', '属性'), ...metadata };
    expect(classIds.poe2.filter((id) => gemMatchesClassFilter(gem, id))).toEqual(expected);
  });

  it('keeps unattributed white active skills out of class tabs, rejects negated non-Talisman, and shares white supports', () => {
    const white = { ...makeGem('proc', 'Item Proc', '物品技能'), color: 'white' as const };
    expect(classIds.poe2.filter((id) => gemMatchesClassFilter(white, id))).toEqual([]);
    expect(classIds.poe2.filter((id) => gemMatchesClassFilter({ ...white, weaponRequirements: 'Quarterstaff' }, id))).toEqual([]);
    expect(classIds.poe2.filter((id) => gemMatchesClassFilter({ ...white, weaponRequirements: 'Any non-Talisman Melee Martial Weapon' }, id))).toEqual([]);
    expect(resolveGemArchetypeBadge({ ...white, weaponRequirements: 'Quarterstaff' }, 'en')).toBeNull();
    expect(resolveGemArchetypeBadge({ ...white, weaponRequirements: 'Any non-Talisman Martial Weapon' }, 'en')).toBeNull();
    expect(gemMatchesClassFilter({ ...white, uncutTier: 1, weaponRequirements: 'Spear' }, 'Huntress')).toBe(true);
    expect(gemMatchesClassFilter({ ...white, uncutTier: 1, attrWeights: [100, 0, 0], weaponRequirements: 'Any non-Talisman Martial Weapon' }, 'Druid')).toBe(false);
    expect(gemMatchesClassFilter({ ...white, uncutTier: 1, attrWeights: [100, 0, 0], weaponRequirements: 'Any non-Talisman Martial Weapon' }, 'Warrior')).toBe(true);
    expect(classIds.poe1.filter((id) => gemMatchesClassFilter({ ...white, game: 'poe1' }, id))).toEqual(['Scion']);
    for (const game of games) {
      const support = { ...white, game, category: 'support' as const };
      expect(classIds[game].every((id) => gemMatchesClassFilter(support, id))).toBe(true);
    }
  });

  it.each(games)('searches the unhydrated curated %s catalog by class', (game) => {
    const gems = getGemsForGame(game);
    expect(gems.some((gem) => gem.gemClasses === undefined)).toBe(true);
    const classFilter = game === 'poe1' ? 'Witch' : 'Sorceress';
    const result = searchGemsCatalog(gems, classFilter, { game, classFilter });
    expect(result.totalActive).toBeGreaterThan(0);
    expect(result.items.every((gem) => gemMatchesClassFilter(gem, classFilter))).toBe(true);
  });
});

describe('class and category counters', () => {
  const gems: GemDefinition[] = [
    { ...makeGem('cold', 'Cold', '冰霜', 'active', ['cold']), gemClasses: ['Sorceress'], uncutTier: 1 },
    { ...makeGem('fire', 'Fire', '火焰', 'active', ['fire']), gemClasses: ['Witch'] },
    { ...makeGem('shared', 'Shared', '共用', 'support', ['cold']), gemClasses: ['Sorceress', 'Witch', 'Witch'] },
    { ...makeGem('other', 'Other', '其他', 'support', ['fire']), gemClasses: ['Warrior'] },
  ];

  it('counts before the class filter but keeps category-tab totals after the class filter', () => {
    const result = searchGemsCatalog(gems, '', { game: 'poe2', classFilter: 'witch', category: 'active', limit: 0 });
    expect(result.items).toEqual([]);
    expect(result.totalMatched).toBe(1);
    expect(result.totalAcrossClasses).toBe(2);
    expect(result.totalActive).toBe(1);
    expect(result.totalSupport).toBe(1);
    expect(result.classCounts).toEqual({ all: 2, Sorceress: 1, Witch: 1, Druid: 0, Warrior: 0, Duelist: 0, Monk: 0, Shadow: 0, Ranger: 0, Mercenary: 0, Huntress: 0 });
    const support = searchGemsCatalog(gems, '冰霜', { game: 'poe2', classFilter: 'Witch', category: 'support' });
    expect(support.totalAcrossClasses).toBe(1);
    expect(support.totalActive).toBe(0);
    expect(support.totalSupport).toBe(1);
    expect(support.classCounts.Witch).toBe(1);
    expect(support.classCounts.Sorceress).toBe(1);
    expect(support.items.map(({ id }) => id)).toEqual(['shared']);
  });

  it.each(games)('initializes all %s counters for empty results', (game) => {
    const result = searchGemsCatalog([], '', { game });
    expect(result.classCounts).toEqual(Object.fromEntries(['all', ...classIds[game]].map((id) => [id, 0])));
    expect(result.totalAcrossClasses).toBe(0);
    expect(searchGemsCatalog(gems, 'no-such-gem', { game }).classCounts).toEqual(result.classCounts);
  });

  it('prioritizes cuttable gems only in PoE 2 class browsing and preserves exact-name ranking', () => {
    const list = [
      { ...makeGem('item', 'A Item', '物品'), gemClasses: ['Sorceress'] },
      { ...makeGem('cut', 'Z Cuttable', '宝石'), gemClasses: ['Sorceress'], uncutTier: 1 },
    ];
    expect(searchGemsCatalog(list, '', { classFilter: 'Sorceress', locale: 'en' }).items[0]?.id).toBe('cut');
    expect(searchGemsCatalog(list, '', { locale: 'en' }).items[0]?.id).toBe('item');
    expect(searchGemsCatalog(list, 'A Item', { classFilter: 'Sorceress', locale: 'en' }).items[0]?.id).toBe('item');
  });
});

describe('localized archetype badges', () => {
  it.each([
    [{ weaponRequirements: 'Quarterstaff' }, ['细杖', 'Quarterstaff', '細杖']],
    [{ weaponRequirements: 'Spear' }, ['长矛', 'Spear', '長矛']],
    [{ weaponRequirements: 'Crossbow' }, ['十字弓', 'Crossbow', '十字弓']],
    [{ weaponRequirements: 'Bow' }, ['弓箭', 'Bow', '弓箭']],
    [{ weaponRequirements: 'One Hand Mace, Two Hand Mace' }, ['重锤', 'Mace', '重錘']],
    [{ weaponRequirements: 'Armoured Shield' }, ['盾牌', 'Shield', '盾牌']],
    [{ weaponRequirements: 'Talisman' }, ['原始', 'Primal', '原始']],
    [{ gemType: 'Shapeshift' }, ['原始', 'Primal', '原始']],
    [{ gemClasses: ['Druid'] }, ['原始', 'Primal', '原始']],
    [{ gemClasses: ['Witch'] }, ['秘术', 'Occult', '秘術']],
    [{ gemClasses: ['Sorceress'] }, ['元素', 'Elemental', '元素']],
  ] as Array<[Partial<GemDefinition>, string[]]>)('localizes %j with and without a cutting tier', (metadata, labels) => {
    for (const [index, locale] of locales.entries()) {
      const gem = { ...makeGem('badge', 'Badge', '徽章'), ...metadata };
      expect(resolveGemArchetypeBadge(gem, locale)).toBe(labels[index]);
      expect(resolveGemArchetypeBadge({ ...gem, uncutTier: 3 }, locale)).toBe(`T3 · ${labels[index]}`);
      expect(resolveGemArchetypeBadge({ ...gem, game: 'poe1', uncutTier: 3 }, locale)).toBeNull();
      expect(resolveGemArchetypeBadge({ ...gem, category: 'support', uncutTier: 3 }, locale)).toBe('T3');
      expect(resolveGemArchetypeBadge({ ...gem, category: 'support' }, locale)).toBeNull();
    }
  });

  it('omits unclear schools and never renders raw markup as a badge', () => {
    const gem = { ...makeGem('shared', 'Shared', '共用'), gemClasses: ['Sorceress', 'Witch'], weaponRequirements: '[Unknown|Weapon]' };
    for (const locale of locales) {
      expect(resolveGemArchetypeBadge(gem, locale)).toBeNull();
      expect(resolveGemArchetypeBadge({ ...gem, uncutTier: 8 }, locale)).toBe('T8');
      expect(resolveGemArchetypeBadge({ ...gem, uncutTier: 0 }, locale)).toBeNull();
    }
  });
});

describe('hydrated official gem catalogs', () => {
  // Hydrate locally inside these tests so earlier tests continue exercising curated data.
  function catalog(game: GameId): GemDefinition[] {
    const payload = JSON.parse(readFileSync(new URL(`../../public/data/${game}-gems.json`, import.meta.url), 'utf8')) as CompactGemsPayload;
    return registerGemsData(game, payload);
  }

  it.each(games)('populates every %s class with both active and support gems', (game) => {
    const gems = catalog(game);
    for (const { id } of getGemClassFilterOptions(game, 'en')) {
      const result = searchGemsCatalog(gems, '', { game, classFilter: id });
      expect(result.totalActive, `${game} ${id} active`).toBeGreaterThan(0);
      expect(result.totalSupport, `${game} ${id} support`).toBeGreaterThan(0);
    }
  });

  it('aligns block-scoped PoE 2 SkillIcons ascendancies and Tier-0 non-Talisman weapon exclusions across hydration and fallback', () => {
    const hydratedPoe2 = catalog('poe2');
    for (const [name, expected] of [
      ['Demon Form', ['Witch']],
      ['Summon Infernal Hound', ['Witch']],
      ['Unbound Avatar', ['Monk']],
      ['Blink', ['Sorceress']],
      ['Crushing Fear', []],
      ['Hollow Resonance', []],
      ['Temper Weapon', []],
      ['Voltaic Barrier', []],
    ] as const) {
      const gem = hydratedPoe2.find((entry) => entry.name.en === name)!;
      expect(gem, name).toBeDefined();
      expect(classIds.poe2.filter((id) => gemMatchesClassFilter(gem, id)), name).toEqual(expected);
      for (const cls of expected) {
        expect(searchGemsCatalog(hydratedPoe2, name, { game: 'poe2', classFilter: cls, locale: 'en' }).items.some((g) => g.name.en === name), `${name} in ${cls}`).toBe(true);
      }
      if (expected.length === 0) {
        expect(resolveGemArchetypeBadge(gem, 'en'), `${name} badge`).toBeNull();
        expect(classIds.poe2.filter((id) => gemMatchesClassFilter({ ...gem, gemClasses: undefined }, id)), `${name} fallback`).toEqual([]);
      }
    }
    const demonForm = hydratedPoe2.find((entry) => entry.name.en === 'Demon Form')!;
    expect(locales.map((loc) => resolveGemArchetypeBadge(demonForm, loc))).toEqual(['秘术', 'Occult', '秘術']);
  });

  it.each([
    ['poe1', "Abberath's Fury", 'Marauder'],
    ['poe2', 'Basic Bolt', 'Sorceress'],
    ['poe2', 'Animus Splinters', 'Sorceress'],
  ] as const)('keeps %s %s searchable only in its intended classes', (game, name, classFilter) => {
    const gems = catalog(game);
    const gem = gems.find((candidate) => candidate.name.en === name);
    expect(gem).toBeDefined();
    expect(gemMatchesClassFilter(gem!, classFilter)).toBe(false);
    expect(searchGemsCatalog(gems, name, { game, classFilter }).items).not.toContainEqual(gem);
    expect(searchGemsCatalog(gems, name, { game }).items).toContainEqual(gem);
  });

  it.each([
    ['poe2', 'Sorceress', ['sorceress', 'stormweaver', 'chronomancer', 'elemental', '魔巫', '风暴编织者', '時空術士']],
    ['poe2', 'Witch', ['witch', 'infernalist', 'bloodmage', 'lich', 'occult', '女巫', '狱术师', '血法師', '秘術']],
    ['poe2', 'Druid', ['druid', 'shaman', 'primal', 'shapeshift', 'talisman', '德鲁伊', '薩滿', '護符']],
    ['poe2', 'Warrior', ['warrior', 'titan', 'warbringer', 'smith of kitava', 'mace', '战士', '古铁匠', '奇塔弗铁匠', '重錘', '盾牌']],
    ['poe2', 'Monk', ['monk', 'invoker', 'chayula', 'acolyte of chayula', 'quarterstaff', 'quarter staff', 'unarmed', '武僧', '祈求者', '夏乌拉僧侣', '細杖', '節杖']],
    ['poe2', 'Ranger', ['ranger', 'deadeye', 'pathfinder', 'bow', '游侠', '銳眼', '弓箭']],
    ['poe2', 'Mercenary', ['mercenary', 'witchhunter', 'witch hunter', 'gemling', 'gemling legionnaire', 'tactician', 'crossbow', 'grenade', 'ammunition', 'banner', '佣兵', '獵巫人', '古灵军团', '十字弓', '榴彈', '彈藥', '戰旗']],
    ['poe2', 'Huntress', ['huntress', 'amazon', 'ritualist', 'spear', '女猎手', '亞馬遜', '長矛', '槍矛']],
    ['poe1', 'Marauder', ['marauder', 'berserker', 'chieftain', 'juggernaut', '野蛮人', '酋長', '勇士']],
    ['poe1', 'Duelist', ['duelist', 'slayer', 'gladiator', 'champion', '决斗者', '處刑者', '衛士']],
    ['poe1', 'Ranger', ['ranger', 'deadeye', 'raider', 'warden', 'pathfinder', '游侠', '俠客', '守林人']],
    ['poe1', 'Shadow', ['shadow', 'assassin', 'trickster', 'saboteur', '暗影', '欺詐師', '破壞者']],
    ['poe1', 'Witch', ['witch', 'necromancer', 'elementalist', 'occultist', '女巫', '死靈師', '秘術家']],
    ['poe1', 'Templar', ['templar', 'inquisitor', 'hierophant', 'guardian', '圣堂', '聖堂武僧', '守護者']],
    ['poe1', 'Scion', ['scion', 'ascendant', '贵族', '昇華使徒']],
  ] as Array<[GameId, string, string[]]>)('supports trilingual %s %s class and ascendancy aliases', (game, classFilter, aliases) => {
    const gems = catalog(game);
    const expected = searchGemsCatalog(gems, '', { game, classFilter }).totalMatched;
    for (const locale of locales) {
      for (const query of aliases) {
        // Text search can additionally find a literal name or weapon match outside the class.
        expect(searchGemsCatalog(gems, query, { game, locale, classFilter }).totalMatched, query).toBe(expected);
      }
    }
  });

  it.each([
    ['poe2', '魔巫 冰霜', 'Sorceress'], ['poe2', 'sorceress lightning', 'Sorceress'],
    ['poe2', '女巫 火焰', 'Witch'], ['poe2', '武僧 闪电', 'Monk'],
    ['poe2', '佣兵 榴弹', 'Mercenary'], ['poe2', '女獵手 投射物', 'Huntress'],
    ['poe2', '德鲁伊 变形', 'Druid'], ['poe2', 'warrior slam', 'Warrior'],
    ['poe1', '野蛮人 战吼', 'Marauder'], ['poe1', '聖堂 圖騰', 'Templar'],
    ['poe1', '暗影 陷阱', 'Shadow'],
  ] as Array<[GameId, string, string]>)('combines %s class and mechanic tokens: %s', (game, query, classFilter) => {
    const gems = catalog(game);
    for (const locale of locales) {
      const result = searchGemsCatalog(gems, query, { game, locale, category: 'active' });
      expect(result.totalMatched, query).toBeGreaterThan(0);
      expect(result.items.every((gem) => gemMatchesClassFilter(gem, classFilter))).toBe(true);
    }
  });

  it('routes shared class names and ascendancy aliases by each gem game in mixed catalogs', () => {
    const gems = [
      { ...makeGem('p1', 'First', '一'), game: 'poe1' as const, gemClasses: ['Witch'] },
      { ...makeGem('p2', 'Second', '二'), gemClasses: ['Witch'] },
    ];
    expect(searchGemsCatalog(gems, '女巫').totalMatched).toBe(2);
    expect(searchGemsCatalog(gems, 'necromancer').items.map(({ id }) => id)).toEqual(['p1']);
    expect(searchGemsCatalog(gems, 'infernalist').items.map(({ id }) => id)).toEqual(['p2']);
    expect(searchGemsCatalog(gems, 'infernalist', { game: 'poe1' }).totalMatched).toBe(0);
  });
});

describe('PoE 2 1.0 class filters and localized skill details', () => {
  const payload = JSON.parse(readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8')) as CompactGemsPayload;
  let gems: GemDefinition[];
  beforeAll(() => { gems = registerGemsData('poe2', payload); });

  it('displays the official Monk name while preserving English and Traditional Chinese labels', () => {
    for (const [locale, shortLabel] of [['zh-CN', '行者'], ['en', 'Monk'], ['zh-TW', '武僧']] as const) {
      expect(getGemClassFilterOptions('poe2', locale).find(option => option.id === 'Monk')?.shortLabel).toBe(shortLabel);
    }
  });

  it.each([
    ['Sorceress', ['塑时术师', '瓦拉煞的门徒', '时空法师', '瓦拉什塔门徒']],
    ['Monk', ['行者', '武圣', '夏乌拉追随者', '武僧', '武术家', '夏乌拉侍僧']],
    ['Witch', ['驱炎使', '命源法师', '深渊巫妖', '炼狱师', '血法师']],
    ['Warrior', ['奇塔弗匠师', '奇塔弗铁匠']],
    ['Mercenary', ['古灵使徒斗士', '宝石军团']],
    ['Huntress', ['仪祭师', '灵魂行者', '仪式师']],
    ['Druid', ['神谕者']],
    ['Shadow', ['潜行者', '暗影刺客', '潜入者']],
  ] as const)('finds %s gems through official and legacy CN names', (classId, aliases) => {
    const synthetic = [
      { ...makeGem('match', 'Match', '匹配'), gemClasses: [classId] },
      { ...makeGem('other', 'Other', '其他'), gemClasses: ['Ranger'] },
    ];
    for (const query of aliases) {
      expect(searchGemsCatalog(synthetic, query, { game: 'poe2', locale: 'zh-CN' }).items.map(gem => gem.id), query).toEqual(['match']);
    }
  });

  it.each(['zh-CN', 'zh-TW'] as const)('localizes every shipped tag specifically in %s', locale => {
    expect(gems).toHaveLength(1368);
    const tags = [...new Set(gems.flatMap(gem => gem.tags))];
    expect(tags).toHaveLength(65);
    for (const tag of tags) {
      expect(localizeGemTag(tag, locale), tag).not.toBe('技能');
      expect(localizeGemTag(tag, locale), tag).toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('keeps internal support records out of public catalogs while retaining registry access', () => {
    const internal = gems.filter(gem => gem.internalOnly || /^(?:Support[A-Z].*Player|SpiritVesselSupport)$/.test(gem.name.en));
    expect(internal.length).toBeGreaterThan(0);
    for (const query of ['', 'Support', 'SpiritVesselSupport']) {
      const view = resolveEngravingCatalogView({ gems, game: 'poe2', locale: 'en', query, pinnedClassFilter: 'all', pinnedSubCategory: 'all' });
      expect(view.items.filter(gem => internal.includes(gem))).toEqual([]);
    }
    expect(getGemsForGame('poe2')).toEqual(gems);
    expect(isPublicGem({ ...makeGem('internal', 'SupportSyntheticPlayer', 'SupportSyntheticPlayer'), internalOnly: undefined })).toBe(false);
    expect(isPublicGem(makeGem('public', 'SupportSyntheticPlayer', '公开辅助'))).toBe(true);
    expect(isPublicGem({ ...makeGem('hidden', 'Normal Support', '辅助'), internalOnly: true })).toBe(false);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('retains both Chain Reaction mechanics and omitted-index fallbacks in %s', locale => {
    const chain = gems.find(gem => gem.id === 'poe2_chainreactionsupport')!;
    expect(getLocalizedGemStatLines(chain, locale)).toHaveLength(2);
    expect(buildGemDetailViewModel(chain, 20, 0, locale).statLines).toHaveLength(2);
    const partial = { ...makeGem('partial', 'Partial Stats', '部分翻译'), stats: ['10% increased Damage', '+20 to maximum Life'],
      statsZh: ['伤害提高 10%'], statsZhTw: ['增加 10% 傷害'] };
    const lines = getLocalizedGemStatLines(partial, locale);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('20');
    expect(buildGemDetailViewModel(partial, 20, 0, locale).statLines).toEqual(lines);
    const duplicate = { ...partial, stats: ['10% increased Damage', '10% increased Damage'] };
    expect(new Set(getLocalizedGemStatLines(duplicate, locale)).size).toBe(getLocalizedGemStatLines(duplicate, locale).length);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('renders all 1365 gem details without numeric @ separators in %s', locale => {
    for (const gem of gems) {
      expect(JSON.stringify(buildGemDetailViewModel(gem, 20, 20, locale)), gem.id).not.toMatch(/@\d/);
    }
    expect(cleanGemText('Damage@25%', locale)).toBe(locale === 'en' ? 'Damage: 25%' : 'Damage：25%');
    expect(cleanGemText('伤害@25%', locale)).toBe(locale === 'en' ? '伤害: 25%' : '伤害：25%');
    expect(cleanGemText('Contact test@123.example.test or @someone', locale)).toBe('Contact test@123.example.test or @someone');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('shows Duelist and Shadow pills and weapon requirements in %s', locale => {
    const options = getGemClassFilterOptions('poe2', locale);
    expect(options.find(option => option.id === 'Duelist')).toMatchObject({
      shortLabel: locale === 'en' ? 'Duelist' : locale === 'zh-TW' ? '決鬥者' : '决斗者',
      colors: ['red', 'green'],
    });
    expect(options.find(option => option.id === 'Shadow')).toMatchObject({
      shortLabel: locale === 'en' ? 'Shadow' : '暗影', colors: ['green', 'blue'],
    });
    for (const weapon of ['One Hand Sword', 'Two Hand Sword', 'Dagger', 'Trap', 'Tower Shield', 'Armoured Shield', 'Any Shield', 'Any Melee Martial Weapon', 'Any Martial Weapon', 'Any non-Talisman Melee Martial Weapon']) {
      const localized = localizeWeaponRequirement(weapon, locale);
      if (locale === 'en') expect(localized).toBe(weapon);
      else {
        expect(localized).toMatch(/[\u3400-\u9fff]/);
        expect(localized).not.toMatch(/特定武器|[a-z]/i);
      }
    }
  });

  it.each([
    ['Sword Slash', 'Duelist'], ['Blade Plunge', 'Duelist'],
    ['Dagger Stab', 'Shadow'], ['Viper Strike', 'Shadow'], ['Shrapnel Trap', 'Shadow'],
  ])('routes %s to %s with and without hydrated classes', (name, classId) => {
    const gem = gems.find(gem => gem.name.en === name)!;
    expect(gem, name).toBeDefined();
    for (const candidate of [gem, { ...gem, gemClasses: undefined }]) {
      expect(gemMatchesClassFilter(candidate, classId)).toBe(true);
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        const badge = resolveGemArchetypeBadge(candidate, locale);
        expect(badge).toBeTruthy();
        if (locale !== 'en') expect(badge).toMatch(/[\u3400-\u9fff]/);
      }
    }
  });

  it.each(['盾牌投掷', '束缚灵体', '躯壳复苏'])('finds the exact Chinese skill %s first', query => {
    const result = searchGemsCatalog(gems, query, { game: 'poe2', locale: 'zh-CN' });
    expect(result.items[0]?.name.zh).toBe(query);
  });

  it.each(['剑', '单手剑', '双手剑', '匕首'])('searches weapon tag alias %s', query => {
    const tag = query === '匕首' ? 'dagger' : 'sword';
    const gem = makeGem('synthetic-weapon', 'Synthetic weapon skill', '测试武器技能', 'active', [tag]);
    expect(searchGemsCatalog([gem], query, { locale: 'zh-CN' }).items).toContain(gem);
  });

  it('keeps exact localized stat lines in the engraving model', () => {
    const gem = { ...makeGem('localized', 'Localized', '本地化'), stats: ['10% increased Damage'],
      statsZh: ['伤害提高 10%'], statsZhTw: ['增加 10% 傷害'], weaponRequirements: 'Trap' };
    expect(buildGemDetailViewModel(gem, 20, 0, 'zh-CN').statLines).toContain('伤害提高 10%');
    expect(buildGemDetailViewModel(gem, 20, 0, 'zh-TW').statLines).toContain('增加 10% 傷害');
  });

  it.each([
    ['red', ['Duelist']], ['green', ['Duelist', 'Shadow']], ['blue', ['Shadow']],
  ] as const)('routes %s supports to new attribute classes', (color, expected) => {
    const gem = { ...makeGem('support-attributes', 'Support', '辅助', 'support', []), color };
    for (const classId of expected) expect(gemMatchesClassFilter(gem, classId)).toBe(true);
  });
});

it.each([
  ['active_blocking', '主动格挡', '主動格擋', 'Active Blocking'],
  ['ammunition', '弹药', '彈藥'],
  ['bone', '骸骨', '骨'],
  ['command', '号令', '號令'],
  ['conditional', '条件', '條件'],
  ['detonator', '引爆', '引爆器'],
  ['dexterity', '敏捷', '敏捷'],
  ['fragment', '碎片', '碎片'],
  ['grants_active_skill', '赋予技能', '賦予技能', 'Grants Active Skill'],
  ['low_max_level', '等级上限较低', '等級上限較低', 'Low maximum level'],
  ['random_element', '随机元素', '隨機元素', 'Random element'],
  ['hazard', '危害', '危險'],
  ['intelligence', '智慧', '智慧'],
  ['lineage', '血脉', '族裔'],
  ['merging', '融合', '融合'],
  ['pack', '兽群', '巢群'],
  ['payoff', '终结', '遣散'],
  ['plant', '植物', '植物'],
  ['remnant', '痕迹', '痕跡'],
  ['repeatable', '可重复', '可重複'],
  ['stages', '叠层', '獲得疊層'],
  ['storm', '风暴', '風暴'],
  ['strength', '力量', '力量'],
  ['support', '辅助', '輔助'],
  ['sustained', '持续性', '持續性'],
  ['sword', '剑', '劍'],
  ['undead', '亡灵', '不死族'],
  ['wind', '疾风', '疾風'],
  ['wolf', '狼人', '狼人'],
])('localizes gem tag %s with official CN/TW labels', (tag, cn, tw, en = tag) => {
  expect(localizeGemTag(tag!, 'en')).toBe(en);
  expect(localizeGemTag(tag!, 'zh-CN')).toBe(cn);
  expect(localizeGemTag(tag!, 'zh-TW')).toBe(tw);
});

it.each(['en', 'zh-CN', 'zh-TW'] as const)('finds Simplified queries against Traditional gem names in %s', locale => {
  const exact = { ...makeGem('mixed-exact', 'Shield Throw', '盾牌投擲'), name: { en: 'Shield Throw', zh: '盾牌投擲', zhTw: '盾牌投擲' } };
  const longer = { ...exact, id: 'mixed-longer', name: { en: 'Greater Shield Throw', zh: '强化盾牌投擲', zhTw: '強化盾牌投擲' } };
  expect(searchGemsCatalog([longer, exact], '盾牌投掷', { locale }).items.map(gem => gem.id)).toEqual(['mixed-exact', 'mixed-longer']);
});
