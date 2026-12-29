/** Skill stat context, costs, exertion and repeat scaling. */
import type { CompiledGemMod, SkillGroup, WeaponBaseStats } from '@webpob/core';
import type { ResolvedSkillPartStats } from './multiPartAndMetaRuntime.js';
import {
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type DamageType,
  type GemDefinition,
  type GemInstance,
} from '@webpob/core';
import { getGemById, getRuleset, resolvePoe1ActiveBaseLifeCost } from '@webpob/data';
import { findPoe1GeneralsCry, resolveActiveSkill } from './activeSkillResolver.js';
import { calcActionSpeedMod, resolveGemLevelEntry } from './calcSharedHelpers.js';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import { type ActorModBuses } from './skillActorRuntime.js';
import type { PostPoolUniqueResult } from './uniqueMechanicsRuntime.js';

export interface OffenceScalingInput {
  activeDef: GemDefinition;
  skillDb: ModDB;
  _defence: CalcDefenceOutput;
  build: Build;
  flags: number;
  kwFlags: number;
  groupEnemyDb: ModDB;
  activeNameLower: string;
  effectiveSkillTypeSet: Set<string>;
  compatibleSupportNames: Set<string>;
  isAttack: boolean;
  activePowerCharges: number;
}
export interface OffenceScalingResult {
  noSpaceSkill: string;
}
export function primeOffenceScaling(input: OffenceScalingInput): OffenceScalingResult {
  const { activeDef, skillDb, _defence, build, flags, kwFlags, groupEnemyDb, activeNameLower, effectiveSkillTypeSet, compatibleSupportNames, isAttack, activePowerCharges } = input;
  const noSpaceSkill = activeDef.name.en.replace(/\s+/g, '');
  skillDb.setStat('Life', _defence.life);
  skillDb.setStat('Mana', _defence.mana);
  skillDb.setStat('ManaUnreserved', _defence.manaUnreserved);
  skillDb.setStat('EnergyShield', _defence.energyShield);
  skillDb.setStat('BlockChance', _defence.blockChance);
  skillDb.setStat('FireResistOverCap', _defence.fireResistOvercap);
  skillDb.setStat('FireResistOver75', Math.max(0, _defence.fireResist - 75));
  skillDb.setStat('ColdResistOver75', Math.max(0, _defence.coldResist - 75));
  skillDb.setStat('LightningResistOver75', Math.max(0, _defence.lightningResist - 75));
  if (build.game === 'poe1' && skillDb.max('OvercappedFireResAsFirePenCap')) {
    const penetrationMods = [...skillDb.entriesByPrefix('FirePenetration')]
      .find(([name]) => name === 'FirePenetration')?.[1] ?? [];
    const dynamicPenetration = penetrationMods.some(mod => mod.tags?.some(tag =>
      tag.type === 'PerStat' && tag.stat === 'FireResistOverCap'));
    if (dynamicPenetration) {
      const fallback = penetrationMods.filter(mod => mod.source === "Unique: Enmity's Embrace" &&
        mod.type === 'BASE' && !mod.tags?.length).reduce((sum, mod) => sum + Number(mod.value), 0);
      if (fallback) skillDb.addMod({ name: 'FirePenetration', type: 'BASE', value: -fallback,
        flags: 0, keywordFlags: 0, source: 'Overcapped Resistance Penetration Deduplication' });
    }
  }
  // Sync skill-flagged Accuracy (includes Attack/weapon-specific Accuracy mods & Precision) for PerStat:Accuracy (Undeniable, etc.)
  const skillAccForPerStat = Math.round(skillDb.calcStat('Accuracy', flags, kwFlags).total);
  if (skillAccForPerStat > 0) {
    skillDb.setStat('Accuracy', skillAccForPerStat);
  }
  // Count active Elemental Ailments on Enemy (PoE 2 Harness the Elements, PoE 1 The Taming / The Tempest Rising)
  {
    const pC = skillDb.getEvalContext().conditions;
    const eC = groupEnemyDb.getEvalContext().conditions;
    let eleAilCount = 0;
    let fsiCount = 0;
    for (const [pk, ek, isFsi] of [
      ['EnemyIgnited', 'Ignited', true],
      ['EnemyChilled', 'Chilled', false],
      ['EnemyFrozen', 'Frozen', true],
      ['EnemyShocked', 'Shocked', true],
      ['EnemyElectrified', 'Electrified', false],
      ['EnemyElectrocuted', 'Electrocuted', false],
      ['EnemyScorched', 'Scorched', false],
      ['EnemyBrittle', 'Brittle', false],
      ['EnemySapped', 'Sapped', false],
    ] as const) {
      if (pC[pk] || eC[ek]) {
        eleAilCount++;
        if (isFsi) fsiCount++;
      }
    }
    if (eleAilCount > 0) {
      skillDb.setMultiplier('EnemyElementalAilmentCount', eleAilCount);
      skillDb.setStat('EnemyElementalAilmentCount', eleAilCount);
      if (build.game === 'poe1' && skillDb.flag('EnemyAffectedByEleAilmentCountsAsMoving')) {
        skillDb.setCondition('EnemyMoving', true);
        groupEnemyDb.setCondition('Moving', true);
      }
    }
    if (fsiCount > 0 && skillDb.getEvalContext().multipliers.FreezeShockIgniteOnEnemy === undefined) {
      skillDb.setMultiplier('FreezeShockIgniteOnEnemy', fsiCount);
    }
  }
  // PoE 2 Minion Pact requires a sacrificeable active minion.
  // (exclude Companion/Rhoa Mount linked with Brutus' Brain or unconfigured companion mounts!)
  if (
    build.game === 'poe2' &&
    skillDb.getEvalContext().multipliers.MinionPresenceCount === undefined &&
    build.config.rawInputs?.multiplierMinionPresenceCount === undefined
  ) {
    const hasSacrificeableMinion = build.skills.some((grp) => {
      if (!grp.enabled || (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet ?? 1))) return false;
      const hasBrutusBrain = grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe2', gm.gemId);
        return Boolean(gd && /brutus'?s?\s*brain/i.test(gd.name.en));
      });
      if (hasBrutusBrain) return false;
      return grp.gems.some((gm) => {
        if (!gm.enabled) return false;
        const gd = getGemById('poe2', gm.gemId);
        if (!gd || gd.category !== 'active') return false;
        if (gd.skillData?.requiresItemSource && !gm.fromItem) {
          // Older exports also serialize a configured minion separately from
          // the item skill, which can be in another weapon set.
          return Boolean(gm.skillMinion && build.skills.some((source) =>
            source.enabled && source.source?.startsWith('Item:') && source.slot &&
            build.equipped[source.slot] && source.gems.some((granted) =>
              granted.enabled && granted.gemId === gm.gemId && granted.level === gm.level)));
        }
        const n = gd.name.en.trim().toLowerCase();
        if (n === 'rhoa mount') return false;
        const reservation = _defence.spiritReservations?.find((entry) =>
          entry.groupId === grp.id && entry.instanceId === gm.instanceId);
        if (reservation && (!reservation.activeInWeaponSet || reservation.count === 0 ||
          reservation.reserved > _defence.spirit ||
          (reservation.reserved > 0 && _defence.spiritReserved >= _defence.spirit &&
            (_defence.spiritReservations?.reduce((sum, entry) => sum + entry.reserved, 0) ?? 0) > _defence.spirit))) return false;
        const types = gd.skillTypes?.map((type) => type.toLowerCase()) ?? [];
        return !types.includes('offering') && (types.includes('createsminion') || Boolean(gd.minionBase));
      });
    });
    if (hasSacrificeableMinion) {
      skillDb.setMultiplier('MinionPresenceCount', 1);
    }
  }
  // PoE 2 Twister element conditions (`twisterLightning/Cold/Fire`) & Perfect Timing (`Snipe`)
  if (build.game === 'poe2') {
    if (build.config.rawInputs?.arcLightningInfused && !skillDb.flag('CannotConsumeInfusion')) {
      skillDb.setCondition('ArcLightningInfused', true);
    }
    const whirlwindStages = Number(build.config.rawInputs?.whirlwindStages ?? 0);
    if (Number.isFinite(whirlwindStages) && whirlwindStages > 0) {
      skillDb.setMultiplier('WhirlwindStages', whirlwindStages);
    }
    if (build.config.rawInputs?.twisterLightning) skillDb.setCondition('TwisterLightning', true);
    if (build.config.rawInputs?.twisterCold) skillDb.setCondition('TwisterCold', true);
    if (build.config.rawInputs?.twisterFire) skillDb.setCondition('TwisterFire', true);
    if (skillDb.sum('BASE', 'PerfectTimingBase', flags, kwFlags) > 0 || activeNameLower === 'snipe') {
      skillDb.setCondition('PerfectTiming', true);
    }
    const isActiveShapeshiftSkill =
      effectiveSkillTypeSet.has('bear') ||
      effectiveSkillTypeSet.has('wolf') ||
      effectiveSkillTypeSet.has('wyvern') ||
      effectiveSkillTypeSet.has('shapeshift') ||
      activeNameLower === 'maul' ||
      activeNameLower === 'rampage' ||
      activeNameLower === 'pounce' ||
      activeNameLower === 'shred' ||
      activeNameLower === 'rend' ||
      activeNameLower === 'lunar assault' ||
      activeNameLower === 'furious slam' ||
      activeNameLower === 'walking calamity' ||
      activeNameLower === 'wing blast' ||
      activeNameLower === 'demon form';
    if (build.config.rawInputs?.conditionShapeshiftToHuman && !isActiveShapeshiftSkill) {
      skillDb.setCondition('Shapeshifted', false);
    } else if (build.config.rawInputs?.conditionShapeshiftToAnimal) {
      skillDb.setCondition('Shapeshifted', true);
    }
    if (
      (effectiveSkillTypeSet.has('grenade') ||
        activeDef.tags.some((t) => t.toLowerCase() === 'grenade')) &&
      skillDb.getEvalContext().multipliers.DifferentGrenadeFired === undefined
    ) {
      skillDb.setMultiplier('DifferentGrenadeFired', 1);
    }
    // PoE 2 Berserk scales Rage Effect (`Berserk` gem grants +50..69% Rage Effect -> e.g. 52 Rage -> 90% MORE!).
    // Guard against double-counting when evaluateAurasAndWatchersEye / evaluatePersistentBuffAndStanceSkills already applied Berserk.
    const berserkGroup = build.skills.find(
      (g) =>
        g.enabled &&
        (!g.weaponSets || g.weaponSets.length === 0 || g.weaponSets.includes(build.activeWeaponSet)) &&
        g.gems.some((gm) => gm.enabled && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk'),
    );
    const berserkGem = berserkGroup?.gems.find(
      (gm) => gm.enabled && getGemById('poe2', gm.gemId)?.id === 'poe2_berserk',
    );
    if (berserkGem && (skillDb.getEvalContext().multipliers.Rage ?? 0) > 0) {
      let extraSupportLv = 0;
      const otherNonUhtredSups = berserkGroup!.gems.filter((sup) => {
        if (!sup.enabled || sup === berserkGem) return false;
        const sd = getGemById('poe2', sup.gemId);
        if (!sd || sd.category !== 'support') return false;
        const sn = sd.name.en.trim().toLowerCase();
        return sn !== "uhtred's exodus" && sn !== "uhtred's omen" && sn !== "uhtred's augury";
      }).length;
      for (const sup of berserkGroup!.gems) {
        if (!sup.enabled || sup === berserkGem) continue;
        const sd = getGemById('poe2', sup.gemId);
        if (!sd) continue;
        const sn = sd.name.en.trim().toLowerCase();
        if (sn === "uhtred's exodus" && otherNonUhtredSups === 0) extraSupportLv += 3;
        else if (sn === "uhtred's omen" && otherNonUhtredSups <= 1) extraSupportLv += 2;
        else if (sn === "uhtred's augury" && otherNonUhtredSups <= 2) extraSupportLv += 1;
      }
      const bLv = Math.min(40, Math.max(1, berserkGem.level + extraSupportLv));
      const bQual = Math.max(0, (berserkGem.quality ?? 0) + Math.floor(skillDb.sum('BASE', 'GemQuality:all') + 1e-9));
      const bDef = getGemById('poe2', berserkGem.gemId)!;
      const bCmods = resolveGemLevelEntry(bDef, bLv)?.compiledMods ?? bDef.compiledMods ?? [];
      const rawBerserkRageEff =
        (bCmods.find((m) => m.name === 'RageEffect' && typeof m.value === 'number')?.value as number | undefined) ??
        (bLv <= 30 ? 39 + bLv : 69 + Math.floor((bLv - 30) / 2));
      const desiredBerserkEff = rawBerserkRageEff + Math.floor(bQual * 0.5);
      const alreadyAppliedBerserkEff = skillDb
        .calcStat('RageEffect')
        .sources.filter((s) => s.type === 'INC' && typeof s.value === 'number' && /\bberserk\b/i.test(s.source))
        .reduce((acc, s) => acc + (s.value as number), 0);
      const missingBerserkEff = desiredBerserkEff - alreadyAppliedBerserkEff;
      if (missingBerserkEff > 0) {
        const curRage = skillDb.getEvalContext().multipliers.Rage ?? 0;
        const prevRageMore = skillDb.getEvalContext().multipliers.RageEffect ?? curRage;
        const totalRageEffInc = skillDb.sum('INC', 'RageEffect') + missingBerserkEff;
        const newRageMore = Math.floor(
          curRage * Math.max(0, 1 + totalRageEffInc / 100) * skillDb.more('RageEffect') + 1e-9,
        );
        const deltaRageMore = newRageMore - prevRageMore;
        if (deltaRageMore > 0) {
          skillDb.setMultiplier('RageEffect', newRageMore);
          skillDb.setStat('Rage', newRageMore);
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: ((100 + newRageMore) / Math.max(1, 100 + prevRageMore) - 1) * 100,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: `Berserk (Rage Effect +${missingBerserkEff}%)`,
          });
        }
      }
    }
    // PoE 2 Skill-local Shock Magnitude delta (PoB 2 CalcPerform.lua:3345-3364: max(20 * skillShockEffMult, ShockVal))
    // Note: `EnemyShockMagnitude` from compiled skill cmods (e.g. Fulminating Concoction `50% more`) routes into `groupEnemyDb`
    // because its name starts with `Enemy`, so query both `skillDb` and `groupEnemyDb` without double-counting globalDb.
    // Generic `AilmentMagnitude` applies to Shock (unlike `DamagingAilmentMagnitude`, which is Damaging Ailments only).
    if (build.config.enemyShocked) {
      const shockStatNames = ['ShockEffect', 'EnemyShockEffect', 'EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude'];
      const enemyShockStatNames = ['EnemyShockMagnitude', 'SelfShockMagnitude', 'ShockMagnitude', 'ShockEffect'];
      const shockKwFlags =
        kwFlags &
        ~(
          KeywordFlag.Poison |
          KeywordFlag.Bleed |
          KeywordFlag.Ignite |
          KeywordFlag.PhysicalDot |
          KeywordFlag.FireDot |
          KeywordFlag.ColdDot |
          KeywordFlag.LightningDot |
          KeywordFlag.ChaosDot
        );
      const skillShockEffMult =
        Math.max(
          0,
          1 +
            (skillDb.sum('INC', shockStatNames, flags, shockKwFlags) +
              groupEnemyDb.sum('INC', enemyShockStatNames, flags, shockKwFlags)) /
              100,
        ) *
        skillDb.more(shockStatNames, flags, shockKwFlags) *
        groupEnemyDb.more(enemyShockStatNames, flags, shockKwFlags);
      const shockStacksLocal = Math.max(1, Number(build.config.rawInputs?.ShockStacks ?? 1));
      const baseShockVal = Math.max(build.config.shockValue, Math.floor(20 * skillShockEffMult + 1e-9));
      const skillShockPct = Math.max(
        0,
        Math.min(100, baseShockVal * shockStacksLocal),
      );
      const prevShockPct = groupEnemyDb.getEvalContext().multipliers.ShockEffect ?? 0;
      if (skillShockPct > prevShockPct) {
        groupEnemyDb.addMod({
          name: 'DamageTaken',
          type: 'INC',
          value: skillShockPct - prevShockPct,
          flags: 0,
          keywordFlags: 0,
          source: 'Shock (Skill Magnitude Delta)',
        });
        groupEnemyDb.setMultiplier('ShockEffect', skillShockPct);
        skillDb.setMultiplier('EnemyShockEffect', skillShockPct);
        skillDb.setMultiplier('ShockEffect', skillShockPct / 5);
      }
    }
    // PoE 2 Attrition Persistent Buff: 1% more Hit Damage per 2s EnemyPresenceSeconds vs Rare/Unique, capped by AttritionMaxDamage
    const presenceSecs = Number(build.config.rawInputs?.enemyMultiplierEnemyPresenceSeconds ?? 0);
    const enemyRareOrUnique = Boolean(
      (build.config.enemyIsBoss && build.config.enemyIsBoss !== 'None') ||
        skillDb.getEvalContext().conditions.EnemyRareOrUnique ||
        groupEnemyDb.getEvalContext().conditions.RareOrUnique,
    );
    if (Number.isFinite(presenceSecs) && presenceSecs >= 2 && enemyRareOrUnique) {
      const attGem = build.skills
        .filter(
          (g) =>
            g.enabled &&
            (!g.weaponSets || g.weaponSets.length === 0 || g.weaponSets.includes(build.activeWeaponSet)),
        )
        .flatMap((g) => g.gems)
        .find((gm) => gm.enabled && getGemById('poe2', gm.gemId)?.id === 'poe2_attrition');
      if (attGem) {
        const attDef = getGemById('poe2', attGem.gemId)!;
        const attLv = Math.min(40, Math.max(1, attGem.level));
        const attCmods = resolveGemLevelEntry(attDef, attLv)?.compiledMods ?? attDef.compiledMods ?? [];
        const maxAttr =
          (attCmods.find((m) => m.name === 'Multiplier:AttritionMaxDamage' && typeof m.value === 'number')
            ?.value as number | undefined) ?? 59;
        const attrMore = Math.min(maxAttr, Math.floor(presenceSecs / 2));
        const alreadyHasAttr = skillDb
          .calcStat('Damage', flags, kwFlags)
          .sources.some((s) => s.type === 'MORE' && /attrition/i.test(s.source));
        if (attrMore > 0 && !alreadyHasAttr) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: attrMore,
            flags: 0,
            keywordFlags: KeywordFlag.Hit,
            source: 'Buff: Attrition',
          });
        }
      }
    }
  }
  // PoE 1 Skill-prefixed Custom Modifiers (`"Ice Shot has 35% more projectile damage with hits"`, etc.)
  if (build.config.customMods.trim()) {
    const baseSkillNameLower = activeNameLower.replace(/^vaal\s+/i, '');
    const matchedSkillCustomLines: string[] = [];
    for (const rawLine of build.config.customMods.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//') || line.startsWith('--')) continue;
      const mPref = line.match(/^([A-Za-z' ]+?)\s+(?:has|have|deals?|gains?)\s+(.+)$/i);
      if (!mPref) continue;
      const prefLower = mPref[1]!.trim().toLowerCase();
      if (prefLower === activeNameLower || prefLower === baseSkillNameLower) {
        matchedSkillCustomLines.push(mPref[2]!.trim());
      }
    }
    if (matchedSkillCustomLines.length > 0) {
      const parsedSkillCustom = parseModLines(matchedSkillCustomLines, 'Custom Modifiers (Skill)');
      if (parsedSkillCustom.length > 0) {
        skillDb.addMods(parsedSkillCustom);
      }
    }
  }
  // PoE 1 Momentum Support (`CalcOffence.lua:1042-1054`):
  // Honor explicit `MomentumStacks` config (clamped to `MomentumStacksMax`), otherwise use PoB's
  // average formula `min((maxMomentumStacks + extraMomentumStacks) / 2, maxMomentumStacks)`
  // (for standard non-channelling attacks: max=3, extra=1 -> average = 2 stacks).
  if (build.game === 'poe1' && compatibleSupportNames.has('momentum')) {
    const maxMomentumStacks = Math.max(
      1,
      skillDb.sum('BASE', 'MomentumStacksMax', flags, kwFlags) || 3,
    );
    const isChannellingSkill =
      effectiveSkillTypeSet.has('channelling') ||
      effectiveSkillTypeSet.has('channel') ||
      activeDef.tags.some((t) => t.toLowerCase() === 'channelling');
    const extraMomentumStacks =
      skillDb.sum('BASE', 'MomentumStacksExtra', flags, kwFlags) || (isChannellingSkill ? 0 : 1);
    const rawCfgMomentum = Number(build.config.rawInputs?.MomentumStacks);
    const momentumStacks =
      Number.isFinite(rawCfgMomentum) && build.config.rawInputs?.MomentumStacks !== undefined
        ? Math.max(0, Math.min(maxMomentumStacks, rawCfgMomentum))
        : Math.min((maxMomentumStacks + extraMomentumStacks) / 2, maxMomentumStacks);
    skillDb.setMultiplier('MomentumStacks', momentumStacks);
    skillDb.setStat('MomentumStacks', momentumStacks);
  }
  // Activate the compiled Frostbolt damage modifier for either transfigured nova.
  if (
    build.game === 'poe1' &&
    ((activeNameLower === 'ice nova of frostbolts' && build.config.rawInputs?.iceNovaCastOnFrostbolt) ||
      (activeNameLower === 'vortex of projection' && build.config.rawInputs?.vortexCastOnFrostbolt))
  ) {
    skillDb.setCondition('CastOnFrostbolt', true);
    const hasCompiledFrostboltDamage = skillDb.entriesByPrefix('Damage').some(([name, mods]) =>
      name === 'Damage' && mods.some((mod) => mod.type === 'MORE' &&
        mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'CastOnFrostbolt')));
    if (!hasCompiledFrostboltDamage) skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: 50,
      flags: 0,
      keywordFlags: 0,
      source: `${activeDef.name.en} (Cast on Frostbolt)`,
    });
  }
  // PoE 1 Delirium % enemy damage reduction (`deliriousPercentage="100Percent"` -> -80% MORE DamageTaken)
  if (build.game === 'poe1' && build.config.rawInputs?.deliriousPercentage) {
    const rawDelirium = String(build.config.rawInputs.deliriousPercentage);
    const mDel = rawDelirium.match(/(\d+)/);
    const delPct = mDel ? Math.min(100, Math.max(0, Number(mDel[1]))) : 0;
    if (delPct > 0) {
      groupEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'MORE',
        value: -Math.round(delPct * 0.8),
        flags: 0,
        keywordFlags: 0,
        source: `Delirious (${delPct}%)`,
      });
    }
  }
  // Intimidate is a non-stacking enemy debuff, supplied by Rage mastery or
  // on-hit modifiers such as Awakened Melee Physical Damage level 5+.
  if (
    build.game === 'poe1' &&
    (((skillDb.flag('EnemyIntimidatedWhileRage') || groupEnemyDb.flag('IntimidatedWhileRage')) &&
      (skillDb.getEvalContext().multipliers.Rage ?? 0) > 0) ||
      skillDb.flag('IntimidateOnHit', flags, kwFlags)) &&
    !build.config.enemyIntimidated &&
    !groupEnemyDb.getEvalContext().conditions.Intimidated
  ) {
    groupEnemyDb.addMod({
      name: 'DamageTaken',
      type: 'INC',
      value: 10,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: 'Intimidated',
    });
    groupEnemyDb.setCondition('Intimidated', true);
  }
  // PoE 1 Oscillating Sceptre / Keystone Elemental Overload (NoCritExtraDamage before crit calc; +40% MORE gated on CritInPast8Sec at line 10410)
  if (
    build.game === 'poe1' &&
    skillDb.flag('ElementalOverload', flags, kwFlags) &&
    !skillDb.flag('NeverCrit', flags, kwFlags)
  ) {
    if (!skillDb.flag('NoCritExtraDamage')) {
      skillDb.addMod({
        name: 'NoCritExtraDamage',
        type: 'FLAG',
        value: true,
        flags: 0,
        keywordFlags: 0,
        source: 'Elemental Overload',
      });
    }
  }
  if (build.game === 'poe1') {
    const shrineEffect = Math.max(0, 1 + skillDb.sum('INC', 'ShrineBuffEffect') / 100);
    if (skillDb.flag('LesserBrutalShrine')) skillDb.addMod({ name: 'Damage', type: 'INC',
      value: Math.floor(20 * shrineEffect), flags: 0, keywordFlags: 0, source: 'Lesser Brutal Shrine' });
    if (skillDb.flag('GreaterShockingShrine')) skillDb.addMod({ name: 'PhysicalDamageGainAsLightning',
      type: 'BASE', value: Math.floor(30 * shrineEffect), flags: 0, keywordFlags: 0,
      source: 'Greater Shocking Shrine' });
  }
  // PoE 1 Eye of Winter DistanceRamp (`act_int.lua:5520`: up to 200% MORE Damage at 60 * ProjectileSpeedMod distance; default 40)
  if (build.game === 'poe1' && activeNameLower.startsWith('eye of winter')) {
    const eyeRamp = skillDb.sum('BASE', 'EyeOfWinterRamp', flags, kwFlags) || 200;
    const rawDist = Number(build.config.rawInputs?.projectileDistance ?? 40);
    const effDist = Number.isFinite(rawDist) && rawDist >= 0 ? rawDist : 40;
    const projSpdMod =
      Math.max(0.1, 1 + skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags) / 100) *
      skillDb.more('ProjectileSpeed', flags, kwFlags);
    const rampPct = Math.min(1, Math.max(0, effDist / (60 * projSpdMod))) * eyeRamp;
    if (rampPct > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: rampPct,
        flags: 0,
        keywordFlags: 0,
        source: 'Skill: Eye of Winter (Distance Ramp)',
      });
    }
  }
  // PoE 1 Shroud of the Lightless / Gaze Abyss Eye Jewel count multipliers
  if (build.game === 'poe1') {
    const equippedItemIds = new Set<string>(Object.values(build.equipped).filter(Boolean) as string[]);
    for (const sockId of Object.values(build.tree.socketedJewels ?? {})) {
      if (sockId) equippedItemIds.add(sockId);
    }
    let abyssCount = 0;
    let murderousCount = 0;
    let searchingCount = 0;
    let hypnoticCount = 0;
    let ghastlyCount = 0;
    for (const [itemId, item] of Object.entries(build.items)) {
      if (equippedItemIds.size > 0 && !equippedItemIds.has(itemId)) continue;
      const bn = item.baseName.toLowerCase();
      if (/\bmurderous\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        murderousCount++;
      } else if (/\bsearching\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        searchingCount++;
      } else if (/\bhypnotic\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        hypnoticCount++;
      } else if (/\bghastly\s+eye\s+jewel\b/.test(bn)) {
        abyssCount++;
        ghastlyCount++;
      }
    }
    const mults = skillDb.getEvalContext().multipliers;
    if (abyssCount > 0 && mults.AbyssJewel === undefined) {
      skillDb.setMultiplier('AbyssJewel', abyssCount);
    }
    if (murderousCount > 0 && mults.MurderousEyeJewel === undefined) {
      skillDb.setMultiplier('MurderousEyeJewel', murderousCount);
    }
    if (searchingCount > 0 && mults.SearchingEyeJewel === undefined) {
      skillDb.setMultiplier('SearchingEyeJewel', searchingCount);
    }
    if (hypnoticCount > 0 && mults.HypnoticEyeJewel === undefined) {
      skillDb.setMultiplier('HypnoticEyeJewel', hypnoticCount);
    }
    if (ghastlyCount > 0 && mults.GhastlyEyeJewel === undefined) {
      skillDb.setMultiplier('GhastlyEyeJewel', ghastlyCount);
    }
    // PoE 1 Champion Master of Metal: populate EnemyImpaleStacks before base hit damage evaluation
    if (isAttack && mults.EnemyImpaleStacks === undefined) {
      const earlyImpaleChance = skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags);
      if (earlyImpaleChance > 0) {
        const earlyMaxImpale = 5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
        skillDb.setMultiplier('EnemyImpaleStacks', earlyMaxImpale);
      }
    }
    // PoE 1 Unnerve on Hit: 10% increased Spell Damage Taken when enemy is not already Unnerved
    if (
      !isAttack &&
      skillDb.sum('BASE', 'UnnerveOnHitChance', flags, kwFlags) > 0 &&
      !build.config.enemyUnnerved &&
      !groupEnemyDb.getEvalContext().conditions.Unnerved &&
      !skillDb.getEvalContext().conditions.EnemyUnnerved
    ) {
      groupEnemyDb.setCondition('Unnerved', true);
      skillDb.setCondition('EnemyUnnerved', true);
      groupEnemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: 10,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Unnerved (On Hit)',
      });
    }
  }
  // PoE 1 Sap of the Seasons `ManaBurn` multiplier (capped by `MaxManaBurnStacks` per CalcPerform.lua:951-957)
  if (build.game === 'poe1' && (skillDb.getEvalContext().multipliers.ManaBurn === undefined || (isAttack && build.config.rawInputs?.multiplierManaBurnStacks !== undefined))) {
    const rawManaBurn = Number(
      (isAttack ? build.config.rawInputs?.multiplierManaBurnStacks : undefined) ??
      build.config.rawInputs?.multiplierManaBurn ??
        build.config.rawInputs?.multiplierManaBurnStacks ??
        build.config.rawInputs?.manaBurnStacks ??
        build.config.rawInputs?.tinctureManaBurn ??
        0,
    );
    if (Number.isFinite(rawManaBurn) && rawManaBurn > 0) {
      const maxManaBurn = skillDb.sum('BASE', 'MaxManaBurnStacks');
      const cappedManaBurn = maxManaBurn > 0 ? Math.min(rawManaBurn, maxManaBurn) : rawManaBurn;
      skillDb.setMultiplier('ManaBurn', cappedManaBurn);
      skillDb.setMultiplier('ManaBurnStacks', cappedManaBurn);
    }
  }
  if (activePowerCharges > 0) {
    skillDb.setCondition('UsePowerCharges', true);
    skillDb.setMultiplier('PowerCharge', activePowerCharges);
    skillDb.setStat('PowerCharges', activePowerCharges);
    // Upstream PoB 2 CalcPerform.lua:939-941: RemovablePowerCharges += ExtraConsumablePowerCharges (e.g. One with the Storm)
    const extraConsumablePower =
      build.game === 'poe2'
        ? Math.max(
            0,
            skillDb.sum('BASE', 'Multiplier:ExtraConsumablePowerCharges', flags, kwFlags),
          )
        : 0;
    skillDb.setMultiplier('RemovablePowerCharge', activePowerCharges + extraConsumablePower);
    if (build.game === 'poe2') {
      const hasChargeRegulation = build.skills.some(
        (g) =>
          g.enabled &&
          g.gems.some((gm) => {
            if (!gm.enabled) return false;
            const gd = getGemById('poe2', gm.gemId);
            return Boolean(gd && gd.name.en.trim().toLowerCase() === 'charge regulation');
          }),
      );
      const hasPowerChargeConsumer =
        activeNameLower === 'flicker strike' ||
        activeNameLower === 'falling thunder' ||
        activeNameLower === 'charged staff' ||
        hasChargeRegulation ||
        build.skills.some(
          (g) =>
            g.enabled &&
            g.gems.some((gm) => {
              if (!gm.enabled) return false;
              const gd = getGemById('poe2', gm.gemId);
              if (!gd || gd.category !== 'active') return false;
              const gn = gd.name.en.trim().toLowerCase();
              return gn === 'charged staff' || gn === 'falling thunder' || gn === 'flicker strike';
            }),
        );
      if (
        hasPowerChargeConsumer &&
        (build.config.rawInputs?.conditionConsumedPowerChargeRecently ||
          activeNameLower === 'flicker strike' ||
          (hasChargeRegulation && build.config.rawInputs?.conditionConsumedPowerChargeRecently !== false))
      ) {
        skillDb.setCondition('ConsumedPowerChargeRecently', true);
      }
      if (
        hasPowerChargeConsumer &&
        (build.config.rawInputs?.conditionGainedPowerChargeRecently ||
          activeNameLower === 'flicker strike')
      ) {
        skillDb.setCondition('GainedPowerChargeRecently', true);
      }
    }
  }
  return { noSpaceSkill };
}

export interface OffenceCostAndExertionInput {
  activeLevelEntry: { baseDamage?: Partial<Record<DamageType, [number, number]>>; attackDamageMultiplierPct?: number; damageEffectivenessPct?: number; manaCost?: number; stats?: string[]; compiledMods?: CompiledGemMod[]; skillData?: Record<string, number>; } | undefined;
  activeDef: GemDefinition;
  activeLevel: number;
  build: Build;
  compatibleSupportNames: Set<string>;
  poe1SupportCostMultiplier: number;
  skillDb: ModDB;
  flags: number;
  kwFlags: number;
  isAttack: boolean;
  effectiveSkillTypeSet: Set<string>;
  _defence: CalcDefenceOutput;
  activeNameLower: string;
  activeSkillData: Record<string, string | number | boolean> | undefined;
  activeQuality: number;
  mainGroup: SkillGroup;
  baseBuses: ActorModBuses;
  isDualWield: boolean;
  mainWeaponStats: WeaponBaseStats | undefined;
  offWeaponStats: WeaponBaseStats | undefined;
  weaponStats: WeaponBaseStats | undefined;
  usePartOverride: boolean;
  resolvedPartStats: ResolvedSkillPartStats | undefined;
  groupMinionDb: ModDB;
  postUniqueRes: PostPoolUniqueResult | undefined;
  activePowerCharges: number;
}
export interface OffenceCostAndExertionResult {
  repeatCountVal: number;
  repeatQueryFlags: number;
  poe1FistOfWarHitEffect: number;
  generalsCry: { cooldown: number; warriorCount: number } | undefined;
  isExertableMelee: boolean;
  manaCost: number;
  /** Defined for continuous `ManaPerMinute` skills whose cost is per-second rather than per-use. */
  manaPerSecond?: number;
  lifePerSecond?: number;
  energyShieldPerSecond?: number;
  lifeCost: number;
  energyShieldCost?: number;
  manaPercentCost?: number;
  energyShieldPercentCost?: number;
  manaPercentPerSecond?: number;
  energyShieldPercentPerSecond?: number;
}

/**
 * PoE 2 1.0 skills whose upstream `ManaPerMinute` cost (`upfront = false` in PoB2
 * `CalcOffence.lua:2206`) was converted to per-second mana rates in `poe2-gems.json`.
 * Their cost applies continuously per second and must NOT be multiplied by skill rate again.
 */
const POE2_PER_SECOND_MANA_COST_SKILL_IDS = new Set<string>([
  'poe2_candlemakersincinerate',
  'poe2_soulextraction',
  'poe2_bladeplunge',
  'poe2_stormhunt',
  'poe2_kelarisjudgement',
  'poe2_holyflamelink',
  'poe2_cyclone',
  'poe2_liberatorschariot',
  'poe2_bladevortex',
  'poe2_maligarosextraction',
]);

/**
 * Shared upstream-aligned resource cost resolver (`CalcOffence.lua:1718-1865`)
 * used by both normal player skills and minion-summoning skills so `offence.manaCost`,
 * `offence.manaPerSecond`, and `skillDb` `ManaCost`/`LifeCost` share a single source of truth.
 */
export function computeSkillResourceCosts(input: {
  activeLevelEntry: { manaCost?: number; skillData?: Record<string, number> } | undefined;
  activeDef: GemDefinition;
  activeLevel: number;
  build: Build;
  compatibleSupportNames: Set<string>;
  poe1SupportCostMultiplier: number;
  skillDb: ModDB;
  flags: number;
  kwFlags: number;
  isAttack: boolean;
  effectiveSkillTypeSet: Set<string>;
  _defence: CalcDefenceOutput;
}): Pick<OffenceCostAndExertionResult, 'manaCost' | 'lifeCost' | 'manaPerSecond' | 'lifePerSecond' |
  'energyShieldPerSecond' | 'energyShieldCost' | 'manaPercentCost' | 'energyShieldPercentCost' |
  'manaPercentPerSecond' | 'energyShieldPercentPerSecond'> {
  const {
    activeLevelEntry, activeDef, activeLevel, build,
    compatibleSupportNames, poe1SupportCostMultiplier, skillDb, flags,
    kwFlags, isAttack, effectiveSkillTypeSet, _defence,
  } = input;
  const isPerSecondManaCost =
    build.game === 'poe2' &&
    (POE2_PER_SECOND_MANA_COST_SKILL_IDS.has(activeDef.id) ||
      Boolean(
        activeLevelEntry?.skillData?.manaCostIsPerSecond ??
          activeDef.skillData?.manaCostIsPerSecond,
      ));
  // A missing native cost table cannot receive added costs (including Archmage).
  // An explicit zero in a cost table is still a cost entry.
  const noCostTable = build.game === 'poe2' && activeLevelEntry?.manaCost === undefined &&
    (activeDef.manaCost === undefined || (activeDef.manaCost === 0 &&
      // Older compact catalogs hydrate absent entries as zero even on native triggers.
      (activeDef.skillTypes?.includes('InbuiltTrigger') || activeDef.skillTypes?.includes('Triggered')))) &&
    !isPerSecondManaCost &&
    !activeLevelEntry?.skillData?.wardCost && !activeDef.skillData?.wardCost &&
    !skillDb.sum('BASE', 'WardCost', flags, kwFlags) && skillDb.override('BaseManaCostOverride', flags, kwFlags) === null;
  if (noCostTable || skillDb.flag('HasNoCost', flags, kwFlags)) {
    return isPerSecondManaCost
      ? { manaCost: 0, manaPerSecond: 0, lifeCost: 0 }
      : { manaCost: 0, lifeCost: 0 };
  }
  const hasLevelManaCost = activeLevelEntry?.manaCost !== undefined;
  const hasOfficialLevelEntry = activeLevelEntry !== undefined;
  const isOfficialSkill = (activeDef.skillTypes?.length ?? 0) > 0;
  const baseOverride = skillDb.override('BaseManaCostOverride', flags, kwFlags);
  const rawBaseMana =
    baseOverride ??
    activeLevelEntry?.manaCost ??
    (isOfficialSkill ? (activeDef.manaCost ?? 0) : (activeDef.manaCost ?? Math.round(8 + activeLevel * 1.6)));
  // Official `poe1-gems.json` delta-compresses `levelScaling` relative to Lv.20: when an entry exists
  // for `activeLevel` with `manaCost === undefined`, its cost equals `activeDef.manaCost` (no 1.09^n fallback).
  const levelScaledMana =
    baseOverride !== null || hasLevelManaCost || hasOfficialLevelEntry || rawBaseMana === 0
      ? rawBaseMana
      : rawBaseMana * Math.pow(1.09, Math.max(0, activeLevel - 20));
  const rawSupMult = poe1SupportCostMultiplier * skillDb.more('SupportManaMultiplier', flags, kwFlags);
  // Upstream truncates the product of support cost multipliers to four decimal places.
  const supCostMult = Math.floor(rawSupMult * 10000 + 1e-9) / 10000;

  const costLifeInstead =
    skillDb.flag('BloodMagic', flags, kwFlags) ||
    skillDb.flag('CostLifeInsteadOfMana', flags, kwFlags) ||
    (build.game === 'poe1' && compatibleSupportNames.has('lifetap'));
  const costEsInstead = skillDb.flag('CostESInsteadOfManaOrLife', flags, kwFlags);
  const spellCostEsInstead = skillDb.flag('SpellCostESInsteadOfMana', flags, kwFlags) &&
    (Boolean(flags & ModFlag.Spell) || effectiveSkillTypeSet.has('spell') || activeDef.skillTypes?.includes('Spell'));
  const additionalESCostPct = Math.max(0, skillDb.sum('BASE', 'ManaCostAsEnergyShieldCost', flags, kwFlags));
  // Mysticism moves the base bucket before resource-specific cost modifiers.
  const finalCost = (base: number, resource: 'Mana' | 'ES', flat = 0, sustained = false): number => {
    let value = base;
    const apply = (mult: number) => {
      value = Math.max(0, sustained ? value * mult :
        mult < 1 ? Math.ceil(value * mult - 1e-9) : Math.floor(value * mult + 1e-9));
    };
    apply(1 + skillDb.sum('INC', [`${resource}Cost`, 'Cost', 'SkillCost'], flags, kwFlags) / 100);
    apply(skillDb.more(`${resource}Cost`, flags, kwFlags));
    apply(skillDb.more('Cost', flags, kwFlags));
    const efficiency = Math.max(0.01,
      (1 + skillDb.sum('INC', [`${resource}CostEfficiency`, 'CostEfficiency'], flags, kwFlags) / 100) *
      skillDb.more([`${resource}CostEfficiency`, 'CostEfficiency'], flags, kwFlags));
    return Math.max(0, sustained ? Math.round((value / efficiency + flat) * 10) / 10 :
      Math.round(Math.round(value / efficiency) + flat));
  };
  const finishCosts = (
    costs: {
      manaCost: number;
      lifeCost: number;
      manaPerSecond?: number;
      lifePerSecond?: number;
      energyShieldPerSecond?: number;
    },
    manaEsBase = 0,
    manaEsFlat = 0,
    manaEsRateBase = 0,
  ) => {
    const manaPercentBase = Math.max(0, skillDb.sum('BASE', 'ManaPercentCost', flags, kwFlags));
    const manaPercentRateBase = Math.max(0, skillDb.sum('BASE', 'ManaPercentPerMinuteCost', flags, kwFlags) / 60);
    const manaPercentCost = finalCost(manaPercentBase, 'Mana');
    const manaPercentPerSecond = finalCost(manaPercentRateBase, 'Mana', 0, true);
    const convert = spellCostEsInstead || costEsInstead;
    const gain = additionalESCostPct / 100;
    const esCostNoMult = skillDb.sum('BASE', 'ESCostNoMult', flags, kwFlags);
    const esFlat = skillDb.sum('BASE', 'ESCost', flags, kwFlags);
    const esFromManaBase = convert ? manaEsBase : Math.round(manaEsBase * gain);
    const esFromManaFlat = convert ? manaEsFlat : 0;
    const energyShieldCost = Math.max(
      0,
      finalCost(esCostNoMult + esFromManaBase, 'ES', esFlat + esFromManaFlat),
    );
    const esFromManaRateBase = convert ? manaEsRateBase : manaEsRateBase * gain;
    const energyShieldPerSecond = Math.max(
      0,
      Math.round(((costs.energyShieldPerSecond ?? 0) + (esFromManaRateBase > 0 ? finalCost(esFromManaRateBase, 'ES', 0, true) : 0)) * 10) / 10,
    );
    // Upstream CalcOffence.lua:2385,2499-2503 keeps direct ESPercentCost / ESPercentPerMinuteCost
    // in the post-modifier flat bucket without whole-number rounding, while Mana-derived % bases
    // pass through ES/generic cost modifiers independently of Mana-specific modifiers.
    const esPercentDirect = Math.max(0, skillDb.sum('BASE', 'ESPercentCost', flags, kwFlags));
    const esPercentFromManaBase = convert ? manaPercentBase : Math.round(manaPercentBase * gain);
    const energyShieldPercentCost = Math.max(
      0,
      (esPercentFromManaBase > 0 ? finalCost(esPercentFromManaBase, 'ES') : 0) + esPercentDirect,
    );
    const esPercentRateDirect = Math.max(0, skillDb.sum('BASE', 'ESPercentPerMinuteCost', flags, kwFlags) / 60);
    const esPercentRateFromManaBase = convert ? manaPercentRateBase : manaPercentRateBase * gain;
    const energyShieldPercentPerSecond = Math.max(
      0,
      (esPercentRateFromManaBase > 0 ? finalCost(esPercentRateFromManaBase, 'ES', 0, true) : 0) + esPercentRateDirect,
    );
    skillDb.setStat('ESCost', energyShieldCost);
    return { ...costs, manaCost: convert ? 0 : costs.manaCost,
      ...(costs.manaPerSecond !== undefined ? { manaPerSecond: convert ? 0 : costs.manaPerSecond,
        energyShieldPerSecond } : {}),
      energyShieldCost, manaPercentCost: convert ? 0 : manaPercentCost, energyShieldPercentCost,
      manaPercentPerSecond: convert ? 0 : manaPercentPerSecond, energyShieldPercentPerSecond };
  };
  const hybridLifeCostPct = Math.min(
    100,
    Math.max(
      0,
      skillDb.sum('BASE', ['HybridManaAndLifeCost_Life', 'SkillManaCostConvertToLifeCost'], flags, kwFlags),
    ),
  );
  const additionalLifeCostPct =
    Math.max(
      0,
      skillDb.sum('BASE', ['ManaCostAsLifeCost', 'BaseManaCostAsLifeCost', 'ManaCostGainAsLifeCost'], flags, kwFlags),
    ) + (skillDb.flag('SkillsGainBaseLifeCostEqualToManaCost', flags, kwFlags) ? 100 : 0);

  if (isPerSecondManaCost) {
    // ManaPerMinute has upfront=false: catalog values are already per second.
    // Flat upfront cost buckets never contribute, including after resource conversion.
    const baseRate = Math.max(0, levelScaledMana * supCostMult);
    const rateFor = (resource: 'Mana' | 'Life' | 'ES', base: number): number => {
      const inc = skillDb.sum('INC', [`${resource}Cost`, 'Cost', 'SkillCost'], flags, kwFlags);
      const more = skillDb.more(`${resource}Cost`, flags, kwFlags) * skillDb.more('Cost', flags, kwFlags);
      const efficiency = Math.max(0.01,
        (1 + skillDb.sum('INC', [`${resource}CostEfficiency`, 'CostEfficiency'], flags, kwFlags) / 100) *
        skillDb.more([`${resource}CostEfficiency`, 'CostEfficiency'], flags, kwFlags));
      return Math.round(Math.max(0, base * (1 + inc / 100) * more / efficiency) * 10) / 10;
    };
    const lifeFraction = costLifeInstead ? 1 : hybridLifeCostPct / 100;
    return finishCosts({
      manaCost: 0,
      lifeCost: 0,
      manaPerSecond: costLifeInstead || costEsInstead ? 0 : rateFor('Mana', baseRate * (1 - lifeFraction)),
      lifePerSecond: costEsInstead ? 0 : rateFor('Life', baseRate * (lifeFraction + additionalLifeCostPct / 100)),
      energyShieldPerSecond: costEsInstead ? rateFor('ES', baseRate) : 0,
    }, 0, 0, costEsInstead ? 0 : baseRate * (1 - lifeFraction));
  }

  // Unified upstream PoB 1 & PoB 2 resource cost pipeline (`CalcOffence.lua:2215-2342`)
  const hasSecondaryTriggeredTrapDetonation = (activeDef.additionalSkillTypeSets ?? []).some((profile) => {
    const types = new Set(profile.skillTypes.map((t) => t.toLowerCase()));
    return types.has('triggered') && (types.has('trapped') || types.has('triggeredbytrap'));
  });
  const isPoe2TriggeredTrapDetonation =
    build.game === 'poe2' &&
    ((effectiveSkillTypeSet.has('triggered') &&
      (effectiveSkillTypeSet.has('trapped') || effectiveSkillTypeSet.has('triggeredbytrap'))) ||
      (effectiveSkillTypeSet.has('throwstrap') && hasSecondaryTriggeredTrapDetonation));
  const baseManaTotal = isPoe2TriggeredTrapDetonation
    ? 0
    : levelScaledMana + skillDb.sum('BASE', 'ManaCostBase', flags, kwFlags);
  const manaCostNoMult = skillDb.sum('BASE', 'ManaCostNoMult', flags, kwFlags);
  const rawFinalBaseMana = Math.floor(baseManaTotal * supCostMult + 1e-9) + manaCostNoMult;
  const manaInc = skillDb.sum('INC', ['ManaCost', 'Cost', 'SkillCost'], flags, kwFlags);
  const manaMoreType = skillDb.more('ManaCost', flags, kwFlags);
  const manaMoreCost = skillDb.more('Cost', flags, kwFlags);
  const manaCostEff = Math.max(
    0.01,
    (1 + skillDb.sum('INC', ['ManaCostEfficiency', 'CostEfficiency'], flags, kwFlags) / 100) *
      skillDb.more(['ManaCostEfficiency', 'CostEfficiency'], flags, kwFlags),
  );
  const manaFlatTotal = skillDb.sum('BASE', ['ManaCost', 'Cost'], flags, kwFlags);
  let estManaCost = 0;
  if (!costLifeInstead && !costEsInstead && (rawFinalBaseMana > 0 || manaFlatTotal > 0)) {
    let c = rawFinalBaseMana;
    c =
      manaInc < 0
        ? Math.max(0, Math.ceil((1 + manaInc / 100) * c - 1e-9))
        : Math.max(0, Math.floor((1 + manaInc / 100) * c + 1e-9));
    c =
      manaMoreType < 1
        ? Math.max(0, Math.ceil(manaMoreType * c - 1e-9))
        : Math.max(0, Math.floor(manaMoreType * c + 1e-9));
    c =
      manaMoreCost < 1
        ? Math.max(0, Math.ceil(manaMoreCost * c - 1e-9))
        : Math.max(0, Math.floor(manaMoreCost * c + 1e-9));
    c = Math.max(0, Math.round(c / manaCostEff));
    c = Math.max(0, c + manaFlatTotal);
    if (hybridLifeCostPct > 0) {
      c = Math.max(0, Math.floor((1 - hybridLifeCostPct / 100) * c + 1e-9));
    }
    estManaCost = Math.max(0, Math.round(c));
  }

  const baseLifeOverride = skillDb.override('BaseLifeCostOverride', flags, kwFlags);
  const baseLifeFromGem =
    baseLifeOverride ??
    (build.game === 'poe1' ? resolvePoe1ActiveBaseLifeCost(activeDef.id, activeLevel) : undefined) ??
    (typeof activeLevelEntry?.skillData?.baseLifeCost === 'number'
      ? activeLevelEntry.skillData.baseLifeCost
      : (activeDef.skillData?.baseLifeCost ?? 0));
  const nonChanLifeCostPct =
    build.game === 'poe2' &&
    !isAttack &&
    !effectiveSkillTypeSet.has('channelling') &&
    !effectiveSkillTypeSet.has('channel')
      ? Math.max(0, skillDb.sum('BASE', 'NonChannellingSpellLifeCostPct', flags, kwFlags))
      : 0;
  const extraNonChanLifeBase =
    nonChanLifeCostPct > 0 ? Math.floor((_defence.life * nonChanLifeCostPct) / 100 + 1e-9) : 0;
  const baseLifeDirect =
    baseLifeFromGem + extraNonChanLifeBase + skillDb.sum('BASE', 'LifeCostBase', flags, kwFlags);
  const lifeCostNoMult = skillDb.sum('BASE', 'LifeCostNoMult', flags, kwFlags);
  const lifeBaseConverted = costLifeInstead
    ? rawFinalBaseMana
    : !costEsInstead && (hybridLifeCostPct > 0 || additionalLifeCostPct > 0)
      ? Math.round(
          Math.round(rawFinalBaseMana * (hybridLifeCostPct / 100)) +
            Math.floor(baseManaTotal * supCostMult + 1e-9) * (additionalLifeCostPct / 100),
        )
      : 0;
  const rawFinalBaseLife = Math.floor(baseLifeDirect * supCostMult + 1e-9) + lifeCostNoMult + lifeBaseConverted;
  const lifeInc = skillDb.sum('INC', ['LifeCost', 'Cost', 'SkillCost'], flags, kwFlags);
  const lifeMoreType = skillDb.more('LifeCost', flags, kwFlags);
  const lifeMoreCost = skillDb.more('Cost', flags, kwFlags);
  const lifeCostEff = Math.max(
    0.01,
    (1 + skillDb.sum('INC', ['LifeCostEfficiency', 'CostEfficiency'], flags, kwFlags) / 100) *
      skillDb.more(['LifeCostEfficiency', 'CostEfficiency'], flags, kwFlags),
  );
  const lifeFlatTotal =
    skillDb.sum('BASE', ['LifeCost', 'Cost'], flags, kwFlags) +
    (costLifeInstead ? Math.max(0, skillDb.sum('BASE', 'ManaCost', flags, kwFlags)) : 0) +
    (!costLifeInstead && hybridLifeCostPct > 0
      ? Math.round(Math.max(0, skillDb.sum('BASE', 'ManaCost', flags, kwFlags)) * (hybridLifeCostPct / 100))
      : 0);
  let estLifeCost = 0;
  if (!costEsInstead && (rawFinalBaseLife > 0 || lifeFlatTotal > 0)) {
    let lc = rawFinalBaseLife;
    lc =
      lifeInc < 0
        ? Math.max(0, Math.ceil((1 + lifeInc / 100) * lc - 1e-9))
        : Math.max(0, Math.floor((1 + lifeInc / 100) * lc + 1e-9));
    lc =
      lifeMoreType < 1
        ? Math.max(0, Math.ceil(lifeMoreType * lc - 1e-9))
        : Math.max(0, Math.floor(lifeMoreType * lc + 1e-9));
    lc =
      lifeMoreCost < 1
        ? Math.max(0, Math.ceil(lifeMoreCost * lc - 1e-9))
        : Math.max(0, Math.floor(lifeMoreCost * lc + 1e-9));
    lc = Math.max(0, Math.round(lc / lifeCostEff));
    estLifeCost = Math.max(0, Math.round(lc + lifeFlatTotal));
  }
  const manaEsBase = costLifeInstead && !costEsInstead ? 0 : rawFinalBaseMana * (1 - hybridLifeCostPct / 100);
  const manaEsFlat = costLifeInstead && !costEsInstead
    ? 0
    : Math.max(0, skillDb.sum('BASE', 'ManaCost', flags, kwFlags)) * (1 - hybridLifeCostPct / 100);
  return finishCosts({
    manaCost: estManaCost,
    lifeCost: estLifeCost,
  }, manaEsBase, manaEsFlat, 0);
}

export function computeOffenceCostAndExertion(input: OffenceCostAndExertionInput): OffenceCostAndExertionResult {
  const {
    activeLevelEntry, activeDef, activeLevel, build,
    compatibleSupportNames, poe1SupportCostMultiplier, skillDb, flags,
    kwFlags, isAttack, effectiveSkillTypeSet, _defence,
    activeNameLower, activeSkillData, activeQuality, mainGroup,
    baseBuses, isDualWield, mainWeaponStats, offWeaponStats,
    weaponStats, usePartOverride, resolvedPartStats, groupMinionDb,
    postUniqueRes, activePowerCharges,
  } = input;
  const generalsCryExcludedTypes = [
    'summonstotem', 'trapped', 'remotemined', 'hasreservation', 'vaal',
    'instant', 'spell', 'triggered', 'inbuilttrigger', 'ownercannotuse', 'cooldown',
  ];
  const excludedFromGeneralsCry =
    generalsCryExcludedTypes.some((t) => effectiveSkillTypeSet.has(t)) ||
    (typeof activeSkillData?.cooldown === 'number' && activeSkillData.cooldown > 0);
  const linkedGeneralsCry =
    build.game === 'poe1' && isAttack && (flags & ModFlag.Melee) !== 0 &&
    !excludedFromGeneralsCry &&
    (activeNameLower === 'blade flurry' || (!effectiveSkillTypeSet.has('channel') &&
      !activeDef.tags.some((t) => t.toLowerCase() === 'channelling')))
      ? findPoe1GeneralsCry(build, mainGroup)
      : undefined;
  let generalsCry: OffenceCostAndExertionResult['generalsCry'];
  if (linkedGeneralsCry) {
    skillDb.addMod({ name: 'HasNoCost', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: "General's Cry" });
  }
  const {
    manaCost: estManaCost,
    manaPerSecond: estManaPerSecond,
    lifePerSecond: estLifePerSecond,
    energyShieldPerSecond: estEnergyShieldPerSecond,
    energyShieldCost, energyShieldPercentCost, energyShieldPercentPerSecond,
    lifeCost: estLifeCost,
  } = computeSkillResourceCosts({
    activeLevelEntry, activeDef, activeLevel, build,
    compatibleSupportNames, poe1SupportCostMultiplier, skillDb, flags,
    kwFlags, isAttack, effectiveSkillTypeSet, _defence,
  });
  skillDb.setStat('LifeCost', estLifeCost);
  skillDb.setStat('ManaCost', estManaCost);
  if (build.game === 'poe1' && estLifeCost <= _defence.lifeUnreserved) {
    for (const type of ['Physical', 'Chaos'] as const) {
      const percent = skillDb.sum('BASE', `Added${type}DamageFromLifeCostPct`, flags, kwFlags);
      if (percent > 0) {
        const value = Math.floor(estLifeCost * percent / 100);
        skillDb.addMod({ name: `${type}Min`, type: 'BASE', value, flags: 0, keywordFlags: 0, source: 'Life Cost Added Damage' });
        skillDb.addMod({ name: `${type}Max`, type: 'BASE', value, flags: 0, keywordFlags: 0, source: 'Life Cost Added Damage' });
      }
    }
  }
  // Earthquake of Amplification: 100msEarthquakeDuration multiplier ((base + 25ms*qual) * Duration INC * Duration MORE * 10)
  if (activeNameLower === 'earthquake of amplification') {
    const baseEqDur =
      (typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.5) +
      Math.trunc(Math.max(0, activeQuality) * 25) / 1000;
    const durInc = skillDb.sum('INC', 'Duration', flags, kwFlags);
    const durMore = skillDb.more('Duration', flags, kwFlags);
    const effDur = Math.max(0, baseEqDur * Math.max(0, 1 + durInc / 100) * durMore);
    skillDb.setMultiplier('100msEarthquakeDuration', Math.floor(effDur * 10 + 1e-6));
  }

  // Ruthless Support average repeat multiplier (CalcOffence.lua:2820)
  if (build.game === 'poe1' && String(build.config.rawInputs?.ailmentMode ?? '').toUpperCase() === 'CRIT') {
    skillDb.addMod({ name: 'AilmentsOnlyFromCrit', type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
      source: 'Config: Ailment Calculation Mode' });
  }
  const ruthlessHitMult = skillDb.sum('BASE', 'RuthlessBlowHitMultiplier', flags, kwFlags);
  const ruthlessBlowPeriod = Math.max(1, skillDb.sum('BASE', 'RuthlessBlowMaxCount', flags, kwFlags) || 3);
  const usedByMirage = build.game === 'poe1' && Boolean(skillDb.getEvalContext().conditions.usedByMirage ||
    activeSkillData?.triggeredByGeneralsCry || linkedGeneralsCry);
  if (usedByMirage) skillDb.setCondition('usedByMirage', true);
  const mirageCanReachRuthless = !usedByMirage || Number(activeSkillData?.mirageUses ?? 0) > ruthlessBlowPeriod;
  if (ruthlessHitMult > 0 && mirageCanReachRuthless) {
    skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: ruthlessHitMult * Math.round(100 / ruthlessBlowPeriod) / 100,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: 'Ruthless (Average)',
    });
  }
  // The ailment pass applies RuthlessBlowAilmentMultiplier itself. Injecting
  // another Damage MORE here would apply the same bonus twice to bleeding.

  // Phase Run's secondary buff applies to self-used melee physical hits.
  if (build.game === 'poe1' && isAttack && (flags & ModFlag.Melee) !== 0 &&
      !effectiveSkillTypeSet.has('summonstotem') && !effectiveSkillTypeSet.has('totem')) {
    let phaseRunMore = 0;
    for (const group of build.skills) {
      if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
      const item = group.slot && build.equipped[group.slot] ? build.items[build.equipped[group.slot]!] : undefined;
      const rules = item ? parseSocketedGemBonuses([...item.implicits, ...item.explicits]) : [];
      for (const instance of group.gems) {
        if (!instance.enabled || instance.enableGlobal1 === false) continue;
        const def = getGemById('poe1', instance.gemId);
        if (def?.id !== 'poe1_phaserun') continue;
        const bonus = resolveGemBonuses(def, baseBuses.playerDb, rules);
        const entry = resolveGemLevelEntry(def, Math.min(40, Math.max(1, instance.level + bonus.levelBonus)));
        const physicalMore = (entry?.compiledMods ?? def.compiledMods ?? []).find((m) => m.name === 'PhysicalDamage' && m.type === 'MORE');
        if (typeof physicalMore?.value === 'number') phaseRunMore = Math.max(phaseRunMore, physicalMore.value);
      }
    }
    if (phaseRunMore > 0) {
      skillDb.addMod({ name: 'PhysicalDamage', type: 'MORE', value: phaseRunMore *
        Math.max(0, 1 + skillDb.sum('INC', 'BuffEffect') / 100) * skillDb.more('BuffEffect'),
        flags: ModFlag.Melee, keywordFlags: 0, source: 'Skill: Phase Run' });
    }
  }

  // PoE 1 Warcry Exerted Attacks (Overexertion, Intimidating Cry, Rallying Cry, War Bringer, Echoes of Creation — CalcOffence.lua:2888-2950)
  const isExertableMelee =
    build.game === 'poe1' &&
    isAttack &&
    (flags & ModFlag.Melee) !== 0 &&
    !effectiveSkillTypeSet.has('neverexertable') &&
    !effectiveSkillTypeSet.has('retaliation') &&
    !activeDef.tags.some((t) => t.toLowerCase() === 'retaliation') &&
    !Boolean(activeSkillData?.cannotBeExerted) &&
    !effectiveSkillTypeSet.has('vaal') &&
    !effectiveSkillTypeSet.has('channel') &&
    !effectiveSkillTypeSet.has('triggered') &&
    !effectiveSkillTypeSet.has('totem') &&
    !compatibleSupportNames.has('multistrike') &&
    !compatibleSupportNames.has('awakened multistrike');
  let poe1FistOfWarHitEffect = 1;
  if (isExertableMelee && !linkedGeneralsCry) {
    const exertingWarcries = new Map<string, number>();
    const warcryModeMax = Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
    // The damage pass precedes the speed pass. Use the same attack-time formula
    // here; exertions are consumed per attack, regardless of hit chance or repeats.
    const exertWeaponAps = isDualWield && mainWeaponStats && offWeaponStats
      ? 2 / (1 / Math.max(0.1, mainWeaponStats.attacksPerSecond) + 1 / Math.max(0.1, offWeaponStats.attacksPerSecond))
      : (weaponStats?.attacksPerSecond ?? 1.2);
    const exertSpeedMult = (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
      activeDef.attackSpeedMultiplier ??
      (typeof activeSkillData?.attackSpeedMultiplier === 'number' ? 1 + activeSkillData.attackSpeedMultiplier / 100 : 1);
    const exertFixedTime = activeSkillData?.attackTime ?? activeDef.skillData?.attackTime;
    const exertBaseTime = (typeof exertFixedTime === 'number' && exertFixedTime > 0
      ? exertFixedTime / 1000 / Math.max(0.05, exertSpeedMult)
      : 1 / Math.max(0.05, exertWeaponAps * exertSpeedMult)) + skillDb.sum('BASE', 'Speed', flags, kwFlags);
    const exertSpeedFlags = skillDb.flag('CastSpeedAppliesToAttackSpeed', flags, kwFlags)
      ? flags | ModFlag.Cast | ModFlag.Spell : flags;
    const exertSpeed = Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', exertSpeedFlags, kwFlags) / 100) *
      skillDb.more('Speed', exertSpeedFlags, kwFlags) / Math.max(0.1, skillDb.more('SkillAttackTime', exertSpeedFlags, kwFlags));
    const exertActionSpeed = calcActionSpeedMod(skillDb, build.game, flags, kwFlags);
    const exertAttackRate = exertActionSpeed / Math.max(0.001,
      exertBaseTime / exertSpeed + Math.max(0, skillDb.sum('BASE', 'TotalAttackTime', flags, kwFlags)));
    if (effectiveSkillTypeSet.has('slam')) {
      const fistDamage = skillDb.sum('BASE', 'FistOfWarDamageMultiplier', flags, kwFlags);
      const fistCooldown = Math.max(0.1, skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags) || 1.8);
      const fistUptime = warcryModeMax ? 1 : Math.min(1, 1 / (exertAttackRate * fistCooldown));
      poe1FistOfWarHitEffect = 1 + fistDamage / 100 * fistUptime;
    }
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      if (grp.weaponSets?.length && !grp.weaponSets.includes(build.activeWeaponSet)) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.category !== 'active') continue;
        const wn = gd.name.en.trim().toLowerCase();
        if (
          wn === 'intimidating cry' ||
          wn === 'seismic cry' ||
          wn === 'infernal cry' ||
          wn === 'ancestral cry' ||
          wn === 'rallying cry' ||
          wn === "battlemage's cry"
        ) {
          if (exertingWarcries.has(wn)) continue;
          if (wn === 'seismic cry' && !effectiveSkillTypeSet.has('slam')) continue;
          if (wn === 'ancestral cry' && !effectiveSkillTypeSet.has('meleesingletarget')) continue;
          // Warcry-local gem levels, quality and supports must not inherit the
          // main attack's support modifiers (notably attack-only cooldown mods).
          const cryDb = baseBuses.playerDb.clone();
          cryDb.setEvalContext({ ...cryDb.getEvalContext(), skillTypes: { Warcry: true, warcry: true }, socketedIn: grp.slot });
          const cryItem = grp.slot && build.equipped[grp.slot] ? build.items[build.equipped[grp.slot]!] : undefined;
          const cryItemLines = cryItem ? [...cryItem.implicits, ...cryItem.explicits] : [];
          const crySocketRules = parseSocketedGemBonuses(cryItemLines);
          const crySocketColours: string[] = cryItem?.sockets?.toUpperCase().match(/[RGBWA]/g) ?? [];
          if (cryItem && crySocketColours.length === 0) {
            const armour = cryItem.armourStats;
            let defaultColour: string | undefined;
            if (armour) {
              const values = { R: armour.armour ?? 0, G: armour.evasion ?? 0, B: armour.energyShield ?? 0 };
              const dominant = Object.entries(values).sort((a, b) => b[1] - a[1])[0]!;
              if (dominant[1] > 0) defaultColour = dominant[0];
            } else if (cryItem.weaponStats) {
              const type = cryItem.weaponStats.weaponType;
              defaultColour = /Wand|Staff/.test(type) ? 'B' : /Bow|Claw|Dagger/.test(type) ? 'G' : 'R';
            }
            if (defaultColour) crySocketColours.push(...Array<string>(6).fill(defaultColour));
          }
          const cryMatchingQuality = (def: GemDefinition, instance: GemInstance) => {
            if (instance.fromItem) return 0;
            const index = grp.gems.filter((g) => !g.fromItem).indexOf(instance);
            const colour = def.color === 'red' ? 'R' : def.color === 'green' ? 'G' : def.color === 'blue' ? 'B' : undefined;
            return colour && crySocketColours[index] === colour ? 10 : 0;
          };
          // Slot-scoped `SocketedIn` modifiers (e.g. extra cooldown uses) are stamped with `slotName`
          // in `setupCollectionRuntime.ts` and automatically evaluated against `cryDb`'s `socketedIn: grp.slot`.
          const cryBonus = resolveGemBonuses(gd, baseBuses.playerDb, crySocketRules);
          const cryLevel = Math.min(40, Math.max(1, gm.level + cryBonus.levelBonus));
          const cryEntry = resolveGemLevelEntry(gd, cryLevel);
          const cryData = { ...gd.skillData, ...cryEntry?.skillData };
          const cryMods = cryEntry?.compiledMods ?? gd.compiledMods ?? [];
          const addCryMods = (def: GemDefinition, level: number, quality: number) => {
            const entry = resolveGemLevelEntry(def, level);
            for (const mod of entry?.compiledMods ?? def.compiledMods ?? []) {
              cryDb.addMod({ ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Warcry: ${def.name.en}` });
            }
            for (const mod of def.qualityCompiledMods ?? []) {
              if (typeof mod.value !== 'number') continue;
              cryDb.addMod({ ...mod, value: Math.trunc(mod.value * quality + 1e-9), flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: `Warcry Quality: ${def.name.en}` });
            }
          };
          addCryMods(gd, cryLevel, gm.quality + cryBonus.qualityBonus + cryMatchingQuality(gd, gm));
          let autoexerted = false;
          for (const support of grp.gems) {
            if (!support.enabled) continue;
            const gemDef = getGemById('poe1', support.gemId);
            // Autoexertion's gem grants both an active reservation skill and a
            // support effect. Imported SkillGemAutoexertion resolves to the former.
            const def = gemDef?.id === 'poe1_autoexertion'
              ? getGemById('poe1', 'poe1_supportautoexertion') : gemDef;
            if (!def || def.category !== 'support') continue;
            const bonus = resolveGemBonuses(def, baseBuses.playerDb, crySocketRules);
            addCryMods(def, Math.min(40, Math.max(1, support.level + bonus.levelBonus)), support.quality + bonus.qualityBonus + cryMatchingQuality(def, support));
            if (def.name.en.toLowerCase() === 'autoexertion') autoexerted = true;
          }
          const exertMod = cryMods.find((m) => m.name.endsWith('ExertedAttacks') && typeof m.value === 'number');
          const baseExerts = typeof exertMod?.value === 'number' ? exertMod.value : 0;
          const exerts = Math.floor((baseExerts + cryDb.sum('BASE', ['ExtraExertedAttacks', 'WarcryExertCount'])) * cryDb.more(['ExtraExertedAttacks', 'WarcryExertCount']));
          if (exerts <= 0) continue;
          const cryKw = KeywordFlag.Warcry;
          const storedUses = Math.max(1, Number(cryData.storedUses ?? 1) + cryDb.sum('BASE', 'AdditionalCooldownUses', 0, cryKw));
          const baseCooldown = Number(cryData.cooldown ?? gd.cooldown ?? 8) + cryDb.sum('BASE', 'CooldownRecovery', 0, cryKw);
          let cooldown = cryDb.override('CooldownRecovery', 0, cryKw) ?? baseCooldown /
            Math.max(0.001, (1 + cryDb.sum('INC', ['CooldownRecovery', 'WarcryCooldownRecoveryRate'], 0, cryKw) / 100) * cryDb.more('CooldownRecovery', 0, cryKw));
          if (storedUses <= 1) cooldown = Math.ceil(cooldown / 0.033) * 0.033;
          const castTime = autoexerted || cryDb.flag('InstantWarcry', 0, cryKw) ? 0 : Math.max(0.033,
            (gd.castTime ?? 0.8) / Math.max(0.001, Math.max(0.001, 1 + cryDb.sum('INC', 'WarcrySpeed', 0, cryKw) / 100) * cryDb.more('WarcrySpeed', 0, cryKw) * exertActionSpeed));
          const uptime = Math.min(1, exerts * storedUses / Math.max(0.001, exertAttackRate * (cooldown + castTime)));
          exertingWarcries.set(wn, warcryModeMax ? 1 : uptime);
        }
      }
    }
    const exertCount = exertingWarcries.size;
    if (exertCount > 0) {
      const exertUptime = Math.max(...exertingWarcries.values());
      const totalExertUptime = [...exertingWarcries.values()].reduce((sum, uptime) => sum + uptime, 0);
      const incExert = skillDb.sum('INC', 'ExertIncrease', flags, kwFlags);
      if (incExert !== 0) {
        skillDb.addMod({ name: 'Damage', type: 'INC', value: incExert * exertUptime, flags: 0, keywordFlags: 0, source: 'Exerted Attacks' });
      }
      const moreExert = (skillDb.more('ExertIncrease', flags, kwFlags) - 1) * 100;
      if (moreExert !== 0) {
        skillDb.addMod({ name: 'Damage', type: 'MORE', value: moreExert * exertUptime, flags: 0, keywordFlags: 0, source: 'Exerted Attacks' });
      }
      const moreExertAtk = (skillDb.more('ExertAttackIncrease', flags, kwFlags) - 1) * 100;
      if (moreExertAtk !== 0) {
        skillDb.addMod({ name: 'Damage', type: 'MORE', value: moreExertAtk * exertUptime, flags: ModFlag.Attack, keywordFlags: 0, source: 'Exerted Attack Damage' });
      }
      const overexertPerWarcry = (skillDb.more('OverexertionExertAverageIncrease', flags, kwFlags) - 1) * 100;
      if (overexertPerWarcry > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: overexertPerWarcry * totalExertUptime,
          flags: 0,
          keywordFlags: 0,
          source: `Overexertion (${exertCount} Exerting Warcries)`,
        });
      }
      const echoesPerWarcry = (skillDb.more('EchoesExertAverageIncrease', flags, kwFlags) - 1) * 100;
      if (echoesPerWarcry > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: echoesPerWarcry * totalExertUptime,
          flags: 0,
          keywordFlags: 0,
          source: `Echoes of Creation (${exertCount} Warcries)`,
        });
      }
      if (exertingWarcries.has('intimidating cry')) {
        skillDb.addMod({
          name: 'DoubleDamageChance',
          type: 'BASE',
          value: 100 * exertingWarcries.get('intimidating cry')!,
          flags: ModFlag.Attack | ModFlag.Hit,
          keywordFlags: 0,
          source: 'Intimidating Cry (Exerted)',
        });
      }
      // A warcry may carry melee gem tags for its triggered effect. The cry itself
      // is not an attack that can consume Rallying Cry's nearby-ally exertion.
      if (exertingWarcries.has('rallying cry') && !effectiveSkillTypeSet.has('warcry')) {
        // PoB1 act_str.lua: Rallying Cry exerts for 5% MORE Attack Damage per nearby ally (max 25% at 5 allies; 0% with 0 allies)
        const rawAllies =
          build.config.rawInputs?.multiplierNearbyAlly ??
          build.config.rawInputs?.multiplierNearbyAllies ??
          build.config.rawInputs?.nearbyAllies ??
          build.config.rawInputs?.alliesInPresence ??
          skillDb.getEvalContext().multipliers.NearbyAlly;
        const nearbyAllies = Math.max(
          0,
          Math.min(
            5,
            Math.round(Number(rawAllies ?? 0) || 0),
          ),
        );
        if (nearbyAllies > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: nearbyAllies * 5 * exertingWarcries.get('rallying cry')!,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: `Rallying Cry (Exerted, ${nearbyAllies} Allies)`,
          });
        }
      }
    }
  }

  // PoE 1 General's Cry linked Mirage Warrior damage penalty (GeneralsCrySupport in act_str.lua).
  // Must be applied to `skillDb` BEFORE Hit & Bleed calculations so AverageDamage and Ailments match Mirage Warrior damage.
  // Blade Flurry is supported and channels for one second per Mirage Warrior.
  if (linkedGeneralsCry) {
    skillDb.addMod({ name: 'ForceMainHand', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: "General's Cry" });
    // Resolve the warcry as its own skill so socket bonuses, Enhance and
    // cooldown modifiers use the warcry's gem, links and SkillType context.
    const { skillDb: gcDb, activeDef: gcDef, activeLevel: gcLv, resolvedPartStats: gcPart } =
      resolveActiveSkill({
        build, baseBuses, _defence, mainGroup: linkedGeneralsCry.group,
        targetActiveInstanceId: linkedGeneralsCry.gem.instanceId,
        squireBridgedSupports: [], uniqueGearResult: undefined,
      });
    const gcFlags = gcDef?.modFlags ?? 0;
    const gcKeywords = KeywordFlag.Warcry;
    const gcData = gcPart?.skillData ?? gcDef?.skillData;
    const recovery = (1 + gcDb.sum('INC', ['CooldownRecovery', 'WarcryCooldownRecoveryRate'], gcFlags, gcKeywords) / 100) *
      gcDb.more('CooldownRecovery', gcFlags, gcKeywords);
    const cooldown = gcDb.override('CooldownRecovery', gcFlags, gcKeywords) ??
      (Number(gcData?.cooldown ?? 3) + gcDb.sum('BASE', 'CooldownRecovery', gcFlags, gcKeywords)) /
        Math.max(0.001, recovery);
    const storedUses = Number(gcData?.storedUses ?? 1) + gcDb.sum('BASE', 'AdditionalCooldownUses', gcFlags, gcKeywords);
    generalsCry = {
      cooldown: storedUses > 1 ? cooldown : Math.ceil(cooldown / 0.033) * 0.033,
      warriorCount: Math.max(1, gcDb.sum('BASE', 'GeneralsCryDoubleMaxCount', gcFlags, gcKeywords)),
    };
    const gcSupportDef = getGemById('poe1', 'poe1_generalscrysupport');
    const gcEntry = gcSupportDef && resolveGemLevelEntry(gcSupportDef, gcLv);
    const gcCmods = gcEntry?.compiledMods ?? gcSupportDef?.compiledMods ?? [];
    const gcLessDmg =
      (gcCmods.find((m) => m.name === 'Damage' && m.type === 'MORE' && typeof m.value === 'number')?.value as number | undefined) ??
      -51;
    if (gcLessDmg !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: gcLessDmg,
        flags: 0,
        keywordFlags: 0,
        source: `General's Cry (Lv.${gcLv})`,
      });
    }
    // Mirage warriors exert their own attack. Keep the scope of each modifier
    // when moving it onto damage, including conditional and ailment modifiers.
    for (const [stat, type, target] of [
      ['ExertIncrease', 'INC', 'Damage'],
      ['ExertIncrease', 'MORE', 'Damage'],
      ['ExertAttackIncrease', 'MORE', 'Damage'],
      ['OverexertionExertAverageIncrease', 'MORE', 'Damage'],
      ['ExertDoubleDamageChance', 'BASE', 'DoubleDamageChance'],
    ] as const) {
      const mods = skillDb.entriesByPrefix(stat).find(([name]) => name === stat)?.[1] ?? [];
      skillDb.addMods(mods.filter(mod => mod.type === type).map(mod => ({ ...mod, name: target })));
    }
  }

  // PoE 1 Minion Damage Applies to Player (Dominating Blow of Inspiring `250% + 2.5%*Q`, The Scourge, etc.)
  if (
    build.game === 'poe1' &&
    (skillDb.flag('MinionDamageAppliesToPlayer', flags, kwFlags) ||
      skillDb.sum('BASE', 'ImprovedMinionDamageAppliesToPlayer', flags, kwFlags) > 0 ||
      skillDb.sum('BASE', 'MinionDamageAppliesToPlayerPct', flags, kwFlags) > 0)
  ) {
    const minionDmgInc = groupMinionDb.sum('INC', 'Damage');
    if (minionDmgInc !== 0) {
      const convPct = Math.max(
        100,
        skillDb.max('ImprovedMinionDamageAppliesToPlayer', flags, kwFlags) ?? 0,
        activeDef.id === 'poe1_dominatingblowaltx' ? 250 + Math.floor(activeQuality * 2.5) : 0,
        skillDb.sum('BASE', 'ImprovedMinionDamageAppliesToPlayer', flags, kwFlags),
        skillDb.sum('BASE', 'MinionDamageAppliesToPlayerPct', flags, kwFlags),
      );
      // Spiritual Aid already mirrored 100% of Minion Damage INC into playerDb during routing
      const alreadyPct = skillDb.flag('SpiritualAid') ? 100 : 0;
      const deltaPct = Math.trunc((minionDmgInc * Math.max(0, convPct - alreadyPct)) / 100);
      if (deltaPct !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: deltaPct,
          flags: 0,
          keywordFlags: 0,
          source: `Minion Damage Applies to Player (${convPct}%)`,
        });
      }
    }
  }

  // Spell-to-attack increases use the strongest MAX modifier, not a sum.
  const hasCrownOfEyes = Boolean(postUniqueRes && postUniqueRes.crownOfEyesAttackInc !== 0);
  const retaliationSpellDamagePct = build.game === 'poe1' && effectiveSkillTypeSet.has('retaliation')
    ? skillDb.sum('BASE', 'SpellDamageAppliesToRetaliationPct', flags, kwFlags) : 0;
  const hasSpellDmgToAtk =
    isAttack &&
    (skillDb.flag('SpellDamageAppliesToAttacks', flags, kwFlags) || hasCrownOfEyes || retaliationSpellDamagePct > 0);
  if (hasSpellDmgToAtk) {
    const dbImproved = skillDb.max('ImprovedSpellDamageAppliesToAttacks', flags, kwFlags) ??
      skillDb.sum('BASE', 'ImprovedSpellDamageAppliesToAttacks', flags, kwFlags);
    const skillIntrinsicPct =
      build.game === 'poe1' && activeNameLower === 'kinetic blast'
        ? 150
        : build.game === 'poe1' && activeNameLower === 'heavy strike of trarthus'
          ? 150 + Math.max(0, activeQuality)
          : build.game === 'poe1' &&
              (activeNameLower === 'kinetic fusillade' ||
                activeNameLower === 'kinetic fusillade of detonation' ||
                activeNameLower === 'power siphon' ||
                activeNameLower === 'power siphon of the archmage' ||
                hasCrownOfEyes)
            ? 150
            : 100;
    const convPct = Math.max(100, dbImproved, skillIntrinsicPct, retaliationSpellDamagePct);
    const spellOnlyInc =
      skillDb.sum('INC', 'Damage', ModFlag.Spell, KeywordFlag.Spell) -
      skillDb.sum('INC', 'Damage', 0, 0);
    const targetBonus = Math.trunc((spellOnlyInc * convPct) / 100);
    const alreadyAdded = postUniqueRes?.crownOfEyesAttackInc ?? 0;
    const deltaBonus = targetBonus - alreadyAdded;
    if (deltaBonus !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: deltaBonus,
        flags: ModFlag.Attack,
        keywordFlags: 0,
        source: 'Spell Damage Applies to Attacks',
      });
    }
    // Prevent double-dipping Strength's PhysicalDamage bonus when Iron Will already converted Strength to Spell Damage (CalcOffence.lua:663-666)
    if (skillDb.flag('IronWill') && _defence.str >= 5) {
      const strRatio = skillDb.flag('StrDmgBonusRatioOverrideApplied')
        ? 0.3
        : getRuleset(build.game).meleePhysPctPerStrength;
      const strPhys = Math.floor(_defence.str * strRatio);
      if (strPhys > 0) {
        if ((flags & ModFlag.Melee) !== 0) {
          skillDb.addMod({
            name: 'PhysicalDamage',
            type: 'INC',
            value: -strPhys,
            flags: ModFlag.Melee,
            keywordFlags: 0,
            source: 'Iron Will (Strength Dedup)',
          });
        } else if (skillDb.flag('IronGrip') && (flags & ModFlag.Projectile) !== 0) {
          skillDb.addMod({
            name: 'PhysicalDamage',
            type: 'INC',
            value: -strPhys,
            flags: ModFlag.Attack | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Iron Will (Strength Dedup)',
          });
        }
      }
    }
  }

  // PoE 2 Vilenta's Propulsion (`CastSpeedAppliesToProjectileSpeed`, CalcOffence.lua:944-952)
  if (skillDb.flag('CastSpeedAppliesToProjectileSpeed', flags, kwFlags)) {
    const convMult =
      (skillDb.sum('BASE', 'ImprovedCastSpeedAppliesToProjectileSpeed', flags, kwFlags) || 100) / 100;
    const castOnlySpeedInc =
      skillDb.sum('INC', 'Speed', ModFlag.Cast | ModFlag.Spell, KeywordFlag.Spell) -
      skillDb.sum('INC', 'Speed', 0, 0);
    const convertedProjSpeed = castOnlySpeedInc * convMult;
    if (convertedProjSpeed !== 0) {
      skillDb.addMod({
        name: 'ProjectileSpeed',
        type: 'INC',
        value: convertedProjSpeed,
        flags: 0,
        keywordFlags: 0,
        source: 'Cast Speed Applies to Projectile Speed',
      });
    }
  }

  // PoE 2 Projectile Acceleration III (`ProjSpeedAppliesToProjectileDamage` / `ProjectileSpeedAppliesToProjectileDamage`)
  // Upstream PoB 2 CalcOffence.lua:997-1002 tabulates ProjectileSpeed with an EMPTY cfg `{}`
  // (so ModFlag.Spell-scoped Projectile Speed nodes do NOT convert to Projectile Damage).
  if (
    skillDb.flag('ProjSpeedAppliesToProjectileDamage', flags, kwFlags) ||
    skillDb.flag('ProjectileSpeedAppliesToProjectileDamage', flags, kwFlags)
  ) {
    const projSpeedInc = skillDb.sum('INC', 'ProjectileSpeed', 0, 0);
    if (projSpeedInc !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: projSpeedInc,
        flags: ModFlag.Projectile,
        keywordFlags: 0,
        source: 'Projectile Speed Applies to Projectile Damage',
      });
    }
  }

  // PoE 2 Feathered Fletching: Projectile Speed INC/RED applies to Damage with Bows (CalcOffence.lua:953-959)
  // Queries { flags = ModFlag.Bow } with keywordFlags = 0 (excluding KeywordFlag.Arrow "increased Arrow Speed")
  // and emits bor(ModFlag.Bow, ModFlag.Hit) in PoE 2 so Bow Hit Damage scales without leaking into Ailments/DoT.
  if (
    isAttack &&
    weaponStats?.weaponType === 'Bow' &&
    (skillDb.flag('ProjSpeedAppliesToBowDamage', flags, kwFlags) ||
      skillDb.flag('ProjectileSpeedAppliesToBowDamage', flags, kwFlags))
  ) {
    const projSpeedInc =
      build.game === 'poe2'
        ? skillDb.sum('INC', 'ProjectileSpeed', ModFlag.Bow | ModFlag.Projectile, 0)
        : skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags);
    if (projSpeedInc !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: projSpeedInc,
        flags: build.game === 'poe2' ? ModFlag.Bow | ModFlag.Hit : ModFlag.Bow,
        keywordFlags: 0,
        source: 'Feathered Fletching (Projectile Speed)',
      });
    }
  }

  // PoE 2 Lich Price of Power: Spells which do not already consume Power Charges
  // consume a Power Charge if able to deal 35-40% more Damage
  const alreadyConsumesPowerCharges =
    effectiveSkillTypeSet.has('skillconsumespowerchargesonuse') ||
    Boolean(activeDef.skillTypes?.some((t) => t.toLowerCase() === 'skillconsumespowerchargesonuse'));
  if (!isAttack && activePowerCharges > 0 && !alreadyConsumesPowerCharges) {
    // Ascendancy fallback and the parsed passive can both describe this same
    // charge-consuming effect; it is one bonus, not two additive bonuses.
    const priceMore = Math.max(0, ...skillDb.calcStat('PriceOfPowerSpellMore', flags, kwFlags)
      .sources.filter((mod) => mod.type === 'BASE').map((mod) => Number(mod.value)));
    if (priceMore > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: priceMore,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: 'Ascendancy: Price of Power',
      });
    }
  }

  // Multistrike / Greater Multistrike / Greater Spell Echo average repeat damage multipliers (PoB1 CalcOffence.lua:850-892)
  // Hybrid melee+projectile/area skills (Lightning Strike, Frost Blades, Molten Strike, Smite) still receive Multistrike's
  // ModFlag.Melee RepeatCount & Repeat{One,Two,Three}Damage bonuses on their projectile/area parts.
  const hasMultistrikeSupForRepeat =
    compatibleSupportNames.has('multistrike') ||
    compatibleSupportNames.has('awakened multistrike') ||
    compatibleSupportNames.has('greater multistrike');
  const repeatQueryFlags =
    isAttack && hasMultistrikeSupForRepeat && (activeDef.modFlags & ModFlag.Melee) !== 0
      ? flags | ModFlag.Melee
      : flags;
  skillDb.setCondition('averageRepeat|alwaysFinalRepeat', true);
  const repeatCountVal = Math.max(1, 1 + Math.round(skillDb.sum('BASE', 'RepeatCount', repeatQueryFlags, kwFlags)));
  if (repeatCountVal > 1 && !skillDb.flag('NoRepeatBonuses', repeatQueryFlags, kwFlags)) {
    const rFinalMore = skillDb.more('RepeatFinalDamage', repeatQueryFlags, kwFlags);
    const rFinalPct = (rFinalMore - 1) * 100;
    if (rFinalPct !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: rFinalPct / repeatCountVal,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: 'Repeat Final Damage (Average)',
      });
    }
    const rPerRepeatMore = skillDb.more('RepeatPerRepeatDamage', repeatQueryFlags, kwFlags);
    const rPerRepeatPct = (rPerRepeatMore - 1) * 100;
    if (rPerRepeatPct !== 0) {
      const avgPerRepeatMore =
        rFinalMore !== 1
          ? (((100 + (rPerRepeatPct * (repeatCountVal - 2)) / 2) * (repeatCountVal - 1) +
              (100 + rPerRepeatPct * (repeatCountVal - 1)) * rFinalMore) /
              (repeatCountVal + rFinalPct / 100)) -
            100
          : (rPerRepeatPct * (repeatCountVal - 1)) / 2;
      if (avgPerRepeatMore !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: avgPerRepeatMore,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Repeat Per Repeat Damage (Average)',
        });
      }
    }
  }
  const r1More = skillDb.more('RepeatOneDamage', repeatQueryFlags, kwFlags);
  const r2More = skillDb.more('RepeatTwoDamage', repeatQueryFlags, kwFlags);
  const r3More = skillDb.more('RepeatThreeDamage', repeatQueryFlags, kwFlags);
  if (r1More !== 1 || r2More !== 1 || r3More !== 1) {
    const hasThird = r3More !== 1 || (!(build.game === 'poe1' && isAttack) && repeatCountVal >= 4);
    const avgRepeatMult = build.game === 'poe1' && isAttack && repeatCountVal > (hasThird ? 4 : 3)
      ? (repeatCountVal + (r1More - 1) + (r2More - 1) + (r3More - 1)) / repeatCountVal
      : hasThird
      ? (1 + r1More + r2More + r3More) / 4
      : (1 + r1More + r2More) / 3;
    const pctMore = Math.round((avgRepeatMult - 1) * 10000) / 100;
    if (pctMore !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: pctMore,
        flags: ModFlag.Attack | ModFlag.Hit,
        keywordFlags: 0,
        source: 'Multistrike (Average Repeat)',
      });
    }
  }
  return {
    repeatCountVal,
    repeatQueryFlags,
    poe1FistOfWarHitEffect,
    generalsCry,
    isExertableMelee,
    manaCost: estManaCost,
    energyShieldCost, energyShieldPercentCost, energyShieldPercentPerSecond,
    ...(estManaPerSecond !== undefined ? {
      manaPerSecond: estManaPerSecond,
      lifePerSecond: estLifePerSecond,
      energyShieldPerSecond: estEnergyShieldPerSecond,
    } : {}),
    lifeCost: estLifeCost,
  };
}
