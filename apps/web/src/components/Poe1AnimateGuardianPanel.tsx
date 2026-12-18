import { useMemo, useState } from 'react';
import { Search, Shield, X } from 'lucide-react';
import type { Build, Locale } from '@webpob/core';
import {
  findPoe1AnimateGuardianPreset,
  getLocalizedUniqueName,
  POE1_ANIMATE_GUARDIAN_SLOTS,
  type Poe1AnimateGuardianSlot,
} from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';
import { formatItemSetTitle } from '../utils/buildDisplayLabels';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import {
  getEffectivePoe1AnimateGuardianState,
  hasAnimateGuardianGem,
  searchPoe1AnimateGuardianPresets,
  setPoe1AnimateGuardianItemSet,
  setPoe1AnimateGuardianMasterEnabled,
  togglePoe1AnimateGuardianPreset,
} from '../utils/skillsDpsAndSpectre';

interface Poe1AnimateGuardianPanelProps {
  build: Build;
  locale: Locale;
  onTransformBuild: (updater: (cur: Build) => Build) => void;
  /** Compact inline layout inside `SkillsTab` vs full card layout inside `ConfigTab`. */
  compact?: boolean;
}

export function Poe1AnimateGuardianPanel({
  build,
  locale,
  onTransformBuild,
  compact = false,
}: Poe1AnimateGuardianPanelProps) {
  const [slotFilter, setSlotFilter] = useState<'all' | Poe1AnimateGuardianSlot>('all');
  const [query, setQuery] = useState('');

  const { hasAny, hasEnabled } = useMemo(() => hasAnimateGuardianGem(build), [build]);
  const agState = useMemo(() => getEffectivePoe1AnimateGuardianState(build), [build]);

  const activeSet = useMemo(
    () => new Set(agState.activePresetIds.map((id) => id.toLowerCase())),
    [agState.activePresetIds],
  );
  const overriddenSet = useMemo(
    () => new Set(agState.overriddenPresetIds.map((id) => id.toLowerCase())),
    [agState.overriddenPresetIds],
  );
  const occupiedSlotSet = useMemo(
    () => new Set(agState.occupiedBoundSlots),
    [agState.occupiedBoundSlots],
  );
  const activePresets = useMemo(
    () =>
      agState.activePresetIds
        .map((id) => findPoe1AnimateGuardianPreset(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p)),
    [agState.activePresetIds],
  );
  const filteredPresets = useMemo(
    () => searchPoe1AnimateGuardianPresets(query, slotFilter, locale),
    [query, slotFilter, locale],
  );
  const localizedBoundItemNames = useMemo(() => {
    const boundSet = agState.boundItemSetId
      ? build.itemSets?.find((s) => s.id === agState.boundItemSetId)
      : undefined;
    const boundItems = boundSet
      ? Object.values(boundSet.equipped)
          .map((id) => (id ? build.items[id] : undefined))
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
      : [];
    const allItems = Object.values(build.items);
    return agState.boundItemNames.map((rawName) => {
      const matchedItem =
        boundItems.find((item) => item.name === rawName) ??
        allItems.find((item) => item.name === rawName);
      if (matchedItem) {
        return resolveLocalizedItemDisplay(matchedItem, locale, 'poe1').listTitle;
      }
      return locale === 'en' ? rawName : getLocalizedUniqueName(rawName, locale, 'poe1');
    });
  }, [agState.boundItemNames, agState.boundItemSetId, build.itemSets, build.items, locale]);

  if (build.game !== 'poe1') return null;

  const totalActiveCount = agState.effectivePresetIds.length + agState.boundItemNames.length;
  const effectiveOn = agState.masterEnabled && hasEnabled && totalActiveCount > 0;

  return (
    <div
      data-testid={compact ? 'skills-ag-buffs-panel' : 'config-ag-buffs-panel'}
      className={
        compact
          ? 'w-full min-w-0 mt-2 rounded-lg border border-sky-500/30 bg-[#0b101d] p-2.5 space-y-2'
          : 'pob-panel rounded-lg p-4 space-y-3 min-w-0'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Shield className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="text-xs font-bold text-sky-200 truncate">
            {uiText(
              locale,
              '幻化守卫装备与光环加成',
              'Animate Guardian Gear & Buffs',
              '幻化守衛裝備與光環加成',
            )}
          </span>
          <span
            data-testid="ag-buffs-active-count"
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border shrink-0 ${
              effectiveOn
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-[#121726] border-[#26304a] text-zinc-400'
            }`}
          >
            {uiText(
              locale,
              `${totalActiveCount} 件生效`,
              `${totalActiveCount} equipped`,
              `${totalActiveCount} 件生效`,
            )}
          </span>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer shrink-0">
          <input
            type="checkbox"
            data-testid="ag-buffs-master-toggle"
            checked={agState.masterEnabled}
            onChange={(e) =>
              onTransformBuild((cur) => setPoe1AnimateGuardianMasterEnabled(cur, e.target.checked))
            }
            className="accent-sky-500"
          />
          <span>
            {uiText(locale, '启用幻化守卫加成', 'Enable AG Buffs', '啟用幻化守衛加成')}
          </span>
        </label>
      </div>

      {!hasEnabled && (
        <div
          data-testid="ag-buffs-gem-warning"
          className="rounded border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200/90 break-words"
        >
          {hasAny
            ? uiText(
                locale,
                '当前「幻化守卫」技能未启用（或位于副手武器组），启用该宝石后下方守卫装备光环将自动计入面板。',
                'Animate Guardian is currently disabled (or in an inactive weapon swap). Enable the gem for AG gear buffs to apply.',
                '目前「幻化守衛」技能未啟用（或位於副手武器組），啟用該寶石後下方守衛裝備光環將自動計入面板。',
              )
            : uiText(
                locale,
                '提示：需先在「技能」页装备并启用「幻化守卫」宝石，勾选的守卫装备加成才会生效。',
                'Note: Socket and enable an Animate Guardian gem in Skills for AG gear buffs to take effect.',
                '提示：需先在「技能」頁裝備並啟用「幻化守衛」寶石，勾選的守衛裝備加成才會生效。',
              )}
        </div>
      )}

      <p className="text-[11px] text-zinc-400 leading-relaxed break-words">
        {uiText(
          locale,
          '一键勾选幻化守卫穿戴的核心光环/减益装备（同部位互斥自动切换，手套威吓/惊恐与古灵曝露可同时生效），也兼容桌面版 PoB 独立装备组，实时更新暴伤、终结、护体、点伤、降抗、诅咒效果与烧灼。',
          'Toggle your Animate Guardian\'s aura and debuff gear by slot (same-slot uniques swap automatically; Eldritch glove debuff and exposure coexist), or bind a dedicated PoB ItemSet. Live-updates Crit Multi, Culling, Fortification, Flat Damage, Resist Shred, Curse Effect, and Scorch.',
          '一鍵勾選幻化守衛穿戴的核心光環／減益裝備（同部位互斥自動切換，手套威嚇／驚恐與古靈曝曬可同時生效），亦相容桌面版 PoB 獨立裝備組，即時更新暴傷、撲殺、護體、點傷、降抗、詛咒效果與燒灼。',
        )}
      </p>

      {/* Dedicated PoB ItemSet binding when build defines extra ItemSets */}
      {agState.availableAltItemSets.length > 0 && (
        <div
          data-testid="ag-itemset-binding"
          className="rounded border border-[#24314a] bg-[#0c1220] px-2.5 py-2 space-y-1.5 min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-sky-200">
              {uiText(
                locale,
                '绑定 PoB 独立装备组',
                'Bound PoB Item Set',
                '綁定 PoB 獨立裝備組',
              )}
            </span>
            <select
              data-testid="ag-itemset-select"
              value={agState.boundItemSetId ?? ''}
              onChange={(e) =>
                onTransformBuild((cur) => setPoe1AnimateGuardianItemSet(cur, e.target.value || null))
              }
              className="pob-input rounded px-2 py-1 text-[11px] max-w-full"
            >
              <option value="">
                {uiText(locale, '未绑定（仅使用下方快捷装备）', 'None (use quick presets below)', '未綁定（僅使用下方快捷裝備）')}
              </option>
              {agState.availableAltItemSets.map((s) => (
                <option key={s.id} value={s.id}>
                  {formatItemSetTitle(s.title, locale)} ({s.itemCount})
                </option>
              ))}
            </select>
          </div>
          {localizedBoundItemNames.length > 0 && (
            <div className="flex flex-wrap gap-1 text-[10px] text-zinc-300">
              {localizedBoundItemNames.map((name, i) => (
                <span
                  key={`${name}-${i}`}
                  className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-sky-100"
                >
                  {name}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Active Loadout Quick Chips */}
      {activePresets.length > 0 && (
        <div data-testid="ag-active-chips" className="flex flex-wrap items-center gap-1.5">
          {activePresets.map((preset) => {
            const isOverridden = overriddenSet.has(preset.id.toLowerCase());
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`ag-active-chip-${preset.id}`}
                onClick={() =>
                  onTransformBuild((cur) => togglePoe1AnimateGuardianPreset(cur, preset.id, false))
                }
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] cursor-pointer transition ${
                  isOverridden
                    ? 'border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100'
                    : 'border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100'
                }`}
                title={
                  isOverridden
                    ? uiText(
                        locale,
                        '该部位已被绑定的 PoB 装备组占用（当前已忽略，点击移除）',
                        'Slot occupied by bound PoB ItemSet (ignored; click to remove)',
                        '該部位已被綁定的 PoB 裝備組佔用（目前已忽略，點擊移除）',
                      )
                    : uiText(locale, '点击取消穿戴', 'Click to unequip', '點擊取消穿戴')
                }
              >
                <span>{localizeText(preset.name, locale)}</span>
                {isOverridden && (
                  <span className="text-[9px] text-amber-300">
                    ({uiText(locale, '已覆盖', 'overridden', '已覆蓋')})
                  </span>
                )}
                <X className={`w-3 h-3 ${isOverridden ? 'text-amber-300' : 'text-emerald-300'}`} />
              </button>
            );
          })}
        </div>
      )}

      {/* Slot Filter Pills + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="ag-slot-filter-all"
            onClick={() => setSlotFilter('all')}
            className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer transition ${
              slotFilter === 'all'
                ? 'bg-sky-500/25 border-sky-400/50 text-sky-100 font-semibold'
                : 'bg-[#0c101b] border-[#222a40] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {uiText(locale, '全部部位', 'All Slots', '全部部位')}
          </button>
          {POE1_ANIMATE_GUARDIAN_SLOTS.map((slot) => (
            <button
              key={slot.id}
              type="button"
              data-testid={`ag-slot-filter-${slot.id}`}
              onClick={() => setSlotFilter(slot.id)}
              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer transition ${
                slotFilter === slot.id
                  ? 'bg-sky-500/25 border-sky-400/50 text-sky-100 font-semibold'
                  : 'bg-[#0c101b] border-[#222a40] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {localizeText(slot.label, locale)}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            data-testid="ag-buffs-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={uiText(
              locale,
              '搜索守卫装备（如：王者之刃、暴君王冠、无常法袍、愤恨遗产、威吓、曝露…）',
              'Search AG gear (e.g. Kingmaker, Crown of the Tyrant, Garb, Legacy of Fury…)',
              '搜尋守衛裝備（如：王者之刃、暴君王冠、無常法袍、憤恨遺產、威嚇、曝曬…）',
            )}
            className="pob-input w-full min-w-0 rounded pl-8 pr-7 py-1 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={uiText(locale, '清空搜索', 'Clear search', '清空搜尋')}
              className="p-0.5 text-zinc-400 hover:text-zinc-200 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Preset Toggle Grid */}
      <div
        className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3'} gap-1.5 min-w-0`}
      >
        {filteredPresets.length === 0 ? (
          <div className="col-span-full py-3 text-center text-xs text-zinc-500">
            {uiText(
              locale,
              '未找到匹配的幻化守卫装备',
              'No matching Animate Guardian gear found.',
              '未找到匹配的幻化守衛裝備',
            )}
          </div>
        ) : (
          filteredPresets.map((preset) => {
            const isOn = activeSet.has(preset.id.toLowerCase());
            const isOverridden = overriddenSet.has(preset.id.toLowerCase());
            const slotOccupiedBySet = occupiedSlotSet.has(preset.slot);
            const effectiveActive = isOn && !isOverridden && agState.masterEnabled && hasEnabled;
            const slotMeta = POE1_ANIMATE_GUARDIAN_SLOTS.find((s) => s.id === preset.slot);
            return (
              <label
                key={preset.id}
                data-testid={`ag-preset-item-${preset.id}`}
                className={`flex items-start gap-2 rounded-md border px-2.5 py-2 cursor-pointer transition min-w-0 ${
                  effectiveActive
                    ? 'border-emerald-500/50 bg-emerald-950/25 text-zinc-100'
                    : isOverridden
                      ? 'border-amber-500/45 bg-amber-950/20 text-zinc-300'
                      : isOn
                        ? 'border-amber-500/40 bg-amber-950/20 text-zinc-200'
                        : 'border-[#1f2638] bg-[#0c101b] hover:border-[#2e3852] text-zinc-300'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid="ag-preset-toggle"
                  data-ag-preset-id={preset.id}
                  checked={isOn}
                  onChange={(e) =>
                    onTransformBuild((cur) =>
                      togglePoe1AnimateGuardianPreset(cur, preset.id, e.target.checked),
                    )
                  }
                  className="mt-0.5 accent-emerald-500 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <span className="text-xs font-semibold truncate">
                      {localizeText(preset.name, locale)}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {slotFilter === 'all' && slotMeta && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-[#141b2c] text-zinc-400 border border-[#232d45]">
                          {localizeText(slotMeta.label, locale)}
                        </span>
                      )}
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                          effectiveActive
                            ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                            : isOverridden
                              ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                              : isOn
                                ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                                : slotOccupiedBySet
                                  ? 'bg-[#171d2d] text-zinc-400 border border-[#2c3652]'
                                  : 'bg-[#171d2d] text-zinc-500 border border-[#242d44]'
                        }`}
                      >
                        {effectiveActive
                          ? uiText(locale, '生效中', 'ON', '生效中')
                          : isOverridden
                            ? uiText(locale, '装备组覆盖', 'OVERRIDDEN', '裝備組覆蓋')
                            : isOn
                              ? uiText(locale, '待启用', 'QUEUED', '待啟用')
                              : slotOccupiedBySet
                                ? uiText(locale, '装备组已占', 'IN SET', '裝備組已佔')
                                : uiText(locale, '关闭', 'OFF', '關閉')}
                      </span>
                    </div>
                  </div>
                  <div className="text-[10px] text-zinc-400 leading-snug mt-0.5 break-words">
                    {localizeText(preset.summary, locale)}
                  </div>
                </div>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}
