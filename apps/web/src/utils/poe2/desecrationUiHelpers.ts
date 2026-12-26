import type { Locale } from '@webpob/core';
import {
  buildPoolReport,
  computePoolProbabilities,
  getExistingModCategoryTags,
  resolvePrimaryModPool,
  type CraftDataContext,
  type CraftingItemState,
  type PoolProbabilityReport,
  type PoolQueryOptions,
} from '@webpob/craft';
import { uiText } from '@webpob/i18n';

/** Match revealReport's cutoff by distinct level, including every tier tied at the cutoff. */
export function applyMarkUpgradeFilterToReport(report: PoolProbabilityReport, upgradedFromMark = false) {
  if (!upgradedFromMark) return report;
  const retained = [...report.prefixGroups, ...report.suffixGroups].flatMap(group => {
    const levels = [...new Set(group.tiers.map(t => t.mod.lv))].sort((a, b) => b - a);
    const cutoff = levels[Math.ceil(levels.length / 2) - 1] ?? 0;
    return group.tiers.filter(t => t.mod.lv >= cutoff);
  });
  return buildPoolReport(report.pool, retained);
}

export interface CraftPoolPreviewOptions {
  rarityOverride?: 'MAGIC' | 'RARE';
  operation?: string;
}

export function resolveCraftPoolPreview(
  craftState: CraftingItemState,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
  poolViewMode: 'normal' | 'desecrated' | 'bloodforged' | 'alloy',
  poolSideFilter: 'ALL' | 'P' | 'S',
  poolMinLevel: number,
  previewOptions?: CraftPoolPreviewOptions,
) {
  const pending = poolViewMode === 'desecrated' ? craftState.pendingDesecration : undefined;
  const effectiveRarity = previewOptions?.rarityOverride
    ?? (craftState.rarity === 'NORMAL' ? 'RARE' : craftState.rarity);
  // Normal items can still browse the Rare pool; Regal hover previews the Rare pool on Magic items.
  const previewState: CraftingItemState = {
    ...craftState,
    rarity: effectiveRarity,
    ...(previewOptions?.operation === 'alchemy' ? { prefixes: [], suffixes: [] } : {}),
    pendingDesecration: pending ? undefined : craftState.pendingDesecration,
  };
  const query: PoolQueryOptions = {
    pool: poolViewMode === 'normal' ? resolvePrimaryModPool(craftState.itemClass) : poolViewMode,
    allowedSides: poolSideFilter === 'ALL' ? ['P', 'S'] : [poolSideFilter],
    minLevel: poolMinLevel,
  };
  if (pending) {
    // The Bone already consumed its Omens. Later toggles belong to the next craft.
    query.requiredDesecrationTag = pending.desecrationTag;
    query.allowedSides = [pending.side];
    query.minLevel = Math.max(poolMinLevel, pending.minLevel);
  } else {
    const op = previewOptions?.operation;
    const isRegal = op === 'regal';
    const isNoOmenNormalOp = op === 'transmute' || op === 'augment';
    if (poolViewMode === 'desecrated') {
      query.requiredDesecrationTag = ctx.meta.omens.find(o => activeOmenIds.includes(o.id) && o.desecrationTag)?.desecrationTag;
    }
    if (poolSideFilter === 'ALL') {
      if (poolViewMode === 'normal' && isRegal) {
        if (activeOmenIds.includes('OmenofSinistralCoronation')) query.allowedSides = ['P'];
        else if (activeOmenIds.includes('OmenofDextralCoronation')) query.allowedSides = ['S'];
      } else if (!isNoOmenNormalOp) {
        if (
          (poolViewMode === 'normal' && activeOmenIds.includes('OmenofSinistralExaltation')) ||
          (poolViewMode === 'desecrated' && activeOmenIds.includes('OmenofSinistralNecromancy'))
        ) {
          query.allowedSides = ['P'];
        } else if (
          (poolViewMode === 'normal' && activeOmenIds.includes('OmenofDextralExaltation')) ||
          (poolViewMode === 'desecrated' && activeOmenIds.includes('OmenofDextralNecromancy'))
        ) {
          query.allowedSides = ['S'];
        }
      }
    }
    if (!isRegal && !isNoOmenNormalOp && activeOmenIds.includes('OmenofCatalysingExaltation') && craftState.catalystQuality > 0) {
      const catalyst = ctx.meta.catalysts.find(c => c.id === craftState.catalystId);
      if (catalyst) {
        query.catalystMatchTags = catalyst.matchTags;
        query.catalystMultiplier = 1 + craftState.catalystQuality * 0.1;
      }
    }
    if (!isNoOmenNormalOp && (
      (isRegal && activeOmenIds.includes('OmenofHomogenisingCoronation')) ||
      (!isRegal && (activeOmenIds.includes('OmenofHomogenisingExaltation') || activeOmenIds.includes('OmenofHomogenisingCoronation')))
    )) {
      query.homogenisingTags = getExistingModCategoryTags(craftState);
    }
    query.ignoreSlotCapacity = previewState.prefixes.length >= 3 && previewState.suffixes.length >= 3;
  }
  const report = computePoolProbabilities(previewState, ctx, query);
  return { previewState, query, report: applyMarkUpgradeFilterToReport(report, pending?.upgradedFromMark) };
}

export type DesecrationModOrigin = 'abyss' | 'base' | 'mixed';

export function classifyDesecrationChoiceOrigin(pool: string): 'abyss' | 'base' {
  return pool === 'desecrated' ? 'abyss' : 'base';
}

export function classifyDesecrationGroupOrigin(pools: readonly string[]): DesecrationModOrigin {
  if (!pools.includes('desecrated')) return 'base';
  return pools.some(pool => pool !== 'desecrated') ? 'mixed' : 'abyss';
}

export function getDesecrationOriginLabel(origin: DesecrationModOrigin, locale: Locale, compact = false): string {
  switch (origin) {
    case 'abyss':
      return uiText(locale, '渎灵专属', compact ? 'Abyss' : 'Abyss Exclusive', '褻瀆專屬');
    case 'base':
      return compact ? uiText(locale, '基础', 'Base', '基礎') : uiText(locale, '基础词缀', 'Base Mod', '基礎詞綴');
    case 'mixed':
      return uiText(locale, '基础+渎灵', 'Base + Abyss', '基礎+褻瀆');
  }
}

function getLichName(tag: string, locale: Locale): string {
  switch (tag) {
    case 'amanamu_mod': return uiText(locale, '阿姆那姆', 'Amanamu', '阿姆那姆');
    case 'ulaman_mod': return uiText(locale, '乌拉曼', 'Ulaman', '烏拉曼');
    case 'kurgal_mod': return uiText(locale, '古加尔', 'Kurgal', '古加爾');
    default: return uiText(locale, '对应领主', 'Lich', '對應領主');
  }
}

export function getDesecrationPoolBannerText(bossTag: string | undefined, locale: Locale): string {
  if (!bossTag) {
    return uiText(
      locale,
      '常规渎灵揭露同时包含基础词缀与渎灵专属词缀；勾选深渊领主预兆后仅抽取对应领主专属词缀。',
      "Regular Desecration draws from both base explicit and Abyss-exclusive modifiers; activating a Lich Omen restricts the pool to that Lich's exclusive modifiers.",
      '常規褻瀆揭露同時包含基礎詞綴與褻瀆專屬詞綴；勾選深淵領主預兆後僅抽取對應領主專屬詞綴。',
    );
  }
  const bossName = getLichName(bossTag, locale);
  return uiText(
    locale,
    `已启用领主预兆：当前渎灵揭露池仅包含「${bossName}」专属词缀（不含常规基础词缀）。`,
    `Lich Omen active: this Desecration pool is restricted to exclusive ${bossName} modifiers (base modifiers excluded).`,
    `已啟用領主預兆：目前褻瀆揭露池僅包含「${bossName}」專屬詞綴（不含常規基礎詞綴）。`,
  );
}
