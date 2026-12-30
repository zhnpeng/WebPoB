import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Hexagon,
  Shield,
  ShieldHalf,
  Sparkles,
  Swords,
  type LucideIcon,
} from 'lucide-react';
import { analyzeBuildDiagnostics } from '@webpob/calc/diagnostics';
import { formatCompactHitBound, isSolverCeilingReached, type CalcDefenceOutput, type Locale } from '@webpob/core';
import { getClassesForGame, getTreeForGame } from '@webpob/data';
import { localizeText, t, uiText } from '@webpob/i18n';
import { useWebPobStore } from '../store/useWebPobStore';
import { getDemandedSpirit } from '../utils/combatControls';
import { computePoe2PassivePoints } from '../utils/poe2/poe2PassivePoints';
import { formatPoe2SelfHitTooltip } from '../utils/poe2/poe2SelfHitTooltip';
import { POE2_WEAPON_SET_PALETTE } from '../utils/poe2/weaponSetPalette';
import { findZeroDpsMainSkillSwitchCandidate, pickBestDpsSkillForActiveWeaponSet } from '../utils/skillsDpsAndSpectre';
import { formatPoe2PassivePointsTooltip } from './poe2/Poe2PassivePointsBar';
import { useBuildInspector } from './BuildInspector';

const WEAPON_SET_OVER_CAP_CLASS = 'text-rose-300 font-bold underline decoration-amber-300/80';

function fmtNum(n: number): string {
  return Math.round(n).toLocaleString();
}

function signedRegen(rate: number): string | undefined {
  return rate !== 0 ? `${rate > 0 ? '+' : ''}${rate}/s` : undefined;
}

function StatHeading({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <h3 className="pob-sidebar-heading">
      <Icon size={14} strokeWidth={1.7} aria-hidden="true" />
      <span>{children}</span>
    </h3>
  );
}

function SkillEmblem() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute top-7 right-0.5 h-16 w-11 lg:h-20 lg:w-14 text-[var(--pob-gold)] opacity-[0.16]"
      viewBox="-70 -70 140 140"
      fill="none"
      stroke="currentColor"
      strokeWidth=".7"
    >
      <circle r="67" opacity=".45" />
      <circle r="59" strokeDasharray="1 5.18" />
      <circle r="48" />
      <circle r="43" opacity=".55" />
      <path d="M-33-33 33-33 33 33-33 33Z M-48 0 0-48 48 0 0 48Z" opacity=".6" />
      <path d="M0-59 10-10 48 0 10 10 0 59-10 10-48 0-10-10Z" />
      <path d="M0-27 7-7 23 0 7 7 0 27-7 7-23 0-7-7Z" fill="currentColor" fillOpacity=".25" />
      <circle r="3" fill="currentColor" />
      <circle cx="-48" r="3" fill="currentColor" />
      <circle cx="-33" cy="-33" r="2" fill="currentColor" />
      <circle cx="-33" cy="33" r="2" fill="currentColor" />
    </svg>
  );
}

function StatRow({
  label,
  value,
  valueClass = 'text-zinc-100',
  sub,
  title,
  testId,
  onInspect,
  inspectTitle,
  inspectTestId,
}: {
  label: string;
  value: string;
  valueClass?: string;
  sub?: string;
  title?: string;
  testId?: string;
  onInspect?: () => void;
  inspectTitle?: string;
  inspectTestId?: string;
}) {
  return (
    <div
      data-testid={testId}
      title={title}
      className="flex items-baseline justify-between gap-2 rounded px-0.5 py-0.5 text-[12.5px] leading-[17px] hover:bg-white/5"
    >
      {onInspect ? (
        <button
          type="button"
          data-testid={inspectTestId}
          title={inspectTitle}
          onClick={onInspect}
          className="min-w-0 truncate text-zinc-400 underline decoration-dotted decoration-slate-500/80 underline-offset-3 hover:text-amber-200 cursor-pointer text-left transition-colors"
        >
          {label}
        </button>
      ) : <span className="text-zinc-400 truncate">{label}</span>}
      <span className={`font-semibold tabular-nums whitespace-nowrap ${valueClass}`}>
        {value}
        {sub && <span className="text-[11px] text-zinc-500 font-normal ml-1">{sub}</span>}
      </span>
    </div>
  );
}

function MaxHitList({ defence, locale }: { defence: CalcDefenceOutput; locale: Locale }) {
  const rows = [
    { type: 'Physical', label: 'sidebar.maxPhysHit', value: defence.maxPhysHitTaken, color: 'text-zinc-200' },
    { type: 'Fire', label: 'sidebar.maxFireHit', value: defence.maxFireHitTaken ?? defence.maxEleHitTaken, color: 'text-orange-300' },
    { type: 'Cold', label: 'sidebar.maxColdHit', value: defence.maxColdHitTaken ?? defence.maxEleHitTaken, color: 'text-sky-300' },
    { type: 'Lightning', label: 'sidebar.maxLightningHit', value: defence.maxLightningHitTaken ?? defence.maxEleHitTaken, color: 'text-amber-300' },
    { type: 'Chaos', label: 'sidebar.maxChaosHit', value: defence.maxChaosHitTaken ?? 0, color: 'text-fuchsia-300' },
  ] as const;
  const minimum = Math.min(...rows.map(row => row.value).filter(value => value > 0));
  const weakest = defence.mitigationBreakdown?.weakestMaxHitType ??
    rows.find(row => row.value === minimum)?.type;

  return (
    <div data-testid="sidebar-max-hit-list" className="mt-1.5 min-w-0">
      <h4 className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        {t(locale, 'sidebar.maxHitTitle')}
      </h4>
      <dl className="text-xs leading-[1.125rem]">
        {rows.map(({ type, label, value, color }) => {
          const mitRow = defence.mitigationBreakdown?.byType?.find(r => r.damageType === type);
          const immune = Boolean(mitRow?.maxHitBreakdown?.immune);
          const capped = Boolean(!immune && (mitRow?.maxHitBreakdown?.solverCapped || isSolverCeilingReached(value)));
          const display = immune
            ? uiText(locale, '免疫', 'Immune', '免疫')
            : capped
              ? formatCompactHitBound(value, locale)
              : fmtNum(value);
          return (
            <div key={type} className="flex min-w-0 items-center justify-between gap-1">
              <dt className="flex min-w-0 flex-wrap items-center gap-x-1 text-zinc-400">
                {t(locale, label)}
                {type === weakest && (
                  <span data-testid="sidebar-weakest-max-hit" className="rounded bg-rose-400/10 px-1 text-[10px] leading-4 text-rose-300">
                    {t(locale, 'sidebar.weakest')}
                  </span>
                )}
              </dt>
              <dd className={`font-mono font-semibold tabular-nums ${color}`}>{display}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

export function SidebarStats() {
  const { locale, build, calc, calcReady, calcError, dataLoading, treeRevision, retryCalc, setActiveTab, toggleFlaskActive, transformBuild } = useWebPobStore();
  const ready = calcReady && !dataLoading;
  const inspect = useBuildInspector();
  const { offence, defence } = calc;
  const { minionOffence } = offence;
  const { momPct = 0, recoupDurationSec } = defence;
  const isPoe2 = build.game === 'poe2';
  const recoupRows = [
    ['Life Recoup (%)', uiText(locale, '生命吸纳', 'Life Recoup', '生命吸納'), defence.lifeRecoupPct ?? 0,
      defence.lifeRecoupDurationSec ?? recoupDurationSec],
    ['Mana Recoup (%)', uiText(locale, '魔力吸纳', 'Mana Recoup', '魔力吸納'), defence.manaRecoupPct ?? 0,
      defence.manaRecoupDurationSec ?? recoupDurationSec],
    ['ES Recoup (%)', uiText(locale, '护盾吸纳', 'ES Recoup', '護盾吸納'), defence.esRecoupPct ?? 0,
      defence.esRecoupDurationSec ?? recoupDurationSec],
  ] as const;
  const inspectTitle = uiText(locale, '点击查看构成明细', 'Click to inspect breakdown', '點擊查看構成明細');
  const [diagOpen, setDiagOpen] = useState(true);
  const [copiedStats, setCopiedStats] = useState(false);
  const [pick, setPick] = useState<{ build: typeof build; status: 'pending' | 'empty' | 'error' } | null>(null);
  const pickStatus = pick?.build === build ? pick.status : null;
  const diagnostics = useMemo(
    () => (ready ? analyzeBuildDiagnostics(build, calc) : []),
    [build, calc, ready],
  );
  const poe2Points = useMemo(() => {
    void treeRevision;
    if (build.game !== 'poe2') return null;
    return computePoe2PassivePoints(build, getTreeForGame('poe2', build.tree.treeVersion));
  }, [build, treeRevision]);

  const manaReserved = Math.max(0, defence.mana - defence.manaUnreserved);
  const manaReservedPct =
    defence.mana > 0 ? Math.min(100, Math.round((manaReserved / defence.mana) * 100)) : 0;
  const manaOverReserved =
    defence.manaUnreserved < 0 || (defence.manaUnreserved <= 0 && manaReserved > 0);
  const spiritReserved = getDemandedSpirit(calc);
  const actualSpiritReservedPct = defence.spirit > 0 ? Math.round((spiritReserved / defence.spirit) * 100) : 0;
  const spiritReservedPct =
    Math.min(100, Math.max(0, defence.spirit > 0 ? actualSpiritReservedPct : spiritReserved > 0 ? 100 : 0));

  const copyStatsSummary = async () => {
    const classes = getClassesForGame(build.game);
    const currentClass = classes.find((c) => c.id === build.classId);
    const ascendancy = build.ascendancyId !== 'None' && currentClass?.ascendancies.find((a) => a.id === build.ascendancyId);
    const buildTitle = ascendancy ? localizeText(ascendancy.name, locale) : currentClass ? localizeText(currentClass.name, locale) : uiText(locale, '未知职业', 'Unknown Class', '未知職業');
    const resLine = [defence.fireResist, defence.coldResist, defence.lightningResist, defence.chaosResist].join('/');
    const primaryLabel = offence.showAverage ? uiText(locale, '平均伤害', 'Avg', '平均傷害') : 'DPS';
    const lifeLabel = uiText(locale, '生命', 'Life', '生命');
    const esLabel = uiText(locale, '护盾', 'ES', '護盾');
    const ehpLabel = uiText(locale, '有效血池', 'EHP', '有效血池');
    const resLabel = uiText(locale, '抗性', 'Res', '抗性');
    const summary = `${buildTitle} ${localizeText(offence.mainSkillName, locale)} (Lv.${build.level}) | ${fmtNum(offence.totalDps)} ${primaryLabel} | ${fmtNum(defence.life)} ${lifeLabel} / ${fmtNum(defence.energyShield)} ${esLabel} | ${fmtNum(defence.effectiveHitPool)} ${ehpLabel} | ${resLine}% ${resLabel}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
      } else {
        const area = document.createElement('textarea');
        area.value = summary;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopiedStats(true);
      window.setTimeout(() => setCopiedStats(false), 1500);
    } catch {
      // Clipboard unavailable; leave the button state unchanged.
    }
  };

  const resColor = (val: number, max: number) =>
    val >= max ? 'text-emerald-400' : val >= 50 ? 'text-amber-300' : 'text-rose-400';

  if (!ready) {
    return (
      <aside className="h-full w-64 lg:w-72 shrink-0 pob-sidebar border-r p-4 text-xs text-zinc-400 space-y-2.5" role="status">
        <div>
          {calcError && !dataLoading
            ? uiText(locale, '计算暂时中断，请重试。', 'Calculation interrupted. Please retry.', '計算暫時中斷，請重試。')
            : uiText(locale, '等待当前数据与计算完成…', 'Waiting for current data and calculation…', '等待目前資料與計算完成…')}
        </div>
        {calcError && !dataLoading && (
          <button
            type="button"
            data-testid="sidebar-retry-calc-btn"
            onClick={() => void retryCalc()}
            className="inline-flex items-center rounded border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer transition"
          >
            {uiText(locale, '重试计算', 'Retry Calculation', '重試計算')}
          </button>
        )}
      </aside>
    );
  }

  const switchReason = findZeroDpsMainSkillSwitchCandidate(build, offence);
  const switchToDpsSkill = async () => {
    setPick({ build, status: 'pending' });
    try {
      const best = await pickBestDpsSkillForActiveWeaponSet(build, locale);
      // Discard the result if the player edited or replaced the build while the worker ran.
      if (useWebPobStore.getState().build !== build) return;
      setPick(best ? null : { build, status: 'empty' });
      if (best) transformBuild(() => best);
    } catch {
      setPick({ build, status: 'error' });
    }
  };

  return (
    <aside
      className="h-full w-64 lg:w-72 shrink-0 pob-sidebar border-r flex flex-col overflow-y-auto p-3 gap-3 select-none"
      aria-label={uiText(locale, '构筑面板', 'Build stats', '流派面板')}
    >
      {copiedStats && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 rounded-full bg-emerald-950/95 border border-emerald-400/60 px-3 py-1.5 text-xs font-semibold text-emerald-200 shadow-xl pointer-events-none">
          <Check className="w-3.5 h-3.5" />
          {uiText(locale, '战绩已复制到剪贴板', 'Build stats copied to clipboard', '已將流派數值複製到剪貼簿')}
        </div>
      )}
      {/* Main Skill */}
      <section className="pob-panel pob-sidebar-hero shrink-0 px-3 py-2.5">
        <SkillEmblem />
        <div className="relative flex items-center justify-between gap-2 mb-1">
          <h3 className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-[var(--pob-gold)] font-semibold">
            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {t(locale, 'sidebar.mainSkill')}
          </h3>
          <button
            type="button"
            onClick={() => void copyStatsSummary()}
            title={uiText(locale, '复制一行构筑战绩摘要', 'Copy one-line build stats summary', '複製一行流派數值摘要')}
            className={`inline-flex items-center gap-1 rounded-[var(--small)] border px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition whitespace-nowrap ${
              copiedStats
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : 'bg-[var(--pob-base)]/80 border-white/15 text-zinc-300 hover:text-amber-200 hover:border-[var(--hair)]'
            }`}
          >
            {copiedStats ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copiedStats
              ? uiText(locale, '已复制', 'Copied')
              : uiText(locale, '复制战绩', 'Copy Stats')}
          </button>
        </div>
        <div className="relative flex flex-wrap justify-start items-baseline gap-x-2 gap-y-0.5 my-1.5 pr-12 lg:pr-15">
          <span className="pob-sidebar-dps [overflow-wrap:anywhere]">
            {fmtNum(offence.totalDps)}
          </span>
          <button
            type="button"
            title={inspectTitle}
            className="min-w-0 text-xs text-zinc-300 underline decoration-dotted decoration-slate-500/80 underline-offset-3 hover:text-amber-200 cursor-pointer text-left transition-colors"
            onClick={() => inspect('dps')}
          >
            {offence.showAverage ? uiText(locale, '平均伤害', 'Average Damage', '平均傷害') : t(locale, 'sidebar.totalDps')}
          </button>
        </div>
        <div className="relative flex flex-wrap items-center justify-start gap-x-2 gap-y-0.5 text-[11px] text-zinc-300 mt-0.5 pr-12 lg:pr-15">
          <span className="[overflow-wrap:anywhere]">{localizeText(offence.mainSkillName, locale)}</span>
          {offence.mainSkillLevel !== undefined && (
            <span className="font-mono text-[10px] shrink-0 text-zinc-400">
              Lv.{offence.mainSkillLevel}
              {offence.mainSkillBaseLevel !== undefined &&
                offence.mainSkillLevel > offence.mainSkillBaseLevel && (
                  <span className="text-cyan-300 font-semibold ml-0.5">
                    (+{offence.mainSkillLevel - offence.mainSkillBaseLevel})
                  </span>
                )}
              {offence.mainSkillQuality !== undefined && offence.mainSkillQuality > 0 && (
                <span className="ml-1">
                  · Q{offence.mainSkillQuality}%
                  {offence.mainSkillBaseQuality !== undefined &&
                    offence.mainSkillQuality > offence.mainSkillBaseQuality && (
                      <span className="text-emerald-300 font-semibold ml-0.5">
                        (+{offence.mainSkillQuality - offence.mainSkillBaseQuality}%)
                      </span>
                    )}
                </span>
              )}
            </span>
          )}
        </div>
        {switchReason && (
          <div
            data-testid="sidebar-zero-dps-switch-banner"
            className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 rounded border border-amber-400/35 bg-amber-950/25 p-2 text-[11px] leading-snug text-amber-200"
          >
            <span className="min-w-0 break-words text-balance">
              {switchReason === 'inactive-weapon-set'
                ? uiText(locale, '当前主技能未在当前武器组启用', 'Selected main skill is inactive on this weapon set', '目前主技能未在目前武器組啟用')
                : uiText(locale, '当前主技能为增益/辅助技能（0 DPS）', 'Selected main skill is a buff/utility skill (0 DPS)', '目前主技能為增益／輔助技能（0 DPS）')}
            </span>
            <button
              type="button"
              data-testid="sidebar-auto-pick-dps-btn"
              className="min-w-0 max-w-full rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/30 cursor-pointer disabled:cursor-wait disabled:opacity-70"
              onClick={switchToDpsSkill}
              disabled={pickStatus === 'pending'}
            >
              {pickStatus === 'pending'
                ? uiText(locale, '正在计算…', 'Calculating…', '正在計算…')
                : uiText(locale, '切换输出技能', 'Switch to DPS Skill', '切換輸出技能')}
            </button>
            {(pickStatus === 'empty' || pickStatus === 'error') && (
              <span role="status" className="min-w-0 break-words">
                {pickStatus === 'empty'
                  ? uiText(locale, '其他技能的 DPS 也为 0', 'Other skills also have 0 DPS', '其他技能的 DPS 也為 0')
                  : uiText(locale, '计算失败，请重试', 'Calculation failed. Please retry.', '計算失敗，請重試')}
              </span>
            )}
          </div>
        )}
        {offence.fullDps !== undefined && offence.fullDps > 0 && (
          <div className="mt-2 pt-2 border-t border-emerald-500/30 space-y-1">
            <div className="flex items-baseline justify-between">
              <span className="text-[11px] font-semibold text-emerald-300">
                {uiText(locale, '全技能总 DPS', 'Full DPS', '全技能總 DPS')}
              </span>
              <span className="text-base font-mono font-bold text-emerald-300 tabular-nums">
                {fmtNum(offence.fullDps)}
              </span>
            </div>
            {offence.fullDpsBreakdown && offence.fullDpsBreakdown.length > 0 && (
              <div className="space-y-0.5">
                {offence.fullDpsBreakdown.map((item, index) => (
                  <div
                    key={`${item.groupId}-${index}`}
                    className="flex items-center justify-between gap-1 text-[10px] text-zinc-400"
                  >
                    <span className="truncate">
                      {item.count > 1 ? `${item.count}× ` : ''}
                      {localizeText(item.skillName, locale)}
                    </span>
                    <span className="font-mono text-emerald-200/90 shrink-0">
                      {fmtNum(item.dps)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Offence */}
      <section className="pob-panel pob-sidebar-section p-2.5">
        <StatHeading icon={Swords}>{t(locale, 'sidebar.offence')}</StatHeading>
        <StatRow label={t(locale, 'sidebar.hitDps')} value={fmtNum(offence.hitDps)} valueClass="text-amber-200" />
        {(minionOffence?.totalDps ?? 0) > 0 && minionOffence && (
          <StatRow
            testId="sidebar-minion-dps-row"
            label={uiText(locale,
              `召唤生物每秒伤害 (×${minionOffence.activeCount})`,
              `Minion DPS (×${minionOffence.activeCount})`,
              `召喚物每秒傷害 (×${minionOffence.activeCount})`)}
            value={minionOffence.totalDps >= 1 ? fmtNum(minionOffence.totalDps)
              : minionOffence.totalDps.toLocaleString(locale, { maximumSignificantDigits: 2 })}
            title={uiText(locale,
              `单个召唤生物每秒伤害 ${fmtNum(minionOffence.perMinionDps)} · 每秒攻击或施法 ${minionOffence.speed.toFixed(2)} 次`,
              `${fmtNum(minionOffence.perMinionDps)} DPS per minion · ${minionOffence.speed.toFixed(2)} attacks or casts per second`,
              `單個召喚物每秒傷害 ${fmtNum(minionOffence.perMinionDps)} · 每秒攻擊或施法 ${minionOffence.speed.toFixed(2)} 次`)}
            valueClass="text-amber-200"
          />
        )}
        {(offence.impaleDps ?? 0) > 0 && (
          <StatRow
            label={uiText(locale, '穿刺 DPS', 'Impale DPS')}
            value={fmtNum(offence.impaleDps!)}
            valueClass="text-amber-400"
          />
        )}
        {offence.igniteDps > 0 && (
          <StatRow label={t(locale, 'sidebar.igniteDps')} value={fmtNum(offence.igniteDps)} valueClass="text-orange-400" />
        )}
        {offence.bleedDps > 0 && (
          <StatRow label={t(locale, 'sidebar.bleedDps')} value={fmtNum(offence.bleedDps)} valueClass="text-rose-400" />
        )}
        {offence.poisonDps > 0 && (
          <StatRow label={uiText(locale, '中毒 DPS', 'Poison DPS')} value={fmtNum(offence.poisonDps)} valueClass="text-lime-400" />
        )}
        {build.game === 'poe2' && offence.decayUptimeRatio !== undefined && (
          <>
            <StatRow label={uiText(locale, '腐朽覆盖率', 'Decay Uptime', '腐朽覆蓋率')}
              value={`${offence.decayUptimeRatio.toFixed(1)}%`} />
            {(offence.decayInflicted ?? 0) > 0 && (
              <StatRow label={uiText(locale, '施加腐朽', 'Decay Inflicted', '施加腐朽')}
                value={`${fmtNum(offence.decayInflicted!)} /s`} />
            )}
          </>
        )}
        {build.game === 'poe2' && (offence.corruptedBlood ?? 0) > 0 && (
          <StatRow
            testId="sidebar-corrupted-blood-row"
            label={uiText(locale, '腐化之血', 'Corrupted Blood', '腐化之血')}
            value={fmtNum(offence.corruptedBlood!)}
            sub={`(${uiText(locale, '每次施加', 'per app.', '每次施加')})`}
            valueClass="text-rose-300"
          />
        )}
        <StatRow label={t(locale, 'sidebar.averageHit')} value={fmtNum(offence.averageHit)} />
        <StatRow
          label={
            offence.triggerRate !== undefined
              ? uiText(locale, '触发频率', 'Trigger Rate (CoC)', '觸發頻率')
              : t(locale, 'sidebar.speed')
          }
          value={`${offence.speed.toFixed(2)} /s`}
          valueClass={offence.triggerRate !== undefined ? 'text-cyan-300' : 'text-zinc-100'}
        />
        {(() => {
          const hasSheetCritGap =
            offence.hitChance < 100 &&
            offence.preEffectiveCritChance !== undefined &&
            Math.abs(offence.preEffectiveCritChance - offence.critChance) >= 0.05;
          const isLinearHitCrit =
            hasSheetCritGap &&
            Math.abs(
              offence.preEffectiveCritChance! * (offence.hitChance / 100) - offence.critChance,
            ) < 0.25;
          const critSub = hasSheetCritGap
            ? `(${uiText(locale, '面板', 'Sheet', '面板')} ${offence.preEffectiveCritChance!.toFixed(0)}%)`
            : undefined;
          const critTitle = hasSheetCritGap
            ? isLinearHitCrit
              ? uiText(
                  locale,
                  `有效暴击 ${offence.critChance.toFixed(1)}% = 面板暴击 ${offence.preEffectiveCritChance!.toFixed(1)}% × 命中率 ${offence.hitChance}%`,
                  `Effective Crit ${offence.critChance.toFixed(1)}% = Sheet Crit ${offence.preEffectiveCritChance!.toFixed(1)}% × Hit Chance ${offence.hitChance}%`,
                  `有效暴擊 ${offence.critChance.toFixed(1)}% = 面板暴擊 ${offence.preEffectiveCritChance!.toFixed(1)}% × 命中率 ${offence.hitChance}%`,
                )
              : uiText(
                  locale,
                  `满命中暴击 ${offence.preEffectiveCritChance!.toFixed(1)}% → 有效暴击 ${offence.critChance.toFixed(1)}%（命中率 ${offence.hitChance}%，含幸运/分岔重掷）`,
                  `100%-Hit Crit ${offence.preEffectiveCritChance!.toFixed(1)}% → Effective ${offence.critChance.toFixed(1)}% (Hit Chance ${offence.hitChance}%, with Lucky/Bifurcated reroll)`,
                  `滿命中暴擊 ${offence.preEffectiveCritChance!.toFixed(1)}% → 有效暴擊 ${offence.critChance.toFixed(1)}%（命中率 ${offence.hitChance}%，含幸運/分岔重擲）`,
                )
            : undefined;
          return (
            <StatRow
              testId="sidebar-crit-chance-row"
              label={t(locale, 'sidebar.critChance')}
              value={`${offence.critChance.toFixed(1)}%`}
              sub={critSub}
              title={critTitle}
              valueClass="text-yellow-300"
            />
          );
        })()}
        <StatRow label={t(locale, 'sidebar.critMulti')} value={`${offence.critMultiplier}%`} valueClass="text-yellow-200" />
        <StatRow
          testId="sidebar-hit-chance-row"
          label={t(locale, 'sidebar.hitChance')}
          value={`${offence.hitChance}%`}
          sub={
            offence.cannotBeEvaded
              ? `(${uiText(locale, '必中', "Can't Evade", '必中')})`
              : offence.accuracyRating !== undefined
                ? `(${fmtNum(offence.accuracyRating)})`
                : undefined
          }
          title={
            offence.cannotBeEvaded
              ? uiText(locale, '攻击必中（无法被闪避）', "Hits can't be Evaded", '攻擊必中（無法被閃避）')
              : offence.accuracyRating !== undefined && offence.enemyEvasion !== undefined
                ? uiText(
                    locale,
                    `命中值 ${fmtNum(offence.accuracyRating)} vs 敌人闪避 ${fmtNum(offence.enemyEvasion)}`,
                    `Accuracy ${fmtNum(offence.accuracyRating)} vs Enemy Evasion ${fmtNum(offence.enemyEvasion)}`,
                    `命中值 ${fmtNum(offence.accuracyRating)} vs 敵人閃避值 ${fmtNum(offence.enemyEvasion)}`,
                  )
                : undefined
          }
        />
        {offence.projectileCount !== undefined && (
          <StatRow
            testId="sidebar-projectiles-row"
            label={uiText(locale, '投射物数量', 'Projectiles', '投射物數量')}
            value={`${offence.projectileCount}`}
            sub={
              (offence.secondaryProjectileCount ?? 0) > 0
                ? `(+${offence.secondaryProjectileCount} ${uiText(locale, '次级', 'sec', '次級')})`
                : undefined
            }
            title={
              (offence.secondaryProjectileCount ?? 0) > 0
                ? uiText(
                    locale,
                    `主投射物 ${offence.projectileCount} 支，每支分裂 ${offence.secondaryProjectileCount} 支次级投射物`,
                    `${offence.projectileCount} primary projectiles, ${offence.secondaryProjectileCount} secondary each`,
                    `主投射物 ${offence.projectileCount} 支，每支分裂 ${offence.secondaryProjectileCount} 支次級投射物`,
                  )
                : undefined
            }
            valueClass="text-cyan-300"
          />
        )}
        {(offence.doubleDamageChance ?? 0) > 0 && (
          <StatRow
            testId="sidebar-double-damage-row"
            label={uiText(locale, '双倍伤害几率', 'Double Damage', '雙倍傷害機率')}
            value={`${offence.doubleDamageChance!.toFixed(1)}%`}
            valueClass="text-amber-300"
          />
        )}
        <StatRow label={t(locale, 'sidebar.manaCost')} value={`${offence.manaCost}`} sub={`(${offence.manaPerSecond}/s)`} />
        {((offence.energyShieldCost ?? 0) > 0 || (offence.energyShieldPercentCost ?? 0) > 0) && (
          <StatRow testId="sidebar-es-cost" label={uiText(locale, '能量护盾消耗', 'Energy Shield Cost', '能量護盾消耗')}
            value={[(offence.energyShieldCost ?? 0) > 0 ? `${offence.energyShieldCost}` : '',
              (offence.energyShieldPercentCost ?? 0) > 0 ? `${offence.energyShieldPercentCost}%` : ''].filter(Boolean).join(' + ')} />
        )}
        {((offence.energyShieldPerSecond ?? 0) > 0 || (offence.energyShieldPercentPerSecond ?? 0) > 0) && (
          <StatRow testId="sidebar-es-cost-per-second" label={uiText(locale, '每秒能量护盾消耗', 'Energy Shield /s', '每秒能量護盾消耗')}
            value={[(offence.energyShieldPerSecond ?? 0) > 0 ? `${offence.energyShieldPerSecond}/s` : '',
              (offence.energyShieldPercentPerSecond ?? 0) > 0 ? `${offence.energyShieldPercentPerSecond}%/s` : ''].filter(Boolean).join(' + ')} />
        )}
        {build.game === 'poe2' && (offence.wardCost ?? 0) > 0 && (
          <StatRow
            testId="sidebar-ward-cost-row"
            label={uiText(locale, '结界消耗', 'Ward Cost', '結界消耗')}
            value={fmtNum(offence.wardCost!)}
            valueClass="text-indigo-300"
          />
        )}
        {build.game === 'poe2' && (offence.selfHitDamageTaken ?? 0) > 0 && (
          <StatRow
            testId="sidebar-self-hit-row"
            label={uiText(locale, '自伤（每次）', 'Self-Hit Damage', '自傷（每次）')}
            value={fmtNum(offence.selfHitDamageTaken!)}
            title={formatPoe2SelfHitTooltip(offence.selfHitBreakdown, locale)}
            valueClass="text-orange-300"
          />
        )}
      </section>

      {/* Defence */}
      <section className="pob-panel pob-sidebar-section p-2.5">
        <StatHeading icon={Shield}>{t(locale, 'sidebar.defence')}</StatHeading>
        <StatRow label={t(locale, 'sidebar.life')} value={fmtNum(defence.life)} valueClass="text-rose-400" sub={defence.lifeRegen > 0 ? `+${defence.lifeRegen}/s` : undefined} onInspect={() => inspect('life')} inspectTestId="sidebar-inspect-life" inspectTitle={inspectTitle} />
        {(defence.lifeRecharge ?? 0) > 0 && (
          <StatRow testId="sidebar-life-recharge-row" label={uiText(locale, '生命充能速率', 'Life Recharge', '生命充能速率')} value={`+${fmtNum(defence.lifeRecharge!)} /s`} sub={defence.esRechargeDelay !== undefined ? `(${defence.esRechargeDelay}s)` : undefined} valueClass="text-rose-300" />
        )}
        {(defence.lifeLeechRate ?? 0) > 0 && (
          <StatRow
            label={uiText(locale, '生命偷取速率', 'Life Leech Rate', '生命偷取速率')}
            value={`+${fmtNum(defence.lifeLeechRate!)} /s`}
            valueClass="text-rose-300"
          />
        )}
        <StatRow label={t(locale, 'sidebar.energyShield')} value={fmtNum(defence.energyShield)} valueClass="text-sky-400" sub={defence.esRegen !== 0 ? `${defence.esRegen > 0 ? '+' : ''}${defence.esRegen}/s` : undefined} onInspect={() => inspect('energyShield')} inspectTestId="sidebar-inspect-energyShield" inspectTitle={inspectTitle} />
        {defence.esRegen !== 0 && (
          <StatRow testId="sidebar-es-regen-row" label={uiText(locale, '护盾每秒再生', 'ES Regen', '護盾每秒再生')} value={`${defence.esRegen > 0 ? '+' : ''}${fmtNum(defence.esRegen)} /s`} valueClass={defence.esRegen > 0 ? 'text-sky-300' : 'text-rose-400'} />
        )}
        {defence.energyShield > 0 && (defence.esRecharge ?? 0) > 0 && (
          <StatRow testId="sidebar-es-recharge-row" label={uiText(locale, '护盾充能速率', 'ES Recharge', '護盾充能速率')} value={`+${fmtNum(defence.esRecharge!)} /s`} sub={defence.esRechargeDelay !== undefined ? `(${defence.esRechargeDelay}s)` : undefined} valueClass="text-sky-300" title={uiText(locale, `停止受到伤害 ${defence.esRechargeDelay ?? 0} 秒后开始充能，每秒恢复 ${defence.esRecharge} 能量护盾。`, `Recharge starts after ${defence.esRechargeDelay ?? 0} seconds without taking damage and recovers ${defence.esRecharge} Energy Shield per second.`, `停止受到傷害 ${defence.esRechargeDelay ?? 0} 秒後開始充能，每秒恢復 ${defence.esRecharge} 能量護盾。`)} />
        )}
        {(defence.esLeechRate ?? 0) > 0 && (
          <StatRow
            label={uiText(locale, '护盾偷取速率', 'ES Leech Rate', '護盾偷取速率')}
            value={`+${fmtNum(defence.esLeechRate!)} /s`}
            valueClass="text-sky-300"
          />
        )}
        {(defence.ward ?? 0) > 0 && (
          <StatRow
            testId="sidebar-ward-row"
            label={isPoe2 ? uiText(locale, '符文结界', 'Runic Ward', '符文結界') : uiText(locale, '结界', 'Ward', '結界')}
            value={fmtNum(defence.ward!)}
            sub={isPoe2 ? signedRegen(defence.netWardRegen ?? 0) : undefined}
            valueClass="text-indigo-300"
            onInspect={isPoe2 ? () => inspect('Maximum Runic Ward') : undefined}
            inspectTitle={inspectTitle}
          />
        )}
        {build.game === 'poe2' && (defence.guard ?? 0) > 0 && (
          <button type="button" data-testid="sidebar-inspect-guard" className="block w-full min-w-0 text-left hover:bg-white/5 rounded" onClick={() => inspect('Guard')}>
            <StatRow testId="sidebar-guard-row" label={uiText(locale, '护卫', 'Guard', '防衛')} value={String(Math.round(defence.guard!))} valueClass="text-indigo-300" />
          </button>
        )}
        {build.game === 'poe2' && (defence.nightguard ?? 0) > 0 && (
          <div className="min-w-0">
            <button type="button" className="block w-full min-w-0 text-left hover:bg-white/5 rounded" onClick={() => inspect('Nightguard')}>
              <StatRow testId="sidebar-nightguard" label={uiText(locale, '夜卫', 'Nightguard', '夜衛')}
                value={(defence.nightguardReserved ?? 0) > 0
                  ? `${fmtNum(defence.nightguardUnreserved ?? 0)} / ${fmtNum(defence.nightguard!)}`
                  : fmtNum(defence.nightguard!)} valueClass="text-indigo-300" />
            </button>
            {(defence.nightguardReserved ?? 0) > 0 && (
              <div className="min-w-0 pb-1 text-right text-[9px] font-mono text-indigo-300 break-words">
                {uiText(locale, '已预留', 'Reserved', '已預留')} {fmtNum(defence.nightguardReserved!)}
              </div>
            )}
          </div>
        )}
        <StatRow label={t(locale, 'sidebar.mana')} value={`${fmtNum(defence.manaUnreserved)} / ${fmtNum(defence.mana)}`} sub={signedRegen(defence.netManaRegen ?? defence.manaRegen)} valueClass="text-blue-400" onInspect={() => inspect('mana')} inspectTestId="sidebar-inspect-mana" inspectTitle={inspectTitle} />
        <div className="space-y-1 pt-0.5 pb-1">
          <div className={`h-1.5 w-full rounded-full overflow-hidden flex bg-[var(--pob-base)] ${manaOverReserved ? 'ring-1 ring-rose-500/70 animate-pulse' : ''}`}>
            <div className="h-full bg-blue-400" style={{ width: `${100 - manaReservedPct}%` }} />
            <div
              className={`h-full ${manaOverReserved ? 'bg-rose-500' : 'bg-[#dfb979]'}`}
              style={{ width: `${manaReservedPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[9px] font-mono">
            <span className="text-blue-400">
              {uiText(locale, '可用', 'Free')} {fmtNum(defence.manaUnreserved)}
            </span>
            <span className={manaOverReserved ? 'text-rose-400 font-semibold' : 'text-amber-300'}>
              {uiText(locale, '保留', 'Reserved')} {manaReservedPct}%
            </span>
          </div>
        </div>
        {momPct > 0 && (
          <StatRow
            testId="sidebar-mana-before-life-row"
            label={uiText(locale, '魔力优先承伤', 'Mana before Life', '魔力優先承傷')}
            value={`${Math.round(momPct)}%`}
            valueClass="text-blue-400"
            onInspect={() => inspect('Damage Taken from Mana before Life (%)')}
            inspectTitle={inspectTitle}
          />
        )}
        {recoupRows.filter(([, , percent]) => percent > 0).map(([metric, label, percent, duration]) => (
          <StatRow
            key={metric}
            label={label}
            value={`${Math.round(percent)}%`}
            sub={duration === undefined ? undefined : uiText(locale, `/${duration}秒`, `/${duration}s`, `/${duration}秒`)}
            onInspect={() => inspect(metric)}
            inspectTitle={inspectTitle}
          />
        ))}
        {build.game === 'poe2' && (
          <>
            <StatRow
              label={t(locale, 'sidebar.spirit')}
              value={`${defence.spiritUnreserved} / ${defence.spirit}`}
              valueClass={defence.spiritUnreserved < 0 ? 'text-rose-400' : 'text-amber-300'}
            />
            <div className="space-y-0.5 pb-1">
              <div className={`h-1.5 w-full rounded-full overflow-hidden flex bg-[#0a0c12] ${defence.spiritUnreserved < 0 ? 'ring-1 ring-rose-500/70 animate-pulse' : ''}`}>
                <div className="h-full bg-amber-300" style={{ width: `${100 - spiritReservedPct}%` }} />
                <div
                  className={`h-full ${defence.spiritUnreserved < 0 ? 'bg-rose-500' : 'bg-amber-600'}`}
                  style={{ width: `${spiritReservedPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[9px] font-mono">
                <span className="text-amber-200">
                  {uiText(locale, '可用', 'Free')} {defence.spiritUnreserved}
                </span>
                <span className={defence.spiritUnreserved < 0 ? 'text-rose-400 font-semibold' : 'text-amber-300'}>
                  {uiText(locale, '保留', 'Reserved', '保留')} {spiritReserved} ({actualSpiritReservedPct}%)
                </span>
              </div>
            </div>
          </>
        )}
        <StatRow
          label={t(locale, 'sidebar.armour')}
          value={fmtNum(defence.armour)}
          sub={
            defence.armourDefendPct && defence.armourDefendPct > 100
              ? `(×${defence.armourDefendPct}% · ${defence.physDamageReduction}% ${uiText(locale, '物减', 'PDR', '物減')})`
              : `(${defence.physDamageReduction}% ${uiText(locale, '物减', 'PDR', '物減')})`
          }
        />
        <StatRow label={t(locale, 'sidebar.evasion')} value={fmtNum(defence.evasion)} sub={`(${defence.evadeChance}%)`} />
        <StatRow label={t(locale, 'sidebar.block')} value={`${defence.blockChance}% / ${defence.spellBlockChance}%`} />
        {build.game === 'poe1' && (
          <StatRow label={t(locale, 'sidebar.spellSuppress')} value={`${defence.spellSuppressionChance}%`} valueClass="text-emerald-300" />
        )}
        <StatRow label={t(locale, 'sidebar.moveSpeed')} value={`${defence.movementSpeedPct - 100 >= 0 ? '+' : ''}${defence.movementSpeedPct - 100}%`} />
        <div className="border-t border-[var(--pob-line)] mt-1.5 pt-1.5">
          <StatRow
            label={t(locale, 'sidebar.ehp')}
            value={
              defence.mitigationBreakdown &&
              defence.mitigationBreakdown.totalIncomingRaw > 0 &&
              defence.mitigationBreakdown.totalMitigatedDamage === 0
                ? uiText(locale, '免疫', 'Immune', '免疫')
                : isSolverCeilingReached(defence.effectiveHitPool)
                  ? formatCompactHitBound(defence.effectiveHitPool, locale)
                  : fmtNum(defence.effectiveHitPool)
            }
            valueClass="text-emerald-300"
            onInspect={() => inspect('ehp')}
            inspectTestId="sidebar-inspect-ehp"
            inspectTitle={inspectTitle}
          />
          <MaxHitList defence={defence} locale={locale} />
          {build.game === 'poe2' && (defence.selfStunChance ?? 0) > 0 && (
            <StatRow
              testId="sidebar-self-stun-chance-row"
              label={uiText(locale, '受击轻晕几率', 'Light Stun Chance', '受擊輕暈機率')}
              value={`${defence.selfStunChance!.toFixed(1)}%`}
              sub={defence.stunThreshold !== undefined ? `(${fmtNum(defence.stunThreshold)})` : undefined}
              valueClass="text-amber-300"
            />
          )}
        </div>
      </section>

      {/* Resistances & Attributes */}
      <section className="pob-panel pob-sidebar-section p-2.5">
        <StatHeading icon={ShieldHalf}>{t(locale, 'sidebar.resistances')}</StatHeading>
        <StatRow
          label={t(locale, 'sidebar.fireRes')}
          value={`${defence.fireResist}%`}
          sub={`(${defence.fireResist + defence.fireResistOvercap}%)`}
          valueClass={resColor(defence.fireResist, defence.fireMaxResist)}
        />
        <StatRow
          label={t(locale, 'sidebar.coldRes')}
          value={`${defence.coldResist}%`}
          sub={`(${defence.coldResist + defence.coldResistOvercap}%)`}
          valueClass={resColor(defence.coldResist, defence.coldMaxResist)}
        />
        <StatRow
          label={t(locale, 'sidebar.lightningRes')}
          value={`${defence.lightningResist}%`}
          sub={`(${defence.lightningResist + defence.lightningResistOvercap}%)`}
          valueClass={resColor(defence.lightningResist, defence.lightningMaxResist)}
        />
        <StatRow
          label={t(locale, 'sidebar.chaosRes')}
          value={`${defence.chaosResist}%`}
          valueClass={defence.chaosResist >= 75 ? 'text-purple-300' : defence.chaosResist >= 0 ? 'text-zinc-200' : 'text-rose-400'}
        />

        <div className="mt-2.5 pt-2 border-t border-[var(--pob-line)]">
          <StatHeading icon={Hexagon}>{t(locale, 'sidebar.attributes')}</StatHeading>
        </div>
        <div className="grid grid-cols-3 divide-x divide-[var(--pob-line)] rounded-md border border-[var(--pob-line)] bg-[var(--pob-base)]/75 text-center text-xs tabular-nums">
          <div className="py-1">
            <div className="text-[10px] text-rose-400">{t(locale, 'sidebar.str')}</div>
            <div className="font-bold text-zinc-100">{defence.str}</div>
          </div>
          <div className="py-1">
            <div className="text-[10px] text-emerald-400">{t(locale, 'sidebar.dex')}</div>
            <div className="font-bold text-zinc-100">{defence.dex}</div>
          </div>
          <div className="py-1">
            <div className="text-[10px] text-sky-400">{t(locale, 'sidebar.int')}</div>
            <div className="font-bold text-zinc-100">{defence.int}</div>
          </div>
        </div>
        {(defence.omniscience ?? 0) > 0 && (
          <div
            data-testid="sidebar-omniscience-card"
            className="mt-1.5 rounded bg-gradient-to-r from-violet-950/45 via-[#111526] to-amber-950/35 border border-violet-400/40 px-2.5 py-1.5"
          >
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-semibold text-violet-300 truncate">
                {t(locale, 'sidebar.omniscience')}
              </span>
              <span
                data-testid="sidebar-omniscience-value"
                className="font-mono font-bold text-sm text-amber-200 tabular-nums whitespace-nowrap"
              >
                {fmtNum(defence.omniscience!)}
              </span>
            </div>
            {(() => {
              const resBonus = defence.omniscienceResBonus ?? Math.floor(defence.omniscience! / 15);
              const penBonus = defence.omnisciencePenBonus ?? Math.floor(defence.omniscience! / 15);
              if (resBonus <= 0 && penBonus <= 0) return null;
              const bonusLabel =
                resBonus === penBonus
                  ? uiText(
                      locale,
                      `+${resBonus}% 全元素抗性与穿透`,
                      `+${resBonus}% All Ele Res & Pen`,
                      `+${resBonus}% 全元素抗性與穿透`,
                    )
                  : uiText(
                      locale,
                      `+${resBonus}% 全元素抗性 / +${penBonus}% 元素穿透`,
                      `+${resBonus}% All Ele Res / +${penBonus}% Ele Pen`,
                      `+${resBonus}% 全元素抗性 / +${penBonus}% 元素穿透`,
                    );
              return (
                <div className="mt-0.5 text-[10px] font-mono text-violet-200/80 leading-snug">
                  {bonusLabel}
                </div>
              );
            })()}
          </div>
        )}
      </section>

      {/* Passive Points Summary */}
      <div className="pob-panel pob-sidebar-section p-2.5 text-xs flex items-center justify-between gap-2">
        <span className="text-zinc-400 shrink-0">{t(locale, 'sidebar.points')}</span>
        {build.game === 'poe2' && poe2Points ? (
          <span
            data-testid="sidebar-poe2-points"
            title={formatPoe2PassivePointsTooltip(poe2Points, locale)}
            className="font-mono font-semibold tabular-nums text-right leading-tight flex flex-wrap items-center justify-end gap-x-1 gap-y-0.5"
          >
            <span className={poe2Points.isNormalOverCap ? 'text-rose-300' : 'text-amber-200'}>
              {poe2Points.normalUsed}/{poe2Points.totalBudget}
            </span>
            <span className="text-[10px] font-normal text-zinc-400">
              (
              <span className={poe2Points.isWeaponSet1OverCap ? WEAPON_SET_OVER_CAP_CLASS : POE2_WEAPON_SET_PALETTE.set1.sidebarTextClass}>
                I:{poe2Points.weaponSet1Used}/{poe2Points.weaponSetBudget}
              </span>
              <span className="text-zinc-500"> / </span>
              <span className={poe2Points.isWeaponSet2OverCap ? WEAPON_SET_OVER_CAP_CLASS : POE2_WEAPON_SET_PALETTE.set2.sidebarTextClass}>
                II:{poe2Points.weaponSet2Used}/{poe2Points.weaponSetBudget}
              </span>
              {(poe2Points.hasThirdWeaponSet || poe2Points.weaponSet3Used > 0) && <>
                <span className="text-zinc-500"> / </span>
                <span className={poe2Points.isWeaponSet3OverCap ? WEAPON_SET_OVER_CAP_CLASS : POE2_WEAPON_SET_PALETTE.set3.sidebarTextClass}>
                  III:{poe2Points.weaponSet3Used}/{poe2Points.weaponSetBudget}
                </span>
              </>}
              )
            </span>
            <span
              className={`text-[10px] ${
                poe2Points.isAscendancyOverCap
                  ? 'text-rose-300 font-semibold'
                  : poe2Points.ascendancyUsed > 0
                    ? 'text-amber-300/90'
                    : 'text-zinc-500'
              }`}
            >
              +{poe2Points.ascendancyUsed}/{poe2Points.ascendancyBudget}
            </span>
          </span>
        ) : (
          <span className="font-mono font-semibold text-amber-200">
            {calc.allocatedPoints}
            {(calc.ascendancyPoints ?? 0) > 0 && (
              <span className="text-[10px] text-amber-300/90 ml-1">
                +{calc.ascendancyPoints}/8
              </span>
            )}
          </span>
        )}
      </div>

      {/* Smart Build Health Diagnostics */}
      <div
        className={`rounded-md border p-2.5 space-y-1.5 ${
          diagnostics.some((d) => d.severity === 'critical')
            ? 'border-rose-500/45 bg-rose-950/25'
            : diagnostics.length > 0
              ? 'border-amber-500/40 bg-amber-950/20'
              : 'border-emerald-500/35 bg-emerald-950/20'
        }`}
      >
        <button
          type="button"
          onClick={() => setDiagOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-1.5 text-[11px] font-semibold cursor-pointer"
        >
          <span
            className={`flex items-center gap-1.5 ${
              diagnostics.some((d) => d.severity === 'critical')
                ? 'text-rose-300'
                : diagnostics.length > 0
                  ? 'text-amber-300'
                  : 'text-emerald-300'
            }`}
          >
            {diagnostics.length > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            {uiText(locale, `构筑体检诊断 (${diagnostics.length})`, `Build Diagnostics (${diagnostics.length})`, `流派診斷 (${diagnostics.length})`)}
          </span>
          {diagOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
          )}
        </button>

        {diagOpen && (
          diagnostics.length === 0 ? (
            <p className="text-[11px] text-emerald-200/80 leading-snug">
              {uiText(locale, '抗性、命中、保留与生命护盾状态良好！', 'Resists, hit chance, reservations, and hit pool look healthy!')}
            </p>
          ) : (
            <div className="space-y-1.5 pt-0.5">
              {diagnostics.map((d) => (
                <div
                  key={d.id}
                  className={`rounded px-2 py-1.5 border text-[11px] space-y-1 ${
                    d.severity === 'critical'
                      ? 'bg-rose-950/40 border-rose-500/35 text-rose-200'
                      : d.severity === 'warning'
                        ? 'bg-amber-950/35 border-amber-500/30 text-amber-200'
                        : 'bg-[#0e121c]/80 border-[#283046] text-zinc-300'
                  }`}
                >
                  <div className="font-semibold leading-snug">{localizeText(d.title, locale)}</div>
                  <p className="text-[10px] opacity-85 leading-snug">{localizeText(d.detail, locale)}</p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {d.quickAction === 'activate_flasks' && (
                      <button
                        type="button"
                        onClick={() => {
                          for (const slot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) {
                            if (build.equipped[slot] && !build.activeFlaskSlots?.[slot]) {
                              toggleFlaskActive(slot);
                            }
                          }
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-[10px] text-emerald-200 cursor-pointer"
                      >
                        <Sparkles className="w-2.5 h-2.5" />
                        {uiText(locale, '一键开启药剂', 'Enable Flasks')}
                      </button>
                    )}
                    {d.actionTab && (
                      <button
                        type="button"
                        onClick={() => setActiveTab(d.actionTab!)}
                        className="px-1.5 py-0.5 rounded bg-[#1a2033] hover:bg-[#232b42] border border-[#323b56] text-[10px] text-amber-200 cursor-pointer"
                      >
                        {uiText(
                          locale,
                          d.actionTab === 'items'
                            ? '去装备页修复 →'
                            : d.actionTab === 'skills'
                              ? '去技能页调整 →'
                              : d.actionTab === 'tree'
                                ? '去天赋树优化 →'
                                : '去配置页 →',
                          `Fix in ${
                            (
                              {
                                items: 'Items',
                                skills: 'Skills',
                                tree: 'Tree',
                                calcs: 'Calcs',
                                config: 'Config',
                                notes: 'Notes',
                                import: 'Import',
                                compare: 'Compare',
                              } as Record<string, string>
                            )[d.actionTab] ?? d.actionTab
                          } →`,
                          d.actionTab === 'items'
                            ? '去裝備頁修復 →'
                            : d.actionTab === 'skills'
                              ? '去技能頁調整 →'
                              : d.actionTab === 'tree'
                                ? '去天賦樹優化 →'
                                : '去配置頁 →',
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>
    </aside>
  );
}
