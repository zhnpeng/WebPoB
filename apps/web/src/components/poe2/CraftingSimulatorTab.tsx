import { hasPoe2LifeManaFlaskAnySlot, naturalPoe2FlaskSlot, resolvePoe2FlaskSlot } from '../../utils/poe2/poe2FlaskSlots';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Pencil,
  Check,
  ChevronDown,
  Compass,
  Eye,
  Flame,
  Save,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import {
  getWeaponSetForSlot, getWeaponSlotsForSet, isSlotActiveForWeaponSet, hasThirdWeaponSetState, isOffHandWeaponSlot, isShieldItemType,
  POE2_WEAPON_SET_3_SLOTS, type Build, type CalcOutput, type EquipmentSlotId, type Item, type Locale,
} from '@webpob/core';
import {
  evaluateModSpawnTag,
  modBelongsToPool,
  getCraftMetaForGame,
  getTreeForGame,
  getUniquesForGame,
  getPoe2RunesData,
  loadOfficialUniques,
  type CompactUniqueEntry,
  loadOfficialBaseItems,
  loadOfficialCraftMeta,
  loadOfficialItemMods,
  loadOfficialPoe2Runes,
  loadOfficialTree,
  lookupBaseNameZh,
  lookupBaseNameZhTw,
  lookupPoe2LegacyRuneName,
  POE2_RUNE_ZH_CN_NAMES,
  type CompactEssenceEntry,
  type CompactItemModEntry,
} from '@webpob/data';
import { formatItemToPobText } from '@webpob/codec';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { POE2_CHARM_BASE_BUFFS, POE2_RECOVERY_FLASK_BASES } from '@webpob/calc';
import { resolveItemEffectiveStats, type ResolvedItemStats } from '@webpob/calc/localItem';
import {
  adviseLiveNextStep,
  applyCraftAction,
  buildCraftDataContext,
  createBlankCraftingItem,
  createUniqueCraftingItem,
  createFormulaStarterItem,
  executeHinekoraOutcome,
  executeRecombine,
  exportCraftingItemToCore,
  getActiveItemTags,
  getAffixCapacities,
  getApplicableCraftRunes,
  importCoreItemToCrafting,
  normalizeCraftSockets,
  instantiateRolledMod,
  isBreachSkillPromotionComplete,
  POE2_CRAFT_FORMULA_RECIPES,
  previewHinekoraOutcomes,
  previewRecombine,
  resolveEssenceModIdForItem,
  stripPoe2Markup,
  toggleActiveOmen,
  validateCraftAction,
  type CraftActionPayload,
  type CraftDataContext,
  type CraftedAffixInstance,
  type CraftFormulaRecipe,
  type CraftingItemState,
  type CraftRouteGoal,
  type HinekoraPreviewOutcome,
  type PoolProbabilityReport,
  type RecombineInput,
  type SolvedCraftRoute,
} from '@webpob/craft';
import { getSlotLabel, localizeStatLine, localizeText, toTraditionalZh, t, uiText } from '@webpob/i18n';
import { useWebPobStore, weaponComparisonSlot } from '../../store/useWebPobStore';
import { calculateBatchInWorker, calculateBuildInWorker } from '../../workers/calcWorkerClient';
import {
  isAnointRecipeAllowedForTree,
  loadAnointRecipes,
  type AnointRecipes,
} from '../../utils/anointPlanner';
import {
  formatCraftText,
  computeCraftConsumptionSummary,
  alloyCurrencyName,
  craftingCurrencies,
  cultivationWarning,
  formatMarkKindLabel,
  getAffixStateBadges,
  getItemStateBadges,
  getCatalystMaxCap,
  getEligibleMarkTargets,
  getApplicableCatalysts,
  getCraftMaterialLabel,
  getCraftingSystemGuide,
  buildActiveOmensSummary,
  buildMaterialInspectorDetail,
  formatCatalystQualityLabel,
  formatItemClassLabel,
  formatRarityLabel,
  getCraftItemIconSpec,
  createGuidedBase, isGuidedSessionCompatible, prepareCraftPlan, restoreGuidedSessionWithPrices, type PreparedCraftPlan,
  searchCraftBases,
  type InspectableMaterialRef,
} from '../../utils/poe2/craftingGuide';
import {
  affixRollRanges, getCompactOmenTag, groupCraftCurrencies, groupCraftOmens, isOmenRelevantToItem,
  listAffixTierOptions, parseCraftItemPaste, readQuickCraftPaste, switchAffixTier, updateAffixRollValues,
} from '../../utils/poe2/craftingWorkbenchHelpers';
import { classifyDesecrationChoiceOrigin } from '../../utils/poe2/desecrationUiHelpers';
import { ItemIcon } from '../ItemIcon';
import { CraftingEndgameToolsPanel, type CraftAnointOption } from './CraftingEndgameToolsPanel';
import {
  buildCraftComparisonBuild,
  computeSingleAddStepCostEx,
  computeSingleAddStepPoolReport,
  computeSingleStepExpectedValue,
  listAllocatedPoe2JewelSockets,
} from '../../utils/poe2/craftBuildEval';
import { canSocketPoe2JewelInNode } from '../../utils/poe2/poe2JewelSockets';
import {
  computeHoveredAffixHighlights,
  computePinnedTargetHitOdds,
  type AffixHoverHighlight,
} from '../../utils/poe2/craftActionHighlight';
import { CraftingFormulaBookModal } from './CraftingFormulaBookModal';
import { CraftingReferenceModal } from './CraftingReferenceModal';
import {
  craftCodeFromLocation, decodeCraftPlanShareCode, clearCraftWorkbenchDraft, createCraftPlanId,
  listSavedCraftPlans, readCraftWorkbenchDraft, loadSavedCraftPricesFromStorage, subscribeCraftPricesChanged,
  saveCraftPlanRecord, subscribeCraftPlansChanged, writeCraftWorkbenchDraft, CRAFT_DRAFT_MAX_HISTORY, CRAFT_DRAFT_MAX_LOGS,
  type CraftWorkbenchDraftSnapshot, type PersistedGuidedSessionRef, type SavedCraftPlanRecord,
} from '../../storage/craftStorage';
import { CraftingRoutePlannerModal, loadSavedCraftPrices, summarizeCraftRoute } from './CraftingRoutePlannerModal';
import { localizedUniqueLine } from '../../utils/poe2/uniqueWorkbench';
import { CraftMaterialIcon } from './CraftMaterialIcon';
import { CraftWorkbenchHeader } from './CraftWorkbenchHeader';
import { CraftAutoRollBar } from './CraftAutoRollBar';
import { CraftMobileStickyBar } from './CraftMobileStickyBar';
import { CraftCheckpointsBar, cloneWorkbenchSnapshot, type WorkbenchSnapshot } from './CraftCheckpointsBar';
import {
  CraftModPoolPanel, craftPreviewBuild, DesecrationOriginBadge, formatModTemplateLines, sameTarget,
  type PinnedTarget, type PoolBuildDeltaSnapshot,
} from './CraftModPoolPanel';

export { createGuidedBase, craftCodeFromLocation, craftPreviewBuild, formatModTemplateLines };

const CRAFTABLE_SLOTS: EquipmentSlotId[] = [
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  ...POE2_WEAPON_SET_3_SLOTS,
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Belt',
  'Flask 1',
  'Flask 2',
  'Charm 1',
];

type BaseCategoryFilter =
  | 'slot'
  | 'weapon_1h'
  | 'weapon_2h'
  | 'offhand'
  | 'armour'
  | 'accessory'
  | 'jewel_flask';

type MaterialTabId = 'currency' | 'essence' | 'desecrate' | 'catalyst_flux';
type MobilePaneId = 'item' | 'materials' | 'pool';

interface CraftLogEntry {
  id: number;
  en: string;
  zh: string;
  zhTw: string;
}

const resistanceLabels = {
  fire: ['火焰抗性', 'Fire Resistance', '火焰抗性'],
  cold: ['冰霜抗性', 'Cold Resistance', '冰冷抗性'],
  lightning: ['闪电抗性', 'Lightning Resistance', '閃電抗性'],
  chaos: ['混沌抗性', 'Chaos Resistance', '混沌抗性'],
} satisfies Record<string, [string, string, string]>;

const attributeLabels = {
  str: ['力量', 'STR', '力量'],
  dex: ['敏捷', 'DEX', '敏捷'],
  int: ['智慧', 'INT', '智慧'],
} satisfies Record<string, [string, string, string]>;

type CraftResistances = Pick<CalcOutput['defence'], `${keyof typeof resistanceLabels}${'Resist' | 'MaxResist'}`>;

export function craftResistanceDeltas(before: CraftResistances, after: CraftResistances) {
  return (['fire', 'cold', 'lightning', 'chaos'] as const).map(type => {
    const value = after[`${type}Resist`];
    const cap = after[`${type}MaxResist`];
    return { type, value, cap, delta: value - before[`${type}Resist`], uncapped: value < cap };
  });
}

export function craftAttributeShortfalls(
  build: Pick<Build, 'equipped' | 'items' | 'activeWeaponSet'>,
  defence: Pick<CalcOutput['defence'], 'str' | 'dex' | 'int' | 'attrReqStr' | 'attrReqDex' | 'attrReqInt'>,
  bases: CraftDataContext['bases'],
) {
  const attributes = ['str', 'dex', 'int'] as const;
  if (defence.attrReqStr !== undefined || defence.attrReqDex !== undefined || defence.attrReqInt !== undefined) {
    const required = {
      str: defence.attrReqStr ?? 0,
      dex: defence.attrReqDex ?? 0,
      int: defence.attrReqInt ?? 0,
    };
    return attributes.flatMap(attr => required[attr] > defence[attr]
      ? [{ attr, deficit: required[attr] - defence[attr] }] : []);
  }
  // Fallback when calc-resolved attribute requirements are unavailable (e.g. lightweight unit fixtures).
  const required = { str: 0, dex: 0, int: 0 };
  for (const [slot, id] of Object.entries(build.equipped)) {
    if (!id || !isSlotActiveForWeaponSet(slot, build.activeWeaponSet, 'poe2')) continue;
    const item = build.items[id];
    const base = item && bases[item.baseName];
    if (!item || !base) continue;
    const lines = [...item.implicits, ...item.explicits].map(raw =>
      normalizeStatLineToEn(raw.replace(/^(\{[^}]+\})+/g, '').trim()));
    if (lines.some(clean => /^(?:Has no Attribute Requirements|Ignore Attribute Requirements)$/i.test(clean))) continue;
    let incPct = 0;
    for (const clean of lines) {
      const mRed = clean.match(/^(\d+(?:\.\d+)?)% reduced Attribute Requirements$/i);
      if (mRed) incPct -= Number(mRed[1]);
      const mInc = clean.match(/^(\d+(?:\.\d+)?)% increased Attribute Requirements$/i);
      if (mInc) incPct += Number(mInc[1]);
    }
    const mult = Math.max(0, 1 + incPct / 100);
    for (const attr of attributes) {
      const rawReq = base.req?.[attr] ?? base.requirements?.[attr] ?? 0;
      required[attr] = Math.max(required[attr], Math.floor(rawReq * mult));
    }
  }
  return attributes.flatMap(attr => required[attr] > defence[attr]
    ? [{ attr, deficit: required[attr] - defence[attr] }] : []);
}

export function craftWeaponDps(weapon: NonNullable<ResolvedItemStats['weaponStats']>) {
  const average = (range?: [number, number]) => range ? (range[0] + range[1]) / 2 : 0;
  const damage = weapon.elementalDamage;
  const aps = weapon.attacksPerSecond;
  const physical = (weapon.physicalMin + weapon.physicalMax) / 2 * aps;
  const elemental = (average(damage?.Fire) + average(damage?.Cold) + average(damage?.Lightning)) * aps;
  const chaos = average(damage?.Chaos) * aps;
  return { physical, elemental, chaos, total: physical + elemental + chaos };
}

interface BuildDeltaPreview {
  resistances: ReturnType<typeof craftResistanceDeltas>;
  shortfalls: ReturnType<typeof craftAttributeShortfalls>;
  dpsDelta: number;
  dpsDeltaPct: number;
  ehpDelta: number;
  ehpDeltaPct: number;
  lifeDelta: number;
  esDelta: number;
  manaDelta: number;
  spiritDelta: number;
}

interface RevealChoiceDelta {
  dpsDelta: number;
  dpsDeltaPct: number;
  ehpDelta: number;
}

function defaultSlotMatchesItemClass(slot: EquipmentSlotId, itemClass: string): boolean {
  switch (slot) {
    case 'Helmet':
      return itemClass === 'Helmet';
    case 'Body Armour':
      return itemClass === 'Body Armour';
    case 'Gloves':
      return itemClass === 'Gloves';
    case 'Boots':
      return itemClass === 'Boots';
    case 'Amulet':
      return itemClass === 'Amulet';
    case 'Ring 1':
    case 'Ring 2':
    case 'Ring 3':
      return itemClass === 'Ring';
    case 'Belt':
      return itemClass === 'Belt';
    case 'Flask 1':
      return itemClass === 'Life Flask' || itemClass === 'Flask';
    case 'Flask 2':
      return itemClass === 'Mana Flask' || itemClass === 'Flask';
    case 'Charm 1':
    case 'Charm 2':
    case 'Charm 3':
      return itemClass === 'Charm';
    case 'Weapon 2':
    case 'Weapon 2 Swap':
    case 'Weapon 2 Set 3':
      return isShieldItemType(itemClass) || [
        'Focus',
        'Quiver',
        'One Hand Mace',
        'One Hand Sword',
        'One Hand Axe',
        'Sceptre',
        'Wand',
        'Dagger',
        'Claw',
        'Flail',
      ].includes(itemClass);
    case 'Weapon 1':
    case 'Weapon 1 Swap':
    default:
      return [
        'Wand',
        'Sceptre',
        'Staff',
        'Warstaff',
        'Quarterstaff',
        'Trap',
        'Bow',
        'Crossbow',
        'Spear',
        'One Hand Mace',
        'Two Hand Mace',
        'One Hand Sword',
        'Two Hand Sword',
        'One Hand Axe',
        'Two Hand Axe',
        'Dagger',
        'Claw',
        'Flail',
        'Talisman',
      ].includes(itemClass);
  }
}

function categoryMatchesItemClass(cat: BaseCategoryFilter, itemClass: string): boolean {
  if (cat === 'weapon_1h') {
    return ['One Hand Mace', 'One Hand Sword', 'One Hand Axe', 'Wand', 'Sceptre', 'Spear', 'Dagger', 'Claw', 'Flail'].includes(itemClass);
  }
  if (cat === 'weapon_2h') {
    return ['Two Hand Mace', 'Two Hand Sword', 'Two Hand Axe', 'Bow', 'Crossbow', 'Staff', 'Warstaff', 'Quarterstaff', 'Trap', 'Talisman'].includes(itemClass);
  }
  if (cat === 'offhand') {
    return isShieldItemType(itemClass) || itemClass === 'Focus' || itemClass === 'Quiver';
  }
  if (cat === 'armour') {
    return ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(itemClass);
  }
  if (cat === 'accessory') {
    return ['Ring', 'Amulet', 'Belt'].includes(itemClass);
  }
  return ['Jewel', 'Life Flask', 'Mana Flask', 'Flask', 'Charm'].includes(itemClass);
}

export function isCraftableSimulatorBase(enName: string, entry: CraftDataContext['bases'][string]): boolean {
  const itemClass = entry.itemClass ?? entry.itemType ?? '';
  if (itemClass === 'Transcendent Limb') return false;
  if (/FourRingBase/i.test(entry.baseTypeId ?? '')) return false;
  if (enName === 'Ring' && !entry.implicit && (entry.req?.level ?? entry.requirements?.level ?? 0) === 0) return false;
  return true;
}

function formatBaseDisplayName(baseName: string, locale: Locale, unique?: CompactUniqueEntry): string {
  if (locale === 'en') return baseName;
  const extra = getCraftMetaForGame('poe2')?.extraBases?.[baseName];
  const zh = lookupBaseNameZh(baseName, 'poe2') ?? extra?.zh;
  const localized = locale === 'zh-TW'
    ? lookupBaseNameZhTw(baseName, 'poe2') ?? extra?.zhTw ?? (zh && toTraditionalZh(zh))
    : zh;
  if (localized && localized !== baseName) return localized;
  const source = unique ?? getUniquesForGame('poe2').find(row => row.b === baseName);
  return uniqueLabel(baseName, source?.bz, source?.bzTw, locale);
}

// The stat catalog also contains longer immunity descriptions that do not match
// the short standalone buffs supplied by charm bases.
const charmSearchAliases: Record<string, string> = {
  'Thawing Charm': '免疫冰冻 免疫冰凍 免疫凍結',
  'Staunching Charm': '免疫流血',
  'Antidote Charm': '免疫中毒',
  'Dousing Charm': '免疫点燃 免疫點燃',
  'Grounding Charm': '免疫感电 免疫感電',
  'Stone Charm': '无法被晕眩 無法被暈眩 免疫晕眩 免疫暈眩',
  'Silver Charm': '速度不受减速影响 速度不受緩速影響',
  'Cleansing Charm': '免疫诅咒 免疫詛咒',
};

/** Build once per catalog/locale so typing never repeats stat translation. */
export function indexCraftBases(ctx: CraftDataContext, locale: Locale) {
  return searchCraftBases(ctx, locale, '', () => true, Infinity)
    .filter(({ enName, entry }) => isCraftableSimulatorBase(enName, entry))
    .map(result => {
    const { enName, entry, itemClass } = result;
    const extra = ctx.meta.extraBases?.[enName];
    const zh = lookupBaseNameZh(enName, 'poe2') ?? extra?.zh ?? '';
    const tw = lookupBaseNameZhTw(enName, 'poe2') ?? extra?.zhTw ?? toTraditionalZh(zh);
    const level = entry.req?.level ?? entry.requirements?.level ?? 0;
    const terms = [enName, zh, tw, charmSearchAliases[enName], itemClass, formatItemClassLabel(itemClass, 'zh-CN'),
      formatItemClassLabel(itemClass, 'zh-TW'), `Level ${level} 等级 等級`];
    for (const raw of [entry.implicit, ...(POE2_CHARM_BASE_BUFFS[enName] ?? [])]) {
      if (!raw) continue;
      for (const line of stripPoe2Markup(raw).split('\n')) {
        terms.push(line, localizeStatLine(line, 'zh-CN', 'poe2'), localizeStatLine(line, 'zh-TW', 'poe2'));
      }
    }
    const flask = POE2_RECOVERY_FLASK_BASES[enName];
    if (flask) {
      const life = /Life Flask/i.test(enName);
      terms.push(`Recovers ${flask.recovery} ${life ? 'Life' : 'Mana'} over ${flask.duration} seconds`,
        `在 ${flask.duration} 秒内恢复 ${flask.recovery} 点${life ? '生命' : '魔力'}`,
        `在 ${flask.duration} 秒內恢復 ${flask.recovery} 點${life ? '生命' : '魔力'}`);
    }
    return { result, level, text: terms.join(' ').toLowerCase() };
  }).sort((a, b) => a.result.displayName.localeCompare(b.result.displayName, locale) || b.level - a.level);
}

export function filterCraftBases(index: ReturnType<typeof indexCraftBases>, query: string, inScope: (cls: string) => boolean) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return index.filter(({ result, text }) =>
    tokens.length ? tokens.every(token => text.includes(token)) : inScope(result.itemClass),
  ).slice(0, 120).map(({ result }) => ({ ...result, inCurrentScope: inScope(result.itemClass) }));
}

function uniqueLabel(en: string, zh: string | undefined, tw: string | undefined, locale: Locale) {
  return uiText(locale, zh ?? en, en, tw ?? (zh ? toTraditionalZh(zh) : en));
}

export function searchCraftUniques(ctx: CraftDataContext, locale: Locale, query: string) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return getUniquesForGame('poe2').flatMap(unique => {
    const base = ctx.bases[unique.b];
    const itemClass = base?.itemClass ?? base?.itemType ?? unique.s;
    const itemClassLabel = formatItemClassLabel(itemClass, locale);
    const label = uniqueLabel(unique.en, unique.zh, unique.zhTw, locale);
    const baseName = formatBaseDisplayName(unique.b, locale, unique);
    const text = [unique.en, unique.zh, unique.zhTw, unique.b, unique.bz, unique.bzTw,
      label, baseName, itemClass, itemClassLabel].join(' ').toLowerCase();
    return tokens.every(t => text.includes(t)) ? [{
      enName: unique.en, itemClass, itemClassLabel, unique, displayName: label + ' · ' + baseName,
    }] : [];
  });
}

function formatAffixLines(aff: CraftedAffixInstance, locale: Locale): string[] {
  const lines = locale === 'en' ? aff.enLines : locale === 'zh-TW' ? aff.zhTwLines : aff.zhLines;
  return (lines.length ? lines : [uiText(locale, '词缀译文待补充', 'Modifier description unavailable', '詞綴譯文待補充')]).map((line) => formatCraftText(line, locale));
}

function formatSignedNum(val: number, decimals = 0): string {
  const rounded = decimals > 0 ? Number(val.toFixed(decimals)) : Math.round(val);
  if (rounded > 0) return `+${rounded.toLocaleString()}`;
  return rounded.toLocaleString();
}

const MIN_ANOINT_TREE_NODES = 500;

export function getCraftAnointOptions(tree: ReturnType<typeof getTreeForGame>, recipes: AnointRecipes): CraftAnointOption[] {
  if (Object.keys(tree.nodes).length < MIN_ANOINT_TREE_NODES) return [];
  const list: CraftAnointOption[] = [];
  for (const [nodeId, oils] of Object.entries(recipes)) {
    const numericId = Number(nodeId);
    const node = tree.nodes[numericId];
    if (node?.kind !== 'notable' || node.isClassOptionShadow || !isAnointRecipeAllowedForTree(numericId, tree)) continue;
    const en = node.name.en;
    const zh = localizeText(node.name, 'zh-CN') || en;
    const zhTw = localizeText(node.name, 'zh-TW') || toTraditionalZh(zh);
    list.push({ passiveId: nodeId, en, zh, zhTw, oils: [...oils] });
  }
  return list.sort((a, b) => a.en.localeCompare(b.en));
}

type GuidedSession = { goal: CraftRouteGoal; route: SolvedCraftRoute };
type Draft = Omit<CraftWorkbenchDraftSnapshot, 'version' | 'updatedAt'>;

export function toPersistedGuidedSessionRef(session: GuidedSession | null): PersistedGuidedSessionRef | null {
  if (!session) return null;
  const { goal, route } = session;
  const prices = route.policy.prices ?? loadSavedCraftPrices();
  return { goal, strategyId: route.strategyId, routeSummary: summarizeCraftRoute(route, prices.divineToExalt) };
}

export function restoreGuidedSession(ref: Draft['guidedSession'], item: CraftingItemState, ctx: CraftDataContext): GuidedSession | null {
  return restoreGuidedSessionWithPrices(ref, item, ctx, loadSavedCraftPrices());
}

export function draftHistoryToSnapshots(draft: Pick<Draft, 'historyPast' | 'historyMetaPast' | 'consumption' | 'targetSlot' | 'activeOmenIds'>): WorkbenchSnapshot[] {
  return draft.historyPast.map((item, idx) => {
    const meta = draft.historyMetaPast?.[idx];
    return {
      craftState: item,
      consumption: meta ? { ...meta.consumption } : { ...draft.consumption },
      targetSlot: meta?.targetSlot ?? draft.targetSlot,
      activeOmenIds: meta ? [...meta.activeOmenIds] : [...draft.activeOmenIds],
    };
  });
}

export function bootstrapWorkbench(
  ctx: CraftDataContext, handoff: { slot: EquipmentSlotId; item: Item | null } | null,
  slot: EquipmentSlotId, equipped: Item | undefined, defaultBase: (slot: EquipmentSlotId, ctx: CraftDataContext) => string,
  onDraftFailed?: (failed: boolean) => void,
): Draft {
  if (!handoff) {
    const draft = readCraftWorkbenchDraft();
    if (draft && (draft.craftState.rarity === 'UNIQUE' || Object.hasOwn(ctx.bases, draft.craftState.baseName))) {
      return {
        ...draft,
        craftState: normalizeCraftSockets(draft.craftState),
        historyPast: draft.historyPast.map(normalizeCraftSockets),
        ...(draft.historyMetaPast ? { historyMetaPast: draft.historyMetaPast } : {}),
      };
    }
    if (draft) clearCraftWorkbenchDraft();
  }
  const targetSlot = handoff?.slot ?? slot;
  const source = handoff ? handoff.item : equipped;
  const craftState = source && (source.rarity === 'UNIQUE' || handoff || Object.hasOwn(ctx.bases, source.baseName))
    ? importCoreItemToCrafting(source, ctx)
    : createBlankCraftingItem(defaultBase(targetSlot, ctx), ctx, { itemLevel: 82, slotType: targetSlot });
  const draft: Draft = {
    targetSlot, craftState, selectedBaseName: craftState.baseName, itemLevelInput: craftState.itemLevel,
    historyPast: [], historyMetaPast: [], activeOmenIds: [], consumption: {}, craftLogs: [], guidedSession: null,
  };
  if (handoff) {
    // Commit before clearing the handoff, even if the tab closes before the debounced autosave.
    const saved = writeCraftWorkbenchDraft(draft);
    onDraftFailed?.(!saved);
  }
  return draft;
}

export function bindCraftDraftFlush(flush: () => void) {
  const onVisibilityChange = () => { if (document.visibilityState === 'hidden') flush(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    flush();
  };
}

type PasteActions = { locale: Locale; onImport: (item: Item, route?: boolean) => void; onClose: () => void };

export function CraftQuickPasteBar({ locale, preview, onImport, onClose }: PasteActions & {
  preview: NonNullable<ReturnType<typeof readQuickCraftPaste>>;
}) {
  const { item, error } = preview;
  return (
    <div data-testid="craft-quick-paste-bar" role="status"
      className="flex flex-wrap items-center gap-1.5 rounded border border-sky-400/40 bg-sky-950/40 p-1.5 text-xs text-sky-100">
      {item ? <>
        <span className="mr-auto min-w-0 break-words">
          {formatRarityLabel(item.rarity, locale)} · {item.name && item.name !== item.baseName
            ? stripPoe2Markup(item.name) + ' · ' : ''}{formatBaseDisplayName(item.baseName, locale)}
        </span>
        <button type="button" data-testid="craft-quick-paste-import-btn" onClick={() => onImport(item)}
          className="rounded bg-sky-500/20 px-2 py-1 hover:bg-sky-500/30">
          {uiText(locale, '导入工作台继续做', 'Import to Workbench', '匯入工作台繼續做')}
        </button>
        <button type="button" data-testid="craft-quick-paste-route-btn" onClick={() => onImport(item, true)}
          className="rounded bg-emerald-500/20 px-2 py-1 text-emerald-200 hover:bg-emerald-500/30">
          {uiText(locale, '一键反推做装路线', 'Reverse-Solve Route', '一鍵反推做裝路線')}
        </button>
      </> : <span role="alert" className="mr-auto min-w-0 break-words text-rose-300">{error}</span>}
      <button type="button" onClick={onClose} className="px-1 text-base"
        aria-label={uiText(locale, '关闭', 'Dismiss', '關閉')}>×</button>
    </div>
  );
}

export function CraftPasteDialog({ locale, pasteText, onChange, onImport, onClose }: PasteActions & {
  pasteText: string; onChange: (text: string) => void;
}) {
  const result = useMemo(() => pasteText.trim() ? parseCraftItemPaste(pasteText, locale) : null, [pasteText, locale]);
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="pob-panel rounded-lg max-w-lg w-full p-4 space-y-3 border border-sky-500/40 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-sky-200">
            {uiText(locale, '粘贴导入游戏内装备（支持简中 / 繁中 / 英文 Ctrl+C）', 'Paste In-Game PoE 2 Item (EN / zh-CN / zh-TW)', '貼上匯入遊戲內裝備（支援繁中 / 簡中 / 英文 Ctrl+C）')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <textarea
          data-testid="craft-paste-textarea"
          rows={8}
          value={pasteText}
          onChange={(e) => onChange(e.target.value)}
          placeholder={uiText(
            locale,
            '在游戏内指向半成品装备按 Ctrl+C，粘贴到此处即可自动识别底材、物等、破溃锁与词缀...',
            'Hover an item in Path of Exile 2, press Ctrl+C, and paste here...',
            '在遊戲內指向半成品裝備按 Ctrl+C，貼上到此處即可自動識別基底、物等、分裂鎖與詞綴...',
          )}
          className="pob-input w-full rounded p-2.5 text-xs font-mono"
        />
        {result?.error && <p role="alert" className="text-xs text-rose-300">{result.error}</p>}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs bg-[#171c29] border border-[#2a3147] text-zinc-300 cursor-pointer"
          >
            {uiText(locale, '取消', 'Cancel', '取消')}
          </button>
          <button
            type="button"
            data-testid="craft-paste-confirm-btn"
            disabled={!result?.item}
            onClick={() => result?.item && onImport(result.item)}
            className="px-3 py-1.5 rounded text-xs font-bold bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/50 text-sky-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {uiText(locale, '解析并载入做装台', 'Import to Bench', '解析並載入做裝台')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CraftDisclaimer({ locale }: { locale: Locale }) {
  return (
    <details data-testid="craft-experimental-disclaimer" className="rounded border border-amber-500/25 bg-amber-950/20 px-2 text-[11px] text-amber-200">
      <summary className="flex cursor-pointer items-center gap-1.5 py-1">
        <AlertTriangle size={13} className="shrink-0 text-amber-400" />
        <span className="font-semibold">{t(locale, 'craft.disclaimerTitle')}</span>
        <span className="ml-auto rounded-full bg-amber-500/10 px-2 text-[10px]">
          {uiText(locale, '展开', 'Details', '展開')}
        </span>
      </summary>
      <p className="pb-1.5 leading-relaxed text-amber-100/90">{t(locale, 'craft.disclaimerBody')}</p>
    </details>
  );
}

export function CraftMaterialGroups<T>({ groups, labels, testId, onScroll, renderItem, utilities }: {
  groups: readonly { id: string; label: string; items: readonly T[] }[];
  labels: boolean;
  testId: 'craft-currency-grid' | 'craft-omen-grid';
  onScroll?(): void;
  renderItem(item: T): ReactNode;
  utilities?: ReactNode;
}) {
  const currency = testId === 'craft-currency-grid';
  return <div data-testid={testId} onScroll={onScroll} className={labels ? 'max-h-80 space-y-2 overflow-y-auto' : 'space-y-1.5'}>
    {groups.map(group => {
      const footer = group.id === 'finish' && utilities;
      if (!group.items.length && !footer) return null;
      return <section key={group.id}>
        <h4 className={`mb-0.5 flex items-center gap-2 text-[11px] font-medium ${currency ? 'text-amber-200/85' : 'text-purple-200/85'}`}>
          {group.label}<span className="h-px flex-1 bg-white/10" />
        </h4>
        <div className={labels ? 'grid grid-cols-2 gap-1' : currency
          ? 'grid grid-cols-7 gap-0.5' : 'grid grid-cols-5 gap-0.5 xl:grid-cols-6'}>
          {group.items.map(renderItem)}
        </div>
        {footer}
      </section>;
    })}
  </div>;
}

function AffixRollControl({ range, value, index, locale, onChange, onFinish }: {
  range: ReturnType<typeof affixRollRanges>[number];
  value: number;
  index: number;
  locale: Locale;
  onChange(value: number): void;
  onFinish(): void;
}) {
  // Allow intermediate digits while typing a number, but only commit legal rolls.
  const [draft, setDraft] = useState<string | null>(null);
  const label = uiText(locale, '数值', 'Roll', '數值') + ' ' + (index + 1);
  return <div className="flex items-center gap-2 text-[11px] tabular-nums text-zinc-400">
    <span>{range.min}</span>
    <input type="range" {...range} aria-label={label} value={value} className="min-w-0 flex-1 accent-sky-400"
      onChange={event => onChange(event.target.valueAsNumber)} onPointerUp={onFinish} onKeyUp={onFinish} onBlur={onFinish} />
    <span>{range.max}</span>
    <input type="number" {...range} aria-label={label} data-testid={`craft-affix-roll-input-${index}`}
      className="pob-input w-20 rounded px-1 py-0.5 text-zinc-100" value={draft ?? value}
      onChange={event => {
        setDraft(event.target.value);
        if (Number.isFinite(event.target.valueAsNumber)) onChange(event.target.valueAsNumber);
      }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={() => { setDraft(null); onFinish(); }} />
  </div>;
}

export function AffixInlineEditor({ affix, item, ctx, locale, commit }: {
  affix: CraftedAffixInstance;
  item: CraftingItemState;
  ctx: CraftDataContext;
  locale: Locale;
  commit(next: CraftingItemState, continueRoll?: boolean): void;
}) {
  const lastRoll = useRef<CraftingItemState | null>(null);
  const tiers = listAffixTierOptions(affix, item, ctx);
  const mod = tiers.find(t => t.mod.id === affix.modId)?.mod;
  return <div data-testid="craft-affix-inline-editor" className="w-full space-y-1 rounded bg-black/25 p-2">
    {mod ? <>
      <label className="flex items-center gap-2 text-[11px] text-sky-200">
        {uiText(locale, '阶级', 'Tier', '階級')}
        <select data-testid="craft-affix-tier-select" className="pob-input min-w-0 flex-1 rounded px-1 py-1"
          value={affix.modId} onChange={event => {
            const target = tiers.find(t => t.mod.id === event.target.value);
            if (target) commit(switchAffixTier(item, affix.uid, target.mod, target.tierRank, ctx));
          }}>
          {tiers.map(t => <option key={t.mod.id} value={t.mod.id}>
            T{t.tierRank} · Lv {t.mod.lv} · {formatModTemplateLines(t.mod, locale).join(' / ')}
          </option>)}
        </select>
      </label>
      {affixRollRanges(mod).map((range, index) => range.min !== range.max && <AffixRollControl
        key={mod.id + index} range={range} value={affix.rolls[index] ?? range.min} index={index} locale={locale}
        onFinish={() => { lastRoll.current = null; }}
        onChange={value => {
          const rolls = [...affix.rolls];
          rolls[index] = value;
          const next = updateAffixRollValues(item, affix.uid, rolls, ctx);
          if (next === item) return;
          commit(next, lastRoll.current === item);
          lastRoll.current = next;
        }} />)}
    </> : <p className="text-[11px] text-zinc-400">
      {uiText(locale, '此导入词缀没有匹配的阶级数据。', 'No matching tier data for this imported mod.', '此匯入詞綴沒有匹配的階級資料。')}
    </p>}
  </div>;
}

export function CraftingSimulatorTab({ acceptedShare, onShareLoaded }: {
  acceptedShare?: PreparedCraftPlan | null;
  onShareLoaded?: () => void;
}) {
  const {
    locale,
    build,
    calc,
    addItem,
    treeRevision,
    craftHandoff,
    clearCraftHandoff,
  } = useWebPobStore();

  const [ctx, setCtx] = useState<CraftDataContext | null>(() =>
    getPoe2RunesData() && getUniquesForGame('poe2').length ? buildCraftDataContext() : null);
  const [loadingData, setLoadingData] = useState<boolean>(!ctx);

  const [targetSlot, setTargetSlot] = useState<EquipmentSlotId>(() =>
    craftHandoff?.slot ?? weaponComparisonSlot(build, getWeaponSlotsForSet(build.activeWeaponSet).main));
  const craftableSlots = CRAFTABLE_SLOTS.filter(slot => getWeaponSetForSlot(slot) !== 3 || hasThirdWeaponSetState(build));
  const eitherFlaskSlot = hasPoe2LifeManaFlaskAnySlot(build);
  const slotMatchesItemClass = useCallback((slot: EquipmentSlotId, itemClass: string) =>
    (eitherFlaskSlot && (slot === 'Flask 1' || slot === 'Flask 2') &&
      (itemClass === 'Life Flask' || itemClass === 'Mana Flask')) || defaultSlotMatchesItemClass(slot, itemClass),
  [eitherFlaskSlot]);
  const inferSlot = useCallback((slot: EquipmentSlotId) => {
    if (slot === 'Flask 1' || slot === 'Flask 2') return resolvePoe2FlaskSlot(build, slot, targetSlot);
    if (!getWeaponSetForSlot(slot)) return slot;
    const set = getWeaponSetForSlot(targetSlot) ?? build.activeWeaponSet;
    return getWeaponSlotsForSet(set)[isOffHandWeaponSlot(slot) ? 'off' : 'main'];
  }, [targetSlot, build]);
  const [baseCategory, setBaseCategory] = useState<BaseCategoryFilter>('slot');
  const [uniqueMode, setUniqueMode] = useState(false);
  const [baseSearch, setBaseSearch] = useState('');
  const [baseDropdownOpen, setBaseDropdownOpen] = useState(false);
  const [baseHighlightIdx, setBaseHighlightIdx] = useState(0);
  const baseComboboxRef = useRef<HTMLDivElement | null>(null);
  const baseListRef = useRef<HTMLDivElement | null>(null);
  const baseSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedBaseName, setSelectedBaseName] = useState<string>('Attuned Wand');
  const [itemLevelInput, setItemLevelInput] = useState<number>(82);

  const [craftState, setCraftState] = useState<CraftingItemState | null>(null);
  const [historyPast, setHistoryPast] = useState<WorkbenchSnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<WorkbenchSnapshot[]>([]);
  const [pinnedTargets, setPinnedTargets] = useState<PinnedTarget[]>([]);
  const [rollSummary, setRollSummary] = useState<Omit<CraftLogEntry, 'id'> | null>(null);
  const toggleTarget = (target: PinnedTarget) => setPinnedTargets(prev =>
    prev.some(t => sameTarget(t, target)) ? prev.filter(t => !sameTarget(t, target)) : [...prev, target]);
  useEffect(() => { setPinnedTargets([]); setRollSummary(null); }, [craftState?.baseName]);
  const [showMaterialLabels, setShowMaterialLabels] = useState(() => {
    try { return localStorage.getItem('webpob.craft.labels') === '1'; } catch { return false; }
  });
  const itemPane = useRef<HTMLDivElement>(null);
  const [activeOmenIds, setActiveOmenIds] = useState<string[]>([]);
  const [showLegacyOmens, setShowLegacyOmens] = useState<boolean>(false);
  const [consumption, setConsumption] = useState<Record<string, number>>({});
  const [craftPrices, setCraftPrices] = useState(loadSavedCraftPricesFromStorage);
  useEffect(() => subscribeCraftPricesChanged(setCraftPrices), []);
  const [craftLogs, setCraftLogs] = useState<CraftLogEntry[]>([]);

  const [selectedMarkId, setSelectedMarkId] = useState('');
  const [selectedMarkTargetUid, setSelectedMarkTargetUid] = useState('');

  const [materialTab, setMaterialTab] = useState<MaterialTabId>('currency');
  const [catalystAmount, setCatalystAmount] = useState<number | 'max'>('max');
  const [essenceTierFilter, setEssenceTierFilter] = useState<'upgrade' | 'replace'>('upgrade');
  const [essenceSearch, setEssenceSearch] = useState('');
  const [mobilePane, setMobilePane] = useState<MobilePaneId>('item');

  const [manualPoolViewMode, setPoolViewMode] = useState<'normal' | 'desecrated' | 'bloodforged' | 'alloy' | 'essence'>('normal');
  const [manualPoolMinLevel, setPoolMinLevel] = useState<number>(0);
  const [hoverPoolPreview, setHoverPoolPreview] = useState<{
    mode: 'normal' | 'desecrated'; minLevel: number; rarityOverride?: 'MAGIC' | 'RARE'; operation?: string;
  } | null>(null);
  const [hoveredHighlightAction, setHoveredHighlightAction] = useState<CraftActionPayload | null>(null);
  const poolViewMode = hoverPoolPreview?.mode ?? manualPoolViewMode;
  const poolMinLevel = hoverPoolPreview?.minLevel ?? manualPoolMinLevel;
  const poolPreviewOptions = useMemo(
    () => (hoverPoolPreview?.rarityOverride || hoverPoolPreview?.operation
      ? { rarityOverride: hoverPoolPreview.rarityOverride, operation: hoverPoolPreview.operation }
      : undefined),
    [hoverPoolPreview?.rarityOverride, hoverPoolPreview?.operation],
  );

  const [usableOnly, setUsableOnly] = useState(false);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [quickPaste, setQuickPaste] = useState<ReturnType<typeof readQuickCraftPaste>>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [routeModalOpen, setRouteModalOpen] = useState<boolean | 'prices'>(false);
  const [formulaModalOpen, setFormulaModalOpen] = useState(false);
  const [formulaModalTab, setFormulaModalTab] = useState<'official' | 'saved'>('official');
  const [plannerInitialSavedPlan, setPlannerInitialSavedPlan] = useState<SavedCraftPlanRecord | null>(null);
  const [savedPlans, setSavedPlans] = useState<SavedCraftPlanRecord[]>([]);
  const [saveName, setSaveName] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [draftFailed, setDraftFailed] = useState(false);
  const refreshSavedPlans = useCallback(async () => setSavedPlans(await listSavedCraftPlans()), []);
  useEffect(() => {
    void refreshSavedPlans();
    return subscribeCraftPlansChanged(() => { void refreshSavedPlans(); });
  }, [refreshSavedPlans]);
  const [plannerInitialRecipe, setPlannerInitialRecipe] = useState<CraftFormulaRecipe | null>(null);
  const [anointRecipes, setAnointRecipes] = useState<AnointRecipes | null>(null);
  const [anointTreeLoaded, setAnointTreeLoaded] = useState(0);
  const [guidedSession, setGuidedSession] = useState<GuidedSession | null>(null);
  const [inspectedMaterial, setInspectedMaterial] = useState<InspectableMaterialRef>({
    kind: 'currency',
    id: 'OrbofTransmutation',
  });
  const [hoveredPopover, setHoveredPopover] = useState<{
    ref: InspectableMaterialRef;
    rect: { left: number; right: number; top: number; bottom: number; width: number; height: number };
  } | null>(null);
  const [inspectOnlyMode, setInspectOnlyMode] = useState<boolean>(false);

  const showMaterialHover = useCallback((ref: InspectableMaterialRef, el: HTMLElement) => {
    setHoveredHighlightAction(null);
    setInspectedMaterial(ref);
    const r = el.getBoundingClientRect();
    setHoveredPopover({
      ref,
      rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
    });
  }, []);

  const hideMaterialHover = useCallback(() => {
    setHoveredPopover(null);
    setHoverPoolPreview(null);
    setHoveredHighlightAction(null);
  }, []);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);
  // URL shares are handled once in App. This prompt is only for manually pasted codes.
  const [shareCode, setShareCode] = useState<string | null>(null);
  const [sharedPlan, setSharedPlan] = useState<SavedCraftPlanRecord | null>(null);
  useEffect(() => {
    setSharedPlan(null);
    if (!shareCode) return;
    let cancelled = false;
    void decodeCraftPlanShareCode(shareCode).then(plan => {
      if (cancelled) return;
      if (plan) setSharedPlan(plan);
      else {
        setShareCode(null);
        setStatusBanner({ ok: false, text: uiText(locale, '无效的方案分享码。', 'Invalid plan share code.', '無效的方案分享碼。') });
      }
    });
    return () => { cancelled = true; };
  }, [shareCode, locale]);
  const dismissShare = () => {
    setShareCode(null);
    setSharedPlan(null);
  };

  const [isCalculatingDelta, setIsCalculatingDelta] = useState(false);
  const [buildDelta, setBuildDelta] = useState<BuildDeltaPreview | null>(null);
  const [revealDeltas, setRevealDeltas] = useState<Record<number, RevealChoiceDelta>>({});
  const [poolBuildDeltas, setPoolBuildDeltas] = useState<PoolBuildDeltaSnapshot | null>(null);
  const poe2Tree = useMemo(() => getTreeForGame('poe2', build.tree.treeVersion), [build.tree.treeVersion]);
  const allocatedJewelSockets = useMemo(
    () => (poe2Tree ? listAllocatedPoe2JewelSockets(build, poe2Tree, locale) : []),
    [build, poe2Tree, locale],
  );
  const [selectedJewelSocketId, setSelectedJewelSocketId] = useState<number | undefined>(undefined);
  const handleFamilyBuildDeltas = useCallback(
    (snapshot: PoolBuildDeltaSnapshot | null) => {
      setPoolBuildDeltas(snapshot);
    },
    [],
  );

  // Lazy-load crafting data contracts on first visit
  useEffect(() => {
    if (ctx) {
      setLoadingData(false);
      return;
    }
    let cancelled = false;
    setLoadingData(true);
    void Promise.all([
      loadOfficialBaseItems('poe2', '/data'),
      loadOfficialItemMods('poe2', '/data'),
      loadOfficialCraftMeta('poe2', '/data'),
      loadOfficialPoe2Runes('/data'),
      loadOfficialUniques('poe2', '/data'),
    ]).then(() => {
      if (cancelled) return;
      const built = buildCraftDataContext();
      setCtx(built);
      setLoadingData(false);
    });
    return () => {
      cancelled = true;
    };
  }, [ctx]);

  // Lazily load PoE 2 anoint recipes when crafting an Amulet
  useEffect(() => {
    if (craftState?.itemClass !== 'Amulet' || anointRecipes) return;
    let active = true;
    void loadAnointRecipes('poe2')
      .then((recipes) => {
        if (active) setAnointRecipes(recipes);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [craftState?.itemClass, anointRecipes]);

  useEffect(() => {
    if (craftState?.itemClass !== 'Amulet') return;
    const tree = getTreeForGame('poe2', build.tree.treeVersion);
    if (Object.keys(tree.nodes).length >= MIN_ANOINT_TREE_NODES) return;
    let active = true;
    void loadOfficialTree('poe2', '/data', build.tree.treeVersion)
      .then(() => { if (active) setAnointTreeLoaded(n => n + 1); })
      .catch(() => {});
    return () => { active = false; };
  }, [craftState?.itemClass, build.tree.treeVersion, treeRevision]);

  const anointOptions = useMemo(() => {
    if (craftState?.itemClass !== 'Amulet' || !anointRecipes) return [];
    return getCraftAnointOptions(getTreeForGame('poe2', build.tree.treeVersion), anointRecipes);
  }, [craftState?.itemClass, anointRecipes, build.tree.treeVersion, treeRevision, anointTreeLoaded]);

  const applicableEndgameRunes = useMemo(
    () => (craftState ? getApplicableCraftRunes(craftState.itemClass, craftState) : []),
    [craftState],
  );

  const pickDefaultBaseForSlot = useCallback(
    (slot: EquipmentSlotId, dataCtx: CraftDataContext): string => {
      const equippedId = build.equipped[slot];
      const equipped = equippedId ? build.items[equippedId] : undefined;
      if (equipped && dataCtx.bases[equipped.baseName]) {
        return equipped.baseName;
      }
      const matching = Object.entries(dataCtx.bases)
        .filter(([enName, b]) => {
          const cls = b.itemClass ?? b.itemType;
          return Boolean(cls && isCraftableSimulatorBase(enName, b) && slotMatchesItemClass(slot, cls));
        })
        .sort((a, b) => (b[1].req?.level ?? 0) - (a[1].req?.level ?? 0));
      return matching[0]?.[0] ?? Object.keys(dataCtx.bases)[0] ?? 'Attuned Wand';
    },
    [build.equipped, build.items, slotMatchesItemClass],
  );

  const latestDraftRef = useRef<Draft | null>(null);
  // Consume handoff from ItemsTab or bootstrap initial item once `ctx` is ready
  useLayoutEffect(() => {
    if (!ctx || (craftState && !craftHandoff)) return;
    const equippedId = build.equipped[targetSlot];
    if (craftHandoff) latestDraftRef.current = null;
    const draft = bootstrapWorkbench(ctx, craftHandoff, targetSlot, equippedId ? build.items[equippedId] : undefined,
      pickDefaultBaseForSlot, setDraftFailed);
    if (craftHandoff) clearCraftHandoff();
    setTargetSlot(draft.targetSlot);
    setBaseCategory('slot');
    setSelectedBaseName(draft.selectedBaseName);
    setItemLevelInput(draft.itemLevelInput);
    setCraftState(draft.craftState);
    setHistoryPast(draftHistoryToSnapshots(draft));
    setHistoryFuture([]);
    setActiveOmenIds(draft.activeOmenIds);
    setConsumption(draft.consumption);
    setCraftLogs(draft.craftLogs);
    setGuidedSession(restoreGuidedSession(draft.guidedSession, draft.craftState, ctx));
  }, [ctx, craftHandoff, clearCraftHandoff, craftState, build.equipped, build.items, targetSlot, pickDefaultBaseForSlot]);

  // Capture only committed renders. Keep the last pending write available until teardown.
  const flushDraft = useCallback(() => {
    if (!latestDraftRef.current) return;
    const ok = writeCraftWorkbenchDraft(latestDraftRef.current);
    if (ok) latestDraftRef.current = null;
    setDraftFailed(!ok);
  }, []);
  useLayoutEffect(() => {
    if (!ctx || !craftState || craftHandoff) return;
    const recentHistory = historyPast.slice(-CRAFT_DRAFT_MAX_HISTORY);
    latestDraftRef.current = {
      targetSlot, selectedBaseName, itemLevelInput, craftState, activeOmenIds, consumption,
      // Bench logs are newest first, whereas storage trims from the beginning.
      craftLogs: craftLogs.slice(0, CRAFT_DRAFT_MAX_LOGS),
      historyPast: recentHistory.map(p => p.craftState),
      historyMetaPast: recentHistory.map(p => ({
        consumption: { ...p.consumption },
        targetSlot: p.targetSlot,
        activeOmenIds: [...p.activeOmenIds],
      })),
      guidedSession: toPersistedGuidedSessionRef(guidedSession),
    };
    const timer = window.setTimeout(flushDraft, 700);
    return () => window.clearTimeout(timer);
  }, [ctx, craftHandoff, targetSlot, selectedBaseName, itemLevelInput, craftState, activeOmenIds,
    consumption, craftLogs, historyPast, guidedSession, flushDraft]);
  useLayoutEffect(() => bindCraftDraftFlush(flushDraft), [flushDraft]);

  const commitNextState = useCallback(
    (
      next: CraftingItemState,
      log?: { en: string; zh: string; zhTw: string },
      usedMaterials?: Record<string, number>,
    ) => {
      if (next.pendingDesecration && !next.pendingDesecration.revealedChoices) {
        setPoolViewMode('desecrated');
        setPoolMinLevel(next.pendingDesecration.minLevel);
      }
      if (craftState) {
        setHistoryPast(p => [...p.slice(-49), { craftState, consumption, targetSlot, activeOmenIds }]);
        setHistoryFuture([]);
      }
      setRollSummary(null);
      setCraftState(next);
      if (usedMaterials && Object.keys(usedMaterials).length > 0) {
        setConsumption((prev) => {
          const copy = { ...prev };
          for (const [k, v] of Object.entries(usedMaterials)) {
            copy[k] = (copy[k] ?? 0) + v;
          }
          return copy;
        });
      }
      if (log) {
        setCraftLogs((prev) => [
          { id: Date.now() + Math.random(), ...log },
          ...prev.slice(0, 39),
        ]);
      }
    },
    [craftState, consumption, targetSlot, activeOmenIds],
  );

  function restoreSnapshot(point: WorkbenchSnapshot) {
    const cloned = cloneWorkbenchSnapshot(point);
    const item = cloned.craftState;
    setCraftState(item);
    setTargetSlot(cloned.targetSlot);
    setConsumption(cloned.consumption);
    setActiveOmenIds(cloned.activeOmenIds);
    setSelectedBaseName(item.baseName);
    setItemLevelInput(item.itemLevel);
    setRollSummary(null);
    if (guidedSession && !isGuidedSessionCompatible(guidedSession, item)) setGuidedSession(null);
  }

  function handleCraftUndo() {
    const prev = historyPast.at(-1);
    if (!prev || !craftState) return;
    setHistoryPast(p => p.slice(0, -1));
    setHistoryFuture(f => [{ craftState, consumption, targetSlot, activeOmenIds }, ...f.slice(0, 49)]);
    restoreSnapshot(prev);
    setStatusBanner({ ok: true, text: uiText(locale, '已撤销做装步骤', 'Undid crafting step', '已復原做裝步驟') });
  }

  function handleCraftRedo() {
    const next = historyFuture[0];
    if (!next || !craftState) return;
    setHistoryFuture(f => f.slice(1));
    setHistoryPast(p => [...p.slice(-49), { craftState, consumption, targetSlot, activeOmenIds }]);
    restoreSnapshot(next);
    setStatusBanner({ ok: true, text: uiText(locale, '已重做做装步骤', 'Redid crafting step', '已重做做裝步驟') });
  }

  const handleActionClick = useCallback(
    (action: CraftActionPayload) => {
      if (!ctx || !craftState) return;
      const res = applyCraftAction(craftState, action, activeOmenIds, ctx);
      if (!res.ok) {
        const msg =
          locale === 'en'
            ? res.logEn
            : locale === 'zh-TW'
              ? res.logZhTw
              : res.logZh;
        setStatusBanner({ ok: false, text: msg });
        return;
      }
      setStatusBanner(null);
      setActiveOmenIds(res.remainingOmenIds);
      if (res.nextState.baseName !== craftState.baseName) {
        setSelectedBaseName(res.nextState.baseName);
        setItemLevelInput(res.nextState.itemLevel);
      }
      commitNextState(
        res.nextState,
        { en: res.logEn, zh: res.logZh, zhTw: res.logZhTw },
        res.consumedMaterials,
      );
    },
    [ctx, craftState, activeOmenIds, locale, commitNextState],
  );

  const baseIndex = useMemo(() => ctx ? indexCraftBases(ctx, locale) : [], [ctx, locale]);
  const filteredBases = useMemo(() => uniqueMode && ctx ? searchCraftUniques(ctx, locale, baseSearch) : filterCraftBases(baseIndex, baseSearch,
    cls => baseCategory === 'slot' ? slotMatchesItemClass(targetSlot, cls) : categoryMatchesItemClass(baseCategory, cls)),
  [baseIndex, baseCategory, targetSlot, baseSearch, slotMatchesItemClass, uniqueMode, ctx, locale]);

  useEffect(() => {
    setBaseHighlightIdx(0);
  }, [baseSearch, baseDropdownOpen, uniqueMode, baseCategory]);

  useEffect(() => {
    if (!baseDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (baseComboboxRef.current && !baseComboboxRef.current.contains(e.target as Node)) {
        setBaseDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    requestAnimationFrame(() => baseSearchInputRef.current?.focus());
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [baseDropdownOpen]);

  const handleSelectBaseFromCombobox = useCallback(
    (enName: string, unique?: CompactUniqueEntry) => {
      if (!ctx) return;
      if (unique) {
        const fresh = createUniqueCraftingItem(unique, ctx, { itemLevel: itemLevelInput });
        if (fresh.slotType !== 'Any' && !slotMatchesItemClass(targetSlot, fresh.itemClass)) setTargetSlot(inferSlot(fresh.slotType));
        setSelectedBaseName(fresh.baseName);
        setItemLevelInput(fresh.itemLevel);
        setGuidedSession(null);
        setActiveOmenIds([]);
        setBaseDropdownOpen(false);
        setBaseSearch('');
        setMaterialTab('currency');
        setStatusBanner(null);
        commitNextState(fresh, {
          en: unique.en, zh: unique.zh ?? unique.en, zhTw: uniqueLabel(unique.en, unique.zh, unique.zhTw, 'zh-TW'),
        });
        return;
      }
      const entry = ctx.bases[enName];
      if (!entry) return;
      const itemClass = entry.itemClass ?? entry.itemType ?? '';
      let nextSlot = targetSlot;
      if (itemClass && itemClass !== 'Jewel' && !slotMatchesItemClass(targetSlot, itemClass)) {
        const inferred = CRAFTABLE_SLOTS.find((s) => defaultSlotMatchesItemClass(s, itemClass));
        if (inferred) {
          nextSlot = inferSlot(inferred);
          setTargetSlot(nextSlot);
        }
      }
      const fresh = createBlankCraftingItem(enName, ctx, {
        itemLevel: itemLevelInput,
        rarity: 'NORMAL',
        slotType: nextSlot,
      });
      setSelectedBaseName(enName);
      setActiveOmenIds([]);
      if (guidedSession && !isGuidedSessionCompatible(guidedSession, fresh)) {
        setGuidedSession(null);
      }
      setBaseDropdownOpen(false);
      setBaseSearch('');
      commitNextState(fresh, {
        en: `Created new ilvl ${fresh.itemLevel} ${enName} (NORMAL).`,
        zh: `新建物等 ${fresh.itemLevel} 底材：${formatBaseDisplayName(enName, 'zh-CN')}（普通）。`,
        zhTw: `新建物等 ${fresh.itemLevel} 基底：${formatBaseDisplayName(enName, 'zh-TW')}（普通）。`,
      });
    },
    [ctx, targetSlot, itemLevelInput, commitNextState, inferSlot, slotMatchesItemClass, guidedSession],
  );

  const handleStartNewBase = useCallback(
    (baseOverride?: string, rarity: 'NORMAL' | 'MAGIC' | 'RARE' = 'NORMAL') => {
      if (!ctx) return;
      const targetBase = baseOverride ?? selectedBaseName;
      if (!ctx.bases[targetBase]) return;
      const fresh = createBlankCraftingItem(targetBase, ctx, {
        itemLevel: itemLevelInput,
        rarity,
        slotType: targetSlot,
      });
      setSelectedBaseName(targetBase);
      setActiveOmenIds([]);
      if (guidedSession && !isGuidedSessionCompatible(guidedSession, fresh)) {
        setGuidedSession(null);
      }
      commitNextState(fresh, {
        en: `Created new ilvl ${fresh.itemLevel} ${targetBase} (${rarity}).`,
        zh: `新建物等 ${fresh.itemLevel} 底材：${formatBaseDisplayName(targetBase, 'zh-CN')}（${rarity === 'NORMAL' ? '普通' : rarity === 'MAGIC' ? '魔法' : '稀有'}）。`,
        zhTw: `新建物等 ${fresh.itemLevel} 基底：${formatBaseDisplayName(targetBase, 'zh-TW')}（${rarity === 'NORMAL' ? '普通' : rarity === 'MAGIC' ? '魔法' : '稀有'}）。`,
      });
    },
    [ctx, selectedBaseName, itemLevelInput, targetSlot, commitNextState, guidedSession],
  );

  const handleCloneEquipped = useCallback(() => {
    if (!ctx) return;
    const eqId = build.equipped[targetSlot];
    const eqItem = eqId ? build.items[eqId] : undefined;
    if (!eqItem) {
      setStatusBanner({
        ok: false,
        text: uiText(locale, '当前槽位尚未穿戴装备，已为您创建空白底材。', 'Selected slot is empty; created a blank base instead.', '目前欄位尚未穿戴裝備，已為您建立空白基底。'),
      });
      const defBase = pickDefaultBaseForSlot(targetSlot, ctx);
      handleStartNewBase(defBase, 'NORMAL');
      return;
    }
    const imported = importCoreItemToCrafting(eqItem, ctx);
    setSelectedBaseName(imported.baseName);
    setItemLevelInput(imported.itemLevel);
    setActiveOmenIds([]);
    if (guidedSession && !isGuidedSessionCompatible(guidedSession, imported)) {
      setGuidedSession(null);
    }
    setStatusBanner({
      ok: true,
      text: uiText(locale, `已从槽位「${getSlotLabel(locale, targetSlot)}」克隆装备至做装台。`, `Cloned item from ${getSlotLabel(locale, targetSlot)} into the Crafting Bench.`, `已從欄位「${getSlotLabel(locale, targetSlot)}」複製裝備至做裝台。`),
    });
    commitNextState(imported, {
      en: `Cloned equipped item from ${targetSlot}.`,
      zh: `从已穿戴槽位克隆了装备：${formatBaseDisplayName(imported.baseName, 'zh-CN')}`,
      zhTw: `從已穿戴欄位複製了裝備：${formatBaseDisplayName(imported.baseName, 'zh-TW')}`,
    });
  }, [ctx, build.equipped, build.items, targetSlot, locale, pickDefaultBaseForSlot, handleStartNewBase, commitNextState, guidedSession]);

  const isSlotCompatible = useMemo(() => {
    if (!craftState) return false;
    return craftState.itemClass === 'Jewel' || slotMatchesItemClass(targetSlot, craftState.itemClass);
  }, [craftState, targetSlot, slotMatchesItemClass]);

  // Core Item representation for live `@webpob/calc` Worker evaluation & PoB export
  const exportedCoreItem = useMemo(() => {
    if (!craftState || craftState.destroyed) return null;
    return exportCraftingItemToCore({
      ...craftState,
      slotType: isSlotCompatible ? targetSlot : craftState.slotType,
    });
  }, [craftState, targetSlot, isSlotCompatible]);

  const comparison = useMemo(() => {
    const activeWeaponSet = getWeaponSetForSlot(targetSlot) ?? build.activeWeaponSet;
    const baseline = activeWeaponSet === build.activeWeaponSet ? build : { ...build, activeWeaponSet };
    return { baseline, slot: weaponComparisonSlot(baseline, targetSlot) };
  }, [build, targetSlot]);

  const resolved = useMemo(() => exportedCoreItem ? resolveItemEffectiveStats(exportedCoreItem, 'poe2') : null,
    [exportedCoreItem]);
  const weapon = resolved?.weaponStats;
  const weaponDps = weapon && craftWeaponDps(weapon);

  // Live Character Build Delta via `@webpob/calc` Web Worker (supports both gear slots and allocated Jewel sockets)
  useEffect(() => {
    setSelectedJewelSocketId((prev) => {
      if (prev !== undefined && allocatedJewelSockets.some((s) => s.nodeId === prev)) return prev;
      const eligible = exportedCoreItem && craftState?.itemClass === 'Jewel'
        ? allocatedJewelSockets.find((s) => canSocketPoe2JewelInNode(s.nodeId, exportedCoreItem, poe2Tree ?? undefined))
        : undefined;
      return (eligible ?? allocatedJewelSockets[0])?.nodeId;
    });
  }, [allocatedJewelSockets, exportedCoreItem, craftState?.itemClass, poe2Tree]);

  const jewelSimBuild = useMemo(() => {
    if (craftState?.itemClass !== 'Jewel' || !exportedCoreItem || selectedJewelSocketId == null || !poe2Tree) return null;
    const next = buildCraftComparisonBuild(build, comparison.slot, exportedCoreItem, selectedJewelSocketId, poe2Tree);
    return next === build ? null : next;
  }, [craftState?.itemClass, exportedCoreItem, selectedJewelSocketId, poe2Tree, build, comparison.slot]);
  const isJewelSocketCompatible = Boolean(jewelSimBuild);
  const canEvaluateJewelDelta = craftState?.itemClass === 'Jewel' && isJewelSocketCompatible;
  const canEvaluateBuildDelta = Boolean(
    ctx && exportedCoreItem && craftState && !craftState.destroyed &&
    (craftState.itemClass === 'Jewel' ? canEvaluateJewelDelta : isSlotCompatible),
  );
  useEffect(() => {
    if (!canEvaluateBuildDelta || !ctx || !exportedCoreItem || !craftState) {
      setIsCalculatingDelta(false);
      setBuildDelta(null);
      return;
    }
    let cancelled = false;
    const isJewel = craftState.itemClass === 'Jewel';
    const baseBuild = isJewel ? build : comparison.baseline;
    const simBuild = isJewel
      ? jewelSimBuild!
      : craftPreviewBuild(comparison.baseline, comparison.slot, exportedCoreItem);
    setIsCalculatingDelta(true);
    void Promise.all([
      baseBuild === build ? calc : calculateBuildInWorker(baseBuild, locale),
      calculateBuildInWorker(simBuild, locale),
    ]).then(([baseCalc, nextCalc]) => {
        if (cancelled) return;
        const baseDps = baseCalc.offence.fullDps ?? baseCalc.offence.totalDps;
        const simDps = nextCalc.offence.fullDps ?? nextCalc.offence.totalDps;
        const dpsDelta = simDps - baseDps;
        const dpsDeltaPct = baseDps > 0 ? (dpsDelta / baseDps) * 100 : 0;
        const ehpDelta = nextCalc.defence.effectiveHitPool - baseCalc.defence.effectiveHitPool;
        const ehpDeltaPct =
          baseCalc.defence.effectiveHitPool > 0
            ? (ehpDelta / baseCalc.defence.effectiveHitPool) * 100
            : 0;
        setBuildDelta({
          resistances: craftResistanceDeltas(baseCalc.defence, nextCalc.defence),
          shortfalls: craftAttributeShortfalls(simBuild, nextCalc.defence, ctx.bases),
          dpsDelta,
          dpsDeltaPct,
          ehpDelta,
          ehpDeltaPct,
          lifeDelta: nextCalc.defence.life - baseCalc.defence.life,
          esDelta: nextCalc.defence.energyShield - baseCalc.defence.energyShield,
          manaDelta: nextCalc.defence.mana - baseCalc.defence.mana,
          spiritDelta: (nextCalc.defence.spirit ?? 0) - (baseCalc.defence.spirit ?? 0),
        });
      })
      .catch(() => {
        if (!cancelled) setBuildDelta(null);
      })
      .finally(() => {
        if (!cancelled) setIsCalculatingDelta(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canEvaluateBuildDelta, ctx, exportedCoreItem, craftState, build, comparison, jewelSimBuild, calc, locale]);

  // Batch DPS/EHP evaluation for all 3 Well of Souls Desecration Reveal choices!
  useEffect(() => {
    const choices = craftState?.pendingDesecration?.revealedChoices;
    if (!choices || choices.length === 0 || !canEvaluateBuildDelta || !craftState) {
      setRevealDeltas({});
      return;
    }
    let cancelled = false;
    const isJewel = craftState.itemClass === 'Jewel';
    const baseBuild = isJewel ? build : comparison.baseline;
    const batch = choices.flatMap((choice, idx) => {
      const candidateState: CraftingItemState = {
        ...craftState,
        pendingDesecration: undefined,
        prefixes: choice.side === 'P' ? [...craftState.prefixes, choice] : craftState.prefixes,
        suffixes: choice.side === 'S' ? [...craftState.suffixes, choice] : craftState.suffixes,
      };
      const candidateCore = exportCraftingItemToCore({ ...candidateState, slotType: targetSlot });
      const candidateBuild = isJewel
        ? buildCraftComparisonBuild(baseBuild, comparison.slot, candidateCore, selectedJewelSocketId, poe2Tree)
        : craftPreviewBuild(baseBuild, comparison.slot, candidateCore);
      return isJewel && candidateBuild === baseBuild ? [] : [{ key: String(idx), build: candidateBuild }];
    });
    if (!batch.length) {
      setRevealDeltas({});
      return;
    }
    setRevealDeltas({});
    batch.push({ key: 'baseline', build: baseBuild });
    void calculateBatchInWorker(batch, locale)
      .then((outputs) => {
        if (cancelled) return;
        const baseCalc = outputs.baseline!;
        const baseDps = baseCalc.offence.fullDps ?? baseCalc.offence.totalDps;
        const nextMap: Record<number, RevealChoiceDelta> = {};
        choices.forEach((_, idx) => {
          const out = outputs[String(idx)];
          if (!out) return;
          const simDps = out.offence.fullDps ?? out.offence.totalDps;
          const dpsDelta = simDps - baseDps;
          nextMap[idx] = {
            dpsDelta,
            dpsDeltaPct: baseDps > 0 ? (dpsDelta / baseDps) * 100 : 0,
            ehpDelta: out.defence.effectiveHitPool - baseCalc.defence.effectiveHitPool,
          };
        });
        setRevealDeltas(nextMap);
      })
      .catch(() => {
        if (!cancelled) setRevealDeltas({});
      });
    return () => {
      cancelled = true;
    };
  }, [craftState, canEvaluateBuildDelta, build, comparison, targetSlot, locale, selectedJewelSocketId, poe2Tree]);

  // Live Item-Card visual affix highlighting on hovered/inspected material
  const activeInspectRef = hoveredHighlightAction ?? hoveredPopover?.ref ?? (inspectOnlyMode ? inspectedMaterial : null);
  const hoveredAffixHighlights = useMemo<Record<string, AffixHoverHighlight>>(
    () => (ctx && craftState ? computeHoveredAffixHighlights(craftState, activeInspectRef, activeOmenIds, ctx) : {}),
    [ctx, craftState, activeInspectRef, activeOmenIds],
  );
  const endgameBuildDeltaContext = useMemo(
    () => ({
      baseline: craftState?.itemClass === 'Jewel' ? build : comparison.baseline,
      slot: comparison.slot,
      isSlotCompatible,
      jewelSocketNodeId: selectedJewelSocketId,
      tree: poe2Tree ?? undefined,
    }),
    [craftState?.itemClass, build, comparison.baseline, comparison.slot, isSlotCompatible, selectedJewelSocketId, poe2Tree],
  );

  // Compatible Essences for the current item (uses PoE 2 1.0 itemClass/subType/tag normalization)
  const filteredEssences = useMemo(() => {
    if (!ctx || !craftState) return [];
    const q = essenceSearch.trim().toLowerCase();
    const baseEntry = ctx.bases[craftState.baseName];
    const baseTags = baseEntry?.tags ?? baseEntry?.craftTags;
    return ctx.essences.filter((ess) => {
      const isReplace = ess.tier === 'perfect' || ess.tier === 'corrupted';
      if (essenceTierFilter === 'upgrade' && isReplace) return false;
      if (essenceTierFilter === 'replace' && !isReplace) return false;
      const resolvedModId = resolveEssenceModIdForItem(
        ess,
        craftState.itemClass,
        craftState.subType,
        baseTags,
      );
      const supportsSlot =
        ess.id === 'CurrencyCorruptedEssenceAbyss' ||
        Boolean(resolvedModId && ctx.modById.has(resolvedModId));
      if (!supportsSlot) return false;
      if (!q) return true;
      return (
        ess.en.toLowerCase().includes(q) ||
        (ess.zh ?? '').toLowerCase().includes(q) ||
        (ess.zhTw ?? '').toLowerCase().includes(q)
      );
    });
  }, [ctx, craftState, essenceTierFilter, essenceSearch]);

  const handleToggleFractureAffix = useCallback(
    (uid: string) => {
      if (!craftState) return;
      const toggleList = (list: CraftedAffixInstance[]) =>
        list.map((a) => {
          if (a.uid === uid) return { ...a, isFractured: !a.isFractured };
          // Only 1 fractured affix allowed on an item in PoE 2
          return { ...a, isFractured: false };
        });
      const alreadyFrac = [...craftState.prefixes, ...craftState.suffixes].find((a) => a.uid === uid)?.isFractured;
      const next: CraftingItemState = {
        ...craftState,
        prefixes: alreadyFrac
          ? craftState.prefixes.map((a) => (a.uid === uid ? { ...a, isFractured: false } : a))
          : toggleList(craftState.prefixes),
        suffixes: alreadyFrac
          ? craftState.suffixes.map((a) => (a.uid === uid ? { ...a, isFractured: false } : a))
          : toggleList(craftState.suffixes),
      };
      commitNextState(next);
    },
    [craftState, commitNextState],
  );

  const handleRemoveSingleAffix = useCallback(
    (uid: string) => {
      if (!craftState) return;
      const next: CraftingItemState = {
        ...craftState,
        prefixes: craftState.prefixes.filter((p) => p.uid !== uid),
        suffixes: craftState.suffixes.filter((s) => s.uid !== uid),
      };
      commitNextState(next);
    },
    [craftState, commitNextState],
  );

  const handleDirectSandboxAddMod = useCallback(
    (mod: CompactItemModEntry, tierRank: number) => {
      if (!craftState) return;
      const side: 'P' | 'S' = mod.t === 'S' ? 'S' : 'P';
      const nextRarity =
        craftState.rarity === 'NORMAL'
          ? 'MAGIC'
          : craftState.rarity === 'MAGIC' &&
              ((side === 'P' && craftState.prefixes.length >= 1) ||
                (side === 'S' && craftState.suffixes.length >= 1))
            ? 'RARE'
            : craftState.rarity;
      const upgraded = { ...craftState, rarity: nextRarity as 'MAGIC' | 'RARE' };
      const caps = getAffixCapacities(upgraded);
      if (side === 'P' && upgraded.prefixes.length >= caps.maxPrefixes) {
        setStatusBanner({
          ok: false,
          text: uiText(locale, '前缀位置已满，请先移除一条前缀。', 'Prefix slots are full.', '前綴位置已滿，請先移除一條前綴。'),
        });
        return;
      }
      if (side === 'S' && upgraded.suffixes.length >= caps.maxSuffixes) {
        setStatusBanner({
          ok: false,
          text: uiText(locale, '后缀位置已满，请先移除一条后缀。', 'Suffix slots are full.', '後綴位置已滿，請先移除一條後綴。'),
        });
        return;
      }
      const inst = instantiateRolledMod(mod, side, Math.random, {
        tierRank,
        isCrafted: poolViewMode === 'essence' || mod.p === 'alloy',
        isFractured: mod.id === 'EssenceBreach',
        isDesecrated: poolViewMode === 'desecrated' || mod.p === 'desecrated',
      });
      const finalState: CraftingItemState = {
        ...upgraded,
        prefixes: side === 'P' ? [...upgraded.prefixes, inst] : upgraded.prefixes,
        suffixes: side === 'S' ? [...upgraded.suffixes, inst] : upgraded.suffixes,
      };
      setStatusBanner(null);
      commitNextState(finalState, {
        en: `Sandbox added T${tierRank}: ${inst.enLines[0]}`,
        zh: `手动指定添加 T${tierRank}：${inst.zhLines[0]}`,
        zhTw: `手動指定添加 T${tierRank}：${inst.zhTwLines[0]}`,
      });
    },
    [craftState, locale, commitNextState, poolViewMode],
  );

  const handleEquipToBuild = useCallback(() => {
    if (!exportedCoreItem || !craftState || craftState.destroyed) return;
    if (craftState.itemClass !== 'Jewel' && !isSlotCompatible) {
      setStatusBanner({
        ok: false,
        text: uiText(
          locale,
          `当前装备类型（${formatItemClassLabel(craftState.itemClass, locale)}）与目标槽位「${getSlotLabel(locale, targetSlot)}」不兼容，请切换对应底材或槽位。`,
          `Current item class (${formatItemClassLabel(craftState.itemClass, locale)}) is incompatible with ${getSlotLabel(locale, targetSlot)}. Switch slot or base first.`,
          `目前裝備類型（${formatItemClassLabel(craftState.itemClass, locale)}）與目標欄位「${getSlotLabel(locale, targetSlot)}」不相容，請切換對應基底或欄位。`,
        ),
      });
      return;
    }
    const freshItem = {
      ...exportedCoreItem,
      id: `crafted_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    };
    addItem(freshItem, craftState.itemClass === 'Jewel' ? undefined : targetSlot);
    setStatusBanner({
      ok: true,
      text:
        craftState.itemClass === 'Jewel'
          ? uiText(locale, '已存入当前 BD 装备库（可在天赋树珠宝孔镶嵌）！', 'Saved crafted Jewel to Build Stash!', '已存入目前 BD 裝備庫（可在天賦樹珠寶孔鑲嵌）！')
          : uiText(
              locale,
              `已穿戴至槽位「${getSlotLabel(locale, targetSlot)}」，角色面板已同步更新！`,
              `Equipped crafted item to ${getSlotLabel(locale, targetSlot)}!`,
              `已穿戴至欄位「${getSlotLabel(locale, targetSlot)}」，角色面板已同步更新！`,
            ),
    });
  }, [exportedCoreItem, craftState, isSlotCompatible, addItem, targetSlot, locale]);

  const handleCopyItemText = useCallback(() => {
    if (!exportedCoreItem) return;
    const pobText = formatItemToPobText(exportedCoreItem, 'poe2');
    void navigator.clipboard?.writeText(pobText);
    setStatusBanner({
      ok: true,
      text: uiText(locale, '已复制 PoB2 标准物品文本到剪贴板！', 'Copied PoB2 item text to clipboard!', '已複製 PoB2 標準物品文字到剪貼簿！'),
    });
  }, [exportedCoreItem, locale]);

  useEffect(() => {
    if (!ctx || !craftState) return;
    const modalOpen = pasteModalOpen || guideModalOpen || formulaModalOpen || Boolean(routeModalOpen);
    const ignoreInput = (event: Event) => {
      const target = event.target;
      return event.defaultPrevented || (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable));
    };
    const ignoreDialog = () => modalOpen || Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if ((key !== 'z' && key !== 'y') || ignoreInput(event)) return;
      if (ignoreDialog() || saveName !== null) {
        // Keep workbench modals and inline save form from leaking Ctrl+Z/Y to App build history.
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      // App also binds these keys for build history. Only change workbench history here.
      event.stopPropagation();
      if (key === 'z' && !event.shiftKey) handleCraftUndo();
      else handleCraftRedo();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (ignoreInput(event) || ignoreDialog() || saveName !== null) return;
      const text = event.clipboardData?.getData('text') ?? '';
      const preview = readQuickCraftPaste(text, locale, ctx);
      if (!preview) return;
      event.preventDefault();
      setQuickPaste(preview);
      setBaseDropdownOpen(false);
      workbenchRef.current?.scrollTo({ top: 0 });
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('paste', onPaste);
    };
  });

  const handleConfirmPasteImport = (parsed: Item, route = false) => {
    if (!ctx) return;
    const imported = importCoreItemToCrafting(parsed, ctx);
    setActiveOmenIds([]);
    setSelectedBaseName(imported.baseName);
    setItemLevelInput(imported.itemLevel);
    if (guidedSession && !isGuidedSessionCompatible(guidedSession, imported)) {
      setGuidedSession(null);
    }
    if (parsed.slotType !== 'Any' && !slotMatchesItemClass(targetSlot, imported.itemClass)) {
      const slot = parsed.slotType.startsWith('Flask ') ? naturalPoe2FlaskSlot(parsed) ?? parsed.slotType : parsed.slotType;
      setTargetSlot(inferSlot(slot));
    }
    commitNextState(imported, {
      en: `Imported pasted item: ${imported.baseName}`,
      zh: `成功粘贴导入装备：${formatBaseDisplayName(imported.baseName, 'zh-CN')}`,
      zhTw: `成功貼上匯入裝備：${formatBaseDisplayName(imported.baseName, 'zh-TW')}`,
    });
    setPasteModalOpen(false);
    setQuickPaste(null);
    setMobilePane('item');
    if (route) {
      setPlannerInitialSavedPlan(null);
      setPlannerInitialRecipe(null);
      setRouteModalOpen(true);
    }
    setPasteText('');
    setStatusBanner({
      ok: true,
      text: uiText(locale, '已成功解析游戏内装备并载入做装台！', 'Imported pasted item into Crafting Bench!', '已成功解析遊戲內裝備並載入做裝台！'),
    });
  };

  const buildGuidedStartingBase = useCallback(
    (goal: CraftRouteGoal, route: SolvedCraftRoute): CraftingItemState | null => {
      if (!ctx) return null;
      const fresh = createGuidedBase(goal, route, ctx);
      if (fresh && fresh.slotType !== 'Any') {
        fresh.slotType = slotMatchesItemClass(targetSlot, fresh.itemClass) ? targetSlot : inferSlot(fresh.slotType);
      }
      return fresh;
    },
    [ctx, targetSlot, inferSlot, slotMatchesItemClass],
  );

  const handleStartGuidedRoute = useCallback(
    (goal: CraftRouteGoal, route: SolvedCraftRoute, prepareStartingBase: boolean) => {
      if (!ctx) return;
      const baseMatches = Boolean(craftState && craftState.baseName === goal.baseName && craftState.itemLevel === goal.itemLevel);
      if (route.strategyId === 'current_item_start' && goal.startingItem && goal.startingItem !== craftState) {
        commitNextState(goal.startingItem);
        setHistoryFuture([]);
        setConsumption(plannerInitialSavedPlan?.consumption ?? {});
        if (goal.startingItem.slotType !== 'Any') setTargetSlot(goal.startingItem.slotType);
      } else if ((prepareStartingBase || !baseMatches) && route.strategyId !== 'current_item_start') {
        const fresh = buildGuidedStartingBase(goal, route);
        if (!fresh) {
          setStatusBanner({ ok: false, text: uiText(locale,
            '无法准备符合路线要求的起始底材。', 'Unable to prepare the required starting base.', '無法準備符合路線需求的起始基底。') });
          return;
        }
        if (fresh.slotType !== 'Any') setTargetSlot(fresh.slotType);
        commitNextState(fresh, {
          en: `Loaded Guided Route: ${route.titleEn}`,
          zh: `载入跟练路线：${route.titleZh}`,
          zhTw: `載入跟練路線：${route.titleZhTw}`,
        });
      }
      setSelectedBaseName(goal.baseName);
      setItemLevelInput(goal.itemLevel);
      setGuidedSession({ goal, route });
      setRouteModalOpen(false);
      setPlannerInitialRecipe(null);
      setActiveOmenIds([]);
    },
    [ctx, craftState, buildGuidedStartingBase, commitNextState, locale, plannerInitialSavedPlan],
  );

  const handleLoadFormulaStarter = useCallback(
    (recipe: CraftFormulaRecipe) => {
      if (!ctx) return;
      const slotMap: Record<CraftFormulaRecipe['slot'], EquipmentSlotId> = {
        Amulet: 'Amulet',
        Ring: 'Ring 1',
        Weapon: inferSlot('Weapon 1'),
        Boots: 'Boots',
        Helmet: 'Helmet',
        BodyArmour: 'Body Armour',
        Gloves: 'Gloves',
        Belt: 'Belt',
        Shield: 'Weapon 2',
        Quiver: 'Weapon 2',
        Jewel: targetSlot,
      };
      const starter = createFormulaStarterItem(recipe, ctx);
      const nextSlot = slotMap[recipe.slot];
      starter.slotType = nextSlot;
      setTargetSlot(nextSlot);
      setBaseCategory('slot');
      setSelectedBaseName(starter.baseName);
      setItemLevelInput(starter.itemLevel);
      setGuidedSession(null);
      setActiveOmenIds([]);
      setFormulaModalOpen(false);
      commitNextState(starter, {
        en: `Loaded Formula Starter: ${recipe.titleEn}`,
        zh: `已载入公式化起手底材：${recipe.titleZh}`,
        zhTw: `已載入公式化起手基底：${recipe.titleZhTw}`,
      });
      setStatusBanner({
        ok: true,
        text: uiText(
          locale,
          `已载入「${recipe.titleZh}」起手胚子（iLvl ${recipe.recommendedIlvl}），可直接开始模拟操作。`,
          `Loaded "${recipe.titleEn}" starter (iLvl ${recipe.recommendedIlvl}) onto workbench.`,
          `已載入「${recipe.titleZhTw}」起手胚子（iLvl ${recipe.recommendedIlvl}），可直接開始模擬操作。`,
        ),
      });
    },
    [ctx, inferSlot, commitNextState, locale],
  );

  const handleOpenFormulaInPlanner = useCallback((recipe: CraftFormulaRecipe) => {
    setPlannerInitialSavedPlan(null);
    setPlannerInitialRecipe(recipe);
    setFormulaModalOpen(false);
    setRouteModalOpen(true);
  }, []);

  const handleExecuteHinekora = useCallback(
    (outcome: HinekoraPreviewOutcome, seed: number) => {
      if (!ctx || !craftState || !outcome.valid) return;
      const res = executeHinekoraOutcome(craftState, ctx, outcome, seed, activeOmenIds);
      if (!res.ok) {
        const msg = locale === 'en' ? res.logEn : locale === 'zh-TW' ? res.logZhTw : res.logZh;
        setStatusBanner({ ok: false, text: msg });
        return;
      }
      setStatusBanner(null);
      setActiveOmenIds(res.remainingOmenIds);
      commitNextState(
        res.nextState,
        { en: res.logEn, zh: res.logZh, zhTw: res.logZhTw },
        res.consumedMaterials,
      );
    },
    [ctx, craftState, activeOmenIds, locale, commitNextState],
  );

  const handleLoadRecombinedItem = useCallback(
    (nextItem: CraftingItemState, consumed?: Record<string, number>) => {
      setGuidedSession(null);
      setSelectedBaseName(nextItem.baseName);
      setItemLevelInput(nextItem.itemLevel);
      setStatusBanner({
        ok: true,
        text: uiText(
          locale,
          '已将重组产物载入工作台，可继续后续做装。',
          'Loaded recombined item onto workbench.',
          '已將重組產物載入工作台，可繼續後續做裝。',
        ),
      });
      commitNextState(nextItem, {
        en: 'Loaded Recombined Item onto workbench',
        zh: '已将重组产物载入工作台',
        zhTw: '已將重組產物載入工作台',
      }, consumed);
    },
    [locale, commitNextState],
  );

  const handleExecuteGuidedStep = useCallback(() => {
    if (!ctx || !craftState || !guidedSession) return;
    if (!isGuidedSessionCompatible(guidedSession, craftState)) {
      setGuidedSession(null);
      return;
    }
    const advice = adviseLiveNextStep(craftState, guidedSession.route, guidedSession.goal, ctx);
    const spec = advice.recommendedSpec;
    if (!spec) return;

    if (spec.kind === 'reset_base') {
      if ((spec.materialsPerAttempt.OrbofAnnulment ?? 0) > 0) {
        setMaterialTab('currency');
        const res = applyCraftAction(craftState, { kind: 'currency', id: 'OrbofAnnulment' }, [], ctx);
        if (!res.ok) {
          const msg = locale === 'en' ? res.logEn : locale === 'zh-TW' ? res.logZhTw : res.logZh;
          setStatusBanner({ ok: false, text: msg });
          return;
        }
        setStatusBanner(null);
        setActiveOmenIds(res.remainingOmenIds);
        commitNextState(
          res.nextState,
          { en: res.logEn, zh: res.logZh, zhTw: res.logZhTw },
          res.consumedMaterials,
        );
        return;
      }
      const fresh = buildGuidedStartingBase(guidedSession.goal, guidedSession.route);
      if (fresh) {
        if (fresh.slotType !== 'Any') setTargetSlot(fresh.slotType);
        setActiveOmenIds([]);
        commitNextState(
          fresh,
          {
            en: 'Guided Reset: Restarted from clean route base.',
            zh: '跟练回退：已按最优策略重置回起始底材重新起手。',
            zhTw: '跟練回退：已按最優策略重置回起始基底重新起手。',
          },
          spec.materialsPerAttempt,
        );
      }
      return;
    }

    if (!spec.action) return;
    if (spec.action.kind === 'currency') setMaterialTab('currency');
    else if (spec.action.kind === 'essence') setMaterialTab('essence');
    else if (spec.action.kind === 'bone') setMaterialTab('desecrate');
    else if (spec.action.kind === 'catalyst' || spec.action.kind === 'flux') {
      setMaterialTab('catalyst_flux');
    }

    // Marks, reforging and alloys have separate panels. Preserve the live target UID and every paired Omen.
    const res = applyCraftAction(craftState, spec.action, spec.omenIds, ctx);
    if (!res.ok) {
      setActiveOmenIds(spec.omenIds);
      const msg = locale === 'en' ? res.logEn : locale === 'zh-TW' ? res.logZhTw : res.logZh;
      setStatusBanner({ ok: false, text: msg });
      return;
    }
    setStatusBanner(null);
    setActiveOmenIds(res.remainingOmenIds);
    commitNextState(
      res.nextState,
      { en: res.logEn, zh: res.logZh, zhTw: res.logZhTw },
      res.consumedMaterials,
    );
  }, [ctx, craftState, guidedSession, buildGuidedStartingBase, locale, commitNextState]);

  function applyPreparedPlan({ plan, item: starter, session }: PreparedCraftPlan) {
    const slot = plan.slot !== 'Any' && craftableSlots.includes(plan.slot) ? plan.slot : undefined;
    const item = plan.mode === 'route' && slot && slotMatchesItemClass(slot, starter.itemClass)
      ? { ...starter, slotType: slot } : starter;
    if (slot && (plan.mode === 'workbench' || slotMatchesItemClass(slot, item.itemClass))) setTargetSlot(slot);
    else if (plan.mode === 'route' && item.slotType !== 'Any') setTargetSlot(inferSlot(item.slotType));
    setCraftState(item);
    setSelectedBaseName(item.baseName);
    setItemLevelInput(item.itemLevel);
    setGuidedSession(session);
    setActiveOmenIds([]);
    setRollSummary(null);
    setPinnedTargets([]);
    setConsumption(plan.consumption ?? {});
    setHistoryPast([]);
    setHistoryFuture([]);
    setCraftLogs([]);
    setFormulaModalOpen(false);
    setSaveName(null);
    setMobilePane('item');
    setStatusBanner({ ok: true, text: uiText(locale, `已载入方案「${plan.name}」。`, `Loaded “${plan.name}”.`, `已載入方案「${plan.name}」。`) });
  }
  useLayoutEffect(() => {
    if (!acceptedShare || !ctx || !craftState || craftHandoff) return;
    applyPreparedPlan(acceptedShare);
    dismissShare();
    onShareLoaded?.();
  }, [acceptedShare, ctx, craftState, craftHandoff, onShareLoaded]);

  const validCurrencyIds = useMemo(() => new Set(ctx && craftState ? craftingCurrencies(ctx)
    .filter(cur => validateCraftAction(craftState, { kind: 'currency', id: cur.id }, activeOmenIds, ctx).valid)
    .map(cur => cur.id) : []), [craftState, ctx, activeOmenIds]);
  const relevantOmenIds = useMemo(() => new Set(ctx && craftState ? ctx.meta.omens
    .filter(omen => isOmenRelevantToItem(omen, craftState, ctx)).map(omen => omen.id) : []), [craftState, ctx]);

  if (loadingData || !ctx || !craftState) {
    return (
      <div className="h-full w-full flex items-center justify-center gap-2 text-xs text-zinc-400">
        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
        <span>
          {uiText(
            locale,
            '正在加载流放之路 2 1.0 官方词缀池与做装规则...',
            'Loading PoE 2 1.0 modifier pools & crafting rules...',
            '正在載入流亡黯道 2 1.0 官方詞綴池與做裝規則...',
          )}
        </span>
      </div>
    );
  }

  const saveWorkbench = async () => {
    if (!saveName?.trim() || saving) return;
    setSaving(true);
    const name = saveName.trim();
    const now = Date.now();
    const ref = toPersistedGuidedSessionRef(guidedSession);
    const result = await saveCraftPlanRecord({
      id: createCraftPlanId(now), mode: 'workbench', name, note: saveNote.trim() || undefined,
      baseName: craftState.baseName, itemLevel: craftState.itemLevel, slot: targetSlot,
      createdAt: now, updatedAt: now, workbenchState: craftState, consumption,
      guidedSession: ref, goal: ref?.goal, routeSummary: ref?.routeSummary,
    });
    setSaving(false);
    if (!result.ok) {
      setStatusBanner({ ok: false, text: uiText(locale, '保存失败，请检查浏览器存储空间。', 'Save failed. Check browser storage.', '儲存失敗，請檢查瀏覽器儲存空間。') });
      return;
    }
    setSaveName(null);
    setStatusBanner({ ok: true, text: uiText(locale, `已保存做装方案「${name}」到本地，可在「我的方案」随时载入。`,
      `Saved “${name}” locally. Load it anytime from My Plans.`, `已儲存做裝方案「${name}」到本機，可在「我的方案」隨時載入。`) });
    await refreshSavedPlans();
  };

  const loadError = () => {
    setFormulaModalOpen(false);
    setStatusBanner({ ok: false, text: uiText(locale, '无法载入方案，请检查底材和路线目标。',
      'Unable to load this plan. Check the base and route targets.', '無法載入方案，請檢查基底和路線目標。') });
  };

  const handleLoadSavedPlanIntoWorkbench = (plan: SavedCraftPlanRecord) => {
    const prepared = prepareCraftPlan(plan, ctx, loadSavedCraftPrices());
    if (!prepared) return loadError();
    applyPreparedPlan(prepared);
  };

  const handleOpenSavedPlanInPlanner = (plan: SavedCraftPlanRecord) => {
    if (!Object.hasOwn(ctx.bases, plan.goal?.baseName ?? plan.baseName)) return loadError();
    setPlannerInitialRecipe(null);
    setPlannerInitialSavedPlan(plan);
    setFormulaModalOpen(false);
    setRouteModalOpen(true);
  };

  const liveDelta = isCalculatingDelta ? null : buildDelta;
  const lastLog = craftLogs[0];
  const currencyGroups = groupCraftCurrencies(craftingCurrencies(ctx).filter(cur => !usableOnly || validCurrencyIds.has(cur.id)), locale);
  const omenGroups = groupCraftOmens(ctx.meta.omens.filter(omen => activeOmenIds.includes(omen.id)
    || ((showLegacyOmens || !omen.legacy) && (!usableOnly || relevantOmenIds.has(omen.id)))), locale);
  const materialGrid = showMaterialLabels ? 'grid grid-cols-2 gap-1 max-h-72 overflow-y-auto' : 'grid grid-cols-6 gap-0.5 sm:gap-1';
  const materialButton = showMaterialLabels ? 'min-h-11 gap-1 p-1 text-left' : 'h-[52px] sm:h-[56px] justify-center';
  const materialLabel = (name: string) => {
    if (!showMaterialLabels) return null;
    const short = locale === 'en' ? name.replace(/^Omen of |\bEssence of (?:the )?/, '') : name;
    return <span className="min-w-0 break-words text-[11px] leading-tight">{short}</span>;
  };
  const capacities = getAffixCapacities(craftState);
  const isUnique = craftState.rarity === 'UNIQUE';
  const uniqueName = uniqueLabel(craftState.uniqueName ?? craftState.name, craftState.uniqueNameZh, craftState.uniqueNameZhTw, locale);
  const lockedAffixes = isUnique || craftState.corrupted || craftState.sanctified || craftState.destroyed;
  const catalystMaxCap = getCatalystMaxCap(craftState);
  const taggedUnique = isUnique && craftState.itemClass !== 'Jewel' &&
    [...craftState.uniqueImplicits ?? [], ...craftState.uniqueExplicits ?? []].some(m => m.modTags?.length);
  const applicableCatalysts = taggedUnique ? ctx.meta.catalysts.filter(cat => cat.targetCategory !== 'jewel')
    : getApplicableCatalysts(craftState.itemClass, ctx.meta.catalysts, craftState);
  const catalystStep = catalystAmount === 'max' || catalystAmount >= catalystMaxCap ? 'max' : catalystAmount;
  const inspectorDetail = buildMaterialInspectorDetail(
    inspectedMaterial,
    craftState,
    activeOmenIds,
    ctx,
    locale,
  );
  const activeOmensSummary = buildActiveOmensSummary(activeOmenIds, craftState, ctx, locale);
  const guidedSessionCompatible = isGuidedSessionCompatible(guidedSession, craftState);
  const spend = computeCraftConsumptionSummary(consumption, craftPrices, ctx);
  const budget = guidedSessionCompatible ? guidedSession?.route : null;
  const budgetMax = budget ? Math.max(budget.expectedCostEx, budget.p90CostEx, 1) : 1;
  const formatSpend = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const liveGuidedAdvice =
    guidedSession && guidedSessionCompatible
      ? adviseLiveNextStep(craftState, guidedSession.route, guidedSession.goal, ctx)
      : null;
  const rarityBorder = isUnique ? 'border-orange-500/75 bg-gradient-to-b from-[#382113] to-[#11141d]' :
    craftState.rarity === 'RARE'
      ? 'border-amber-500/60 bg-gradient-to-b from-[#231c10] to-[#11141d]'
      : craftState.rarity === 'MAGIC'
        ? 'border-sky-500/60 bg-gradient-to-b from-[#101c2b] to-[#11141d]'
        : 'border-zinc-600/60 bg-gradient-to-b from-[#1a1d26] to-[#11141d]';
  const rarityTextColor = isUnique ? 'text-orange-300' :
    craftState.rarity === 'RARE'
      ? 'text-amber-300'
      : craftState.rarity === 'MAGIC'
        ? 'text-sky-300'
        : 'text-zinc-200';

  const getEssencePreviewText = (ess: CompactEssenceEntry): string => {
    if (ess.id === 'CurrencyCorruptedEssenceAbyss') {
      return uiText(locale, '承受深渊领主的印记', 'Bears the Mark of the Abyssal Lord', '帶有深淵領主印記');
    }
    const baseEntry = ctx.bases[craftState.baseName];
    const mid = resolveEssenceModIdForItem(
      ess,
      craftState.itemClass,
      craftState.subType,
      baseEntry?.tags ?? baseEntry?.craftTags,
    );
    const mod = mid ? ctx.modById.get(mid) : undefined;
    if (!mod) return '';
    return formatModTemplateLines(mod, locale).join(' / ');
  };

  const materialNameById = (id: string): string => getCraftMaterialLabel(id, ctx, locale);
  const allAffixes = [...craftState.prefixes, ...craftState.suffixes];

  const marks = ctx.meta.marks ?? [];
  const selectedMark = marks.find((mark) => mark.id === selectedMarkId);
  const markTargets = selectedMark ? getEligibleMarkTargets(craftState, selectedMark, ctx) : [];
  const markTarget = markTargets.find((aff) => aff.uid === selectedMarkTargetUid) ?? markTargets[0];
  const markAction: CraftActionPayload | null = selectedMark && markTarget
    ? { kind: 'mark', id: selectedMark.id, targetUid: markTarget.uid } : null;
  const markCheck = markAction ? validateCraftAction(craftState, markAction, activeOmenIds, ctx) : null;
  const reforgeCheck = validateCraftAction(craftState, { kind: 'reforge_marks' }, activeOmenIds, ctx);
  const validationReason = (check: ReturnType<typeof validateCraftAction> | null) => formatCraftText(
    (locale === 'en' ? check?.reasonEn : locale === 'zh-TW' ? check?.reasonZhTw : check?.reasonZh) ?? '', locale);
  const alloyTags = getActiveItemTags(craftState, ctx);
  const alloys = ctx.mods.filter((mod) => modBelongsToPool(mod, 'alloy') && mod.lv <= craftState.itemLevel && evaluateModSpawnTag(mod, alloyTags).canSpawn);
  const transforms = (ctx.meta.verisiumTransforms ?? {})[craftState.baseName] ?? [];
  const stateBadges = getItemStateBadges(craftState, locale);
  const nativeImplicits = isUnique ? exportedCoreItem?.modLines?.filter(m => m.bucket === 'implicit').map(m => m.line) ?? [] : craftState.implicits;
  const utilityButton = (kind: 'double_corrupt' | 'uncorrupt' | 'sanctify' | 'artificer_max', testId: string, label: string, hint?: string) => {
    const action: CraftActionPayload = { kind };
    const check = validateCraftAction(craftState, action, activeOmenIds, ctx);
    if (usableOnly && !check.valid) return null;
    return <button type="button" data-testid={testId} disabled={inspectOnlyMode || !check.valid}
      title={check.valid ? hint ?? label : validationReason(check)}
      className="min-w-0 rounded border border-amber-400/30 bg-amber-800/15 px-1 py-1.5 text-[11px] text-amber-200 [overflow-wrap:anywhere] hover:bg-amber-500/15 disabled:opacity-40"
      onClick={() => handleActionClick(action)}>{label}</button>;
  };

  return (
    <div
      ref={workbenchRef}
      className="h-full overflow-y-auto overflow-x-hidden p-2 md:p-3 space-y-2"
      data-testid="poe2-crafting-simulator"
      onScroll={hideMaterialHover}
    >
      {/* Top Header & Base / Slot Selector Bar */}
      <div className="pob-panel rounded-lg px-3 py-2 space-y-1.5">
        <CraftWorkbenchHeader locale={locale} dpsDeltaPct={liveDelta?.dpsDeltaPct}
          canUndo={historyPast.length > 0} canRedo={historyFuture.length > 0}
          onUndo={handleCraftUndo} onRedo={handleCraftRedo}
          onRoute={() => { setPlannerInitialSavedPlan(null); setPlannerInitialRecipe(null); setRouteModalOpen(true); }}
          onBook={() => { setFormulaModalTab('official'); setFormulaModalOpen(true); }}
          saveOpen={saveName !== null} savedCount={savedPlans.length}
          onSave={() => {
            const route = guidedSession?.route;
            const title = route ? uiText(locale, route.titleZh, route.titleEn, route.titleZhTw) : '';
            setSaveName(saveName === null ? [formatBaseDisplayName(craftState.baseName, locale), `iLvl ${craftState.itemLevel}`, title].filter(Boolean).join(' · ') : null);
            setSaveNote('');
          }}
          onPlans={() => { setFormulaModalTab('saved'); setFormulaModalOpen(true); }}
          onGuide={() => setGuideModalOpen(true)} onPaste={() => { setQuickPaste(null); setPasteModalOpen(true); }}
          onCopy={handleCopyItemText} onImport={setShareCode} />

        {sharedPlan && <div role="status" data-testid="craft-shared-plan" className="flex flex-wrap items-center gap-2 rounded bg-sky-500/10 p-2 text-xs text-sky-100">
          <span className="min-w-0 break-words">{uiText(locale,
            `载入分享方案「${sharedPlan.name}」将替换当前工作台。`,
            `Loading shared plan “${sharedPlan.name}” will replace this draft.`,
            `載入分享方案「${sharedPlan.name}」將取代目前的工作台。`)}</span>
          <button className="rounded border border-sky-400/40 px-2 py-1" type="button"
            onClick={() => { handleLoadSavedPlanIntoWorkbench(sharedPlan); dismissShare(); }}>
            {uiText(locale, '载入', 'Load', '載入')}
          </button>
          <button type="button" onClick={dismissShare}>{uiText(locale, '取消', 'Cancel', '取消')}</button>
        </div>}

        {saveName !== null && (
          <form data-testid="craft-save-plan-dialog" onSubmit={event => { event.preventDefault(); void saveWorkbench(); }}
            className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-sky-400/30 bg-sky-950/25 p-2 text-xs">
            <input autoFocus value={saveName} maxLength={120} data-testid="craft-save-plan-name" onChange={e => setSaveName(e.target.value)}
              aria-label={uiText(locale, '方案名称', 'Plan name', '方案名稱')}
              className="min-w-0 flex-1 basis-60 rounded border border-slate-600 bg-black/25 p-2" />
            <input value={saveNote} maxLength={240} data-testid="craft-save-plan-note" onChange={e => setSaveNote(e.target.value)}
              placeholder={uiText(locale, '备注（可选）', 'Optional note', '備註（選填）')}
              className="min-w-0 flex-1 basis-44 rounded border border-slate-600 bg-black/25 p-2" />
            <button type="submit" disabled={saving || !saveName.trim()} data-testid="craft-save-plan-confirm-btn"
              className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-40">
              {uiText(locale, '确认保存', 'Confirm Save', '確認儲存')}
            </button>
            <button type="button" className="p-2" onClick={() => setSaveName(null)}>{uiText(locale, '取消', 'Cancel', '取消')}</button>
          </form>
        )}
        {draftFailed && <p role="alert" className="text-xs text-red-300">
          {uiText(locale, '未能自动保存工作台，请检查浏览器存储空间。', 'Workbench autosave failed. Check browser storage.', '未能自動儲存工作台，請檢查瀏覽器儲存空間。')}
        </p>}

        {quickPaste && <CraftQuickPasteBar locale={locale} preview={quickPaste}
          onImport={handleConfirmPasteImport} onClose={() => setQuickPaste(null)} />}
        <CraftDisclaimer locale={locale} />

        {/* Slot + Base + ItemLevel Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)_auto] gap-1.5 items-center">
          <div className="flex items-center gap-1.5 min-w-0 sm:col-span-2 xl:col-auto">
            <label className="text-[11px] text-zinc-400 shrink-0">
              {uiText(locale, '目标槽位', 'Slot', '目標欄位')}
            </label>
            <select
              data-testid="craft-slot-select"
              value={targetSlot}
              onChange={(e) => {
                const nextSlot = e.target.value as EquipmentSlotId;
                setTargetSlot(nextSlot);
                const defBase = pickDefaultBaseForSlot(nextSlot, ctx);
                if (baseCategory === 'slot') {
                  setSelectedBaseName(defBase);
                }
                if (craftState && craftState.itemClass !== 'Jewel' && !slotMatchesItemClass(nextSlot, craftState.itemClass)) {
                  const fresh = createBlankCraftingItem(defBase, ctx, {
                    itemLevel: itemLevelInput,
                    rarity: 'NORMAL',
                    slotType: nextSlot,
                  });
                  setSelectedBaseName(defBase);
                  setActiveOmenIds([]);
                  commitNextState(fresh, {
                    en: `Switched slot to ${nextSlot} (${defBase}).`,
                    zh: `切换槽位至「${getSlotLabel('zh-CN', nextSlot)}」，已匹配底材：${formatBaseDisplayName(defBase, 'zh-CN')}。`,
                    zhTw: `切換欄位至「${getSlotLabel('zh-TW', nextSlot)}」，已匹配基底：${formatBaseDisplayName(defBase, 'zh-TW')}。`,
                  });
                }
              }}
              className="pob-input flex-1 min-w-0 rounded px-2 py-1 text-xs"
            >
              {craftableSlots.map((s) => (
                <option key={s} value={s}>
                  {getSlotLabel(locale, s)}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="craft-clone-equipped-btn"
              onClick={handleCloneEquipped}
              className="px-2 py-1 rounded text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 shrink-0 cursor-pointer whitespace-nowrap"
            >
              {uiText(locale, '克隆已穿戴', 'Clone Equipped', '複製已穿戴')}
            </button>
          </div>

          <div className="relative min-w-0" ref={baseComboboxRef} data-testid="craft-base-combobox">
            <button
              type="button"
              data-testid="craft-base-select"
              aria-expanded={baseDropdownOpen}
              onClick={() => { setUniqueMode(isUnique); setBaseDropdownOpen(open => !open); }}
              className="pob-input w-full rounded px-2 py-1 text-xs flex items-center justify-between gap-2 cursor-pointer text-left"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <ItemIcon
                  game="poe2"
                  item={{ baseName: selectedBaseName, rarity: craftState.rarity, name: craftState.uniqueName }}
                  slotHint={
                    getCraftItemIconSpec(
                      ctx.bases[selectedBaseName]?.itemClass ?? ctx.bases[selectedBaseName]?.itemType ?? craftState.itemClass,
                      targetSlot,
                    ).slotHint
                  }
                  size="xs"
                  decorative
                />
                <span className="truncate text-zinc-100 font-medium">
                  {isUnique && <span className="text-orange-300">{uniqueName} · </span>}{formatBaseDisplayName(selectedBaseName, locale)}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/5 border border-white/10 text-zinc-400">
                  {formatItemClassLabel(
                    ctx.bases[selectedBaseName]?.itemClass ?? ctx.bases[selectedBaseName]?.itemType ?? craftState.itemClass,
                    locale,
                  )}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${baseDropdownOpen ? 'rotate-180' : ''}`} />
              </span>
            </button>

            {baseDropdownOpen && (
              <div
                data-testid="craft-base-dropdown"
                className="absolute left-0 right-0 top-full mt-1 z-40 rounded-lg border border-amber-500/45 bg-[#0e1320] shadow-2xl overflow-hidden"
              >
                <div className="grid grid-cols-2 gap-1 px-2 pt-2 text-xs">
                  {[false, true].map(mode => <button type="button" key={String(mode)}
                    data-testid={mode ? 'craft-unique-mode' : 'craft-normal-mode'} aria-pressed={mode === uniqueMode}
                    className={mode === uniqueMode ? 'rounded bg-orange-500/20 py-1.5 text-orange-200' : 'rounded py-1.5 text-zinc-400'}
                    onClick={() => { setUniqueMode(mode); setBaseSearch(''); baseSearchInputRef.current?.focus(); }}>
                    {mode ? uiText(locale, '传奇装备', 'Unique Items', '傳奇裝備') : uiText(locale, '普通底材', 'Normal Bases', '普通基底')}
                  </button>)}
                </div>
                {!uniqueMode && <div className="flex flex-wrap gap-1 px-2 pt-1.5">
                  {([
                    ['slot', uiText(locale, '匹配当前槽位', 'Match Target Slot', '匹配目前欄位')],
                    ['weapon_1h', uiText(locale, '单手武器', 'One-Hand Weapons', '單手武器')],
                    ['weapon_2h', uiText(locale, '双手武器 / 陷阱', 'Two-Hand / Traps', '雙手武器 / 陷阱')],
                    ['offhand', uiText(locale, '副手 / 盾 / 箭袋', 'Off-Hand', '副手 / 盾 / 箭袋')],
                    ['armour', uiText(locale, '护甲防具', 'Armours', '護甲防具')],
                    ['accessory', uiText(locale, '戒指 / 项链 / 腰带', 'Accessories', '戒指 / 項鍊 / 腰帶')],
                    ['jewel_flask', uiText(locale, '珠宝 / 药剂 / 护符 / 义肢', 'Jewels, Flasks & Limbs', '珠寶 / 藥劑 / 護符 / 義肢')],
                  ] as const).map(([category, label]) => <button key={category} type="button"
                    className="rounded-full bg-white/5 px-2 py-1 text-[11px] text-zinc-300 aria-pressed:bg-sky-500/20 aria-pressed:text-sky-200"
                    aria-pressed={baseCategory === category}
                    onClick={() => { setBaseCategory(category); baseSearchInputRef.current?.focus(); }}>
                    {label}
                  </button>)}
                </div>}
                <div className="p-2 border-b border-[#22293e] flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <input
                    ref={baseSearchInputRef}
                    type="text"
                    data-testid="craft-base-search-input"
                    value={baseSearch}
                    onChange={(e) => setBaseSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Escape') {
                        setBaseDropdownOpen(false);
                      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        if (!filteredBases.length) return;
                        const delta = e.key === 'ArrowDown' ? 1 : -1;
                        const next = Math.max(0, Math.min(filteredBases.length - 1, baseHighlightIdx + delta));
                        setBaseHighlightIdx(next);
                        baseListRef.current?.children[next]?.scrollIntoView({ block: 'nearest' });
                      } else if (e.key === 'Enter' && filteredBases[baseHighlightIdx]) {
                        e.preventDefault();
                        const option = filteredBases[baseHighlightIdx]!;
                        handleSelectBaseFromCombobox(option.enName, 'unique' in option ? option.unique : undefined);
                      }
                    }}
                    placeholder={uniqueMode ? uiText(locale, '搜索传奇装备或底材', 'Search Uniques or bases', '搜尋傳奇裝備或基底') : uiText(
                      locale,
                      '搜底材名或装备类型（如 弓 / 法杖 / 戒指 / 胸甲）...',
                      'Search base name or class (e.g. Bow, Wand, Ring)...',
                      '搜基底名或裝備類型（如 弓 / 法杖 / 戒指 / 胸甲）...',
                    )}
                    className="w-full bg-transparent text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none min-w-0"
                  />
                  {baseSearch && (
                    <button
                      type="button"
                      onClick={() => setBaseSearch('')}
                      className="text-zinc-400 hover:text-zinc-100 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="px-2.5 py-1 text-[10px] text-zinc-400 bg-[#121827] border-b border-[#1d2336] flex items-center justify-between">
                  <span>
                    {uniqueMode ? uiText(locale, `${filteredBases.length} 件传奇装备`, `${filteredBases.length} Uniques`, `${filteredBases.length} 件傳奇裝備`) : baseSearch.trim()
                      ? uiText(locale, `全底材搜索命中 ${filteredBases.length} 项`, `${filteredBases.length} matches across all bases`, `全基底搜尋命中 ${filteredBases.length} 項`)
                      : uiText(locale, `当前分类 ${filteredBases.length} 件底材（输入关键词可跨分类搜全部）`, `${filteredBases.length} bases in category (type to search all)`, `目前分類 ${filteredBases.length} 件基底（輸入關鍵字可跨分類搜全部）`)}
                  </span>
                </div>
                <div ref={baseListRef} className="max-h-64 overflow-y-auto py-1">
                  {filteredBases.length === 0 ? (
                    <div className="px-3 py-2 text-center text-xs text-zinc-500">
                      {uiText(locale, '未找到匹配的底材', 'No matching base items', '未找到符合的基底')}
                    </div>
                  ) : (
                    filteredBases.map((item, idx) => {
                      const unique = 'unique' in item ? item.unique : undefined;
                      const active = item.enName === (unique ? craftState.uniqueName : selectedBaseName);
                      const highlighted = idx === baseHighlightIdx;
                      return (
                        <button
                          key={item.enName + idx}
                          type="button"
                          data-testid={`craft-base-option-${item.enName}`}
                          onMouseMove={() => setBaseHighlightIdx(idx)}
                          onClick={() => handleSelectBaseFromCombobox(item.enName, unique)}
                          className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                            highlighted
                              ? 'bg-amber-500/20 text-amber-100'
                              : active
                                ? 'bg-white/5 text-amber-200'
                                : 'text-zinc-200 hover:bg-white/5'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <ItemIcon
                              game="poe2"
                              item={{ baseName: unique?.b ?? item.enName, rarity: unique ? 'UNIQUE' : 'NORMAL', name: unique?.en }}
                              slotHint={getCraftItemIconSpec(item.itemClass, targetSlot).slotHint}
                              size="xs"
                              decorative
                            />
                            <span className="truncate font-medium">{item.displayName}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/5 border border-white/10 text-zinc-400">
                              {item.itemClassLabel}
                            </span>
                            {active && <Check className="w-3 h-3 text-amber-300" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-1.5 min-w-0">
            <label className="text-[11px] text-zinc-400 shrink-0">
              {uiText(locale, '物等', 'iLvl', '物等')}
            </label>
            <input
              type="number"
              min={1}
              max={100}
              data-testid="craft-ilvl-input"
              disabled={craftState.sanctified || craftState.destroyed}
              value={craftState.itemLevel}
              onChange={(e) => {
                const lv = Math.min(100, Math.max(1, Number(e.target.value) || 82));
                setItemLevelInput(lv);
                if (guidedSession && guidedSession.goal.itemLevel !== lv) {
                  setGuidedSession(null);
                }
                setCraftState((prev) => (prev ? { ...prev, itemLevel: lv } : prev));
              }}
              className="pob-input w-14 rounded px-1.5 py-1 text-xs text-center font-mono"
            />
            <button
              type="button"
              data-testid="craft-reset-normal-btn"
              onClick={() => handleStartNewBase(craftState.baseName, 'NORMAL')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 shrink-0 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{uiText(locale, '重置白装', 'Reset Base', '重置白裝')}</span>
            </button>
          </div>
        </div>

        {statusBanner && (
          <div
            className={`rounded px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 ${
              statusBanner.ok
                ? 'bg-emerald-950/70 border border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/70 border border-rose-500/40 text-rose-200'
            }`}
          >
            <span className="min-w-0 break-words">{formatCraftText(statusBanner.text, locale)}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="shrink-0 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Live Guided Crafting Autopilot Banner (visible across both Desktop & Mobile) */}
      {guidedSession && liveGuidedAdvice && (
        <div
          className={`rounded-lg border p-3 space-y-2 shadow-md ${
            liveGuidedAdvice.goalCompleted
              ? 'border-emerald-400/70 bg-gradient-to-r from-emerald-950/60 to-[#111724]'
              : 'border-emerald-500/45 bg-gradient-to-r from-[#0e1f1c] to-[#121726]'
          }`}
          data-testid="craft-guided-banner"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Compass className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs font-bold text-emerald-200 truncate">
                {uiText(locale, '跟练领航中：', 'Guided Route: ', '跟練領航中：')}
                {formatCraftText(
                  locale === 'en'
                    ? guidedSession.route.titleEn
                    : locale === 'zh-TW'
                      ? guidedSession.route.titleZhTw
                      : guidedSession.route.titleZh,
                  locale,
                )}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setRouteModalOpen(true)}
                className="px-2 py-0.5 rounded text-[11px] bg-white/5 hover:bg-white/10 border border-white/15 text-zinc-200 cursor-pointer"
              >
                {uiText(locale, '查看全路线 / 改目标', 'Edit Route', '查看全路線 / 改目標')}
              </button>
              <button
                type="button"
                onClick={() => setGuidedSession(null)}
                className="p-1 rounded text-zinc-400 hover:text-white cursor-pointer"
                title={uiText(locale, '退出跟练领航', 'Exit Guided Mode', '退出跟練領航')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-xs font-bold text-amber-200 break-words">
                {formatCraftText(
                  locale === 'en'
                    ? liveGuidedAdvice.headlineEn
                    : locale === 'zh-TW'
                      ? liveGuidedAdvice.headlineZhTw
                      : liveGuidedAdvice.headlineZh,
                  locale,
                )}
              </div>
              <div className="text-[11px] text-zinc-300 break-words">
                {formatCraftText(
                  locale === 'en'
                    ? liveGuidedAdvice.detailEn
                    : locale === 'zh-TW'
                      ? liveGuidedAdvice.detailZhTw
                      : liveGuidedAdvice.detailZh,
                  locale,
                )}
              </div>
            </div>

            {!liveGuidedAdvice.goalCompleted && liveGuidedAdvice.recommendedSpec && (
              <button
                type="button"
                data-testid="craft-guided-exec-btn"
                onClick={handleExecuteGuidedStep}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-bold bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400 text-emerald-100 cursor-pointer shrink-0"
              >
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {uiText(locale, '一键执行推荐步骤', 'Execute Next Step', '一鍵執行推薦步驟')}
                </span>
              </button>
            )}
          </div>

          {/* Target Affix Checklist Pills (includes regular, flexible & implicit Breach targets) */}
          <div className="flex flex-wrap gap-1.5 pt-0.5" data-testid="craft-guided-checklist">
            {guidedSession.route.policy.targetMeta.map((tm, idx) => {
              const hit = liveGuidedAdvice.matchedTargetIndices.includes(idx);
              const label =
                locale === 'en'
                  ? tm.labelEn || tm.target.sampleEn || tm.target.group
                  : locale === 'zh-TW'
                    ? tm.labelZhTw || tm.target.sampleZhTw || '目標詞綴'
                    : tm.labelZh || tm.target.sampleZh || '目标词缀';
              return (
                <span
                  key={`${tm.target.side}:${tm.target.group}:${idx}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border max-w-full ${
                    hit
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 font-semibold'
                      : 'bg-black/25 border-white/10 text-zinc-400'
                  }`}
                >
                  <span>{hit ? '✓' : '○'}</span>
                  <span className="truncate max-w-[220px]">
                    [{tm.target.side === 'P' ? uiText(locale, '前', 'P', '前') : uiText(locale, '后', 'S', '後')}≤T{tm.target.maxTierRank > 10 ? '*' : tm.target.maxTierRank}] {formatCraftText(label, locale)}
                  </span>
                </span>
              );
            })}
            {guidedSession.route.policy.breachPromotion && (() => {
              const promo = guidedSession.route.policy.breachPromotion;
              const promoted = isBreachSkillPromotionComplete(craftState, promo, ctx);
              return (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border max-w-full ${
                    promoted
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 font-semibold'
                      : 'bg-purple-950/35 border-purple-400/40 text-purple-200'
                  }`}
                >
                  <span>{promoted ? '✓' : '○'}</span>
                  <span className="truncate max-w-[220px]">
                    {uiText(
                      locale,
                      `≥34% ${promo.catalystZh}（+3→+4）`,
                      `≥34% ${promo.catalystEn} (+3→+4)`,
                      `≥34% ${promo.catalystZhTw}（+3→+4）`,
                    )}
                  </span>
                </span>
              );
            })()}
          </div>
        </div>
      )}

      {/* Mobile Sub-Pane Switcher (< 1024px) to keep Mobile 390x844 clean & overflow-free */}
      <div className="lg:hidden grid grid-cols-3 gap-1 rounded-lg bg-[#111520] border border-[#242a3d] p-1">
        {([
          ['item', uiText(locale, '装备与收益', 'Item & DPS', '裝備與收益')],
          ['materials', uiText(locale, '通货与预兆', 'Orbs & Omens', '通貨與預兆')],
          ['pool', uiText(locale, '可用词缀池', 'Mod Pool', '可用詞綴池')],
        ] as const).map(([paneId, label]) => (
          <button
            key={paneId}
            type="button"
            data-testid={`craft-mobile-pane-${paneId}`}
            onClick={() => setMobilePane(paneId)}
            className={`py-1.5 px-2 rounded text-xs font-semibold transition cursor-pointer truncate ${
              mobilePane === paneId
                ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {formatCraftText(label, locale)}
          </button>
        ))}
      </div>

      {/* Main 3-Column Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* LEFT COLUMN: Currencies, Essences, Bones, Catalysts/Fluxes & Active Omens */}
        <div
          className={`lg:col-span-4 space-y-3 min-w-0 ${
            mobilePane !== 'materials' ? 'hidden lg:block' : ''
          }`}
        >
          <CraftMobileStickyBar locale={locale} item={craftState} base={formatBaseDisplayName(craftState.baseName, locale)}
            delta={liveDelta} result={statusBanner?.text ?? (lastLog && uiText(locale, lastLog.zh, lastLog.en, lastLog.zhTw))}
            onView={() => {
              setMobilePane('item');
              requestAnimationFrame(() => itemPane.current?.scrollIntoView({ block: 'start' }));
            }} />
          <div className="pob-panel rounded-lg p-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <label className="flex items-center gap-1 text-[11px] text-zinc-300">
                <input type="checkbox" data-testid="craft-usable-only-toggle" checked={usableOnly}
                  onChange={event => setUsableOnly(event.target.checked)} />
                {uiText(locale, '仅看可用', 'Usable Only', '僅看可用')}
              </label>
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" data-testid="craft-material-labels" aria-pressed={showMaterialLabels}
                  className="rounded border border-white/15 px-2 py-0.5 text-[10px] text-zinc-200 aria-pressed:bg-sky-500/20"
                  onClick={() => {
                    setShowMaterialLabels(!showMaterialLabels);
                    try { localStorage.setItem('webpob.craft.labels', showMaterialLabels ? '0' : '1'); } catch { /* Session only. */ }
                  }}>
                  {showMaterialLabels ? uiText(locale, '图标', 'Icons', '圖示') : uiText(locale, '名称', 'Labels', '名稱')}
                </button>
                <button
                  type="button"
                  data-testid="craft-inspect-mode-toggle"
                  aria-pressed={inspectOnlyMode}
                  onClick={() => setInspectOnlyMode((v) => !v)}
                  title={uiText(
                    locale,
                    '开启后点击任意通货、精髓、骸骨或预兆仅查看详细说明，不会实际消耗或改造装备（适合新手和手机端）',
                    'When enabled, clicking any currency, essence, bone, or omen only shows its detailed effect without consuming it',
                    '開啟後點擊任意通貨、精髓、骸骨或預兆僅查看詳細說明，不會實際消耗或改造裝備（適合新手與手機端）',
                  )}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border transition cursor-pointer ${
                    inspectOnlyMode
                      ? 'bg-cyan-500/25 border-cyan-400/70 text-cyan-100 shadow-sm'
                      : 'bg-[#171d2e] hover:bg-[#202940] border-[#2c3550] text-zinc-300'
                  }`}
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  <span>
                    {inspectOnlyMode
                      ? uiText(locale, '仅看效果中', 'Inspecting', '僅看效果中')
                      : uiText(locale, '仅看效果', 'Inspect Only', '僅看效果')}
                  </span>
                </button>
              </div>
            </div>

            {/* Inline Inspector Card shown when Inspect Only mode is active (for touch / beginner safe browsing) */}
            {inspectOnlyMode && inspectorDetail && (
              <div
                className="h-[144px] sm:h-[136px] overflow-y-auto shrink-0 rounded-lg border border-cyan-400/50 bg-[#101421]/95 p-2.5 space-y-1.5 shadow-lg"
                data-testid="craft-effect-inspector"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CraftMaterialIcon materialId={inspectedMaterial.id} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-amber-200 truncate">
                      {formatCraftText(inspectorDetail.name, locale)}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-0.5">
                      <span className="px-1.5 py-0.2 rounded text-[9px] bg-white/5 border border-white/10 text-zinc-300">
                        {inspectorDetail.categoryLabel}
                      </span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/15 border border-sky-400/35 text-sky-200">
                        {inspectorDetail.triggerOrTierBadge}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-zinc-100 leading-relaxed break-words">
                  {formatCraftText(inspectorDetail.description, locale)}
                </div>
                {inspectorDetail.synergyText && (
                  <div className="text-[11px] text-purple-200 bg-purple-500/15 border border-purple-400/35 rounded px-2 py-1 break-words">
                    ✦ {formatCraftText(inspectorDetail.synergyText, locale)}
                  </div>
                )}
                {inspectorDetail.disabledReason && (
                  <div className="text-[11px] text-amber-200 bg-amber-500/12 border border-amber-400/35 rounded px-2 py-1 break-words">
                    ⚠ {uiText(locale, '当前不可用：', 'Unavailable: ', '目前不可用：')}
                    {formatCraftText(inspectorDetail.disabledReason, locale)}
                  </div>
                )}
                {inspectorDetail.proTip && (
                  <div className="text-[10px] text-zinc-400 leading-relaxed break-words">
                    💡 {formatCraftText(inspectorDetail.proTip, locale)}
                  </div>
                )}
              </div>
            )}

            {/* Material Sub-Tabs */}
            <div className="grid grid-cols-4 gap-1 bg-[#0e121c] p-1 rounded border border-[#22283a]">
              {([
                ['currency', uiText(locale, '通货', 'Currency', '通貨')],
                ['essence', uiText(locale, '精髓', 'Essences', '精髓')],
                ['desecrate', uiText(locale, '渎灵', 'Abyss', '褻瀆')],
                ['catalyst_flux', uiText(locale, '催化/溶剂', 'Cat/Flux', '催化/溶劑')],
              ] as const).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  data-testid={`craft-mat-tab-${tabId}`}
                  onClick={() => setMaterialTab(tabId)}
                  className={`py-1 px-1.5 rounded text-[11px] font-semibold cursor-pointer truncate transition ${
                    materialTab === tabId
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {formatCraftText(label, locale)}
                </button>
              ))}
            </div>

            {/* Tab 1: Standard & Tiered Currencies */}
            {materialTab === 'currency' && (
              <CraftMaterialGroups groups={currencyGroups} labels={showMaterialLabels} onScroll={hideMaterialHover}
                testId="craft-currency-grid" utilities={<>
                  <div className="mt-1 grid grid-cols-2 gap-1 xl:grid-cols-4">
                    {utilityButton('artificer_max', 'craft-artificer-max-btn', uiText(locale, '工匠石打满孔', 'Max Sockets', '工匠石打滿孔'))}
                    {utilityButton('double_corrupt', 'craft-double-corrupt-btn', uiText(locale, '双倍腐化', 'Twice Corrupt', '雙倍腐化'),
                      uiText(locale, '建筑师宝珠 / 腐化神庙', "Architect's Orb / Locus of Corruption", '建築師寶珠 / 腐化神廟'))}
                    {utilityButton('sanctify', 'craft-sanctify-btn', uiText(locale, '圣化', 'Sanctify', '聖化'), '0.78×–1.22×')}
                    {utilityButton('uncorrupt', 'craft-uncorrupt-btn', uiText(locale, '清除腐化', 'Uncorrupt', '清除腐化'))}
                  </div>
                  {isUnique && <p className="min-w-0 break-words text-[11px] text-amber-200">
                    <strong>{t(locale, 'bench.cultivation')}</strong> · {cultivationWarning(locale)}
                  </p>}
                </>}
                renderItem={cur => {
                  const valid = validCurrencyIds.has(cur.id);
                  const name = formatCraftText(
                    locale === 'en' ? cur.en : locale === 'zh-TW' ? cur.zhTw : cur.zh,
                    locale,
                  );
                  const isInspected =
                    inspectOnlyMode && inspectedMaterial.kind === 'currency' && inspectedMaterial.id === cur.id;
                  return (
                    <button key={cur.id}
                      type="button"
                      data-testid={`craft-orb-${cur.id}`}
                      title={cur.id === 'VaalCultivationOrb' ? cultivationWarning(locale) : undefined}
                      aria-label={name}
                      aria-disabled={!valid}
                      onMouseEnter={(e) => {
                        showMaterialHover({ kind: 'currency', id: cur.id }, e.currentTarget);
                        if (!craftState.pendingDesecration && cur.minLevel >= 0 && ['transmute', 'augment', 'regal', 'exalt', 'chaos', 'alchemy'].includes(cur.operation)) {
                          setHoverPoolPreview({
                            mode: 'normal',
                            minLevel: cur.minLevel,
                            rarityOverride: cur.operation === 'regal' || cur.operation === 'alchemy'
                              ? 'RARE'
                              : cur.operation === 'transmute' || cur.operation === 'augment'
                                ? 'MAGIC'
                                : undefined,
                            operation: cur.operation,
                          });
                        }
                      }}
                      onMouseLeave={hideMaterialHover}
                      onFocus={(e) => {
                        showMaterialHover({ kind: 'currency', id: cur.id }, e.currentTarget);
                        if (!craftState.pendingDesecration && cur.minLevel >= 0 && ['transmute', 'augment', 'regal', 'exalt', 'chaos', 'alchemy'].includes(cur.operation)) {
                          setHoverPoolPreview({
                            mode: 'normal',
                            minLevel: cur.minLevel,
                            rarityOverride: cur.operation === 'regal' || cur.operation === 'alchemy'
                              ? 'RARE'
                              : cur.operation === 'transmute' || cur.operation === 'augment'
                                ? 'MAGIC'
                                : undefined,
                            operation: cur.operation,
                          });
                        }
                      }}
                      onBlur={hideMaterialHover}
                      onClick={() => {
                        setInspectedMaterial({ kind: 'currency', id: cur.id });
                        if (inspectOnlyMode || !valid) return;
                        handleActionClick({ kind: 'currency', id: cur.id });
                      }}
                      className={`group relative ${showMaterialLabels ? materialButton : 'h-10 justify-center'} rounded-md border transition flex items-center min-w-0 ${
                        valid
                          ? 'bg-transparent border-transparent hover:bg-white/8 hover:border-white/15 cursor-pointer'
                          : 'bg-transparent border-transparent cursor-not-allowed opacity-35 grayscale-[45%] hover:opacity-70'
                      } ${isInspected ? 'bg-white/8 border-amber-400/50' : ''}`}
                    >
                      <CraftMaterialIcon
                        materialId={cur.id}
                        size={showMaterialLabels ? 30 : 38}
                        className={valid ? 'transition-transform group-hover:scale-110' : ''}
                      />
                      {materialLabel(name)}
                    </button>
                  );
                }} />
            )}

            {/* Tab 2: Essences (82 Official PoE 2 Essences) */}
            {materialTab === 'essence' && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEssenceTierFilter('upgrade')}
                    className={`flex-1 py-1 px-2 rounded text-[11px] font-semibold border cursor-pointer ${
                      essenceTierFilter === 'upgrade'
                        ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                        : 'bg-[#121622] border-[#252b3d] text-zinc-400'
                    }`}
                  >
                    {uiText(locale, '次级/普通/高阶（蓝升黄）', 'Lesser/Normal/Greater (Magic→Rare)', '次級/普通/高階（藍升黃）')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEssenceTierFilter('replace')}
                    className={`flex-1 py-1 px-2 rounded text-[11px] font-semibold border cursor-pointer ${
                      essenceTierFilter === 'replace'
                        ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                        : 'bg-[#121622] border-[#252b3d] text-zinc-400'
                    }`}
                  >
                    {uiText(locale, '完美/腐化（黄装置换）', 'Perfect/Corrupted (Rare Swap)', '完美/腐化（黃裝置換）')}
                  </button>
                </div>
                <input
                  type="text"
                  value={essenceSearch}
                  onChange={(e) => setEssenceSearch(e.target.value)}
                  placeholder={uiText(locale, '搜索当前部位可用精髓...', 'Filter compatible Essences...', '搜尋目前部位可用精髓...')}
                  className="pob-input w-full rounded px-2.5 py-1 text-xs"
                />
                {filteredEssences.length === 0 ? (
                  <div className="text-xs text-zinc-500 py-4 text-center">
                    {uiText(locale, '当前底材分类下没有匹配的精髓', 'No compatible Essences for this item class', '目前基底分類下沒有匹配的精髓')}
                  </div>
                ) : (
                  <div
                    className={`${materialGrid} max-h-72 overflow-y-auto py-1 pr-0.5`}
                    data-testid="craft-essence-grid"
                    onScroll={hideMaterialHover}
                  >
                    {filteredEssences.map((ess) => {
                      const check = validateCraftAction(
                        craftState,
                        { kind: 'essence', id: ess.id },
                        activeOmenIds,
                        ctx,
                      );
                      const name = formatCraftText(
                        locale === 'en'
                          ? ess.en
                          : locale === 'zh-TW'
                            ? ess.zhTw ?? (ess.zh ? toTraditionalZh(ess.zh) : ess.en)
                            : ess.zh ?? ess.en,
                        locale,
                      );
                      const preview = getEssencePreviewText(ess);
                      const isInspected =
                        inspectOnlyMode && inspectedMaterial.kind === 'essence' && inspectedMaterial.id === ess.id;
                      return (
                        <button
                          key={ess.id}
                          type="button"
                          data-testid={`craft-essence-${ess.id}`}
                          aria-label={name}
                          aria-disabled={!check.valid}
                          onMouseEnter={(e) =>
                            showMaterialHover({ kind: 'essence', id: ess.id, previewText: preview }, e.currentTarget)
                          }
                          onMouseLeave={hideMaterialHover}
                          onFocus={(e) =>
                            showMaterialHover({ kind: 'essence', id: ess.id, previewText: preview }, e.currentTarget)
                          }
                          onBlur={hideMaterialHover}
                          onClick={() => {
                            setInspectedMaterial({ kind: 'essence', id: ess.id, previewText: preview });
                            if (inspectOnlyMode || !check.valid) return;
                            handleActionClick({ kind: 'essence', id: ess.id });
                          }}
                          className={`group relative ${materialButton} rounded-md border transition flex items-center min-w-0 ${
                            check.valid
                              ? 'bg-transparent border-transparent hover:bg-white/8 hover:border-white/15 cursor-pointer'
                              : 'bg-transparent border-transparent cursor-not-allowed opacity-35 grayscale-[45%] hover:opacity-70'
                          } ${isInspected ? 'bg-white/8 border-amber-400/50' : ''}`}
                        >
                          <CraftMaterialIcon
                            materialId={ess.id}
                            size={showMaterialLabels ? 30 : 50}
                            className={check.valid ? 'transition-transform group-hover:scale-110' : ''}
                          />
                          {materialLabel(name)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Abyssal Desecration Bones */}
            {materialTab === 'desecrate' && (
              <div className="grid grid-cols-6 gap-0.5 sm:gap-1" data-testid="craft-bone-grid">
                {ctx.meta.bones.map((bone) => {
                  const check = validateCraftAction(
                    craftState,
                    { kind: 'bone', id: bone.id },
                    activeOmenIds,
                    ctx,
                  );
                  const name = formatCraftText(
                    locale === 'en' ? bone.en : locale === 'zh-TW' ? bone.zhTw : bone.zh,
                    locale,
                  );
                  const isInspected =
                    inspectOnlyMode && inspectedMaterial.kind === 'bone' && inspectedMaterial.id === bone.id;
                  return (
                    <button
                      key={bone.id}
                      type="button"
                      data-testid={`craft-bone-${bone.id}`}
                      aria-label={name}
                      aria-disabled={!check.valid}
                      onMouseEnter={(e) => {
                        showMaterialHover({ kind: 'bone', id: bone.id }, e.currentTarget);
                        setHoverPoolPreview({ mode: 'desecrated', minLevel: craftState.pendingDesecration?.minLevel ?? bone.minLevel });
                      }}
                      onMouseLeave={hideMaterialHover}
                      onFocus={(e) => showMaterialHover({ kind: 'bone', id: bone.id }, e.currentTarget)}
                      onBlur={hideMaterialHover}
                      onClick={() => {
                        setInspectedMaterial({ kind: 'bone', id: bone.id });
                        if (inspectOnlyMode || !check.valid) return;
                        handleActionClick({ kind: 'bone', id: bone.id });
                      }}
                      className={`group relative h-[52px] sm:h-[56px] rounded-md border transition flex items-center justify-center min-w-0 ${
                        check.valid
                          ? 'bg-transparent border-transparent hover:bg-white/8 hover:border-white/15 cursor-pointer'
                          : 'bg-transparent border-transparent cursor-not-allowed opacity-35 grayscale-[45%] hover:opacity-70'
                      } ${isInspected ? 'bg-white/8 border-emerald-400/50' : ''}`}
                    >
                      <CraftMaterialIcon
                        materialId={bone.id}
                        size={50}
                        className={check.valid ? 'transition-transform group-hover:scale-110' : ''}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Tab 4: Catalysts & Resistance Fluxes */}
            {materialTab === 'catalyst_flux' && (
              <div className="space-y-3">
                <div>
                  <div className="text-[11px] font-semibold text-amber-200 mb-1.5">
                    {uiText(locale, '抗性转换溶剂（保留词缀阶级）', 'Resistance Fluxes (Preserves Tier)', '抗性轉換溶劑（保留詞綴階級）')}
                  </div>
                  <div className="grid grid-cols-6 gap-0.5 sm:gap-1" data-testid="craft-flux-grid">
                    {ctx.meta.fluxes.map((fl) => {
                      const check = validateCraftAction(
                        craftState,
                        { kind: 'flux', id: fl.id },
                        activeOmenIds,
                        ctx,
                      );
                      const name = formatCraftText(
                        locale === 'en' ? fl.en : locale === 'zh-TW' ? fl.zhTw : fl.zh,
                        locale,
                      );
                      const isInspected =
                        inspectOnlyMode && inspectedMaterial.kind === 'flux' && inspectedMaterial.id === fl.id;
                      return (
                        <button
                          key={fl.id}
                          type="button"
                          data-testid={`craft-flux-${fl.id}`}
                          aria-label={name}
                          aria-disabled={!check.valid}
                          onMouseEnter={(e) => showMaterialHover({ kind: 'flux', id: fl.id }, e.currentTarget)}
                          onMouseLeave={hideMaterialHover}
                          onFocus={(e) => showMaterialHover({ kind: 'flux', id: fl.id }, e.currentTarget)}
                          onBlur={hideMaterialHover}
                          onClick={() => {
                            setInspectedMaterial({ kind: 'flux', id: fl.id });
                            if (inspectOnlyMode || !check.valid) return;
                            handleActionClick({ kind: 'flux', id: fl.id });
                          }}
                          className={`group relative h-[52px] sm:h-[56px] rounded-md border transition flex items-center justify-center min-w-0 ${
                            check.valid
                              ? 'bg-transparent border-transparent hover:bg-white/8 hover:border-white/15 cursor-pointer'
                              : 'bg-transparent border-transparent cursor-not-allowed opacity-35 grayscale-[45%] hover:opacity-70'
                          } ${isInspected ? 'bg-white/8 border-indigo-400/50' : ''}`}
                        >
                          <CraftMaterialIcon
                            materialId={fl.id}
                            size={50}
                            className={check.valid ? 'transition-transform group-hover:scale-110' : ''}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-[#22283a] pt-2">
                  <div className="text-[11px] font-semibold text-cyan-200 mb-1.5">
                    {craftState.itemClass === 'Jewel' ? t(locale, 'craft.refinedCatalysts') : uiText(locale, '饰品催化剂', 'Jewellery Catalysts', '飾品催化劑')}
                  </div>
                  {applicableCatalysts.length > 0 && (
                    <label className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] text-cyan-100">
                      <span>{uiText(locale, '品质', 'Quality', '品質')} {craftState.catalystQuality}/{catalystMaxCap}%</span>
                      <select
                        data-testid="craft-catalyst-amount"
                        className="min-w-0 rounded border border-cyan-400/30 bg-[#131826] px-1.5 py-1"
                        value={catalystStep}
                        onChange={(e) => setCatalystAmount(e.target.value === 'max' ? 'max' : Number(e.target.value))}
                      >
                        <option value="max">{uiText(locale, '加至上限', 'Fill to cap', '加至上限')}</option>
                        {Array.from({ length: catalystMaxCap / 5 - 1 }, (_, i) => (
                          <option key={i} value={(i + 1) * 5}>+{(i + 1) * 5}%</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="grid grid-cols-6 gap-0.5 sm:gap-1" data-testid="craft-catalyst-grid">
                    {applicableCatalysts.map((cat) => {
                      const action: CraftActionPayload = {
                        kind: 'catalyst', id: cat.id, amount: catalystStep === 'max' ? catalystMaxCap : catalystStep,
                      };
                      const check = validateCraftAction(craftState, action, activeOmenIds, ctx);
                      const name = formatCraftText(
                        locale === 'en' ? cat.en : locale === 'zh-TW' ? cat.zhTw : cat.zh,
                        locale,
                      );
                      const isInspected =
                        inspectOnlyMode && inspectedMaterial.kind === 'catalyst' && inspectedMaterial.id === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          data-testid={`craft-catalyst-${cat.id}`}
                          aria-label={name}
                          aria-disabled={!check.valid}
                          onMouseEnter={(e) => showMaterialHover({ kind: 'catalyst', id: cat.id }, e.currentTarget)}
                          onMouseLeave={hideMaterialHover}
                          onFocus={(e) => showMaterialHover({ kind: 'catalyst', id: cat.id }, e.currentTarget)}
                          onBlur={hideMaterialHover}
                          onClick={() => {
                            setInspectedMaterial({ kind: 'catalyst', id: cat.id });
                            if (inspectOnlyMode || !check.valid) return;
                            handleActionClick(action);
                          }}
                          className={`group relative h-[52px] sm:h-[56px] rounded-md border transition flex items-center justify-center min-w-0 ${
                            check.valid
                              ? 'bg-transparent border-transparent hover:bg-white/8 hover:border-white/15 cursor-pointer'
                              : 'bg-transparent border-transparent cursor-not-allowed opacity-35 grayscale-[45%] hover:opacity-70'
                          } ${isInspected ? 'bg-white/8 border-cyan-400/50' : ''}`}
                        >
                          <CraftMaterialIcon
                            materialId={cat.id}
                            size={50}
                            className={check.valid ? 'transition-transform group-hover:scale-110' : ''}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Steering Omens Shelf */}
            <div className="border-t border-[#23293c] pt-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-bold text-purple-300 flex items-center gap-1">
                    <Flame className="w-3.5 h-3.5 shrink-0" />
                    <span>{uiText(locale, '预兆激活栏', 'Active Omens', '預兆啟用欄')}</span>
                  </span>
                  <span className="px-1.5 py-0.2 rounded text-[10px] bg-purple-500/12 border border-purple-400/30 text-purple-200">
                    {uiText(locale, '左旋=前缀 · 右旋=后缀', 'Sinistral=P · Dextral=S', '左旋=前綴 · 右旋=後綴')}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGuideModalOpen(true)}
                    className="text-[10px] text-amber-300 hover:text-amber-200 underline cursor-pointer"
                  >
                    {uiText(locale, '效果速查', 'Guide', '效果速查')}
                  </button>
                  <label className="flex items-center gap-1 text-[10px] text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showLegacyOmens}
                      onChange={(e) => setShowLegacyOmens(e.target.checked)}
                      className="rounded"
                    />
                    <span>{uiText(locale, '标准服遗产', 'Legacy', '標準服遺產')}</span>
                  </label>
                </div>
              </div>

              {/* Active Omens Combined Live Effect Summary */}
              {activeOmensSummary.items.length > 0 && (
                <div
                  className="rounded-lg border border-purple-400/50 bg-purple-950/35 p-2 space-y-1"
                  data-testid="craft-active-omens-summary"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-purple-200">
                      {uiText(
                        locale,
                        `已挂起 ${activeOmensSummary.items.length} 个预兆（下次对应通货自动生效）：`,
                        `${activeOmensSummary.items.length} Active Omen(s) Armed:`,
                        `已掛起 ${activeOmensSummary.items.length} 個預兆（下次對應通貨自動生效）：`,
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveOmenIds([])}
                      className="text-[10px] text-zinc-300 hover:text-rose-300 cursor-pointer shrink-0"
                    >
                      {uiText(locale, '全部取消', 'Clear', '全部取消')}
                    </button>
                  </div>
                  <div className="space-y-0.5 text-[11px] text-purple-100">
                    {activeOmensSummary.items.map((item) => (
                      <div key={item.id} className="break-words">
                        <span className="font-semibold text-amber-200">[{item.triggerLabel}]</span>{' '}
                        <span className="font-semibold">{item.name}{uiText(locale, '：', ': ', '：')}</span>
                        <span className="text-zinc-200">{item.description}</span>
                      </div>
                    ))}
                  </div>
                  {activeOmensSummary.whittlingTargets.length > 0 && (
                    <div className="pt-0.5 text-[10px] font-mono text-emerald-200 break-words">
                      🎯 {uiText(locale, '消减目标：', 'Whittling target: ', '削切目標：')}
                      {activeOmensSummary.whittlingTargets.join(' / ')}
                    </div>
                  )}
                </div>
              )}

              <CraftMaterialGroups groups={omenGroups} labels={showMaterialLabels} onScroll={hideMaterialHover}
                testId="craft-omen-grid" renderItem={omen => {
                  const active = activeOmenIds.includes(omen.id);
                  const name = formatCraftText(
                    locale === 'en' ? omen.en : locale === 'zh-TW' ? omen.zhTw : omen.zh,
                    locale,
                  );
                  const isInspected =
                    inspectOnlyMode && inspectedMaterial.kind === 'omen' && inspectedMaterial.id === omen.id;
                  return (
                    <button
                      key={omen.id}
                      type="button"
                      data-testid={`craft-omen-${omen.id}`}
                      aria-label={name}
                      aria-pressed={active}
                      onMouseEnter={(e) => showMaterialHover({ kind: 'omen', id: omen.id }, e.currentTarget)}
                      onMouseLeave={hideMaterialHover}
                      onFocus={(e) => showMaterialHover({ kind: 'omen', id: omen.id }, e.currentTarget)}
                      onBlur={hideMaterialHover}
                      onClick={() => {
                        setInspectedMaterial({ kind: 'omen', id: omen.id });
                        if (inspectOnlyMode) return;
                        setActiveOmenIds((prev) => toggleActiveOmen(prev, omen.id, ctx));
                      }}
                      className={`group relative ${showMaterialLabels ? materialButton : 'flex-col py-0.5'} rounded-md border transition flex items-center min-w-0 cursor-pointer ${
                        active
                          ? 'bg-purple-500/25 border-purple-400 ring-1 ring-purple-400/70 shadow-[0_0_8px_rgba(168,85,247,0.35)]'
                          : 'bg-transparent border-transparent hover:bg-white/8 hover:border-purple-400/35'
                      } ${!active && !relevantOmenIds.has(omen.id) ? 'opacity-45 hover:opacity-100' : ''} ${isInspected && !active ? 'bg-white/8 border-purple-400/55' : ''}`}
                    >
                      <CraftMaterialIcon
                        materialId={omen.id}
                        size={showMaterialLabels ? 30 : 32}
                        className="transition-transform group-hover:scale-110"
                      />
                      <span className="min-w-0 text-[11px] leading-tight text-purple-100">
                        <span className="block font-semibold">{getCompactOmenTag(omen, locale)}</span>
                        {materialLabel(name)}
                      </span>
                      {active && (
                        <span className="pointer-events-none absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-purple-500 border border-purple-200 flex items-center justify-center shadow">
                          <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
                        </span>
                      )}
                    </button>
                  );
                }} />
            </div>

            <details open={!!selectedMark || allAffixes.some(affix => !!affix.forgemark)} className="min-w-0 rounded-lg border border-rose-400/35 bg-[#1b1420] p-2.5 space-y-2" data-testid="craft-marks-panel">
              <summary className="cursor-pointer font-semibold text-xs text-rose-200">{t(locale, 'craft.marks')}</summary>
              <p className="text-[11px] text-zinc-300">{uiText(locale, '选印记后可点选物品上的目标词缀，或在下方选择；最后在重铸台揭示。', 'Choose a mark, then click a target modifier on the item or select it below. Reveal at the Reforging Bench.', '選印記後可點選物品上的目標詞綴，或在下方選擇；最後在重鑄台揭示。')}</p>
              <label className="block text-[11px] text-rose-100 space-y-1">
                <span>{uiText(locale, '征服者印记', 'Conqueror mark', '征服者印記')}</span>
                <select data-testid="craft-mark-select" className="block w-full min-w-0 max-w-full rounded bg-[#131826] border border-rose-400/30 p-1.5 text-xs" value={selectedMark?.id ?? ''}
                  onMouseEnter={(e) => { if (selectedMark) showMaterialHover({ kind: 'mark', id: selectedMark.id, targetUid: markTarget?.uid }, e.currentTarget); }}
                  onMouseLeave={hideMaterialHover}
                  onFocus={(e) => { if (selectedMark) showMaterialHover({ kind: 'mark', id: selectedMark.id, targetUid: markTarget?.uid }, e.currentTarget); }}
                  onBlur={hideMaterialHover}
                  onChange={(e) => { setSelectedMarkId(e.target.value); setSelectedMarkTargetUid(''); setInspectedMaterial({ kind: 'mark', id: e.target.value }); }}>
                  <option value="">{uiText(locale, '选择印记', 'Choose a mark', '選擇印記')}</option>
                  {marks.map((mark) => <option key={mark.id} value={mark.id} disabled={getEligibleMarkTargets(craftState, mark, ctx).length === 0}>
                    {formatCraftText(locale === 'en' ? mark.en : locale === 'zh-TW' ? mark.zhTw : mark.zh, locale)} · {formatMarkKindLabel(mark.kind, locale)}
                  </option>)}
                </select>
              </label>
              {marks.length === 0 && <p className="text-[11px] text-zinc-400">{uiText(locale, '当前数据尚未提供可用印记。', 'No marks are available in the current data.', '目前資料尚未提供可用印記。')}</p>}
              {selectedMark && <>
                <div className="flex items-start gap-2 min-w-0">
                  <CraftMaterialIcon materialId={selectedMark.id} size={30} />
                  <p className="text-[11px] text-zinc-300 break-words min-w-0">{formatCraftText(locale === 'en' ? selectedMark.descEn : locale === 'zh-TW' ? selectedMark.descZhTw : selectedMark.descZh, locale)}</p>
                </div>
                <label className="block text-[11px] space-y-1 text-zinc-200">
                  <span>{uiText(locale, '目标词缀', 'Target modifier', '目標詞綴')}</span>
                  <select data-testid="craft-mark-target-select" className="block w-full min-w-0 max-w-full rounded bg-[#131826] p-1.5 text-xs" value={markTarget?.uid ?? ''} onChange={(e) => setSelectedMarkTargetUid(e.target.value)}>
                    {!markTarget && <option value="">{uiText(locale, '没有符合条件的词缀', 'No eligible modifiers', '沒有符合條件的詞綴')}</option>}
                    {markTargets.map((aff) => <option key={aff.uid} value={aff.uid}>{formatAffixLines(aff, locale).join(' / ')}</option>)}
                  </select>
                </label>
                <button type="button" data-testid="craft-apply-mark" disabled={!markCheck?.valid}
                  onMouseEnter={(e) => showMaterialHover({ kind: 'mark', id: selectedMark.id, targetUid: markTarget?.uid }, e.currentTarget)}
                  onMouseLeave={hideMaterialHover}
                  onFocus={(e) => showMaterialHover({ kind: 'mark', id: selectedMark.id, targetUid: markTarget?.uid }, e.currentTarget)}
                  onBlur={hideMaterialHover}
                  onClick={() => { if (markAction) handleActionClick(markAction); }}
                  className="w-full rounded border border-rose-400/50 bg-rose-900/40 p-2 text-xs text-rose-100 disabled:opacity-50 disabled:cursor-not-allowed">
                  {uiText(locale, '应用印记', 'Apply mark', '套用印記')}
                </button>
                {!markCheck?.valid && <p className="text-[11px] text-amber-200 break-words">{validationReason(markCheck) || getCraftingSystemGuide(selectedMark.kind, locale).hint}</p>}
              </>}
              {allAffixes.some((aff) => aff.forgemark) && <>
                <button type="button" data-testid="craft-reforge-marks" disabled={!reforgeCheck.valid} title={validationReason(reforgeCheck)}
                  onClick={() => handleActionClick({ kind: 'reforge_marks' })}
                  className="w-full rounded border-2 border-amber-300/70 bg-amber-700/35 p-2 font-bold text-xs text-amber-100 disabled:opacity-50">{t(locale, 'craft.reforgeMarks')}</button>
                {!reforgeCheck.valid && <p className="text-[11px] text-amber-200 break-words">{validationReason(reforgeCheck)}</p>}
              </>}
            </details>

            {(alloys.length > 0 || transforms.length > 0) && <details className="min-w-0 rounded-lg border border-cyan-400/30 p-2.5 space-y-2" data-testid="craft-runeforging-panel">
              <summary className="cursor-pointer text-xs font-semibold text-cyan-200">{t(locale, 'craft.runeforging')}</summary>
              <p className="text-[11px] text-zinc-300">{getCraftingSystemGuide('runeforging', locale).hint}</p>
              {alloys.map((mod) => {
                const action: CraftActionPayload = { kind: 'alloy', modId: mod.id };
                const check = validateCraftAction(craftState, action, activeOmenIds, ctx);
                return <div key={mod.id} className="min-w-0">
                  <button type="button" data-testid={`craft-alloy-${mod.id}`} disabled={!check.valid}
                    onMouseEnter={() => setHoveredHighlightAction(action)}
                    onMouseLeave={hideMaterialHover}
                    onFocus={() => setHoveredHighlightAction(action)}
                    onBlur={hideMaterialHover}
                    onClick={() => handleActionClick(action)}
                    className="w-full rounded border border-cyan-400/30 bg-cyan-950/25 p-2 text-left text-[11px] text-cyan-100 break-words disabled:opacity-50">
                    <strong className="block text-cyan-200">{alloyCurrencyName(mod.id, locale)}</strong>
                    {formatModTemplateLines(mod, locale).join(' / ')}
                  </button>
                  {!check.valid && <p className="text-[10px] text-zinc-400 break-words">{validationReason(check)}</p>}
                </div>;
              })}
              {transforms.map((targetBaseName) => {
                const action: CraftActionPayload = { kind: 'verisium', targetBaseName };
                const check = validateCraftAction(craftState, action, activeOmenIds, ctx);
                return <div key={targetBaseName} className="min-w-0">
                  <button type="button" data-testid="craft-verisium-transform" disabled={!check.valid} onClick={() => handleActionClick(action)}
                    className="w-full rounded border border-cyan-400/30 bg-cyan-950/25 p-1.5 text-left text-[11px] text-cyan-100 break-words disabled:opacity-50 flex items-center gap-2">
                    <ItemIcon
                      game="poe2"
                      item={{ baseName: targetBaseName, rarity: craftState.rarity }}
                      slotHint={getCraftItemIconSpec(ctx.bases[targetBaseName]?.itemClass ?? craftState.itemClass, targetSlot).slotHint}
                      size="xs"
                      decorative
                    />
                    <span className="min-w-0 break-words">→ {formatBaseDisplayName(targetBaseName, locale)}</span>
                  </button>
                  {!check.valid && <p className="text-[10px] text-zinc-400 break-words">{validationReason(check)}</p>}
                </div>;
              })}
            </details>}

            {/* Phase 2 Endgame Workbench Tools (Runes/Aldur, Hinekora Preview, Vaal Infuser & Anoint, Recombinator) */}
            <CraftingEndgameToolsPanel
              buildDeltaContext={endgameBuildDeltaContext}
              locale={locale}
              ctx={ctx}
              craftState={craftState}
              applicableRunes={applicableEndgameRunes}
              activeOmenIds={activeOmenIds}
              anointOptions={anointOptions}
              onApplyAction={(action) => handleActionClick(action)}
              onExecuteHinekora={handleExecuteHinekora}
              onPreviewHinekora={(seed) => previewHinekoraOutcomes(craftState, ctx, seed, activeOmenIds)}
              onPreviewRecombine={(input: RecombineInput) => previewRecombine(input, ctx)}
              onToggleLuckyOmen={() => setActiveOmenIds(ids => toggleActiveOmen(ids, 'OmenofRecombination', ctx))}
              onExecuteRecombine={(input: RecombineInput) => {
                const result = executeRecombine(input, ctx, Math.random);
                if (result.consumedMaterials?.OmenofRecombination)
                  setActiveOmenIds(ids => ids.filter(id => id !== 'OmenofRecombination'));
                if (result.ok && !result.succeeded) {
                  const lost = craftState.id === input.itemA.id || craftState.id === input.itemB.id;
                  commitNextState(lost ? { ...craftState, destroyed: true } : craftState,
                    { en: result.logEn, zh: result.logZh, zhTw: result.logZhTw }, result.consumedMaterials);
                }
                return result;
              }}
              onLoadRecombinedItem={handleLoadRecombinedItem}
            />
          </div>
        </div>

        {/* CENTER COLUMN: PoE 2 Item Card, Well of Souls 3-Choice Reveal & Live Build Impact */}
        <div
          ref={itemPane}
          className={`lg:col-span-4 space-y-2 min-w-0 ${
            mobilePane !== 'item' ? 'hidden lg:block' : ''
          }`}
        >
          {/* Authentic PoE 2 Item Card */}
          <div className={`rounded-lg border-2 p-3 space-y-2 shadow-lg ${rarityBorder}`}>
            <div className="text-center space-y-0.5">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-zinc-400">
                <span>
                  {uiText(locale, '稀有度：', 'Rarity: ', '稀有度：')}
                  <strong className={rarityTextColor}>{formatRarityLabel(craftState.rarity, locale)}</strong>
                </span>
                <span className="font-mono">
                  {isUnique ? uiText(locale, '物等', 'iLvl', '物等') + ' ' + craftState.itemLevel : uiText(
                    locale,
                    `物等 ${craftState.itemLevel} · 前 ${craftState.prefixes.length}/${capacities.maxPrefixes} · 后 ${craftState.suffixes.length}/${capacities.maxSuffixes}`,
                    `iLvl ${craftState.itemLevel} · P ${craftState.prefixes.length}/${capacities.maxPrefixes} · S ${craftState.suffixes.length}/${capacities.maxSuffixes}`,
                    `物等 ${craftState.itemLevel} · 前 ${craftState.prefixes.length}/${capacities.maxPrefixes} · 後 ${craftState.suffixes.length}/${capacities.maxSuffixes}`,
                  )}
                </span>
              </div>
              <div className="flex justify-center py-0.5" data-testid="craft-item-card-icon">
                {(() => {
                  const iconSpec = getCraftItemIconSpec(craftState.itemClass, targetSlot);
                  return (
                    <ItemIcon
                      game="poe2"
                      item={{ baseName: craftState.baseName, rarity: craftState.rarity, name: craftState.uniqueName }}
                      slotHint={iconSpec.slotHint}
                      variant="slot"
                      width={Math.round(iconSpec.cardWidth * 0.8)}
                      height={Math.round(iconSpec.cardHeight * 0.8)}
                      label={formatBaseDisplayName(craftState.baseName, locale)}
                      className="shadow-[0_0_20px_rgba(0,0,0,0.55)]"
                    />
                  );
                })()}
              </div>
              <div className={`text-base font-bold ${rarityTextColor}`}>
                {isUnique && <div data-testid="craft-unique-name" className="break-words">{uniqueName}</div>}
                {formatBaseDisplayName(craftState.baseName, locale)}
              </div>
              <div className="text-[11px] text-zinc-400 flex flex-wrap items-center justify-center gap-2">
                <span>{formatItemClassLabel(craftState.itemClass, locale)}</span>
                {craftState.quality > 0 && (
                  <span className="text-sky-300 font-mono">+{craftState.quality}% {uiText(locale, '品质', 'Q', '品質')}</span>
                )}
                {craftState.catalystQuality > 0 && (
                  <span className="text-cyan-300 font-mono">
                    +{craftState.catalystQuality}/{catalystMaxCap}% {formatCatalystQualityLabel(craftState.catalystTag ?? '', locale)}
                  </span>
                )}
                {!!craftState.jewelSocketCount && <span className="text-sky-300">
                  {uiText(locale, '珠宝插槽', 'Jewel sockets', '珠寶插槽')} × {craftState.jewelSocketCount}
                </span>}
                {craftState.socketCount > 0 && (
                  <span className="text-amber-200/90 font-mono">
                    {Array.from({ length: craftState.socketCount }, () => '◎').join(' ')}
                  </span>
                )}
              </div>
            </div>

            {stateBadges.length > 0 && <div className="flex flex-wrap justify-center gap-1" data-testid="craft-item-state-badges">
              {stateBadges.map((badge) => <span key={badge} className="max-w-full rounded border border-rose-400/35 bg-rose-950/30 px-1.5 py-0.5 text-[10px] text-rose-200 break-words">{badge}</span>)}
            </div>}

            {/* Resolved Local Weapon / Defence Header */}
            {resolved && (weapon || resolved.armourStats) && (
              <div className="border-t border-white/10 pt-2 text-center text-xs text-zinc-200 space-y-0.5">
                {weapon && weaponDps && (
                  <>
                    <div>
                      {uiText(locale, '物理伤害：', 'Physical Damage: ', '物理傷害：')}
                      <span className="font-mono text-sky-200">{weapon.physicalMin}–{weapon.physicalMax}</span>
                    </div>
                    <div className="flex flex-wrap justify-center gap-x-3 font-mono" data-testid="craft-weapon-dps">
                      <span>{uiText(locale, '物理 DPS', 'pDPS', '物理 DPS')} {Math.round(weaponDps.physical)}</span>
                      {weaponDps.elemental > 0 && <span>{uiText(locale, '元素 DPS', 'eDPS', '元素 DPS')} {Math.round(weaponDps.elemental)}</span>}
                      {weaponDps.chaos > 0 && <span>{uiText(locale, '混沌 DPS', 'cDPS', '混沌 DPS')} {Math.round(weaponDps.chaos)}</span>}
                      <span className="text-amber-300">{uiText(locale, '总 DPS', 'Total DPS', '總 DPS')} {Math.round(weaponDps.total)}</span>
                    </div>
                    <div className="flex flex-wrap justify-center gap-x-3 text-[11px] text-zinc-400">
                      <span>{uiText(locale, '暴击率', 'Crit', '暴擊率')}: {weapon.critChance.toFixed(2)}%</span>
                      <span>{uiText(locale, '攻速', 'APS', '攻速')}: {weapon.attacksPerSecond.toFixed(2)}</span>
                      {weapon.reloadTime !== undefined && (
                        <span>{uiText(locale, '装填时间', 'Reload Time', '裝填時間')}: {weapon.reloadTime.toFixed(2)}{uiText(locale, '秒', 's', '秒')}</span>
                      )}
                    </div>
                  </>
                )}
                {resolved.armourStats && (
                  <div className="flex flex-wrap items-center justify-center gap-3 font-mono text-xs">
                    {resolved.armourStats.armour ? (
                      <span>{uiText(locale, '护甲', 'AR', '護甲')}: {resolved.armourStats.armour}</span>
                    ) : null}
                    {resolved.armourStats.evasion ? (
                      <span>{uiText(locale, '闪避', 'EV', '閃避值')}: {resolved.armourStats.evasion}</span>
                    ) : null}
                    {resolved.armourStats.energyShield ? (
                      <span className="text-sky-200">{uiText(locale, '护盾', 'ES', '護盾')}: {resolved.armourStats.energyShield}</span>
                    ) : null}
                    {resolved.armourStats.ward ? (
                      <span className="text-amber-200">{uiText(locale, '结界', 'Ward', '結界')}: {resolved.armourStats.ward}</span>
                    ) : null}
                    {resolved.armourStats.blockChance ? (
                      <span>{uiText(locale, '格挡', 'Block', '格擋')}: {resolved.armourStats.blockChance}%</span>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            {/* Anointed Passive (Amulets) */}
            {craftState.anoint && (
              <div
                data-testid="craft-item-anoint"
                className="border-t border-amber-400/25 pt-2 text-center text-xs text-amber-200"
              >
                <span className="break-words">
                  {uiText(
                    locale,
                    `涂油配置：${craftState.anoint.zh || craftState.anoint.en}`,
                    `Allocates ${craftState.anoint.en}`,
                    `塗油配置：${craftState.anoint.zhTw || toTraditionalZh(craftState.anoint.zh || craftState.anoint.en)}`,
                  )}
                </span>
              </div>
            )}

            {/* Socketed Runes / Soul Cores */}
            {craftState.runes.length > 0 && (
              <div
                data-testid="craft-item-runes"
                className="border-t border-cyan-400/25 pt-2 text-center text-xs text-cyan-200 space-y-1"
              >
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {craftState.runes.map((runeName, idx) => {
                    const locked = craftState.lockedRunes?.includes(runeName) ?? false;
                    const zh =
                      POE2_RUNE_ZH_CN_NAMES[runeName] ??
                      lookupPoe2LegacyRuneName(runeName, 'zh-CN') ??
                      runeName;
                    const zhTw =
                      lookupPoe2LegacyRuneName(runeName, 'zh-TW') ?? toTraditionalZh(zh);
                    const label =
                      locale === 'en' ? runeName : locale === 'zh-TW' ? zhTw : zh;
                    return (
                      <span
                        key={`${runeName}-${idx}`}
                        className="inline-flex items-center gap-1 rounded border border-cyan-400/35 bg-cyan-950/35 px-1.5 py-0.5 text-[10px]"
                      >
                        <span>{label}</span>
                        {locked && (
                          <span className="text-[9px] text-rose-300 font-semibold">
                            {uiText(locale, '不可拆卸', 'Locked', '不可拆卸')}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {!!craftState.corruptedImplicits?.length && <div className="border-t border-rose-400/25 pt-2 text-center text-xs text-rose-200 space-y-1" data-testid="craft-corrupted-implicits">
              <span className="text-[10px] font-semibold">{t(locale, 'craft.corruptedImplicits')}</span>
              {craftState.corruptedImplicits.map((line, i) => <div key={i} className="break-words">{formatCraftText(localizeStatLine(line, locale, 'poe2'), locale)}</div>)}
            </div>}

            {/* Implicits */}
            {nativeImplicits.length > 0 && (
              <div className="border-t border-white/10 pt-2 text-center text-xs text-sky-200/90 space-y-0.5">
                {nativeImplicits.map((imp, idx) => (
                  <div key={idx} className="break-words">
                    {formatCraftText(localizeStatLine(imp, locale, 'poe2'), locale)}
                  </div>
                ))}
              </div>
            )}

            {!!craftState.pendingDesecrations?.length && <p className="text-center text-[11px] text-emerald-200">
              {uiText(locale, '待揭示渎灵队列', 'Queued Desecration reveals', '待揭示褻瀆佇列')} ×{craftState.pendingDesecrations.length}
            </p>}

            {/* Explicits (Prefixes + Suffixes) */}
            <div className="border-t border-white/15 pt-1.5 space-y-1" data-testid="craft-item-explicits">
              {isUnique ? exportedCoreItem?.explicits.map((line, idx) =>
                <div key={idx} className="break-words text-center text-xs text-indigo-200">
                  {craftState.uniqueExplicits?.[idx]?.isMutated &&
                    <span className="mr-1 rounded bg-fuchsia-900/50 px-1 text-[10px] text-fuchsia-200">{t(locale, 'bench.mutated')}</span>}
                  {formatCraftText(localizedUniqueLine(line, locale,
                    ctx.modById.get(craftState.uniqueExplicits?.[idx]?.cultivatedModId ?? '')), locale)}
                  {craftState.uniqueExplicits?.[idx]?.sanctifiedMultiplier !== undefined &&
                    <span className="ml-1 text-amber-300">×{craftState.uniqueExplicits[idx]!.sanctifiedMultiplier!.toFixed(2)}</span>}
                </div>) : craftState.prefixes.length === 0 &&
              craftState.suffixes.length === 0 &&
              !craftState.pendingDesecration ? (
                <div className="py-5 text-center text-xs text-zinc-500">
                  {uiText(
                    locale,
                    '当前无外延词缀 — 请从左侧点击蜕变石/点金石，或在右侧词缀池手动指定初始词缀',
                    'No explicit modifiers — click an orb on the left or add starting mods from the pool on the right',
                    '目前無外延詞綴 — 請從左側點擊蛻變石/點金石，或在右側詞綴池手動指定初始詞綴',
                  )}
                </div>
              ) : (
                <>
                  {allAffixes.map((aff, index) => {
                    const offset = allAffixes.slice(0, index).reduce((n, prior) =>
                      prior.forgemark && prior.forgemark.kind !== 'upgrading_forgemark' ? n : n + prior.enLines.length, 0);
                    const lines = formatAffixLines(aff, locale).map((line, i) => {
                      if (aff.forgemark && aff.forgemark.kind !== 'upgrading_forgemark') return line;
                      const exported = exportedCoreItem?.modLines?.[offset + i];
                      if (!exported?.unscalable || exported.line === aff.enLines[i]) return line;
                      return formatCraftText(localizedUniqueLine(exported.line, locale, ctx.modById.get(aff.modId)), locale);
                    });
                    const textColor = aff.isFractured
                      ? 'text-amber-300'
                      : aff.isDesecrated
                        ? 'text-emerald-300'
                        : aff.isCrafted
                          ? 'text-cyan-300'
                          : 'text-indigo-100';
                    const canEdit = !lockedAffixes && !aff.forgemark;
                    const editing = canEdit && editingUid === aff.uid;
                    const highlight = hoveredAffixHighlights[aff.uid];
                    const highlightClass =
                      highlight?.kind === 'target_remove'
                        ? 'bg-rose-950/55 border-rose-400/90 ring-1 ring-rose-400/60'
                        : highlight?.kind === 'maybe_remove'
                          ? 'bg-amber-950/35 border-amber-400/70'
                          : highlight?.kind === 'protected'
                            ? 'bg-black/25 border-emerald-500/35 opacity-85'
                            : highlight?.kind === 'flux_convert'
                              ? 'bg-cyan-950/40 border-cyan-400/80'
                              : highlight?.kind === 'fracture_candidate'
                                ? 'bg-yellow-950/35 border-yellow-400/75'
                                : highlight?.kind === 'mark_eligible'
                                  ? 'bg-fuchsia-950/35 border-fuchsia-400/75'
                                  : 'bg-black/25 border-white/8';
                    const highlightBadgeClass =
                      highlight?.kind === 'target_remove'
                        ? 'bg-rose-500/25 border-rose-400/70 text-rose-100'
                        : highlight?.kind === 'maybe_remove'
                          ? 'bg-amber-500/20 border-amber-400/60 text-amber-100'
                          : highlight?.kind === 'protected'
                            ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                            : highlight?.kind === 'flux_convert'
                              ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-100'
                              : highlight?.kind === 'fracture_candidate'
                                ? 'bg-yellow-500/20 border-yellow-400/60 text-yellow-100'
                                : 'bg-fuchsia-500/20 border-fuchsia-400/60 text-fuchsia-100';
                    return (
                      <div
                        key={aff.uid}
                        data-highlight-kind={highlight?.kind}
                        className={`group rounded border px-2 py-1 flex flex-wrap items-start justify-between gap-1 transition-colors ${highlightClass}`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {highlight && (
                              <span
                                data-testid={`craft-affix-highlight-${highlight.kind}`}
                                className={`text-[9px] px-1 rounded border font-semibold ${highlightBadgeClass}`}
                              >
                                {uiText(locale, highlight.labelZh, highlight.labelEn, highlight.labelZhTw)}
                              </span>
                            )}
                            <span
                              className={`font-mono text-[9px] px-1 rounded font-bold ${
                                aff.side === 'P'
                                  ? 'bg-sky-500/20 text-sky-200 border border-sky-400/35'
                                  : 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                              }`}
                            >
                              {aff.side === 'P'
                                ? uiText(locale, '前缀', 'P', '前綴')
                                : uiText(locale, '后缀', 'S', '後綴')}
                              {aff.tierRank ? `·T${aff.tierRank}` : ''}
                            </span>
                            <span className="font-mono text-[9px] text-zinc-400">Lv.{aff.level}</span>
                            {aff.isFractured && (
                              <span className="text-[9px] px-1 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200">
                                {uiText(locale, '破溃锁定', 'Fractured', '分裂鎖定')}
                              </span>
                            )}
                            {aff.isDesecrated && (
                              <span className="text-[9px] px-1 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-200">
                                {uiText(locale, '渎灵', 'Desecrated', '褻瀆')}
                              </span>
                            )}
                            {getAffixStateBadges(aff, locale).map((badge) => <span key={badge} className="text-[9px] px-1 rounded bg-rose-500/15 border border-rose-400/40 text-rose-200">{badge}</span>)}
                            {selectedMark && markTargets.some((target) => target.uid === aff.uid) && <button type="button" data-testid="craft-mark-affix-target"
                              aria-pressed={markTarget?.uid === aff.uid} onClick={() => setSelectedMarkTargetUid(aff.uid)}
                              className="text-[10px] px-1.5 rounded border border-rose-400/50 text-rose-100 bg-rose-800/35">
                              {markTarget?.uid === aff.uid ? uiText(locale, '已选目标', 'Selected target', '已選目標') : uiText(locale, '选为印记目标', 'Target with mark', '選為印記目標')}
                            </button>}
                            {aff.isCrafted && (
                              <span className="text-[9px] px-1 rounded bg-cyan-500/20 border border-cyan-400/50 text-cyan-200">
                                {aff.pool === 'alloy' ? alloyCurrencyName(aff.modId, locale) : uiText(locale, '精髓/工艺', 'Essence', '精髓/工藝')}
                              </span>
                            )}
                          </div>
                          {lines.map((line, lIdx) => (
                            <div key={lIdx} className={`text-xs font-medium break-words ${textColor}`}>
                              {line}
                            </div>
                          ))}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {canEdit && <button type="button" data-testid="craft-affix-edit-btn" aria-expanded={editing}
                            title={uiText(locale, '编辑阶级与数值', 'Edit tier and rolls', '編輯階級與數值')}
                            className="rounded p-1 text-sky-300 hover:bg-sky-500/20 aria-expanded:bg-sky-500/25"
                            onClick={() => setEditingUid(editing ? null : aff.uid)}>
                            <Pencil size={12} />
                          </button>}
                          <button
                            type="button"
                            disabled={lockedAffixes}
                            onClick={() => handleToggleFractureAffix(aff.uid)}
                            title={uiText(locale, '切换初始破溃锁定（沙盒免消耗）', 'Toggle Fractured lock (sandbox)', '切換初始分裂鎖定（沙盒免消耗）')}
                            className={`p-1 rounded cursor-pointer transition ${
                              aff.isFractured
                                ? 'text-amber-300 bg-amber-500/20'
                                : 'text-zinc-500 hover:text-amber-300'
                            }`}
                          >
                            {aff.isFractured ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                          </button>
                          <button
                            type="button"
                            disabled={lockedAffixes}
                            onClick={() => handleRemoveSingleAffix(aff.uid)}
                            title={uiText(locale, '移除此条词缀（沙盒编辑）', 'Remove modifier (sandbox)', '移除此條詞綴（沙盒編輯）')}
                            className="p-1 rounded text-zinc-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                        {editing && <AffixInlineEditor affix={aff} item={craftState} ctx={ctx} locale={locale}
                          commit={(next, continueRoll) => {
                            if (continueRoll) setCraftState(next);
                            else if (next !== craftState) commitNextState(next);
                          }} />}
                      </div>
                    );
                  })}

                  {/* Pending Unrevealed Desecrated Slot */}
                  {craftState.pendingDesecration && !craftState.pendingDesecration.revealedChoices && (
                    <div className="rounded-md border border-emerald-400/60 bg-emerald-950/40 p-2.5 flex items-center justify-between gap-2">
                      <div className="text-xs text-emerald-200 font-semibold">
                        {craftState.pendingDesecration.side === 'P'
                          ? uiText(locale, '✦ 未揭露的深渊前缀', '✦ Unrevealed Abyss Prefix', '✦ 未揭露的深淵前綴')
                          : uiText(locale, '✦ 未揭露的深渊后缀', '✦ Unrevealed Abyss Suffix', '✦ 未揭露的深淵後綴')}
                      </div>
                      <button
                        type="button"
                        data-testid="craft-reveal-btn"
                        onClick={() => handleActionClick({ kind: 'reveal' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-bold bg-emerald-500/30 hover:bg-emerald-500/45 border border-emerald-400 text-emerald-100 cursor-pointer shrink-0"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{uiText(locale, '灵魂之井揭露', 'Reveal (3 Choices)', '靈魂之井揭露')}</span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Well of Souls 3-Choice Picker with Live @webpob/calc DPS/EHP Deltas */}
            {craftState.pendingDesecration?.revealedChoices && (
              <div
                className="rounded-lg border-2 border-emerald-400/70 bg-[#0c1a14] p-3 space-y-2"
                data-testid="craft-reveal-choices"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-300">
                    {uiText(locale, '灵魂之井揭露（三选一 · 实时计算角色收益）', 'Well of Souls — Pick 1 of 3 (Live Build Impact)', '靈魂之井揭露（三選一 · 即時計算角色收益）')}
                  </span>
                  {craftState.pendingDesecration.rerollsRemaining > 0 && (
                    <button
                      type="button"
                      onClick={() => handleActionClick({ kind: 'reroll_reveal' })}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-purple-500/25 hover:bg-purple-500/35 border border-purple-400 text-purple-100 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{uiText(locale, '回响重抽', 'Reroll', '迴響重抽')}</span>
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {craftState.pendingDesecration.revealedChoices.map((choice, idx) => {
                    const delta = revealDeltas[idx];
                    const isGuidedHit = liveGuidedAdvice?.recommendedRevealChoiceIndex === idx;
                    return (
                      <button
                        key={choice.uid}
                        type="button"
                        data-testid={`craft-pick-reveal-${idx}`}
                        onClick={() => handleActionClick({ kind: 'pick_reveal', choiceIndex: idx })}
                        className={`w-full rounded bg-[#11241c] hover:bg-[#163025] border p-2 text-left transition cursor-pointer space-y-1 ${
                          isGuidedHit
                            ? 'border-amber-400 ring-1 ring-amber-400/60'
                            : 'border-emerald-500/45'
                        }`}
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-semibold text-emerald-100">
                          <DesecrationOriginBadge
                            testId={`craft-reveal-choice-origin-${idx}`}
                            origin={classifyDesecrationChoiceOrigin(choice.pool)}
                            locale={locale}
                          />
                          <span className="min-w-0 flex-1 break-words">{formatAffixLines(choice, locale).join(' / ')}</span>
                          {isGuidedHit && (
                            <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-500/25 border border-amber-400 text-amber-200 shrink-0">
                              ★ {uiText(locale, '跟练目标', 'Target Hit', '跟練目標')}
                            </span>
                          )}
                        </div>
                        {delta && (
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                            <span className={delta.dpsDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                              DPS: {formatSignedNum(delta.dpsDeltaPct, 1)}% ({formatSignedNum(delta.dpsDelta)})
                            </span>
                            <span className={delta.ehpDelta >= 0 ? 'text-sky-300' : 'text-rose-300'}>
                              {uiText(locale, '有效血池', 'EHP', '有效血池')}: {formatSignedNum(delta.ehpDelta)}
                            </span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Session Currency Consumption Summary — directly below the Item Card */}
          <div className="pob-panel rounded-lg p-2 space-y-1" data-testid="craft-consumption-panel">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-xs font-bold text-zinc-300">
                {uiText(locale, '本次做装消耗统计', 'Materials Consumed', '本次做裝消耗統計')}
              </span>
              <button type="button" data-testid="craft-consumption-prices" className="rounded border border-amber-400/40 px-2 py-1 text-[11px] text-amber-200"
                onClick={() => {
                  setPlannerInitialSavedPlan(null);
                  setPlannerInitialRecipe(null);
                  setRouteModalOpen('prices');
                }}>
                {uiText(locale, '物价', 'Prices', '物價')}
              </button>
              {spend.breakdown.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConsumption({})}
                  className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                >
                  {uiText(locale, '清零', 'Clear', '歸零')}
                </button>
              )}
            </div>
            <div className="text-xs font-semibold text-amber-200 break-words" data-testid="craft-total-spent">
              {uiText(locale, '总花费', 'Total Spent', '總花費')} · {formatSpend(spend.totalEx)} Ex ≈ {spend.totalDiv.toLocaleString(locale, { maximumFractionDigits: 4 })} Div
            </div>
            {budget && (
              <div className="space-y-1 text-[11px] text-zinc-300" data-testid="craft-route-spend">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <span>{uiText(locale, '路线预期', 'Expected', '路線預期')} {formatSpend(budget.expectedCostEx)} Ex</span>
                  <span>P90 {formatSpend(budget.p90CostEx)} Ex</span>
                </div>
                <div className="relative h-1.5 overflow-hidden rounded bg-zinc-700" role="progressbar"
                  aria-label={uiText(locale, '路线预算消耗', 'Route budget spent', '路線預算消耗')}
                  aria-valuenow={Math.min(spend.totalEx, budgetMax)} aria-valuemax={budgetMax}>
                  <div className={`h-full ${spend.totalEx > budget.p90CostEx ? 'bg-rose-400' : spend.totalEx > budget.expectedCostEx ? 'bg-amber-400' : 'bg-emerald-400'}`}
                    style={{ width: `${Math.min(100, spend.totalEx / budgetMax * 100)}%` }} />
                  <span className="absolute top-0 h-full w-0.5 bg-white" style={{ left: `${budget.expectedCostEx / budgetMax * 100}%` }} />
                </div>
              </div>
            )}
            {spend.breakdown.length > 0 && (
              <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
                {spend.breakdown.map(({ materialId: matId, count, costEx }) => (
                  <span
                    key={matId}
                    className="inline-flex max-w-full flex-wrap items-center break-words gap-1 px-2 py-0.5 rounded text-[11px] bg-[#161b29] border border-[#2a324a] text-zinc-200"
                  >
                    <CraftMaterialIcon materialId={matId} size={16} />
                    <span className="min-w-0">{materialNameById(matId)}</span>
                    <span className="font-mono font-bold text-amber-300">×{count}</span>
                    <span className="text-zinc-400">{formatSpend(costEx)} Ex</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Live @webpob/calc Character Build Delta & 1-Click Equip Card */}
          <div className="pob-panel rounded-lg p-2 space-y-1.5 border-emerald-500/35">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                {craftState.itemClass === 'Jewel'
                  ? uiText(
                      locale,
                      `珠宝收益实时预览 — ${allocatedJewelSockets.find((s) => s.nodeId === selectedJewelSocketId)?.label ?? '天赋树珠宝孔'}`,
                      `Live Jewel Impact — ${allocatedJewelSockets.find((s) => s.nodeId === selectedJewelSocketId)?.label ?? 'Passive Tree Socket'}`,
                      `珠寶收益即時預覽 — ${allocatedJewelSockets.find((s) => s.nodeId === selectedJewelSocketId)?.label ?? '天賦樹珠寶孔'}`,
                    )
                  : uiText(
                      locale,
                      `穿戴收益实时预览 — 对比「${getSlotLabel(locale, targetSlot)}」`,
                      `Live Build Impact vs ${getSlotLabel(locale, targetSlot)}`,
                      `穿戴收益即時預覽 — 對比「${getSlotLabel(locale, targetSlot)}」`,
                    )}
              </span>
              {isCalculatingDelta && (
                <span role="status" className="shrink-0 animate-pulse text-[10px] text-emerald-300">
                  {uiText(locale, '计算中…', 'Calculating…', '計算中…')}
                </span>
              )}
            </div>

            {craftState.itemClass === 'Jewel' && allocatedJewelSockets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-zinc-400 shrink-0">
                  {uiText(locale, '对比天赋树珠宝孔：', 'Compare Tree Jewel Socket:', '對比天賦樹珠寶孔：')}
                </span>
                <select
                  data-testid="craft-jewel-socket-select"
                  value={selectedJewelSocketId ?? ''}
                  onChange={(e) => setSelectedJewelSocketId(Number(e.target.value) || undefined)}
                  className="pob-input rounded px-2 py-0.5 text-[11px] min-w-0 flex-1 max-w-full"
                >
                  {allocatedJewelSockets.map((s) => (
                    <option key={s.nodeId} value={s.nodeId}>
                      {s.label}{s.currentItemName ? ` (${s.currentItemName})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {buildDelta && !craftState.destroyed && (craftState.itemClass === 'Jewel' ? canEvaluateJewelDelta : isSlotCompatible) ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs font-mono" data-testid="craft-build-delta">
                <div className="rounded bg-[#121723] border border-[#232a3d] p-1.5">
                  <div className="text-[10px] text-zinc-400">{uiText(locale, '全技能总 DPS', 'Full DPS', '全技能總 DPS')}</div>
                  <div className={`font-bold ${buildDelta.dpsDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {formatSignedNum(buildDelta.dpsDeltaPct, 1)}%
                  </div>
                  <div className="text-[10px] text-zinc-400">{formatSignedNum(buildDelta.dpsDelta)}</div>
                </div>
                <div className="rounded bg-[#121723] border border-[#232a3d] p-1.5">
                  <div className="text-[10px] text-zinc-400">{uiText(locale, '有效血池', 'EHP', '有效血池')}</div>
                  <div className={`font-bold ${buildDelta.ehpDelta >= 0 ? 'text-sky-300' : 'text-rose-300'}`}>
                    {formatSignedNum(buildDelta.ehpDeltaPct, 1)}%
                  </div>
                  <div className="text-[10px] text-zinc-400">{formatSignedNum(buildDelta.ehpDelta)}</div>
                </div>
                <div className="rounded bg-[#121723] border border-[#232a3d] p-1.5 col-span-2 sm:col-span-1">
                  <div className="text-[10px] text-zinc-400">
                    {uiText(locale, '生命 / 护盾 / 魔力 / 精魂', 'Life / ES / Mana / Spirit', '生命 / 護盾 / 魔力 / 精魂')}
                  </div>
                  <div className="text-[11px] text-zinc-200">
                    {formatSignedNum(buildDelta.lifeDelta)} / {formatSignedNum(buildDelta.esDelta)} / {formatSignedNum(buildDelta.manaDelta)} / {formatSignedNum(buildDelta.spiritDelta)}
                  </div>
                </div>
                <div className="col-span-full grid grid-cols-2 gap-1.5">
                  {buildDelta.resistances.map(({ type, value, cap, delta, uncapped }) => (
                    <div key={type} className="rounded border border-[#232a3d] bg-[#121723] p-2 text-[11px]">
                      <div className="text-zinc-400">{uiText(locale, ...resistanceLabels[type])}</div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        <span className={delta < 0 ? 'text-rose-300' : 'text-zinc-200'}>{formatSignedNum(delta)}%</span>
                        <span>{value}/{cap}%</span>
                        {uncapped && <span className="rounded bg-amber-500/15 px-1 text-amber-300">
                          {uiText(locale, '未达上限', 'Below cap', '未達上限')}
                        </span>}
                      </div>
                    </div>
                  ))}
                </div>
                {buildDelta.shortfalls.length > 0 && (
                  <div className="col-span-full rounded bg-rose-500/10 p-2 text-rose-300" data-testid="craft-attribute-shortfall">
                    {uiText(locale, '装备属性需求不足', 'Equipment requirements unmet', '裝備屬性需求不足')} · {' '}
                    {buildDelta.shortfalls.map(({ attr, deficit }) =>
                      `${uiText(locale, ...attributeLabels[attr])} −${deficit}`).join(' / ')}
                  </div>
                )}
              </div>
            ) : craftState.destroyed ? (
              <div className="text-[11px] text-red-300">
                {uiText(locale, '物品因不稳定渎灵已损毁，无法预览收益、穿戴或导出。', 'Item was destroyed by Unstable Desecration and cannot be previewed, equipped, or exported.', '物品因不穩定褻瀆已損毀，無法預覽收益、穿戴或匯出。')}
              </div>
            ) : !isSlotCompatible ? (
              <div className="text-[11px] text-amber-300">
                {uiText(locale, `当前底材与槽位「${getSlotLabel(locale, targetSlot)}」不匹配，请先切换兼容槽位或底材。`, `Current base is incompatible with ${getSlotLabel(locale, targetSlot)}; switch to a matching slot or base.`, `目前基底與欄位「${getSlotLabel(locale, targetSlot)}」不相容，請先切換相容欄位或基底。`)}
              </div>
            ) : craftState.itemClass === 'Jewel' && !canEvaluateJewelDelta ? (
              <div className="text-[11px] text-amber-300" data-testid="craft-jewel-socket-incompatible">
                {allocatedJewelSockets.length > 0
                  ? uiText(
                      locale,
                      '该珠宝无法嵌入当前所选插槽（例如仅限基础或非传奇珠宝插槽），请切换其他已分配插槽。',
                      'This Jewel cannot be socketed into the selected socket (e.g. restricted to basic or non-Unique jewels); choose another allocated socket.',
                      '此珠寶無法嵌入目前所選插槽（例如僅限基礎或非傳奇珠寶插槽），請切換其他已分配插槽。',
                    )
                  : uiText(locale, '珠宝请存入装备库后在天赋树插槽查看收益', 'Save Jewel to Stash to socket in Passive Tree', '珠寶請存入裝備庫後在天賦樹插槽查看收益')}
              </div>
            ) : isCalculatingDelta ? (
              <div className="text-[11px] text-zinc-400">
                {uiText(locale, '正在计算穿戴收益…', 'Calculating build impact…', '正在計算穿戴收益…')}
              </div>
            ) : (
              <div className="text-[11px] text-zinc-400">
                {uiText(locale, '暂无收益预览', 'Preview unavailable', '暫無收益預覽')}
              </div>
            )}

            <button
              type="button"
              data-testid="craft-equip-to-build-btn"
              disabled={Boolean(craftState.destroyed || (craftState.itemClass !== 'Jewel' && !isSlotCompatible))}
              onClick={handleEquipToBuild}
              className="w-full py-2 px-3 rounded-md text-xs font-bold bg-emerald-600/30 hover:bg-emerald-600/45 border border-emerald-400/60 text-emerald-100 flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {craftState.itemClass === 'Jewel'
                  ? uiText(locale, '存入当前 BD 装备库', 'Save Crafted Jewel to Stash', '存入目前 BD 裝備庫')
                  : uiText(
                      locale,
                      `穿戴到当前配装（${getSlotLabel(locale, targetSlot)}）`,
                      `Equip Crafted Item to ${getSlotLabel(locale, targetSlot)}`,
                      `穿戴到目前配裝（${getSlotLabel(locale, targetSlot)}）`,
                    )}
              </span>
            </button>
          </div>

          <CraftCheckpointsBar locale={locale} current={{
            craftState, consumption, activeOmenIds, targetSlot, totalCostEx: spend.totalEx, dpsDeltaPct: liveDelta?.dpsDeltaPct ?? null,
          }} onRestore={point => {
            setHistoryPast(p => [...p.slice(-49), { craftState, consumption, activeOmenIds, targetSlot }]);
            setHistoryFuture([]);
            restoreSnapshot(point);
            setStatusBanner({ ok: true, text: uiText(locale, `已恢复「${point.label}」`, `Restored “${point.label}”`, `已還原「${point.label}」`) });
          }} />

          {/* Crafting Step History Log */}
          {craftLogs.length > 0 && (
            <div className="pob-panel rounded-lg p-3 space-y-1.5">
              <div className="text-xs font-bold text-zinc-300">
                {uiText(locale, '做装操作记录', 'Crafting History', '做裝操作記錄')}
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1 text-[11px] text-zinc-300 pr-1">
                {craftLogs.map((entry) => (
                  <div key={entry.id} className="border-b border-[#1d2232] pb-1 break-words">
                    {formatCraftText(locale === 'en' ? entry.en : locale === 'zh-TW' ? entry.zhTw : entry.zh, locale)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Live Candidate Affix Pool & Sandbox Adder */}
        <div
          className={`lg:col-span-4 space-y-1.5 min-w-0 ${
            mobilePane !== 'pool' ? 'hidden lg:block' : ''
          }`}
        >
          <div className="space-y-2">
            <CraftAutoRollBar locale={locale} ctx={ctx} item={craftState} targets={pinnedTargets} onRemove={toggleTarget}
              prices={craftPrices} activeOmenIds={activeOmenIds} inspectOnly={inspectOnlyMode}
              onFinish={(result, log) => {
                setActiveOmenIds(result.remaining);
                if (result.attempts) commitNextState(result.item, log, result.consumed);
                setStatusBanner({ ok: result.reason === 'hit', text: uiText(locale, log.zh, log.en, log.zhTw) });
                setRollSummary(log);
              }} />
            {rollSummary && <div className="text-xs text-amber-200" role="status">
              {uiText(locale, rollSummary.zh, rollSummary.en, rollSummary.zhTw)}
            </div>}
          </div>
          <CraftModPoolPanel locale={locale} craftState={craftState} ctx={ctx} activeOmenIds={activeOmenIds}
            poolViewMode={poolViewMode} setPoolViewMode={setPoolViewMode} poolMinLevel={poolMinLevel}
            setPoolMinLevel={setPoolMinLevel} previewOptions={poolPreviewOptions} comparison={comparison}
            jewelBaselineBuild={build} exportedCoreItem={exportedCoreItem}
            isSlotCompatible={isSlotCompatible} lockedAffixes={!!lockedAffixes}
            handleDirectSandboxAddMod={handleDirectSandboxAddMod} pinnedTargets={pinnedTargets} onToggle={toggleTarget}
            jewelSocketNodeId={selectedJewelSocketId} tree={poe2Tree ?? undefined} onFamilyBuildDeltas={handleFamilyBuildDeltas} />
        </div>
      </div>

      {/* Paste In-Game Ctrl+C Item Modal */}
      {pasteModalOpen && <CraftPasteDialog locale={locale} pasteText={pasteText} onChange={setPasteText}
        onImport={handleConfirmPasteImport} onClose={() => setPasteModalOpen(false)} />}

      {/* Currencies, Omens & Crafting Mechanics Quick Reference Modal */}
      <CraftingReferenceModal
        open={guideModalOpen}
        onClose={() => setGuideModalOpen(false)}
        locale={locale}
        ctx={ctx}
        activeOmenIds={activeOmenIds}
        onToggleOmen={(omenId) => setActiveOmenIds((prev) => toggleActiveOmen(prev, omenId, ctx))}
      />

      {/* PoE 2 1.0 Formula Crafting Handbook Modal */}
      <CraftingFormulaBookModal
        open={formulaModalOpen}
        initialTab={formulaModalTab}
        savedPlans={savedPlans}
        onRefreshSavedPlans={refreshSavedPlans}
        onLoadSavedPlanIntoWorkbench={handleLoadSavedPlanIntoWorkbench}
        onOpenSavedPlanInPlanner={handleOpenSavedPlanInPlanner}
        onClose={() => setFormulaModalOpen(false)}
        locale={locale}
        ctx={ctx}
        recipes={POE2_CRAFT_FORMULA_RECIPES}
        onLoadStarterIntoWorkbench={handleLoadFormulaStarter}
        onOpenRecipeInPlanner={handleOpenFormulaInPlanner}
      />

      {/* MDP Optimal Crafting Route Solver & Reverse-Craft Modal */}
      <CraftingRoutePlannerModal
        open={Boolean(routeModalOpen)}
        initialPriceDrawerOpen={routeModalOpen === 'prices'}
        onClose={() => {
          setRouteModalOpen(false);
          setPlannerInitialRecipe(null);
        }}
        locale={locale}
        ctx={ctx}
        activeBuild={build}
        activeCalc={calc}
        currentWorkbenchItem={craftState}
        initialRecipe={plannerInitialRecipe}
        initialSavedPlan={plannerInitialSavedPlan}
        targetSlot={targetSlot}
        onSavedPlansChanged={refreshSavedPlans}
        onOpenFormulaBook={() => {
          setRouteModalOpen(false);
          setPlannerInitialRecipe(null);
          setFormulaModalTab('official');
          setFormulaModalOpen(true);
        }}
        onStartGuidedRoute={handleStartGuidedRoute}
      />

      {/* Game-Style Floating Hover Popover for Currencies, Essences, Bones, Catalysts, Fluxes & Omens */}
      {hoveredPopover && (() => {
        const popDetail = buildMaterialInspectorDetail(
          hoveredPopover.ref,
          craftState,
          activeOmenIds,
          ctx,
          locale,
        );
        if (!popDetail) return null;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 860;
        const popW = Math.min(304, vw - 24);
        const r = hoveredPopover.rect;
        const fitsRight = r.right + 12 + popW <= vw - 12;
        const left = fitsRight
          ? r.right + 12
          : Math.max(12, Math.min(vw - popW - 12, r.left + r.width / 2 - popW / 2));
        const estH = 210;
        const top = fitsRight
          ? Math.max(12, Math.min(vh - estH - 12, r.top - 10))
          : r.top >= estH + 16
            ? r.top - estH - 8
            : Math.min(vh - estH - 12, r.bottom + 8);
        const isActiveOmen =
          hoveredPopover.ref.kind === 'omen' && activeOmenIds.includes(hoveredPopover.ref.id);
        return (
          <div
            data-testid="craft-hover-popover"
            style={{ position: 'fixed', left, top, width: popW, zIndex: 60 }}
            className="pointer-events-none rounded-lg border border-amber-400/55 bg-[#0c101b]/98 backdrop-blur-md p-3 space-y-1.5 shadow-2xl"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CraftMaterialIcon materialId={hoveredPopover.ref.id} size={36} />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-amber-200 truncate">
                  {formatCraftText(popDetail.name, locale)}
                </div>
                <div className="flex flex-wrap items-center gap-1 mt-0.5">
                  <span className="px-1.5 py-0.2 rounded text-[9px] bg-white/5 border border-white/10 text-zinc-300">
                    {popDetail.categoryLabel}
                  </span>
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-sky-500/15 border border-sky-400/35 text-sky-200">
                    {popDetail.triggerOrTierBadge}
                  </span>
                  {isActiveOmen && (
                    <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-purple-500/25 border border-purple-400/55 text-purple-100">
                      {uiText(locale, '已激活', 'Active', '已啟用')}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="text-[11px] text-zinc-100 leading-relaxed break-words">
              {formatCraftText(popDetail.description, locale)}
            </div>

            {popDetail.synergyText && (
              <div className="text-[11px] text-purple-200 bg-purple-500/15 border border-purple-400/35 rounded px-2 py-1 break-words">
                ✦ {formatCraftText(popDetail.synergyText, locale)}
              </div>
            )}

            {popDetail.whittlingTargets && popDetail.whittlingTargets.length > 0 && (
              <div className="text-[11px] text-emerald-200 bg-emerald-500/12 border border-emerald-400/35 rounded px-2 py-1 space-y-0.5 break-words">
                <div className="font-semibold">
                  {uiText(
                    locale,
                    '🎯 当前消减目标：',
                    '🎯 Whittling Target:',
                    '🎯 目前削切目標：',
                  )}
                </div>
                {popDetail.whittlingTargets.map((wt, i) => (
                  <div key={i} className="font-mono text-[10px] text-emerald-100">
                    {wt}
                  </div>
                ))}
              </div>
            )}

            {pinnedTargets.length > 0 && (() => {
              const pinnedOdds = computePinnedTargetHitOdds(
                craftState,
                hoveredPopover.ref,
                activeOmenIds,
                pinnedTargets.map((t) => ({
                  side: t.side,
                  group: t.group,
                  ...(t.modId ? { modId: t.modId } : { maxTierRank: t.tierRank }),
                })),
                ctx,
              );
              if (pinnedOdds.draws <= 0) return null;
              const pct = (pinnedOdds.hitProbability * 100).toFixed(pinnedOdds.hitProbability >= 0.1 ? 1 : 2);
              const tries = pinnedOdds.avgAttempts ? (pinnedOdds.avgAttempts >= 100 ? Math.round(pinnedOdds.avgAttempts) : pinnedOdds.avgAttempts.toFixed(1)) : '∞';
              return (
                <div
                  data-testid="craft-hover-pinned-odds"
                  className="text-[11px] text-emerald-200 bg-emerald-500/15 border border-emerald-400/40 rounded px-2 py-1 font-mono break-words"
                >
                  🎯 {uiText(locale, `命中钉选：${pct}%（约 ${tries} 次 · ${pinnedOdds.draws} 抽）`, `Hit pinned: ${pct}% (~${tries} tries · ${pinnedOdds.draws} draws)`, `命中釘選：${pct}%（約 ${tries} 次 · ${pinnedOdds.draws} 抽）`)}
                </div>
              );
            })()}

            {poolBuildDeltas && !popDetail.disabledReason && hoveredPopover.ref.kind === 'currency' && (() => {
              const stepPool = computeSingleAddStepPoolReport(craftState, hoveredPopover.ref.id, activeOmenIds, ctx);
              if (!stepPool) return null;
              const expectedBaseline = craftState.itemClass === 'Jewel' ? build : comparison.baseline;
              if (
                poolBuildDeltas.craftState !== craftState ||
                poolBuildDeltas.baselineBuild !== expectedBaseline ||
                poolBuildDeltas.slot !== comparison.slot ||
                poolBuildDeltas.jewelSocketNodeId !== selectedJewelSocketId ||
                poolBuildDeltas.targetRarity !== stepPool.targetRarity ||
                poolBuildDeltas.consumesCatalyst !== stepPool.consumesCatalyst
              ) {
                return null;
              }
              const allTiers = [...stepPool.report.prefixGroups, ...stepPool.report.suffixGroups].flatMap((g) =>
                g.tiers.map((t) => `${g.side}:${g.group}:${t.mod.id}`),
              );
              if (!allTiers.length || !allTiers.every((k) => Object.hasOwn(poolBuildDeltas.tierDeltas, k))) {
                return null;
              }
              const costEx = computeSingleAddStepCostEx(hoveredPopover.ref.id, stepPool.consumedOmenIds, craftPrices, ctx);
              const ev = computeSingleStepExpectedValue(stepPool.report, {}, costEx, poolBuildDeltas.tierDeltas);
              if (ev.evaluatedWeightPct <= 0) return null;
              return (
                <div
                  data-testid="craft-hover-expected-value"
                  className="text-[11px] text-sky-200 bg-sky-500/12 border border-sky-400/35 rounded px-2 py-1 font-mono break-words"
                >
                  ⚡ {uiText(
                    locale,
                    `单步期望：${formatSignedNum(ev.expectedDpsDeltaPct, 2)}% DPS / ${formatSignedNum(ev.expectedEhpDeltaPct, 2)}% EHP · 正提升 ${Math.round(ev.dpsUpgradeChance * 100)}%` + (costEx > 0 ? ` · ${formatSignedNum(ev.dpsPctPerEx, 3)}%/Ex` : ''),
                    `Step EV: ${formatSignedNum(ev.expectedDpsDeltaPct, 2)}% DPS / ${formatSignedNum(ev.expectedEhpDeltaPct, 2)}% EHP · +DPS ${Math.round(ev.dpsUpgradeChance * 100)}%` + (costEx > 0 ? ` · ${formatSignedNum(ev.dpsPctPerEx, 3)}%/Ex` : ''),
                    `單步期望：${formatSignedNum(ev.expectedDpsDeltaPct, 2)}% DPS / ${formatSignedNum(ev.expectedEhpDeltaPct, 2)}% EHP · 正提升 ${Math.round(ev.dpsUpgradeChance * 100)}%` + (costEx > 0 ? ` · ${formatSignedNum(ev.dpsPctPerEx, 3)}%/Ex` : ''),
                  )}
                </div>
              );
            })()}

            {popDetail.disabledReason && (
              <div className="text-[11px] text-amber-200 bg-amber-500/12 border border-amber-400/35 rounded px-2 py-1 break-words">
                ⚠ {uiText(locale, '当前不可用：', 'Unavailable: ', '目前不可用：')}
                {formatCraftText(popDetail.disabledReason, locale)}
              </div>
            )}

            {popDetail.proTip && (
              <div className="text-[10px] text-zinc-400 leading-relaxed break-words">
                💡 {formatCraftText(popDetail.proTip, locale)}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
