import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ClipboardPaste,
  Coins,
  Compass,
  GitBranch,
  Link2,
  ListOrdered,
  LoaderCircle,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { getWeaponSetForSlot, type Build, type CalcOutput, type EquipmentSlotId, type Locale } from '@webpob/core';
import { getCraftMetaForGame, lookupBaseNameZh, lookupBaseNameZhTw } from '@webpob/data';
import { candidateFitsSlot } from '../../utils/tradeCandidate';
import {
  analyzeOptimalItemLevels,
  applyCraftEconomyPreset,
  CRAFT_ECONOMY_PRESETS,
  buildRouteDecisionTree,
  computePoolProbabilities,
  createBlankCraftingItem,
  exportCraftingItemToCore,
  inferSlotTypeFromItemClass,
  instantiateRolledMod,
  POE2_CRAFT_FORMULA_RECIPES,
  DEFAULT_CRAFT_PRICES,
  extractTargetsFromItemState,
  getAffixCapacities,
  getMaterialPriceEx,
  importCoreItemToCrafting,
  resolveBreachSkillPromotion,
  solveCraftingRoutes,
  type CraftDataContext,
  type CraftFlexibleTargetGroup,
  type CraftFormulaRecipe,
  type CraftingItemState,
  type CraftPriceTable,
  type CraftRouteGoal,
  type CraftTargetAffix,
  type SolvedCraftRoute,
} from '@webpob/craft';
import { t as translate, toTraditionalZh, uiText } from '@webpob/i18n';
import { ItemIcon } from '../ItemIcon';
import { CraftMaterialIcon } from './CraftMaterialIcon';
import { CraftMonteCarloDrawer } from './CraftMonteCarloDrawer';
import { useWebPobStore, weaponComparisonSlot } from '../../store/useWebPobStore';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import { CraftingDecisionTreeView } from './CraftingDecisionTreeView';

import {
  formatCraftText,
  getRoutePlannerEditableMaterials,
  getCraftItemIconSpec,
  getCraftMaterialLabel,
  listCraftGuideGoalGroups,
} from '../../utils/poe2/craftingGuide';

import {
  exportCraftPricesPayload, importCraftPricesPayload,
  createCraftPlanId, encodeCraftPlanShareCode, loadSavedCraftPricesFromStorage, saveCraftPlanRecord, saveCraftPricesToStorage,
  type SavedCraftPlanRecord, type SavedCraftRouteSummary,
} from '../../storage/craftStorage';

import { analyzeOptimalItemLevelsInWorker, solveCraftingRoutesInWorker } from '../../workers/craftSolverWorkerClient';
import { parseCraftItemPaste } from '../../utils/poe2/craftingWorkbenchHelpers';

import {
  buildRepairedRouteGoal, describeTargetIssue, diagnoseRouteTargets, eligibleRouteStartingItem, type RepairStrategy,
} from '../../utils/poe2/routeGoalRepair';

interface PlannerJob<T> {
  run: (signal: AbortSignal) => Promise<T>;
  server: () => T;
}

function usePlannerReport<T>(job: PlannerJob<T> | null) {
  const [last, setLast] = useState<{ job: PlannerJob<T>; result: T | null } | null>(null);
  useEffect(() => {
    if (!job) {
      setLast(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    // Coalesce keystrokes and the target-seeding render when opening the modal.
    const timer = setTimeout(() => {
      void job.run(signal).then(
        result => { if (!signal.aborted) setLast({ job, result }); },
        () => { if (!signal.aborted) setLast({ job, result: null }); },
      );
    }, 80);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [job]);
  // Static server rendering has no effects. Browsers always use the asynchronous client.
  if (typeof window === 'undefined') return { result: job?.server() ?? null, pending: false, failed: false };
  return {
    result: job ? last?.result ?? null : null,
    pending: !!job && last?.job !== job,
    failed: !!job && last?.job === job && last.result === null,
  };
}

export const loadSavedCraftPrices = loadSavedCraftPricesFromStorage;

export function summarizeCraftRoute(
  { strategyId, titleEn, titleZh, titleZhTw, expectedCostEx }: SolvedCraftRoute,
  divineToExalt: number,
): SavedCraftRouteSummary {
  return { strategyId, titleEn, titleZh, titleZhTw, expectedCostEx, divineToExalt };
}

export function formatExAndDiv(costEx: number, divineToExalt: number): string {
  const roundedEx = costEx >= 100 ? Math.round(costEx) : Number(costEx.toFixed(1));
  if (divineToExalt > 0 && costEx >= divineToExalt * 0.5) {
    const div = costEx / divineToExalt;
    const divStr = div >= 100 ? Math.round(div).toLocaleString() : div.toFixed(1);
    return `${roundedEx.toLocaleString()} Ex (≈ ${divStr} Div)`;
  }
  return `${roundedEx.toLocaleString()} Ex`;
}

export function formatBaseName(baseName: string, locale: Locale): string {
  if (locale === 'en') return baseName;
  const extra = getCraftMetaForGame('poe2')?.extraBases?.[baseName];
  if (locale === 'zh-TW') {
    return (
      lookupBaseNameZhTw(baseName, 'poe2') ??
      extra?.zhTw ??
      toTraditionalZh(lookupBaseNameZh(baseName, 'poe2') ?? extra?.zh ?? baseName)
    );
  }
  return lookupBaseNameZh(baseName, 'poe2') ?? extra?.zh ?? baseName;
}

export async function copyCraftPlan(plan: SavedCraftPlanRecord, kind: 'link' | 'code', locale: Locale) {
  try {
    const code = await encodeCraftPlanShareCode(plan);
    const link = window.location.origin + window.location.pathname + '#craft=' + code;
    await navigator.clipboard.writeText(kind === 'link' ? link : code);
    return kind === 'link'
      ? uiText(locale, '已复制分享链接', 'Share link copied', '已複製分享連結')
      : uiText(locale, '已复制分享码', 'Share code copied', '已複製分享碼');
  } catch {
    return uiText(locale, '复制失败，请检查剪贴板权限或导出文件。', 'Copy failed. Check clipboard access or export a file.',
      '複製失敗，請檢查剪貼簿權限或匯出檔案。');
  }
}

type Focus = 'balanced' | 'dps' | 'ehp' | 'life' | 'es';
interface Suggestion {
  target: CraftTargetAffix;
  gain: Record<Exclude<Focus, 'balanced'>, number>;
  score: number;
  absoluteGain?: number;
}

function stats(calc: CalcOutput) {
  return {
    dps: calc.offence.fullDps ?? calc.offence.totalDps, ehp: calc.defence.effectiveHitPool,
    life: calc.defence.life, es: calc.defence.energyShield,
  };
}

interface SuggestionInput {
  build: Build;
  activeCalc?: CalcOutput;
  slot: EquipmentSlotId;
  ctx: CraftDataContext;
  baseName: string;
  itemLevel: number;
  locale: Locale;
}

export function canSuggestBuildModsForSlot(
  build: Build | undefined,
  slot: EquipmentSlotId | 'Any',
  baseName: string,
  itemLevel: number,
  ctx: CraftDataContext,
): boolean {
  if (build?.game !== 'poe2' || slot === 'Any') return false;
  const base = ctx.bases[baseName];
  if (!base) return false;
  const itemClass = base.itemClass ?? base.itemType ?? '';
  if (itemClass === 'Jewel') return false;
  const probe = exportCraftingItemToCore(createBlankCraftingItem(baseName, ctx, { rarity: 'RARE', itemLevel, slotType: slot }));
  return candidateFitsSlot(probe, base, slot, 'poe2', false, build);
}

export async function evaluateBuildMods(
  { build, activeCalc, slot, ctx, baseName, itemLevel, locale }: SuggestionInput,
  focus: Focus, signal: AbortSignal,
): Promise<Suggestion[]> {
  signal.throwIfAborted();
  const baseline = { ...build, activeWeaponSet: getWeaponSetForSlot(slot) ?? build.activeWeaponSet };
  const hand = weaponComparisonSlot(baseline, slot);
  const blank = createBlankCraftingItem(baseName, ctx, { rarity: 'RARE', itemLevel, slotType: hand });
  const pool = computePoolProbabilities(blank, ctx);
  let id = blank.id;
  while (baseline.items[id]) id += '_';
  const preview = (state: CraftingItemState): Build => ({
    ...baseline, items: { ...baseline.items, [id]: { ...exportCraftingItemToCore(state), id } },
    equipped: { ...baseline.equipped, [hand]: id },
  });
  // Equip the same blank base first to isolate each modifier's marginal gain.
  const reference = await calculateBatchInWorker([{ key: 'blank', build: preview(blank) }], locale);
  signal.throwIfAborted();
  const before = stats(reference.blank!);
  const current = activeCalc && stats(activeCalc);
  const groups = [...pool.prefixGroups, ...pool.suffixGroups];
  const results: Suggestion[] = [];
  // The shared calc worker cannot interrupt an individual batch. Bound outstanding work
  // and check cancellation before scheduling the next one.
  for (let start = 0; start < groups.length; start += 12) {
    signal.throwIfAborted();
    const batch = groups.slice(start, start + 12).map(({ side, group, tiers }) => {
      const { mod, tierRank } = tiers[0]!;
      const affix = instantiateRolledMod(mod, side, () => 0.5, { tierRank });
      const target: CraftTargetAffix = {
        group, side, maxTierRank: tierRank, sourcePool: affix.pool,
        sampleEn: affix.enLines.join(' / '), sampleZh: affix.zhLines.join(' / '), sampleZhTw: affix.zhTwLines.join(' / '),
      };
      const state = side === 'P' ? { ...blank, prefixes: [affix] } : { ...blank, suffixes: [affix] };
      return { key: side + ':' + group, build: preview(state), target };
    });
    const output = await calculateBatchInWorker(batch.map(({ key, build }) => ({ key, build })), locale);
    signal.throwIfAborted();
    for (const { key, target } of batch) {
      const after = stats(output[key]!);
      const percent = (k: keyof typeof before) => before[k] > 0 ? 100 * (after[k] - before[k]) / before[k] : 0;
      const gain = { dps: percent('dps'), ehp: percent('ehp'), life: percent('life'), es: percent('es') };
      // A blank base may have zero ES. Show the absolute gain when a percentage is undefined.
      const absoluteGain = focus !== 'balanced' && before[focus] === 0 ? after[focus] : undefined;
      const score = focus === 'balanced' ? (gain.dps + gain.ehp) / 2
        : absoluteGain === undefined ? gain[focus] : absoluteGain / (current?.[focus] || 1);
      if (score > 0 && Number.isFinite(score)) results.push({ target, gain, score, absoluteGain });
    }
  }
  return results.sort((a, b) => b.score - a.score);
}

export function topBuildMods(ranked: Suggestion[], capacities: ReturnType<typeof getAffixCapacities>,
  flexible: CraftFlexibleTargetGroup[]) {
  const reserved = new Set(flexible.flatMap(group => group.groups));
  return (['P', 'S'] as const).flatMap(side => {
    const limit = side === 'P' ? capacities.maxPrefixes : capacities.maxSuffixes;
    const used = flexible.filter(g => g.side === side).reduce((count, g) => count + Math.max(1, g.minCount), 0);
    return ranked.filter(s => s.target.side === side && !reserved.has(s.target.group))
      .slice(0, Math.max(0, Math.min(2, limit - used)));
  });
}

function BuildModPicker({ build, activeCalc, slot, baseName, itemLevel, ctx, locale, capacities, flexible, apply }:
  SuggestionInput & {
    capacities: ReturnType<typeof getAffixCapacities>;
    flexible: CraftFlexibleTargetGroup[];
    apply: (targets: CraftTargetAffix[]) => void;
  }) {
  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const [focus, setFocus] = useState<Focus>('balanced');
  const [ranked, setRanked] = useState<Suggestion[] | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const controller = useRef<AbortController | null>(null);
  const loading = status === 'loading';
  useEffect(() => {
    setRanked(null);
    setStatus('idle');
    return () => controller.current?.abort();
  }, [build, activeCalc, slot, baseName, itemLevel, ctx, locale, focus]);

  async function suggest() {
    controller.current?.abort();
    if (loading) {
      setStatus('idle');
      return;
    }
    setRanked(null);
    setStatus('loading');
    controller.current = new AbortController();
    const { signal } = controller.current;
    try {
      const rows = await evaluateBuildMods({ build, activeCalc, slot, baseName, itemLevel, ctx, locale }, focus, signal);
      if (signal.aborted) return;
      setRanked(rows);
      setStatus('idle');
    } catch {
      if (!signal.aborted) setStatus('error');
    }
  }

  const picks = topBuildMods(ranked ?? [], capacities, flexible);
  const signed = (value: number) => (value >= 0 ? '+' : '') + value.toFixed(1) + '%';
  const labels = {
    balanced: text('均衡', 'Balanced', '均衡'), dps: 'DPS', ehp: 'EHP',
    life: text('生命', 'Life', '生命'), es: text('能量护盾', 'ES', '能量護盾'),
  };
  return (
    <div className="min-w-0 space-y-1.5 rounded bg-sky-950/30 p-2 text-[11px] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={text('推荐侧重', 'Build focus', '推薦重點')} value={focus}
          className="max-w-full rounded bg-slate-900 p-1.5" onChange={e => setFocus(e.target.value as Focus)}>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button type="button" data-testid="craft-route-suggest-build-mods-btn" onClick={suggest}
          className="inline-flex items-center gap-1 rounded border border-sky-400/40 px-2 py-1.5 text-sky-100">
          {loading ? <LoaderCircle className="animate-spin" size={14} /> : <Sparkles size={14} />}
          {loading ? text('取消计算', 'Cancel', '取消計算')
            : text('按当前 BD 推荐目标词缀', 'Suggest Top Build Mods', '依目前 BD 推薦目標詞綴')}
        </button>
      </div>
      {status === 'error' && <p role="alert" className="text-red-200">
        {text('计算失败，请重试。', 'Calculation failed. Try again.', '計算失敗，請重試。')}
      </p>}
      {ranked && (picks.length ? <>
        <p className="text-slate-400">{text('单词缀最高可用阶中值，与空白底材对比。', 'Individual gains vs. blank base at top available tier midpoint.',
          '單詞綴最高可用階中值，與空白基底比較。')}</p>
        {picks.map(({ target, gain, absoluteGain }) => (
          <div key={target.side + target.group} className="flex flex-wrap items-center justify-between gap-1">
            <span>{target.side === 'P' ? text('前缀', 'Prefix', '前綴') : text('后缀', 'Suffix', '後綴')} · {formatCraftText(
              (locale === 'en' ? target.sampleEn : locale === 'zh-TW' ? target.sampleZhTw : target.sampleZh) ?? '', locale,
            )}</span>
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 tabular-nums text-emerald-200">
              {focus === 'dps' && absoluteGain !== undefined ? '+' + absoluteGain.toFixed(1) : signed(gain.dps)} DPS /{' '}
              {focus === 'ehp' && absoluteGain !== undefined ? '+' + absoluteGain.toFixed(1) : signed(gain.ehp)} EHP
              {(focus === 'life' || focus === 'es') && (
                <> / {absoluteGain !== undefined ? '+' + absoluteGain.toFixed(1) : signed(gain[focus])} {labels[focus]}</>
              )}
            </span>
          </div>
        ))}
        <button type="button" data-testid="craft-route-apply-build-mods-btn" onClick={() => apply(picks.map(s => s.target))}
          className="rounded bg-emerald-800 px-2 py-1 text-white">
          {text('替换固定目标', 'Replace fixed targets', '替換固定目標')} ({picks.length})
        </button>
      </> : <p role="status">{text('没有可用的增益词缀。', 'No available modifiers improve this focus.', '沒有可用的增益詞綴。')}</p>)}
    </div>
  );
}

function localizedTargets(source: readonly CraftTargetAffix[], baseName: string, itemLevel: number, ctx: CraftDataContext) {
  const groups = listCraftGuideGoalGroups(baseName, itemLevel, ctx);
  return source.map((target: CraftTargetAffix) => {
    const match = groups.find(g => g.side === target.side && g.group === target.group &&
      (!target.sourcePool || (g.origin === 'normal' ? (ctx.modById.get(g.bestModId)?.p ?? 'item') : g.origin) === target.sourcePool))
      ?? groups.find(g => g.side === target.side && g.group === target.group);
    return {
      ...target,
      sampleEn: target.sampleEn ?? match?.sampleEn ?? target.group,
      sampleZh: target.sampleZh ?? match?.sampleZh ?? '目标词缀',
      sampleZhTw: target.sampleZhTw ?? match?.sampleZhTw ?? target.sampleZh ?? match?.sampleZh ?? '目標詞綴',
    };
  });
}

function matchingRecipes(itemClass: string, ctx: CraftDataContext) {
  const slot = inferSlotTypeFromItemClass(itemClass);
  const available = POE2_CRAFT_FORMULA_RECIPES.filter(recipe => ctx.bases[recipe.baseName]);
  const exact = available.filter(recipe => ctx.bases[recipe.baseName]?.itemClass === itemClass);
  if (exact.length) return exact.slice(0, 3);
  if (!itemClass || slot === 'Any') return [];
  return available.filter(recipe =>
    slot === 'Weapon 2' ? recipe.slot === 'Shield' :
      inferSlotTypeFromItemClass(ctx.bases[recipe.baseName]!.itemClass ?? '') === slot,
  ).slice(0, 3);
}

const recoveryButton = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-amber-400/40 px-2.5 py-1.5 text-xs text-amber-100 hover:bg-amber-400/15';

export function extractReversePasteGoal(text: string, locale: Locale, ctx: CraftDataContext) {
  const { item, error } = parseCraftItemPaste(text, locale);
  if (!item) return { error, goal: null };
  const imported = importCoreItemToCrafting(item, ctx);
  const targets = extractTargetsFromItemState(imported, ctx);
  if (!targets.length) {
    return { goal: null, error: uiText(locale,
      '该装备没有可反推的外延词缀。',
      'No explicit modifiers found on pasted item.',
      '該裝備沒有可反推的外延詞綴。') };
  }
  return { error: null, goal: { baseName: imported.baseName, itemLevel: imported.itemLevel, targets } };
}

interface CraftingRoutePlannerModalProps {
  open: boolean;
  initialPriceDrawerOpen?: boolean;
  onClose: () => void;
  locale: Locale;
  ctx: CraftDataContext;
  currentWorkbenchItem: CraftingItemState;
  initialRecipe?: CraftFormulaRecipe | null;
  initialSavedPlan?: SavedCraftPlanRecord | null;
  activeBuild?: Build;
  activeCalc?: CalcOutput;
  targetSlot?: EquipmentSlotId | 'Any';
  onSavedPlansChanged?: () => void | Promise<void>;
  onOpenFormulaBook?: () => void;
  onStartGuidedRoute: (
    goal: CraftRouteGoal,
    route: SolvedCraftRoute,
    prepareStartingBase: boolean,
  ) => void;
}

export function CraftingRoutePlannerModal({
  open,
  initialPriceDrawerOpen = false,
  onClose,
  locale,
  ctx,
  currentWorkbenchItem: bench,
  initialRecipe,
  initialSavedPlan,
  activeBuild,
  activeCalc,
  targetSlot = 'Any',
  onSavedPlansChanged,
  onOpenFormulaBook,
  onStartGuidedRoute,
}: CraftingRoutePlannerModalProps) {
  const storedBuild = useWebPobStore(s => open && !activeBuild && targetSlot !== 'Any' ? s.build : undefined);
  const build = activeBuild ?? storedBuild;
  const plan = !initialRecipe && open ? initialSavedPlan : null;
  const saved = plan?.goal;
  const currentWorkbenchItem = saved?.startingItem ?? plan?.workbenchState ?? bench;
  const initialBase = initialRecipe?.baseName ?? saved?.baseName ?? plan?.baseName ?? currentWorkbenchItem.baseName;
  const initialLevel = initialRecipe?.recommendedIlvl ?? saved?.itemLevel ?? plan?.itemLevel ?? currentWorkbenchItem.itemLevel;
  const initialTargets = useMemo(() => {
    const source = initialRecipe?.plannerTargets ?? saved?.targets;
    if (!source) return extractTargetsFromItemState(currentWorkbenchItem, ctx);
    return localizedTargets(source, initialBase, initialLevel, ctx);
  }, [initialRecipe, saved, currentWorkbenchItem, ctx, initialBase, initialLevel]);
  const initialPrice = Number.isFinite(saved?.marketFinishedPriceEx) ? String(saved?.marketFinishedPriceEx) : '';
  const initialPromotion = Boolean((initialRecipe ?? saved)?.promoteSkillPlusOneViaBreach);
  const initialAllowLegacyOmens = Boolean(saved?.allowLegacyOmens);
  const [{ baseName, itemLevel, replacementStartingItem }, setRouteBase] = useState<{
    baseName: string; itemLevel: number; replacementStartingItem?: CraftingItemState;
  }>({ baseName: initialBase, itemLevel: initialLevel });
  const setItemLevel = (level: number) => {
    if (level !== itemLevel) setRouteBase({ baseName, itemLevel: level });
  };
  const [targets, setTargets] = useState<CraftTargetAffix[]>(initialTargets);
  const [flexibleGroups, setFlexibleGroups] = useState<CraftFlexibleTargetGroup[]>(saved?.flexibleGroups ?? []);
  const [useCurrentItemAsStart, setUseCurrentItemAsStart] = useState(Boolean(saved?.startingItem || currentWorkbenchItem.runes.length > 0));
  const [allowLegacyOmens, setAllowLegacyOmens] = useState(initialAllowLegacyOmens);
  const [marketPriceInput, setMarketPriceInput] = useState(initialPrice);
  const [marketPriceUnit, setMarketPriceUnit] = useState<'ex' | 'div'>('ex');
  const [promoteSkillPlusOneViaBreach, setPromoteSkillPlusOneViaBreach] = useState(initialPromotion);
  const [routeViewMode, setRouteViewMode] = useState<'steps' | 'tree'>('steps');

  const [pickerSide, setPickerSide] = useState<'ALL' | 'P' | 'S'>('ALL');
  const [pickerSearch, setPickerSearch] = useState('');
  const resultPanel = useRef<HTMLDivElement>(null);
  const revealResult = useRef(false);
  const pasteBox = useRef<HTMLTextAreaElement>(null);
  const [reversePasteOpen, setReversePasteOpen] = useState(false);
  const [reversePasteText, setReversePasteText] = useState('');
  const [reverseError, setReverseError] = useState<string | null>(null);

  const [priceDrawerOpen, setPriceDrawerOpen] = useState(initialPriceDrawerOpen);
  const priceFile = useRef<HTMLInputElement>(null);
  const [priceNotice, setPriceNotice] = useState<string | null>(null);
  const [prices, setPrices] = useState<CraftPriceTable>(() => loadSavedCraftPrices());
  const [selectedStrategyId, setSelectedStrategyId] = useState<string | null>(plan?.routeSummary?.strategyId ?? null);
  const [shareNotice, setShareNotice] = useState('');
  const [saveName, setSaveName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<boolean | null>(null);
  const [prepareCleanStart, setPrepareCleanStart] = useState<boolean>(true);

  // Sync base and targets when modal opens (either from a Formula Book recipe or the workbench)
  useEffect(() => {
    if (!open) return;
    setPriceDrawerOpen(initialPriceDrawerOpen);
    setPriceNotice(null);
    setPrices(loadSavedCraftPrices());
    setSelectedStrategyId(plan?.routeSummary?.strategyId ?? null);
    setRouteViewMode('steps');
    setFlexibleGroups(saved?.flexibleGroups ?? []);
    setPromoteSkillPlusOneViaBreach(initialPromotion);
    setAllowLegacyOmens(initialAllowLegacyOmens);
    setUseCurrentItemAsStart(Boolean(saved?.startingItem || currentWorkbenchItem.runes.length > 0));
    setMarketPriceUnit('ex');
    setMarketPriceInput(initialPrice);
    setSaveName(null);
    setSaveResult(null);
    setPrepareCleanStart(true);
    setRouteBase({ baseName: initialBase, itemLevel: initialLevel });
    if (initialRecipe || plan || initialTargets.length) {
      setTargets(initialTargets);
      return;
    }

    // Seed 3 sensible default targets when opened on a blank white item so users see an instant route demo
    const groups = listCraftGuideGoalGroups(
      currentWorkbenchItem.baseName,
      currentWorkbenchItem.itemLevel,
      ctx,
    );
    const p1 = groups.find((g) => g.side === 'P' && g.origin === 'normal');
    const s1 = groups.find((g) => g.side === 'S' && g.origin === 'normal');
    const s2 = groups.find(
      (g) => g.side === 'S' && g.origin === 'normal' && g.group !== s1?.group,
    );
    const seeded: CraftTargetAffix[] = [];
    for (const grp of [p1, s1, s2]) {
      if (!grp) continue;
      seeded.push({
        side: grp.side,
        group: grp.group,
        maxTierRank: Math.min(2, grp.totalTiers),
        sampleEn: grp.sampleEn,
        sampleZh: grp.sampleZh,
        sampleZhTw: grp.sampleZhTw,
      });
    }
    setTargets(seeded);
  }, [open, initialPriceDrawerOpen, initialRecipe, plan, saved, initialPromotion, initialAllowLegacyOmens, initialPrice, initialBase, initialLevel, initialTargets, currentWorkbenchItem, ctx]);

  const availableGroups = useMemo(
    () => (open ? listCraftGuideGoalGroups(baseName, itemLevel, ctx) : []),
    [open, baseName, itemLevel, ctx],
  );

  const selectedBaseClass = ctx.bases[baseName]?.itemClass ?? ctx.bases[baseName]?.itemType ?? '';
  const editableMaterials = getRoutePlannerEditableMaterials(selectedBaseClass, ctx, locale);

  const pCount = targets.filter((t) => t.side === 'P').length;
  const sCount = targets.filter((t) => t.side === 'S').length;
  const flexPCount = flexibleGroups.filter((g) => g.side === 'P').reduce((sum, g) => sum + Math.max(1, g.minCount), 0);
  const flexSCount = flexibleGroups.filter((g) => g.side === 'S').reduce((sum, g) => sum + Math.max(1, g.minCount), 0);

  const benchMatchesGoalBase = currentWorkbenchItem.baseName === baseName && currentWorkbenchItem.itemLevel === itemLevel;
  const candidate = eligibleRouteStartingItem(baseName, itemLevel, replacementStartingItem ?? currentWorkbenchItem);
  const canUseCurrentItemAsStart = Boolean(candidate && (
    candidate.prefixes.length || candidate.suffixes.length || candidate.runes.length ||
    candidate.prefixLimitBonus || candidate.suffixLimitBonus || candidate.craftedLimitBonus
  ));
  const startingItem = useCurrentItemAsStart && canUseCurrentItemAsStart ? candidate : undefined;

  const capacities = useMemo(() => {
    const base = startingItem
      ? { ...startingItem, rarity: 'RARE' as const }
      : createBlankCraftingItem(baseName, ctx, { itemLevel, rarity: 'RARE' });
    return getAffixCapacities(base);
  }, [startingItem, baseName, itemLevel, ctx]);

  const canPromoteBreach = useMemo(
    () =>
      Boolean(resolveBreachSkillPromotion(baseName, itemLevel, targets, ctx, prices)) &&
      (targets.some((t) => t.group === 'LocalMaximumQuality') ||
        pCount + flexPCount < capacities.maxPrefixes),
    [baseName, itemLevel, targets, ctx, prices, pCount, flexPCount, capacities.maxPrefixes],
  );

  const effectivePromoteBreach = promoteSkillPlusOneViaBreach && canPromoteBreach;

  const marketFinishedPriceEx = useMemo(() => {
    const parsed = Number(marketPriceInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
    return marketPriceUnit === 'div' ? parsed * prices.divineToExalt : parsed;
  }, [marketPriceInput, marketPriceUnit, prices.divineToExalt]);

  const goal: CraftRouteGoal = useMemo(
    () => ({
      baseName,
      itemLevel,
      targets,
      ...(startingItem ? { startingItem } : {}),
      ...(flexibleGroups.length > 0 ? { flexibleGroups } : {}),
      ...(allowLegacyOmens ? { allowLegacyOmens: true } : {}),
      ...(marketFinishedPriceEx !== undefined ? { marketFinishedPriceEx } : {}),
      ...(effectivePromoteBreach ? { promoteSkillPlusOneViaBreach: true } : {}),
    }),
    [
      baseName,
      itemLevel,
      targets,
      startingItem,
      flexibleGroups,
      allowLegacyOmens,
      marketFinishedPriceEx,
      effectivePromoteBreach,
    ],
  );

  const hasTargets = targets.length > 0 || flexibleGroups.length > 0;
  const diagnostic = useMemo(() => open ? diagnoseRouteTargets({ ...goal, ctx }) : null,
    [open, baseName, itemLevel, targets, flexibleGroups, goal.startingItem, effectivePromoteBreach, ctx]);
  const levels = usePlannerReport(useMemo(() => {
    if (!open || !hasTargets) return null;
    const opts = {
      flexibleGroups,
      promoteSkillPlusOneViaBreach: effectivePromoteBreach,
      ...(goal.startingItem ? { startingItem: goal.startingItem } : {}),
    };
    return {
      run: (signal: AbortSignal) => analyzeOptimalItemLevelsInWorker(baseName, itemLevel, targets, ctx, opts, signal),
      server: () => analyzeOptimalItemLevels(baseName, itemLevel, targets, ctx, opts),
    };
  }, [open, hasTargets, baseName, itemLevel, targets, ctx, flexibleGroups, effectivePromoteBreach, goal.startingItem]));
  const routes = usePlannerReport(useMemo(() => open && hasTargets ? {
    run: (signal: AbortSignal) => solveCraftingRoutesInWorker(goal, prices, ctx, signal),
    server: () => solveCraftingRoutes(goal, ctx, prices),
  } : null, [open, hasTargets, goal, prices, ctx]));
  const ilvlReport = levels.result;
  const report = routes.result;

  // The recovery card sits above the editor on phones. Follow the newly solved
  // route when it moves below the editor, but never interrupt manual edits.
  useEffect(() => {
    if (routes.pending) return;
    if (revealResult.current && report?.feasible && window.matchMedia('(max-width: 1023px)').matches) {
      resultPanel.current?.scrollIntoView({ block: 'start' });
    }
    revealResult.current = false;
  }, [routes.pending, report]);

  const activeRoute: SolvedCraftRoute | null = useMemo(() => {
    if (!report || report.routes.length === 0) return null;
    return (
      report.routes.find((r) => r.strategyId === selectedStrategyId) ??
      report.routes.find(r => r.recommended) ?? report.routes[0] ??
      null
    );
  }, [report, selectedStrategyId]);

  useEffect(() => setShareNotice(''), [goal, activeRoute, open]);

  const defaultPlanName = `${formatBaseName(baseName, locale)} · iLvl ${itemLevel} · ${targets.length + flexibleGroups.length} ${uiText(locale, '个目标', 'targets', '個目標')}`;
  function routeRecord(): SavedCraftPlanRecord {
    const now = Date.now();
    return {
      id: createCraftPlanId(now), name: saveName?.trim() || defaultPlanName, mode: 'route', baseName, itemLevel,
      slot: targetSlot, createdAt: now, updatedAt: now, goal,
      routeSummary: activeRoute ? summarizeCraftRoute(activeRoute, prices.divineToExalt) : undefined,
    };
  }

  async function saveRoute() {
    if (!saveName?.trim() || !hasTargets || routes.pending || saving) return;
    setSaving(true);
    const result = await saveCraftPlanRecord(routeRecord());
    setSaving(false);
    setSaveResult(result.ok);
    if (result.ok) {
      setSaveName(null);
      await onSavedPlansChanged?.();
    }
  }

  const decisionTree = useMemo(
    () =>
      open && report && activeRoute && routeViewMode === 'tree'
        ? buildRouteDecisionTree(activeRoute, report.goal, ctx)
        : null,
    [open, activeRoute, routeViewMode, report, ctx],
  );

  const flexiblePresets = useMemo<CraftFlexibleTargetGroup[]>(() => {
    if (!open || availableGroups.length === 0) return [];
    const bySide = (side: 'P' | 'S') =>
      new Set(availableGroups.filter((g) => g.side === side && g.origin === 'normal').map((g) => g.group));
    const pSet = bySide('P');
    const sSet = bySide('S');
    const presets: CraftFlexibleTargetGroup[] = [];
    const eleRes = ['FireResistance', 'ColdResistance', 'LightningResistance'].filter(
      (g) => sSet.has(g) && !targets.some((t) => t.side === 'S' && t.group === g),
    );
    if (eleRes.length >= 2) {
      presets.push({
        id: 'flex_any_ele_res',
        side: 'S',
        groups: eleRes,
        minCount: 1,
        maxTierRank: 2,
        labelEn: 'Any Elemental Resistance (Fire / Cold / Lightning)',
        labelZh: '任意元素抗性（火 / 冰 / 电）',
        labelZhTw: '任意元素抗性（火 / 冰 / 電）',
      });
    }
    const attrs = ['Strength', 'Dexterity', 'Intelligence'].filter(
      (g) => sSet.has(g) && !targets.some((t) => t.side === 'S' && t.group === g),
    );
    if (attrs.length >= 2) {
      presets.push({
        id: 'flex_any_attr',
        side: 'S',
        groups: attrs,
        minCount: 1,
        maxTierRank: 2,
        labelEn: 'Any Attribute (STR / DEX / INT)',
        labelZh: '任意核心属性（力 / 敏 / 智）',
        labelZhTw: '任意核心屬性（力 / 敏 / 智）',
      });
    }
    const defs = [
      'IncreasedLife',
      'LocalEnergyShield',
      'LocalEnergyShieldPercent',
      'LocalPhysicalDamageReductionRating',
      'LocalEvasionRating',
    ].filter((g) => pSet.has(g) && !targets.some((t) => t.side === 'P' && t.group === g));
    if (defs.length >= 2) {
      presets.push({
        id: 'flex_any_defence',
        side: 'P',
        groups: defs,
        minCount: 1,
        maxTierRank: 2,
        labelEn: 'Any Core Defence Prefix (Life / ES / AR / EV)',
        labelZh: '任意防御前缀（生命 / 护盾 / 护甲 / 闪避）',
        labelZhTw: '任意防禦前綴（生命 / 護盾 / 護甲 / 閃避）',
      });
    }
    return presets;
  }, [open, availableGroups, targets]);

  if (!open || !diagnostic) return null;

  const text = (cn: string, en: string, tw: string) => uiText(locale, cn, en, tw);
  const repair = (strategy: RepairStrategy) => {
    const repaired = buildRepairedRouteGoal({ ...goal, ctx, strategy });
    revealResult.current = true;
    setTargets(repaired.targets);
    setRouteBase({
      baseName,
      itemLevel: repaired.itemLevel,
      replacementStartingItem: repaired.startingItem === currentWorkbenchItem ? undefined : repaired.startingItem,
    });
    setSelectedStrategyId(null);
  };
  const loadRecipe = (recipe: CraftFormulaRecipe) => {
    revealResult.current = true;
    setRouteBase({ baseName: recipe.baseName, itemLevel: recipe.recommendedIlvl });
    setTargets(localizedTargets(recipe.plannerTargets, recipe.baseName, recipe.recommendedIlvl, ctx));
    setFlexibleGroups([]);
    setPromoteSkillPlusOneViaBreach(Boolean(recipe.promoteSkillPlusOneViaBreach));
    setUseCurrentItemAsStart(false);
    setMarketPriceInput('');
    setSelectedStrategyId(null);
    setPickerSearch('');
    setPickerSide('ALL');
    setRouteViewMode('steps');
    setReversePasteOpen(false);
  };
  const browseBook = onOpenFormulaBook && (
    <button type="button" className={recoveryButton} onClick={onOpenFormulaBook}>
      <BookOpen size={14} />
      {hasTargets ? text('打开 1.0 公式宝典挑热门配方', 'Browse 1.0 Formula Book', '開啟 1.0 公式寶典挑熱門配方')
        : text('1.0 公式化宝典', '1.0 Formula Book', '1.0 公式化寶典')}
    </button>
  );

  const suggestionSlot = targetSlot === 'Any' ? inferSlotTypeFromItemClass(selectedBaseClass, baseName) : targetSlot;
  const totalPCount = pCount + flexPCount + (effectivePromoteBreach && !targets.some((t) => t.group === 'LocalMaximumQuality') ? 1 : 0);
  const totalSCount = sCount + flexSCount;

  const filteredPickerGroups = availableGroups.filter((g) => {
    if (pickerSide !== 'ALL' && g.side !== pickerSide) return false;
    if (targets.some((t) => t.side === g.side && t.group === g.group)) return false;
    if (!pickerSearch.trim()) return true;
    const q = pickerSearch.trim().toLowerCase();
    return `${g.sampleZh} ${g.sampleEn} ${g.sampleZhTw} ${g.group}`.toLowerCase().includes(q);
  });

  const handleAddTarget = (grp: (typeof availableGroups)[number]) => {
    if (grp.side === 'P' && totalPCount >= capacities.maxPrefixes) return;
    if (grp.side === 'S' && totalSCount >= capacities.maxSuffixes) return;
    setTargets((prev) => [
      ...prev,
      {
        side: grp.side,
        group: grp.group,
        maxTierRank: Math.max(grp.bestTierRank ?? 1, grp.totalTiers > 1 ? 2 : 1),
        sourcePool: grp.origin === 'normal' ? ctx.modById.get(grp.bestModId)?.p ?? 'item' : grp.origin,
        sampleEn: grp.sampleEn,
        sampleZh: grp.sampleZh,
        sampleZhTw: grp.sampleZhTw,
      },
    ]);
  };

  const handleAddFlexibleGroup = (preset: CraftFlexibleTargetGroup) => {
    if (flexibleGroups.some((g) => g.id === preset.id)) return;
    if (preset.side === 'P' && totalPCount >= capacities.maxPrefixes) return;
    if (preset.side === 'S' && totalSCount >= capacities.maxSuffixes) return;
    setFlexibleGroups((prev) => [...prev, preset]);
  };

  const handleReversePasteExtract = () => {
    if (!reversePasteText.trim()) return;
    const result = extractReversePasteGoal(reversePasteText, locale, ctx);
    setReverseError(result.error);
    if (!result.goal) return;
    setRouteBase({ baseName: result.goal.baseName, itemLevel: result.goal.itemLevel });
    setTargets(result.goal.targets);
    setFlexibleGroups([]);
    setUseCurrentItemAsStart(false);
    setPromoteSkillPlusOneViaBreach(false);
    setReversePasteOpen(false);
    setReversePasteText('');
  };

  const materialNameById = (id: string): string => {
    if (id === '__white_base__') {
      return uiText(locale, '白装底材', 'White Base', '白裝基底');
    }
    if (id === '__fractured_base__') {
      return uiText(locale, '市集单破溃底材', 'Pre-Fractured Base', '市集單分裂基底');
    }
    return getCraftMaterialLabel(id, ctx, locale);
  };

  const updatePriceField = (updater: (prev: CraftPriceTable) => CraftPriceTable) => {
    const next = updater(prices);
    setPrices(next);
    setPriceNotice(saveCraftPricesToStorage(next) ? null :
      uiText(locale, '物价未能保存到本地', 'Unable to save prices locally', '物價無法儲存至本機'));
  };

  const editMaterial = (id: string, value: number) => {
    const price = Math.max(id === 'DivineOrb' ? 1 : 0, value);
    updatePriceField(p => ({
      ...p, materials: { ...p.materials, [id]: price },
      ...(id === 'DivineOrb' ? { divineToExalt: price } : {}),
    }));
  };

  const exportPrices = () => {
    const json = JSON.stringify(exportCraftPricesPayload(prices), null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'webpob-craft-prices.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importPrices = async (file: File) => {
    try {
      if (file.size > 1024 * 1024 || !importCraftPricesPayload(JSON.parse(await file.text())).ok) {
        throw new Error('Invalid price file');
      }
      setPrices(loadSavedCraftPrices());
      setPriceNotice(uiText(locale, '物价已导入', 'Prices imported', '物價已匯入'));
    } catch {
      setPriceNotice(uiText(locale, '无法导入物价，请检查文件和本地存储。', 'Price import failed. Check the file and local storage.', '無法匯入物價，請檢查檔案和本機儲存空間。'));
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4"
      data-testid="craft-route-planner-modal"
      onClick={onClose}
    >
      <div
        className="pob-panel rounded-xl max-w-5xl w-full max-h-[90vh] flex flex-col border border-emerald-500/45 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#242c42] bg-[#101522] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Compass className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-bold text-emerald-200 break-words">
              {uiText(locale, 'PoE 2 最优做装路线', 'PoE 2 Optimal Crafting Route', 'PoE 2 最佳做裝路線')}
            </h3>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 border border-amber-400/50 text-amber-200 shrink-0">
              {translate(locale, 'craft.experimentalBadge')}
            </span>
            {(routes.pending || levels.pending) && (
              <span role="status" className="animate-pulse text-[11px] text-emerald-300">
                {uiText(locale, '计算中…', 'Calculating…', '計算中…')}
              </span>
            )}
            {(routes.failed || levels.failed) && (
              <span role="alert" className="text-[11px] text-rose-300">
                {uiText(locale, '计算失败，请重试', 'Calculation failed. Please retry.', '計算失敗，請重試')}
              </span>
            )}
            {report?.feasible && (
              <span className="hidden md:inline-block px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                MDP {report.computeTimeMs}ms
              </span>
            )}
          </div>

          <p className="basis-full min-w-0 break-words text-xs text-zinc-300">
            {uiText(
              locale,
              '选择目标词缀或粘贴成品，查看推荐步骤与预期造价。',
              'Choose target modifiers or paste a finished item to see the recommended steps and expected cost.',
              '選擇目標詞綴或貼上成品，查看建議步驟與預期造價。',
            )}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenFormulaBook && (
              <button
                type="button"
                data-testid="craft-route-open-formula-btn"
                onClick={onOpenFormulaBook}
                className="inline-flex max-w-full flex-wrap items-center gap-1 break-words px-2.5 py-1 rounded text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/45 text-amber-200 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{uiText(locale, '1.0 公式化宝典', 'Formula Book', '1.0 公式化寶典')}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="craft-route-reverse-open-btn"
              onClick={() => setReversePasteOpen((v) => !v)}
              className="inline-flex max-w-full flex-wrap items-center gap-1 break-words px-2.5 py-1 rounded text-xs font-semibold bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 cursor-pointer"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>{uiText(locale, '粘贴成品反推', 'Reverse-Craft Paste', '貼上成品反推')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const extracted = extractTargetsFromItemState(currentWorkbenchItem, ctx);
                if (extracted.length > 0) {
                  setRouteBase({ baseName: currentWorkbenchItem.baseName, itemLevel: currentWorkbenchItem.itemLevel });
                  setTargets(extracted);
                  setFlexibleGroups([]);
                  setUseCurrentItemAsStart(false);
                  setPromoteSkillPlusOneViaBreach(false);
                }
              }}
              className="inline-flex max-w-full flex-wrap items-center gap-1 break-words px-2.5 py-1 rounded text-xs bg-[#171d2e] hover:bg-[#1f273d] border border-[#2c3550] text-zinc-200 cursor-pointer"
            >
              <span>{uiText(locale, '提取当前装备', 'From Bench Item', '提取目前裝備')}</span>
            </button>
            <button
              type="button"
              data-testid="craft-route-price-toggle-btn"
              onClick={() => setPriceDrawerOpen((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border cursor-pointer ${
                priceDrawerOpen
                  ? 'bg-amber-500/25 border-amber-400/50 text-amber-100'
                  : 'bg-[#171d2e] hover:bg-[#1f273d] border-[#2c3550] text-amber-200'
              }`}
            >
              <Coins className="w-3.5 h-3.5" />
              <span>{uiText(locale, '物价表', 'Prices', '物價表')}</span>
            </button>
            <button
              type="button"
              data-testid="craft-route-close-btn"
              onClick={onClose}
              className="p-1 rounded text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6 sm:px-4 sm:pt-4 space-y-3 text-xs [overflow-wrap:anywhere]">
          <div
            data-testid="craft-route-disclaimer"
            role="note"
            className="flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-950/25 px-2.5 py-1 text-[10px] leading-snug text-amber-100/90 min-w-0"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <p className="min-w-0 break-words">{translate(locale, 'craft.routeDisclaimer')}</p>
          </div>
          {/* Collapsible Reverse-Craft Paste Box */}
          {reversePasteOpen && (
            <div className="rounded-lg border border-sky-400/45 bg-[#0e1626] p-3 space-y-2">
              <div className="text-xs font-bold text-sky-200">
                {uiText(
                  locale,
                  '粘贴市集或游戏内成品装备文本（Ctrl+C），自动提取底材、物等与目标词缀组合：',
                  'Paste any PoE 2 item text (Ctrl+C from game or trade) to extract its target affixes:',
                  '貼上市集或遊戲內成品裝備文字（Ctrl+C），自動提取基底、物等與目標詞綴組合：',
                )}
              </div>
              <textarea
                ref={pasteBox}
                rows={5}
                value={reversePasteText}
                onChange={(e) => {
                  setReversePasteText(e.target.value);
                  setReverseError(null);
                }}
                placeholder={uiText(
                  locale,
                  '在此粘贴装备文本（支持简中 / 繁中 / 英文）...',
                  'Paste PoE 2 item text here...',
                  '在此貼上裝備文字（支援繁中 / 簡中 / 英文）...',
                )}
                className="pob-input w-full rounded p-2 text-xs font-mono"
              />
              {reverseError && <div role="alert" className="text-rose-300 text-[11px]">{reverseError}</div>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReversePasteOpen(false)}
                  className="px-2.5 py-1 rounded bg-[#161c2c] border border-[#2a324b] text-zinc-300 cursor-pointer"
                >
                  {uiText(locale, '收起', 'Cancel', '收起')}
                </button>
                <button
                  type="button"
                  onClick={handleReversePasteExtract}
                  className="px-3 py-1 rounded font-bold bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/50 text-sky-100 cursor-pointer"
                >
                  {uiText(locale, '提取目标并反推路线', 'Extract & Solve Route', '提取目標並反推路線')}
                </button>
              </div>
            </div>
          )}

          {/* Collapsible Market Price Customization Drawer */}
          {priceDrawerOpen && (
            <div className="rounded-lg border border-amber-400/45 bg-[#161410] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-amber-200">
                  {uiText(
                    locale,
                    '自定义赛季通货与预兆单价（均以崇高石 Ex 计价，修改后实时重算最优路线）',
                    'Customize Currency & Omen Market Prices (in Exalted Orbs, auto-saved locally)',
                    '自訂賽季通貨與預兆單價（均以崇高石 Ex 計價，修改後即時重算最優路線）',
                  )}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updatePriceField(() => ({
                      ...DEFAULT_CRAFT_PRICES,
                      materials: { ...DEFAULT_CRAFT_PRICES.materials },
                    }))
                  }
                  className="inline-flex max-w-full flex-wrap items-center gap-1 break-words px-2 py-0.5 rounded text-[11px] bg-white/5 hover:bg-white/10 border border-white/15 text-zinc-300 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{uiText(locale, '恢复默认物价', 'Reset Defaults', '恢復預設物價')}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {CRAFT_ECONOMY_PRESETS.map(preset => (
                  <button key={preset.id} type="button" data-testid={`craft-price-preset-${preset.id}`}
                    title={uiText(locale, preset.descZh, preset.descEn, preset.descZhTw)}
                    onClick={() => updatePriceField(() => applyCraftEconomyPreset(preset.id))}
                    className="max-w-full rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-200 hover:bg-amber-500/20">
                    {uiText(locale, preset.labelZh, preset.labelEn, preset.labelZhTw)}
                  </button>
                ))}
                <button type="button" data-testid="craft-prices-export" onClick={exportPrices}
                  className="rounded border border-sky-400/40 px-2 py-1 text-sky-200">
                  {uiText(locale, '导出物价 JSON', 'Export Prices JSON', '匯出物價 JSON')}
                </button>
                <button type="button" data-testid="craft-prices-import" onClick={() => priceFile.current?.click()}
                  className="rounded border border-sky-400/40 px-2 py-1 text-sky-200">
                  {uiText(locale, '导入物价 JSON', 'Import Prices JSON', '匯入物價 JSON')}
                </button>
                <input type="file" ref={priceFile} hidden accept=".json,application/json" onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void importPrices(file);
                }} />
                {priceNotice && <span role="status" className="text-zinc-200">{priceNotice}</span>}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
                <label className="min-w-0 flex flex-col justify-between gap-1">
                  <span className="text-[10px] text-amber-300 whitespace-normal break-words leading-tight">
                    {uiText(locale, '1 神圣石 = ? Ex', '1 Divine = ? Ex', '1 神聖石 = ? Ex')}
                  </span>
                  <input
                    type="number"
                    min={1}
                    data-testid="craft-price-divine-rate"
                    value={prices.divineToExalt}
                    onChange={e => editMaterial('DivineOrb', Number(e.target.value))}
                    className="pob-input w-full rounded px-2 py-1 text-xs font-mono"
                  />
                </label>
                <label className="min-w-0 flex flex-col justify-between gap-1">
                  <span className="text-[10px] text-zinc-300 whitespace-normal break-words leading-tight">
                    {uiText(locale, '白装底材单价 (Ex)', 'White Base (Ex)', '白裝基底單價 (Ex)')}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={prices.whiteBaseCost}
                    onChange={(e) =>
                      updatePriceField((p) => ({
                        ...p,
                        whiteBaseCost: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="pob-input w-full rounded px-2 py-1 text-xs font-mono"
                  />
                </label>
                <label className="min-w-0 flex flex-col justify-between gap-1">
                  <span className="text-[10px] text-emerald-300 whitespace-normal break-words leading-tight">
                    {uiText(locale, '单破溃底材价 (Ex)', 'Fractured Base (Ex)', '單分裂基底價 (Ex)')}
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={prices.fracturedBaseCost}
                    onChange={(e) =>
                      updatePriceField((p) => ({
                        ...p,
                        fracturedBaseCost: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="pob-input w-full rounded px-2 py-1 text-xs font-mono"
                  />
                </label>
                {editableMaterials.map((item) => (
                  <label key={item.id} className="min-w-0 flex flex-col justify-between gap-1">
                    <span className="text-[10px] text-zinc-400 flex items-center gap-1 min-w-0">
                      <CraftMaterialIcon materialId={item.id} size={16} />
                      <span className="min-w-0 whitespace-normal break-words leading-tight">{item.label}</span>
                    </span>
                    <input
                      type="number"
                      min={item.id === 'DivineOrb' ? 1 : 0}
                      step="any"
                      data-testid={`craft-price-${item.id}`}
                      value={getMaterialPriceEx(item.id, prices, ctx)}
                      onChange={e => editMaterial(item.id, Number(e.target.value))}
                      className="pob-input w-full rounded px-2 py-1 text-xs font-mono"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Main 2-Column Layout: Left = Target Affix Builder | Right = Multi-Route Comparison & Steps */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            {/* LEFT (5 cols): Base & Target Affix Picker */}
            <div className="lg:col-span-5 space-y-2.5 min-w-0">
              <div className="rounded-lg border border-[#262f46] bg-[#121724] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ItemIcon
                      game="poe2"
                      item={{ baseName, rarity: 'RARE' }}
                      slotHint={getCraftItemIconSpec(selectedBaseClass).slotHint}
                      size="sm"
                      decorative
                    />
                    <div className="font-bold text-amber-200 truncate">
                      {formatBaseName(baseName, locale)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-zinc-400">{uiText(locale, '物等', 'iLvl', '物等')}</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={itemLevel}
                      onChange={(e) =>
                        setItemLevel(Math.min(100, Math.max(1, Number(e.target.value) || 82)))
                      }
                      className="pob-input w-14 rounded px-1.5 py-0.5 text-xs font-mono text-center"
                    />
                  </div>
                </div>

                {/* Smart ilvl Breakpoint Optimizer */}
                {ilvlReport && (
                  <div
                    data-testid="craft-route-ilvl-optimizer"
                    className="rounded-md border border-emerald-500/30 bg-[#0d1421] p-2 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-emerald-200">
                        {uiText(locale, '智能卡物等分析', 'Smart iLvl Optimizer', '智慧卡物等分析')}
                      </span>
                      {ilvlReport.recommendedIlvl !== itemLevel && (
                        <button
                          type="button"
                          data-testid="craft-route-apply-recommended-ilvl"
                          disabled={levels.pending}
                          onClick={() => setItemLevel(ilvlReport.recommendedIlvl)}
                          className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-100 cursor-pointer"
                        >
                          {uiText(
                            locale,
                            `应用推荐 iLvl ${ilvlReport.recommendedIlvl}`,
                            `Apply iLvl ${ilvlReport.recommendedIlvl}`,
                            `套用推薦 iLvl ${ilvlReport.recommendedIlvl}`,
                          )}
                        </button>
                      )}
                    </div>
                    <p className="text-[10px] text-zinc-300 break-words leading-relaxed">
                      {formatCraftText(
                        locale === 'en'
                          ? ilvlReport.summaryEn
                          : locale === 'zh-TW'
                            ? ilvlReport.summaryZhTw
                            : ilvlReport.summaryZh,
                        locale,
                      )}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {ilvlReport.breakpoints.map((bp) => {
                        const active = bp.itemLevel === itemLevel;
                        return (
                          <button
                            key={bp.itemLevel}
                            type="button"
                            onClick={() => setItemLevel(bp.itemLevel)}
                            title={formatCraftText(
                              locale === 'en' ? bp.noteEn : locale === 'zh-TW' ? bp.noteZhTw : bp.noteZh,
                              locale,
                            )}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border cursor-pointer transition ${
                              active
                                ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100 font-bold'
                                : bp.isRecommended
                                  ? 'bg-amber-500/15 border-amber-400/55 text-amber-200'
                                  : bp.feasible
                                    ? 'bg-[#151c2d] border-[#29334d] text-zinc-300 hover:border-zinc-500'
                                    : 'bg-[#10131d] border-[#1f2638] text-zinc-500 opacity-65'
                            }`}
                          >
                            {bp.isRecommended ? '★' : ''}
                            {bp.itemLevel}
                            {bp.usesUpgradingForgemark
                              ? uiText(locale, '·升阶', '·Up', '·升階')
                              : bp.feasible && bp.targetWeightPct > 0
                                ? ` (${bp.targetWeightPct.toFixed(1)}%)`
                                : ''}
                          </button>
                        );
                      })}
                    </div>
                    {(() => {
                      const activeBp = ilvlReport.breakpoints.find((b) => b.itemLevel === itemLevel);
                      if (!activeBp) return null;
                      const tools =
                        locale === 'en'
                          ? activeBp.unlockedCheapToolsEn
                          : locale === 'zh-TW'
                            ? activeBp.unlockedCheapToolsZhTw
                            : activeBp.unlockedCheapToolsZh;
                      const excluded =
                        locale === 'en'
                          ? activeBp.excludedHighlightsEn
                          : locale === 'zh-TW'
                            ? activeBp.excludedHighlightsZhTw
                            : activeBp.excludedHighlightsZh;
                      if (tools.length === 0 && excluded.length === 0) return null;
                      return (
                        <div className="space-y-1 pt-0.5">
                          {tools.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {tools.map((tool, i) => (
                                <span
                                  key={i}
                                  className="px-1.5 py-0.5 rounded text-[10px] bg-sky-500/15 border border-sky-400/35 text-sky-200 break-words"
                                >
                                  {formatCraftText(tool, locale)}
                                </span>
                              ))}
                            </div>
                          )}
                          {excluded.length > 0 && (
                            <div className="text-[10px] text-zinc-400 break-words">
                              {uiText(locale, '已屏蔽高物等干扰：', 'Excluded pollutants: ', '已排除高物等干擾：')}
                              {excluded.map((h) => formatCraftText(h, locale)).join(' · ')}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Phase 1 Strategy Modifiers: Starting Base, Market Price & Breach +4 */}
                <div className="rounded-md border border-[#242d44] bg-[#0e1320] p-2 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] text-zinc-400">
                      {uiText(locale, '市集成品参考价（防上头止损对比）', 'Finished Market Price (Buy vs Craft)', '市集成品參考價（停損對比）')}
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        data-testid="craft-route-market-price-input"
                        value={marketPriceInput}
                        onChange={(e) => setMarketPriceInput(e.target.value)}
                        placeholder={uiText(locale, '可选', 'Opt.', '可選')}
                        className="pob-input w-20 rounded px-1.5 py-0.5 text-[11px] font-mono text-right"
                      />
                      <select
                        value={marketPriceUnit}
                        onChange={(e) => setMarketPriceUnit(e.target.value as 'ex' | 'div')}
                        className="pob-input rounded px-1 py-0.5 text-[10px] font-mono"
                      >
                        <option value="ex">Ex</option>
                        <option value="div">Div</option>
                      </select>
                    </div>
                  </div>

                  {canUseCurrentItemAsStart && (
                    <label className="flex items-start gap-1.5 text-[11px] text-sky-200 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="craft-route-use-current-item-checkbox"
                        checked={useCurrentItemAsStart}
                        onChange={(e) => {
                          setUseCurrentItemAsStart(e.target.checked);
                          if (replacementStartingItem) setRouteBase({ baseName, itemLevel });
                        }}
                        className="mt-0.5 rounded"
                      />
                      <span className="break-words">
                        {replacementStartingItem ? uiText(
                          locale,
                          '使用保留原有符文与词缀上限的新底材（不保留原有词缀）',
                          'Use a new base with the same runes and affix limits, without the original modifiers',
                          '使用保留原有符文與詞綴上限的新基底（不保留原有詞綴）',
                        ) : uiText(
                          locale,
                          '以当前工作台半成品为起点规划（并计算半成品底材止盈线）',
                          'Solve from current workbench semi-finished item (+ break-even value)',
                          '以目前工作台半成品為起點規劃（並計算半成品基底停利線）',
                        )}
                      </span>
                    </label>
                  )}

                  <label className="flex items-start gap-1.5 text-[11px] text-amber-200/90 cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="craft-route-allow-legacy-omens-checkbox"
                      checked={allowLegacyOmens}
                      onChange={(e) => setAllowLegacyOmens(e.target.checked)}
                      className="mt-0.5 rounded"
                    />
                    <span className="break-words">
                      {uiText(
                        locale,
                        '允许标准服遗产同质化预兆（同质化崇高 / 加冕）',
                        'Allow legacy Standard Homogenising Omens (Exaltation / Coronation)',
                        '允許標準服遺產均勻預兆（均勻喜悅 / 加冕）',
                      )}
                    </span>
                  </label>

                  {canPromoteBreach && (
                    <label className="flex items-start gap-1.5 text-[11px] text-purple-200 cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="craft-route-breach-promote-checkbox"
                        checked={promoteSkillPlusOneViaBreach}
                        onChange={(e) => setPromoteSkillPlusOneViaBreach(e.target.checked)}
                        className="mt-0.5 rounded"
                      />
                      <span className="break-words">
                        {uiText(
                          locale,
                          '裂隙品质 +34% 进位 +4 技能（自动加入裂隙品质前缀并联动品质催化）',
                          'Promote +3 → +4 Skills via Breach Essence (+34% Catalyst Quality)',
                          '裂隙品質 +34% 進位 +4 技能（自動加入裂隙品質前綴並聯動品質催化）',
                        )}
                      </span>
                    </label>
                  )}
                </div>

                {/* Selected Target Affixes */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>
                      {uiText(
                        locale,
                        `已选目标词缀（前 ${totalPCount}/${capacities.maxPrefixes} · 后 ${totalSCount}/${capacities.maxSuffixes}）`,
                        `Target Affixes (P ${totalPCount}/${capacities.maxPrefixes} · S ${totalSCount}/${capacities.maxSuffixes})`,
                        `已選目標詞綴（前 ${totalPCount}/${capacities.maxPrefixes} · 後 ${totalSCount}/${capacities.maxSuffixes}）`,
                      )}
                    </span>
                    {(targets.length > 0 || flexibleGroups.length > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          setTargets([]);
                          setFlexibleGroups([]);
                        }}
                        className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                      >
                        {uiText(locale, '清空目标', 'Clear All', '清空目標')}
                      </button>
                    )}
                  </div>

                  {targets.length === 0 ? (
                    <div className="rounded border border-dashed border-[#2c3550] py-4 px-2 text-center text-[11px] text-zinc-500">
                      {uiText(
                        locale,
                        '请从下方词缀列表点击「+」勾选目标词缀，或点击右上角「粘贴成品反推」',
                        'Click "+" below to add desired modifiers, or paste a trade item above',
                        '請從下方詞綴列表點擊「+」勾選目標詞綴，或點擊右上角「貼上成品反推」',
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5" data-testid="craft-route-target-list">
                      {targets.map((t, idx) => {
                        const grpMeta = availableGroups.find(
                          (g) => g.side === t.side && g.group === t.group && (!t.sourcePool || (g.origin === 'normal' ? ctx.modById.get(g.bestModId)?.p ?? 'item' : g.origin) === t.sourcePool),
                        );
                        const issue = diagnostic.issuesByTargetIndex.get(idx);
                        const best = issue && 'bestReachableTierAtCurrentIlvl' in issue
                          ? issue.bestReachableTierAtCurrentIlvl : undefined;
                        const maxTiers = Math.max(grpMeta?.totalTiers ?? 6, best ?? 1, t.maxTierRank === 99 ? 1 : t.maxTierRank);
                        const label =
                          locale === 'en'
                            ? t.sampleEn ?? grpMeta?.sampleEn ?? t.group
                            : locale === 'zh-TW'
                              ? t.sampleZhTw ?? grpMeta?.sampleZhTw ?? '目標詞綴'
                              : t.sampleZh ?? grpMeta?.sampleZh ?? '目标词缀';
                        return (
                          <div
                            key={`${t.side}:${t.group}:${idx}`}
                            className={`rounded border bg-[#0e121d] px-2.5 py-1.5 flex items-center justify-between gap-2 ${
                              !issue ? 'border-[#2a334d]' : issue.kind === 'ilvl_too_low' ? 'border-amber-400/50' : 'border-rose-400/50'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1">
                                <span
                                  className={`px-1 rounded text-[9px] font-mono font-bold ${
                                    t.side === 'P'
                                      ? 'bg-sky-500/20 text-sky-200'
                                      : 'bg-amber-500/20 text-amber-200'
                                  }`}
                                >
                                  {t.side === 'P'
                                    ? uiText(locale, '前缀', 'P', '前綴')
                                    : uiText(locale, '后缀', 'S', '後綴')}
                                </span>
                                {issue && <span className="rounded bg-amber-400/10 px-1 py-0.5 text-[10px] font-semibold text-amber-200">
                                  {describeTargetIssue(issue, locale)}
                                </span>}
                                {grpMeta?.origin === 'essence' && (
                                  <span className="px-1 rounded text-[9px] bg-cyan-500/15 text-cyan-200">
                                    {uiText(locale, '完美精髓', 'Essence', '完美精髓')}
                                  </span>
                                )}
                                {(grpMeta?.origin === 'bloodforged' || grpMeta?.origin === 'alloy') && <span className="text-[9px] px-1 rounded bg-rose-500/15 text-rose-200">
                                  {grpMeta?.origin === 'bloodforged' ? translate(locale, 'craft.bloodforged') : uiText(locale, '合金', 'Alloy', '合金')}
                                </span>}
                                {grpMeta?.origin === 'desecrated' && (
                                  <span className="px-1 rounded text-[9px] bg-emerald-500/15 text-emerald-200">
                                    {uiText(locale, '深渊词缀', 'Abyss', '深淵詞綴')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-100 break-words">{formatCraftText(label, locale)}</div>
                              {best !== undefined && <button type="button"
                                className="py-1 text-[11px] text-sky-200 underline underline-offset-2"
                                onClick={() => setTargets(prev => prev.map((item, i) =>
                                  i === idx ? { ...item, maxTierRank: best } : item))}>
                                {text(`放宽至当前物等最高 T${best}`, `Relax to best available T${best}`, `放寬至目前物等最高 T${best}`)}
                              </button>}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <select
                                value={t.maxTierRank}
                                onChange={(e) => {
                                  const nextRank = Number(e.target.value);
                                  setTargets((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, maxTierRank: nextRank } : item,
                                    ),
                                  );
                                }}
                                title={uiText(
                                  locale,
                                  '最低可接受阶级（放宽至 ≤T2 / ≤T3 通常能大幅降低造价）',
                                  'Minimum acceptable tier (relaxing to ≤T2/T3 often cuts cost dramatically)',
                                  '最低可接受階級（放寬至 ≤T2 / ≤T3 通常能大幅降低造價）',
                                )}
                                className="pob-input rounded px-1.5 py-0.5 text-[11px] font-mono"
                              >
                                {Array.from({ length: maxTiers }, (_, i) => i + 1).map((rank) => <option key={rank} value={rank} disabled={rank < (grpMeta?.bestTierRank ?? 1)}>{rank === 1 ? 'T1' : `≤T${rank}`}</option>)}
                                {maxTiers > 1 && (
                                  <option value={99}>{uiText(locale, '不限阶', 'Any T', '不限階')}</option>
                                )}
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  setTargets((prev) => prev.filter((_, i) => i !== idx))
                                }
                                aria-label={text('移除词缀', 'Remove modifier', '移除詞綴')}
                                className="p-1 rounded text-zinc-500 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {/* Flexible Target Group Pills & Selected Flexible Groups */}
                  {(flexibleGroups.length > 0 || flexiblePresets.length > 0) && (
                    <div className="space-y-1.5 pt-1">
                      {flexibleGroups.map((flex) => (
                        <div
                          key={flex.id}
                          data-testid={`craft-route-flex-${flex.id}`}
                          className="rounded border border-purple-400/40 bg-purple-950/20 px-2.5 py-1.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1">
                              <span
                                className={`px-1 rounded text-[9px] font-mono font-bold ${
                                  flex.side === 'P'
                                    ? 'bg-sky-500/20 text-sky-200'
                                    : 'bg-amber-500/20 text-amber-200'
                                }`}
                              >
                                {flex.side === 'P'
                                  ? uiText(locale, '前缀', 'P', '前綴')
                                  : uiText(locale, '后缀', 'S', '後綴')}
                              </span>
                              <span className="px-1 rounded text-[9px] bg-purple-500/20 text-purple-200">
                                {uiText(locale, '柔性等效目标', 'Flexible Group', '彈性等效目標')}
                              </span>
                            </div>
                            <div className="text-[11px] text-purple-100 break-words">
                              {formatCraftText(
                                locale === 'en' ? flex.labelEn : locale === 'zh-TW' ? flex.labelZhTw : flex.labelZh,
                                locale,
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <select
                              value={flex.maxTierRank}
                              onChange={(e) => {
                                const nextRank = Number(e.target.value);
                                setFlexibleGroups((prev) =>
                                  prev.map((g) => (g.id === flex.id ? { ...g, maxTierRank: nextRank } : g)),
                                );
                              }}
                              className="pob-input rounded px-1.5 py-0.5 text-[11px] font-mono"
                            >
                              <option value={1}>T1</option>
                              <option value={2}>≤T2</option>
                              <option value={3}>≤T3</option>
                              <option value={99}>{uiText(locale, '不限阶', 'Any T', '不限階')}</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                setFlexibleGroups((prev) => prev.filter((g) => g.id !== flex.id))
                              }
                              className="p-1 rounded text-zinc-400 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                      {flexiblePresets.some((p) => !flexibleGroups.some((g) => g.id === p.id)) && (
                        <div className="flex flex-wrap gap-1">
                          {flexiblePresets
                            .filter((p) => !flexibleGroups.some((g) => g.id === p.id))
                            .map((preset) => {
                              const sideFull =
                                (preset.side === 'P' && totalPCount >= capacities.maxPrefixes) ||
                                (preset.side === 'S' && totalSCount >= capacities.maxSuffixes);
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  disabled={sideFull}
                                  onClick={() => handleAddFlexibleGroup(preset)}
                                  className="px-2 py-0.5 rounded text-[10px] border border-purple-400/35 bg-purple-500/10 hover:bg-purple-500/20 disabled:opacity-40 text-purple-200 cursor-pointer disabled:cursor-not-allowed"
                                >
                                  +{' '}
                                  {formatCraftText(
                                    locale === 'en'
                                      ? preset.labelEn
                                      : locale === 'zh-TW'
                                        ? preset.labelZhTw
                                        : preset.labelZh,
                                    locale,
                                  )}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {canSuggestBuildModsForSlot(build, suggestionSlot, baseName, itemLevel, ctx) && (
                    <BuildModPicker build={build!} activeCalc={activeCalc} slot={suggestionSlot as EquipmentSlotId} baseName={baseName}
                      itemLevel={itemLevel} ctx={ctx} locale={locale} capacities={capacities} flexible={flexibleGroups}
                      apply={next => {
                        setTargets(next);
                        setPromoteSkillPlusOneViaBreach(false);
                        setSelectedStrategyId(null);
                      }} />
                  )}

                {/* Add More Target Modifiers Picker */}
                <div className="border-t border-[#22293d] pt-2.5 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex rounded border border-[#262d42] bg-[#0e121c] p-0.5 text-[11px] shrink-0">
                      {([
                        ['ALL', uiText(locale, '全部', 'All', '全部')],
                        ['P', uiText(locale, '前缀', 'P', '前綴')],
                        ['S', uiText(locale, '后缀', 'S', '後綴')],
                      ] as const).map(([sid, lbl]) => (
                        <button
                          key={sid}
                          type="button"
                          onClick={() => setPickerSide(sid)}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            pickerSide === sid ? 'bg-sky-500/25 text-sky-200 font-semibold' : 'text-zinc-400'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-2 pointer-events-none" />
                      <input
                        type="text"
                        value={pickerSearch}
                        onChange={(e) => setPickerSearch(e.target.value)}
                        placeholder={uiText(locale, '搜想做的目标词缀...', 'Search target affix...', '搜想做的目標詞綴...')}
                        className="pob-input w-full rounded pl-6 pr-2 py-1 text-[11px]"
                      />
                    </div>
                  </div>

                  <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
                    {filteredPickerGroups.slice(0, 80).map((grp) => {
                      const sideFull =
                        (grp.side === 'P' && totalPCount >= capacities.maxPrefixes) ||
                        (grp.side === 'S' && totalSCount >= capacities.maxSuffixes);
                      const text =
                        locale === 'en'
                          ? grp.sampleEn
                          : locale === 'zh-TW'
                            ? grp.sampleZhTw
                            : grp.sampleZh;
                      return (
                        <button
                          key={`${grp.side}:${grp.group}`}
                          type="button"
                          disabled={sideFull}
                          onClick={() => handleAddTarget(grp)}
                          className={`w-full rounded px-2 py-1.5 text-left border flex items-center justify-between gap-2 transition ${
                            sideFull
                              ? 'bg-[#10131d]/50 border-[#1c2130] opacity-45 cursor-not-allowed'
                              : 'bg-[#151a28] hover:bg-[#1d2438] border-[#262f46] cursor-pointer'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <span
                                className={`text-[9px] font-mono px-1 rounded font-bold ${
                                  grp.side === 'P'
                                    ? 'bg-sky-500/20 text-sky-200'
                                    : 'bg-amber-500/20 text-amber-200'
                                }`}
                              >
                                {grp.side === 'P' ? uiText(locale, '前', 'P', '前') : uiText(locale, '后', 'S', '後')}
                              </span>
                              {grp.origin === 'essence' && (
                                <span className="text-[9px] px-1 rounded bg-cyan-500/15 text-cyan-200">
                                  {uiText(locale, '精髓', 'Essence', '精髓')}
                                </span>
                              )}
                              {(grp.origin === 'bloodforged' || grp.origin === 'alloy') && <span className="text-[9px] px-1 rounded bg-rose-500/15 text-rose-200">
                                {grp.origin === 'bloodforged' ? translate(locale, 'craft.bloodforged') : uiText(locale, '合金', 'Alloy', '合金')}
                              </span>}
                              {grp.origin === 'desecrated' && (
                                <span className="text-[9px] px-1 rounded bg-emerald-500/15 text-emerald-200">
                                  {uiText(locale, '深渊', 'Abyss', '深淵')}
                                </span>
                              )}
                              {!!grp.bestTierRank && <span className="text-[9px] text-zinc-400">{uiText(locale, '最高可用', 'Best available', '最高可用')} T{grp.bestTierRank}</span>}
                              {grp.bestWeight > 0 && (
                                <span className="text-[9px] font-mono text-zinc-500">
                                  T1 {uiText(locale, '权重:', 'W:', '權重:')}{grp.bestWeight}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-zinc-200 break-words mt-0.5">{formatCraftText(text, locale)}</div>
                          </div>
                          <Plus className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT (7 cols): Multi-Route Comparison & Step-by-Step Roadmap */}
            <div ref={resultPanel} className={`lg:col-span-7 space-y-3 min-w-0 ${!hasTargets || report?.feasible === false ? 'max-lg:order-first' : ''}`}>
              {!hasTargets ? (
                <section data-testid="craft-route-quick-start" className="space-y-3 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3">
                  <h4 className="font-semibold text-emerald-100">
                    {text('快速开始 · 选择配方或导入成品', 'Quick start · Choose a recipe or paste an item', '快速開始 · 選擇配方或匯入成品')}
                  </h4>
                  {matchingRecipes(selectedBaseClass, ctx).map(recipe => (
                    <button type="button" key={recipe.id} onClick={() => loadRecipe(recipe)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-emerald-500/25 bg-black/20 p-3 text-left hover:bg-emerald-500/10">
                      <span className="min-w-0">
                        <strong className="block text-emerald-100">{formatCraftText(text(recipe.titleZh, recipe.titleEn, recipe.titleZhTw), locale)}</strong>
                        <span className="text-[11px] text-zinc-300">{formatBaseName(recipe.baseName, locale)} · iLvl {recipe.recommendedIlvl}</span>
                      </span>
                      <ArrowRight className="shrink-0 text-emerald-300" size={16} />
                    </button>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={recoveryButton} onClick={() => {
                      setReversePasteOpen(true);
                      requestAnimationFrame(() => {
                        pasteBox.current?.focus();
                        pasteBox.current?.scrollIntoView({ block: 'center' });
                      });
                    }}>
                      <ClipboardPaste size={14} />{text('粘贴市集成品反推', 'Reverse-Craft Paste', '貼上市集成品反推')}
                    </button>
                    {browseBook}
                  </div>
                </section>
              ) : !report ? null : !report.feasible || !activeRoute ? (
                <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-4 flex items-start gap-2.5 text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      {uiText(locale, '当前目标词缀组合暂无法生成路线', 'Cannot solve route for current goal', '目前目標詞綴組合暫無法生成路線')}
                    </div>
                    <div className="text-[11px] text-amber-100/90">
                      {diagnostic.hasUncraftable ? text(
                        '标记的词缀在此底材上即使物等达到 100 也无法生成。移除后可保留其他目标。',
                        'The flagged modifiers cannot roll on this base even at iLvl 100. Remove them to keep the other targets.',
                        '標記的詞綴在此基底上即使物等達到 100 也無法生成。移除後可保留其他目標。',
                      ) : diagnostic.hasCapacityOrDuplicateConflict ? text(
                        '请移除重复或超出词缀上限的目标。灵活目标也会占用词缀位。',
                        'Remove duplicate or excess modifiers. Flexible targets also use affix slots.',
                        '請移除重複或超出詞綴上限的目標。彈性目標也會佔用詞綴位。',
                      ) : formatCraftText(
                        (locale === 'en'
                          ? report?.infeasibleReasonEn
                          : locale === 'zh-TW'
                            ? report?.infeasibleReasonZhTw
                            : report?.infeasibleReasonZh) ?? '',
                        locale,
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-2">
                      {diagnostic.canAutoRepair && (
                        <button type="button" data-testid="craft-route-autofix-btn" disabled={routes.pending}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-md bg-emerald-300 px-3 py-2 font-semibold text-emerald-950 hover:bg-emerald-200 disabled:opacity-50"
                          onClick={() => repair('auto')}>
                          <Sparkles size={15} />{text('一键修复目标并重新规划', 'Auto-Fix Goal & Solve', '一鍵修復目標並重新規劃')}
                        </button>
                      )}
                      {diagnostic.removalCount > 0 && (
                        <button type="button" data-testid="craft-route-remove-uncraftable-btn" disabled={routes.pending}
                          className={recoveryButton} onClick={() => repair('remove_uncraftable')}>
                          {text('移除不可制作词缀', 'Remove Uncraftable', '移除不可製作詞綴')} ({diagnostic.removalCount})
                        </button>
                      )}
                      {diagnostic.suggestedMinIlvl && (
                        <button type="button" data-testid="craft-route-raise-ilvl-btn" disabled={routes.pending}
                          className={recoveryButton} onClick={() => repair('raise_ilvl')}>
                          {text('升至所需物等', 'Raise to', '升至所需物等')} iLvl {diagnostic.suggestedMinIlvl}
                        </button>
                      )}
                      {diagnostic.canRelaxTiers && (
                        <button type="button" data-testid="craft-route-relax-tiers-btn" disabled={routes.pending}
                          className={recoveryButton} onClick={() => repair('relax_tiers')}>
                          {text('放宽至当前物等最高阶', 'Relax Tiers for Current iLvl', '放寬至目前物等最高階')}
                        </button>
                      )}
                      {browseBook}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Buy-vs-Craft / Semi-Finished Break-Even Alerts */}
                  {report.buyVsCraftAlert && routeViewMode === 'steps' && (
                    <div
                      data-testid="craft-route-buy-vs-craft-alert"
                      className={`rounded-lg border p-2.5 flex items-start gap-2 text-[11px] ${
                        report.buyVsCraftAlert.shouldBuy || report.buyVsCraftAlert.lightWipeWarning
                          ? 'border-rose-400/50 bg-rose-950/30 text-rose-100'
                          : 'border-emerald-400/45 bg-emerald-950/25 text-emerald-100'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span className="break-words">
                        {formatCraftText(
                          locale === 'en'
                            ? report.buyVsCraftAlert.en
                            : locale === 'zh-TW'
                              ? report.buyVsCraftAlert.zhTw
                              : report.buyVsCraftAlert.zh,
                          locale,
                        )}
                      </span>
                    </div>
                  )}

                  {report.semiFinishedBreakEvenEx !== undefined && (
                    <div
                      data-testid="craft-route-semifinished-breakeven"
                      className="rounded-lg border border-sky-400/40 bg-sky-950/25 px-2.5 py-1.5 text-[11px] text-sky-100 flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        {uiText(
                          locale,
                          '半成品底材止盈价（市集同胚价低于此值建议直接买半成品起手）：',
                          'Semi-finished base break-even price (buy base if listed below):',
                          '半成品基底停利價（市集同胚價低於此值建議直接買半成品起手）：',
                        )}
                      </span>
                      <span className="font-mono font-bold text-amber-300">
                        ≤ {formatExAndDiv(report.semiFinishedBreakEvenEx, prices.divineToExalt)}
                      </span>
                    </div>
                  )}

                  {/* Route Strategy Cards Comparison */}
                  <div
                    className={`grid grid-cols-1 gap-2 ${
                      report.routes.length > 3 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
                    }`}
                    data-testid="craft-route-cards"
                  >
                    {report.routes.map((route) => {
                      const selected = route.strategyId === activeRoute.strategyId;
                      const title =
                        locale === 'en'
                          ? route.titleEn
                          : locale === 'zh-TW'
                            ? route.titleZhTw
                            : route.titleZh;
                      return (
                        <button
                          key={route.strategyId}
                          type="button"
                          onClick={() => setSelectedStrategyId(route.strategyId)}
                          className={`rounded-lg p-2.5 text-left border transition flex flex-col justify-between gap-1.5 cursor-pointer ${
                            selected
                              ? 'bg-emerald-950/35 border-emerald-400 shadow-md'
                              : 'bg-[#121724] hover:bg-[#181f31] border-[#262f46]'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              {route.recommended ? (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-500/25 border border-emerald-400/50 text-emerald-200">
                                  ★ {uiText(locale, '最低造价推荐', 'Best EV', '最低造價推薦')}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.2 rounded text-[9px] bg-white/5 text-zinc-400">
                                  {uiText(locale, '备选方案', 'Alternative', '備選方案')}
                                </span>
                              )}
                              <span className="text-[10px] font-mono text-zinc-400">
                                {route.steps.length} {uiText(locale, '步', 'steps', '步')}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-zinc-100 leading-snug break-words">
                              {formatCraftText(title, locale)}
                            </div>
                          </div>

                          <div className="border-t border-white/10 pt-1.5 space-y-0.5 font-mono">
                            <div className="text-[10px] text-zinc-400">
                              {uiText(locale, '数学期望造价', 'Expected Cost', '數學期望造價')}
                            </div>
                            <div className="text-xs font-bold text-amber-300 break-words">
                              {formatExAndDiv(route.expectedCostEx, prices.divineToExalt)}
                            </div>
                            <div className="text-[10px] text-zinc-400 break-words">
                              P50: {Math.round(route.p50CostEx).toLocaleString()} · P90:{' '}
                              {Math.round(route.p90CostEx).toLocaleString()} Ex
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {!routes.pending && <CraftMonteCarloDrawer key={activeRoute.strategyId} route={activeRoute}
                    goal={report.goal} prices={prices} locale={locale} ctx={ctx} />}

                  {/* Smart Solver Insights (Flux 12x Shortcut, Tier Relaxation, Fractured Break-Even) */}
                  {activeRoute.insights.length > 0 && (
                    <div className="rounded-lg border border-purple-400/40 bg-purple-950/25 p-2.5 space-y-1">
                      {activeRoute.insights.map((ins, i) => (
                        <div key={i} className="text-[11px] text-purple-100 flex items-start gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-purple-300 shrink-0 mt-0.5" />
                          <span className="break-words">
                            {formatCraftText(locale === 'en' ? ins.en : locale === 'zh-TW' ? ins.zhTw : ins.zh, locale)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Step-by-Step Roadmap / Conditional Decision Tree */}
                  <div className="rounded-lg border border-[#262f46] bg-[#121724] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-emerald-200 break-words">
                          {formatCraftText(
                            locale === 'en'
                              ? activeRoute.titleEn
                              : locale === 'zh-TW'
                                ? activeRoute.titleZhTw
                                : activeRoute.titleZh,
                            locale,
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400 break-words">
                          {formatCraftText(
                            locale === 'en'
                              ? activeRoute.subtitleEn
                              : locale === 'zh-TW'
                                ? activeRoute.subtitleZhTw
                                : activeRoute.subtitleZh,
                            locale,
                          )}
                        </div>
                      </div>
                      <div className="inline-flex rounded border border-[#28314b] bg-[#0c101a] p-0.5 text-[11px] shrink-0">
                        <button
                          type="button"
                          data-testid="craft-route-view-steps-btn"
                          onClick={() => setRouteViewMode('steps')}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded cursor-pointer ${
                            routeViewMode === 'steps'
                              ? 'bg-emerald-500/25 text-emerald-200 font-semibold'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <ListOrdered className="w-3 h-3" />
                          <span>{uiText(locale, '步骤清单', 'Steps', '步驟清單')}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="craft-route-view-tree-btn"
                          onClick={() => setRouteViewMode('tree')}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded cursor-pointer ${
                            routeViewMode === 'tree'
                              ? 'bg-amber-500/25 text-amber-200 font-semibold'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <GitBranch className="w-3 h-3" />
                          <span>{uiText(locale, '条件决策树', 'Decision Tree', '條件決策樹')}</span>
                        </button>
                      </div>
                    </div>

                    {routeViewMode === 'tree' && decisionTree ? (
                      <CraftingDecisionTreeView
                        root={decisionTree}
                        locale={locale}
                        ctx={ctx}
                        divineToExalt={prices.divineToExalt}
                        buyVsCraftAlert={report.buyVsCraftAlert}
                      />
                    ) : (
                    <div className="space-y-2" data-testid="craft-route-steps">
                      {activeRoute.steps.map((step) => {
                        const phase =
                          locale === 'en'
                            ? step.phaseEn
                            : locale === 'zh-TW'
                              ? step.phaseZhTw
                              : step.phaseZh;
                        const title =
                          locale === 'en'
                            ? step.titleEn
                            : locale === 'zh-TW'
                              ? step.titleZhTw
                              : step.titleZh;
                        const rationale =
                          locale === 'en'
                            ? step.rationaleEn
                            : locale === 'zh-TW'
                              ? step.rationaleZhTw
                              : step.rationaleZh;
                        const recovery =
                          locale === 'en'
                            ? step.recoveryEn
                            : locale === 'zh-TW'
                              ? step.recoveryZhTw
                              : step.recoveryZh;
                        return (
                          <div
                            key={step.stepNumber}
                            className="rounded-lg border border-[#28314a] bg-[#0d111b] p-2.5 space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="w-5 h-5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                                  {step.stepNumber}
                                </span>
                                <span className="px-1.5 py-0.2 rounded text-[10px] bg-white/5 border border-white/10 text-zinc-300 shrink-0">
                                  {formatCraftText(phase, locale)}
                                </span>
                                <span className="font-bold text-amber-200 break-words">{formatCraftText(title, locale)}</span>
                              </div>
                              <div className="flex items-center gap-2 font-mono text-[10px] shrink-0">
                                <span className="text-zinc-400">
                                  {step.attemptCostEx} Ex/{uiText(locale, '次', 'try', '次')}
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-1 pl-6" data-testid="craft-route-step-materials">
                              {Object.entries(step.actionSpec.materialsPerAttempt).map(([id, count]) => <span key={id} className="inline-flex items-center gap-1 max-w-full rounded bg-white/5 border border-white/10 px-1.5 py-0.5 text-[10px] text-rose-200 break-words">
                                {!id.startsWith('__') && <CraftMaterialIcon materialId={id} size={15} />}
                                <span>{materialNameById(id)} ×{count}</span>
                              </span>)}
                              {step.actionSpec.action?.kind === 'reforge_marks' && <span className="text-[10px] text-amber-200">{translate(locale, 'craft.reforgeMarks')}</span>}
                            </div>
                            <div className="text-[11px] text-zinc-200 break-words pl-6">
                              {formatCraftText(rationale, locale)}
                            </div>
                            <div className="text-[11px] text-sky-200/90 break-words pl-6">
                              ↳ {formatCraftText(recovery, locale)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    )}

                    {/* Expected Currency Shopping List */}
                    <div className="border-t border-[#22293d] pt-2 space-y-1.5">
                      <div className="text-[11px] font-bold text-zinc-300">
                        {uiText(
                          locale,
                          '预计全程平均材料采购清单（含歪词抢救与重置消耗）：',
                          'Expected Total Material Shopping List (including recovery attempts):',
                          '預計全程平均材料採購清單（含歪詞搶救與重置消耗）：',
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeRoute.shoppingList.map((entry) => (
                          <span
                            key={entry.materialId}
                            className="inline-flex max-w-full flex-wrap items-center gap-1 break-words px-2 py-0.5 rounded text-[11px] bg-[#161c2d] border border-[#2a334e] text-zinc-200"
                          >
                            {!entry.materialId.startsWith('__') && <CraftMaterialIcon materialId={entry.materialId} size={16} />}
                            <span>{materialNameById(entry.materialId)}</span>
                            <span className="font-mono font-bold text-amber-300">
                              ×{entry.expectedCount >= 10 ? Math.round(entry.expectedCount).toLocaleString() : entry.expectedCount.toFixed(1)}
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer CTA: Load onto Live Workbench for Guided Practice */}
        <div className="px-4 py-2.5 border-t border-[#242c42] bg-[#101522] flex flex-wrap items-center justify-between gap-2">
          {activeRoute?.strategyId === 'current_item_start' ? (
            <div className="text-xs text-sky-200">
              {uiText(
                locale,
                '已选中「当前半成品起手」方案：载入后将直接保留工作台当前装备并开始实时领航。',
                'Current-item route selected: your live workbench item will be preserved for direct guidance.',
                '已選中「目前半成品起手」方案：載入後將直接保留工作台目前裝備並開始即時領航。',
              )}
            </div>
          ) : (
            <label className="flex items-center gap-1.5 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={!benchMatchesGoalBase || prepareCleanStart}
                disabled={!benchMatchesGoalBase}
                onChange={(e) => setPrepareCleanStart(e.target.checked)}
                className="rounded"
              />
              <span>
                {!benchMatchesGoalBase
                  ? uiText(
                      locale,
                      '工作台当前底材或物等与路线不同，载入时将自动切换至目标底材。',
                      'The workbench base or item level differs from the route. Loading will switch to the target base and item level.',
                      '工作台目前的基底或物等與路線不同，載入時將自動切換至目標基底。',
                    )
                  : activeRoute?.fracturedTargetIndex !== undefined
                  ? uiText(
                      locale,
                      '载入时自动准备带该「预破溃核心词缀」的起始底材',
                      'Prepare starting base with the Pre-Fractured target affix locked',
                      '載入時自動準備帶該「預分裂核心詞綴」的起始基底',
                    )
                  : uiText(
                      locale,
                      '载入时自动重置为对应干净白装底材从第 1 步开始跟练（不勾选则保留当前半成品直接领航）',
                      'Reset bench to clean starting base (uncheck to guide current in-progress item directly)',
                      '載入時自動重置為對應乾淨白裝基底從第 1 步開始跟練（不勾選則保留目前半成品直接領航）',
                    )}
              </span>
            </label>
          )}

          {saveResult !== null && (
            <span role="status" className={saveResult ? 'text-xs text-emerald-200' : 'text-xs text-red-200'}>
              {saveResult ? uiText(locale, '已保存至「我的做装方案」', 'Saved to My Craft Plans', '已儲存至「我的做裝方案」')
                : uiText(locale, '保存失败，请检查浏览器存储空间。', 'Save failed. Check browser storage.', '儲存失敗，請檢查瀏覽器儲存空間。')}
            </span>
          )}
          {saveName !== null && (
            <form className="flex w-full min-w-0 flex-wrap items-center gap-2 text-xs"
              onSubmit={event => { event.preventDefault(); void saveRoute(); }}>
              <input autoFocus data-testid="craft-route-save-plan-name" maxLength={120}
                aria-label={uiText(locale, '方案名称', 'Plan name', '方案名稱')}
                value={saveName} onChange={e => setSaveName(e.target.value)}
                className="min-w-0 flex-1 rounded border border-slate-600 bg-black/30 p-2" />
              <button type="submit" data-testid="craft-route-save-plan-confirm-btn"
                disabled={saving || !saveName.trim() || !hasTargets || routes.pending}
                className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-40">
                {uiText(locale, '确认保存', 'Confirm Save', '確認儲存')}
              </button>
              <button type="button" onClick={() => setSaveName(null)}>{uiText(locale, '取消', 'Cancel', '取消')}</button>
            </form>
          )}
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded text-xs bg-[#171d2d] border border-[#2a334d] text-zinc-300 cursor-pointer"
            >
              {uiText(locale, '关闭', 'Close', '關閉')}
            </button>
            {shareNotice && <span role="status" className="text-xs text-sky-200">{shareNotice}</span>}
            {hasTargets && <button type="button" data-testid="craft-route-share-link-btn" disabled={routes.pending}
              onClick={async () => setShareNotice(await copyCraftPlan(routeRecord(), 'link', locale))}
              className="inline-flex items-center gap-1 rounded border border-sky-400/50 px-2 py-1.5 text-xs text-sky-100 disabled:opacity-40">
              <Link2 size={14} />{uiText(locale, '复制路线分享链接', 'Copy Route Share Link', '複製路線分享連結')}
            </button>}
            <button type="button" data-testid="craft-route-save-plan-btn" disabled={!hasTargets}
              onClick={() => {
                setSaveResult(null);
                setSaveName(saveName === null ? defaultPlanName : null);
              }}
              className="inline-flex items-center gap-1 rounded border border-sky-400/50 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-100 disabled:opacity-40">
              <Save size={14} />{uiText(locale, '保存做装方案', 'Save Plan', '儲存做裝方案')}
            </button>
            <button
              type="button"
              data-testid="craft-route-start-guide-btn"
              disabled={routes.pending || !report?.feasible || !activeRoute}
              onClick={() => {
                if (routes.pending || !activeRoute) return;
                onStartGuidedRoute(
                  goal,
                  activeRoute,
                  activeRoute.strategyId === 'current_item_start' ? false : (!benchMatchesGoalBase || prepareCleanStart),
                );
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-bold bg-emerald-600/35 hover:bg-emerald-600/50 disabled:opacity-40 border border-emerald-400/70 text-emerald-100 cursor-pointer disabled:cursor-not-allowed"
            >
              <span>
                {uiText(
                  locale,
                  '载入工作台开启实时跟练领航',
                  'Load Route & Start Live Workbench Guide',
                  '載入工作台開啟即時跟練領航',
                )}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
