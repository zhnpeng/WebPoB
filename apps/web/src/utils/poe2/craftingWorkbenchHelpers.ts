import type { Locale } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import type { CompactItemModEntry, CraftCurrencyDef, CraftOmenDef } from '@webpob/data';
import {
  buildPoolReport, computePoolProbabilities, eligibleItemMarks, getAffixCapacities, getExistingModGroups,
  instantiateRolledMod, resolveAllEssenceConcreteMods, stripPoe2Markup, validateCraftAction,
  type CraftedAffixInstance, type CraftDataContext, type CraftingItemState, type MotherAffixGroup,
  type PoolProbabilityReport,
} from '@webpob/craft';
import { toSimplifiedZh, uiText } from '@webpob/i18n';
import { essencePoolPreview } from './craftingGuide';
import { resolveCraftPoolPreview, type CraftPoolPreviewOptions } from './desecrationUiHelpers';

export function groupCraftCurrencies(currencies: readonly CraftCurrencyDef[], locale: Locale) {
  const groups = [
    { id: 'upgrade', label: uiText(locale, '基础升阶', 'Base & Upgrade', '基礎升階'), items: [] as CraftCurrencyDef[] },
    { id: 'sculpt', label: uiText(locale, '雕琢重洗', 'Sculpt & Reroll', '雕琢重洗'), items: [] as CraftCurrencyDef[] },
    { id: 'finish', label: uiText(locale, '品质打孔与腐化', 'Quality, Sockets & Corrupt', '品質打洞與汙染'), items: [] as CraftCurrencyDef[] },
  ] as const;
  for (const currency of currencies) {
    const group = ['transmute', 'augment', 'regal', 'alchemy'].includes(currency.operation) ? groups[0]
      : ['exalt', 'chaos', 'annul', 'divine', 'fracture', 'chance'].includes(currency.operation) ? groups[1] : groups[2];
    group.items.push(currency);
  }
  return groups;
}

export function groupCraftOmens(omens: readonly CraftOmenDef[], locale: Locale) {
  const groups = [
    { id: 'exalt', label: uiText(locale, '崇高定向', 'Exalt', '崇高定向'), items: [] as CraftOmenDef[] },
    { id: 'chaos_annul', label: uiText(locale, '混沌 / 剥离', 'Chaos & Annul', '混沌 / 剝離'), items: [] as CraftOmenDef[] },
    { id: 'desecrate', label: uiText(locale, '深渊渎灵', 'Abyss Desecration', '深淵褻瀆'), items: [] as CraftOmenDef[] },
    { id: 'other', label: uiText(locale, '精髓 / 重组 / 腐化', 'Essence & Endgame', '精髓 / 重組 / 汙染'), items: [] as CraftOmenDef[] },
  ] as const;
  for (const omen of omens) {
    const group = ['exalt', 'regal', 'alchemy'].includes(omen.operation) ? groups[0]
      : ['chaos', 'annul'].includes(omen.operation) ? groups[1]
      : ['desecrate', 'reveal'].includes(omen.operation) ? groups[2] : groups[3];
    group.items.push(omen);
  }
  return groups;
}

const omenTags: Record<string, [string, string, string]> = {
  OmenofSinistralExaltation: ['左旋·前', 'Ex P', '左旋·前'],
  OmenofDextralExaltation: ['右旋·后', 'Ex S', '右旋·後'],
  OmenofGreaterExaltation: ['双崇高', '2× Ex', '雙崇高'],
  OmenofCatalysingExaltation: ['催化', 'Catal', '催化'],
  OmenofWhittling: ['消减', 'Trim', '削切'],
  OmenofSinistralErasure: ['左旋洗前', 'Cha P', '左旋洗前'],
  OmenofDextralErasure: ['右旋洗后', 'Cha S', '右旋洗後'],
  OmenofSinistralAnnulment: ['左旋拆前', 'Cut P', '左旋拆前'],
  OmenofDextralAnnulment: ['右旋拆后', 'Cut S', '右旋拆後'],
  OmenofLight: ['光明', 'Light', '光明'],
  OmenofSinistralCrystallisation: ['左旋结晶', 'Ess P', '左旋結晶'],
  OmenofDextralCrystallisation: ['右旋结晶', 'Ess S', '右旋結晶'],
  OmenofSinistralNecromancy: ['左旋深渊', 'Aby P', '左旋深淵'],
  OmenofDextralNecromancy: ['右旋深渊', 'Aby S', '右旋深淵'],
  OmenofAbyssalEchoes: ['重抽', 'Echo', '重抽'],
  OmenoftheLiege: ['阿姆那姆', 'Liege', '阿姆那姆'],
  OmenoftheSovereign: ['乌拉曼', 'Ulam.', '烏拉曼'],
  OmenoftheBlackblooded: ['古加尔', 'Kur.', '古加爾'],
  OmenofHomogenisingExaltation: ['同类崇高', 'Ex ≈', '同類崇高'],
  OmenofHomogenisingCoronation: ['同类富豪', 'Reg ≈', '同類富豪'],
  OmenofSinistralAlchemy: ['左旋点金', 'Alc P', '左旋點金'],
  OmenofDextralAlchemy: ['右旋点金', 'Alc S', '右旋點金'],
  OmenofSinistralCoronation: ['左旋富豪', 'Reg P', '左旋富豪'],
  OmenofDextralCoronation: ['右旋富豪', 'Reg S', '右旋富豪'],
  OmenofGreaterAnnulment: ['双剥离', '2×Cut', '雙剝離'],
  OmenoftheBlessed: ['祝福', 'Bless', '祝福'],
  OmenofSanctification: ['圣化', 'Holy', '聖化'],
  OmenofPutrefaction: ['腐败', 'Rot', '腐敗'],
  OmenofCorruption: ['必变腐化', 'Vaal!', '必變汙染'],
  OmenofRecombination: ['幸运重组', 'Lucky', '幸運重組'],
};

export function getCompactOmenTag(omen: CraftOmenDef, locale: Locale): string {
  const tag = omenTags[omen.id];
  return tag ? uiText(locale, ...tag)
    : stripPoe2Markup(uiText(locale, omen.zh, omen.en, omen.zhTw)).replace(/^Omen of (the )?/i, '').slice(0, 5);
}

export function isOmenRelevantToItem(omen: CraftOmenDef, item: CraftingItemState, ctx: CraftDataContext): boolean {
  if (omen.operation === 'recombine') {
    return !(item.destroyed || item.corrupted || item.sanctified || item.rarity === 'UNIQUE'
      || Boolean(item.pendingDesecration) || Boolean(item.pendingDesecrations?.length));
  }
  if (item.destroyed || item.sanctified) return false;
  if (omen.operation === 'reveal') return Boolean(item.pendingDesecration && !item.pendingDesecration.revealedChoices);
  if (omen.operation === 'desecrate') {
    return ctx.meta.bones.some(b => validateCraftAction(item, { kind: 'bone', id: b.id }, [omen.id], ctx).valid);
  }
  if (omen.operation === 'perfect_essence') {
    return item.rarity === 'RARE' && ctx.essences.some(e => (e.tier === 'perfect' || e.tier === 'corrupted')
      && validateCraftAction(item, { kind: 'essence', id: e.id }, [omen.id], ctx).valid);
  }
  return ctx.meta.currencies.some(c => c.operation === omen.operation
    && validateCraftAction(item, { kind: 'currency', id: c.id }, [omen.id], ctx).valid);
}

const POE1_ONLY_ITEM_LINE_RE = /^\s*(?:(?:Shaper|Elder|Crusader|Hunter|Redeemer|Warlord|Searing Exarch|Eater of Worlds|Synthesised)\s+Item|Split|Foulborn Unique|Foil Unique(?:\s*\([^)]*\))?|(?:Sockets|插槽)\s*[:：]\s*[RGBWA](?:[\s-]+[RGBWA])*|(?:Cluster Jewel (?:Skill|Node Count)|Memory Strands)\s*[:：].*|(?:塑界者|塑界|裂界者|尊师|尊師|圣战者|聖戰者|圣战|聖戰|圣战军王|聖戰軍王|狩猎者|狩獵者|狩猎|狩獵|救赎者|救贖者|救赎|救贖|督军|督軍|总督军|總督軍|炙阳|炙陽|炽阳|熾陽|焚界者|焚界|炙灼主教|灭界|滅界|吞噬天地|灭世|滅世|吞噬者|追忆|追憶|忆境|憶境)物品|(?:塑界|裂界)之物|已分化|已分裂)\s*$/im;
const POE1_ONLY_CLASS_RE = /^\s*(?:Item Class|物品(?:类别|類別|种类|種類|类型|類型))\s*[:：]\s*.*(?:Cluster Jewel|星团珠宝|星團珠寶)/im;
const POE1_ONLY_MOD_TAG_RE = /\{(?:exarch|eater|synthesised)\}/i;

export function hasPoe1OnlyItemMarkers(text: string): boolean {
  const normalized = toSimplifiedZh(text);
  return POE1_ONLY_ITEM_LINE_RE.test(text)
    || POE1_ONLY_ITEM_LINE_RE.test(normalized)
    || POE1_ONLY_CLASS_RE.test(text)
    || POE1_ONLY_CLASS_RE.test(normalized)
    || POE1_ONLY_MOD_TAG_RE.test(text);
}

function hasItemClipboardHeader(text: string): boolean {
  return /^\s*(?:Item Class|Rarity|(?:物品)?稀有度|物品(?:类别|類別|种类|種類|类型|類型))\s*[:：]/i.test(text);
}

export function isLikelyPoe2ItemClipboardText(text: string): boolean {
  return hasItemClipboardHeader(text) && !hasPoe1OnlyItemMarkers(text);
}

export function parseCraftItemPaste(text: string, locale: Locale) {
  if (hasPoe1OnlyItemMarkers(text)) {
    return { item: null, error: uiText(locale,
      '这是 PoE 1 装备。请粘贴 PoE 2 装备文本。',
      'This is a PoE 1 item. Please paste a PoE 2 item.',
      '這是 PoE 1 裝備。請貼上 PoE 2 裝備文字。') };
  }
  const item = parseItemText(text.replace(/^物品稀有度(?=\s*[:：])/gm, '稀有度'), undefined, 'poe2', { preserveCraftTags: true });
  if (!item) {
    return { item: null, error: uiText(locale,
      '无法解析粘贴的装备文本，请在游戏或市集复制完整物品信息。',
      'Could not parse pasted item text. Please paste full PoE 2 item text.',
      '無法解析貼上的裝備文字，請在遊戲或市集複製完整物品資訊。') };
  }
  return { item, error: null };
}

// An unrelated clipboard event leaves the existing preview alone. A rejected item replaces it.
export function readQuickCraftPaste(text: string, locale: Locale, ctx: CraftDataContext) {
  if (!hasItemClipboardHeader(text)) return null;
  const result = parseCraftItemPaste(text, locale);
  if (result.item && !Object.hasOwn(ctx.bases, result.item.baseName)) return null;
  return result;
}

export function affixRollRanges(mod: CompactItemModEntry) {
  return mod.s.flatMap(line => Array.from(line.matchAll(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g), match => {
    const a = Number(match[1]);
    const b = Number(match[2]);
    const digits = Math.max(...match.slice(1).map(token => token.split('.')[1]?.length ?? 0));
    return { min: Math.min(a, b), max: Math.max(a, b), step: 1 / 10 ** digits };
  }));
}

const allGroups = (report: PoolProbabilityReport) => [...report.prefixGroups, ...report.suffixGroups];

export function listAffixTierOptions(affix: CraftedAffixInstance, item: CraftingItemState, ctx: CraftDataContext) {
  // Rank before filtering so a legacy or over-level tier retains its true rank.
  const unrestricted = { ...item, itemLevel: Number.MAX_SAFE_INTEGER };
  const report = affix.pool === 'essence'
    ? essencePoolPreview(unrestricted, ctx, affix.side, 0).report
    : computePoolProbabilities(unrestricted, ctx, {
      pool: affix.pool, allowedSides: [affix.side], excludeUid: affix.uid,
      ignoreSlotCapacity: true, desecratedExclusiveOnly: true,
    });
  const tiers = allGroups(report).find(g => g.side === affix.side && g.group === affix.group)?.tiers ?? [];
  const options = tiers.filter(t => t.mod.p === affix.pool || t.mod.pools?.includes(affix.pool))
    .filter(t => t.mod.lv <= item.itemLevel || t.mod.id === affix.modId)
    .map(({ mod, tierRank }) => ({ mod, tierRank }));
  const current = ctx.modById.get(affix.modId);
  if (current && !options.some(t => t.mod.id === current.id)) {
    options.push({ mod: current, tierRank: affix.tierRank ?? 1 });
  }
  return options.sort((a, b) => a.tierRank - b.tierRank);
}

function replaceAffix(item: CraftingItemState, uid: string, edit: (affix: CraftedAffixInstance) => CraftedAffixInstance) {
  const key = item.prefixes.some(a => a.uid === uid) ? 'prefixes' : 'suffixes';
  const affix = item[key].find(a => a.uid === uid);
  if (!affix) return item;
  const updated = edit(affix);
  return updated === affix ? item : { ...item, [key]: item[key].map(a => a === affix ? updated : a) };
}

export function switchAffixTier(item: CraftingItemState, uid: string, targetMod: CompactItemModEntry,
  targetTierRank: number, ctx: CraftDataContext): CraftingItemState {
  return replaceAffix(item, uid, affix => {
    if (affix.modId === targetMod.id || !ctx.modById.has(targetMod.id) || targetMod.g !== affix.group ||
        targetMod.t !== affix.side || targetMod.lv > item.itemLevel ||
        (targetMod.p !== affix.pool && !targetMod.pools?.includes(affix.pool))) return affix;
    const next = instantiateRolledMod(targetMod, affix.side, () => 0.5, { tierRank: targetTierRank });
    return { ...next, uid, pool: affix.pool, isFractured: affix.isFractured, isDesecrated: affix.isDesecrated,
      isCrafted: affix.isCrafted, isEssence: affix.isEssence, forgemark: affix.forgemark };
  });
}

export function updateAffixRollValues(item: CraftingItemState, uid: string, values: number[], ctx: CraftDataContext): CraftingItemState {
  return replaceAffix(item, uid, affix => {
    // Attribute and defence Essences share catalogue IDs across distinct
    // concrete mod families. Keep the selected family's translated template.
    const raw = ctx.modById.get(affix.modId);
    const mod = raw && raw.g !== affix.group
      ? listAffixTierOptions(affix, item, ctx).find(t => t.mod.id === affix.modId && t.mod.g === affix.group)?.mod
      : raw;
    if (!mod) return affix;
    const explicitRolls = affixRollRanges(mod).map(({ min, max, step }, i) => {
      const value = Number.isFinite(values[i]) ? values[i]! : affix.rolls[i] ?? min;
      const scale = 1 / step;
      return Math.max(min, Math.min(max, Math.round(value * scale) / scale));
    });
    if (explicitRolls.every((value, i) => value === affix.rolls[i])) return affix;
    const { rolls, enLines, zhLines, zhTwLines } = instantiateRolledMod(mod, affix.side, () => 0.5, { explicitRolls });
    return { ...affix, rolls, enLines, zhLines, zhTwLines };
  });
}

export type WorkbenchPoolMode = 'normal' | 'desecrated' | 'bloodforged' | 'alloy' | 'essence';
type Side = 'ALL' | 'P' | 'S';
export type UnavailableModGroup = MotherAffixGroup & {
  reason: 'occupied' | 'side_full' | 'ilvl_too_low' | 'min_level_cutoff' | 'crafted_limit' | 'desecrate_blocked' | 'omen_blocked' | 'bloodmark_blocked' | 'alloy_blocked';
  requiredIlvl?: number;
  cutoff?: number;
};

export function unavailableModReason(entry: UnavailableModGroup, locale: Locale) {
  switch (entry.reason) {
    case 'occupied': return uiText(locale, '已被当前词缀族占用', 'Mod family occupied', '已被目前詞綴族佔用');
    case 'side_full': return entry.side === 'P' ? uiText(locale, '前缀已满', 'Prefix slots full', '前綴已滿')
      : uiText(locale, '后缀已满', 'Suffix slots full', '後綴已滿');
    case 'ilvl_too_low': return uiText(locale, '物等不足，需', 'Requires', '物等不足，需') + ' iLvl ' + entry.requiredIlvl;
    case 'min_level_cutoff': return uiText(locale, '被最低词缀等级截断', 'Below min Lv cutoff', '低於最低詞綴等級') + ' (Lv < ' + entry.cutoff + ')';
    case 'crafted_limit': return uiText(locale, '已达精髓/工艺词缀上限', 'Crafted mod limit reached', '已達精髓/工藝詞綴上限');
    case 'desecrate_blocked': return uiText(locale, '受当前深渊首领预兆或渎灵状态限制', 'Excluded by active Omen or Desecration state', '受目前深淵首領預兆或褻瀆狀態限制');
    case 'omen_blocked': return uiText(locale, '受当前预兆限制', 'Excluded by active Omen', '受目前預兆限制');
    case 'bloodmark_blocked': return uiText(locale, '需要未破溃装备且含可标记后缀以使用鲜血印记', 'Requires an unfractured item with a markable suffix for Bloodmarks', '需要未分裂裝備且含可標記後綴以使用鮮血印記');
    case 'alloy_blocked': return uiText(locale, '需要稀有装备且含可替换词缀以使用维里西姆合金', 'Requires a Rare item with a removable modifier for Verisium Alloys', '需要稀有裝備且含可替換詞綴以使用維里西姆合金');
  }
}

// Compare the actual preview with the same base at unrestricted level. Keep the
// engine's best-tier exception to the currency cutoff and its pending reveal rules.
export function workbenchPoolPreview(item: CraftingItemState, ctx: CraftDataContext, mode: WorkbenchPoolMode,
  side: Side, minLevel: number, activeOmenIds: readonly string[], options?: CraftPoolPreviewOptions, diagnose = false) {
  const preview = mode === 'essence'
    ? { ...essencePoolPreview(item, ctx, side, minLevel), previewState: { ...item, rarity: 'RARE' as const } }
    : resolveCraftPoolPreview(item, activeOmenIds, ctx, mode, side, minLevel, options);
  const blocked: UnavailableModGroup[] = [];
  if (!diagnose) return { ...preview, blocked };

  const { query, report, previewState: state } = preview;
  const unrestricted = { ...state, itemLevel: Number.MAX_SAFE_INTEGER };
  const catalogue = mode === 'essence' ? essencePoolPreview(unrestricted, ctx, side, 0).report
    : computePoolProbabilities(unrestricted, ctx, {
      pool: query.pool, ignoreSlotCapacity: true,
      allowedSides: side === 'ALL' || (mode === 'desecrated' && item.pendingDesecration) ? ['P', 'S'] : [side],
    });
  const caps = getAffixCapacities(state);
  const pending = [state.pendingDesecration, ...state.pendingDesecrations ?? []];
  const full = {
    P: state.prefixes.length + pending.filter(p => p?.side === 'P').length >= caps.maxPrefixes,
    S: state.suffixes.length + pending.filter(p => p?.side === 'S').length >= caps.maxSuffixes,
  };
  const occupied = getExistingModGroups(state);
  const affixes = [...state.prefixes, ...state.suffixes];
  const craftedFull = (mode === 'essence' || mode === 'alloy') && affixes.filter(a => a.isCrafted).length >= caps.maxCrafted;
  const desecrated = mode === 'desecrated' && !item.pendingDesecration && item.itemClass !== 'Jewel'
    && affixes.some(a => a.isDesecrated) && !activeOmenIds.includes('OmenofPutrefaction');
  const allBloodmarks = mode === 'bloodforged'
    ? eligibleItemMarks(unrestricted, ctx).filter(m => m.kind === 'bloodmark')
    : [];
  const bloodmarks = mode === 'bloodforged'
    ? eligibleItemMarks(item, ctx).filter(m => m.kind === 'bloodmark')
    : [];
  const validBloodfactions = new Set<string>();
  let anyBloodmarkValid = false;
  if (mode === 'bloodforged') {
    for (const mark of bloodmarks) {
      for (const aff of item.suffixes) {
        if (validateCraftAction(item, { kind: 'mark', id: mark.id, targetUid: aff.uid }, [], ctx).valid) {
          anyBloodmarkValid = true;
          if (mark.bloodforgedFaction) validBloodfactions.add(`conquerors_${mark.bloodforgedFaction}_mod`);
          else validBloodfactions.add('*');
          break;
        }
      }
    }
  }
  const validEssenceGroups = new Set<string>();
  if (mode === 'essence') {
    const blankPreview = { ...item, rarity: 'RARE' as const, prefixes: [], suffixes: [] };
    for (const ess of ctx.essences) {
      if (!validateCraftAction(item, { kind: 'essence', id: ess.id }, activeOmenIds, ctx).valid) continue;
      for (const outcome of resolveAllEssenceConcreteMods(ess, blankPreview, ctx)) {
        validEssenceGroups.add(`${outcome.side}:${outcome.mod.g}`);
      }
    }
  }
  const key = (g: MotherAffixGroup) => g.side + ':' + g.group;
  const eligible = new Set(allGroups(report).map(key));
  for (const group of allGroups(catalogue)) {
    const levels = group.tiers.map(t => t.mod.lv);
    let requiredIlvl = Math.min(...levels);
    const cutoff = query.minLevel ?? 0;
    // The Essence catalogue also lists Alloys, which always require a legal replacement.
    const isAlloy = mode === 'alloy' || (mode === 'essence' && group.tiers.some(t => t.mod.p === 'alloy'));
    const isReplacementValid =
      (mode === 'bloodforged' && anyBloodmarkValid && group.tiers.some(t =>
        t.mod.lv <= item.itemLevel && (!t.mod.tags?.some(tag => tag.startsWith('conquerors_'))
          || validBloodfactions.has('*')
          || t.mod.tags.some(tag => validBloodfactions.has(tag)))))
      || (isAlloy && group.tiers.some(t => t.mod.p === 'alloy' && t.mod.lv >= cutoff
        && validateCraftAction(item, { kind: 'alloy', modId: t.mod.id }, activeOmenIds, ctx).valid))
      || (mode === 'essence' && !isAlloy && validEssenceGroups.has(key(group)));
    let reason: UnavailableModGroup['reason'];
    // Full-item and Essence previews normally allow browsing the entire catalogue.
    // In diagnostic mode separate these browse-only entries from available ones,
    // while keeping legal replacement actions (Bloodmarks, Alloys, Perfect/Corrupted Essences) available.
    if (occupied.has(group.group)) reason = 'occupied';
    else if (mode === 'bloodforged') {
      if (isReplacementValid && eligible.has(key(group))) continue;
      const matchingMarks = allBloodmarks.filter(m =>
        !m.bloodforgedFaction
        || !group.tiers.every(t => t.mod.tags?.some(tag => tag.startsWith('conquerors_')))
        || group.tiers.some(t => t.mod.tags?.includes(`conquerors_${m.bloodforgedFaction}_mod`)));
      const markMinIlvl = matchingMarks.length ? Math.min(...matchingMarks.map(m => m.minLevel)) : 0;
      const needIlvl = Math.max(requiredIlvl, markMinIlvl);
      if (needIlvl > state.itemLevel) {
        reason = 'ilvl_too_low';
        requiredIlvl = needIlvl;
      } else {
        reason = 'bloodmark_blocked';
      }
    } else if (isAlloy) {
      if (isReplacementValid && eligible.has(key(group))) continue;
      if (craftedFull) reason = 'crafted_limit';
      else if (requiredIlvl > state.itemLevel) reason = 'ilvl_too_low';
      else if (cutoff && !levels.some(lv => lv >= cutoff && lv <= state.itemLevel)) reason = 'min_level_cutoff';
      else if (activeOmenIds.length > 0 && group.tiers.some(t =>
        t.mod.lv >= cutoff && validateCraftAction(item, { kind: 'alloy', modId: t.mod.id }, [], ctx).valid)) {
        reason = 'omen_blocked';
      } else reason = 'alloy_blocked';
    } else if (isReplacementValid && eligible.has(key(group))) continue;
    else if (craftedFull) reason = 'crafted_limit';
    else if (desecrated) reason = 'desecrate_blocked';
    else if (full[group.side]) reason = 'side_full';
    else if (eligible.has(key(group))) continue;
    else if (requiredIlvl > state.itemLevel) reason = 'ilvl_too_low';
    else if (cutoff && !levels.some(lv => lv >= cutoff && lv <= state.itemLevel)) reason = 'min_level_cutoff';
    else reason = mode === 'desecrated' ? 'desecrate_blocked' : 'omen_blocked';
    blocked.push({ ...group, reason, requiredIlvl, cutoff });
    eligible.delete(key(group));
  }
  const tiers = allGroups(report).filter(group => eligible.has(key(group))).flatMap(group => group.tiers);
  return { ...preview, report: buildPoolReport(report.pool, tiers), blocked };
}

export function computeUnavailableModGroups(item: CraftingItemState, ctx: CraftDataContext, mode: WorkbenchPoolMode,
  side: Side, minLevel: number, activeOmenIds: readonly string[]): UnavailableModGroup[] {
  return workbenchPoolPreview(item, ctx, mode, side, minLevel, activeOmenIds, undefined, true).blocked;
}
