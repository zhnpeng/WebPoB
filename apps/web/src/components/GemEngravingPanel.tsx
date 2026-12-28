import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameId, GemDefinition } from '@webpob/core';
import { getPoe2ItemTriggeredSkillById } from '@webpob/data';
import { uiText } from '@webpob/i18n';
import type { GemEngravingPanelProps, GemEngravingSubCategory } from '../utils/gemEngravingContract';
import { GEM_ENGRAVING_NEW_GROUP_ID, GEM_ENGRAVING_TEST_IDS as ids } from '../utils/gemEngravingContract';
import { buildGemDetailViewModel, cleanGemText, gemDisplayName, resolveEngravingCatalogView } from '../utils/gemEngravingModel';
import {
  analyzeSkillGroupSupportStatus,
  formatSupportStatusBadge,
  formatSupportStatusTooltip,
} from '../utils/skillSupportCompatibility';
import { formatSkillGroupLabel } from '../utils/buildDisplayLabels';
import { resolveGemArchetypeBadge } from '../utils/gemSearch';
import { useWebPobStore } from '../store/useWebPobStore';
import { GemIcon } from './GemIcon';

interface Selection { id: string; level: number; quality: number; targetGroupId: string }
interface PanelState { game: GameId; classFilter: string | null; subCategory: GemEngravingSubCategory | null; equippedOnly: boolean; selection: Selection | null }
const initialState = (game: GameId): PanelState => ({ game, classFilter: null, subCategory: null, equippedOnly: false, selection: null });
const colorDots = { red: 'bg-rose-400', green: 'bg-emerald-400', blue: 'bg-sky-400', white: 'bg-zinc-300' };
const buttonStyle = 'rounded border px-2 py-1 text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-amber-300';
const catalogStyles = {
  panel: 'border-amber-500/35 bg-[#090c14]',
  header: 'border-amber-500/20 bg-gradient-to-r from-amber-950/25 to-slate-950/40',
  activeStyle: 'border-amber-400/65 bg-amber-500/15 text-amber-100',
  inactiveStyle: 'border-zinc-700/70 bg-zinc-900/50 text-zinc-400 hover:border-amber-400/40 hover:text-zinc-100',
  tier: 'border-[#282b34] bg-[#11151e]',
  plaque: 'px-1 py-0.5 border-amber-500/45 from-amber-500/20 to-amber-900/20 text-[10px] text-amber-200',
  tile: 'border-[#343743] bg-[#181d28] text-zinc-300 hover:border-amber-500/45 hover:bg-[#202634]',
  selectedTile: 'border-amber-400/80 bg-gradient-to-b from-amber-500/15 to-[#141a29] text-amber-100 ring-1 ring-amber-400/40',
  controls: 'border-[#293044] bg-[#111725]',
  input: 'border-zinc-600 bg-[#090c14]',
  select: 'border-zinc-600 bg-[#111725]',
};
const gemcuttingStyles = {
  panel: 'border-[#6d5a3b]/75 bg-[#0a0a0d]',
  header: 'bg-gradient-to-b from-[#1a1612] via-[#131110] to-[#0d0c0e] border-[#4c3e29]/70',
  activeStyle: 'border-[#a78953] bg-[#5c492d] text-[#f5dfb6]',
  inactiveStyle: 'border-[#443929] bg-[#141216] text-[#b8afa0] hover:border-[#8f7447] hover:text-[#f5dfb6]',
  tier: 'bg-[#121114] border-[#332b20]',
  plaque: 'w-full py-1.5 text-center text-xs border-[#78623d]/75 from-[#2b2317] to-[#17130e] text-[#ebd29f] shadow-inner',
  tile: 'bg-[#17151a] border-[#383129] hover:border-[#8f7447] text-[#d6cec1]',
  selectedTile: 'border-[#d4af68] bg-gradient-to-b from-[#2a2216] to-[#151317] ring-1 ring-[#d4af68]/50 text-[#f5dfb6]',
  controls: 'border-[#332b20] bg-[#121114]',
  input: 'border-[#52432c] bg-[#0a0a0d]',
  select: 'border-[#52432c] bg-[#141216]',
};

export function GemEngravingPanel({ build, gemsCatalog, locale, query, onQueryChange, inspectTarget, onEquipGem, onClose }: GemEngravingPanelProps) {
  const isPoe2 = build.game === 'poe2';
  const styles = isPoe2 ? gemcuttingStyles : catalogStyles;
  const { activeStyle, inactiveStyle } = styles;
  const title = isPoe2
    ? uiText(locale, '宝石切割 · 技能宝石', 'Gemcutting · Skill Gems', '寶石切割 · 技能寶石')
    : uiText(locale, '刻宝石台 · 官方技能图鉴', 'Gem Engraving · Official Skill Catalog', '刻寶石台 · 官方技能圖鑑');
  const treeRevision = useWebPobStore(s => s.treeRevision);
  const [stored, setStored] = useState<PanelState>(() => initialState(build.game));
  // Derive safe state on the first render of a new game, before effects run.
  const state = stored.game === build.game ? stored : initialState(build.game);
  const inspected = useRef<string | null>(null);
  useEffect(() => { setStored(previous => previous.game === build.game ? previous : initialState(build.game)); }, [build.game]);
  const { equippedOnly } = state;
  const catalogById = useMemo(() => {
    const map = new Map<string, GemDefinition>();
    for (const gem of gemsCatalog) {
      if (gem.game !== build.game) continue;
      map.set(gem.id, gem);
      for (const alias of gem.altIds ?? []) {
        if (!map.has(alias)) map.set(alias, gem);
      }
    }
    return map;
  }, [gemsCatalog, build.game, treeRevision]);
  const equippedGemLevels = useMemo(() => {
    const levels = new Map<string, number>();
    if (!isPoe2) return levels;
    for (const group of build.skills) {
      for (const { gemId, level } of group.gems) {
        const canonicalId = catalogById.get(gemId)?.id ?? gemId;
        levels.set(canonicalId, Math.max(levels.get(canonicalId) ?? level, level));
      }
    }
    return levels;
  }, [isPoe2, build.skills, catalogById]);
  // Filter before grouping so counts, empty-state recovery and the detail pane agree.
  const catalog = useMemo(() => equippedOnly ? gemsCatalog.filter(gem => equippedGemLevels.has(gem.id)) : gemsCatalog,
    [equippedOnly, gemsCatalog, equippedGemLevels, treeRevision]);
  const view = useMemo(() => resolveEngravingCatalogView({ gems: catalog, game: build.game, locale, query, buildClassId: build.classId,
    pinnedClassFilter: state.classFilter, pinnedSubCategory: state.subCategory }), [catalog, treeRevision, build.game, build.classId, locale, query, state.classFilter, state.subCategory]);
  const defaultTarget = (gem: GemDefinition) => gem.category === 'active' ? GEM_ENGRAVING_NEW_GROUP_ID
    : build.skills.find(group => group.id === build.mainSkillGroupId)?.id ?? build.skills[0]?.id ?? GEM_ENGRAVING_NEW_GROUP_ID;
  const validTarget = (target: string) => target === GEM_ENGRAVING_NEW_GROUP_ID || build.skills.some(group => group.id === target);
  useEffect(() => {
    if (!inspectTarget) return;
    const stamp = `${build.game}:${inspectTarget.nonce}:${inspectTarget.gemId}`;
    if (inspected.current === stamp) return;
    const gem = catalogById.get(inspectTarget.gemId) ?? (isPoe2 ? getPoe2ItemTriggeredSkillById(inspectTarget.gemId) : undefined);
    if (!gem) return; // A hydrated catalog can satisfy this request on a later render.
    inspected.current = stamp;
    setStored({ game: build.game, classFilter: 'all', subCategory: gem.category,
      equippedOnly: equippedOnly && equippedGemLevels.has(gem.id),
      selection: { id: gem.id, level: Math.max(1, Math.min(40, Math.trunc(inspectTarget.level ?? 20) || 1)), quality: Math.max(0, Math.min(100, Math.trunc(inspectTarget.quality ?? 0) || 0)),
        targetGroupId: inspectTarget.targetGroupId && validTarget(inspectTarget.targetGroupId) ? inspectTarget.targetGroupId : defaultTarget(gem) } });
    // Only a newly consumed inspection may clear the search. SkillsTab expires
    // requests on close or user input, so remounting preserves a fresh query.
    if (query.trim()) onQueryChange('');
  }, [build.game, inspectTarget?.nonce, inspectTarget?.gemId, catalogById, equippedOnly, equippedGemLevels]);
  const inspectedGem = isPoe2 && state.selection && !query.trim()
    ? catalogById.get(state.selection.id) ?? getPoe2ItemTriggeredSkillById(state.selection.id)
    : undefined;
  const hiddenSelection = inspectedGem?.legacyRemoved || inspectedGem?.internalOnly ? inspectedGem : undefined;
  const selectedGem = view.items.find(gem => gem.id === state.selection?.id) ?? hiddenSelection ?? view.groups[0]?.gems[0];
  const selection = selectedGem ? state.selection?.id === selectedGem.id ? state.selection : { id: selectedGem.id, level: 20, quality: 0, targetGroupId: defaultTarget(selectedGem) } : null;
  const targetGroupId = selection && validTarget(selection.targetGroupId) ? selection.targetGroupId : selectedGem ? defaultTarget(selectedGem) : GEM_ENGRAVING_NEW_GROUP_ID;
  const detail = selectedGem && selection ? buildGemDetailViewModel(selectedGem, selection.level, selection.quality, locale) : null;
  const groupSupportStatusById = useMemo(() => {
    if (!selectedGem || selectedGem.category !== 'support' || selectedGem.legacyRemoved) return null;
    const map = new Map<string, ReturnType<ReturnType<typeof analyzeSkillGroupSupportStatus>['evaluateCandidate']>>();
    for (const group of build.skills) {
      map.set(group.id, analyzeSkillGroupSupportStatus(build, group, gemsCatalog, locale).evaluateCandidate(selectedGem));
    }
    return map;
  }, [selectedGem, build, gemsCatalog, locale]);
  const targetSupportStatus = targetGroupId !== GEM_ENGRAVING_NEW_GROUP_ID ? groupSupportStatusById?.get(targetGroupId) ?? null : null;
  const targetSupportWarning = targetSupportStatus && !targetSupportStatus.ok ? formatSupportStatusTooltip(targetSupportStatus, locale) : null;
  const selectedTile = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (selectedGem?.id === inspectTarget?.gemId) selectedTile.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedGem?.id, inspectTarget?.nonce]);
  const updateSelection = (patch: Partial<Selection>) => { if (selection) setStored({ ...state, selection: { ...selection, targetGroupId, ...patch } }); };
  const categories: Array<{ id: GemEngravingSubCategory; label: string }> = [
    { id: 'active', label: uiText(locale, '主动技能', 'Active Skills', '主動技能') },
    { id: 'spirit', label: uiText(locale, '精魂 / 光环', 'Spirit & Buffs', '精魂 / 光環') },
    { id: 'support', label: uiText(locale, '辅助宝石', 'Support Gems', '輔助寶石') },
    { id: 'all', label: uiText(locale, '全部', 'All', '全部') },
  ];
  const recover = (axis: 'class' | 'category') => setStored({ ...state,
    classFilter: axis === 'class' || view.matchesInAllClasses > 0 && view.matchesInAllCategories > 0 ? 'all' : state.classFilter,
    subCategory: axis === 'category' || view.matchesInAllClasses > 0 && view.matchesInAllCategories > 0 ? 'all' : state.subCategory });
  return (
    <section data-testid={ids.panel} aria-label={isPoe2 ? title : uiText(locale, '刻宝石台', 'Gem Engraving', '刻寶石台')}
      className={`rounded-xl border shadow-2xl overflow-hidden min-w-0 max-w-full ${styles.panel}`}>
      <header className={`p-3 sm:p-4 space-y-3 border-b min-w-0 ${styles.header}`}>
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h3 className={`font-semibold tracking-wide break-words ${isPoe2 ? 'font-serif text-base text-[#f5dfb6]' : 'text-sm text-amber-100'}`}>{title}</h3>
            <p className="text-[11px] text-zinc-400 mt-1" aria-live="polite">{view.totalMatched} {uiText(locale, '颗匹配宝石', 'matching gems', '顆匹配寶石')}</p>
          </div>
          <button type="button" data-testid={ids.closeBtn} onClick={onClose} aria-label={uiText(locale, '关闭', 'Close', '關閉')} className="shrink-0 rounded px-3 py-2 text-zinc-400 hover:text-amber-100 focus-visible:outline-2 focus-visible:outline-amber-300">×</button>
        </div>
        <div data-testid={ids.classBar} className="flex flex-wrap items-center gap-1 min-w-0 max-w-full" aria-label={uiText(locale, '职业 / 武器流派', 'Class / Weapon School', '職業 / 武器流派')}>
          {view.classOptions.map(option => <button type="button" key={option.id} data-testid={`${ids.classPillPrefix}${option.id}`} aria-pressed={view.effectiveClassFilter === option.id}
            data-current-class={option.id === build.classId ? 'true' : undefined}
            className={`${buttonStyle} max-w-full flex items-center gap-1.5 ${view.effectiveClassFilter === option.id ? activeStyle : inactiveStyle}`}
            onClick={() => setStored({ ...state, classFilter: option.id })}>
            <span className="flex shrink-0 gap-0.5" aria-hidden="true">{option.colors.map(color => <span key={color} className={`h-1.5 w-1.5 rounded-full ${colorDots[color]}`} />)}</span>
            <span className="break-words">{option.id === build.classId ? '★ ' : ''}{option.label}</span>
            <span className="text-[10px] opacity-60 tabular-nums">{view.classCounts[option.id] ?? 0}</span>
          </button>)}
        </div>
        <div data-testid={ids.categoryBar} className="flex flex-wrap items-center gap-1.5" aria-label={uiText(locale, '宝石分类', 'Gem Category', '寶石分類')}>
          {categories.map(category => <button type="button" key={category.id} data-testid={`${ids.categoryPillPrefix}${category.id}`} aria-pressed={view.effectiveSubCategory === category.id}
            className={`${buttonStyle} ${view.effectiveSubCategory === category.id ? activeStyle : inactiveStyle}`} onClick={() => setStored({ ...state, subCategory: category.id })}>{category.label}</button>)}
          {isPoe2 && <button type="button" data-testid="engraving-equipped-only-btn" aria-pressed={equippedOnly}
            className={`${buttonStyle} tabular-nums ${equippedOnly ? activeStyle : inactiveStyle}`}
            onClick={() => setStored({ ...state, equippedOnly: !equippedOnly })}>
            {`${uiText(locale, '已装备', 'Equipped', '已裝備')} (${equippedGemLevels.size})`}
          </button>}
        </div>
      </header>
      <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x min-w-0 ${isPoe2 ? 'divide-[#4c3e29]/70' : 'divide-[#1f2638]'}`}>
        <div data-testid={ids.tierGrid} className="lg:col-span-7 max-h-[26rem] lg:max-h-[32rem] overflow-y-auto p-2.5 sm:p-3 space-y-2 min-w-0">
          {view.groups.map(group => <div key={group.key} data-testid={ids.tierRow} data-tier={group.key} className={`flex gap-2 min-w-0 rounded-md border p-2 ${styles.tier}`}>
            <div className="w-9 sm:w-11 shrink-0 flex items-start justify-center pt-2">
              <span title={group.title} className={`rounded border bg-gradient-to-b font-serif font-bold tracking-wide ${styles.plaque}`}>{group.label}</span>
            </div>
            <div className="flex-1 min-w-0 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
              {group.gems.map(gem => {
                const name = gemDisplayName(gem, locale);
                const lv = equippedGemLevels.get(gem.id);
                const subtitle = (gem.spiritReservation ?? 0) > 0 ? `${gem.spiritReservation} ${uiText(locale, '精魂', 'Spirit', '精魂')}` : resolveGemArchetypeBadge(gem, locale) ?? (gem.reqLevels ? `Lv.${gem.reqLevels[0]}` : categories.find(category => category.id === gem.category)?.label);
                return <button type="button" key={gem.id} ref={selectedGem?.id === gem.id ? selectedTile : undefined} data-testid={ids.gemTile} data-gem-id={gem.id} aria-pressed={selectedGem?.id === gem.id}
                  className={`min-w-0 rounded border px-1.5 py-2 flex flex-col items-center gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-amber-200 ${selectedGem?.id === gem.id ? styles.selectedTile : styles.tile}`}
                  onClick={() => setStored({ ...state, selection: { id: gem.id, level: 20, quality: 0, targetGroupId: defaultTarget(gem) } })}>
                  <GemIcon game={gem.game} gemId={gem.id} color={gem.color} name={name} decorative size={40} />
                  <span className="text-[11px] font-semibold leading-snug text-center line-clamp-2 break-words w-full">{name}</span>
                  <span className="text-[10px] text-zinc-400 font-mono truncate max-w-full">{subtitle}</span>
                  {lv !== undefined && <span data-testid="engraving-equipped-badge"
                    className="mt-auto max-w-full rounded-sm border border-[#8f7447] bg-[#2b2317] px-1 py-0.5 text-[10px] font-semibold leading-tight text-[#ebd29f] tabular-nums break-words">
                    {uiText(locale, `已装备 Lv.${lv}`, `Equipped Lv.${lv}`, `已裝備 Lv.${lv}`)}
                  </span>}
                </button>;
              })}
            </div>
          </div>)}
          {!view.items.length && <div className="py-10 px-3 text-center text-xs text-zinc-400 space-y-3">
            <p>{uiText(locale, '未找到匹配的宝石', 'No matching gems found', '未找到匹配的寶石')}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {view.matchesInAllClasses > 0 && <button type="button" data-testid={ids.resetClassBtn} className={`${buttonStyle} ${activeStyle}`} onClick={() => recover('class')}>{uiText(locale, '搜索全部流派', 'Search all classes', '搜尋全部流派')} ({view.matchesInAllClasses})</button>}
              {view.matchesInAllCategories > 0 && <button type="button" data-testid={ids.resetCategoryBtn} className={`${buttonStyle} ${activeStyle}`} onClick={() => recover('category')}>{uiText(locale, '搜索全部分类', 'Search all categories', '搜尋全部分類')} ({view.matchesInAllCategories})</button>}
            </div>
          </div>}
        </div>
        <aside data-testid={ids.detailCard} data-gem-id={selectedGem?.id} className={`lg:col-span-5 p-3 sm:p-4 flex flex-col justify-between gap-3 min-w-0 ${isPoe2 ? 'bg-[#0d0c0e]' : 'bg-[#0c101b]'}`}>
          {detail && selectedGem && selection ? <>
            <div className="space-y-3 min-w-0">
              <div className={`flex gap-3 items-start min-w-0 ${isPoe2 ? 'rounded-lg border border-[#52432c] bg-gradient-to-b from-[#1e1a14] to-[#121114] p-3' : ''}`}>
                <GemIcon game={selectedGem.game} gemId={selectedGem.id} color={selectedGem.color} name={detail.name} decorative size={40} />
                <div className="min-w-0">
                  <h4 className={`text-base font-bold break-words ${isPoe2 ? 'text-[#ebd29f]' : 'text-amber-100'}`}>{detail.name}</h4>
                  {locale !== 'en' && !selectedGem.legacyRemoved && !selectedGem.tags.includes('grants_active_skill')
                    && <p className="text-[11px] text-zinc-500 break-words">{cleanGemText(selectedGem.name.en)}</p>}
                  <span className="inline-block mt-1 text-[10px] text-amber-300/75 border border-amber-600/25 rounded px-1.5">{resolveGemArchetypeBadge(selectedGem, locale) ?? categories.find(category => category.id === selectedGem.category)?.label}</span>
                  <p className={`text-[11px] mt-1 break-words ${isPoe2 ? 'text-[#b2a99d]' : 'text-zinc-400'}`}>{detail.tags.join(' · ')}</p>
                </div>
              </div>
              <div className={`flex flex-wrap min-w-0 items-center gap-2 rounded border px-2.5 py-2 text-xs text-zinc-300 ${styles.controls}`}>
                <label className="flex min-w-0 items-center gap-2">{uiText(locale, '预览等级', 'Preview Level', '預覽等級')}
                  <input data-testid={ids.detailLevelInput} type="number" min={1} max={40} step={1} value={selection.level} className={`w-14 min-w-0 rounded border px-1 py-1 text-center text-amber-100 ${styles.input}`} onChange={event => updateSelection({ level: Math.max(1, Math.min(40, Math.trunc(Number(event.target.value)) || 1)) })} />
                </label>
                <button type="button" data-testid={ids.detailLevel21Btn} aria-pressed={selection.level === 21} className={`${buttonStyle} ${selection.level === 21 ? activeStyle : inactiveStyle}`} onClick={() => updateSelection({ level: selection.level === 21 ? 20 : 21 })}>{uiText(locale, '瓦尔 21级', 'Vaal 21', '瓦爾 21級')}</button>
                <label className="flex min-w-0 items-center gap-1">{uiText(locale, '品质', 'Quality', '品質')}
                  <input data-testid={ids.detailQualityInput} type="number" min={0} max={100} step={1} value={selection.quality} className={`w-14 min-w-0 rounded border px-1 py-1 text-center text-amber-100 ${styles.input}`} onChange={event => updateSelection({ quality: Math.max(0, Math.min(100, Math.trunc(Number(event.target.value)) || 0)) })} />%
                </label>
                <button type="button" data-testid={ids.detailQualityToggle} aria-pressed={selection.quality === 20} className={`${buttonStyle} ${selection.quality === 20 ? activeStyle : inactiveStyle}`} onClick={() => updateSelection({ quality: selection.quality === 20 ? 0 : 20 })}>{uiText(locale, '品质 20%', 'Q20%', '品質 20%')}</button>
                <button type="button" data-testid={ids.detailQuality23Btn} aria-pressed={selection.quality === 23} className={`${buttonStyle} ${selection.quality === 23 ? activeStyle : inactiveStyle}`} onClick={() => updateSelection({ quality: selection.quality === 23 ? 20 : 23 })}>{uiText(locale, '瓦尔 23%', 'Vaal 23%', '瓦爾 23%')}</button>
              </div>
              <dl className={`text-[11px] min-w-0 ${isPoe2 ? 'rounded bg-[#100f13] border border-[#2d2720] px-2.5 divide-y divide-[#2d2720] empty:hidden' : 'space-y-2'}`}>
                {[
                  [uiText(locale, '消耗 / 保留', 'Cost / Reservation', '消耗 / 保留'), detail.costLine],
                  [uiText(locale, '施放 / 攻速 / 冷却', 'Timing', '施放 / 攻速 / 冷卻'), detail.timingLines.join(' · ')],
                  [uiText(locale, '伤害 / 暴击', 'Damage / Critical', '傷害 / 暴擊'), detail.scalingLines.join(' · ')],
                  [uiText(locale, '需求', 'Requirements', '需求'), detail.requirementLine],
                ].filter(([, value]) => value).map(([label, value]) => <div key={label} className={`grid grid-cols-[5rem_minmax(0,1fr)] gap-2 ${isPoe2 ? 'py-2' : ''}`}>
                  <dt className={isPoe2 ? 'text-[#b2a99d]' : 'text-zinc-500'}>{label}</dt>
                  <dd className="text-zinc-300 break-words">{value}</dd>
                </div>)}
              </dl>
              {detail.description && <p data-testid={ids.detailDescription} className={`text-xs leading-relaxed whitespace-pre-line break-words ${isPoe2 ? 'text-[#93a0af] italic' : 'text-zinc-300 border-y border-amber-600/20 py-3'}`}>{detail.description}</p>}
              <div data-testid={ids.detailStats} className={`text-xs space-y-1 break-words ${isPoe2 ? 'border-t border-[#78623d]/75 pt-3 text-[#8f9cff]' : 'text-[#8ea4ff]'}`}>
                {detail.statLines.map(line => <p key={line}>{line}</p>)}
                {!detail.statLines.length && <p className="text-zinc-500">{uiText(locale, '尚无可显示的机制数值', 'No mechanic values available', '尚無可顯示的機制數值')}</p>}
                {detail.qualityLines.length > 0 && <div className={`border-t mt-3 pt-2 space-y-1 ${isPoe2 ? 'border-[#52432c] text-emerald-300' : 'border-[#293044]'}`}><p className="text-zinc-400">{uiText(locale, '品质加成', 'Quality Bonus', '品質加成')}</p>{detail.qualityLines.map((line, i) => <p key={`${i}:${line}`}>{line}</p>)}</div>}
              </div>
            </div>
            {selectedGem.legacyRemoved || selectedGem.internalOnly ? (
              <div className="pt-3 border-t border-amber-600/25 min-w-0">
                <p
                  data-testid={selectedGem.legacyRemoved ? 'gem-engraving-legacy-removed-note' : 'gem-engraving-item-only-note'}
                  className="rounded border border-amber-500/35 bg-amber-950/25 px-3 py-2 text-[11px] leading-snug text-amber-200 break-words"
                >
                  {selectedGem.legacyRemoved ? uiText(
                    locale,
                    '该宝石已在 PoE 2 1.0 中移除，仅保留用于历史构筑兼容与数值计算，导出游戏内 .build 时将自动跳过。',
                    'Removed in PoE 2 1.0. Kept for historical build compatibility and calculations, and omitted from in-game .build exports.',
                    '該寶石已在 PoE 2 1.0 中移除，僅保留用於歷史流派相容與數值計算，匯出遊戲內 .build 時將自動略過。',
                  ) : uiText(
                    locale,
                    '此技能由已穿戴装备自动赋予，无法通过宝石切割直接装备。',
                    'Granted automatically by equipped gear; cannot be engraved directly.',
                    '此技能由已穿戴裝備自動賦予，無法透過寶石切割直接裝備。',
                  )}
                </p>
              </div>
            ) : (
            <div className="pt-3 border-t border-amber-600/25 space-y-2 min-w-0">
              <label className="block text-[11px] text-zinc-400">{uiText(locale, '目标技能组', 'Target Skill Group', '目標技能組')}
                <select data-testid={ids.targetGroupSelect} value={targetGroupId} className={`block mt-1 w-full min-w-0 max-w-full rounded border px-2 py-2 text-xs text-zinc-200 ${styles.select}`} onChange={event => updateSelection({ targetGroupId: event.target.value })}>
                  <option value={GEM_ENGRAVING_NEW_GROUP_ID}>{uiText(locale, '+ 新建独立技能组', '+ New independent skill group', '+ 新建獨立技能組')}</option>
                  {build.skills.map((group, i) => {
                    const baseLabel = formatSkillGroupLabel(group.label, i + 1, locale, { game: build.game, group });
                    const status = groupSupportStatusById?.get(group.id);
                    const badge = status ? formatSupportStatusBadge(status, locale, 'picker') : null;
                    return <option key={group.id} value={group.id}>{badge ? `${baseLabel} (${badge})` : baseLabel}</option>;
                  })}
                </select>
              </label>
              {targetSupportWarning && targetSupportStatus && (
                <p
                  data-testid="gem-engraving-compat-warning"
                  data-support-status={targetSupportStatus.kind}
                  className={`rounded border px-2.5 py-1.5 text-[11px] leading-snug break-words ${
                    !targetSupportStatus.typeCompatible
                      ? 'border-rose-500/45 bg-rose-500/10 text-rose-200'
                      : 'border-amber-500/45 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  {targetSupportWarning}
                </p>
              )}
              <button type="button" data-testid={ids.equipBtn} className="w-full rounded border border-amber-400/65 bg-gradient-to-b from-amber-700/60 to-amber-950/70 py-2.5 px-3 text-sm font-semibold text-amber-100 shadow hover:brightness-125 focus-visible:outline-2 focus-visible:outline-amber-200" onClick={() => onEquipGem({ gem: selectedGem, level: selection.level, quality: selection.quality, targetGroupId })}>
                {selectedGem.category === 'support' ? uiText(locale, '添加辅助宝石', 'Add Support Gem', '新增輔助寶石') : uiText(locale, '装备技能', 'Equip Skill', '裝備技能')}
              </button>
            </div>
            )}
          </> : <p className="text-xs text-zinc-500 py-10 text-center">{uiText(locale, '选择宝石以查看技能详情', 'Select a gem to inspect its details', '選擇寶石以查看技能詳情')}</p>}
        </aside>
      </div>
    </section>
  );
}
