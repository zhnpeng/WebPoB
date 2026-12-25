import type { ReactNode, SyntheticEvent } from 'react';
import { ArrowLeftRight, BookOpen, Plus, X } from 'lucide-react';
import type { CalcOutput, GemDefinition, GemInstance, Locale, SkillGroup } from '@webpob/core';
import { t, uiText } from '@webpob/i18n';
import { GemIcon } from '../GemIcon';
import type { Poe2GemTooltipPortalProps } from './Poe2GemTooltip';
import { getDemandedSpirit, spiritSkillStatus, type SpiritSkillRow } from '../../utils/combatControls';
import { GEM_ENGRAVING_TEST_IDS } from '../../utils/gemEngravingContract';
import { buildGemDetailViewModel, gemDisplayName } from '../../utils/gemEngravingModel';
import { resolveSkillGemQualityBadge } from '../../utils/skillGemQuality';
import { localizeGemTag } from '../../utils/skillsDpsAndSpectre';
import {
  formatSupportStatusBadge, formatSupportStatusTooltip, type SkillGroupSupportAnalysis,
} from '../../utils/skillSupportCompatibility';
import {
  formatPoe2SkillDamageReadout, formatPoe2SupportCapacityLabels, resolvePoe2SkillSourceKind,
  type PartitionedPoe2SkillGem, type PartitionedPoe2SkillGroup, type Poe2SupportGemCapacity,
} from '../../utils/poe2/poe2SkillsUiModel';

export function renderPoe2SkillsCapacityBar(
  locale: Locale, capacity: Poe2SupportGemCapacity, calc: CalcOutput, spiritRows: SpiritSkillRow[],
) {
  const labels = formatPoe2SupportCapacityLabels(locale);
  const accents = { str: 'text-rose-300', dex: 'text-emerald-300', int: 'text-sky-300' };
  const max = calc.defence?.spirit ?? 0;
  const reserved = getDemandedSpirit(calc, spiritRows);
  const free = max - reserved;
  return (
    <div data-testid="poe2-support-capacity-bar"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--plate)] px-3.5 py-2.5 shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
        <strong className="font-sans text-zinc-200">{labels.title}:</strong>
        {(['str', 'dex', 'int'] as const).map(key => {
          const { used, cap, exceeded } = capacity[key];
          return (
            <span key={key} className={exceeded
              ? 'rounded border bg-rose-500/20 border-rose-400/60 text-rose-200 px-1'
              : accents[key]}>
              {labels[key]} ({used}/{cap})
            </span>
          );
        })}
      </div>
      {(max > 0 || spiritRows.length > 0) && (
        <span className={'rounded-full border px-2.5 py-0.5 font-mono text-xs ' +
          (free < 0
            ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
            : 'border-[var(--hair)] bg-[var(--field)] text-[var(--lit)]')}>
          {uiText(locale, '精魂: 已保留', 'Spirit: Reserved', '精魂: 已保留')} {reserved} / {max} · {uiText(locale, '剩余', 'Remaining', '剩餘')} {free}
        </span>
      )}
    </div>
  );
}

interface CardProps {
  locale: Locale;
  group: SkillGroup;
  gems: PartitionedPoe2SkillGroup;
  groupSpirit: SpiritSkillRow[];
  offence: CalcOutput['offence'];
  dpsInfo?: { dps: number; showAverage?: boolean };
  share: number | null;
  isMain: boolean;
  expandedDetails: boolean;
  supportAnalysis: SkillGroupSupportAnalysis;
  replacingId: string;
  nameEditor: ReactNode;
  badges: ReactNode;
  weaponSets: ReactNode;
  actions: ReactNode;
  extras: ReactNode;
  footer: ReactNode;
  displayGemTags: (tags: string[]) => string[];
  combatControls: (def: GemDefinition, instance: GemInstance) => ReactNode;
  fullManaHint: (def: GemDefinition, instance: GemInstance) => ReactNode;
  spectreSelector: (def: GemDefinition, instance: GemInstance) => ReactNode;
  toggleDetails: () => void;
  toggleGroup: () => void;
  update: (id: string, patch: Partial<GemInstance>) => void;
  remove: (id: string) => void;
  replace: (id: string) => void;
  inspect: (def: GemDefinition, instance: GemInstance) => void;
  openAddPicker: (category: 'active' | 'support') => void;
  setTooltip: (tooltip: Poe2GemTooltipPortalProps | null) => void;
}

const metal = {
  red: 'border-rose-400/55 ring-[#4d3338]',
  green: 'border-emerald-400/55 ring-[#334b42]',
  blue: 'border-sky-400/55 ring-[#34465a]',
  white: 'border-zinc-300/55 ring-[#454d5c]',
};

export function poe2SocketName(def: GemDefinition, locale: Locale) {
  const name = gemDisplayName(def, locale);
  return name && (locale === 'en' || !/[a-z]/i.test(name.replace(/\b[IVX]+\b/g, '')))
    ? name : uiText(locale, '未命名宝石', 'Unnamed Gem', '未命名寶石');
}

// Keep the header, rail and fine-tuning drawer bound to the same instance IDs,
// even when an imported group has supports first or several active skills.
export function renderPoe2SkillGroupCard(props: CardProps) {
  const { group, locale, groupSpirit, gems, update, expandedDetails, setTooltip } = props;
  const { primary, extraActives, supports, emptySupportSlots } = gems;
  const source = resolvePoe2SkillSourceKind(group, primary?.def);
  const damage = formatPoe2SkillDamageReadout(props.dpsInfo?.dps, props.dpsInfo?.showAverage, locale);
  const first = primary?.instance ?? group.gems[0];
  const inspectLabel = uiText(locale, '查看技能详细说明', 'View skill details', '查看技能詳細說明');
  const removeLabel = uiText(locale, '移除宝石', 'Remove gem', '移除寶石');

  function spiritText({ instance, def }: PartitionedPoe2SkillGem) {
    const row = groupSpirit.find(entry => entry.instanceId === instance.instanceId);
    if (row) return spiritSkillStatus(row, locale);
    const amount = instance.spiritReservationOverride ?? def.spiritReservation;
    return amount ? (def.category === 'support' ? '+' : '') + amount + ' ' + uiText(locale, '精魂', 'Spirit', '精魂') : null;
  }

  function qualityText({ instance, def }: PartitionedPoe2SkillGem) {
    const badge = def.category === 'active' && resolveSkillGemQualityBadge(instance, props.offence);
    return badge ? '+' + badge.qualityBonus + '% → ' + badge.effectiveQuality + '%' : null;
  }

  function gemButton(gem: PartitionedPoe2SkillGem, square = false) {
    const { def, instance } = gem;
    const name = poe2SocketName(def, locale);
    const status = props.supportAnalysis.socketedStatusByInstanceId.get(instance.instanceId);
    const main = gem === primary;
    const ring = status && !status.ok
      ? status.typeCompatible ? 'border-amber-400 ring-amber-400/40' : 'border-rose-500 ring-rose-500/40'
      : main
        ? source === 'weapon' || source === 'ascendancy'
          ? 'border-slate-300/75 ring-[var(--f-edge)]'
          : props.isMain
            ? 'border-[var(--accent)] ring-[var(--hair)]'
            : 'border-slate-300/65 ring-[var(--f-edge)]'
        : metal[def.color];
    const show = (event: SyntheticEvent<HTMLButtonElement>) => setTooltip({
      gem: def, level: instance.level, quality: instance.quality, locale,
      anchorRect: event.currentTarget.getBoundingClientRect(),
      spiritText: spiritText(gem), effectiveQualityBadge: qualityText(gem),
      statusNotice: status && !status.ok ? {
        kind: status.typeCompatible ? 'conflict' : 'incompatible',
        text: formatSupportStatusTooltip(status, locale) ?? '',
      } : null,
    });
    return (
      <button type="button" aria-label={inspectLabel + ' · ' + name}
        onMouseEnter={show} onFocus={show} onBlur={() => setTooltip(null)} onMouseLeave={() => setTooltip(null)}
        onKeyDown={event => { if (event.key === 'Escape') setTooltip(null); }}
        onClick={() => props.inspect(def, instance)}
        className={square ? 'flex shrink-0 rounded border border-[var(--f-edge)] shadow-md cursor-pointer' :
          'flex shrink-0 cursor-pointer rounded-full border p-[3px] bg-gradient-to-b from-[#1e2636] via-[#0b0e14] to-[#131924] transition hover:brightness-125 ' +
          (main ? 'w-12 h-12 ' : 'w-11 h-11 ') + (status && !status.typeCompatible ? 'ring-2 ' : 'ring-1 ') + ring +
          (!instance.enabled ? ' opacity-50' : main && props.isMain && group.enabled ? ' shadow-[0_0_10px_rgba(232,189,126,0.28)]' : '')}>
        <GemIcon game="poe2" gemId={def.id} color={def.color} name={name}
          shape={square ? 'square' : 'circle'} size={!square && main ? 40 : 36} decorative />
      </button>
    );
  }

  function enabledInput(instance: GemInstance, name: string) {
    return (
      <input type="checkbox" checked={instance.enabled} aria-label={t(locale, 'skills.enabled') + ' · ' + name}
        onChange={event => update(instance.instanceId, { enabled: event.target.checked })}
        className="w-3 h-3 cursor-pointer accent-[#6b7c96]" />
    );
  }

  function editor(instance: GemInstance) {
    const input = 'w-11 bg-[var(--field)] border border-[var(--f-edge)] font-mono text-xs text-center rounded py-0.5 ';
    return (
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
        <label>{uiText(locale, '等级', 'Level', '等級')}: <input type="number" min={1} max={40}
          value={instance.level} className={input + 'text-[#9ec5ff]'}
          onChange={event => update(instance.instanceId, {
            level: Math.max(1, Math.min(40, Math.trunc(Number(event.target.value)) || 1)),
          })} /></label>
        <label>{uiText(locale, '品质', 'Quality', '品質')}: <input type="number" min={0} max={100}
          value={instance.quality} className={input + 'text-emerald-300'}
          onChange={event => update(instance.instanceId, {
            quality: Math.max(0, Math.min(100, Math.trunc(Number(event.target.value)) || 0)),
          })} /></label>
      </div>
    );
  }

  function qualityBadge(gem: PartitionedPoe2SkillGem) {
    const badge = qualityText(gem);
    return badge && <span data-testid="effective-gem-quality-badge"
      title={uiText(locale, '实际生效品质', 'Effective quality', '實際生效品質')}
      className="rounded bg-emerald-500/15 px-1 font-mono text-[10px] text-emerald-300">{badge}</span>;
  }

  function socket(gem: PartitionedPoe2SkillGem) {
    const { instance, def } = gem;
    const id = instance.instanceId;
    const name = poe2SocketName(def, locale);
    const status = props.supportAnalysis.socketedStatusByInstanceId.get(id);
    const badge = status && formatSupportStatusBadge(status, locale);
    const active = def.category === 'active';
    return (
      <div key={id} data-testid={gem === primary ? undefined : 'socketed-gem-row'} data-support-status={status?.kind} className="contents">
        <div className="flex min-w-0 w-[68px] @min-[33rem]:w-[74px] flex-col items-center gap-1 text-center">
          {gemButton(gem)}
          <span title={name} className={'w-full truncate text-[10px] leading-tight ' +
            (active ? (props.isMain ? 'font-semibold text-[var(--lit)]' : 'font-semibold text-zinc-100') : 'text-zinc-300')}>{name}</span>
          {gem !== primary && qualityBadge(gem)}
          {badge && status && (
            <span data-testid="socketed-support-status-badge" data-support-status={status.kind}
              title={formatSupportStatusTooltip(status, locale) ?? undefined}
              className={'max-w-full rounded border px-1 text-[10px] leading-tight ' +
                (status.typeCompatible ? 'border-amber-400/45 bg-amber-500/15 text-amber-200' : 'border-rose-500/45 bg-rose-500/15 text-rose-300')}>
              {badge}
            </span>
          )}
          <div className="flex items-center justify-center gap-0.5 text-zinc-400">
            {enabledInput(instance, name)}
            {!active && primary && (
              <button type="button" data-testid="quick-replace-support-btn" aria-pressed={props.replacingId === id}
                title={uiText(locale, '按 DPS 对比并一键替换此辅助宝石', 'Compare & replace support by DPS', '按 DPS 對比並一鍵替換此輔助寶石')}
                className="rounded p-0.5 cursor-pointer hover:text-cyan-300 aria-pressed:bg-cyan-500/20 aria-pressed:text-cyan-200"
                onClick={() => props.replace(id)}><ArrowLeftRight className="w-3 h-3" /></button>
            )}
            <button type="button" data-testid={GEM_ENGRAVING_TEST_IDS.inspectSocketedBtn} data-gem-id={def.id}
              title={inspectLabel} onClick={() => props.inspect(def, instance)}
              className="p-0.5 cursor-pointer hover:text-zinc-100"><BookOpen className="w-3 h-3" /></button>
            <button type="button" title={removeLabel} aria-label={removeLabel + ' · ' + name}
              onClick={() => props.remove(id)} className="p-0.5 cursor-pointer hover:text-rose-400"><X className="w-3 h-3" /></button>
          </div>
        </div>
        {/* Order controls after the rail without detaching them from their gem row. */}
        {active && (
          <div className="order-last flex flex-wrap items-center gap-1.5 min-w-0 max-w-full empty:hidden">
            {extraActives.length > 0 && <span className="truncate text-xs text-zinc-200">{name}</span>}
            {props.combatControls(def, instance)}
          </div>
        )}
        <div className="order-last min-w-0 basis-full empty:hidden">
          {props.fullManaHint(def, instance)}
          {props.spectreSelector(def, instance)}
        </div>
      </div>
    );
  }

  function emptySocket(index: number) {
    const targetCategory: 'active' | 'support' = index < 0 || !primary ? 'active' : 'support';
    const label = targetCategory === 'active'
      ? uiText(locale, '添加主动技能', 'Add active skill', '新增主動技能')
      : uiText(locale, '添加辅助宝石', 'Add support gem', '新增輔助寶石');
    return (
      <button key={index} type="button" aria-label={label}
        data-testid={index < 0 ? 'poe2-empty-primary-socket' : 'poe2-empty-support-socket'}
        onClick={() => props.openAddPicker(targetCategory)}
        className="flex items-center justify-center w-11 h-11 mx-3 @min-[33rem]:mx-[15px] rounded-full border-2 border-[var(--f-edge)]/85 bg-[var(--paper)] shadow-inner ring-1 ring-[var(--line)] ring-offset-2 ring-offset-[var(--field)] hover:border-[var(--hair)] hover:bg-[var(--high)] text-zinc-500 hover:text-[var(--lit)] transition cursor-pointer">
        <Plus className="w-4 h-4" />
      </button>
    );
  }

  function drawer() {
    const byIndex = new Map([...(primary ? [primary] : []), ...extraActives, ...supports].map(gem => [gem.index, gem]));
    return (
      <div data-testid="poe2-skill-details-drawer" className="rounded border border-[var(--line)] bg-[var(--field)] divide-y divide-[var(--line)]">
        {group.gems.map((instance, index) => {
          const gem = byIndex.get(index);
          const name = gem ? poe2SocketName(gem.def, locale) : uiText(locale, '未知宝石', 'Unknown Gem', '未知寶石');
          const detail = gem && buildGemDetailViewModel(gem.def, instance.level, instance.quality, locale);
          const spirit = gem && spiritText(gem);
          return (
            <div key={instance.instanceId} className="p-2 space-y-1 text-[11px] [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                  {enabledInput(instance, name)}{name}
                </label>
                {editor(instance)}
                {!gem && <button type="button" onClick={() => props.remove(instance.instanceId)}>{removeLabel}</button>}
              </div>
              {detail && (
                <>
                  <div className="text-zinc-400">{detail.tags.join(' · ')}</div>
                  <div className="text-[#a5c2e4]">{[spirit || detail.costLine, ...detail.timingLines, detail.requirementLine].filter(Boolean).join(' · ')}</div>
                  {detail.description && <p className="text-zinc-400">{detail.description}</p>}
                  {[...new Set([...detail.scalingLines, ...detail.statLines, ...detail.qualityLines])].map(line =>
                    <div key={line} className="text-indigo-300">{line}</div>)}
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div key={group.id} data-testid="skill-group-card" data-group-id={group.id}
      className={'rounded-lg border bg-[var(--plate)] shadow-md overflow-visible min-w-0 ' +
        (props.isMain ? 'border-[var(--hair)] ring-1 ring-[var(--accent)]/25' : 'border-[var(--line)]') +
        (!group.enabled ? ' opacity-75' : '')}>
      {/* The primary row spans the header editor and socket rail. */}
      <div data-testid={primary ? 'socketed-gem-row' : undefined}>
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0 bg-[var(--high)]/55 border-b border-[var(--line)] px-3 py-2 rounded-t-lg">
          <div className="flex items-center gap-2 min-w-0 flex-1 basis-48">
            <input type="checkbox" checked={group.enabled} onChange={props.toggleGroup}
              aria-label={t(locale, 'skills.enabled')} className="accent-[#6b7c96] cursor-pointer" />
            {primary ? gemButton(primary, true) : <span className="grid h-9 w-9 place-items-center rounded border border-[var(--f-edge)] text-zinc-500">◇</span>}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1">
                {props.nameEditor}
                {props.badges}
              </div>
              {primary && (
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {props.displayGemTags(primary.def.tags).map(tag => (
                    <span key={tag} className="rounded px-1 text-[9px] text-zinc-400 bg-[var(--field)] border border-[var(--line)]">
                      {localizeGemTag(tag.charAt(0).toUpperCase() + tag.slice(1), locale)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 max-w-full">
            {first && editor(first)}
            {primary && qualityBadge(primary)}
            {props.weaponSets}
            <button type="button" data-testid="skill-group-dps-badge" aria-expanded={expandedDetails}
              title={uiText(locale, '技能详情与宝石编辑', 'Skill details and gem editor', '技能詳情與寶石編輯')}
              className="min-w-[7.5rem] justify-between bg-[var(--field)] border border-[var(--f-edge)] hover:border-[var(--f-over)] rounded px-2.5 py-1 text-[11px] font-mono tabular-nums text-zinc-100 flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition"
              onClick={props.toggleDetails}>
              <span className="flex-1 text-center">
                {damage.hasValue ? damage.label + ': ' + damage.value : damage.value}
              </span>
              {props.share !== null && <span className="text-[var(--lit)]">{props.share.toFixed(1)}%</span>}
              <span aria-hidden="true" className="text-zinc-400">{expandedDetails ? '▾' : '▸'}</span>
            </button>
            {(groupSpirit.length > 0 || primary?.def.isAuraOrBuff) && (
              <button type="button" data-testid="poe2-spirit-toggle-btn" aria-pressed={group.enabled}
                title={uiText(locale, '切换持续技能', 'Toggle persistent skill', '切換持續技能')}
                className="rounded border border-[var(--f-edge)] bg-[var(--field)] px-1.5 text-zinc-400 aria-pressed:border-[var(--hair)] aria-pressed:text-[var(--lit)] aria-pressed:bg-[var(--fade)] cursor-pointer transition"
                onClick={props.toggleGroup}>◈</button>
            )}
            {props.actions}
          </div>
        </div>
        <div className="px-3 py-2.5 space-y-2">
          <div data-testid="poe2-socket-track" className="@container rounded-lg border border-[var(--line)] bg-[var(--field)] px-2.5 py-2 shadow-inner">
            <div className="flex flex-wrap items-start gap-2 @min-[33rem]:gap-3 min-w-0">
              {primary ? socket(primary) : emptySocket(-1)}
              {extraActives.map(socket)}
              <span aria-hidden="true" className="hidden @min-[30rem]:block mt-6 w-3 h-[2px] bg-gradient-to-r from-[var(--f-edge)] to-[var(--line)] shrink-0" />
              {supports.map(socket)}
              {Array.from({ length: emptySupportSlots }, (_, index) => emptySocket(index))}
            </div>
          </div>
        </div>
      </div>
      <div className="px-3 pb-2.5 space-y-2">
        {props.extras}
        {expandedDetails && drawer()}
        {props.footer}
      </div>
    </div>
  );
}
