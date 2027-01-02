import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildToPobXml, formatItemToPobText, parseItemText, xmlToBuild } from '@webpob/codec';
import { discoverGrantedSkills, resolveItemEffectiveStats } from '@webpob/calc';
import { matchPoe2TradeSiteStat } from './poe2/poe2TradeSiteStats';
import * as data from '@webpob/data';
import type { EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import { localizeStatLine, registerOfficialItemTemplates } from '@webpob/i18n';
import type { BaseItemStatsEntry, CraftModFamily, CraftModPoolId } from '@webpob/data';
import {
  formatItemCatalystQualityLine,
  formatCatalystBadgeText,
  appendWorkbenchSlot,
  buildCraftedRareItem,
  createActiveAffixFromFamily,
  filterBasesForWorkbenchSlot,
  filterWorkbenchAffixTiers,
  formatBaseItemSummary,
  getBaseAffixSlotLimits,
  getBaseSubtypeKey,
  getBaseSubtypeLabel,
  getCraftPoolLabel,
  getDefaultSlotsForBase,
  getExplicitPoolsForGame,
  getWorkbenchModExclusions,
  getFallbackFamiliesForSlot,
  interpolateAffixTemplate,
  listBaseSubtypeOptions,
  loadEquippedItemIntoWorkbench,
  localizeWorkbenchPreview,
  matchesLoadEquippedRequest,
  MAX_WORKBENCH_AFFIX_SLOTS,
  removeWorkbenchSlot,
  serializeWorkbenchAffix,
  setSlotAffix,
  switchAffixTier,
  extractBaseImplicitVariants,
  filterInfluenceFamilyForFactions,
  formatPoe1Sockets,
  getCatalystScaleForTags,
  getPoe1MaxSocketCount,
  inferPoe1ImplicitCatalystTags,
  isCatalystSlot,
  isPoe1QualityEditableSlot,
  parsePoe1Sockets,
  resolveImplicitVariantLine,
  resolveWorkbenchBaseEntry,
  shouldHydrateWorkbenchDefaults,
  WORKBENCH_CATALYSTS,
  workbenchCatalystCap,
  workbenchQualityCap,
} from './rareWorkbench';
import { canOfferUniqueOffHand, resolveSceptreEquipSlot } from './itemSlotRules';
import { matchesUniqueSlotFilter } from '../components/ItemsTab';
import { RareWorkbenchPanel } from '../components/RareWorkbenchPanel';
import { useWebPobStore } from '../store/useWebPobStore';
import * as webStore from '../store/useWebPobStore';

const life: CraftModFamily = {
  id: 'base:prefix:life',
  pool: 'base',
  kind: 'prefix',
  group: 'life',
  weightKeys: ['belt'],
  modTags: ['life'],
  tiers: [
    {
      id: 'life1',
      tier: 1,
      ilvl: 84,
      template: '+(100-110) to maximum Life',
      affix: 'Healthy',
    },
    {
      id: 'life2',
      tier: 2,
      ilvl: 64,
      template: '+(80-90) to maximum Life',
      affix: 'Strong',
    },
    {
      id: 'life3',
      tier: 3,
      ilvl: 44,
      template: '+(60-70) to maximum Life',
      affix: 'Stout',
    },
  ],
};
const belt: BaseItemStatsEntry = {
  itemType: 'Belt',
  implicit: '+(25-40) to maximum Life',
};
const item: Item = {
  id: 'source',
  name: 'Test Belt',
  baseName: 'Leather Belt',
  slotType: 'Belt',
  rarity: 'RARE',
  quality: 12,
  catalyst: 'Fertile',
  catalystQuality: 15,
  sockets: 'S S',
  runes: ['Iron Rune', 'Iron Rune'],
  implicits: ['+30 to maximum Life'],
  explicits: ['+105 to maximum Life', 'Special modifier with no craft family'],
};
afterEach(() => vi.restoreAllMocks());

describe('base implicit variant extraction and resolution', () => {
  it('separates static lines and resolves a clamped Spirit skill level', () => {
    const extracted = extractBaseImplicitVariants('-1 Prefix Modifier allowed\\n{variant:1}Grants Skill: Level (1-20) Herald of Ice\\n{variant:2}Grants Skill: Level (1-20) Archmage');
    expect(extracted.staticLines).toEqual(['-1 Prefix Modifier allowed']);
    expect(extracted.variants.map((option) => option.variantIndex)).toEqual([1, 2]);
    expect(extracted.variants[0]).toMatchObject({ skillName: 'Herald of Ice', minLevel: 1, maxLevel: 20 });
    expect(resolveImplicitVariantLine(extracted.variants[1]!, 99)).toBe('Grants Skill: Level 20 Archmage');
    expect(resolveImplicitVariantLine(extracted.variants[0]!, 0)).toBe('Grants Skill: Level 1 Herald of Ice');
  });
  it('builds a selected base variant into implicits and round-trips through PoB export without polluting rawText', () => {
    const result = buildCraftedRareItem({
      id: 'variant-rare', baseName: 'Lament Amulet', slot: 'Amulet', quality: 20, affixes: [],
      baseEntry: { itemType: 'Amulet', implicit: '-1 Prefix Modifier allowed\\n{variant:1}Grants Skill: Level (1-20) Herald of Ice\\n{variant:2}Grants Skill: Level (1-20) Archmage' },
      selectedImplicitVariant: 2, implicitSkillLevel: 8,
    });
    expect(result.implicits).toEqual(['-1 Prefix Modifier allowed', 'Grants Skill: Level 8 Archmage']);
    expect(result.rawText).toBeUndefined();
    const exported = formatItemToPobText(result, 'poe2');
    expect(exported).toContain('Implicits: 2');
    expect(exported).toContain('Grants Skill: Level 8 Archmage');
    const reparsed = parseItemText(exported, 'variant-rare', 'poe2')!;
    expect(reparsed.implicits).toEqual(['-1 Prefix Modifier allowed', 'Grants Skill: Level 8 Archmage']);
  });
  it('preserves unbaked PoE 1 Tailoring/Tempering explicit-magnitude scaling on crafted items', () => {
    const crafted = buildCraftedRareItem({
      id: 'tailored-regalia',
      baseName: 'Synthetic Regalia',
      baseEntry: {
        armour: { energyShield: 300 },
        implicit: '12% increased Explicit Defence Modifier magnitudes',
      },
      slot: 'Body Armour',
      quality: 20,
      affixes: [],
      preservedCustomExplicits: [
        '+100 to maximum Energy Shield',
        '150% increased Energy Shield',
      ],
    });
    expect(crafted.rawText).toBeUndefined();
    expect(resolveItemEffectiveStats(crafted, 'poe1').armourStats?.energyShield).toBe(1325);
  });
});

describe('catalyst tooltip and badge localization', () => {
  const cases = [
    ['Attack', '攻击', '攻擊', ['Abrasive', 'Reaver', 'Attack', 'Attack Modifiers', '攻击', '攻擊詞綴', '研磨催化剂', '研磨催化劑']],
    ['Defence', '防御', '防禦', ['Tempering', 'Carapace', 'Defence', 'Defences', 'Defence Modifiers']],
    ['Life and Mana', '生命与魔力', '生命與魔力', ['Fertile', 'Life and Mana', 'Life and Mana Modifiers']],
    ['Life', '生命', '生命', ['Flesh', 'Life', 'Life Modifiers']],
    ['Mana', '魔力', '魔力', ['Neural', 'Mana', 'Mana Modifiers']],
    ['Resistance', '抗性', '抗性', ['Prismatic', 'Resistance', 'Resistances', 'Resistance Modifiers']],
    ['Elemental', '元素', '元素', ['Turbulent', 'Elemental', 'Elemental Damage', 'Elemental Modifiers', 'Elemental Damage Modifiers']],
    ['Fire', '火焰', '火焰', ['Xoph', "Xoph's", 'Fire', 'Fire Damage', 'Fire Modifiers']],
    ['Cold', '冰霜', '冰冷', ['Tul', "Tul's", 'Cold', 'Cold Damage', 'Cold Modifiers']],
    ['Lightning', '闪电', '閃電', ['Esh', "Esh's", 'Lightning', 'Lightning Damage', 'Lightning Modifiers', '闪电词缀', '閃電詞綴']],
    ['Chaos', '混沌', '混沌', ['Chayula', "Chayula's", 'Chaos', 'Chaos Damage', 'Chaos Modifiers']],
    ['Physical and Chaos', '物理与混沌', '物理與混沌', ['Noxious', 'Physical and Chaos', 'Physical and Chaos Damage', 'Physical and Chaos Modifiers', 'Physical and Chaos Damage Modifiers']],
    ['Physical', '物理', '物理', ['Uul-Netol', "Uul-Netol's", 'Physical', 'Physical Damage', 'Physical Modifiers']],
    ['Attribute', '属性', '屬性', ['Intrinsic', 'Adaptive', 'Attribute', 'Attributes', 'Attribute Modifiers']],
    ['Caster', '施法', '施法', ['Imbued', 'Sibilant', 'Caster', 'Caster Modifiers']],
    ['Speed', '速度', '速度', ['Accelerating', 'Skittering', 'Speed', 'Speed Modifiers']],
    ['Critical', '暴击', '暴擊', ['Unstable', 'Critical', 'Critical Modifiers']],
    ['Minion', '召唤生物', '召喚生物', ['Necrotic', 'Minion', 'Minion Modifiers']],
    ['Prefix', '前缀', '前綴', ['Sinistral', 'Prefix', 'Prefix Modifiers']],
    ['Suffix', '后缀', '後綴', ['Dextral', 'Suffix', 'Suffix Modifiers']],
  ] as const;
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('formats both games and canonical modifier aliases in %s', (locale) => {
    for (const [en, cn, tw, aliases] of cases) {
      const label = locale === 'en' ? `${en} Modifiers` : locale === 'zh-CN' ? `${cn}词缀` : `${tw}詞綴`;
      const expected = locale === 'en' ? `Quality (${label}): +20%` : `${locale === 'zh-CN' ? '品质' : '品質'}（${label}）: +20%`;
      for (const alias of aliases) {
        expect(formatItemCatalystQualityLine(alias, 20, locale), alias).toBe(expected);
        const badge = formatCatalystBadgeText(alias, 20, locale);
        expect(badge).toContain('+20%');
        if (locale !== 'en') expect(badge).not.toMatch(/[a-z]/);
      }
      expect(formatCatalystBadgeText(`${en} Modifiers`, 20, locale)).toBe(`${label} +20%`);
    }
  });
  it('preserves workbench labels and hides unknown English in CJK', () => {
    expect(formatCatalystBadgeText('Abrasive', 20, 'en')).toBe('Abrasive (Attack) +20%');
    expect(formatCatalystBadgeText('Abrasive', 20, 'zh-CN')).toBe('研磨催化剂（攻击） +20%');
    for (const [locale, quality, catalyst] of [['zh-CN', '品质', '催化剂'], ['zh-TW', '品質', '催化劑']] as const) {
      expect(formatItemCatalystQualityLine('Future English Catalyst', 20, locale)).toBe(`${quality}（${catalyst}）: +20%`);
      expect(formatCatalystBadgeText('Future English Catalyst', 20, locale)).toBe(`${catalyst} +20%`);
    }
  });
});

function loadOfficialWorkbenchFixtures(game: GameId) {
  const read = (file: string) =>
    JSON.parse(readFileSync(fileURLToPath(new URL(
      `../../public/data/${file}`, import.meta.url,
    )), 'utf8'));
  registerOfficialItemTemplates(read('i18n-item-templates.json'));
  data.registerBaseItems(read(`${game}-bases.json`));
  data.registerCraftMods(read(`${game}-craft-mods.json`));
}

function buildLoadedItem(item: Item, slot: EquipmentSlotId, game: GameId) {
  const baseEntry = data.getBaseItemStats(item.baseName, 0, game);
  expect(baseEntry?.craftTags?.length).toBeGreaterThan(0);
  const loaded = loadEquippedItemIntoWorkbench(item, game, slot, baseEntry);
  const affixes = [...loaded.prefixes, ...loaded.suffixes].filter((affix) => affix !== null);
  const crafted = buildCraftedRareItem({ ...loaded, game, slot, baseEntry, affixes });
  return { loaded, affixes, crafted };
}

describe('workbench pools and localization', () => {
  it.each([
    ['Opening Blows Leech 30% of Physical Attack Damage as Life', '2352969338'],
    ['Physical Spell Hits inflict Bleeding', '860496443'],
    ['Always Poison on Hit with Attacks', '3954735777'],
    ['Critical Strikes have Culling Strike', '2996445420'],
  ])('selects %s as fractured and maps the verified trade IDs', (line, hash) => {
    const payload: data.CompactCraftModsPayload = JSON.parse(readFileSync(
      new URL('../../public/data/poe2-craft-mods.json', import.meta.url), 'utf8',
    ));
    const family = payload.families.find(f => f.pool === 'bloodmarked' && f.tiers[0]?.template === line);
    expect(family).toBeDefined();
    expect(createActiveAffixFromFamily(family!, 0, 50).fractured).toBe(true);
    for (const origin of ['explicit', 'fractured'] as const) {
      expect(matchPoe2TradeSiteStat(line, origin)?.statId).toBe(origin + '.stat_' + hash);
    }
  });
  it('offers game-specific explicit pools with corruption kept separate', () => {
    expect(getExplicitPoolsForGame('poe2')).toEqual(['base', 'abyss', 'breach', 'essence', 'alloy', 'bloodmarked']);
    expect(getExplicitPoolsForGame('poe1')).toEqual(['base', 'crafted', 'veiled', 'essence', 'delve', 'incursion', 'influence']);
  });
  it.each<[CraftModPoolId | 'all', string, string, string]>([
    ['all', 'All Pools', '全部词缀池', '全部詞綴池'],
    ['base', 'Base', '基础词缀', '基礎詞綴'],
    ['bloodmarked', 'Bloodmarked', '血印词缀', '血印詞綴'],
    ['abyss', 'Abyss', '深渊词缀', '深淵詞綴'],
    ['breach', 'Breach', '裂隙词缀', '裂隙詞綴'],
    ['essence', 'Essence', '精华词缀', '精華詞綴'],
    ['crafted', 'Crafted', '工艺台词缀', '工藝台詞綴'],
    ['veiled', 'Veiled', '隐匿词缀', '隱匿詞綴'],
    ['delve', 'Delve', '掘狱词缀', '掘獄詞綴'],
    ['incursion', 'Incursion', '穿越词缀', '穿越詞綴'],
    ['influence', 'Influence', '势力词缀', '勢力詞綴'],
    ['eldritch_exarch', 'Searing Exarch', '炽阳基底', '熾陽基底'],
    ['eldritch_eater', 'Eater of Worlds', '吞噬基底', '吞噬基底'],
    ['synthesised', 'Synthesised', '追忆基底', '追憶基底'],
    ['corrupted', 'Corrupted', '腐化基底', '腐化基底'],
  ])('localizes %s in all three locales for both games', (pool, en, cn, tw) => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const [locale, label] of [
        ['en', en],
        ['zh-CN', cn],
        ['zh-TW', tw],
      ] as [Locale, string][]) {
        expect(getCraftPoolLabel(pool, locale, game)).toBe(label);
      }
    }
  });
});

describe('structured slots and tier selection', () => {
  it('defaults to T1 at 50% and preserves roll and crafted marking when selecting T3', () => {
    const active = createActiveAffixFromFamily(life);
    expect(active).toMatchObject({
      familyId: life.id,
      pool: 'base',
      group: 'life',
      tierId: 'life1',
      tierNumber: 1,
      ilvl: 84,
      roll: 50,
      crafted: false,
    });
    const next = switchAffixTier({ ...active, roll: 76, crafted: true }, life, 'life3');
    expect(next).toMatchObject({
      tierId: 'life3',
      tierNumber: 3,
      ilvl: 44,
      template: '+(60-70) to maximum Life',
      affixName: 'Stout',
      roll: 76,
      crafted: true,
    });
    expect(active.tierId).toBe('life1');
    expect(switchAffixTier(active, life, 'missing')).toBe(active);
  });
  it('clamps rolls, defaults invalid tier indexes, and marks craft-pool affixes', () => {
    expect(createActiveAffixFromFamily(life, 50, 120)).toMatchObject({
      tierNumber: 1,
      roll: 100,
    });
    expect(createActiveAffixFromFamily({ ...life, pool: 'crafted' }, 0, -1)).toMatchObject({
      roll: 0,
      crafted: true,
    });
    expect(createActiveAffixFromFamily(life, 0, NaN).roll).toBe(50);
  });
  it('keeps exactly three immutable slots, clearing without shifting other positions', () => {
    const original = [null, createActiveAffixFromFamily(life), null];
    const next = setSlotAffix(original, 2, createActiveAffixFromFamily(life, 2));
    expect(next).toHaveLength(3);
    expect(original[2]).toBeNull();
    expect(setSlotAffix(next, 1, null)).toEqual([null, null, next[2]]);
    expect(setSlotAffix([], 0, original[1]!)).toEqual([original[1], null, null]);
    expect(setSlotAffix(next, 3, null)).toEqual(next);
    expect(setSlotAffix(next, -1, null)).toEqual(next);
  });
  it('converts the legacy pool to usable explicit families', () => {
    const families = getFallbackFamiliesForSlot('Belt', 'prefix');
    expect(families.length).toBeGreaterThan(0);
    expect(families.every((family) => family.kind === 'prefix' && family.pool === 'base')).toBe(
      true,
    );
    expect(serializeWorkbenchAffix(createActiveAffixFromFamily(families[0]!))).toBe(
      '+85 to maximum Life',
    );
    expect(
      getFallbackFamiliesForSlot('Weapon 1', 'suffix').some((family) => family.id === 'ws_aspd'),
    ).toBe(true);
  });
});

describe('crafted serialization', () => {
  it('emits every line of multi-stat crafted affixes with its own crafted marker', () => {
    const affix = createActiveAffixFromFamily({
      ...life,
      pool: 'crafted',
      tiers: [
        {
          id: 'hybrid',
          tier: 1,
          ilvl: 1,
          template: '+(10-20) to maximum Life\n+(30-40) to maximum Mana',
        },
      ],
    });
    expect(serializeWorkbenchAffix(affix)).toBe(
      '{crafted}+15 to maximum Life\n{crafted}+35 to maximum Mana',
    );
    const result = buildCraftedRareItem({
      baseName: 'Leather Belt',
      slot: 'Belt',
      quality: 20,
      affixes: [affix],
      preservedCustomExplicits: ['Special modifier'],
      sockets: 'S S',
      runes: ['Iron Rune', 'Iron Rune'],
    });
    expect(result.explicits).toEqual([
      '{crafted}+15 to maximum Life',
      '{crafted}+35 to maximum Mana',
      'Special modifier',
    ]);
    expect(result.sockets).toBe('S S');
    expect(result.runes).toEqual(['Iron Rune', 'Iron Rune']);
    expect(result.name.startsWith('Crafted ')).toBe(true);
  });
  it('replaces native base implicits with corruption and retains non-base enchantments', () => {
    const result = buildCraftedRareItem({
      baseName: 'Leather Belt',
      baseEntry: belt,
      slot: 'Belt',
      quality: 20,
      affixes: [],
      preservedImplicits: ['+30 to maximum Life', 'Enchant: Special modifier'],
      corruptedImplicit: {
        familyId: 'corrupted:res',
        tierId: 'c1',
        group: 'res',
        template: '+(10-20)% to Fire Resistance',
        tags: [],
        roll: 100,
      },
    });
    expect(result.corrupted).toBe(true);
    expect(result.implicits).toEqual(['Enchant: Special modifier', '+20% to Fire Resistance']);
  });
  it('distinguishes intentionally empty loaded implicits from default fresh implicits', () => {
    const common = {
      baseName: 'Leather Belt',
      baseEntry: belt,
      slot: 'Belt' as const,
      quality: 20,
      affixes: [],
    };
    expect(buildCraftedRareItem(common).implicits).toEqual([belt.implicit]);
    expect(buildCraftedRareItem({ ...common, preservedImplicits: [] }).implicits).toEqual([]);
  });
});

describe('loading equipped items without losing stats', () => {
  it('hydrates official affixes and preserves unmatched lines, sockets, duplicate runes, quality and catalysts', () => {
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    const match = vi
      .spyOn(data, 'matchItemModLineToCraftFamily')
      .mockImplementation((line) =>
        line === '+105 to maximum Life'
          ? { family: life, tier: life.tiers[0]!, roll: 50, crafted: false }
          : null,
      );
    const loaded = loadEquippedItemIntoWorkbench({ ...item, catalyst: 'Prismatic' }, 'poe2', 'Belt', belt);
    expect(loaded.prefixes).toHaveLength(3);
    expect(loaded.suffixes).toEqual([null, null, null]);
    expect(loaded.prefixes[0]).toMatchObject({
      familyId: life.id,
      tierId: 'life1',
      roll: 50,
    });
    expect(loaded.preservedCustomExplicits).toEqual(['Special modifier with no craft family']);
    expect(loaded).toMatchObject({
      quality: 12,
      catalyst: 'Prismatic',
      catalystQuality: 15,
      preservedSockets: 'S S',
      preservedRunes: ['Iron Rune', 'Iron Rune'],
      sourceItemName: 'Test Belt',
    });
    expect(loaded.preservedImplicits).toEqual(item.implicits);
    expect(match).toHaveBeenCalledWith('+105 to maximum Life', {
      game: 'poe2',
      slot: 'Belt',
      baseEntry: belt,
    });
    expect(loaded.preservedRunes).not.toBe(item.runes);
  });
  it('loads legacy fallback matches before official data is available', () => {
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(false);
    vi.spyOn(data, 'matchItemModLineToCraftFamily').mockReturnValue(null);
    const loaded = loadEquippedItemIntoWorkbench(
      {
        ...item,
        catalyst: '',
        explicits: [
          '+85 to maximum Life',
          '{crafted}+45% to Fire Resistance',
          '+99999 to maximum Life',
        ],
      },
      'poe1',
      'Belt',
    );
    expect(loaded.prefixes[0]?.defId).toBe('xp_life');
    expect(loaded.suffixes[0]).toMatchObject({
      defId: 'xs_fire_res',
      crafted: true,
    });
    expect(loaded.preservedCustomExplicits).toEqual(['+99999 to maximum Life']);
  });
  it('auto-expands slots for extra distinct affixes up to 6 while preserving duplicate groups and 7th+ overflow', () => {
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'matchItemModLineToCraftFamily').mockImplementation((line) => ({
      family: {
        ...life,
        id: line,
        group: line === '+106 to maximum Life' ? '+105 to maximum Life' : line,
      },
      tier: life.tiers[0]!,
      roll: 50,
      crafted: false,
    }));
    const loaded = loadEquippedItemIntoWorkbench(
      {
        ...item,
        catalyst: '',
        explicits: [
          '+105 to maximum Life',
          '+106 to maximum Life',
          '+107 to maximum Life',
          '+108 to maximum Life',
          '+109 to maximum Life',
          '+104 to maximum Life',
          '+103 to maximum Life',
          '+102 to maximum Life',
        ],
      },
      'poe2',
      'Belt',
    );
    expect(loaded.prefixes).toHaveLength(MAX_WORKBENCH_AFFIX_SLOTS);
    expect(loaded.prefixes.filter(Boolean)).toHaveLength(6);
    expect(loaded.preservedCustomExplicits).toEqual([
      '+106 to maximum Life',
      '+102 to maximum Life',
    ]);
    // Crafting a 4+ prefix item retains all expanded prefixes instead of silently truncating at 3
    const crafted = buildCraftedRareItem({
      baseName: item.baseName,
      slot: 'Belt',
      quality: 0,
      affixes: loaded.prefixes.filter((a): a is NonNullable<typeof a> => a !== null),
    });
    expect(crafted.explicits).toHaveLength(6);
  });

  it('parses base Prefix/Suffix cap implicits (including escaped \\n) and expands/shrinks slots dynamically', () => {
    const duskRing: BaseItemStatsEntry = {
      itemType: 'Ring',
      implicit: '+1 Prefix Modifier allowed\\n-1 Suffix Modifier allowed',
    };
    const compositeRing: BaseItemStatsEntry = {
      itemType: 'Ring',
      implicit: '+3 Prefix Modifiers allowed\n-3 Suffix Modifiers allowed',
    };
    expect(getBaseAffixSlotLimits(duskRing)).toEqual({ prefixes: 4, suffixes: 2 });
    expect(getBaseAffixSlotLimits(compositeRing)).toEqual({ prefixes: 6, suffixes: 0 });
    expect(getBaseAffixSlotLimits(duskRing, ['+10% to Fire Resistance'])).toEqual({
      prefixes: 3,
      suffixes: 3,
    });

    // Dynamic slot append & remove helpers
    let slots = [createActiveAffixFromFamily(life, 0), null, null];
    slots = appendWorkbenchSlot(slots);
    expect(slots).toHaveLength(4);
    slots = setSlotAffix(slots, 3, createActiveAffixFromFamily(life, 1));
    expect(slots[3]?.tierId).toBe('life2');
    for (let i = 0; i < 5; i++) slots = appendWorkbenchSlot(slots);
    expect(slots).toHaveLength(MAX_WORKBENCH_AFFIX_SLOTS);
    slots = removeWorkbenchSlot(slots, 5, 3);
    expect(slots).toHaveLength(5);
    expect(removeWorkbenchSlot([null, null, null], 2, 3)).toHaveLength(3);
  });
  it('claims multi-line hybrids once and keeps independent rolls exact across crafting and tier changes', () => {
    const hybrid: CraftModFamily = {
      ...life,
      tiers: [
        {
          id: 'hybrid1',
          tier: 1,
          ilvl: 84,
          template: '+(100-110) to maximum Life\n+(40-50) to maximum Mana',
        },
        {
          id: 'hybrid2',
          tier: 2,
          ilvl: 60,
          template: '+(80-90) to maximum Life\n+(20-30) to maximum Mana',
        },
      ],
    };
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'queryCraftModFamilies').mockImplementation(({ kind }) =>
      kind === 'prefix' ? [hybrid] : [],
    );
    const source = {
      ...item,
      catalyst: '',
      explicits: ['+105 to maximum Life', '+49 to maximum Mana'],
    };
    const loaded = loadEquippedItemIntoWorkbench(source, 'poe2', 'Belt');
    expect(loaded.prefixes.filter(Boolean)).toHaveLength(1);
    expect(loaded.preservedCustomExplicits).toEqual([]);
    const rerolled = switchAffixTier(loaded.prefixes[0]!, hybrid, 'hybrid2');
    expect(rerolled.roll).toBe(70);
    expect(
      buildCraftedRareItem({
        baseName: item.baseName,
        slot: 'Belt',
        quality: 0,
        affixes: [loaded.prefixes[0]!],
      }).explicits,
    ).toEqual(source.explicits);
    expect(
      buildCraftedRareItem({
        baseName: item.baseName,
        slot: 'Belt',
        quality: 0,
        affixes: [rerolled],
      }).explicits,
    ).toEqual(['+87 to maximum Life', '+27 to maximum Mana']);
    const incomplete = loadEquippedItemIntoWorkbench(
      { ...source, explicits: ['+105 to maximum Life'] },
      'poe2',
      'Belt',
    );
    expect(incomplete.prefixes.filter(Boolean)).toHaveLength(0);
    expect(incomplete.preservedCustomExplicits).toEqual(['+105 to maximum Life']);

    const mixedProvenance = ['{fractured}+105 to maximum Life', '+49 to maximum Mana'];
    const mixed = loadEquippedItemIntoWorkbench(
      { ...source, explicits: mixedProvenance },
      'poe2',
      'Belt',
    );
    expect(mixed.prefixes.filter(Boolean)).toHaveLength(0);
    expect(mixed.preservedCustomExplicits).toEqual(mixedProvenance);
  });
  it('recognizes corruption only on corrupted items and preserves other implicits', () => {
    const corrupted: CraftModFamily = {
      ...life,
      id: 'corrupt',
      pool: 'corrupted',
      kind: 'corrupted',
    };
    const matcher = vi
      .spyOn(data, 'matchItemModLineToCraftFamily')
      .mockImplementation((line, opts) =>
        opts.kind === 'corrupted' && line === '+105 to maximum Life'
          ? {
              family: corrupted,
              tier: life.tiers[0]!,
              roll: 50,
              crafted: false,
            }
          : null,
      );
    const source = {
      ...item,
      corrupted: true,
      explicits: [],
      implicits: ['Enchant: extra', '+105 to maximum Life'],
    };
    const loaded = loadEquippedItemIntoWorkbench(source, 'poe2', 'Belt');
    expect(loaded.corruptedImplicit).toMatchObject({
      familyId: 'corrupt',
      roll: 50,
    });
    expect(loaded.preservedImplicits).toEqual(['Enchant: extra']);
    matcher.mockClear();
    expect(
      loadEquippedItemIntoWorkbench({ ...source, corrupted: false }, 'poe2', 'Belt')
        .preservedImplicits,
    ).toEqual(source.implicits);
    expect(matcher).not.toHaveBeenCalled();
  });
});

describe('slot-specific bilingual base search', () => {
  const bases = [
    { name: 'Leather Belt', entry: belt },
    { name: 'Gold Ring', entry: { itemType: 'Ring' } },
    { name: 'Iron Hat', entry: { itemType: 'Helmet', armour: { armour: 10 } } },
    {
      name: 'Iron Boots',
      entry: { itemType: 'Boots', armour: { armour: 10 } },
    },
  ];
  it('uses exact slot metadata and searches localized and English labels case-insensitively', () => {
    const label = (name: string) => (name === 'Leather Belt' ? '皮革腰带' : name);
    for (const query of ['', 'leATHER', '腰带'])
      expect(
        filterBasesForWorkbenchSlot(bases, 'Belt', 'poe2', query, 'zh-CN', label).map(
          (base) => base.name,
        ),
      ).toEqual(['Leather Belt']);
    expect(
      filterBasesForWorkbenchSlot(bases, 'Helmet', 'poe1', '', 'en', (name) => name).map(
        (base) => base.name,
      ),
    ).toEqual(['Iron Hat']);
    expect(filterBasesForWorkbenchSlot(bases, 'Belt', 'poe2', 'Ring', 'en', label)).toEqual([]);
    expect(
      filterBasesForWorkbenchSlot(bases, 'Belt', 'poe2', '腰帶', 'zh-TW', () => '皮革腰帶'),
    ).toHaveLength(1);
  });
  it('falls back only for legacy entries without slot metadata', () => {
    const legacy = [
      { name: 'Legacy Ring', entry: {} },
      { name: 'Legacy Armour', entry: { armour: { armour: 10 } } },
    ];
    expect(filterBasesForWorkbenchSlot(legacy, 'Belt', 'poe1', '', 'en', (name) => name)).toEqual([
      legacy[0],
    ]);
    expect(filterBasesForWorkbenchSlot(bases, 'Gloves', 'poe2', '', 'en', (name) => name)).toEqual(
      [],
    );
  });
  it('classifies PoE 1 & PoE 2 weapon/offhand/armour subtypes accurately and filters by subtype + implicit + multi-token search', () => {
    const richBases: Array<{ name: string; entry: BaseItemStatsEntry }> = [
      {
        name: 'Dueling Wand',
        entry: {
          itemType: 'Wand',
          craftTags: ['wand', 'one_hand_weapon', 'weapon'],
          implicit: 'Grants Skill: Spellslinger',
        },
      },
      {
        name: 'Sinister Quarterstaff',
        entry: {
          itemType: 'Quarterstaff',
          craftTags: ['warstaff', 'two_hand_weapon', 'weapon'],
          weapon: {
            physicalMin: 40,
            physicalMax: 84,
            attacksPerSecond: 1.4,
            critChance: 10,
            weaponType: 'Quarterstaff',
            twoHanded: true,
          },
          implicit: '+(10-14)% to Chaos Resistance',
        },
      },
      {
        name: 'Titanium Spirit Shield',
        entry: {
          itemType: 'Shield',
          craftTags: ['armour', 'focus', 'int_armour', 'shield'],
          armour: { energyShield: 77, blockChance: 25 },
        },
      },
      {
        name: 'Antler Focus',
        entry: {
          itemType: 'Focus',
          craftTags: ['armour', 'focus', 'int_armour'],
          armour: { energyShield: 54 },
        },
      },
      {
        name: 'Plated Buckler',
        entry: {
          itemType: 'Shield',
          craftTags: ['armour', 'buckler', 'dex_armour', 'shield'],
          armour: { evasion: 140, blockChance: 20 },
        },
      },
      {
        name: 'Sacramental Robe',
        entry: {
          itemType: 'Body Armour',
          craftTags: ['armour', 'body_armour', 'int_armour'],
          armour: { energyShield: 210 },
        },
      },
      {
        name: 'Runic Crown',
        entry: {
          itemType: 'Helmet',
          craftTags: ['armour', 'helmet', 'ward_armour'],
          armour: { ward: 189 },
        },
      },
      {
        name: 'Amethyst Ring',
        entry: {
          itemType: 'Ring',
          craftTags: ['ring'],
          implicit: '+(17-23)% to Chaos Resistance',
        },
      },
    ];
    const label = (name: string) =>
      ({
        'Dueling Wand': '决斗法杖',
        'Sinister Quarterstaff': '邪恶节杖',
        'Titanium Spirit Shield': '钛金灵盾',
        'Antler Focus': '鹿角法器',
        'Plated Buckler': '嵌板轻盾',
        'Sacramental Robe': '圣礼长袍',
        'Runic Crown': '符文之冠',
        'Amethyst Ring': '紫晶戒指',
      })[name] ?? name;

    // PoE 1 Spirit Shield with both `shield` & `focus` tags stays `shield`; PoE 2 Antler Focus is `focus`; Buckler is `buckler`.
    for (const itemType of ['Targe', 'Crest Shield', 'Tower Shield']) {
      expect(getBaseSubtypeKey({ itemType }, 'Weapon 2')).toBe('shield');
    }
    expect(getBaseSubtypeKey(richBases[2]!.entry, 'Weapon 2')).toBe('shield');
    expect(getBaseSubtypeKey(richBases[3]!.entry, 'Weapon 2')).toBe('focus');
    expect(getBaseSubtypeKey(richBases[4]!.entry, 'Weapon 2')).toBe('buckler');
    expect(getBaseSubtypeKey(richBases[1]!.entry, 'Weapon 1')).toBe('quarterstaff');
    expect(getBaseSubtypeKey(richBases[5]!.entry, 'Body Armour')).toBe('es');
    expect(getBaseSubtypeKey(richBases[6]!.entry, 'Helmet')).toBe('ward');
    expect(getBaseSubtypeKey(richBases[7]!.entry, 'Ring 1')).toBeNull();
    // Tag-only weapon fallbacks when itemType metadata is absent
    expect(getBaseSubtypeKey({ craftTags: ['sceptre', 'weapon'] }, 'Weapon 1')).toBe('sceptre');
    expect(getBaseSubtypeKey({ craftTags: ['spear', 'weapon'] }, 'Weapon 1')).toBe('spear');
    expect(getBaseSubtypeKey({ craftTags: ['flail', 'weapon'] }, 'Weapon 1')).toBe('flail');

    // Subtype labels across trilingual locales
    expect(getBaseSubtypeLabel('quarterstaff', 'zh-CN')).toBe('节杖');
    expect(getBaseSubtypeLabel('quarterstaff', 'zh-TW')).toBe('細杖');
    expect(getBaseSubtypeLabel('quarterstaff', 'en')).toBe('Quarterstaff');
    expect(getBaseSubtypeLabel('buckler', 'zh-TW')).toBe('輕盾');

    // Subtype filtering + synonym/implicit/multi-token search
    expect(
      filterBasesForWorkbenchSlot(richBases, 'Weapon 1', 'poe2', '细杖 混沌', 'zh-CN', label).map(
        (b) => b.name,
      ),
    ).toEqual(['Sinister Quarterstaff']);
    expect(
      filterBasesForWorkbenchSlot(richBases, 'Weapon 2', 'poe2', '', 'zh-CN', label, 'focus').map(
        (b) => b.name,
      ),
    ).toEqual(['Antler Focus']);
    expect(
      filterBasesForWorkbenchSlot(richBases, 'Weapon 2', 'poe2', '轻盾', 'zh-CN', label).map(
        (b) => b.name,
      ),
    ).toEqual(['Plated Buckler']);
    expect(
      filterBasesForWorkbenchSlot(richBases, 'Body Armour', 'poe2', '护盾', 'zh-CN', label).map(
        (b) => b.name,
      ),
    ).toEqual(['Sacramental Robe']);
    expect(
      filterBasesForWorkbenchSlot(richBases, 'Ring 1', 'poe2', '混沌抗性', 'zh-CN', label).map(
        (b) => b.name,
      ),
    ).toEqual(['Amethyst Ring']);
    // Cross-locale implicit search: Chinese implicit queries work even when UI locale is 'en' or the opposite Chinese dialect
    for (const uiLocale of ['en', 'zh-CN', 'zh-TW'] as const) {
      expect(
        filterBasesForWorkbenchSlot(richBases, 'Ring 1', 'poe2', '混沌抗性', uiLocale, label).map(
          (b) => b.name,
        ),
      ).toEqual(['Amethyst Ring']);
    }

    // Subtype option list omits null accessory groups and orders offhands cleanly
    expect(listBaseSubtypeOptions([richBases[7]!], 'Ring 1', 'zh-CN')).toEqual([]);
    const w2Bases = filterBasesForWorkbenchSlot(richBases, 'Weapon 2', 'poe2', '', 'zh-CN', label);
    expect(listBaseSubtypeOptions(w2Bases, 'Weapon 2', 'zh-CN').map((o) => o.key)).toEqual([
      'shield',
      'buckler',
      'focus',
      'wand',
    ]);
  });

  it('formats concise base stat and cleaned implicit summaries without leaking variant/unscalable markup', () => {
    const lamentSummary = formatBaseItemSummary(
      {
        itemType: 'Amulet',
        implicit: [
          '-1 Prefix Modifier allowed',
          '{variant:1}Grants Skill: Level (1-20) Arctic Armour',
          '{variant:2}Grants Skill: Level (1-20) Herald of Ash',
          '{variant:3}Grants Skill: Level (1-20) Herald of Ice',
        ].join('\n'),
      },
      'zh-CN',
    );
    expect(lamentSummary.implicit).not.toMatch(/\{variant:|{unscalable}|\[[^|\]]+\|[^\]]+\]/);
    expect(lamentSummary.implicit).toContain('(+2)');

    const weaponSummary = formatBaseItemSummary(
      {
        itemType: 'Quarterstaff',
        weapon: {
          physicalMin: 40,
          physicalMax: 84,
          elementalDamage: { Lightning: [6, 92] },
          attacksPerSecond: 1.4,
          critChance: 10,
          weaponType: 'Quarterstaff',
          twoHanded: true,
        },
        implicit: '{unscalable}+(10-14)% to [Chaos|Chaos Resistance]',
      },
      'en',
    );
    expect(weaponSummary.stats).toBe('Phys 40-84 · Light 6-92 · 1.4/s · 10% Crit');
    expect(weaponSummary.implicit).not.toMatch(/\{unscalable}|\[[^|\]]+\|[^\]]+\]/);
  });

  it('keeps official PoE 1 & PoE 2 base subtypes accurate with zero markup leaks in summaries', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      loadOfficialWorkbenchFixtures(game);
      const allOfficial = data.listBaseItemsForGame(game);
      const w1 = filterBasesForWorkbenchSlot(allOfficial, 'Weapon 1', game, '', 'zh-CN', (n) => n);
      const w2 = filterBasesForWorkbenchSlot(allOfficial, 'Weapon 2', game, '', 'zh-CN', (n) => n);
      const body = filterBasesForWorkbenchSlot(allOfficial, 'Body Armour', game, '', 'zh-CN', (n) => n);
      expect(listBaseSubtypeOptions(w1, 'Weapon 1', 'zh-CN').length).toBeGreaterThanOrEqual(8);
      expect(listBaseSubtypeOptions(body, 'Body Armour', 'zh-CN').length).toBeGreaterThanOrEqual(6);

      const w2Keys = listBaseSubtypeOptions(w2, 'Weapon 2', 'zh-CN').map((o) => o.key);
      expect(w2Keys).toContain('shield');
      expect(w2Keys).toContain('quiver');
      if (game === 'poe1') {
        expect(w2Keys).not.toContain('focus');
      } else {
        expect(w2Keys).toContain('focus');
        expect(w2Keys).toContain('buckler');
        // Cross-dialect search: CN query `裂隙` still matches Breach Ring even when displayed in zh-TW or EN
        const breachMatches = filterBasesForWorkbenchSlot(
          allOfficial,
          'Ring 1',
          'poe2',
          '裂隙',
          'zh-TW',
          (n) => (n === 'Breach Ring' ? '裂痕戒指' : n),
        );
        expect(breachMatches.some((b) => b.name === 'Breach Ring')).toBe(true);
      }

      for (const base of allOfficial) {
        for (const loc of ['en', 'zh-CN', 'zh-TW'] as const) {
          const summary = formatBaseItemSummary(base.entry, loc);
          expect(summary.implicit).not.toMatch(/\{(?:variant|unscalable|tags|range|crafted)/i);
          expect(summary.implicit).not.toMatch(/\[[^|\]]+\|[^\]]+\]/);
          expect(summary.implicit).not.toContain('\\n');
        }
      }
      if (game === 'poe2') {
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Dusk Ring', 0, 'poe2'))).toEqual({
          prefixes: 4,
          suffixes: 2,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Gloam Ring', 0, 'poe2'))).toEqual({
          prefixes: 2,
          suffixes: 4,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Penumbra Ring', 0, 'poe2'))).toEqual({
          prefixes: 5,
          suffixes: 1,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Tenebrous Ring', 0, 'poe2'))).toEqual({
          prefixes: 1,
          suffixes: 5,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Absent Amulet', 0, 'poe2'))).toEqual({
          prefixes: 2,
          suffixes: 2,
        });
        // Cross-dialect implicit search on Penumbra Ring works in EN, zh-CN, and zh-TW UI
        for (const uiLocale of ['en', 'zh-CN', 'zh-TW'] as const) {
          for (const query of ['允许的前缀', '允許的前綴', '+2 Prefix']) {
            const matches = filterBasesForWorkbenchSlot(
              allOfficial,
              'Ring 1',
              'poe2',
              query,
              uiLocale,
              (n) => n,
            );
            expect(matches.some((b) => b.name === 'Penumbra Ring')).toBe(true);
          }
        }
        // Variant 2+ implicit lines (e.g. Lament Amulet Herald of Ash) remain searchable
        const lamentHits = filterBasesForWorkbenchSlot(
          allOfficial,
          'Amulet',
          'poe2',
          'Herald of Ash',
          'en',
          (n) => n,
        );
        expect(lamentHits.some((b) => b.name === 'Lament Amulet')).toBe(true);

        // Crafting multi-variant bases (Absent / Lament / Portent Amulet) emits only 1 active variant
        // skill without `{variant:N}` tags and preserves all implicits across PoB text round-trip.
        for (const [amuletName, expectedImplicits] of [
          ['Absent Amulet', 3],
          ['Lament Amulet', 2],
          ['Portent Amulet', 2],
        ] as const) {
          const baseEntry = data.getBaseItemStats(amuletName, 0, 'poe2');
          const crafted = buildCraftedRareItem({
            baseName: amuletName,
            baseEntry,
            slot: 'Amulet',
            quality: 20,
            affixes: [],
          });
          expect(crafted.implicits).toHaveLength(expectedImplicits);
          expect(crafted.implicits.join('\n')).not.toMatch(/\{variant:|\{unscalable\}|\\n/);
          const roundTrip = parseItemText(formatItemToPobText(crafted, 'poe2'), 'rt-amulet', 'poe2');
          expect(roundTrip?.implicits).toEqual(
            crafted.implicits.map((line) => interpolateAffixTemplate(line, 50)),
          );
        }
      } else {
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Cogwork Ring', 0, 'poe1'))).toEqual({
          prefixes: 2,
          suffixes: 4,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Composite Ring', 0, 'poe1'))).toEqual({
          prefixes: 6,
          suffixes: 0,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Ratcheting Ring', 0, 'poe1'))).toEqual({
          prefixes: 0,
          suffixes: 6,
        });
        expect(getBaseAffixSlotLimits(data.getBaseItemStats('Simplex Amulet', 0, 'poe1'))).toEqual({
          prefixes: 1,
          suffixes: 2,
        });
      }
    }
  });
});

describe('workbench rendering contract', () => {
  it('accepts a load request only for the originally selected slot and item', () => {
    const request = { id: 1, slot: 'Belt', itemId: item.id } as const;
    expect(matchesLoadEquippedRequest(request, 'Belt', item.id)).toBe(true);
    expect(matchesLoadEquippedRequest(request, 'Ring 1', item.id)).toBe(false);
    expect(matchesLoadEquippedRequest(request, 'Belt', 'replacement')).toBe(false);
    expect(matchesLoadEquippedRequest(request, 'Belt', undefined)).toBe(false);
    expect(matchesLoadEquippedRequest(null, 'Belt', item.id)).toBe(false);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)(
    'localizes wrapped sentences and separate hybrid stats in %s',
    (locale) => {
      const wrapped = '(15-25)% chance when collecting an Elemental Infusion to gain an';
      const continuation = 'additional Elemental Infusion of the same type';
      expect(localizeWorkbenchPreview(wrapped + '\n' + continuation, locale)).toBe(
        localizeStatLine(wrapped + ' ' + continuation, locale),
      );
      const spirit = '37% increased Spirit';
      const mana = '+44 to maximum Mana';
      expect(localizeWorkbenchPreview(spirit + '\n' + mana, locale)).toBe(
        [spirit, mana].map((line) => localizeStatLine(line, locale)).join(' / '),
      );
    },
  );

  it.each(['poe1', 'poe2'] as const)(
    'renders six fixed slots, separate corruption and game pools for %s',
    (game) => {
      const previous = useWebPobStore.getState();
      vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
        ...previous,
        build: data.getSampleBuild(game),
        locale: 'en',
      });
      const html = renderToStaticMarkup(
        createElement(RareWorkbenchPanel, {
          selectedSlot: 'Belt',
          allBases: [
            { name: 'Leather Belt', entry: belt },
            { name: 'Gold Ring', entry: { itemType: 'Ring' } },
          ],
          onEquipped: () => {},
          equippedItem: item,
          compact: true,
        }),
      );
      expect(html.match(/data-testid="workbench-prefix-slot-[012]"/g)).toHaveLength(3);
      expect(html.match(/data-testid="workbench-suffix-slot-[012]"/g)).toHaveLength(3);
      for (const id of [
        'rare-workbench',
        'workbench-base-picker',
        'workbench-base-summary',
        'workbench-prefix-list',
        'workbench-suffix-list',
        'workbench-equip-btn',
        'workbench-corrupted-slot',
        'workbench-load-equipped-btn',
      ]) {
        expect(html).toContain(`data-testid="${id}"`);
      }
      expect(html).toContain('data-testid="workbench-add-prefix-slot"');
      expect(html).toContain('data-testid="workbench-add-suffix-slot"');
      expect(html).toContain('data-base-name="Leather Belt"');
      expect(html).toContain('data-base-count="1"');
      expect(html).not.toContain('data-testid="workbench-base-select"');
      expect(html).toContain('(1 bases)');
      expect(html).not.toContain('xl:grid-cols-2');
      expect(html).toContain(game === 'poe1' ? 'value="crafted"' : 'value="abyss"');
      expect(html).not.toContain(game === 'poe1' ? 'value="abyss"' : 'value="crafted"');
      expect(html).not.toContain('value="corrupted"');
    },
  );
  it('renders localized base subtype badge and stats summary on the searchable base picker trigger', () => {
    const previous = useWebPobStore.getState();
    vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
      ...previous,
      build: data.getSampleBuild('poe2'),
      locale: 'zh-CN',
    });
    const html = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Weapon 1',
        allBases: [
          {
            name: 'Sinister Quarterstaff',
            entry: {
              itemType: 'Quarterstaff',
              craftTags: ['warstaff', 'two_hand_weapon', 'weapon'],
              weapon: {
                physicalMin: 40,
                physicalMax: 84,
                attacksPerSecond: 1.4,
                critChance: 10,
                weaponType: 'Quarterstaff',
                twoHanded: true,
              },
            },
          },
          {
            name: 'Dueling Wand',
            entry: {
              itemType: 'Wand',
              craftTags: ['wand', 'one_hand_weapon', 'weapon'],
            },
          },
        ],
        onEquipped: () => {},
        compact: true,
      }),
    );
    expect(html).toContain('data-testid="workbench-base-picker"');
    expect(html).toContain('data-base-count="2"');
    expect(html).toContain('节杖');
    expect(html).toContain('物理 40-84');
  });
  it('renders base-specific expanded Prefix/Suffix counts for PoE 2 Penumbra Ring (5P/1S) and PoE 1 Composite Ring (6P/0S)', () => {
    const previous = useWebPobStore.getState();
    vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
      ...previous,
      build: data.getSampleBuild('poe2'),
      locale: 'zh-CN',
    });
    const penumbraHtml = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Ring 1',
        allBases: [
          {
            name: 'Penumbra Ring',
            entry: {
              itemType: 'Ring',
              craftTags: ['ring'],
              implicit: '+2 Prefix Modifiers allowed\n-2 Suffix Modifiers allowed',
            },
          },
        ],
        onEquipped: () => {},
        compact: true,
      }),
    );
    expect(penumbraHtml.match(/data-testid="workbench-prefix-slot-\d+"/g)).toHaveLength(5);
    expect(penumbraHtml.match(/data-testid="workbench-suffix-slot-\d+"/g)).toHaveLength(1);
    expect(penumbraHtml).toContain('data-testid="workbench-prefix-base-cap"');
    expect(penumbraHtml).toContain('基底 5');
    expect(penumbraHtml).toContain('data-testid="workbench-add-prefix-slot"');

    vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
      ...previous,
      build: data.getSampleBuild('poe1'),
      locale: 'en',
    });
    const compositeHtml = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Ring 1',
        allBases: [
          {
            name: 'Composite Ring',
            entry: {
              itemType: 'Ring',
              craftTags: ['ring'],
              implicit: '+3 Prefix Modifiers allowed\n-3 Suffix Modifiers allowed',
            },
          },
        ],
        onEquipped: () => {},
        compact: true,
      }),
    );
    expect(compositeHtml.match(/data-testid="workbench-prefix-slot-\d+"/g)).toHaveLength(6);
    expect(compositeHtml.match(/data-testid="workbench-suffix-slot-\d+"/g)).toBeNull();
    expect(compositeHtml).not.toContain('data-testid="workbench-add-prefix-slot"');
    expect(compositeHtml).toContain('data-testid="workbench-add-suffix-slot"');
    expect(compositeHtml).toContain('allows 0 suffixes by default');
  });
  it('shows official tier choices on the right of filled slots', () => {
    const previous = useWebPobStore.getState();
    vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
      ...previous,
      build: data.getSampleBuild('poe2'),
      locale: 'en',
    });
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'queryCraftModFamilies').mockImplementation(({ kind }) =>
      kind === 'prefix' ? [{ ...life, id: 'xp_life' }] : [],
    );
    const html = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Belt',
        allBases: [{ name: 'Leather Belt', entry: belt }],
        onEquipped: () => {},
      }),
    );
    expect(html).toContain('data-testid="workbench-slot-tier-prefix-0"');
    expect(html).toContain('value="life3"');
    expect(html).toContain('T3 · (60-70) (Lv.44)');
    expect(html).toContain('xl:grid-cols-2');
  });
  it('hydrates official base-specific T1 defaults via getDefaultSlotsForBase so tier selectors are ready immediately', () => {
    const bootsBase: BaseItemStatsEntry = {
      itemType: 'Boots',
      craftTags: ['boots', 'armour', 'dex_armour'],
      armour: { evasion: 180 },
    };
    const moveSpeed: CraftModFamily = {
      id: 'base:prefix:MovementVelocity',
      pool: 'base',
      kind: 'prefix',
      group: 'MovementVelocity',
      weightKeys: ['boots'],
      modTags: ['speed'],
      tiers: [
        { id: 'ms1', tier: 1, ilvl: 82, template: '(30-35)% increased Movement Speed' },
        { id: 'ms2', tier: 2, ilvl: 65, template: '(20-25)% increased Movement Speed' },
      ],
    };
    const bootLife: CraftModFamily = {
      ...life,
      id: 'base:prefix:IncreasedLife',
      group: 'IncreasedLife',
      weightKeys: ['boots'],
    };
    const bootFire: CraftModFamily = {
      id: 'base:suffix:FireResistance',
      pool: 'base',
      kind: 'suffix',
      group: 'FireResistance',
      weightKeys: ['boots'],
      modTags: ['resistance', 'elemental'],
      tiers: [
        { id: 'fr1', tier: 1, ilvl: 82, template: '+(42-48)% to Fire Resistance' },
      ],
    };
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(true);
    vi.spyOn(data, 'queryCraftModFamilies').mockImplementation(({ kind }) =>
      kind === 'prefix' ? [moveSpeed, bootLife] : kind === 'suffix' ? [bootFire] : [],
    );

    const defaults = getDefaultSlotsForBase('poe2', 'Boots', bootsBase);
    expect(defaults.prefixes[0]?.familyId).toBe('base:prefix:MovementVelocity');
    expect(defaults.prefixes[0]?.tierNumber).toBe(1);
    expect(defaults.prefixes[1]?.familyId).toBe('base:prefix:IncreasedLife');
    expect(defaults.prefixes[2]).toBeNull();
    expect(defaults.suffixes[0]?.familyId).toBe('base:suffix:FireResistance');
    expect(defaults.suffixes[1]).toBeNull();
  });
  it('honors a collapsed initial state without removing the bench root', () => {
    const html = renderToStaticMarkup(
      createElement(RareWorkbenchPanel, {
        selectedSlot: 'Belt',
        allBases: [{ name: 'Leather Belt', entry: belt }],
        onEquipped: () => {},
        defaultOpen: false,
      }),
    );
    expect(html).toContain('data-testid="rare-workbench"');
    expect(html).not.toContain('data-testid="workbench-prefix-list"');
  });
});

describe('loading real craft registry items', () => {
  it.each([
    ['poe1', 'Ring 1', 'Amethyst Ring', '{veiled}', '+25% to Fire and Chaos Resistances', { veiled: true }],
    ['poe2', 'Gloves', 'Runemastered Verisium Cuffs', '{bloodforged}', '+15 to Spirit', { bloodforged: true }],
    ['poe2', 'Gloves', 'Runemastered Verisium Cuffs', '{fractured}{bloodforged}',
      'Inflict Haunted for 6 seconds on Blinding an enemy', { fractured: true, bloodforged: true }],
    ['poe1', 'Ring 1', 'Amethyst Ring', '{veiled}', 'Custom Syndicate modifier', { veiled: true }],
    ['poe2', 'Ring 1', 'Gold Ring', '{forgemark:ConquerorsReforgeMaraketh}{forgemarkside:S}',
      'Has an unrevealed Bloodmark', { forgemarkId: 'ConquerorsReforgeMaraketh', forgemarkSide: 'S' }],
  ] as const)('keeps %s %s %s %s on load, equip, text export and XML import', (game, slot, base, tags, line, flags) => {
    loadOfficialWorkbenchFixtures(game);
    const adjacent = game === 'poe1' ? '{crafted}-7 to Total Mana Cost of Non-Channelling Skills' : '{fractured}+40 to maximum Life';
    const parsed = parseItemText([
      'Rarity: RARE', 'Test Item', base, 'Implicits: 0', tags + line, adjacent,
    ].join('\n'), 'imported', game)!;
    const { loaded, affixes, crafted } = buildLoadedItem(parsed, slot, game);
    if ('forgemarkId' in flags) {
      expect(loaded.suffixes[0]).toMatchObject({ ...flags, kind: 'suffix', template: line });
    } else if (line.startsWith('Custom')) {
      expect(loaded.preservedCustomExplicits).toContain(tags + line);
    } else if (line.includes('Haunted') || line.includes('Resistances')) {
      expect(affixes).toContainEqual(expect.objectContaining(flags));
    }
    expect(crafted.explicits).toContain(tags + line);
    expect(crafted.explicits).toContain(adjacent);
    expect(crafted.modLines).toContainEqual(expect.objectContaining({ ...flags, line, bucket: 'explicit' }));
    const build = data.createEmptyBuild(game);
    build.items[crafted.id] = crafted;
    build.equipped[slot] = crafted.id;
    const xml = buildToPobXml(build);
    for (const text of [crafted.rawText!, formatItemToPobText(crafted, game), xml]) {
      const exported = text.split('\n').find(row => row.includes(line))!;
      expect(exported).toContain(tags);
      expect(exported.split(tags)).toHaveLength(2);
    }
    const restored = xmlToBuild(xml);
    const item = restored.items[restored.equipped[slot]!]!;
    expect(buildLoadedItem(item, slot, game).crafted.explicits).toContain(tags + line);
    if (!('forgemarkId' in flags)) {
      expect(item.modLines).toContainEqual(expect.objectContaining({ ...flags, line }));
    }
  });

  it('recovers flags from structured metadata alone and keeps identical marks on their own sides', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const line = 'Has an unrevealed Bloodmark';
    const item = parseItemText(['Rarity: RARE', 'Test Item', 'Gold Ring', 'Implicits: 0', line].join('\n'), 'mark', 'poe2')!;
    const { loaded, crafted } = buildLoadedItem({
      ...item, rawText: undefined, explicits: [line, line, 'Custom modifier'],
      modLines: [
        { bucket: 'explicit', line, forgemarkId: 'ConquerorsReforgeMaraketh', forgemarkSide: 'S' },
        { bucket: 'explicit', line, forgemarkId: 'ConquerorsReforgeKarui', forgemarkSide: 'P' },
        { bucket: 'explicit', line: 'Custom modifier', bloodforged: true, fractured: true },
      ],
    }, 'Ring 1', 'poe2');
    expect(loaded.prefixes[0]?.forgemarkSide).toBe('P');
    expect(loaded.suffixes[0]?.forgemarkSide).toBe('S');
    expect(crafted.explicits).toEqual([
      '{forgemark:ConquerorsReforgeKarui}{forgemarkside:P}' + line,
      '{forgemark:ConquerorsReforgeMaraketh}{forgemarkside:S}' + line,
      '{fractured}{bloodforged}Custom modifier',
    ]);
  });

  it.each([['veiled', 'veiled'], ['bloodmarked', 'bloodforged']] as const)(
    'marks newly selected %s families and preserves the flag across tier switches', (pool, flag) => {
      const family = { ...life, pool };
      const affix = createActiveAffixFromFamily(family);
      expect(affix[flag]).toBe(true);
      const updated = switchAffixTier(affix, family, family.tiers[1]!.id);
      expect(serializeWorkbenchAffix(updated)).toBe(`{${flag}}+85 to maximum Life`);
    },
  );

  it('recovers a catalyst-scaled life roll and keeps it exact after PoB export and import', () => {
    loadOfficialWorkbenchFixtures('poe1');
    const parsed = parseItemText([
      'Rarity: RARE',
      'Test Ring',
      'Amethyst Ring',
      'Catalyst: Fertile',
      'CatalystQuality: 20',
      '{tags:life}+88 to maximum Life',
    ].join('\n'));
    expect(parsed?.explicits).toEqual(['+105 to maximum Life']);
    const { loaded, affixes, crafted } = buildLoadedItem(parsed!, 'Ring 1', 'poe1');
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(affixes).toHaveLength(1);
    expect(serializeWorkbenchAffix(affixes[0]!)).toBe('+88 to maximum Life');
    expect(crafted.explicits).toEqual(parsed!.explicits);
    const reparsed = parseItemText(formatItemToPobText(crafted, 'poe1'), undefined, 'poe1');
    expect(reparsed?.explicits).toEqual(parsed!.explicits);
    expect(crafted.catalyst).toBe('Fertile');
    expect(crafted.catalystQuality).toBe(20);
    expect(reparsed?.catalyst).toBe('Fertile');
    expect(reparsed?.catalystQuality).toBe(20);

    const special = { ...parsed!, explicits: ['+999 to maximum Life'] };
    const custom = buildLoadedItem(special, 'Ring 1', 'poe1');
    expect(custom.affixes).toEqual([]);
    expect(custom.loaded.preservedCustomExplicits).toEqual(special.explicits);
    expect(custom.crafted.explicits).toEqual(special.explicits);
  });

  it('loads the Rattling Sceptre spirit and mana hybrid into one prefix', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const sceptre: Item = {
      id: 'test-sceptre',
      name: 'Test Sceptre',
      baseName: 'Rattling Sceptre',
      slotType: 'Weapon 1',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['37% increased Spirit', '+44 to maximum Mana'],
    };
    const { loaded, affixes, crafted } = buildLoadedItem(sceptre, 'Weapon 1', 'poe2');
    expect(affixes).toHaveLength(1);
    expect(loaded.prefixes[0]?.tierId).toBe('LocalIncreasedSpiritAndMana7');
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(crafted.explicits).toEqual(sceptre.explicits);
  });

  it('loads a desecrated Sapphire Ring prefix with its provenance', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const ring: Item = {
      id: 'test-ring',
      name: 'Test Ring',
      baseName: 'Sapphire Ring',
      slotType: 'Ring 1',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['{desecrated}20% increased Attack Damage while on Low Life'],
    };
    const { loaded, crafted } = buildLoadedItem(ring, 'Ring 1', 'poe2');
    expect(loaded.prefixes[0]).toMatchObject({ pool: 'abyss', desecrated: true });
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(crafted.explicits).toEqual(ring.explicits);

    const fractured = buildLoadedItem({
      ...ring,
      explicits: ['{desecrated}{fractured}{tags:attack}20% increased Attack Damage while on Low Life'],
    }, 'Ring 1', 'poe2');
    expect(fractured.loaded.prefixes[0]).toMatchObject({ fractured: true, desecrated: true });
    expect(fractured.crafted.explicits).toEqual([
      '{desecrated}{fractured}20% increased Attack Damage while on Low Life',
    ]);
  });

  it('recovers crafted/desecrated/fractured provenance through the normal parseItemText import path', () => {
    loadOfficialWorkbenchFixtures('poe1');
    const poe1Parsed = parseItemText([
      'Rarity: RARE',
      'Bench Band',
      'Amethyst Ring',
      'Implicits: 1',
      '+20% to Chaos Resistance',
      '{crafted}+32% to Fire Resistance',
      '{fractured}+75 to maximum Life',
    ].join('\n'), 'poe1-prov', 'poe1');
    expect(poe1Parsed).not.toBeNull();
    // parseItemText strips brace tags from explicits, keeping them in rawText
    expect(poe1Parsed!.explicits).toEqual(['+32% to Fire Resistance', '+75 to maximum Life']);
    const poe1Res = buildLoadedItem(poe1Parsed!, 'Ring 1', 'poe1');
    expect(poe1Res.loaded.preservedCustomExplicits).toEqual([]);
    expect(poe1Res.loaded.suffixes[0]).toMatchObject({ pool: 'crafted', crafted: true });
    expect(poe1Res.loaded.prefixes[0]).toMatchObject({ fractured: true });
    expect(poe1Res.crafted.explicits).toContain('{crafted}+32% to Fire Resistance');
    expect(poe1Res.crafted.explicits).toContain('{fractured}+75 to maximum Life');

    // Re-importing the formatted PoB text still recovers provenance cleanly
    const reimported = parseItemText(formatItemToPobText(poe1Res.crafted, 'poe1'), 'poe1-rt', 'poe1');
    const poe1Rt = buildLoadedItem(reimported!, 'Ring 1', 'poe1');
    expect(poe1Rt.loaded.suffixes[0]).toMatchObject({ pool: 'crafted', crafted: true });
    expect(poe1Rt.loaded.prefixes[0]).toMatchObject({ fractured: true });

    loadOfficialWorkbenchFixtures('poe2');
    const poe2Parsed = parseItemText([
      'Rarity: RARE',
      'Abyss Band',
      'Sapphire Ring',
      'Implicits: 1',
      '+25% to Cold Resistance',
      '{desecrated}20% increased Attack Damage while on Low Life',
      '{fractured}+70 to maximum Life',
    ].join('\n'), 'poe2-prov', 'poe2');
    expect(poe2Parsed).not.toBeNull();
    const poe2Res = buildLoadedItem(poe2Parsed!, 'Ring 1', 'poe2');
    expect(poe2Res.loaded.preservedCustomExplicits).toEqual([]);
    expect(poe2Res.loaded.prefixes[0]).toMatchObject({ pool: 'abyss', desecrated: true });
    expect(poe2Res.loaded.prefixes[1]).toMatchObject({ fractured: true });
    expect(poe2Res.crafted.explicits).toContain('{desecrated}20% increased Attack Damage while on Low Life');
    expect(poe2Res.crafted.explicits).toContain('{fractured}+70 to maximum Life');
  });

  it('hydrates wrapped Antler Focus Abyss Elemental Infusion suffix after parseItemText joins the sentence', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const parsedFocus = parseItemText([
      'Rarity: RARE',
      'Infusion Focus',
      'Antler Focus',
      'Implicits: 0',
      '{desecrated}20% chance when collecting an Elemental Infusion to gain an',
      'additional Elemental Infusion of the same type',
    ].join('\n'), 'poe2-focus', 'poe2');
    expect(parsedFocus).not.toBeNull();
    expect(parsedFocus!.explicits).toEqual([
      '20% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type',
    ]);
    const { loaded, affixes, crafted } = buildLoadedItem(parsedFocus!, 'Weapon 2', 'poe2');
    expect(loaded.preservedCustomExplicits).toEqual([]);
    expect(affixes).toHaveLength(1);
    expect(loaded.suffixes[0]).toMatchObject({
      pool: 'abyss',
      group: 'ChanceToGainAdditionalInfusion',
      desecrated: true,
    });
    expect(crafted.explicits).toEqual([
      '{desecrated}20% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type',
    ]);
    // Verify Chinese previews have zero English fragments
    expect(localizeWorkbenchPreview(loaded.suffixes[0]!.template, 'zh-CN')).not.toMatch(/[A-Za-z]{3,}/);
    expect(localizeWorkbenchPreview(loaded.suffixes[0]!.template, 'zh-TW')).not.toMatch(/[A-Za-z]{3,}/);
  });

  it('hydrates catalyst-scaled ranged and fixed-value crafted affixes into the crafted pool without double-scaling', () => {
    loadOfficialWorkbenchFixtures('poe1');

    // 1. Legal PoE 1 Ring ranged craft (Master7: +(21-28)% Fire Res) under Prismatic Catalyst 20%
    const ringRanged = parseItemText([
      'Rarity: RARE',
      'Prismatic Bench Ring',
      'Amethyst Ring',
      'Catalyst: Prismatic',
      'CatalystQuality: 20',
      'Implicits: 1',
      '+20% to Chaos Resistance',
      '{crafted}{tags:resistance}+28% to Fire Resistance',
    ].join('\n'), 'poe1-cat-crafted-ring', 'poe1');
    expect(ringRanged?.explicits).toEqual(['+33% to Fire Resistance']);
    const ringRes = buildLoadedItem(ringRanged!, 'Ring 1', 'poe1');
    expect(ringRes.loaded.preservedCustomExplicits).toEqual([]);
    expect(ringRes.loaded.suffixes[0]).toMatchObject({
      pool: 'crafted',
      crafted: true,
      group: 'FireResistance',
    });
    expect(ringRes.crafted.explicits).toEqual(['{crafted}+33% to Fire Resistance']);
    expect(parseItemText(formatItemToPobText(ringRes.crafted, 'poe1'), 'poe1-cat-rt1', 'poe1')?.explicits).toEqual([
      '+33% to Fire Resistance',
    ]);

    // 2. Legal PoE 1 Ring fixed-value craft (-5 Mana Cost) under Fertile Catalyst 20% -> -6
    const ringFixed = parseItemText([
      'Rarity: RARE',
      'Fertile Bench Ring',
      'Amethyst Ring',
      'Catalyst: Fertile',
      'CatalystQuality: 20',
      'Implicits: 1',
      '+20% to Chaos Resistance',
      '{crafted}{tags:mana}Non-Channelling Skills have -5 to Total Mana Cost',
    ].join('\n'), 'poe1-cat-fixed-ring', 'poe1');
    expect(ringFixed?.explicits).toEqual(['Non-Channelling Skills have -6 to Total Mana Cost']);
    const fixedRes = buildLoadedItem(ringFixed!, 'Ring 1', 'poe1');
    expect(fixedRes.loaded.preservedCustomExplicits).toEqual([]);
    expect(fixedRes.loaded.prefixes[0]).toMatchObject({
      pool: 'crafted',
      crafted: true,
    });
    expect(fixedRes.crafted.explicits).toEqual([
      '{crafted}Non-Channelling Skills have -6 to Total Mana Cost',
    ]);
    expect(parseItemText(formatItemToPobText(fixedRes.crafted, 'poe1'), 'poe1-cat-rt2', 'poe1')?.explicits).toEqual([
      'Non-Channelling Skills have -6 to Total Mana Cost',
    ]);

    // 3. Legal PoE 1 Belt ranged craft (Master8: +(29-35)% Fire Res) under Prismatic Catalyst 20% -> +38%
    const beltCraft = parseItemText([
      'Rarity: RARE',
      'Prismatic Bench Belt',
      'Heavy Belt',
      'Catalyst: Prismatic',
      'CatalystQuality: 20',
      'Implicits: 1',
      '+30 to Strength',
      '{crafted}{tags:resistance}+32% to Fire Resistance',
    ].join('\n'), 'poe1-cat-crafted-belt', 'poe1');
    expect(beltCraft?.explicits).toEqual(['+38% to Fire Resistance']);
    const beltRes = buildLoadedItem(beltCraft!, 'Belt', 'poe1');
    expect(beltRes.loaded.preservedCustomExplicits).toEqual([]);
    expect(beltRes.loaded.suffixes[0]).toMatchObject({
      pool: 'crafted',
      crafted: true,
      group: 'FireResistance',
    });
    expect(beltRes.crafted.explicits).toEqual(['{crafted}+38% to Fire Resistance']);
    expect(parseItemText(formatItemToPobText(beltRes.crafted, 'poe1'), 'poe1-cat-rt3', 'poe1')?.explicits).toEqual([
      '+38% to Fire Resistance',
    ]);
  });
});

describe('PoE 2 Trap workbench filters', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('lists all 22 Trap bases only in the main hand in %s', locale => {
    loadOfficialWorkbenchFixtures('poe2');
    const all = data.listBaseItemsForGame('poe2');
    for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
      const eligible = filterBasesForWorkbenchSlot(all, slot, 'poe2', '', locale, name => name);
      const options = listBaseSubtypeOptions(eligible, slot, locale);
      if (slot === 'Weapon 2') {
        expect(options.find(option => option.key === 'trap')).toBeUndefined();
        expect(filterBasesForWorkbenchSlot(all, slot, 'poe2', '', locale, name => name, 'trap')).toEqual([]);
        continue;
      }
      expect(options.find(option => option.key === 'trap')).toEqual({
        key: 'trap', label: locale === 'en' ? 'Trap' : '陷阱', count: 22,
      });
      const traps = filterBasesForWorkbenchSlot(all, slot, 'poe2', '', locale, name => name, 'trap');
      expect(traps).toHaveLength(22);
      for (const base of traps) expect(base.entry.itemType).toBe('Trap');
      for (const query of ['trap', 'tool', '陷阱工具']) {
        expect(filterBasesForWorkbenchSlot(all, slot, 'poe2', query, locale, name => name, 'trap')).toHaveLength(22);
      }
    }
  });
});

describe('two-handed trap workbench innate skills', () => {
  it.each([
    ['Basket Trap', undefined, ['Grants Skill: Shrapnel Trap']],
    ['Conduit Trap', undefined, ['Grants Skill: Shrapnel Trap', 'Grants Skill: Level 20 Conduit']],
    ['Conduit Trap', 15, ['Grants Skill: Shrapnel Trap', 'Grants Skill: Level 15 Conduit']],
    ['Urn Trap', undefined, ['Grants Skill: Shrapnel Trap', 'Grants Skill: Level 20 Release Toxins']],
    ['Voltaic Trap', 99, ['Grants Skill: Shrapnel Trap', 'Grants Skill: Level 20 Conduit']],
    ['Amphora Trap', 0, ['Grants Skill: Shrapnel Trap', 'Grants Skill: Level 1 Release Toxins']],
  ] as const)('crafts %s at level %s, preserving innate grants through corruption and XML', (baseName, implicitSkillLevel, expected) => {
    loadOfficialWorkbenchFixtures('poe2');
    const baseEntry = data.getBaseItemStats(baseName, 0, 'poe2')!;
    expect(baseEntry.weapon?.twoHanded).toBe(true);
    expect(data.baseMatchesEquipmentSlot('Weapon 1', baseEntry, 'poe2', baseName)).toBe(true);
    expect(data.baseMatchesEquipmentSlot('Weapon 2', baseEntry, 'poe2', baseName)).toBe(false);
    for (const corrupt of [false, true]) {
      const crafted = buildCraftedRareItem({
        id: 'crafted-trap', baseName, slot: 'Weapon 1', quality: 20, affixes: [], baseEntry,
        implicitSkillLevel,
        ...(corrupt ? { corruptedImplicit: {
          familyId: 'synthetic-corruption', tierId: 'synthetic', group: 'life',
          template: '+10 to maximum Life', tags: ['life'], roll: 50,
        } } : {}),
      });
      expect(crafted.implicits).toEqual([...expected, ...(corrupt ? ['+10 to maximum Life'] : [])]);
      expect(crafted.implicits.join('\n')).not.toContain('(1-20)');
      const build = data.createEmptyBuild('poe2');
      build.skills = [];
      build.items = { [crafted.id]: crafted };
      build.equipped = { 'Weapon 1': crafted.id };
      const roundTripped = xmlToBuild(buildToPobXml(build));
      expect(roundTripped.items[roundTripped.equipped['Weapon 1']!]!.implicits).toEqual(crafted.implicits);
      expect(discoverGrantedSkills(roundTripped).map(grant => grant.skillNameRaw))
        .toEqual(expected.map(line => line.replace(/^Grants Skill: (?:Level \d+ )?/, '')));
    }
  });

  it.each(['Brazier Trap', "Arsonist's Trap", 'Clamping Trap'])('corruption removes the complete regular implicit of %s', baseName => {
    loadOfficialWorkbenchFixtures('poe2');
    const crafted = buildCraftedRareItem({
      baseName, baseEntry: data.getBaseItemStats(baseName, 0, 'poe2'), slot: 'Weapon 1', quality: 20, affixes: [],
      corruptedImplicit: { familyId: 'synthetic', tierId: 'synthetic', group: 'life', template: '+10 to maximum Life', tags: ['life'], roll: 50 },
    });
    expect(crafted.implicits).toEqual(['Grants Skill: Shrapnel Trap', '+10 to maximum Life']);
  });

  it.each(['Bone Wand', 'Chiming Staff', 'Rattling Sceptre'])('resolves the non-variant skill level on %s', baseName => {
    loadOfficialWorkbenchFixtures('poe2');
    const baseEntry = data.getBaseItemStats(baseName, 0, 'poe2')!;
    expect(baseEntry.implicit).toMatch(/Grants Skill: Level \(1-20\)/);
    const crafted = buildCraftedRareItem({ baseName, baseEntry, slot: 'Weapon 1', quality: 0, affixes: [], implicitSkillLevel: 15 });
    expect(crafted.implicits.join('\n')).toContain('Grants Skill: Level 15 ');
    expect(crafted.implicits.join('\n')).not.toContain('(1-20)');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('shows the non-variant skill level control in %s', locale => {
    loadOfficialWorkbenchFixtures('poe2');
    vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
      ...useWebPobStore.getState(), build: data.createEmptyBuild('poe2'), locale,
    });
    for (const baseName of ['Conduit Trap', 'Urn Trap', 'Bone Wand', 'Chiming Staff', 'Rattling Sceptre']) {
      const html = renderToStaticMarkup(createElement(RareWorkbenchPanel, {
        selectedSlot: 'Weapon 1', allBases: [{ name: baseName, entry: data.getBaseItemStats(baseName, 0, 'poe2')! }],
        onEquipped: () => {},
      }));
      expect(html, baseName).toContain('data-testid="workbench-implicit-skill-level"');
      expect(html, baseName).not.toContain('data-testid="workbench-implicit-variant-select"');
      expect(html).toContain(locale === 'en' ? 'Skill Level' : locale === 'zh-CN' ? '技能等级' : '技能等級');
    }
  });
});

describe('PoE 2 ranged weapon suffix pools', () => {
  it.each([
    ['Chieftain Bow', '+4 to Level of all Projectile Skills'],
    ['Intricate Crossbow', '+5 to Level of all Projectile Skills'],
  ])('offers Projectile Skills and excludes Melee Skills in the %s suffix pool', (baseName, projectileLine) => {
    loadOfficialWorkbenchFixtures('poe2');
    const baseEntry = data.getBaseItemStats(baseName, 0, 'poe2')!;
    const suffixes = data.queryCraftModFamilies({
      game: 'poe2', slot: 'Weapon 1', baseEntry, kind: 'suffix', pool: 'base',
    });
    const templates = suffixes.flatMap(family => family.tiers.map(tier => tier.template));
    expect(templates.some(template => template.includes('Melee Skills'))).toBe(false);
    expect(templates).toContain(projectileLine);
    const projectile = suffixes.find(family => family.tiers[0]?.template === projectileLine)!;
    const affix = createActiveAffixFromFamily(projectile, 0, 50);
    const crafted = buildCraftedRareItem({
      id: 'ranged-regression', baseName, baseEntry, slot: 'Weapon 1', quality: 20, affixes: [affix],
    });
    expect(crafted.explicits).toEqual([projectileLine]);
    const loaded = loadEquippedItemIntoWorkbench(crafted, 'poe2', 'Weapon 1', baseEntry);
    expect(loaded.suffixes[0]).toMatchObject({ familyId: projectile.id, tierId: projectile.tiers[0]!.id });
    expect(loaded.preservedCustomExplicits).toEqual([]);
  });
});

describe('PoE 2 workbench modifier exclusions', () => {
  it('keeps both old skill suffixes editable, while blocking either from an empty slot', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const base = 'Crimson Amulet';
    const skillLines = ['+3 to Level of all Spell Skills', '+3 to Level of all Projectile Skills'];
    const item = parseItemText(['Rarity: Rare', 'Spire Locket', base, 'Item Level: 82', 'Implicits: 0', ...skillLines].join('\n'), undefined, 'poe2')!;
    const baseEntry = data.getBaseItemStats(base, 0, 'poe2')!;
    const loaded = loadEquippedItemIntoWorkbench(item, 'poe2', 'Amulet', baseEntry);
    const suffixes = loaded.suffixes.filter(slot => slot !== null);
    expect(suffixes).toHaveLength(2);
    const families = data.queryCraftModFamilies({ game: 'poe2', slot: 'Amulet', baseEntry, kind: 'suffix' });
    for (const [index, selected] of suffixes.entries()) {
      const other = suffixes[1 - index]!;
      const family = families.find(f => f.id === selected.familyId)!;
      const exclusions = getWorkbenchModExclusions([other], 'poe2');
      expect(filterWorkbenchAffixTiers(family, exclusions)).toBeNull();
      expect(filterWorkbenchAffixTiers(family, exclusions, selected)?.tiers.map(t => t.id)).toEqual([selected.tierId]);
    }
    const rebuilt = buildCraftedRareItem({
      game: 'poe2', baseName: base, baseEntry, slot: 'Amulet', quality: loaded.quality, affixes: suffixes,
    });
    expect(rebuilt.explicits).toEqual(skillLines);
  });

  it('blocks a shared family in the second corruption picker and preserves old dual corruptions', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const base = 'Gelid Staff';
    const skillLines = ['+1 to Level of all Cold Spell Skills', '+1 to Level of all Chaos Spell Skills'];
    const item = parseItemText([
      'Rarity: Rare', 'Malice Cry', base, 'Item Level: 82', 'Implicits: 2',
      ...skillLines.map(line => '{enchant}' + line), 'Corrupted',
    ].join('\n'), undefined, 'poe2')!;
    const baseEntry = data.getBaseItemStats(base, 0, 'poe2')!;
    const loaded = loadEquippedItemIntoWorkbench(item, 'poe2', 'Weapon 1', baseEntry);
    const cold = loaded.corruptedImplicit!;
    const chaos = loaded.corruptedImplicit2!;
    expect(cold.families).toContain('IncreaseSocketedGemLevel');
    expect(chaos.families).toContain('IncreaseSocketedGemLevel');
    const families = data.queryCraftModFamilies({ game: 'poe2', slot: 'Weapon 1', baseEntry, kind: 'corrupted' });
    const chaosFamily = families.find(f => f.id === chaos.familyId)!;
    const exclusions = getWorkbenchModExclusions([cold], 'poe2');
    expect(filterWorkbenchAffixTiers(chaosFamily, exclusions)).toBeNull();
    expect(filterWorkbenchAffixTiers(chaosFamily, exclusions, chaos)?.tiers.map(t => t.id)).toEqual([chaos.tierId]);
    const rebuilt = buildCraftedRareItem({
      game: 'poe2', baseName: base, baseEntry, slot: 'Weapon 1', quality: loaded.quality, affixes: [],
      corruptedImplicit: cold, corruptedImplicit2: chaos,
    });
    expect(rebuilt.corruptedImplicits).toEqual(skillLines);
  });
});

describe('unresolved imported workbench bases', () => {
  const weaponStats: NonNullable<Item['weaponStats']> = {
    physicalMin: 40, physicalMax: 80, attacksPerSecond: 1.5,
    critChance: 7, weaponType: 'Bow', twoHanded: true,
  };

  it.each(['Advanced Dualstring Bow', 'Expert Dualstring Bow', 'Custom Unknown Bow', '未知进口基底'])
  ('keeps %s in the narrow ranged pool', baseName => {
    loadOfficialWorkbenchFixtures('poe2');
    const bases = data.listBaseItemsForGame('poe2');
    const entry = resolveWorkbenchBaseEntry({ baseName, weaponStats }, bases, 'Weapon 1', 'poe2');
    expect(entry.craftTags).toEqual(expect.arrayContaining(['bow', 'ranged', 'two_hand_weapon', 'twohand', 'weapon']));
    expect(entry.craftTags).not.toContain('wand');
    expect(entry.craftTags).not.toContain('staff');
    const templates = (['prefix', 'suffix'] as const).flatMap(kind =>
      data.queryCraftModFamilies({ game: 'poe2', slot: 'Weapon 1', baseEntry: entry, kind, pool: 'base' })
        .flatMap(family => family.tiers.map(tier => tier.template)));
    expect(templates.length).toBeGreaterThan(0);
    expect(templates.join('\n')).not.toMatch(/Melee Skills|Spell Skills/);
    expect(templates.join('\n')).toContain('Projectile Skills');
  });

  it('resolves retired Wand metadata without borrowing Sceptre or melee tags', () => {
    loadOfficialWorkbenchFixtures('poe2');
    for (const bases of [data.listBaseItemsForGame('poe2'), []]) {
      const entry = resolveWorkbenchBaseEntry({ baseName: 'Advanced Siphoning Wand' }, bases, 'Weapon 1', 'poe2');
      expect(entry.itemType).toBe('Wand');
      expect(entry.craftTags).toContain('wand');
      for (const tag of ['sceptre', 'staff', 'two_hand_weapon']) expect(entry.craftTags).not.toContain(tag);
      const templates = (['prefix', 'suffix'] as const).flatMap(kind =>
        data.queryCraftModFamilies({ game: 'poe2', slot: 'Weapon 1', baseEntry: entry, kind, pool: 'base' })
          .flatMap(family => family.tiers.map(tier => tier.template)));
      expect(templates.length).toBeGreaterThan(0);
      expect(templates.join('\n')).not.toMatch(/Melee Skills|Minion Skills/);
    }
  });

  it.each([
    ['Custom Crossbow', 'Crossbow', 'crossbow', 'ranged'],
    ['Custom Quarterstaff', 'Quarterstaff', 'warstaff', 'twohand'],
    ['Custom Spear', 'Spear', 'spear', 'onehand'],
    ['Custom Talisman', 'Talisman', 'talisman', 'twohand'],
    ['Custom Trap', 'Trap', 'trap', 'ranged'],
    ['Custom Sceptre', 'Sceptre', 'sceptre', 'onehand'],
    ['Custom Quiver', 'Quiver', 'quiver', 'quiver'],
    ['Custom Focus', 'Focus', 'focus', 'int_armour'],
    ['Custom Buckler', 'Shield', 'shield', 'buckler'],
    ['Custom Dagger', 'Dagger', 'dagger', 'onehand'],
    ['Custom Claw', 'Claw', 'claw', 'onehand'],
    ['Custom Flail', 'Flail', 'flail', 'onehand'],
    ['Custom Sword', 'One Hand Sword', 'sword', 'onehand'],
    ['Custom Axe', 'One Hand Axe', 'axe', 'onehand'],
    ['Custom Mace', 'One Hand Mace', 'mace', 'onehand'],
  ])('infers a specific class for %s without loaded bases', (baseName, itemType, tag, handedness) => {
    const entry = resolveWorkbenchBaseEntry({ baseName }, [], 'Weapon 1', 'poe2');
    expect(entry.itemType).toBe(itemType);
    expect(entry.craftTags).toEqual(expect.arrayContaining([tag, handedness]));
  });

  it('resolves a stripped canonical base but leaves its imported display name and stats intact', () => {
    const baseName = 'Expert Dualstring Bow';
    const canonical: BaseItemStatsEntry = { itemType: 'Bow', craftTags: ['bow', 'ranged'], weapon: { ...weaponStats, physicalMin: 1 } };
    const entry = resolveWorkbenchBaseEntry({ baseName, weaponStats }, [{ name: 'Dualstring Bow', entry: canonical }], 'Weapon 1', 'poe2');
    expect(entry.craftTags).toEqual(canonical.craftTags);
    expect(entry.weapon).toBeUndefined();
    expect(canonical.weapon?.physicalMin).toBe(1);
    const imported: Item = { id: 'retired-bow', name: 'Imported Bow', baseName, slotType: 'Weapon 1', rarity: 'RARE', quality: 20, implicits: [], explicits: [], weaponStats, localStatsPrecomputed: true };
    const loaded = loadEquippedItemIntoWorkbench(imported, 'poe2', 'Weapon 1', entry);
    const crafted = buildCraftedRareItem({ ...loaded, baseEntry: entry, slot: 'Weapon 1', affixes: [] });
    expect(crafted.baseName).toBe(baseName);
    expect(crafted.weaponStats).toEqual(weaponStats);
    expect(crafted.localStatsPrecomputed).toBe(true);
  });

  it.each(['Advanced Siphoning Wand', 'Expert Dualstring Bow', 'Expert Steel Plate'])
  ('preserves unresolved %s stats and local-mod semantics through editing', baseName => {
    loadOfficialWorkbenchFixtures('poe2');
    const armour = baseName.includes('Plate');
    const slot = armour ? 'Body Armour' : 'Weapon 1';
    for (const precomputed of [true, false, undefined]) {
      const imported: Item = {
        id: 'unresolved-regression', name: 'Imported Rare', baseName, slotType: slot, rarity: 'RARE', quality: 20,
        implicits: [], explicits: [armour ? '100% increased Armour' : '100% increased Physical Damage', '+20 to Intelligence'],
        ...(armour ? { armourStats: { armour: 900 } } : { weaponStats: { ...weaponStats, weaponType: baseName.includes('Wand') ? 'Wand' as const : 'Bow' as const } }),
        localStatsPrecomputed: precomputed,
      };
      const entry = resolveWorkbenchBaseEntry(imported, [], slot, 'poe2');
      const loaded = loadEquippedItemIntoWorkbench(imported, 'poe2', slot, entry);
      const affixes = [...loaded.prefixes, ...loaded.suffixes].filter(affix => affix !== null);
      const crafted = buildCraftedRareItem({ ...loaded, baseEntry: entry, slot, affixes,
        preservedCustomExplicits: [...loaded.preservedCustomExplicits, '+25% to Fire Resistance'] });
      expect(crafted.weaponStats).toEqual(imported.weaponStats);
      expect(crafted.armourStats).toEqual(imported.armourStats);
      expect(crafted.localStatsPrecomputed).toBe(precomputed);
      const before = resolveItemEffectiveStats(imported, 'poe2');
      const after = resolveItemEffectiveStats(crafted, 'poe2');
      expect(after.weaponStats).toEqual(before.weaponStats);
      expect(after.armourStats).toEqual(before.armourStats);
      expect(crafted.explicits).toContain(imported.explicits[0]);
      expect(crafted.explicits).toContain('+25% to Fire Resistance');
    }
  });

  it('recomputes unresolved precomputed Bow and Armour stats when local modifiers or quality change', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const precomputedBow: Item = {
      id: 'pre-bow',
      name: 'Precomputed Bow',
      baseName: 'Unknown Custom Bow',
      slotType: 'Weapon 1',
      rarity: 'RARE',
      quality: 0,
      implicits: [],
      explicits: ['100% increased Physical Damage'],
      weaponStats: { physicalMin: 40, physicalMax: 80, attacksPerSecond: 1.5, critChance: 5, weaponType: 'Bow', twoHanded: true },
      localStatsPrecomputed: true,
    };
    const bowEntry = resolveWorkbenchBaseEntry(precomputedBow, [], 'Weapon 1', 'poe2');
    const loadedBow = loadEquippedItemIntoWorkbench(precomputedBow, 'poe2', 'Weapon 1', bowEntry);
    const loadedBowAffixes = [...loadedBow.prefixes, ...loadedBow.suffixes].filter(affix => affix !== null);

    // 1. Unchanged -> stays 40-80
    const unchangedBow = buildCraftedRareItem({ ...loadedBow, baseEntry: bowEntry, slot: 'Weapon 1', affixes: loadedBowAffixes });
    expect(resolveItemEffectiveStats(unchangedBow, 'poe2').weaponStats).toMatchObject({ physicalMin: 40, physicalMax: 80 });

    // 2. Remove local physical modifier -> drops to unscaled 20-40
    const strippedBow = buildCraftedRareItem({ ...loadedBow, baseEntry: bowEntry, slot: 'Weapon 1', affixes: [], preservedCustomExplicits: [] });
    expect(strippedBow.localStatsPrecomputed).toBe(false);
    expect(resolveItemEffectiveStats(strippedBow, 'poe2').weaponStats).toMatchObject({ physicalMin: 20, physicalMax: 40 });

    // 3. Replace with 200% increased Physical Damage -> scales to 60-120
    const upgradedBow = buildCraftedRareItem({
      ...loadedBow, baseEntry: bowEntry, slot: 'Weapon 1', affixes: [], preservedCustomExplicits: ['200% increased Physical Damage'],
    });
    expect(resolveItemEffectiveStats(upgradedBow, 'poe2').weaponStats).toMatchObject({ physicalMin: 60, physicalMax: 120 });

    // 4. Raise quality to 20% while keeping 100% increased Physical Damage -> scales to 48-96
    const qualityBow = buildCraftedRareItem({ ...loadedBow, quality: 20, baseEntry: bowEntry, slot: 'Weapon 1', affixes: loadedBowAffixes });
    expect(resolveItemEffectiveStats(qualityBow, 'poe2').weaponStats).toMatchObject({ physicalMin: 48, physicalMax: 96 });

    // 5. Unresolved precomputed Armour edit -> unscales base 200 and recalculates cleanly
    const precomputedPlate: Item = {
      id: 'pre-plate',
      name: 'Precomputed Plate',
      baseName: 'Unknown Custom Plate',
      slotType: 'Body Armour',
      rarity: 'RARE',
      quality: 20,
      implicits: [],
      explicits: ['100% increased Armour'],
      armourStats: { armour: 480 },
      localStatsPrecomputed: true,
    };
    const plateEntry = resolveWorkbenchBaseEntry(precomputedPlate, [], 'Body Armour', 'poe2');
    const loadedPlate = loadEquippedItemIntoWorkbench(precomputedPlate, 'poe2', 'Body Armour', plateEntry);
    const loadedPlateAffixes = [...loadedPlate.prefixes, ...loadedPlate.suffixes].filter(affix => affix !== null);
    const unchangedPlate = buildCraftedRareItem({ ...loadedPlate, baseEntry: plateEntry, slot: 'Body Armour', affixes: loadedPlateAffixes });
    expect(resolveItemEffectiveStats(unchangedPlate, 'poe2').armourStats).toMatchObject({ armour: 480 });
    const strippedPlate = buildCraftedRareItem({ ...loadedPlate, baseEntry: plateEntry, slot: 'Body Armour', affixes: [], preservedCustomExplicits: [] });
    expect(resolveItemEffectiveStats(strippedPlate, 'poe2').armourStats).toMatchObject({ armour: 240 });
    const zeroQualityPlate = buildCraftedRareItem({ ...loadedPlate, quality: 0, baseEntry: plateEntry, slot: 'Body Armour', affixes: loadedPlateAffixes });
    expect(resolveItemEffectiveStats(zeroQualityPlate, 'poe2').armourStats).toMatchObject({ armour: 400 });

    // 6. Removing reduced local weapon/armour modifiers triggers recovery cleanly
    const reducedBow: Item = {
      id: 'red-bow', name: 'Reduced Bow', baseName: 'Unknown Reduced Bow', slotType: 'Weapon 1', rarity: 'RARE', quality: 0,
      implicits: [], explicits: ['50% reduced Physical Damage'],
      weaponStats: { physicalMin: 10, physicalMax: 20, attacksPerSecond: 1.5, critChance: 5, weaponType: 'Bow', twoHanded: true },
      localStatsPrecomputed: true,
    };
    const redBowEntry = resolveWorkbenchBaseEntry(reducedBow, [], 'Weapon 1', 'poe2');
    const loadedRedBow = loadEquippedItemIntoWorkbench(reducedBow, 'poe2', 'Weapon 1', redBowEntry);
    const restoredRedBow = buildCraftedRareItem({ ...loadedRedBow, baseEntry: redBowEntry, slot: 'Weapon 1', affixes: [], preservedCustomExplicits: [] });
    expect(restoredRedBow.localStatsPrecomputed).toBe(false);
    expect(resolveItemEffectiveStats(restoredRedBow, 'poe2').weaponStats).toMatchObject({ physicalMin: 20, physicalMax: 40 });

    const reducedArmour: Item = {
      id: 'red-arm', name: 'Reduced Armour', baseName: 'Unknown Reduced Plate', slotType: 'Body Armour', rarity: 'RARE', quality: 0,
      implicits: [], explicits: ['50% reduced Armour'], armourStats: { armour: 100 }, localStatsPrecomputed: true,
    };
    const redArmEntry = resolveWorkbenchBaseEntry(reducedArmour, [], 'Body Armour', 'poe2');
    const loadedRedArm = loadEquippedItemIntoWorkbench(reducedArmour, 'poe2', 'Body Armour', redArmEntry);
    const restoredRedArm = buildCraftedRareItem({ ...loadedRedArm, baseEntry: redArmEntry, slot: 'Body Armour', affixes: [], preservedCustomExplicits: [] });
    expect(restoredRedArm.localStatsPrecomputed).toBe(false);
    expect(resolveItemEffectiveStats(restoredRedArm, 'poe2').armourStats).toMatchObject({ armour: 200 });

    // 7. Hybrid Armour/Evasion Rating percent and flat mods avoid double-counting on quality edits
    const hybridIncArmour: Item = {
      id: 'hyb-inc', name: 'Hybrid Inc', baseName: 'Unknown Hybrid Mail', slotType: 'Body Armour', rarity: 'RARE', quality: 0,
      implicits: [], explicits: ['100% increased Armour and Evasion Rating'], armourStats: { armour: 400, evasion: 200 }, localStatsPrecomputed: true,
    };
    const hybEntry = resolveWorkbenchBaseEntry(hybridIncArmour, [], 'Body Armour', 'poe2');
    const loadedHybInc = loadEquippedItemIntoWorkbench(hybridIncArmour, 'poe2', 'Body Armour', hybEntry);
    const hybIncAffixes = [...loadedHybInc.prefixes, ...loadedHybInc.suffixes].filter(affix => affix !== null);
    const hybIncQual = buildCraftedRareItem({ ...loadedHybInc, quality: 20, baseEntry: hybEntry, slot: 'Body Armour', affixes: hybIncAffixes });
    expect(resolveItemEffectiveStats(hybIncQual, 'poe2').armourStats).toMatchObject({ armour: 480, evasion: 240 });

    const hybridFlatArmour: Item = {
      id: 'hyb-flat', name: 'Hybrid Flat', baseName: 'Unknown Hybrid Mail', slotType: 'Body Armour', rarity: 'RARE', quality: 0,
      implicits: [], explicits: ['+50 to Armour and Evasion Rating'], armourStats: { armour: 250, evasion: 150 }, localStatsPrecomputed: true,
    };
    const loadedHybFlat = loadEquippedItemIntoWorkbench(hybridFlatArmour, 'poe2', 'Body Armour', hybEntry);
    const hybFlatAffixes = [...loadedHybFlat.prefixes, ...loadedHybFlat.suffixes].filter(affix => affix !== null);
    const hybFlatQual = buildCraftedRareItem({ ...loadedHybFlat, quality: 20, baseEntry: hybEntry, slot: 'Body Armour', affixes: hybFlatAffixes });
    expect(resolveItemEffectiveStats(hybFlatQual, 'poe2').armourStats).toMatchObject({ armour: 300, evasion: 180 });

    // 8. PoE 1 treats "% increased maximum Energy Shield" as global, not local
    loadOfficialWorkbenchFixtures('poe1');
    const poe1Robe: Item = {
      id: 'poe1-robe', name: 'Global ES Robe', baseName: 'Unknown PoE1 Robe', slotType: 'Body Armour', rarity: 'RARE', quality: 0,
      implicits: [], explicits: ['10% increased maximum Energy Shield'], armourStats: { energyShield: 200 }, localStatsPrecomputed: true,
    };
    const poe1RobeEntry = resolveWorkbenchBaseEntry(poe1Robe, [], 'Body Armour', 'poe1');
    const loadedPoe1Robe = loadEquippedItemIntoWorkbench(poe1Robe, 'poe1', 'Body Armour', poe1RobeEntry);
    const poe1RobeAffixes = [...loadedPoe1Robe.prefixes, ...loadedPoe1Robe.suffixes].filter(affix => affix !== null);
    const strippedPoe1Robe = buildCraftedRareItem({ ...loadedPoe1Robe, baseEntry: poe1RobeEntry, slot: 'Body Armour', affixes: [], preservedCustomExplicits: [] });
    expect(resolveItemEffectiveStats(strippedPoe1Robe, 'poe1').armourStats).toMatchObject({ energyShield: 200 });
    const qualPoe1Robe = buildCraftedRareItem({ ...loadedPoe1Robe, quality: 20, baseEntry: poe1RobeEntry, slot: 'Body Armour', affixes: poe1RobeAffixes });
    expect(resolveItemEffectiveStats(qualPoe1Robe, 'poe1').armourStats).toMatchObject({ energyShield: 240 });
  });
});

describe('base-aware offline workbench pools and defaults', () => {
  it.each(['Driftwood Wand', 'Driftwood Sceptre', 'Gnarled Branch'] as const)(
    'preserves PoE 1 attack fallback modifiers on %s',
    baseName => {
      loadOfficialWorkbenchFixtures('poe1');
      vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(false);
      const entry = data.getBaseItemStats(baseName, 0, 'poe1')!;
      const templates = (['prefix', 'suffix'] as const)
        .flatMap(kind => getFallbackFamiliesForSlot('Weapon 1', kind, entry, baseName, 'poe1'))
        .flatMap(family => family.tiers.map(tier => tier.template))
        .join('\n');
      expect(templates).toMatch(/increased Physical Damage/);
      expect(templates).toMatch(/increased Attack Speed/);
    },
  );
  it.each([
    ['Dualstring Bow', 'Weapon 1'], ['Blunt Quiver', 'Weapon 2'],
    ['Attuned Focus', 'Weapon 2'], ['Aegis Buckler', 'Weapon 2'],
  ] as const)('keeps incompatible synthetic mods out of %s', (baseName, slot) => {
    loadOfficialWorkbenchFixtures('poe2');
    vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(false);
    const entry = data.getBaseItemStats(baseName, 0, 'poe2')!;
    for (const baseEntry of [entry, undefined]) {
      const families = (['prefix', 'suffix'] as const).flatMap(kind =>
        getFallbackFamiliesForSlot(slot, kind, baseEntry, baseName, 'poe2'));
      expect(families.length).toBeGreaterThan(0);
      const templates = families.flatMap(family => family.tiers.map(tier => tier.template)).join('\n');
      if (/Bow|Quiver/.test(baseName)) expect(templates).not.toMatch(/Spell Damage|to Spells|Spell Skill|Cast Speed|Melee/);
      else expect(templates).not.toMatch(/increased Physical Damage|Adds .*Physical Damage|Attack Speed/);
    }
    const defaults = getDefaultSlotsForBase('poe2', slot, entry);
    const templates = [...defaults.prefixes, ...defaults.suffixes].filter(affix => affix !== null).map(affix => affix.template).join('\n');
    if (/Bow|Quiver/.test(baseName)) expect(templates).not.toMatch(/Spell Damage|Spell Skill|Cast Speed/);
    else expect(templates).not.toMatch(/increased Physical Damage|Attack Speed/);
  });

  it('hydrates touched synthetic defaults, preserves loaded imports, and resets pools for a new base', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const loadedFlag = vi.spyOn(data, 'hasOfficialCraftModsLoaded').mockReturnValue(false);
    const bow = data.getBaseItemStats('Dualstring Bow', 0, 'poe2')!;
    const fallback = getDefaultSlotsForBase('poe2', 'Weapon 1', bow);
    const state = { baseName: 'Dualstring Bow', quality: 20, catalyst: '', catalystQuality: 0,
      ...fallback, corruptedImplicit: null, preservedImplicits: [], preservedCustomExplicits: [] };
    state.prefixes[0] = { ...state.prefixes[0]!, roll: 90, crafted: true };
    expect(shouldHydrateWorkbenchDefaults(state, false)).toBe(true);
    expect(shouldHydrateWorkbenchDefaults({ ...state, sourceItemName: 'Imported Rare' }, false)).toBe(false);
    expect(shouldHydrateWorkbenchDefaults({ ...state, preservedCustomExplicits: ['Custom modifier'] }, false)).toBe(false);
    loadedFlag.mockReturnValue(true);
    const official = getDefaultSlotsForBase('poe2', 'Weapon 1', bow);
    expect([...official.prefixes, ...official.suffixes].filter(affix => affix !== null).every(affix => affix.tierId && affix.defId.startsWith('base:'))).toBe(true);
    expect(shouldHydrateWorkbenchDefaults({ ...state, ...official }, false)).toBe(false);
    loadedFlag.mockReturnValue(false);
    const focus = getDefaultSlotsForBase('poe2', 'Weapon 2', data.getBaseItemStats('Attuned Focus', 0, 'poe2'));
    expect([...focus.prefixes, ...focus.suffixes].filter(affix => affix !== null).map(affix => affix.template).join('\n')).not.toMatch(/increased Physical Damage|Attack Speed/);
    expect(getFallbackFamiliesForSlot('Weapon 1', 'prefix')).toHaveLength(8);
  });
});

it('localizes all Bloodmarked tiers without replacing crafted values with catalog defaults', () => {
  const craft: data.CompactCraftModsPayload = JSON.parse(readFileSync(
    new URL('../../public/data/poe2-craft-mods.json', import.meta.url), 'utf8',
  ));
  data.registerItemMods(JSON.parse(readFileSync(
    new URL('../../public/data/poe2-item-mods.json', import.meta.url), 'utf8',
  )));
  const tiers = craft.families.filter(f => f.pool === 'bloodmarked').flatMap(f => f.tiers);
  expect(tiers.length).toBeGreaterThanOrEqual(66);
  for (const tier of tiers) {
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      for (const roll of [undefined, 0, 50, 100]) {
        const preview = localizeWorkbenchPreview(tier.template, locale, 'poe2', tier.id, roll);
        expect(preview, tier.id).toMatch(/[\u3400-\u9fff]/);
        expect(preview, tier.id).not.toMatch(/[a-z]{3,}/i);
        if (roll !== undefined && !tier.template.startsWith('Legacy of')) {
          const values = interpolateAffixTemplate(tier.template, roll).match(/-?\d+/g);
          expect(preview.match(/-?\d+/g), tier.id).toEqual(values);
        }
      }
    }
  }
});

describe('PoE 2 Sceptres in the official library and workbench', () => {
  it('offers Sacred Flame under the off-hand filter and quick action without an attack panel', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const catalog: data.CompactUniquesPayload = JSON.parse(readFileSync(
      new URL('../../public/data/poe2-uniques.json', import.meta.url), 'utf8'));
    const entry = catalog.uniques.find(u => u.zh?.includes('神圣之') && u.en === 'Sacred Flame')!;
    expect(entry.s).toBe('Weapon 1');
    expect(data.getBaseItemStats(entry.b, 0, 'poe2')?.weapon).toBeUndefined();
    const offerOff = canOfferUniqueOffHand('poe2', entry.b, false);
    expect(offerOff).toBe(true);
    expect(matchesUniqueSlotFilter(entry.s, 'Weapon 2', offerOff)).toBe(true);
    const item = data.instantiateUniqueItem('poe2', entry);
    const build = data.createEmptyBuild('poe2');
    const spear = parseItemText('Rarity: RARE\nTest Spear\nAkoyan Spear\nImplicits: 0', 'spear', 'poe2')!;
    build.items = { spear };
    build.equipped['Weapon 1'] = spear.id;
    expect(resolveSceptreEquipSlot(build, item, 'Weapon 1')).toBe('Weapon 2');
    const pasted = parseItemText(formatItemToPobText(item, 'poe2'), 'pasted', 'poe2')!;
    expect(resolveSceptreEquipSlot(build, pasted, 'Weapon 1')).toBe('Weapon 2');
  });

  it.each(['Weapon 2', 'Weapon 2 Swap', 'Weapon 2 Set 3'] as const)('crafts a statless Sceptre in %s', slot => {
    loadOfficialWorkbenchFixtures('poe2');
    const name = 'Omen Sceptre';
    const entry = data.getBaseItemStats(name, 0, 'poe2')!;
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const query = getBaseSubtypeLabel('sceptre', locale);
      const matches = filterBasesForWorkbenchSlot([{ name, entry }], slot, 'poe2', query, locale, n => n, 'sceptre');
      expect(matches.map(base => base.name)).toEqual([name]);
    }
    const item = buildCraftedRareItem({ baseName: name, baseEntry: entry, slot, quality: 0, affixes: [], implicitSkillLevel: 10 });
    expect(item.implicits).toContain('Grants Skill: Level 10 Malice');
    expect(resolveSceptreEquipSlot(data.createEmptyBuild('poe2'), item, slot)).toBe(slot);
  });
});

describe('Round 2 crafting & equipment modifier audit regressions', () => {
  it('P0-7: PoE 2 corrupted implicit preserves base implicit and emits {enchant} + modLines + corruptedImplicits while PoE 1 replaces base implicit', () => {
    const sapphireRing: BaseItemStatsEntry = {
      itemType: 'Ring',
      craftTags: ['ring'],
      implicit: '+(20-30)% to Cold Resistance',
    };
    const corrupt: Parameters<typeof buildCraftedRareItem>[0]['corruptedImplicit'] = {
      familyId: 'corrupted:fire',
      tierId: 'c_fire',
      group: 'fire_res',
      template: '+(10-15)% to Fire Resistance',
      tags: ['fire', 'resistance'],
      roll: 100,
    };
    const poe2Ring = buildCraftedRareItem({
      game: 'poe2',
      baseName: 'Sapphire Ring',
      baseEntry: sapphireRing,
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      corruptedImplicit: corrupt,
    });
    expect(poe2Ring.corrupted).toBe(true);
    expect(poe2Ring.implicits).toEqual([
      '+(20-30)% to Cold Resistance',
      '{enchant}+15% to Fire Resistance',
    ]);
    expect(poe2Ring.corruptedImplicits).toEqual(['+15% to Fire Resistance']);
    expect(poe2Ring.modLines).toEqual(
      expect.arrayContaining([{ line: '+15% to Fire Resistance', bucket: 'enchant' }]),
    );

    const poe1Ring = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Sapphire Ring',
      baseEntry: sapphireRing,
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      corruptedImplicit: corrupt,
    });
    expect(poe1Ring.corrupted).toBe(true);
    expect(poe1Ring.implicits).toEqual(['+15% to Fire Resistance']);
    expect(poe1Ring.corruptedImplicits).toBeUndefined();
  });

  it('P0-8: auto-marks Abyss & Breach affixes as desecrated and exposes fractured/desecrated toggles in RareWorkbenchPanel', () => {
    const abyssFamily: CraftModFamily = {
      ...life,
      id: 'abyss:prefix:life',
      pool: 'abyss',
    };
    const breachFamily: CraftModFamily = {
      ...life,
      id: 'breach:prefix:life',
      pool: 'breach',
    };
    expect(createActiveAffixFromFamily(abyssFamily).desecrated).toBe(true);
    expect(createActiveAffixFromFamily(breachFamily).desecrated).toBe(true);
    expect(createActiveAffixFromFamily(life).desecrated).toBeUndefined();

    const prevStore = useWebPobStore.getState();
    for (const game of ['poe1', 'poe2'] as const) {
      vi.spyOn(webStore, 'useWebPobStore').mockReturnValue({
        ...prevStore,
        build: data.getSampleBuild(game),
        locale: 'en',
      });
      const html = renderToStaticMarkup(
        createElement(RareWorkbenchPanel, {
          selectedSlot: 'Belt',
          allBases: [{ name: 'Leather Belt', entry: belt }],
          onEquipped: () => {},
          compact: true,
        }),
      );
      expect(html).toContain('data-testid="workbench-toggle-fractured-prefix-0"');
      if (game === 'poe2') {
        expect(html).toContain('data-testid="workbench-toggle-desecrated-prefix-0"');
      } else {
        expect(html).not.toContain('data-testid="workbench-toggle-desecrated-prefix-0"');
      }
    }
  });

  it('P1-7 & P1-8: supports Grasping Mail catalysts, Refined Breach Ring 45% cap, 40% quality cap, and filters placeholder Ring', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const allPoe2Bases = data.listBaseItemsForGame('poe2');

    for (const mailName of ['Grasping Mail', "Runefather's Grasping Mail", 'Runeforged Grasping Mail', 'Runemastered Grasping Mail']) {
      const entry = data.getBaseItemStats(mailName, 0, 'poe2')!;
      expect(isCatalystSlot('Body Armour', 'poe2', entry), mailName).toBe(true);
    }
    const normalBody = data.getBaseItemStats('Sacramental Robe', 0, 'poe2')!;
    expect(isCatalystSlot('Body Armour', 'poe2', normalBody)).toBe(false);

    const refinedBreach = data.getBaseItemStats('Refined Breach Ring', 0, 'poe2')!;
    const breachRing = data.getBaseItemStats('Breach Ring', 0, 'poe2')!;
    expect(workbenchCatalystCap('poe2', [refinedBreach.implicit!], [])).toBe(45);
    expect(workbenchCatalystCap('poe2', [breachRing.implicit!], [])).toBe(40);
    expect(workbenchCatalystCap('poe2', ['+(20-30)% to Cold Resistance'], [])).toBe(20);

    expect(workbenchQualityCap('poe2', ['Maximum Quality is 40%'], [])).toBe(40);
    expect(workbenchQualityCap('poe2', [], ['+20% to Maximum Quality'])).toBe(40);
    expect(workbenchQualityCap('poe2', [], [])).toBe(30);
    const highQual = buildCraftedRareItem({
      game: 'poe2',
      baseName: 'Vaal Axe',
      slot: 'Weapon 1',
      quality: 40,
      affixes: [],
      preservedCustomExplicits: ['+20% to Maximum Quality'],
    });
    expect(highQual.quality).toBe(40);

    const ringBases = filterBasesForWorkbenchSlot(allPoe2Bases, 'Ring 1', 'poe2', '', 'en', (n) => n);
    expect(ringBases.some((b) => b.name === 'Ring')).toBe(false);
    expect(ringBases.some((b) => b.name === 'Breach Ring')).toBe(true);
    expect(ringBases.some((b) => b.name === 'Refined Breach Ring')).toBe(true);
  });

  it('P1-9: round-trips doubleCorrupted, sanctified, 2nd corrupted implicit, sockets/jewels, itemLevel, baseTypeId, modTags (with catalyst), and Lament Amulet anoints', () => {
    loadOfficialWorkbenchFixtures('poe2');
    const c1: CraftModFamily = {
      id: 'corrupted:corrupted:c1',
      pool: 'corrupted',
      kind: 'corrupted',
      group: 'c1',
      weightKeys: ['ring'],
      modTags: ['fire', 'resistance'],
      tiers: [{ id: 'c1t1', tier: 1, ilvl: 1, template: '+(10-15)% to Fire Resistance' }],
    };
    const c2: CraftModFamily = {
      id: 'corrupted:corrupted:c2',
      pool: 'corrupted',
      kind: 'corrupted',
      group: 'c2',
      weightKeys: ['ring'],
      modTags: ['cold', 'resistance'],
      tiers: [{ id: 'c2t1', tier: 1, ilvl: 1, template: '+(10-15)% to Cold Resistance' }],
    };
    vi.spyOn(data, 'matchItemModLineToCraftFamily').mockImplementation((line, opts) => {
      if (opts.kind === 'corrupted' && line.includes('Fire Resistance')) {
        return { family: c1, tier: c1.tiers[0]!, roll: 100, crafted: false };
      }
      if (opts.kind === 'corrupted' && line.includes('Cold Resistance')) {
        return { family: c2, tier: c2.tiers[0]!, roll: 100, crafted: false };
      }
      return null;
    });

    const ringEntry = data.getBaseItemStats('Breach Ring', 0, 'poe2')!;
    const loadedSource: Item = {
      id: 'p1-9-ring',
      name: 'Double Corrupt Ring',
      baseName: 'Breach Ring',
      baseTypeId: 'Metadata/Items/Rings/RingBreach',
      slotType: 'Ring 1',
      rarity: 'RARE',
      quality: 0,
      catalyst: 'Flesh',
      catalystQuality: 20,
      corrupted: true,
      doubleCorrupted: true,
      sanctified: true,
      socketCount: 1,
      jewelSocketCount: 1,
      itemLevel: 84,
      implicits: [
        '+20% to Maximum Quality',
        '{enchant}+15% to Fire Resistance',
        '{enchant}+15% to Cold Resistance',
      ],
      explicits: ['+120 to maximum Life'],
      modLines: [
        { line: '+20% to Maximum Quality', bucket: 'implicit' },
        { line: '+15% to Fire Resistance', bucket: 'enchant' },
        { line: '+15% to Cold Resistance', bucket: 'enchant' },
        { line: '+120 to maximum Life', bucket: 'explicit', modTags: ['life'] },
      ],
    };
    const loaded = loadEquippedItemIntoWorkbench(loadedSource, 'poe2', 'Ring 1', ringEntry);
    expect(loaded.corruptedImplicit?.group).toBe('c1');
    expect(loaded.corruptedImplicit2?.group).toBe('c2');
    expect(loaded.sourceDoubleCorrupted).toBe(true);
    expect(loaded.sourceSanctified).toBe(true);
    expect(loaded.preservedSocketCount).toBe(1);
    expect(loaded.preservedJewelSocketCount).toBe(1);
    expect(loaded.preservedItemLevel).toBe(84);
    expect(loaded.preservedBaseTypeId).toBe('Metadata/Items/Rings/RingBreach');
    expect(loaded.preservedModTagsByLine?.['+120 to maximum Life']).toEqual(['life']);

    const affixes = [...loaded.prefixes, ...loaded.suffixes].filter((a): a is NonNullable<typeof a> => a !== null);
    const rebuilt = buildCraftedRareItem({
      game: 'poe2',
      baseName: loaded.baseName,
      baseEntry: ringEntry,
      slot: 'Ring 1',
      quality: loaded.quality,
      affixes,
      catalyst: loaded.catalyst,
      catalystQuality: loaded.catalystQuality,
      corruptedImplicit: loaded.corruptedImplicit,
      corruptedImplicit2: loaded.corruptedImplicit2,
      preservedImplicits: loaded.preservedImplicits,
      preservedCustomExplicits: loaded.preservedCustomExplicits,
      preservedModTagsByLine: loaded.preservedModTagsByLine,
      socketCount: loaded.preservedSocketCount,
      jewelSocketCount: loaded.preservedJewelSocketCount,
      itemLevel: loaded.preservedItemLevel,
      baseTypeId: loaded.preservedBaseTypeId,
      corrupted: loaded.sourceCorrupted,
      doubleCorrupted: loaded.sourceDoubleCorrupted,
      sanctified: loaded.sourceSanctified,
    });
    expect(rebuilt.doubleCorrupted).toBe(true);
    expect(rebuilt.sanctified).toBe(true);
    expect(rebuilt.corruptedImplicits).toEqual(['+15% to Fire Resistance', '+15% to Cold Resistance']);
    expect(rebuilt.socketCount).toBe(1);
    expect(rebuilt.jewelSocketCount).toBe(1);
    expect(rebuilt.itemLevel).toBe(84);
    expect(rebuilt.baseTypeId).toBe('Metadata/Items/Rings/RingBreach');
    const lifeModLine = rebuilt.modLines?.find((ml) => ml.line === '+120 to maximum Life');
    expect(lifeModLine?.modTags).toContain('life');

    // Variant-amulet preservedImplicits (Anoint & corrupted enchant on Lament Amulet)
    const lamentEntry = data.getBaseItemStats('Lament Amulet', 0, 'poe2')!;
    const lamentCrafted = buildCraftedRareItem({
      game: 'poe2',
      baseName: 'Lament Amulet',
      baseEntry: lamentEntry,
      slot: 'Amulet',
      quality: 0,
      affixes: [],
      selectedImplicitVariant: 1,
      implicitSkillLevel: 18,
      preservedImplicits: ['-1 Prefix Modifier allowed', 'Grants Skill: Level 18 Arctic Armour', 'Allocates Deep Breathing'],
    });
    expect(lamentCrafted.implicits).toContain('Allocates Deep Breathing');
    expect(lamentCrafted.implicits.some((l) => l.startsWith('Grants Skill: Level 18 '))).toBe(true);
  });

  it('PART 3: fixes PoE 1 Catalyst tag groups, adds Accelerating & Unstable, scales jewellery implicits, and persists catalyst round-trip', () => {
    const byId = Object.fromEntries(WORKBENCH_CATALYSTS.map((c) => [c.id, c]));
    expect(byId.Tempering?.tags).toEqual(['defences', 'defence', 'energy_shield', 'armour', 'evasion']);
    expect(byId.Turbulent?.tags).toEqual(['jewellery_elemental', 'elemental_damage']);
    expect(byId.Noxious?.tags).toEqual(['physical_damage', 'chaos_damage']);
    expect(byId.Accelerating).toMatchObject({ labelEn: 'Accelerating (Speed)', labelZh: '加速催化剂（速度）', tags: ['speed'] });
    expect(byId.Unstable).toMatchObject({ labelEn: 'Unstable (Critical)', labelZh: '不稳催化剂（暴击）', tags: ['critical'] });

    // Verify zero false positives on resistances / skill gems
    expect(getCatalystScaleForTags(['defences'], 'Tempering', 20)).toBe(1.2);
    expect(getCatalystScaleForTags(['energy_shield'], 'Tempering', 20)).toBe(1.2);
    expect(getCatalystScaleForTags(['elemental', 'resistance'], 'Turbulent', 20)).toBe(1);
    expect(getCatalystScaleForTags(['elemental', 'gem'], 'Turbulent', 20)).toBe(1);
    expect(getCatalystScaleForTags(['elemental_damage'], 'Turbulent', 20)).toBe(1.2);
    expect(getCatalystScaleForTags(['chaos', 'resistance'], 'Noxious', 20)).toBe(1);
    expect(getCatalystScaleForTags(['chaos_damage'], 'Noxious', 20)).toBe(1.2);
    expect(getCatalystScaleForTags(['speed'], 'Accelerating', 20)).toBe(1.2);
    expect(getCatalystScaleForTags(['critical'], 'Unstable', 20)).toBe(1.2);

    // Scales PoE 1 Amethyst Ring implicit +(13-19)% -> +16% -> +19% under Prismatic 20%
    loadOfficialWorkbenchFixtures('poe1');
    const amethyst = data.getBaseItemStats('Amethyst Ring', 0, 'poe1')!;
    expect(inferPoe1ImplicitCatalystTags(amethyst.implicit!)).toEqual(['resistance']);
    const crafted = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Amethyst Ring',
      baseEntry: amethyst,
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      catalyst: 'Prismatic',
      catalystQuality: 20,
    });
    expect(crafted.catalyst).toBe('Prismatic');
    expect(crafted.catalystQuality).toBe(20);
    expect(crafted.implicits).toEqual(['+19% to Chaos Resistance']);

    // Load -> re-save reproduces +19% without double-scaling
    const reloaded = loadEquippedItemIntoWorkbench(crafted, 'poe1', 'Ring 1', amethyst);
    expect(reloaded.catalyst).toBe('Prismatic');
    expect(reloaded.catalystQuality).toBe(20);
    expect(reloaded.preservedImplicits).toEqual(['+16% to Chaos Resistance']);
    const resaved = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Amethyst Ring',
      baseEntry: amethyst,
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      catalyst: reloaded.catalyst,
      catalystQuality: reloaded.catalystQuality,
      preservedImplicits: reloaded.preservedImplicits,
    });
    expect(resaved.implicits).toEqual(['+19% to Chaos Resistance']);
  });

  it('PART 5: supports PoE 1 Heist Warstaves, Eldritch/Synthesised/Influence headers, Sockets, Magic rarity, Quality hiding, and Flask/Jewel crafting', () => {
    loadOfficialWorkbenchFixtures('poe1');
    const poe1Bases = data.listBaseItemsForGame('poe1');

    // 1. Heist Warstaves -> warstaff (even if only itemType='Staff' without warstaff tag)
    for (const rod of ['Capacity Rod', 'Potentiality Rod', 'Eventuality Rod']) {
      expect(getBaseSubtypeKey({ itemType: 'Staff' }, 'Weapon 1', rod), rod).toBe('warstaff');
      const official = data.getBaseItemStats(rod, 0, 'poe1')!;
      expect(getBaseSubtypeKey(official, 'Weapon 1', rod), rod).toBe('warstaff');
    }

    // 2. PoE 1 Quality hidden on Rings, Amulets, Belts, Quivers, Jewels; shown on Weapons/Armours/Flasks
    expect(isPoe1QualityEditableSlot('Ring 1', 'Amethyst Ring')).toBe(false);
    expect(isPoe1QualityEditableSlot('Amulet', 'Amber Amulet')).toBe(false);
    expect(isPoe1QualityEditableSlot('Belt', 'Leather Belt')).toBe(false);
    expect(isPoe1QualityEditableSlot('Weapon 2', 'Broadhead Arrow Quiver', { itemType: 'Quiver' })).toBe(false);
    expect(isPoe1QualityEditableSlot('Jewel', 'Cobalt Jewel', { itemType: 'Jewel' })).toBe(false);
    expect(isPoe1QualityEditableSlot('Body Armour', 'Vaal Regalia')).toBe(true);
    expect(isPoe1QualityEditableSlot('Flask 1', 'Quicksilver Flask')).toBe(true);

    // 3. Sockets parse / format R-G-B-W-A
    const parsedSockets = parsePoe1Sockets('R-G-B-W A');
    expect(parsedSockets).toHaveLength(5);
    expect(formatPoe1Sockets(parsedSockets)).toBe('R-G-B-W A');

    // 4. PoE 1 Influence filtering + rawText header preservation across load -> save
    const shaperFam: CraftModFamily = {
      ...life,
      id: 'influence:prefix:shaper_test',
      pool: 'influence',
      modTags: ['shaper', 'influence_mod'],
    };
    const elderFam: CraftModFamily = {
      ...life,
      id: 'influence:prefix:elder_test',
      pool: 'influence',
      modTags: ['elder', 'influence_mod'],
    };
    expect(filterInfluenceFamilyForFactions(shaperFam, ['Shaper'])).not.toBeNull();
    expect(filterInfluenceFamilyForFactions(elderFam, ['Shaper'])).toBeNull();

    const shaperBody = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Vaal Regalia',
      baseEntry: data.getBaseItemStats('Vaal Regalia', 0, 'poe1'),
      slot: 'Body Armour',
      quality: 20,
      affixes: [],
      influences: ['Shaper', 'Elder'],
      sockets: 'R-G-B-W-B-B',
      socketCount: 6,
    });
    expect(shaperBody.rawText).toContain('Shaper Item');
    expect(shaperBody.rawText).toContain('Elder Item');
    expect(shaperBody.sockets).toBe('R-G-B-W-B-B');
    const loadedInf = loadEquippedItemIntoWorkbench(shaperBody, 'poe1', 'Body Armour');
    expect(loadedInf.influences).toEqual(['Shaper', 'Elder']);
    expect(loadedInf.preservedSockets).toBe('R-G-B-W-B-B');

    // 5. Negative signed range interpolation emits "-25%" (never "+-25%")
    expect(interpolateAffixTemplate('+(-25-50)% to Fire Resistance', 0)).toBe('-25% to Fire Resistance');
    expect(interpolateAffixTemplate('+(-25-50)% to Fire Resistance', 100)).toBe('+50% to Fire Resistance');
    expect(interpolateAffixTemplate('-(25-15)% to all Elemental Resistances', 50)).toBe('-20% to all Elemental Resistances');

    // 6. Enemy/monster maximum Life explode line is NOT mis-tagged as player life for Fertile Catalyst
    expect(
      inferPoe1ImplicitCatalystTags(
        'Enemies you Kill have a 25% chance to Explode, dealing a tenth of their maximum Life as Physical Damage',
      ),
    ).not.toContain('life');

    // 7. PoE 1 Corrupted & Synthesised jewellery implicits do NOT double-scale on load -> save with active Catalyst
    const rubyBase = data.getBaseItemStats('Ruby Ring', 0, 'poe1')!;
    const corrFam = data
      .queryCraftModFamilies({ game: 'poe1', slot: 'Ring 1', baseEntry: rubyBase, kind: 'corrupted', pool: 'corrupted' })
      .find((f) => f.tiers.some((t) => /\+\(\d+-\d+\)% to all Elemental Resistances/i.test(t.template)))!;
    const corrTier = corrFam.tiers.find((t) => /\+\(\d+-\d+\)% to all Elemental Resistances/i.test(t.template))!;
    const corrRing = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Ruby Ring',
      baseEntry: rubyBase,
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      catalyst: 'Prismatic',
      catalystQuality: 20,
      corruptedImplicit: {
        familyId: corrFam.id,
        tierId: corrTier.id,
        group: corrFam.group,
        template: corrTier.template,
        tags: corrFam.modTags,
        roll: 50,
      },
      corrupted: true,
    });
    const corrReloaded = loadEquippedItemIntoWorkbench(corrRing, 'poe1', 'Ring 1', rubyBase);
    const corrResaved = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Ruby Ring',
      baseEntry: rubyBase,
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      catalyst: corrReloaded.catalyst,
      catalystQuality: corrReloaded.catalystQuality,
      corruptedImplicit: corrReloaded.corruptedImplicit,
      corrupted: true,
    });
    expect(corrResaved.implicits).toEqual(corrRing.implicits);

    // 8. Darkness Enthroned (2 separate Has 1 Abyssal Socket lines -> 2), Kaom's Heart (0), and Abyssal-socket armours (6/4/4)
    expect(
      getPoe1MaxSocketCount('Belt', 'Stygian Vise', data.getBaseItemStats('Stygian Vise', 0, 'poe1'), {
        name: 'Darkness Enthroned',
        implicits: ['Has 1 Abyssal Socket'],
        explicits: ['Has 1 Abyssal Socket'],
      }),
    ).toBe(2);
    expect(
      getPoe1MaxSocketCount('Body Armour', 'Glorious Plate', data.getBaseItemStats('Glorious Plate', 0, 'poe1'), {
        name: "Kaom's Heart",
        implicits: [],
        explicits: ['Has no Sockets', '+1000 to maximum Life'],
      }),
    ).toBe(0);
    expect(
      getPoe1MaxSocketCount('Body Armour', 'Carnal Armour', data.getBaseItemStats('Carnal Armour', 0, 'poe1'), {
        name: 'Shroud of the Lightless',
        implicits: [],
        explicits: ['Has 1 Abyssal Socket'],
      }),
    ).toBe(6);
    expect(
      getPoe1MaxSocketCount('Boots', 'Murder Boots', data.getBaseItemStats('Murder Boots', 0, 'poe1'), {
        name: 'Bubonic Trail',
        implicits: [],
        explicits: ['Has 2 Abyssal Sockets'],
      }),
    ).toBe(4);
    expect(
      getPoe1MaxSocketCount('Helmet', 'Great Crown', data.getBaseItemStats('Great Crown', 0, 'poe1'), {
        name: 'Lightpoacher',
        implicits: [],
        explicits: ['Has 2 Abyssal Sockets'],
      }),
    ).toBe(4);

    // 5. PoE 1 Eldritch Implicits (Searing Exarch + Eater of Worlds) emit headers & are mutually exclusive with corrupted/synth
    const eldritchBoots = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Sorcerer Boots',
      baseEntry: data.getBaseItemStats('Sorcerer Boots', 0, 'poe1'),
      slot: 'Boots',
      quality: 20,
      affixes: [],
      eldritchExarch: {
        familyId: 'eldritch_exarch:implicit:ActionSpeedImplicit',
        tierId: 'ex1',
        group: 'ActionSpeedImplicit',
        template: '6% increased Action Speed',
        tags: ['speed'],
        roll: 50,
      },
      eldritchEater: {
        familyId: 'eldritch_eater:implicit:BrittleGround',
        tierId: 'ea1',
        group: 'BrittleGround',
        template: 'Drops Brittle Ground while moving, lasting 3 seconds',
        tags: [],
        roll: 50,
      },
      corruptedImplicit: {
        familyId: 'corrupted:test',
        tierId: 'ct1',
        group: 'ct',
        template: '+1 to Level of Socketed Gems',
        tags: [],
        roll: 50,
      },
    });
    expect(eldritchBoots.rawText).toContain('Searing Exarch Item');
    expect(eldritchBoots.rawText).toContain('Eater of Worlds Item');
    expect(eldritchBoots.implicits).toEqual([
      '6% increased Action Speed',
      'Drops Brittle Ground while moving, lasting 3 seconds',
    ]);
    expect(eldritchBoots.corrupted).toBeUndefined();

    // 6. PoE 1 Synthesised Implicits (1-3) emit Synthesised Item header
    const synthRing = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Amethyst Ring',
      baseEntry: data.getBaseItemStats('Amethyst Ring', 0, 'poe1'),
      slot: 'Ring 1',
      quality: 0,
      affixes: [],
      synthesisedImplicits: [
        { familyId: 's1', tierId: 's1', group: 'g1', template: '+1 to Maximum Frenzy Charges', tags: [], roll: 50 },
        { familyId: 's2', tierId: 's2', group: 'g2', template: '+1 to Maximum Power Charges', tags: [], roll: 50 },
      ],
    });
    expect(synthRing.rawText).toContain('Synthesised Item');
    expect(synthRing.implicits).toEqual(['+1 to Maximum Frenzy Charges', '+1 to Maximum Power Charges']);

    // 7. Magic / Rare toggle & Flask/Tincture/Jewel crafting
    const magicJewel = buildCraftedRareItem({
      game: 'poe1',
      baseName: 'Cobalt Jewel',
      baseEntry: data.getBaseItemStats('Cobalt Jewel', 0, 'poe1'),
      slot: 'Jewel',
      rarity: 'MAGIC',
      quality: 0,
      affixes: [
        createActiveAffixFromFamily(life, 0, 100),
        createActiveAffixFromFamily({ ...life, id: 'p2', group: 'p2' }, 0, 100),
      ],
    });
    expect(magicJewel.rarity).toBe('MAGIC');
    expect(magicJewel.slotType).toBe('Any');
    expect(magicJewel.explicits).toHaveLength(1);

    const poe1FlaskBases = filterBasesForWorkbenchSlot(poe1Bases, 'Flask 1', 'poe1', '', 'en', (n) => n);
    expect(poe1FlaskBases.some((b) => b.name === 'Quicksilver Flask')).toBe(true);
    expect(poe1FlaskBases.some((b) => b.name === 'Ashbark Tincture')).toBe(true);
    const poe1JewelBases = filterBasesForWorkbenchSlot(poe1Bases, 'Jewel', 'poe1', '', 'en', (n) => n);
    expect(poe1JewelBases.some((b) => b.name === 'Cobalt Jewel')).toBe(true);

    // PoE 2 Flask & Charm bases work in workbench
    loadOfficialWorkbenchFixtures('poe2');
    const poe2Bases = data.listBaseItemsForGame('poe2');
    expect(filterBasesForWorkbenchSlot(poe2Bases, 'Flask 1', 'poe2', '', 'en', (n) => n).length).toBeGreaterThan(0);
    expect(filterBasesForWorkbenchSlot(poe2Bases, 'Charm 1', 'poe2', '', 'en', (n) => n).length).toBeGreaterThan(0);
    expect(filterBasesForWorkbenchSlot(poe2Bases, 'Jewel', 'poe2', '', 'en', (n) => n).length).toBeGreaterThan(0);
  });
});
