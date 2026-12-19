import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2, MapPin, Search, Sparkles, Star, X } from 'lucide-react';
import type { Locale } from '@webpob/core';
import {
  hasOfficialPoe2SpectresLoaded,
  loadOfficialPoe2Spectres,
  type SpectreCompanionEntry,
} from '@webpob/data';
import { localizeText, uiText } from '@webpob/i18n';
import {
  localizePoe2MonsterCategory,
  localizePoe2SpawnLocations,
  searchPoe2SpectreCatalog,
  type Poe2SpectreCategoryFilter,
  type Poe2SpectreRoleFilter,
  type Poe2SpectreScopeFilter,
  type Poe2SpectreSortMode,
} from '../../utils/poe2/poe2SpectrePicker';

const VISIBLE_LIMIT = 60;

const CATEGORY_OPTIONS: readonly Poe2SpectreCategoryFilter[] = [
  'all',
  'Beast',
  'Humanoid',
  'Undead',
  'Demon',
  'Construct',
];

export interface Poe2SpectrePickerModalProps {
  open: boolean;
  selectorKind: 'poe2-spectre' | 'poe2-companion';
  selectedMonsterId?: string;
  locale: Locale;
  catalogRevision?: number;
  onSelect: (monsterId: string) => void;
  onClose: () => void;
}

function formatNumberTrimmed(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toFixed(maxDecimals)).toString();
}

function formatSpiritBadge(
  entry: SpectreCompanionEntry,
  selectorKind: 'poe2-spectre' | 'poe2-companion',
  locale: Locale,
): string | null {
  const spiritWord = uiText(locale, '精魂', 'Spirit', '精魂');
  if (selectorKind === 'poe2-companion') {
    if (typeof entry.poe2CompanionSpiritPct === 'number' && entry.poe2CompanionSpiritPct > 0) {
      return `${formatNumberTrimmed(entry.poe2CompanionSpiritPct, 1)}% ${spiritWord}`;
    }
    return null;
  }
  if (typeof entry.poe2SpectreSpirit === 'number' && entry.poe2SpectreSpirit > 0) {
    return `${Math.round(entry.poe2SpectreSpirit)} ${spiritWord}`;
  }
  return null;
}

interface ResistChip {
  key: string;
  label: string;
  value: number;
  className: string;
}

function buildResistChips(
  entry: SpectreCompanionEntry,
  selectorKind: 'poe2-spectre' | 'poe2-companion',
  locale: Locale,
): ResistChip[] {
  const raw =
    selectorKind === 'poe2-companion'
      ? (entry.companionResistances ?? entry.resistances)
      : entry.resistances;
  if (!raw || raw.length !== 4) return [];
  const defs: Array<{ key: string; label: string; value: number; className: string }> = [
    {
      key: 'fire',
      label: uiText(locale, '火', 'F', '火'),
      value: raw[0],
      className: 'text-orange-300 border-orange-500/30 bg-orange-500/10',
    },
    {
      key: 'cold',
      label: uiText(locale, '冰', 'C', '冰'),
      value: raw[1],
      className: 'text-sky-300 border-sky-500/30 bg-sky-500/10',
    },
    {
      key: 'lightning',
      label: uiText(locale, '电', 'L', '電'),
      value: raw[2],
      className: 'text-yellow-300 border-yellow-500/30 bg-yellow-500/10',
    },
    {
      key: 'chaos',
      label: uiText(locale, '混', 'Ch', '混'),
      value: raw[3],
      className: 'text-fuchsia-300 border-fuchsia-500/30 bg-fuchsia-500/10',
    },
  ];
  return defs.filter((d) => Number.isFinite(d.value) && d.value !== 0);
}

export function Poe2SpectrePickerModal({
  open,
  selectorKind,
  selectedMonsterId,
  locale,
  catalogRevision = 0,
  onSelect,
  onClose,
}: Poe2SpectrePickerModalProps) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Poe2SpectreScopeFilter>('all');
  const [category, setCategory] = useState<Poe2SpectreCategoryFilter>('all');
  const [role, setRole] = useState<Poe2SpectreRoleFilter>('all');
  const [sort, setSort] = useState<Poe2SpectreSortMode>('recommended');
  const [visibleCount, setVisibleCount] = useState(VISIBLE_LIMIT);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [loadedTick, setLoadedTick] = useState(0);

  // Lazy-load the full PoE 2 spectres catalog when modal opens
  useEffect(() => {
    if (!open) return;
    if (hasOfficialPoe2SpectresLoaded()) return;
    let cancelled = false;
    setLoadingCatalog(true);
    void loadOfficialPoe2Spectres('/data').then((count) => {
      if (cancelled) return;
      setLoadingCatalog(false);
      if (count > 0) {
        setLoadedTick((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Auto-focus search input on desktop (>= 640px) when opening
  useEffect(() => {
    if (!open) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 640) {
      inputRef.current?.focus();
    }
  }, [open]);

  // Escape key closes modal in capture phase without triggering parent shortcuts
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onClose]);

  // Reset pagination when filters/query/mode change
  useEffect(() => {
    setVisibleCount(VISIBLE_LIMIT);
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [query, scope, category, role, sort, selectorKind, open]);

  // Reset category if switching into companion mode
  useEffect(() => {
    if (selectorKind === 'poe2-companion' && category !== 'all') {
      setCategory('all');
    }
  }, [selectorKind, category]);

  const searchResult = useMemo(() => {
    void loadedTick;
    void catalogRevision;
    return searchPoe2SpectreCatalog({
      selectorKind,
      query,
      scope,
      category: selectorKind === 'poe2-spectre' ? category : 'all',
      role,
      sort,
      locale,
    });
  }, [selectorKind, query, scope, category, role, sort, locale, loadedTick, catalogRevision]);

  if (!open) return null;

  const { items, totalEligible, recommendedCount } = searchResult;
  const visibleItems = items.slice(0, visibleCount);
  const remainingCount = Math.max(0, items.length - visibleItems.length);
  const isCompanion = selectorKind === 'poe2-companion';

  const modalTitle = isCompanion
    ? uiText(locale, '选择驯服野兽伙伴', 'Select Tamed Beast Companion', '選擇馴服野獸盟友')
    : uiText(locale, '选择束缚灵体', 'Select Bound Spectre', '選擇束縛幽魂');

  const roleOptions: Array<{ id: Poe2SpectreRoleFilter; label: string }> = [
    { id: 'all', label: uiText(locale, '全部类型', 'All Types', '全部類型') },
    { id: 'damage', label: uiText(locale, '输出', 'Damage', '輸出') },
    { id: 'aura', label: uiText(locale, '光环增益', 'Aura / Buff', '光環增益') },
    { id: 'spell', label: uiText(locale, '法术', 'Spell', '法術') },
    { id: 'attack', label: uiText(locale, '攻击', 'Attack', '攻擊') },
  ];

  const hasActiveFilters =
    Boolean(query.trim()) || scope !== 'all' || category !== 'all' || role !== 'all';

  return (
    <div
      data-testid="poe2-spectre-picker-backdrop"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-[2px] sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="poe2-spectre-picker-modal"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-x-0 bottom-0 max-h-[88vh] rounded-t-2xl sm:static sm:inset-auto sm:w-full sm:max-w-3xl sm:max-h-[85vh] sm:rounded-xl flex flex-col overflow-hidden border border-cyan-500/35 bg-[#0b101b] text-zinc-100 shadow-2xl min-w-0"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#1f2940] bg-[#0e1524] shrink-0 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-cyan-300 shrink-0" />
            <h2 id={titleId} className="text-sm sm:text-base font-semibold text-zinc-100 truncate">
              {modalTitle}
            </h2>
            <span
              data-testid="poe2-spectre-count-badge"
              className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-mono text-cyan-200 shrink-0"
            >
              {items.length === totalEligible
                ? `${totalEligible}`
                : `${items.length} / ${totalEligible}`}
            </span>
          </div>
          <button
            type="button"
            data-testid="poe2-spectre-modal-close"
            onClick={onClose}
            aria-label={uiText(locale, '关闭窗口', 'Close dialog', '關閉視窗')}
            className="p-1.5 rounded-md border border-[#25304a] bg-[#131b2e] text-zinc-300 hover:text-white hover:bg-[#1b2742] shrink-0 cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sticky Controls Bar */}
        <div className="px-3 sm:px-4 py-2.5 border-b border-[#1a2338] bg-[#0c1220] space-y-2 shrink-0 min-w-0">
          {/* Search + Sort Row */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                data-testid="spectre-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={uiText(
                  locale,
                  '搜索怪物名称、捕获区域或技能（支持简/繁/英）…',
                  'Search monster name, capture area, or skill…',
                  '搜尋怪物名稱、捕獲區域或技能（支援簡/繁/英）…',
                )}
                className="pob-input w-full min-w-0 rounded-md pl-8 pr-7 py-1.5 text-xs"
              />
              {query && (
                <button
                  type="button"
                  data-testid="spectre-search-clear"
                  onClick={() => setQuery('')}
                  aria-label={uiText(locale, '清空搜索', 'Clear search', '清空搜尋')}
                  className="p-1 text-zinc-400 hover:text-zinc-100 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              data-testid="spectre-sort-select"
              value={sort}
              onChange={(e) => setSort(e.target.value as Poe2SpectreSortMode)}
              aria-label={uiText(locale, '排序方式', 'Sort by', '排序方式')}
              className="pob-input rounded-md px-2 py-1.5 text-xs shrink-0 max-w-full cursor-pointer"
            >
              <option value="recommended">
                {uiText(locale, '排序：默认推荐', 'Sort: Recommended', '排序：預設推薦')}
              </option>
              <option value="spirit-asc">
                {uiText(locale, '精魂：从低到高', 'Spirit: Low → High', '精魂：由低到高')}
              </option>
              <option value="spirit-desc">
                {uiText(locale, '精魂：从高到低', 'Spirit: High → Low', '精魂：由高到低')}
              </option>
              <option value="damage-desc">
                {uiText(locale, '伤害倍率：从高到低', 'Damage: High → Low', '傷害倍率：由高到低')}
              </option>
              <option value="life-desc">
                {uiText(locale, '生命倍率：从高到低', 'Life: High → Low', '生命倍率：由高到低')}
              </option>
            </select>
          </div>

          {/* Scope & Role Pills */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="spectre-scope-all"
              onClick={() => setScope('all')}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer transition ${
                scope === 'all'
                  ? 'bg-cyan-500/25 border-cyan-400/55 text-cyan-100'
                  : 'bg-[#121829] border-[#252f47] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(locale, '全部', 'All', '全部')} ({totalEligible})
            </button>
            <button
              type="button"
              data-testid="spectre-scope-recommended"
              onClick={() => setScope('recommended')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer transition ${
                scope === 'recommended'
                  ? 'bg-amber-500/25 border-amber-400/55 text-amber-100'
                  : 'bg-[#121829] border-[#252f47] text-zinc-400 hover:text-amber-200'
              }`}
            >
              <Star className="w-3 h-3" />
              {uiText(locale, '推荐', 'Recommended', '推薦')}
              {recommendedCount > 0 ? ` (${recommendedCount})` : ''}
            </button>

            <span className="h-3.5 w-px bg-[#25304a] mx-0.5 hidden sm:inline-block" />

            {roleOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`spectre-filter-${opt.id}`}
                onClick={() => setRole(opt.id)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer transition ${
                  role === opt.id
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100'
                    : 'bg-[#121829] border-[#252f47] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Monster Category Pills (Spectre mode only; Companions are strictly Beasts) */}
          {!isCompanion && (
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {CATEGORY_OPTIONS.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  data-testid={`spectre-category-${cat.toLowerCase()}`}
                  onClick={() => setCategory(cat)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium border cursor-pointer transition ${
                    category === cat
                      ? 'bg-indigo-500/25 border-indigo-400/55 text-indigo-100'
                      : 'bg-[#101626] border-[#222c42] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {cat === 'all'
                    ? uiText(locale, '全部分类', 'All Categories', '全部分類')
                    : localizePoe2MonsterCategory(cat, locale)}
                </button>
              ))}
            </div>
          )}

          {/* Async Catalog Loading Banner */}
          {loadingCatalog && !hasOfficialPoe2SpectresLoaded() && (
            <div
              data-testid="poe2-spectre-loading"
              className="flex items-center gap-2 rounded-md border border-cyan-500/30 bg-cyan-950/30 px-2.5 py-1.5 text-[11px] text-cyan-200"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span className="truncate">
                {uiText(
                  locale,
                  '正在加载完整 PoE 2 灵体与野兽图鉴…',
                  'Loading full PoE 2 Spectre & Beast catalog…',
                  '正在載入完整 PoE 2 幽魂與野獸圖鑑…',
                )}
              </span>
            </div>
          )}
        </div>

        {/* Monster List */}
        <div
          ref={listRef}
          data-testid="spectre-selector-panel"
          className="flex-1 overflow-y-auto overflow-x-hidden divide-y divide-[#171f32] min-w-0"
        >
          {visibleItems.length === 0 ? (
            <div className="px-4 py-10 text-center space-y-2.5">
              <div className="text-xs text-zinc-400">
                {isCompanion
                  ? uiText(
                      locale,
                      '未找到匹配的驯服野兽伙伴',
                      'No matching Tamed Beast Companion found.',
                      '未找到匹配的馴服野獸盟友',
                    )
                  : uiText(
                      locale,
                      '未找到匹配的灵体',
                      'No matching Spectre found.',
                      '未找到匹配的幽魂',
                    )}
              </div>
              {hasActiveFilters && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {scope === 'recommended' && (
                    <button
                      type="button"
                      onClick={() => setScope('all')}
                      className="px-2.5 py-1 rounded border border-cyan-500/40 bg-cyan-500/15 text-xs text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                    >
                      {uiText(
                        locale,
                        `在全部 ${totalEligible} 项中查找`,
                        `Search all ${totalEligible} entries`,
                        `在全部 ${totalEligible} 項中查找`,
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setScope('all');
                      setCategory('all');
                      setRole('all');
                    }}
                    className="px-2.5 py-1 rounded border border-[#2a3550] bg-[#131a2c] text-xs text-zinc-300 hover:text-white cursor-pointer"
                  >
                    {uiText(locale, '重置筛选', 'Reset filters', '重置篩選')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {visibleItems.map((entry) => {
                const isSelected =
                  Boolean(selectedMonsterId) &&
                  selectedMonsterId!.toLowerCase() === entry.id.toLowerCase();
                const primaryName = localizeText(entry.name, locale);
                const secondaryName =
                  locale === 'en'
                    ? entry.name.zh && entry.name.zh !== primaryName
                      ? entry.name.zh
                      : ''
                    : entry.name.en && entry.name.en !== primaryName
                      ? entry.name.en
                      : '';
                const isRec = isCompanion
                  ? Boolean(entry.recommendedBeast)
                  : Boolean(entry.recommendedSpectre);
                const spiritBadge = formatSpiritBadge(entry, selectorKind, locale);
                const resistChips = buildResistChips(entry, selectorKind, locale);
                const locations = localizePoe2SpawnLocations(entry, locale);
                const shownLocs = locations.slice(0, 3);
                const extraLocCount = Math.max(0, locations.length - shownLocs.length);
                const skillCount = entry.skills?.length ?? 0;

                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-testid="spectre-option"
                    data-monster-id={entry.id}
                    onClick={() => {
                      onSelect(entry.id);
                      onClose();
                    }}
                    className={`w-full text-left px-3 sm:px-4 py-2.5 transition cursor-pointer min-w-0 block ${
                      isSelected
                        ? 'bg-cyan-500/18 border-l-2 border-l-cyan-400'
                        : 'hover:bg-[#131b2e]'
                    }`}
                  >
                    {/* Top Row: Names + Badges + Spirit */}
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`text-xs sm:text-[13px] font-semibold truncate max-w-full ${
                              isSelected ? 'text-amber-100' : 'text-zinc-100'
                            }`}
                          >
                            {primaryName}
                          </span>
                          {secondaryName && (
                            <span className="text-[11px] text-zinc-400 truncate max-w-full">
                              {secondaryName}
                            </span>
                          )}
                          {isRec && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded border border-amber-400/45 bg-amber-500/15 text-[10px] font-semibold text-amber-200 shrink-0">
                              <Star className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                              {uiText(locale, '推荐', 'Recommended', '推薦')}
                            </span>
                          )}
                          {(entry.grantsPlayerBuff || entry.role === 'aura') && (
                            <span className="px-1.5 py-0 rounded border border-indigo-400/45 bg-indigo-500/15 text-[10px] font-semibold text-indigo-200 shrink-0">
                              {uiText(locale, '光环', 'Aura', '光環')}
                            </span>
                          )}
                        </div>
                      </div>

                      {spiritBadge && (
                        <span className="px-1.5 py-0.5 rounded border border-cyan-400/35 bg-cyan-500/15 text-[10px] font-mono text-cyan-200 shrink-0">
                          {spiritBadge}
                        </span>
                      )}
                    </div>

                    {/* Metadata Row */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[10px] text-zinc-400 min-w-0">
                      {entry.monsterCategory && (
                        <span className="px-1.5 py-0 rounded bg-[#161f33] border border-[#26324d] text-zinc-300 shrink-0">
                          {localizePoe2MonsterCategory(entry.monsterCategory, locale)}
                        </span>
                      )}
                      <span className="font-mono text-emerald-300/90 shrink-0">
                        {uiText(locale, '生命', 'HP', '生命')} {formatNumberTrimmed(entry.lifeMult, 2)}x
                      </span>
                      <span className="font-mono text-amber-300/90 shrink-0">
                        {uiText(locale, '伤害', 'DMG', '傷害')} {formatNumberTrimmed(entry.damageMult, 2)}x
                      </span>
                      <span className="font-mono text-zinc-300 shrink-0">
                        {formatNumberTrimmed(entry.attackTime, 2)}s
                      </span>
                      <span className="font-mono text-zinc-300 shrink-0">
                        {uiText(locale, '暴击', 'Crit', '暴擊')} {formatNumberTrimmed(entry.critChance, 1)}%
                      </span>

                      {resistChips.length > 0 && (
                        <span className="inline-flex flex-wrap items-center gap-1 min-w-0">
                          {resistChips.map((chip) => (
                            <span
                              key={chip.key}
                              className={`px-1 py-0 rounded border text-[9px] font-mono shrink-0 ${chip.className}`}
                            >
                              {chip.label}
                              {chip.value}%
                            </span>
                          ))}
                        </span>
                      )}

                      {skillCount > 0 && (
                        <span className="px-1.5 py-0 rounded border border-sky-500/30 bg-sky-500/10 text-sky-200 font-mono shrink-0">
                          {locale === 'en'
                            ? `${skillCount} ${skillCount === 1 ? 'skill' : 'skills'}`
                            : `${skillCount} ${uiText(locale, '技能', 'skills', '技能')}`}
                        </span>
                      )}
                    </div>

                    {/* Capture Locations or Summary Row */}
                    {shownLocs.length > 0 ? (
                      <div className="flex items-center gap-1 mt-1 text-[10px] text-zinc-400 min-w-0">
                        <MapPin className="w-3 h-3 text-zinc-500 shrink-0" />
                        <span className="truncate">
                          {shownLocs.join(' · ')}
                          {extraLocCount > 0 ? ` +${extraLocCount}` : ''}
                        </span>
                      </div>
                    ) : (
                      <div className="mt-1 text-[10px] text-zinc-400 truncate">
                        {localizeText(entry.summary, locale)}
                      </div>
                    )}
                  </button>
                );
              })}

              {remainingCount > 0 && (
                <div className="p-3 text-center bg-[#0c1220]">
                  <button
                    type="button"
                    data-testid="spectre-load-more-btn"
                    onClick={() => setVisibleCount((c) => c + VISIBLE_LIMIT)}
                    className="px-3.5 py-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-medium text-cyan-100 cursor-pointer transition"
                  >
                    {uiText(
                      locale,
                      `显示更多（还有 ${remainingCount} 项）`,
                      `Show more (${remainingCount} remaining)`,
                      `顯示更多（還有 ${remainingCount} 項）`,
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
