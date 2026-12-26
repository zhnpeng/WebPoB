import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyCraftAction,
  buildCraftDataContext,
  buildPoolReport,
  computePoolProbabilities,
  createBlankCraftingItem,
  instantiateRolledMod,
  type CraftDataContext,
} from '@webpob/craft';
import { registerBaseItems, registerCraftMeta, registerItemMods } from '@webpob/data';
import {
  applyMarkUpgradeFilterToReport,
  classifyDesecrationChoiceOrigin,
  classifyDesecrationGroupOrigin,
  getDesecrationOriginLabel,
  getDesecrationPoolBannerText,
  resolveCraftPoolPreview,
} from './desecrationUiHelpers';

describe('Pending Desecration pool preview', () => {
  let ctx: CraftDataContext;
  beforeAll(() => {
    const load = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
    registerBaseItems(load('bases'));
    registerItemMods(load('item-mods'));
    registerCraftMeta(load('craft-meta'));
    ctx = buildCraftDataContext()!;
  });
  const ring = () => createBlankCraftingItem('Biostatic Ring', ctx, { rarity: 'RARE', itemLevel: 82 });

  it.each([
    { omens: ['OmenoftheLiege'], roll: 0.999 },
    { omens: ['OmenoftheLiege', 'OmenofDextralNecromancy'], roll: 0 },
  ])('keeps $omens and the last suffix slot through reveal until the pick', ({ omens, roll }) => {
    const item = ring();
    const suffixes = computePoolProbabilities(item, ctx).suffixGroups.slice(0, 2);
    item.suffixes = suffixes.map(group => instantiateRolledMod(group.tiers[0]!.mod, 'S', () => 0));
    const bone = applyCraftAction(item, { kind: 'bone', id: 'PreservedCollarbone' }, omens, ctx, () => roll);
    expect(bone.remainingOmenIds).toEqual([]);
    expect(bone.nextState.suffixes).toHaveLength(2);
    expect(bone.nextState.pendingDesecration).toMatchObject({
      boneId: 'PreservedCollarbone', side: 'S', minLevel: 0, desecrationTag: 'amanamu_mod',
    });
    const preview = resolveCraftPoolPreview(bone.nextState, bone.remainingOmenIds, ctx, 'desecrated', 'P', 0);
    expect(preview.query).toEqual({
      pool: 'desecrated', requiredDesecrationTag: 'amanamu_mod', allowedSides: ['S'], minLevel: 0,
    });
    expect(preview.previewState.pendingDesecration).toBeUndefined();
    expect(preview.report.prefixGroups).toEqual([]);
    const tiers = preview.report.suffixGroups.flatMap(group => group.tiers);
    expect(tiers.length).toBeGreaterThan(0);
    expect(tiers.every(({ mod }) => mod.p === 'desecrated' && mod.tags?.includes('amanamu_mod'))).toBe(true);
    const tag = preview.query.requiredDesecrationTag;
    expect(getDesecrationPoolBannerText(tag, 'en')).toContain('exclusive Amanamu modifiers');
    expect(getDesecrationPoolBannerText(tag, 'zh-CN')).toContain('仅包含「阿姆那姆」专属词缀');
    expect(getDesecrationPoolBannerText(tag, 'zh-TW')).toContain('僅包含「阿姆那姆」專屬詞綴');

    const reveal = applyCraftAction(bone.nextState, { kind: 'reveal' }, [], ctx, () => 0);
    expect(reveal.ok).toBe(true);
    const liveOmens = ['OmenoftheSovereign', 'OmenofSinistralNecromancy'];
    const revealed = resolveCraftPoolPreview(reveal.nextState, liveOmens, ctx, 'desecrated', 'ALL', 0);
    expect(revealed.query).toEqual(preview.query);
    expect(revealed.report).toEqual(preview.report);
    const pick = applyCraftAction(reveal.nextState, { kind: 'pick_reveal', choiceIndex: 0 }, [], ctx, () => 0);
    expect(pick.ok).toBe(true);
    expect(pick.nextState.pendingDesecration).toBeUndefined();
    const live = resolveCraftPoolPreview(pick.nextState, liveOmens, ctx, 'desecrated', 'ALL', 0);
    expect(live.query).toMatchObject({ requiredDesecrationTag: 'ulaman_mod', allowedSides: ['P'] });
    expect(resolveCraftPoolPreview(pick.nextState, liveOmens, ctx, 'desecrated', 'S', 0).query.allowedSides).toEqual(['S']);
    const regular = resolveCraftPoolPreview(pick.nextState, [], ctx, 'desecrated', 'ALL', 0);
    expect(regular.query.requiredDesecrationTag).toBeUndefined();
    expect(regular.report.prefixGroups.some(group => group.tiers.some(t => t.mod.p === 'item'))).toBe(true);
  });

  it('honors the higher level floor and the Mark on a pending regular reveal despite a new Lich Omen', () => {
    const item = ring();
    item.pendingDesecration = {
      boneId: 'AncientCollarbone', side: 'P', minLevel: 40, upgradedFromMark: true, rerollsRemaining: 0,
    };
    for (const minLevel of [0, 50]) {
      const preview = resolveCraftPoolPreview(item, ['OmenoftheLiege'], ctx, 'desecrated', 'ALL', minLevel);
      expect(preview.query.requiredDesecrationTag).toBeUndefined();
      expect(preview.query.minLevel).toBe(Math.max(minLevel, 40));
      const unfiltered = computePoolProbabilities(preview.previewState, ctx, preview.query);
      expect(preview.report.totalWeight).toBeLessThan(unfiltered.totalWeight);
      expect(preview.report).toEqual(applyMarkUpgradeFilterToReport(unfiltered, true));
    }
  });

  it('keeps the top half of distinct levels per family and recomputes side, family and tier weights', () => {
    const tier = (side: 'P' | 'S', group: string, lv: number, weight: number) => ({
      mod: { ...ctx.mods[0]!, t: side, g: group, lv }, side, tierRank: 1,
      baseWeight: weight, effectiveWeight: weight, confidence: 'unverified_1_0' as const,
    });
    const report = buildPoolReport('desecrated', [
      tier('P', 'A', 60, 3), tier('P', 'A', 40, 2), tier('P', 'A', 40, 1), tier('P', 'A', 20, 9),
      tier('P', 'B', 70, 2), tier('P', 'B', 10, 9), tier('S', 'C', 30, 2), tier('S', 'C', 5, 9),
    ]);
    expect(applyMarkUpgradeFilterToReport(report, false)).toBe(report);
    const upgraded = applyMarkUpgradeFilterToReport(report, true);
    expect(upgraded).toMatchObject({
      totalWeight: 10, prefixWeight: 8, suffixWeight: 2, prefixProbability: 0.8, suffixProbability: 0.2,
    });
    const family = upgraded.prefixGroups[0]!;
    expect(family).toMatchObject({ group: 'A', totalWeight: 6, motherProbability: 0.6 });
    expect(family.tiers.map(t => t.mod.lv)).toEqual([60, 40, 40]);
    expect(family.tiers[0]).toMatchObject({ probability: 0.3, subProbability: 0.5 });
  });
});

describe('Desecration modifier origins', () => {
  it.each([
    ['desecrated', 'abyss'],
    ['item', 'base'],
    ['jewel', 'base'],
  ])('classifies a revealed %s modifier by its source pool', (pool, expected) => {
    expect(classifyDesecrationChoiceOrigin(pool)).toBe(expected);
  });

  it.each([
    { pools: ['desecrated', 'desecrated'], expected: 'abyss' },
    { pools: ['item', 'jewel'], expected: 'base' },
    { pools: ['item', 'desecrated'], expected: 'mixed' },
    { pools: ['desecrated', 'jewel'], expected: 'mixed' },
  ])('classifies all tiers in $pools as $expected', ({ pools, expected }) => {
    expect(classifyDesecrationGroupOrigin(pools)).toBe(expected);
  });
});

describe.each([
  {
    locale: 'zh-CN',
    full: ['渎灵专属', '基础词缀', '基础+渎灵'],
    compact: ['渎灵专属', '基础', '基础+渎灵'],
    regular: '常规渎灵揭露同时包含基础词缀与渎灵专属词缀；勾选深渊领主预兆后仅抽取对应领主专属词缀。',
    names: { amanamu_mod: '阿姆那姆', ulaman_mod: '乌拉曼', kurgal_mod: '古加尔' },
    restricted: (name: string) => `已启用领主预兆：当前渎灵揭露池仅包含「${name}」专属词缀（不含常规基础词缀）。`,
  },
  {
    locale: 'zh-TW',
    full: ['褻瀆專屬', '基礎詞綴', '基礎+褻瀆'],
    compact: ['褻瀆專屬', '基礎', '基礎+褻瀆'],
    regular: '常規褻瀆揭露同時包含基礎詞綴與褻瀆專屬詞綴；勾選深淵領主預兆後僅抽取對應領主專屬詞綴。',
    names: { amanamu_mod: '阿姆那姆', ulaman_mod: '烏拉曼', kurgal_mod: '古加爾' },
    restricted: (name: string) => `已啟用領主預兆：目前褻瀆揭露池僅包含「${name}」專屬詞綴（不含常規基礎詞綴）。`,
  },
  {
    locale: 'en',
    full: ['Abyss Exclusive', 'Base Mod', 'Base + Abyss'],
    compact: ['Abyss', 'Base', 'Base + Abyss'],
    regular: "Regular Desecration draws from both base explicit and Abyss-exclusive modifiers; activating a Lich Omen restricts the pool to that Lich's exclusive modifiers.",
    names: { amanamu_mod: 'Amanamu', ulaman_mod: 'Ulaman', kurgal_mod: 'Kurgal' },
    restricted: (name: string) => `Lich Omen active: this Desecration pool is restricted to exclusive ${name} modifiers (base modifiers excluded).`,
  },
] as const)('Desecration guidance in $locale', ({ locale, full, compact, regular, names, restricted }) => {
  const origins = ['abyss', 'base', 'mixed'] as const;

  it('uses full labels on choices and compact labels in the pool', () => {
    expect(origins.map(origin => getDesecrationOriginLabel(origin, locale))).toEqual(full);
    expect(origins.map(origin => getDesecrationOriginLabel(origin, locale, true))).toEqual(compact);
  });

  it('explains the combined pool without an Omen', () => {
    expect(getDesecrationPoolBannerText(undefined, locale)).toBe(regular);
  });

  it.each(Object.entries(names))('names the Lich and excludes base mods for %s', (tag, name) => {
    expect(getDesecrationPoolBannerText(tag, locale)).toBe(restricted(name));
  });

  if (locale !== 'en') {
    it('keeps English, internal tags and markup out of localized guidance', () => {
      for (const tag of [undefined, ...Object.keys(names), 'unknown_mod']) {
        expect(getDesecrationPoolBannerText(tag, locale)).not.toMatch(/[a-zA-Z\[\]|]/);
      }
    });
  }
});

describe('Operation-scoped legacy Omen pool previews', () => {
  let ctx: CraftDataContext;
  beforeAll(() => {
    const load = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
    registerBaseItems(load('bases'));
    registerItemMods(load('item-mods'));
    registerCraftMeta(load('craft-meta'));
    ctx = buildCraftDataContext()!;
  });

  it('does not let legacy OmenofHomogenisingCoronation empty the rare Gold Ring Exalt pool', () => {
    const ring = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'RARE' });
    const plain = resolveCraftPoolPreview(ring, [], ctx, 'normal', 'ALL', 0);
    const withCoronationDefault = resolveCraftPoolPreview(ring, ['OmenofHomogenisingCoronation'], ctx, 'normal', 'ALL', 0);
    const withCoronationExalt = resolveCraftPoolPreview(
      ring, ['OmenofHomogenisingCoronation'], ctx, 'normal', 'ALL', 0, { operation: 'exalt' },
    );
    expect(plain.report.totalWeight).toBeGreaterThan(0);
    expect(withCoronationDefault.report.totalWeight).toBe(plain.report.totalWeight);
    expect(withCoronationExalt.report.totalWeight).toBe(plain.report.totalWeight);

    // On Regal hover, OmenofHomogenisingCoronation DOES apply its homogenising filter.
    const magicRing = createBlankCraftingItem('Gold Ring', ctx, { itemLevel: 82, rarity: 'MAGIC' });
    const regalWithCoronation = resolveCraftPoolPreview(
      magicRing, ['OmenofHomogenisingCoronation'], ctx, 'normal', 'ALL', 0, { rarityOverride: 'RARE', operation: 'regal' },
    );
    expect(regalWithCoronation.query.homogenisingTags).toBeDefined();
    expect(regalWithCoronation.report.totalWeight).toBe(0);
  });
});
