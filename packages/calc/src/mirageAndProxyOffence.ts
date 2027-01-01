import { poe1AttachedBrands, poe1ProxyShowAverage } from './poe1/proxyDisplayPoe1.js';
import type { ResolvedSkillPartStats } from './multiPartAndMetaRuntime.js';
/** Projectile sequences, proxy hit frequency and mirage contribution calculations. */
import { type Build, type GemDefinition } from '@webpob/core';
import { ModDB } from './modDb.js';

export interface ProxySequenceInput {
  resolvedPartStats: ResolvedSkillPartStats | undefined;
  skillDb: ModDB;
  flags: number;
  kwFlags: number;
  activeNameLower: string;
  projCount: number;
  build: Build;
  activeSkillData: Record<string, string | number | boolean> | undefined;
  groupEnemyDb: ModDB;
  activeQuality: number;
  activeDef: GemDefinition;
  effectiveSkillTypeSet: Set<string>;
  effCooldown: number | undefined;
  speedExact: number;
  isAttack: boolean;
  declaredMaxStages: number;
  noSpaceSkill: string;
  actionSpeedMult: number;
}
export interface ProxySequenceResult {
  hitRateForDps: number;
  dpsMult: number;
}
export function computeProxySequence(input: ProxySequenceInput): ProxySequenceResult {
  const {
    resolvedPartStats, skillDb, flags, kwFlags,
    activeNameLower, projCount, build, activeSkillData,
    groupEnemyDb, activeQuality, activeDef, effectiveSkillTypeSet,
    effCooldown, speedExact, isAttack, declaredMaxStages,
    noSpaceSkill, actionSpeedMult,
  } = input;
  const partIdxForDps = resolvedPartStats?.partIndex ?? 1;
  let dynamicPreDamageDpsMult = 1;
  const isSequentialProj =
    skillDb.flag('SequentialProjectiles', flags, kwFlags) &&
    !skillDb.flag('OneShotProj', flags, kwFlags) &&
    !skillDb.flag('NoAdditionalProjectiles', flags, kwFlags) &&
    !skillDb.flag('SingleProjectile', flags, kwFlags);
  if (activeNameLower === 'kinetic fusillade' || activeNameLower === 'kinetic fusillade of detonation') {
    if (partIdxForDps === 1) {
      dynamicPreDamageDpsMult *= projCount;
    }
  } else if (isSequentialProj && build.game === 'poe1') {
    dynamicPreDamageDpsMult *= projCount;
  } else if (
    (activeNameLower === 'spark' || activeNameLower === 'spark of the nova') &&
    build.game === 'poe1' &&
    partIdxForDps === 2
  ) {
    // Spark Part 2 ("Maximum Hits"): floor(effDuration / 0.66) + 1 hits per cast (CalcOffence / act_int.lua)
    const baseSparkDur =
      typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.0;
    const effSparkDur =
      baseSparkDur *
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    dynamicPreDamageDpsMult *= Math.max(1, Math.floor(effSparkDur / 0.66) + 1);
  } else if (
    (activeNameLower === 'ice spear' || activeNameLower === 'ice spear of splitting') &&
    build.game === 'poe1' &&
    (partIdxForDps === 3 || partIdxForDps === 4)
  ) {
    dynamicPreDamageDpsMult *= projCount;
  } else if (
    activeNameLower === 'shield crush' &&
    build.game === 'poe1' &&
    partIdxForDps === 2 &&
    !(typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 1)
  ) {
    dynamicPreDamageDpsMult *= 2;
  } else if (
    (activeNameLower === 'lacerate' ||
      activeNameLower === 'lacerate of haemorrhage' ||
      activeNameLower === 'lacerate of butchering') &&
    build.game === 'poe1' &&
    partIdxForDps === 2 &&
    !(typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 1)
  ) {
    dynamicPreDamageDpsMult *= 2;
  } else if (
    activeNameLower === 'ball lightning of orbiting' ||
    activeNameLower === 'ball lightning of static' ||
    (activeNameLower === 'ball lightning' && partIdxForDps >= 2)
  ) {
    if (activeNameLower === 'ball lightning of static' || partIdxForDps >= 2) {
      const strikeInt =
        typeof activeSkillData?.strikeInterval === 'number' && activeSkillData.strikeInterval > 0
          ? activeSkillData.strikeInterval
          : 0.15;
      const ballDur =
        typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
          ? activeSkillData.duration
          : 2.0;
      dynamicPreDamageDpsMult *= Math.max(1, Math.floor(ballDur / strikeInt));
    }
  } else if (
    (activeNameLower === 'forbidden rite' ||
      activeNameLower === 'forbidden rite of soul sacrifice') &&
    partIdxForDps === 2
  ) {
    // Official PoB1 Forbidden Rite Part 2 ("All Primary Projectiles"): 1 primary + projCount additional
    dynamicPreDamageDpsMult *= projCount + 1;
  } else if (
    (activeNameLower === 'blazing salvo' ||
      activeNameLower === 'blast rain' ||
      activeNameLower === 'barrage' ||
      activeNameLower === 'barrage of volley fire' ||
      activeNameLower === 'vaal lightning arrow') &&
    partIdxForDps === 2
  ) {
    dynamicPreDamageDpsMult *= projCount;
  } else if (
    (activeNameLower === 'tornado shot' || activeNameLower === 'tornado shot of cloudburst') &&
    partIdxForDps === 2
  ) {
    const secProj = Math.max(0, skillDb.sum('BASE', 'tornadoShotSecondaryProjectiles', flags, kwFlags) || 3);
    const secHitChance = Math.min(1, (20 * secProj) / 100);
    const avgSec =
      projCount +
      Math.max(0, skillDb.sum('BASE', 'SplitCount', flags, kwFlags)) +
      Math.max(0, groupEnemyDb.sum('BASE', 'SelfSplitCount', flags, kwFlags));
    dynamicPreDamageDpsMult *= 1 + secHitChance * avgSec;
  } else if (
    (activeNameLower === 'molten strike' || activeNameLower === 'molten strike of the zenith') &&
    build.game === 'poe1' &&
    (partIdxForDps === 2 || partIdxForDps === 3 || partIdxForDps === 5 || partIdxForDps === 6)
  ) {
    // PoE 1 Molten Strike Q20 additive projectile damage: base -60% + floor(Q * 0.5)% = -50% (0.50x vs 0.40x)
    if (
      activeNameLower === 'molten strike' &&
      (partIdxForDps === 2 || partIdxForDps === 3) &&
      activeQuality > 0 &&
      !(activeDef.qualityCompiledMods && activeDef.qualityCompiledMods.length > 0)
    ) {
      const msQualBonus = Math.trunc(activeQuality * 0.5);
      if (msQualBonus > 0) {
        dynamicPreDamageDpsMult *= (40 + msQualBonus) / 40;
      }
    }
    if (partIdxForDps === 3 || partIdxForDps === 5 || partIdxForDps === 6) {
      // Official PoB1 `act_str.lua:8024-8081` Molten Strike / Zenith ball overlap & 5th-strike weighted average
      const areaMod = (scope: string): number => {
        const names = ['AreaOfEffect', scope];
        const inc = Math.round(100 + skillDb.sum('INC', names, flags, kwFlags));
        const more = Math.round(100 * skillDb.more(names, flags, kwFlags));
        return Math.max(0, Math.trunc(inc * more / 100)) / 100;
      };
      const radiusMod = Math.max(0, 1 + skillDb.sum('INC', 'AreaOfEffectRadius', flags, kwFlags) / 100) *
        skillDb.more('AreaOfEffectRadius', flags, kwFlags);
      const radius = (base: number, area: number): number =>
        Math.floor(base * Math.floor(Math.floor(100 * Math.sqrt(area)) * radiusMod) / 100);
      // ConfigOptions defaults to the Medium preset (3); explicit radius overrides it.
      const radiusInput = build.config.rawInputs?.enemyRadius;
      const numericRadius = Number(radiusInput);
      const presetRadii: Record<string, number> = { Small: 2, Medium: 3, Large: 5, Huge: 11 };
      const presetRadius = presetRadii[String(build.config.rawInputs?.enemySizePreset ?? 'Medium')] ?? 3;
      const enemyRadius = skillDb.override('EnemyRadius', flags, kwFlags) ??
        (radiusInput !== undefined && Number.isFinite(numericRadius) ? Math.max(1, numericRadius) :
          skillDb.sum('BASE', 'EnemyRadius', flags, kwFlags) || presetRadius);
      const extraRadius = Number(activeSkillData?.radiusExtra ?? 0);
      const baseInner = Number(activeSkillData?.radiusSecondary ?? 2);
      const baseOuter = Number(activeSkillData?.radiusTertiary ?? 25) + extraRadius;
      const ballRadius = radius(Number(activeSkillData?.radius ?? 9) + extraRadius +
        skillDb.sum('BASE', 'AreaOfEffect', flags, kwFlags), areaMod('AreaOfEffectPrimary'));
      const innerRadius = radius(baseInner + extraRadius, areaMod('AreaOfEffectSecondary'));
      // Projectile speed changes travel distance after AoE scaling around the deadzone.
      // It does not enlarge the ball explosion or the minimum travel radius.
      const tertiaryArea = areaMod('AreaOfEffectTertiary');
      const speedMod = activeSkillData?.projectileSpeedAppliesToMSAreaOfEffect
        ? Math.round(100 * Math.max(0, 1 + skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags) / 100) *
          skillDb.more('ProjectileSpeed', flags, kwFlags)) / 100 : 1;
      const maxDistance = Math.sqrt(Math.max(0,
        baseOuter * baseOuter * tertiaryArea - baseInner * baseInner * (tertiaryArea - 1)));
      const outerRadius = Math.max(innerRadius + 1, Math.floor((maxDistance - baseInner) * speedMod + baseInner));
      const overlapChance = Math.min(1, Math.max(0, (enemyRadius + ballRadius - innerRadius) / (outerRadius - innerRadius)));
      if (activeNameLower === 'molten strike of the zenith' && partIdxForDps === 6) {
        // PoB1 `act_str.lua:8060-8062`: 5th strike deals (600 + 10*Q)% MORE damage (800% at Q20, 830% at Q23)
        const rawFifthDmg =
          typeof activeSkillData?.FifthStrikeDamage === 'number' ? activeSkillData.FifthStrikeDamage : 600;
        const fifthDmgPct =
          rawFifthDmg === 600 ? 600 + Math.max(0, activeQuality) * 10 : rawFifthDmg;
        const fifthExtraProj =
          typeof activeSkillData?.FifthStrikeProjectiles === 'number' ? activeSkillData.FifthStrikeProjectiles : 5;
        const fifthMult = 1 + fifthDmgPct / 100;
        dynamicPreDamageDpsMult *=
          overlapChance * (0.8 * projCount + 0.2 * fifthMult * (projCount + fifthExtraProj));
      } else {
        dynamicPreDamageDpsMult *= overlapChance * projCount;
      }
    }
  } else if (build.game === 'poe1' && activeNameLower === 'blade flurry' && partIdxForDps === 2) {
    const stages = Math.max(1, skillDb.getEvalContext().multipliers.BladeFlurryStage ?? 1);
    let channel = 0;
    for (let stage = 1; stage <= stages; stage++) channel += 0.8 + 0.2 * stage;
    dynamicPreDamageDpsMult *= 1 + channel / (0.8 + 0.2 * stages) / stages;
  } else if (build.game === 'poe1' && activeNameLower === 'storm burst' && partIdxForDps === 2) {
    // Official PoB1 `act_int.lua:18119-18126` Storm Burst Part 2 ("Max Channelled Orbs")
    const sbBaseDur = typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0 ? activeSkillData.duration : 1.2;
    const sbDurMod =
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    const sbJump =
      typeof activeSkillData?.repeatFrequency === 'number' && activeSkillData.repeatFrequency > 0
        ? activeSkillData.repeatFrequency
        : 0.4;
    const sbOrbMult = 1 + Math.floor((sbBaseDur * sbDurMod * 10) / (sbJump * 10) + 1e-9);
    dynamicPreDamageDpsMult *= Math.max(1, sbOrbMult);
  } else if (
    build.game === 'poe1' &&
    activeNameLower === 'swordstorm' &&
    !(typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 1)
  ) {
    dynamicPreDamageDpsMult *= 8;
  } else if (build.game === 'poe2' && activeNameLower === 'bonestorm') {
    const bsStages = Math.max(1, skillDb.getEvalContext().multipliers.BonestormStage ?? 20);
    dynamicPreDamageDpsMult *= bsStages;
  }

  if (build.game === 'poe1' && activeNameLower === "witchhunter's pyre") {
    skillDb.setMultiplier('WitchhuntersPyreAdditionalBurningDebuff',
      Math.max(0, Number(build.config.rawInputs?.witchhuntersPyreBurningDebuffs ?? 1) - 1));
  }

  if (build.game === 'poe1' && activeSkillData) {
    if (activeSkillData.showAverage) {
      activeSkillData.showAverage = poe1ProxyShowAverage(true, effectiveSkillTypeSet,
        effCooldown, Number(activeSkillData.trapCooldown));
    }
    if (activeDef.id === 'poe1_wintertidebrand') {
      activeSkillData.attachedBrands = poe1AttachedBrands(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags),
        Number(build.config.rawInputs?.BrandsAttachedToEnemy ?? build.config.rawInputs?.multiplierBrandsAttachedToEnemy));
    }
  }
  const attachedBrandsMult =
    effectiveSkillTypeSet.has('brand') && activeNameLower !== 'wintertide brand'
      ? Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)))
      : 1;
  let seismicPulseRate: number | undefined;
  const spire = build.game === 'poe1' && activeDef.id.startsWith('poe1_lightningspiretrap');
  if (build.game === 'poe1' && (activeNameLower === 'seismic trap' || spire)) {
    const frequencyStats = spire ? 'TrapThrowingSpeed' : ['TrapThrowingSpeed', 'SeismicPulseFrequency'];
    seismicPulseRate = Math.max(0.01,
      (1 + skillDb.sum('INC', frequencyStats, flags, kwFlags) / 100) *
      skillDb.more(frequencyStats, flags, kwFlags) / Number(activeSkillData?.repeatInterval ?? 0.9));
    const area = Math.max(0, 1 + skillDb.sum('INC', 'AreaOfEffect', flags, kwFlags) / 100) *
      skillDb.more('AreaOfEffect', flags, kwFlags);
    const radius = (base: number) => Math.floor(base * Math.floor(100 * Math.sqrt(area)) / 100);
    const enemyRadius = skillDb.override('EnemyRadius', flags, kwFlags) ?? Number(build.config.rawInputs?.enemyRadius ?? 3);
    const fullRadius = Math.max(1, spire ? Number(activeSkillData?.radius ?? 24) : radius(Number(activeSkillData?.radius ?? 18)));
    const waveRadius = radius(Number(activeSkillData?.radiusSecondary ?? 9));
    const overlap = Math.min(1, Math.pow((waveRadius + enemyRadius - 1) / fullRadius, 2));
    const waves = Math.max(1, skillDb.sum('BASE', 'MaximumWaves', flags, kwFlags));
    const duration = Number(activeSkillData?.duration ?? 3.5) *
      Math.max(0, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) * skillDb.more('Duration', flags, kwFlags);
    const trapCooldown = (effCooldown ?? 8) /
      ((1 + skillDb.sum('INC', ['CooldownRecovery', 'TrapCooldownRecovery'], flags, kwFlags) / 100) * skillDb.more('CooldownRecovery', flags, kwFlags));
    const activeTraps = spire && !effCooldown ? duration * speedExact :
      Math.floor(duration * seismicPulseRate) / seismicPulseRate /
        Math.max(0.001, spire ? Math.ceil(trapCooldown / 0.033 - 1e-9) * 0.033 : trapCooldown);
    dynamicPreDamageDpsMult *= (partIdxForDps >= 4 ? activeTraps : 1) *
      ([2, 5].includes(partIdxForDps) ? waves * overlap : [3, 6].includes(partIdxForDps) ? waves : 1);
  }
  const bladeBlast = build.game === 'poe1' && (activeDef.id === 'poe1_bladeblast' || activeDef.id === 'poe1_bladeblastaltx');
  const flameTrap = build.game === 'poe1' && activeDef.id.startsWith('poe1_flamethrowertrap');
  const stormRain = build.game === 'poe1' && activeDef.id.startsWith('poe1_stormrain');
  if (stormRain && partIdxForDps === 2) {
    const limit = skillDb.sum('BASE', 'StormRainAllowedStormArrows', flags, kwFlags);
    if (activeDef.id === 'poe1_stormrainalty') dynamicPreDamageDpsMult *= Math.max(1, limit);
    if (activeDef.id === 'poe1_stormrainaltx') {
      const arrows = Number(build.config.rawInputs?.stormRainActiveArrows ?? activeSkillData?.activeArrowMultiplier ?? 1);
      dynamicPreDamageDpsMult *= Math.max(1, Math.min(arrows, limit));
    }
  }
  if (bladeBlast) dynamicPreDamageDpsMult *= Math.max(1, skillDb.sum('BASE', 'dpsBaseMultiplier', flags, kwFlags));
  if (activeDef.id === 'poe1_tornadoalty') {
    dynamicPreDamageDpsMult *= skillDb.getEvalContext().multipliers.TornadoofElementalTurbulenceStage ?? 1;
  }
  if (flameTrap && (partIdxForDps >= 3 || activeDef.id === 'poe1_flamethrowertrapaltx')) {
    const duration = Number(activeSkillData?.duration ?? 0) *
      (1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) * skillDb.more('Duration', flags, kwFlags);
    dynamicPreDamageDpsMult *= duration * speedExact;
  }
  const sdataDpsMult =
    typeof activeSkillData?.dpsMultiplier === 'number' && activeSkillData.dpsMultiplier > 0
      ? activeSkillData.dpsMultiplier
      : undefined;
  const dpsMult =
    (sdataDpsMult ?? activeDef.dpsMultiplier ?? 1) *
    dynamicPreDamageDpsMult *
    attachedBrandsMult *
    skillDb.more('DPS', flags, kwFlags);

  // Separate periodic/pulse hit rate (`hitTimeOverride`, `hitTimeMultiplier`, `hitFrequency`, Brand `repeatFrequency`) from display Cast/Attack `speed`
  let hitRateForDps = speedExact;
  // PoB1 Static Strike beams pulse independently of weapon and action speed.
  if (build.game === 'poe1' && isAttack && activeNameLower === 'static strike' &&
    partIdxForDps === 2 && typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0) {
    activeSkillData.hitTimeOverride = activeSkillData.repeatFrequency /
      Math.max(0.01, 1 + skillDb.sum('INC', 'StaticStrikeFrequency', flags, kwFlags) / 100);
  }
  const isShowAvgSkill = Boolean(activeSkillData?.showAverage) && !effCooldown;
  if (seismicPulseRate !== undefined) {
    hitRateForDps = seismicPulseRate;
  } else if (bladeBlast && partIdxForDps === 2) {
    hitRateForDps = 1;
  } else if (flameTrap) {
    hitRateForDps = 1 / ([2, 4].includes(partIdxForDps) ? 0.3 : 0.1);
  } else if (stormRain) {
    if (partIdxForDps === 2) hitRateForDps = (1 + skillDb.sum('INC', 'StormRainBeamFrequency', flags, kwFlags) / 100) /
      Number(activeSkillData?.hitFrequency);
  } else if (build.game === 'poe1' && Number(activeSkillData?.cremationFireRate) > 0) {
    hitRateForDps = (1 + Number(activeSkillData?.cremationFireRateIncrease ?? 0)) / Number(activeSkillData?.cremationFireRate);
  } else if (build.game === 'poe1' && activeDef.id.startsWith('poe1_tornado') && Number(activeSkillData?.damageInterval) > 0) {
    hitRateForDps = 1 / Number(activeSkillData?.damageInterval);
  } else if (build.game === 'poe1' && /^flameblast(?: of|$)/.test(activeNameLower)) {
    hitRateForDps = speedExact / Math.max(1, declaredMaxStages - skillDb.sum('BASE', 'Multiplier:FlameblastMinimumStage', flags, kwFlags));
  } else if (build.game === 'poe1' && (activeNameLower === 'void sphere of rending' || activeNameLower === 'void sphere')) {
    hitRateForDps = (1 + skillDb.sum('INC', 'VoidSphereFrequency', flags, kwFlags) / 100) / Number(activeSkillData?.repeatFrequency ?? 0.25);
  } else if (typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0) {
    hitRateForDps = 1 / activeSkillData.hitTimeOverride;
  } else if (
    typeof activeSkillData?.hitTimeMultiplier === 'number' &&
    activeSkillData.hitTimeMultiplier > 0 &&
    !activeSkillData.triggeredOnDeath &&
    speedExact > 0
  ) {
    const rawHitTime = (1 / speedExact) * activeSkillData.hitTimeMultiplier;
    const minChan =
      typeof activeSkillData.minChannelTime === 'number' && activeSkillData.minChannelTime > 0
        ? activeSkillData.minChannelTime
        : 0;
    hitRateForDps = 1 / Math.max(rawHitTime, minChan);
  } else if (
    build.game === 'poe2' &&
    // Only these three upstream pre-calculation hooks copy channel end
    // duration to hitTimeMultiplier. Other channels use their own cadence.
    ['snipe', 'gathering storm', 'perfect strike'].includes(activeNameLower) &&
    typeof activeSkillData?.channelPercentOfAttackTime === 'number' &&
    activeSkillData.channelPercentOfAttackTime > 0 &&
    speedExact > 0
  ) {
    // Upstream PoB 2 CalcOffence.lua:3146-3150 (e.g. Snipe: channelPercentOfAttackTime=1.33, minChannelTime=0.3)
    const minChan =
      typeof activeSkillData.minChannelTime === 'number' && activeSkillData.minChannelTime > 0
        ? activeSkillData.minChannelTime
        : 0;
    hitRateForDps = 1 / Math.max(minChan, activeSkillData.channelPercentOfAttackTime / speedExact);
  } else if (
    build.game === 'poe2' &&
    Boolean(activeSkillData?.channelRelease) &&
    !(typeof activeSkillData?.channelTimeOverride === 'number' && activeSkillData.channelTimeOverride > 0) &&
    !effCooldown &&
    typeof activeSkillData?.minChannelTime === 'number' &&
    activeSkillData.minChannelTime > 0 &&
    speedExact > 0
  ) {
    const chStages = Math.max(
      1,
      Number(skillDb.getEvalContext().multipliers[`${noSpaceSkill}Stage`] ?? 1),
    );
    hitRateForDps = 1 / Math.max(activeSkillData.minChannelTime, chStages / speedExact);
  } else if (build.game === 'poe2' && activeNameLower === 'bonestorm') {
    const bsStages = Math.max(1, skillDb.getEvalContext().multipliers.BonestormStage ?? 20);
    hitRateForDps = speedExact / Math.max(1, Math.ceil(bsStages / Math.max(1, projCount)));
  } else if (typeof activeSkillData?.hitFrequency === 'number' && activeSkillData.hitFrequency > 0) {
    const perBlade =
      (typeof activeSkillData.hitFrequencyPerBlade === 'number' ? activeSkillData.hitFrequencyPerBlade : 0) +
      (activeNameLower === 'blade vortex' ? Math.max(0, activeQuality) * 0.0025 : 0);
    const bladeStages = Math.max(
      0,
      activeNameLower === 'blade vortex'
        ? (skillDb.getEvalContext().multipliers.BladeVortexBlade ?? skillDb.sum('BASE', 'Multiplier:BladeVortexBlade', flags, kwFlags))
        : declaredMaxStages,
    );
    const volleyInc = skillDb.sum('BASE', 'incVolleyFrequency', flags, kwFlags);
    hitRateForDps = (1 + bladeStages * perBlade + volleyInc / 100) / activeSkillData.hitFrequency;
  } else if (
    build.game === 'poe1' &&
    activeNameLower === 'winter orb' &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const woFreqInc = skillDb.sum('INC', ['HitRate', 'Speed'], flags, kwFlags);
    const woFreqMore = skillDb.more('HitRate', flags, kwFlags);
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + woFreqInc / 100) * woFreqMore;
  } else if (
    effectiveSkillTypeSet.has('brand') &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const brandFreqInc = skillDb.sum('INC', ['BrandActivationFrequency', 'Speed'], flags, kwFlags);
    const brandFreqMore = skillDb.more('BrandActivationFrequency', flags, kwFlags);
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + brandFreqInc / 100) * brandFreqMore * actionSpeedMult;
  } else if (
    build.game === 'poe1' &&
    (effectiveSkillTypeSet.has('herald') || activeDef.tags.some((t) => t.toLowerCase() === 'herald')) &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const heraldFreqInc = skillDb.sum(
      'INC',
      ['HeraldStormFrequency', 'HeraldOfThunderHitFrequency', 'HitRate', 'PulseFrequencyPerPressure'],
      flags,
      kwFlags,
    );
    const heraldFreqMore = skillDb.more(
      ['HeraldStormFrequency', 'HeraldOfThunderHitFrequency', 'HitRate'],
      flags,
      kwFlags,
    );
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + heraldFreqInc / 100) * heraldFreqMore;
  }
  return { hitRateForDps, dpsMult };
}

export interface MirageContributionsInput {
  build: Build;
  hitDps: number;
  impaleDps: number;
  poisonDps: number;
  skillDb: ModDB;
  compatibleSupportNames: Set<string>;
  flags: number;
  kwFlags: number;
  activeSkillData: Record<string, string | number | boolean> | undefined;
  generalsCry: { cooldown: number; warriorCount: number } | undefined;
  avgHitWithCrit: number;
  activeNameLower: string;
  hitRateForDps: number;
  speedExact: number;
  dpsMult: number;
  hitChance: number;
}
export interface MirageContributionsResult {
  generalsCryHitDps: number | undefined;
  generalsCryImpaleDps: number | undefined;
  mirageAndWispsHitDps: number;
  mirageAndWispsPoisonDps: number;
  mirageAndWispsDps: number;
}
export function computeMirageContributions(input: MirageContributionsInput): MirageContributionsResult {
  const {
    build, hitDps, impaleDps, poisonDps,
    skillDb, compatibleSupportNames, flags, kwFlags,
    activeSkillData, generalsCry, avgHitWithCrit, activeNameLower,
    hitRateForDps, speedExact, dpsMult,
    hitChance,
  } = input;
  let generalsCryHitDps: number | undefined;
  let generalsCryImpaleDps: number | undefined;
  let mirageAndWispsHitDps = 0;
  let mirageAndWispsPoisonDps = 0;
  if (build.game === 'poe1') {
    const mirageableHitDps = hitDps + impaleDps;
    const mirageableDps = mirageableHitDps + poisonDps;
    if (
      mirageableDps > 0 &&
      (skillDb.flag('triggeredByMirageArcher') || compatibleSupportNames.has('mirage archer'))
    ) {
      const maCount = Math.max(1, Math.round(skillDb.sum('BASE', 'MirageArcherMaxCount', flags, kwFlags)));
      const rawMaSpd = skillDb.sum('BASE', 'MirageArcherLessAttackSpeed', flags, kwFlags);
      const rawMaDmg = skillDb.sum('BASE', 'MirageArcherLessDamage', flags, kwFlags);
      const maLessSpd = rawMaSpd !== 0 ? rawMaSpd : -60;
      const maLessDmg = rawMaDmg !== 0 ? rawMaDmg : -31;
      const maMult = maCount * Math.max(0, 1 + maLessSpd / 100) * Math.max(0, 1 + maLessDmg / 100);
      mirageAndWispsHitDps += mirageableHitDps * maMult;
      mirageAndWispsPoisonDps += poisonDps * maMult;
    }
    if (
      mirageableDps > 0 &&
      Boolean(activeSkillData?.triggeredBySacredWisps || compatibleSupportNames.has('sacred wisps'))
    ) {
      const swLessDmg = skillDb.sum('BASE', 'SacredWispsLessDamage', flags, kwFlags);
      const swCount = Math.max(1, Math.round((skillDb.sum('BASE', 'SacredWispsMaxCount', flags, kwFlags) || 2) +
        skillDb.sum('BASE', 'SacredWispsAdditionalMaxCount', flags, kwFlags)));
      const swCastChance = build.config.enemyIsBoss !== 'None' ? 0.5 : 0.25;
      const swMult = swCount * swCastChance * Math.max(0, 1 + swLessDmg / 100);
      mirageAndWispsHitDps += mirageableHitDps * swMult;
      mirageAndWispsPoisonDps += poisonDps * swMult;
    }
    if (generalsCry && avgHitWithCrit > 0) {
      // CalcMirages caps the cry rate by attack time. ModDB rounds its DPS MORE
      // factor to two decimals before multiplying by the warrior count.
      const effGcCd = Math.max(generalsCry.cooldown, 1 / Math.max(0.001, hitRateForDps));
      const warriorRate = generalsCry.warriorCount * Math.round(100 / effGcCd) / 100;
      // General's Cry LESS damage is already baked into `skillDb` (and therefore `avgHitWithCrit` & `hitDps`).
      const channelHits = activeNameLower === 'blade flurry' ? speedExact : 1;
      const gcHitDps = avgHitWithCrit * warriorRate * dpsMult * channelHits * (hitChance / 100);
      const gcImpaleDps =
        impaleDps > 0 && hitDps > 0 ? impaleDps * (gcHitDps / hitDps) : 0;
      // CalcMirages applies the warrior quantity and cooldown directly to the main skill.
      generalsCryHitDps = gcHitDps;
      generalsCryImpaleDps = gcImpaleDps;
    }
  }
  return {
    generalsCryHitDps,
    generalsCryImpaleDps,
    mirageAndWispsHitDps,
    mirageAndWispsPoisonDps,
    mirageAndWispsDps: mirageAndWispsHitDps + mirageAndWispsPoisonDps,
  };
}
