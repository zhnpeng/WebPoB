import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { t } from '@webpob/i18n';
import {
  registerBaseItems,
  registerCraftMeta,
  registerItemMods,
  type CompactBaseItemsPayload,
  type CompactItemModsPayload,
  type CraftMetaPayload,
  type CraftMarkDef,
  type CraftOmenDef,
  type CraftCatalystDef,
  type ModWeightConfidence,
  type CompactItemModEntry,
} from '@webpob/data';
import {
  buildCraftDataContext,
  createBlankCraftingItem,
  DEFAULT_CRAFT_PRICES,
  getMaterialPriceEx,
  instantiateRolledMod,
  solveCraftingRoutes,
  validateCraftAction,
  type CraftDataContext,
  type CraftRouteGoal,
} from '@webpob/craft';
import { createGuidedBase } from '../../components/poe2/CraftingSimulatorTab';
import { CraftingRoutePlannerModal } from '../../components/poe2/CraftingRoutePlannerModal';
import {
  CRAFTING_SYSTEM_GUIDE_IDS,
  formatCraftText,
  formatMarkKindLabel,
  formatWeightConfidenceLabel,
  getAffixStateBadges,
  getItemStateBadges,
  getApplicableCatalysts,
  getCraftingReferenceComboCopy,
  matchesCraftGuideOmenQuery,
  getCatalystMaxCap,
  getEligibleMarkTargets,
  getRoutePlannerEditableMaterials,
  getCraftItemIconSpec,
  getCraftMaterialLabel,
  getCraftModLines,
  getCatalystDescription,
  getCraftingSystemGuide,
  isGuidedSessionCompatible,
  listCraftGuideGoalGroups,
  searchCraftBases,
  buildActiveOmensSummary,
  buildMaterialInspectorDetail,
  findWhittlingTargetAffixes,
  formatBoneTargetLabel,
  formatCatalystQualityLabel,
  formatEssenceTierLabel,
  formatItemClassLabel,
  formatRarityLabel,
  formatResistTypeLabel,
  getCurrencyBriefTag,
  getOmenTriggerAndBrief,
} from './craftingGuide';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../public/data');

describe('PoE 2 1.0 Crafting Guide & Live Effect Inspector', () => {
  let ctx: CraftDataContext;

  beforeAll(() => {
    const bases = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-bases.json'), 'utf8')) as CompactBaseItemsPayload;
    const mods = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-item-mods.json'), 'utf8')) as CompactItemModsPayload;
    const meta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'poe2-craft-meta.json'), 'utf8')) as CraftMetaPayload;
    registerBaseItems(bases);
    registerItemMods(mods);
    registerCraftMeta(meta);
    const built = buildCraftDataContext();
    if (!built) throw new Error('Failed to build CraftDataContext');
    ctx = built;
  });

  it('analyzes a flexible-only route and forces a clean base when the workbench level differs', () => {
    const item = createBlankCraftingItem('Crimson Amulet', ctx, { itemLevel: 82 });
    item.suffixLimitBonus = 1;
    const start = vi.fn();
    type Control = {
      children: ReactNode; type?: string; 'data-testid'?: string; checked?: boolean; disabled?: boolean;
      onClick: () => void; onChange: (event: { target: { checked: boolean } }) => void;
    };
    function controls(view: ReactNode): Control[] {
      return Children.toArray(view).flatMap(el => {
        if (!isValidElement<Control>(el)) return [];
        return el.type === 'button' || el.type === 'input' ? [el.props] : controls(el.props.children);
      });
    }
    let first = true;
    const html = renderToStaticMarkup(createElement(function TestPlanner() {
      const view = CraftingRoutePlannerModal({
        open: true, onClose: vi.fn(), locale: 'en', ctx, onStartGuidedRoute: start,
        currentWorkbenchItem: first ? item : { ...item, itemLevel: 81 },
      });
      const fields = controls(view);
      const prepare = fields.find(field => field.type === 'checkbox' && !field['data-testid'])!;
      if (first) {
        first = false;
        prepare.onChange({ target: { checked: false } });
        fields.find(field => Children.toArray(field.children).includes('Any Elemental Resistance (Fire / Cold / Lightning)'))!.onClick();
      } else {
        expect(prepare).toMatchObject({ checked: true, disabled: true });
        fields.find(field => field['data-testid'] === 'craft-route-start-guide-btn')!.onClick();
      }
      return view;
    }));
    expect(html).toContain('craft-route-ilvl-optimizer');
    expect(html).toContain('Target Affixes (P 0/3 · S 1/3)');
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ itemLevel: 82, targets: [] }), expect.anything(), true);
  });

  it('pre-fractures a flexible target outside the fixed target array on the intended base', () => {
    const goal: CraftRouteGoal = {
      baseName: 'Crimson Amulet', itemLevel: 82,
      targets: [{ side: 'P', group: 'IncreasedLife', maxTierRank: 99 }],
      flexibleGroups: [{
        id: 'resistance', side: 'S', groups: ['FireResistance', 'ColdResistance'], minCount: 1, maxTierRank: 1,
        labelEn: 'Resistance', labelZh: '抗性', labelZhTw: '抗性',
      }],
    };
    const report = solveCraftingRoutes(goal, ctx, DEFAULT_CRAFT_PRICES);
    const route = report.routes.find(r => r.strategyId === 'pre_fractured')!;
    expect(route.fracturedTargetIndex).toBe(1);
    const item = createGuidedBase(goal, route, ctx);
    expect(item).toMatchObject({
      baseName: goal.baseName, itemLevel: goal.itemLevel, rarity: 'RARE', slotType: 'Amulet',
      suffixes: [{ isFractured: true, tierRank: 1 }],
    });
    expect(goal.flexibleGroups![0]!.groups).toContain(item?.suffixes[0]?.group);
  });

  it.each([
    ['VaalInfuser', 'Vaal Infuser', '瓦尔助能装置', '瓦爾助能裝置'],
    ['astrids_creativity', "Astrid's Creativity", '阿斯特丽德的创造', '阿斯特麗德的創造'],
    ['AstridsCreativity', "Astrid's Creativity", '阿斯特丽德的创造', '阿斯特麗德的創造'],
    ['Passion of Aldur', 'Passion of Aldur', '奥杜尔之热情', '奧杜爾之熱情'],
    ['Legacy of Aegis Aurora', 'Legacy of Aegis Aurora', '幻芒圣盾之遗产', '傳承．幻芒聖盾'],
    ['LiquidIre', 'Distilled Ire', '蒸馏的愤怒', '蒸餾的憤怒'],
    ['ConcentratedLiquidIsolation', 'Concentrated Isolation', '浓缩的孤独', '濃縮的孤獨'],
  ])('localizes the endgame material %s in all three locales', (id, en, zh, zhTw) => {
    expect(getCraftMaterialLabel(id, ctx, 'en')).toBe(en);
    expect(getCraftMaterialLabel(id, ctx, 'zh-CN')).toBe(zh);
    expect(getCraftMaterialLabel(id, ctx, 'zh-TW')).toBe(zhTw);
  });

  it('provides clean trilingual micro-labels for all currencies, omens, bones, catalysts, and fluxes without raw English leakage in Chinese', () => {
    expect(formatRarityLabel('NORMAL', 'zh-CN')).toContain('白装');
    expect(formatRarityLabel('RARE', 'zh-TW')).toContain('黃裝');
    expect(formatItemClassLabel('Wand', 'zh-CN')).toBe('法杖');
    expect(formatEssenceTierLabel('perfect', 'zh-CN')).toContain('完美');
    expect(formatBoneTargetLabel('weapon', 'zh-CN')).toContain('武器');
    expect(formatResistTypeLabel('chaos', 'zh-CN')).toContain('混沌抗性');

    for (const cat of ctx.meta.catalysts) {
      const zhLabel = formatCatalystQualityLabel(cat.qualityTag, 'zh-CN');
      const twLabel = formatCatalystQualityLabel(cat.qualityTag, 'zh-TW');
      expect(zhLabel).not.toBe(cat.qualityTag);
      expect(twLabel).not.toBe(cat.qualityTag);
    }

    for (const cur of ctx.meta.currencies) {
      expect(getCurrencyBriefTag(cur, 'zh-CN').length).toBeGreaterThan(0);
      expect(getCurrencyBriefTag(cur, 'en').length).toBeGreaterThan(0);
      expect(getCurrencyBriefTag(cur, 'zh-TW').length).toBeGreaterThan(0);
    }

    for (const omen of ctx.meta.omens) {
      const zhInfo = getOmenTriggerAndBrief(omen, 'zh-CN');
      const enInfo = getOmenTriggerAndBrief(omen, 'en');
      expect(zhInfo.triggerLabel.length).toBeGreaterThan(0);
      expect(zhInfo.briefEffect.length).toBeGreaterThan(0);
      expect(enInfo.triggerLabel.length).toBeGreaterThan(0);
      if (omen.id.includes('Sinistral')) {
        expect(zhInfo.briefEffect).toContain('前缀');
      }
      if (omen.id.includes('Dextral')) {
        expect(zhInfo.briefEffect).toContain('后缀');
      }
    }
  });

  it('localizes PoE 2 1.0 item classes including Trap, Quarterstaff, Shield, Flask, and Transcendent Limb across en/zh-CN/zh-TW', () => {
    const cases: Array<[itemClass: string, en: string, zh: string, zhTw: string]> = [
      ['Trap', 'Trap', '陷阱', '陷阱'],
      ['Quarterstaff', 'Quarterstaff', '细杖', '細杖'],
      ['Warstaff', 'Quarterstaff', '细杖', '細杖'],
      ['Shield', 'Shield', '盾牌', '盾牌'],
      ['Buckler', 'Buckler', '轻盾', '輕盾'],
      ['Flask', 'Flask', '药剂', '藥劑'],
      ['Transcendent Limb', 'Transcendent Limb', '超凡义肢', '超凡義肢'],
    ];
    for (const [cls, en, zh, zhTw] of cases) {
      expect(formatItemClassLabel(cls, 'en')).toBe(en);
      expect(formatItemClassLabel(cls, 'zh-CN')).toBe(zh);
      expect(formatItemClassLabel(cls, 'zh-TW')).toBe(zhTw);
    }
  });

  it('explains disabled reasons on unusable orbs and previews Omen synergies & Whittling lowest-level targets', () => {
    const wand = createBlankCraftingItem('Attuned Wand', ctx, {
      itemLevel: 82,
      rarity: 'NORMAL',
    });

    // Inspecting Fracturing Orb on a Normal item still returns full description + why it's disabled
    const disabledFracture = buildMaterialInspectorDetail(
      { kind: 'currency', id: 'FracturingOrb' },
      wand,
      [],
      ctx,
      'zh-CN',
    );
    expect(disabledFracture).not.toBeNull();
    expect(disabledFracture?.isValidAction).toBe(false);
    expect(disabledFracture?.description).toContain('破溃');
    expect(disabledFracture?.disabledReason).toContain('稀有');

    // Build a Rare wand with a low-level prefix (Lv.12..25), high-level prefix (Lv≥55), and even lower-level suffix (Lv<12)
    const lowPrefixMod = ctx.mods.find((m) => m.p === 'item' && m.t === 'P' && m.lv >= 12 && m.lv <= 25 && m.s.length > 0)!;
    const highPrefixMod = ctx.mods.find((m) => m.p === 'item' && m.t === 'P' && m.lv >= 55 && m.g !== lowPrefixMod.g)!;
    const veryLowSuffixMod = ctx.mods.find((m) => m.p === 'item' && m.t === 'S' && m.lv >= 1 && m.lv < lowPrefixMod.lv && m.s.length > 0)!;

    const rareWand = {
      ...wand,
      rarity: 'RARE' as const,
      prefixes: [
        instantiateRolledMod(lowPrefixMod, 'P', () => 0.5, { tierRank: 6 }),
        instantiateRolledMod(highPrefixMod, 'P', () => 0.5, { tierRank: 1 }),
      ],
      suffixes: [
        instantiateRolledMod(veryLowSuffixMod, 'S', () => 0.5, { tierRank: 7 }),
      ],
    };

    // Whittling alone targets the overall lowest-level affix (the very low suffix)
    const overallTargets = findWhittlingTargetAffixes(rareWand, ['OmenofWhittling'], ctx);
    expect(overallTargets).toHaveLength(1);
    expect(overallTargets[0]?.modId).toBe(veryLowSuffixMod.id);

    // Whittling + Sinistral Erasure locks Suffixes and targets only the lowest-level Prefix!
    const activeOmens = ['OmenofWhittling', 'OmenofSinistralErasure'];
    const prefixTargets = findWhittlingTargetAffixes(rareWand, activeOmens, ctx);
    expect(prefixTargets).toHaveLength(1);
    expect(prefixTargets[0]?.modId).toBe(lowPrefixMod.id);

    const chaosInspector = buildMaterialInspectorDetail(
      { kind: 'currency', id: 'PerfectChaosOrb' },
      rareWand,
      activeOmens,
      ctx,
      'zh-CN',
    );
    expect(chaosInspector?.isValidAction).toBe(true);
    expect(chaosInspector?.synergyText).toContain('消减预兆');
    expect(chaosInspector?.synergyText).toContain('左旋消抹预兆');
    expect(chaosInspector?.whittlingTargets?.[0]).toContain(`Lv.${lowPrefixMod.lv}`);

    const summary = buildActiveOmensSummary(activeOmens, rareWand, ctx, 'zh-CN');
    expect(summary.items).toHaveLength(2);
    expect(summary.whittlingTargets[0]).toContain(`Lv.${lowPrefixMod.lv}`);
  });

  const locales = ['en', 'zh-CN', 'zh-TW'] as const;
  const makeMark = (kind: CraftMarkDef['kind'] = 'forgemark'): CraftMarkDef => ({
    id: `synthetic_${kind}`, kind, minLevel: 0, targetGroup: 'weapon',
    en: 'Synthetic Forgemark', zh: '测试熔炉印记', zhTw: '測試熔爐印記',
    descEn: 'Marks an eligible modifier.', descZh: '标记可用词缀。', descZhTw: '標記可用詞綴。',
  });
  const makeOmen = (id: string, operation: CraftOmenDef['operation']): CraftOmenDef => ({
    id, operation, group: 'equipment', exclusiveGroup: id,
    en: 'Synthetic Omen', zh: '测试预兆', zhTw: '測試預兆',
    descEn: 'Synthetic description.', descZh: '测试说明。', descZhTw: '測試說明。',
  });
  const makeMod = (id: string, pool: CompactItemModEntry['p'], side: 'P' | 'S' = 'S'): CompactItemModEntry => ({
    id, p: pool, t: side, lv: 1, g: id, w: { default: 1 },
    s: ['[Life|Life] +10'], sz: ['[Life|生命] +10'], stw: ['[Life|生命] +10'],
  });
  const makeRare = () => ({
    ...createBlankCraftingItem('Attuned Wand', ctx, { itemLevel: 82, rarity: 'RARE' }),
    prefixes: [instantiateRolledMod(makeMod('prefix', 'item', 'P'), 'P', () => 0.5)],
    suffixes: [instantiateRolledMod(makeMod('suffix', 'item'), 'S', () => 0.5)],
  });

  it.each(locales)('provides complete system descriptions, tips and validation hints in %s', (locale) => {
    expect(CRAFTING_SYSTEM_GUIDE_IDS).toHaveLength(17);
    for (const id of CRAFTING_SYSTEM_GUIDE_IDS) {
      const guide = getCraftingSystemGuide(id, locale);
      expect(guide.id).toBe(id);
      for (const value of [guide.title, guide.description, guide.hint]) {
        expect(value.length).toBeGreaterThan(3);
        expect(value).not.toMatch(/\[[^\]]+\|[^\]]+\]|craft\.|Omenof|synthetic_/);
        if (locale !== 'en') expect(value).toMatch(/[\u3400-\u9fff]/);
        if (locale === 'zh-CN') expect(value).not.toMatch(/亵渎|之兆|分裂|重铸工作台/);
      }
    }
    expect(getCraftingSystemGuide('minimum_modifier_level', locale).description).toMatch(locale === 'en' ? /highest tier.*below/ : /最高[阶階].*低[于於]/);
    expect(getCraftingSystemGuide('alchemy_omens', locale).description).toMatch(locale === 'en' ? /maximises/ : /最大化/);
    expect(getCraftingSystemGuide('sanctification', locale).description).toContain('0.78–1.22');
  });

  it.each(locales)('describes every new equipment Omen and its correct trigger in %s', (locale) => {
    const definitions = [
      ['OmenofSinistralAlchemy', 'alchemy', 'P'], ['OmenofDextralAlchemy', 'alchemy', 'S'],
      ['OmenofSinistralCoronation', 'regal', 'P'], ['OmenofDextralCoronation', 'regal', 'S'],
      ['OmenofGreaterAnnulment', 'annul', undefined], ['OmenoftheBlessed', 'divine', undefined],
      ['OmenofSanctification', 'divine', undefined], ['OmenofPutrefaction', 'desecrate', undefined],
      ['OmenofCorruption', 'vaal', undefined],
    ] as const;
    for (const [id, operation, side] of definitions) {
      const info = getOmenTriggerAndBrief(makeOmen(id, operation), locale);
      expect(info.proTip?.length).toBeGreaterThan(20);
      expect(info.briefEffect).not.toContain(id);
      if (side) expect(info.briefEffect).toContain(locale === 'en' ? side === 'P' ? operation === 'alchemy' ? 'prefixes' : 'Prefix' : operation === 'alchemy' ? 'suffixes' : 'Suffix' : side === 'P' ? locale === 'zh-CN' ? '前缀' : '前綴' : locale === 'zh-CN' ? '后缀' : '後綴');
      const trigger = operation === 'desecrate' ? locale === 'en' ? 'Desecrate' : locale === 'zh-CN' ? '深渊骸骨' : '深淵骸骨'
        : operation === 'vaal' ? locale === 'en' ? 'Vaal Orb' : locale === 'zh-CN' ? '瓦尔宝珠' : '瓦爾寶珠'
        : operation === 'divine' ? locale === 'en' ? 'Divine' : locale === 'zh-CN' ? '神圣石' : '神聖石'
          : operation === 'regal' ? locale === 'en' ? 'Regal' : '富豪石'
            : operation === 'alchemy' ? locale === 'en' ? 'Alchemy' : locale === 'zh-CN' ? '点金石' : '點金石'
              : locale === 'en' ? 'Annul' : locale === 'zh-CN' ? '剥离石' : '剝離石';
      expect(info.triggerLabel).toBe(trigger);
    }
  });

  it.each(locales)('pairs Putrefaction with Abyssal bones and Corruption with Vaal Orbs in %s', (locale) => {
    const guide = getCraftingSystemGuide('putrefaction', locale);
    expect(guide.description).toMatch(locale === 'en' ? /Abyssal Desecration Bones/ : locale === 'zh-CN' ? /深渊骸骨.*渎灵/ : /深淵骸骨.*褻瀆/);
    expect(guide.description + guide.hint).not.toMatch(/Vaal Orb|瓦尔宝珠|瓦爾寶珠|\[[^\]]+\|/);
    const vaal = getCraftingSystemGuide('vaal', locale);
    expect(vaal.description).toMatch(/Omen of Corruption|腐化预兆|腐化之兆/);
    expect(vaal.description).not.toMatch(/Putrefaction|腐败预兆|腐烂预兆|腐敗/);
  });

  it.each(locales)('explains mark eligibility, immediate tag removal and tier limits in %s', (locale) => {
    for (const kind of ['forgemark', 'upgrading_forgemark', 'bloodmark'] as const) {
      const { description, hint } = getCraftingSystemGuide(kind, locale);
      expect(description).toContain(locale === 'en' ? 'Magic or Rare' : '魔法或稀有');
      expect(description).toContain(locale === 'en' ? 'Desecrated' : locale === 'zh-CN' ? '渎灵' : '褻瀆');
      expect(hint).toMatch(/stay Magic|仍为魔法|仍為魔法/);
      expect(hint).toMatch(/Fractured.*already marked|破溃.*已标记|分裂.*已標記/);
      if (kind === 'upgrading_forgemark') {
        expect(description).toContain('≤ 35');
        expect(description).toMatch(/beyond the usual item level|超出.*物品等/);
      } else {
        expect(description).toMatch(/immediately clears|立即清除/);
        expect(description).toMatch(/without reforging.*Omen of Light|无需重铸或光明预兆|無需重鑄或光明之兆/);
      }
    }
  });

  it.each(locales)('distinguishes all seven confidence sources and all three mark kinds in %s', (locale) => {
    const confidence: ModWeightConfidence[] = ['ggg_exact', 'recomb_verified', 'trade_estimated', 'unverified_1_0', 'bloodforged_uniform', 'desecrated_uniform', 'corrupted_uniform'];
    const labels = confidence.map((c) => formatWeightConfidenceLabel(c, locale));
    expect(new Set(labels).size).toBe(7);
    labels.forEach((label, i) => { expect(label).not.toContain(confidence[i]!); expect(label).not.toContain('craft.'); });
    expect(formatWeightConfidenceLabel('unverified_1_0', locale)).toContain('1.0');
    const markLabels = (['forgemark', 'upgrading_forgemark', 'bloodmark'] as const).map((kind) => formatMarkKindLabel(kind, locale));
    expect(new Set(markLabels).size).toBe(3);
    expect(markLabels[0]).toMatch(locale === 'en' ? /Forgemark/ : locale === 'zh-CN' ? /熔炉印记/ : /熔爐印記/);
  });

  it.each(locales)('renders affix and item state badges without losing multiple simultaneous states in %s', (locale) => {
    const item = makeRare();
    const aff = { ...item.suffixes[0]!, forgemark: { markId: 'test', kind: 'bloodmark' as const, minLevel: 0 }, isBloodforged: true, isMarkOfAbyssalLord: true, sanctifiedMultiplier: 1.12 };
    const affBadges = getAffixStateBadges(aff, locale);
    expect(affBadges).toHaveLength(4);
    expect(affBadges[3]).toContain('1.12');
    const state = { ...item, prefixes: [], suffixes: [aff], sanctified: true, corrupted: true, corruptedImplicits: ['+10'], unstableDesecrationCount: 3, destroyed: true };
    const badges = getItemStateBadges(state, locale);
    expect(badges).toHaveLength(8);
    expect(badges.some((badge) => badge.endsWith('×3'))).toBe(true);
    expect(getItemStateBadges({ ...item, prefixes: [], suffixes: [] }, locale)).toEqual([]);
    expect(getAffixStateBadges({ ...aff, isMarkOfAbyssalLord: false, group: 'MarkOfTheAbyssalLord' }, locale)).toHaveLength(4);
  });

  it.each(['Ring', 'Jewel', 'Wand'])('lists unique trilingual prices for all route materials applicable to %s', (baseClass) => {
    const { marks, omens, bones, fluxes, catalysts } = ctx.meta;
    const materials = getRoutePlannerEditableMaterials(baseClass, ctx, 'en');
    const ids = materials.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const expected = [...(marks ?? []), ...omens, ...bones, ...fluxes, ...getApplicableCatalysts(baseClass, catalysts)];
    expect(new Set(ids)).toEqual(new Set([
      'FracturingOrb', 'DivineOrb', 'ChaosOrb', 'ExaltedOrb', 'OrbofAlchemy', 'CurrencyCorrupt',
      'ArchitectsOrb', 'VaalCultivationOrb', 'PerfectOrbofTransmutation', 'PerfectOrbofAugmentation',
      'VaalInfuser', 'HinekorasLock',
      'PerfectExaltedOrb', 'GreaterExaltedOrb', 'PerfectChaosOrb', 'GreaterChaosOrb', 'PerfectRegalOrb', 'OrbofAnnulment',
      'essence:greater', 'essence:perfect', 'essence:corrupted', 'alloy:default', ...expected.map((m) => m.id),
    ]));
    expect(ids).toEqual(expect.arrayContaining([
      'OmenofSinistralAnnulment', 'OmenofDextralAnnulment', 'OmenoftheLiege', 'OmenoftheSovereign',
      'OmenoftheBlackblooded', 'OmenofHomogenisingCoronation', 'OmenofHomogenisingExaltation',
    ]));
    for (const locale of locales) {
      for (const { label } of getRoutePlannerEditableMaterials(baseClass, ctx, locale)) {
        expect(label).toMatch(locale === 'en' ? /[a-z]/i : /[\u3400-\u9fff]/);
        expect(label).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
      }
    }
  });

  it.each(locales)('uses exact catalog names for every priced Omen and Mark in %s', locale => {
    const field = locale === 'en' ? 'en' : locale === 'zh-TW' ? 'zhTw' : 'zh';
    const prices = new Map(getRoutePlannerEditableMaterials('Ring', ctx, locale).map(row => [row.id, row.label]));
    const alloy = { en: 'Verisium Alloy (avg)', zh: '维里西姆合金（均价）', zhTw: '維里西姆合金（均價）' };
    expect(prices.get('alloy:default')).toBe(alloy[field]);
    expect(getCraftMaterialLabel('alloy:default', ctx, locale)).toBe(alloy[field]);
    const { omens, marks = [] } = ctx.meta;
    expect(omens).toHaveLength(30);
    expect(marks).toHaveLength(18);
    for (const entry of [...omens, ...marks]) {
      expect(prices.get(entry.id), entry.id).toBe(entry[field]);
      expect(getCraftMaterialLabel(entry.id, ctx, locale), entry.id).toBe(entry[field]);
    }
    const catalyst = ctx.meta.catalysts.find(cat => cat.targetCategory !== 'jewel')!;
    const description = getCatalystDescription(catalyst, locale);
    expect(description).toContain(omens.find(o => o.id === 'OmenofCatalysingExaltation')![field]);
    const tips = omens.map(omen => getOmenTriggerAndBrief(omen, locale).proTip);
    const currencyTips = ctx.meta.currencies.map(({ id }) =>
      buildMaterialInspectorDetail({ kind: 'currency', id }, makeRare(), [], ctx, locale)?.proTip);
    const guide = [description, ...tips, ...currencyTips].join(' ');
    for (const id of ['OmenofWhittling', 'OmenofLight', 'OmenofSinistralErasure', 'OmenofDextralErasure',
      'OmenofSinistralExaltation', 'OmenofDextralExaltation', 'OmenofGreaterExaltation']) {
      expect(guide, id).toContain(prices.get(id)!);
    }
    if (locale === 'zh-CN') expect(guide).not.toContain('之兆');
    if (locale === 'zh-TW') expect([...prices.values(), guide].join(' ')).not.toMatch(/維裏西姆|削切預兆|催化崇高預兆|光明預兆/);
  });

  it('filters Refined Catalysts for Jewels and defaults legacy catalysts to jewellery only', () => {
    const ordinary = ctx.meta.catalysts[0]!;
    const refined: CraftCatalystDef = { ...ordinary, id: 'refined', targetCategory: 'jewel' };
    const jewellery: CraftCatalystDef = { ...ordinary, id: 'jewellery', targetCategory: 'jewellery' };
    const cats = [ordinary, refined, jewellery];
    expect(formatCatalystQualityLabel('untranslated_quality_tag', 'zh-CN')).toBe('词缀品质');
    expect(formatCatalystQualityLabel('untranslated_quality_tag', 'zh-TW')).toBe('詞綴品質');
    expect(getApplicableCatalysts('Jewel', cats).map((c) => c.id)).toEqual(['refined']);
    for (const cls of ['Ring', 'Amulet']) expect(getApplicableCatalysts(cls, cats).map((c) => c.id)).toEqual([ordinary.id, 'jewellery']);
    for (const cls of ['Belt', 'Wand', 'Flask', 'Charm']) expect(getApplicableCatalysts(cls, cats)).toEqual([]);
    // Grasping Mail (Body Armour with "Catalysts can be applied to this item") allows jewellery catalysts (P1-7).
    expect(getApplicableCatalysts('Body Armour', cats, {
      implicits: ['Can roll Ring Modifiers', 'Catalysts can be applied to this item'],
    }).map((c) => c.id)).toEqual([ordinary.id, 'jewellery']);
    expect(getApplicableCatalysts('Body Armour', cats, {
      explicits: ['Catalysts can be applied to this item'],
    }).map((c) => c.id)).toEqual([ordinary.id, 'jewellery']);
    expect(getApplicableCatalysts('Body Armour', cats, { implicits: [] })).toEqual([]);
    for (const locale of locales) {
      expect(getCatalystDescription(refined, locale)).toContain(locale === 'en' ? 'Jewels' : locale === 'zh-CN' ? '珠宝' : '珠寶');
      expect(getCatalystDescription(ordinary, locale)).toContain('20%');
    }
  });

  it('stacks Breach ring and essence quality once each and ignores unrevealed replacements', () => {
    const item = { ...makeRare(), itemClass: 'Amulet', implicits: [] };
    const line = '+20% to Maximum Quality';
    const essence = { ...item.prefixes[0]!, group: 'LocalMaximumQuality', enLines: [line] };
    expect(getCatalystMaxCap(item)).toBe(20);
    expect(getCatalystMaxCap({ ...item, prefixes: [essence] })).toBe(40);
    expect(getCatalystMaxCap({ ...item, prefixes: [{ ...essence, enLines: [] }] })).toBe(40);
    expect(getCatalystMaxCap({ ...item, suffixes: [{ ...item.suffixes[0]!, enLines: [line.toLowerCase()] }] })).toBe(40);
    const ring = { ...item, itemClass: 'Ring', implicits: [line], prefixes: [essence] };
    expect(getCatalystMaxCap(ring)).toBe(60);
    for (const kind of ['forgemark', 'bloodmark', 'upgrading_forgemark'] as const) {
      const marked = { ...essence, forgemark: { markId: 'test', kind, minLevel: 0 } };
      expect(getCatalystMaxCap({ ...ring, prefixes: [marked] })).toBe(kind === 'upgrading_forgemark' ? 60 : 40);
    }
    for (const locale of locales) {
      const cat = ctx.meta.catalysts[0]!;
      const detail = buildMaterialInspectorDetail({ kind: 'catalyst', id: cat.id }, ring, [], ctx, locale);
      expect(detail?.triggerOrTierBadge).toContain('0/60%');
      expect(detail?.description).toContain('60%');
    }
  });

  it.each(['MAGIC', 'RARE'] as const)('allows eligible Desecrated targets on %s items', (rarity) => {
    const base = makeRare();
    const suffix = { ...base.suffixes[0]!, isDesecrated: true };
    const item = { ...base, rarity, itemLevel: 35, suffixes: [suffix] };
    for (const kind of ['forgemark', 'upgrading_forgemark', 'bloodmark'] as const) {
      expect(getEligibleMarkTargets(item, makeMark(kind))).toContain(suffix);
    }
    expect(getEligibleMarkTargets({ ...item, itemLevel: 36 }, makeMark('upgrading_forgemark'))).toEqual([]);
    expect(getEligibleMarkTargets(item, { ...makeMark(), minLevel: 36 })).toEqual([]);
    expect(getEligibleMarkTargets(item, { ...makeMark('bloodmark'), sideRestriction: 'P' })).toEqual([]);
  });

  it('excludes unfractured Bloodforged suffixes from the picker and mark action', () => {
    const item = makeRare();
    const suffix = item.suffixes[0]!;
    suffix.isBloodforged = true;
    const mark = ctx.meta.marks!.find((m) => m.kind === 'forgemark' && m.targetGroup === 'weapon')!;
    const action = { kind: 'mark', id: mark.id, targetUid: suffix.uid } as const;
    expect(validateCraftAction(item, action, [], ctx).reasonCode).toBe('invalid_mark_affix');
    expect(getEligibleMarkTargets(item, mark)).not.toContain(suffix);
    expect(getEligibleMarkTargets(item, mark, ctx)).not.toContain(suffix);
  });

  it('uses tier availability for upgrading marks and always excludes crafted affixes', () => {
    const item = { ...makeRare(), itemLevel: 35 };
    const mark = ctx.meta.marks!.find((m) => m.kind === 'upgrading_forgemark' && m.targetGroup === 'weapon')!;
    const low = item.prefixes[0]!;
    const top = item.suffixes[0]!;
    const mods = [makeMod('prefix', 'item', 'P'), { ...makeMod('higher', 'item', 'P'), g: low.group, lv: 20 },
      makeMod('suffix', 'item')];
    const testCtx = { ...ctx, mods, modById: new Map(mods.map((m) => [m.id, m])) };
    expect(getEligibleMarkTargets(item, mark)).toEqual([low, top]);
    expect(getEligibleMarkTargets(item, mark, testCtx)).toEqual([low]);
    low.isCrafted = true;
    expect(getEligibleMarkTargets(item, mark)).toEqual([top]);
    expect(getEligibleMarkTargets(item, mark, testCtx)).toEqual([]);
  });

  it('offers only structurally eligible mark targets and handles optional metadata safely', () => {
    const item = makeRare();
    const mark = makeMark();
    expect(getEligibleMarkTargets(item, mark)).toHaveLength(2);
    expect(getEligibleMarkTargets(item, { ...mark, sideRestriction: 'P' }).map((a) => a.uid)).toEqual([item.prefixes[0]!.uid]);
    expect(getEligibleMarkTargets(item, makeMark('bloodmark')).map((a) => a.side)).toEqual(['S']);
    for (const override of [{ corrupted: true }, { destroyed: true }, { sanctified: true }, { rarity: 'NORMAL' as const }]) expect(getEligibleMarkTargets({ ...item, ...override }, mark)).toEqual([]);
    expect(getEligibleMarkTargets(item, { ...mark, maxItemLevel: 81 })).toEqual([]);
    expect(getEligibleMarkTargets(item, { ...mark, targetGroup: 'jewel' })).toEqual([]);
    for (const affOverride of [
      { isFractured: true }, { forgemark: { markId: 'test', kind: 'forgemark' as const, minLevel: 0 } },
      { isBloodforged: true }, { pool: 'bloodforged' as const },
    ]) {
      expect(getEligibleMarkTargets({ ...item, prefixes: [], suffixes: [{ ...item.suffixes[0]!, ...affOverride }] }, mark)).toEqual([]);
    }
    const partial = { ...ctx, meta: { ...ctx.meta, marks: undefined, verisiumTransforms: undefined } };
    for (const locale of locales) {
      expect(buildMaterialInspectorDetail({ kind: 'mark', id: mark.id }, item, [], partial, locale)).toBeNull();
      expect(getCraftMaterialLabel(mark.id, partial, locale)).not.toContain(mark.id);
    }
  });

  it.each(locales)('localizes marks, route materials, markup and unknown material fallbacks in %s', (locale) => {
    const mark = makeMark();
    const item = makeRare();
    const mod = makeMod('synthetic_alloy', 'alloy');
    const synthetic = { ...ctx, meta: { ...ctx.meta, marks: [mark] }, modById: new Map([...ctx.modById, [mod.id, mod]]) };
    const name = locale === 'en' ? mark.en : locale === 'zh-CN' ? mark.zh : mark.zhTw;
    expect(getCraftMaterialLabel(mark.id, synthetic, locale)).toBe(name);
    expect(getCraftMaterialLabel(`alloy:${mod.id}`, synthetic, locale)).not.toMatch(/\[|\||synthetic/);
    expect(getCraftMaterialLabel('reforge_marks', synthetic, locale)).toBe(locale === 'en' ? 'Reforge Marks' : locale === 'zh-CN' ? '重铸揭示印记' : '重鑄揭示印記');
    expect(getCraftMaterialLabel('unknown_material_key', synthetic, locale)).not.toContain('unknown_material_key');
    expect(getCraftMaterialLabel('essence:perfect', synthetic, locale)).not.toContain('essence:');
    expect(getCraftMaterialLabel('catalyst:default', synthetic, locale)).not.toContain('catalyst:');
    const detail = buildMaterialInspectorDetail({ kind: 'mark', id: mark.id, targetUid: item.prefixes[0]!.uid }, item, [], synthetic, locale);
    expect(detail?.name).toBe(name);
    expect(detail?.description).toBeTruthy();
    expect(detail?.proTip).toBeTruthy();
    expect(typeof detail?.isValidAction).toBe('boolean');
    const untranslated = { ...mod, sz: undefined, stw: undefined };
    if (locale !== 'en') expect(getCraftModLines(untranslated, locale).join()).not.toContain('Life');
    expect(getCraftModLines(mod, locale).join()).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
  });

  it('uses Tencent 1.0 terms and removes markup from incoming data', () => {
    expect(formatCraftText('[Desecrated|亵渎]词缀 / 分裂 / 腐化之兆', 'zh-CN')).toBe('渎灵词缀 / 破溃 / 腐化预兆');
    expect(formatCraftText('[Life|Life]', 'en')).toBe('Life');
    expect(formatCraftText('分裂石', 'zh-CN')).toBe('破溃宝珠');
    expect(formatCraftText('[Desecrated|褻瀆]', 'zh-TW')).toBe('褻瀆');
    expect(formatCraftText('維里西姆合金', 'zh-TW')).toBe('維里西姆合金');
    const cnOnly = { ...makeMod('test', 'alloy'), stw: undefined, sz: ['鲜血词缀'] };
    expect(getCraftModLines(cnOnly, 'zh-TW')).toEqual(['鮮血詞綴']);
  });

  it('includes eligible Bloodforged suffixes and Alloy modifiers with their real source pools', () => {
    const blood = makeMod('synthetic_blood', 'bloodforged');
    const alloy = makeMod('synthetic_alloy', 'alloy', 'P');
    const excluded = [
      { ...makeMod('wrong_tags', 'alloy'), w: { nonexistent_tag: 100 } },
      { ...makeMod('too_high', 'bloodforged'), lv: 99 },
      makeMod('wrong_side', 'bloodforged', 'P'),
    ];
    const synthetic = { ...ctx, mods: [...ctx.mods, blood, alloy, ...excluded] };
    const groups = listCraftGuideGoalGroups('Attuned Wand', 82, synthetic);
    expect(groups.find((g) => g.bestModId === blood.id)?.origin).toBe('bloodforged');
    expect(groups.find((g) => g.bestModId === alloy.id)?.origin).toBe('alloy');
    for (const mod of excluded) expect(groups.some((g) => g.bestModId === mod.id)).toBe(false);
    expect(listCraftGuideGoalGroups('unknown_base', 82, synthetic)).toEqual([]);
  });


  it('preserves absolute special-pool tier ranks when item level excludes the true T1', () => {
    const low = { ...makeMod('blood_t3', 'bloodforged'), g: 'synthetic_blood_family', lv: 20 };
    const mid = { ...low, id: 'blood_t2', lv: 60 };
    const high = { ...low, id: 'blood_t1', lv: 90 };
    const synthetic = { ...ctx, mods: [...ctx.mods, low, mid, high] };
    const group = listCraftGuideGoalGroups('Attuned Wand', 82, synthetic).find((g) => g.group === low.g)!;
    expect(group.bestModId).toBe(mid.id);
    expect(group.bestTierRank).toBe(2);
    expect(group.totalTiers).toBe(3);
    const lowGroup = listCraftGuideGoalGroups('Attuned Wand', 30, synthetic).find((g) => g.group === low.g)!;
    expect(lowGroup.bestModId).toBe(low.id);
    expect(lowGroup.bestTierRank).toBe(3);
  });

  it.each(locales)('explains the minimum-level exception and Vaal risks in the material inspector in %s', (locale) => {
    const item = makeRare();
    const cur = ctx.meta.currencies.find((c) => c.id === 'PerfectExaltedOrb')!;
    const cutoff = buildMaterialInspectorDetail({ kind: 'currency', id: cur.id }, item, [], ctx, locale)!;
    expect(cutoff.proTip).toMatch(locale === 'en' ? /highest tier.*below/ : /最高[阶階].*低[于於]/);
    const vaal = { ...cur, id: 'SyntheticVaalOrb', operation: 'vaal' as const, minLevel: 0 };
    const synthetic = { ...ctx, meta: { ...ctx.meta, currencies: [...ctx.meta.currencies, vaal] } };
    const info = buildMaterialInspectorDetail({ kind: 'currency', id: vaal.id }, item, [], synthetic, locale)!;
    expect(info.proTip).toContain(locale === 'en' ? 'Corruption' : '腐化');
    expect(info.proTip).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
  });

  it('defines experimental and disclaimer localization keys across all three locales', () => {
    for (const loc of locales) {
      for (const key of ['craft.experimentalTag', 'craft.experimentalBadge', 'craft.disclaimerTitle', 'craft.disclaimerBody', 'craft.routeDisclaimer'] as const) {
        const value = t(loc, key);
        expect(value, `${loc}:${key}`).toBeTruthy();
        expect(value, `${loc}:${key}`).not.toBe(key);
      }
    }
    expect(t('zh-CN', 'craft.disclaimerTitle')).toContain('免责声明');
    expect(t('zh-TW', 'craft.disclaimerTitle')).toContain('免責聲明');
    expect(t('en', 'craft.disclaimerTitle')).toContain('Disclaimer');
  });

  it('searches bases globally by name or item class without gluing level numbers onto base names', () => {
    const scopedOnlyWands = searchCraftBases(ctx, 'zh-CN', '', (cls) => cls === 'Wand');
    expect(scopedOnlyWands.length).toBeGreaterThan(0);
    expect(scopedOnlyWands.every((r) => r.itemClass === 'Wand')).toBe(true);
    expect(scopedOnlyWands.every((r) => !/\(Lv\.\d+\)/.test(r.displayName))).toBe(true);

    // Cross-slot search finds Ring bases even when current scope is Wand
    const ringHits = searchCraftBases(ctx, 'zh-CN', '戒指', (cls) => cls === 'Wand');
    expect(ringHits.length).toBeGreaterThan(0);
    expect(ringHits.some((r) => r.itemClass === 'Ring')).toBe(true);
    expect(ringHits.every((r) => !/\(Lv\.\d+\)/.test(r.displayName))).toBe(true);

    // English & item-class search work cleanly
    const bowHits = searchCraftBases(ctx, 'zh-CN', 'Warmonger Bow', (cls) => cls === 'Wand');
    expect(bowHits[0]?.enName).toBe('Warmonger Bow');
    expect(bowHits[0]?.displayName).not.toMatch(/Lv\./);
  });

  it('resolves authentic inventory icon proportions and slot hints for every PoE 2 craftable class', () => {
    for (const type of ['Targe', 'Crest Shield', 'Tower Shield']) {
      expect(getCraftItemIconSpec(type)).toEqual(getCraftItemIconSpec('Shield'));
    }
    expect(getCraftItemIconSpec('Belt')).toEqual({ slotHint: 'Belt', cardWidth: 108, cardHeight: 58 });
    expect(getCraftItemIconSpec('Ring')).toEqual({ slotHint: 'Ring 1', cardWidth: 68, cardHeight: 68 });
    expect(getCraftItemIconSpec('Jewel')).toEqual({ slotHint: 'Jewel', cardWidth: 68, cardHeight: 68 });
    expect(getCraftItemIconSpec('Helmet')).toEqual({ slotHint: 'Helmet', cardWidth: 84, cardHeight: 84 });
    expect(getCraftItemIconSpec('Wand')).toEqual({ slotHint: 'Weapon 1', cardWidth: 74, cardHeight: 106 });
    expect(getCraftItemIconSpec('Bow')).toEqual({ slotHint: 'Weapon 1', cardWidth: 88, cardHeight: 116 });
    expect(getCraftItemIconSpec('Body Armour')).toEqual({ slotHint: 'Body Armour', cardWidth: 88, cardHeight: 116 });
    expect(getCraftItemIconSpec('Quiver')).toEqual({ slotHint: 'Weapon 2', cardWidth: 84, cardHeight: 112 });
  });

  it('aligns PoE 2 1.0 CN item class labels, formatCraftText 破裂石, Verisium, Essence quotes/TW fallback, and TW 啟用 wording', () => {
    expect(formatItemClassLabel('Sceptre', 'zh-CN')).toBe('短杖');
    expect(formatItemClassLabel('Sceptre', 'zh-TW')).toBe('權杖');
    expect(formatItemClassLabel('Crossbow', 'zh-CN')).toBe('战弩');
    expect(formatItemClassLabel('Crossbow', 'zh-TW')).toBe('十字弓');
    expect(formatItemClassLabel('Limb', 'zh-CN')).toBe('肢体');
    expect(formatItemClassLabel('Limb', 'en')).toBe('Limb');
    expect(formatItemClassLabel('Limb', 'zh-TW')).toBe('肢體');

    expect(formatCraftText('使用破裂石锁定词缀', 'zh-CN')).toBe('使用破溃宝珠锁定词缀');
    expect(getCraftMaterialLabel('Verisium', ctx, 'zh-CN')).toBe('维里西姆');
    expect(getCraftMaterialLabel('Verisium', ctx, 'en')).toBe('Verisium');
    expect(getCraftMaterialLabel('Verisium', ctx, 'zh-TW')).toBe('維里西姆');

    // Essence inspector uses ASCII quotes in EN (no 「...」) and toTraditionalZh fallback in zh-TW
    const syntheticEss = {
      id: 'SyntheticEssenceZhOnly',
      en: 'Essence of Test',
      zh: '测试精髓',
      type: 'test',
      tier: 'perfect' as const,
      lv: 70,
      mods: {},
    };
    const syntheticCtx = {
      ...ctx,
      essenceById: new Map([...ctx.essenceById.entries(), [syntheticEss.id, syntheticEss]]),
    };
    expect(getCraftMaterialLabel(syntheticEss.id, syntheticCtx, 'zh-TW')).toBe('測試精髓');
    const enEssDetail = buildMaterialInspectorDetail(
      { kind: 'essence', id: syntheticEss.id, previewText: '+20 to Strength' },
      makeRare(),
      [],
      syntheticCtx,
      'en',
    )!;
    expect(enEssDetail.description).toContain('"+20 to Strength"');
    expect(enEssDetail.description).not.toContain('「');
    const twEssDetail = buildMaterialInspectorDetail(
      { kind: 'essence', id: syntheticEss.id, previewText: '+20 力量' },
      makeRare(),
      [],
      syntheticCtx,
      'zh-TW',
    )!;
    expect(twEssDetail.name).toBe('測試精髓');

    // Bone proTip matches desecration system guide across locales including zh-TW
    const bone = ctx.meta.bones[0]!;
    const twBoneDetail = buildMaterialInspectorDetail({ kind: 'bone', id: bone.id }, makeRare(), [], ctx, 'zh-TW')!;
    expect(twBoneDetail.proTip).toBe(getCraftingSystemGuide('desecration', 'zh-TW').description);

    // No mainland 激活 in zh-TW omen inspector / guides
    for (const omen of ctx.meta.omens) {
      const detail = buildMaterialInspectorDetail({ kind: 'omen', id: omen.id }, makeRare(), [omen.id], ctx, 'zh-TW')!;
      expect(detail.proTip ?? '').not.toContain('激活');
      expect(detail.synergyText ?? '').not.toContain('激活');
    }
    expect(getCraftingSystemGuide('alchemy_omens', 'zh-TW').hint).toContain('啟用');
    expect(getCraftingSystemGuide('alchemy_omens', 'zh-TW').hint).not.toContain('激活');
  });

  it('prices every editable route-planner material consistently with solver defaults (no 0 Ex catalysts) and passes ctx to every mark-target check in CraftingSimulatorTab', () => {
    for (const baseClass of ['Ring', 'Jewel']) {
      const items = getRoutePlannerEditableMaterials(baseClass, ctx, 'en');
      const catalysts = getApplicableCatalysts(baseClass, ctx.meta.catalysts);
      expect(catalysts.length).toBeGreaterThan(0);
      for (const cat of catalysts) {
        expect(items.some((m) => m.id === cat.id)).toBe(true);
        expect(getMaterialPriceEx(cat.id, DEFAULT_CRAFT_PRICES, ctx)).toBe(2);
      }
      expect(getMaterialPriceEx('alloy:default', DEFAULT_CRAFT_PRICES, ctx)).toBe(40);
      for (const item of items) {
        expect(getMaterialPriceEx(item.id, DEFAULT_CRAFT_PRICES, ctx), item.id).toBeGreaterThan(0);
      }
    }
    const simSource = fs.readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../components/poe2/CraftingSimulatorTab.tsx'),
      'utf8',
    );
    const markTargetCalls = simSource.match(/getEligibleMarkTargets\([^)]*\)/g) ?? [];
    expect(markTargetCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of markTargetCalls) {
      expect(call, call).toContain(', ctx)');
    }
  });

  it.each(locales)('uses canonical catalog Omen names in CraftingReferenceModal instructions and finds every referenced Omen in %s search', (locale) => {
    const copy = getCraftingReferenceComboCopy(ctx.meta.omens, locale);
    const combinedText = [
      copy.precisionRepairTitle,
      copy.abyssResetTitle,
      copy.abyssResetBody,
      copy.jewelleryTripleTitle,
      copy.perfectEssenceTitle,
      copy.perfectEssenceBody,
    ].join('\n');

    expect(copy.referencedOmenIds).toHaveLength(10);
    copy.referencedOmenIds.forEach((omenId, idx) => {
      const displayedName = copy.referencedOmenNames[idx]!;
      expect(combinedText, `${locale} missing ${omenId} (${displayedName})`).toContain(displayedName);
      const matches = ctx.meta.omens.filter((o) => matchesCraftGuideOmenQuery(o, locale, displayedName));
      expect(matches.length, `${locale} query "${displayedName}" returned 0 Omen cards`).toBeGreaterThan(0);
      expect(matches.some((o) => o.id === omenId), `${locale} query "${displayedName}" missed ${omenId}`).toBe(true);
    });

    if (locale === 'zh-TW') {
      for (const obsolete of ['削切預兆', '光明預兆', '左旋結晶預兆', '右旋結晶預兆', '非分裂詞綴']) {
        expect(combinedText).not.toContain(obsolete);
      }
    }
  });

  it('invalidates guided sessions whenever workbench baseName or itemLevel mismatches the route goal', () => {
    const session = { goal: { baseName: 'Shrine Sceptre', itemLevel: 35 } };
    expect(isGuidedSessionCompatible(session, { baseName: 'Shrine Sceptre', itemLevel: 35 })).toBe(true);
    expect(isGuidedSessionCompatible(session, { baseName: 'Crimson Amulet', itemLevel: 35 })).toBe(false);
    expect(isGuidedSessionCompatible(session, { baseName: 'Shrine Sceptre', itemLevel: 82 })).toBe(false);
    expect(isGuidedSessionCompatible(null, { baseName: 'Shrine Sceptre', itemLevel: 35 })).toBe(false);
  });

});
