import { Fragment, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  applyEnemyHitFieldEdit,
  buildEnemyHitConfigPatchFromPreset,
  ENEMY_HIT_RAW_INPUT_KEYS,
  formatCompactHitBound,
  isSolverCeilingReached,
  reconcileBossPresetRawInputs,
  resolveActiveDesktopPoe1BossSkill,
  resolveDesktopBossSkillDisplayDamage,
  resolveEffectivePoe1DesktopEnemyLevel,
  resolveNativeBossPresetDisplayDamage,
  SURVIVE_LAB_RAW_INPUT_KEYS,
  getBossPresetGroupsForGame,
  stripPoe2ClientKeyMarkup,
  type BossSkillPreset,
  type BossSkillPresetDataSource,
  type EnemyCritMode,
  type EnemyDamageRollMode,
  type PlayerSelfCurseId,
  type StatBreakdownFormulaStep,
  findBossSkillPreset,
  getBossSkillPresetsForGame,
  type Build,
  type BuildConfig,
  type CalcDefenceOutput,
  type DefenceActiveBufferItem,
  type DefenceDamageType,
  type DefenceDamageTypeBreakdown,
  type DefenceHitSimulationSummary,
  type DefenceMitigationSourceEntry,
  type EnemyDamageCategory,
  type Locale,
} from '@webpob/core';
import { localizeText, uiText } from '@webpob/i18n';
import {
  localizeBreakdownSource as formatBreakdownSourceLabel,
  localizeBreakdownValue,
  type BreakdownSourceContext,
} from '../utils/breakdownSourceLabel';

interface PanelProps {
  locale: Locale;
  build: Build;
  defence: CalcDefenceOutput;
  updateConfig: (patch: Partial<BuildConfig>) => void;
  sourceContext?: BreakdownSourceContext;
  pending?: boolean;
  onInspectMetric?: (metricLabel: string) => void;
}

const types = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;
const tones = {
  Physical: 'text-zinc-300', Fire: 'text-orange-400', Cold: 'text-sky-400',
  Lightning: 'text-amber-300', Chaos: 'text-purple-400',
};
const colors = {
  Physical: '#d4d4d8', Fire: '#fb923c', Cold: '#38bdf8', Lightning: '#fcd34d', Chaos: '#c084fc',
};

export function typeName(locale: Locale, type: DefenceDamageType) {
  switch (type) {
    case 'Physical': return uiText(locale, '物理', 'Physical', '物理');
    case 'Fire': return uiText(locale, '火焰', 'Fire', '火焰');
    case 'Cold': return uiText(locale, '冰霜', 'Cold', '冰冷');
    case 'Lightning': return uiText(locale, '闪电', 'Lightning', '閃電');
    case 'Chaos': return uiText(locale, '混沌', 'Chaos', '混沌');
  }
}

const amount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 });
const pct = (n: number) => `${Number(n.toFixed(2))}%`;
const signed = (n: number) => `${n >= 0 ? '+' : ''}${pct(n)}`;
const mult = (n: number) => `×${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const control = 'min-w-0 max-w-full rounded border border-[var(--f-edge)] bg-[var(--field)] px-2 py-1.5 text-xs text-zinc-200 focus-visible:outline-[var(--f-over)]';

function MaxHitGrid({ locale, defence, onInspectMetric }: Pick<PanelProps, 'locale' | 'defence' | 'onInspectMetric'>) {
  const summary = defence.mitigationBreakdown;
  const fallback = {
    Physical: defence.maxPhysHitTaken,
    Fire: defence.maxFireHitTaken ?? defence.maxEleHitTaken,
    Cold: defence.maxColdHitTaken ?? defence.maxEleHitTaken,
    Lightning: defence.maxLightningHitTaken ?? defence.maxEleHitTaken,
    Chaos: defence.maxChaosHitTaken,
  };
  const cards = types.map(type => {
    const row = summary?.byType.find(row => row.damageType === type);
    const value = row?.maxHitTaken ?? fallback[type];
    const immune = Boolean(row?.maxHitBreakdown?.immune);
    const capped = Boolean(row?.maxHitBreakdown?.solverCapped || (!immune && value != null && isSolverCeilingReached(value)));
    return { type, value, effective: row?.effectiveMaxHitTaken, immune, capped };
  });
  const highest = Math.max(0, ...cards.filter(card => !card.immune && !card.capped).map(card => card.value ?? 0));
  const weakest = summary?.weakestMaxHitType ?? cards.reduce((min, card) =>
    (card.value ?? Infinity) < (min.value ?? Infinity) ? card : min).type;

  return (
    <div className="space-y-1.5">
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        {uiText(locale, '单次击中最大承受', 'Maximum Hit Taken', '單次擊中最大承受')}
      </h4>
      <div data-testid="calcs-max-hit-grid" className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {cards.map(({ type, value, effective, immune, capped }) => (
          <button type="button" key={type} disabled={!onInspectMetric}
            onClick={() => onInspectMetric?.(`${type} Max Hit`)}
            style={{ borderLeftColor: colors[type] }}
            className={`flex min-w-0 flex-col gap-1 rounded-md border border-[var(--line)] border-l-[3px] bg-[var(--field)] px-2.5 py-2 text-left transition enabled:hover:bg-[var(--high)]/70 focus-visible:outline-[var(--f-over)] ${tones[type]} ${type === weakest ? 'ring-1 ring-rose-400/35' : ''}`}>
            <span className="flex w-full flex-wrap items-center justify-between gap-1 font-medium">
              {typeName(locale, type)}{type === weakest && <span data-testid="calcs-weakest-max-hit" className="rounded bg-rose-400/10 px-1.5 text-[10px] font-semibold text-rose-300">{uiText(locale, '最弱', 'Weakest', '最弱')}</span>}
            </span>
            <span className="block text-lg sm:text-xl font-bold font-mono tabular-nums text-white [overflow-wrap:anywhere]">
              {immune ? uiText(locale, '免疫', 'Immune', '免疫') : value == null ? '—' : capped ? formatCompactHitBound(value, locale) : amount(value)}
            </span>
            {!immune && !capped && summary?.critMode === 'Always' && effective != null && effective !== value && (
              <span className="block text-[10px] text-zinc-300">
                {uiText(locale, '必暴', 'Always Crit', '必暴')} · {amount(effective)}
              </span>
            )}
            <span aria-hidden className="mt-auto h-1.5 w-full rounded-full bg-zinc-900">
              <span className="block h-full rounded-full" style={{ width: `${immune || capped ? 100 : fill(value ?? 0, highest)}%`, backgroundColor: colors[type] }} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

type SummaryProps = { locale: Locale; summary: DefenceHitSimulationSummary };
const chip = 'min-w-0 break-words rounded border border-current/20 bg-current/5 px-1.5 py-0.5 text-[10px]';
const toggle = `${control} hover:border-[var(--f-over)] aria-expanded:border-[var(--hair)] aria-expanded:bg-[var(--fade)] aria-expanded:text-[var(--lit)]`;
const segmented = 'flex min-w-0 flex-wrap items-center gap-0.5 bg-[var(--field)] p-0.5 rounded border border-[var(--line)]';
const pressed = 'aria-pressed:border-[var(--hair)] aria-pressed:bg-[var(--fade)] aria-pressed:text-[var(--lit)]';
const segment = `rounded-sm border border-transparent px-2 py-1 text-zinc-200 hover:bg-[var(--high)]/65 disabled:opacity-40 focus-visible:outline-[var(--f-over)] ${pressed}`;
const toolbar = 'flex flex-wrap items-center gap-2 border border-[var(--line)] bg-[var(--field)] rounded-md p-2.5';

function Restrictions({ locale, flags }: { locale: Locale; flags: Pick<BossSkillPreset, 'cannotBeEvaded' | 'cannotBeDodged' | 'cannotBeBlocked' | 'cannotBeSuppressed'> }) {
  return <>
    {flags.cannotBeEvaded && <span className={`${chip} text-rose-300`}>{uiText(locale, '无法闪避', 'Cannot Evade', '無法閃避')}</span>}
    {flags.cannotBeDodged && <span className={`${chip} text-rose-300`}>{uiText(locale, '无法躲避', 'Cannot Dodge', '無法躲避')}</span>}
    {flags.cannotBeBlocked && <span className={`${chip} text-rose-300`}>{uiText(locale, '无法格挡', 'Unblockable', '無法格擋')}</span>}
    {flags.cannotBeSuppressed && <span className={`${chip} text-rose-300`}>{uiText(locale, '无法压制', 'Unsuppressable', '無法壓抑')}</span>}
  </>;
}

function Telemetry({ locale, summary }: SummaryProps) {
  const avoidance = summary.avoidanceSummary;
  const metrics = [
    [uiText(locale, '受击前规避率', 'Enemy Miss & Avoid %', '受擊前規避率'), summary.enemyMissChancePct, '%'],
    [uiText(locale, '未减免伤害占比', 'Unmitigated Damage %', '未減免傷害佔比'), summary.unmitigatedDamagePct, '%'],
    [uiText(locale, '致死前期望受击次数', 'Hits Before Death', '致死前期望受擊次數'), summary.expectedHitsBeforeDeath, ''],
    [uiText(locale, '致死前存活时间', 'Time Before Death', '致死前存活時間'), summary.timeBeforeDeathSec, uiText(locale, ' 秒', ' s', ' 秒')],
  ] as const;
  return (
    <section data-testid="calcs-ehp-telemetry" className="min-w-0 flex-[1_1_30rem]">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrics.map(([label, value, unit]) => (
          <div key={label} className="flex flex-col justify-between rounded-md border border-[var(--line)] bg-[var(--field)] px-2.5 py-2 [overflow-wrap:anywhere]">
            <dt className="text-balance text-zinc-400">{label}</dt>
            <dd className="mt-1 font-mono tabular-nums text-base font-bold text-white">
              {value == null ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + unit}
            </dd>
          </div>
        ))}
      </dl>
      {avoidance && <div className="mt-2 flex flex-wrap gap-1 text-zinc-300">
        <span className={chip}>{uiText(locale, '闪避', 'Evade', '閃避')} {pct(avoidance.evadePct)}</span>
        <span className={chip}>{uiText(locale, '格挡', 'Block', '格擋')} {pct(avoidance.blockPct)}</span>
        <span className={chip}>{uiText(locale, '压制', 'Suppress', '壓抑')} {pct(avoidance.suppressPct)}</span>
        <span className={chip}>{uiText(locale, '躲避', 'Dodge', '躲避')} {pct(avoidance.dodgePct)}</span>
        {avoidance.deflectPct != null && <span className={chip}>{uiText(locale, '偏斜', 'Deflect', '偏斜')} {pct(avoidance.deflectPct)}</span>}
        <Restrictions locale={locale} flags={avoidance} />
      </div>}
    </section>
  );
}

function RecoveryPhaseTimeline({ locale, defence, game }: Pick<PanelProps, 'locale' | 'defence'> & { game: Build['game'] }) {
  const [outOfCombat, setOutOfCombat] = useState(true);
  const delay = Math.max(0, defence.esRechargeDelay ?? (game === 'poe1' ? 2 : 4));
  const lifeRate = (defence.netLifeRegen ?? defence.lifeRegen) + (outOfCombat ? 0 : defence.lifeLeechRate ?? 0);
  const esRate = (defence.netEsRegen ?? defence.esRegen) + (outOfCombat ? 0 : defence.esLeechRate ?? 0);
  const manaRate = (defence.netManaRegen ?? defence.manaRegen) + (outOfCombat ? 0 : defence.manaLeechRate ?? 0);
  const showMana = (defence.momPct ?? 0) > 0 || (defence.manaRecoupPct ?? 0) > 0;
  const title = uiText(locale, '随时间恢复', 'Recovery Over Time', '隨時間恢復');
  const seconds = uiText(locale, '秒', 's');
  const checkpoints = [...new Set([delay, 5, 10])].sort((a, b) => a - b);
  const pools = [
    { name: uiText(locale, '生命', 'Life'), size: defence.life, rate: lifeRate,
      extra: outOfCombat ? Math.max(0, defence.lifeRecharge ?? 0) : 0,
      tone: 'text-rose-300', bar: 'bg-rose-500' },
    { name: uiText(locale, '能量护盾', 'Energy Shield', '能量護盾'), size: defence.energyShield, rate: esRate,
      extra: outOfCombat ? Math.max(0, defence.esRecharge ?? 0) : 0,
      tone: 'text-sky-300', bar: 'bg-sky-400' },
    { name: uiText(locale, '魔力', 'Mana'), size: showMana ? Math.max(0, defence.manaUnreserved) : 0,
      rate: manaRate, extra: 0, tone: 'text-blue-300', bar: 'bg-blue-400' },
    { name: uiText(locale, '符文结界', 'Runic Ward', '符文結界'), size: game === 'poe2' ? defence.ward ?? 0 : 0,
      rate: defence.netWardRegen ?? defence.wardRegen ?? 0, extra: 0, tone: 'text-indigo-300', bar: 'bg-indigo-400' },
  ].filter(pool => pool.size > 0).map(pool => {
    const { rate, extra, size } = pool;
    // An empty pool cannot accumulate a deficit, but degen still offsets recharge.
    const clamp = (value: number) => Math.min(size, Math.max(0, value));
    const atDelay = clamp(rate * delay);
    const postRate = rate + extra;
    const at = (t: number) => clamp(t <= delay ? rate * t : atDelay + postRate * (t - delay));
    const full = rate > 0 && atDelay === size ? size / rate
      : postRate > 0 ? delay + (size - atDelay) / postRate : Number.POSITIVE_INFINITY;
    return { ...pool, postRate, full, at, delayFill: fill(atDelay, size), finalFill: fill(at(10), size) };
  });
  if (pools.length === 0) return null;

  return (
    <section data-testid="calcs-recovery-phase-panel" className="rounded-md border border-[var(--line)] bg-[var(--field)] p-2.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-zinc-200">{title}</h4>
        <div className={segmented}>
          <button type="button" className={segment} aria-pressed={outOfCombat} onClick={() => setOutOfCombat(true)}>
            {uiText(locale, '未受击时', 'Out of Combat', '未受擊時')}
          </button>
          <button type="button" className={segment} aria-pressed={!outOfCombat} onClick={() => setOutOfCombat(false)}>
            {uiText(locale, '受击时', 'In Combat', '受擊時')}
          </button>
        </div>
      </div>
      {pools.map(({ name, size, tone, bar, rate, extra, postRate, full, at, delayFill, finalFill }) => {
        const pinPct = Math.min(delayFill, finalFill);
        return (
          <div key={name} className="rounded-md border border-[var(--line)] bg-[var(--plate)] p-2.5 space-y-2 tabular-nums">
            <div className="flex flex-wrap items-center gap-2">
              <strong className={tone}>{name} {amount(size)}</strong>
              <span className={`${chip} ${Number.isFinite(full) ? 'text-emerald-300' : 'text-rose-300'}`}>
                {Number.isFinite(full)
                  ? full.toFixed(1) + uiText(locale, ' 秒回满', 's to full', ' 秒回滿')
                  : uiText(locale, '无法回满', 'No net recovery', '無法回滿')}
              </span>
              <span className="ml-auto font-mono text-zinc-300">
                {extra > 0 && `${amount(rate)} → `}{amount(postRate)}/{seconds}
              </span>
            </div>
            <div className="relative">
              <div aria-hidden className="relative flex h-3 overflow-hidden rounded bg-zinc-900 border border-zinc-800"
                data-fill-delay={Math.round(delayFill)} data-fill-10s={Math.round(finalFill)}>
                <span className={`${bar} opacity-50`} style={{ width: `${pinPct}%` }} />
                <span className={bar} style={{ width: `${Math.max(0, finalFill - delayFill)}%` }} />
              </div>
              {extra > 0 && delay <= 10 && (
                <div data-testid="calcs-recharge-start" data-pin-pct={Math.round(pinPct)} className="mt-1 text-[10px] text-sky-300">
                  <span aria-hidden className="absolute top-0 h-3 w-0.5 bg-sky-300" style={{ left: `min(${pinPct}%, 100% - 2px)` }} />
                  <span className="relative block w-fit" style={{ left: `${pinPct}%`, transform: `translateX(-${pinPct}%)` }}>
                    {uiText(locale, '开始充能', 'Recharge Starts', '開始充能')} · {delay}{seconds}
                  </span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap justify-between gap-1 font-mono text-zinc-300">
              {checkpoints.map(t => <span key={t}>{t}{seconds}: {Math.round(fill(at(t), size))}%</span>)}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function presetLabel(name: BossSkillPreset['name'], locale: Locale) {
  const label = localizeText(name, locale);
  return locale === 'en' ? label : label.replace(/^T(\d+) /, locale === 'zh-CN' ? '$1 阶' : '$1 階');
}

function presetSourceLabel(dataSource: BossSkillPresetDataSource, locale: Locale) {
  return dataSource === 'pob-upstream'
    ? uiText(locale, '上游校准', 'Verified', '上游校準')
    : uiText(locale, '参考压测', 'Reference', '參考壓測');
}

function SkillEmblem({ id, type }: { id: string; type: DefenceDamageType }) {
  return (
    <span className={`grid size-9 shrink-0 place-items-center rounded-md border border-zinc-700/80 bg-[#0c0c0f] ${tones[type]}`}>
      <svg aria-hidden viewBox="0 0 32 32" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="16" cy="16" r="13" fill="currentColor" opacity=".08" />
        {/ball|volley|spear|orb|bolts/.test(id) ? <>
          <path d="M4 18 13 8M5 26 15 16M14 27 24 17" />
          <circle cx="20" cy="12" r="7" fill="currentColor" fillOpacity=".35" />
          <circle cx="20" cy="12" r="3" fill="white" />
        </> : /slam|cleave|sword/.test(id) ? <>
          <path d="M12 4h8v10h4l-8 8-8-8h4z" fill="currentColor" fillOpacity=".4" />
          <path d="m4 19 6 4-5 3h22l-5-3 6-4" />
        </> : /beam|corridor/.test(id) ? <>
          <path d="m4 23 23-20-18 24z" fill="currentColor" fillOpacity=".5" />
          <path d="m3 16 8-6m5 18 6-8M23 8h6m-5-5v10" />
        </> : <>
          <path d="m16 2 3 10 9-4-6 8 6 8-9-4-3 10-3-10-9 4 6-8-6-8 9 4z" fill="currentColor" fillOpacity=".35" />
          <circle cx="16" cy="16" r="3" fill="white" />
        </>}
      </svg>
    </span>
  );
}

function BossCards({ locale, game, preset, choose }: {
  locale: Locale;
  game: Build['game'];
  preset?: BossSkillPreset;
  choose: (id: string, count?: number) => void;
}) {
  const groups = getBossPresetGroupsForGame(game);
  const [groupId, setGroupId] = useState(preset?.bossId);
  const [uber, setUber] = useState(!!preset?.isUber);
  const group = groups.find(g => g.bossId === groupId) ?? groups[0];
  if (!group) return null;
  const skills = uber ? group.uberPresets : group.normalPresets;
  return (
    <section className="space-y-2" data-testid="calcs-boss-cards">
      <div className="flex flex-wrap items-center gap-2">
        <select className={control} value={group.bossId} aria-label={uiText(locale, '首领', 'Boss', '首領')}
          onChange={event => {
            const next = groups.find(g => g.bossId === event.currentTarget.value);
            if (!next) return;
            setGroupId(next.bossId);
            setUber(!next.normalPresets.length || (uber && !!next.uberPresets.length));
          }}>
          {groups.map(g => <option key={g.bossId} value={g.bossId}>{presetLabel(g.bossName, locale)}</option>)}
        </select>
        <div className={segmented}>
          <button type="button" className={segment} aria-pressed={!uber} disabled={!group.normalPresets.length}
            onClick={() => setUber(false)}>{uiText(locale, '普通', 'Normal', '普通')}</button>
          <button type="button" className={segment} aria-pressed={uber} disabled={!group.uberPresets.length}
            onClick={() => setUber(true)}>{uiText(locale, '终极', 'Uber', '終極')}</button>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 @max-md:!grid-cols-1">
        {skills.map(skill => {
          const min = resolveNativeBossPresetDisplayDamage(skill, undefined, 'Min');
          const max = resolveNativeBossPresetDisplayDamage(skill, undefined, 'Max');
          const dominant = types.reduce((a, b) => max[b] > max[a] ? b : a);
          const count = skill.defaultHitCount ?? 1;
          return (
            <div key={skill.id} className="flex min-w-0 flex-col gap-1">
              <button type="button" className={`flex flex-1 items-start gap-2.5 rounded-md border border-[var(--line)] bg-[var(--field)] p-2.5 text-left transition hover:border-[var(--f-over)] focus-visible:outline-[var(--f-over)] ${pressed}`}
                data-testid={`calcs-boss-card-${skill.id}`} aria-pressed={preset?.id === skill.id}
                onClick={() => choose(skill.id, 1)}>
                <SkillEmblem id={skill.id} type={dominant} />
                <span className="min-w-0 flex-1 space-y-1.5 [overflow-wrap:anywhere]">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <strong className="text-xs text-white">{presetLabel(skill.name, locale)}</strong>
                    <span
                      data-testid={`calcs-boss-card-source-${skill.id}`}
                      className={`${chip} ${
                        skill.dataSource === 'pob-upstream'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-zinc-700/80 bg-zinc-800/70 text-zinc-400'
                      }`}
                    >
                      {presetSourceLabel(skill.dataSource, locale)}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {types.map(type => max[type] > 0 && (
                      <span className={`${chip} ${tones[type]}`} key={type}>
                        {typeName(locale, type)} {amount(min[type])}{min[type] !== max[type] && `–${amount(max[type])}`}
                      </span>
                    ))}
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {types.map(type => {
                      const pen = skill.penetration?.[type === 'Physical' ? 'PhysicalOverwhelm' : type];
                      return pen ? <span className={`${chip} ${tones[type]}`} key={type}>
                        {type === 'Physical' ? uiText(locale, '物理碾压', 'Overwhelm', '物理壓制')
                          : typeName(locale, type) + uiText(locale, '穿透', ' Pen', '穿透')} {pct(pen)}
                      </span> : null;
                    })}
                    <Restrictions locale={locale} flags={skill} />
                  </span>
                </span>
              </button>
              {count > 1 && <button type="button" className={`${control} text-zinc-200 hover:border-[var(--f-over)]`}
                onClick={() => choose(skill.id, count)}>
                {uiText(locale, `连击 ${count} 次`, `${count}-Hit Volley`, `連擊 ${count} 次`)}
              </button>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

type RawInputs = NonNullable<BuildConfig['rawInputs']>;

function SurviveControls({ locale, summary, raw, updateConfig }: SummaryProps & {
  raw: RawInputs;
  updateConfig: PanelProps['updateConfig'];
}) {
  const count = Math.max(1, Math.min(20, Math.trunc(Number(raw.enemyHitCount ?? summary.hitCount)) || 1));
  const recoveryValue = raw.enemyHitIncludeRecovery ?? summary.includeInterHitRecovery;
  const recovery = recoveryValue === true || recoveryValue === 'true' || Number(recoveryValue) === 1;
  const rollModes: Record<EnemyDamageRollMode, string> = {
    Min: uiText(locale, '最小', 'Min'), Average: uiText(locale, '平均', 'Avg'), Max: uiText(locale, '最大', 'Max'),
  };
  const critModes: Record<EnemyCritMode, string> = {
    Average: uiText(locale, '平均', 'Avg'), Never: uiText(locale, '不暴击', 'Never', '不暴擊'), Always: uiText(locale, '必暴', 'Always'),
  };
  const curses: Record<PlayerSelfCurseId, string> = {
    None: uiText(locale, '无诅咒', 'No Curse', '無詛咒'),
    Vulnerability: uiText(locale, '脆弱', 'Vulnerability'),
    ElementalWeakness: uiText(locale, '元素要害', 'Ele Weakness'),
    Despair: uiText(locale, '绝望', 'Despair', '絕望'),
    Flammability: uiText(locale, '易燃', 'Flammability'),
    Frostbite: uiText(locale, '冻伤', 'Frostbite', '凍傷'),
    Conductivity: uiText(locale, '导电', 'Conductivity', '導電'),
    TemporalChains: uiText(locale, '时空锁链', 'Temporal Chains', '時空鎖鏈'),
  };
  function change(values: RawInputs) {
    updateConfig({ rawInputs: { ...raw, ...values } });
  }
  function stress(label: string, values: RawInputs) {
    const active = Object.entries(values).every(([key, value]) => raw[key] === value);
    return (
      <button type="button" aria-pressed={active} className={segment} onClick={() => {
        const rawInputs = { ...raw };
        if (active) {
          for (const key of Object.keys(values)) delete rawInputs[key];
        } else Object.assign(rawInputs, values);
        updateConfig({ rawInputs });
      }}>{label}</button>
    );
  }
  return (
    <section data-testid="calcs-survive-controls" className={`${toolbar} !items-end`}>
      <fieldset className="min-w-0" data-testid="calcs-roll-mode">
        <legend className="mb-1 text-zinc-400">{uiText(locale, '伤害范围', 'Damage Roll', '傷害範圍')}</legend>
        <div className={segmented}>
          {Object.entries(rollModes).map(([id, label]) => (
            <button key={id} className={segment} type="button" aria-pressed={(raw.enemyHitRollMode ?? summary.rollMode ?? 'Average') === id}
              onClick={() => change({ enemyHitRollMode: id })}>{label}</button>
          ))}
        </div>
      </fieldset>
      <fieldset className="min-w-0" data-testid="calcs-crit-mode">
        <legend className="mb-1 text-zinc-400">{uiText(locale, '敌方暴击', 'Enemy Crit', '敵方暴擊')}</legend>
        <div className={segmented}>
          {Object.entries(critModes).map(([id, label]) => (
            <button key={id} className={segment} type="button" aria-pressed={(raw.enemyHitCritMode ?? summary.critMode ?? 'Average') === id}
              onClick={() => change({ enemyHitCritMode: id })}>{label}</button>
          ))}
        </div>
      </fieldset>
      <div data-testid="calcs-hit-count-stepper" className={`${segmented} tabular-nums`}>
        <button className={segment} type="button" aria-label={uiText(locale, '减少击中次数', 'Remove hit', '減少擊中次數')}
          disabled={count <= 1} onClick={() => change({ enemyHitCount: count - 1 })}>−</button>
        <span>{count} {uiText(locale, '连击', count === 1 ? 'Hit' : 'Hits', '連擊')}</span>
        <button className={segment} type="button" aria-label={uiText(locale, '增加击中次数', 'Add hit', '增加擊中次數')}
          disabled={count >= 20} onClick={() => change({ enemyHitCount: count + 1 })}>+</button>
      </div>
      {count > 1 && <div className={segmented}><button className={segment} type="button" aria-pressed={recovery}
        onClick={() => change({ enemyHitIncludeRecovery: !recovery })}>
        {uiText(locale, '计入连击间回复', 'Inter-Hit Regen', '計入連擊間回復')}
      </button></div>}
      <div data-testid="calcs-stress-toggles" className={segmented}>
        {stress(uiText(locale, '-12% 最大抗性', '-12% Max Res'), { simMapMinusMaxRes: 12 })}
        {stress(uiText(locale, '+100% 物理额外元素', '+100% Phys as Extra Ele', '+100% 物理額外元素'), { simMapPhysAsExtraEle: 100 })}
        {stress(uiText(locale, '被感电 30%', 'Shocked 30%', '被感電 30%'), { simPlayerShocked: true, simPlayerShockVal: 30 })}
        <select className={control} value={String(raw.simPlayerCurse ?? 'None')}
          aria-label={uiText(locale, '自身诅咒', 'Self Curse', '自身詛咒')}
          onChange={event => change({ simPlayerCurse: event.currentTarget.value })}>
          {Object.entries(curses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
    </section>
  );
}

export function editCustomHitInputs(
  raw: RawInputs,
  key: string,
  value: string,
  rolledDamage?: BossSkillPreset['damage'],
  effectiveEnemyLevel?: number,
  summaryRollMode?: EnemyDamageRollMode,
) {
  return applyEnemyHitFieldEdit(raw, key, value, {
    rolledDamage,
    effectiveEnemyLevel,
    summaryRollMode,
  });
}

export function HitSimulator({ locale, build, updateConfig, defence, pending }: PanelProps) {
  const raw = reconcileBossPresetRawInputs(build.game, build.config.rawInputs, {
    enemyLevel: build.config.enemyLevel,
  }) ?? {};
  const hasNumbers = ENEMY_HIT_RAW_INPUT_KEYS.some(key =>
    key !== 'bossSkillPreset' && key !== 'enemyDamageType' && raw[key] != null && raw[key] !== '');
  const imported = build.game === 'poe1' && typeof raw.presetBossSkills === 'string' && raw.presetBossSkills !== 'None'
    ? raw.presetBossSkills : undefined;
  const nativePreset = findBossSkillPreset(build.game, String(raw.bossSkillPreset ?? ''));
  const desktopSkill = resolveActiveDesktopPoe1BossSkill(build.game, build.config, build.level);
  const cardPreset = nativePreset ?? (desktopSkill?.presetId ? findBossSkillPreset(build.game, desktopSkill.presetId) : undefined);
  const custom = !nativePreset && !desktopSkill && (hasNumbers || (!pending && !!defence.mitigationBreakdown?.isCustomHit));
  const [expanded, setExpanded] = useState(custom || (Boolean(desktopSkill) && hasNumbers));
  const summary = defence.mitigationBreakdown;
  const roll = raw.enemyHitRollMode ?? summary?.rollMode;
  const mode = roll === 'Min' || roll === 'Max' ? roll : 'Average';
  const effectiveEnemyLevel = build.game === 'poe1'
    ? resolveEffectivePoe1DesktopEnemyLevel(
        build.config.enemyLevel,
        nativePreset?.isUber || ((raw.enemyIsBoss === 'Uber' || raw.__enemyIsUber === true) && build.config.enemyIsBoss === 'Pinnacle')
          ? 'Uber'
          : nativePreset?.enemyIsBoss ?? build.config.enemyIsBoss,
        build.level,
      )
    : build.config.enemyLevel;
  const activeNativeDamage = nativePreset
    ? resolveNativeBossPresetDisplayDamage(nativePreset, raw, mode, true, effectiveEnemyLevel)
    : undefined;
  const desktopDamage = desktopSkill ? resolveDesktopBossSkillDisplayDamage(desktopSkill, raw, mode) : undefined;
  const [browse, setBrowse] = useState<boolean>();
  const showCards = browse ?? (!!summary && !!cardPreset);
  const categories: Record<EnemyDamageCategory, string> = {
    Average: uiText(locale, '平均', 'Average', '平均'),
    Melee: uiText(locale, '近战', 'Melee', '近戰'),
    Projectile: uiText(locale, '投射物', 'Projectile', '投射物'),
    Spell: uiText(locale, '法术', 'Spell', '法術'),
    SpellProjectile: uiText(locale, '法术投射物', 'Spell Projectile', '法術投射物'),
  };
  const activeCategory = desktopSkill?.damageType ?? String(raw.enemyDamageType ?? 'Average');
  const isDotSimulation = activeCategory === 'DamageOverTime';

  function choosePreset(id: string, count?: number) {
    if (id.startsWith('desktop:')) return;
    const next = findBossSkillPreset(build.game, id);
    const patch = buildEnemyHitConfigPatchFromPreset(raw, next ?? null, build.config);
    if (count != null && patch.rawInputs) patch.rawInputs.enemyHitCount = count;
    setExpanded(false);
    setBrowse(undefined);
    updateConfig(patch);
  }

  function edit(key: string, value: string) {
    if (key === 'enemyDamageType' && (nativePreset || desktopSkill) && types.some(type => type !== 'Physical' && Number(raw[`enemy${type}Pen`]) > 0)) {
      setExpanded(true);
    }
    updateConfig({ rawInputs: editCustomHitInputs(raw, key, value, activeNativeDamage, effectiveEnemyLevel, mode) });
  }

  function field(type: DefenceDamageType, penetration: boolean) {
    const overwhelm = penetration && type === 'Physical';
    const key = overwhelm ? 'enemyPhysicalOverwhelm' : `enemy${type}${penetration ? 'Pen' : 'Damage'}`;
    const label = overwhelm ? uiText(locale, '物理碾压', 'Overwhelm', '物理壓制')
      : typeName(locale, type) + (penetration ? uiText(locale, '穿透', ' Pen', '穿透') : '');
    return (
      <label key={key} className="min-w-0 space-y-1">
        <span className={tones[type]}>{label}{penetration && ' %'}</span>
        <input
          type="number" min="0" step="any" inputMode="decimal"
          data-testid={`calcs-custom-${penetration ? 'pen' : 'hit'}-${overwhelm ? 'overwhelm' : type.toLowerCase()}`}
          className={`${control} block w-full font-mono`}
          placeholder={uiText(locale, '默认', 'Auto', '預設')}
          value={String(!penetration && activeNativeDamage ? activeNativeDamage[type] : raw[key] ?? '')}
          onChange={event => edit(key, event.currentTarget.value)}
        />
      </label>
    );
  }

  return (
    <div className="min-w-0 space-y-2" data-testid="calcs-hit-simulator">
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        {uiText(locale, '首领生存模拟', 'Boss Survive Lab', '首領生存模擬')}
      </h4>
      <div className={toolbar}>
        <select
          className={`${control} flex-[1_1_14rem] truncate`}
          data-testid="calcs-boss-preset-select"
          aria-label={uiText(locale, '首领技能预设', 'Boss Skill Preset', '首領技能預設')}
          value={desktopSkill ? `desktop:${desktopSkill.upstreamName}` : (nativePreset?.id ?? (custom ? 'custom' : 'default'))}
          onChange={event => choosePreset(event.currentTarget.value)}
        >
          <option value="default">{uiText(locale, '默认敌人', 'Default Enemy', '預設敵人')}</option>
          {desktopSkill && desktopDamage && (() => {
            const activeTypes = types.filter(type => desktopDamage[type] > 0);
            const detail = desktopSkill.damageType === 'DamageOverTime'
              ? uiText(locale, '持续伤害', 'Damage Over Time', '持續傷害')
              : activeTypes.length > 0
                ? activeTypes.map(type => `${typeName(locale, type)} ${amount(desktopDamage[type])}`).join(' + ')
                : uiText(locale, '0 伤害', '0 Damage', '0 傷害');
            const overrideSuffix = hasNumbers
              ? uiText(locale, '（自定义覆盖）', ' (Custom Override)', '（自訂覆寫）')
              : '';
            return (
              <option value={`desktop:${desktopSkill.upstreamName}`}>
                {presetLabel(desktopSkill.displayName, locale)}{overrideSuffix} · {detail}
              </option>
            );
          })()}
          {getBossSkillPresetsForGame(build.game).map(skill => {
            const damage = resolveNativeBossPresetDisplayDamage(
              skill,
              raw,
              mode,
              skill.id === nativePreset?.id,
              effectiveEnemyLevel,
            );
            return <option key={skill.id} value={skill.id}>
              {presetLabel(skill.name, locale)} · {types.filter(type => damage[type] > 0)
                .map(type => `${typeName(locale, type)} ${amount(damage[type])}`).join(' + ')}
            </option>;
          })}
          {custom && <option value="custom">{uiText(locale, '自定义来伤', 'Custom Hit', '自訂來傷')}</option>}
        </select>
        <select
          className={`${control} disabled:opacity-70`} data-testid="calcs-hit-category-select"
          aria-label={uiText(locale, '击中类别', 'Hit Category', '擊中類別')}
          value={activeCategory}
          disabled={Boolean(desktopSkill)}
          onChange={event => edit('enemyDamageType', event.currentTarget.value)}
        >
          {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          {isDotSimulation && (
            <option value="DamageOverTime">{uiText(locale, '持续伤害', 'Damage Over Time', '持續傷害')}</option>
          )}
        </select>
        <button type="button" data-testid="calcs-custom-hit-toggle" aria-expanded={expanded}
          className={`${toggle} inline-flex items-center gap-1`} onClick={() => setExpanded(!expanded)}>
          <ChevronRight aria-hidden className={`size-3 ${expanded ? 'rotate-90' : ''}`} />
          {uiText(locale, '自定义来伤数值', 'Custom Hit Values', '自訂來傷數值')}
        </button>
        <button type="button" className={toggle} aria-expanded={showCards} onClick={() => setBrowse(!showCards)}>
          {uiText(locale, '浏览首领技能卡', 'Browse Boss Cards', '瀏覽首領技能卡')}
        </button>
        {(custom || nativePreset || desktopSkill || imported || raw.enemyDamageType != null || SURVIVE_LAB_RAW_INPUT_KEYS.some(key => raw[key] != null)) && (
          <button type="button" className={`${control} hover:border-[var(--f-over)]`} data-testid="calcs-hit-reset-btn" onClick={() => choosePreset('default')}>
            {uiText(locale, '重置', 'Reset', '重設')}
          </button>
        )}
      </div>
      {isDotSimulation && (
        <p data-testid="calcs-dot-preset-notice" className="rounded border border-amber-400/20 bg-amber-400/5 px-2.5 py-1.5 text-amber-200">
          {uiText(
            locale,
            '当前为持续伤害首领预设，单次击中来伤与击中有效生命池均按 0 计算；请在下方各伤害类型的「持续伤害有效生命池」查看抗性与额外减伤效果。',
            'Active Boss preset deals Damage Over Time: incoming hit damage and hit Effective Hit Pool are 0. Inspect Effective DoT Pool per damage type below.',
            '目前為持續傷害頭目預設，單次擊中來傷與擊中有效生命池均按 0 計算；請於下方各傷害類型的「持續傷害有效生命池」查看抗性與額外減傷效果。',
          )}
        </p>
      )}
      {nativePreset?.dataSource === 'reference-profile' && (
        <p data-testid="calcs-reference-preset-notice" className="rounded border border-zinc-700/70 bg-zinc-900/70 px-2.5 py-1.5 text-zinc-300">
          {uiText(
            locale,
            '当前为参考压测模板（非上游数据表内置技能），默认不附加未证实的抗性穿透或物理碾压；如需模拟地图词缀穿透，可展开下方自定义来伤手动填入。',
            'Reference stress-test profile (outside the upstream boss skill table). Default penetration and physical overwhelm are 0%; expand Custom Hit Values to test custom or map penetration.',
            '目前為參考壓測範本（非上游資料表內建技能），預設不附加未證實的抗性穿透或物理壓制；如需模擬地圖詞綴穿透，可展開下方自訂來傷手動填入。',
          )}
        </p>
      )}
      {showCards && <BossCards key={cardPreset?.id ?? build.game} game={build.game} locale={locale} preset={cardPreset} choose={choosePreset} />}
      {summary && <SurviveControls locale={locale} summary={summary} raw={raw} updateConfig={updateConfig} />}
      {expanded && (
        <div className="space-y-2 rounded border border-[var(--line)] bg-[var(--field)] p-2">
          {[false, true].map(pen => (
            <div key={String(pen)} className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-5">
              {types.map(type => field(type, pen))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function fill(value: number, before: number) {
  return before > 0 ? Math.min(100, Math.max(0, 100 * value / before)) : 0;
}

function Timeline({ locale, summary }: SummaryProps) {
  const { pools } = summary;
  const life = uiText(locale, '生命', 'Life');
  const es = uiText(locale, '能量护盾', 'ES', '能量護盾');
  return (
    <ol data-testid="calcs-multihit-timeline" className="flex items-center gap-2 overflow-x-auto pb-1 tabular-nums">
      {summary.multiHitSteps?.map(step => (
        <li key={step.hitIndex} className="flex shrink-0 items-center gap-2">
          {step.hitIndex > 1 && <span aria-hidden className="text-zinc-500">→</span>}
          <div className="min-w-28 space-y-1 rounded-md border border-zinc-800/90 bg-[#131215] p-2 font-mono text-zinc-200">
            <strong className={step.survived ? 'text-emerald-300' : 'text-rose-300'}>#{step.hitIndex}</strong>
            <div>{life} {amount(step.lifeRemaining)}</div>
            <div className="h-1 rounded bg-zinc-700"><div className="h-full rounded bg-rose-400"
              style={{ width: `${fill(step.lifeRemaining, pools.lifeBefore)}%` }} /></div>
            {pools.esBefore > 0 && <>
              <div>{es} {amount(step.esRemaining)}</div>
              <div className="h-1 rounded bg-zinc-700"><div className="h-full rounded bg-sky-400"
                style={{ width: `${fill(step.esRemaining, pools.esBefore)}%` }} /></div>
            </>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function SurvivalBanner({ locale, summary }: SummaryProps) {
  const { pools, survivesSingleHit, overallMitigationPct } = summary;
  const steps = (summary.hitCount ?? 1) > 1 ? summary.multiHitSteps : undefined;
  const last = steps?.find(hit => !hit.survived) ?? steps?.at(-1);
  const survived = last ? (summary.survivesAllHits ?? last.survived) : survivesSingleHit;
  const fatalHit = last?.hitIndex ?? 1;
  const remaining = last ?? pools;
  const nightguard = steps?.some(hit => hit.nightguardReservedOnHit != null)
    ? Math.max(0, (pools.nightguardBefore ?? 0) - steps.reduce((sum, hit) => sum + (hit.nightguardReservedOnHit ?? 0), 0))
    : pools.nightguardRemaining ?? 0;
  const layers = [
    [uiText(locale, '生命', 'Life'), pools.lifeBefore, remaining.lifeRemaining, 'text-rose-300', 'bg-rose-500'],
    [uiText(locale, '能量护盾', 'ES', '能量護盾'), pools.esBefore, remaining.esRemaining, 'text-sky-300', 'bg-sky-400'],
    [uiText(locale, '魔力', 'Mana'), pools.manaBefore, remaining.manaRemaining, 'text-indigo-300', 'bg-indigo-400'],
    [uiText(locale, '护卫', 'Guard', '防衛'), pools.guardBefore, remaining.guardRemaining, 'text-amber-300', 'bg-amber-400'],
    [uiText(locale, '结界', 'Ward', '結界'), pools.wardBefore, remaining.wardRemaining, 'text-teal-300', 'bg-teal-400'],
    [uiText(locale, '夜卫', 'Nightguard', '夜衛'), pools.nightguardBefore ?? 0, nightguard, 'text-violet-300', 'bg-violet-400'],
  ] as const;
  return (
    <div data-testid="calcs-hit-survival-banner" role="status"
      className="space-y-3 rounded-lg border border-[var(--line)] bg-[var(--field)] p-3">
      <span className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3.5 py-2 ${survived
        ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
        : 'bg-rose-500/12 border-rose-400/35 text-rose-300'}`}>
        <strong className="text-sm tracking-wide">
          {survived ? uiText(locale, '✓ 存活', '✓ SURVIVES', '✓ 存活')
            : fatalHit === 1 ? uiText(locale, '✕ 会被秒杀', '✕ LETHAL', '✕ 會被秒殺')
            : uiText(locale, `✕ 连击致死 (第 ${fatalHit} 击)`, `✕ LETHAL ON HIT #${fatalHit}`, `✕ 連擊致死 (第 ${fatalHit} 擊)`)}
        </strong>
        {last && <span className={chip}>
          {survived
            ? uiText(locale, `承受 ${last.hitIndex} 击`, `Survived ${last.hitIndex} hits`, `承受 ${last.hitIndex} 擊`)
            : uiText(locale, `第 ${fatalHit} 击阵亡`, `Died on Hit #${fatalHit}`, `第 ${fatalHit} 擊陣亡`)}
        </span>}
        {(summary.enemyCritEffect ?? 1) > 1.0005 && (
          <span className="text-[10px] text-zinc-400">
            {summary.critMode === 'Always'
              ? uiText(locale, '必暴', 'Always Crit', '必暴') + ' ' + mult(summary.enemyCritEffect!)
              : uiText(
              locale,
              `含敌方平均暴击 ×${summary.enemyCritEffect!.toFixed(3)}（最大承伤按非暴击计）`,
              `Incl. avg crit ×${summary.enemyCritEffect!.toFixed(3)} (Max Hit is non-crit)`,
              `含敵方平均暴擊 ×${summary.enemyCritEffect!.toFixed(3)}（最大承傷按非暴擊計）`,
            )}
          </span>
        )}
      </span>
      <div className="grid grid-cols-1 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] items-center gap-4 pt-1">
        <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-2 [overflow-wrap:anywhere]">
          <div>
            <div className="text-zinc-400">{uiText(locale, '原始来伤', 'Incoming', '原始來傷')}</div>
            <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-white">{amount(summary.totalIncomingRaw)}</div>
          </div>
          <span aria-hidden className="mt-4 text-lg text-zinc-400">→</span>
          <div>
            <div className="text-zinc-400">{uiText(locale, '减伤后实际承伤', 'Damage Taken', '減傷後實際承傷')}</div>
            <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-white">{amount(summary.totalMitigatedDamage)}</div>
            <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-zinc-300">
              ({overallMitigationPct < 0 ? '+' : ''}{(-overallMitigationPct).toFixed(1)}%)
            </span>
          </div>
        </div>
        <div data-testid="calcs-pool-bars" className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {layers.map(([label, before, remainingValue, tone, bar], index) => {
            if (index !== 0 && before <= 0) return null;
            const value = Math.min(before, Math.max(0, remainingValue));
            const percent = fill(value, before);
            const absorbed = Math.max(0, before - value);
            const absorbedPct = Math.max(0, 100 - percent);
            return (
              <div key={label} className="min-w-0 space-y-1 rounded border border-[var(--line)] bg-[var(--plate)] p-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                  <strong className={tone}>{label}</strong>
                  <span className="tabular-nums [overflow-wrap:anywhere]">{amount(value)} / {amount(before)} ({Math.round(percent)}%)</span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-sm bg-zinc-950 border border-zinc-800">
                  <span className={bar} style={{ width: `${percent}%` }} />
                  <span className="bg-amber-200/25" style={{ width: `${absorbedPct}%` }} />
                </div>
                <div className="text-[10px] tabular-nums text-zinc-400">
                  {uiText(locale, '吸收', 'Absorbed')} {amount(absorbed)}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {last && <Timeline locale={locale} summary={summary} />}
    </div>
  );
}

const stackingBadge = `${chip} inline-block text-zinc-300`;

function ActiveBuffers({ locale, build, sourceContext, items }: LayerProps & { items: DefenceActiveBufferItem[] }) {
  const rules = {
    additive_capped: uiText(locale, '同池加法', 'Additive (Capped)', '同池加法'),
    additive_signed: uiText(locale, '同池加减', 'Additive', '同池加減'),
    multiplicative: uiText(locale, '独立乘算', 'Multiplicative', '獨立乘算'),
    buffer: uiText(locale, '护盾/分流缓冲', 'Pool Buffer', '護盾/分流緩衝'),
  };
  return (
    <div data-testid="calcs-defence-buffers" className="grid grid-cols-1 gap-2 [overflow-wrap:anywhere] sm:grid-cols-2 xl:grid-cols-4">
      {items.map(item => {
        const impact = uiText(locale, item.hitImpactZh ?? '', item.hitImpactEn ?? '', item.hitImpactZhTw);
        const value = stripPoe2ClientKeyMarkup(localizeBreakdownValue(item.value, locale));
        const origins = item.sources?.map(entry => formatBreakdownSourceLabel(entry.source, locale, build.game, sourceContext ?? { build }));
        return (
          <section key={item.id} className="min-w-0 space-y-1 rounded border border-[var(--line)] bg-[var(--field)] p-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <h4 className="font-semibold text-zinc-100">{stripPoe2ClientKeyMarkup(uiText(locale, item.labelZh, item.labelEn, item.labelZhTw))}</h4>
              <span className={stackingBadge}>{rules[item.stacking]}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <strong className="font-mono font-bold text-zinc-100">{locale === 'en' ? value : value.replace(/\/s\b/g, '/秒')}</strong>
              {impact && <span className={`${chip} text-emerald-300`}>{stripPoe2ClientKeyMarkup(impact)}</span>}
            </div>
            {!!origins?.length && <div className="text-zinc-400">{[...new Set(origins)].join(' · ')}</div>}
          </section>
        );
      })}
    </div>
  );
}

interface TypeSelection {
  selectedType: DefenceDamageType | null;
  onSelect: (type: DefenceDamageType | null) => void;
}

function MitigationWaterfall({ locale, summary, selectedType, onSelect }: SummaryProps & TypeSelection) {
  const rows = summary.byType.filter(row => row.incomingRaw > 0 || row.afterShift > 0 || row.finalTaken > 0);
  const peak = Math.max(1, ...rows.flatMap(r => [r.incomingRaw, r.afterShift, r.finalTaken]));
  const incoming = uiText(locale, '原始来伤', 'Incoming', '原始來傷');
  const shifted = uiText(locale, '转伤后', 'After Shifts', '轉傷後');
  const compression = uiText(locale, '抗性·护甲·乘区消减', 'Mitigation Compression', '抗性·護甲·乘區消減');
  const final = uiText(locale, '最终承伤', 'Final Taken', '最終承傷');
  const columns = '@2xl:grid-cols-[9rem_6.5rem_minmax(0,1fr)_5.5rem] items-center gap-2';
  return (
    <section data-testid="calcs-mitigation-waterfall" className="rounded-md border border-[var(--line)] bg-[var(--field)] p-2.5 tabular-nums [overflow-wrap:anywhere]">
      <h4 className="mb-2 text-xs font-semibold text-zinc-200">
        {uiText(locale, '逐层减伤瀑布漏斗', 'Layered Mitigation Waterfall', '逐層減傷瀑布漏斗')}
      </h4>
      <div className={`hidden @2xl:grid pb-2 text-zinc-400 ${columns}`}>
        {[incoming, shifted, compression].map(label => (
          <span key={label} className="flex justify-between">{label}<span aria-hidden className="text-zinc-500">→</span></span>
        ))}
        <span className="text-right">{final}</span>
      </div>
      {rows.map(row => {
        const { damageType, incomingRaw, afterShift, finalTaken } = row;
        const change = afterShift > 0 ? (finalTaken / afterShift - 1) * 100 : 0;
        const backgroundColor = colors[damageType];
        const increased = finalTaken > afterShift;
        const product = row.multiplicativeFactors.reduce((acc, factor) => acc * factor.multiplier, 1);
        return (
          <button key={damageType} type="button" onClick={() => onSelect(damageType)} aria-pressed={selectedType === damageType}
            className={`grid w-full grid-cols-1 border-t border-[var(--line)] py-2 text-left hover:bg-[var(--high)]/60 focus-visible:outline-[var(--f-over)] aria-pressed:bg-[var(--high)] ${columns}`}>
            <span className="flex flex-wrap items-center gap-1">
              <strong className={`${chip} ${tones[damageType]}`}>{typeName(locale, damageType)}</strong>
              <span className="text-zinc-400 @2xl:hidden">{incoming}</span>
              <span className="ml-auto font-mono">{amount(incomingRaw)}</span>
              {row.shiftedOut.length > 0 && (
                <span className="flex w-full flex-wrap gap-1">
                  {row.shiftedOut.map(s => (
                    <span key={s.to} className={`${chip} ${tones[s.to]}`}
                      data-testid={`calcs-shift-${damageType.toLowerCase()}-${s.to.toLowerCase()}`}>
                      →{typeName(locale, s.to)} {pct(s.pct)}
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className="flex items-center gap-1 @2xl:pl-2">
              <span className="mr-auto text-zinc-400 @2xl:hidden">{shifted}</span>
              {afterShift > incomingRaw && <span className={tones[damageType]}>↗</span>}
              <span className="font-mono">{amount(afterShift)}</span>
            </span>
            <span className="space-y-1">
              <span className="block text-zinc-400 @2xl:hidden">{compression}</span>
              <span aria-hidden className={`relative block h-5 w-full overflow-hidden rounded bg-zinc-950 border ${increased ? 'border-rose-500' : 'border-zinc-800/90'}`}>
                <span className="absolute inset-y-0 left-0 opacity-25" style={{ backgroundColor, width: `${100 * afterShift / peak}%` }} />
                <span className="absolute inset-y-0 left-0" style={{ backgroundColor, width: `${finalTaken > 0 ? Math.max(2, 100 * finalTaken / peak) : 0}%` }} />
              </span>
              <span className="flex flex-wrap items-center gap-1 text-zinc-300">
                {damageType !== 'Physical' && <span className={chip}>
                  {row.enemyPenPct > 0
                    ? uiText(locale,
                      `有效抗性 ${pct(row.effectiveResistPct)}（面板 ${pct(row.rawResistPct)} − 穿透 ${pct(row.enemyPenPct)}）`,
                      `Eff. Resist ${pct(row.effectiveResistPct)} (${pct(row.rawResistPct)} − ${pct(row.enemyPenPct)} Pen)`)
                    : `${uiText(locale, '抗性', 'Resist')} ${pct(row.effectiveResistPct)}`}
                </span>}
                {row.totalDrPct !== 0 && <span className={chip}>{uiText(locale, '减伤', 'DR', '減傷')} {pct(row.totalDrPct)}</span>}
                {row.additiveTakenIncPct !== 0 && <span className={chip}>{uiText(locale, '加法', 'Add')} {signed(row.additiveTakenIncPct)}</span>}
                {product !== 1 && <span className={chip}>{mult(product)}</span>}
                <strong className={`ml-auto ${increased ? 'text-rose-300' : 'text-emerald-300'}`}>
                  {change > 0 ? '+' : ''}{change.toFixed(1)}%
                </strong>
              </span>
            </span>
            <span className="flex items-center justify-between @2xl:justify-end">
              <span className="text-zinc-400 @2xl:hidden">{final}</span>
              <strong className={`font-mono text-base ${tones[damageType]}`}>{amount(finalTaken)}</strong>
            </span>
          </button>
        );
      })}
    </section>
  );
}

type LayerProps = Pick<PanelProps, 'locale' | 'build' | 'sourceContext'>;

export function FormulaSteps({ locale, steps }: { locale: Locale; steps: StatBreakdownFormulaStep[] }) {
  return (
    <ol className="flex flex-wrap gap-1.5 text-xs [overflow-wrap:anywhere]">
      {steps.map(step => (
        <li key={step.id} className="flex min-w-0 items-center gap-1.5">
          {step.op && <span className="text-zinc-400">{step.op}</span>}
          <div className="rounded border border-[var(--line)] bg-[var(--plate)] px-2 py-1">
            <div className="text-[10px] text-zinc-400">{stripPoe2ClientKeyMarkup(uiText(locale, step.labelZh, step.label, step.labelZhTw))}</div>
            <strong className="font-mono text-zinc-100">{stripPoe2ClientKeyMarkup(localizeBreakdownValue(step.value, locale))}</strong>
          </div>
        </li>
      ))}
    </ol>
  );
}

function mitigationSteps(row: DefenceDamageTypeBreakdown): StatBreakdownFormulaStep[] {
  if (row.formulaSteps?.length) return row.formulaSteps;
  const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const factor = (n: number) => `(1 ${n < 0 ? '−' : '+'} ${pct(Math.abs(n))})`;
  return [
    { id: 'raw', label: 'Incoming', labelZh: '原始来伤', labelZhTw: '原始來傷', value: number(row.incomingRaw) },
    { id: 'shift', op: '→', label: 'After shifts', labelZh: '转伤后', labelZhTw: '轉傷後', value: number(row.afterShift) },
    { id: 'res', op: '×', label: 'Resistance', labelZh: '有效抗性', value: factor(-row.effectiveResistPct) },
    { id: 'dr', op: '×', label: 'Damage reduction', labelZh: '总减伤', labelZhTw: '總減傷', value: factor(-row.totalDrPct) },
    { id: 'add', op: '×', label: 'Additive taken', labelZh: '加法承伤', labelZhTw: '加法承傷', value: factor(row.additiveTakenIncPct) },
    { id: 'more', op: '×', label: 'Independent factors', labelZh: '独立乘区', labelZhTw: '獨立乘區',
      value: row.multiplicativeFactors.map(f => number(f.multiplier)).join(' × ') || '1' },
    { id: 'taken', op: '=', label: 'Damage taken', labelZh: '最终承伤', labelZhTw: '最終承傷', value: number(row.finalTaken) },
  ];
}

function MaxHitReverseTable({ row, locale }: { row: DefenceDamageTypeBreakdown; locale: Locale }) {
  const mb = row.maxHitBreakdown;
  if (!mb?.splits.length) return null;
  const maxHit = uiText(locale, '最大单次承伤', 'Max Hit', '最大單次承傷');
  const unbounded = Boolean(mb.immune || mb.solverCapped || mb.overallTakenMult <= 0);
  const thresholdLabel = mb.immune
    ? uiText(locale, '免疫', 'Immune', '免疫')
    : unbounded
      ? formatCompactHitBound(row.maxHitTaken, locale)
      : amount(row.maxHitTaken);
  const headings = [
    uiText(locale, '伤害分流', 'Damage Split', '傷害分流'),
    uiText(locale, '可用池', 'Usable Pool', '可用池'),
    uiText(locale, '分流来伤', 'Incoming', '分流來傷'),
    uiText(locale, '满伤护甲减免 / 总减伤', 'Armour DR at Max / Total DR', '滿傷護甲減免 / 總減傷'),
    uiText(locale, '倍率', 'Multiplier', '倍率'),
    uiText(locale, '扣池', 'Pool Used', '扣池'),
  ];
  return (
    <section data-testid="calcs-maxhit-reverse-table" className="col-span-full min-w-0 rounded border border-[var(--line)] bg-[var(--field)]">
      <h5 className="border-b border-[var(--line)] px-2.5 py-1.5 font-semibold text-zinc-200">
        <span className={tones[row.damageType]}>{typeName(locale, row.damageType)}</span> · {maxHit} = {thresholdLabel}
      </h5>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right tabular-nums">
          <thead className="text-zinc-400">
            <tr>{headings.map(label => <th key={label} scope="col" className="px-2 py-1 font-medium first:text-left">{label}</th>)}</tr>
          </thead>
          <tbody className="font-mono">
            {mb.splits.map(split => (
              <tr key={split.toType} className="border-t border-[var(--line)]/80 [&>td]:px-2 [&>td]:py-1">
                <th scope="row" className={`px-2 text-left font-sans font-medium ${tones[split.toType]}`}>
                  {pct(split.sharePct)} → {typeName(locale, split.toType)}
                </th>
                <td>{isSolverCeilingReached(split.usablePool) ? formatCompactHitBound(split.usablePool, locale) : amount(split.usablePool)}</td>
                <td>{unbounded ? '—' : amount(split.incomingAtMax)}</td>
                <td>{pct(split.armourDrAtMaxPct)} / {pct(split.totalDrAtMaxPct)}</td>
                <td>×{split.takenMultAtMax.toFixed(3)}</td>
                <td className="text-zinc-100">{mb.immune ? '0' : unbounded ? '—' : amount(split.takenAtMax)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="border-t border-[var(--line)] px-2.5 py-1.5 text-zinc-300">
        {mb.immune ? (
          <strong className="text-zinc-100">
            {uiText(
              locale,
              '免疫该类击中伤害（综合承伤倍率 ×0，不消耗承受池）',
              'Immune to this hit damage (×0 overall taken multiplier, 0 pool used)',
              '免疫該類擊中傷害（綜合承傷倍率 ×0，不消耗承受池）',
            )}
          </strong>
        ) : unbounded ? (
          <strong className="text-zinc-100">
            {uiText(
              locale,
              `单次致死保护生效（达到求解上限 ${formatCompactHitBound(row.maxHitTaken, locale)}）`,
              `Single-hit lethal prevention active (search ceiling ${formatCompactHitBound(row.maxHitTaken, locale)})`,
              `單次致死保護生效（達到求解上限 ${formatCompactHitBound(row.maxHitTaken, locale)}）`,
            )}
          </strong>
        ) : (
          <>
            {uiText(locale, '动用总承受池', 'Total Pool Used', '動用總承受池')} {amount(mb.usedPool)}
            {' ÷ '}{uiText(locale, '综合承伤倍率', 'Overall Taken Multiplier', '綜合承傷倍率')} ×{mb.overallTakenMult.toFixed(4)}
            {mb.enemyDamageMult !== 1 && <> ÷ {uiText(locale, '敌方伤害倍率', 'Enemy Damage Multiplier', '敵方傷害倍率')} ×{mb.enemyDamageMult.toFixed(4)}</>}
            {' = '}<strong className="text-zinc-100">{maxHit} {amount(row.maxHitTaken)}</strong>
          </>
        )}
      </footer>
    </section>
  );
}

function PenetrationDetails({ locale, build, row, summary }: Pick<PanelProps, 'locale' | 'build'> & {
  row: DefenceDamageTypeBreakdown;
  summary?: DefenceHitSimulationSummary;
}) {
  const { damageType, rawResistPct, enemyPenPct, effectiveResistPct } = row;
  if (damageType === 'Physical' || enemyPenPct <= 0) return null;

  const preset = findBossSkillPreset(build.game, row.enemyPenPresetId || summary?.presetId);
  const source = row.enemyPenSource ?? (
    preset?.penetration?.[damageType] === enemyPenPct ? 'preset'
      : build.config.rawInputs?.[`enemy${damageType}Pen`] !== undefined ? 'custom'
      : summary && !summary.isCustomHit ? 'boss_tier' : 'custom'
  );
  let origin: string;
  if (source === 'preset') {
    const name = preset && presetLabel(preset.name, locale);
    origin = uiText(locale,
      '穿透来源：首领技能预设' + (name ? `「${name}」` : ''),
      'Penetration source: Boss preset' + (name ? ` "${name}"` : ''),
      '穿透來源：頭目技能預設' + (name ? `「${name}」` : ''));
  } else if (source === 'boss_tier') {
    origin = uiText(locale,
      '穿透来源：巅峰或终极首领默认穿透（未选定具体技能预设）',
      'Penetration source: Default Pinnacle / Uber boss penetration',
      '穿透來源：巔峰或終極頭目預設穿透（未選定具體技能預設）');
  } else {
    origin = uiText(locale,
      '穿透来源：配置页「敌方抗性穿透」自定义输入',
      'Penetration source: Custom Enemy Penetration in Configuration',
      '穿透來源：設定頁「敵方抗性穿透」自訂輸入');
  }

  const floored = build.game === 'poe2' && rawResistPct > 0 && rawResistPct < enemyPenPct && effectiveResistPct === 0;
  const multiplier = mult(1 - effectiveResistPct / 100);
  return (
    <div className="min-w-0 break-words rounded border border-amber-400/20 bg-amber-400/5 px-2 py-1.5">
      <div data-testid="calcs-penetration-equation" className="font-semibold text-amber-200">
        {uiText(locale,
          `面板抗性 ${pct(rawResistPct)} − 穿透 ${pct(enemyPenPct)} = 有效抗性 ${pct(effectiveResistPct)}（抗性倍率 ${multiplier}）`,
          `Panel Resist ${pct(rawResistPct)} − Pen ${pct(enemyPenPct)} = Effective Resist ${pct(effectiveResistPct)} (${multiplier})`)}
        {floored && uiText(locale, '（下限 0%）', ' (0% floor)')}
      </div>
      <div data-testid="calcs-penetration-source" className="text-zinc-300">{origin}</div>
    </div>
  );
}

export function MitigationDetails({ locale, build, sourceContext, row, rows = [row], summary }: LayerProps & {
  row: DefenceDamageTypeBreakdown;
  rows?: DefenceDamageTypeBreakdown[];
  summary?: DefenceHitSimulationSummary;
}) {
  const source = (raw: string) => formatBreakdownSourceLabel(raw, locale, build.game, sourceContext ?? { build });
  const sources = (entries: DefenceMitigationSourceEntry[]) => entries.map((entry, index) => (
    <div key={index} className="flex flex-wrap justify-between gap-x-2 pl-2 text-zinc-400">
      <span className="min-w-0 break-words">{source(entry.source)}</span><span className="shrink-0 whitespace-nowrap font-mono">{signed(entry.value)}</span>
    </div>
  ));

  const shiftedOut = row.shiftedOut.reduce((sum, shift) => sum + shift.pct, 0);
  const grossShiftedIn = Math.max(0, row.afterShift - row.incomingRaw * (1 - Math.min(100, shiftedOut) / 100));
  const chaosImmune = row.damageType === 'Chaos' && row.afterShift > 0 && row.finalTaken === 0 && row.totalTakenMult === 0;
  const preventedByRes = chaosImmune ? row.afterShift : row.afterShift * Math.min(100, row.effectiveResistPct) / 100;
  const preventedByDr = chaosImmune ? 0 : (row.afterShift - preventedByRes) * row.totalDrPct / 100;
  const uncappedDrPct = row.uncappedDrPct ?? row.armourDrPct + row.additionalDrPct;
  const drCapPct = row.drCapPct ?? 90;
  const hitChange = (prevented: number) => `${prevented < 0 ? '+' : '−'}${amount(Math.abs(prevented))}`;
  const card = 'min-w-0 space-y-1 rounded border border-[var(--line)] bg-[var(--field)] p-2';

  return (
    <div className="sticky left-0 grid w-[100cqw] grid-cols-1 gap-2 p-3 [overflow-wrap:anywhere] @lg:grid-cols-2 @5xl:grid-cols-4">
      <section className="col-span-full space-y-2" data-testid="calcs-mitigation-formula">
        <h5 className={tones[row.damageType]}>{typeName(locale, row.damageType)} · {uiText(locale, '承伤公式', 'Damage equation', '承傷公式')}</h5>
        <FormulaSteps locale={locale} steps={mitigationSteps(row)} />
        <PenetrationDetails locale={locale} build={build} row={row} summary={summary} />
        <h5 className="font-semibold text-zinc-200">{uiText(locale, '持续伤害有效生命池', 'Effective DoT Pool', '持續傷害有效生命池')}</h5>
        <div data-testid="calcs-dot-pools" className="grid grid-cols-2 gap-2 @lg:grid-cols-5">
          {rows.map(r => (
            <div key={r.damageType} className={`rounded border border-current/20 p-1.5 ${tones[r.damageType]}`}>
              {typeName(locale, r.damageType)} <span className="text-zinc-400">{mult(r.dotTakenMult)}</span>
              <div className="font-mono font-bold">{amount(r.dotEhp)}</div>
            </div>
          ))}
        </div>
      </section>
      <section className={card}>
        <h5 className="font-semibold text-zinc-200">{uiText(locale, '伤害转化', 'Damage Taken As', '傷害轉化')}</h5>
        <span className={stackingBadge}>{uiText(locale, '同池加法 · 上限 100%', 'Additive · Cap 100%', '同池加法 · 上限 100%')}</span>
        {row.shiftedOut.length > 0 && <div>{uiText(locale, '合计转出', 'Total shifted out', '合計轉出')} {pct(shiftedOut)} / 100%</div>}
        {grossShiftedIn >= 0.05 && <div className={tones[row.damageType]}>{uiText(locale, '转入', 'Shifted in', '轉入')} +{amount(grossShiftedIn)}</div>}
        {!row.shiftedOut.length && grossShiftedIn < 0.05 && <div>{uiText(locale, '无转出', 'No outgoing shifts', '無轉出')}</div>}
        {row.shiftedOut.map(shift => (
          <div key={shift.to}>
            {typeName(locale, row.damageType)} → {typeName(locale, shift.to)} {pct(shift.pct)}
            {sources(shift.sources)}
          </div>
        ))}
      </section>
      <section className={card}>
        <h5 className="font-semibold text-zinc-200">{uiText(locale, '抗性与护甲 + 额外减伤', 'Resistance & Armour + Additional DR', '抗性與護甲 + 額外減傷')}</h5>
        <span className={stackingBadge}>{uiText(locale, `护甲+额外减伤同池加法 · 上限 ${pct(drCapPct)}`, `Armour + Add. DR Additive · Cap ${pct(drCapPct)}`, `護甲+額外減傷同池加法 · 上限 ${pct(drCapPct)}`)}</span>
        {row.damageType !== 'Physical' && <div>{uiText(locale, '有效抗性', 'Effective Resist')} {pct(row.effectiveResistPct)}</div>}
        {row.appliedArmourPct != null && row.appliedArmourPct !== (row.damageType === 'Physical' ? 100 : 0) && (
          <div className="text-zinc-100">{uiText(locale, `护甲套用比例 ${pct(row.appliedArmourPct)}`, `${pct(row.appliedArmourPct)} Armour applies`, `護甲套用比例 ${pct(row.appliedArmourPct)}`)}</div>
        )}
        <div>{uiText(locale, '生效护甲', 'Applied armour', '生效護甲')} {amount(row.appliedArmour)} · {uiText(locale, '来伤', 'Hit', '來傷')} {amount(row.afterShift)} → {pct(row.armourDrPct)}</div>
        <div>{uiText(locale, '额外减伤（加法）', 'Additional DR (additive)', '額外減傷（加法）')} {signed(row.additionalDrPct)}</div>
        {sources(row.additionalDrSources)}
        {uncappedDrPct > drCapPct && (
          <div className="text-zinc-100">{uiText(locale, '未封顶合计', 'Uncapped', '未封頂合計')} {pct(uncappedDrPct)} → {uiText(locale, '封顶', 'Capped', '封頂')} {pct(drCapPct)}</div>
        )}
        <div>
          {row.damageType === 'Physical' && <>{uiText(locale, '物理碾压', 'Overwhelm', '物理壓制')} {pct(row.enemyOverwhelmPct)} · </>}
          {uiText(locale, '总减伤', 'Total DR', '總減傷')} {pct(row.totalDrPct)}
          {uncappedDrPct > drCapPct && row.totalDrPct === drCapPct && uiText(locale, `（上限 ${pct(drCapPct)}）`, ` (${pct(drCapPct)} cap)`)}
        </div>
        {row.afterShift > 0 && (
          <div className="flex flex-wrap gap-x-2">
            <span className={preventedByRes < 0 ? 'text-rose-300' : 'text-emerald-300'}>{uiText(locale, '抗性挡伤', 'Resistance', '抗性擋傷')} {hitChange(preventedByRes)}</span>
            <span className="text-emerald-300">{uiText(locale, '减伤挡伤', 'Armour + DR', '減傷擋傷')} {hitChange(preventedByDr)}</span>
          </div>
        )}
      </section>
      <section className={card}>
        <h5 className="font-semibold text-sky-200">{uiText(locale, '承受伤害提高或降低', 'Increased / Reduced Taken', '承受傷害增加或減少')}</h5>
        <span className={stackingBadge}>{uiText(locale, '同池加减', 'Additive Sum', '同池加減')}</span>
        <div>{uiText(locale, '合计', 'Total', '合計')} {signed(row.additiveTakenIncPct)}</div>
        {sources(row.additiveTakenSources)}
      </section>
      <section className={card}>
        <h5 className="font-semibold text-violet-300">{uiText(locale, '独立乘区', 'Multiplicative Factors', '獨立乘區')}</h5>
        <span className={stackingBadge}>{uiText(locale, '不可相加 · 逐项相乘', 'Independent Multiplicative', '不可相加 · 逐項相乘')}</span>
        {!row.multiplicativeFactors.length && <div>×1.00</div>}
        {row.multiplicativeFactors.map((factor, index) => {
          const label = stripPoe2ClientKeyMarkup(uiText(locale, factor.labelZh, factor.labelEn, factor.labelZhTw));
          const origin = factor.source ? source(factor.source) : '';
          return (
            <div key={index} className="flex flex-wrap justify-between gap-x-2">
              <span>{label}{origin && origin !== label && <span className="text-zinc-400"> · {origin}</span>}</span>
              <span className="font-mono">{signed(factor.pctDelta)} · {mult(factor.multiplier)}</span>
            </div>
          );
        })}
      </section>
      <MaxHitReverseTable row={row} locale={locale} />
    </div>
  );
}

function LayerTable({ summary, selectedType, onSelect, ...context }: LayerProps & TypeSelection & { summary: DefenceHitSimulationSummary }) {
  const { locale } = context;
  const rows = summary.byType;
  const headings = [
    uiText(locale, '伤害类型', 'Type', '傷害類型'),
    uiText(locale, '来伤 → 转伤后', 'Incoming → Shifted', '來傷 → 轉傷後'),
    uiText(locale, '抗性 / 护甲减伤', 'Resist / Armour & DR', '抗性 / 護甲減傷'),
    uiText(locale, '加法区', 'Additive Taken', '加法區'),
    uiText(locale, '独立乘区', 'Multiplicative', '獨立乘區'),
    uiText(locale, '最终承伤 / 持续伤害', 'Final Taken / DoT', '最終承傷 / 持續傷害'),
  ];

  return (
    <div className="min-w-0 space-y-2" data-testid="calcs-mitigation-layers">
      <div className="grid gap-1 text-zinc-400 sm:grid-cols-2 sm:gap-3">
        <p>
          <b className="text-sky-200">{uiText(locale, '加法叠算区', 'Additive', '加法疊算區')}</b>{' · '}
          {uiText(locale, '同类数值相加，如额外物理减伤或承受伤害提高与降低。', 'Sum like modifiers within each group, such as extra physical reduction or increased and reduced damage taken.', '同類數值相加，如額外物理減傷或承受傷害提高與降低。')}
        </p>
        <p>
          <b className="text-violet-300">{uiText(locale, '独立乘区', 'Multiplicative', '獨立乘區')}</b>{' · '}
          {uiText(locale, '转伤后，抗性、护甲、护体、法术压制与额外降低承伤逐层相乘。', 'After shifts, apply resistance, armour, Fortify, suppression and less damage taken in sequence.', '轉傷後，抗性、護甲、護體、法術壓抑與額外降低承傷逐層相乘。')}
        </p>
      </div>
      <div className="@container min-w-0 overflow-x-auto rounded border border-[var(--line)]">
        <table className="w-full text-left tabular-nums [overflow-wrap:anywhere] @max-2xl:block">
          <thead className="bg-[var(--field)] text-zinc-400 @max-2xl:sr-only">
            <tr>{headings.map(title => <th key={title} scope="col" className="px-2 py-2 font-medium">{title}</th>)}</tr>
          </thead>
          <tbody className="@max-2xl:block">
            {rows.map(row => {
              const { damageType, multiplicativeFactors } = row;
              const open = selectedType === damageType;
              const product = multiplicativeFactors.reduce((acc, factor) => acc * factor.multiplier, 1);
              return (
                <Fragment key={damageType}>
                  <tr data-testid={`calcs-mitigation-row-${damageType.toLowerCase()}`}
                    className={`cursor-pointer border-t border-zinc-800/90 hover:bg-white/5 [&>td]:p-2 @max-2xl:grid @max-2xl:grid-cols-2 @max-2xl:items-center ${open ? 'bg-white/5' : ''}`}
                    onClick={() => onSelect(open ? null : damageType)}>
                    <th scope="row" className="px-2">
                      <button type="button" aria-expanded={open} className={`flex items-center gap-1 py-2 ${tones[damageType]}`}>
                        <ChevronRight aria-hidden className={`size-3 ${open ? 'rotate-90' : ''}`} />
                        {typeName(locale, damageType)}
                      </button>
                    </th>
                    <td>
                      <span className="block text-zinc-400 @2xl:hidden">{headings[1]}</span>
                      {amount(row.incomingRaw)} → {amount(row.afterShift)}
                      {row.shiftedOut.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {row.shiftedOut.map(shift => (
                            <span key={shift.to} className={`rounded border border-current/20 bg-current/5 px-1 text-[10px] ${tones[shift.to]}`}>
                              →{typeName(locale, shift.to)} {pct(shift.pct)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="min-w-0 break-words @max-2xl:col-span-full">
                      {damageType !== 'Physical' && (
                        <div>{row.enemyPenPct > 0 ? <>
                          {pct(row.rawResistPct)} − <span className="text-rose-300">{uiText(locale, '穿透', 'Pen')} {pct(row.enemyPenPct)}</span>
                          {' → '}{uiText(locale, '有效', 'Eff.')} {pct(row.effectiveResistPct)}
                        </> : <><span className="@2xl:hidden">{uiText(locale, '抗性', 'Resist')} </span>{pct(row.effectiveResistPct)}</>}</div>
                      )}
                      {(damageType === 'Physical' || row.appliedArmour > 0 || row.additionalDrPct !== 0) && (
                        <div>
                          {uiText(locale, '减伤', 'DR', '減傷')} {pct(row.totalDrPct)}
                          <div className="text-zinc-400">
                            {uiText(locale, '护甲', 'Armour', '護甲')} {pct(row.armourDrPct)}
                            {' · '}{uiText(locale, '额外', 'Add.', '額外')} {signed(row.additionalDrPct)}
                            {row.enemyOverwhelmPct > 0 && ` · ${uiText(locale, '碾压', 'Overwhelm', '壓制')} −${pct(row.enemyOverwhelmPct)}`}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="text-sky-200">{uiText(locale, '加法', 'Add', '加法')} {signed(row.additiveTakenIncPct)}</td>
                    <td className="text-violet-300"><span className="@2xl:hidden">{headings[4]} </span>{mult(product)} <span className="text-zinc-400">({multiplicativeFactors.length})</span></td>
                    <td className="@max-2xl:col-span-full">
                      <span className="block text-zinc-400 @2xl:hidden">{headings[5]}</span>
                      <strong>{mult(row.totalTakenMult)} · {amount(row.finalTaken)}</strong>
                      <div className="text-zinc-400">{uiText(locale, '持续', 'DoT', '持續')} {mult(row.dotTakenMult)}</div>
                    </td>
                  </tr>
                  {open && (
                    <tr className="bg-[var(--plate)] @max-2xl:block">
                      <td colSpan={headings.length} className="p-0 @max-2xl:block"><MitigationDetails row={row} rows={rows} summary={summary} {...context} /></td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DefenceMitigationPanel({ locale, build, defence, updateConfig, sourceContext, pending, onInspectMetric }: PanelProps) {
  const summary = defence.mitigationBreakdown;
  const { momPct = 0, recoupDurationSec } = defence;
  const recoveryPills = [
    [uiText(locale, '生命吸纳', 'Life Recoup', '生命吸納'), defence.lifeRecoupPct ?? 0, 'text-rose-300',
      defence.lifeRecoupDurationSec ?? recoupDurationSec],
    [uiText(locale, '魔力吸纳', 'Mana Recoup', '魔力吸納'), defence.manaRecoupPct ?? 0, 'text-blue-300',
      defence.manaRecoupDurationSec ?? recoupDurationSec],
    [uiText(locale, '护盾吸纳', 'ES Recoup', '護盾吸納'), defence.esRecoupPct ?? 0, 'text-sky-300',
      defence.esRecoupDurationSec ?? recoupDurationSec],
  ] as const;
  const activeRecoup = recoveryPills.filter(([, percent]) => percent > 0);
  // Follow the largest shifted hit until the player picks a type or explicitly collapses it.
  const [selection, setSelection] = useState<DefenceDamageType | null>();
  const dominant = summary?.byType.reduce<DefenceDamageTypeBreakdown | undefined>(
    (best, row) => !best || row.afterShift > best.afterShift ? row : best, undefined,
  );
  const selectedType = selection === undefined ? dominant?.damageType ?? null : selection;
  return (
    <div className="@container min-w-0 space-y-4 rounded-lg border border-[var(--line)] bg-[var(--plate)] p-2.5 sm:p-4 text-[11px] text-zinc-200" aria-busy={pending}>
      {(defence.effectiveHitPool > 0 || summary?.expectedHitsBeforeDeath != null || summary?.avoidanceSummary) && (
        <header className="flex flex-wrap items-stretch gap-3">
          {defence.effectiveHitPool > 0 && (
            <button type="button" disabled={!onInspectMetric} onClick={() => onInspectMetric?.('Effective Hit Pool')}
              className="group min-w-0 flex-auto border border-[var(--f-edge)] bg-[var(--field)] px-3.5 py-2.5 rounded-md text-left transition hover:border-[var(--f-over)] focus-visible:outline-[var(--f-over)]" data-testid="calcs-ehp">
              <span className="block text-xs font-semibold text-zinc-400 group-hover:text-zinc-200">
                {uiText(locale, '有效生命池', 'Effective Hit Pool', '有效生命池')}
              </span>
              <span className="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-zinc-100 tracking-tight [overflow-wrap:anywhere]">
                {summary && summary.totalIncomingRaw > 0 && summary.totalMitigatedDamage === 0
                  ? uiText(locale, '免疫', 'Immune', '免疫')
                  : isSolverCeilingReached(defence.effectiveHitPool)
                    ? formatCompactHitBound(defence.effectiveHitPool, locale)
                    : amount(defence.effectiveHitPool)}
              </span>
            </button>
          )}
          {summary && (summary.expectedHitsBeforeDeath != null || summary.avoidanceSummary) && (
            <Telemetry locale={locale} summary={summary} />
          )}
        </header>
      )}
      {(momPct > 0 || activeRecoup.length > 0) && (
        <div data-testid="calcs-recovery-summary" className="flex flex-wrap gap-1.5 tabular-nums">
          {momPct > 0 && (
            <button type="button" disabled={!onInspectMetric}
              className={`${chip} text-blue-300 enabled:hover:bg-blue-400/15`}
              onClick={() => onInspectMetric?.('Damage Taken from Mana before Life (%)')}>
              {uiText(locale, '魔力优先承伤', 'Mana before Life', '魔力優先承傷')} {pct(momPct)}
            </button>
          )}
          {activeRecoup.map(([name, percent, tone, duration]) => (
            <span key={name} className={`${chip} ${tone}`}>
              {name} {pct(percent)}
              {duration !== undefined && uiText(locale, ` / ${duration}秒`, ` over ${duration}s`, ` / ${duration}秒`)}
            </span>
          ))}
        </div>
      )}
      <MaxHitGrid locale={locale} defence={defence} onInspectMetric={onInspectMetric} />
      {summary && <RecoveryPhaseTimeline locale={locale} game={build.game} defence={defence} />}
      <HitSimulator locale={locale} build={build} defence={defence} updateConfig={updateConfig} pending={pending} />
      {pending && <div role="status">{uiText(locale, '计算中…', 'Calculating…', '計算中…')}</div>}
      {summary && (
        <div className={pending ? 'invisible' : 'space-y-3'}>
          {summary.totalIncomingRaw > 0 && <SurvivalBanner locale={locale} summary={summary} />}
          {!!summary.activeBuffers?.length && <ActiveBuffers locale={locale} build={build} sourceContext={sourceContext} items={summary.activeBuffers} />}
          {summary.totalIncomingRaw > 0 && <MitigationWaterfall locale={locale} summary={summary} selectedType={selectedType} onSelect={setSelection} />}
          <LayerTable locale={locale} build={build} sourceContext={sourceContext} summary={summary} selectedType={selectedType} onSelect={setSelection} />
        </div>
      )}
    </div>
  );
}
