/**
 * Builds transparent, PoB-grade Offence Breakdown rows and compact multiplier summary
 * for the main active skill (used by `CalcsTab` and `SidebarStats`).
 */
import {
  DAMAGE_TYPES,
  ModFlag,
  type Build,
  type CalcOffenceSummary,
  type CalcOffenceOutput,
  type Poe2DecaySummary,
  type DamageType,
  type ItemGrantedSupportSummary,
  type ModType,
  type StatBreakdownRow,
  type StatBreakdownFormulaStep,
} from '@webpob/core';
import { getRuleset } from '@webpob/data';
import { ModDB } from './modDb.js';
import type { OffenceCriticalHitResult } from './offenceCritAndMitigation.js';
import type { SpeedBreakdownMeta } from './trapMineTotemOffence.js';

export function formulaStep(id: string, label: string, labelZh: string, labelZhTw: string,
  value: string | number, op?: StatBreakdownFormulaStep['op']): StatBreakdownFormulaStep {
  return { id, label, labelZh, labelZhTw, value: typeof value === 'string' ? value : String(+value.toFixed(4)), op };
}

export function scalingSteps(row: StatBreakdownRow): StatBreakdownFormulaStep[] {
  if (row.unit === 'count') {
    return [formulaStep('count', 'Active Modifiers', '生效词缀条数', '生效詞綴條數', row.total, '=')];
  }
  const steps = [formulaStep('base', 'Base', '基础', '基礎', row.base)];
  if (row.incPct) steps.push(formulaStep('inc', 'Increased / Reduced', '提高与降低', '增加與減少',
    Math.max(row.section === 'offence_speed' ? 0.05 : 0, 1 + row.incPct / 100), '×'));
  if (row.moreMultiplier !== 1) steps.push(formulaStep('more', 'More / Less', '总增与总降', '更多與更少', row.moreMultiplier, '×'));
  for (const source of row.sources) {
    if (source.source === 'Cooldown Cap') steps.push(formulaStep('cap', 'Cooldown Cap', '冷却上限', '冷卻上限', source.value, '→'));
    if (source.source === 'Crossbow Reload Cycle' && source.type === 'FLAG') {
      steps.push(formulaStep('reload', 'Reload', '装填', '裝填', source.value, '→'));
    }
    if (/^(?:Life After Conversion|(?:Evasion|Armour|Energy Shield) After Equipment Modifiers|Energy Shield Regeneration Overflow)/.test(source.source)) {
      steps.push(formulaStep('adjust', 'Adjustment', '调整', '調整', source.value, '+'));
    }
  }
  steps.push(formulaStep('total', 'Total', '合计', '合計', row.total, '='));
  return steps;
}

/** Attach the build-wide Decay accounting after main-skill selection. */
export function appendDecayBreakdowns(offence: CalcOffenceOutput, summary: Poe2DecaySummary): void {
  offence.decayInflictedTotal = summary.inflictedTotal;
  offence.decayRemovedTotal = summary.removedTotal;
  offence.decayUptimeRatio = summary.uptimeRatio;
  const rows = offence.offenceBreakdowns ??= [];
  const row = (label: string, labelZh: string, labelZhTw: string, total: number,
    sources: StatBreakdownRow['sources'], unit: StatBreakdownRow['unit'] = '/s'): StatBreakdownRow => ({
    label, labelZh, labelZhTw, category: 'offence', section: 'offence_ailment', unit, base: total, incPct: 0,
    moreMultiplier: 1, total, sources,
  });
  if ((offence.decayInflicted ?? 0) > 0) rows.push(row('Decay Inflicted', '施加腐朽', '施加腐朽',
    offence.decayInflicted!, [{ source: `Skill: ${offence.mainSkillName.en}`, type: 'BASE', value: offence.decayInflicted! }]));
  rows.push(row('Total Decay Inflicted', '施加腐朽总量', '施加腐朽總量', summary.inflictedTotal, [
    ...summary.inflictedBySkill.map(skill => ({ source: `Skill: ${skill.name.en}`, type: 'BASE' as const, value: skill.value })),
    ...(summary.extraInflicted > 0 ? [{ source: 'Config', type: 'BASE' as const, value: summary.extraInflicted }] : []),
  ]));
  rows.push(row('Total Decay Removed', '移除腐朽总量', '移除腐朽總量', summary.removedTotal,
    summary.removedBySkill.map(skill => ({ source: `Skill: ${skill.name.en}`, type: 'BASE' as const, value: skill.value }))));
  const fmtRate = (n: number): string => String(Math.round(n * 10) / 10);
  rows.push(row('Decay Uptime', '腐朽覆盖率', '腐朽覆蓋率', summary.uptimeRatio, [{
    source: summary.alwaysDecayed ? 'Enemy always has Decay'
      : summary.removedTotal > 0 ? `${fmtRate(summary.inflictedTotal)} / ${fmtRate(summary.removedTotal)} × 100 (max 100%)`
        : summary.inflictedTotal > 0 ? 'Decay Inflicted' : 'No Decay Inflicted',
    type: 'BASE', value: summary.uptimeRatio,
  }], '%'));
}

export interface BuildOffenceBreakdownsInput {
  build: Build;
  skillDb: ModDB;
  groupEnemyDb: ModDB;
  flags: number;
  kwFlags: number;
  isAttack: boolean;
  activeNameLower: string;
  speed: number;
  baseSpeed: number;
  /** Exact speed breakdown metadata from `computeSkillCadence` (weapon base APS, skill speed multiplier, flags, action speed). */
  speedBreakdownMeta?: SpeedBreakdownMeta;
  hitChance: number;
  accuracyRating?: number;
  enemyEvasion?: number;
  cannotBeEvaded: boolean;
  isProjectileSkill: boolean;
  projectileCount?: number;
  secondaryProjectileCount?: number;
  baseDamageByType: Record<DamageType, { min: number; max: number }>;
  /** Weapon or skill innate base damage (scaled by attack multiplier / gem level) before flat added mods. */
  preFlatBaseDamageByType?: Record<DamageType, { min: number; max: number }>;
  /** Label describing the innate weapon/skill source for `preFlatBaseDamageByType` (e.g. `Item (Weapon 1): ...` or `Skill: ...`). */
  innateBaseDamageSource?: string;
  /** Effective added damage effectiveness multiplier (e.g. `1.97` for 197% Tornado Shot). */
  addedDamageEffectiveness?: number;
  /** Exact evaluated per-type flat damage multiplier from `computeOffenceBaseDamage` (including dual-wield hand scaling & double-hit). */
  flatScaleByType?: Record<DamageType, number>;
  /** Whether the skill hits simultaneously with both dual-wielded weapons (2× flat added scaling). */
  doubleHitsDualWield?: boolean;
  critResult: OffenceCriticalHitResult;
  weaponHands?: { db: ModDB; flags: number }[];
  appliedItemSupports: ItemGrantedSupportSummary[];
}

const DAMAGE_TYPE_ZH: Record<DamageType, { zh: string; zhTw: string }> = {
  Physical: { zh: '物理', zhTw: '物理' },
  Fire: { zh: '火焰', zhTw: '火焰' },
  Cold: { zh: '冰霜', zhTw: '冰冷' },
  Lightning: { zh: '闪电', zhTw: '閃電' },
  Chaos: { zh: '混沌', zhTw: '混沌' },
};

function round2(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function round1(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
}

function dedupeSources(
  sources: Array<{ source: string; type: ModType; value: number | string }>,
): Array<{ source: string; type: ModType; value: number | string }> {
  return sources.filter((s) => {
    if (typeof s.value === 'number' && Math.abs(s.value) < 1e-6 && s.type !== 'OVERRIDE') {
      return false;
    }
    return true;
  });
}

export function buildOffenceBreakdowns(input: BuildOffenceBreakdownsInput): {
  offenceBreakdowns: StatBreakdownRow[];
  offenceSummary: CalcOffenceSummary;
} {
  const {
    build,
    skillDb,
    groupEnemyDb,
    flags,
    kwFlags,
    isAttack,
    activeNameLower,
    speed,
    baseSpeed,
    speedBreakdownMeta,
    hitChance,
    accuracyRating,
    enemyEvasion,
    cannotBeEvaded,
    isProjectileSkill,
    projectileCount,
    secondaryProjectileCount,
    baseDamageByType,
    preFlatBaseDamageByType,
    innateBaseDamageSource,
    addedDamageEffectiveness,
    flatScaleByType,
    doubleHitsDualWield,
    critResult,
    appliedItemSupports,
  } = input;

  const rows: StatBreakdownRow[] = [];
  if (build.game === 'poe2') {
    const labels: Record<string, [string, string, string]> = {
      Physical: ['Physical', '物理', '物理'], Fire: ['Fire', '火焰', '火焰'], Cold: ['Cold', '冰霜', '冰冷'],
      Lightning: ['Lightning', '闪电', '閃電'], Chaos: ['Chaos', '混沌', '混沌'], Elemental: ['Elemental', '元素', '元素'],
    };
    const restrictions = new Map<string, StatBreakdownRow>();
    const allSources = new Set<string>();
    // Query each flag independently so an inactive conditional restriction cannot borrow
    // another modifier's active state. Collapse the per-type expansion of all damage.
    for (const prefix of ['CannotDeal', 'DealNo']) {
      for (const [name, mods] of skillDb.entriesByPrefix(prefix)) {
        if (!skillDb.flag(name, flags, kwFlags)) continue;
        const kind = name.slice(prefix.length);
        const non = kind.startsWith('Non');
        const type = labels[non ? kind.slice(3) : kind];
        const dot = /^(Dot|DamageOverTime)$/i.test(kind);
        if (!type && !dot && kind !== 'Damage') continue;
        const [en, zh, tw] = type
          ? [`${non ? 'Non-' : ''}${type[0]} Damage`, `${non ? '非' : ''}${type[1]}伤害`, `${non ? '非' : ''}${type[2]}傷害`]
          : dot ? ['Damage over Time', '持续伤害', '持續傷害'] : ['Damage', '伤害', '傷害'];
        const label = 'Cannot Deal ' + en;
        for (const mod of mods) {
          if (allSources.has(mod.source)) continue;
          const probe = new ModDB();
          probe.setEvalContext(skillDb.getEvalContext());
          probe.addMod(mod);
          if (!probe.flag(name, flags, kwFlags)) continue;
          if (kind === 'Damage') allSources.add(mod.source);
          const row: StatBreakdownRow = restrictions.get(label) ?? {
            label, labelZh: '无法造成' + zh, labelZhTw: '無法造成' + tw, category: 'offence', section: 'offence_hit', unit: 'count',
            base: 0, incPct: 0, moreMultiplier: 1, total: 0, sources: [],
          };
          if (!row.sources.some(s => s.source === mod.source && s.nodeId === mod.sourceNodeId)) {
            row.sources.push({ type: 'FLAG', source: mod.source, value: 1, nodeId: mod.sourceNodeId });
            row.base = row.total = row.sources.length;
          }
          restrictions.set(label, row);
        }
      }
    }
    rows.push(...restrictions.values());
  }
  const domType = critResult.dominantDamageType;
  const domStats =
    critResult.dominantPacketStatNames.length > 0
      ? critResult.dominantPacketStatNames
      : ['Damage'];

  // 1. Damage Scaling (Increased & More multipliers for dominant damage packet)
  const dmgScaleEval = skillDb.calcStat(domStats, flags, kwFlags);
  const dmgScaleSources = dedupeSources(
    dmgScaleEval.sources.filter((s) => s.type === 'INC' || s.type === 'MORE'),
  );
  // ModDB rounds each stat bucket before multiplying it with the other buckets.
  const rawDamageMore = dmgScaleSources.reduce(
    (product, source) => source.type === 'MORE' && typeof source.value === 'number'
      ? product * (1 + source.value / 100)
      : product,
    1,
  );
  if (rawDamageMore !== 0 && Math.abs(rawDamageMore - dmgScaleEval.moreMultiplier) > 1e-8) {
    dmgScaleSources.push({
      source: 'Damage Multiplier Rounding',
      type: 'MORE',
      value: round2((dmgScaleEval.moreMultiplier / rawDamageMore - 1) * 100),
    });
  }
  const dmgTotalMult = round2(
    Math.max(0, 1 + dmgScaleEval.incPct / 100) * dmgScaleEval.moreMultiplier,
  );
  const domLabelEn = domType ? `${domType} Damage Scaling` : 'Damage Scaling';
  const domLabelZh = domType
    ? `伤害提高与总增 (${DAMAGE_TYPE_ZH[domType].zh})`
    : '伤害提高与总增';
  const domLabelZhTw = domType
    ? `傷害增加與更多 (${DAMAGE_TYPE_ZH[domType].zhTw})`
    : '傷害增加與更多';
  rows.push({
    label: domLabelEn,
    labelZh: domLabelZh,
    labelZhTw: domLabelZhTw,
    category: 'offence', section: 'offence_hit',
    unit: 'x',
    note: `Total multiplier ×${dmgTotalMult.toFixed(2)} (+${Math.round(dmgScaleEval.incPct)}% inc × ${dmgScaleEval.moreMultiplier.toFixed(2)} more)`,
    noteZh: `综合伤害倍率 ×${dmgTotalMult.toFixed(2)}（提高 ${Math.round(dmgScaleEval.incPct)}% × 总增 ${dmgScaleEval.moreMultiplier.toFixed(2)}）`,
    noteZhTw: `綜合傷害倍率 ×${dmgTotalMult.toFixed(2)}（增加 ${Math.round(dmgScaleEval.incPct)}% × 更多 ${dmgScaleEval.moreMultiplier.toFixed(2)}）`,
    base: 1,
    incPct: round1(dmgScaleEval.incPct),
    moreMultiplier: round2(dmgScaleEval.moreMultiplier),
    total: dmgTotalMult,
    sources: dmgScaleSources,
  });

  // 2. Base & Added Flat Damage (innate weapon/skill base + all flat added sources across types)
  const flatSourceEntries: Array<{
    source: string;
    type: ModType;
    value: number | string;
    sortWeight: number;
  }> = [];
  let totalFlatAvg = 0;
  const effMult =
    addedDamageEffectiveness !== undefined && Number.isFinite(addedDamageEffectiveness) && addedDamageEffectiveness > 0
      ? addedDamageEffectiveness
      : 1;
  const innateSourcePrefix =
    innateBaseDamageSource ?? (isAttack ? 'Weapon Base Damage' : 'Skill Base Damage');
  for (const dt of DAMAGE_TYPES) {
    const r = baseDamageByType[dt];
    const avg = (r.min + r.max) / 2;
    if (avg > 0) totalFlatAvg += avg;

    // Innate Weapon / Skill Base Damage (already scaled by Attack Damage Multiplier / Gem Level)
    const innateRange = preFlatBaseDamageByType?.[dt];
    if (innateRange && (innateRange.min > 0.5 || innateRange.max > 0.5)) {
      const iMin = Math.round(innateRange.min);
      const iMax = Math.round(innateRange.max);
      flatSourceEntries.push({
        source: `${innateSourcePrefix} [${dt}]`,
        type: 'BASE',
        value: `${iMin}–${iMax}`,
        sortWeight: (innateRange.min + innateRange.max) / 2 + 1e6,
      });
    }

    const hands = input.weaponHands ?? [{ db: skillDb, flags }];
    const minSources = hands.flatMap(hand => hand.db.calcStat(`${dt}Min`, hand.flags, kwFlags).sources);
    const maxSources = hands.flatMap(hand => hand.db.calcStat(`${dt}Max`, hand.flags, kwFlags).sources);
    const enemyMinEv = groupEnemyDb.calcStat(`Self${dt}Min`, flags, kwFlags);
    const enemyMaxEv = groupEnemyDb.calcStat(`Self${dt}Max`, flags, kwFlags);
    const bySource = new Map<string, { min: number; max: number; scaled: boolean }>();
    for (const s of minSources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number') continue;
      const cur = bySource.get(s.source) ?? { min: 0, max: 0, scaled: true };
      cur.min += s.value / hands.length;
      bySource.set(s.source, cur);
    }
    for (const s of maxSources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number') continue;
      const cur = bySource.get(s.source) ?? { min: 0, max: 0, scaled: true };
      cur.max += s.value / hands.length;
      bySource.set(s.source, cur);
    }
    for (const s of enemyMinEv.sources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number') continue;
      const key = `${s.source} (Enemy)`;
      const cur = bySource.get(key) ?? { min: 0, max: 0, scaled: false };
      cur.min += s.value;
      bySource.set(key, cur);
    }
    for (const s of enemyMaxEv.sources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number') continue;
      const key = `${s.source} (Enemy)`;
      const cur = bySource.get(key) ?? { min: 0, max: 0, scaled: false };
      cur.max += s.value;
      bySource.set(key, cur);
    }
    const dtFlatScale =
      flatScaleByType?.[dt] !== undefined && Number.isFinite(flatScaleByType[dt]) && flatScaleByType[dt] > 0
        ? flatScaleByType[dt]
        : effMult;
    for (const [src, pair] of bySource.entries()) {
      if (Math.abs(pair.min) < 1e-6 && Math.abs(pair.max) < 1e-6) continue;
      const scale = pair.scaled ? dtFlatScale : 1;
      const scaledMin = Math.round(pair.min * scale);
      const scaledMax = Math.round(pair.max * scale);
      const rawMin = Math.round(pair.min);
      const rawMax = Math.round(pair.max);
      const showScaledSuffix =
        pair.scaled && Math.abs(scale - 1) >= 0.015 && (scaledMin !== rawMin || scaledMax !== rawMax);
      flatSourceEntries.push({
        source: `${src} [${dt}]`,
        type: 'BASE',
        value: showScaledSuffix ? `${rawMin}–${rawMax} (→${scaledMin}–${scaledMax})` : `${rawMin}–${rawMax}`,
        sortWeight: (scaledMin + scaledMax) / 2,
      });
    }
  }
  flatSourceEntries.sort((a, b) => b.sortWeight - a.sortWeight);
  const flatSources = flatSourceEntries.map(({ source, type, value }) => ({ source, type, value }));
  if (totalFlatAvg > 0 || flatSources.length > 0) {
    const effPct = Math.round(effMult * 100);
    const hasEffNote = Math.abs(effPct - 100) >= 2 || Boolean(doubleHitsDualWield);
    rows.push({
      label: 'Base & Added Damage',
      labelZh: '基础与附加点伤',
      labelZhTw: '基礎與附加點傷',
      category: 'offence', section: 'offence_hit',
      unit: '',
      ...(hasEffNote
        ? {
            note: `Added Damage Effectiveness ${effPct}%${doubleHitsDualWield ? ' (×2 Dual-Wield Simultaneous Hit)' : ''} · Post-conversion base average ${Math.round(totalFlatAvg).toLocaleString()}`,
            noteZh: `伤害效用 ${effPct}%${doubleHitsDualWield ? '（双持同时命中 ×2）' : ''} · 转换与额外附加后总基础均伤 ${Math.round(totalFlatAvg).toLocaleString()}`,
            noteZhTw: `傷害效用 ${effPct}%${doubleHitsDualWield ? '（雙持同時命中 ×2）' : ''} · 轉換與額外附加後總基礎均傷 ${Math.round(totalFlatAvg).toLocaleString()}`,
          }
        : {}),
      base: Math.round(totalFlatAvg),
      incPct: 0,
      moreMultiplier: 1,
      total: Math.round(totalFlatAvg),
      sources: flatSources,
    });
  }

  // 2b. Damage Conversion & Gain as Extra Damage (Hatred, Herald of Ash, Gloves conversion, Archmage, etc.)
  const CONV_AND_GAIN_SPECS: ReadonlyArray<{
    stat: string;
    tag: string;
    tagZh: string;
    tagZhTw: string;
    kind: 'convert' | 'gain';
  }> = [
    { stat: 'PhysicalDamageConvertToFire', tag: 'Phys → Fire', tagZh: '物理转火焰', tagZhTw: '物理轉火焰', kind: 'convert' },
    { stat: 'PhysicalDamageConvertToCold', tag: 'Phys → Cold', tagZh: '物理转冰霜', tagZhTw: '物理轉冰冷', kind: 'convert' },
    { stat: 'PhysicalDamageConvertToLightning', tag: 'Phys → Lightning', tagZh: '物理转闪电', tagZhTw: '物理轉閃電', kind: 'convert' },
    { stat: 'PhysicalDamageConvertToChaos', tag: 'Phys → Chaos', tagZh: '物理转混沌', tagZhTw: '物理轉混沌', kind: 'convert' },
    { stat: 'LightningDamageConvertToCold', tag: 'Lightning → Cold', tagZh: '闪电转冰霜', tagZhTw: '閃電轉冰冷', kind: 'convert' },
    { stat: 'LightningDamageConvertToFire', tag: 'Lightning → Fire', tagZh: '闪电转火焰', tagZhTw: '閃電轉火焰', kind: 'convert' },
    { stat: 'LightningDamageConvertToChaos', tag: 'Lightning → Chaos', tagZh: '闪电转混沌', tagZhTw: '閃電轉混沌', kind: 'convert' },
    { stat: 'ColdDamageConvertToFire', tag: 'Cold → Fire', tagZh: '冰霜转火焰', tagZhTw: '冰冷轉火焰', kind: 'convert' },
    { stat: 'ColdDamageConvertToChaos', tag: 'Cold → Chaos', tagZh: '冰霜转混沌', tagZhTw: '冰冷轉混沌', kind: 'convert' },
    { stat: 'FireDamageConvertToChaos', tag: 'Fire → Chaos', tagZh: '火焰转混沌', tagZhTw: '火焰轉混沌', kind: 'convert' },
    { stat: 'PhysicalDamageGainAsFire', tag: 'Phys Extra Fire', tagZh: '物理额外火焰', tagZhTw: '物理額外火焰', kind: 'gain' },
    { stat: 'PhysicalDamageGainAsCold', tag: 'Phys Extra Cold', tagZh: '物理额外冰霜', tagZhTw: '物理額外冰冷', kind: 'gain' },
    { stat: 'PhysicalDamageGainAsLightning', tag: 'Phys Extra Lightning', tagZh: '物理额外闪电', tagZhTw: '物理額外閃電', kind: 'gain' },
    { stat: 'PhysicalDamageGainAsChaos', tag: 'Phys Extra Chaos', tagZh: '物理额外混沌', tagZhTw: '物理額外混沌', kind: 'gain' },
    { stat: 'LightningDamageGainAsCold', tag: 'Lightning Extra Cold', tagZh: '闪电额外冰霜', tagZhTw: '閃電額外冰冷', kind: 'gain' },
    { stat: 'LightningDamageGainAsFire', tag: 'Lightning Extra Fire', tagZh: '闪电额外火焰', tagZhTw: '閃電額外火焰', kind: 'gain' },
    { stat: 'LightningDamageGainAsChaos', tag: 'Lightning Extra Chaos', tagZh: '闪电额外混沌', tagZhTw: '閃電額外混沌', kind: 'gain' },
    { stat: 'ColdDamageGainAsFire', tag: 'Cold Extra Fire', tagZh: '冰霜额外火焰', tagZhTw: '冰冷額外火焰', kind: 'gain' },
    { stat: 'ColdDamageGainAsChaos', tag: 'Cold Extra Chaos', tagZh: '冰霜额外混沌', tagZhTw: '冰冷額外混沌', kind: 'gain' },
    { stat: 'FireDamageGainAsChaos', tag: 'Fire Extra Chaos', tagZh: '火焰额外混沌', tagZhTw: '火焰額外混沌', kind: 'gain' },
    { stat: 'ElementalDamageGainAsChaos', tag: 'Ele Extra Chaos', tagZh: '元素额外混沌', tagZhTw: '元素額外混沌', kind: 'gain' },
    { stat: 'NonChaosDamageGainAsChaos', tag: 'Non-Chaos Extra Chaos', tagZh: '非混沌额外混沌', tagZhTw: '非混沌額外混沌', kind: 'gain' },
    { stat: 'DamageGainAsFire', tag: 'Extra Fire', tagZh: '额外火焰', tagZhTw: '額外火焰', kind: 'gain' },
    { stat: 'DamageGainAsCold', tag: 'Extra Cold', tagZh: '额外冰霜', tagZhTw: '額外冰冷', kind: 'gain' },
    { stat: 'DamageGainAsLightning', tag: 'Extra Lightning', tagZh: '额外闪电', tagZhTw: '額外閃電', kind: 'gain' },
    { stat: 'DamageGainAsChaos', tag: 'Extra Chaos', tagZh: '额外混沌', tagZhTw: '額外混沌', kind: 'gain' },
  ];
  const convGainSources: Array<{ source: string; type: ModType; value: number | string }> = [];
  const perPairSummaryEn: string[] = [];
  const perPairSummaryZh: string[] = [];
  const perPairSummaryZhTw: string[] = [];
  for (const spec of CONV_AND_GAIN_SPECS) {
    const ev = skillDb.calcStat(spec.stat, flags, kwFlags);
    let specTotal = 0;
    for (const s of ev.sources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number' || Math.abs(s.value) < 1e-6) continue;
      specTotal += s.value;
      convGainSources.push({
        source: `${s.source} [${spec.tag}]`,
        type: 'BASE',
        value: `${s.value >= 0 ? '+' : ''}${round1(s.value)}%`,
      });
    }
    if (Math.abs(specTotal) >= 1e-6) {
      const valStr = `${spec.kind === 'gain' && specTotal > 0 ? '+' : ''}${round1(specTotal)}%`;
      perPairSummaryEn.push(`${spec.tag} ${valStr}`);
      perPairSummaryZh.push(`${spec.tagZh} ${valStr}`);
      perPairSummaryZhTw.push(`${spec.tagZhTw} ${valStr}`);
    }
  }
  if (convGainSources.length > 0) {
    // Do NOT sum incomparable conversion / gain-as-extra percentages across different damage types;
    // report exact per-pair totals in `note` and modifier count via `unit: 'count'`.
    rows.push({
      label: 'Conversion & Gain as Extra',
      labelZh: '伤害转换与额外附加',
      labelZhTw: '傷害轉換與額外附加',
      category: 'offence', section: 'offence_hit',
      unit: 'count',
      note: perPairSummaryEn.join(' · '),
      noteZh: perPairSummaryZh.join(' · '),
      noteZhTw: perPairSummaryZhTw.join(' · '),
      base: 0,
      incPct: 0,
      moreMultiplier: 1,
      total: convGainSources.length,
      formulaSteps: [formulaStep('count', 'Active Conversion & Gain Modifiers', '生效的转换与额外附加词缀条数',
        '生效的轉換與額外附加詞綴條數', convGainSources.length, '=')],
      sources: convGainSources,
    });
  }

  // 3. Attack / Cast Speed (explicitly handling zero-speed, replacement trigger rates, Hollow Form channel,
  //    Weapon/Skill Base APS × Skill Attack Speed Multiplier, flat base time, dual-wield per-hand, MineThrowCount,
  //    effective tick-rounded cooldowns, true crossbow reload, and grouped additive Action Speed + clamps)
  const speedMeta = speedBreakdownMeta;
  const buildActionSpeedBucket = (
    actionSourcesInput: Array<{ source: string; value: number }>,
    tcSourcesInput: Array<{ source: string; value: number }>,
    appliedMult: number,
    isTotem: boolean,
  ) => {
    const tag = isTotem ? 'Totem Action Speed' : 'Action Speed';
    const totalLabel = isTotem ? 'Totem Action Speed Total' : 'Action Speed Total';
    const out: Array<{ source: string; type: ModType; value: number | string }> = [];
    let rawActSum = 0;
    for (const s of actionSourcesInput) {
      rawActSum += s.value;
    }
    let rawTcSum = 0;
    for (const s of tcSourcesInput) {
      rawTcSum += s.value;
    }
    const tcClamped = !isTotem && rawTcSum < -75;
    const postTcMult = 1 + (rawActSum + (isTotem ? 0 : Math.max(-75, rawTcSum))) / 100;
    const floorOrCapClamped = Math.abs(appliedMult - postTcMult) >= 0.005;

    // Emit ONE true multiplicative MORE row for the grouped additive Action Speed total,
    // followed by individual additive contributors (`FLAG`) and any active clamp (`OVERRIDE`).
    if (Math.abs(appliedMult - 1) >= 1e-8) {
      out.push({
        source: totalLabel,
        type: 'MORE',
        value: round2((appliedMult - 1) * 100),
      });
    }
    for (const s of actionSourcesInput) {
      out.push({
        source: `${s.source} (${tag})`,
        type: 'FLAG',
        value: `${s.value >= 0 ? '+' : ''}${round1(s.value)}%`,
      });
    }
    for (const s of tcSourcesInput) {
      out.push({
        source: `${s.source} (Action Speed)`,
        type: 'FLAG',
        value: `${s.value >= 0 ? '+' : ''}${round1(s.value)}%`,
      });
    }
    if (tcClamped) {
      out.push({
        source: 'Temporal Chains Cap',
        type: 'OVERRIDE',
        value: '-75%',
      });
    }
    if (floorOrCapClamped) {
      out.push({
        source: appliedMult > postTcMult ? 'Action Speed Floor' : 'Action Speed Cap',
        type: 'OVERRIDE',
        value: `${Math.round(appliedMult * 100)}%`,
      });
    }
    return { sources: out, tcClamped, floorOrCapClamped };
  };

  const collectSkillDbActionSpeed = (isTotem: boolean) => {
    const actEval = isTotem
      ? skillDb.calcStat('TotemActionSpeed', 0, 0)
      : skillDb.calcStat('ActionSpeed', flags, kwFlags);
    const unaffected =
      !isTotem &&
      build.game === 'poe2' &&
      (skillDb.flag('UnaffectedBySlows', flags, kwFlags) ||
        skillDb.flag('ActionSpeedCannotBeReducedBelowBase', flags, kwFlags));
    const actList: Array<{ source: string; value: number }> = [];
    for (const s of actEval.sources) {
      if (s.type !== 'INC' || typeof s.value !== 'number') continue;
      if (unaffected && s.value < 0) continue;
      actList.push({ source: s.source, value: s.value });
    }
    const tcList: Array<{ source: string; value: number }> = [];
    if (!isTotem) {
      const tcEval = skillDb.calcStat('TemporalChainsActionSpeed', flags, kwFlags);
      for (const s of tcEval.sources) {
        if (s.type !== 'INC' || typeof s.value !== 'number') continue;
        if (unaffected && s.value < 0) continue;
        tcList.push({ source: s.source, value: s.value });
      }
    }
    return { actList, tcList };
  };

  const formatCooldownSec = (sec: number): string => {
    const r3 = Math.round(sec * 1000) / 1000;
    const r2 = Math.round(sec * 100) / 100;
    return Math.abs(r3 - r2) >= 0.0005 ? r3.toFixed(3) : r2.toFixed(2);
  };

  const speedLabelEn = isAttack ? 'Attack Speed' : 'Cast Speed';
  const speedLabelZh = isAttack ? '攻击速度' : '施法速度';
  const speedLabelZhTw = isAttack ? '攻擊速度' : '施放速度';

  // A display-only zero (e.g. a sustained storm) also overrides the cast
  // clock, even when the underlying cadence has a positive base speed.
  const hasTriggerRate = speedMeta?.triggerKind && speedMeta.triggerRate !== undefined;
  if (speed <= 0 && speedMeta && (speedMeta.zeroSpeedReason || !hasTriggerRate)) {
    const reason = speedMeta.zeroSpeedReason ?? 'no_use_time';
    let overrideSrc = 'No Attack / Cast Time';
    let noteEn = 'Speed is 0 /s (no attack or cast time)';
    let noteZh = '速度为 0 /s（无攻击或施法时间）';
    let noteZhTw = '速度為 0 /s（無攻擊或施放時間）';
    const zeroSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    if (reason === 'cycle' || reason === 'no_event' || reason === 'no_source' || reason === 'full_mana' || reason === 'condition') {
      const labels = {
        cycle: ['Trigger cycle without a source', '触发循环缺少来源', '觸發循環缺少來源'],
        no_event: ['No qualifying event', '无符合条件的触发事件', '無符合條件的觸發事件'],
        no_source: ['No triggering skill', '无触发来源技能', '無觸發來源技能'],
        full_mana: ['Requires full Mana', '需要满魔力', '需要滿魔力'],
        condition: ['Trigger condition unmet', '未满足触发条件', '未滿足觸發條件'],
      } as const;
      [noteEn, noteZh, noteZhTw] = labels[reason];
      zeroSources.push({ source: noteEn, type: 'OVERRIDE', value: '0.00 /s' });
    } else if (reason === 'instant_buff') {
      overrideSrc = 'Instant Skill';
      noteEn = 'Instant skill: speed is 0 /s (not scaled by attack or cast speed)';
      noteZh = '瞬发技能：速度显示为 0 /s（不受攻击或施法速度影响）';
      noteZhTw = '瞬發技能：速度顯示為 0 /s（不受攻擊或施放速度影響）';
      zeroSources.push({ source: overrideSrc, type: 'OVERRIDE', value: '0.00 /s' });
    } else if (reason === 'no_ammo') {
      overrideSrc = 'Zero Crossbow Bolts';
      noteEn = '0 /s: Crossbow ammo skill has 0 loaded bolts';
      noteZh = '0 /s：当前战弩弹药数为 0，无法射击';
      noteZhTw = '0 /s：目前十字弓彈藥數為 0，無法射擊';
      zeroSources.push({ source: overrideSrc, type: 'OVERRIDE', value: '0.00 /s' });
    } else if (reason === 'zero_speed_modifier') {
      overrideSrc = 'Speed Multiplier Reduced to 0%';
      noteEn = '0 /s: Attack/Cast speed multiplier reduced to 0%';
      noteZh = '0 /s：攻击/施法速度倍率被降低至 0%';
      noteZhTw = '0 /s：攻擊/施放速度倍率被降低至 0%';
      zeroSources.push({ source: overrideSrc, type: 'OVERRIDE', value: '0%' });
      const zeroMoreSources = speedMeta.hollowFormMeta
        ? speedMeta.hollowFormMeta.moreSources
            .filter((s) => s.value <= -100)
            .map((s) => ({ source: s.source, type: 'MORE' as ModType, value: round1(s.value) }))
        : skillDb
            .calcStat(speedMeta.speedStatNames, speedMeta.speedMoreQueryFlags, kwFlags)
            .sources.filter((s) => s.type === 'MORE' && typeof s.value === 'number' && s.value <= -100);
      zeroSources.push(...zeroMoreSources);
    } else if (reason === 'zero_action_speed') {
      overrideSrc = 'Action Speed Frozen';
      noteEn = '0 /s: Action Speed reduced to 0%';
      noteZh = '0 /s：行动速度被降低至 0%';
      noteZhTw = '0 /s：行動速度被降低至 0%';
      zeroSources.push({ source: overrideSrc, type: 'OVERRIDE', value: '0%' });
      const { actList, tcList } = speedMeta.hollowFormMeta
        ? { actList: speedMeta.hollowFormMeta.actionSources, tcList: speedMeta.hollowFormMeta.tcSources }
        : collectSkillDbActionSpeed(speedMeta.isTotemActionSpeed);
      zeroSources.push(...buildActionSpeedBucket(actList, tcList, 0, speedMeta.isTotemActionSpeed).sources);
    } else if (speedMeta.triggerKind === 'poe2_meta' || reason === 'no_trigger_source') {
      const trigEn = speedMeta.triggerLabel ?? 'Meta Trigger';
      const trigZh = speedMeta.triggerLabelZh ?? trigEn;
      const trigZhTw = speedMeta.triggerLabelZhTw ?? trigZh;
      noteEn = reason === 'no_trigger_source' ? `0 /s: No ${trigEn} Triggering Skill Found` : `0 /s: ${reason}`;
      if (/cannot store enough Energy/i.test(reason)) {
        overrideSrc = 'Insufficient Maximum Energy';
        noteZh = `0 /s：「${trigZh}」最大能量上限不足以触发插槽内技能`;
        noteZhTw = `0 /s：「${trigZhTw}」最大能量上限不足以觸發插槽內技能`;
      } else if (/no socketed skills that use Energy/i.test(reason)) {
        overrideSrc = 'No Socketed Energy Payload';
        noteZh = `0 /s：「${trigZh}」插槽内没有消耗能量的待触发技能`;
        noteZhTw = `0 /s：「${trigZhTw}」插槽內沒有消耗能量的待觸發技能`;
      } else if (/gains no Energy/i.test(reason)) {
        overrideSrc = 'Zero Energy Generated';
        noteZh = `0 /s：「${trigZh}」当前未获得任何能量`;
        noteZhTw = `0 /s：「${trigZhTw}」目前未獲得任何能量`;
      } else {
        overrideSrc = 'No Triggering Skill Found';
        noteZh = `0 /s：未找到可为「${trigZh}」提供能量的触发技能`;
        noteZhTw = `0 /s：未找到可為「${trigZhTw}」提供能量的觸發技能`;
      }
      zeroSources.push({ source: overrideSrc, type: 'OVERRIDE', value: '0.00 /s' });
    } else {
      zeroSources.push({ source: overrideSrc, type: 'OVERRIDE', value: '0.00 /s' });
    }
    rows.push({
      label: speedLabelEn,
      labelZh: speedLabelZh,
      labelZhTw: speedLabelZhTw,
      category: 'offence', section: 'offence_speed',
      unit: '/s',
      note: noteEn,
      noteZh: noteZh,
      noteZhTw: noteZhTw,
      base: 0,
      incPct: 0,
      moreMultiplier: reason === 'zero_action_speed' || reason === 'zero_speed_modifier' ? 0 : 1,
      total: 0,
      sources: dedupeSources(zeroSources),
    });
  } else if (hasTriggerRate) {
    const trigLabelEn = speedMeta.triggerLabel ?? 'Triggered Skill';
    const trigValue = speed > 0 && speed < 0.01 ? speed : round2(speed);
    const trigRateStr = speed > 0 && speed < 0.01 ? String(speed) : trigValue.toFixed(2);
    const trigZh = speedMeta.triggerLabelZh ?? trigLabelEn;
    const trigZhTw = speedMeta.triggerLabelZhTw ?? trigZh;
    rows.push({
      label: speedLabelEn,
      labelZh: speedLabelZh,
      labelZhTw: speedLabelZhTw,
      category: 'offence', section: 'offence_speed',
      unit: '/s',
      note: `Replacement Trigger Rate: ${trigRateStr} /s (${trigLabelEn} replaces self-cast cadence)`,
      noteZh: `触发频率替代主动施法：${trigRateStr} /s（由「${trigZh}」决定触发节奏）`,
      noteZhTw: `觸發頻率替代主動施放：${trigRateStr} /s（由「${trigZhTw}」決定觸發節奏）`,
      base: trigValue,
      incPct: 0,
      moreMultiplier: 1,
      total: trigValue,
      sources: [
        {
          source: `Trigger Rate: ${trigLabelEn}`,
          type: 'OVERRIDE',
          value: `${trigRateStr} /s`,
        },
      ],
    });
  } else if (speedMeta?.hollowFormMeta) {
    const hm = speedMeta.hollowFormMeta;
    const actBucket = buildActionSpeedBucket(hm.actionSources, hm.tcSources, hm.actionSpeedMult, false);
    const hfSources: Array<{ source: string; type: ModType; value: number | string }> = [
      { source: 'Hollow Form Channel Base', type: 'BASE', value: `${hm.baseRate.toFixed(2)} /s` },
      ...hm.incSources.map((s) => ({ source: s.source, type: 'INC' as ModType, value: round1(s.value) })),
      ...hm.moreSources.map((s) => ({ source: s.source, type: 'MORE' as ModType, value: round1(s.value) })),
      ...(hm.illusions > 1
        ? [{ source: `Hollow Form Clones (×${hm.illusions})`, type: 'MORE' as ModType, value: round1((hm.illusions - 1) * 100) }]
        : []),
      ...actBucket.sources,
    ];
    const hfMore = round2(hm.speedMore * hm.illusions * hm.actionSpeedMult);
    const actDelta = Math.round((hm.actionSpeedMult - 1) * 100);
    const actSign = actDelta >= 0 ? '+' : '';
    const hfNoteEn = [
      `Hollow Form Channel ${hm.baseRate.toFixed(2)} /s${hm.illusions > 1 ? ` × ${hm.illusions} Clones` : ''} (channel supports only)`,
      ...(Math.abs(hm.actionSpeedMult - 1) >= 0.005
        ? [`Action Speed ×${hm.actionSpeedMult.toFixed(2)} (${actSign}${actDelta}%, excluded from in-game sheet)`]
        : []),
    ];
    const hfNoteZh = [
      `虚空魅影引导基准 ${hm.baseRate.toFixed(2)} /s${hm.illusions > 1 ? ` × ${hm.illusions} 分身` : ''}（仅计入引导技能辅助）`,
      ...(Math.abs(hm.actionSpeedMult - 1) >= 0.005
        ? [`行动速度 ×${hm.actionSpeedMult.toFixed(2)}（${actSign}${actDelta}%，游戏内站街面板不计入）`]
        : []),
    ];
    const hfNoteZhTw = [
      `空無型態引導基準 ${hm.baseRate.toFixed(2)} /s${hm.illusions > 1 ? ` × ${hm.illusions} 分身` : ''}（僅計入引導技能輔助）`,
      ...(Math.abs(hm.actionSpeedMult - 1) >= 0.005
        ? [`行動速度 ×${hm.actionSpeedMult.toFixed(2)}（${actSign}${actDelta}%，遊戲內面板不計入）`]
        : []),
    ];
    rows.push({
      label: speedLabelEn,
      labelZh: speedLabelZh,
      labelZhTw: speedLabelZhTw,
      category: 'offence', section: 'offence_speed',
      unit: '/s',
      note: hfNoteEn.join(' · '),
      noteZh: hfNoteZh.join(' · '),
      noteZhTw: hfNoteZhTw.join(' · '),
      base: round2(hm.baseRate),
      incPct: round1(hm.speedInc),
      moreMultiplier: hfMore,
      total: round2(speed),
      sources: dedupeSources(hfSources),
    });
  } else {
    const speedStatNames = speedMeta?.speedStatNames ?? ['Speed'];
    const speedIncFlags = speedMeta?.speedQueryFlags ?? flags;
    const speedMoreFlags = speedMeta?.speedMoreQueryFlags ?? flags;
    const speedIncEval = skillDb.calcStat(speedStatNames, speedIncFlags, kwFlags);
    const speedMoreEval =
      speedMoreFlags === speedIncFlags
        ? speedIncEval
        : skillDb.calcStat(speedStatNames, speedMoreFlags, kwFlags);

    const effectiveBaseAps = speedMeta ? speedMeta.effectiveBaseSpeed : baseSpeed;
    const baseSpeedLabelMap: Record<
      SpeedBreakdownMeta['baseSpeedKind'],
      { source: string; en: string; zh: string; zhTw: string }
    > = {
      weapon: { source: 'Weapon Base APS', en: 'Weapon Base APS', zh: '武器基础攻速', zhTw: '武器基礎攻速' },
      dual_wield: { source: 'Dual Wield Base APS', en: 'Dual Wield Base APS', zh: '双持武器基础攻速', zhTw: '雙持武器基礎攻速' },
      fixed_attack: { source: 'Fixed Skill Base APS', en: 'Fixed Skill Base APS', zh: '技能固定基础攻速', zhTw: '技能固定基礎攻速' },
      unarmed: { source: 'Unarmed Base APS', en: 'Unarmed Base APS', zh: '空手基础攻速', zhTw: '空手基礎攻速' },
      non_weapon_attack: { source: 'Skill Base Attack Rate', en: 'Skill Base Attack Rate', zh: '技能基础攻速', zhTw: '技能基礎攻速' },
      cast_override: { source: 'Skill Base Cast Rate', en: 'Skill Base Cast Rate', zh: '技能基础施法速度', zhTw: '技能基礎施放速度' },
      trap: { source: 'Trap Base Throw Rate', en: 'Trap Base Throw Rate', zh: '陷阱基础投掷速度', zhTw: '陷阱基礎投擲速度' },
      mine: { source: 'Mine Base Throw Rate', en: 'Mine Base Throw Rate', zh: '地雷基础投掷速度', zhTw: '地雷基礎投擲速度' },
      spell: { source: 'Skill Base Cast Rate', en: 'Skill Base Cast Rate', zh: '技能基础施法速度', zhTw: '技能基礎施放速度' },
    };
    const baseKindInfo = speedMeta ? baseSpeedLabelMap[speedMeta.baseSpeedKind] : undefined;
    const hasSkillAsmFactor = Boolean(
      speedMeta &&
        isAttack &&
        speedMeta.rawBaseSpeed > 0 &&
        Math.abs(speedMeta.skillAttackSpeedMultiplier - 1) >= 0.005,
    );
    const hasCastOverrideLocalSpd = Boolean(
      speedMeta &&
        speedMeta.baseSpeedKind === 'cast_override' &&
        speedMeta.rawBaseSpeed > 0 &&
        typeof speedMeta.castOverrideLocalWeaponSpeedInc === 'number' &&
        Math.abs(speedMeta.castOverrideLocalWeaponSpeedInc) >= 0.05,
    );
    const hasFlatBaseTime = Boolean(speedMeta && Math.abs(speedMeta.flatBaseSpeedTime) >= 0.001);
    const hasAdditionalAttackTime = (speedMeta?.additionalAttackTimeSec ?? 0) > 0;
    const flatBaseSpeedSources = hasFlatBaseTime
      ? skillDb
          .calcStat('Speed', flags, kwFlags)
          .sources.filter(
            (s): s is { source: string; type: 'BASE'; value: number } =>
              s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) >= 1e-6,
          )
      : [];

    const speedBaseSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    if (effectiveBaseAps > 0) {
      if (hasSkillAsmFactor && speedMeta && baseKindInfo) {
        const asmPct = Math.round(speedMeta.skillAttackSpeedMultiplier * 100);
        const postAsmAps = speedMeta.rawBaseSpeed * speedMeta.skillAttackSpeedMultiplier;
        speedBaseSources.push({
          source: baseKindInfo.source,
          type: 'BASE',
          value: `${round2(speedMeta.rawBaseSpeed).toFixed(2)} /s`,
        });
        speedBaseSources.push({
          source: `Skill Base Attack Speed: ${speedMeta.activeSkillName}`,
          type: 'BASE',
          value: `×${asmPct}% (→${round2(hasFlatBaseTime || hasAdditionalAttackTime ? postAsmAps : effectiveBaseAps).toFixed(2)} /s)`,
        });
      } else if (hasCastOverrideLocalSpd && speedMeta && baseKindInfo) {
        const locInc = speedMeta.castOverrideLocalWeaponSpeedInc!;
        speedBaseSources.push({
          source: baseKindInfo.source,
          type: 'BASE',
          value: `${round2(speedMeta.rawBaseSpeed).toFixed(2)} /s`,
        });
        speedBaseSources.push({
          source: 'Weapon Local Attack Speed',
          type: 'BASE',
          value: `${locInc >= 0 ? '+' : ''}${round1(locInc)}% (→${round2(effectiveBaseAps).toFixed(2)} /s)`,
        });
      } else if ((hasFlatBaseTime || hasAdditionalAttackTime) && speedMeta && baseKindInfo && speedMeta.rawBaseSpeed > 0) {
        speedBaseSources.push({
          source: baseKindInfo.source,
          type: 'BASE',
          value: `${round2(speedMeta.rawBaseSpeed).toFixed(2)} /s`,
        });
      } else {
        speedBaseSources.push({
          source: baseKindInfo?.source ?? (isAttack ? 'Weapon / Skill Base APS' : 'Skill Base Cast Rate'),
          type: 'BASE',
          value: round2(effectiveBaseAps),
        });
      }
      if (hasAdditionalAttackTime && speedMeta) {
        speedBaseSources.push({
          source: 'Added Base Time',
          type: 'BASE',
          value: `+${round2(speedMeta.additionalAttackTimeSec!)}s`,
        });
      }
      for (const fs of flatBaseSpeedSources) {
        speedBaseSources.push({
          source: `${fs.source} (Base Time)`,
          type: 'BASE',
          value: `${fs.value >= 0 ? '+' : ''}${round2(fs.value)}s`,
        });
      }
    }

    const skillTimeMoreSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    if (speedMeta && Math.abs(speedMeta.skillTimeDiv - 1) >= 0.005) {
      const timeEval = skillDb.calcStat('SkillAttackTime', speedIncFlags, kwFlags);
      for (const s of timeEval.sources) {
        if (s.type !== 'MORE' || typeof s.value !== 'number') continue;
        const denom = 1 + s.value / 100;
        if (denom <= 0.05) continue;
        skillTimeMoreSources.push({
          source: `${s.source} (Skill Attack Time)`,
          type: 'MORE',
          value: round2((1 / denom - 1) * 100),
        });
      }
    }

    const specialHitRateSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    if (speedMeta && Math.abs(speedMeta.hitRateIncPct) >= 0.05) {
      specialHitRateSources.push({
        source: `Skill: ${speedMeta.activeSkillName}`,
        type: 'INC',
        value: round1(speedMeta.hitRateIncPct),
      });
    }
    if (speedMeta && Math.abs(speedMeta.hitRateMoreMult - 1) >= 0.005) {
      specialHitRateSources.push({
        source: `Skill: ${speedMeta.activeSkillName}`,
        type: 'MORE',
        value: round2((speedMeta.hitRateMoreMult - 1) * 100),
      });
    }

    const dwPerHandSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    if (speedMeta?.dualWieldPerHand) {
      for (const s of speedMeta.dualWieldPerHand.mhOnlySources) {
        dwPerHandSources.push({
          source: `${s.source} (Main Hand)`,
          type: 'FLAG',
          value: `${s.value >= 0 ? '+' : ''}${round1(s.value)}%`,
        });
      }
      for (const s of speedMeta.dualWieldPerHand.ohOnlySources) {
        dwPerHandSources.push({
          source: `${s.source} (Off Hand)`,
          type: 'FLAG',
          value: `${s.value >= 0 ? '+' : ''}${round1(s.value)}%`,
        });
      }
    }

    const mineThrowMoreSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    const mineThrowMult = speedMeta?.mineThrowRateMult ?? 1;
    if (speedMeta?.mineThrowCount && speedMeta.mineThrowCount > 1 && Math.abs(mineThrowMult - 1) >= 0.005) {
      mineThrowMoreSources.push({
        source: `Mine Throw Count (${speedMeta.mineThrowCount} Mines)`,
        type: 'MORE',
        value: round2((mineThrowMult - 1) * 100),
      });
    }

    const isTotemActionSpeed = speedMeta?.isTotemActionSpeed ?? false;
    const { actList, tcList } = collectSkillDbActionSpeed(isTotemActionSpeed);
    const rawActSum = actList.reduce((acc, s) => acc + s.value, 0);
    const rawTcSum = tcList.reduce((acc, s) => acc + s.value, 0);
    const appliedActionSpeedMult =
      speedMeta?.actionSpeedMult ??
      Math.max(0, 1 + (rawActSum + (isTotemActionSpeed ? 0 : Math.max(-75, rawTcSum))) / 100);
    const actionBucket = buildActionSpeedBucket(actList, tcList, appliedActionSpeedMult, isTotemActionSpeed);

    const reportedSpeedInc = speedMeta ? speedMeta.speedInc : speedIncEval.incPct;
    const reportedSpeedMore = speedMeta ? speedMeta.speedMore : speedMoreEval.moreMultiplier;
    const incMult = Math.max(0.05, 1 + reportedSpeedInc / 100);
    const unroundedMult = incMult * reportedSpeedMore;
    const combinedMult =
      build.game === 'poe2' && speedMeta && !speedMeta.skipPoe2SpeedRounding ? round2(unroundedMult) : unroundedMult;
    let useRate = effectiveBaseAps * combinedMult;
    const timingSources: Array<{ source: string; type: ModType; value: number }> = [];
    if (speedMeta?.dualWieldPerHand && useRate > 0) {
      const hand = speedMeta.dualWieldPerHand;
      const attackTime = (aps: number, inc: number) =>
        (1 / Math.max(0.05, aps * speedMeta.skillAttackSpeedMultiplier) + (speedMeta.additionalAttackTimeSec ?? 0) + speedMeta.flatBaseSpeedTime) /
        (Math.max(0.05, 1 + inc / 100) * reportedSpeedMore);
      const alternatingRate = 2 / (attackTime(hand.mhAps, hand.mhInc) + attackTime(hand.ohAps, hand.ohInc));
      timingSources.push({ source: 'Alternating Weapon Speed', type: 'MORE', value: round2((alternatingRate / useRate - 1) * 100) });
      useRate = alternatingRate;
    }
    const extraTime = speedMeta?.extraTotalTimeSec ?? 0;
    const useTimeFactor = 1 / (1 + useRate * extraTime);
    if (extraTime > 0) {
      timingSources.push({ source: 'Added Base Time', type: 'MORE', value: round2((useTimeFactor - 1) * 100) });
    }
    const roundingFactor = unroundedMult > 0 ? combinedMult / unroundedMult : 1;
    if (Math.abs(roundingFactor - 1) >= 1e-8) {
      timingSources.push({ source: 'Speed Multiplier Rounding', type: 'MORE', value: round2((roundingFactor - 1) * 100) });
    }
    const handFactor = effectiveBaseAps * combinedMult > 0 ? useRate / (effectiveBaseAps * combinedMult) : 1;
    const rateBeforeCooldown = useRate * useTimeFactor * mineThrowMult * appliedActionSpeedMult;
    const extraStageSources: Array<{ source: string; type: ModType; value: number | string }> = [];
    if (speedMeta?.isCooldownCapped && speedMeta.cooldownCapRate !== undefined) {
      extraStageSources.push({
        source: 'Cooldown Cap',
        type: 'OVERRIDE',
        value: `${round2(speedMeta.cooldownCapRate).toFixed(2)} /s`,
      });
    }
    let reloadFactor = 1;
    if (speedMeta?.isCrossbowReloadAdjusted && speedMeta.crossbowReloadSec !== undefined) {
      const bolts = speedMeta.crossbowEffBolts ?? 1;
      const preReloadRate = Math.min(rateBeforeCooldown, speedMeta.cooldownCapRate ?? Infinity);
      const firingTime = bolts / preReloadRate;
      reloadFactor = firingTime / Math.max(0.01, firingTime + speedMeta.crossbowReloadSec);
      const boltsStr = round1(bolts);
      extraStageSources.push({
        source: 'Crossbow Reload Cycle',
        type: speedMeta.isCooldownCapped ? 'FLAG' : 'MORE',
        value: speedMeta.isCooldownCapped
          ? `+${round2(speedMeta.crossbowReloadSec)}s / ${boltsStr}`
          : round2((reloadFactor - 1) * 100),
      });
    }

    const speedSources = dedupeSources([
      ...speedBaseSources,
      ...speedIncEval.sources.filter((s) => s.type === 'INC'),
      ...dwPerHandSources,
      ...speedMoreEval.sources.filter((s) => s.type === 'MORE'),
      ...specialHitRateSources,
      ...skillTimeMoreSources,
      ...mineThrowMoreSources,
      ...actionBucket.sources,
      ...timingSources,
      ...extraStageSources,
    ]);
    const effSpeedMore = round2(
      reportedSpeedMore * roundingFactor * handFactor * useTimeFactor * mineThrowMult * appliedActionSpeedMult *
      (speedMeta?.isCooldownCapped ? 1 : reloadFactor),
    );

    const speedNoteEn: string[] = [];
    const speedNoteZh: string[] = [];
    const speedNoteZhTw: string[] = [];
    if (hasAdditionalAttackTime && speedMeta && baseKindInfo) {
      const rawTime = round2(speedMeta.rawAdditionalAttackTimeSec!);
      const asm = round2(speedMeta.skillAttackSpeedMultiplier);
      const rawAps = round2(speedMeta.rawBaseSpeed);
      const flat = hasFlatBaseTime ? ` + ${round2(speedMeta.flatBaseSpeedTime)}` : '';
      const formula = `1 / ((1 / ${rawAps} + ${rawTime}) / ${asm}${flat}) = ${round2(effectiveBaseAps)} /s`;
      speedNoteEn.push(`Additional Base Attack Time +${rawTime}s; ${formula}; increased/more Attack Speed scales the entire base time`);
      speedNoteZh.push(`额外基础攻击时间 +${rawTime}s；${formula}；攻击速度提高与总增作用于整个基础时间`);
      speedNoteZhTw.push(`額外基礎攻擊時間 +${rawTime}s；${formula}；攻擊速度增加與更多作用於整個基礎時間`);
    } else if (hasSkillAsmFactor && speedMeta && baseKindInfo) {
      const asmPct = Math.round(speedMeta.skillAttackSpeedMultiplier * 100);
      const rawStr = round2(speedMeta.rawBaseSpeed).toFixed(2);
      const effStr = round2(effectiveBaseAps).toFixed(2);
      const flatSuffixEn = hasFlatBaseTime
        ? ` (${speedMeta.flatBaseSpeedTime > 0 ? '+' : ''}${round2(speedMeta.flatBaseSpeedTime)}s base time)`
        : '';
      const flatSuffixZh = hasFlatBaseTime
        ? `（${speedMeta.flatBaseSpeedTime > 0 ? '+' : ''}${round2(speedMeta.flatBaseSpeedTime)}s 基础时间）`
        : '';
      const flatSuffixZhTw = hasFlatBaseTime
        ? `（${speedMeta.flatBaseSpeedTime > 0 ? '+' : ''}${round2(speedMeta.flatBaseSpeedTime)}s 基礎時間）`
        : '';
      speedNoteEn.push(`${baseKindInfo.en} ${rawStr} × Skill Attack Speed ${asmPct}%${flatSuffixEn} = ${effStr} /s`);
      speedNoteZh.push(`${baseKindInfo.zh} ${rawStr} × 技能攻击速度效用 ${asmPct}%${flatSuffixZh} = ${effStr} /s`);
      speedNoteZhTw.push(`${baseKindInfo.zhTw} ${rawStr} × 技能攻擊速度效用 ${asmPct}%${flatSuffixZhTw} = ${effStr} /s`);
    } else if (hasCastOverrideLocalSpd && speedMeta && baseKindInfo) {
      const locInc = speedMeta.castOverrideLocalWeaponSpeedInc!;
      const locSign = locInc >= 0 ? '+' : '';
      const rawStr = round2(speedMeta.rawBaseSpeed).toFixed(2);
      const effStr = round2(effectiveBaseAps).toFixed(2);
      speedNoteEn.push(`${baseKindInfo.en} ${rawStr} × Local Weapon Speed (${locSign}${round1(locInc)}%) = ${effStr} /s`);
      speedNoteZh.push(`${baseKindInfo.zh} ${rawStr} × 武器本地攻速（${locSign}${round1(locInc)}%）= ${effStr} /s`);
      speedNoteZhTw.push(`${baseKindInfo.zhTw} ${rawStr} × 武器本地攻速（${locSign}${round1(locInc)}%）= ${effStr} /s`);
    } else if (hasFlatBaseTime && speedMeta && baseKindInfo && speedMeta.rawBaseSpeed > 0) {
      const rawStr = round2(speedMeta.rawBaseSpeed).toFixed(2);
      const effStr = round2(effectiveBaseAps).toFixed(2);
      const flatSign = speedMeta.flatBaseSpeedTime > 0 ? '+' : '';
      const flatStr = round2(speedMeta.flatBaseSpeedTime);
      speedNoteEn.push(`${baseKindInfo.en} ${rawStr} (${flatSign}${flatStr}s base time) = ${effStr} /s`);
      speedNoteZh.push(`${baseKindInfo.zh} ${rawStr}（${flatSign}${flatStr}s 基础时间）= ${effStr} /s`);
      speedNoteZhTw.push(`${baseKindInfo.zhTw} ${rawStr}（${flatSign}${flatStr}s 基礎時間）= ${effStr} /s`);
    }
    if (speedMeta?.dualWieldPerHand) {
      const dw = speedMeta.dualWieldPerHand;
      const mhSign = dw.mhInc >= 0 ? '+' : '';
      const ohSign = dw.ohInc >= 0 ? '+' : '';
      speedNoteEn.push(
        `Dual-Wield Per-Hand Avg (MH ${round2(dw.mhAps).toFixed(2)} @ ${mhSign}${round1(dw.mhInc)}% / OH ${round2(dw.ohAps).toFixed(2)} @ ${ohSign}${round1(dw.ohInc)}%)`,
      );
      speedNoteZh.push(
        `双持分手法速平均（主手 ${round2(dw.mhAps).toFixed(2)} @ ${mhSign}${round1(dw.mhInc)}% / 副手 ${round2(dw.ohAps).toFixed(2)} @ ${ohSign}${round1(dw.ohInc)}%）`,
      );
      speedNoteZhTw.push(
        `雙持分手法速平均（主手 ${round2(dw.mhAps).toFixed(2)} @ ${mhSign}${round1(dw.mhInc)}% / 副手 ${round2(dw.ohAps).toFixed(2)} @ ${ohSign}${round1(dw.ohInc)}%）`,
      );
    }
    if (speedMeta?.mineThrowCount && speedMeta.mineThrowCount > 1) {
      speedNoteEn.push(`Mine Throw Count ×${speedMeta.mineThrowCount} (×${mineThrowMult.toFixed(2)} mines/s)`);
      speedNoteZh.push(`单次投掷 ${speedMeta.mineThrowCount} 颗地雷（综合频率 ×${mineThrowMult.toFixed(2)}）`);
      speedNoteZhTw.push(`單次投擲 ${speedMeta.mineThrowCount} 顆地雷（綜合頻率 ×${mineThrowMult.toFixed(2)}）`);
    }
    if (Math.abs(appliedActionSpeedMult - 1) >= 0.005 || actionBucket.tcClamped || actionBucket.floorOrCapClamped) {
      const actDelta = Math.round((appliedActionSpeedMult - 1) * 100);
      const actSign = actDelta >= 0 ? '+' : '';
      const sheetHintEn = !isTotemActionSpeed ? ', excluded from in-game sheet' : '';
      const sheetHintZh = !isTotemActionSpeed ? '，游戏内站街面板不计入' : '';
      const sheetHintZhTw = !isTotemActionSpeed ? '，遊戲內面板不計入' : '';
      speedNoteEn.push(
        `${isTotemActionSpeed ? 'Totem Action Speed' : 'Action Speed'} ×${appliedActionSpeedMult.toFixed(2)} (${actSign}${actDelta}%${sheetHintEn})`,
      );
      speedNoteZh.push(
        `${isTotemActionSpeed ? '图腾行动速度' : '行动速度'} ×${appliedActionSpeedMult.toFixed(2)}（${actSign}${actDelta}%${sheetHintZh}）`,
      );
      speedNoteZhTw.push(
        `${isTotemActionSpeed ? '圖騰行動速度' : '行動速度'} ×${appliedActionSpeedMult.toFixed(2)}（${actSign}${actDelta}%${sheetHintZhTw}）`,
      );
    }
    if (speedMeta && speedMeta.extraTotalTimeSec >= 0.005) {
      const extraStr = round2(speedMeta.extraTotalTimeSec);
      speedNoteEn.push(`+${extraStr}s Total ${isAttack ? 'Attack' : 'Cast'} Time (after speed scaling)`);
      speedNoteZh.push(`+${extraStr}s 总${isAttack ? '攻击' : '施法'}时间（速度缩放后附加）`);
      speedNoteZhTw.push(`+${extraStr}s 總${isAttack ? '攻擊' : '施放'}時間（速度縮放後附加）`);
    }
    if (speedMeta?.isCooldownCapped && speedMeta.effectiveCooldownSec !== undefined && speedMeta.cooldownCapRate !== undefined) {
      const cdStr = formatCooldownSec(speedMeta.effectiveCooldownSec);
      const capStr = round2(speedMeta.cooldownCapRate).toFixed(2);
      const reps = speedMeta.cooldownRepeats ?? 1;
      speedNoteEn.push(`Cooldown Capped: ${reps} / ${cdStr}s = ${capStr} /s`);
      speedNoteZh.push(`受冷却上限限制：${reps > 1 ? `${reps} 次 / ` : ''}${cdStr}s 有效冷却 = ${capStr} /s`);
      speedNoteZhTw.push(`受冷卻上限限制：${reps > 1 ? `${reps} 次 / ` : ''}${cdStr}s 有效冷卻 = ${capStr} /s`);
    }
    if (speedMeta?.isCrossbowReloadAdjusted && speedMeta.crossbowReloadSec !== undefined) {
      const rStr = round2(speedMeta.crossbowReloadSec);
      const bStr = round1(speedMeta.crossbowEffBolts ?? 1);
      speedNoteEn.push(`Includes Crossbow Reload (+${rStr}s / ${bStr} bolts)`);
      speedNoteZh.push(`含战弩装填周期（+${rStr}s / ${bStr} 发）`);
      speedNoteZhTw.push(`含戰弩裝填週期（+${rStr}s / ${bStr} 發）`);
    }

    rows.push({
      label: speedLabelEn,
      labelZh: speedLabelZh,
      labelZhTw: speedLabelZhTw,
      category: 'offence', section: 'offence_speed',
      unit: '/s',
      ...(speedNoteEn.length > 0
        ? {
            note: speedNoteEn.join(' · '),
            noteZh: speedNoteZh.join(' · '),
            noteZhTw: speedNoteZhTw.join(' · '),
          }
        : {}),
      base: round2(effectiveBaseAps),
      incPct: round1(reportedSpeedInc),
      moreMultiplier: effSpeedMore,
      total: round2(speed),
      sources: speedSources,
    });
  }

  // 4. Critical Strike Chance (explicitly distinguishing Sheet / Pre-Effective vs Effective Crit!)
  const critEval = skillDb.calcStat(['BaseCritChance', 'CritChance'], flags, kwFlags);
  const enemyCritEval = groupEnemyDb.calcStat(['SelfCritChance', 'CritChance'], flags, kwFlags);
  const critSources: Array<{ source: string; type: ModType; value: number | string }> = [];
  const baseSkillOrWeaponCrit = isAttack ? critResult.weaponBaseCrit : critResult.skillBaseCrit;
  if (baseSkillOrWeaponCrit > 0 && critResult.baseCritChance > 0) {
    critSources.push({
      source: isAttack ? 'Weapon Base Crit Chance' : 'Skill Base Crit Chance',
      type: 'BASE',
      value: round2(baseSkillOrWeaponCrit),
    });
  }
  for (const s of critEval.sources) {
    critSources.push(s);
  }
  for (const s of enemyCritEval.sources) {
    critSources.push({ ...s, source: `${s.source} (Enemy)` });
  }
  const hasHitCritGap =
    isAttack &&
    hitChance < 100 &&
    Math.abs(critResult.preEffectiveCritChance - critResult.critChance) >= 0.05;
  const isLinearHitCrit =
    hasHitCritGap &&
    Math.abs(critResult.preEffectiveCritChance * (hitChance / 100) - critResult.critChance) < 0.25;
  const enemyCritChance = build.game === 'poe2' ? enemyCritEval.base : 0;
  const enemyCritNote = enemyCritChance
    ? ` + ${round2(enemyCritChance)}% enemy Critical Hit Chance after increased/more scaling (before cap)` : '';
  const enemyCritNoteZh = enemyCritChance
    ? ` + ${round2(enemyCritChance)}% 敌人承受暴击几率（在提高/总增缩放后、上限前相加）` : '';
  const enemyCritNoteZhTw = enemyCritChance
    ? ` + ${round2(enemyCritChance)}% 敵人承受暴擊機率（在增加/更多縮放後、上限前相加）` : '';
  if (hasHitCritGap && isLinearHitCrit) {
    critSources.push({
      source: `Hit Confirmation (${hitChance}% Hit Chance)`,
      type: 'MORE',
      value: round1(hitChance - 100),
    });
  }
  rows.push({
    label: 'Critical Strike Chance',
    formulaSteps: [
      formulaStep('base', 'Base Crit', '基础暴击几率', '基礎暴擊機率', critResult.baseCritChance + '%'),
      formulaStep('inc', 'Increased / Reduced', '提高与降低', '增加與減少', Math.max(0, 1 + critResult.critIncPct / 100), '×'),
      formulaStep('more', 'More / Less', '总增与总降', '更多與更少', critResult.critMoreMult, '×'),
      ...(enemyCritChance ? [formulaStep('enemy', 'Enemy Crit Chance Modifier', '敌人被暴击几率修正', '敵人被暴擊機率修正',
        round2(enemyCritChance) + '%', '+')] : []),
      formulaStep('sheet', 'Sheet Crit Chance', '面板暴击几率', '面板暴擊機率', round2(critResult.preEffectiveCritChance) + '%', '→'),
      ...(hasHitCritGap ? [formulaStep('confirm', 'Hit Chance', '命中率', '命中率', hitChance + '%', isLinearHitCrit ? '×' : '→')] : []),
      formulaStep('effective', 'Effective Crit Chance', '实际暴击几率', '實際暴擊機率', round2(critResult.critChance) + '%', '='),
    ],
    labelZh: '暴击几率',
    labelZhTw: '暴擊機率',
    category: 'offence', section: 'offence_crit',
    unit: '%',
    ...(enemyCritChance ? { note: enemyCritNote.trim(), noteZh: enemyCritNoteZh.trim(), noteZhTw: enemyCritNoteZhTw.trim() } : {}),
    ...(hasHitCritGap
      ? isLinearHitCrit
        ? {
            note: `Sheet Crit ${critResult.preEffectiveCritChance.toFixed(1)}% × Hit Chance ${hitChance}% = Effective ${critResult.critChance.toFixed(1)}%${enemyCritNote}`,
            noteZh: `面板暴击 ${critResult.preEffectiveCritChance.toFixed(1)}% × 命中率 ${hitChance}% = 有效暴击 ${critResult.critChance.toFixed(1)}%${enemyCritNoteZh}`,
            noteZhTw: `面板暴擊 ${critResult.preEffectiveCritChance.toFixed(1)}% × 命中率 ${hitChance}% = 有效暴擊 ${critResult.critChance.toFixed(1)}%${enemyCritNoteZhTw}`,
          }
        : {
            note: `100%-Hit Crit ${critResult.preEffectiveCritChance.toFixed(1)}% → Effective ${critResult.critChance.toFixed(1)}% (Hit Chance ${hitChance}%, with Lucky/Bifurcated reroll)${enemyCritNote}`,
            noteZh: `满命中暴击 ${critResult.preEffectiveCritChance.toFixed(1)}% → 有效暴击 ${critResult.critChance.toFixed(1)}%（命中率 ${hitChance}%，含幸运/分岔重掷）${enemyCritNoteZh}`,
            noteZhTw: `滿命中暴擊 ${critResult.preEffectiveCritChance.toFixed(1)}% → 有效暴擊 ${critResult.critChance.toFixed(1)}%（命中率 ${hitChance}%，含幸運/分岔重擲）${enemyCritNoteZhTw}`,
          }
      : {}),
    base: round2(critResult.baseCritChance),
    incPct: round1(critResult.critIncPct),
    moreMultiplier: round2(critResult.critMoreMult * (isLinearHitCrit ? hitChance / 100 : 1)),
    total: round2(critResult.critChance),
    sources: dedupeSources(critSources),
  });

  // 5. Critical Strike Multiplier
  const critMultiNames =
    build.game === 'poe2'
      ? ['CritMultiplier', 'CritDamageBonusFlat', 'CritDamageBonusInc']
      : ['CritMultiplier'];
  const critMultiEval = skillDb.calcStat(critMultiNames, flags, kwFlags);
  const enemyCritMultiEval = groupEnemyDb.calcStat(['SelfCritMultiplier', 'CritMultiplier'], flags, kwFlags);
  const critMultiSources = dedupeSources([
    ...critMultiEval.sources,
    ...enemyCritMultiEval.sources.map((s) => ({ ...s, source: `${s.source} (Enemy)` })),
  ]);
  const critMultiSteps: StatBreakdownFormulaStep[] = [];
  const totalMulti = round1(critResult.critMultiplier);
  const baseMulti = getRuleset(build.game).baseCritMultiplier;
  if (totalMulti === 0 || critResult.noCritExtra) {
    critMultiSteps.push(formulaStep('disabled', totalMulti === 0 ? 'Never Crit' : 'No Extra Crit Damage',
      totalMulti === 0 ? '无法暴击' : '暴击无额外伤害', totalMulti === 0 ? '無法暴擊' : '暴擊無額外傷害', totalMulti + '%'));
  } else if (build.game === 'poe2') {
    // Only the bonus scales. BASE CritMultiplier above the ruleset default is increased bonus.
    const bonus = 100 + skillDb.sum('BASE', 'CritDamageBonusFlat', flags, kwFlags);
    const inc = Math.max(0, skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) - baseMulti)
      + skillDb.sum('INC', ['CritDamageBonusInc', 'CritMultiplier'], flags, kwFlags);
    const incMult = Math.max(0, 1 + inc / 100);
    let more = skillDb.more('CritDamageBonusInc', flags, kwFlags) * skillDb.more('CritMultiplier', flags, kwFlags);
    for (const state of ['LowLife', 'FullLife']) {
      if (!skillDb.getEvalContext().conditions[state]) continue;
      const conditional = skillDb.calcStat('CritDamageBonus' + state + 'More', flags, kwFlags);
      more *= 1 + conditional.base / 100;
      for (const s of conditional.sources) critMultiSources.push({ ...s, type: 'FLAG', value: s.value + '%' });
    }
    critMultiSteps.push(formulaStep('base', 'Inherent Base', '固有基础倍率', '固有基礎倍率', '100%'));
    // Rerolls, overrides and enemy modifiers can change the final bonus after scaling.
    const scaled = Math.round(bonus * incMult * more);
    const expression = `${round2(bonus)}% × ${Number(incMult.toFixed(4))} × ${Number(more.toFixed(4))}`;
    critMultiSteps.push(scaled === totalMulti - 100
      ? formulaStep('bonus', 'Scaled Crit Bonus', '缩放后暴击伤害加成', '縮放後暴擊傷害加成', expression, '+')
      : formulaStep('bonus', 'Effective Crit Bonus', '实际暴击伤害加成', '實際暴擊傷害加成', (totalMulti - 100) + '%', '+'));
  } else {
    const added = round1(totalMulti - baseMulti);
    critMultiSteps.push(
      formulaStep('base', 'Base Crit Multiplier', '基础暴击伤害倍率', '基礎暴擊傷害倍率', baseMulti + '%'),
      formulaStep('bonus', 'Scaled / Added Multiplier', '暴击伤害倍率修正', '暴擊傷害倍率修正', Math.abs(added) + '%', added < 0 ? '−' : '+'),
    );
  }
  critMultiSteps.push(formulaStep('total', 'Total', '合计', '合計', totalMulti + '%', '='));
  rows.push({
    label: 'Critical Strike Multiplier',
    formulaSteps: critMultiSteps,
    labelZh: '暴击伤害加成',
    labelZhTw: '暴擊加成',
    category: 'offence', section: 'offence_crit',
    unit: '%',
    base: round1(critMultiEval.base),
    incPct: round1(critMultiEval.incPct),
    moreMultiplier: round2(critMultiEval.moreMultiplier),
    total: totalMulti,
    sources: critMultiSources,
  });

  // 6. Accuracy Rating & Hit Chance (Attacks)
  if (isAttack) {
    const accEval = skillDb.calcStat('Accuracy', flags, kwFlags);
    const effAcc = accuracyRating ?? Math.round(accEval.total);
    const effEnemyEva = enemyEvasion ?? Math.round(build.config.enemyEvasion);
    rows.push({
      label: 'Accuracy Rating',
      labelZh: '命中值',
      labelZhTw: '命中值',
      category: 'offence', section: 'offence_crit',
      unit: '',
      note: cannotBeEvaded
        ? 'Hits cannot be Evaded (100% Hit Chance)'
        : `Hit Chance ${hitChance}% vs Enemy Evasion ${effEnemyEva.toLocaleString()}`,
      noteZh: cannotBeEvaded
        ? '攻击必中（无法被闪避，100% 命中率）'
        : `对阵敌人闪避 ${effEnemyEva.toLocaleString()} → 命中率 ${hitChance}%`,
      noteZhTw: cannotBeEvaded
        ? '攻擊必中（無法被閃避，100% 命中率）'
        : `對陣敵人閃避 ${effEnemyEva.toLocaleString()} → 命中率 ${hitChance}%`,
      base: Math.round(accEval.base),
      incPct: round1(accEval.incPct),
      moreMultiplier: round2(accEval.moreMultiplier),
      total: Math.round(effAcc),
      sources: dedupeSources(accEval.sources),
    });
  }

  // 7. Projectile Count (Primary + Secondary for Tornado Shot)
  if (isProjectileSkill && projectileCount !== undefined) {
    const projEval = skillDb.calcStat(
      ['ProjectileCount', `ProjectileCount:${activeNameLower}`],
      flags,
      kwFlags,
    );
    const extraProjChanceEval = build.game === 'poe2'
      ? skillDb.calcStat('ExtraProjectileChance', flags, kwFlags)
      : undefined;
    const extraProjSources = (extraProjChanceEval?.sources ?? [])
      .filter((s): s is typeof s & { value: number } => s.type === 'BASE' && typeof s.value === 'number' && s.value !== 0)
      .map((s) => ({
        source: s.source,
        type: 'BASE' as ModType,
        value: round2(s.value / 100),
      }));
    const projSources = dedupeSources([
      { source: 'Skill Base Projectile', type: 'BASE' as ModType, value: 1 },
      ...projEval.sources,
      ...extraProjSources,
    ]);
    const extraProjBase = extraProjChanceEval ? extraProjChanceEval.base / 100 : 0;
    const rawBaseProj = 1 + Math.max(0, projEval.base + extraProjBase);
    rows.push({
      label: 'Projectile Count',
      labelZh: '投射物数量',
      labelZhTw: '投射物數量',
      category: 'offence', section: 'offence_speed',
      unit: '',
      ...(secondaryProjectileCount && secondaryProjectileCount > 0
        ? {
            note: `${projectileCount} primary projectiles × ${secondaryProjectileCount} secondary projectiles each`,
            noteZh: `发射 ${projectileCount} 支主投射物，每支分裂 ${secondaryProjectileCount} 支次级投射物`,
            noteZhTw: `發射 ${projectileCount} 支主投射物，每支分裂 ${secondaryProjectileCount} 支次級投射物`,
          }
        : {}),
      base: projEval.moreMultiplier === 1 ? Math.max(1, Math.floor(rawBaseProj)) : round2(rawBaseProj),
      incPct: 0,
      moreMultiplier: round2(projEval.moreMultiplier),
      total: projectileCount,
      sources: projSources,
    });
  }

  if (secondaryProjectileCount !== undefined && secondaryProjectileCount > 0) {
    const secEval = skillDb.calcStat('tornadoShotSecondaryProjectiles', flags, kwFlags);
    rows.push({
      label: 'Secondary Projectiles',
      labelZh: '次级投射物数量',
      labelZhTw: '次級投射物數量',
      category: 'offence', section: 'offence_speed',
      unit: '',
      base: Math.round(secEval.base) || secondaryProjectileCount,
      incPct: 0,
      moreMultiplier: 1,
      total: secondaryProjectileCount,
      sources: dedupeSources(secEval.sources),
    });
  }

  // 8. Penetration & Enemy Resistance / Enemy Damage Taken (for Elemental / Chaos / Physical)
  const domRes = domType ? critResult.enemyResistByType[domType] : undefined;
  const domPen = domType ? critResult.penetrationByType[domType] : undefined;
  const domTakenInc = domType ? (critResult.damageTakenIncByType[domType] ?? 0) : 0;
  const domTakenMore = domType ? (critResult.damageTakenMoreByType[domType] ?? 1) : 1;

  if (domType && domType !== 'Physical') {
    const penNames =
      domType === 'Chaos'
        ? ['ChaosPenetration']
        : [`${domType}Penetration`, 'ElementalPenetration'];
    const penHands = input.weaponHands ?? [{ db: skillDb, flags }];
    const enemyResNames =
      domType === 'Chaos'
        ? ['ChaosResist']
        : [`${domType}Resist`, 'ElementalResist'];
    const enemyResEval = groupEnemyDb.calcStat(enemyResNames, flags, kwFlags);
    const penSources = dedupeSources([
      ...penHands.flatMap(hand => hand.db.calcStat(penNames, hand.flags, kwFlags).sources),
      ...enemyResEval.sources.map((s) => ({
        ...s,
        source: `${s.source} (Enemy Res)`,
        // Resistance scaling affects the enemy's resistance rather than the displayed penetration.
        ...(build.game === 'poe1' && (s.type === 'INC' || s.type === 'MORE')
          ? { type: 'FLAG' as const, value: `${s.value}%` } : {}),
      })),
    ]);
    const rawEnemyRes = round1(domRes ?? 0);
    const cappedEnemyRes = round1(Math.min(75, domRes ?? 0));
    const penVal = round1(domPen ?? 0);
    const effRes = round1(
      critResult.effectiveEnemyResistByType[domType] ?? (cappedEnemyRes - penVal),
    );
    const resMode = critResult.resistModeByType[domType] ?? 'normal';
    const cannotElePenIgnore = build.game === 'poe2' && domType !== 'Chaos' && skillDb.flag('CannotElePenIgnore', flags, kwFlags);
    const omitPenetration = resMode === 'ignored' || cannotElePenIgnore;
    let resNoteEn: string;
    let resNoteZh: string;
    let resNoteZhTw: string;
    if (resMode === 'ignored') {
      resNoteEn = `Resistances Ignored → Effective ${effRes}% (Enemy Res ${rawEnemyRes}%)`;
      resNoteZh = `无视敌人抗性 → 最终抗性 ${effRes}%（原敌人抗性 ${rawEnemyRes}%）`;
      resNoteZhTw = `無視敵人抗性 → 最終抗性 ${effRes}%（原敵人抗性 ${rawEnemyRes}%）`;
    } else if (cannotElePenIgnore) {
      resNoteEn = `Enemy Resistance ${rawEnemyRes}% → Effective ${effRes}%`;
      resNoteZh = `敌人抗性 ${rawEnemyRes}% → 最终抗性 ${effRes}%`;
      resNoteZhTw = `敵人抗性 ${rawEnemyRes}% → 最終抗性 ${effRes}%`;
    } else if (resMode === 'crit_ignored') {
      resNoteEn = `Crits Ignore Res → Effective ${effRes}% (Enemy Res ${rawEnemyRes}%, Pen ${penVal}%)`;
      resNoteZh = `暴击无视抗性 → 综合最终抗性 ${effRes}%（敌人抗性 ${rawEnemyRes}%，穿透 ${penVal}%）`;
      resNoteZhTw = `暴擊無視抗性 → 綜合最終抗性 ${effRes}%（敵人抗性 ${rawEnemyRes}%，穿透 ${penVal}%）`;
    } else if (resMode === 'inverted') {
      resNoteEn = `Inverted Res (Enemy ${rawEnemyRes}%, Pen ${penVal}%) → Effective ${effRes}%`;
      resNoteZh = `抗性反转（敌人抗性 ${rawEnemyRes}%，穿透 ${penVal}%）→ 最终抗性 ${effRes}%`;
      resNoteZhTw = `抗性反轉（敵人抗性 ${rawEnemyRes}%，穿透 ${penVal}%）→ 最終抗性 ${effRes}%`;
    } else if (resMode === 'lowest' || resMode === 'highest') {
      resNoteEn = `${resMode === 'lowest' ? 'Lowest' : 'Highest'} Res Override → Effective ${effRes}% (Pen ${penVal}%)`;
      resNoteZh = `按${resMode === 'lowest' ? '最低' : '最高'}抗性结算 → 最终抗性 ${effRes}%（穿透 ${penVal}%）`;
      resNoteZhTw = `按${resMode === 'lowest' ? '最低' : '最高'}抗性結算 → 最終抗性 ${effRes}%（穿透 ${penVal}%）`;
    } else if (
      build.game === 'poe2' &&
      penVal > 0 &&
      effRes >= 0 &&
      cappedEnemyRes - penVal < effRes - 0.1
    ) {
      resNoteEn = `Enemy Res ${cappedEnemyRes}% (Pen ${penVal}%, PoE 2 pen floor) → Effective ${effRes}%`;
      resNoteZh = `敌人抗性 ${cappedEnemyRes}%（穿透 ${penVal}%，受 PoE 2 穿透下限约束）→ 最终抗性 ${effRes}%`;
      resNoteZhTw = `敵人抗性 ${cappedEnemyRes}%（穿透 ${penVal}%，受 PoE 2 穿透下限約束）→ 最終抗性 ${effRes}%`;
    } else if (Math.abs((cappedEnemyRes - penVal) - effRes) > 0.15) {
      // Conditional penetration (e.g. Non-Crit / Crit-only pen) or partial chance to ignore resistances:
      // avoid asserting a false `cappedRes - pen = effRes` subtraction equation.
      const baseResStr = rawEnemyRes > 75 ? `${rawEnemyRes}% (capped 75%)` : `${cappedEnemyRes}%`;
      const baseResStrZh = rawEnemyRes > 75 ? `${rawEnemyRes}%（上限 75%）` : `${cappedEnemyRes}%`;
      resNoteEn = `Enemy Res ${baseResStr} (Base Pen ${penVal}%, with conditional pen/ignore) → Effective ${effRes}%`;
      resNoteZh = `敌人抗性 ${baseResStrZh}（基础穿透 ${penVal}%，含条件穿透/无视）→ 最终抗性 ${effRes}%`;
      resNoteZhTw = `敵人抗性 ${baseResStrZh}（基礎穿透 ${penVal}%，含條件穿透/無視）→ 最終抗性 ${effRes}%`;
    } else if (rawEnemyRes > 75) {
      resNoteEn = `Enemy Res ${rawEnemyRes}% (capped 75%) − Pen ${penVal}% = Effective ${effRes}%`;
      resNoteZh = `敌人抗性 ${rawEnemyRes}%（上限 75%）− 穿透 ${penVal}% = 最终抗性 ${effRes}%`;
      resNoteZhTw = `敵人抗性 ${rawEnemyRes}%（上限 75%）− 穿透 ${penVal}% = 最終抗性 ${effRes}%`;
    } else {
      resNoteEn = `Enemy Res ${cappedEnemyRes}% − Pen ${penVal}% = Effective ${effRes}%`;
      resNoteZh = `敌人抗性 ${cappedEnemyRes}% − 穿透 ${penVal}% = 最终抗性 ${effRes}%`;
      resNoteZhTw = `敵人抗性 ${cappedEnemyRes}% − 穿透 ${penVal}% = 最終抗性 ${effRes}%`;
    }
    rows.push({
      label: `${domType} Penetration & Enemy Res`,
      labelZh: `${DAMAGE_TYPE_ZH[domType].zh}穿透与减抗`,
      labelZhTw: `${DAMAGE_TYPE_ZH[domType].zhTw}穿透與減抗`,
      category: 'offence', section: 'offence_hit',
      unit: '%',
      formulaSteps: [
        formulaStep('res', 'Enemy Resistance', '敌人抗性', '敵人抗性', (omitPenetration ? rawEnemyRes : cappedEnemyRes) + '%'),
        ...(omitPenetration ? [] : [formulaStep('pen', 'Penetration', '穿透', '穿透', penVal + '%', '−')]),
        formulaStep('effective', 'Effective Resistance', '实际抗性', '實際抗性', effRes + '%', Math.abs(cappedEnemyRes - penVal - effRes) < 0.1 ? '=' : '→'),
      ],
      note: resNoteEn,
      noteZh: resNoteZh,
      noteZhTw: resNoteZhTw,
      base: penVal,
      incPct: 0,
      moreMultiplier: 1,
      total: penVal,
      sources: penSources,
    });
  }

  // Enemy Damage Taken (Shock, Intimidate, Sniper's Mark, Wither, etc.)
  const takenNames: string[] = ['DamageTaken'];
  if ((flags & ModFlag.Projectile) !== 0) takenNames.push('ProjectileDamageTaken');
  if ((flags & ModFlag.Area) !== 0) takenNames.push('AreaDamageTaken');
  if (domType) {
    if (domType === 'Fire' || domType === 'Cold' || domType === 'Lightning') {
      takenNames.push('ElementalDamageTaken');
    }
    takenNames.push(`${domType}DamageTaken`);
  }
  const takenEval = groupEnemyDb.calcStat(takenNames, flags, kwFlags);
  const fbaTakenInc = domType ? (critResult.fullyBrokenArmourDamageTakenByType?.[domType] ?? 0) : 0;
  const takenSources = dedupeSources([
    ...takenEval.sources.filter((s) => s.type === 'INC' || s.type === 'MORE'),
    ...(fbaTakenInc > 0 ? [{ source: 'Fully Broken Armour', type: 'INC' as ModType, value: round1(fbaTakenInc) }] : []),
  ]);
  if (takenSources.length > 0 || domTakenInc !== 0 || domTakenMore !== 1) {
    const totalTakenPct = round1(((1 + domTakenInc / 100) * domTakenMore - 1) * 100);
    rows.push({
      label: 'Enemy Damage Taken',
      formulaSteps: [
        formulaStep('add', 'Additive Enemy Damage Taken', '敌人承伤加算倍率', '敵人承傷加算倍率', 1 + domTakenInc / 100),
        formulaStep('more', 'Enemy More / Less Multipliers', '敌人承伤乘算倍率', '敵人承傷乘算倍率', domTakenMore, '×'),
        formulaStep('effective', 'Effective Multiplier', '实际承伤倍率', '實際承傷倍率', (1 + domTakenInc / 100) * domTakenMore, '='),
      ],
      labelZh: '敌人承受伤害提高',
      labelZhTw: '敵人承受傷害增加',
      category: 'offence', section: 'offence_hit',
      unit: '%',
      base: 0,
      incPct: round1(domTakenInc),
      moreMultiplier: round2(domTakenMore),
      total: totalTakenPct,
      sources: takenSources,
    });
  }

  // 9. Double / Triple Damage Chance (when > 0)
  if (critResult.doubleDamageChance > 0 || critResult.tripleDamageChance > 0) {
    const ddEval = skillDb.calcStat(
      ['DoubleDamageChance', 'DoubleDamageChanceOnCrit', 'TripleDamageChance', 'TripleDamageChanceOnCrit'],
      flags,
      kwFlags,
    );
    rows.push({
      label: 'Double Damage Chance',
      formulaSteps: [
        formulaStep('double', 'Double Damage Chance', '双倍伤害几率', '雙倍傷害機率', round1(critResult.doubleDamageChance) + '%'),
        formulaStep('triple', 'Triple Damage Chance', '三倍伤害几率', '三倍傷害機率', round1(critResult.tripleDamageChance) + '%'),
        formulaStep('expected', 'Expected Hit Multiplier', '期望击中伤害倍率', '期望擊中傷害倍率', critResult.doubleDamageMult, '='),
      ],
      labelZh: '双倍伤害几率',
      labelZhTw: '雙倍傷害機率',
      category: 'offence', section: 'offence_hit',
      unit: '%',
      note: `Damage Multiplier ×${critResult.doubleDamageMult.toFixed(2)}`,
      noteZh: `综合伤害倍率 ×${critResult.doubleDamageMult.toFixed(2)}`,
      noteZhTw: `綜合傷害倍率 ×${critResult.doubleDamageMult.toFixed(2)}`,
      base: round1(critResult.doubleDamageChance),
      incPct: 0,
      moreMultiplier: round2(critResult.doubleDamageMult),
      total: round1(critResult.doubleDamageChance),
      sources: dedupeSources(ddEval.sources),
    });
  }

  const offenceSummary: CalcOffenceSummary = {
    baseCritChance: round2(critResult.baseCritChance),
    incCritChancePct: round1(critResult.critIncPct),
    moreCritChanceMult: round2(critResult.critMoreMult),
    preEffectiveCritChance: round2(critResult.preEffectiveCritChance),
    effectiveCritChance: round2(critResult.critChance),
    ...(domType ? { dominantDamageType: domType } : {}),
    dominantIncDamagePct: round1(dmgScaleEval.incPct),
    dominantMoreDamageMult: round2(dmgScaleEval.moreMultiplier),
    ...(domRes !== undefined ? { dominantEnemyResistPct: round1(domRes) } : {}),
    ...(domPen !== undefined ? { dominantPenetrationPct: round1(domPen) } : {}),
    ...(domTakenInc !== 0 || domTakenMore !== 1
      ? { dominantEnemyDamageTakenPct: round1(((1 + domTakenInc / 100) * domTakenMore - 1) * 100) }
      : {}),
    ...(critResult.doubleDamageChance > 0 ? { doubleDamageChance: round1(critResult.doubleDamageChance) } : {}),
    ...(critResult.tripleDamageChance > 0 ? { tripleDamageChance: round1(critResult.tripleDamageChance) } : {}),
    ...(critResult.doubleDamageMult > 1 ? { doubleDamageMult: round2(critResult.doubleDamageMult) } : {}),
    ...(isAttack && accuracyRating !== undefined ? { accuracyRating: Math.round(accuracyRating) } : {}),
    ...(isAttack && enemyEvasion !== undefined ? { enemyEvasion: Math.round(enemyEvasion) } : {}),
    ...(isAttack && cannotBeEvaded ? { cannotBeEvaded: true } : {}),
    ...(isProjectileSkill && projectileCount !== undefined ? { projectileCount } : {}),
    ...(secondaryProjectileCount !== undefined && secondaryProjectileCount > 0
      ? { secondaryProjectileCount }
      : {}),
    ...(appliedItemSupports.length > 0 ? { itemGrantedSupports: appliedItemSupports } : {}),
  };

  for (const row of rows) row.formulaSteps ??= scalingSteps(row);
  return { offenceBreakdowns: rows, offenceSummary };
}
