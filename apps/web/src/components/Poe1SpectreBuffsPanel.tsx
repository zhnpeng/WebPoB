import { useMemo, useState } from 'react';
import { ChevronDown, Search, Sparkles, X } from 'lucide-react';
import type { Build, Locale } from '@webpob/core';
import {
  findSpectreCompanionEntry,
  getPoe1SupportBuffSpectres,
  resolvePoe1SpectreTailKey,
  type SpectreCompanionEntry,
} from '@webpob/data';
import { localizeText, toTraditionalZh, uiText } from '@webpob/i18n';
import {
  getEffectivePoe1SpectreBuffStates,
  hasRaiseSpectreGem,
  importedSpectreName,
  searchPoe1SupportBuffSpectres,
  setPoe1SpectreBuffsMasterEnabled,
  togglePoe1SupportSpectreBuff,
} from '../utils/skillsDpsAndSpectre';

interface Poe1SpectreBuffsPanelProps {
  build: Build;
  locale: Locale;
  onTransformBuild: (updater: (cur: Build) => Build) => void;
  /** Compact inline layout inside `SkillsTab` vs full card layout inside `ConfigTab`. */
  compact?: boolean;
}

const DEFAULT_VISIBLE_COUNT = 8;

export function Poe1SpectreBuffsPanel({
  build,
  locale,
  onTransformBuild,
  compact = false,
}: Poe1SpectreBuffsPanelProps) {
  const [expandedAll, setExpandedAll] = useState(false);
  const [query, setQuery] = useState('');

  const { hasAny, hasEnabled } = useMemo(() => hasRaiseSpectreGem(build), [build]);
  const buffState = useMemo(() => getEffectivePoe1SpectreBuffStates(build), [build]);

  const enabledKeySet = useMemo(
    () => new Set(buffState.enabledIds.map(resolvePoe1SpectreTailKey)),
    [buffState.enabledIds],
  );
  const mutedKeySet = useMemo(
    () => new Set(buffState.mutedIds.map(resolvePoe1SpectreTailKey)),
    [buffState.mutedIds],
  );

  const allCatalog = useMemo(() => getPoe1SupportBuffSpectres(), []);
  const catalogByTailKey = useMemo(() => {
    const map = new Map<string, SpectreCompanionEntry>();
    for (const entry of allCatalog) {
      map.set(resolvePoe1SpectreTailKey(entry.id), entry);
    }
    return map;
  }, [allCatalog]);
  const filteredCatalog = useMemo(
    () => searchPoe1SupportBuffSpectres(query, locale),
    [query, locale],
  );

  // Always surface active/muted Spectres at the top (preserving exact non-Perfect variants),
  // followed by top popular buff Spectres.
  const displayedEntries = useMemo(() => {
    if (query.trim()) return filteredCatalog;
    type DisplayEntry = Pick<SpectreCompanionEntry, 'id' | 'name' | 'summary'>;
    const pinned: DisplayEntry[] = [];
    let variantNumber = 0;
    const pinnedTailKeys = new Set<string>();
    for (const id of [...buffState.enabledIds, ...buffState.mutedIds]) {
      const tk = resolvePoe1SpectreTailKey(id);
      if (!tk || pinnedTailKeys.has(tk)) continue;
      const exactCatalog = catalogByTailKey.get(tk);
      if (exactCatalog) {
        pinnedTailKeys.add(tk);
        pinned.push(exactCatalog);
      } else {
        const fallback = findSpectreCompanionEntry('poe1', id);
        variantNumber++;
        const variantEntry: DisplayEntry = fallback
          ? {
              id,
              name: {
                en: `${fallback.name.en.replace(/^Perfect\s+/i, '')} (${variantNumber})`,
                zh: `${fallback.name.zh.replace(/^完美/, '')}（${variantNumber}）`,
                zhTw: `${(fallback.name.zhTw ?? toTraditionalZh(fallback.name.zh)).replace(/^完美/, '')}（${variantNumber}）`,
              },
              summary: fallback.summary,
            }
          : {
              id,
              name: {
                en: importedSpectreName.en + ' ' + variantNumber,
                zh: importedSpectreName.zh + ' ' + variantNumber,
                zhTw: importedSpectreName.zhTw + ' ' + variantNumber,
              },
              summary: {
                en: 'Imported Spectre variant',
                zh: '构筑导入灵体变体',
                zhTw: '流派匯入的幽魂變體',
              },
            };
        pinnedTailKeys.add(tk);
        pinned.push(variantEntry);
      }
    }
    const rest: DisplayEntry[] = allCatalog.filter(
      (e) => !pinnedTailKeys.has(resolvePoe1SpectreTailKey(e.id)),
    );
    const ordered = [...pinned, ...rest];
    return expandedAll ? ordered : ordered.slice(0, Math.max(DEFAULT_VISIBLE_COUNT, pinned.length));
  }, [allCatalog, catalogByTailKey, filteredCatalog, query, buffState.enabledIds, buffState.mutedIds, expandedAll]);

  const hiddenCount = Math.max(0, allCatalog.length - displayedEntries.length);

  if (build.game !== 'poe1') return null;

  return (
    <div
      data-testid={compact ? 'skills-spectre-buffs-panel' : 'config-spectre-buffs-panel'}
      className={
        compact
          ? 'w-full min-w-0 mt-2 rounded-lg border border-amber-500/30 bg-[#0b101d] p-2.5 space-y-2'
          : 'pob-panel rounded-lg p-4 space-y-3 min-w-0'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="text-xs font-bold text-amber-200 truncate">
            {uiText(
              locale,
              '灵体光环 / 增益独立开关',
              'Support Spectre Buff Toggles',
              '幽魂光環 / 增益獨立開關',
            )}
          </span>
          <span
            data-testid="spectre-buffs-active-count"
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border shrink-0 ${
              buffState.enabledIds.length > 0 && buffState.masterEnabled && hasEnabled
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                : 'bg-[#121726] border-[#26304a] text-zinc-400'
            }`}
          >
            {uiText(
              locale,
              `${buffState.enabledIds.length} 个已启用`,
              `${buffState.enabledIds.length} active`,
              `${buffState.enabledIds.length} 個已啟用`,
            )}
          </span>
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer shrink-0">
          <input
            type="checkbox"
            data-testid="spectre-buffs-master-toggle"
            checked={buffState.masterEnabled}
            onChange={(e) =>
              onTransformBuild((cur) => setPoe1SpectreBuffsMasterEnabled(cur, e.target.checked))
            }
            className="accent-amber-500"
          />
          <span>
            {uiText(locale, '启用灵体光环', 'Enable Buffs', '啟用幽魂光環')}
          </span>
        </label>
      </div>

      {!hasEnabled && (
        <div
          data-testid="spectre-buffs-gem-warning"
          className="rounded border border-amber-500/35 bg-amber-950/25 px-2.5 py-1.5 text-[11px] text-amber-200/90 break-words"
        >
          {hasAny
            ? uiText(
                locale,
                '当前「召唤灵体」技能未启用（或位于副手武器组），启用该宝石后下方灵体增益将自动计入面板。',
                'Raise Spectre is currently disabled (or in an inactive weapon swap). Enable the gem for selected Spectre buffs to apply.',
                '目前「召喚幽魂」技能未啟用（或位於副手武器組），啟用該寶石後下方幽魂增益將自動計入面板。',
              )
            : uiText(
                locale,
                '提示：需先在「技能」页装备并启用「召唤灵体」宝石，勾选的灵体光环才会生效。',
                'Note: Socket and enable a Raise Spectre gem in Skills for toggled Spectre buffs to take effect.',
                '提示：需先在「技能」頁裝備並啟用「召喚幽魂」寶石，勾選的幽魂光環才會生效。',
              )}
        </div>
      )}

      <p className="text-[11px] text-zinc-400 leading-relaxed break-words">
        {uiText(
          locale,
          '单颗「召唤灵体」可同时勾选多个辅助灵体（如完美海军军官 + 完美督军），每个灵体可独立开关，实时更新命中、暴击、三相珠宝与秒回，且不会与自身同名光环重复叠加。',
          'Toggle multiple support Spectres simultaneously on a single Raise Spectre gem (e.g. Perfect Naval Officer + Perfect Warlord). Each Spectre toggles independently and activates matching Watcher\'s Eye mods without double-counting player auras.',
          '單顆「召喚幽魂」可同時勾選多個輔助幽魂（如完美海軍軍官 + 完美督軍），每個幽魂可獨立開關，即時更新命中、暴擊、三相珠寶與秒回，且不會與自身同名光環重複疊加。',
        )}
      </p>

      {/* Search bar */}
      <div className="relative min-w-0">
        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          data-testid="spectre-buffs-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={uiText(
            locale,
            '搜索辅助灵体或光环（如：海军军官、督军、精准、活力、坚定、迅捷…）',
            'Search support Spectre or aura (e.g. Naval Officer, Warlord, Precision, Vitality…)',
            '搜尋輔助幽魂或光環（如：海軍軍官、督軍、精準、活力、堅定、迅捷…）',
          )}
          className="pob-input w-full min-w-0 rounded pl-8 pr-7 py-1.5 text-xs"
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

      {/* Independent per-Spectre toggles */}
      <div
        className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3'} gap-1.5 min-w-0`}
      >
        {displayedEntries.length === 0 ? (
          <div className="col-span-full py-3 text-center text-xs text-zinc-500">
            {uiText(locale, '未找到匹配的辅助灵体', 'No matching support Spectres found.', '未找到匹配的輔助幽魂')}
          </div>
        ) : (
          displayedEntries.map((entry) => {
            const tailKey = resolvePoe1SpectreTailKey(entry.id);
            const isOn = enabledKeySet.has(tailKey);
            const isMuted = mutedKeySet.has(tailKey);
            const effectiveActive = isOn && buffState.masterEnabled && hasEnabled;
            return (
              <label
                key={entry.id}
                data-testid={`spectre-buff-item-${tailKey}`}
                className={`flex items-start gap-2 rounded-md border px-2.5 py-2 cursor-pointer transition min-w-0 ${
                  effectiveActive
                    ? 'border-emerald-500/50 bg-emerald-950/25 text-zinc-100'
                    : isOn
                      ? 'border-amber-500/40 bg-amber-950/20 text-zinc-200'
                      : 'border-[#1f2638] bg-[#0c101b] hover:border-[#2e3852] text-zinc-300'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid="spectre-buff-toggle"
                  data-spectre-id={entry.id}
                  data-spectre-key={tailKey}
                  checked={isOn}
                  onChange={(e) =>
                    onTransformBuild((cur) =>
                      togglePoe1SupportSpectreBuff(cur, entry.id, e.target.checked),
                    )
                  }
                  className="mt-0.5 accent-emerald-500 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <span className="text-xs font-semibold truncate">
                      {localizeText(entry.name, locale)}
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded font-mono shrink-0 ${
                        effectiveActive
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                          : isOn
                            ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                            : isMuted
                              ? 'bg-rose-500/15 text-rose-300 border border-rose-400/30'
                              : 'bg-[#171d2d] text-zinc-500 border border-[#242d44]'
                      }`}
                    >
                      {effectiveActive
                        ? uiText(locale, '生效中', 'ON', '生效中')
                        : isOn
                          ? uiText(locale, '待启用', 'QUEUED', '待啟用')
                          : uiText(locale, '关闭', 'OFF', '關閉')}
                    </span>
                  </div>
                  <div className="text-[10px] text-zinc-400 leading-snug mt-0.5 break-words">
                    {localizeText(entry.summary, locale)}
                  </div>
                </div>
              </label>
            );
          })
        )}
      </div>

      {!query.trim() && (hiddenCount > 0 || expandedAll) && (
        <button
          type="button"
          data-testid="spectre-buffs-expand-btn"
          onClick={() => setExpandedAll((v) => !v)}
          className="w-full flex items-center justify-center gap-1 rounded border border-[#252d44] bg-[#101524] hover:bg-[#161d30] py-1 text-[11px] text-cyan-200 cursor-pointer transition"
        >
          <span>
            {expandedAll
              ? uiText(locale, '收起部分灵体', 'Show fewer Spectres', '收起部分幽魂')
              : uiText(
                  locale,
                  `展开其余 ${hiddenCount} 种辅助灵体（共 ${allCatalog.length} 种）`,
                  `Show ${hiddenCount} more support Spectres (${allCatalog.length} total)`,
                  `展開其餘 ${hiddenCount} 種輔助幽魂（共 ${allCatalog.length} 種）`,
                )}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform ${expandedAll ? 'rotate-180' : ''}`}
          />
        </button>
      )}
    </div>
  );
}
