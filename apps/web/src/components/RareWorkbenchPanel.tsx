import { useEffect, useMemo, useState } from 'react';
import { Hammer, Plus, Sparkles, Wrench, X } from 'lucide-react';
import type { EquipmentSlotId, Item } from '@webpob/core';
import type { BaseItemStatsEntry } from '@webpob/data';
import { resolveItemEffectiveStats, type ResolvedItemStats } from '@webpob/calc/localItem';
import { getSlotLabel, localizeStatLine, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { calculateBuildInWorker } from '../workers/calcWorkerClient';
import {
  addWorkbenchAffix,
  buildCraftedRareItem,
  getCatalystLabel,
  getCatalystScaleForTags,
  getCraftCategoryForSlot,
  getDefaultAffixesForCategory,
  interpolateAffixTemplate,
  isCatalystSlot,
  MAX_PREFIXES,
  MAX_SUFFIXES,
  removeWorkbenchAffix,
  templateHasRollRange,
  toggleWorkbenchAffixCrafted,
  updateWorkbenchAffixRoll,
  WORKBENCH_AFFIX_POOL,
  WORKBENCH_CATALYSTS,
  type ActiveWorkbenchAffix,
  type WorkbenchAffixDef,
} from '../utils/rareWorkbench';

export interface RareWorkbenchPanelProps {
  selectedSlot: EquipmentSlotId;
  allBases: Array<{ name: string; entry: BaseItemStatsEntry }>;
  onEquipped: (item: Item, slot: EquipmentSlotId) => void;
  /** Currently equipped item in `selectedSlot`, for 1-click "Load Equipped Item" into the workbench. */
  equippedItem?: Item;
  /** Whether the workbench starts expanded by default. */
  defaultOpen?: boolean;
  /** Incrementing nonce triggered by external "Edit in Workbench" action to load `equippedItem`. */
  loadEquippedNonce?: number;
  /** Compact side-by-side layout when rendered beside the item preview card on desktop. */
  compact?: boolean;
}

export function RareWorkbenchPanel({
  selectedSlot,
  allBases,
  onEquipped,
}: RareWorkbenchPanelProps) {
  const { locale, build, calc, addItem, equipItem } = useWebPobStore();
  const [craftOpen, setCraftOpen] = useState(false);
  const [craftBaseSearch, setCraftBaseSearch] = useState('');
  const [craftBaseName, setCraftBaseName] = useState('');
  const [craftQuality, setCraftQuality] = useState(20);
  const [catalyst, setCatalyst] = useState('');
  const [catalystQuality, setCatalystQuality] = useState(20);

  const craftCategory = getCraftCategoryForSlot(selectedSlot);
  const showCatalyst = isCatalystSlot(selectedSlot);

  const [affixes, setAffixes] = useState<ActiveWorkbenchAffix[]>(() =>
    getDefaultAffixesForCategory(craftCategory),
  );

  // Keep category defaults fresh when switching between Weapon / Armour / Accessory slots while open
  useEffect(() => {
    setAffixes((prev) => {
      const stillValid = prev.length > 0 && prev.every((a) => {
        const def = WORKBENCH_AFFIX_POOL.find((d) => d.id === a.defId);
        return def?.category === craftCategory;
      });
      return stillValid ? prev : getDefaultAffixesForCategory(craftCategory);
    });
  }, [craftCategory]);

  const craftBases = useMemo(() => {
    const q = craftBaseSearch.trim().toLowerCase();
    return allBases
      .filter(({ name, entry }) => {
        if (craftCategory === 'weapon' && !entry.weapon) return false;
        if (craftCategory === 'armour' && !entry.armour) return false;
        if (q && !name.toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(0, 80);
  }, [allBases, craftCategory, craftBaseSearch]);

  const effectiveCraftBase =
    craftBases.find((b) => b.name === craftBaseName) ?? craftBases[0];

  const activePrefixes = useMemo(
    () => affixes.filter((a) => a.kind === 'prefix'),
    [affixes],
  );
  const activeSuffixes = useMemo(
    () => affixes.filter((a) => a.kind === 'suffix'),
    [affixes],
  );

  const availablePrefixes = useMemo(
    () =>
      WORKBENCH_AFFIX_POOL.filter(
        (d) => d.category === craftCategory && d.kind === 'prefix',
      ),
    [craftCategory],
  );
  const availableSuffixes = useMemo(
    () =>
      WORKBENCH_AFFIX_POOL.filter(
        (d) => d.category === craftCategory && d.kind === 'suffix',
      ),
    [craftCategory],
  );

  const craftedDraftItem = useMemo<Item | null>(() => {
    if (!craftOpen) return null;
    const baseName =
      effectiveCraftBase?.name ??
      (craftCategory === 'weapon'
        ? 'Prophecy Wand'
        : craftCategory === 'armour'
          ? 'Vaal Regalia'
          : 'Leather Belt');
    return buildCraftedRareItem({
      id: '__craft_preview__',
      baseName,
      baseEntry: effectiveCraftBase?.entry,
      slot: selectedSlot,
      quality: craftQuality,
      affixes,
      catalyst: showCatalyst ? catalyst : '',
      catalystQuality: showCatalyst ? catalystQuality : 0,
    });
  }, [
    craftOpen,
    effectiveCraftBase,
    craftCategory,
    selectedSlot,
    craftQuality,
    affixes,
    showCatalyst,
    catalyst,
    catalystQuality,
  ]);

  const [craftPreviewDelta, setCraftPreviewDelta] = useState<{
    resolved: ResolvedItemStats;
    dpsDelta: number;
    dpsDeltaPct: number;
    lifeDelta: number;
    esDelta: number;
    wardDelta: number;
    ehpDelta: number;
  } | null>(null);

  useEffect(() => {
    if (!craftedDraftItem) {
      setCraftPreviewDelta(null);
      return;
    }
    let cancelled = false;
    const resolved = resolveItemEffectiveStats(craftedDraftItem, build.game);
    const simBuild = {
      ...build,
      items: { ...build.items, [craftedDraftItem.id]: craftedDraftItem },
      equipped: { ...build.equipped, [selectedSlot]: craftedDraftItem.id },
    };
    void calculateBuildInWorker(simBuild, locale)
      .then((nextCalc) => {
        if (cancelled) return;
        setCraftPreviewDelta({
          resolved,
          dpsDelta: nextCalc.offence.totalDps - calc.offence.totalDps,
          dpsDeltaPct:
            calc.offence.totalDps > 0
              ? ((nextCalc.offence.totalDps - calc.offence.totalDps) / calc.offence.totalDps) * 100
              : 0,
          lifeDelta: nextCalc.defence.life - calc.defence.life,
          esDelta: nextCalc.defence.energyShield - calc.defence.energyShield,
          wardDelta: (nextCalc.defence.ward ?? 0) - (calc.defence.ward ?? 0),
          ehpDelta: nextCalc.defence.effectiveHitPool - calc.defence.effectiveHitPool,
        });
      })
      .catch(() => {
        if (!cancelled) setCraftPreviewDelta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [craftedDraftItem, build, selectedSlot, calc, locale]);

  const renderAffixSlotList = (
    kind: 'prefix' | 'suffix',
    activeList: ActiveWorkbenchAffix[],
    poolList: WorkbenchAffixDef[],
  ) => {
    const cap = kind === 'prefix' ? MAX_PREFIXES : MAX_SUFFIXES;
    const isPrefix = kind === 'prefix';
    const badgeColor = isPrefix
      ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
      : 'bg-amber-500/20 border-amber-400/50 text-amber-200';
    const testId = isPrefix ? 'workbench-prefix-list' : 'workbench-suffix-list';
    const activeIds = new Set(activeList.map((a) => a.defId));
    const atCap = activeList.length >= cap;

    return (
      <div
        data-testid={testId}
        className="rounded-md bg-[#0b0e17] border border-[#242b3f] p-2.5 space-y-2 min-w-0"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${badgeColor}`}>
              {isPrefix
                ? uiText(locale, '前缀 Prefix', 'Prefix')
                : uiText(locale, '后缀 Suffix', 'Suffix')}
            </span>
            <span className="text-[11px] font-mono text-zinc-400">
              {activeList.length}/{cap}
            </span>
          </div>
          {atCap && (
            <span className="text-[10px] text-zinc-500">
              {uiText(locale, '已达上限', 'Full')}
            </span>
          )}
        </div>

        {/* Active affixes with interactive roll sliders and {crafted} toggle */}
        {activeList.length > 0 ? (
          <div className="space-y-2">
            {activeList.map((affix, idx) => {
              const catScale = showCatalyst
                ? getCatalystScaleForTags(affix.tags, catalyst, catalystQuality)
                : 1;
              const rolledLine = interpolateAffixTemplate(affix.template, affix.roll, catScale);
              const minLine = interpolateAffixTemplate(affix.template, 0, catScale);
              const maxLine = interpolateAffixTemplate(affix.template, 100, catScale);
              const hasRange = templateHasRollRange(affix.template);

              return (
                <div
                  key={affix.defId}
                  className="rounded bg-[#111522] border border-[#272f45] p-2 space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-1 py-0.2 rounded text-[10px] font-mono font-bold border ${badgeColor}`}>
                          {isPrefix ? `P${idx + 1}` : `S${idx + 1}`}
                        </span>
                        {affix.crafted && (
                          <span className="px-1 py-0.2 rounded text-[10px] font-semibold bg-cyan-500/20 border border-cyan-400/50 text-cyan-200">
                            {uiText(locale, '工艺', 'Crafted')}
                          </span>
                        )}
                        {catScale > 1 && (
                          <span className="px-1 py-0.2 rounded text-[10px] font-mono bg-fuchsia-500/20 border border-fuchsia-400/50 text-fuchsia-200">
                            +{Math.round((catScale - 1) * 100)}%
                          </span>
                        )}
                        <span
                          className={`text-[11px] font-medium break-words ${
                            affix.crafted ? 'text-cyan-200' : 'text-indigo-200'
                          }`}
                        >
                          {localizeStatLine(rolledLine, locale)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setAffixes((prev) => toggleWorkbenchAffixCrafted(prev, affix.defId))
                        }
                        title={uiText(
                          locale,
                          '切换工艺台词缀 ({crafted})',
                          'Toggle Crafted Bench Mod ({crafted})',
                        )}
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] border cursor-pointer transition ${
                          affix.crafted
                            ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-100 font-semibold'
                            : 'bg-[#171c2b] border-[#2d354d] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <Wrench className="w-2.5 h-2.5" />
                        {uiText(locale, '工艺', 'Craft')}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setAffixes((prev) => removeWorkbenchAffix(prev, affix.defId))
                        }
                        aria-label={uiText(locale, '移除词缀', 'Remove affix')}
                        className="p-0.5 text-zinc-500 hover:text-rose-400 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {hasRange && (
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                        {uiText(locale, '数值', 'Roll')}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={affix.roll}
                        aria-label={`${affix.defId}-roll`}
                        onChange={(e) =>
                          setAffixes((prev) =>
                            updateWorkbenchAffixRoll(prev, affix.defId, Number(e.target.value)),
                          )
                        }
                        className="flex-1 min-w-0 accent-amber-400 h-1.5 cursor-pointer"
                      />
                      <span
                        className="text-[10px] font-mono text-amber-200/90 shrink-0"
                        title={`${minLine} .. ${maxLine}`}
                      >
                        {affix.roll}%
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-[11px] text-zinc-500 italic py-1">
            {isPrefix
              ? uiText(locale, '暂无前缀，点击下方添加', 'No prefixes selected — add one below')
              : uiText(locale, '暂无后缀，点击下方添加', 'No suffixes selected — add one below')}
          </div>
        )}

        {/* Quick add affix chips */}
        <div className="flex flex-wrap gap-1 pt-1 border-t border-[#1e2436]">
          {poolList
            .filter((d) => !activeIds.has(d.id))
            .map((def) => {
              const previewText = interpolateAffixTemplate(def.template, 100);
              return (
                <button
                  key={def.id}
                  type="button"
                  disabled={atCap}
                  onClick={() => setAffixes((prev) => addWorkbenchAffix(prev, def, 50))}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] transition text-left ${
                    atCap
                      ? 'bg-[#0c0f17] border-[#1f2433] text-zinc-600 cursor-not-allowed'
                      : 'bg-[#121725] border-[#283148] text-zinc-300 hover:border-amber-400/50 hover:text-amber-100 cursor-pointer'
                  }`}
                >
                  <Plus className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate max-w-[220px]">
                    {localizeStatLine(previewText, locale)}
                  </span>
                </button>
              );
            })}
        </div>
      </div>
    );
  };

  return (
    <div className="pob-panel rounded-lg p-4 space-y-3" data-testid="rare-workbench">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-yellow-300 flex items-center gap-1.5 min-w-0">
          <Hammer className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {uiText(
              locale,
              `稀有装备制作台 — ${getSlotLabel(locale, selectedSlot)} (${allBases.length} 官方基底)`,
              `Rare Item Crafting Bench — ${getSlotLabel(locale, selectedSlot)} (${allBases.length} bases)`,
            )}
          </span>
        </h3>
        <button
          type="button"
          onClick={() => {
            setCraftOpen((v) => !v);
            if (!craftOpen) {
              setAffixes(getDefaultAffixesForCategory(craftCategory));
            }
          }}
          className="px-2.5 py-1 rounded text-xs font-semibold bg-yellow-500/20 hover:bg-yellow-500/30 text-yellow-200 border border-yellow-500/40 cursor-pointer shrink-0"
        >
          {craftOpen
            ? uiText(locale, '收起制作台', 'Hide Bench')
            : uiText(locale, '打开制作台', 'Open Craft Bench')}
        </button>
      </div>

      {craftOpen && (
        <div className="space-y-3 text-xs pt-2 border-t border-[#242a3c]">
          {/* Base item + Quality */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={craftBaseSearch}
              onChange={(e) => setCraftBaseSearch(e.target.value)}
              placeholder={uiText(locale, '搜索基底 (如 Vaal / Runic)...', 'Filter base item...')}
              className="pob-input rounded px-2 py-1 text-xs min-w-0"
            />
            <select
              value={effectiveCraftBase?.name ?? ''}
              onChange={(e) => setCraftBaseName(e.target.value)}
              className="pob-input rounded px-2 py-1 text-xs min-w-0"
            >
              {craftBases.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
            <label className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0c0e15] border border-[#22283a]">
              <span className="text-zinc-400">{uiText(locale, '品质', 'Quality')}</span>
              <input
                type="number"
                min={0}
                max={30}
                value={craftQuality}
                onChange={(e) =>
                  setCraftQuality(Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                }
                className="pob-input rounded w-14 px-1.5 py-0.5 text-center font-mono"
              />
            </label>
          </div>

          {/* Jewellery Catalyst selector (Ring / Amulet / Belt) */}
          {showCatalyst && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center rounded bg-[#0c0f18] border border-fuchsia-500/25 p-2">
              <div className="text-[11px] font-semibold text-fuchsia-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                {uiText(locale, '饰品催化剂品质', 'Jewellery Catalyst')}
              </div>
              <select
                value={catalyst}
                onChange={(e) => setCatalyst(e.target.value)}
                aria-label={uiText(locale, '选择催化剂', 'Select Catalyst')}
                className="pob-input rounded px-2 py-1 text-xs min-w-0"
              >
                {WORKBENCH_CATALYSTS.map((c) => (
                  <option key={c.id || 'none'} value={c.id}>
                    {getCatalystLabel(c, locale)}
                  </option>
                ))}
              </select>
              <label className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0a0c12] border border-[#22283a]">
                <span className="text-zinc-400 text-[11px]">
                  {uiText(locale, '催化品质', 'Cat. Q%')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  disabled={!catalyst}
                  value={catalyst ? catalystQuality : 0}
                  onChange={(e) =>
                    setCatalystQuality(Math.max(0, Math.min(20, Number(e.target.value) || 0)))
                  }
                  className="pob-input rounded w-14 px-1.5 py-0.5 text-center font-mono disabled:opacity-40"
                />
              </label>
            </div>
          )}

          {/* Explicit Prefix (0-3) and Suffix (0-3) sections */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {renderAffixSlotList('prefix', activePrefixes, availablePrefixes)}
            {renderAffixSlotList('suffix', activeSuffixes, availableSuffixes)}
          </div>

          {/* Live ΔDPS / ΔEHP Preview + 1-click Equip */}
          <div className="rounded bg-[#0a0d14] border border-yellow-500/30 p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              {craftPreviewDelta ? (
                <>
                  <span
                    className={
                      craftPreviewDelta.dpsDelta >= 0
                        ? 'text-emerald-400 font-bold'
                        : 'text-rose-400 font-bold'
                    }
                  >
                    ΔDPS: {craftPreviewDelta.dpsDelta >= 0 ? '+' : ''}
                    {Math.round(craftPreviewDelta.dpsDelta).toLocaleString()} (
                    {craftPreviewDelta.dpsDeltaPct >= 0 ? '+' : ''}
                    {craftPreviewDelta.dpsDeltaPct.toFixed(1)}%)
                  </span>
                  <span
                    className={
                      craftPreviewDelta.lifeDelta >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }
                  >
                    ΔLife: {craftPreviewDelta.lifeDelta >= 0 ? '+' : ''}
                    {craftPreviewDelta.lifeDelta}
                  </span>
                  <span
                    className={
                      craftPreviewDelta.esDelta >= 0 ? 'text-sky-300' : 'text-rose-400'
                    }
                  >
                    ΔES: {craftPreviewDelta.esDelta >= 0 ? '+' : ''}
                    {craftPreviewDelta.esDelta}
                  </span>
                  {craftPreviewDelta.wardDelta !== 0 && (
                    <span className="text-indigo-300">
                      ΔWard: {craftPreviewDelta.wardDelta >= 0 ? '+' : ''}
                      {craftPreviewDelta.wardDelta}
                    </span>
                  )}
                  <span
                    className={
                      craftPreviewDelta.ehpDelta >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }
                  >
                    ΔEHP: {craftPreviewDelta.ehpDelta >= 0 ? '+' : ''}
                    {Math.round(craftPreviewDelta.ehpDelta).toLocaleString()}
                  </span>
                </>
              ) : (
                <span className="text-zinc-500 font-sans">
                  {uiText(locale, '正在模拟词缀收益...', 'Simulating crafted item delta...')}
                </span>
              )}
            </div>
            <button
              type="button"
              data-testid="workbench-equip-btn"
              disabled={!craftedDraftItem}
              onClick={() => {
                if (!craftedDraftItem) return;
                const finalItem: Item = {
                  ...craftedDraftItem,
                  id: `craft_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                };
                addItem(finalItem, selectedSlot);
                equipItem(selectedSlot, finalItem.id);
                onEquipped(finalItem, selectedSlot);
              }}
              className="px-3 py-1 rounded text-xs font-semibold bg-yellow-500/25 hover:bg-yellow-500/35 text-yellow-200 border border-yellow-400/60 cursor-pointer shrink-0 disabled:opacity-40"
            >
              {uiText(locale, '制作并装备', 'Craft & Equip')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
