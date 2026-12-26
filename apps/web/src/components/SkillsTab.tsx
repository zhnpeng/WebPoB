import { getWeaponSetRomanLabel, hasThirdWeaponSetState, isPoe2SquireGem } from '@webpob/core';
import { getEquipmentSlotGroupLabel } from '../utils/itemSlotGroups';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isPublicGem, resolveGemPresetTarget, type SkillGroupGemPreset } from '../utils/gemEngravingModel';
import { resolveSkillGemQualityBadge } from '../utils/skillGemQuality';
import {
  ArrowLeftRight,
  ArrowUpDown,
  BookOpen,
  ChevronDown,
  Copy,
  Gauge,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  Build,
  EquipmentSlotId,
  GemDefinition,
  GemInstance,
  Locale,
  SkillGroup,
  WeaponSetId,
} from '@webpob/core';
import {
  getGemById,
  getGemsForGame,
  getRuleset,
  getTreeForGame,
  hasOfficialPoe2SpectresLoaded,
  loadOfficialPoe2Spectres,
  type SpectreCompanionRole,
} from '@webpob/data';
import { discoverGrantedSkills, enumerateGroupActiveSkills, resolveSkillGroupPseudoLinks, type RankedSupportRecommendation } from '@webpob/calc';
import { getSlotLabel, localizeStatLine, localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { formatSkillGroupLabel, formatSkillSetTitle } from '../utils/buildDisplayLabels';
import { resolveLocalizedItemDisplay } from '../utils/itemDisplayName';
import {
  getGemClassFilterOptions,
  resolveGemArchetypeBadge,
  searchGemsCatalog,
  type GemCategoryFilter,
  type GemClassFilterId,
  type GemSearchResult,
} from '../utils/gemSearch';
import {
  applyGemSkillPart,
  buildSpiritSkillRows,
  getGemDefaultMaxStages,
  localizeSkillPartLabel,
  resolveEffectiveSkillPart,
  showGemSkillPart,
  showGemStageCount,
  spiritSkillStatus,
} from '../utils/combatControls';
import {
  applySpectreOrCompanionSelection,
  applySpectreOrCompanionSkillSelection,
  applySupportGemAddOrReplace,
  getLocalizedGemStatLines,
  importedSpectreName,
  getSpectreSelectorKind,
  localizeGemTag,
  mergeAndSortGemsByDps,
  resolveSelectedSpectreOrCompanion,
  searchSpectreCompanionCatalog,
  type SpectreSelectorKind,
} from '../utils/skillsDpsAndSpectre';
import {
  localizePoe2SpectreSkillName,
  resolveDisplayedPoe2SpectreSkillIndex,
} from '../utils/poe2/poe2SpectrePicker';
import { getPoe2WeaponSetTokens } from '../utils/poe2/weaponSetPalette';
import { Poe2GemTooltipPortal, type Poe2GemTooltipPortalProps } from './poe2/Poe2GemTooltip';
import { poe2SocketName, renderPoe2SkillGroupCard, renderPoe2SkillsCapacityBar } from './poe2/Poe2SkillsPanel';
import {
  computePoe2SupportGemCapacity, partitionPoe2SkillGroupGems, readPoe2SkillsViewMode, writePoe2SkillsViewMode,
} from '../utils/poe2/poe2SkillsUiModel';
import {
  analyzeSkillGroupSupportStatus,
  formatSupportStatusBadge,
  formatSupportStatusTooltip,
  type SkillGroupSupportAnalysis,
} from '../utils/skillSupportCompatibility';
import { Poe1SpectreBuffsPanel } from './Poe1SpectreBuffsPanel';
import { Poe2SpectrePickerModal } from './poe2/Poe2SpectrePickerModal';
import { GemIcon } from './GemIcon';
import { GemEngravingPanel } from './GemEngravingPanel';
import {
  GEM_ENGRAVING_NEW_GROUP_ID,
  GEM_ENGRAVING_TEST_IDS,
  type GemEngravingEquipPayload,
  type GemEngravingInspectTarget,
} from '../utils/gemEngravingContract';
import { Poe1AnimateGuardianPanel } from './Poe1AnimateGuardianPanel';
import { calculateBatchInWorker, rankSupportGemsInWorker } from '../workers/calcWorkerClient';

const GEM_COLOR_BADGE: Record<string, string> = {
  red: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  green: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  blue: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  white: 'bg-zinc-200/20 text-zinc-100 border-zinc-400/40',
};

const CLASS_COLOR_DOT = {
  red: 'bg-rose-400',
  green: 'bg-emerald-400',
  blue: 'bg-sky-400',
  white: 'bg-zinc-300',
};

const FULL_DPS_SHARE_COLORS = [
  '#d8b278',
  '#34d399',
  '#38bdf8',
  '#f472b6',
  '#a78bfa',
  '#fb923c',
  '#22d3ee',
  '#facc15',
] as const;

type GemPreset = '20/20' | '21/20' | '21/23' | 'q0';

function formatDps(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function formatSignedDps(value: number): string {
  const rounded = Math.round(value);
  return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')}`;
}

function gemRoleBadgeText(gem: GemDefinition, locale: Locale): string {
  if (gem.category === 'active') {
    return gem.isAuraOrBuff
      ? uiText(locale, '光环', 'BUFF', '光環')
      : uiText(locale, '主动', 'ACT', '主動');
  }
  return uiText(locale, '辅助', 'SUP', '輔助');
}

const GEM_TAG_NOISE = new Set([
  'strength',
  'dexterity',
  'intelligence',
  'grants_active_skill',
  'support',
]);

const GEM_TAG_PRIMARY = new Set([
  'spell', 'attack', 'minion', 'companion', 'totem', 'curse', 'mark', 'aura',
  'herald', 'warcry', 'buff', 'guard', 'channelling', 'channeling', 'trap',
  'mine', 'brand', 'banner', 'trigger', 'meta', 'shapeshift', 'shapeshifting', 'metamorphosis',
]);
const GEM_TAG_DAMAGE_AND_DELIVERY = new Set([
  'chaos', 'fire', 'cold', 'lightning', 'physical', 'elemental', 'projectile',
  'area', 'aoe', 'melee', 'bow', 'crossbow', 'strike', 'slam', 'nova', 'chaining',
  'duration', 'dot', 'hazard', 'movement', 'travel', 'blink', 'link', 'stance', 'vaalskill',
]);
const GEM_TAG_METADATA = new Set([
  'repeatable', 'sustained', 'payoff', 'persistent', 'orb', 'command', 'multistrike',
]);

export function displayGemTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const tier = (tag: string) => {
    const key = tag.toLowerCase();
    if (GEM_TAG_PRIMARY.has(key)) return 0;
    if (GEM_TAG_DAMAGE_AND_DELIVERY.has(key)) return 1;
    return GEM_TAG_METADATA.has(key) ? 3 : 2;
  };
  return tags.filter((tag) => {
    const key = tag.toLowerCase();
    if (GEM_TAG_NOISE.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => tier(a) - tier(b)).slice(0, 5);
}

export function gemRequiresFullManaCondition(def: GemDefinition, level?: number): boolean {
  const modGroups = [
    def.compiledMods,
    level != null ? def.levelScaling?.[level]?.compiledMods : undefined,
    ...(def.parts ?? []).flatMap((part) => [
      part.compiledMods,
      level != null ? part.levels?.[level]?.compiledMods : undefined,
    ]),
  ];
  return modGroups.some((mods) => mods?.some((mod) => mod.tags?.some(
    (tag) => tag.type === 'Condition' && tag.var === 'FullMana' && !tag.neg,
  )));
}

function CostDeltaPills({
  manaDelta,
  spiritDelta,
  locale,
}: {
  manaDelta: number;
  spiritDelta: number;
  locale: Locale;
}) {
  if (manaDelta === 0 && spiritDelta === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-[10px] font-mono">
      {manaDelta !== 0 && (
        <span
          className={`px-1 py-0 rounded border ${
            manaDelta > 0
              ? 'text-sky-300 border-sky-500/35 bg-sky-500/10'
              : 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10'
          }`}
        >
          {manaDelta > 0 ? `+${manaDelta}` : manaDelta} {uiText(locale, '魔力', 'Mana', '魔力')}
        </span>
      )}
      {spiritDelta !== 0 && (
        <span
          className={`px-1 py-0 rounded border ${
            spiritDelta > 0
              ? 'text-amber-300 border-amber-500/35 bg-amber-500/10'
              : 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10'
          }`}
        >
          {spiritDelta > 0 ? `+${spiritDelta}` : spiritDelta}{' '}
          {uiText(locale, '精魂', 'Spirit', '精魂')}
        </span>
      )}
    </span>
  );
}

interface SpectreCompanionSelectorProps {
  build: Build;
  groupId: string;
  gemInst: GemInstance;
  selectorKind: SpectreSelectorKind;
  locale: Locale;
  onSelectMonster: (monsterId: string | null) => void;
  onSelectMinionSkill?: (skillIndex: number) => void;
}

function SpectreCompanionSelector({
  build,
  gemInst,
  selectorKind,
  locale,
  onSelectMonster,
  onSelectMinionSkill,
}: SpectreCompanionSelectorProps) {
  const isPoe2 = selectorKind === 'poe2-spectre' || selectorKind === 'poe2-companion';
  const treeRevision = useWebPobStore((s) => s.treeRevision);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | SpectreCompanionRole>('all');
  const [poe2SpectreRevision, setPoe2SpectreRevision] = useState(0);

  useEffect(() => {
    if (!isPoe2 || hasOfficialPoe2SpectresLoaded()) return;
    let cancelled = false;
    void loadOfficialPoe2Spectres('/data').then((count) => {
      if (!cancelled && count > 0) {
        setPoe2SpectreRevision((n) => n + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isPoe2]);

  const resolved = useMemo(() => {
    void treeRevision;
    void poe2SpectreRevision;
    return resolveSelectedSpectreOrCompanion(build, gemInst);
  }, [build, gemInst, treeRevision, poe2SpectreRevision]);

  const items = useMemo(
    () => (isPoe2 ? [] : searchSpectreCompanionCatalog(build.game, query, roleFilter, locale)),
    [isPoe2, build.game, query, roleFilter, locale],
  );

  const selectorTitle =
    selectorKind === 'poe1-spectre'
      ? uiText(locale, '灵体选择', 'Spectre', '幽魂選擇')
      : selectorKind === 'poe2-spectre'
        ? uiText(locale, '绑定灵体', 'Bound Spectre', '綁定幽魂')
        : uiText(locale, '野兽伙伴', 'Beast Companion', '野獸盟友');

  const selectedLabel = resolved.entry
    ? localizeText(resolved.entry.name, locale)
    : resolved.rawId
      ? selectorKind === 'poe2-companion'
        ? uiText(locale, '已导入的伙伴', 'Imported Companion', '已匯入的盟友')
        : localizeText(importedSpectreName, locale)
      : uiText(locale, '点击选择灵体 / 伙伴…', 'Select Spectre / Companion…', '點擊選擇幽魂 / 盟友…');

  const spiritBadgeFor = (entry: NonNullable<typeof resolved.entry>) => {
    if (selectorKind === 'poe2-spectre' && entry.poe2SpectreSpirit) {
      return `${entry.poe2SpectreSpirit} ${uiText(locale, '精魂', 'Spirit', '精魂')}`;
    }
    if (selectorKind === 'poe2-companion' && entry.poe2CompanionSpiritPct) {
      return `${entry.poe2CompanionSpiritPct}% ${uiText(locale, '精魂', 'Spirit', '精魂')}`;
    }
    return entry.role === 'aura'
      ? uiText(locale, '光环辅助', 'Aura / Buff', '光環輔助')
      : uiText(locale, '主力输出', 'Damage', '主力輸出');
  };

  const minionSkills = isPoe2 ? resolved.entry?.skills : undefined;
  const effectiveSkillIndex = resolveDisplayedPoe2SpectreSkillIndex(
    minionSkills,
    gemInst.skillMinionSkill,
  );

  return (
    <div
      data-testid="spectre-companion-selector"
      className="w-full min-w-0 mt-1.5 pt-1.5 border-t border-[#1d2334] space-y-1.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
        <button
          type="button"
          data-testid="spectre-selector-trigger"
          aria-expanded={open}
          onClick={() => {
            if (isPoe2 && !hasOfficialPoe2SpectresLoaded()) {
              void loadOfficialPoe2Spectres('/data').then((count) => {
                if (count > 0) setPoe2SpectreRevision((n) => n + 1);
              });
            }
            setOpen((v) => !v);
          }}
          className="flex flex-wrap w-full sm:w-auto sm:flex-1 sm:min-w-[min(100%,17rem)] min-w-0 items-center justify-between gap-x-2 gap-y-1 rounded border border-cyan-500/35 bg-[#101625] hover:bg-[#162036] px-2.5 py-1 text-left text-xs cursor-pointer transition"
        >
          <div className="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden">
            <span className="text-[10px] font-semibold text-cyan-300 shrink-0">
              {selectorTitle}:
            </span>
            <span
              data-testid="spectre-selected-label"
              className={`flex-1 min-w-0 truncate font-semibold ${
                resolved.entry || resolved.rawId ? 'text-amber-100' : 'text-zinc-400'
              }`}
            >
              {selectedLabel}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            {resolved.entry && (
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/30 text-[10px] font-mono text-cyan-200 shrink-0">
                {spiritBadgeFor(resolved.entry)}
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 text-cyan-300 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </div>
        </button>

        {minionSkills && minionSkills.length > 1 && onSelectMinionSkill && (
          <select
            data-testid="spectre-skill-select"
            aria-label={uiText(locale, '怪物技能', 'Minion Skill', '怪物技能')}
            value={effectiveSkillIndex}
            onChange={(e) => {
              const nextIdx = Number(e.target.value);
              if (Number.isFinite(nextIdx) && nextIdx >= 1) {
                onSelectMinionSkill(nextIdx);
              }
            }}
            className="pob-input rounded px-2 py-1 text-[11px] flex-1 sm:flex-initial max-w-full sm:max-w-[14rem] min-w-0 truncate cursor-pointer"
          >
            {minionSkills.map((sk, idx) => {
              const kindTag = sk.isAura
                ? uiText(locale, '光环', 'Aura', '光環')
                : sk.isSpell && !sk.isAttack
                  ? uiText(locale, '法术', 'Spell', '法術')
                  : uiText(locale, '攻击', 'Attack', '攻擊');
              return (
                <option key={`${sk.id}-${idx}`} value={idx + 1}>
                  {`${localizePoe2SpectreSkillName(sk, locale)} (${kindTag})`}
                </option>
              );
            })}
          </select>
        )}

        {(resolved.entry || resolved.rawId) && (
          <button
            type="button"
            data-testid="spectre-clear-btn"
            onClick={() => {
              onSelectMonster(null);
              setOpen(false);
            }}
            title={uiText(locale, '清除已选灵体 / 伙伴', 'Clear selected Spectre / Companion', '清除已選幽魂 / 盟友')}
            className="px-2 py-1 rounded border border-[#2a3248] bg-[#121725] hover:bg-[#1a2236] text-[11px] text-zinc-400 hover:text-rose-300 shrink-0 cursor-pointer"
          >
            {uiText(locale, '清除', 'Clear', '清除')}
          </button>
        )}
      </div>

      {resolved.entry && !open && (
        <div className="text-[10px] text-cyan-200/80 px-1 truncate">
          {localizeText(resolved.entry.summary, locale)}
        </div>
      )}

      {!isPoe2 && open && (
        <div
          data-testid="spectre-selector-panel"
          className="rounded-lg border border-cyan-500/35 bg-[#090d16] p-2 space-y-2 min-w-0"
        >
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div className="relative flex-1 min-w-[9rem]">
              <Search className="w-3 h-3 text-zinc-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                data-testid="spectre-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={uiText(
                  locale,
                  '搜索灵体 / 伙伴名称或光环…',
                  'Search monster or aura…',
                  '搜尋幽魂 / 盟友名稱或光環…',
                )}
                className="pob-input w-full min-w-0 rounded pl-7 pr-6 py-1 text-xs"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={uiText(locale, '清空搜索', 'Clear search', '清空搜尋')}
                  className="p-0.5 text-zinc-400 hover:text-zinc-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all' as const, label: uiText(locale, '全部', 'All', '全部') },
                  { id: 'damage' as const, label: uiText(locale, '输出', 'Damage', '輸出') },
                  { id: 'aura' as const, label: uiText(locale, '光环辅助', 'Aura & Buff', '光環輔助') },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`spectre-filter-${tab.id}`}
                  onClick={() => setRoleFilter(tab.id)}
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer transition ${
                    roleFilter === tab.id
                      ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-100'
                      : 'bg-[#121725] border-[#252e44] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-[#161d2e] rounded border border-[#1a2236]">
            {items.length === 0 ? (
              <div className="px-3 py-3 text-center text-xs text-zinc-400">
                {uiText(locale, '未找到匹配的灵体 / 野兽伙伴', 'No matching Spectre / Companion found.', '未找到匹配的幽魂 / 野獸盟友')}
              </div>
            ) : (
              items.map((entry) => {
                const isSelected = resolved.entry?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    data-testid="spectre-option"
                    data-monster-id={entry.id}
                    onClick={() => {
                      onSelectMonster(entry.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs cursor-pointer transition min-w-0 ${
                      isSelected
                        ? 'bg-cyan-500/20 text-amber-100'
                        : 'hover:bg-[#131a2b] text-zinc-200'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold truncate">
                        {localizeText(entry.name, locale)}
                      </div>
                      <div className="text-[10px] text-zinc-400 truncate">
                        {localizeText(entry.summary, locale)}
                      </div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-mono shrink-0 ${
                        entry.role === 'aura'
                          ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                          : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                      }`}
                    >
                      {spiritBadgeFor(entry)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {isPoe2 &&
        open &&
        typeof document !== 'undefined' &&
        createPortal(
          <Poe2SpectrePickerModal
            open={open}
            selectorKind={selectorKind}
            selectedMonsterId={resolved.entry?.id ?? resolved.rawId}
            locale={locale}
            catalogRevision={treeRevision + poe2SpectreRevision}
            onSelect={(monsterId) => {
              onSelectMonster(monsterId);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </div>
  );
}

const EMPTY_GEM_SEARCH: GemSearchResult = {
  items: [], totalMatched: 0, totalActive: 0, totalSupport: 0, classCounts: {}, totalAcrossClasses: 0,
};
const EMPTY_COMPAT_VIEW = { items: [], totalVisibleMatched: 0, hiddenIncompatibleCount: 0 };

// Skill groups share the same catalog. Filter it once, when the first picker opens.
const publicGemCatalogs = new WeakMap<GemDefinition[], { length: number; last: GemDefinition | undefined; gems: GemDefinition[] }>();
function getPublicGems(catalog: GemDefinition[]): GemDefinition[] {
  const last = catalog[catalog.length - 1];
  const cached = publicGemCatalogs.get(catalog);
  if (cached && cached.length === catalog.length && cached.last === last) {
    return cached.gems;
  }
  const gems = catalog.filter(isPublicGem);
  publicGemCatalogs.set(catalog, { length: catalog.length, last, gems });
  return gems;
}

interface GemSearchPickerProps {
  build: Build;
  groupId: string;
  gemsCatalog: GemDefinition[];
  locale: Locale;
  globalQuery: string;
  hasActiveGem: boolean;
  socketedSupports: Array<{ instance: GemInstance; def: GemDefinition }>;
  supportAnalysis?: SkillGroupSupportAnalysis;
  addRequest?: { category: 'active' | 'support'; nonce: number } | null;
  onConsumeAddRequest?: (nonce: number) => void;
  onAddOrReplaceGem: (gem: GemDefinition, replaceInstanceId?: string) => void;
}

export function GemSearchPicker({
  build,
  groupId,
  gemsCatalog,
  locale,
  globalQuery,
  hasActiveGem,
  socketedSupports,
  supportAnalysis,
  addRequest,
  onConsumeAddRequest,
  onAddOrReplaceGem,
}: GemSearchPickerProps) {
  const [open, setOpen] = useState(false);
  const treeRevision = useWebPobStore(s => s.treeRevision);
  const [localQuery, setLocalQuery] = useState('');
  const [category, setCategory] = useState<GemCategoryFilter>(hasActiveGem ? 'support' : 'active');
  const prevHasActiveGem = useRef(hasActiveGem);
  useEffect(() => {
    if (prevHasActiveGem.current !== hasActiveGem) {
      setCategory(hasActiveGem ? 'support' : 'active');
      prevHasActiveGem.current = hasActiveGem;
    }
  }, [hasActiveGem]);
  const [classFilter, setClassFilter] = useState<GemClassFilterId>('all');
  const [onlyCompatible, setOnlyCompatible] = useState(true);
  const [sortByDps, setSortByDps] = useState(false);
  const [replaceInstanceId, setReplaceInstanceId] = useState('');
  const [rankedForPicker, setRankedForPicker] = useState<RankedSupportRecommendation[]>([]);
  const [rankingLoading, setRankingLoading] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const classFilterGame = useRef(build.game);
  const handledAddNonce = useRef<number | null>(null);

  useEffect(() => {
    if (!addRequest || handledAddNonce.current === addRequest.nonce) return;
    handledAddNonce.current = addRequest.nonce;
    setReplaceInstanceId('');
    setCategory(addRequest.category);
    setOpen(true);
    inputRef.current?.focus();
    onConsumeAddRequest?.(addRequest.nonce);
  }, [addRequest?.nonce, addRequest?.category]);

  const effectiveQuery = localQuery.trim() ? localQuery : globalQuery;
  const classOptions = useMemo(() => getGemClassFilterOptions(build.game, locale), [build.game, locale, treeRevision]);
  const effectiveClassFilter = classFilterGame.current === build.game && classOptions.some((option) => option.id === classFilter) ? classFilter : 'all';

  useEffect(() => {
    classFilterGame.current = build.game;
    setClassFilter('all');
  }, [build.game]);

  // Keep replaceInstanceId valid if the socketed support was removed
  const validReplaceId = socketedSupports.some((s) => s.instance.instanceId === replaceInstanceId)
    ? replaceInstanceId
    : '';

  const fallbackAnalysis = useMemo(() => {
    if (!open) return null;
    if (supportAnalysis) return supportAnalysis;
    const targetGroup = build.skills.find((g) => g.id === groupId);
    return analyzeSkillGroupSupportStatus(build, targetGroup, gemsCatalog, locale);
  }, [open, supportAnalysis, build, groupId, gemsCatalog, locale]);
  const canFilterCompatible = !!fallbackAnalysis?.hasActiveSkills && category !== 'active';
  const effectiveOnlyCompatible = canFilterCompatible && onlyCompatible;

  useEffect(() => {
    if (!open || !sortByDps || !hasActiveGem) {
      setRankingLoading(false);
      return;
    }
    let cancelled = false;
    setRankingLoading(true);
    void rankSupportGemsInWorker(build, groupId, 160, locale, {
      replaceInstanceId: validReplaceId || undefined,
      includeNonPositive: true,
    })
      .then((items) => {
        if (!cancelled) {
          setRankedForPicker(items);
          setRankingLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRankedForPicker([]);
          setRankingLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, sortByDps, hasActiveGem, build, groupId, locale, validReplaceId]);

  const result = useMemo(
    () => {
      if (!open) return EMPTY_GEM_SEARCH;
      return searchGemsCatalog(getPublicGems(gemsCatalog), effectiveQuery, {
        category,
        classFilter: effectiveClassFilter,
        game: build.game,
        locale,
        limit: sortByDps || (hasActiveGem && category !== 'active') ? 1000 : 80,
        preferActive: !hasActiveGem && !sortByDps,
      });
    },
    [open, gemsCatalog, treeRevision, effectiveQuery, category, effectiveClassFilter, build.game, locale, hasActiveGem, sortByDps],
  );

  const compatView = useMemo(() => {
    if (!open || !fallbackAnalysis) return EMPTY_COMPAT_VIEW;
    const merged = mergeAndSortGemsByDps(result.items, rankedForPicker, sortByDps)
      .filter((item) => isPublicGem(item.gem))
      .map((item) => ({
        ...item,
        compatStatus:
          item.gem.category === 'support' && fallbackAnalysis.hasActiveSkills
            ? fallbackAnalysis.evaluateCandidate(item.gem, validReplaceId || undefined)
            : null,
      }));
    let hidden = 0;
    const filtered = effectiveOnlyCompatible
      ? merged.filter((item) => {
          if (item.compatStatus && !item.compatStatus.typeCompatible) {
            hidden++;
            return false;
          }
          return true;
        })
      : merged;
    if (!sortByDps && fallbackAnalysis.hasActiveSkills) {
      const rankOf = (status: (typeof filtered)[number]['compatStatus']): number => {
        if (!status || status.ok) return 0;
        return status.typeCompatible ? 1 : 2;
      };
      filtered.sort((a, b) => rankOf(a.compatStatus) - rankOf(b.compatStatus));
    }
    return {
      items: filtered,
      totalVisibleMatched: effectiveOnlyCompatible ? filtered.length : result.totalMatched,
      hiddenIncompatibleCount: hidden,
    };
  }, [open, result.items, result.totalMatched, rankedForPicker, sortByDps, treeRevision, locale, fallbackAnalysis, validReplaceId, effectiveOnlyCompatible]);

  const displayItems = useMemo(
    () => compatView.items.slice(0, 80),
    [compatView, treeRevision, locale],
  );
  const { totalVisibleMatched, hiddenIncompatibleCount } = compatView;

  useEffect(() => {
    setHighlightIdx(0);
  }, [effectiveQuery, category, effectiveClassFilter, open, sortByDps, validReplaceId, effectiveOnlyCompatible]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const handlePick = (gem: GemDefinition) => {
    const replaceTarget =
      gem.category === 'support' && sortByDps && validReplaceId ? validReplaceId : undefined;
    onAddOrReplaceGem(gem, replaceTarget);
    setLocalQuery('');
    if (gem.category === 'active' && category === 'active') {
      setCategory('support');
    }
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative flex-1 min-w-0">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          data-testid="gem-picker-input"
          aria-expanded={open}
          aria-autocomplete="list"
          value={localQuery}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setLocalQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              inputRef.current?.blur();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                setHighlightIdx(0);
              } else {
                setHighlightIdx((i) => Math.min(Math.max(0, displayItems.length - 1), i + 1));
              }
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHighlightIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter' && open && displayItems.length > 0) {
              e.preventDefault();
              const picked = displayItems[highlightIdx] ?? displayItems[0];
              if (picked) handlePick(picked.gem);
            }
          }}
          placeholder={hasActiveGem ? uiText(
            locale,
            '+ 搜索并添加辅助宝石（名称 / 流派 / 标签）...',
            '+ Search & add support gems (name / class / tag)...',
            '+ 搜尋並新增輔助寶石（名稱 / 流派 / 標籤）...',
          ) : uiText(
            locale,
            '+ 选择主动技能（名称 / 职业 / 标签）...',
            '+ Select active skill gem (name / class / tag)...',
            '+ 選擇主動技能（名稱 / 職業 / 標籤）...',
          )}
          className="pob-input w-full min-w-0 rounded pl-8 pr-12 py-1.5 text-xs"
        />
        <div className="absolute right-1.5 flex items-center gap-0.5">
          {localQuery && (
            <button
              type="button"
              onClick={() => {
                setLocalQuery('');
                inputRef.current?.focus();
              }}
              aria-label={uiText(locale, '清空搜索', 'Clear search', '清空搜尋')}
              className="p-0.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            data-testid="gem-picker-toggle-btn"
            onClick={() => {
              setOpen((v) => !v);
              if (!open) inputRef.current?.focus();
            }}
            aria-label={uiText(locale, '展开技能列表', 'Toggle gem list', '展開技能列表')}
            className="p-0.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div
          data-testid="gem-picker-dropdown"
          className="absolute left-0 right-0 top-full mt-1 z-30 rounded-lg border border-[#2c3550] bg-[#0b0e17] shadow-2xl overflow-hidden"
        >
          {/* Category Filter + Sort by DPS Header */}
          <div className="px-2 py-1.5 border-b border-[#1f2638] bg-[#101423] space-y-1.5">
            <div data-testid="gem-picker-class-bar" className="flex flex-wrap items-center gap-1 min-w-0 max-w-full">
              {classOptions.map((opt) => {
                const isCurrentClass = opt.id !== 'all' && opt.id === build.classId;
                const currentClassTitle = uiText(locale, '当前构筑职业', 'Current build class', '目前流派職業');
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`gem-picker-class-${opt.id}`}
                    data-current-class={isCurrentClass ? 'true' : undefined}
                    aria-pressed={effectiveClassFilter === opt.id}
                    title={isCurrentClass ? `${opt.label} · ${currentClassTitle}` : opt.label}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setClassFilter(effectiveClassFilter === opt.id && opt.id !== 'all' ? 'all' : opt.id)}
                    className={`inline-flex items-center gap-1 min-w-0 max-w-full px-2 py-0.5 rounded-full border text-[11px] transition cursor-pointer ${
                      effectiveClassFilter === opt.id
                        ? 'bg-sky-500/20 text-sky-100 border-sky-400/50'
                        : isCurrentClass
                          ? 'text-zinc-300 border-amber-500/35 hover:bg-[#192033]'
                          : 'text-zinc-400 border-[#28324e] hover:text-zinc-200 hover:bg-[#192033]'
                    }`}
                  >
                    {opt.id !== 'all' && opt.colors.map((color) => (
                      <span key={color} aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${CLASS_COLOR_DOT[color]}`} />
                    ))}
                    {isCurrentClass && <span title={currentClassTitle} aria-label={currentClassTitle} className="text-amber-300/80 shrink-0">★</span>}
                    <span className="truncate min-w-0">{opt.label}</span>
                    <span className="text-[10px] font-mono opacity-75 shrink-0">{result.classCounts[opt.id] ?? 0}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    {
                      id: 'all' as GemCategoryFilter,
                      label: uiText(locale, '全部', 'All', '全部'),
                      count: result.totalActive + result.totalSupport,
                    },
                    {
                      id: 'active' as GemCategoryFilter,
                      label: uiText(locale, '主动', 'Active', '主動'),
                      count: result.totalActive,
                    },
                    {
                      id: 'support' as GemCategoryFilter,
                      label: uiText(locale, '辅助', 'Support', '輔助'),
                      count: result.totalSupport,
                    },
                  ]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`gem-picker-category-${tab.id}`}
                    aria-pressed={category === tab.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setCategory(tab.id)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition cursor-pointer ${
                      category === tab.id
                        ? 'bg-amber-500/25 text-amber-200 border border-amber-500/50'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#192033] border border-transparent'
                    }`}
                  >
                    {tab.label}
                    <span className="ml-1 text-[10px] font-mono opacity-75">{tab.count}</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {canFilterCompatible && (
                  <button
                    type="button"
                    data-testid="gem-picker-compat-toggle"
                    aria-pressed={onlyCompatible}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setOnlyCompatible((v) => !v)}
                    title={uiText(
                      locale,
                      '仅显示可辅助当前技能组主动技能的辅助宝石',
                      'Show only support gems compatible with active skill(s) in this group',
                      '僅顯示可輔助目前技能組主動技能的輔助寶石',
                    )}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border transition cursor-pointer ${
                      onlyCompatible
                        ? 'bg-sky-500/20 border-sky-400/55 text-sky-200'
                        : 'bg-[#161c2b] hover:bg-[#1e263a] border-[#28324e] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <span>{uiText(locale, '仅兼容', 'Compatible', '僅相容')}</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="gem-picker-sort-dps-toggle"
                  aria-pressed={sortByDps}
                  disabled={!hasActiveGem}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const next = !sortByDps;
                    setSortByDps(next);
                    if (next && category === 'active') {
                      setCategory('support');
                    }
                  }}
                  title={
                    hasActiveGem
                      ? uiText(
                          locale,
                          '在后台线程按实时模拟 DPS 增益排序兼容辅助宝石',
                          'Sort compatible support gems by live simulated DPS delta in Web Worker',
                          '在背景執行緒按即時模擬 DPS 增益排序相容輔助寶石',
                        )
                      : uiText(
                          locale,
                          '请先为此技能组添加主动技能',
                          'Add an active skill gem to this group first',
                          '請先為此技能組新增主動技能',
                        )
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    sortByDps
                      ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                      : 'bg-[#161c2b] hover:bg-[#1e263a] border-emerald-500/30 text-emerald-300'
                  }`}
                >
                  {rankingLoading ? (
                    <Loader2
                      data-testid="gem-picker-dps-loading"
                      className="w-3 h-3 animate-spin text-emerald-300"
                    />
                  ) : (
                    <ArrowUpDown className="w-3 h-3" />
                  )}
                  <span>{uiText(locale, '按 DPS 排序', 'Sort by DPS', '按 DPS 排序')}</span>
                </button>
              </div>
            </div>

            {sortByDps && hasActiveGem && socketedSupports.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="text-[10px] text-zinc-400 shrink-0">
                  {uiText(locale, '模拟操作:', 'Action:', '模擬操作:')}
                </span>
                <select
                  data-testid="gem-picker-target-select"
                  value={validReplaceId}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) => setReplaceInstanceId(e.target.value)}
                  className="pob-input flex-1 min-w-0 rounded px-1.5 py-0.5 text-[11px]"
                >
                  <option value="">
                    {uiText(locale, '+ 新增辅助槽位', '+ Add New Support', '+ 新增輔助欄位')}
                  </option>
                  {socketedSupports.map(({ instance, def }) => (
                    <option key={instance.instanceId} value={instance.instanceId}>
                      {uiText(locale, '⇄ 替换: ', '⇄ Replace: ', '⇄ 替換: ')}
                      {localizeText(def.name, locale)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {globalQuery.trim() && !localQuery.trim() && (
              <div className="text-[10px] text-amber-300/80 truncate">
                {uiText(
                  locale,
                  `顶部过滤: ${globalQuery.trim()}`,
                  `Filter: ${globalQuery.trim()}`,
                  `頂部過濾: ${globalQuery.trim()}`,
                )}
              </div>
            )}
          </div>

          {/* Results List */}
          <div className="max-h-64 overflow-y-auto divide-y divide-[#171c2b]">
            {displayItems.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-zinc-400 space-y-1.5">
                <div>
                  {uiText(
                    locale,
                    '未找到匹配的技能宝石，可尝试技能名称、职业流派或标签关键词',
                    'No matching gems found. Try skill name, class/archetype, or tag keywords.',
                    '未找到匹配的技能寶石，可嘗試技能名稱、職業流派或標籤關鍵字',
                  )}
                </div>
                {hiddenIncompatibleCount > 0 && (
                  <button
                    type="button"
                    data-testid="gem-picker-show-incompatible-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setOnlyCompatible(false)}
                    className="block max-w-full mx-auto text-rose-300 hover:underline text-[11px] cursor-pointer"
                  >
                    {uiText(
                      locale,
                      `显示全部（含 ${hiddenIncompatibleCount} 颗不兼容辅助）`,
                      `Show all (including ${hiddenIncompatibleCount} incompatible)`,
                      `顯示全部（含 ${hiddenIncompatibleCount} 顆不相容輔助）`,
                    )}
                  </button>
                )}
                {effectiveClassFilter !== 'all' && result.totalAcrossClasses > 0 && (
                  <button
                    type="button"
                    data-testid="gem-picker-reset-class-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setClassFilter('all')}
                    className="block max-w-full mx-auto text-sky-300 hover:underline text-[11px] cursor-pointer"
                  >
                    {uiText(
                      locale,
                      `在「全部流派」中查看 ${result.totalAcrossClasses} 个结果`,
                      `Show ${result.totalAcrossClasses} matches in All Classes`,
                      `在「全部流派」中查看 ${result.totalAcrossClasses} 個結果`,
                    )}
                  </button>
                )}
                {category !== 'all' && result.totalActive + result.totalSupport > 0 && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setCategory('all')}
                    className="text-amber-300 hover:underline text-[11px] cursor-pointer"
                  >
                    {uiText(
                      locale,
                      `在「全部」中查看 ${result.totalActive + result.totalSupport} 个结果`,
                      `Show ${result.totalActive + result.totalSupport} matches in All`,
                      `在「全部」中查看 ${result.totalActive + result.totalSupport} 個結果`,
                    )}
                  </button>
                )}
              </div>
            ) : (
              displayItems.map(({ gem, recommendation, compatStatus }, idx) => {
                const isHighlighted = idx === highlightIdx;
                const primaryName = localizeText(gem.name, locale);
                const archetypeBadge = resolveGemArchetypeBadge(gem, locale);
                const tags = displayGemTags(gem.tags);
                const isReplacing = Boolean(
                  gem.category === 'support' && sortByDps && validReplaceId,
                );
                const compatBadge = compatStatus
                  ? formatSupportStatusBadge(compatStatus, locale, 'picker')
                  : null;
                const compatTip = compatStatus
                  ? formatSupportStatusTooltip(compatStatus, locale)
                  : null;
                const isIncompatibleOption = Boolean(compatStatus && !compatStatus.typeCompatible);
                return (
                  <button
                    key={gem.id}
                    type="button"
                    data-testid="gem-picker-option"
                    data-support-status={compatStatus?.kind}
                    title={compatTip ?? undefined}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handlePick(gem)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition cursor-pointer min-w-0 ${
                      isHighlighted ? 'bg-[#1a2238] text-amber-100' : 'hover:bg-[#141a2b] text-zinc-200'
                    } ${isIncompatibleOption ? 'opacity-65' : ''}`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <GemIcon game={gem.game} gemId={gem.id} color={gem.color} name={primaryName} decorative size={24} />
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase shrink-0 ${
                          GEM_COLOR_BADGE[gem.color] ?? GEM_COLOR_BADGE.white
                        }`}
                      >
                        {gemRoleBadgeText(gem, locale)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium truncate">{primaryName}</span>
                          {compatBadge && (
                            <span
                              data-testid="gem-picker-compat-badge"
                              data-support-status={compatStatus?.kind}
                              className={`px-1.5 py-0 rounded border text-[9px] font-semibold shrink-0 ${
                                isIncompatibleOption
                                  ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                                  : 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                              }`}
                            >
                              {compatBadge}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full text-[10px] text-zinc-500">
                          {archetypeBadge && (
                            <span data-testid="gem-picker-archetype-badge" className="px-1.5 py-0.5 rounded bg-[#151b2c] border border-[#28324e] text-[9px] font-mono text-sky-200/90 shrink-0 max-w-full truncate">
                              {archetypeBadge}
                            </span>
                          )}
                          {tags.length > 0 && (
                            <span className="truncate">
                              {tags.map((tag) => localizeGemTag(tag.charAt(0).toUpperCase() + tag.slice(1), locale)).join(' · ')}
                            </span>
                          )}
                          {sortByDps && recommendation && (
                            <CostDeltaPills
                              manaDelta={recommendation.manaCostDelta}
                              spiritDelta={recommendation.spiritCostDelta}
                              locale={locale}
                            />
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {sortByDps && recommendation && (
                        <span
                          data-testid="gem-picker-dps-delta"
                          className={`font-mono text-[11px] font-bold ${
                            recommendation.dpsDelta > 0
                              ? 'text-emerald-400'
                              : recommendation.dpsDelta < 0
                                ? 'text-rose-400'
                                : 'text-zinc-400'
                          }`}
                        >
                          {formatSignedDps(recommendation.dpsDelta)} (
                          {recommendation.dpsDeltaPct > 0 ? '+' : ''}
                          {recommendation.dpsDeltaPct.toFixed(1)}%)
                        </span>
                      )}
                      {isReplacing ? (
                        <ArrowLeftRight className="w-3.5 h-3.5 text-cyan-300/80 shrink-0" />
                      ) : (
                        <Plus className="w-3.5 h-3.5 text-amber-300/70 shrink-0" />
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {totalVisibleMatched > displayItems.length && (
            <div className="px-2.5 py-1 border-t border-[#1f2638] bg-[#0e121f] text-[10px] text-zinc-400 text-center">
              {uiText(
                locale,
                `已显示前 ${displayItems.length} / ${totalVisibleMatched} 颗，继续输入关键词快速定位`,
                `Showing top ${displayItems.length} of ${totalVisibleMatched} gems — type to narrow down`,
                `已顯示前 ${displayItems.length} / ${totalVisibleMatched} 顆，繼續輸入關鍵字快速定位`,
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SkillsTab() {
  const {
    locale,
    build,
    calc,
    treeRevision,
    setMainSkillGroup,
    setActiveTab,
    addSkillGroup,
    addGrantedSkillGroup,
    removeSkillGroup,
    toggleSkillGroup,
    updateSkillGroup,
    removeGemFromGroup,
    updateGem,
    updateConfig,
    transformBuild,
    switchSkillSet,
    addSkillSet,
    deleteSkillSet,
    autoPickBestDpsSkill,
    activeTab,
  } = useWebPobStore();

  const squireWeapon = build.items[build.equipped['Squire Weapon 1'] ?? ''];
  const spiritRows = useMemo(() => buildSpiritSkillRows(build, calc), [build, calc, treeRevision]);

  const skillSets =
    build.skillSets && build.skillSets.length > 0
      ? build.skillSets
      : [{ id: '1', title: 'Default', skills: build.skills, mainSkillGroupId: build.mainSkillGroupId }];
  const activeSkillSetIndex = Math.max(
    0,
    Math.min(skillSets.length - 1, build.activeSkillSetIndex ?? 0),
  );

  const [gemSearch, setGemSearch] = useState('');
  const [engravingOpen, setEngravingOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<GemEngravingInspectTarget | null>(null);
  const [pickerAddRequest, setPickerAddRequest] = useState<{
    groupId: string;
    category: 'active' | 'support';
    nonce: number;
  } | null>(null);
  const pickerAddNonceRef = useRef(0);
  const [optimizerGroupId, setOptimizerGroupId] = useState<string | null>(null);
  const [optimizerReplaceId, setOptimizerReplaceId] = useState<string>('');
  const [optimizerLoading, setOptimizerLoading] = useState(false);
  const [autoPickingBest, setAutoPickingBest] = useState(false);
  const [autoPickNote, setAutoPickNote] = useState<string | null>(null);
  void treeRevision;

  const handleAutoPickBestSkill = async () => {
    setAutoPickingBest(true);
    setAutoPickNote(null);
    try {
      const picked = await autoPickBestDpsSkill();
      if (picked && picked.totalDps > 0) {
        const wsTag =
          build.game === 'poe2'
            ? uiText(locale, `武器组 ${picked.activeWeaponSet} · `, `WS${picked.activeWeaponSet} · `, `武器組 ${picked.activeWeaponSet} · `)
            : '';
        const pickedLabel = localizeText(picked.skillName, locale);
        setAutoPickNote(
          uiText(
            locale,
            `${picked.changed ? '已切换至' : '当前已是最高'}：${wsTag}${pickedLabel} (${formatDps(picked.totalDps)} DPS)`,
            `${picked.changed ? 'Switched to' : 'Already highest'}: ${wsTag}${pickedLabel} (${formatDps(picked.totalDps)} DPS)`,
            `${picked.changed ? '已切換至' : '目前已是最高'}：${wsTag}${pickedLabel} (${formatDps(picked.totalDps)} DPS)`,
          ),
        );
      }
    } finally {
      setAutoPickingBest(false);
    }
  };

  const gemsCatalog = getGemsForGame(build.game, build.tree.treeVersion);
  const grantedSkills = useMemo(() => discoverGrantedSkills(build), [build, treeRevision]);

  const handleEquipFromEngraving = ({ gem, level, quality, targetGroupId }: GemEngravingEquipPayload) => {
    transformBuild((cur) => {
      const instance: GemInstance = {
        instanceId: `g_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        gemId: gem.id,
        level,
        quality,
        enabled: true,
      };
      const label = localizeText(gem.name, locale);
      if (targetGroupId === GEM_ENGRAVING_NEW_GROUP_ID || !cur.skills.some((group) => group.id === targetGroupId)) {
        const group: SkillGroup = {
          id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          label,
          enabled: true,
          includeInFullDps: false,
          gems: [instance],
        };
        return {
          ...cur,
          skills: [...cur.skills, group],
          mainSkillGroupId: !cur.mainSkillGroupId || cur.skills.length === 0 ? group.id : cur.mainSkillGroupId,
        };
      }
      return {
        ...cur,
        skills: cur.skills.map((group) => group.id === targetGroupId ? {
          ...group,
          label: gem.category === 'active' && (group.gems.length === 0 || !group.label) ? label : group.label,
          gems: [...group.gems, instance],
        } : group),
      };
    });
  };

  const activeOptimizerReplaceId = useMemo(() => {
    if (!optimizerGroupId || !optimizerReplaceId) return '';
    const grp = build.skills.find((g) => g.id === optimizerGroupId);
    const exists = grp?.gems.some((gm) => gm.instanceId === optimizerReplaceId);
    return exists ? optimizerReplaceId : '';
  }, [build.skills, optimizerGroupId, optimizerReplaceId]);

  const [rankedSupports, setRankedSupports] = useState<RankedSupportRecommendation[]>([]);
  const [editingGroupLabel, setEditingGroupLabel] = useState<{
    groupId: string;
    rawAtFocus: string;
    value: string;
  } | null>(null);
  useEffect(() => {
    setEditingGroupLabel(null);
    setPickerAddRequest(null);
  }, [build.id, build.game, build.activeSkillSetIndex, locale]);
  useEffect(() => {
    if (!optimizerGroupId) {
      setRankedSupports([]);
      setOptimizerLoading(false);
      return;
    }
    let cancelled = false;
    setOptimizerLoading(true);
    void rankSupportGemsInWorker(build, optimizerGroupId, 10, locale, {
      replaceInstanceId: activeOptimizerReplaceId || undefined,
    })
      .then((items) => {
        if (!cancelled) {
          setRankedSupports(items);
          setOptimizerLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRankedSupports([]);
          setOptimizerLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [build, optimizerGroupId, activeOptimizerReplaceId, locale]);

  const [poe2ViewMode, setPoe2ViewMode] = useState(readPoe2SkillsViewMode);
  const [expandedDetails, setExpandedDetails] = useState<string | null>(null);
  const [hoveredGemTooltip, setHoveredGemTooltip] = useState<Poe2GemTooltipPortalProps | null>(null);
  const gameView = build.game === 'poe2' && poe2ViewMode === 'game';
  const capacity = useMemo(() => gameView
    ? computePoe2SupportGemCapacity(build, gemsCatalog, calc.defence ?? { str: 0, dex: 0, int: 0 })
    : null, [gameView, build, gemsCatalog, calc.defence]);
  useEffect(() => {
    setExpandedDetails(null);
  }, [build.id, build.game, build.activeSkillSetIndex, poe2ViewMode]);
  useEffect(() => {
    setHoveredGemTooltip(null);
  }, [build, activeTab, locale, poe2ViewMode, engravingOpen]);
  useEffect(() => {
    if (!hoveredGemTooltip || typeof window === 'undefined') return;
    const clear = () => setHoveredGemTooltip(null);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, [hoveredGemTooltip]);

  // Live standalone DPS per skill group (evaluates each group in background Web Worker)
  const [groupDps, setGroupDps] = useState<Map<string, { dps: number; showAverage?: boolean }>>(() => new Map());
  useEffect(() => {
    const batch: Array<{ key: string; build: typeof build }> = [];
    for (const group of build.skills) {
      if (!group.enabled) continue;
      const hasActive = group.gems.some((gi) => {
        if (!gi.enabled) return false;
        const def = gemsCatalog.find((g) => g.id === gi.gemId) ?? getGemById(build.game, gi.gemId, build.tree.treeVersion);
        return Boolean(def && def.category === 'active' && !def.isAuraOrBuff);
      });
      if (!hasActive) continue;
      batch.push({ key: group.id, build: { ...build, mainSkillGroupId: group.id } });
    }
    if (batch.length === 0) {
      setGroupDps(new Map());
      return;
    }
    let cancelled = false;
    void calculateBatchInWorker(batch, locale)
      .then((outputs) => {
        if (cancelled) return;
        const nextMap = new Map<string, { dps: number; showAverage?: boolean }>();
        for (const [groupId, out] of Object.entries(outputs)) {
          nextMap.set(groupId, { dps: out.offence.totalDps, showAverage: out.offence.showAverage });
        }
        setGroupDps(nextMap);
      })
      .catch(() => {
        if (!cancelled) setGroupDps(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [build, gemsCatalog, locale]);

  const fullDpsBreakdown = useMemo(() => {
    const fullDps = calc.offence.fullDps ?? 0;
    const breakdown = calc.offence.fullDpsBreakdown ?? [];
    if (fullDps <= 0 || breakdown.length === 0) return null;
    const rows = [...breakdown]
      .filter((row) => row.dps > 0)
      .sort((a, b) => b.dps - a.dps)
      .map((row, index) => {
        const groupIdx = build.skills.findIndex((g) => g.id === row.groupId);
        const rowGroup = groupIdx >= 0 ? build.skills[groupIdx] : undefined;
        const formattedLabel = formatSkillGroupLabel(row.label, groupIdx >= 0 ? groupIdx + 1 : index + 1, locale, {
          game: build.game,
          group: rowGroup,
        });
        return {
          ...row,
          rowKey: `${row.groupId}:${index}`,
          label: breakdown.filter(entry => entry.groupId === row.groupId).length > 1
            ? `${formattedLabel} · ${localizeText(row.skillName, locale)}` : formattedLabel,
          sharePct: fullDps > 0 ? (row.dps / fullDps) * 100 : 0,
          color: FULL_DPS_SHARE_COLORS[index % FULL_DPS_SHARE_COLORS.length]!,
        };
      });
    if (rows.length === 0) return null;
    return { fullDps, rows, groupCount: new Set(rows.map(row => row.groupId)).size };
  }, [calc, locale, build.skills]);

  const applyGemPreset = (groupId: string, preset: SkillGroupGemPreset) => {
    const target = build.skills.find((g) => g.id === groupId);
    if (!target) return;
    for (const gemInst of target.gems) {
      const def = gemsCatalog.find((g) => g.id === gemInst.gemId) ?? getGemById(build.game, gemInst.gemId, build.tree.treeVersion);
      updateGem(groupId, gemInst.instanceId, resolveGemPresetTarget(def, build.game, preset));
    }
  };

  const ruleset = getRuleset(build.game);
  const socketableSlots: EquipmentSlotId[] = ruleset.equipmentSlots.filter(
    (s) => !s.startsWith('Flask') && !s.startsWith('Charm') && !s.startsWith('Ring') && s !== 'Amulet' && s !== 'Belt',
  );

  const toggleWeaponSet = (groupId: string, current: WeaponSetId[] | undefined, ws: WeaponSetId) => {
    const available: WeaponSetId[] = hasThirdWeaponSetState(build) ? [1, 2, 3] : [1, 2];
    const list = (current ?? available).filter(set => available.includes(set));
    const next = list.includes(ws) ? list.filter((x) => x !== ws) : [...list, ws];
    updateSkillGroup(groupId, { weaponSets: next.length > 0 ? next : [ws] });
  };

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5 pb-32 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-base font-bold text-[var(--ink)]">{t(locale, 'skills.title')}</h2>
          <span className="text-[11px] font-mono text-zinc-400">
            {gemsCatalog.length} {uiText(locale, '颗官方技能宝石', 'official gems', '顆官方技能寶石')}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {build.game === 'poe2' && (
            <div data-testid="poe2-skills-view-toggle" className="inline-flex rounded border border-[var(--line)] bg-[var(--field)] p-0.5">
              {(['game', 'classic'] as const).map(mode => (
                <button key={mode} type="button" data-testid={`poe2-skills-view-${mode}`}
                  aria-pressed={poe2ViewMode === mode}
                  onClick={() => {
                    setPickerAddRequest(null);
                    setPoe2ViewMode(mode);
                    writePoe2SkillsViewMode(mode);
                  }}
                  className="rounded px-2 py-1 text-xs cursor-pointer text-zinc-400 hover:text-zinc-100 aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)] aria-pressed:shadow-[inset_0_0_0_1px_var(--hair)]">
                  {mode === 'game' ? uiText(locale, '游戏视图', 'Game View', '遊戲視圖') : uiText(locale, '经典列表', 'Classic List', '經典列表')}
                </button>
              ))}
            </div>
          )}
          {/* Multi-SkillSet Switcher */}
          <div className="flex items-center gap-1 rounded bg-[var(--plate)] border border-[var(--line)] px-2 py-1 text-xs">
            <span className="text-[10px] text-zinc-400">
              {uiText(locale, '技能方案:', 'Skill Set:', '技能方案:')}
            </span>
            <select
              value={activeSkillSetIndex}
              onChange={(e) => switchSkillSet(Number(e.target.value))}
              className="pob-input rounded px-1.5 py-0.5 text-xs"
            >
              {skillSets.map((ss, idx) => (
                <option key={ss.id || idx} value={idx}>
                  {formatSkillSetTitle(ss.title || (idx === 0 ? 'Default' : `Skill Set ${idx + 1}`), locale)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                addSkillSet(
                  uiText(locale, `方案 ${skillSets.length + 1}`, `Set ${skillSets.length + 1}`, `方案 ${skillSets.length + 1}`),
                  true,
                )
              }
              title={uiText(locale, '克隆当前技能组为新方案', 'Clone current skills into new Skill Set', '複製目前技能組為新方案')}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--field)] hover:bg-[var(--high)] text-zinc-300 hover:text-zinc-100 border border-[var(--f-edge)] text-[11px] cursor-pointer transition"
            >
              <Copy className="w-3 h-3" />
              <span>{uiText(locale, '克隆', 'Clone', '複製')}</span>
            </button>
            {skillSets.length > 1 && (
              <button
                type="button"
                onClick={() => deleteSkillSet(activeSkillSetIndex)}
                title={uiText(locale, '删除当前技能方案', 'Delete active Skill Set', '刪除目前技能方案')}
                className="p-0.5 rounded text-zinc-400 hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="relative w-full sm:w-auto">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              data-testid={GEM_ENGRAVING_TEST_IDS.topSearchInput}
              value={gemSearch}
              onFocus={() => setEngravingOpen(true)}
              onChange={(e) => {
                setInspectTarget(null);
                setGemSearch(e.target.value);
                if (!engravingOpen) setEngravingOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setEngravingOpen(false);
                  setInspectTarget(null);
                  e.currentTarget.blur();
                }
              }}
              placeholder={uiText(locale, '搜索或按职业浏览技能宝石（名称 / 职业 / 标签）...', 'Search or browse skill gems by class (name / class / tag)...', '搜尋或按職業瀏覽技能寶石（名稱 / 職業 / 標籤）...')}
              className="pob-input rounded pl-8 pr-7 py-1 text-xs w-full sm:w-64 md:w-72"
            />
            {gemSearch && (
              <button
                type="button"
                onClick={() => setGemSearch('')}
                aria-label={uiText(locale, '清空全局过滤', 'Clear global filter', '清空全域過濾')}
                className="p-0.5 text-zinc-400 hover:text-zinc-200 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            data-testid={GEM_ENGRAVING_TEST_IDS.toggleBtn}
            aria-expanded={engravingOpen}
            onClick={() => { setInspectTarget(null); setEngravingOpen((value) => !value); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[var(--btn)] hover:bg-[var(--btn-hover)] text-zinc-200 border border-[var(--f-edge)] hover:border-[var(--f-over)] aria-expanded:border-[var(--hair)] aria-expanded:bg-[var(--fade)] aria-expanded:text-[var(--lit)] cursor-pointer transition"
          >
            <BookOpen className="w-3.5 h-3.5 text-[var(--accent)]" />
            {uiText(locale, '技能图鉴', 'Skill Catalog', '技能圖鑑')}
          </button>
          <button
            type="button"
            data-testid="auto-pick-best-dps-btn"
            disabled={autoPickingBest || build.skills.length === 0}
            onClick={() => void handleAutoPickBestSkill()}
            title={uiText(
              locale,
              '自动遍历所有伤害技能组与武器套装，选出最高总 DPS 的主技能',
              'Evaluate damage skill groups across weapon sets and select the highest total DPS skill',
              '自動遍歷所有傷害技能組與武器套裝，選出最高總 DPS 的主技能',
            )}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/40 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {autoPickingBest ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {uiText(locale, '自动选最高 DPS', 'Pick Highest DPS', '自動選最高 DPS')}
          </button>
          <button
            type="button"
            onClick={addSkillGroup}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[var(--fade)] hover:bg-amber-500/20 text-[var(--lit)] border border-[var(--hair)] cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            {t(locale, 'skills.addGroup')}
          </button>
        </div>
      </div>

      {engravingOpen && (
        <GemEngravingPanel
          build={build}
          gemsCatalog={gemsCatalog}
          locale={locale}
          query={gemSearch}
          onQueryChange={setGemSearch}
          inspectTarget={inspectTarget}
          onEquipGem={handleEquipFromEngraving}
          onClose={() => { setEngravingOpen(false); setInspectTarget(null); }}
        />
      )}

      {autoPickNote && (
        <div
          data-testid="auto-pick-best-dps-note"
          className="rounded-md border border-emerald-500/35 bg-emerald-950/30 px-3 py-1.5 text-xs text-emerald-200 flex items-center justify-between gap-2"
        >
          <span>{autoPickNote}</span>
          <button
            type="button"
            onClick={() => setAutoPickNote(null)}
            className="text-emerald-300/70 hover:text-emerald-100 cursor-pointer"
            aria-label={uiText(locale, '关闭提示', 'Dismiss', '關閉提示')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {grantedSkills.length > 0 && (
        <div
          data-testid="granted-skills-panel"
          className="rounded-lg border border-[var(--line)] bg-[var(--plate)] px-3 py-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
              {uiText(
                locale,
                '装备 / 升华自带技能 (支持挂载辅助宝石)',
                'Granted Skills from Gear & Ascendancy',
                '裝備 / 昇華自帶技能（可連結輔助寶石）',
              )}
              <span className="text-[10px] font-mono font-normal text-zinc-400">
                {grantedSkills.length}
              </span>
            </div>
          </div>
          <div className="grid min-w-0 grid-cols-1 md:grid-cols-2 gap-2">
            {grantedSkills.map((cand) => {
              const displaySkill = cand.gem
                ? localizeText(cand.gem.name, locale)
                : cand.skillNameLocalized
                  ? localizeText(cand.skillNameLocalized, locale)
                  : cand.skillNameRaw;
              const badgeLabel =
                cand.sourceKind === 'item'
                  ? uiText(locale, '装备', 'Gear', '裝備')
                  : cand.sourceKind === 'ascendancy'
                    ? uiText(locale, '升华', 'Asc', '昇華')
                    : uiText(locale, '天赋', 'Tree', '天賦');
              const badgeColor =
                cand.sourceKind === 'item'
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                  : cand.sourceKind === 'ascendancy'
                    ? 'bg-violet-500/15 border-violet-500/35 text-violet-300'
                    : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
              const itemId = cand.slot ? build.equipped[cand.slot] : undefined;
              const item = itemId ? build.items[itemId] : undefined;
              const node = cand.sourceNodeId !== undefined
                ? getTreeForGame(build.game, build.tree.treeVersion).nodes[cand.sourceNodeId]
                : undefined;
              const sourceLabel = item && cand.slot
                ? `${getSlotLabel(locale, cand.slot)}: ${resolveLocalizedItemDisplay(item, locale, build.game).displayName}`
                : node ? localizeText(node.name, locale) : badgeLabel;
              return (
                <div
                  key={cand.key}
                  className="min-w-0 rounded border border-[#262b3d] bg-[#0c0e15] px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium shrink-0 ${badgeColor}`}>
                        {badgeLabel}
                      </span>
                      <span className="font-semibold text-zinc-100 truncate">
                        {displaySkill}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400">
                        Lv.{cand.level}
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate mt-0.5">
                      {sourceLabel}
                    </div>
                  </div>
                  {cand.alreadyLinkedGroupId ? (
                    <span className="shrink-0 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-medium">
                      {uiText(locale, '已挂载', 'Linked', '已連結')}
                    </span>
                  ) : cand.gem ? (
                    <button
                      data-testid="granted-skill-link-btn"
                      type="button"
                      onClick={() =>
                        addGrantedSkillGroup({
                          label: `${displaySkill} (${cand.sourceKind === 'item' ? (cand.slot ? getSlotLabel(locale, cand.slot) : badgeLabel) : badgeLabel})`,
                          gemId: cand.gem!.id,
                          level: cand.level,
                          source: cand.sourceTag,
                          slot: cand.slot,
                          sourceItemId: cand.sourceItemId,
                          weaponSets: cand.weaponSets,
                        })
                      }
                      className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-medium cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      {uiText(locale, '创建技能组', 'Link Supports', '連結輔助')}
                    </button>
                  ) : (
                    <span className="shrink-0 px-2 py-0.5 rounded bg-zinc-700/30 border border-zinc-600/40 text-zinc-400 text-[10px]">
                      {uiText(locale, '待词库入库', 'Not in catalog', '待技能資料更新')}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {fullDpsBreakdown && (
        <div className="rounded-lg border border-emerald-500/30 bg-[#0b1310] px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200">
              <Gauge className="w-3.5 h-3.5 text-emerald-400" />
              {uiText(locale, '全技能总 DPS 贡献', 'Full DPS Breakdown', '全技能總 DPS 貢獻')}
              <span className="text-[10px] font-mono font-normal text-emerald-300/70">
                {fullDpsBreakdown.groupCount} {uiText(locale, '组', 'groups', '組')}
              </span>
            </div>
            <span className="font-mono text-[11px] font-bold text-emerald-300">
              {formatDps(fullDpsBreakdown.fullDps)}{' '}
              <span className="text-[10px] font-normal text-emerald-300/70">
                {uiText(locale, '总 DPS', 'Full DPS', '總 DPS')}
              </span>
            </span>
          </div>
          {/* Stacked proportional share bar */}
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#0f1720] border border-[#1d2a26]">
            {fullDpsBreakdown.rows.map((row) => (
              <div
                key={`share-${row.rowKey}`}
                style={{ width: `${Math.max(0.5, row.sharePct)}%`, backgroundColor: row.color }}
                title={`${row.label}: ${formatDps(row.dps)} DPS (${row.sharePct.toFixed(1)}%)`}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {fullDpsBreakdown.rows.map((row) => (
              <div key={`legend-${row.rowKey}`} className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-sm shrink-0"
                  style={{ backgroundColor: row.color }}
                />
                <span className="text-[11px] text-zinc-300 truncate max-w-[9rem]" title={row.label}>
                  {row.label}
                  {row.count > 1 && <span className="text-[10px] text-zinc-500"> ×{row.count}</span>}
                </span>
                <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                  {formatDps(row.dps)}
                </span>
                <span className="text-[10px] font-mono font-semibold shrink-0" style={{ color: row.color }}>
                  {row.sharePct.toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {capacity && renderPoe2SkillsCapacityBar(locale, capacity, calc, spiritRows)}
      <div className={gameView ? 'grid grid-cols-1 xl:grid-cols-2 gap-3.5 items-start' : 'grid grid-cols-1 xl:grid-cols-2 gap-4'}>
        {build.skills.map((group, idx) => {
          const isMain = group.id === build.mainSkillGroupId;
          const activeInGroup = enumerateGroupActiveSkills(build.game, group,
            id => gemsCatalog.find(g => g.id === id || g.altIds?.includes(id)) ?? getGemById(build.game, id, build.tree.treeVersion))
            .filter(({ inst, def }) => !def.isAuraOrBuff || (build.game === 'poe2' && /^poe2_(?:summon|bind|tame)(?:spectre|beast)$/i.test(inst.gemId)));
          const selectedActiveEntry = activeInGroup.length > 0
            ? activeInGroup[Math.max(0, Math.min(activeInGroup.length - 1, (group.mainActiveSkillIndex ?? 1) - 1))]
            : undefined;
          const gems = gameView
            ? partitionPoe2SkillGroupGems(group, gemsCatalog, selectedActiveEntry?.inst.instanceId)
            : null;
          const primary = gems?.primary;
          const displayGroupLabel = primary && (!group.label || (!group.slot && group.label === primary.def.name.en) || /^Skill Group \d+$/i.test(group.label))
            ? poe2SocketName(primary.def, locale)
            : formatSkillGroupLabel(group.label, idx + 1, locale, { game: build.game, group });
          const isEditingGroupLabel =
            editingGroupLabel?.groupId === group.id &&
            (group.label === editingGroupLabel.rawAtFocus || group.label === editingGroupLabel.value);
          const groupSpirit = spiritRows.filter((row) => row.groupId === group.id && row.isSpiritSkill);
          const socketedSupports = gems?.supports ?? group.gems
            .map((instance) => ({
              instance,
              def: gemsCatalog.find((g) => g.id === instance.gemId),
            }))
            .filter(
              (x): x is { instance: GemInstance; def: GemDefinition } =>
                Boolean(x.def && x.def.category === 'support'),
            );
          const hasActiveGemInGroup = gems ? Boolean(primary) : group.gems.some((gi) => {
            const def = gemsCatalog.find((g) => g.id === gi.gemId) ?? getGemById(build.game, gi.gemId, build.tree.treeVersion);
            return def?.category === 'active';
          });
          const supportAnalysis = analyzeSkillGroupSupportStatus(build, group, gemsCatalog, locale);
          const isOptimizerOpen = optimizerGroupId === group.id;
          const pseudoLinks = resolveSkillGroupPseudoLinks(
            build,
            group,
            isMain && calc.offence.offenceSummary?.itemGrantedSupports
              ? { engineItemSupports: calc.offence.offenceSummary.itemGrantedSupports }
              : undefined,
          );
          const slotItem = group.slot && build.equipped[group.slot] ? build.items[build.equipped[group.slot]!] : undefined;
          const localizedSlotItemName = slotItem
            ? resolveLocalizedItemDisplay(slotItem, locale, build.game).displayBase
            : pseudoLinks.itemName;
          const activeItemSupportCount =
            pseudoLinks.supports.filter((s) => s.applied).length +
            pseudoLinks.squireBridgedSupports.filter((s) => s.applied).length;
          const hasPseudoLinksOrBonuses =
            pseudoLinks.supports.length > 0 ||
            pseudoLinks.squireBridgedSupports.length > 0 ||
            pseudoLinks.socketedBonusLines.length > 0;

          const dpsInfo = groupDps.get(group.id);
          const fullDps = calc.offence.fullDps ?? 0;
          const contrib = calc.offence.fullDpsBreakdown?.filter(row => row.groupId === group.id)
            .reduce((sum, row) => sum + row.dps, 0) ?? 0;
          const contributingGroups = new Set(calc.offence.fullDpsBreakdown?.map(row => row.groupId)).size;
          const share =
            group.includeInFullDps &&
            fullDps > 0 &&
            contrib > 0 &&
            contributingGroups > 1
              ? (contrib / fullDps) * 100
              : null;
          const nameEditor = (
            <input
              type="text"
              value={isEditingGroupLabel ? editingGroupLabel.value : displayGroupLabel}
              onFocus={() =>
                setEditingGroupLabel({ groupId: group.id, rawAtFocus: group.label, value: displayGroupLabel })
              }
              onBlur={() =>
                setEditingGroupLabel((cur) => (cur?.groupId === group.id ? null : cur))
              }
              onChange={(e) => {
                const next = e.target.value;
                setEditingGroupLabel((cur) =>
                  cur?.groupId === group.id ? { ...cur, value: next } : cur,
                );
                updateSkillGroup(group.id, { label: next });
              }}
              aria-label={gameView ? uiText(locale, '技能组名称', 'Skill group name', '技能組名稱') : undefined}
              className={gameView
                ? 'bg-transparent hover:bg-[var(--high)] focus:bg-[var(--field)] border border-transparent hover:border-[var(--f-edge)] focus:border-[var(--accent)] rounded px-1.5 py-0.5 text-sm font-semibold text-zinc-100 min-w-0 w-full max-w-[13rem]'
                : 'pob-input min-w-0 max-w-full rounded px-2 py-1 text-xs font-semibold w-44'}
            />
          );
          const badges = (
            <>
              {groupSpirit[0] && (
                <span
                  data-spirit-group={group.id}
                  className="max-w-full break-words rounded-full border border-[var(--f-edge)] bg-[var(--field)] px-2 py-0.5 text-[10px] font-mono text-zinc-300"
                >
                  {spiritSkillStatus(
                    {
                      ...groupSpirit[0],
                      reserved: groupSpirit.reduce((sum, row) => sum + row.reserved, 0),
                      estimatedSpirit: groupSpirit.reduce((sum, row) => sum + row.estimatedSpirit, 0),
                      active: groupSpirit.some((row) => row.active),
                      inactiveReason: groupSpirit.every(
                        (row) => row.inactiveReason === 'inactive_weapon_set',
                      )
                        ? 'inactive_weapon_set'
                        : groupSpirit.every(
                              (row) => row.inactiveReason === 'weapon_requirement',
                            )
                          ? 'weapon_requirement'
                          : undefined,
                    },
                    locale,
                  )}
                </span>
              )}
              {activeItemSupportCount > 0 && (
                <span
                  data-testid="skill-group-item-supports-badge"
                  className="inline-flex items-center gap-1 rounded-full border border-indigo-400/50 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-200 shrink-0"
                  title={uiText(
                    locale,
                    `该插槽装备自带 ${activeItemSupportCount} 个已生效辅助技能（多连已计入伤害计算）`,
                    `${activeItemSupportCount} active built-in support(s) granted by equipped item`,
                    `該插槽裝備自帶 ${activeItemSupportCount} 個已生效輔助技能（多連已計入傷害計算）`,
                  )}
                >
                  <Sparkles className="w-3 h-3" />
                  {uiText(
                    locale,
                    `装备自带 +${activeItemSupportCount} 辅助`,
                    `+${activeItemSupportCount} Item Support${activeItemSupportCount > 1 ? 's' : ''}`,
                    `裝備自帶 +${activeItemSupportCount} 輔助`,
                  )}
                </span>
              )}
            </>
          );
          const activeSelector = (() => {
            const activeOptions = activeInGroup
              .map(({ inst, def }) => ({ gi: { ...inst, instanceId: `${inst.instanceId}:${def.id}` }, def }));
            if (activeOptions.length < 2) return null;
            return (
              <select
                value={group.mainActiveSkillIndex ?? 1}
                onChange={(e) =>
                  updateSkillGroup(group.id, { mainActiveSkillIndex: Number(e.target.value) || 1 })
                }
                title={uiText(locale, '选择本组主计算主动技能', 'Active skill to calculate', '選擇本組主計算主動技能')}
                className={gameView ? 'min-w-0 max-w-full rounded bg-[#0a0a0d] text-xs text-[#d8c194]' : 'pob-input rounded px-2 py-1 text-xs text-cyan-200 border-cyan-500/40'}
              >
                {activeOptions.map((item, idx) => (
                  <option key={item.gi.instanceId} value={idx + 1}>
                    #{idx + 1} {gameView ? poe2SocketName(item.def, locale) : localizeText(item.def.name, locale)}
                  </option>
                ))}
              </select>
            );
          })();
          const slotOrWeaponSets = build.game === 'poe1' ? (
            <select
              value={group.slot ?? 'Body Armour'}
              onChange={(e) =>
                updateSkillGroup(group.id, { slot: e.target.value as EquipmentSlotId })
              }
              className="pob-input rounded px-2 py-1 text-xs"
            >
              {socketableSlots.map((s) => (
                <option key={s} value={s}>
                  {getSlotLabel(locale, s)}
                </option>
              ))}
            </select>
          ) : (
            <div className="flex items-center gap-1 text-xs">
              <span className={gameView ? 'sr-only' : 'text-zinc-400'}>{t(locale, 'skills.weaponSets')}:</span>
              {(hasThirdWeaponSetState(build) || (group.weaponSets?.includes(3) && (!group.weaponSets.includes(1) || !group.weaponSets.includes(2))) ? [1, 2, 3] as const : [1, 2] as const).map((ws) => {
                const active = (group.weaponSets ?? [1, 2, 3]).includes(ws);
                return (
                  <button
                    key={ws}
                    data-testid={`skill-weapon-set-${ws}-${group.id}`}
                    aria-pressed={active}
                    title={gameView ? t(locale, 'skills.weaponSets') + ' ' + getWeaponSetRomanLabel(ws) : undefined}
                    type="button"
                    onClick={() => toggleWeaponSet(group.id, group.weaponSets, ws)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      active
                        ? `border ${getPoe2WeaponSetTokens(ws).pillActiveClass}`
                        : 'bg-[#0b0d14] text-zinc-500 border border-[#252b3d]'
                    }`}
                  >
                    {getWeaponSetRomanLabel(ws)}
                  </button>
                );
              })}
            </div>
          );
          const actions = (
            <>
              <button
                type="button"
                onClick={() =>
                  updateSkillGroup(group.id, { includeInFullDps: !group.includeInFullDps })
                }
                title={uiText(locale, '计入全技能总 DPS（适合多图腾/召唤物/多技能并联）', 'Include this skill group in Full DPS aggregation', '計入全技能總 DPS（適合多圖騰/召喚物/多技能並聯）')}
                className={`px-2 py-1 rounded text-xs cursor-pointer border transition ${
                  group.includeInFullDps
                    ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50 font-semibold'
                    : 'bg-[#1a1f2e] text-zinc-400 hover:text-emerald-200 border-[#2a3147]'
                }`}
              >
                {uiText(locale, '计入总DPS', 'Full DPS', '計入總DPS')}
              </button>

              <button
                type="button"
                onClick={() => setMainSkillGroup(group.id)}
                title={gameView ? t(locale, isMain ? 'skills.mainSkill' : 'skills.setAsMain') : undefined}
                aria-pressed={gameView ? isMain : undefined}
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs cursor-pointer transition ${
                  isMain
                    ? 'bg-[var(--fade)] text-[var(--lit)] border border-[var(--hair)] font-semibold'
                    : 'bg-[var(--field)] text-zinc-400 hover:text-zinc-100 hover:border-[var(--f-over)] border border-[var(--f-edge)]'
                }`}
              >
                <Star className="w-3 h-3" />
                {gameView ? (
                  <span className="sr-only">{t(locale, isMain ? 'skills.mainSkill' : 'skills.setAsMain')}</span>
                ) : isMain ? t(locale, 'skills.mainSkill') : t(locale, 'skills.setAsMain')}
              </button>

              {build.skills.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeSkillGroup(group.id)}
                  className="p-1.5 rounded text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                  title={t(locale, 'skills.removeGroup')}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          );
          const presets = (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={gameView ? 'sr-only' : 'text-[10px] uppercase tracking-wide text-zinc-500 flex items-center gap-1'}>
                <Sparkles className="w-3 h-3" />
                {uiText(locale, '快捷预设', 'Quick Presets', '快捷預設')}
              </span>
              {(
                [
                  {
                    id: '20/20' as GemPreset,
                    zh: '20/20',
                    en: '20/20',
                    zhTw: '20/20',
                    tipZh: '全部宝石设为满级 20 品质',
                    tipEn: 'All gems → Max normal level / Quality 20',
                    tipZhTw: '全部寶石設為滿等 20 品質',
                  },
                  {
                    id: '21/20' as GemPreset,
                    zh: '21/20 主技能',
                    en: '21/20 Act',
                    zhTw: '21/20 主技能',
                    tipZh: '主动技能 21/20，辅助满级 20 品质',
                    tipEn: 'Active gems 21/20, supports max/20',
                    tipZhTw: '主動技能 21/20，輔助滿等 20 品質',
                  },
                  {
                    id: '21/23' as GemPreset,
                    zh: '21/23 瓦尔',
                    en: '21/23 Vaal',
                    zhTw: '21/23 瓦爾',
                    tipZh: '主动技能 21级 / 23品质（瓦尔满级满品），辅助满级 23品质',
                    tipEn: 'Active gems 21/23 (Vaal max), supports max/23',
                    tipZhTw: '主動技能 21級 / 23品質（瓦爾滿等滿品），輔助滿等 23品質',
                  },
                  {
                    id: 'q0' as GemPreset,
                    zh: '0品质',
                    en: 'Q0',
                    zhTw: '0品質',
                    tipZh: '全部宝石品质归零',
                    tipEn: 'Reset quality to 0 across group',
                    tipZhTw: '全部寶石品質歸零',
                  },
                ]
              ).map((preset) => (
                <button
                  key={preset.id}
                  data-testid={preset.id === '21/23' ? 'gem-preset-21-23' : undefined}
                  type="button"
                  disabled={group.gems.length === 0}
                  onClick={() => applyGemPreset(group.id, preset.id)}
                  title={uiText(locale, preset.tipZh, preset.tipEn, preset.tipZhTw)}
                  className="px-2 py-0.5 rounded-md text-[10px] font-medium border border-[var(--f-edge)] bg-[var(--field)] text-zinc-300 hover:bg-[var(--high)] hover:border-[var(--f-over)] hover:text-zinc-100 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {gameView && preset.id !== 'q0' ? preset.id : uiText(locale, preset.zh, preset.en, preset.zhTw)}
                </button>
              ))}
            </div>
          );
          const squireSummary = build.game === 'poe2' && group.gems.some(isPoe2SquireGem) && (
            <div data-testid="skills-squire-gear-summary" className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-[#364058] bg-[#101521] p-2 text-xs">
              <span className="min-w-0 flex-1 basis-32 break-words text-zinc-300">
                {getSlotLabel(locale, 'Squire Weapon 1')} · {squireWeapon
                  ? resolveLocalizedItemDisplay(squireWeapon, locale, build.game).listTitle
                  : uiText(locale, '未装备', 'Empty', '未裝備')}
              </span>
              <button type="button" className="rounded bg-amber-500/15 px-2 py-1 text-amber-200" onClick={() => setActiveTab('items')}>
                {getEquipmentSlotGroupLabel('squire', locale)} →
              </button>
            </div>
          );

          const fullManaHint = (def: GemDefinition, gemInst: GemInstance) =>
            def.category === 'support' && gemInst.enabled && group.enabled &&
            gemRequiresFullManaCondition(def, gemInst.level) && (
              <div className="flex flex-wrap min-w-0 max-w-full mt-1">
                {Boolean(build.config.rawInputs?.conditionFullMana) ? (
                  <span
                    data-testid="full-mana-active-badge"
                    className="min-w-0 max-w-full break-words text-[10px] text-sky-300/80"
                  >
                    {uiText(locale, '满魔力已生效', 'Full Mana Active', '滿魔力已生效')}
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid="enable-full-mana-hint"
                    onClick={() => updateConfig({
                      rawInputs: { ...(build.config.rawInputs ?? {}), conditionFullMana: true },
                    })}
                    className="min-w-0 max-w-full whitespace-normal break-words rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-left text-[10px] text-sky-300 hover:bg-sky-500/20 cursor-pointer"
                  >
                    {uiText(locale, '需满魔力 (>90%) · 点击开启', 'Requires Full Mana (>90%) · Enable', '需滿魔力 (>90%)・點擊開啟')}
                  </button>
                )}
              </div>
            );
          const combatControls = (def: GemDefinition, gemInst: GemInstance) => (
            <>
              {def.category === 'active' && !def.isAuraOrBuff && (
                <>
                  <label
                    className="text-[10px] text-emerald-400/90 font-mono"
                    title={uiText(locale, '同时生效数量（如 20 狂灵 / 4 图腾）', 'Active instance count for Full DPS', '同時生效數量（如 20 狂靈 / 4 圖騰）')}
                  >
                    ×
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={gemInst.count ?? 1}
                    onChange={(e) =>
                      updateGem(group.id, gemInst.instanceId, {
                        count: Math.max(1, Math.min(99, Number(e.target.value) || 1)),
                      })
                    }
                    title={uiText(locale, '同时生效数量（总 DPS 乘数）', 'Active count multiplier', '同時生效數量（總 DPS 乘數）')}
                    className="pob-input rounded w-11 px-1 py-0.5 text-center font-mono text-xs text-emerald-300"
                  />
                </>
              )}
              {showGemSkillPart(def) && (
                <select
                  className="min-w-0 max-w-full rounded border border-[#343b54] bg-[#121725] px-1 py-0.5 text-xs"
                  aria-label={uiText(locale, '技能阶段', 'Skill Part', '技能階段')}
                  title={uiText(locale, '选择技能伤害阶段', 'Select skill damage part', '選擇技能傷害階段')}
                  value={resolveEffectiveSkillPart(gemInst, group)}
                  onChange={(e) => {
                    const part = Number(e.target.value);
                    transformBuild((cur) =>
                      applyGemSkillPart(cur, group.id, gemInst.instanceId, part),
                    );
                  }}
                >
                  {def.parts!.map((part) => (
                    <option key={part.index} value={part.index}>
                      {localizeSkillPartLabel(def, part, locale)}
                    </option>
                  ))}
                </select>
              )}
              {showGemStageCount(def, gemInst, group) && (() => {
                const defaultMaxStages = getGemDefaultMaxStages(def);
                return (
                  <label
                    className="flex items-center gap-1 text-[10px] text-sky-300 font-mono"
                    title={
                      defaultMaxStages
                        ? uiText(
                            locale,
                            `蓄力层数（留空自动按满层 ${defaultMaxStages} 计算，也可手动输入 1–${defaultMaxStages} 覆盖）`,
                            `Channel stages (leave blank for auto max ${defaultMaxStages}, or enter 1–${defaultMaxStages} to override)`,
                            `蓄力層數（留空自動按滿層 ${defaultMaxStages} 計算，也可手動輸入 1–${defaultMaxStages} 覆寫）`,
                          )
                        : uiText(
                            locale,
                            '单次施放命中段数 / 蓄力层数（如回旋击多段连击；默认 1 为 PoB 单段基准）',
                            'Hits per attack / channel stages (e.g. Whirling Assault multi-strike; 1 = PoB single-hit baseline)',
                            '單次施放命中段數 / 蓄力層數（如迴旋擊多段連擊；預設 1 為 PoB 單段基準）',
                          )
                    }
                  >
                    {defaultMaxStages
                      ? uiText(locale, '层数', 'Stages', '層數')
                      : uiText(locale, '段数', 'Hits', '段數')}
                    <input
                      type="number"
                      min={1}
                      max={defaultMaxStages ?? 30}
                      placeholder={defaultMaxStages ? String(defaultMaxStages) : undefined}
                      value={defaultMaxStages ? (gemInst.stageCount ?? '') : (gemInst.stageCount ?? 1)}
                      onChange={(e) => {
                        const rawStr = e.target.value.trim();
                        if (defaultMaxStages && rawStr === '') {
                          updateGem(group.id, gemInst.instanceId, { stageCount: undefined });
                          return;
                        }
                        const cap = defaultMaxStages ?? 30;
                        const val = Math.max(1, Math.min(cap, Math.round(Number(rawStr) || 1)));
                        updateGem(group.id, gemInst.instanceId, {
                          stageCount: defaultMaxStages ? val : val <= 1 ? undefined : val,
                        });
                      }}
                      className="pob-input rounded w-11 px-1 py-0.5 text-center font-mono text-xs text-sky-300 placeholder:text-sky-400/70"
                    />
                  </label>
                );
              })()}
            </>
          );
          const spectreSelector = (def: GemDefinition, gemInst: GemInstance) => {
            const spectreKind = getSpectreSelectorKind(def);
            return spectreKind && (
              <SpectreCompanionSelector
                build={build}
                groupId={group.id}
                gemInst={gemInst}
                selectorKind={spectreKind}
                locale={locale}
                onSelectMonster={(monsterId) =>
                  transformBuild((cur) =>
                    applySpectreOrCompanionSelection(
                      cur,
                      group.id,
                      gemInst.instanceId,
                      monsterId,
                    ),
                  )
                }
                onSelectMinionSkill={(skillIndex) =>
                  transformBuild((cur) =>
                    applySpectreOrCompanionSkillSelection(
                      cur,
                      group.id,
                      gemInst.instanceId,
                      skillIndex,
                    ),
                  )
                }
              />
            );
          };
          const inspect = (def: GemDefinition, gemInst: GemInstance) => {
            setHoveredGemTooltip(null);
            setInspectTarget({
              gemId: def.id, level: gemInst.level, quality: gemInst.quality,
              targetGroupId: group.id, nonce: Date.now(),
            });
            setEngravingOpen(true);
          };
          const replace = (instanceId: string) => {
            setOptimizerGroupId(group.id);
            setOptimizerReplaceId(isOptimizerOpen && activeOptimizerReplaceId === instanceId ? '' : instanceId);
          };
          const itemLinks = hasPseudoLinksOrBonuses && group.slot && (
            <div
              data-testid="skill-group-pseudo-links"
              className="rounded-md border border-indigo-500/35 bg-indigo-950/15 px-2.5 py-2 space-y-1.5 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                <span className="font-semibold text-indigo-200 flex items-center gap-1 min-w-0">
                  <Sparkles className="w-3 h-3 text-indigo-300 shrink-0" />
                  <span className="truncate">
                    {uiText(
                      locale,
                      `装备自带辅助与插槽加成 — ${getSlotLabel(locale, group.slot)}${localizedSlotItemName ? ` (${localizedSlotItemName})` : ''}`,
                      `Built-in Item Supports & Socketed Bonuses — ${getSlotLabel(locale, group.slot)}${localizedSlotItemName ? ` (${localizedSlotItemName})` : ''}`,
                      `裝備自帶輔助與插槽加成 — ${getSlotLabel(locale, group.slot)}${localizedSlotItemName ? ` (${localizedSlotItemName})` : ''}`,
                    )}
                  </span>
                </span>
                <span className="text-[10px] font-mono text-emerald-300/90 shrink-0">
                  {uiText(locale, '已自动计入计算', 'Included in Calc', '已自動計入計算')}
                </span>
              </div>

              {(pseudoLinks.supports.length > 0 || pseudoLinks.squireBridgedSupports.length > 0) && (
                <div className="space-y-1">
                  {pseudoLinks.supports.map((sup, idx) => {
                    const supDef = getGemById(build.game, sup.gemId);
                    const canonicalSupId = supDef?.id ?? sup.gemId;
                    const supColor = supDef?.color ?? gemsCatalog.find((gem) => gem.id === canonicalSupId)?.color;
                    return (
                    <div
                      key={`${canonicalSupId}-${sup.level}-${idx}`}
                      data-testid="item-granted-support-row"
                      data-applied={sup.applied ? 'true' : 'false'}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1 text-xs min-w-0 ${
                        sup.applied
                          ? 'border-indigo-400/35 bg-[#0e1324]'
                          : 'border-[#252b3d] bg-[#0b0e17] opacity-70'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <GemIcon game={build.game} gemId={canonicalSupId} color={supColor} name={localizeText(sup.name, locale)} decorative size={24} />
                        <span className="px-1.5 py-0.5 rounded border border-indigo-400/40 bg-indigo-500/20 text-[10px] font-semibold text-indigo-200 shrink-0">
                          {uiText(locale, '装备自带', 'ITEM', '裝備自帶')}
                        </span>
                        <span className="font-semibold text-zinc-100 truncate">
                          {localizeText(sup.name, locale)}
                        </span>
                        <span className="font-mono text-[11px] text-amber-300 shrink-0">
                          Lv.{sup.level}
                        </span>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${
                          sup.applied
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-zinc-600/50 bg-zinc-800/50 text-zinc-400'
                        }`}
                      >
                        {sup.applied
                          ? uiText(locale, '已生效', 'Active', '已生效')
                          : sup.inactiveReason === 'higher_socketed'
                            ? uiText(locale, '已被更高等级覆盖', 'Superseded', '已被更高等級覆蓋')
                            : sup.inactiveReason === 'incompatible'
                              ? uiText(locale, '不兼容当前技能', 'Incompatible', '不相容當前技能')
                              : sup.inactiveReason === 'no_active'
                                ? uiText(locale, '无已启用主动技能', 'No active skill', '無已啟用主動技能')
                                : uiText(locale, '技能类型不匹配', 'Scope mismatch', '技能類型不符')}
                      </span>
                    </div>
                    );
                  })}

                  {pseudoLinks.squireBridgedSupports.map((sup, idx) => {
                    const supDef = getGemById(build.game, sup.gemId);
                    const canonicalSupId = supDef?.id ?? sup.gemId;
                    const supColor = supDef?.color ?? gemsCatalog.find((gem) => gem.id === canonicalSupId)?.color;
                    return (
                    <div
                      key={`squire-${canonicalSupId}-${idx}`}
                      data-testid="item-granted-support-row"
                      data-applied={sup.applied ? 'true' : 'false'}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1 text-xs min-w-0 ${
                        sup.applied
                          ? 'border-amber-400/35 bg-[#15121e]'
                          : 'border-[#252b3d] bg-[#0b0e17] opacity-70'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <GemIcon game={build.game} gemId={canonicalSupId} color={supColor} name={localizeText(sup.name, locale)} decorative size={24} />
                        <span className="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/20 text-[10px] font-semibold text-amber-200 shrink-0">
                          {uiText(locale, '侍从副手', 'SQUIRE', '侍從副手')}
                        </span>
                        <span className="font-semibold text-zinc-100 truncate">
                          {localizeText(sup.name, locale)}
                        </span>
                        <span className="font-mono text-[11px] text-amber-300 shrink-0">
                          Lv.{sup.level}
                          {sup.quality > 0 ? uiText(locale, ` 品质 ${sup.quality}%`, ` Q${sup.quality}%`, ` 品質 ${sup.quality}%`) : ''}
                        </span>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${
                          sup.applied
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-zinc-600/50 bg-zinc-800/50 text-zinc-400'
                        }`}
                      >
                        {sup.applied
                          ? uiText(locale, '已生效', 'Active', '已生效')
                          : sup.inactiveReason === 'higher_socketed'
                            ? uiText(locale, '已被更高等级覆盖', 'Superseded', '已被更高等級覆蓋')
                            : sup.inactiveReason === 'no_active'
                              ? uiText(locale, '无已启用主动技能', 'No active skill', '無已啟用主動技能')
                              : uiText(locale, '不兼容当前技能', 'Incompatible', '不相容當前技能')}
                      </span>
                    </div>
                    );
                  })}
                </div>
              )}

              {pseudoLinks.socketedBonusLines.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {pseudoLinks.socketedBonusLines.map((line) => (
                    <span
                      key={line}
                      data-testid="item-socketed-bonus-chip"
                      className="rounded border border-sky-500/35 bg-sky-950/25 px-2 py-0.5 text-[11px] text-sky-200 break-words max-w-full"
                    >
                      {localizeStatLine(line, locale, build.game)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
          const footer = (
            <div className="pt-1 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
                <GemSearchPicker
                  build={build}
                  groupId={group.id}
                  gemsCatalog={gemsCatalog}
                  locale={locale}
                  globalQuery={gemSearch}
                  hasActiveGem={hasActiveGemInGroup}
                  socketedSupports={socketedSupports}
                  supportAnalysis={supportAnalysis}
                  addRequest={pickerAddRequest?.groupId === group.id ? pickerAddRequest : null}
                  onConsumeAddRequest={(nonce) =>
                    setPickerAddRequest((cur) => (cur?.nonce === nonce ? null : cur))
                  }
                  onAddOrReplaceGem={(gem, replaceId) =>
                    transformBuild((cur) =>
                      applySupportGemAddOrReplace(cur, group.id, gem, replaceId),
                    )
                  }
                />
                <button
                  type="button"
                  data-testid="rank-supports-toggle-btn"
                  aria-pressed={isOptimizerOpen}
                  disabled={!hasActiveGemInGroup}
                  onClick={() => {
                    if (isOptimizerOpen) {
                      setOptimizerGroupId(null);
                      setOptimizerReplaceId('');
                    } else {
                      setOptimizerGroupId(group.id);
                    }
                  }}
                  className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold border shrink-0 cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed ${
                    isOptimizerOpen
                      ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                      : 'bg-[#161c2b] hover:bg-[#1e263a] border-emerald-500/35 text-emerald-300'
                  }`}
                >
                  {isOptimizerOpen && optimizerLoading ? (
                    <Loader2
                      data-testid="rank-supports-loading"
                      className="w-3.5 h-3.5 animate-spin text-emerald-300"
                    />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {uiText(locale, '按 DPS 排序辅助', 'Sort Supports by DPS', '按 DPS 排序輔助')}
                </button>
              </div>
              {gameView && presets}

              {isOptimizerOpen && (
                <div
                  data-testid="rank-supports-drawer"
                  className="rounded bg-[#0a0d14] border border-emerald-500/35 p-2.5 space-y-2 min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <div className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5 min-w-0">
                      <span className="truncate">
                        {activeOptimizerReplaceId
                          ? uiText(
                              locale,
                              '快速对比并一键替换辅助宝石',
                              'Quick Compare & One-Click Replace Support',
                              '快速對比並一鍵替換輔助寶石',
                            )
                          : uiText(
                              locale,
                              '按实时模拟 DPS 排序辅助宝石',
                              'Compatible Support Gems Sorted by Live DPS',
                              '按即時模擬 DPS 排序輔助寶石',
                            )}
                      </span>
                      {optimizerLoading && (
                        <span className="text-[10px] font-normal text-emerald-200/80 shrink-0">
                          {uiText(locale, '计算中…', 'Ranking…', '計算中…')}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-zinc-400 font-mono shrink-0">
                      {uiText(
                        locale,
                        `前 ${rankedSupports.length} 项`,
                        `Top ${rankedSupports.length}`,
                        `前 ${rankedSupports.length} 項`,
                      )}
                    </span>
                  </div>

                  {socketedSupports.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="text-[10px] text-zinc-400 shrink-0">
                        {uiText(locale, '对比模式:', 'Compare Mode:', '對比模式:')}
                      </span>
                      <select
                        data-testid="rank-supports-target-select"
                        value={activeOptimizerReplaceId}
                        onChange={(e) => setOptimizerReplaceId(e.target.value)}
                        className="pob-input flex-1 min-w-0 rounded px-2 py-0.5 text-xs"
                      >
                        <option value="">
                          {uiText(locale, '+ 一键添加新辅助宝石', '+ One-Click Add Support', '+ 一鍵新增輔助寶石')}
                        </option>
                        {socketedSupports.map(({ instance, def }) => (
                          <option key={instance.instanceId} value={instance.instanceId}>
                            {uiText(locale, '⇄ 替换: ', '⇄ Replace: ', '⇄ 替換: ')}
                            {localizeText(def.name, locale)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {rankedSupports.length === 0 ? (
                    <div className="text-[11px] text-zinc-500 py-1">
                      {optimizerLoading
                        ? uiText(locale, '正在后台模拟计算…', 'Simulating support gems in background…', '正在背景模擬計算…')
                        : uiText(
                            locale,
                            '未找到更高 DPS 增益的兼容辅助宝石',
                            'No compatible support gem with positive DPS gain found.',
                            '未找到更高 DPS 增益的相容輔助寶石',
                          )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {rankedSupports.map((rec) => {
                        const firstStat = getLocalizedGemStatLines(rec.gem, locale, build.game)[0];
                        return (
                          <button
                            key={rec.gem.id}
                            type="button"
                            data-testid="ranked-support-card"
                            data-gem-id={rec.gem.id}
                            onClick={() =>
                              transformBuild((cur) =>
                                applySupportGemAddOrReplace(
                                  cur,
                                  group.id,
                                  rec.gem,
                                  activeOptimizerReplaceId || undefined,
                                ),
                              )
                            }
                            className="flex items-center justify-between gap-2 rounded bg-[#111521] hover:bg-[#192033] border border-[#242c42] px-2.5 py-1.5 text-left text-xs cursor-pointer min-w-0 transition"
                          >
                            <GemIcon game={build.game} gemId={rec.gem.id} color={rec.gem.color} name={localizeText(rec.gem.name, locale)} decorative />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="font-semibold text-zinc-100 truncate">
                                {localizeText(rec.gem.name, locale)}
                              </div>
                              {firstStat && (
                                <div className="text-[10px] text-zinc-400 truncate">
                                  {firstStat}
                                </div>
                              )}
                              <CostDeltaPills
                                manaDelta={rec.manaCostDelta}
                                spiritDelta={rec.spiritCostDelta}
                                locale={locale}
                              />
                            </div>
                            <div className="flex flex-col items-end shrink-0">
                              <span
                                data-testid="ranked-support-dps-pct"
                                className="font-mono text-[11px] font-bold text-emerald-400"
                              >
                                +{rec.dpsDeltaPct.toFixed(1)}%
                              </span>
                              <span
                                data-testid="ranked-support-dps-abs"
                                className="font-mono text-[10px] text-emerald-300/80"
                              >
                                {formatSignedDps(rec.dpsDelta)} DPS
                              </span>
                              <span className="text-[9px] text-amber-200/80 font-medium">
                                {activeOptimizerReplaceId
                                  ? uiText(locale, '替换', 'Replace', '替換')
                                  : uiText(locale, '添加', 'Add', '新增')}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );

          if (gems) {
            return renderPoe2SkillGroupCard({
              locale, group, gems, groupSpirit, offence: calc.offence, dpsInfo, share, isMain,
              expandedDetails: expandedDetails === group.id,
              supportAnalysis, replacingId: isOptimizerOpen ? activeOptimizerReplaceId : '',
              nameEditor, badges: <>{activeSelector}{badges}</>, weaponSets: slotOrWeaponSets, actions,
              extras: <>{squireSummary}{itemLinks}</>, footer,
              displayGemTags, combatControls, fullManaHint, spectreSelector,
              toggleDetails: () => setExpandedDetails(current => current === group.id ? null : group.id),
              toggleGroup: () => toggleSkillGroup(group.id),
              update: (id, patch) => updateGem(group.id, id, patch),
              remove: id => removeGemFromGroup(group.id, id),
              replace,
              inspect,
              openAddPicker: category => setPickerAddRequest({
                groupId: group.id,
                category,
                nonce: ++pickerAddNonceRef.current,
              }),
              setTooltip: setHoveredGemTooltip,
            });
          }

          return (
            <div
              key={group.id}
              data-testid="skill-group-card"
              data-group-id={group.id}
              className={`pob-panel min-w-0 rounded-lg p-4 space-y-3 ${
                isMain ? 'border-[var(--hair)] shadow-[inset_0_1px_0_rgba(232,189,126,0.14)]' : ''
              }`}
            >
              {/* Group Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] pb-2.5">
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={group.enabled}
                    onChange={() => toggleSkillGroup(group.id)}
                    className="accent-[#6b7c96] w-4 h-4 cursor-pointer"
                  />
                  {nameEditor}
                  {badges}
                  {(() => {
                    const dps = dpsInfo?.dps;
                    if (dps === undefined) return null;
                    const tone = group.enabled
                      ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                      : 'bg-zinc-800/40 border-zinc-700 text-zinc-400';
                    return (
                      <div
                        data-testid="skill-group-dps-badge"
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-mono shrink-0 ${tone}`}
                        title={uiText(locale, '该技能组独立计算的总 DPS', 'Standalone total DPS for this skill group', '該技能組獨立計算的總 DPS')}
                      >
                        <Zap className="w-3 h-3 opacity-80" />
                        <span className="font-bold">{formatDps(dps)}</span>
                        <span className="text-[9px] opacity-70">DPS</span>
                        {share !== null && (
                          <span className="ml-0.5 pl-1 border-l border-current/30 text-[10px] font-semibold text-amber-200">
                            {share.toFixed(1)}%
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  {activeSelector}
                  {slotOrWeaponSets}
                  {actions}
                </div>
              </div>
              {presets}
              {squireSummary}
              {/* Gems List */}
              <div className="space-y-1.5">
                {group.gems.map((gemInst) => {
                  const def = gemsCatalog.find((g) => g.id === gemInst.gemId) ?? getGemById(build.game, gemInst.gemId, build.tree.treeVersion);
                  if (!def) return null;
                  const statLines = getLocalizedGemStatLines(def, locale, build.game);
                  const spectreKind = getSpectreSelectorKind(def);
                  const isBeingReplaced =
                    isOptimizerOpen && activeOptimizerReplaceId === gemInst.instanceId;
                  const supportStatus =
                    def.category === 'support'
                      ? supportAnalysis.socketedStatusByInstanceId.get(gemInst.instanceId)
                      : undefined;
                  const supportStatusBadge = supportStatus
                    ? formatSupportStatusBadge(supportStatus, locale, 'socketed')
                    : null;
                  const supportStatusTooltip = supportStatus
                    ? formatSupportStatusTooltip(supportStatus, locale)
                    : null;
                  const isSupportIncompatible = Boolean(
                    supportStatus && !supportStatus.typeCompatible,
                  );
                  const isSupportConflict = Boolean(
                    supportStatus && supportStatus.typeCompatible && !supportStatus.ok,
                  );

                  return (
                    <div
                      key={gemInst.instanceId}
                      data-testid="socketed-gem-row"
                      data-support-status={supportStatus?.kind}
                      className={`rounded bg-[#0c0e15] border px-2.5 py-2 text-xs min-w-0 ${
                        isBeingReplaced
                          ? 'border-cyan-400/60 ring-1 ring-cyan-400/30'
                          : isSupportIncompatible
                            ? 'border-rose-500/40 opacity-75'
                            : isSupportConflict
                              ? 'border-amber-500/40 opacity-85'
                              : 'border-[#212738]'
                      }`}
                    >
                      <div className="flex flex-wrap min-w-0 items-center justify-between gap-2">
                        <div className="flex flex-1 min-w-[10rem] items-center gap-2">
                          <input
                            type="checkbox"
                            checked={gemInst.enabled}
                            onChange={(e) =>
                              updateGem(group.id, gemInst.instanceId, { enabled: e.target.checked })
                            }
                            className="accent-[#6b7c96] cursor-pointer shrink-0"
                          />
                          <GemIcon game={build.game} gemId={def.id} color={def.color} name={localizeText(def.name, locale)} decorative />
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase shrink-0 ${
                              GEM_COLOR_BADGE[def.color] ?? GEM_COLOR_BADGE.white
                            }`}
                          >
                            {gemRoleBadgeText(def, locale)}
                          </span>
                          <div className="min-w-0 max-w-full flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 font-semibold text-zinc-100">
                              <span className="truncate min-w-0">{localizeText(def.name, locale)}</span>
                              {(() => {
                                const spiritRow = spiritRows.find(
                                  (row) =>
                                    row.groupId === group.id &&
                                    row.instanceId === gemInst.instanceId &&
                                    row.isSpiritSkill,
                                );
                                if (spiritRow) {
                                  return (
                                    <span
                                      className="text-[10px] text-amber-300 font-mono shrink-0"
                                      title={spiritSkillStatus(spiritRow, locale)}
                                    >
                                      {spiritSkillStatus(spiritRow, locale)}
                                    </span>
                                  );
                                }
                                const shownSpirit =
                                  gemInst.spiritReservationOverride ?? def.spiritReservation;
                                return shownSpirit && shownSpirit > 0 ? (
                                  <span className="text-[10px] text-amber-300 font-mono shrink-0">
                                    {def.category === 'support' ? `+${shownSpirit}` : shownSpirit}{' '}
                                    {uiText(locale, '精魂', 'Spirit', '精魂')}
                                  </span>
                                ) : null;
                              })()}
                              {def.manaReservationPct && (
                                <span className="text-[10px] text-blue-300 font-mono shrink-0">
                                  {def.manaReservationPct}% {uiText(locale, '魔力', 'Mana', '魔力')}
                                </span>
                              )}
                              {supportStatusBadge && (
                                <span
                                  data-testid="socketed-support-status-badge"
                                  data-support-status={supportStatus?.kind}
                                  title={supportStatusTooltip ?? undefined}
                                  className={`inline-flex items-center rounded border px-1.5 py-0 text-[10px] font-semibold shrink-0 max-w-full ${
                                    isSupportIncompatible
                                      ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
                                      : 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                                  }`}
                                >
                                  {supportStatusBadge}
                                </span>
                              )}
                            </div>
                            {statLines.length > 0 && (
                              <div className="text-[11px] text-zinc-400 break-words">
                                {statLines.join(' · ')}
                              </div>
                            )}
                            {displayGemTags(def.tags).length > 0 && (
                              <div className="flex flex-wrap min-w-0 max-w-full items-center gap-1 mt-0.5">
                                {displayGemTags(def.tags).map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-1 py-0 rounded text-[9px] font-mono uppercase tracking-wide bg-[#161c2b]/80 text-zinc-400 border border-[#262d42]"
                                  >
                                    {localizeGemTag(tag.charAt(0).toUpperCase() + tag.slice(1), locale)}
                                  </span>
                                ))}
                              </div>
                            )}
                            {fullManaHint(def, gemInst)}
                          </div>
                        </div>

                        <div className="flex flex-wrap min-w-0 max-w-full items-center gap-1.5">
                          {combatControls(def, gemInst)}
                          <label className="text-[10px] text-zinc-400">
                            {t(locale, 'skills.level')}
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={40}
                            value={gemInst.level}
                            onChange={(e) =>
                              updateGem(group.id, gemInst.instanceId, {
                                level: Math.max(1, Math.min(40, Math.trunc(Number(e.target.value)) || 1)),
                              })
                            }
                            className="pob-input rounded w-12 px-1.5 py-0.5 text-center font-mono text-xs"
                          />
                          <label className="text-[10px] text-zinc-400">
                            {t(locale, 'skills.quality')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={gemInst.quality}
                            onChange={(e) =>
                              updateGem(group.id, gemInst.instanceId, {
                                quality: Math.max(0, Math.min(100, Math.trunc(Number(e.target.value)) || 0)),
                              })
                            }
                            className="pob-input rounded w-12 px-1.5 py-0.5 text-center font-mono text-xs"
                          />
                          {def.category === 'active' && (() => {
                            const badge = resolveSkillGemQualityBadge(gemInst, calc.offence);
                            if (!badge) return null;
                            const { qualityBonus, effectiveQuality: effectiveQ } = badge;
                            return (
                              <span
                                data-testid="effective-gem-quality-badge"
                                title={uiText(
                                  locale,
                                  `已叠加升华/装备/雕像/辅助技能品质 +${qualityBonus}%，实际生效品质 ${effectiveQ}%`,
                                  `Effective quality ${effectiveQ}% (base ${gemInst.quality}% + ${qualityBonus}% from Ascendancy / gear / idols / supports)`,
                                  `已疊加昇華/裝備/雕像/輔助技能品質 +${qualityBonus}%，實際生效品質 ${effectiveQ}%`,
                                )}
                                className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-mono text-emerald-300 tabular-nums whitespace-nowrap"
                              >
                                +{qualityBonus}% → {effectiveQ}%
                              </span>
                            );
                          })()}
                          {def.category === 'support' && hasActiveGemInGroup && (
                            <button
                              type="button"
                              data-testid="quick-replace-support-btn"
                              onClick={() => replace(gemInst.instanceId)}
                              title={uiText(
                                locale,
                                '按 DPS 对比并一键替换此辅助宝石',
                                'Compare & one-click replace this support gem by DPS',
                                '按 DPS 對比並一鍵替換此輔助寶石',
                              )}
                              className={`p-1 rounded transition cursor-pointer ${
                                isBeingReplaced
                                  ? 'text-cyan-200 bg-cyan-500/20'
                                  : 'text-zinc-400 hover:text-cyan-300'
                              }`}
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid={GEM_ENGRAVING_TEST_IDS.inspectSocketedBtn}
                            data-gem-id={def.id}
                            title={uiText(locale, '查看技能详细说明', 'View skill details', '查看技能詳細說明')}
                            onClick={() => inspect(def, gemInst)}
                            className="p-1 rounded text-zinc-400 hover:text-amber-200 cursor-pointer"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeGemFromGroup(group.id, gemInst.instanceId)}
                            className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {spectreSelector(def, gemInst)}
                      {spectreKind === 'poe1-spectre' &&
                        group.gems.find((g) => /^poe1_raisespectre/i.test(g.gemId))?.instanceId ===
                          gemInst.instanceId && (
                          <Poe1SpectreBuffsPanel
                            build={build}
                            locale={locale}
                            onTransformBuild={transformBuild}
                            compact
                          />
                        )}
                      {build.game === 'poe1' &&
                        /^poe1_animateguardian/i.test(gemInst.gemId) &&
                        group.gems.find((g) => /^poe1_animateguardian/i.test(g.gemId))?.instanceId ===
                          gemInst.instanceId && (
                          <Poe1AnimateGuardianPanel
                            build={build}
                            locale={locale}
                            onTransformBuild={transformBuild}
                            compact
                          />
                        )}
                    </div>
                  );
                })}
                {itemLinks}
              </div>
              {footer}
            </div>
          );
        })}
      </div>
      {gameView && hoveredGemTooltip && <Poe2GemTooltipPortal {...hoveredGemTooltip} />}
    </div>
  );
}
