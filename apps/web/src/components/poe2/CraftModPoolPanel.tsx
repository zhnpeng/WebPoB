import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Info, Loader2, Plus, Search, Star } from 'lucide-react';
import type { Build, CalcOutput, EquipmentSlotId, Item, Locale, PassiveTreeData } from '@webpob/core';
import type { CompactItemModEntry } from '@webpob/data';
import {
  exportCraftingItemToCore, instantiateRolledMod, stripPoe2Markup,
  type CraftDataContext, type CraftingItemState, type MotherAffixGroup,
} from '@webpob/craft';
import { localizeStatLine, toTraditionalZh, uiText } from '@webpob/i18n';
import { unavailableModReason, workbenchPoolPreview, type WorkbenchPoolMode as PoolMode } from '../../utils/poe2/craftingWorkbenchHelpers';
import { calculateBatchInWorker, calculateBuildInWorker } from '../../workers/calcWorkerClient';
import { buildCraftComparisonBuild, buildSingleAddDraftState, type CraftBuildDelta } from '../../utils/poe2/craftBuildEval';
import { alloyCurrencyName, formatCraftText, formatWeightConfidenceLabel } from '../../utils/poe2/craftingGuide';
import {
  classifyDesecrationChoiceOrigin, classifyDesecrationGroupOrigin, getDesecrationOriginLabel,
  getDesecrationPoolBannerText, type CraftPoolPreviewOptions, type DesecrationModOrigin,
} from '../../utils/poe2/desecrationUiHelpers';

export function formatModTemplateLines(mod: CompactItemModEntry, locale: Locale): string[] {
  if (locale === 'en') return mod.s.map(stripPoe2Markup);
  const localized = locale === 'zh-TW' ? mod.stw : mod.sz;
  // The source sometimes wraps a single sentence across two rows. A complete
  // translation on the preceding row already includes the continuation.
  return mod.s.flatMap((line, index) => {
    const translated = localized?.[index];
    if (translated) return [locale === 'zh-TW' ? stripPoe2Markup(translated) : formatCraftText(translated, locale)];
    if (localized?.[index - 1] && /\b(?:a|an|among|to)$/.test(mod.s[index - 1]!)) return [];
    const cn = mod.sz?.[index];
    if (locale === 'zh-TW' && cn) return [toTraditionalZh(stripPoe2Markup(cn))];
    return [formatCraftText(localizeStatLine(line, locale, 'poe2'), locale)];
  });
}

const ORIGIN_BADGE_COLORS = {
  abyss: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200',
  base: 'bg-sky-500/15 border-sky-400/40 text-sky-200',
  mixed: 'bg-violet-500/20 border-violet-400/50 text-violet-200',
};

export function DesecrationOriginBadge({ origin, locale, compact = false, testId }: {
  origin: DesecrationModOrigin;
  locale: Locale;
  compact?: boolean;
  testId?: string;
}) {
  return (
    <span
      data-testid={testId}
      className={`shrink-0 rounded-full border px-1.5 text-[10px] font-semibold leading-4 ${ORIGIN_BADGE_COLORS[origin]}`}
    >
      {getDesecrationOriginLabel(origin, locale, compact)}
    </span>
  );
}

export function craftPreviewBuild(build: Build, slot: EquipmentSlotId, item: Item): Build {
  // A preview must never edit the same item's other equipped copies.
  let id = '__craft_preview__';
  while (build.items[id]) id += '_';
  return {
    ...build,
    items: { ...build.items, [id]: { ...item, slotType: slot, id } },
    equipped: { ...build.equipped, [slot]: id },
  };
}

export interface PinnedTarget {
  side: 'P' | 'S';
  group: string;
  modId?: string;
  representative: CompactItemModEntry;
  tierRank?: number;
}

export function sameTarget(a: PinnedTarget, b: PinnedTarget) {
  return a.side === b.side && a.group === b.group && a.modId === b.modId;
}

export interface PoolBuildDeltaSnapshot {
  craftState: CraftingItemState;
  baselineBuild: Build;
  slot: EquipmentSlotId;
  jewelSocketNodeId?: number;
  targetRarity: CraftingItemState['rarity'];
  consumesCatalyst: boolean;
  tierDeltas: Record<string, CraftBuildDelta>;
}

interface Props {
  locale: Locale;
  ctx: CraftDataContext;
  craftState: CraftingItemState;
  activeOmenIds: string[];
  poolViewMode: PoolMode;
  setPoolViewMode(mode: PoolMode): void;
  poolMinLevel: number;
  setPoolMinLevel(level: number): void;
  previewOptions?: CraftPoolPreviewOptions;
  exportedCoreItem: Item | null;
  comparison: { baseline: Build; slot: EquipmentSlotId };
  jewelBaselineBuild?: Build;
  isSlotCompatible: boolean;
  lockedAffixes: boolean;
  handleDirectSandboxAddMod(mod: CompactItemModEntry, rank: number): void;
  pinnedTargets: PinnedTarget[];
  onToggle(target: PinnedTarget): void;
  jewelSocketNodeId?: number;
  tree?: PassiveTreeData;
  onFamilyBuildDeltas?: (snapshot: PoolBuildDeltaSnapshot | null) => void;
}

export function poolStat(out: CalcOutput, stat: string) {
  switch (stat) {
    case 'life': return out.defence.life;
    case 'ehp': return out.defence.effectiveHitPool;
    case 'es': return out.defence.energyShield;
    case 'spirit': return out.defence.spirit ?? 0;
    case 'crit': return out.offence.critChance;
    case 'fireRes': return out.defence.fireResist;
    case 'coldRes': return out.defence.coldResist;
    case 'lightRes': return out.defence.lightningResist;
    case 'chaosRes': return out.defence.chaosResist;
    default: return out.offence.fullDps ?? out.offence.totalDps;
  }
}

export function formatPoolDelta(delta: number, base: number, locale: Locale) {
  const signed = (n: number) => n.toLocaleString(locale, { signDisplay: 'exceptZero', maximumFractionDigits: 2 });
  return base > 0 ? `${signed(delta)} (${signed(100 * delta / base)}%)` : signed(delta);
}

function Weight({ value, confidence, locale }: {
  value: number; confidence: MotherAffixGroup['confidence']; locale: Locale;
}) {
  const verified = confidence === 'recomb_verified';
  return <span data-confidence={confidence} className={`rounded bg-white/5 px-1 ${verified ? 'text-emerald-300' : 'text-zinc-400'}`}>
    {uiText(locale, '权重', 'Weight', '權重')} {value} · {formatWeightConfidenceLabel(confidence, locale)}
  </span>;
}

export function CraftModPoolPanel({
  locale, ctx, craftState, activeOmenIds, poolViewMode, setPoolViewMode, poolMinLevel, setPoolMinLevel,
  previewOptions, exportedCoreItem, comparison, jewelBaselineBuild, isSlotCompatible, lockedAffixes,
  handleDirectSandboxAddMod, pinnedTargets, onToggle, jewelSocketNodeId, tree, onFamilyBuildDeltas,
}: Props) {
  const [showPoolOdds, setShowPoolOdds] = useState(false);
  const [poolSideFilter, setPoolSideFilter] = useState<'ALL' | 'P' | 'S'>('ALL');
  const [poolSearch, setPoolSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  // Live Candidate Pool & Probability Report
  const [showBlocked, setShowBlocked] = useState(false);
  const poolPreview = useMemo(() => workbenchPoolPreview(
    craftState, ctx, poolViewMode, poolSideFilter, poolMinLevel, activeOmenIds, previewOptions, showBlocked,
  ), [ctx, craftState, poolViewMode, poolSideFilter, poolMinLevel, activeOmenIds, previewOptions, showBlocked]);
  const activeBossOmenTag = poolPreview.query.requiredDesecrationTag;
  const poolReport = poolPreview.report;
  const pendingPool = poolViewMode === 'desecrated' ? craftState.pendingDesecration : undefined;

  const poolGroups = useMemo(() => [...poolReport.prefixGroups, ...poolReport.suffixGroups], [poolReport]);
  const [filteredPoolGroups, filteredBlocked] = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    const matches = (g: MotherAffixGroup) => {
      if (!q) return true;
      if (g.group.toLowerCase().includes(q)) return true;
      return g.tiers.some((t) => {
        const lines = formatModTemplateLines(t.mod, locale);
        return (
          lines.some((l) => l.toLowerCase().includes(q)) ||
          [...t.mod.s, ...t.mod.sz ?? [], ...t.mod.stw ?? []].some(l => l.toLowerCase().includes(q)) ||
          (t.mod.p === 'alloy' && alloyCurrencyName(t.mod.id, locale).toLowerCase().includes(q))
        );
      });
    };
    return [poolGroups.filter(matches), poolPreview.blocked.filter(matches)] as const;
  }, [poolGroups, poolPreview.blocked, poolSearch, locale]);

  // Rank the best available tier at its midpoint roll, relative to the
  // current draft. Keep the default probability order until a stat is chosen.
  const [sortStat, setSortStat] = useState('');
  const [poolDeltas, setPoolDeltas] = useState<Record<string, number>>({});
  const [baseline, setBaseline] = useState(0);
  const [evaluated, setEvaluated] = useState<number | null>(null);
  const tierCacheRef = useRef<{
    craftState: CraftingItemState;
    baselineBuild: Build;
    slot: EquipmentSlotId;
    jewelSocketNodeId?: number;
    targetRarity: CraftingItemState['rarity'];
    consumesCatalyst: boolean;
    locale: Locale;
    deltas: Record<string, CraftBuildDelta>;
  } | null>(null);
  const consumesCatalyst = Boolean(
    poolViewMode === 'normal' &&
    (!previewOptions?.operation || previewOptions.operation === 'exalt') &&
    craftState.rarity === 'RARE' &&
    activeOmenIds.includes('OmenofCatalysingExaltation') &&
    craftState.catalystQuality > 0,
  );
  useEffect(() => {
    setPoolDeltas({});
    setEvaluated(null);
    const effectiveBaseline = craftState.itemClass === 'Jewel' ? (jewelBaselineBuild ?? comparison.baseline) : comparison.baseline;
    const effectiveRarity = previewOptions?.rarityOverride ?? (craftState.rarity === 'NORMAL' ? 'RARE' : craftState.rarity);
    const cacheMatches = Boolean(
      tierCacheRef.current &&
      tierCacheRef.current.craftState === craftState &&
      tierCacheRef.current.baselineBuild === effectiveBaseline &&
      tierCacheRef.current.slot === comparison.slot &&
      tierCacheRef.current.jewelSocketNodeId === jewelSocketNodeId &&
      tierCacheRef.current.targetRarity === effectiveRarity &&
      tierCacheRef.current.consumesCatalyst === consumesCatalyst &&
      tierCacheRef.current.locale === locale,
    );
    if (!cacheMatches) {
      tierCacheRef.current = null;
      onFamilyBuildDeltas?.(null);
    }
    const jewelReady = craftState.itemClass === 'Jewel' && jewelSocketNodeId != null;
    if (!sortStat || !exportedCoreItem || craftState.destroyed || (!jewelReady && (!isSlotCompatible || craftState.itemClass === 'Jewel'))) {
      tierCacheRef.current = null;
      onFamilyBuildDeltas?.(null);
      return;
    }
    const preview = (item: Item) => craftState.itemClass === 'Jewel'
      ? buildCraftComparisonBuild(effectiveBaseline, comparison.slot, item, jewelSocketNodeId, tree)
      : craftPreviewBuild(effectiveBaseline, comparison.slot, item);
    const basePreviewBuild = preview(exportedCoreItem);
    if (craftState.itemClass === 'Jewel' && basePreviewBuild === effectiveBaseline) {
      tierCacheRef.current = null;
      onFamilyBuildDeltas?.(null);
      return;
    }
    setEvaluated(0);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const stat = (out: CalcOutput) => poolStat(out, sortStat);
      const buildDraftForTier = (group: MotherAffixGroup, tier: MotherAffixGroup['tiers'][number]) => {
        const affix = instantiateRolledMod(tier.mod, group.side, () => 0.5, {
          tierRank: tier.tierRank, isDesecrated: poolViewMode === 'desecrated' || tier.mod.p === 'desecrated',
        });
        return exportCraftingItemToCore(
          buildSingleAddDraftState(craftState, affix, comparison.slot, effectiveRarity, consumesCatalyst),
        );
      };
      try {
        const baseOut = await calculateBuildInWorker(basePreviewBuild, locale);
        if (cancelled) return;
        const base = stat(baseOut);
        const baseDps = baseOut.offence.fullDps ?? baseOut.offence.totalDps;
        const baseEhp = baseOut.defence.effectiveHitPool;
        setBaseline(base);
        const deltas: Record<string, number> = {};
        const nextTierDeltas: Record<string, CraftBuildDelta> = cacheMatches && tierCacheRef.current
          ? { ...tierCacheRef.current.deltas }
          : {};
        for (let i = 0; !cancelled && i < poolGroups.length; i += 12) {
          const slice = poolGroups.slice(i, i + 12);
          const batch = slice.map(group => {
            const top = group.tiers[0]!;
            return {
              key: group.side + ':' + group.group,
              tierKey: `${group.side}:${group.group}:${top.mod.id}`,
              build: preview(buildDraftForTier(group, top)),
            };
          });
          const results = await calculateBatchInWorker(batch.map(({ key, build }) => ({ key, build })), locale);
          if (cancelled) return;
          setEvaluated(i + batch.length);
          for (const entry of batch) {
            const result = results[entry.key];
            if (!result) continue;
            deltas[entry.key] = stat(result) - base;
            const dpsDelta = (result.offence.fullDps ?? result.offence.totalDps) - baseDps;
            const ehpDelta = result.defence.effectiveHitPool - baseEhp;
            if (poolViewMode === 'normal') {
              nextTierDeltas[entry.tierKey] = {
                dpsDelta,
                ehpDelta,
                dpsDeltaPct: baseDps > 0 ? (dpsDelta / baseDps) * 100 : 0,
                ehpDeltaPct: baseEhp > 0 ? (ehpDelta / baseEhp) * 100 : 0,
              };
            }
          }
        }
        if (cancelled) return;
        setPoolDeltas(deltas);
        setEvaluated(null);

        if (poolViewMode === 'normal') {
          const missingTiers = poolGroups.flatMap(group =>
            group.tiers.slice(1).flatMap(tier => {
              const tierKey = `${group.side}:${group.group}:${tier.mod.id}`;
              return Object.hasOwn(nextTierDeltas, tierKey) ? [] : [{ group, tier, tierKey }];
            }),
          );
          for (let i = 0; !cancelled && i < missingTiers.length; i += 24) {
            const slice = missingTiers.slice(i, i + 24);
            const batch = slice.map(({ group, tier, tierKey }) => ({
              key: tierKey,
              build: preview(buildDraftForTier(group, tier)),
            }));
            const results = await calculateBatchInWorker(batch, locale);
            if (cancelled) return;
            for (const [tierKey, result] of Object.entries(results)) {
              const dpsDelta = (result.offence.fullDps ?? result.offence.totalDps) - baseDps;
              const ehpDelta = result.defence.effectiveHitPool - baseEhp;
              nextTierDeltas[tierKey] = {
                dpsDelta,
                ehpDelta,
                dpsDeltaPct: baseDps > 0 ? (dpsDelta / baseDps) * 100 : 0,
                ehpDeltaPct: baseEhp > 0 ? (ehpDelta / baseEhp) * 100 : 0,
              };
            }
          }
          if (!cancelled) {
            tierCacheRef.current = {
              craftState,
              baselineBuild: effectiveBaseline,
              slot: comparison.slot,
              jewelSocketNodeId,
              targetRarity: effectiveRarity,
              consumesCatalyst,
              locale,
              deltas: nextTierDeltas,
            };
            onFamilyBuildDeltas?.({
              craftState,
              baselineBuild: effectiveBaseline,
              slot: comparison.slot,
              jewelSocketNodeId,
              targetRarity: effectiveRarity,
              consumesCatalyst,
              tierDeltas: nextTierDeltas,
            });
          }
        }
      } catch {
        if (!cancelled) {
          setPoolDeltas({});
          tierCacheRef.current = null;
          onFamilyBuildDeltas?.(null);
        }
      } finally {
        if (!cancelled) setEvaluated(null);
      }
    }, 150);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [sortStat, exportedCoreItem, craftState, isSlotCompatible, comparison, jewelBaselineBuild, previewOptions?.rarityOverride, consumesCatalyst, poolGroups, poolViewMode, locale, jewelSocketNodeId, tree, onFamilyBuildDeltas]);
  const visiblePoolGroups = useMemo(() => {
    const score = (g: typeof filteredPoolGroups[number]) => poolDeltas[g.side + ':' + g.group] ?? 0;
    return sortStat ? [...filteredPoolGroups].sort((a, b) => score(b) - score(a)) : filteredPoolGroups;
  }, [filteredPoolGroups, poolDeltas, sortStat]);

  function pinButton(group: MotherAffixGroup, tier?: MotherAffixGroup['tiers'][number]) {
    const target: PinnedTarget = {
      side: group.side, group: group.group, modId: tier?.mod.id, tierRank: tier?.tierRank,
      representative: (tier ?? group.tiers[0]!).mod,
    };
    const pinned = pinnedTargets.some(t => sameTarget(t, target));
    const label = tier ? uiText(locale, '锁定此阶', 'Pin this tier', '鎖定此階')
      : uiText(locale, '锁定任意阶', 'Pin any tier', '鎖定任意階');
    return <button type="button" aria-pressed={pinned} title={label} aria-label={label}
      data-testid={tier ? 'craft-pin-tier' : 'craft-pin-family'}
      className="shrink-0 rounded p-2 text-zinc-400 hover:text-amber-200 aria-pressed:text-amber-300"
      onClick={() => onToggle(target)}>
      <Star size={15} fill={pinned ? 'currentColor' : 'none'} />
    </button>;
  }

  return (
    <div className="pob-panel rounded-lg p-2 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs font-bold text-amber-200">
          {uiText(locale, '词缀池', 'Mod Pool', '詞綴池')} · {visiblePoolGroups.length}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setPoolViewMode('normal')}
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
              poolViewMode === 'normal'
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-[#131722] border-[#262d42] text-zinc-400'
            }`}
          >
            {uiText(locale, '基础池', 'Normal', '基礎池')}
          </button>
          <button
            type="button"
            onClick={() => setPoolViewMode('desecrated')}
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
              poolViewMode === 'desecrated'
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                : 'bg-[#131722] border-[#262d42] text-zinc-400'
            }`}
          >
            {uiText(locale, '深渊池', 'Abyss', '深淵池')}
          </button>
          {(['bloodforged', 'essence', 'alloy'] as const).map((pool) => <button key={pool} type="button" data-testid={`craft-pool-${pool}`} onClick={() => setPoolViewMode(pool)}
            className={`px-1.5 py-0.5 rounded text-[10px] border ${poolViewMode === pool ? 'border-rose-400/50 text-rose-200 bg-rose-950/30' : 'border-[#262d42] text-zinc-400'}`}>
            {pool === 'bloodforged' ? uiText(locale, '鲜血池', 'Bloodforged', '鮮血池') : pool === 'essence' ? uiText(locale, '精华池', 'Essence', '精華池') : uiText(locale, '合金池', 'Alloy', '合金池')}
          </button>)}
        </div>
      </div>

      {/* Side + MinLevel + Search Filter */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex rounded border border-[#262d42] bg-[#10141f] p-0.5 text-[11px]">
          {([
            ['ALL', uiText(locale, '全部', 'All', '全部')],
            ['P', uiText(locale, '前缀', 'Prefix', '前綴')],
            ['S', uiText(locale, '后缀', 'Suffix', '後綴')],
          ] as const).map(([sideId, label]) => (
            <button
              key={sideId}
              type="button"
              onClick={() => setPoolSideFilter(sideId)}
              disabled={!!pendingPool}
              className={`px-1.5 py-0.5 rounded cursor-pointer disabled:cursor-default ${
                (pendingPool?.side ?? poolSideFilter) === sideId ? 'bg-sky-500/25 text-sky-200 font-semibold' : 'text-zinc-400'
              }`}
            >
              {formatCraftText(label, locale)} {sideId === 'P' ? poolReport.prefixGroups.length : sideId === 'S' ? poolReport.suffixGroups.length : ''}
            </button>
          ))}
        </div>

        <select
          value={poolPreview?.query.minLevel ?? poolMinLevel}
          onChange={(e) => setPoolMinLevel(Number(e.target.value))}
          className="pob-input w-[74px] rounded px-1 py-1 text-[11px]"
          title={uiText(locale, '预览最低词缀等级截断（对应高阶/完美通货）', 'Minimum Modifier Level cutoff preview', '預覽最低詞綴等級截斷（對應高階/完美通貨）')}
        >
          <option value={0}>Lv ≥ 1</option>
          <option value={35}>{uiText(locale, 'Lv ≥ 35 (高阶)', 'Lv ≥ 35 (Greater)', 'Lv ≥ 35 (高階)')}</option>
          <option value={40}>{uiText(locale, 'Lv ≥ 40 (远古)', 'Lv ≥ 40 (Ancient)', 'Lv ≥ 40 (遠古)')}</option>
          <option value={44}>{uiText(locale, 'Lv ≥ 44 (高阶魔法)', 'Lv ≥ 44 (Gr. Magic)', 'Lv ≥ 44 (高階魔法)')}</option>
          <option value={50}>{uiText(locale, 'Lv ≥ 50 (完美)', 'Lv ≥ 50 (Perfect)', 'Lv ≥ 50 (完美)')}</option>
          <option value={70}>{uiText(locale, 'Lv ≥ 70 (完美魔法)', 'Lv ≥ 70 (Pf. Magic)', 'Lv ≥ 70 (完美魔法)')}</option>
        </select>

        <div className="relative flex-1 min-w-[70px]">
          <Search className="w-3 h-3 text-zinc-500 absolute left-2 top-2 pointer-events-none" />
          <input
            type="text"
            value={poolSearch}
            onChange={(e) => setPoolSearch(e.target.value)}
            placeholder={uiText(locale, '搜索词缀...', 'Search mods...', '搜尋詞綴...')}
            className="pob-input w-full rounded pl-6 pr-2 py-1 text-[11px]"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-300">
        <label className="flex min-w-0 flex-1 basis-24 items-center gap-1"
          title={uiText(locale, '按最高阶中值排序', 'Sort by top-tier midpoint', '按最高階中值排序')}>
          {uiText(locale, '排序', 'Sort', '排序')}
          <select
            data-testid="craft-pool-sort"
            className="pob-input min-w-0 flex-1 rounded px-2 py-1 text-xs"
            value={sortStat} onChange={e => setSortStat(e.target.value)}
          >
            <option value="">{uiText(locale, '默认', 'Default', '預設')}</option>
            <option value="life">{uiText(locale, '生命', 'Life', '生命')}</option>
            <option value="dps">DPS</option>
            <option value="ehp">{uiText(locale, '有效生命', 'EHP', '有效生命')}</option>
            <option value="es">{uiText(locale, '能量护盾', 'ES', '能量護盾')}</option>
            <option value="spirit">{uiText(locale, '精魂', 'Spirit', '精魂')}</option>
            <option value="crit">{uiText(locale, '暴击率', 'Crit', '暴擊率')}</option>
            <option value="fireRes">{uiText(locale, '火焰抗性', 'Fire Res', '火焰抗性')}</option>
            <option value="coldRes">{uiText(locale, '冰霜抗性', 'Cold Res', '冰冷抗性')}</option>
            <option value="lightRes">{uiText(locale, '闪电抗性', 'Lightning Res', '閃電抗性')}</option>
            <option value="chaosRes">{uiText(locale, '混沌抗性', 'Chaos Res', '混沌抗性')}</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-zinc-300">
          <input type="checkbox" data-testid="craft-pool-odds" checked={showPoolOdds}
            onChange={event => setShowPoolOdds(event.target.checked)} />
          {uiText(locale, '显示权重与概率', 'Show Weights & Odds', '顯示權重與機率')}
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" data-testid="craft-pool-show-blocked" checked={showBlocked}
            onChange={event => setShowBlocked(event.target.checked)} />
          {uiText(locale, '显示不可出现原因', 'Show Unavailable', '顯示無法出現原因')}
        </label>
      </div>
      {evaluated !== null && <div className="flex items-center gap-2 text-[11px] text-sky-300" role="status">
        <Loader2 className="animate-spin" size={12} />
        <progress value={evaluated} max={poolGroups.length || 1} className="h-1 min-w-0 flex-1" />
        {evaluated} / {poolGroups.length}
      </div>}
      {showBlocked && <details open data-testid="craft-pool-blocked-list" className="rounded border border-white/10 bg-black/15 text-[11px] text-zinc-400">
        <summary className="cursor-pointer px-2 py-1">
          {uiText(locale, '不可出现的词缀', 'Unavailable mods', '無法出現的詞綴')} · {filteredBlocked.length}
        </summary>
        <div className="max-h-40 overflow-y-auto px-2">
          {filteredBlocked.map(group => <div key={group.side + ':' + group.group}
            className="flex flex-wrap items-center gap-1 border-t border-white/5 py-1">
            <span className="min-w-0 flex-1 basis-32 break-words">
              {group.side === 'P' ? uiText(locale, '前', 'P', '前') : uiText(locale, '后', 'S', '後')}
              {' · '}{formatModTemplateLines(group.tiers.at(-1)!.mod, locale).join(' / ')}
            </span>
            <span className="rounded bg-amber-500/10 px-1 text-amber-200/80">{unavailableModReason(group, locale)}</span>
          </div>)}
        </div>
      </details>}

      {poolViewMode === 'desecrated' && (
        <div
          data-testid="craft-desecration-pool-banner"
          className="flex min-w-0 items-start gap-1.5 rounded border border-emerald-400/30 bg-emerald-950/30 px-2.5 py-2 text-[11px] leading-4 text-emerald-100"
        >
          <Info className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 break-words">{getDesecrationPoolBannerText(activeBossOmenTag, locale)}</span>
        </div>
      )}

      {/* Mother Affix Groups List */}
      <div className="max-h-[480px] overflow-y-auto space-y-1 pr-0.5" data-testid="craft-pool-list">
        {visiblePoolGroups.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">
            {uiText(locale, '当前筛选条件下没有可用候选词缀', 'No eligible modifiers under current filters', '目前篩選條件下沒有可用候選詞綴')}
          </div>
        ) : (
          visiblePoolGroups.map((grp) => {
            const key = `${grp.side}:${grp.group}`;
            const expanded = Boolean(expandedGroups[key]);
            const topTier = grp.tiers[0]!;
            const repText = formatModTemplateLines(topTier.mod, locale).join(' / ');
            return (
              <div key={key} className="rounded border border-[#242b3e] bg-[#131724]">
                <div className="flex items-center">
                  {pinButton(grp)}
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() =>
                      setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    className="flex-1 min-w-0 pr-2.5 py-1.5 text-left flex items-start justify-between gap-2 hover:bg-[#191f31] cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sortStat && poolDeltas[key] != null && (
                          <span className={`font-mono text-xs ${poolDeltas[key]! < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                            {formatPoolDelta(poolDeltas[key]!, baseline, locale)}
                          </span>
                        )}
                        {showPoolOdds && <span className="flex flex-wrap gap-1 text-[10px] text-sky-200">
                          {(grp.motherProbability * 100).toFixed(2)}%
                          <Weight locale={locale} value={grp.totalWeight} confidence={grp.confidence} />
                        </span>}
                        {expanded ? (
                          <ChevronDown className="w-3 h-3 text-zinc-400 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3 h-3 text-zinc-400 shrink-0" />
                        )}
                        <span
                          className={`font-mono text-[9px] px-1 rounded font-bold ${
                            grp.side === 'P'
                              ? 'bg-sky-500/20 text-sky-200'
                              : 'bg-amber-500/20 text-amber-200'
                          }`}
                        >
                          {grp.side === 'P' ? uiText(locale, '前', 'P', '前') : uiText(locale, '后', 'S', '後')}
                        </span>
                        <span className="text-[10px] text-zinc-400 font-mono">
                          {grp.tiers.length} {uiText(locale, '阶', 'tiers', '階')}
                        </span>
                        {poolViewMode === 'desecrated' && (
                          <DesecrationOriginBadge
                            origin={classifyDesecrationGroupOrigin(grp.tiers.map(t => t.mod.p))}
                            locale={locale}
                            compact
                          />
                        )}
                      </div>
                      {topTier.mod.p === 'alloy' && <div className="text-[11px] text-cyan-200">{alloyCurrencyName(topTier.mod.id, locale)}</div>}
                      <div className="text-xs text-zinc-100 break-words">{repText}</div>
                    </div>
                  </button>
                </div>

                {expanded && (
                  <div className="border-t border-[#22283a] bg-[#0e121c] px-2.5 py-1.5 space-y-1">
                    {grp.tiers.map((tier) => (
                      <div
                        key={tier.mod.id}
                        className="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-[#191f2e] last:border-b-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] text-amber-200 font-bold">
                              T{tier.tierRank}
                            </span>
                            <span className="font-mono text-[10px] text-zinc-400">
                              Lv.{tier.mod.lv}
                            </span>
                            {showPoolOdds && <span className="flex flex-wrap gap-1 text-sky-200">
                              {(tier.probability * 100).toFixed(2)}% / {uiText(locale, '组内', 'in family', '組內')} {(tier.subProbability * 100).toFixed(2)}%
                              <Weight locale={locale} value={tier.effectiveWeight} confidence={tier.confidence} />
                            </span>}
                            {poolViewMode === 'desecrated' && (
                              <DesecrationOriginBadge
                                origin={classifyDesecrationChoiceOrigin(tier.mod.p)}
                                locale={locale}
                                compact
                              />
                            )}
                          </div>
                          <div className="text-zinc-200 break-words">
                            {formatModTemplateLines(tier.mod, locale).join(' / ')}
                          </div>
                        </div>
                        {pinButton(grp, tier)}
                        <button
                          type="button"
                          disabled={lockedAffixes}
                          onClick={() => handleDirectSandboxAddMod(tier.mod, tier.tierRank)}
                          title={uiText(locale, '沙盒直接添加此阶级词缀', 'Add this tier directly (sandbox)', '沙盒直接添加此階級詞綴')}
                          className="p-1 rounded bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
