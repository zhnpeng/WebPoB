import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  Loader2,
  Minus,
  Plus,
  Search,
  Shield,
  Sparkles,
  Star,
  Swords,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { isPoe2SquireGem, type CalcAllySummary, type DamageType, type Locale } from '@webpob/core';
import {
  getGemById,
  getLocalizedBaseName,
  getLocalizedUniqueName,
  getSpectreCompanionCatalog,
  getUniquesForGame,
  hasOfficialPoe2SpectresLoaded,
  loadOfficialPoe2Spectres,
  loadOfficialUniques,
  type SpectreCompanionEntry,
} from '@webpob/data';
import { getSlotLabel, localizeStatLine, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import {
  addPartyBuffLinesToBuild,
  clearPartyBuffsInBuild,
  formatAllyKindLabel,
  formatAllyNumber,
  formatAllyOriginLabel,
  formatPartyModSummary,
  localizeCleanText,
  resetAllyInPresenceToAutoInBuild,
  resolveAllyPresenceUiState,
  resolveMonsterDisplayName,
  resolveWorkspaceAllies,
  selectAllyMinionSkillIndexInBuild,
  selectAllyMountedSkillPartInBuild,
  selectAllyMonsterInBuild,
  setAllyAsMainSkillInBuild,
  setNearbyAlliesCountInBuild,
  stripPoEMarkup,
  toggleAllyFullDpsInBuild,
  toggleAllyInPresenceInBuild,
  updateAllyCountInBuild,
} from '../utils/alliesWorkspace';
import { localizeSkillPartLabel } from '../utils/combatControls';
import { searchPoe2SpectreCatalog, type Poe2SpectreScopeFilter } from '../utils/poe2/poe2SpectrePicker';
import { hasAnimateGuardianGem, hasRaiseSpectreGem } from '../utils/skillsDpsAndSpectre';
import { Poe1SpectreBuffsPanel } from './Poe1SpectreBuffsPanel';
import { Poe1AnimateGuardianPanel } from './Poe1AnimateGuardianPanel';

const DAMAGE_TYPES: readonly DamageType[] = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'];

const DAMAGE_TYPE_META: Record<
  DamageType,
  { zhCn: string; en: string; zhTw: string; colorClass: string }
> = {
  Physical: { zhCn: '物理', en: 'Physical', zhTw: '物理', colorClass: 'text-zinc-200' },
  Fire: { zhCn: '火焰', en: 'Fire', zhTw: '火焰', colorClass: 'text-orange-300' },
  Cold: { zhCn: '冰霜', en: 'Cold', zhTw: '冰冷', colorClass: 'text-sky-300' },
  Lightning: { zhCn: '闪电', en: 'Lightning', zhTw: '閃電', colorClass: 'text-yellow-300' },
  Chaos: { zhCn: '混沌', en: 'Chaos', zhTw: '混沌', colorClass: 'text-fuchsia-300' },
};

function formatPercent(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '0%';
  return `${decimals > 0 ? value.toFixed(decimals) : Math.round(value)}%`;
}

interface MonsterPickerModalProps {
  kind: 'spectre' | 'beast';
  selectedMonsterId?: string;
  locale: Locale;
  onSelect: (monsterId: string) => void;
  onClose: () => void;
}

function Poe2MonsterPickerModal({
  kind,
  selectedMonsterId,
  locale,
  onSelect,
  onClose,
}: MonsterPickerModalProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Poe2SpectreScopeFilter>('recommended');
  const [loading, setLoading] = useState(!hasOfficialPoe2SpectresLoaded());
  const [catalogRevision, setCatalogRevision] = useState(0);

  useEffect(() => {
    if (hasOfficialPoe2SpectresLoaded()) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void loadOfficialPoe2Spectres('/data')
      .catch(() => 0)
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setCatalogRevision((v) => v + 1);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectorKind = kind === 'beast' ? 'poe2-companion' : 'poe2-spectre';
  const searchResult = useMemo(() => {
    void catalogRevision;
    const catalog = getSpectreCompanionCatalog('poe2');
    return searchPoe2SpectreCatalog({
      selectorKind,
      query,
      scope: query.trim() ? 'all' : scope,
      locale,
      catalog,
    });
  }, [selectorKind, query, scope, locale, catalogRevision]);

  const displayedItems = searchResult.items.slice(0, 80);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          kind === 'beast'
            ? uiText(locale, '选择驯服野兽伙伴', 'Select Tamed Beast Companion', '選擇馴服野獸夥伴')
            : uiText(locale, '选择灵体怪物', 'Select Spectre Monster', '選擇幽魂怪物')
        }
        data-testid="ally-monster-picker-modal"
        className="pob-panel w-full max-w-2xl max-h-[82vh] rounded-lg border border-amber-500/35 bg-[#0e1320] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#242c42]">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-amber-200 truncate">
              {kind === 'beast'
                ? uiText(locale, '选择野兽伙伴', 'Select Beast Companion', '選擇野獸夥伴')
                : uiText(locale, '选择灵体怪物', 'Select Spectre', '選擇幽魂')}
            </h3>
            <p className="text-[11px] text-zinc-400">
              {uiText(
                locale,
                `共 ${searchResult.totalEligible} 个可选目标（常用推荐 ${searchResult.recommendedCount} 个）`,
                `${searchResult.totalEligible} eligible targets (${searchResult.recommendedCount} recommended)`,
                `共 ${searchResult.totalEligible} 個可選目標（常用推薦 ${searchResult.recommendedCount} 個）`,
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={uiText(locale, '关闭窗口', 'Close dialog', '關閉視窗')}
            className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-[#1a2236] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 border-b border-[#1e2538] flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="ally-monster-picker-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                kind === 'beast'
                  ? uiText(locale, '搜索野兽名称、技能或词缀…', 'Search beast name, skill, or aura…', '搜尋野獸名稱、技能或詞綴…')
                  : uiText(locale, '搜索灵体名称、技能或出处…', 'Search spectre name, skill, or zone…', '搜尋幽魂名稱、技能或出處…')
              }
              className="pob-input w-full rounded pl-8 pr-7 py-1.5 text-xs"
              autoFocus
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
          <div className="inline-flex rounded border border-[#26304a] bg-[#0a0f1a] p-0.5 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setScope('recommended')}
              className={`px-2 py-1 rounded cursor-pointer transition ${
                scope === 'recommended' && !query.trim()
                  ? 'bg-amber-500/20 text-amber-200 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(locale, '推荐', 'Recommended', '推薦')}
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-2 py-1 rounded cursor-pointer transition ${
                scope === 'all' || Boolean(query.trim())
                  ? 'bg-amber-500/20 text-amber-200 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {uiText(locale, '全部', 'All', '全部')}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5 min-h-[200px]">
          {loading && displayedItems.length === 0 ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>{uiText(locale, '正在加载怪物图鉴…', 'Loading monster catalog…', '正在載入怪物圖鑑…')}</span>
            </div>
          ) : displayedItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              {uiText(locale, '未找到匹配的怪物', 'No matching monsters found.', '未找到匹配的怪物')}
            </div>
          ) : (
            displayedItems.map((entry: SpectreCompanionEntry) => {
              const isSelected = selectedMonsterId === entry.id;
              const spiritCost =
                kind === 'beast' ? entry.poe2CompanionSpiritPct : entry.poe2SpectreSpirit;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    onSelect(entry.id);
                    onClose();
                  }}
                  className={`w-full text-left rounded-md border px-3 py-2 transition cursor-pointer flex items-start justify-between gap-2 ${
                    isSelected
                      ? 'border-amber-400/60 bg-amber-500/15 text-amber-100'
                      : 'border-[#1f273c] bg-[#0b101b] hover:border-[#324064] hover:bg-[#12192b] text-zinc-200'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold truncate">
                        {localizeCleanText(entry.name, locale)}
                      </span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 break-words">
                      {localizeCleanText(entry.summary, locale)}
                    </p>
                  </div>
                  {typeof spiritCost === 'number' && spiritCost > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-[10px] font-mono text-cyan-200 shrink-0">
                      {kind === 'beast'
                        ? uiText(locale, `${spiritCost}% 精魂`, `${spiritCost}% Spirit`, `${spiritCost}% 精魂`)
                        : uiText(locale, `${spiritCost} 精魂`, `${spiritCost} Spirit`, `${spiritCost} 精魂`)}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function AlliesTab() {
  const { locale, build, calc, setActiveTab, transformBuild } = useWebPobStore();
  const allies = useMemo(() => resolveWorkspaceAllies(build, calc), [build, calc]);
  const presence = useMemo(() => resolveAllyPresenceUiState(build, calc), [build, calc]);
  const [selectedAllyId, setSelectedAllyId] = useState<string>('');
  const [partyPanelOpen, setPartyPanelOpen] = useState(false);
  const [partyDraft, setPartyDraft] = useState('');
  const [partyFeedback, setPartyFeedback] = useState<string | null>(null);
  const [pickerAllyId, setPickerAllyId] = useState<string | null>(null);
  const [, setUniquesRevision] = useState(0);
  const needsUniques = locale !== 'en' && allies.some(ally => ally.sourceKind === 'item') &&
    getUniquesForGame(build.game).length === 0;

  useEffect(() => {
    if (!needsUniques) return;
    let cancelled = false;
    void loadOfficialUniques(build.game).then(count => {
      if (count && !cancelled) setUniquesRevision(revision => revision + 1);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [build.game, needsUniques]);

  const selectedAlly = useMemo(() => {
    if (allies.length === 0) return null;
    return allies.find((a) => a.id === selectedAllyId) ?? allies[0] ?? null;
  }, [allies, selectedAllyId]);

  const pickerAlly = useMemo(
    () => (pickerAllyId ? allies.find((a) => a.id === pickerAllyId) ?? null : null),
    [allies, pickerAllyId],
  );

  const totalUnits = useMemo(
    () => allies.reduce((sum, a) => sum + Math.max(0, a.activeCount || 0), 0),
    [allies],
  );
  const totalArmyDps = useMemo(() => {
    if (!allies.length) return 0;
    if (typeof calc.alliesArmyDps === 'number') return calc.alliesArmyDps;
    return allies.reduce((sum, a) => sum + Math.max(0, a.totalDps || 0), 0);
  }, [allies, calc.alliesArmyDps]);
  const fullDpsContribution = useMemo(() => {
    const included = allies.filter(ally => ally.includeInFullDps);
    if (!included.length) return 0;
    if (typeof calc.alliesFullDps === 'number') return calc.alliesFullDps;
    const breakdown = calc.offence.fullDpsBreakdown;
    if (!breakdown?.length) {
      return included.reduce((sum, ally) => sum + Math.max(0, ally.totalDps || 0), 0);
    }
    // PoE 2 can include player skills and summons from the same group.
    const matching = breakdown.filter(entry => included.some(ally =>
      ally.groupId === entry.groupId && ally.name.en === entry.skillName.en));
    // Only the aggregate applies shared ailment caps and multipliers across groups.
    if (matching.length === breakdown.length && calc.offence.fullDps != null) return calc.offence.fullDps;
    return matching.reduce((sum, entry) => sum + entry.dps, 0);
  }, [allies, calc.alliesFullDps, calc.offence]);

  const partyMods = build.config.importedPartyMods ?? [];
  const poe1SpectrePresence = useMemo(
    () => (build.game === 'poe1' ? hasRaiseSpectreGem(build) : { hasAny: false, hasEnabled: false }),
    [build],
  );
  const poe1AgPresence = useMemo(
    () => (build.game === 'poe1' ? hasAnimateGuardianGem(build) : { hasAny: false, hasEnabled: false }),
    [build],
  );

  const handleAddPartyBuffs = () => {
    const res = addPartyBuffLinesToBuild(build, partyDraft);
    if (res.addedCount > 0) {
      transformBuild((cur) => addPartyBuffLinesToBuild(cur, partyDraft).build);
      setPartyDraft(res.unrecognizedLines.join('\n'));
      setPartyFeedback(
        res.unrecognizedLines.length > 0
          ? uiText(
              locale,
              `已添加 ${res.addedCount} 条队友词缀（${res.unrecognizedLines.length} 行未识别，已保留在输入框）`,
              `Added ${res.addedCount} party modifiers (${res.unrecognizedLines.length} unrecognized lines kept).`,
              `已新增 ${res.addedCount} 條隊友詞綴（${res.unrecognizedLines.length} 行未識別，已保留在輸入框）`,
            )
          : uiText(
              locale,
              `已成功添加 ${res.addedCount} 条队友词缀`,
              `Added ${res.addedCount} party modifiers.`,
              `已成功新增 ${res.addedCount} 條隊友詞綴`,
            ),
      );
    } else if (partyDraft.trim()) {
      setPartyFeedback(
        uiText(
          locale,
          '未能解析输入的词缀，请尝试标准游戏词缀格式（支持中英文）。',
          'Could not parse modifier lines. Try standard PoE modifier text (EN or ZH).',
          '未能解析輸入的詞綴，請嘗試標準遊戲詞綴格式（支援中英文）。',
        ),
      );
    }
  };

  const renderDetailCard = (ally: CalcAllySummary) => {
    const isSquire = build.game === 'poe2' && isPoe2SquireGem({ gemId: ally.gemId, nameSpec: ally.name.en });
    const originText = formatAllyOriginLabel(build, ally, locale);
    const unitCount = uiText(
      locale, `${ally.activeCount} 只`, `${ally.activeCount} ${ally.activeCount === 1 ? 'unit' : 'units'}`, `${ally.activeCount} 隻`,
    );
    const setCount = (count: number) =>
      transformBuild((cur) => updateAllyCountInBuild(cur, ally, count));
    const monsterName = resolveMonsterDisplayName(
      build.game,
      ally.selectedMonsterId,
      ally.selectedMonsterName,
      locale,
    );
    const hasNonZeroDamageTypes = DAMAGE_TYPES.some(
      (dt) => (ally.damageByType?.[dt]?.average ?? 0) > 0,
    );
    const showDotRows =
      ally.dotDps > 0 || ally.igniteDps > 0 || ally.bleedDps > 0 || ally.poisonDps > 0;
    const attributes = [
      { label: uiText(locale, '力量', 'Str', '力量'), value: ally.str, color: 'text-rose-200' },
      { label: uiText(locale, '敏捷', 'Dex', '敏捷'), value: ally.dex, color: 'text-emerald-200' },
      { label: uiText(locale, '智慧', 'Int', '智慧'), value: ally.int, color: 'text-sky-200' },
    ];
    const maxCharges = [
      { label: uiText(locale, '暴击球', 'Power', '暴擊球'), value: ally.maxPowerCharges },
      { label: uiText(locale, '狂怒球', 'Frenzy', '狂怒球'), value: ally.maxFrenzyCharges },
      { label: uiText(locale, '耐力球', 'Endurance', '耐力球'), value: ally.maxEnduranceCharges },
    ];

    return (
      <section
        data-testid="ally-detail-card"
        className="pob-panel rounded-lg border border-[#242c42] p-3.5 md:p-4 space-y-3.5 min-w-0"
      >
        {/* Detail Header & Interactive Controls */}
        <div className="flex flex-col gap-3 pb-3 border-b border-[#22293e] min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <h2 className="text-base font-bold text-zinc-100 break-words">
                  {localizeCleanText(ally.name, locale)}
                </h2>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 border border-amber-400/35 text-amber-200 shrink-0">
                  {formatAllyKindLabel(ally.kind, locale, ally)}
                </span>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#141a2b] border border-[#28324e] text-zinc-300 shrink-0">
                  Lv.{ally.level}
                </span>
                {ally.effectiveLevel !== ally.level && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 shrink-0">
                    {uiText(
                      locale,
                      `有效等级 ${ally.effectiveLevel}`,
                      `Eff. Lv.${ally.effectiveLevel}`,
                      `有效等級 ${ally.effectiveLevel}`,
                    )}
                  </span>
                )}
                {typeof ally.actorLevel === 'number' && ally.actorLevel > 0 && (
                  <span
                    data-testid="ally-actor-level-badge"
                    className="shrink-0 rounded border border-violet-400/35 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-200"
                  >
                    {isSquire ? uiText(locale, '侍从', 'Squire', '侍從') : uiText(locale, '实体', 'Actor', '實體')}
                    {` Lv.${ally.actorLevel}`}
                  </span>
                )}
                {ally.quality > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-sky-500/15 border border-sky-400/35 text-sky-200 shrink-0">
                    +{ally.quality}%
                  </span>
                )}
                {typeof ally.spiritReserved === 'number' && ally.spiritReserved > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 shrink-0">
                    {uiText(
                      locale,
                      `保留 ${ally.spiritReserved} 精魂`,
                      `${ally.spiritReserved} Spirit`,
                      `保留 ${ally.spiritReserved} 精魂`,
                    )}
                  </span>
                )}
                {typeof ally.manaReservedPct === 'number' && ally.manaReservedPct > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-blue-500/15 border border-blue-400/35 text-blue-200 shrink-0">
                    {uiText(
                      locale,
                      `保留 ${ally.manaReservedPct}% 魔力`,
                      `${ally.manaReservedPct}% Mana`,
                      `保留 ${ally.manaReservedPct}% 魔力`,
                    )}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 min-w-0">
                {monsterName && (
                  <span className="text-cyan-200 font-medium break-words">
                    {ally.monsterPickerKind === 'beast'
                      ? uiText(locale, `已驯服野兽：${monsterName}`, `Beast: ${monsterName}`, `已馴服野獸：${monsterName}`)
                      : uiText(locale, `已绑定灵体：${monsterName}`, `Spectre: ${monsterName}`, `已綁定幽魂：${monsterName}`)}
                  </span>
                )}
                {originText && (
                  <span className="px-1.5 py-0.5 rounded bg-[#121828] border border-[#25304a] text-zinc-300 break-words">
                    {originText}
                  </span>
                )}
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2 sm:w-auto">
              {/* Count stepper */}
              <div className="inline-flex items-center gap-1 rounded-md border border-[#28324e] bg-[#0b101c] px-1.5 py-1">
                <span className="text-[10px] text-zinc-400 px-1 whitespace-nowrap">
                  {uiText(locale, '数量', 'Count', '數量')}
                </span>
                <button
                  type="button"
                  aria-label={uiText(locale, '减少数量', 'Decrease count', '減少數量')}
                  onClick={() => setCount(ally.activeCount - 1)}
                  className="p-1 rounded hover:bg-[#1a2236] text-zinc-300 cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="number"
                  data-testid="ally-count-input"
                  aria-label={uiText(locale, '友军数量', 'Ally count', '友軍數量')}
                  min={1}
                  max={ally.maxCount ?? 100}
                  value={ally.activeCount}
                  onChange={(e) => setCount(e.currentTarget.valueAsNumber)}
                  className="pob-input w-12 rounded px-1 py-0.5 text-center text-xs font-mono text-zinc-100"
                />
                <button
                  type="button"
                  aria-label={uiText(locale, '增加数量', 'Increase count', '增加數量')}
                  disabled={ally.activeCount >= (ally.maxCount ?? 100)}
                  onClick={() => setCount(ally.activeCount + 1)}
                  className="p-1 rounded hover:bg-[#1a2236] text-zinc-300 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="w-3 h-3" />
                </button>
                {typeof ally.maxCount === 'number' && ally.maxCount > 0 && (
                  <span className="text-[11px] font-mono text-zinc-400 px-1 whitespace-nowrap">
                    / {ally.maxCount}
                  </span>
                )}
                {typeof ally.maxCount === 'number' &&
                  ally.maxCount > 0 &&
                  ally.activeCount !== ally.maxCount && (
                    <button
                      type="button"
                      data-testid="ally-use-max-btn"
                      onClick={() => setCount(ally.maxCount!)}
                      className="ml-0.5 rounded border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 cursor-pointer whitespace-nowrap"
                    >
                      {uiText(locale, '使用上限', 'Use Max', '使用上限')}
                    </button>
                  )}
              </div>

              <label className="inline-flex items-center gap-1.5 rounded-md border border-[#28324e] bg-[#0b101c] px-2.5 py-1.5 text-xs text-zinc-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="ally-include-full-dps"
                  checked={ally.includeInFullDps}
                  onChange={(e) =>
                    transformBuild((cur) =>
                      toggleAllyFullDpsInBuild(cur, ally, e.target.checked),
                    )
                  }
                  className="accent-amber-500"
                />
                <span className="whitespace-nowrap">
                  {uiText(locale, '计入完整 DPS', 'Include in Full DPS', '計入完整 DPS')}
                </span>
              </label>

              <button
                type="button"
                data-testid="ally-set-main-skill"
                onClick={() => transformBuild((cur) => setAllyAsMainSkillInBuild(cur, ally))}
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-semibold cursor-pointer transition whitespace-nowrap ${
                  ally.isMainSkill
                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                    : 'border-[#28324e] bg-[#101626] hover:border-amber-400/40 text-zinc-300 hover:text-amber-100'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${ally.isMainSkill ? 'fill-amber-300 text-amber-300' : ''}`} />
                <span>
                  {ally.isMainSkill
                    ? uiText(locale, '当前主技能', 'Main Skill', '目前主技能')
                    : uiText(locale, '设为主技能', 'Set Main Skill', '設為主技能')}
                </span>
              </button>
            </div>
          </div>

          {/* Inline PoE 2 Spectre / Beast Picker & Monster Skill Selector */}
          {build.game === 'poe2' && (ally.monsterPickerKind === 'spectre' || ally.monsterPickerKind === 'beast') && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-cyan-500/30 bg-cyan-950/15 px-2.5 py-2 min-w-0">
              <button
                type="button"
                data-testid="ally-monster-picker-btn"
                onClick={() => setPickerAllyId(ally.id)}
                className="inline-flex items-center gap-1.5 rounded border border-cyan-400/45 bg-cyan-500/20 hover:bg-cyan-500/30 px-2.5 py-1 text-xs font-semibold text-cyan-100 cursor-pointer whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                <span>
                  {ally.monsterPickerKind === 'beast'
                    ? uiText(locale, '选择野兽', 'Select Beast', '選擇野獸')
                    : uiText(locale, '选择灵体', 'Select Spectre', '選擇幽魂')}
                </span>
              </button>

              {ally.minionSkills && ally.minionSkills.length > 1 && (
                <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 min-w-0">
                  <span className="text-[11px] text-zinc-400 whitespace-nowrap">
                    {uiText(locale, '怪物技能', 'Monster Skill', '怪物技能')}
                  </span>
                  <select
                    data-testid="ally-monster-skill-select"
                    value={ally.minionSkillIndex ?? 1}
                    onChange={(e) =>
                      transformBuild((cur) =>
                        selectAllyMinionSkillIndexInBuild(cur, ally, Number(e.target.value) || 1),
                      )
                    }
                    className="pob-input rounded px-2 py-1 text-xs max-w-full"
                  >
                    {ally.minionSkills.map((sk) => (
                      <option key={`${sk.index}-${sk.id}`} value={sk.index}>
                        {localizeCleanText(sk.label, locale)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {/* Inline PoE 2 Summon Squire Gear & Attack Skill Status */}
          {isSquire && (() => {
            const squireWeapon = build.items[build.equipped['Squire Weapon 1'] ?? ''];
            const squireWeaponLabel = squireWeapon
              ? (() => {
                  const explicit = (locale === 'zh-TW' ? squireWeapon.nameZhTw : squireWeapon.nameZh)?.trim();
                  if (locale !== 'en' && explicit) return stripPoEMarkup(explicit);
                  if (locale !== 'en' && squireWeapon.rarity === 'UNIQUE' && squireWeapon.name?.trim()) {
                    return stripPoEMarkup(getLocalizedUniqueName(squireWeapon.name.trim(), locale, 'poe2'));
                  }
                  const base = squireWeapon.baseName || squireWeapon.name || '';
                  return locale === 'en' ? stripPoEMarkup(squireWeapon.name || base) : stripPoEMarkup(getLocalizedBaseName(base, locale, 'poe2'));
                })()
              : uiText(
                  locale,
                  '未装备（角色导入不含侍从装备，请前往装备页配置武器并在技能页镶嵌侍从攻击技能）',
                  'Empty (character imports omit Squire gear; equip Squire Weapon 1 in Items and socket an Attack skill in Skills)',
                  '未裝備（角色匯入不含侍從裝備，請前往裝備頁設定武器並於技能頁鑲嵌侍從攻擊技能）',
                );
            const gems = build.skills.find((group) => group.id === ally.groupId)?.gems ?? [];
            const mountedGem = gems.find((gem) => gem.enabled && gem.instanceId === ally.mountedSkillGemInstanceId)
              ?? gems.find((gem) => gem.enabled && gem.gemId === ally.mountedSkillGemId);
            const gemId = mountedGem?.gemId ?? ally.mountedSkillGemId;
            const mountedDef = gemId ? getGemById('poe2', gemId, build.tree.treeVersion) : undefined;
            const mountedLevel = ally.mountedSkillEffectiveLevel
              ?? (mountedGem && calc.offence.mainSkillGemInstanceId === mountedGem.instanceId
                ? calc.offence.mainSkillLevel ?? mountedGem.level
                : mountedGem?.level);
            const mountedName = localizeCleanText(ally.mountedSkillName, locale);
            const localizedName = locale === 'en' || /\p{Script=Han}/u.test(mountedName)
              ? mountedName
              : localizeCleanText(mountedDef?.name, locale);
            const skillLabel = locale === 'en' || /\p{Script=Han}/u.test(localizedName)
              ? localizedName
              : uiText(locale, '未知技能', 'Unknown Skill', '未知技能');
            const selectedPart = mountedGem?.skillPart ?? ally.mountedSkillPartIndex ?? 1;
            return (
              <div
                data-testid="ally-squire-gear-bar"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-950/15 px-2.5 py-2 text-xs min-w-0"
              >
                <span className="min-w-0 flex-1 basis-48 text-zinc-300 break-words">
                  {getSlotLabel(locale, 'Squire Weapon 1')} · <span className={squireWeapon ? 'text-amber-200 font-semibold' : 'text-zinc-400'}>{squireWeaponLabel}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('items')}
                  className="inline-flex max-w-full items-center gap-1 rounded border border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer"
                >
                  <span className="min-w-0 break-words">{uiText(locale, '前往装备页配置侍从装备', 'Configure Squire Gear in Items', '前往裝備頁設定侍從裝備')}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </button>
                {(ally.mountedSkillName || (ally.mountedSkillParts?.length ?? 0) > 1) && (
                  <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-2 border-t border-amber-500/20 pt-2">
                    {ally.mountedSkillName && (
                      <div className="min-w-0 break-words text-zinc-300">
                        {uiText(locale, '挂载技能：', 'Mounted Skill: ', '掛載技能：')}
                        <strong className="text-amber-200">{skillLabel}</strong>
                        {mountedLevel !== undefined && <span className="ml-1.5 font-mono text-zinc-400">Lv.{mountedLevel}</span>}
                      </div>
                    )}
                    {ally.mountedSkillParts && ally.mountedSkillParts.length > 1 && (
                      <div
                        role="group"
                        aria-label={uiText(locale, '挂载技能部分', 'Mounted Skill Part', '掛載技能部分')}
                        data-testid="ally-squire-skill-part-switcher"
                        className="flex min-w-0 flex-wrap gap-1 rounded-lg bg-[#0b101c] p-0.5"
                      >
                        {ally.mountedSkillParts.map((part) => {
                          const isSelected = part.index === selectedPart;
                          let label = localizeCleanText(part.label, locale);
                          if (locale !== 'en' && !/\p{Script=Han}/u.test(label)) {
                            const defPart = { index: part.index, name: stripPoEMarkup(part.label.en) };
                            if (mountedDef) label = stripPoEMarkup(localizeSkillPartLabel(mountedDef, defPart, locale));
                            if (!/\p{Script=Han}/u.test(label)) label = `部分 ${part.index}`;
                          }
                          return (
                            <button
                              key={part.index}
                              type="button"
                              data-testid={`ally-squire-part-btn-${part.index}`}
                              aria-pressed={isSelected}
                              onClick={() => transformBuild((cur) => selectAllyMountedSkillPartInBuild(cur, ally, part.index))}
                              className={`min-w-0 max-w-full cursor-pointer break-words rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                                isSelected
                                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                                  : 'border-transparent text-zinc-300 hover:border-amber-500/30 hover:text-amber-100'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Monster Mods / Beast Characteristics */}
          {ally.monsterMods && ally.monsterMods.length > 0 && (
            <div className="rounded-md border border-[#242e47] bg-[#0b101c] px-2.5 py-2 space-y-1 min-w-0">
              <div className="text-[11px] font-semibold text-cyan-200">
                {uiText(locale, '怪物词缀 / 野兽特性', 'Monster Modifiers / Beast Traits', '怪物詞綴／野獸特性')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ally.monsterMods.map((modLine, idx) => (
                  <span
                    key={`${idx}-${modLine}`}
                    className="rounded border border-cyan-500/25 bg-cyan-500/10 px-2 py-0.5 text-[11px] text-cyan-100 break-words"
                  >
                    {stripPoEMarkup(localizeStatLine(modLine, locale, build.game))}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 5-Card Core KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 min-w-0">
          <div className="rounded-md border border-amber-500/30 bg-[#0d1220] px-2.5 py-2 min-w-0">
            <div className="text-[10px] text-zinc-400">
              {uiText(locale, '综合 DPS', 'Total DPS', '綜合 DPS')}
            </div>
            <div className="text-sm font-bold font-mono text-amber-300 mt-0.5 truncate">
              {formatAllyNumber(ally.totalDps)}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 mt-0.5 truncate">
              {uiText(
                locale,
                `单只 ${formatAllyNumber(ally.perUnitDps)} · 共 ${unitCount}`,
                `${formatAllyNumber(ally.perUnitDps)} each · ${unitCount}`,
                `單隻 ${formatAllyNumber(ally.perUnitDps)} · 共 ${unitCount}`,
              )}
            </div>
          </div>

          <div className="rounded-md border border-rose-500/25 bg-[#0d1220] px-2.5 py-2 min-w-0">
            <div className="text-[10px] text-zinc-400">
              {uiText(locale, '最大生命', 'Maximum Life', '最大生命')}
            </div>
            <div className="text-sm font-bold font-mono text-rose-300 mt-0.5 truncate">
              {formatAllyNumber(ally.life)}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 mt-0.5 truncate">
              {(() => {
                const regenDecimals =
                  ally.lifeRegen > 0 &&
                  (ally.lifeRegen < 10 || Math.abs(ally.lifeRegen - Math.round(ally.lifeRegen)) >= 0.05)
                    ? 1
                    : 0;
                const formattedRegen = formatAllyNumber(ally.lifeRegen, regenDecimals);
                return uiText(
                  locale,
                  `秒回 ${formattedRegen}/s`,
                  `Regen ${formattedRegen}/s`,
                  `秒回 ${formattedRegen}/s`,
                );
              })()}
            </div>
          </div>

          <div className="rounded-md border border-sky-500/25 bg-[#0d1220] px-2.5 py-2 min-w-0">
            <div className="text-[10px] text-zinc-400">
              {uiText(locale, '最大能量护盾', 'Energy Shield', '最大能量護盾')}
            </div>
            <div className="text-sm font-bold font-mono text-sky-300 mt-0.5 truncate">
              {formatAllyNumber(ally.energyShield)}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 mt-0.5 truncate">
              {uiText(
                locale,
                `移速 ${formatPercent(ally.movementSpeedPct)}`,
                `Move ${formatPercent(ally.movementSpeedPct)}`,
                `移速 ${formatPercent(ally.movementSpeedPct)}`,
              )}
            </div>
          </div>

          <div className="rounded-md border border-[#25304a] bg-[#0d1220] px-2.5 py-2 min-w-0">
            <div className="text-[10px] text-zinc-400">
              {uiText(locale, '元素与混沌抗性', 'Resistances', '元素與混沌抗性')}
            </div>
            <div className="text-xs font-bold font-mono mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="text-orange-300">
                {uiText(locale, '火', 'F', '火')} {Math.round(ally.fireResist)}%
              </span>
              <span className="text-sky-300">
                {uiText(locale, '冰', 'C', '冰')} {Math.round(ally.coldResist)}%
              </span>
              <span className="text-yellow-300">
                {uiText(locale, '电', 'L', '電')} {Math.round(ally.lightningResist)}%
              </span>
              <span className="text-fuchsia-300">
                {uiText(locale, '混', 'Ch', '混')} {Math.round(ally.chaosResist)}%
              </span>
            </div>
          </div>

          <div className="rounded-md border border-emerald-500/25 bg-[#0d1220] px-2.5 py-2 min-w-0 col-span-2 sm:col-span-1">
            <div className="text-[10px] text-zinc-400">
              {uiText(locale, '有效血池 (EHP)', 'Effective Hit Pool', '有效血池 (EHP)')}
            </div>
            <div className="text-sm font-bold font-mono text-emerald-300 mt-0.5 truncate">
              {formatAllyNumber(ally.effectiveHitPool)}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 mt-0.5 truncate">
              {uiText(
                locale,
                `物承 ${formatAllyNumber(ally.maxHitTaken.Physical)}`,
                `Phys Max ${formatAllyNumber(ally.maxHitTaken.Physical)}`,
                `物承 ${formatAllyNumber(ally.maxHitTaken.Physical)}`,
              )}
            </div>
          </div>
        </div>

        {/* Linked Skill & Support Gems Strip */}
        <div
          data-testid="ally-linked-gems"
          className="rounded-md border border-[#222a40] bg-[#0b101c] px-3 py-2 flex flex-wrap items-center justify-between gap-2 min-w-0"
        >
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
            <span className="inline-flex items-center gap-1 rounded border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>{localizeCleanText(ally.name, locale)}</span>
              <span className="font-mono text-[10px] text-amber-300/85">Lv.{ally.level}</span>
            </span>
            {ally.supportGems.length === 0 ? (
              <span className="text-[11px] text-zinc-500">
                {uiText(locale, '暂未连接辅助宝石', 'No linked support gems', '暫未連接輔助寶石')}
              </span>
            ) : (
              ally.supportGems.map((sup, idx) => (
                <span
                  key={`${sup.gemId}-${idx}`}
                  className="inline-flex items-center gap-1 rounded border border-[#2a3450] bg-[#131a2c] px-2 py-0.5 text-[11px] text-zinc-200"
                >
                  <span>{localizeCleanText(sup.name, locale)}</span>
                  <span className="font-mono text-[10px] text-zinc-400">Lv.{sup.level}</span>
                </span>
              ))
            )}
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('skills')}
            className="inline-flex items-center gap-1 rounded border border-[#2a3552] bg-[#12192a] hover:bg-[#1a233a] px-2.5 py-1 text-[11px] font-semibold text-sky-200 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>{uiText(locale, '前往技能页配置辅助', 'Edit Links in Skills', '前往技能頁設定輔助')}</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>

        {/* 2-Column Offence & Defence Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
          {/* Left Card — Offence Breakdown */}
          <div className="rounded-md border border-[#222a40] bg-[#0b101c] p-3 space-y-2 min-w-0">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-amber-200 border-b border-[#1d2438] pb-1.5">
              <Swords className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{uiText(locale, '进攻明细', 'Offence Breakdown', '進攻明細')}</span>
            </h3>
            <dl className="space-y-1.5 text-xs">
              {attributes.some(({ value }) => typeof value === 'number') && (
                <div data-testid="ally-attributes-row" className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <dt className="text-zinc-400">{uiText(locale, '属性', 'Attributes', '屬性')}</dt>
                  <dd className="flex min-w-0 flex-wrap gap-x-2 gap-y-1">
                    {attributes.map(({ label, value, color }) => typeof value === 'number' && (
                      <span key={label} className="text-zinc-400">
                        {label} <span className={`font-mono ${color}`}>{formatAllyNumber(value)}</span>
                      </span>
                    ))}
                  </dd>
                </div>
              )}
              {typeof ally.maxPowerCharges === 'number' && (
                <div data-testid="ally-max-charges-row" className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <dt className="text-zinc-400">{uiText(locale, '充能球上限', 'Max Charges', '充能球上限')}</dt>
                  <dd className="flex min-w-0 flex-wrap gap-x-2 gap-y-1">
                    {maxCharges.map(({ label, value }) => typeof value === 'number' && (
                      <span key={label} className="text-zinc-400">
                        {label} <span className="font-mono text-zinc-100">{formatAllyNumber(value)}</span>
                      </span>
                    ))}
                  </dd>
                </div>
              )}
              {typeof ally.damageTakenModPct === 'number' && ally.damageTakenModPct !== 0 && (
                <div data-testid="ally-damage-taken-mod-row" className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <dt className="text-zinc-400">{uiText(locale, '承受伤害', 'Damage Taken', '承受傷害')}</dt>
                  {ally.damageTakenModPct < 0 ? (
                    <dd className="font-mono text-emerald-200">
                      {uiText(locale, `总降 ${-ally.damageTakenModPct}%`, `${-ally.damageTakenModPct}% less`, `總降 ${-ally.damageTakenModPct}%`)}
                    </dd>
                  ) : (
                    <dd className="font-mono text-rose-200">
                      {uiText(locale, `总增 ${ally.damageTakenModPct}%`, `${ally.damageTakenModPct}% more`, `總增 ${ally.damageTakenModPct}%`)}
                    </dd>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">
                  {uiText(locale, '单只综合 DPS', 'Single-Unit DPS', '單隻綜合 DPS')}
                </dt>
                <dd className="font-mono text-zinc-100">{formatAllyNumber(ally.perUnitDps)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">
                  {uiText(
                    locale,
                    `群体综合 DPS（${unitCount}）`,
                    `Total Combined DPS (${unitCount})`,
                    `群體綜合 DPS（${unitCount}）`,
                  )}
                </dt>
                <dd className="font-mono font-semibold text-amber-300">
                  {formatAllyNumber(ally.totalDps)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '平均击中伤害', 'Average Hit', '平均擊中傷害')}</dt>
                <dd className="font-mono text-zinc-100">{formatAllyNumber(ally.averageHit)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '击中 DPS', 'Hit DPS', '擊中 DPS')}</dt>
                <dd className="font-mono text-zinc-100">{formatAllyNumber(ally.hitDps)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">
                  {uiText(locale, '攻击 / 施法速度', 'Attack / Cast Speed', '攻擊／施放速度')}
                </dt>
                <dd className="font-mono text-zinc-100">{ally.speed.toFixed(2)}/s</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '命中率', 'Hit Chance', '命中率')}</dt>
                <dd className="font-mono text-zinc-100">{formatPercent(ally.hitChance)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '暴击率', 'Crit Chance', '暴擊率')}</dt>
                <dd className="font-mono text-zinc-100">{formatPercent(ally.critChance, 1)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '暴击伤害倍率', 'Crit Multiplier', '暴擊傷害倍率')}</dt>
                <dd className="font-mono text-zinc-100">{formatPercent(ally.critMultiplier)}</dd>
              </div>

              {showDotRows && (
                <div className="pt-1.5 border-t border-[#1b2235] space-y-1">
                  {ally.igniteDps > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-orange-300/90">{uiText(locale, '点燃 DPS', 'Ignite DPS', '點燃 DPS')}</dt>
                      <dd className="font-mono text-orange-200">{formatAllyNumber(ally.igniteDps)}</dd>
                    </div>
                  )}
                  {ally.bleedDps > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-rose-300/90">{uiText(locale, '流血 DPS', 'Bleed DPS', '流血 DPS')}</dt>
                      <dd className="font-mono text-rose-200">{formatAllyNumber(ally.bleedDps)}</dd>
                    </div>
                  )}
                  {ally.poisonDps > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-emerald-300/90">{uiText(locale, '中毒 DPS', 'Poison DPS', '中毒 DPS')}</dt>
                      <dd className="font-mono text-emerald-200">{formatAllyNumber(ally.poisonDps)}</dd>
                    </div>
                  )}
                  {ally.dotDps > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-fuchsia-300/90">{uiText(locale, '持续伤害 DPS', 'DoT DPS', '持續傷害 DPS')}</dt>
                      <dd className="font-mono text-fuchsia-200">{formatAllyNumber(ally.dotDps)}</dd>
                    </div>
                  )}
                </div>
              )}

              {hasNonZeroDamageTypes && (
                <div className="pt-1.5 border-t border-[#1b2235] space-y-1">
                  <div className="text-[11px] font-semibold text-zinc-400">
                    {uiText(locale, '分类型平均击中', 'Per-Type Average Hit', '分類型平均擊中')}
                  </div>
                  {DAMAGE_TYPES.map((dt) => {
                    const range = ally.damageByType?.[dt];
                    if (!range || range.average <= 0) return null;
                    const meta = DAMAGE_TYPE_META[dt];
                    return (
                      <div key={dt} className="flex items-center justify-between gap-2">
                        <dt className={meta.colorClass}>
                          {uiText(locale, meta.zhCn, meta.en, meta.zhTw)}
                        </dt>
                        <dd className="font-mono text-zinc-200">
                          {formatAllyNumber(range.min)}–{formatAllyNumber(range.max)}{' '}
                          <span className="text-zinc-400">({formatAllyNumber(range.average)})</span>
                        </dd>
                      </div>
                    );
                  })}
                </div>
              )}
            </dl>
          </div>

          {/* Right Card — Defence & Survivability */}
          <div className="rounded-md border border-[#222a40] bg-[#0b101c] p-3 space-y-2 min-w-0">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-emerald-200 border-b border-[#1d2438] pb-1.5">
              <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>{uiText(locale, '防御与生存明细', 'Defence & Survivability', '防禦與生存明細')}</span>
            </h3>
            <dl className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '最大生命', 'Maximum Life', '最大生命')}</dt>
                <dd className="font-mono text-rose-200">{formatAllyNumber(ally.life)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '最大能量护盾', 'Energy Shield', '最大能量護盾')}</dt>
                <dd className="font-mono text-sky-200">{formatAllyNumber(ally.energyShield)}</dd>
              </div>
              {typeof ally.runicWard === 'number' && ally.runicWard > 0 && (
                <div data-testid="ally-runic-ward-row" className="flex items-center justify-between gap-2">
                  <dt className="text-zinc-400">{uiText(locale, '符文结界', 'Runic Ward', '符文結界')}</dt>
                  <dd className="font-mono text-indigo-200">{formatAllyNumber(ally.runicWard)}</dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '生命回复', 'Life Regeneration', '生命回復')}</dt>
                <dd className="font-mono text-emerald-200">
                  {formatAllyNumber(
                    ally.lifeRegen,
                    ally.lifeRegen > 0 &&
                      (ally.lifeRegen < 10 || Math.abs(ally.lifeRegen - Math.round(ally.lifeRegen)) >= 0.05)
                      ? 1
                      : 0,
                  )}
                  /s
                </dd>
              </div>
              {typeof ally.lifeLeechRate === 'number' && ally.lifeLeechRate > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-zinc-400">{uiText(locale, '生命偷取速率', 'Life Leech Rate', '生命偷取速率')}</dt>
                  <dd className="font-mono text-rose-200">
                    {formatAllyNumber(ally.lifeLeechRate, 1)}/s
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">
                  {uiText(locale, '护甲 / 物理减伤', 'Armour / Phys DR', '護甲／物理減傷')}
                </dt>
                <dd className="font-mono text-zinc-100">
                  {formatAllyNumber(ally.armour)} ({formatPercent(ally.physDamageReduction)})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '闪避值', 'Evasion Rating', '閃避值')}</dt>
                <dd className="font-mono text-zinc-100">{formatAllyNumber(ally.evasion)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">
                  {uiText(locale, '攻击 / 法术格挡', 'Attack / Spell Block', '攻擊／法術格擋')}
                </dt>
                <dd className="font-mono text-zinc-100">
                  {formatPercent(ally.blockChance)} / {formatPercent(ally.spellBlockChance)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-orange-300">{uiText(locale, '火焰抗性', 'Fire Resistance', '火焰抗性')}</dt>
                <dd className="font-mono text-zinc-100">
                  {Math.round(ally.fireResist)}%{' '}
                  <span className="text-zinc-500">
                    ({uiText(locale, `上限 ${ally.fireMaxResist}%`, `Max ${ally.fireMaxResist}%`, `上限 ${ally.fireMaxResist}%`)})
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-sky-300">{uiText(locale, '冰霜抗性', 'Cold Resistance', '冰冷抗性')}</dt>
                <dd className="font-mono text-zinc-100">
                  {Math.round(ally.coldResist)}%{' '}
                  <span className="text-zinc-500">
                    ({uiText(locale, `上限 ${ally.coldMaxResist}%`, `Max ${ally.coldMaxResist}%`, `上限 ${ally.coldMaxResist}%`)})
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-yellow-300">{uiText(locale, '闪电抗性', 'Lightning Resistance', '閃電抗性')}</dt>
                <dd className="font-mono text-zinc-100">
                  {Math.round(ally.lightningResist)}%{' '}
                  <span className="text-zinc-500">
                    ({uiText(locale, `上限 ${ally.lightningMaxResist}%`, `Max ${ally.lightningMaxResist}%`, `上限 ${ally.lightningMaxResist}%`)})
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-fuchsia-300">{uiText(locale, '混沌抗性', 'Chaos Resistance', '混沌抗性')}</dt>
                <dd className="font-mono text-zinc-100">
                  {Math.round(ally.chaosResist)}%{' '}
                  <span className="text-zinc-500">
                    ({uiText(locale, `上限 ${ally.chaosMaxResist}%`, `Max ${ally.chaosMaxResist}%`, `上限 ${ally.chaosMaxResist}%`)})
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '移动速度', 'Movement Speed', '移動速度')}</dt>
                <dd className="font-mono text-zinc-100">{formatPercent(ally.movementSpeedPct)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-400">{uiText(locale, '有效血池 (EHP)', 'Effective Hit Pool', '有效血池 (EHP)')}</dt>
                <dd className="font-mono font-semibold text-emerald-300">
                  {formatAllyNumber(ally.effectiveHitPool)}
                </dd>
              </div>

              <div className="pt-1.5 border-t border-[#1b2235] space-y-1">
                <div className="text-[11px] font-semibold text-zinc-400">
                  {uiText(locale, '最大单次承伤', 'Max Hit Taken', '最大單次承傷')}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px]">
                  {DAMAGE_TYPES.map((dt) => {
                    const meta = DAMAGE_TYPE_META[dt];
                    return (
                      <div
                        key={dt}
                        className="rounded border border-[#1d253a] bg-[#0e1424] px-2 py-1 flex items-center justify-between gap-1"
                      >
                        <span className={meta.colorClass}>
                          {uiText(locale, meta.zhCn, meta.en, meta.zhTw)}
                        </span>
                        <span className="font-mono text-zinc-100">
                          {formatAllyNumber(ally.maxHitTaken[dt] ?? 0)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </dl>
          </div>
        </div>
      </section>
    );
  };

  return (
    <div
      data-testid="allies-tab"
      className="h-full overflow-y-auto overflow-x-hidden p-3 md:p-4 space-y-3"
    >
      {/* 1. Top Army & Presence Summary Strip */}
      <section
        data-testid="allies-summary-bar"
        className="pob-panel rounded-lg border border-[#242c42] p-3 space-y-2.5 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          {/* Army stats */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <Users className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-bold text-amber-200 whitespace-nowrap">
                {uiText(locale, '友军编队', 'Active Allies', '友軍編隊')}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-[#141b2c] border border-[#28324e] text-[11px] font-mono text-zinc-200">
                {uiText(
                  locale,
                  `${allies.length} 种 · 共 ${totalUnits} 只`,
                  `${allies.length} types · ${totalUnits} units`,
                  `${allies.length} 種 · 共 ${totalUnits} 隻`,
                )}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-zinc-400">
                {uiText(locale, '计入总 DPS：', 'Full DPS Contrib: ', '計入總 DPS：')}
                <strong className="font-mono text-amber-300">
                  {formatAllyNumber(fullDpsContribution)}
                </strong>
              </span>
              <span className="text-zinc-400">
                {uiText(locale, '编队总 DPS：', 'Army DPS: ', '編隊總 DPS：')}
                <strong className="font-mono text-zinc-100">
                  {formatAllyNumber(totalArmyDps)}
                </strong>
              </span>
              {build.game === 'poe2' && (
                <span className="text-zinc-400">
                  {uiText(locale, '精魂保留：', 'Spirit: ', '精魂保留：')}
                  <strong className="font-mono text-cyan-200">
                    {Math.round(calc.defence.spiritReserved)} / {Math.round(calc.defence.spirit)}
                  </strong>
                </span>
              )}
            </div>
          </div>

          {/* Presence toggle & Party Buffs trigger */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-[#26314c] bg-[#0b101c] px-2 py-1">
              <button
                type="button"
                data-testid="allies-presence-toggle"
                onClick={() =>
                  transformBuild((cur) =>
                    toggleAllyInPresenceInBuild(cur, calc, !presence.checked),
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-semibold cursor-pointer transition ${
                  presence.checked
                    ? 'bg-emerald-500/20 border border-emerald-400/45 text-emerald-200'
                    : 'bg-zinc-800/70 border border-zinc-600/50 text-zinc-300'
                }`}
              >
                <Heart className="w-3 h-3 shrink-0" />
                <span>
                  {presence.checked
                    ? presence.isAutoActive
                      ? uiText(
                          locale,
                          `友军在场：已生效 (×${presence.effectiveCount} · 自动)`,
                          `Ally in Presence: ON (×${presence.effectiveCount} · Auto)`,
                          `友軍在場：已生效 (×${presence.effectiveCount} · 自動)`,
                        )
                      : uiText(
                          locale,
                          `友军在场：已生效 (×${presence.effectiveCount})`,
                          `Ally in Presence: ON (×${presence.effectiveCount})`,
                          `友軍在場：已生效 (×${presence.effectiveCount})`,
                        )
                    : uiText(
                        locale,
                        '友军在场：已手动关闭',
                        'Ally in Presence: Manual OFF',
                        '友軍在場：已手動關閉',
                      )}
                </span>
              </button>

              <input
                type="number"
                data-testid="allies-presence-count"
                aria-label={uiText(locale, '在场友军数量', 'Nearby Allies Count', '在場友軍數量')}
                min={0}
                max={100}
                value={presence.effectiveCount}
                onChange={(e) =>
                  transformBuild((cur) => setNearbyAlliesCountInBuild(cur, e.target.value))
                }
                className="pob-input w-12 rounded px-1 py-0.5 text-center text-[11px] font-mono text-zinc-100"
              />

              {presence.canResetToAuto && (
                <button
                  type="button"
                  onClick={() => transformBuild((cur) => resetAllyInPresenceToAutoInBuild(cur))}
                  className="rounded border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200 cursor-pointer"
                >
                  {uiText(locale, '恢复自动', 'Auto', '恢復自動')}
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="allies-party-buffs-btn"
              onClick={() => setPartyPanelOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold cursor-pointer transition whitespace-nowrap ${
                partyPanelOpen || partyMods.length > 0
                  ? 'border-sky-400/45 bg-sky-500/15 text-sky-100'
                  : 'border-[#28324e] bg-[#101626] hover:border-sky-400/40 text-zinc-200'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{uiText(locale, '队友增益 / 队伍成员', 'Party Buffs', '隊友增益／隊伍成員')}</span>
              {partyMods.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-sky-400/25 text-[10px] font-mono text-sky-100">
                  {partyMods.length}
                </span>
              )}
              {partyPanelOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Party Buffs Panel */}
        {partyPanelOpen && (
          <div
            data-testid="allies-party-panel"
            className="rounded-md border border-sky-500/30 bg-[#0b101d] p-3 space-y-2.5 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-sky-200">
                {uiText(
                  locale,
                  '队友光环与增益词缀（同时视为存在范围内有友军）',
                  'Party Aura & Buff Modifiers (also enables Ally in Presence)',
                  '隊友光環與增益詞綴（同時視為存在範圍內有友軍）',
                )}
              </div>
              {partyMods.length > 0 && (
                <button
                  type="button"
                  data-testid="allies-party-clear-btn"
                  onClick={() => {
                    transformBuild((cur) => clearPartyBuffsInBuild(cur));
                    setPartyFeedback(null);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-2 py-0.5 text-[11px] font-semibold text-rose-200 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{uiText(locale, '清空队友增益', 'Clear Party Buffs', '清空隊友增益')}</span>
                </button>
              )}
            </div>

            {partyMods.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {partyMods.map((mod, idx) => (
                  <span
                    key={`${mod.name}-${mod.type}-${idx}`}
                    className="rounded border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-100 break-words"
                  >
                    {formatPartyModSummary(mod, locale, build.game)}
                  </span>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <textarea
                data-testid="allies-party-input"
                rows={3}
                value={partyDraft}
                onChange={(e) => setPartyDraft(e.target.value)}
                placeholder={uiText(
                  locale,
                  '每行粘贴一条队友光环/增益词缀（支持中英文），例如：\n+30% to all Elemental Resistances\n攻击速度提高 20%',
                  'Paste teammate aura or buff modifier lines (one per line, EN or ZH), e.g.:\n+30% to all Elemental Resistances\n20% increased Attack Speed',
                  '每行貼上一條隊友光環／增益詞綴（支援中英文），例如：\n+30% to all Elemental Resistances\n增加 20% 攻擊速度',
                )}
                className="pob-input w-full rounded p-2 text-xs font-mono min-w-0"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400">
                  {partyFeedback ??
                    uiText(
                      locale,
                      '支持 PoB 导入的队伍增益以及手动粘贴的中英文词缀。',
                      'Supports PoB imported party buffs as well as pasted EN/ZH modifier lines.',
                      '支援 PoB 匯入的隊伍增益以及手動貼上的中英文詞綴。',
                    )}
                </span>
                <button
                  type="button"
                  data-testid="allies-party-add-btn"
                  onClick={handleAddPartyBuffs}
                  disabled={!partyDraft.trim()}
                  className="rounded border border-sky-400/50 bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-45 px-3 py-1 text-xs font-semibold text-sky-100 cursor-pointer"
                >
                  {uiText(locale, '添加队友词缀', 'Add Party Mods', '新增隊友詞綴')}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 2. Adaptive Single-Ally vs Multi-Ally Master-Detail Workspace */}
      {allies.length === 0 ? (
        <section className="pob-panel rounded-lg border border-[#242c42] p-6 text-center space-y-2.5">
          <div className="text-sm font-semibold text-zinc-200">
            {uiText(
              locale,
              '当前仅配置了队友增益，暂无已召唤的友军单位',
              'Party buffs are active, with no summonable minions or companions yet',
              '目前僅設定了隊友增益，暫無已召喚的友軍單位',
            )}
          </div>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            {uiText(
              locale,
              '可在上方「队友增益」面板调整队友光环，或前往技能页装备召唤生物 / 伙伴 / 灵体技能。',
              'Edit party modifiers in the Party Buffs panel above, or add a minion, companion, or spectre skill in Skills.',
              '可在上方「隊友增益」面板調整隊友光環，或前往技能頁裝備召喚生物／夥伴／幽魂技能。',
            )}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPartyPanelOpen(true)}
              className="rounded border border-sky-400/45 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-100 cursor-pointer"
            >
              {uiText(locale, '展开队友增益面板', 'Open Party Buffs', '展開隊友增益面板')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('skills')}
              className="rounded border border-[#2a3450] bg-[#141b2c] hover:bg-[#1a243b] px-3 py-1.5 text-xs text-zinc-200 cursor-pointer"
            >
              {uiText(locale, '前往技能页', 'Go to Skills', '前往技能頁')}
            </button>
          </div>
        </section>
      ) : allies.length === 1 ? (
        renderDetailCard(allies[0]!)
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-3 min-w-0">
          {/* Multi-Ally Master List */}
          <aside
            data-testid="allies-master-list"
            className="pob-panel rounded-lg border border-[#242c42] p-2.5 space-y-2 min-w-0 self-start"
          >
            <div className="flex items-center justify-between px-1 pb-1.5 border-b border-[#1f263a]">
              <span className="text-xs font-bold text-zinc-300">
                {uiText(
                  locale,
                  `友军列表 (${allies.length})`,
                  `ALLIES (${allies.length})`,
                  `友軍列表 (${allies.length})`,
                )}
              </span>
              <span className="text-[11px] font-mono text-zinc-400">×{totalUnits}</span>
            </div>

            <div className="space-y-1.5">
              {allies.map((ally) => {
                const isSelected = selectedAlly?.id === ally.id;
                const monsterName = resolveMonsterDisplayName(
                  build.game,
                  ally.selectedMonsterId,
                  ally.selectedMonsterName,
                  locale,
                );
                const originLabel = formatAllyOriginLabel(build, ally, locale);
                return (
                  <div
                    key={ally.id}
                    role="button"
                    tabIndex={0}
                    data-testid={`ally-item-${ally.id}`}
                    onClick={() => setSelectedAllyId(ally.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedAllyId(ally.id);
                      }
                    }}
                    className={`rounded-md border px-2.5 py-2 transition cursor-pointer space-y-1 min-w-0 ${
                      isSelected
                        ? 'border-amber-400/60 bg-amber-500/12 text-zinc-100'
                        : 'border-[#1f263a] bg-[#0b101b] hover:border-[#303d5e] text-zinc-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold truncate">
                          {localizeCleanText(ally.name, locale)}
                        </div>
                        {monsterName && (
                          <div className="text-[10px] text-cyan-300/90 truncate">{monsterName}</div>
                        )}
                      </div>
                      <span className="px-1.5 py-0.5 rounded bg-[#141b2c] border border-[#27324e] text-[10px] font-mono text-zinc-200 shrink-0">
                        ×{ally.activeCount}
                        {ally.maxCount ? ` / ${ally.maxCount}` : ''}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                      <span className="text-zinc-400 truncate max-w-[165px]">
                        {formatAllyKindLabel(ally.kind, locale, ally)}
                        {originLabel ? ` · ${originLabel}` : ''}
                      </span>
                      <span className="font-mono font-semibold text-amber-300 shrink-0">
                        {formatAllyNumber(ally.totalDps)} DPS
                      </span>
                    </div>

                    <div className="pt-1 border-t border-[#1a2235] flex items-center justify-between gap-2">
                      <label
                        className="inline-flex items-center gap-1.5 text-[10px] text-zinc-400 hover:text-zinc-200 cursor-pointer select-none"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={ally.includeInFullDps}
                          onChange={(e) => {
                            e.stopPropagation();
                            transformBuild((cur) =>
                              toggleAllyFullDpsInBuild(cur, ally, e.target.checked),
                            );
                          }}
                          className="accent-amber-500"
                        />
                        <span>{uiText(locale, '计入总 DPS', 'Include in Full DPS', '計入總 DPS')}</span>
                      </label>
                      {ally.isMainSkill && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 border border-amber-400/35">
                          {uiText(locale, '主技能', 'Main', '主技能')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Selected Ally Detail Pane */}
          <div className="min-w-0">{selectedAlly && renderDetailCard(selectedAlly)}</div>
        </div>
      )}

      {/* 3. PoE 1 Summoner Extras */}
      {build.game === 'poe1' && poe1SpectrePresence.hasAny && (
        <Poe1SpectreBuffsPanel
          build={build}
          locale={locale}
          onTransformBuild={transformBuild}
        />
      )}
      {build.game === 'poe1' && poe1AgPresence.hasAny && (
        <Poe1AnimateGuardianPanel
          build={build}
          locale={locale}
          onTransformBuild={transformBuild}
        />
      )}

      {/* PoE 2 Inline Spectre / Beast Modal */}
      {build.game === 'poe2' &&
        pickerAlly &&
        (pickerAlly.monsterPickerKind === 'spectre' ||
          pickerAlly.monsterPickerKind === 'beast') && (
          <Poe2MonsterPickerModal
            kind={pickerAlly.monsterPickerKind}
            selectedMonsterId={pickerAlly.selectedMonsterId}
            locale={locale}
            onSelect={(monsterId) =>
              transformBuild((cur) => selectAllyMonsterInBuild(cur, pickerAlly, monsterId))
            }
            onClose={() => setPickerAllyId(null)}
          />
        )}
    </div>
  );
}
