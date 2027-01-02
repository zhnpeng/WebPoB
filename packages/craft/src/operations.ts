import { addModExclusions, getUniquesForGame, evaluateModSpawnTag, hasModExclusion, modBelongsToPool, type CompactUniqueEntry, type CompactEssenceEntry, type CompactItemModEntry, type CraftMarkDef, type CraftOmenDef } from '@webpob/data';
import { createUniqueCraftingItem } from './itemBridge.js';
import { applyCultivation, cultivationBaseline, cultivationPlan, isCultivatedLine, variantForMutation } from './poe2/cultivation.js';
import { artificerLimit, augmentCapacity, normalizeCraftSockets, rerollUnique, scaleUnique, standardSocketMax, statShape } from './poe2/uniqueCraft.js';
import { toTraditionalZh } from '@webpob/i18n';
import { applyEndgameAction, baseQualityCap, isEndgameAction, validateEndgameAction } from './endgameOps.js';
import {
  buildBaseTierRankMap,
  buildPoolReport,
  computePoolProbabilities,
  getAffixCapacities,
  getActiveItemTags,
  parseBaseImplicitLines,
  parseImplicitAffixBonuses,
  getExistingModCategoryTags,
  getExistingModExclusions,
  getExistingModGroups,
  resolveAffixFamilies,
  resolveDesecrationTargetGroup,
  resolveEssenceModIdForItem,
  resolvePrimaryModPool,
  sampleDistinctRevealChoices,
  sampleFromPoolReport,
} from './poolResolver.js';
import { instantiateRolledMod, rerollAffixValues, sanctifyAffix, rerollImplicitValues } from './rolls.js';
import type {
  CraftActionPayload,
  CraftDataContext,
  CraftedAffixInstance,
  CraftExecutionResult,
  CraftingItemState,
  CraftRng,
  CraftValidationResult,
} from './types.js';

function cloneAffix(affix: CraftedAffixInstance): CraftedAffixInstance {
  return { ...affix, rolls: [...affix.rolls], enLines: [...affix.enLines], zhLines: [...affix.zhLines], zhTwLines: [...affix.zhTwLines],
    forgemark: affix.forgemark ? { ...affix.forgemark } : undefined,
    addsTags: affix.addsTags ? [...affix.addsTags] : undefined, modTags: affix.modTags ? [...affix.modTags] : undefined };
}

function cloneItemState(state: CraftingItemState): CraftingItemState {
  const copyPending = (pending: NonNullable<CraftingItemState['pendingDesecration']>) => ({
    ...pending, revealedChoices: pending.revealedChoices?.map(cloneAffix),
  });
  return {
    ...state, runes: [...state.runes], implicits: [...state.implicits],
    lockedRunes: state.lockedRunes?.slice(),
    anoint: state.anoint && { ...state.anoint, oils: state.anoint.oils?.slice() },
    corruptedImplicits: state.corruptedImplicits ? [...state.corruptedImplicits] : undefined,
    prefixes: state.prefixes.map(cloneAffix), suffixes: state.suffixes.map(cloneAffix),
    pendingDesecration: state.pendingDesecration ? copyPending(state.pendingDesecration) : undefined,
    pendingDesecrations: state.pendingDesecrations?.map(copyPending),
  };
}

function failValidation(
  code: string,
  en: string,
  zh: string,
  zhTw: string,
): CraftValidationResult {
  return { valid: false, reasonCode: code, reasonEn: en, reasonZh: zh, reasonZhTw: zhTw, consumedOmenIds: [] };
}

/**
 * Toggles an Omen in `activeOmenIds`, automatically replacing any active Omen in the same `exclusiveGroup`
 * while keeping orthogonal Omens (e.g. Sinistral + Greater + Catalysing Exaltation) active together.
 */
export function toggleActiveOmen(
  activeOmenIds: readonly string[],
  omenId: string,
  ctx: CraftDataContext,
): string[] {
  if (activeOmenIds.includes(omenId)) {
    return activeOmenIds.filter((id) => id !== omenId);
  }
  const target = ctx.meta.omens.find((o) => o.id === omenId);
  if (!target) return [...activeOmenIds];
  const filtered = activeOmenIds.filter((id) => {
    const other = ctx.meta.omens.find((o) => o.id === id);
    return other && other.exclusiveGroup !== target.exclusiveGroup;
  });
  return [...filtered, omenId];
}

function getMatchingOmens(
  operation: CraftOmenDef['operation'],
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): CraftOmenDef[] {
  return activeOmenIds
    .map((id) => ctx.meta.omens.find((o) => o.id === id))
    .filter((o): o is CraftOmenDef => Boolean(o && o.operation === operation));
}

function inferExclusiveModSide(mod: CompactItemModEntry): 'P' | 'S' {
  if (mod.t === 'P' || mod.t === 'S') return mod.t;
  if (mod.a?.toLowerCase().startsWith('of ')) return 'S';
  const line = (mod.s[0] ?? '').toLowerCase();
  if (
    line.includes('level of all') ||
    line.includes('onslaught') ||
    line.includes('recouped as') ||
    line.includes('strength') ||
    line.includes('dexterity') ||
    line.includes('intelligence') ||
    line.includes('critical') ||
    line.includes('mana cost efficiency') ||
    line.includes('mana regeneration') ||
    line.includes('gold dropped') ||
    line.includes('stun threshold')
  ) {
    return 'S';
  }
  return 'P';
}

const ESSENCE_TIER_SCORE: Record<string, number> = {
  lesser: 1,
  normal: 2,
  greater: 3,
  perfect: 4,
  corrupted: 5,
};

function maxEssenceModNumber(mod: CompactItemModEntry): number {
  let best = 0;
  for (const line of mod.s) {
    for (const m of line.matchAll(/-?\d+(?:\.\d+)?/g)) {
      best = Math.max(best, Math.abs(Number(m[0])));
    }
  }
  return best;
}

export interface ResolvedEssenceOutcome {
  mod: CompactItemModEntry;
  side: 'P' | 'S';
  probability: number;
}

/**
 * Enumerates all distinct concrete modifiers an Essence can roll on `state`
 * (e.g. Strength / Dexterity / Intelligence at 1/3 each for Attribute Essences,
 * or Prefix / Suffix for Essence of the Abyss), along with each outcome's probability.
 */
export function resolveAllEssenceConcreteMods(
  essence: CompactEssenceEntry,
  state: CraftingItemState,
  ctx: CraftDataContext,
  excludeUid?: string,
): ResolvedEssenceOutcome[] {
  if (essence.id === 'CurrencyCorruptedEssenceAbyss') {
    const caps = getAffixCapacities(state);
    const catalog = ['EssenceAbyssSuffix', 'EssenceAbyssPrefix']
      .map(id => ctx.modById.get(id)).filter((mod): mod is CompactItemModEntry => !!mod);
    if (catalog.length) {
      const eligible = catalog.filter(mod => mod.t === 'P'
        ? state.prefixes.filter(a => a.uid !== excludeUid).length < caps.maxPrefixes
        : state.suffixes.filter(a => a.uid !== excludeUid).length < caps.maxSuffixes);
      if (!eligible.length) return [];
      const prob = 1 / eligible.length;
      return eligible.map(mod => ({ mod, side: mod.t === 'P' ? 'P' : 'S', probability: prob }));
    }
    const fallback = resolveEssenceConcreteMod(essence, state, ctx, undefined, excludeUid);
    return fallback ? [{ ...fallback, probability: 1 }] : [];
  }

  const baseEntry = ctx.bases[state.baseName];
  const baseTags = baseEntry?.tags ?? baseEntry?.craftTags;
  const modId = resolveEssenceModIdForItem(
    essence,
    state.itemClass,
    state.subType ?? baseEntry?.subType,
    baseTags,
  );
  const rawMod = modId ? ctx.modById.get(modId) : undefined;
  if (!rawMod) return [];

  if (rawMod.g === 'EssenceDisplayAttributes' || rawMod.g === 'EssenceDisplayAttributesIncrease') {
    const existing = getExistingModExclusions(state, ctx, excludeUid);
    const groups = rawMod.g === 'EssenceDisplayAttributes'
      ? ['Strength', 'Dexterity', 'Intelligence']
      : ['PercentageStrength', 'PercentageDexterity', 'PercentageIntelligence'];
    const count = groups.filter(g => !hasModExclusion(existing, g, resolveAffixFamilies(ctx, rawMod.id, g))).length;
    if (count === 0) return [];
    const out: ResolvedEssenceOutcome[] = [];
    for (let idx = 0; idx < count; idx++) {
      const choice = resolveEssenceConcreteMod(essence, state, ctx, () => (idx + 0.5) / count, excludeUid);
      if (choice) out.push({ ...choice, probability: 1 / count });
    }
    return out;
  }

  const single = resolveEssenceConcreteMod(essence, state, ctx, undefined, excludeUid);
  return single ? [{ ...single, probability: 1 }] : [];
}

/**
 * Ranks Essence-granted modifiers within each `(side, group)` family on the given base
 * descending by `(lv, essenceTier, maxValue)` so Lesser/Normal/Greater Essence tiers
 * receive consistent `T3`/`T2`/`T1` ranks across execution, badges, reverse goals and UI editors.
 */
export function buildEssenceTierRankMap(
  state: CraftingItemState,
  ctx: CraftDataContext,
): Map<string, number> {
  const preview: CraftingItemState = { ...state, rarity: 'RARE', prefixes: [], suffixes: [] };
  const byFamily = new Map<string, Map<string, { mod: CompactItemModEntry; tierScore: number }>>();
  const record = (side: 'P' | 'S', mod: CompactItemModEntry, tierScore: number) => {
    const famKey = `${side}:${mod.g}`;
    let fam = byFamily.get(famKey);
    if (!fam) {
      fam = new Map();
      byFamily.set(famKey, fam);
    }
    const prev = fam.get(mod.id);
    if (!prev || tierScore > prev.tierScore) fam.set(mod.id, { mod, tierScore });
  };
  for (const ess of ctx.essences) {
    const score = ESSENCE_TIER_SCORE[ess.tier ?? ''] ?? 0;
    for (const outcome of resolveAllEssenceConcreteMods(ess, preview, ctx)) {
      record(outcome.side, outcome.mod, score);
    }
  }
  const ranks = new Map<string, number>();
  for (const [famKey, entries] of byFamily) {
    [...entries.values()]
      .sort((a, b) => (b.mod.lv - a.mod.lv) || (b.tierScore - a.tierScore) || (maxEssenceModNumber(b.mod) - maxEssenceModNumber(a.mod)))
      .forEach(({ mod }, idx) => ranks.set(`${famKey}:${mod.id}`, idx + 1));
  }
  return ranks;
}

export function resolveEssenceConcreteMod(
  essence: CompactEssenceEntry,
  state: CraftingItemState,
  ctx: CraftDataContext,
  rng?: CraftRng,
  excludeUid?: string,
): { mod: CompactItemModEntry; side: 'P' | 'S' } | null {
  if (essence.id === 'CurrencyCorruptedEssenceAbyss') {
    const caps = getAffixCapacities(state);
    const catalog = ['EssenceAbyssSuffix', 'EssenceAbyssPrefix']
      .map(id => ctx.modById.get(id)).filter((mod): mod is CompactItemModEntry => !!mod);
    if (catalog.length) {
      const eligible = catalog.filter(mod => mod.t === 'P'
        ? state.prefixes.filter(a => a.uid !== excludeUid).length < caps.maxPrefixes
        : state.suffixes.filter(a => a.uid !== excludeUid).length < caps.maxSuffixes);
      const mod = eligible[rng && eligible.length > 1 ? Math.floor(rng() * eligible.length) : 0];
      return mod ? { mod, side: mod.t === 'P' ? 'P' : 'S' } : null;
    }
    const synthetic: CompactItemModEntry = {
      id: 'EssenceMarkOfTheAbyssalLord',
      p: 'essence',
      t: 'S',
      lv: 65,
      g: 'MarkOfTheAbyssalLord',
      s: ['Bears the Mark of the Abyssal Lord'],
      sz: ['承受深渊领主的印记'],
      stw: ['帶有深淵領主印記'],
      w: {},
    };
    return { mod: synthetic, side: 'S' };
  }

  const baseEntry = ctx.bases[state.baseName];
  const baseTags = baseEntry?.tags ?? baseEntry?.craftTags;
  const modId = resolveEssenceModIdForItem(
    essence,
    state.itemClass,
    state.subType ?? baseEntry?.subType,
    baseTags,
  );
  if (!modId) return null;

  const rawMod = ctx.modById.get(modId);
  if (!rawMod) return null;

  // Handle EssenceDisplayDefences1..4 -> adapt to base armour/evasion/ES subType
  if (rawMod.id.startsWith('EssenceDisplayDefences') && !rawMod.id.endsWith('Amulet')) {
    const rangeMatch = rawMod.s[0]?.match(/\((\d+-\d+)\)/);
    const rangeToken = rangeMatch ? `(${rangeMatch[1]})` : '(50-60)';
    const tagSet = new Set<string>(baseTags ?? []);
    const inferredSubType =
      state.subType ??
      baseEntry?.subType ??
      (tagSet.has('str_dex_int_armour') ? 'Armour/Evasion/Energy Shield'
        : tagSet.has('str_dex_armour') || tagSet.has('str_dex_shield') ? 'Armour/Evasion'
        : tagSet.has('str_int_armour') || tagSet.has('str_int_shield') ? 'Armour/Energy Shield'
        : tagSet.has('dex_int_armour') ? 'Evasion/Energy Shield'
        : tagSet.has('str_armour') || tagSet.has('str_shield') ? 'Armour'
        : tagSet.has('dex_armour') || tagSet.has('dex_shield') || tagSet.has('buckler') ? 'Evasion'
        : tagSet.has('int_armour') || state.itemClass === 'Focus' ? 'Energy Shield'
        : undefined);
    if (!inferredSubType) return null;
    if (inferredSubType === 'Armour/Evasion/Energy Shield') {
      const concreteTri = ctx.mods.find(
        (m) =>
          m.p === 'item' &&
          m.g === 'LocalArmourAndEvasionAndEnergyShield' &&
          m.s[0]?.includes(rangeToken),
      );
      if (concreteTri) return { mod: concreteTri, side: 'P' };
    }
    const defMap: Record<string, { group: string; en: string; zh: string; tw: string }> = {
      Armour: {
        group: 'LocalPhysicalDamageReductionRatingPercent',
        en: `${rangeToken}% increased Armour`,
        zh: `该装备的护甲提高 ${rangeToken}%`,
        tw: `該裝備的護甲增加 ${rangeToken}%`,
      },
      Evasion: {
        group: 'LocalIncreasedEvasionRatingPercent',
        en: `${rangeToken}% increased Evasion Rating`,
        zh: `该装备的闪避值提高 ${rangeToken}%`,
        tw: `該裝備的閃避值增加 ${rangeToken}%`,
      },
      'Energy Shield': {
        group: 'LocalIncreasedEnergyShieldPercent',
        en: `${rangeToken}% increased Energy Shield`,
        zh: `该装备的能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的能量護盾增加 ${rangeToken}%`,
      },
      'Armour/Evasion': {
        group: 'LocalIncreasedArmourAndEvasion',
        en: `${rangeToken}% increased Armour and Evasion`,
        zh: `该装备的护甲与闪避提高 ${rangeToken}%`,
        tw: `該裝備的護甲與閃避增加 ${rangeToken}%`,
      },
      'Armour/Energy Shield': {
        group: 'LocalIncreasedArmourAndEnergyShield',
        en: `${rangeToken}% increased Armour and Energy Shield`,
        zh: `该装备的护甲与能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的護甲與能量護盾增加 ${rangeToken}%`,
      },
      'Evasion/Energy Shield': {
        group: 'LocalIncreasedEvasionAndEnergyShield',
        en: `${rangeToken}% increased Evasion and Energy Shield`,
        zh: `该装备的闪避与能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的閃避與能量護盾增加 ${rangeToken}%`,
      },
      'Armour/Evasion/Energy Shield': {
        group: 'LocalArmourAndEvasionAndEnergyShield',
        en: `${rangeToken}% increased Armour, Evasion and Energy Shield`,
        zh: `该装备的护甲、闪避与能量护盾提高 ${rangeToken}%`,
        tw: `該裝備的護甲、閃避與能量護盾增加 ${rangeToken}%`,
      },
    };
    const resolved = defMap[inferredSubType];
    if (!resolved) return null;
    return {
      mod: {
        ...rawMod,
        t: 'P',
        g: resolved.group,
        s: [resolved.en],
        sz: [resolved.zh],
        stw: [resolved.tw],
      },
      side: 'P',
    };
  }

  // Handle EssenceDisplayAttributes1..4 -> random non-conflicting flat Attribute
  if (rawMod.g === 'EssenceDisplayAttributes') {
    const rangeMatch = rawMod.s[0]?.match(/\((\d+-\d+)\)/);
    const rangeToken = rangeMatch ? `(${rangeMatch[1]})` : '(20-25)';
    const existing = getExistingModExclusions(state, ctx, excludeUid);
    const choices = [
      { group: 'Strength', en: `+${rangeToken} to Strength`, zh: `+${rangeToken} 力量`, tw: `+${rangeToken} 力量`, tag: 'attribute' },
      { group: 'Dexterity', en: `+${rangeToken} to Dexterity`, zh: `+${rangeToken} 敏捷`, tw: `+${rangeToken} 敏捷`, tag: 'attribute' },
      { group: 'Intelligence', en: `+${rangeToken} to Intelligence`, zh: `+${rangeToken} 智慧`, tw: `+${rangeToken} 智慧`, tag: 'attribute' },
    ].filter(c => !hasModExclusion(existing, c.group, resolveAffixFamilies(ctx, rawMod.id, c.group)));
    if (choices.length === 0) return null;
    const pickIdx = rng ? Math.floor(rng() * choices.length) : 0;
    const chosen = choices[pickIdx] ?? choices[0]!;
    return {
      mod: {
        ...rawMod,
        t: 'S',
        g: chosen.group,
        families: resolveAffixFamilies(ctx, rawMod.id, chosen.group),
        s: [chosen.en],
        sz: [chosen.zh],
        stw: [chosen.tw],
        tags: ['attribute'],
      },
      side: 'S',
    };
  }

  // Handle EssenceDisplayAttributes5 -> % increased Strength / Dexterity / Intelligence
  if (rawMod.g === 'EssenceDisplayAttributesIncrease') {
    const rangeMatch = rawMod.s[0]?.match(/\((\d+-\d+)\)/);
    const rangeToken = rangeMatch ? `(${rangeMatch[1]})` : '(7-10)';
    const existing = getExistingModExclusions(state, ctx, excludeUid);
    const choices = [
      { group: 'PercentageStrength', en: `${rangeToken}% increased Strength`, zh: `力量提高 ${rangeToken}%`, tw: `力量增加 ${rangeToken}%` },
      { group: 'PercentageDexterity', en: `${rangeToken}% increased Dexterity`, zh: `敏捷提高 ${rangeToken}%`, tw: `敏捷增加 ${rangeToken}%` },
      { group: 'PercentageIntelligence', en: `${rangeToken}% increased Intelligence`, zh: `智慧提高 ${rangeToken}%`, tw: `智慧增加 ${rangeToken}%` },
    ].filter(c => !hasModExclusion(existing, c.group, resolveAffixFamilies(ctx, rawMod.id, c.group)));
    if (choices.length === 0) return null;
    const pickIdx = rng ? Math.floor(rng() * choices.length) : 0;
    const chosen = choices[pickIdx] ?? choices[0]!;
    return {
      mod: {
        ...rawMod,
        t: 'S',
        g: chosen.group,
        families: resolveAffixFamilies(ctx, rawMod.id, chosen.group),
        s: [chosen.en],
        sz: [chosen.zh],
        stw: [chosen.tw],
        tags: ['attribute'],
      },
      side: 'S',
    };
  }

  return { mod: rawMod, side: inferExclusiveModSide(rawMod) };
}

function hasReplacementMark(affix: CraftedAffixInstance): boolean {
  return Boolean(affix.forgemark && affix.forgemark.kind !== 'upgrading_forgemark');
}

function isMagicMaxItemClass(itemClass: string): boolean {
  const pool = resolvePrimaryModPool(itemClass);
  return pool === 'flask' || pool === 'charm';
}

export function hasCatalystAllowMod(
  state: Partial<Pick<CraftingItemState, 'implicits' | 'uniqueImplicits' | 'uniqueExplicits' | 'prefixes' | 'suffixes'>>,
): boolean {
  const lines = [
    ...(state.implicits ?? []),
    ...(state.uniqueImplicits?.map((m) => m.line) ?? []),
    ...(state.uniqueExplicits?.map((m) => m.line) ?? []),
    ...(state.prefixes?.filter((a) => !hasReplacementMark(a)).flatMap((a) => a.enLines) ?? []),
    ...(state.suffixes?.filter((a) => !hasReplacementMark(a)).flatMap((a) => a.enLines) ?? []),
  ];
  return lines.some((line) => /Catalysts can be applied/i.test(line));
}

export function getCatalystMaxQuality(state: CraftingItemState): number {
  let bonus = 0;
  let fixedCap = 0;
  let foundExplicitQualityMod = false;

  const inspectLine = (line: string): boolean => {
    const fixedMatch = line.match(/Maximum Quality is (\d+)%/i);
    if (fixedMatch) {
      fixedCap = Math.max(fixedCap, Number(fixedMatch[1]));
      foundExplicitQualityMod = true;
      return true;
    }
    const plusMatch = line.match(/\+(\d+)% to Maximum Quality/i);
    if (plusMatch) {
      bonus += Number(plusMatch[1]);
      foundExplicitQualityMod = true;
      return true;
    }
    if (/Maximum Quality/i.test(line)) {
      bonus += 20;
      foundExplicitQualityMod = true;
      return true;
    }
    return false;
  };

  if (state.rarity === 'UNIQUE') {
    const lines = [
      ...(state.uniqueImplicits ? state.uniqueImplicits.map((m) => m.line) : state.implicits),
      ...(state.uniqueExplicits?.map((m) => m.line) ?? []),
    ];
    for (const line of lines) inspectLine(line);
    if (!foundExplicitQualityMod) {
      if (state.baseName === 'Refined Breach Ring') return 45;
      if (state.baseName === 'Breach Ring') return 40;
      return 20;
    }
    return Math.max(20 + bonus, fixedCap);
  }

  for (const imp of state.implicits) inspectLine(imp);
  for (const affix of [...state.prefixes, ...state.suffixes]) {
    if (hasReplacementMark(affix)) continue;
    let matchedLine = false;
    for (const line of affix.enLines) {
      if (inspectLine(line)) {
        matchedLine = true;
        break;
      }
    }
    if (!matchedLine && affix.group === 'LocalMaximumQuality') {
      bonus += 20;
    }
  }
  return Math.max(20 + bonus, fixedCap);
}

function getRemovableAffixes(
  state: CraftingItemState,
  opts?: { side?: 'P' | 'S'; desecratedOnly?: boolean; lowestLevelOnly?: boolean },
): CraftedAffixInstance[] {
  let list = [...state.prefixes, ...state.suffixes].filter((a) => !a.isFractured);
  if (opts?.side) list = list.filter((a) => a.side === opts.side);
  if (opts?.desecratedOnly) list = list.filter((a) => Boolean(a.isDesecrated));
  if (opts?.lowestLevelOnly && list.length > 0) {
    const effectiveLevel = (a: CraftedAffixInstance) => hasReplacementMark(a) ? 0 : a.level;
    const minLv = Math.min(...list.map(effectiveLevel));
    list = list.filter((a) => effectiveLevel(a) === minLv);
  }
  return list;
}

function alloyReplacements(state: CraftingItemState, mod: CompactItemModEntry, ctx: CraftDataContext, removeSide?: 'P' | 'S') {
  const caps = getAffixCapacities(state);
  const atCap = [...state.prefixes, ...state.suffixes].filter((a) => a.isCrafted).length >= caps.maxCrafted;
  const side = inferExclusiveModSide(mod);
  const hasSpace = side === 'P' ? state.prefixes.length < caps.maxPrefixes : state.suffixes.length < caps.maxSuffixes;
  const victims = getRemovableAffixes(state, { side: removeSide }).filter((a) =>
    (!atCap || a.isCrafted) && (a.side === side || hasSpace)
    && !hasModExclusion(getExistingModExclusions(state, ctx, a.uid), mod.g, mod.families)
    && evaluateModSpawnTag(mod, getActiveItemTags(state, ctx, a.uid)).canSpawn);
  return { atCap, side, victims };
}

function fluxTargetTiers(state: CraftingItemState, ctx: CraftDataContext, group: string, excludeUid: string) {
  const pool = resolvePrimaryModPool(state.itemClass);
  const tags = getActiveItemTags(state, ctx, excludeUid);
  const exclusions = getExistingModExclusions(state, ctx, excludeUid);
  return ctx.mods.filter(mod => mod.t === 'S' && mod.g === group && mod.lv <= state.itemLevel
    && modBelongsToPool(mod, pool) && !hasModExclusion(exclusions, mod.g, mod.families)
    && evaluateModSpawnTag(mod, tags).canSpawn);
}

function markMatchesItem(def: CraftMarkDef, state: CraftingItemState): boolean {
  const group = resolveDesecrationTargetGroup(state.itemClass);
  switch (def.targetGroup) {
    case 'weapon': return group === 'weapon';
    case 'armour': return group === 'armour' || (def.kind !== 'bloodmark' && state.itemClass === 'Belt');
    case 'jewel': return state.itemClass === 'Jewel';
    case 'amulet_belt': return state.itemClass === 'Amulet' || state.itemClass === 'Belt';
    case 'jewellery': return state.itemClass === 'Ring' || state.itemClass === 'Amulet';
  }
}

function canReceiveMark(aff: CraftedAffixInstance, mark: CraftMarkDef): boolean {
  return !aff.isFractured && !aff.forgemark && !aff.isBloodforged && aff.pool !== 'bloodforged'
    && (!mark.sideRestriction || aff.side === mark.sideRestriction)
    && (mark.kind !== 'bloodmark' || aff.side === 'S');
}

function markMaxItemLevel(mark: CraftMarkDef): number {
  return mark.maxItemLevel ?? (mark.kind === 'upgrading_forgemark' ? 35 : Infinity);
}

/** Without a data context only structural eligibility can be checked. */
export function getEligibleMarkTargets(
  state: CraftingItemState, mark: CraftMarkDef, ctx?: CraftDataContext,
): CraftedAffixInstance[] {
  if (state.destroyed || state.corrupted || state.sanctified || state.pendingDesecration || state.pendingDesecrations?.length
    || (state.rarity !== 'MAGIC' && state.rarity !== 'RARE') || !markMatchesItem(mark, state)
    || state.itemLevel < mark.minLevel || state.itemLevel > markMaxItemLevel(mark)) return [];
  const all = [...state.prefixes, ...state.suffixes];
  if (all.some((a) => a.isFractured || (mark.kind === 'bloodmark' && a.forgemark?.kind === 'bloodmark'))) return [];
  return all.filter((aff) => canReceiveMark(aff, mark)
    && (mark.kind !== 'upgrading_forgemark' || !aff.isCrafted)
    && (!ctx || validateCraftAction(state, { kind: 'mark', id: mark.id, targetUid: aff.uid }, [], ctx).valid));
}

function upgradeTier(affix: CraftedAffixInstance, state: CraftingItemState, ctx: CraftDataContext): CompactItemModEntry | undefined {
  if (affix.isCrafted) return undefined;
  // The mark limits the item's level, but the next tier may exceed it.
  const tags = getActiveItemTags(state, ctx, affix.uid);
  const primaryPool = resolvePrimaryModPool(state.itemClass);
  const exclusions = getExistingModExclusions(state, ctx, affix.uid);
  return ctx.mods.filter((m) => m.g === affix.group && m.t === affix.side && m.lv > affix.level
    && !hasModExclusion(exclusions, m.g, m.families)
    && (modBelongsToPool(m, affix.pool) || (affix.pool === 'essence' && modBelongsToPool(m, primaryPool)))
    && evaluateModSpawnTag(m, tags).canSpawn)
    .sort((a, b) => a.lv - b.lv || a.id.localeCompare(b.id))[0];
}

function markedPool(state: CraftingItemState, affix: CraftedAffixInstance, ctx: CraftDataContext) {
  const mark = affix.forgemark!;
  return computePoolProbabilities(state, ctx, { pool: mark.kind === 'bloodmark' ? 'bloodforged' : undefined,
    allowedSides: [affix.side], excludeUid: affix.uid, minLevel: mark.minLevel,
    bloodforgedFaction: mark.bloodforgedFaction });
}

function reforgeCandidates(state: CraftingItemState, affix: CraftedAffixInstance, ctx: CraftDataContext) {
  if (affix.forgemark!.kind === 'upgrading_forgemark') {
    const mod = upgradeTier(affix, state, ctx);
    return mod ? [{ mod, tierRank: undefined as number | undefined, effectiveWeight: 1 }] : [];
  }
  const report = markedPool(state, affix, ctx);
  return [...report.prefixGroups, ...report.suffixGroups].flatMap((g) => g.tiers);
}

function previewReforge(state: CraftingItemState, affix: CraftedAffixInstance, mod: CompactItemModEntry): CraftingItemState {
  const replacement = { ...affix, modId: mod.id, pool: mod.p, group: mod.g, level: mod.lv,
    addsTags: mod.at, modTags: mod.tags, forgemark: undefined, isFractured: true };
  return { ...state, prefixes: state.prefixes.map((a) => a.uid === affix.uid ? replacement : a),
    suffixes: state.suffixes.map((a) => a.uid === affix.uid ? replacement : a) };
}

/** At most the item's affix count deep. Memoise equivalent family/tag branches,
 * so a random early result never strands another pending mark with an empty pool. */
function canCompleteReforge(state: CraftingItemState, ctx: CraftDataContext, memo = new Map<string, boolean>()): boolean {
  const marked = [...state.prefixes, ...state.suffixes].filter((a) => a.forgemark);
  if (!marked.length) return true;
  const key = [...state.prefixes, ...state.suffixes].map((a) => `${a.uid}:${a.modId}:${a.forgemark?.markId ?? ''}`).join('|');
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  const old = marked[0]!;
  const seen = new Set<string>();
  for (const candidate of reforgeCandidates(state, old, ctx)) {
    const signature = `${candidate.mod.g}:${candidate.mod.at?.join(',') ?? ''}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    if (canCompleteReforge(previewReforge(state, old, candidate.mod), ctx, memo)) { memo.set(key, true); return true; }
  }
  memo.set(key, false); return false;
}

// Validation and execution use the same replacement plans, including dynamic-tag removal.
function desecrationPlans(state: CraftingItemState, ctx: CraftDataContext, minLevel: number,
  forcedSide?: 'P' | 'S', bossTag?: string) {
  const all = [...state.prefixes, ...state.suffixes];
  const mark = all.find((a) => a.isMarkOfAbyssalLord && !a.isFractured);
  const reportFor = (victim?: CraftedAffixInstance) => computePoolProbabilities(state, ctx, {
    pool: 'desecrated', minLevel, requiredDesecrationTag: bossTag,
    allowedSides: victim ? [victim.side] : forcedSide ? [forcedSide] : ['P', 'S'], excludeUid: victim?.uid });
  if (mark) return [{ victim: mark, report: reportFor(mark) }].filter((p) => p.report.totalWeight > 0);
  const open = reportFor();
  if (open.totalWeight > 0) return [{ victim: undefined, report: open }];
  return all.filter((a) => !a.isFractured && (!a.isDesecrated || state.itemClass === 'Jewel') && (!forcedSide || a.side === forcedSide))
    .map((victim) => ({ victim, report: reportFor(victim) })).filter((p) => p.report.totalWeight > 0);
}

function corruptionMods(state: CraftingItemState, ctx: CraftDataContext) {
  const special = state.uniqueExplicits?.some(m => /Can be modified while Corrupted/i.test(m.line));
  if ((state.corruptedImplicitGroups?.length ?? state.corruptedImplicits?.length ?? 0) >= (special ? 8 : 2)) return [];
  const exclusions = new Set<string>();
  const groups = new Set(state.corruptedImplicitGroups);
  for (const group of groups) addModExclusions(exclusions, group);
  addModExclusions(exclusions, '', state.corruptedImplicitFamilies);
  // Older drafts only recorded group IDs and/or rolled stat lines.
  if (!state.corruptedImplicitFamilies && (groups.size || state.corruptedImplicits?.length)) {
    const shapes = new Set(state.corruptedImplicits?.map(statShape));
    for (const mod of ctx.mods) {
      if (!modBelongsToPool(mod, 'corrupted')) continue;
      const matches = groups.has(mod.g) || mod.s.some(line => {
        const shape = statShape(line);
        return shapes.has(shape) && (!groups.size || groups.has(shape));
      });
      if (matches) {
        addModExclusions(exclusions, mod.g, mod.families);
      }
    }
  }
  const tags = getActiveItemTags(state, ctx);
  return ctx.mods.filter(m => m.lv <= state.itemLevel && !hasModExclusion(exclusions, m.g, m.families) &&
    (special ? m.id.startsWith('SpecialCorruption') : !m.id.startsWith('SpecialCorruption')
      && modBelongsToPool(m, 'corrupted') && evaluateModSpawnTag(m, tags).canSpawn));
}

function isDoubleCorruption(action: CraftActionPayload): boolean {
  return action.kind === 'double_corrupt' || (action.kind === 'currency' && action.id === 'ArchitectsOrb');
}

function pairableCorruptionMods(mods: readonly CompactItemModEntry[]): CompactItemModEntry[] {
  return mods.filter(mod => {
    const exclusions = new Set<string>();
    addModExclusions(exclusions, mod.g, mod.families);
    return mods.some(other => other !== mod && !hasModExclusion(exclusions, other.g, other.families));
  });
}

function maxNonNothingCorruptionDraws(state: CraftingItemState, ctx: CraftDataContext): number {
  const mods = corruptionMods(state, ctx);
  let draws = Number(mods.length > 0);
  if (pairableCorruptionMods(mods).length) draws += 1;
  if (state.rarity === 'RARE' && getRemovableAffixes(state).some(a =>
    computePoolProbabilities(state, ctx, { excludeUid: a.uid }).totalWeight > 0)) draws += 1;
  if (state.rarity === 'UNIQUE' && state.uniqueExplicits?.some(m => !m.unscalable && /\d/.test(m.line))
      && !state.uniqueExplicits.some(m => m.corruptedMultiplier !== undefined && m.corruptedMultiplier !== 1)) draws += 1;
  if (artificerLimit(state) > 0 && state.socketCount < augmentCapacity(state) && (state.corruptedBonusSockets ?? 0) < 2) {
    draws += Math.min(2 - (state.corruptedBonusSockets ?? 0), augmentCapacity(state) - state.socketCount);
  }
  return draws;
}

function validateCorruption(state: CraftingItemState, activeOmenIds: readonly string[], ctx: CraftDataContext, isDouble = false) {
  const omens = getMatchingOmens('vaal', activeOmenIds, ctx);
  const omitNothing = omens.some(o => o.removeDoNothing);
  const requiredDraws = isDouble && !state.corrupted ? 2 : 1;
  if (!vaalOutcomes(state, ctx, omitNothing).length || (omitNothing && maxNonNothingCorruptionDraws(state, ctx) < requiredDraws)) {
    return failValidation('no_vaal_outcome', 'No eligible corruption outcome.', '没有可用的腐化结果。', '沒有可用的腐化結果。');
  }
  return { valid: true, consumedOmenIds: omens.map(o => o.id) };
}

function vaalOutcomes(state: CraftingItemState, ctx: CraftDataContext, omitNothing: boolean) {
  const outcomes: Array<keyof typeof corruptionLabels> = omitNothing ? [] : ['nothing'];
  if (corruptionMods(state, ctx).length) outcomes.push('implicit');
  if (state.rarity === 'RARE' && getRemovableAffixes(state).some(a =>
    computePoolProbabilities(state, ctx, { excludeUid: a.uid }).totalWeight > 0)) outcomes.push('reroll');
  if (state.rarity === 'UNIQUE' && state.uniqueExplicits?.some(m => !m.unscalable && /\d/.test(m.line))
      && !state.uniqueExplicits.some(m => m.corruptedMultiplier !== undefined && m.corruptedMultiplier !== 1)) outcomes.push('scale');
  if (artificerLimit(state) > 0 && state.socketCount < augmentCapacity(state) && (state.corruptedBonusSockets ?? 0) < 2) outcomes.push('socket');
  return outcomes;
}

const corruptionLabels = {
  nothing: ['no change', '无变化', '無變化'],
  implicit: ['added enchant', '新增腐化基底词缀', '新增腐化固定詞綴'],
  reroll: ['rerolled modifiers', '重掷词缀', '重擲詞綴'],
  scale: ['scaled explicit values', '调整外延词缀数值', '調整外延詞綴數值'],
  socket: ['+1 socket', '+1 镶嵌孔', '+1 鑲嵌孔'],
} as const;

function corruptOnce(next: CraftingItemState, ctx: CraftDataContext, rng: CraftRng, omitNothing: boolean,
  addedAffixes: CraftedAffixInstance[], removedAffixes: CraftedAffixInstance[], previous?: string, requireFollowup = false) {
  const eligible = vaalOutcomes(next, ctx, omitNothing);
  const filtered = eligible.filter(kind => kind !== previous || kind === 'implicit' || kind === 'socket');
  const outcomes = filtered.length > 0 ? filtered : (omitNothing ? eligible : filtered);
  const outcome = outcomes[Math.floor(rng() * outcomes.length)] ?? 'nothing';
  if (outcome === 'implicit') {
    const pool = corruptionMods(next, ctx);
    // With two guaranteed draws and only implicits available, the first
    // choice must leave at least one compatible implicit for the second draw.
    const mods = requireFollowup && omitNothing && outcomes.length === 1 ? pairableCorruptionMods(pool) : pool;
    const mod = mods[Math.floor(rng() * mods.length)]!;
    next.corruptedImplicitGroups = [...next.corruptedImplicitGroups ?? [], mod.g];
    const previousLines = next.corruptedImplicits ?? [];
    if (next.corruptedImplicitFamilies || !previousLines.length) {
      next.corruptedImplicitFamilies = [...new Set([...(next.corruptedImplicitFamilies ?? []), ...(mod.families ?? [])])];
    }
    next.corruptedImplicits = [...previousLines, ...instantiateRolledMod(mod, 'P', rng).enLines];
  } else if (outcome === 'socket') {
    next.socketCount++;
    next.corruptedBonusSockets = (next.corruptedBonusSockets ?? 0) + 1;
  } else if (outcome === 'scale') {
    next.uniqueExplicits = next.uniqueExplicits?.map(m => scaleUnique(m, rng, false));
  } else if (outcome === 'reroll') {
    const count = 1 + Math.floor(rng() * 2);
    const victims = getRemovableAffixes(next);
    for (let i = 0; i < count && victims.length; i += 1) {
      const eligible = victims.filter((a) => computePoolProbabilities(next, ctx, { excludeUid: a.uid }).totalWeight > 0);
      if (!eligible.length) break;
      const victim = eligible[Math.floor(rng() * eligible.length)]!;
      victims.splice(victims.indexOf(victim), 1);
      removeAffixFromState(next, victim.uid); removedAffixes.push(victim);
      const picked = sampleFromPoolReport(computePoolProbabilities(next, ctx), rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst); addedAffixes.push(inst);
    }
  }
  next.corrupted = true;
  return outcome;
}

function sanctifyItem(next: CraftingItemState, rng: CraftRng, ctx: CraftDataContext) {
  next.uniqueExplicits = next.uniqueExplicits?.map(m => scaleUnique(m, rng, true));
  const sanctify = (a: CraftedAffixInstance) => sanctifyAffix(a, rng, ctx.modById.get(a.modId));
  next.prefixes = next.prefixes.map(sanctify);
  next.suffixes = next.suffixes.map(sanctify);
  next.sanctified = true;
}

function syncCultivationVariant(next: CraftingItemState, entry: CompactUniqueEntry,
  mod?: CompactItemModEntry) {
  const selected = variantForMutation(entry, mod);
  if (!selected) return;
  next.variantId = selected.id;
  next.uniqueProperties = { ...next.uniqueProperties, variant: selected.variant, selectedVariant: selected.variant };
}

function clearCorruption(next: CraftingItemState, ctx: CraftDataContext) {
  if (next.uniqueExplicits?.some(isCultivatedLine)) {
    const plan = cultivationPlan(next, ctx);
    if (plan.entry && plan.slots) {
      const baseline = createUniqueCraftingItem(cultivationBaseline(plan.entry), ctx).uniqueExplicits ?? [];
      syncCultivationVariant(next, plan.entry);
      const rows = next.uniqueExplicits.slice();
      for (const slot of plan.slots.slice().reverse()) {
        if (!slot.mutated) continue;
        const original = baseline[slot.baselineIndex];
        if (original) rows.splice(slot.index, slot.length, original);
        else rows.splice(slot.index, slot.length);
      }
      next.uniqueExplicits = rows;
    } else {
      // Keep imported stats if an older catalog has no baseline to restore.
      next.uniqueExplicits = next.uniqueExplicits.map(row => isCultivatedLine(row)
        ? { ...row, isMutated: false, cultivatedModId: undefined, line: row.line.replace(/\{mutated\}/ig, '') }
        : row);
    }
  }
  if (next.socketsBeforeConversion !== undefined) {
    next.socketsBeforeConversion = Math.max(1, next.socketsBeforeConversion - (next.corruptedBonusSockets ?? 0));
  } else {
    next.socketCount = Math.max(next.runes.length, next.socketCount - (next.corruptedBonusSockets ?? 0));
  }
  next.corruptedBonusSockets = 0;
  next.corrupted = next.doubleCorrupted = next.sanctified = false;
  next.corruptedImplicits = [];
  next.corruptedImplicitGroups = [];
  next.corruptedImplicitFamilies = [];
  next.uniqueExplicits = next.uniqueExplicits?.map(m => ({ ...m, corruptedMultiplier: 1, sanctifiedMultiplier: 1 }));
  next.uniqueImplicits = next.uniqueImplicits?.map(m => ({ ...m, corruptedMultiplier: 1, sanctifiedMultiplier: 1 }));
  for (const affix of [...next.prefixes, ...next.suffixes]) {
    if (affix.beforeSanctification) {
      const { rolls, enLines, zhLines, zhTwLines } = affix.beforeSanctification;
      Object.assign(affix, { rolls, enLines, zhLines, zhTwLines });
    }
    delete affix.beforeSanctification;
    if (affix.sanctifiedMultiplier) affix.sanctifiedMultiplier = 1;
  }
}

function revealReport(state: CraftingItemState, ctx: CraftDataContext) {
  const pending = state.pendingDesecration!;
  const report = computePoolProbabilities({ ...state, pendingDesecration: undefined }, ctx, {
    pool: 'desecrated', allowedSides: [pending.side], minLevel: pending.minLevel,
    requiredDesecrationTag: pending.desecrationTag });
  return pending.upgradedFromMark ? upgradedAbyssReport(report) : report;
}

/** Mark of the Abyssal Lord retains the upper half of distinct eligible levels per family. */
export function upgradedAbyssReport(report: ReturnType<typeof computePoolProbabilities>) {
  const retained = [...report.prefixGroups, ...report.suffixGroups].flatMap((group) => {
    const levels = [...new Set(group.tiers.map((t) => t.mod.lv))].sort((a, b) => b - a);
    const cutoff = levels[Math.ceil(levels.length / 2) - 1] ?? 0;
    return group.tiers.filter((t) => t.mod.lv >= cutoff);
  });
  return buildPoolReport(report.pool, retained);
}

/** Validate a craft and the active Omens before consuming materials. */
export function validateCraftAction(
  state: CraftingItemState,
  action: CraftActionPayload,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): CraftValidationResult {
  const result = validateCraftActionCore(state, action, activeOmenIds, ctx);
  if (result.valid && result.consumedOmenIds.length > 1) {
    const seenGroups = new Set<string>();
    for (const omenId of result.consumedOmenIds) {
      const group = ctx.meta.omens.find((o) => o.id === omenId)?.exclusiveGroup;
      if (!group) continue;
      if (seenGroups.has(group)) {
        return failValidation(
          'conflicting_omens',
          'Conflicting Omens in the same exclusive group cannot be applied together.',
          '同一互斥组的预兆无法同时生效。',
          '同一互斥組的預兆無法同時生效。',
        );
      }
      seenGroups.add(group);
    }
  }
  return result;
}

function chanceUniques(state: CraftingItemState, ctx: CraftDataContext) {
  const blocked = new Set((ctx.meta.nonChanceableUniques ?? []).map((n) => n.toLowerCase()));
  return (ctx.uniques ?? getUniquesForGame('poe2')).filter((u) =>
    u.b === state.baseName &&
    !blocked.has(u.en.toLowerCase()) &&
    !('bossOnly' in u && u.bossOnly) && !('quest' in u && u.quest) && !('questOnly' in u && u.questOnly) &&
    !('chanceable' in u && u.chanceable === false),
  );
}

function validateCraftActionCore(
  state: CraftingItemState,
  action: CraftActionPayload,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
): CraftValidationResult {
  const isReveal = action.kind === 'reveal' || action.kind === 'reroll_reveal' || action.kind === 'pick_reveal';
  if (state.destroyed) return failValidation('destroyed', 'Destroyed items cannot be modified.', '已摧毁的物品无法修改。', '已摧毀的物品無法修改。');
  const valid = { valid: true, consumedOmenIds: [] };
  if (action.kind === 'uncorrupt') return state.corrupted || state.doubleCorrupted || state.sanctified || state.uniqueExplicits?.some(isCultivatedLine) ? valid
    : failValidation('clean', 'Nothing to clear.', '没有可清除的状态。', '沒有可清除的狀態。');
  if (action.kind === 'anoint') {
    if (state.sanctified) return failValidation('sanctified_no_anoint', 'Sanctified items cannot be anointed!', '已圣化的物品无法涂油！', '已聖化的物品無法塗油！');
    if (state.corrupted) return failValidation('corrupted_no_anoint', 'Corrupted items cannot be anointed!', '已腐化的物品无法涂油！', '已腐化的物品無法塗油！');
  }
  if (state.sanctified) return failValidation('sanctified', 'Sanctified items cannot be modified.', '已圣化的物品无法修改。', '已聖化的物品無法修改。');
  if (action.kind === 'currency' && action.id === 'VaalCultivationOrb') {
    if (state.rarity !== 'UNIQUE') return failValidation('unique_only', 'Requires a Unique item.', '需要传奇物品。', '需要傳奇物品。');
    const plan = cultivationPlan(state, ctx);
    if (plan.mutated) return failValidation('already_cultivated', 'This item has already been cultivated.', '该物品已培育过。', '此物品已栽培過。');
    if (plan.replacements) return plan.replacements.length ? valid : failValidation('no_unique',
      'No Unique of this item class is available.', '没有同类别的传奇物品。', '沒有同類別的傳奇物品。');
    return plan.slots.length && plan.mods.length ? valid : failValidation('no_cultivation',
      'No eligible modifier to cultivate.', '没有可培育的词缀。', '沒有可栽培的詞綴。');
  }
  if (isDoubleCorruption(action)) {
    if (state.doubleCorrupted) return failValidation('double_corrupted', 'Already twice corrupted.', '已经双倍腐化。', '已經雙倍腐化。');
    // Only the simulator shortcut can perform both corruptions on a clean item.
    if (action.kind === 'currency' && !state.corrupted) return failValidation('not_corrupted',
      'Requires a corrupted item.', '需要已腐化的物品。', '需要已腐化的物品。');
    return validateCorruption(state, activeOmenIds, ctx, true);
  }
  const runeAction = action.kind === 'socket_rune' || action.kind === 'replace_rune' || action.kind === 'unsocket_rune';
  if (runeAction && (state.corrupted || state.doubleCorrupted)) return validateEndgameAction(state, action);
  if ((state.corrupted || state.doubleCorrupted) && !(isReveal && state.pendingDesecration)) {
    return failValidation('corrupted', 'Corrupted items cannot be modified.', '已腐化的装备无法继续修改。', '已腐化的裝備無法繼續修改。');
  }

  // Block other actions while an unrevealed Desecrated modifier is waiting to be revealed
  if (
    (state.pendingDesecration || ((action.kind === 'mark' || isEndgameAction(action)) && state.pendingDesecrations?.length)) &&
    action.kind !== 'reveal' &&
    action.kind !== 'reroll_reveal' &&
    action.kind !== 'pick_reveal'
  ) {
    return failValidation(
      'pending_reveal',
      'Reveal the pending Desecrated modifier at the Well of Souls first.',
      '请先在灵魂之井揭露当前待揭露的亵渎词缀。',
      '請先在靈魂之井揭露當前待揭露的褻瀆詞綴。',
    );
  }

  if (isEndgameAction(action)) return validateEndgameAction(state, action);
  if (action.kind === 'artificer_max') return state.socketCount < artificerLimit(state) ? valid
    : failValidation('socket_cap', 'Item is already at its socket limit.', '当前物品镶嵌孔数已达上限。', '當前物品鑲嵌孔數已達上限。');
  if (action.kind === 'sanctify') {
    if (state.rarity !== 'UNIQUE' && state.rarity !== 'RARE')
      return failValidation('rare_only', 'Requires a Rare or Unique item.', '需要稀有或传奇装备。', '需要稀有或傳奇裝備。');
    return { valid: true, consumedOmenIds: ['OmenofSanctification'] };
  }
  if (state.rarity === 'UNIQUE' && action.kind !== 'catalyst' &&
      !(action.kind === 'currency' && ctx.meta.currencies.some(c => c.id === action.id && ['quality', 'socket', 'divine', 'vaal'].includes(c.operation)))) {
    return failValidation('unique', 'Unique items support quality, sockets, Divine Orbs, catalysts, anoints, sanctification and corruption only.',
      '传奇装备不支持稀有词缀通货；可使用品质、工匠石、神圣石、催化剂、涂油、圣化、瓦尔腐化与双倍腐化。',
      '傳奇裝備不支援稀有詞綴通貨，可使用品質、工匠石、神聖石、催化劑、塗油、聖化、瓦爾腐化與雙倍腐化。');
  }
  const caps = getAffixCapacities(state);

  if (action.kind === 'reveal') {
    if (!state.pendingDesecration || state.pendingDesecration.revealedChoices) {
      return failValidation('no_pending_reveal', 'No unrevealed Desecrated modifier.', '当前没有待揭露的亵渎词缀。', '當前沒有待揭露的褻瀆詞綴。');
    }
    if (revealReport(state, ctx).totalWeight <= 0) return failValidation('no_reveal_pool', 'No eligible reveal choices.', '没有可用的揭露选项。', '沒有可用的揭露選項。');
    const omens = getMatchingOmens('reveal', activeOmenIds, ctx);
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }

  if (action.kind === 'reroll_reveal') {
    if (!state.pendingDesecration?.revealedChoices || state.pendingDesecration.rerollsRemaining <= 0) {
      return failValidation('no_reroll', 'No Abyssal Echoes reroll available.', '当前没有可用的深渊回响重抽次数。', '當前沒有可用的深淵迴響重抽次數。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'pick_reveal') {
    const choice = state.pendingDesecration?.revealedChoices?.[action.choiceIndex];
    if (!choice) {
      return failValidation('invalid_choice', 'Invalid reveal choice.', '无效的揭露选项。', '無效的揭露選項。');
    }
    const families = resolveAffixFamilies(ctx, choice.modId, choice.group);
    if (hasModExclusion(getExistingModExclusions(state, ctx), choice.group, families)) {
      return failValidation('reveal_family_conflict', 'Item already has a modifier from the same family.', '当前装备已存在同族互斥词缀。', '當前裝備已存在同族互斥詞綴。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'catalyst') {
    const cat = ctx.meta.catalysts.find((c) => c.id === action.id);
    if (!cat) return failValidation('unknown_catalyst', 'Unknown Catalyst.', '未知的催化剂。', '未知的催化劑。');
    if (cat.targetCategory === 'jewel'
      ? state.itemClass !== 'Jewel'
      : !['Ring', 'Amulet'].includes(state.itemClass) &&
        !hasCatalystAllowMod(state) &&
        !(state.rarity === 'UNIQUE' && state.itemClass !== 'Jewel' &&
          [...state.uniqueImplicits ?? [], ...state.uniqueExplicits ?? []].some(m => m.modTags?.length))) {
      return failValidation('catalyst_target', 'This Catalyst does not support this item class.', '该催化剂不适用于此物品分类。', '該催化劑不適用於此物品分類。');
    }
    const maxCap = getCatalystMaxQuality(state);
    if (state.catalystId === cat.id && state.catalystQuality >= maxCap) {
      return failValidation('quality_cap', 'Catalyst Quality is already at maximum.', '该类型催化剂品质已达上限。', '該類型催化劑品質已達上限。');
    }
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'flux') {
    const flux = ctx.meta.fluxes.find((f) => f.id === action.id);
    if (!flux) return failValidation('unknown_flux', 'Unknown Flux.', '未知的溶剂。', '未知的溶劑。');
    if (state.rarity === 'NORMAL') {
      return failValidation('magic_or_rare', 'Can only be used on Magic or Rare items.', '只能用于魔法或稀有物品。', '只能用於魔法或稀有物品。');
    }
    const targetGroupMap = {
      fire: 'FireResistance',
      cold: 'ColdResistance',
      lightning: 'LightningResistance',
      chaos: 'ChaosResistance',
    } as const;
    const targetGroup = targetGroupMap[flux.targetResist];
    const sourceGroups = new Set(['FireResistance', 'ColdResistance', 'LightningResistance']);
    sourceGroups.delete(targetGroup);

    const convertible = [...state.prefixes, ...state.suffixes].filter(
      (a) => !a.isFractured && !a.forgemark && sourceGroups.has(a.group),
    );
    if (convertible.length === 0) {
      return failValidation('no_flux_target', 'No convertible elemental resistance modifiers found.', '当前装备没有可转换的非分裂元素抗性词缀。', '當前裝備沒有可轉換的非分裂元素抗性詞綴。');
    }
    if (getExistingModGroups(state).has(targetGroup)) {
      return failValidation('flux_family_conflict', 'Target resistance modifier already exists on this item.', '装备上已存在目标抗性词缀，无法重复转换。', '裝備上已存在目標抗性詞綴，無法重複轉換。');
    }
    if (!convertible.some(affix => fluxTargetTiers(state, ctx, targetGroup, affix.uid).length))
      return failValidation('no_flux_pool', 'No eligible target resistance tier.', '没有可用的目标抗性阶级。', '沒有可用的目標抗性階級。');
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind === 'bone') {
    const bone = ctx.meta.bones.find((b) => b.id === action.id);
    if (!bone) return failValidation('unknown_bone', 'Unknown Abyssal Bone.', '未知的深渊骸骨。', '未知的深淵骸骨。');
    if (state.rarity !== 'RARE') {
      return failValidation('rare_only', 'Desecration requires a Rare item.', '深渊亵渎只能用于稀有物品。', '深淵褻瀆只能用於稀有物品。');
    }
    const desGroup = resolveDesecrationTargetGroup(state.itemClass);
    if (desGroup !== bone.targetGroup) {
      return failValidation('wrong_bone_target', 'This bone cannot be used on this item class.', '该骸骨不能用于当前装备分类。', '該骸骨不能用於當前裝備分類。');
    }
    if (state.itemLevel < bone.minLevel) return failValidation('ilvl_too_low', 'Item level is below the bone minimum.', '物品等级低于骸骨要求。', '物品等級低於骸骨要求。');
    if (bone.maxItemLevel && state.itemLevel > bone.maxItemLevel) {
      return failValidation(
        'ilvl_too_high',
        `Gnawed bones only work up to Item Level ${bone.maxItemLevel}.`,
        `啃噬骸骨最高仅可用于物品等级 ${bone.maxItemLevel} 的装备。`,
        `啃噬骸骨最高僅可用於物品等級 ${bone.maxItemLevel} 的裝備。`,
      );
    }
    if (state.itemClass !== 'Jewel' && !getMatchingOmens('desecrate', activeOmenIds, ctx).some((o) => o.putrefyCorrupt) && [...state.prefixes, ...state.suffixes].some((a) => a.isDesecrated)) {
      return failValidation('already_desecrated', 'Item already has a Desecrated modifier.', '当前装备已拥有一条亵渎词缀（上限 1 条）。', '當前裝備已擁有一條褻瀆詞綴（上限 1 條）。');
    }
    const omens = getMatchingOmens('desecrate', activeOmenIds, ctx);
    for (const omen of omens) {
      if (omen.targetGroups && (!desGroup || !omen.targetGroups.includes(desGroup))) {
        return failValidation('omen_target_mismatch', `${omen.en} can only be used on weapons or jewellery.`, `${omen.zh}只能用于武器或饰品。`, `${omen.zhTw}只能用於武器或飾品。`);
      }
    }
    const forcedSide = omens.find((o) => o.addSide)?.addSide;
    const bossTag = omens.find((o) => o.desecrationTag)?.desecrationTag;
    const plans = desecrationPlans(state, ctx, bone.minLevel, forcedSide, bossTag);
    const putrefy = omens.some((o) => o.putrefyCorrupt);
    const stripped = { ...state, prefixes: state.prefixes.filter((a) => a.isFractured), suffixes: state.suffixes.filter((a) => a.isFractured) };
    const available = putrefy ? computePoolProbabilities(stripped, ctx, { pool: 'desecrated', minLevel: bone.minLevel, requiredDesecrationTag: bossTag }).totalWeight : plans.length;
    if (available <= 0) {
      return failValidation('no_desecration_pool', 'No open slot or eligible Desecrated modifiers at this Item Level.', '当前空位或物品等级下没有可用的亵渎词缀。', '當前空位或物品等級下沒有可用的褻瀆詞綴。');
    }
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }

  if (action.kind === 'essence') {
    const essence = ctx.essenceById.get(action.id);
    if (!essence) return failValidation('unknown_essence', 'Unknown Essence.', '未知的精髓。', '未知的精髓。');
    const isHighReplace = essence.tier === 'perfect' || essence.tier === 'corrupted';

    if (!isHighReplace) {
      if (state.rarity !== 'MAGIC') {
        return failValidation('magic_only', 'Lesser, Normal, and Greater Essences can only be used on Magic items.', '次级、普通与高阶精髓只能用于魔法物品（升级为稀有）。', '次級、普通與高階精髓只能用於魔法物品（升級為稀有）。');
      }
      const resolved = resolveEssenceConcreteMod(essence, state, ctx);
      if (!resolved) {
        return failValidation('wrong_essence_slot', 'This Essence does not apply to the current item class or conflicts with existing attributes.', '该精髓不适用于当前装备分类，或词缀已存在冲突。', '該精髓不適用於當前裝備分類，或詞綴已存在衝突。');
      }
      if (hasModExclusion(getExistingModExclusions(state, ctx), resolved.mod.g, resolved.mod.families)) {
        return failValidation('essence_group_conflict', 'Item already has a modifier from the same family.', '当前装备已存在同族互斥词缀。', '當前裝備已存在同族互斥詞綴。');
      }
      const nextRareCaps = getAffixCapacities({ ...state, rarity: 'RARE' });
      const curCount = resolved.side === 'P' ? state.prefixes.length : state.suffixes.length;
      const maxCount = resolved.side === 'P' ? nextRareCaps.maxPrefixes : nextRareCaps.maxSuffixes;
      if (curCount >= maxCount) {
        return failValidation('no_side_space', 'No open slot on the required affix side.', '目标前/后缀位置已满。', '目標前/後綴位置已滿。');
      }
      return { valid: true, consumedOmenIds: [] };
    }

    // Perfect / Corrupted Essence on Rare item
    if (state.rarity !== 'RARE') {
      return failValidation('rare_only', 'Perfect and Corrupted Essences can only be used on Rare items.', '完美与腐化精髓只能用于稀有物品。', '完美與腐化精髓只能用於稀有物品。');
    }
    const craftedCount = [...state.prefixes, ...state.suffixes].filter((a) => a.isCrafted).length;
    if (craftedCount >= caps.maxCrafted) {
      return failValidation('crafted_cap', 'Item has reached its Perfect/Essence modifier limit.', '当前装备的高阶精髓/工艺词缀数量已达上限。', '當前裝備的高階精髓/工藝詞綴數量已達上限。');
    }
    const omens = getMatchingOmens('perfect_essence', activeOmenIds, ctx);
    const removeSide = omens.find((o) => o.removeSide)?.removeSide;
    const removable = getRemovableAffixes(state, { side: removeSide }).filter((cand) => {
      const resolved = resolveEssenceConcreteMod(essence, state, ctx, undefined, cand.uid);
      if (!resolved) return false;
      if (hasModExclusion(getExistingModExclusions(state, ctx, cand.uid), resolved.mod.g, resolved.mod.families)) return false;
      const pAfter = state.prefixes.filter((p) => p.uid !== cand.uid).length;
      const sAfter = state.suffixes.filter((s) => s.uid !== cand.uid).length;
      return resolved.side === 'P' ? pAfter < caps.maxPrefixes : sAfter < caps.maxSuffixes;
    });
    if (removable.length === 0) {
      return failValidation('no_valid_essence_swap', 'No removable modifier allows adding this Essence modifier without conflict.', '当前装备分类不支持该精髓，或在预兆与词缀位限制下无法置换。', '當前裝備分類不支援該精髓，或在預兆與詞綴位限制下無法置換。');
    }
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }

  if (action.kind === 'mark') {
    const def = ctx.meta.marks?.find((m) => m.id === action.id);
    const all = [...state.prefixes, ...state.suffixes];
    const target = all.find((a) => a.uid === action.targetUid);
    if (!def || !markMatchesItem(def, state)) return failValidation('mark_target', 'Mark does not support this item class.', '印记不适用于此物品分类。', '印記不適用於此物品分類。');
    if (state.rarity !== 'MAGIC' && state.rarity !== 'RARE') return failValidation('magic_or_rare', 'Marks require a Magic or Rare item.', '印记只能用于魔法或稀有物品。', '印記只能用於魔法或稀有物品。');
    if (all.some((a) => a.isFractured)) return failValidation('already_fractured', 'Cannot mark a fractured item.', '无法标记已分裂的物品。', '無法標記已分裂的物品。');
    if (!target || !canReceiveMark(target, def))
      return failValidation('invalid_mark_affix', 'Affix cannot receive this mark.', '该词缀无法接受此印记。', '該詞綴無法接受此印記。');
    if (state.itemLevel < def.minLevel) return failValidation('ilvl_too_low', 'Item level is below the mark minimum.', '物品等级低于印记要求。', '物品等級低於印記要求。');
    if (def.kind === 'upgrading_forgemark' && (state.itemLevel > markMaxItemLevel(def) || !upgradeTier(target, state, ctx)))
      return failValidation('no_upgrade', 'No eligible higher tier or item level exceeds the mark limit.', '没有可用的更高阶词缀，或物品等级超过上限。', '沒有可用的更高階詞綴，或物品等級超過上限。');
    if (state.itemLevel > markMaxItemLevel(def))
      return failValidation('ilvl_too_high', 'Item level exceeds the mark limit.', '物品等级超过印记上限。', '物品等級超過印記上限。');
    if (def.kind === 'bloodmark' && all.some((a) => a.forgemark?.kind === 'bloodmark'))
      return failValidation('bloodmark_limit', 'Only one Bloodmark is allowed.', '最多只能有一个鲜血印记。', '最多只能有一個鮮血印記。');
    const preview = { ...target, forgemark: { markId: def.id, kind: def.kind, minLevel: def.minLevel, bloodforgedFaction: def.bloodforgedFaction } };
    if (def.kind !== 'upgrading_forgemark' && markedPool(state, preview, ctx).totalWeight <= 0)
      return failValidation('no_mark_pool', 'No eligible replacement modifiers.', '没有可用的替换词缀。', '沒有可用的替換詞綴。');
    return { valid: true, consumedOmenIds: [] };
  }
  if (action.kind === 'reforge_marks') {
    const marked = [...state.prefixes, ...state.suffixes].filter((a) => a.forgemark);
    if (!marked.length) return failValidation('no_marks', 'No pending marks to reforge.', '没有待重铸的印记。', '沒有待重鑄的印記。');
    if (!canCompleteReforge(state, ctx))
      return failValidation('no_mark_pool', 'No eligible replacement modifiers.', '没有可用的替换词缀。', '沒有可用的替換詞綴。');
    return { valid: true, consumedOmenIds: [] };
  }
  if (action.kind === 'alloy') {
    const mod = ctx.modById.get(action.modId);
    const omens = getMatchingOmens('perfect_essence', activeOmenIds, ctx).filter((o) => o.removeSide);
    const invalidTarget = () => failValidation('alloy_target', 'No legal Alloy replacement on this Rare item.', '该稀有物品无法合法替换合金词缀。', '該稀有物品無法合法替換合金詞綴。');
    if (state.rarity !== 'RARE' || !mod || mod.lv > state.itemLevel || !modBelongsToPool(mod, 'alloy')) return invalidTarget();
    const { atCap, victims } = alloyReplacements(state, mod, ctx, omens[0]?.removeSide);
    if (!victims.length) {
      if (atCap) return failValidation('crafted_cap', 'Item has reached its crafted modifier limit.', '当前装备的工艺词缀数量已达上限。', '當前裝備的工藝詞綴數量已達上限。');
      return invalidTarget();
    }
    return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
  }
  if (action.kind === 'verisium') {
    if (!ctx.meta.verisiumTransforms?.[state.baseName]?.includes(action.targetBaseName) || !ctx.bases[action.targetBaseName])
      return failValidation('invalid_transform', 'Invalid Verisium base transformation.', '无效的维里西姆底材转换。', '無效的維里西姆基底轉換。');
    return { valid: true, consumedOmenIds: [] };
  }

  if (action.kind !== 'currency') {
    return failValidation('unsupported_action', 'Unsupported crafting action.', '暂不支持该工艺操作。', '暫不支援該工藝操作。');
  }

  // Standard & Tiered Currencies
  const cur = ctx.meta.currencies.find((c) => c.id === action.id);
  if (!cur) return failValidation('unknown_currency', 'Unknown Currency.', '未知的通货。', '未知的通貨。');

  if (state.itemLevel < cur.minLevel) return failValidation('ilvl_too_low', 'Item level is below the currency minimum.', '物品等级低于通货要求。', '物品等級低於通貨要求。');

  switch (cur.operation) {
    case 'chance':
      if (state.rarity !== 'NORMAL') return failValidation('normal_only',
        'Requires a Normal item.', '需要普通物品。', '需要普通物品。');
      return chanceUniques(state, ctx).length ? valid : failValidation('no_unique',
        'No eligible Unique on this base.', '此底材没有可获得的传奇物品。', '此基底沒有可取得的傳奇物品。');
    case 'transmute': {
      if (state.rarity !== 'NORMAL') {
        return failValidation('normal_only', 'Can only be used on Normal items.', '只能用于普通（白装）物品。', '只能用於普通（白裝）物品。');
      }
      const magicPreview = { ...state, rarity: 'MAGIC' as const };
      const report = computePoolProbabilities(magicPreview, ctx, { minLevel: cur.minLevel });
      if (report.totalWeight <= 0) {
        return failValidation('no_eligible_mod', `No eligible modifiers at Item Level ${state.itemLevel} (min level ${cur.minLevel}).`, `当前物等 ${state.itemLevel} 下没有满足最低等级 ${cur.minLevel} 的可用词缀。`, `當前物等 ${state.itemLevel} 下沒有滿足最低等級 ${cur.minLevel} 的可用詞綴。`);
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'augment': {
      if (state.rarity !== 'MAGIC') {
        return failValidation('magic_only', 'Can only be used on Magic items.', '只能用于魔法（蓝装）物品。', '只能用於魔法（藍裝）物品。');
      }
      const report = computePoolProbabilities(state, ctx, { minLevel: cur.minLevel });
      if (report.totalWeight <= 0) {
        return failValidation('no_space_or_mod', 'Magic item has no open affix slot or no eligible modifiers at this level.', '魔法物品词缀已满，或当前物等无满足条件的词缀。', '魔法物品詞綴已滿，或當前物等無滿足條件的詞綴。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'regal': {
      if (isMagicMaxItemClass(state.itemClass)) {
        return failValidation('magic_max_class', 'Flasks and Charms cannot be upgraded to Rare.', '药剂与护符最高仅能为魔法稀有度，无法使用富豪石升级为稀有。', '藥劑與護符最高僅能為魔法稀有度，無法使用富豪石升級為稀有。');
      }
      if (state.rarity !== 'MAGIC') {
        return failValidation('magic_only', 'Can only be used on Magic items.', '只能用于魔法（蓝装）物品。', '只能用於魔法（藍裝）物品。');
      }
      const omens = getMatchingOmens('regal', activeOmenIds, ctx);
      const homog = omens.some((o) => o.homogenising);
      const rarePreview = { ...state, rarity: 'RARE' as const };
      const report = computePoolProbabilities(rarePreview, ctx, {
        minLevel: cur.minLevel,
        allowedSides: omens.find((o) => o.addSide)?.addSide ? [omens.find((o) => o.addSide)!.addSide!] : undefined,
        ...(homog ? { homogenisingTags: getExistingModCategoryTags(state) } : {}),
      });
      if (report.totalWeight <= 0) {
        return failValidation('no_eligible_mod', 'No eligible modifiers can be added.', '当前条件下没有可添加的词缀。', '當前條件下沒有可添加的詞綴。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'exalt': {
      if (isMagicMaxItemClass(state.itemClass)) {
        return failValidation('magic_max_class', 'Flasks and Charms cannot be Rare and do not support Exalted Orbs.', '药剂与护符最高仅能为魔法稀有度，无法使用崇高石。', '藥劑與護符最高僅能為魔法稀有度，無法使用崇高石。');
      }
      if (state.rarity !== 'RARE') {
        return failValidation('rare_only', 'Can only be used on Rare items.', '只能用于稀有（黄装）物品。', '只能用於稀有（黃裝）物品。');
      }
      const omens = getMatchingOmens('exalt', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.addSide);
      const countOmen = omens.find((o) => (o.addCount ?? 1) > 1);
      const catOmen = omens.find((o) => o.catalystWeightPerPct);
      const homog = omens.some((o) => o.homogenising);

      if (catOmen && state.catalystQuality <= 0) {
        return failValidation('omen_needs_catalyst', 'Omen of Catalysing Exaltation requires Catalyst Quality on the item.', '催化崇高之兆要求戒指或项链上拥有催化剂品质。', `${catOmen.zhTw}要求戒指或項鍊上擁有催化劑品質。`);
      }
      const neededSlots = countOmen?.addCount ?? 1;
      const openP = Math.max(0, caps.maxPrefixes - state.prefixes.length);
      const openS = Math.max(0, caps.maxSuffixes - state.suffixes.length);
      const availSlots = sideOmen ? (sideOmen.addSide === 'P' ? openP : openS) : openP + openS;
      if (availSlots < neededSlots) {
        return failValidation('no_open_slot', neededSlots > 1 ? 'Greater Exaltation requires at least 2 open affix slots.' : 'No open affix slot available.', neededSlots > 1 ? '强效崇高之兆需要至少 2 个可用词缀空位。' : '当前物品没有空余的词缀位置。', neededSlots > 1 ? '強效崇高之兆需要至少 2 個可用詞綴空位。' : '當前物品沒有空餘的詞綴位置。');
      }
      const catDef = state.catalystId ? ctx.meta.catalysts.find((c) => c.id === state.catalystId) : undefined;
      const report = computePoolProbabilities(state, ctx, {
        allowedSides: sideOmen ? [sideOmen.addSide!] : ['P', 'S'],
        minLevel: cur.minLevel,
        ...(catOmen && catDef ? { catalystMatchTags: catDef.matchTags, catalystMultiplier: 1 + state.catalystQuality * (catOmen.catalystWeightPerPct ?? 0.1) } : {}),
        ...(homog ? { homogenisingTags: getExistingModCategoryTags(state) } : {}),
      });
      if (report.totalWeight <= 0) {
        return failValidation('no_eligible_mod', 'No eligible modifiers match the active Omen / Item Level constraints.', '当前物等或激活预兆限制下没有可生成的词缀。', '當前物等或激活預兆限制下沒有可生成的詞綴。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'chaos': {
      if (isMagicMaxItemClass(state.itemClass)) {
        return failValidation('magic_max_class', 'Flasks and Charms cannot be Rare and do not support Chaos Orbs.', '药剂与护符最高仅能为魔法稀有度，无法使用混沌石。', '藥劑與護符最高僅能為魔法稀有度，無法使用混沌石。');
      }
      if (state.rarity !== 'RARE') {
        return failValidation('rare_only', 'Can only be used on Rare items.', '只能用于稀有（黄装）物品。', '只能用於稀有（黃裝）物品。');
      }
      const omens = getMatchingOmens('chaos', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const whittling = omens.some((o) => o.removeLowestLevel);
      const removable = getRemovableAffixes(state, {
        side: sideOmen?.removeSide,
        lowestLevelOnly: whittling,
      }).filter((cand) => {
        const rep = computePoolProbabilities(state, ctx, { minLevel: cur.minLevel, excludeUid: cand.uid });
        return rep.totalWeight > 0;
      });
      if (removable.length === 0) {
        return failValidation('no_removable', 'No removable modifier under current Omen / Item Level rules.', '当前预兆或物等限制下没有可移除并重掷的非分裂词缀。', '當前預兆或物等限制下沒有可移除並重擲的非分裂詞綴。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'alchemy': {
      if (isMagicMaxItemClass(state.itemClass)) {
        return failValidation('magic_max_class', 'Flasks and Charms cannot be upgraded to Rare.', '药剂与护符最高仅能为魔法稀有度，无法使用点金石升级为稀有。', '藥劑與護符最高僅能為魔法稀有度，無法使用點金石升級為稀有。');
      }
      if (state.rarity !== 'NORMAL' && state.rarity !== 'MAGIC') {
        return failValidation('normal_or_magic', 'Orb of Alchemy requires a Normal or Magic item.', '点金石需要普通或魔法物品。', '點金石需要普通或魔法物品。');
      }
      const rareCaps = getAffixCapacities({ ...state, rarity: 'RARE' });
      if (rareCaps.maxPrefixes + rareCaps.maxSuffixes < 4) {
        return failValidation('alchemy_cap', 'Base item cannot hold 4 modifiers.', '当前底材词缀容量不足 4 条。', '當前基底詞綴容量不足 4 條。');
      }
      const omens = getMatchingOmens('alchemy', activeOmenIds, ctx);
      const side = omens.find((o) => o.alchemyMaxSide)?.alchemyMaxSide;
      if (side && (side === 'P' ? rareCaps.maxPrefixes : rareCaps.maxSuffixes) < 3) return failValidation('alchemy_cap', 'Directed Alchemy requires three slots on the selected side.', '定向点金需要目标侧三个空位。', '定向點金需要目標側三個空位。');
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'annul': {
      if (state.rarity === 'NORMAL') {
        return failValidation('magic_or_rare', 'Can only be used on Magic or Rare items.', '只能用于魔法或稀有物品。', '只能用於魔法或稀有物品。');
      }
      const omens = getMatchingOmens('annul', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const lightOmen = omens.some((o) => o.desecratedOnly);
      const removable = getRemovableAffixes(state, {
        side: sideOmen?.removeSide,
        desecratedOnly: lightOmen,
      });
      const needed = Math.max(1, ...omens.map((o) => o.removeCount ?? 1));
      if (removable.length < needed) {
        return failValidation('no_removable', 'No removable modifier matches the active Omen.', '没有可被剥离的非分裂词缀（请检查激活的预兆）。', '沒有可被剝離的非分裂詞綴（請檢查激活的預兆）。');
      }
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'divine': {
      const omens = getMatchingOmens('divine', activeOmenIds, ctx);
      if (state.rarity === 'UNIQUE') {
        const mods = omens.some(o => o.rerollImplicitsOnly) ? state.uniqueImplicits : state.uniqueExplicits;
        if (!mods?.length) return failValidation('no_affix', 'No modifiers to reroll.', '没有可重掷的词缀。', '沒有可重擲的詞綴。');
        return { valid: true, consumedOmenIds: omens.map(o => o.id) };
      }
      if (omens.some((o) => o.sanctify) && state.rarity !== 'RARE') return failValidation('rare_only', 'Sanctification requires a Rare item.', '圣化需要稀有物品。', '聖化需要稀有物品。');
      const blessed = omens.some((o) => o.rerollImplicitsOnly);
      if (blessed ? !state.implicits.length && !state.corruptedImplicits?.length : ![...state.prefixes, ...state.suffixes].some((a) => !a.isFractured || omens.some((o) => o.sanctify)))
        return failValidation('no_affix', 'No modifiers to reroll.', '没有可重掷的词缀。', '沒有可重擲的詞綴。');
      return { valid: true, consumedOmenIds: omens.map((o) => o.id) };
    }
    case 'vaal': return validateCorruption(state, activeOmenIds, ctx);
    case 'fracture': {
      if (isMagicMaxItemClass(state.itemClass)) {
        return failValidation('magic_max_class', 'Flasks and Charms cannot be Rare and do not support Fracturing Orbs.', '药剂与护符最高仅能为魔法稀有度，无法使用破裂石。', '藥劑與護符最高僅能為魔法稀有度，無法使用破裂石。');
      }
      if (state.rarity !== 'RARE') {
        return failValidation('rare_only', 'Fracturing Orb requires a Rare item.', '破裂石只能用于稀有物品。', '破裂石只能用於稀有物品。');
      }
      const all = [...state.prefixes, ...state.suffixes];
      if (all.some((a) => a.isDesecrated)) {
        return failValidation('desecrated_blocks_fracture', 'Fracturing Orb cannot be used on items with a Desecrated modifier.', '破溃宝珠不能用于带有深渊亵渎词缀的物品。', `${cur.zhTw}不能用於帶有深淵褻瀆詞綴的物品。`);
      }
      if (all.some((a) => a.isFractured || a.forgemark)) {
        return failValidation('already_fractured', 'Item already has a Fractured modifier.', '当前物品已经有一条分裂锁定词缀。', '當前物品已經有一條分裂鎖定詞綴。');
      }
      if (all.length < 4) {
        return failValidation('fracture_count', 'Fracturing Orb requires at least 4 explicit modifiers.', '破裂石要求稀有物品至少拥有 4 条外延词缀。', '破裂石要求稀有物品至少擁有 4 條外延詞綴。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'socket': {
      if (state.socketCount >= artificerLimit(state)) {
        return failValidation('socket_cap', 'Item is already at its socket limit.', '当前物品镶嵌孔数已达上限。', '當前物品鑲嵌孔數已達上限。');
      }
      return { valid: true, consumedOmenIds: [] };
    }
    case 'quality': {
      const group = resolveDesecrationTargetGroup(state.itemClass);
      const caster = ['Wand', 'Staff', 'Sceptre', 'Focus'].includes(state.itemClass);
      const matches = !cur.qualityTarget || cur.qualityTarget === 'any'
        || cur.qualityTarget === 'weapon' && group === 'weapon' && !caster
        || cur.qualityTarget === 'armour' && group === 'armour'
        || cur.qualityTarget === 'caster' && caster
        || cur.qualityTarget === 'flask' && isMagicMaxItemClass(state.itemClass);
      if (!matches) return failValidation('quality_target', 'This quality currency does not support the item class.', '该品质通货不适用于此物品分类。', '該品質通貨不適用於此物品分類。');
      if (state.itemClass === 'Ring' || state.itemClass === 'Amulet' || state.itemClass === 'Belt' || state.itemClass === 'Jewel') {
        return failValidation('no_base_quality', 'Use Catalysts for Rings and Amulets.', '饰品请使用催化剂提升品质。', '飾品請使用催化劑提升品質。');
      }
      const cap = baseQualityCap(state);
      if (state.quality >= cap) {
        return failValidation('quality_cap', `Quality is already at ${cap}%.`, `基础品质已达 ${cap}%。`, `基礎品質已達 ${cap}%。`);
      }
      return { valid: true, consumedOmenIds: [] };
    }
    default:
      return failValidation('unsupported_currency', 'Unsupported currency operation.', '暂不支持该通货操作。', '暫不支援該通貨操作。');
  }
}

function appendAffixToState(next: CraftingItemState, inst: CraftedAffixInstance): void {
  // Shared ordinary modifiers retain the actual item pool, rather than their canonical membership.
  if (['item', 'jewel', 'flask', 'charm', 'limb'].includes(inst.pool)) inst.pool = resolvePrimaryModPool(next.itemClass);
  if (inst.side === 'P') next.prefixes.push(inst);
  else next.suffixes.push(inst);
}

function removeAffixFromState(next: CraftingItemState, uid: string): CraftedAffixInstance | undefined {
  const pIdx = next.prefixes.findIndex((p) => p.uid === uid);
  if (pIdx >= 0) return next.prefixes.splice(pIdx, 1)[0];
  const sIdx = next.suffixes.findIndex((s) => s.uid === uid);
  if (sIdx >= 0) return next.suffixes.splice(sIdx, 1)[0];
  return undefined;
}

/**
 * Executes a validated crafting action deterministically using `rng`.
 */
export function applyCraftAction(
  state: CraftingItemState,
  action: CraftActionPayload,
  activeOmenIds: readonly string[],
  ctx: CraftDataContext,
  rng: CraftRng = Math.random,
): CraftExecutionResult {
  const validation = validateCraftAction(state, action, activeOmenIds, ctx);
  if (!validation.valid) {
    return {
      ok: false,
      nextState: state,
      validation,
      remainingOmenIds: [...activeOmenIds],
      logEn: validation.reasonEn ?? 'Invalid action',
      logZh: validation.reasonZh ?? '操作无效',
      logZhTw: validation.reasonZhTw ?? '操作無效',
      addedAffixes: [],
      removedAffixes: [],
      consumedMaterials: {},
    };
  }

  if (isEndgameAction(action)) {
    return { ok: true, validation, remainingOmenIds: [...activeOmenIds], ...applyEndgameAction(state, action, ctx, rng) };
  }
  const next = cloneItemState(state);
  const consumedSet = new Set(validation.consumedOmenIds);
  const remainingOmenIds = activeOmenIds.filter((id) => !consumedSet.has(id));
  const consumedMaterials: Record<string, number> = {};
  for (const oid of validation.consumedOmenIds) {
    consumedMaterials[oid] = (consumedMaterials[oid] ?? 0) + 1;
  }

  const addedAffixes: CraftedAffixInstance[] = [];
  const removedAffixes: CraftedAffixInstance[] = [];
  const result = (logEn: string, logZh: string, logZhTw: string) => ({
    ok: true, nextState: next, validation, remainingOmenIds, addedAffixes, removedAffixes, consumedMaterials, logEn, logZh, logZhTw,
  });
  if (action.kind === 'uncorrupt') {
    clearCorruption(next, ctx);
    return result('Cleared corruption and sanctification.', '已清除腐化与圣化。', '已清除腐化與聖化。');
  }
  if (action.kind === 'currency' && action.id === 'VaalCultivationOrb') {
    const plan = cultivationPlan(state, ctx);
    consumedMaterials[action.id] = 1;
    if (plan.replacements) {
      const entry = plan.replacements[Math.floor(rng() * plan.replacements.length)]!;
      const replacement = createUniqueCraftingItem(entry, ctx, { itemLevel: state.itemLevel, slotType: state.slotType });
      return {
        ...result('Replaced with a random Corrupted Unique of the same class.',
          '已替换为同类别的随机腐化传奇物品。', '已替換為同類別的隨機汙染傳奇物品。'),
        nextState: { ...replacement, id: state.id, corrupted: true },
      };
    }
    next.uniqueExplicits = applyCultivation(state.uniqueExplicits!, plan.slots, plan.mods, rng);
    const id = next.uniqueExplicits.find(isCultivatedLine)?.cultivatedModId;
    if (plan.entry) syncCultivationVariant(next, plan.entry, plan.mods.find(m => m.id === id));
    return result('Cultivated the Corrupted Vaal Unique.', '已培育腐化瓦尔传奇物品。', '已栽培汙染瓦爾傳奇物品。');
  }
  if (action.kind === 'artificer_max') {
    next.socketCount = artificerLimit(next);
    consumedMaterials.ArtificersOrb = next.socketCount - state.socketCount;
    return result('Opened all sockets.', '已打满镶嵌孔。', '已打滿鑲嵌孔。');
  }
  if (action.kind === 'sanctify') {
    sanctifyItem(next, rng, ctx);
    consumedMaterials.DivineOrb = 1;
    return result('Sanctified all explicit modifiers.', '已圣化所有外延词缀。', '已聖化所有外延詞綴。');
  }
  if (isDoubleCorruption(action)) {
    const outcomes: Array<keyof typeof corruptionLabels> = [];
    const omitNothing = getMatchingOmens('vaal', activeOmenIds, ctx).some(o => o.removeDoNothing);
    for (let i = 0; i < (state.corrupted ? 1 : 2); i++) {
      outcomes.push(corruptOnce(next, ctx, rng, omitNothing, addedAffixes, removedAffixes, outcomes[0], i === 0 && !state.corrupted));
    }
    next.doubleCorrupted = true;
    consumedMaterials.ArchitectsOrb = 1;
    const logs = (i: number) => outcomes.map(o => corruptionLabels[o][i]).join(' / ');
    return result(`Twice Corrupted (${logs(0)}).`, `双倍腐化（${logs(1)}）。`, `雙倍腐化（${logs(2)}）。`);
  }

  if (action.kind === 'reveal') {
    const pending = next.pendingDesecration!;
    const report = revealReport(next, ctx);
    const drawn = sampleDistinctRevealChoices(report, rng, 3).map((cand) =>
      instantiateRolledMod(cand.mod, cand.side, rng, { tierRank: cand.tierRank, isDesecrated: true }),
    );
    const echoActive = validation.consumedOmenIds.includes('OmenofAbyssalEchoes');
    next.pendingDesecration = {
      ...pending,
      revealedChoices: drawn,
      rerollsRemaining: echoActive ? 1 : 0,
    };
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `Well of Souls revealed ${drawn.length} Desecrated choices.`,
      logZh: `灵魂之井揭露了 ${drawn.length} 条候选亵渎词缀。`,
      logZhTw: `靈魂之井揭露了 ${drawn.length} 條候選褻瀆詞綴。`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'reroll_reveal') {
    const pending = next.pendingDesecration!;
    const report = revealReport(next, ctx);
    const drawn = sampleDistinctRevealChoices(report, rng, 3).map((cand) =>
      instantiateRolledMod(cand.mod, cand.side, rng, { tierRank: cand.tierRank, isDesecrated: true }),
    );
    next.pendingDesecration = {
      ...pending,
      revealedChoices: drawn,
      rerollsRemaining: Math.max(0, pending.rerollsRemaining - 1),
    };
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: 'Rerolled Desecrated choices via Omen of Abyssal Echoes.',
      logZh: '触发深渊回响之兆，重新抽取了三条亵渎候选词缀。',
      logZhTw: '觸發深淵迴響之兆，重新抽取了三條褻瀆候選詞綴。',
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'pick_reveal') {
    const chosen = next.pendingDesecration!.revealedChoices![action.choiceIndex]!;
    appendAffixToState(next, chosen);
    addedAffixes.push(chosen);
    delete next.pendingDesecration;
    // Putrefaction promises up to capacity. A chosen family or added tag may
    // invalidate later entries; skip those rather than presenting an empty reveal.
    while (next.pendingDesecrations?.length) {
      const pending = next.pendingDesecrations.shift()!;
      const report = computePoolProbabilities({ ...next, pendingDesecrations: undefined }, ctx, {
        pool: 'desecrated', allowedSides: [pending.side], minLevel: pending.minLevel, requiredDesecrationTag: pending.desecrationTag });
      if (report.totalWeight > 0) { next.pendingDesecration = pending; break; }
    }
    if (!next.pendingDesecrations?.length) delete next.pendingDesecrations;
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `Selected Desecrated modifier: ${chosen.enLines.join(' / ')}`,
      logZh: `选定亵渎词缀：${chosen.zhLines.join(' / ')}`,
      logZhTw: `選定褻瀆詞綴：${chosen.zhTwLines.join(' / ')}`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'catalyst') {
    const cat = ctx.meta.catalysts.find((c) => c.id === action.id)!;
    const maxCap = getCatalystMaxQuality(next);
    const step = Math.max(0, action.amount ?? 20);
    const prevQuality = next.catalystId === cat.id ? next.catalystQuality : 0;
    if (next.catalystId !== cat.id) {
      next.catalystId = cat.id;
      next.catalystTag = cat.qualityTag;
      next.catalystQuality = Math.min(maxCap, step);
    } else {
      next.catalystQuality = Math.min(maxCap, next.catalystQuality + step);
    }
    const addedQuality = Math.max(0, next.catalystQuality - prevQuality);
    const unitsUsed = Math.max(1, Math.ceil(addedQuality / 5));
    consumedMaterials[cat.id] = unitsUsed;
    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `Applied ${cat.en} ×${unitsUsed} -> ${next.catalystQuality}% (${cat.qualityTag}).`,
      logZh: `使用${cat.zh} ×${unitsUsed}，催化品质提升至 ${next.catalystQuality}%。`,
      logZhTw: `使用${cat.zhTw} ×${unitsUsed}，催化品質提升至 ${next.catalystQuality}%。`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'flux') {
    const flux = ctx.meta.fluxes.find((f) => f.id === action.id)!;
    consumedMaterials[flux.id] = 1;
    const targetGroupMap = {
      fire: 'FireResistance',
      cold: 'ColdResistance',
      lightning: 'LightningResistance',
      chaos: 'ChaosResistance',
    } as const;
    const targetGroup = targetGroupMap[flux.targetResist];
    const sourceGroups = new Set(['FireResistance', 'ColdResistance', 'LightningResistance']);
    sourceGroups.delete(targetGroup);

    const convertible = [...next.prefixes, ...next.suffixes]
      .filter((a) => !a.isFractured && !a.forgemark && sourceGroups.has(a.group))
      .map(affix => ({ affix, tiers: fluxTargetTiers(next, ctx, targetGroup, affix.uid) }))
      .filter(({ tiers }) => tiers.length);
    const { affix: oldAffix, tiers } = convertible[Math.floor(rng() * convertible.length)]!;
    removeAffixFromState(next, oldAffix.uid);
    removedAffixes.push(oldAffix);

    const baseEntry = ctx.bases[next.baseName];
    const baseTagList = baseEntry?.tags ?? baseEntry?.craftTags ?? [];
    const pool = resolvePrimaryModPool(next.itemClass, baseTagList);
    const baseTags = new Set<string>(baseTagList);
    baseTags.add('default');
    const tierMap = buildBaseTierRankMap(pool, baseTags, ctx);
    const targetTiers = tiers.sort((a, b) => (tierMap.get(a.id) ?? 99) - (tierMap.get(b.id) ?? 99));
    const desiredRank = oldAffix.tierRank ?? 1;
    const chosenMod =
      targetTiers.find((m) => (tierMap.get(m.id) ?? 1) >= desiredRank) ??
      targetTiers[targetTiers.length - 1] !;
    const newInst = instantiateRolledMod(chosenMod, 'S', rng, {
      tierRank: tierMap.get(chosenMod.id) ?? 1,
    });
    appendAffixToState(next, newInst);
    addedAffixes.push(newInst);

    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `${flux.en}: converted ${oldAffix.enLines[0]} -> ${newInst.enLines[0]}`,
      logZh: `${flux.zh}：将「${oldAffix.zhLines[0]}」转换为「${newInst.zhLines[0]}」`,
      logZhTw: `${flux.zhTw}：將「${oldAffix.zhTwLines[0]}」轉換為「${newInst.zhTwLines[0]}」`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'bone') {
    const bone = ctx.meta.bones.find((b) => b.id === action.id)!;
    consumedMaterials[bone.id] = 1;
    const omens = getMatchingOmens('desecrate', activeOmenIds, ctx);
    const forcedSide = omens.find((o) => o.addSide)?.addSide;
    const bossTag = omens.find((o) => o.desecrationTag)?.desecrationTag;
    if (state.itemClass === 'Jewel') {
      const count = (state.unstableDesecrationCount ?? 0) + 1;
      next.unstableDesecrationCount = count;
      const risk = Math.min(0.75, 0.25 * (count - 1));
      if (risk > 0 && rng() < risk) {
        next.destroyed = true;
        return { ok: true, nextState: next, validation, remainingOmenIds, addedAffixes, removedAffixes, consumedMaterials,
          logEn: 'Unstable Desecration destroyed the Jewel.', logZh: '不稳定亵渎摧毁了珠宝。', logZhTw: '不穩定褻瀆摧毀了珠寶。' };
      }
    }
    if (omens.some((o) => o.putrefyCorrupt)) {
      const mark = [...next.prefixes, ...next.suffixes].some((a) => a.isMarkOfAbyssalLord);
      for (const aff of [...next.prefixes, ...next.suffixes].filter((a) => !a.isFractured)) {
        removeAffixFromState(next, aff.uid);
        removedAffixes.push(aff);
      }
      const caps = getAffixCapacities(next);
      const pending = [];
      for (const side of ['P', 'S'] as const) {
        const count = (side === 'P' ? caps.maxPrefixes - next.prefixes.length : caps.maxSuffixes - next.suffixes.length);
        const report = computePoolProbabilities(next, ctx, { pool: 'desecrated', allowedSides: [side], minLevel: bone.minLevel, requiredDesecrationTag: bossTag });
        // Each pick consumes a distinct family; do not reserve more than can be revealed.
        const families = side === 'P' ? report.prefixGroups.length : report.suffixGroups.length;
        for (let i = 0; i < Math.min(count, families); i += 1) pending.push({ boneId: bone.id, side, minLevel: bone.minLevel,
          desecrationTag: bossTag, upgradedFromMark: mark, rerollsRemaining: 0 });
      }
      next.pendingDesecration = pending.shift();
      next.pendingDesecrations = pending.length ? pending : undefined;
      next.corrupted = true;
    } else {
      const plans = desecrationPlans(next, ctx, bone.minLevel, forcedSide, bossTag);
      const plan = plans.length === 1 ? plans[0]! : plans[Math.floor(rng() * plans.length)]!;
      if (plan.victim) {
        removeAffixFromState(next, plan.victim.uid);
        removedAffixes.push(plan.victim);
      }
      const side = plan.victim?.side ?? (plan.report.prefixWeight <= 0 ? 'S' : plan.report.suffixWeight <= 0 ? 'P'
        : rng() < plan.report.prefixProbability ? 'P' : 'S');
      next.pendingDesecration = { boneId: bone.id, side, minLevel: bone.minLevel, desecrationTag: bossTag,
        upgradedFromMark: plan.victim?.isMarkOfAbyssalLord || undefined, rerollsRemaining: 0 };
    }
    return { ok: true, nextState: next, validation, remainingOmenIds, addedAffixes, removedAffixes, consumedMaterials,
      logEn: `${bone.en}: prepared unrevealed Desecrated modifiers. Reveal at the Well of Souls.`,
      logZh: `${bone.zh}：已准备待揭露的亵渎词缀，请在灵魂之井揭露。`,
      logZhTw: `${bone.zhTw}：已準備待揭露的褻瀆詞綴，請在靈魂之井揭露。` };
  }

  if (action.kind === 'essence') {
    const essence = ctx.essenceById.get(action.id)!;
    consumedMaterials[essence.id] = 1;
    const base = ctx.bases[next.baseName];
    const tags = base?.tags ?? base?.craftTags ?? [];
    const tierMap = buildBaseTierRankMap(resolvePrimaryModPool(next.itemClass, tags), new Set(tags).add('default'), ctx);
    const isHighReplace = essence.tier === 'perfect' || essence.tier === 'corrupted';
    const resolveTierRank = (resolved: { mod: CompactItemModEntry; side: 'P' | 'S' }): number => {
      const naturalRank = tierMap.get(resolved.mod.id);
      if (naturalRank !== undefined) return naturalRank;
      const essenceRanks = buildEssenceTierRankMap(next, ctx);
      return essenceRanks.get(`${resolved.side}:${resolved.mod.g}:${resolved.mod.id}`) ?? 1;
    };
    if (!isHighReplace) {
      next.rarity = 'RARE';
      const resolved = resolveEssenceConcreteMod(essence, next, ctx, rng)!;
      const inst = instantiateRolledMod(resolved.mod, resolved.side, rng, {
        tierRank: resolveTierRank(resolved),
        isEssence: true,
      });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${essence.en}: upgraded to Rare & added ${inst.enLines.join(' / ')}`,
        logZh: `${essence.zh ?? essence.en}：升级为稀有并添加「${inst.zhLines.join(' / ')}」`,
        logZhTw: `${essence.zhTw ?? (essence.zh ? toTraditionalZh(essence.zh) : essence.en)}：升級為稀有並添加「${inst.zhTwLines.join(' / ')}」`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }

    const omens = getMatchingOmens('perfect_essence', activeOmenIds, ctx);
    const removeSide = omens.find((o) => o.removeSide)?.removeSide;
    const caps = getAffixCapacities(next);
    const candidates = getRemovableAffixes(next, { side: removeSide }).filter((cand) => {
      const resolved = resolveEssenceConcreteMod(essence, next, ctx, undefined, cand.uid);
      if (!resolved) return false;
      if (hasModExclusion(getExistingModExclusions(next, ctx, cand.uid), resolved.mod.g, resolved.mod.families)) return false;
      const pAfter = next.prefixes.filter((p) => p.uid !== cand.uid).length;
      const sAfter = next.suffixes.filter((s) => s.uid !== cand.uid).length;
      return resolved.side === 'P' ? pAfter < caps.maxPrefixes : sAfter < caps.maxSuffixes;
    });
    const victim = candidates[Math.floor(rng() * candidates.length)]!;
    removeAffixFromState(next, victim.uid);
    removedAffixes.push(victim);

    const resolved = resolveEssenceConcreteMod(essence, next, ctx, rng)!;
    const inst = instantiateRolledMod(resolved.mod, resolved.side, rng, {
      tierRank: resolveTierRank(resolved),
      isCrafted: true,
      isEssence: true,
      isFractured: essence.id === 'CurrencyCorruptedEssenceBreach',
    });
    appendAffixToState(next, inst);
    addedAffixes.push(inst);

    return {
      ok: true,
      nextState: next,
      validation,
      remainingOmenIds,
      logEn: `${essence.en}: removed ${victim.enLines[0]} -> added ${inst.enLines[0]}`,
      logZh: `${essence.zh ?? essence.en}：移除「${victim.zhLines[0]}」，添加「${inst.zhLines[0]}」`,
      logZhTw: `${essence.zhTw ?? (essence.zh ? toTraditionalZh(essence.zh) : essence.en)}：移除「${victim.zhTwLines[0]}」，添加「${inst.zhTwLines[0]}」`,
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  if (action.kind === 'mark' || action.kind === 'reforge_marks' || action.kind === 'alloy' || action.kind === 'verisium') {
    let logEn = '', logZh = '', logZhTw = '';
    if (action.kind === 'mark') {
      const def = ctx.meta.marks!.find((m) => m.id === action.id)!;
      const target = [...next.prefixes, ...next.suffixes].find((a) => a.uid === action.targetUid)!;
      target.forgemark = { markId: def.id, kind: def.kind, minLevel: def.minLevel, bloodforgedFaction: def.bloodforgedFaction };
      if (hasReplacementMark(target)) delete target.isDesecrated;
      consumedMaterials[def.id] = 1;
      logEn = `Applied ${def.en}; use the Reforging Bench to reveal.`;
      logZh = `已使用${def.zh}，请在重铸台揭露。`; logZhTw = `已使用${def.zhTw}，請在重鑄台揭露。`;
    } else if (action.kind === 'reforge_marks') {
      for (const old of [...next.prefixes, ...next.suffixes].filter((a) => a.forgemark)) {
        const mark = old.forgemark!;
        const memo = new Map<string, boolean>();
        const candidates = reforgeCandidates(next, old, ctx).filter((c) => canCompleteReforge(previewReforge(next, old, c.mod), ctx, memo));
        let weight = rng() * candidates.reduce((sum, c) => sum + c.effectiveWeight, 0);
        const picked = candidates.find((c) => { weight -= c.effectiveWeight; return weight <= 0; }) ?? candidates[candidates.length - 1]!;
        const mod = picked.mod;
        const tierMap = buildBaseTierRankMap(mod.p, getActiveItemTags(next, ctx, old.uid), ctx);
        removeAffixFromState(next, old.uid);
        const inst = instantiateRolledMod(mod, old.side, rng, { tierRank: picked.tierRank ?? tierMap.get(mod.id), isFractured: true });
        if (mark.kind === 'bloodmark') { inst.pool = 'bloodforged'; inst.isBloodforged = true; }
        appendAffixToState(next, inst); removedAffixes.push(old); addedAffixes.push(inst);
      }
      logEn = 'Reforging Bench revealed Fractured modifiers.';
      logZh = '重铸台揭露了分裂词缀。'; logZhTw = '重鑄台揭露了分裂詞綴。';
    } else if (action.kind === 'alloy') {
      const mod = ctx.modById.get(action.modId)!;
      const omens = getMatchingOmens('perfect_essence', activeOmenIds, ctx);
      const { side, victims } = alloyReplacements(next, mod, ctx, omens.find((o) => o.removeSide)?.removeSide);
      const victim = victims[Math.floor(rng() * victims.length)]!;
      removeAffixFromState(next, victim.uid); removedAffixes.push(victim);
      const inst = instantiateRolledMod(mod, side, rng, { isCrafted: true }); appendAffixToState(next, inst); addedAffixes.push(inst);
      consumedMaterials[action.modId] = 1;
      logEn = 'Alloy replaced a modifier.'; logZh = '合金替换了一个词缀。'; logZhTw = '合金替換了一個詞綴。';
    } else {
      const base = ctx.bases[action.targetBaseName]!;
      next.baseName = action.targetBaseName;
      if (base.baseTypeId) next.baseTypeId = base.baseTypeId;
      else delete next.baseTypeId;
      next.itemClass = base.itemClass ?? base.itemType ?? state.itemClass;
      const baseTags = new Set(base.tags ?? base.craftTags ?? []);
      next.subType = base.subType ?? (
        baseTags.has('str_dex_int_armour') ? 'Armour/Evasion/Energy Shield'
        : baseTags.has('str_int_shield') || baseTags.has('str_int_armour') ? 'Armour/Energy Shield'
        : baseTags.has('str_dex_shield') || baseTags.has('str_dex_armour') ? 'Armour/Evasion'
        : baseTags.has('dex_int_armour') ? 'Evasion/Energy Shield'
        : baseTags.has('dex_shield') || baseTags.has('dex_armour') ? 'Evasion'
        : baseTags.has('str_shield') || baseTags.has('str_armour') ? 'Armour'
        : baseTags.has('int_armour') ? 'Energy Shield'
        : undefined
      );
      next.implicits = parseBaseImplicitLines(base.implicit);
      const bonuses = parseImplicitAffixBonuses(next.implicits);
      next.prefixLimitBonus = bonuses.prefixBonus; next.suffixLimitBonus = bonuses.suffixBonus;
      const newSocketLimit = standardSocketMax(next.baseName, next.itemClass, base, next.implicits);
      next.socketLimit = next.baseSocketMax = newSocketLimit;
      next.jewelSocketLimit = base.jewelSocketLimit ?? 0;
      next.jewelSocketCount = base.jewelSocketLimit ?? 0;
      next.socketCount = Math.min(next.socketCount, newSocketLimit + (next.corruptedBonusSockets ?? 0));
      Object.assign(next, normalizeCraftSockets(next));
      consumedMaterials.Verisium = 1;
      logEn = `Verisium transformed the base to ${next.baseName}.`;
      logZh = '维里西姆转换了物品底材。'; logZhTw = '維里西姆轉換了物品基底。';
    }
    return { ok: true, nextState: next, validation, remainingOmenIds, logEn, logZh, logZhTw, addedAffixes, removedAffixes, consumedMaterials };
  }

  if (action.kind !== 'currency') {
    return {
      ok: false,
      nextState: state,
      validation: failValidation('unsupported_action', 'Unsupported crafting action.', '暂不支持该工艺操作。', '暫不支援該工藝操作。'),
      remainingOmenIds: [...activeOmenIds],
      logEn: 'Unsupported crafting action.',
      logZh: '暂不支持该工艺操作。',
      logZhTw: '暫不支援該工藝操作。',
      addedAffixes,
      removedAffixes,
      consumedMaterials,
    };
  }

  // Standard & Tiered Currencies
  const cur = ctx.meta.currencies.find((c) => c.id === action.id)!;
  consumedMaterials[cur.id] = 1;

  switch (cur.operation) {
    case 'chance': {
      if (rng() >= 0.25) {
        next.destroyed = true;
        return result('Orb of Chance destroyed the item (simulated 25% success rate).',
          '机会石摧毁了物品（模拟成功率 25%）。', '機會石摧毀了物品（模擬成功率 25%）。');
      }
      const choices = chanceUniques(state, ctx);
      const unique = createUniqueCraftingItem(choices[Math.floor(rng() * choices.length)]!, ctx,
        { itemLevel: state.itemLevel, slotType: state.slotType });
      unique.uniqueExplicits = unique.uniqueExplicits?.map(line => rerollUnique(line, rng));
      unique.uniqueImplicits = unique.uniqueImplicits?.map(line => rerollUnique(line, rng));
      return { ...result('Upgraded to a Unique item (simulated 25% success rate).',
        '升级为传奇物品（模拟成功率 25%）。', '升級為傳奇物品（模擬成功率 25%）。'),
        nextState: { ...unique, id: state.id, quality: state.quality, socketCount: state.socketCount,
          runes: next.runes, lockedRunes: state.lockedRunes?.slice() } };
    }
    case 'transmute': {
      next.rarity = 'MAGIC';
      const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'augment': {
      const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'regal': {
      const omens = getMatchingOmens('regal', activeOmenIds, ctx);
      const homog = omens.some((o) => o.homogenising);
      const existingTags = homog ? getExistingModCategoryTags(next) : undefined;
      next.rarity = 'RARE';
      const report = computePoolProbabilities(next, ctx, {
        minLevel: cur.minLevel,
        allowedSides: omens.find((o) => o.addSide)?.addSide ? [omens.find((o) => o.addSide)!.addSide!] : undefined,
        ...(existingTags ? { homogenisingTags: existingTags } : {}),
      });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'exalt': {
      const omens = getMatchingOmens('exalt', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.addSide);
      const countOmen = omens.find((o) => (o.addCount ?? 1) > 1);
      const catOmen = omens.find((o) => o.catalystWeightPerPct);
      const homog = omens.some((o) => o.homogenising);
      const catDef = next.catalystId ? ctx.meta.catalysts.find((c) => c.id === next.catalystId) : undefined;
      const catMult =
        catOmen && catDef && next.catalystQuality > 0
          ? 1 + next.catalystQuality * (catOmen.catalystWeightPerPct ?? 0.1)
          : 1;

      const slams = countOmen?.addCount ?? 1;
      for (let i = 0; i < slams; i += 1) {
        const homogTags = homog ? getExistingModCategoryTags(next) : undefined;
        const report = computePoolProbabilities(next, ctx, {
          allowedSides: sideOmen ? [sideOmen.addSide!] : ['P', 'S'],
          minLevel: cur.minLevel,
          ...(catMult > 1 && catDef ? { catalystMatchTags: catDef.matchTags, catalystMultiplier: catMult } : {}),
          ...(homogTags ? { homogenisingTags: homogTags } : {}),
        });
        const picked = sampleFromPoolReport(report, rng);
        if (!picked) break;
        const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
        appendAffixToState(next, inst);
        addedAffixes.push(inst);
      }
      if (catOmen) {
        next.catalystQuality = 0;
        delete next.catalystId;
        delete next.catalystTag;
      }
      break;
    }
    case 'chaos': {
      const omens = getMatchingOmens('chaos', activeOmenIds, ctx);
      const sideOmen = omens.find((o) => o.removeSide);
      const whittling = omens.some((o) => o.removeLowestLevel);
      const removable = getRemovableAffixes(next, {
        side: sideOmen?.removeSide,
        lowestLevelOnly: whittling,
      }).filter((cand) => {
        const rep = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel, excludeUid: cand.uid });
        return rep.totalWeight > 0;
      });
      const victim = removable[Math.floor(rng() * removable.length)]!;
      removeAffixFromState(next, victim.uid);
      removedAffixes.push(victim);

      const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel });
      const picked = sampleFromPoolReport(report, rng)!;
      const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
      appendAffixToState(next, inst);
      addedAffixes.push(inst);
      break;
    }
    case 'alchemy': {
      removedAffixes.push(...next.prefixes, ...next.suffixes);
      next.prefixes = []; next.suffixes = []; next.rarity = 'RARE';
      const omens = getMatchingOmens('alchemy', activeOmenIds, ctx);
      const maxSide = omens.find((o) => o.alchemyMaxSide)?.alchemyMaxSide;
      for (let i = 0; i < 4; i += 1) {
        const allowedSides = maxSide ? [i < 3 ? maxSide : maxSide === 'P' ? 'S' : 'P'] as Array<'P' | 'S'> : undefined;
        const report = computePoolProbabilities(next, ctx, { minLevel: cur.minLevel, allowedSides });
        const picked = sampleFromPoolReport(report, rng);
        if (!picked) break;
        const inst = instantiateRolledMod(picked.mod, picked.side, rng, { tierRank: picked.tierRank });
        appendAffixToState(next, inst); addedAffixes.push(inst);
      }
      break;
    }
    case 'annul': {
      const omens = getMatchingOmens('annul', activeOmenIds, ctx);
      const count = Math.max(1, ...omens.map((o) => o.removeCount ?? 1));
      for (let i = 0; i < count; i += 1) {
        const removable = getRemovableAffixes(next, { side: omens.find((o) => o.removeSide)?.removeSide,
          desecratedOnly: omens.some((o) => o.desecratedOnly), lowestLevelOnly: omens.some((o) => o.removeLowestLevel) });
        if (!removable.length) break;
        const victim = removable[Math.floor(rng() * removable.length)]!;
        removeAffixFromState(next, victim.uid); removedAffixes.push(victim);
      }
      break;
    }
    case 'divine': {
      const omens = getMatchingOmens('divine', activeOmenIds, ctx);
      const blessed = omens.some((o) => o.rerollImplicitsOnly);
      const sanctify = omens.some((o) => o.sanctify);
      if (sanctify) {
        sanctifyItem(next, rng, ctx);
      } else if (next.rarity === 'UNIQUE') {
        if (blessed) {
          next.uniqueImplicits = next.uniqueImplicits?.map(m => rerollUnique(m, rng));
          next.implicits = next.uniqueImplicits?.map(m => m.line) ?? [];
        } else next.uniqueExplicits = next.uniqueExplicits?.map(m => rerollUnique(m, rng));
      } else if (blessed) {
        const baseTemplates = parseBaseImplicitLines(ctx.bases[next.baseName]?.implicit, null);
        next.implicits = rerollImplicitValues(next.implicits, baseTemplates, rng);
        if (next.corruptedImplicits) {
          const corruptedTemplates = ctx.mods.filter((m) => modBelongsToPool(m, 'corrupted') && m.lv <= next.itemLevel).flatMap((m) => m.s);
          next.corruptedImplicits = rerollImplicitValues(next.corruptedImplicits, corruptedTemplates, rng);
        }
      } else {
        next.prefixes = next.prefixes.map((p) => rerollAffixValues(p, ctx.modById.get(p.modId), rng));
        next.suffixes = next.suffixes.map((s) => rerollAffixValues(s, ctx.modById.get(s.modId), rng));
      }
      return { ok: true, nextState: next, validation, remainingOmenIds, addedAffixes, removedAffixes, consumedMaterials,
        logEn: sanctify ? 'Sanctified all explicit modifiers.' : blessed ? 'Rerolled implicit values.' : 'Rerolled explicit values.',
        logZh: sanctify ? '已圣化所有外延词缀。' : blessed ? '已重掷基底词缀数值。' : '已重掷外延词缀数值。',
        logZhTw: sanctify ? '已聖化所有外延詞綴。' : blessed ? '已重擲基底詞綴數值。' : '已重擲外延詞綴數值。' };
    }
    case 'vaal': {
      const omens = getMatchingOmens('vaal', activeOmenIds, ctx);
      const outcome = corruptOnce(next, ctx, rng, omens.some(o => o.removeDoNothing), addedAffixes, removedAffixes);
      const [en, zh, tw] = corruptionLabels[outcome];
      return result(`Vaal Orb corrupted the item (${en}).`, `瓦尔宝珠已腐化物品（${zh}）。`, `瓦爾寶珠已腐化物品（${tw}）。`);
    }
    case 'fracture': {
      const all = [...next.prefixes, ...next.suffixes].filter((a) => !a.isFractured && !a.isDesecrated && !a.forgemark);
      const pick = all[Math.floor(rng() * all.length)]!;
      pick.isFractured = true;
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en}: fractured "${pick.enLines[0]}"!`,
        logZh: `${cur.zh}：成功分裂锁定「${pick.zhLines[0]}」！`,
        logZhTw: `${cur.zhTw}：成功分裂鎖定「${pick.zhTwLines[0]}」！`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
    case 'socket': {
      next.socketCount = Math.min(artificerLimit(next), next.socketCount + 1);
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en}: sockets increased to ${next.socketCount}/${next.socketLimit}.`,
        logZh: `${cur.zh}：镶嵌孔提升至 ${next.socketCount}/${next.socketLimit}。`,
        logZhTw: `${cur.zhTw}：鑲嵌孔提升至 ${next.socketCount}/${next.socketLimit}。`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
    case 'quality': {
      const prevQuality = next.quality;
      next.quality = baseQualityCap(next);
      const unitsUsed = Math.max(1, next.quality - prevQuality);
      consumedMaterials[cur.id] = unitsUsed;
      return {
        ok: true,
        nextState: next,
        validation,
        remainingOmenIds,
        logEn: `${cur.en} ×${unitsUsed}: base Quality raised from ${prevQuality}% to ${next.quality}%.`,
        logZh: `${cur.zh} ×${unitsUsed}：基础品质从 ${prevQuality}% 提升至 ${next.quality}%。`,
        logZhTw: `${cur.zhTw} ×${unitsUsed}：基礎品質從 ${prevQuality}% 提升至 ${next.quality}%。`,
        addedAffixes,
        removedAffixes,
        consumedMaterials,
      };
    }
  }

  const addTextEn = addedAffixes.map((a) => a.enLines[0]).join('; ');
  const addTextZh = addedAffixes.map((a) => a.zhLines[0]).join('；');
  const addTextTw = addedAffixes.map((a) => a.zhTwLines[0]).join('；');
  const remTextEn = removedAffixes.map((a) => a.enLines[0]).join('; ');
  const remTextZh = removedAffixes.map((a) => a.zhLines[0]).join('；');
  const remTextTw = removedAffixes.map((a) => a.zhTwLines[0]).join('；');

  const logEn =
    removedAffixes.length > 0 && addedAffixes.length > 0
      ? `${cur.en}: removed "${remTextEn}" -> added "${addTextEn}"`
      : addedAffixes.length > 0
        ? `${cur.en}: added "${addTextEn}"`
        : `${cur.en}: removed "${remTextEn}"`;
  const logZh =
    removedAffixes.length > 0 && addedAffixes.length > 0
      ? `${cur.zh}：移除「${remTextZh}」→ 添加「${addTextZh}」`
      : addedAffixes.length > 0
        ? `${cur.zh}：添加「${addTextZh}」`
        : `${cur.zh}：移除「${remTextZh}」`;
  const logZhTw =
    removedAffixes.length > 0 && addedAffixes.length > 0
      ? `${cur.zhTw}：移除「${remTextTw}」→ 添加「${addTextTw}」`
      : addedAffixes.length > 0
        ? `${cur.zhTw}：添加「${addTextTw}」`
        : `${cur.zhTw}：移除「${remTextTw}」`;

  return {
    ok: true,
    nextState: next,
    validation,
    remainingOmenIds,
    logEn,
    logZh,
    logZhTw,
    addedAffixes,
    removedAffixes,
    consumedMaterials,
  };
}
