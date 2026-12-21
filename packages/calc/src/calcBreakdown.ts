/**
 * Stage 5 — CalcBreakdown & Tree Node Power:
 *   Finalizes offence-dependent leech recovery caps, builds transparent Calcs Breakdown rows,
 *   computes passive/ascendancy point totals, and simulates tree node power deltas.
 */
import {
  ModFlag,
  type Build,
  type Mod,
  type CalcOffenceOutput,
  type CalcOutput,
  type NodePowerDelta,
  type PassiveTreeData,
  type StatBreakdownRow,
} from '@webpob/core';
import {
  findMutuallyExclusiveMultipleChoiceOptionIds,
  findShortestPathToNode,
  getAscendancyStartNodeId,
  getTreeForGame,
  isUnallocatablePlaceholderNode,
  isWeaponSetDisallowedNode,
  removePassiveNodeWithWeaponSets,
  resolveCanonicalPassiveNodeId,
  resolvePassiveUnlockSet,
} from '@webpob/data';
import type { CalcSetupResult } from './calcSetup.js';
import type { CalcDefenceResult } from './calcDefence.js';
import { calculateBuild, prepareBuildOffenceRunner, arePreparedNodeModsSafe, canReusePassiveNodeStats } from './engine.js';
import { calcActionSpeedMod } from './calcSharedHelpers.js';
import { getMainSkillLeechMeta } from './calcOffence.js';
import { parseModLines } from './modParser.js';
import { resolveActiveAlternateClassStartIds } from './alternateClassStart.js';
import { prunePoe2OrphanAllocations } from './poe2/jewelAndTreePoe2.js';
import { collectBuildModCoverage } from './calcCoverage.js';

export function assembleCalcOutput(
  build: Build,
  setup: CalcSetupResult,
  def: CalcDefenceResult,
  offence: CalcOffenceOutput,
  cachedCoverage?: CalcOutput['coverage'],
): CalcOutput {
  const { db, ruleset, tree, warnings } = setup;
  const {
    defence,
    str,
    dex,
    int,
    strStat,
    dexStat,
    intStat,
    life,
    lifeEval,
    energyShield,
    esEval,
    ward,
    wardEval,
    mana,
    manaEval,
    spirit,
    spiritEval,
    nightguardPool,
    nightguardReserved,
    nightguardUnreserved,
    armour,
    armourEval,
    evasion,
    evasionEval,
    moveSpeedEval,
    momPct,
    lifeRecoveryRateMod,
    poe2Guard,
  } = def;

  // Leech rates are capped by the standard PoE maximum recovery per second; instant leech bypasses non-instant suppression.
  const leechMeta = getMainSkillLeechMeta(offence);
  const averageLeechRows: StatBreakdownRow[] = [];
  for (const leech of leechMeta?.average ?? []) {
    const { resource, source, main, off, instant, duration, rate, perHit, onHit } = leech;
    const [en, zh, tw] = {
      Life: ['Life', '生命', '生命'], Mana: ['Mana', '魔力', '魔力'],
      EnergyShield: ['ES', '能量护盾', '能量護盾'],
    }[resource] as [string, string, string];
    const [origin, originZh, originTw] = {
      trap: ['Trap', '陷阱', '陷阱'], mine: ['Mine', '地雷', '地雷'],
      twoHand: ['Two-handed weapon', '双手武器', '雙手武器'],
      weapon: ['Main hand', '主手', '主手'], skill: ['Skill', '技能', '技能'],
    }[source] as [string, string, string];
    const row = (label: string, labelZh: string, labelZhTw: string, value: number): StatBreakdownRow => ({
      label: en + ' ' + label, labelZh: zh + labelZh, labelZhTw: tw + labelZhTw,
      category: 'defence', base: value, incPct: 0, moreMultiplier: 1, total: value, sources: [],
    });
    if (main > 0 || off) {
      averageLeechRows.push(row('Leech Base · ' + origin, '偷取基础值 · ' + originZh, '偷取基礎值 · ' + originTw, main));
      if (off !== undefined) averageLeechRows.push(row('Leech Base · Off hand', '偷取基础值 · 副手', '偷取基礎值 · 副手', off));
      averageLeechRows.push({
        ...row('Leech Rate', '偷取速率', '偷取速率', rate), unit: '/s',
        base: perHit - instant, moreMultiplier: 1 / duration,
        note: `Over-time recovery over ${duration.toFixed(2)} s. Instant leech is counted per use.`,
        noteZh: `持续恢复时间为 ${duration.toFixed(2)} 秒。立即偷取按每次使用计算。`,
        noteZhTw: `持續恢復時間為 ${duration.toFixed(2)} 秒。立即偷取按每次使用計算。`,
      });
      if (resource === 'Life') defence.lifeLeechRate = rate;
      if (resource === 'EnergyShield') defence.esLeechRate = rate;
      if (instant > 0) averageLeechRows.push(row('Instant Leech per Use', '每次使用立即偷取', '每次使用立即偷取', instant));
      averageLeechRows.push(row('Leech per Hit', '每次击中偷取', '每次擊中偷取', perHit));
    }
    if (onHit > 0) averageLeechRows.push(row('Gain on Hit', '击中回复', '擊中回復', onHit),
      row('Recovery per Hit', '每次击中总回复', '每次擊中總回復', perHit + onHit));
  }
  const fallbackSkillFlags =
    offence.skillType === 'Attack'
      ? ModFlag.Attack | ModFlag.Hit
      : offence.skillType === 'Spell'
        ? ModFlag.Spell | ModFlag.Hit
        : 0;
  const rawLifeLeech =
    leechMeta !== undefined
      ? leechMeta.rawLifeLeechPerSec
      : offence.hitDps > 0
        ? offence.hitDps * (db.sum('BASE', 'LifeLeech', fallbackSkillFlags) / 100)
        : 0;
  if (rawLifeLeech > 0) {
    const instantPct =
      leechMeta !== undefined
        ? leechMeta.instantLifeLeechPct
        : Math.min(
            100,
            Math.max(
              0,
              db.flag('InstantLifeLeech', fallbackSkillFlags)
                ? 100
                : db.sum('BASE', ['InstantLifeLeech', 'LifeInstantLeechPct', 'InstantLeechPct'], fallbackSkillFlags),
            ),
          );
    const instantGainPerSec = rawLifeLeech * (instantPct / 100);
    const nonInstantRaw = rawLifeLeech * (1 - instantPct / 100);
    const capLifeLeech =
      life *
      ((20 + db.sum('BASE', ['MaxLifeLeechRate', 'LifeMaxLeechRateInc'])) / 100) *
      (1 + db.sum('INC', ['MaxLifeLeechRate', 'LifeMaxLeechRateInc']) / 100) *
      db.more(['MaxLifeLeechRate', 'LifeMaxLeechRateInc']);
    const nonInstantGainPerSec = db.flag('UnaffectedByNonInstantLifeLeech')
      ? 0
      : Math.min(nonInstantRaw, capLifeLeech);
    const totalLifeLeech = nonInstantGainPerSec + instantGainPerSec;
    if (totalLifeLeech > 0) {
      defence.lifeLeechRate =
        totalLifeLeech < 1 ? Math.round(totalLifeLeech * 100) / 100 : Math.round(totalLifeLeech);
    }
  }
  const rawEsLeech =
    leechMeta !== undefined
      ? leechMeta.rawEsLeechPerSec
      : offence.hitDps > 0
        ? offence.hitDps * (db.sum('BASE', 'EsLeech', fallbackSkillFlags) / 100)
        : 0;
  if (rawEsLeech > 0) {
    const capEsLeech = energyShield * 0.1 * (1 + db.sum('INC', 'EsMaxLeechRateInc') / 100);
    defence.esLeechRate = Math.round(Math.min(rawEsLeech, capEsLeech));
  }

  // 9. Build transparent Calcs Breakdown rows (Offence rows first, then Defence & Attributes)
  const offenceRows: StatBreakdownRow[] = (offence.offenceBreakdowns ?? []).map((row) => ({
    ...row,
    category: row.category ?? 'offence',
  }));
  const isPoe2AdditiveLifeRegen = build.game === 'poe2';
  const lifeRegenBaseOnlyEval = db.calcStat('LifeRegen');
  const lifeRegenEval = isPoe2AdditiveLifeRegen
    ? db.calcStat(['LifeRegen', 'LifeRecoveryRate', 'RecoveryRate'])
    : lifeRegenBaseOnlyEval;
  const lifeRegenPctEval = db.calcStat('LifeRegenPercent');
  const lifeRecRateEval = db.calcStat(['LifeRecoveryRate', 'RecoveryRate']);
  const lifeRecRateSources =
    !isPoe2AdditiveLifeRegen && Math.abs(lifeRecoveryRateMod - 1) > 1e-4
      ? lifeRecRateEval.sources
          .filter((s) => (s.type === 'INC' || s.type === 'MORE') && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
          .map((s) => ({
            ...s,
            source: `${s.source} (Life Recovery Rate)`,
            type: 'FLAG' as const,
            value: Math.round((s.value as number) * 10) / 10,
          }))
      : [];
  const lifeRegenSources = [
    ...(isPoe2AdditiveLifeRegen
      ? [
          ...lifeRegenBaseOnlyEval.sources.filter((s) => s.type === 'BASE'),
          ...lifeRegenEval.sources.filter((s) => s.type !== 'BASE'),
        ]
      : lifeRegenEval.sources
    ).map((s) => ({
      ...s,
      value: typeof s.value === 'number' ? Math.round(s.value * 10) / 10 : s.value,
    })),
    ...lifeRegenPctEval.sources
      .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
      .map((s) => ({
        ...s,
        type: 'BASE' as const,
        value: `${Math.round(((life * (s.value as number)) / 100) * 10) / 10} (${s.value}% Life)`,
      })),
    ...lifeRecRateSources,
    ...(!isPoe2AdditiveLifeRegen && Math.abs(lifeRecoveryRateMod - 1) > 1e-4
      ? [{ source: 'Life Recovery Rate Total', type: 'MORE' as const, value: (lifeRecoveryRateMod - 1) * 100 }]
      : []),
  ];
  const lifeRegenBaseTotal =
    Math.round((lifeRegenBaseOnlyEval.base + (life * lifeRegenPctEval.base) / 100) * 100) / 100;
  const effLifeRegenMore = isPoe2AdditiveLifeRegen
    ? Math.round(lifeRegenEval.moreMultiplier * 100) / 100
    : Math.round(lifeRegenEval.moreMultiplier * lifeRecoveryRateMod * 100) / 100;

  const movementActionSpeed = calcActionSpeedMod(db, build.game);
  const movementSpeed: typeof moveSpeedEval = {
    ...moveSpeedEval,
    moreMultiplier: moveSpeedEval.moreMultiplier * movementActionSpeed,
    sources: [
      ...moveSpeedEval.sources,
      ...(movementActionSpeed !== 1
        ? [{ source: 'Action Speed Total', type: 'MORE' as const, value: (movementActionSpeed - 1) * 100 }]
        : []),
    ],
  };

  // Conversions and per-slot defence modifiers take effect after global scaling.
  function withPoolAdjustment(stat: typeof lifeEval, total: number, source: string): typeof lifeEval {
    const difference = Math.round((total - stat.total) * 100) / 100;
    if (Math.abs(difference) <= 0.5 || stat.sources.some((entry) => entry.type === 'OVERRIDE')) {
      return stat;
    }
    return { ...stat, sources: [...stat.sources, { source, type: 'FLAG', value: `${difference > 0 ? '+' : ''}${difference}` }] };
  }
  const rechargeBaseRate = db.override('EnergyShieldRecharge') ?? (build.game === 'poe2' ? 0.125 : 1 / 3);
  const rechargeEval = db.calcStat(['EnergyShieldRecharge', 'EnergyShieldRechargeRate']);
  const esRecoveryEval = db.calcStat(['EnergyShieldRecoveryRate', 'RecoveryRate']);
  const esRecoveryRateMod = Math.max(0, 1 + esRecoveryEval.incPct / 100) * esRecoveryEval.moreMultiplier;
  const esRecRateSources = Math.abs(esRecoveryRateMod - 1) > 1e-4
    ? esRecoveryEval.sources
        .filter((s) => (s.type === 'INC' || s.type === 'MORE') && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
        .map((s) => ({
          ...s,
          source: `${s.source} (ES Recovery Rate)`,
          type: 'FLAG' as const,
          value: Math.round((s.value as number) * 10) / 10,
        }))
    : [];
  const rechargeAppliesToLife = db.flag(['EnergyShieldRechargeAppliesToLife', 'EternalYouth']) && !db.flag('CannotRecoverLifeOutsideLeech');
  const rechargeDisabled = db.flag(['NoEnergyShieldRecharge', 'NoEsRecharge', 'CannotGainEnergyShield']) || rechargeAppliesToLife;
  const esRechargeMore = rechargeDisabled ? 0 : rechargeEval.moreMultiplier * esRecoveryRateMod;
  const esRechargeSources = [
    ...rechargeEval.sources,
    ...esRecRateSources,
    ...(!rechargeDisabled && Math.abs(esRecoveryRateMod - 1) > 1e-4
      ? [{ source: 'ES Recovery Rate Total', type: 'MORE' as const, value: (esRecoveryRateMod - 1) * 100 }]
      : []),
    ...(rechargeDisabled && energyShield > 0
      ? [{ source: rechargeAppliesToLife ? 'Eternal Youth (Redirected to Life)' : 'Energy Shield Recharge Disabled', type: 'MORE' as const, value: -100 }]
      : []),
  ];
  const esRegenDisabled = db.flag(['NoEnergyShieldRegen', 'NoEsRegen', 'CannotGainEnergyShield']);
  const lifeRegenBlocked = db.flag('NoLifeRegen') || db.flag('CannotGainLife') || db.flag('CannotRecoverLifeOutsideLeech');
  const zoPoe1 = build.game === 'poe1' && !lifeRegenBlocked && db.flag('ZealotsOath');
  const lifeToEsConv = !lifeRegenBlocked && !zoPoe1
    ? Math.min(100, Math.max(0, db.sum('BASE', 'LifeRegenAppliesToEnergyShield'))) / 100
    : 0;
  const esRegenFlatEval = db.calcStat('EnergyShieldRegen');
  const esRegenPctEval = db.calcStat('EnergyShieldRegenPercent');
  const regenNames = build.game === 'poe2'
    ? ['EnergyShieldRegen', 'EnergyShieldRecoveryRate', 'RecoveryRate']
    : ['EnergyShieldRegen'];
  const esRegenEval = db.calcStat(regenNames);
  const zoExtraFlat = zoPoe1
    ? Math.max(0, lifeRegenBaseOnlyEval.base)
    : lifeToEsConv > 0
      ? Math.floor(lifeRegenBaseOnlyEval.base * lifeToEsConv * 100) / 100
      : 0;
  const zoExtraPct = zoPoe1
    ? Math.max(0, lifeRegenPctEval.base)
    : lifeToEsConv > 0
      ? Math.floor(lifeRegenPctEval.base * lifeToEsConv * 100) / 100
      : 0;
  const esRegenBaseTotal = Math.round(
    (esRegenFlatEval.base + zoExtraFlat + (energyShield * (esRegenPctEval.base + zoExtraPct)) / 100) * 100,
  ) / 100;
  const esRegenMore = esRegenDisabled
    ? 0
    : esRegenEval.moreMultiplier * (build.game !== 'poe2' ? esRecoveryRateMod : 1);
  const esRegenRawSources = [
    ...esRegenEval.sources,
    ...esRegenPctEval.sources
      .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
      .map((s) => ({
        ...s,
        type: 'BASE' as const,
        value: `${Math.round(((energyShield * (s.value as number)) / 100) * 10) / 10} (${s.value}% ES)`,
      })),
    ...(zoPoe1 || lifeToEsConv > 0
      ? [
          ...lifeRegenBaseOnlyEval.sources
            .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
            .map((s) => ({
              ...s,
              source: `${s.source} (Zealot's Oath)`,
              type: 'BASE' as const,
              value: zoPoe1 ? (s.value as number) : Math.floor((s.value as number) * lifeToEsConv * 100) / 100,
            })),
          ...lifeRegenPctEval.sources
            .filter((s) => s.type === 'BASE' && typeof s.value === 'number' && Math.abs(s.value) > 1e-6)
            .map((s) => {
              const effPct = zoPoe1 ? (s.value as number) : Math.floor((s.value as number) * lifeToEsConv * 100) / 100;
              return {
                ...s,
                source: `${s.source} (Zealot's Oath)`,
                type: 'BASE' as const,
                value: `${Math.round(((energyShield * effPct) / 100) * 10) / 10} (${effPct}% ES)`,
              };
            }),
        ]
      : []),
    ...(!esRegenDisabled && build.game !== 'poe2' ? esRecRateSources : []),
    ...(!esRegenDisabled && build.game !== 'poe2' && Math.abs(esRecoveryRateMod - 1) > 1e-4
      ? [{ source: 'ES Recovery Rate Total', type: 'MORE' as const, value: (esRecoveryRateMod - 1) * 100 }]
      : []),
    ...(esRegenDisabled && energyShield > 0
      ? [{ source: 'Energy Shield Regeneration Disabled', type: 'MORE' as const, value: -100 }]
      : []),
  ];
  const esRegenAdjusted = withPoolAdjustment(
    {
      base: esRegenBaseTotal,
      incPct: esRegenEval.incPct,
      moreMultiplier: esRegenMore,
      total: esRegenBaseTotal * Math.max(0, 1 + esRegenEval.incPct / 100) * esRegenMore,
      sources: esRegenRawSources,
    },
    defence.esRegen,
    'Energy Shield Regeneration Overflow and Recovery',
  );
  const rechargeDelayBase = db.override('EnergyShieldRechargeBase') ?? (build.game === 'poe2' ? 4 + db.sum('BASE', 'EnergyShieldRechargeFaster') : 2);
  const rechargeDelayEval = db.calcStat(['EnergyShieldRechargeFaster', 'EnergyShieldRechargeDelay']);
  const delayDivisor = Math.max(0.01, 1 + rechargeDelayEval.incPct / 100);
  const delayMore = (defence.esRechargeDelay ?? 0) === 0 ? 0 : 1 / delayDivisor;
  const rechargeDelaySources = [
    ...rechargeDelayEval.sources.map((s) =>
      s.type === 'INC' || s.type === 'MORE'
        ? { ...s, type: 'FLAG' as const, value: `${Number(s.value) >= 0 ? '+' : ''}${s.value}% faster start` }
        : s,
    ),
    ...((defence.esRechargeDelay ?? 0) === 0
      ? [{ source: 'Energy Shield Recharge Disabled', type: 'MORE' as const, value: -100 }]
      : Math.abs(delayMore - 1) > 1e-6
        ? [{ source: 'Faster Start Divisor', type: 'MORE' as const, value: (delayMore - 1) * 100 }]
        : []),
  ];
  const esRecoveryRows: StatBreakdownRow[] = energyShield > 0 || defence.esRegen !== 0 || (defence.esRecharge ?? 0) > 0 ? [
    { label: 'ES Regen', labelZh: '能量护盾再生', labelZhTw: '能量護盾再生', category: 'defence', unit: '/s',
      ...esRegenAdjusted, total: defence.esRegen },
    { label: 'ES Recharge Rate', labelZh: '能量护盾充能速率', labelZhTw: '能量護盾充能速率', category: 'defence', unit: '/s',
      base: Math.round(energyShield * rechargeBaseRate * 100) / 100, incPct: rechargeEval.incPct, moreMultiplier: esRechargeMore,
      total: defence.esRecharge ?? 0, sources: esRechargeSources,
      note: `Base: ${(rechargeBaseRate * 100).toFixed(1)}% of Maximum ES per second.`,
      noteZh: `基础：每秒恢复最大能量护盾的 ${(rechargeBaseRate * 100).toFixed(1)}%。`,
      noteZhTw: `基礎：每秒恢復最大能量護盾的 ${(rechargeBaseRate * 100).toFixed(1)}%。` },
    { label: 'ES Recharge Delay', labelZh: '能量护盾充能延迟', labelZhTw: '能量護盾充能延遲', category: 'defence',
      base: rechargeDelayBase, incPct: 0, moreMultiplier: delayMore, total: defence.esRechargeDelay ?? 0, sources: rechargeDelaySources,
      note: `Base delay: ${rechargeDelayBase.toFixed(1)}s; divided by faster start modifier.`,
      noteZh: `基础延迟：${rechargeDelayBase.toFixed(1)} 秒；除以充能提前修正。`,
      noteZhTw: `基礎延遲：${rechargeDelayBase.toFixed(1)} 秒；除以充能提前修正。` },
    ...(!leechMeta?.average && (defence.esLeechRate ?? 0) > 0 ? [{ label: 'ES Leech Rate', labelZh: '能量护盾偷取速率', labelZhTw: '能量護盾偷取速率', category: 'defence' as const, unit: '/s' as const, ...db.calcStat('EsLeech'), total: defence.esLeechRate! }] : []),
  ] : [];
  const charmSlots = db.calcStat('CharmSlots');
  const defenceRows: StatBreakdownRow[] = [
    ...averageLeechRows,
    ...(build.game === 'poe2' && (charmSlots.base > 0 || charmSlots.total > 0)
      ? [{ label: 'Charm Limit', labelZh: '咒符栏位上限', labelZhTw: '護符欄位上限',
          category: 'defence' as const, ...charmSlots }] : []),
    ...esRecoveryRows,
    { label: 'Maximum Life', labelZh: '最大生命', labelZhTw: '最大生命', category: 'defence', ...withPoolAdjustment(lifeEval, life, 'Life After Conversion'), total: life },
    ...(defence.lifeRegen > 0
      ? [
          {
            label: 'Life Regeneration',
            labelZh: '每秒生命回复',
            labelZhTw: '每秒生命回復',
            category: 'defence' as const,
            unit: '/s' as const,
            ...(!isPoe2AdditiveLifeRegen && Math.abs(lifeRecoveryRateMod - 1) > 1e-4
              ? {
                  note: `Includes Life Recovery Rate ×${lifeRecoveryRateMod.toFixed(2)}`,
                  noteZh: `已计入生命回复速率倍率 ×${lifeRecoveryRateMod.toFixed(2)}`,
                  noteZhTw: `已計入生命回復速率倍率 ×${lifeRecoveryRateMod.toFixed(2)}`,
                }
              : {}),
            base: lifeRegenBaseTotal,
            incPct: Math.round(lifeRegenEval.incPct * 10) / 10,
            moreMultiplier: effLifeRegenMore,
            total: defence.lifeRegen,
            sources: lifeRegenSources,
          },
        ]
      : []),
    { label: 'Maximum Energy Shield', labelZh: '最大能量护盾', labelZhTw: '最大能量護盾', category: 'defence', ...withPoolAdjustment(esEval, energyShield, 'Energy Shield After Equipment Modifiers and Conversion'), total: energyShield },
    ...(ward > 0 ? [{ label: 'Ward', labelZh: '结界', labelZhTw: '結界', category: 'defence' as const, ...wardEval, total: ward }] : []),
    ...(build.game === 'poe2' && poe2Guard && poe2Guard.guardPool > 0 ? [{
      label: 'Guard', labelZh: '护卫', labelZhTw: '防衛', category: 'defence' as const,
      base: poe2Guard.guardPool, incPct: 0, moreMultiplier: 1, total: poe2Guard.guardPool,
      sources: poe2Guard.sources.map(source => ({ ...source, type: 'FLAG' as const })),
      note: `Maximum of active sources; capped at 200% of maximum ${poe2Guard.capSource === 'life' ? 'Life' : 'Energy Shield'} (${poe2Guard.maxGuardCap}).`,
      noteZh: `取生效来源中的最大值；上限为最大${poe2Guard.capSource === 'life' ? '生命' : '能量护盾'}的 200%（${poe2Guard.maxGuardCap}）。`,
      noteZhTw: `取生效來源中的最大值；上限為最大${poe2Guard.capSource === 'life' ? '生命' : '能量護盾'}的 200%（${poe2Guard.maxGuardCap}）。`,
    }] : []),
    ...(nightguardPool > 0 ? [{
      label: 'Nightguard', labelZh: '夜卫', labelZhTw: '夜衛', category: 'defence' as const,
      base: nightguardPool, incPct: 0, moreMultiplier: 1, total: nightguardPool,
      sources: [
        { source: 'Base', type: 'BASE' as const, value: nightguardPool },
        { source: `Config: ${nightguardReserved}`, type: 'FLAG' as const, value: nightguardReserved },
        { source: `${nightguardPool} − ${nightguardReserved}`, type: 'FLAG' as const, value: nightguardUnreserved },
      ],
      note: `Total: ${nightguardPool}; reserved: ${nightguardReserved}; unreserved: ${nightguardUnreserved}. Only unreserved Nightguard can reserve whole hits.`,
      noteZh: `总量：${nightguardPool}；已预留：${nightguardReserved}；未预留：${nightguardUnreserved}。仅未预留的夜卫可承受完整击中。`,
      noteZhTw: `總量：${nightguardPool}；已預留：${nightguardReserved}；未預留：${nightguardUnreserved}。僅未預留的夜衛可承受完整擊中。`,
    }] : []),
    { label: 'Maximum Mana', labelZh: '最大魔力', labelZhTw: '最大魔力', category: 'defence', ...manaEval, total: mana },
    ...(ruleset.supportsSpirit
      ? [{ label: 'Spirit', labelZh: '精魂', labelZhTw: '精魂', category: 'defence' as const, ...spiritEval, total: spirit }]
      : []),
    { label: 'Armour', labelZh: '护甲', labelZhTw: '護甲', category: 'defence', ...withPoolAdjustment(armourEval, armour, 'Armour After Equipment Modifiers and Conversion'), total: armour },
    { label: 'Evasion Rating', labelZh: '闪避值', labelZhTw: '閃避值', category: 'defence', ...withPoolAdjustment(evasionEval, evasion, 'Evasion After Equipment Modifiers'), total: evasion },
    { label: 'Strength', labelZh: '力量', labelZhTw: '力量', category: 'defence', ...strStat, total: str },
    { label: 'Dexterity', labelZh: '敏捷', labelZhTw: '敏捷', category: 'defence', ...dexStat, total: dex },
    { label: 'Intelligence', labelZh: '智慧', labelZhTw: '智慧', category: 'defence', ...intStat, total: int },
    ...(build.game === 'poe1' && setup.preUniqueRes.crystallisedOmniscienceActive
      ? [
          {
            label: 'Omniscience',
            labelZh: '全知',
            labelZhTw: '全知',
            category: 'defence' as const,
            ...db.calcStat('Omniscience'),
            total: defence.omniscience ?? setup.preUniqueRes.omniscienceTotal,
          },
        ]
      : []),
    { label: 'Movement Speed (%)', labelZh: '移动速度 (%)', labelZhTw: '移動速度 (%)', category: 'defence', unit: '%' as const, ...movementSpeed, total: defence.movementSpeedPct },
    ...(momPct > 0
      ? [
          {
            label: 'Mind Over Matter (%)',
            labelZh: '心灵升华魔力承伤 (%)',
            labelZhTw: '心靈昇華魔力承傷 (%)',
            category: 'defence' as const,
            unit: '%' as const,
            ...db.calcStat('DamageTakenFromManaBeforeLife'),
            total: momPct,
          },
        ]
      : []),
  ];
  const breakdowns: StatBreakdownRow[] = [...offenceRows, ...defenceRows];
  // Avoid duplicating breakdown arrays inside `offence` once assembled into `CalcOutput.breakdowns`
  const cleanOffence: CalcOffenceOutput = offence.offenceBreakdowns
    ? { ...offence, offenceBreakdowns: undefined }
    : offence;

  // Exclude start node and ascendancy nodes from main passive point count (just like PoB)
  const startNodeId = tree.classStartNodeIds[build.classId];
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStartNodeId =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const isFullPoe2Tree = build.game === 'poe2' && Object.keys(tree.nodes).length > 50;
  const canonicalAllocated = [
    ...new Set(build.tree.allocatedNodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id))),
  ].filter((id) => !isFullPoe2Tree || setup.activeTreeNodes.has(id));
  const allocatedPoints = canonicalAllocated.filter((id) => {
    if (id === startNodeId) return false;
    const node = tree.nodes[id];
    if (!node || node.isFreeAllocate) return false;
    return !node.ascendancyId;
  }).length;
  const ascendancyPoints = canonicalAllocated.filter((id) => {
    if (id === ascStartNodeId || id === secondaryAscStartNodeId) return false;
    const node = tree.nodes[id];
    if (!node?.ascendancyId) return false;
    return !node.isFreeAllocate && !node.isMultipleChoiceOption;
  }).length;
  let weaponSet1Points = build.tree.weaponSet1NodeIds.length;
  let weaponSet2Points = build.tree.weaponSet2NodeIds.length;
  let weaponSet3Points = build.tree.weaponSet3NodeIds?.length ?? 0;
  if (isFullPoe2Tree && (weaponSet1Points > 0 || weaponSet2Points > 0 || weaponSet3Points > 0)) {
    const ws1Canon = [...new Set(build.tree.weaponSet1NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)))];
    const ws2Canon = [...new Set(build.tree.weaponSet2NodeIds.map((id) => resolveCanonicalPassiveNodeId(tree, id)))];
    const ws3Canon = canonicalizeTreeNodeIds(tree, build.tree.weaponSet3NodeIds ?? []);
    const activeUnion = new Set<number>([...canonicalAllocated, ...ws1Canon, ...ws2Canon, ...ws3Canon]);
    prunePoe2OrphanAllocations(
      {
        ...build,
        tree: {
          ...build.tree,
          allocatedNodeIds: canonicalAllocated,
          weaponSet1NodeIds: ws1Canon,
          weaponSet2NodeIds: ws2Canon,
          weaponSet3NodeIds: ws3Canon,
        },
      },
      tree,
      activeUnion,
    );
    weaponSet1Points = ws1Canon.filter((id) => activeUnion.has(id)).length;
    weaponSet2Points = ws2Canon.filter((id) => activeUnion.has(id)).length;
    weaponSet3Points = ws3Canon.filter((id) => activeUnion.has(id)).length;
  }

  const coverage = cachedCoverage ?? collectBuildModCoverage(build, setup);

  return {
    game: build.game,
    offence: cleanOffence,
    defence,
    breakdowns,
    allocatedPoints,
    ascendancyPoints,
    weaponSet1Points,
    weaponSet2Points,
    weaponSet3Points,
    warnings,
    coverage,
  };
}

function canonicalizeTreeNodeIds(tree: PassiveTreeData, ids: readonly number[]): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const rawId of ids) {
    const cid = resolveCanonicalPassiveNodeId(tree, rawId);
    if (!seen.has(cid)) {
      seen.add(cid);
      out.push(cid);
    }
  }
  return out;
}

function createNodePowerContext(build: Build) {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const canonicalShared = canonicalizeTreeNodeIds(tree, build.tree.allocatedNodeIds);
  const canonicalWs1 = canonicalizeTreeNodeIds(tree, build.tree.weaponSet1NodeIds);
  const canonicalWs2 = canonicalizeTreeNodeIds(tree, build.tree.weaponSet2NodeIds);
  const canonicalWs3 = canonicalizeTreeNodeIds(tree, build.tree.weaponSet3NodeIds ?? []);
  const canonicalSets = [canonicalWs1, canonicalWs2, canonicalWs3];
  const startNodeId = tree.classStartNodeIds[build.classId] ?? canonicalShared[0] ?? 0;
  const ascStartNodeId = getAscendancyStartNodeId(tree, build.ascendancyId);
  const secondaryAscStartNodeId =
    build.game === 'poe1' ? getAscendancyStartNodeId(tree, build.secondaryAscendancyId) : undefined;
  const rootIds = [startNodeId, ascStartNodeId, secondaryAscStartNodeId].filter(
    (id): id is number => id !== undefined,
  );

  const allAllocated = new Set<number>([
    ...canonicalShared,
    ...(build.game === 'poe2'
      ? canonicalSets[build.activeWeaponSet - 1]!
      : []),
  ]);

  return { tree, rootIds, allAllocated, canonicalShared, canonicalSets };
}

/**
 * Simulates toggling a passive skill node (allocating shortest path or removing+pruning)
 * to compute live `NodePowerDelta` (`ΔDPS`, `ΔLife`, `ΔES`, `ΔEHP`) for tree hover tooltips.
 */
export function computeNodePowerWithRunner(
  build: Build,
  rawNodeId: number,
  calculateFn: (b: Build) => CalcOutput,
  baseline?: CalcOutput,
  context = createNodePowerContext(build),
): NodePowerDelta {
  const baseOut = baseline ?? calculateFn(build);
  const { tree, rootIds, allAllocated, canonicalShared, canonicalSets } = context;
  const targetNodeId = resolveCanonicalPassiveNodeId(tree, rawNodeId);

  const isAllocated = allAllocated.has(targetNodeId);
  let simulatedBuild: Build;

  if (isAllocated) {
    if (rootIds.includes(targetNodeId)) {
      return { nodeId: rawNodeId, isAllocated: true, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const activeSetMode: 'set1' | 'set2' | 'set3' =
      build.activeWeaponSet === 1 ? 'set1' : build.activeWeaponSet === 2 ? 'set2' : 'set3';
    const removalMode: 'shared' | 'set1' | 'set2' | 'set3' =
      build.game !== 'poe2' || canonicalShared.includes(targetNodeId)
        ? 'shared'
        : canonicalSets[build.activeWeaponSet - 1]?.includes(targetNodeId)
          ? activeSetMode
          : canonicalSets[0]!.includes(targetNodeId)
            ? 'set1'
            : canonicalSets[1]!.includes(targetNodeId)
              ? 'set2'
              : 'set3';
    const removalRoots = [...new Set([...rootIds, ...resolveActiveAlternateClassStartIds(build, tree)])];
    const nextTreeSets = removePassiveNodeWithWeaponSets(
      tree,
      {
        allocatedNodeIds: canonicalShared,
        weaponSet1NodeIds: canonicalSets[0]!,
        weaponSet2NodeIds: canonicalSets[1]!,
        weaponSet3NodeIds: canonicalSets[2]!,
      },
      removalRoots,
      targetNodeId,
      removalMode,
    );

    simulatedBuild = {
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: nextTreeSets.allocatedNodeIds,
        weaponSet1NodeIds: nextTreeSets.weaponSet1NodeIds,
        weaponSet2NodeIds: nextTreeSets.weaponSet2NodeIds,
        weaponSet3NodeIds: nextTreeSets.weaponSet3NodeIds,
      },
    };
  } else {
    if (isUnallocatablePlaceholderNode(tree.nodes[targetNodeId])) {
      return { nodeId: rawNodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const activeAlternateStarts = resolveActiveAlternateClassStartIds(build, tree);
    const sharedSet = new Set(canonicalShared);
    const activeWsNodes =
      build.game === 'poe2'
        ? canonicalSets[build.activeWeaponSet - 1]!
        : [];
    const targetNode = tree.nodes[targetNodeId];
    const activeUnlockSet = new Set(
      resolvePassiveUnlockSet(
        tree,
        new Set([...allAllocated, ...activeAlternateStarts]),
        build.tree.masteryEffects,
        build.ascendancyId,
      ),
    );
    let path = findShortestPathToNode(tree, activeUnlockSet, targetNodeId);
    if (path.length === 0) {
      return { nodeId: rawNodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
    }
    const pathAttachesToShared = (candidatePath: readonly number[], altStarts: ReadonlySet<number>) =>
      candidatePath.some((id) =>
        (tree.nodes[id]?.adjacent ?? []).some((neighbor) => sharedSet.has(neighbor) || altStarts.has(neighbor)),
      );
    const attachesToShared = pathAttachesToShared(path, activeAlternateStarts);
    let allocateIntoActiveWeaponSet = false;
    if (build.game === 'poe2' && activeWsNodes.length > 0 && !attachesToShared) {
      const guardedWsPath = !isWeaponSetDisallowedNode(targetNode)
        ? findShortestPathToNode(
            tree,
            activeUnlockSet,
            targetNodeId,
            { forbidUnallocatedGlobalNodes: true },
          )
        : [];
      if (guardedWsPath.length > 0) {
        path = guardedWsPath;
        allocateIntoActiveWeaponSet = !pathAttachesToShared(path, activeAlternateStarts);
      } else {
        // Target or its only route requires a global node (Keystone/Jewel Socket): recompute a valid Shared path.
        const sharedAltStarts = resolveActiveAlternateClassStartIds(build, tree, { mode: 0 });
        const sharedUnlockSet = new Set(
          resolvePassiveUnlockSet(
            tree,
            new Set([...sharedSet, ...sharedAltStarts]),
            build.tree.masteryEffects,
            build.ascendancyId,
          ),
        );
        path = findShortestPathToNode(tree, sharedUnlockSet, targetNodeId);
        if (path.length === 0) {
          return { nodeId: rawNodeId, isAllocated: false, dpsDelta: 0, dpsDeltaPct: 0, lifeDelta: 0, esDelta: 0, ehpDelta: 0 };
        }
      }
    }
    const pathSet = new Set(path);

    const nextSets = canonicalSets.map((ids, index) =>
      allocateIntoActiveWeaponSet && index + 1 === build.activeWeaponSet
        ? [...new Set([...ids, ...path])]
        : ids.filter(id => !pathSet.has(id)),
    );
    let nextTreeSpec: Build['tree'] = {
      ...build.tree,
      allocatedNodeIds: allocateIntoActiveWeaponSet
        ? canonicalShared : [...new Set([...canonicalShared, ...path])],
      ...(build.game === 'poe2' ? {
        weaponSet1NodeIds: nextSets[0]!,
        weaponSet2NodeIds: nextSets[1]!,
        weaponSet3NodeIds: nextSets[2]!,
      } : {}),
    };
    const excludedOptions = allocateIntoActiveWeaponSet
      ? []
      : findMutuallyExclusiveMultipleChoiceOptionIds(tree, nextTreeSpec.allocatedNodeIds, path);
    if (excludedOptions.length > 0) {
      const removalRoots = [...new Set([...rootIds, ...activeAlternateStarts])];
      for (const excludedId of excludedOptions) {
        nextTreeSpec = {
          ...nextTreeSpec,
          ...removePassiveNodeWithWeaponSets(tree, nextTreeSpec, removalRoots, excludedId, 'shared'),
        };
      }
      if (nextTreeSpec.attributeOverrides) {
        const remaining = new Set([
          ...nextTreeSpec.allocatedNodeIds,
          ...nextTreeSpec.weaponSet1NodeIds,
          ...nextTreeSpec.weaponSet2NodeIds,
          ...(nextTreeSpec.weaponSet3NodeIds ?? []),
        ]);
        const attributeOverrides = { ...nextTreeSpec.attributeOverrides };
        for (const id of Object.keys(attributeOverrides)) {
          if (!remaining.has(Number(id))) delete attributeOverrides[Number(id)];
        }
        nextTreeSpec = { ...nextTreeSpec, attributeOverrides };
      }
    }
    simulatedBuild = {
      ...build,
      tree: nextTreeSpec,
    };
  }

  const nextOut = calculateFn(simulatedBuild);
  const dpsDelta = nextOut.offence.totalDps - baseOut.offence.totalDps;
  const dpsDeltaPct =
    baseOut.offence.totalDps > 0
      ? Math.round((dpsDelta / baseOut.offence.totalDps) * 1000) / 10
      : 0;

  return {
    nodeId: rawNodeId,
    isAllocated,
    dpsDelta,
    dpsDeltaPct,
    lifeDelta: nextOut.defence.life - baseOut.defence.life,
    esDelta: nextOut.defence.energyShield - baseOut.defence.energyShield,
    ehpDelta: nextOut.defence.effectiveHitPool - baseOut.defence.effectiveHitPool,
  };
}

/** Batch advisor: reuse the prepared player for plain offensive paths, fully simulate every other node. */
export function computeNodePowerBatch(
  build: Build,
  candidateNodeIds: readonly number[],
  baseline?: CalcOutput,
): Map<number, NodePowerDelta> {
  if (candidateNodeIds.length === 0) return new Map();
  const runner = prepareBuildOffenceRunner(build, baseline);
  const baseOut = baseline ?? runner.baseline;
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  const context = createNodePowerContext(build);
  const allocated = context.allAllocated;
  const parsed = new Map<number, Mod[] | null>();
  const getPlainMods = (id: number): Mod[] | null => {
    if (parsed.has(id)) return parsed.get(id)!;
    const node = tree.nodes[id];
    let mods: Mod[] | null = null;
    if (canReusePassiveNodeStats(node)) {
      // Match CalcSetup's legacy passive parser context; speed/reservation clauses are excluded by the allowlist.
      const candidate = parseModLines(node.stats, `Tree: ${node.name.en}`);
      if (arePreparedNodeModsSafe(candidate)) mods = candidate;
    }
    parsed.set(id, mods);
    return mods;
  };
  const calculateCandidate = (candidate: Build): CalcOutput => {
    if (
      runner.canReuseNodes &&
      candidate.tree.weaponSet1NodeIds === build.tree.weaponSet1NodeIds &&
      candidate.tree.weaponSet2NodeIds === build.tree.weaponSet2NodeIds &&
      candidate.tree.weaponSet3NodeIds === build.tree.weaponSet3NodeIds &&
      build.tree.allocatedNodeIds.every((id) => candidate.tree.allocatedNodeIds.includes(id))
    ) {
      const added = candidate.tree.allocatedNodeIds.filter((id) => !allocated.has(id));
      const mods = added.map(getPlainMods);
      if (mods.length && mods.every((value): value is Mod[] => value !== null)) {
        return runner.evaluateNodeMods(candidate, mods.flat());
      }
    }
    return calculateBuild(candidate);
  };
  const results = new Map<number, NodePowerDelta>();
  for (const nodeId of candidateNodeIds) {
    if (!results.has(nodeId)) results.set(nodeId, computeNodePowerWithRunner(build, nodeId, calculateCandidate, baseOut, context));
  }
  return results;
}
