import { Fragment, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  buildEnemyHitConfigPatchFromPreset,
  ENEMY_HIT_RAW_INPUT_KEYS,
  findBossSkillPreset,
  getBossSkillPresetsForGame,
  type Build,
  type BuildConfig,
  type CalcDefenceOutput,
  type DefenceDamageType,
  type DefenceDamageTypeBreakdown,
  type DefenceHitSimulationSummary,
  type DefenceMitigationSourceEntry,
  type EnemyDamageCategory,
  type Locale,
} from '@webpob/core';
import { uiText } from '@webpob/i18n';
import {
  localizeBreakdownSource as formatBreakdownSourceLabel,
  type BreakdownSourceContext,
} from '../utils/breakdownSourceLabel';

interface PanelProps {
  locale: Locale;
  build: Build;
  defence: CalcDefenceOutput;
  updateConfig: (patch: Partial<BuildConfig>) => void;
  sourceContext?: BreakdownSourceContext;
  pending?: boolean;
}

const types = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;
const tones = {
  Physical: 'text-amber-200',
  Fire: 'text-orange-300',
  Cold: 'text-sky-300',
  Lightning: 'text-yellow-300',
  Chaos: 'text-fuchsia-300',
};

function typeName(locale: Locale, type: DefenceDamageType) {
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
const control = 'min-w-0 max-w-full rounded border border-[#333b50] bg-[#0c0e15] px-2 py-1.5 text-xs text-zinc-200 focus-visible:outline-sky-400';

function MaxHitGrid({ locale, defence }: Pick<PanelProps, 'locale' | 'defence'>) {
  const summary = defence.mitigationBreakdown;
  const fallback = {
    Physical: defence.maxPhysHitTaken,
    Fire: defence.maxFireHitTaken ?? defence.maxEleHitTaken,
    Cold: defence.maxColdHitTaken ?? defence.maxEleHitTaken,
    Lightning: defence.maxLightningHitTaken ?? defence.maxEleHitTaken,
    Chaos: defence.maxChaosHitTaken,
  };
  const cards = types.map(type => ({
    type,
    value: summary?.byType.find(row => row.damageType === type)?.maxHitTaken ?? fallback[type],
  }));
  const weakest = summary?.weakestMaxHitType ?? cards.reduce((min, card) =>
    (card.value ?? Infinity) < (min.value ?? Infinity) ? card : min).type;

  return (
    <div className="space-y-1.5">
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        {uiText(locale, '单次击中最大承受', 'Maximum Hit Taken', '單次擊中最大承受')}
      </h4>
      <div data-testid="calcs-max-hit-grid" className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {cards.map(({ type, value }) => (
          <div key={type} className={`min-w-0 rounded border border-current/20 bg-current/5 px-2 py-1.5 ${tones[type]}`}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              {typeName(locale, type)}
              {type === weakest && (
                <span data-testid="calcs-weakest-max-hit" className="rounded-full bg-rose-400/15 px-1.5 text-[10px] font-semibold text-rose-300">
                  {uiText(locale, '最弱', 'Weakest', '最弱')}
                </span>
              )}
            </div>
            <div className="font-mono text-sm font-bold [overflow-wrap:anywhere]">{value == null ? '—' : amount(value)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function HitSimulator({ locale, build, updateConfig, defence, pending }: PanelProps) {
  const raw = build.config.rawInputs ?? {};
  const preset = findBossSkillPreset(build.game, String(raw.bossSkillPreset ?? ''));
  const hasNumbers = ENEMY_HIT_RAW_INPUT_KEYS.some(key =>
    key !== 'bossSkillPreset' && key !== 'enemyDamageType' && raw[key] != null && raw[key] !== '');
  const custom = !preset && (hasNumbers || (!pending && !!defence.mitigationBreakdown?.isCustomHit));
  const [expanded, setExpanded] = useState(custom);
  const categories: Record<EnemyDamageCategory, string> = {
    Average: uiText(locale, '平均', 'Average', '平均'),
    Melee: uiText(locale, '近战', 'Melee', '近戰'),
    Projectile: uiText(locale, '投射物', 'Projectile', '投射物'),
    Spell: uiText(locale, '法术', 'Spell', '法術'),
    SpellProjectile: uiText(locale, '法术投射物', 'Spell Projectile', '法術投射物'),
  };

  function choosePreset(id: string) {
    setExpanded(false);
    updateConfig(
      buildEnemyHitConfigPatchFromPreset(raw, findBossSkillPreset(build.game, id) ?? null, {
        enemyLevel: build.config.enemyLevel,
        enemyIsBoss: build.config.enemyIsBoss,
      }),
    );
  }

  function edit(key: string, value: string) {
    const rawInputs = { ...raw };
    delete rawInputs.bossSkillPreset;
    if (!value) delete rawInputs[key];
    else if (key === 'enemyDamageType') rawInputs[key] = value;
    else {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) rawInputs[key] = Math.min(1e12, Math.max(0, parsed));
    }
    updateConfig({ rawInputs });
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
          value={String(raw[key] ?? '')}
          onChange={event => edit(key, event.currentTarget.value)}
        />
      </label>
    );
  }

  return (
    <div className="min-w-0 space-y-2" data-testid="calcs-hit-simulator">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${control} flex-[1_1_14rem] truncate`}
          data-testid="calcs-boss-preset-select"
          aria-label={uiText(locale, '首领技能预设', 'Boss Skill Preset', '首領技能預設')}
          value={preset?.id ?? (custom ? 'custom' : 'default')}
          onChange={event => choosePreset(event.currentTarget.value)}
        >
          <option value="default">{uiText(locale, '默认敌人', 'Default Enemy', '預設敵人')}</option>
          {getBossSkillPresetsForGame(build.game).map(({ id, name, damage }) => (
            <option key={id} value={id}>
              {uiText(locale, name.zh, name.en, name.zhTw)} · {types.filter(type => damage[type] > 0)
                .map(type => `${typeName(locale, type)} ${amount(damage[type])}`).join(' + ')}
            </option>
          ))}
          {custom && <option value="custom">{uiText(locale, '自定义来伤', 'Custom Hit', '自訂來傷')}</option>}
        </select>
        <select
          className={control} data-testid="calcs-hit-category-select"
          aria-label={uiText(locale, '击中类别', 'Hit Category', '擊中類別')}
          value={String(raw.enemyDamageType ?? 'Average')}
          onChange={event => edit('enemyDamageType', event.currentTarget.value)}
        >
          {Object.entries(categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <button type="button" data-testid="calcs-custom-hit-toggle" aria-expanded={expanded}
          className={`${control} inline-flex items-center gap-1 hover:border-sky-400`} onClick={() => setExpanded(!expanded)}>
          <ChevronRight aria-hidden className={`size-3 ${expanded ? 'rotate-90' : ''}`} />
          {uiText(locale, '自定义来伤数值', 'Custom Hit Values', '自訂來傷數值')}
        </button>
        {(custom || preset || raw.enemyDamageType != null) && (
          <button type="button" className={`${control} hover:border-amber-400`} data-testid="calcs-hit-reset-btn" onClick={() => choosePreset('default')}>
            {uiText(locale, '重置', 'Reset', '重設')}
          </button>
        )}
      </div>
      {expanded && (
        <div className="space-y-2 rounded border border-[#252b3d] p-2">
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

function SurvivalBanner({ locale, summary }: { locale: Locale; summary: DefenceHitSimulationSummary }) {
  const { pools, survivesSingleHit, overallMitigationPct } = summary;
  const remaining = [
    [uiText(locale, '结界', 'Ward', '結界'), pools.wardRemaining],
    [uiText(locale, '护卫', 'Guard', '防衛'), pools.guardRemaining],
    [uiText(locale, '能量护盾', 'ES', '能量護盾'), pools.esRemaining],
    [uiText(locale, '魔力', 'Mana', '魔力'), pools.manaRemaining],
    [uiText(locale, '生命', 'Life', '生命'), pools.lifeRemaining],
  ] as const;
  return (
    <div data-testid="calcs-hit-survival-banner" role="status"
      className={`rounded border p-2.5 space-y-2 ${survivesSingleHit ? 'border-emerald-400/25 bg-emerald-400/5' : 'border-rose-400/30 bg-rose-400/5'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className={`rounded-full px-2 py-0.5 ${survivesSingleHit ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300'}`}>
          {survivesSingleHit ? uiText(locale, '✓ 存活', '✓ SURVIVES', '✓ 存活') : uiText(locale, '✕ 会被秒杀', '✕ LETHAL', '✕ 會被秒殺')}
        </strong>
        <span>{uiText(locale, '剩余生命', 'Life Remaining', '剩餘生命')}{' '}
          <b className="font-mono">{amount(pools.lifeRemaining)} / {amount(pools.lifeBefore)} ({Math.round(pools.lifeRemainingPct)}%)</b>
        </span>
        {(summary.enemyCritEffect ?? 1) > 1.0005 && (
          <span className="text-[10px] text-zinc-400">
            {uiText(
              locale,
              `含敌方平均暴击 ×${summary.enemyCritEffect!.toFixed(3)}（最大承伤按非暴击计）`,
              `Incl. avg crit ×${summary.enemyCritEffect!.toFixed(3)} (Max Hit is non-crit)`,
              `含敵方平均暴擊 ×${summary.enemyCritEffect!.toFixed(3)}（最大承傷按非暴擊計）`,
            )}
          </span>
        )}
      </div>
      <div className="grid grid-cols-[auto_auto_1fr] items-center gap-x-3 gap-y-1 sm:grid-cols-[auto_auto_auto_auto_1fr]">
        <div>
          <div className="text-zinc-400">{uiText(locale, '原始来伤', 'Incoming', '原始來傷')}</div>
          <span className="font-mono">{amount(summary.totalIncomingRaw)}</span>
        </div>
        <span aria-hidden className="text-zinc-500">→</span>
        <div>
          <div className="text-zinc-400">{uiText(locale, '减伤后实际承伤', 'Damage Taken', '減傷後實際承傷')}</div>
          <span className="font-mono">{amount(summary.totalMitigatedDamage)} ({overallMitigationPct < 0 ? '+' : ''}{(-overallMitigationPct).toFixed(1)}%)</span>
        </div>
        <span aria-hidden className="hidden text-zinc-500 sm:block">→</span>
        <div className="col-span-3 sm:col-span-1">
          <div className="text-zinc-400">{uiText(locale, '池子消耗后剩余', 'Remaining Pools', '池子消耗後剩餘')}</div>
          <div className="flex flex-wrap gap-x-2">
            {remaining.map(([name, value]) => value > 0 && <span key={name}>{name} <b className="font-mono">{amount(value)}</b></span>)}
            {remaining.every(([, value]) => value <= 0) && '0'}
          </div>
        </div>
      </div>
    </div>
  );
}

type LayerProps = Pick<PanelProps, 'locale' | 'build' | 'sourceContext'>;

export function MitigationDetails({ locale, build, sourceContext, row }: LayerProps & { row: DefenceDamageTypeBreakdown }) {
  const source = (raw: string) => formatBreakdownSourceLabel(raw, locale, build.game, sourceContext ?? { build });
  const sources = (entries: DefenceMitigationSourceEntry[]) => entries.map((entry, index) => (
    <div key={index} className="flex justify-between gap-2 pl-2 text-zinc-400">
      <span>{source(entry.source)}</span><span className="font-mono">{signed(entry.value)}</span>
    </div>
  ));

  return (
    <div className="sticky left-0 grid w-[100cqw] gap-3 p-3 [overflow-wrap:anywhere] @lg:grid-cols-2 @3xl:grid-cols-3">
      <section>
        <h5 className="font-semibold text-amber-200">{uiText(locale, '伤害转化', 'Damage Taken As', '傷害轉化')}</h5>
        {!row.shiftedOut.length && uiText(locale, '无转出', 'No outgoing shifts', '無轉出')}
        {row.shiftedOut.map(shift => (
          <div key={shift.to}>
            {typeName(locale, row.damageType)} → {typeName(locale, shift.to)} {pct(shift.pct)}
            {sources(shift.sources)}
          </div>
        ))}
      </section>
      <section>
        <h5 className="font-semibold text-amber-200">{uiText(locale, '抗性与护甲', 'Resistance & Armour', '抗性與護甲')}</h5>
        <div>{uiText(locale, '原始抗性', 'Base resistance', '原始抗性')} {pct(row.rawResistPct)} − {uiText(locale, '穿透', 'Pen', '穿透')} {pct(row.enemyPenPct)} → {pct(row.effectiveResistPct)}</div>
        <div>{uiText(locale, '生效护甲', 'Applied armour', '生效護甲')} {amount(row.appliedArmour)} · {uiText(locale, '来伤', 'Hit', '來傷')} {amount(row.afterShift)} → {pct(row.armourDrPct)}</div>
        <div>{uiText(locale, '额外减伤（加法）', 'Additional DR (additive)', '額外減傷（加法）')} {signed(row.additionalDrPct)}</div>
        {sources(row.additionalDrSources)}
        <div>{uiText(locale, '物理碾压', 'Overwhelm', '物理壓制')} {pct(row.enemyOverwhelmPct)} · {uiText(locale, '总减伤', 'Total DR', '總減傷')} {pct(row.totalDrPct)}</div>
      </section>
      <section>
        <h5 className="font-semibold text-sky-300">{uiText(locale, '承受伤害提高或降低（加法叠算区）', 'Increased / Reduced Taken (Additive)', '承受傷害提高或降低（加法疊算區）')}</h5>
        <div>{uiText(locale, '合计', 'Total', '合計')} {signed(row.additiveTakenIncPct)}</div>
        {sources(row.additiveTakenSources)}
      </section>
      <section>
        <h5 className="font-semibold text-violet-300">{uiText(locale, '独立乘区（逐项相乘）', 'Multiplicative Factors', '獨立乘區（逐項相乘）')}</h5>
        {!row.multiplicativeFactors.length && '×1.00'}
        {row.multiplicativeFactors.map((factor, index) => {
          const label = uiText(locale, factor.labelZh, factor.labelEn, factor.labelZhTw);
          const origin = factor.source ? source(factor.source) : '';
          return (
            <div key={index} className="flex flex-wrap justify-between gap-x-2">
              <span>{label}{origin && origin !== label && <span className="text-zinc-400"> · {origin}</span>}</span>
              <span className="font-mono">{signed(factor.pctDelta)} {mult(factor.multiplier)}</span>
            </div>
          );
        })}
      </section>
      <section>
        <h5 className="font-semibold text-amber-200">{uiText(locale, '持续伤害', 'Damage over Time', '持續傷害')}</h5>
        {mult(row.dotTakenMult)} · {uiText(locale, '有效生命池', 'EHP', '有效生命池')} {amount(row.dotEhp)}
      </section>
    </div>
  );
}

function LayerTable({ rows, ...context }: LayerProps & { rows: DefenceDamageTypeBreakdown[] }) {
  const { locale } = context;
  const [expandedType, setExpandedType] = useState<DefenceDamageType>();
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
          <b className="text-sky-300">{uiText(locale, '加法叠算区', 'Additive', '加法疊算區')}</b>{' · '}
          {uiText(locale, '同类数值相加，如额外物理减伤或承受伤害提高与降低。', 'Sum like modifiers within each group, such as extra physical reduction or increased and reduced damage taken.', '同類數值相加，如額外物理減傷或承受傷害提高與降低。')}
        </p>
        <p>
          <b className="text-violet-300">{uiText(locale, '独立乘区', 'Multiplicative', '獨立乘區')}</b>{' · '}
          {uiText(locale, '转伤后，抗性、护甲、护体、法术压制与额外降低承伤逐层相乘。', 'After shifts, apply resistance, armour, Fortify, suppression and less damage taken in sequence.', '轉傷後，抗性、護甲、護體、法術壓抑與額外降低承傷逐層相乘。')}
        </p>
      </div>
      <div className="@container min-w-0 overflow-x-auto rounded border border-[#252b3d]">
        <table className="w-full min-w-[42rem] text-left tabular-nums">
          <thead className="bg-[#0c0e15] text-zinc-400">
            <tr>{headings.map(title => <th key={title} scope="col" className="px-2 py-2 font-medium">{title}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const { damageType, multiplicativeFactors } = row;
              const open = expandedType === damageType;
              const product = multiplicativeFactors.reduce((acc, factor) => acc * factor.multiplier, 1);
              return (
                <Fragment key={damageType}>
                  <tr data-testid={`calcs-mitigation-row-${damageType.toLowerCase()}`}
                    className={`cursor-pointer border-t border-[#252b3d] hover:bg-white/5 [&>td]:p-2 ${open ? 'bg-white/5' : ''}`}
                    onClick={() => setExpandedType(open ? undefined : damageType)}>
                    <th scope="row" className="px-2">
                      <button type="button" aria-expanded={open} className={`flex items-center gap-1 py-2 ${tones[damageType]}`}>
                        <ChevronRight aria-hidden className={`size-3 ${open ? 'rotate-90' : ''}`} />
                        {typeName(locale, damageType)}
                      </button>
                    </th>
                    <td>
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
                    <td>
                      {damageType !== 'Physical' && (
                        <div>{pct(row.effectiveResistPct)} {row.enemyPenPct > 0 && <span className="text-rose-300">{uiText(locale, '穿透', 'Pen', '穿透')} {pct(row.enemyPenPct)}</span>}</div>
                      )}
                      {(damageType === 'Physical' || row.appliedArmour > 0 || row.additionalDrPct !== 0) && (
                        <div>
                          {uiText(locale, '减伤', 'DR', '減傷')} {pct(row.totalDrPct)}
                          <div className="text-zinc-400">
                            {pct(row.armourDrPct)} {signed(row.additionalDrPct)} {row.enemyOverwhelmPct > 0 && `−${pct(row.enemyOverwhelmPct)}`}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="text-sky-300">{uiText(locale, '加法', 'Add', '加法')} {signed(row.additiveTakenIncPct)}</td>
                    <td className="text-violet-300">{mult(product)} <span className="text-zinc-400">({multiplicativeFactors.length})</span></td>
                    <td>
                      <strong>{mult(row.totalTakenMult)} · {amount(row.finalTaken)}</strong>
                      <div className="text-zinc-400">{uiText(locale, '持续', 'DoT', '持續')} {mult(row.dotTakenMult)}</div>
                    </td>
                  </tr>
                  {open && (
                    <tr className="bg-[#0c0e15]">
                      <td colSpan={headings.length} className="p-0"><MitigationDetails row={row} {...context} /></td>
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

export function DefenceMitigationPanel({ locale, build, defence, updateConfig, sourceContext, pending }: PanelProps) {
  const summary = defence.mitigationBreakdown;
  return (
    <div className="min-w-0 space-y-3 border-t border-[#242a3c] pt-3 text-[11px] text-zinc-200" aria-busy={pending}>
      <MaxHitGrid locale={locale} defence={defence} />
      <HitSimulator locale={locale} build={build} defence={defence} updateConfig={updateConfig} pending={pending} />
      {pending && <div role="status">{uiText(locale, '计算中…', 'Calculating…', '計算中…')}</div>}
      {summary && (
        <div className={pending ? 'invisible' : 'space-y-3'}>
          {summary.totalIncomingRaw > 0 && <SurvivalBanner locale={locale} summary={summary} />}
          <LayerTable locale={locale} build={build} sourceContext={sourceContext} rows={summary.byType} />
        </div>
      )}
    </div>
  );
}
