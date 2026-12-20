import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  ClipboardPaste,
  Coins,
  Compass,
  GitBranch,
  ListOrdered,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { Locale } from '@webpob/core';
import { parseItemText } from '@webpob/codec';
import { getCraftMetaForGame, lookupBaseNameZh, lookupBaseNameZhTw } from '@webpob/data';
import {
  analyzeOptimalItemLevels,
  buildRouteDecisionTree,
  createBlankCraftingItem,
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
import { CraftingDecisionTreeView } from './CraftingDecisionTreeView';

import {
  formatCraftText,
  getRoutePlannerEditableMaterials,
  getCraftItemIconSpec,
  getCraftMaterialLabel,
  listCraftGuideGoalGroups,
} from '../../utils/poe2/craftingGuide';

const PRICE_STORAGE_KEY = 'webpob.craftPrices.v1';

export function loadSavedCraftPrices(): CraftPriceTable {
  if (typeof window === 'undefined') return DEFAULT_CRAFT_PRICES;
  try {
    const raw = window.localStorage.getItem(PRICE_STORAGE_KEY);
    if (!raw) return DEFAULT_CRAFT_PRICES;
    const parsed = JSON.parse(raw) as Partial<CraftPriceTable>;
    return {
      divineToExalt:
        typeof parsed.divineToExalt === 'number' && parsed.divineToExalt > 0
          ? parsed.divineToExalt
          : DEFAULT_CRAFT_PRICES.divineToExalt,
      whiteBaseCost:
        typeof parsed.whiteBaseCost === 'number' && parsed.whiteBaseCost >= 0
          ? parsed.whiteBaseCost
          : DEFAULT_CRAFT_PRICES.whiteBaseCost,
      fracturedBaseCost:
        typeof parsed.fracturedBaseCost === 'number' && parsed.fracturedBaseCost >= 0
          ? parsed.fracturedBaseCost
          : DEFAULT_CRAFT_PRICES.fracturedBaseCost,
      materials: {
        ...DEFAULT_CRAFT_PRICES.materials,
        ...(parsed.materials ?? {}),
      },
    };
  } catch {
    return DEFAULT_CRAFT_PRICES;
  }
}

function saveCraftPrices(prices: CraftPriceTable): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PRICE_STORAGE_KEY, JSON.stringify(prices));
  } catch {
    // Ignore storage quota errors
  }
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

function formatBaseName(baseName: string, locale: Locale): string {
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

interface CraftingRoutePlannerModalProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  ctx: CraftDataContext;
  currentWorkbenchItem: CraftingItemState;
  initialRecipe?: CraftFormulaRecipe | null;
  onOpenFormulaBook?: () => void;
  onStartGuidedRoute: (
    goal: CraftRouteGoal,
    route: SolvedCraftRoute,
    prepareStartingBase: boolean,
  ) => void;
}

const KEY_EDITABLE_MATERIALS: Array<{ id: string; zh: string; en: string; zhTw: string }> = [
  { id: 'PerfectExaltedOrb', zh: '完美崇高石', en: 'Perfect Exalted Orb', zhTw: '完美崇高石' },
  { id: 'GreaterExaltedOrb', zh: '高阶崇高石', en: 'Greater Exalted Orb', zhTw: '高階崇高石' },
  { id: 'PerfectChaosOrb', zh: '完美混沌石', en: 'Perfect Chaos Orb', zhTw: '完美混沌石' },
  { id: 'GreaterChaosOrb', zh: '高阶混沌石', en: 'Greater Chaos Orb', zhTw: '高階混沌石' },
  { id: 'PerfectRegalOrb', zh: '完美富豪石', en: 'Perfect Regal Orb', zhTw: '完美富豪石' },
  { id: 'OrbofAnnulment', zh: '剥离石', en: 'Orb of Annulment', zhTw: '剝離石' },
  { id: 'OmenofWhittling', zh: '消减预兆', en: 'Omen of Whittling', zhTw: '削切預兆' },
  { id: 'OmenofSinistralErasure', zh: '左旋消抹预兆', en: 'Omen of Sinistral Erasure', zhTw: '左旋消抹預兆' },
  { id: 'OmenofDextralErasure', zh: '右旋消抹预兆', en: 'Omen of Dextral Erasure', zhTw: '右旋消抹預兆' },
  { id: 'OmenofSinistralExaltation', zh: '左旋崇高预兆', en: 'Omen of Sinistral Exaltation', zhTw: '左旋崇高預兆' },
  { id: 'OmenofDextralExaltation', zh: '右旋崇高预兆', en: 'Omen of Dextral Exaltation', zhTw: '右旋崇高預兆' },
  { id: 'OmenofCatalysingExaltation', zh: '催化崇高预兆', en: 'Omen of Catalysing Exaltation', zhTw: '催化崇高預兆' },
  { id: 'OmenofLight', zh: '光明预兆', en: 'Omen of Light', zhTw: '光明預兆' },
  { id: 'OmenofSinistralCrystallisation', zh: '左旋结晶预兆', en: 'Sinistral Crystallisation', zhTw: '左旋結晶預兆' },
  { id: 'OmenofDextralCrystallisation', zh: '右旋结晶预兆', en: 'Dextral Crystallisation', zhTw: '右旋結晶預兆' },
  { id: 'essence:greater', zh: '高阶精髓（均价）', en: 'Greater Essence (avg)', zhTw: '高階精髓（均價）' },
  { id: 'essence:perfect', zh: '完美精髓（均价）', en: 'Perfect Essence (avg)', zhTw: '完美精髓（均價）' },
  { id: 'VoidFlux', zh: '虚空溶剂', en: 'Void Flux', zhTw: '虛空溶劑' },
];

export function CraftingRoutePlannerModal({
  open,
  onClose,
  locale,
  ctx,
  currentWorkbenchItem,
  initialRecipe,
  onOpenFormulaBook,
  onStartGuidedRoute,
}: CraftingRoutePlannerModalProps) {
  const [baseName, setBaseName] = useState<string>(currentWorkbenchItem.baseName);
  const [itemLevel, setItemLevel] = useState<number>(currentWorkbenchItem.itemLevel);
  const [targets, setTargets] = useState<CraftTargetAffix[]>(() =>
    extractTargetsFromItemState(currentWorkbenchItem, ctx),
  );
  const [flexibleGroups, setFlexibleGroups] = useState<CraftFlexibleTargetGroup[]>([]);
  const [useCurrentItemAsStart, setUseCurrentItemAsStart] = useState<boolean>(false);
  const [marketPriceInput, setMarketPriceInput] = useState<string>('');
  const [marketPriceUnit, setMarketPriceUnit] = useState<'ex' | 'div'>('ex');
  const [promoteSkillPlusOneViaBreach, setPromoteSkillPlusOneViaBreach] = useState<boolean>(false);
  const [routeViewMode, setRouteViewMode] = useState<'steps' | 'tree'>('steps');

  const [pickerSide, setPickerSide] = useState<'ALL' | 'P' | 'S'>('ALL');
  const [pickerSearch, setPickerSearch] = useState('');
  const [reversePasteOpen, setReversePasteOpen] = useState(false);
  const [reversePasteText, setReversePasteText] = useState('');
  const [reverseError, setReverseError] = useState<string | null>(null);

  const [priceDrawerOpen, setPriceDrawerOpen] = useState(false);
  const [prices, setPrices] = useState<CraftPriceTable>(() => loadSavedCraftPrices());
  const [selectedStrategyId, setSelectedStrategyId] = useState<string | null>(null);
  const [prepareCleanStart, setPrepareCleanStart] = useState<boolean>(true);

  // Sync base and targets when modal opens (either from a Formula Book recipe or the workbench)
  useEffect(() => {
    if (!open) return;
    setPrices(loadSavedCraftPrices());
    setSelectedStrategyId(null);
    setRouteViewMode('steps');
    setFlexibleGroups([]);
    setPromoteSkillPlusOneViaBreach(false);
    setUseCurrentItemAsStart(false);

    if (initialRecipe) {
      setBaseName(initialRecipe.baseName);
      setItemLevel(initialRecipe.recommendedIlvl);
      setPromoteSkillPlusOneViaBreach(Boolean(initialRecipe.promoteSkillPlusOneViaBreach));
      const groups = listCraftGuideGoalGroups(
        initialRecipe.baseName,
        initialRecipe.recommendedIlvl,
        ctx,
      );
      const enriched: CraftTargetAffix[] = initialRecipe.plannerTargets.map((target) => {
        const match =
          groups.find(
            (g) =>
              g.side === target.side &&
              g.group === target.group &&
              (!target.sourcePool ||
                (g.origin === 'normal'
                  ? (ctx.modById.get(g.bestModId)?.p ?? 'item')
                  : g.origin) === target.sourcePool),
          ) ?? groups.find((g) => g.side === target.side && g.group === target.group);
        return {
          ...target,
          sampleEn: match?.sampleEn ?? target.group,
          sampleZh: match?.sampleZh ?? target.group,
          sampleZhTw: match?.sampleZhTw ?? match?.sampleZh ?? target.group,
        };
      });
      setTargets(enriched);
      return;
    }

    setBaseName(currentWorkbenchItem.baseName);
    setItemLevel(currentWorkbenchItem.itemLevel);
    const extracted = extractTargetsFromItemState(currentWorkbenchItem, ctx);
    if (extracted.length > 0) {
      setTargets(extracted);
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
  }, [open, initialRecipe, currentWorkbenchItem, ctx]);

  const availableGroups = useMemo(
    () => (open ? listCraftGuideGoalGroups(baseName, itemLevel, ctx) : []),
    [open, baseName, itemLevel, ctx],
  );

  const selectedBaseClass = ctx.bases[baseName]?.itemClass ?? ctx.bases[baseName]?.itemType ?? '';
  const editableMaterials = getRoutePlannerEditableMaterials(selectedBaseClass, ctx, KEY_EDITABLE_MATERIALS);

  const pCount = targets.filter((t) => t.side === 'P').length;
  const sCount = targets.filter((t) => t.side === 'S').length;
  const flexPCount = flexibleGroups.filter((g) => g.side === 'P').length;
  const flexSCount = flexibleGroups.filter((g) => g.side === 'S').length;

  const benchMatchesGoalBase = currentWorkbenchItem.baseName === baseName && currentWorkbenchItem.itemLevel === itemLevel;
  const canUseCurrentItemAsStart =
    benchMatchesGoalBase &&
    currentWorkbenchItem.prefixes.length + currentWorkbenchItem.suffixes.length > 0 &&
    !currentWorkbenchItem.corrupted &&
    !currentWorkbenchItem.sanctified;

  const capacities = useMemo(() => {
    const base = useCurrentItemAsStart && canUseCurrentItemAsStart
      ? { ...currentWorkbenchItem, rarity: 'RARE' as const }
      : createBlankCraftingItem(baseName, ctx, { itemLevel, rarity: 'RARE' });
    return getAffixCapacities(base);
  }, [useCurrentItemAsStart, canUseCurrentItemAsStart, currentWorkbenchItem, baseName, itemLevel, ctx]);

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
      ...(useCurrentItemAsStart && canUseCurrentItemAsStart
        ? { startingItem: currentWorkbenchItem }
        : {}),
      ...(flexibleGroups.length > 0 ? { flexibleGroups } : {}),
      ...(marketFinishedPriceEx !== undefined ? { marketFinishedPriceEx } : {}),
      ...(effectivePromoteBreach ? { promoteSkillPlusOneViaBreach: true } : {}),
    }),
    [
      baseName,
      itemLevel,
      targets,
      useCurrentItemAsStart,
      canUseCurrentItemAsStart,
      currentWorkbenchItem,
      flexibleGroups,
      marketFinishedPriceEx,
      effectivePromoteBreach,
    ],
  );

  const ilvlReport = useMemo(
    () => open && (targets.length > 0 || flexibleGroups.length > 0)
      ? analyzeOptimalItemLevels(baseName, itemLevel, targets, ctx, {
          flexibleGroups,
          promoteSkillPlusOneViaBreach: effectivePromoteBreach,
        })
      : null,
    [open, baseName, itemLevel, targets, ctx, flexibleGroups, effectivePromoteBreach],
  );

  const report = useMemo(
    () => (open ? solveCraftingRoutes(goal, ctx, prices) : null),
    [open, goal, ctx, prices],
  );

  const activeRoute: SolvedCraftRoute | null = useMemo(() => {
    if (!report || report.routes.length === 0) return null;
    return (
      report.routes.find((r) => r.strategyId === selectedStrategyId) ??
      report.routes[0] ??
      null
    );
  }, [report, selectedStrategyId]);

  const decisionTree = useMemo(
    () =>
      open && activeRoute && routeViewMode === 'tree'
        ? buildRouteDecisionTree(activeRoute, goal, ctx)
        : null,
    [open, activeRoute, routeViewMode, goal, ctx],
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

  if (!open) return null;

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
    const parsed = parseItemText(reversePasteText, undefined, 'poe2', {
      preserveCraftTags: true,
    });
    if (!parsed) {
      setReverseError(
        uiText(
          locale,
          '无法解析粘贴的装备文本，请在游戏或市集复制完整物品信息。',
          'Could not parse pasted item text. Please paste full PoE 2 item text.',
          '無法解析貼上的裝備文字，請在遊戲或市集複製完整物品資訊。',
        ),
      );
      return;
    }
    const imported = importCoreItemToCrafting(parsed, ctx);
    const extracted = extractTargetsFromItemState(imported, ctx);
    if (extracted.length === 0) {
      setReverseError(
        uiText(
          locale,
          '该装备没有可反推的外延词缀。',
          'No explicit modifiers found on pasted item.',
          '該裝備沒有可反推的外延詞綴。',
        ),
      );
      return;
    }
    setBaseName(imported.baseName);
    setItemLevel(imported.itemLevel);
    setTargets(extracted);
    setFlexibleGroups([]);
    setUseCurrentItemAsStart(false);
    setPromoteSkillPlusOneViaBreach(false);
    setReverseError(null);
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
    setPrices((prev) => {
      const next = updater(prev);
      saveCraftPrices(next);
      return next;
    });
  };

  return (
    <div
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
            <h3 className="text-sm font-bold text-emerald-200 truncate">
              {uiText(
                locale,
                'PoE 2 1.0 智能做装路线求解器（选目标词条 / 粘贴成品 → 最优步骤与期望造价）',
                'PoE 2 1.0 Optimal Crafting Route Solver (MDP Exact Math & Reverse-Crafting)',
                'PoE 2 1.0 智慧做裝路線求解器（選目標詞條 / 貼上成品 → 最優步驟與期望造價）',
              )}
            </h3>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 border border-amber-400/50 text-amber-200 shrink-0">
              {translate(locale, 'craft.experimentalBadge')}
            </span>
            {report?.feasible && (
              <span className="hidden md:inline-block px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                MDP {report.computeTimeMs}ms
              </span>
            )}
          </div>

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
                  setBaseName(currentWorkbenchItem.baseName);
                  setItemLevel(currentWorkbenchItem.itemLevel);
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
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 text-xs">
          <div
            data-testid="craft-route-disclaimer"
            role="note"
            className="flex items-start gap-2 rounded-md border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-100/90 min-w-0"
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
                rows={5}
                value={reversePasteText}
                onChange={(e) => setReversePasteText(e.target.value)}
                placeholder={uiText(
                  locale,
                  '在此粘贴装备文本（支持简中 / 繁中 / 英文）...',
                  'Paste PoE 2 item text here...',
                  '在此貼上裝備文字（支援繁中 / 簡中 / 英文）...',
                )}
                className="pob-input w-full rounded p-2 text-xs font-mono"
              />
              {reverseError && <div className="text-rose-300 text-[11px]">{reverseError}</div>}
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

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-amber-300 block truncate">
                    {uiText(locale, '1 神圣石 = ? Ex', '1 Divine = ? Ex', '1 神聖石 = ? Ex')}
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={prices.divineToExalt}
                    onChange={(e) =>
                      updatePriceField((p) => ({
                        ...p,
                        divineToExalt: Math.max(1, Number(e.target.value) || 120),
                      }))
                    }
                    className="pob-input w-full rounded px-2 py-1 text-xs font-mono"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-zinc-300 block truncate">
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
                <label className="space-y-0.5">
                  <span className="text-[10px] text-emerald-300 block truncate">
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
                  <label key={item.id} className="min-w-0 space-y-0.5">
                    <span className="text-[10px] text-zinc-400 flex items-center gap-1 min-w-0">
                      <CraftMaterialIcon materialId={item.id} size={16} />
                      <span className="truncate">{formatCraftText(locale === 'en' ? item.en : locale === 'zh-TW' ? item.zhTw : item.zh, locale)}</span>
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={getMaterialPriceEx(item.id, prices, ctx)}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value) || 0);
                        updatePriceField((p) => ({
                          ...p,
                          materials: { ...p.materials, [item.id]: val },
                        }));
                      }}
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
                        onChange={(e) => setUseCurrentItemAsStart(e.target.checked)}
                        className="mt-0.5 rounded"
                      />
                      <span className="break-words">
                        {uiText(
                          locale,
                          '以当前工作台半成品为起点规划（并计算半成品底材止盈线）',
                          'Solve from current workbench semi-finished item (+ break-even value)',
                          '以目前工作台半成品為起點規劃（並計算半成品基底停利線）',
                        )}
                      </span>
                    </label>
                  )}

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
                        '请从下方词缀列表点击「+」勾选目标词条，或点击右上角「粘贴成品反推」',
                        'Click "+" below to add desired modifiers, or paste a trade item above',
                        '請從下方詞綴列表點擊「+」勾選目標詞條，或點擊右上角「貼上成品反推」',
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5" data-testid="craft-route-target-list">
                      {targets.map((t, idx) => {
                        const grpMeta = availableGroups.find(
                          (g) => g.side === t.side && g.group === t.group && (!t.sourcePool || (g.origin === 'normal' ? ctx.modById.get(g.bestModId)?.p ?? 'item' : g.origin) === t.sourcePool),
                        );
                        const maxTiers = grpMeta?.totalTiers ?? 6;
                        const label =
                          locale === 'en'
                            ? t.sampleEn ?? grpMeta?.sampleEn ?? t.group
                            : locale === 'zh-TW'
                              ? t.sampleZhTw ?? grpMeta?.sampleZhTw ?? '目標詞綴'
                              : t.sampleZh ?? grpMeta?.sampleZh ?? '目标词缀';
                        return (
                          <div
                            key={`${t.side}:${t.group}`}
                            className="rounded border border-[#2a334d] bg-[#0e121d] px-2.5 py-1.5 flex items-center justify-between gap-2"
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
            <div className="lg:col-span-7 space-y-3 min-w-0">
              {!report || !report.feasible || !activeRoute ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-4 flex items-start gap-2.5 text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      {uiText(locale, '当前目标词缀组合暂无法生成路线', 'Cannot solve route for current goal', '目前目標詞綴組合暫無法生成路線')}
                    </div>
                    <div className="text-[11px] text-amber-100/90">
                      {formatCraftText(
                        (locale === 'en'
                          ? report?.infeasibleReasonEn
                          : locale === 'zh-TW'
                            ? report?.infeasibleReasonZhTw
                            : report?.infeasibleReasonZh) ?? '',
                        locale,
                      )}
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

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded text-xs bg-[#171d2d] border border-[#2a334d] text-zinc-300 cursor-pointer"
            >
              {uiText(locale, '关闭', 'Close', '關閉')}
            </button>
            <button
              type="button"
              data-testid="craft-route-start-guide-btn"
              disabled={!report?.feasible || !activeRoute}
              onClick={() => {
                if (!activeRoute) return;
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
