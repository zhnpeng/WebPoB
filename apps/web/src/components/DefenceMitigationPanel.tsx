import { Fragment, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  buildEnemyHitConfigPatchFromPreset,
  ENEMY_HIT_RAW_INPUT_KEYS,
  SURVIVE_LAB_RAW_INPUT_KEYS,
  getBossPresetGroupsForGame,
  resolvePresetDamageForRollMode,
  type BossSkillPreset,
  type EnemyCritMode,
  type EnemyDamageRollMode,
  type PlayerSelfCurseId,
  type StatBreakdownFormulaStep,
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
    return { type, value: row?.maxHitTaken ?? fallback[type], effective: row?.effectiveMaxHitTaken };
  });
  const weakest = summary?.weakestMaxHitType ?? cards.reduce((min, card) =>
    (card.value ?? Infinity) < (min.value ?? Infinity) ? card : min).type;

  return (
    <div className="space-y-1.5">
      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
        {uiText(locale, '单次击中最大承受', 'Maximum Hit Taken', '單次擊中最大承受')}
      </h4>
      <div data-testid="calcs-max-hit-grid" className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {cards.map(({ type, value, effective }) => (
          <button type="button" key={type} disabled={!onInspectMetric}
            onClick={() => onInspectMetric?.(`${type} Max Hit`)}
            className={`min-w-0 text-left enabled:hover:border-current focus-visible:outline-sky-400 rounded border border-current/20 bg-current/5 px-2 py-1.5 ${tones[type]}`}>
            <span className="flex flex-wrap items-center justify-between gap-1">
              {typeName(locale, type)}
              {type === weakest && (
                <span data-testid="calcs-weakest-max-hit" className="rounded-full bg-rose-400/15 px-1.5 text-[10px] font-semibold text-rose-300">
                  {uiText(locale, '最弱', 'Weakest', '最弱')}
                </span>
              )}
            </span>
            <span className="font-mono text-sm font-bold [overflow-wrap:anywhere]">{value == null ? '—' : amount(value)}</span>
            {summary?.critMode === 'Always' && effective != null && effective !== value && (
              <span className="block text-[10px] text-zinc-300">
                {uiText(locale, '必暴', 'Always Crit', '必暴')} · {amount(effective)}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

type SummaryProps = { locale: Locale; summary: DefenceHitSimulationSummary };
const chip = 'rounded border border-current/20 bg-current/5 px-1.5 py-0.5 text-[10px]';
const toggle = `${control} hover:border-sky-400 aria-pressed:border-sky-400/60 aria-pressed:bg-sky-400/10 aria-pressed:text-sky-200 disabled:opacity-40`;

function Restrictions({ locale, flags }: { locale: Locale; flags: Pick<BossSkillPreset, 'cannotBeEvaded' | 'cannotBeBlocked' | 'cannotBeSuppressed'> }) {
  return <>
    {flags.cannotBeEvaded && <span className={`${chip} text-rose-300`}>{uiText(locale, '无法闪避', 'Cannot Evade', '無法閃避')}</span>}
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
    <section data-testid="calcs-ehp-telemetry" className="rounded border border-sky-400/15 bg-sky-400/5 p-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrics.map(([label, value, unit]) => (
          <div key={label} className="border-l-2 border-sky-400/25 pl-2 [overflow-wrap:anywhere]">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="font-mono text-sm font-semibold text-sky-100">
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
    <section className="space-y-2 rounded border border-[#333b50] p-2" data-testid="calcs-boss-cards">
      <div className="flex flex-wrap gap-1">
        {groups.map(g => (
          <button type="button" className={toggle} key={g.bossId} aria-pressed={group === g}
            onClick={() => {
              setGroupId(g.bossId);
              setUber(!g.normalPresets.length || (uber && !!g.uberPresets.length));
            }}>{localizeText(g.bossName, locale)}</button>
        ))}
      </div>
      <div className="flex gap-1">
        <button type="button" className={toggle} aria-pressed={!uber} disabled={!group.normalPresets.length}
          onClick={() => setUber(false)}>{uiText(locale, '普通', 'Normal', '普通')}</button>
        <button type="button" className={toggle} aria-pressed={uber} disabled={!group.uberPresets.length}
          onClick={() => setUber(true)}>{uiText(locale, '终极', 'Uber', '終極')}</button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2">
        {skills.map(skill => {
          const min = resolvePresetDamageForRollMode(skill, 'Min');
          const max = resolvePresetDamageForRollMode(skill, 'Max');
          const count = skill.defaultHitCount ?? 1;
          return (
            <div key={skill.id} className="flex min-w-0 flex-col gap-1">
              <button type="button" className={`${toggle} flex-1 space-y-1.5 text-left`}
                data-testid={`calcs-boss-card-${skill.id}`} aria-pressed={preset?.id === skill.id}
                onClick={() => choose(skill.id, 1)}>
                <strong>{localizeText(skill.name, locale)}</strong>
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
              </button>
              {count > 1 && <button type="button" className={`${control} text-amber-200 hover:border-amber-400`}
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
      <button type="button" aria-pressed={active} className={toggle} onClick={() => {
        const rawInputs = { ...raw };
        if (active) {
          for (const key of Object.keys(values)) delete rawInputs[key];
        } else Object.assign(rawInputs, values);
        updateConfig({ rawInputs });
      }}>{label}</button>
    );
  }
  return (
    <section data-testid="calcs-survive-controls" className="space-y-2 rounded border border-[#252b3d] p-2">
      <div className="flex flex-wrap items-end gap-2">
        <fieldset className="min-w-0" data-testid="calcs-roll-mode">
          <legend className="mb-1 text-zinc-400">{uiText(locale, '伤害范围', 'Damage Roll', '傷害範圍')}</legend>
          {Object.entries(rollModes).map(([id, label]) => (
            <button key={id} className={toggle} type="button" aria-pressed={(raw.enemyHitRollMode ?? summary.rollMode ?? 'Average') === id}
              onClick={() => change({ enemyHitRollMode: id })}>{label}</button>
          ))}
        </fieldset>
        <fieldset className="min-w-0" data-testid="calcs-crit-mode">
          <legend className="mb-1 text-zinc-400">{uiText(locale, '敌方暴击', 'Enemy Crit', '敵方暴擊')}</legend>
          {Object.entries(critModes).map(([id, label]) => (
            <button key={id} className={toggle} type="button" aria-pressed={(raw.enemyHitCritMode ?? summary.critMode ?? 'Average') === id}
              onClick={() => change({ enemyHitCritMode: id })}>{label}</button>
          ))}
        </fieldset>
        <div data-testid="calcs-hit-count-stepper" className="flex items-center gap-2 tabular-nums">
          <button className={toggle} type="button" aria-label={uiText(locale, '减少击中次数', 'Remove hit', '減少擊中次數')}
            disabled={count <= 1} onClick={() => change({ enemyHitCount: count - 1 })}>−</button>
          <span>{count} {uiText(locale, '连击', count === 1 ? 'Hit' : 'Hits', '連擊')}</span>
          <button className={toggle} type="button" aria-label={uiText(locale, '增加击中次数', 'Add hit', '增加擊中次數')}
            disabled={count >= 20} onClick={() => change({ enemyHitCount: count + 1 })}>+</button>
        </div>
        {count > 1 && <button className={toggle} type="button" aria-pressed={recovery}
          onClick={() => change({ enemyHitIncludeRecovery: !recovery })}>
          {uiText(locale, '计入连击间回复', 'Inter-Hit Regen', '計入連擊間回復')}
        </button>}
      </div>
      <div data-testid="calcs-stress-toggles" className="flex flex-wrap items-center gap-1 border-t border-[#252b3d] pt-2">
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

export function editCustomHitInputs(raw: RawInputs, key: string, value: string, rolledDamage?: BossSkillPreset['damage']) {
  const rawInputs = { ...raw };
  if (rolledDamage) {
    // Custom rolls scale the input itself, so a materialized preset roll must use 1×.
    for (const type of types) rawInputs[`enemy${type}Damage`] = rolledDamage[type];
    delete rawInputs.enemyHitRollMode;
  }
  delete rawInputs.bossSkillPreset;
  if (!value) delete rawInputs[key];
  else if (key === 'enemyDamageType') rawInputs[key] = value;
  else {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) rawInputs[key] = Math.min(1e12, Math.max(0, parsed));
  }
  return rawInputs;
}

function HitSimulator({ locale, build, updateConfig, defence, pending }: PanelProps) {
  const raw = build.config.rawInputs ?? {};
  const preset = findBossSkillPreset(build.game, String(raw.bossSkillPreset ?? ''));
  const hasNumbers = ENEMY_HIT_RAW_INPUT_KEYS.some(key =>
    key !== 'bossSkillPreset' && key !== 'enemyDamageType' && raw[key] != null && raw[key] !== '');
  const custom = !preset && (hasNumbers || (!pending && !!defence.mitigationBreakdown?.isCustomHit));
  const [expanded, setExpanded] = useState(custom);
  const summary = defence.mitigationBreakdown;
  const roll = raw.enemyHitRollMode ?? summary?.rollMode;
  const mode = roll === 'Min' || roll === 'Max' ? roll : 'Average';
  const rolledDamage = preset && mode !== 'Average' ? resolvePresetDamageForRollMode(preset, mode) : undefined;
  const [browse, setBrowse] = useState<boolean>();
  const showCards = browse ?? (!!summary && !!preset);
  const categories: Record<EnemyDamageCategory, string> = {
    Average: uiText(locale, '平均', 'Average', '平均'),
    Melee: uiText(locale, '近战', 'Melee', '近戰'),
    Projectile: uiText(locale, '投射物', 'Projectile', '投射物'),
    Spell: uiText(locale, '法术', 'Spell', '法術'),
    SpellProjectile: uiText(locale, '法术投射物', 'Spell Projectile', '法術投射物'),
  };

  function choosePreset(id: string, count?: number) {
    const next = findBossSkillPreset(build.game, id);
    const patch = buildEnemyHitConfigPatchFromPreset(raw, next ?? null, build.config);
    if (count != null && patch.rawInputs) patch.rawInputs.enemyHitCount = count;
    setExpanded(false);
    setBrowse(undefined);
    updateConfig(patch);
  }

  function edit(key: string, value: string) {
    updateConfig({ rawInputs: editCustomHitInputs(raw, key, value, rolledDamage) });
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
          value={String(!penetration && rolledDamage ? rolledDamage[type] : raw[key] ?? '')}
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
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${control} flex-[1_1_14rem] truncate`}
          data-testid="calcs-boss-preset-select"
          aria-label={uiText(locale, '首领技能预设', 'Boss Skill Preset', '首領技能預設')}
          value={preset?.id ?? (custom ? 'custom' : 'default')}
          onChange={event => choosePreset(event.currentTarget.value)}
        >
          <option value="default">{uiText(locale, '默认敌人', 'Default Enemy', '預設敵人')}</option>
          {getBossSkillPresetsForGame(build.game).map(skill => {
            const damage = resolvePresetDamageForRollMode(skill, mode);
            return <option key={skill.id} value={skill.id}>
              {localizeText(skill.name, locale)} · {types.filter(type => damage[type] > 0)
                .map(type => `${typeName(locale, type)} ${amount(damage[type])}`).join(' + ')}
            </option>;
          })}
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
        <button type="button" className={toggle} aria-expanded={showCards} onClick={() => setBrowse(!showCards)}>
          {uiText(locale, '浏览首领技能卡', 'Browse Boss Cards', '瀏覽首領技能卡')}
        </button>
        {(custom || preset || raw.enemyDamageType != null || SURVIVE_LAB_RAW_INPUT_KEYS.some(key => raw[key] != null)) && (
          <button type="button" className={`${control} hover:border-amber-400`} data-testid="calcs-hit-reset-btn" onClick={() => choosePreset('default')}>
            {uiText(locale, '重置', 'Reset', '重設')}
          </button>
        )}
      </div>
      {showCards && <BossCards key={preset?.id ?? build.game} game={build.game} locale={locale} preset={preset} choose={choosePreset} />}
      {summary && <SurviveControls locale={locale} summary={summary} raw={raw} updateConfig={updateConfig} />}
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
          <div className="min-w-24 rounded bg-black/25 p-1.5">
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
  const gauges = [
    [uiText(locale, '生命', 'Life'), pools.lifeBefore, remaining.lifeRemaining, 'text-rose-300'],
    [uiText(locale, '能量护盾', 'ES', '能量護盾'), pools.esBefore, remaining.esRemaining, 'text-sky-300'],
    [uiText(locale, '魔力', 'Mana'), remaining.manaRemaining < pools.manaBefore ? pools.manaBefore : 0, remaining.manaRemaining, 'text-blue-300'],
    [uiText(locale, '护卫', 'Guard', '防衛'), pools.guardBefore, remaining.guardRemaining, 'text-amber-300'],
    [uiText(locale, '结界', 'Ward', '結界'), pools.wardBefore, remaining.wardRemaining, 'text-teal-300'],
    [uiText(locale, '夜卫', 'Nightguard', '夜衛'), pools.nightguardBefore ?? 0, nightguard, 'text-violet-300'],
  ] as const;
  return (
    <div data-testid="calcs-hit-survival-banner" role="status"
      className={`rounded border p-2.5 space-y-2 ${survived ? 'border-emerald-400/25 bg-emerald-400/5' : 'border-rose-400/30 bg-rose-400/5'}`}>
      <span className="flex flex-wrap items-center gap-2">
        <strong className={`rounded-full px-2 py-0.5 ${survived ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300'}`}>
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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div>
          <div className="text-zinc-400">{uiText(locale, '原始来伤', 'Incoming', '原始來傷')}</div>
          <span className="font-mono">{amount(summary.totalIncomingRaw)}</span>
        </div>
        <span aria-hidden className="text-zinc-500">→</span>
        <div>
          <div className="text-zinc-400">{uiText(locale, '减伤后实际承伤', 'Damage Taken', '減傷後實際承傷')}</div>
          <span className="font-mono">{amount(summary.totalMitigatedDamage)} ({overallMitigationPct < 0 ? '+' : ''}{(-overallMitigationPct).toFixed(1)}%)</span>
        </div>
      </div>
      <div className="grid gap-2 grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))]">
        {gauges.map(([label, before, remainingValue, tone]) => {
          if (before <= 0) return null;
          const value = Math.min(before, Math.max(0, remainingValue));
          const percent = fill(value, before);
          return (
            <div key={label} className="flex items-center gap-2 [overflow-wrap:anywhere]">
              <svg className={`size-9 shrink-0 -rotate-90 ${tone}`} viewBox="0 0 36 36" aria-hidden>
                <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3" opacity=".15" />
                <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3" pathLength="100"
                  strokeDasharray={`${percent} 100`} />
              </svg>
              <div>
                <div className={tone}>{label}</div>
                <b className="font-mono">{amount(value)} / {amount(before)} ({Math.round(percent)}%)</b>
              </div>
            </div>
          );
        })}
      </div>
      {last && <Timeline locale={locale} summary={summary} />}
    </div>
  );
}

type LayerProps = Pick<PanelProps, 'locale' | 'build' | 'sourceContext'>;

export function FormulaSteps({ locale, steps }: { locale: Locale; steps: StatBreakdownFormulaStep[] }) {
  return (
    <ol className="flex flex-wrap gap-1.5 text-xs [overflow-wrap:anywhere]">
      {steps.map(step => (
        <li key={step.id} className="flex min-w-0 items-center gap-1.5">
          {step.op && <span className="text-zinc-400">{step.op}</span>}
          <div className="rounded border border-sky-300/15 bg-sky-300/5 px-2 py-1">
            <div className="text-[10px] text-zinc-400">{uiText(locale, step.labelZh, step.label, step.labelZhTw)}</div>
            <strong className="font-mono text-sky-100">{localizeBreakdownValue(step.value, locale)}</strong>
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

export function MitigationDetails({ locale, build, sourceContext, row, rows = [row] }: LayerProps & {
  row: DefenceDamageTypeBreakdown;
  rows?: DefenceDamageTypeBreakdown[];
}) {
  const source = (raw: string) => formatBreakdownSourceLabel(raw, locale, build.game, sourceContext ?? { build });
  const sources = (entries: DefenceMitigationSourceEntry[]) => entries.map((entry, index) => (
    <div key={index} className="flex justify-between gap-2 pl-2 text-zinc-400">
      <span>{source(entry.source)}</span><span className="font-mono">{signed(entry.value)}</span>
    </div>
  ));

  return (
    <div className="sticky left-0 grid w-[100cqw] gap-3 p-3 [overflow-wrap:anywhere] @lg:grid-cols-2 @3xl:grid-cols-3">
      <section className="col-span-full space-y-2" data-testid="calcs-mitigation-formula">
        <h5 className={tones[row.damageType]}>{typeName(locale, row.damageType)} · {uiText(locale, '承伤公式', 'Damage equation', '承傷公式')}</h5>
        <FormulaSteps locale={locale} steps={mitigationSteps(row)} />
        <h5 className="font-semibold text-amber-200">{uiText(locale, '持续伤害有效生命池', 'Effective DoT Pool', '持續傷害有效生命池')}</h5>
        <div data-testid="calcs-dot-pools" className="grid grid-cols-2 gap-2 @lg:grid-cols-5">
          {rows.map(r => (
            <div key={r.damageType} className={`rounded border border-current/20 p-1.5 ${tones[r.damageType]}`}>
              {typeName(locale, r.damageType)} <span className="text-zinc-400">{mult(r.dotTakenMult)}</span>
              <div className="font-mono font-bold">{amount(r.dotEhp)}</div>
            </div>
          ))}
        </div>
      </section>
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
                      <td colSpan={headings.length} className="p-0"><MitigationDetails row={row} rows={rows} {...context} /></td>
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
  return (
    <div className="min-w-0 space-y-3 border-t border-[#242a3c] pt-3 text-[11px] text-zinc-200" aria-busy={pending}>
      <MaxHitGrid locale={locale} defence={defence} onInspectMetric={onInspectMetric} />
      {summary && (summary.expectedHitsBeforeDeath != null || summary.avoidanceSummary) && (
        <Telemetry locale={locale} summary={summary} />
      )}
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
