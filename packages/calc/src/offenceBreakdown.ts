/**
 * Builds transparent, PoB-grade Offence Breakdown rows and compact multiplier summary
 * for the main active skill (used by `CalcsTab` and `SidebarStats`).
 */
import {
  DAMAGE_TYPES,
  ModFlag,
  type Build,
  type CalcOffenceSummary,
  type DamageType,
  type ItemGrantedSupportSummary,
  type ModType,
  type StatBreakdownRow,
} from '@webpob/core';
import type { ModDB } from './modDb.js';
import type { OffenceCriticalHitResult } from './offenceCritAndMitigation.js';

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
  critResult: OffenceCriticalHitResult;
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
    critResult,
    appliedItemSupports,
  } = input;

  const rows: StatBreakdownRow[] = [];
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
  const dmgTotalMult = round2(
    Math.max(0, 1 + dmgScaleEval.incPct / 100) * dmgScaleEval.moreMultiplier,
  );
  const domLabelEn = domType ? `${domType} Damage Scaling` : 'Damage Scaling';
  const domLabelZh = domType
    ? `伤害提高与总增 (${DAMAGE_TYPE_ZH[domType].zh})`
    : '伤害提高与总增';
  const domLabelZhTw = domType
    ? `傷害提高與更多 (${DAMAGE_TYPE_ZH[domType].zhTw})`
    : '傷害提高與更多';
  rows.push({
    label: domLabelEn,
    labelZh: domLabelZh,
    labelZhTw: domLabelZhTw,
    category: 'offence',
    unit: 'x',
    note: `Total multiplier ×${dmgTotalMult.toFixed(2)} (+${Math.round(dmgScaleEval.incPct)}% inc × ${dmgScaleEval.moreMultiplier.toFixed(2)} more)`,
    noteZh: `综合伤害倍率 ×${dmgTotalMult.toFixed(2)}（提高 ${Math.round(dmgScaleEval.incPct)}% × 总增 ${dmgScaleEval.moreMultiplier.toFixed(2)}）`,
    noteZhTw: `綜合傷害倍率 ×${dmgTotalMult.toFixed(2)}（提高 ${Math.round(dmgScaleEval.incPct)}% × 更多 ${dmgScaleEval.moreMultiplier.toFixed(2)}）`,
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

    const minEv = skillDb.calcStat(`${dt}Min`, flags, kwFlags);
    const maxEv = skillDb.calcStat(`${dt}Max`, flags, kwFlags);
    const enemyMinEv = groupEnemyDb.calcStat(`Self${dt}Min`, flags, kwFlags);
    const enemyMaxEv = groupEnemyDb.calcStat(`Self${dt}Max`, flags, kwFlags);
    const bySource = new Map<string, { min: number; max: number; scaled: boolean }>();
    for (const s of minEv.sources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number') continue;
      const cur = bySource.get(s.source) ?? { min: 0, max: 0, scaled: true };
      cur.min += s.value;
      bySource.set(s.source, cur);
    }
    for (const s of maxEv.sources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number') continue;
      const cur = bySource.get(s.source) ?? { min: 0, max: 0, scaled: true };
      cur.max += s.value;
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
    for (const [src, pair] of bySource.entries()) {
      if (Math.abs(pair.min) < 1e-6 && Math.abs(pair.max) < 1e-6) continue;
      const scaledMin = Math.round(pair.min * (pair.scaled ? effMult : 1));
      const scaledMax = Math.round(pair.max * (pair.scaled ? effMult : 1));
      const rawMin = Math.round(pair.min);
      const rawMax = Math.round(pair.max);
      const showScaledSuffix =
        pair.scaled && Math.abs(effMult - 1) >= 0.015 && (scaledMin !== rawMin || scaledMax !== rawMax);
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
    const hasEffNote = Math.abs(effPct - 100) >= 2;
    rows.push({
      label: 'Base & Added Damage',
      labelZh: '基础与附加点伤',
      labelZhTw: '基礎與附加點傷',
      category: 'offence',
      unit: '',
      ...(hasEffNote
        ? {
            note: `Added Damage Effectiveness ${effPct}% · Total post-conversion base average ${Math.round(totalFlatAvg).toLocaleString()}`,
            noteZh: `伤害效用 ${effPct}% · 转换与额外附加后总基础均伤 ${Math.round(totalFlatAvg).toLocaleString()}`,
            noteZhTw: `傷害效用 ${effPct}% · 轉換與額外附加後總基礎均傷 ${Math.round(totalFlatAvg).toLocaleString()}`,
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
    kind: 'convert' | 'gain';
  }> = [
    { stat: 'PhysicalDamageConvertToFire', tag: 'Phys → Fire', kind: 'convert' },
    { stat: 'PhysicalDamageConvertToCold', tag: 'Phys → Cold', kind: 'convert' },
    { stat: 'PhysicalDamageConvertToLightning', tag: 'Phys → Lightning', kind: 'convert' },
    { stat: 'PhysicalDamageConvertToChaos', tag: 'Phys → Chaos', kind: 'convert' },
    { stat: 'LightningDamageConvertToCold', tag: 'Lightning → Cold', kind: 'convert' },
    { stat: 'LightningDamageConvertToFire', tag: 'Lightning → Fire', kind: 'convert' },
    { stat: 'LightningDamageConvertToChaos', tag: 'Lightning → Chaos', kind: 'convert' },
    { stat: 'ColdDamageConvertToFire', tag: 'Cold → Fire', kind: 'convert' },
    { stat: 'ColdDamageConvertToChaos', tag: 'Cold → Chaos', kind: 'convert' },
    { stat: 'FireDamageConvertToChaos', tag: 'Fire → Chaos', kind: 'convert' },
    { stat: 'PhysicalDamageGainAsFire', tag: 'Phys Extra Fire', kind: 'gain' },
    { stat: 'PhysicalDamageGainAsCold', tag: 'Phys Extra Cold', kind: 'gain' },
    { stat: 'PhysicalDamageGainAsLightning', tag: 'Phys Extra Lightning', kind: 'gain' },
    { stat: 'PhysicalDamageGainAsChaos', tag: 'Phys Extra Chaos', kind: 'gain' },
    { stat: 'LightningDamageGainAsCold', tag: 'Lightning Extra Cold', kind: 'gain' },
    { stat: 'LightningDamageGainAsFire', tag: 'Lightning Extra Fire', kind: 'gain' },
    { stat: 'LightningDamageGainAsChaos', tag: 'Lightning Extra Chaos', kind: 'gain' },
    { stat: 'ColdDamageGainAsFire', tag: 'Cold Extra Fire', kind: 'gain' },
    { stat: 'ColdDamageGainAsChaos', tag: 'Cold Extra Chaos', kind: 'gain' },
    { stat: 'FireDamageGainAsChaos', tag: 'Fire Extra Chaos', kind: 'gain' },
    { stat: 'ElementalDamageGainAsChaos', tag: 'Ele Extra Chaos', kind: 'gain' },
    { stat: 'NonChaosDamageGainAsChaos', tag: 'Non-Chaos Extra Chaos', kind: 'gain' },
    { stat: 'DamageGainAsFire', tag: 'Extra Fire', kind: 'gain' },
    { stat: 'DamageGainAsCold', tag: 'Extra Cold', kind: 'gain' },
    { stat: 'DamageGainAsLightning', tag: 'Extra Lightning', kind: 'gain' },
    { stat: 'DamageGainAsChaos', tag: 'Extra Chaos', kind: 'gain' },
  ];
  const convGainSources: Array<{ source: string; type: ModType; value: number | string }> = [];
  let totalGainExtraPct = 0;
  let totalConvertPct = 0;
  for (const spec of CONV_AND_GAIN_SPECS) {
    const ev = skillDb.calcStat(spec.stat, flags, kwFlags);
    for (const s of ev.sources) {
      if (s.type !== 'BASE' || typeof s.value !== 'number' || Math.abs(s.value) < 1e-6) continue;
      if (spec.kind === 'gain') totalGainExtraPct += s.value;
      else totalConvertPct += s.value;
      convGainSources.push({
        source: `${s.source} [${spec.tag}]`,
        type: 'BASE',
        value: `${s.value >= 0 ? '+' : ''}${round1(s.value)}%`,
      });
    }
  }
  if (convGainSources.length > 0) {
    const gainRounded = round1(totalGainExtraPct);
    const convRounded = round1(totalConvertPct);
    rows.push({
      label: 'Conversion & Gain as Extra',
      labelZh: '伤害转换与额外附加',
      labelZhTw: '傷害轉換與額外附加',
      category: 'offence',
      unit: '%',
      note: `Gain as Extra +${gainRounded}%${convRounded > 0 ? ` · Conversion total ${convRounded}%` : ''}`,
      noteZh: `额外附加总计 +${gainRounded}%${convRounded > 0 ? ` · 元素/混沌转换总计 ${convRounded}%` : ''}`,
      noteZhTw: `額外附加總計 +${gainRounded}%${convRounded > 0 ? ` · 元素/混沌轉換總計 ${convRounded}%` : ''}`,
      base: gainRounded,
      incPct: 0,
      moreMultiplier: 1,
      total: gainRounded,
      sources: convGainSources,
    });
  }

  // 3. Attack / Cast Speed
  const speedEval = skillDb.calcStat('Speed', flags, kwFlags);
  const actionSpeedInc = skillDb.sum('INC', 'ActionSpeed');
  const speedSources = dedupeSources([
    ...(baseSpeed > 0
      ? [{ source: isAttack ? 'Weapon / Skill Base APS' : 'Skill Base Cast Rate', type: 'BASE' as ModType, value: round2(baseSpeed) }]
      : []),
    ...speedEval.sources.filter((s) => s.type === 'INC' || s.type === 'MORE'),
    ...(actionSpeedInc !== 0
      ? [{ source: 'Action Speed (Tailwind / Boots)', type: 'MORE' as ModType, value: round1(actionSpeedInc) }]
      : []),
  ]);
  const effSpeedMore = round2(
    speedEval.moreMultiplier * Math.max(0.1, 1 + actionSpeedInc / 100),
  );
  rows.push({
    label: isAttack ? 'Attack Speed' : 'Cast Speed',
    labelZh: isAttack ? '攻击速度' : '施法速度',
    labelZhTw: isAttack ? '攻擊速度' : '施放速度',
    category: 'offence',
    unit: '/s',
    base: round2(baseSpeed),
    incPct: round1(speedEval.incPct),
    moreMultiplier: effSpeedMore,
    total: round2(speed),
    sources: speedSources,
  });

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
  if (hasHitCritGap && isLinearHitCrit) {
    critSources.push({
      source: `Hit Confirmation (${hitChance}% Hit Chance)`,
      type: 'MORE',
      value: round1(hitChance - 100),
    });
  }
  rows.push({
    label: 'Critical Strike Chance',
    labelZh: '暴击几率',
    labelZhTw: '暴擊機率',
    category: 'offence',
    unit: '%',
    ...(hasHitCritGap
      ? isLinearHitCrit
        ? {
            note: `Sheet Crit ${critResult.preEffectiveCritChance.toFixed(1)}% × Hit Chance ${hitChance}% = Effective ${critResult.critChance.toFixed(1)}%`,
            noteZh: `面板暴击 ${critResult.preEffectiveCritChance.toFixed(1)}% × 命中率 ${hitChance}% = 有效暴击 ${critResult.critChance.toFixed(1)}%`,
            noteZhTw: `面板暴擊 ${critResult.preEffectiveCritChance.toFixed(1)}% × 命中率 ${hitChance}% = 有效暴擊 ${critResult.critChance.toFixed(1)}%`,
          }
        : {
            note: `100%-Hit Crit ${critResult.preEffectiveCritChance.toFixed(1)}% → Effective ${critResult.critChance.toFixed(1)}% (Hit Chance ${hitChance}%, with Lucky/Bifurcated reroll)`,
            noteZh: `满命中暴击 ${critResult.preEffectiveCritChance.toFixed(1)}% → 有效暴击 ${critResult.critChance.toFixed(1)}%（命中率 ${hitChance}%，含幸运/分岔重掷）`,
            noteZhTw: `滿命中暴擊 ${critResult.preEffectiveCritChance.toFixed(1)}% → 有效暴擊 ${critResult.critChance.toFixed(1)}%（命中率 ${hitChance}%，含幸運/分岔重擲）`,
          }
      : {}),
    base: round2(critResult.baseCritChance),
    incPct: round1(critResult.critIncPct),
    moreMultiplier: round2(critResult.critMoreMult),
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
  rows.push({
    label: 'Critical Strike Multiplier',
    labelZh: '暴击伤害加成',
    labelZhTw: '暴擊傷害加成',
    category: 'offence',
    unit: '%',
    base: round1(critMultiEval.base),
    incPct: round1(critMultiEval.incPct),
    moreMultiplier: round2(critMultiEval.moreMultiplier),
    total: round1(critResult.critMultiplier),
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
      category: 'offence',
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
    const projSources = dedupeSources([
      { source: 'Skill Base Projectile', type: 'BASE' as ModType, value: 1 },
      ...projEval.sources,
    ]);
    rows.push({
      label: 'Projectile Count',
      labelZh: '投射物数量',
      labelZhTw: '投射物數量',
      category: 'offence',
      unit: '',
      ...(secondaryProjectileCount && secondaryProjectileCount > 0
        ? {
            note: `${projectileCount} primary projectiles × ${secondaryProjectileCount} secondary projectiles each`,
            noteZh: `发射 ${projectileCount} 支主投射物，每支分裂 ${secondaryProjectileCount} 支次级投射物`,
            noteZhTw: `發射 ${projectileCount} 支主投射物，每支分裂 ${secondaryProjectileCount} 支次級投射物`,
          }
        : {}),
      base: 1 + Math.round(projEval.base),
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
      category: 'offence',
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
    const penEval = skillDb.calcStat(penNames, flags, kwFlags);
    const enemyResNames =
      domType === 'Chaos'
        ? ['ChaosResist']
        : [`${domType}Resist`, 'ElementalResist'];
    const enemyResEval = groupEnemyDb.calcStat(enemyResNames, flags, kwFlags);
    const penSources = dedupeSources([
      ...penEval.sources,
      ...enemyResEval.sources.map((s) => ({ ...s, source: `${s.source} (Enemy Res)` })),
    ]);
    const rawEnemyRes = round1(domRes ?? 0);
    const cappedEnemyRes = round1(Math.min(75, domRes ?? 0));
    const penVal = round1(domPen ?? 0);
    const effRes = round1(
      critResult.effectiveEnemyResistByType[domType] ?? (cappedEnemyRes - penVal),
    );
    const resMode = critResult.resistModeByType[domType] ?? 'normal';
    let resNoteEn: string;
    let resNoteZh: string;
    let resNoteZhTw: string;
    if (resMode === 'ignored') {
      resNoteEn = `Resistances Ignored → Effective ${effRes}% (Enemy Res ${rawEnemyRes}%)`;
      resNoteZh = `无视敌人抗性 → 最终抗性 ${effRes}%（原敌人抗性 ${rawEnemyRes}%）`;
      resNoteZhTw = `無視敵人抗性 → 最終抗性 ${effRes}%（原敵人抗性 ${rawEnemyRes}%）`;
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
      resNoteZhTw = `敵人抗性 ${rawEnemyRes}%（上限 75%）− 穿透 ${penVal}% = 最终抗性 ${effRes}%`;
    } else {
      resNoteEn = `Enemy Res ${cappedEnemyRes}% − Pen ${penVal}% = Effective ${effRes}%`;
      resNoteZh = `敌人抗性 ${cappedEnemyRes}% − 穿透 ${penVal}% = 最终抗性 ${effRes}%`;
      resNoteZhTw = `敵人抗性 ${cappedEnemyRes}% − 穿透 ${penVal}% = 最終抗性 ${effRes}%`;
    }
    rows.push({
      label: `${domType} Penetration & Enemy Res`,
      labelZh: `${DAMAGE_TYPE_ZH[domType].zh}穿透与减抗`,
      labelZhTw: `${DAMAGE_TYPE_ZH[domType].zhTw}穿透與減抗`,
      category: 'offence',
      unit: '%',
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
  const takenSources = dedupeSources(
    takenEval.sources.filter((s) => s.type === 'INC' || s.type === 'MORE'),
  );
  if (takenSources.length > 0 || domTakenInc !== 0 || domTakenMore !== 1) {
    const totalTakenPct = round1(((1 + domTakenInc / 100) * domTakenMore - 1) * 100);
    rows.push({
      label: 'Enemy Damage Taken',
      labelZh: '敌人承受伤害提高',
      labelZhTw: '敵人承受傷害提高',
      category: 'offence',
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
      labelZh: '双倍伤害几率',
      labelZhTw: '雙倍傷害機率',
      category: 'offence',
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

  return { offenceBreakdowns: rows, offenceSummary };
}
