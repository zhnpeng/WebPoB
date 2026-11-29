/**
 * Stage 3 & 4 — CalcActiveSkill + CalcOffence:
 *   Resolves active skill groups, compatible supports, weapon-set & local weapon damage,
 *   hits, crit, damage conversion, ailments/DoT, totems, traps/mines, meta triggers, and minions.
 */
import {
  DAMAGE_TYPES,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type CalcOffenceOutput,
  type DamageRange,
  type DamageType,
  type GemDefinition,
  type GemInstance,
  type Item,
  type Mod,
  type PassiveNode,
} from '@webpob/core';
import {
  getBaseItemStats,
  getGemById,
  getPoe1SpectreProfile,
  getPoe2RunesData,
  getRuleset,
  getTreeForGame,
  resolveGemFromPobRef,
} from '@webpob/data';
import { computeSmallPassiveEffectMultiplier, scaleSmallPassiveMods } from './ascendancyMods.js';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import { countPoe2EquipmentAugments, resolveItemEffectiveStats } from './localItem.js';
import {
  hollowFocusTriggerRate,
  hollowResonanceTriggerRate,
  isMartialArtistSkill,
  martialArtistOption,
  type HollowBellInput,
} from './martialArtistRuntime.js';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';
import {
  collectSquireSupportsForMainHand,
  computeSkillInstanceCountMultiplier,
  evaluatePoe2AlternateQualityBuffs,
  getPoe1SpellTotemLevel,
  getPoe1TotemBaseLife,
  getPoe2SecondaryGrantedEffect,
  getPoe2SkillWeaponTypes,
  POE2_HOLLOW_PALM_PHYSICAL,
  resolveActiveSkillPartAndStats,
  resolvePoe1TotemLimit,
  resolvePoe2MetaGemGroup,
} from './multiPartAndMetaRuntime.js';
import {
  computeArchmageBonus,
  computeEffectiveEnemyResistance,
  computePoe2CritMultiplier,
  computeSkillSpecialDamage,
  getPoe2MonsterLife,
} from './offenceUpgrade.js';
import {
  poe1NearbyScorch,
  poe1SelectedMinionSkillTypes,
  resolvePoe1SelectedMinion,
} from './poe1MinionRuntime.js';
import {
  computeAuthenticAilmentAndSkillDots,
  computeMinionGroupOffence,
  computeTriggeredSkillRate,
  injectCompiledGemMods,
  resolveCompatibleSupports,
  resolvePoe2MinionProfile,
  resolvePoe2OfferingSupportEffects,
  resolvePoe2PersistentMinionTypes,
  routeModsToActorBuses,
  splitModDBIntoActorBuses,
  type ActorModBuses,
  type MinionBaseProfile,
} from './skillActorRuntime.js';
import { evaluatePoe2UnbakedSocketedRunes } from './timelessAndTattooRuntime.js';
import type { PostPoolUniqueResult, PreStatUniqueResult } from './uniqueMechanicsRuntime.js';
import {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  getActiveEquippedItems,
  getActiveWeapons,
  getLevelScalingFactor,
  mergeModDbInto,
  resolveGemLevelEntry,
  weaponTypeToModFlags,
} from './calcSharedHelpers.js';

export function computeOffence(
  build: Build,
  globalDb: ModDB,
  defence: CalcDefenceOutput,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges = 0,
  auraMinionDb?: ModDB,
  auraEnemyDb?: ModDB,
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
): CalcOffenceOutput {
  const baseBuses = splitModDBIntoActorBuses(globalDb, { game: build.game });
  if (auraMinionDb) mergeModDbInto(baseBuses.minionDb, auraMinionDb);
  if (auraEnemyDb) mergeModDbInto(baseBuses.enemyDb, auraEnemyDb);
  if (build.game === 'poe1' && !build.config.rawInputs?.conditionEnemyScorched) {
    const existingScorch = Math.max(0, ...baseBuses.enemyDb.entriesByPrefix('').flatMap(([, mods]) =>
      mods.filter((mod) => mod.type === 'BASE' && /^(?:Elemental|Fire|Cold|Lightning)Resist$/.test(mod.name) &&
        /Scorch/i.test(mod.source)).map((mod) => -Number(mod.value))));
    const scorch = Math.max(0, poe1NearbyScorch(build, globalDb, baseBuses.enemyDb) - existingScorch);
    if (scorch > 0) {
      baseBuses.enemyDb.addMod({ name: 'ElementalResist', type: 'BASE', value: -scorch,
        flags: 0, keywordFlags: 0, source: 'Nearby Scorch' });
    }
  }
  const shockOverrideVal = Math.max(0, globalDb.sum('BASE', 'ShockOverride'));
  const shockMinBase = Math.max(0, globalDb.sum('BASE', 'ShockMinimum'));
  if (build.config.enemyShocked || shockOverrideVal > 0 || shockMinBase > 0) {
    const defaultShock = build.game === 'poe2' ? 20 : 15;
    const shockEffMult =
      Math.max(
        0,
        1 +
          globalDb.sum(
            'INC',
            build.game === 'poe2'
              ? ['ShockEffect', 'EnemyShockEffect', 'EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude']
              : ['ShockEffect', 'EnemyShockEffect', 'NonDamagingAilmentEffect'],
          ) /
            100,
      ) *
      globalDb.more(
        build.game === 'poe2'
          ? ['ShockEffect', 'EnemyShockEffect', 'EnemyShockMagnitude', 'AilmentMagnitude', 'ShockMagnitude']
          : ['ShockEffect', 'EnemyShockEffect', 'NonDamagingAilmentEffect'],
      );
    // Keep potential magnitude for Lightning Conduit even without Shocked.
    const mainGroupForShock = build.skills.find(group => group.id === build.mainSkillGroupId);
    const usesTotem = build.game === 'poe1' && mainGroupForShock?.gems.some(gem => {
      const def = gem.enabled ? getGemById(build.game, gem.gemId) : undefined;
      return def?.tags.includes('totem') || def?.skillTypes?.some(type => /^(?:totem|summonsattacktotem)$/i.test(type));
    });
    const usesMinion = build.game === 'poe1' && mainGroupForShock?.gems.some(gem => {
      const definition = gem.enabled && getGemById('poe1', gem.gemId);
      return definition && (definition.minionBase || definition.skillTypes?.includes('CreatesMinion'));
    });
    const shockSocketItem = mainGroupForShock?.slot && build.items[build.equipped[mainGroupForShock.slot]!];
    const usesWeaponTrigger = build.game === 'poe1' && shockSocketItem &&
      [...shockSocketItem.implicits, ...shockSocketItem.explicits].some(line =>
        /^Trigger a Socketed (?:Lightning|Cold) Spell on (?:Melee )?(?:Critical Strike|Hit)/i.test(line));
    const scaledDefaultShock = build.config.enemyShocked
      ? build.game === 'poe2'
        ? Math.max(build.config.shockValue, Math.floor(defaultShock * shockEffMult + 1e-9))
        : build.config.shockValue > 0
          ? build.config.shockValue
          : usesTotem || usesMinion || usesWeaponTrigger ? 0 : Math.floor(defaultShock * shockEffMult + 1e-9)
      : 0;
    // Upstream PoB 1 CalcOffence.lua (Shaper of Storms): ShockMinimum (25%) scales with ShockEffect!
    const scaledShockMin = shockMinBase > 0 ? Math.floor(shockMinBase * shockEffMult + 1e-9) : 0;
    const rawShockVal = Math.max(scaledDefaultShock, shockOverrideVal, scaledShockMin);
    const shockStacks = Math.max(1, Number(build.config.rawInputs?.ShockStacks ?? 1));
    const maxShock =
      build.game === 'poe2' || shockStacks > 1
        ? 100
        : Math.min(100, 50 + Math.max(0, globalDb.sum('BASE', ['ShockMax', 'MaximumShock', 'ShockMaxEffect'])));
    if (rawShockVal > 0) {
      const effShockPct = Math.max(0, Math.min(maxShock, rawShockVal * shockStacks));
      const applyShock = build.game === 'poe2' || build.config.enemyShocked || shockOverrideVal > 0;
      if (applyShock) {
        baseBuses.playerDb.setCondition('EnemyShocked', true);
        baseBuses.enemyDb.setCondition('Shocked', true);
      }
      baseBuses.enemyDb.setMultiplier('ShockEffect', effShockPct);
      baseBuses.playerDb.setMultiplier('EnemyShockEffect', effShockPct);
      baseBuses.playerDb.setMultiplier('ShockEffect', effShockPct / 5);
      baseBuses.enemyDb.addMod({
        name: 'DamageTaken',
        type: 'INC',
        value: applyShock ? effShockPct : 0,
        flags: 0,
        keywordFlags: 0,
        source: 'Shock',
      });
      // Replica Heatshiver: Gain X% of Lightning Damage as Extra Cold Damage per Y% Shock on Enemy
      const repHsPerShock = baseBuses.playerDb.sum('BASE', 'ReplicaHeatshiverGainPerShock');
      if (build.game === 'poe1' && repHsPerShock > 0 && effShockPct > 0) {
        const gainCold = Math.floor(effShockPct * repHsPerShock + 1e-9);
        if (gainCold > 0) {
          baseBuses.playerDb.addMod({
            name: 'LightningDamageGainAsCold',
            type: 'BASE',
            value: gainCold,
            flags: 0,
            keywordFlags: 0,
            source: `Unique: Replica Heatshiver (${effShockPct}% Shock)`,
          });
        }
      }
    }
  }

  const squireEquippedList = getActiveEquippedItems(build);
  const squireBridge = collectSquireSupportsForMainHand(
    build.skills,
    squireEquippedList,
    (id) => getGemById(build.game, id),
  );

  // PoB always evaluates the selected mainSocketGroup for main skill offence even if its group enabled toggle is false
  let mainGroup =
    build.skills.find((g) => g.id === build.mainSkillGroupId) ??
    build.skills.find((g) => g.enabled);

  let mainResult = computeGroupOffence(
    build,
    baseBuses,
    defence,
    mainGroup,
    uniqueGearResult,
    activePowerCharges,
    squireBridge.bridgedSupports,
    preUniqueRes,
    postUniqueRes,
    expandPoe2LocalRunes,
  );

  if (mainResult.offence.skillType === 'None') {
    for (const candidateGrp of build.skills) {
      if (!candidateGrp.enabled || candidateGrp === mainGroup) continue;
      if (
        build.game === 'poe2' &&
        candidateGrp.weaponSets &&
        !candidateGrp.weaponSets.includes(build.activeWeaponSet)
      ) {
        continue;
      }
      const candidateRes = computeGroupOffence(
        build,
        baseBuses,
        defence,
        candidateGrp,
        uniqueGearResult,
        activePowerCharges,
        squireBridge.bridgedSupports,
        preUniqueRes,
        postUniqueRes,
        expandPoe2LocalRunes,
      );
      if (candidateRes.offence.skillType !== 'None') {
        mainGroup = candidateGrp;
        mainResult = candidateRes;
        break;
      }
    }
  }

  // Resolve trigger inputs before aggregation, independently of group order and
  // Full DPS inclusion. Bells are targets hit by the primary attack; those hits
  // are guaranteed critical hits and can therefore feed Resonance as well.
  let hollowBellInput: HollowBellInput | undefined;
  if (martialArtistOption(build, 'hollowBellsTriggerDps')) {
    const enabledGroups = build.skills.filter((group) => group.enabled &&
      (!group.weaponSets || group.weaponSets.includes(build.activeWeaponSet)));
    const containsBell = (group: Build['skills'][number] | undefined) => group?.gems.some((gem) => gem.enabled &&
      (isMartialArtistSkill(getGemById('poe2', gem.gemId), 'poe2_hollowfocus', 'HollowFocusPlayer') ||
       isMartialArtistSkill(getGemById('poe2', gem.gemId), 'poe2_hollowresonance', 'HollowResonancePlayer')));
    const evaluateGroup = (group: Build['skills'][number], input?: HollowBellInput) => computeGroupOffence(
      build, baseBuses, defence, group, uniqueGearResult, activePowerCharges,
      squireBridge.bridgedSupports, preUniqueRes, postUniqueRes, expandPoe2LocalRunes, input);
    let primary = !containsBell(mainGroup) ? mainResult : undefined;
    if (containsBell(mainGroup)) {
      for (const group of enabledGroups) {
        if (containsBell(group)) continue;
        const candidate = evaluateGroup(group);
        if ((candidate.attackHitRate ?? 0) > (primary?.attackHitRate ?? 0)) primary = candidate;
      }
    }
    hollowBellInput = {
      hitRate: primary?.attackHitRate ?? 2,
      critRate: primary?.attackCritRate ?? 0,
      focusCritRate: 0,
    };
    for (const group of enabledGroups) {
      if (!group.gems.some((gem) => gem.enabled &&
          isMartialArtistSkill(getGemById('poe2', gem.gemId), 'poe2_hollowfocus', 'HollowFocusPlayer'))) continue;
      const focus = evaluateGroup(group, hollowBellInput);
      // The input hit against the bell is guaranteed critical; the resulting
      // shockwave's accuracy must not reduce this trigger event rate.
      hollowBellInput.focusCritRate += focus.bellTriggerRate ?? 0;
    }
    if (mainGroup && containsBell(mainGroup)) mainResult = evaluateGroup(mainGroup, hollowBellInput);
  }

  // PoB-compatible Full DPS aggregation across all enabled `includeInFullDps` skill groups
  const fullDpsGroups = build.skills.filter(
    (g) =>
      g.enabled &&
      g.includeInFullDps &&
      (build.game !== 'poe2' || !g.weaponSets || g.weaponSets.includes(build.activeWeaponSet)),
  );
  if (fullDpsGroups.length > 0) {
    let sumHitAndStackDps = 0;
    let maxIgnite = 0;
    let maxBleed = 0;
    const breakdown: NonNullable<CalcOffenceOutput['fullDpsBreakdown']> = [];
    for (const grp of fullDpsGroups) {
      const res =
        grp === mainGroup
          ? mainResult
          : computeGroupOffence(
              build,
              baseBuses,
              defence,
              grp,
              uniqueGearResult,
              activePowerCharges,
              squireBridge.bridgedSupports,
              preUniqueRes,
              postUniqueRes,
              expandPoe2LocalRunes,
              hollowBellInput,
            );
      if (res.offence.skillType === 'None') continue;
      const count = Math.max(1, res.activeCount);
      const groupHit =
        res.groupStackingDps !== undefined
          ? res.groupStackingDps
          : (res.offence.hitDps + (res.offence.impaleDps ?? 0) + res.offence.poisonDps) * count;
      sumHitAndStackDps += groupHit;
      if (res.offence.igniteDps > maxIgnite) maxIgnite = res.offence.igniteDps;
      if (res.offence.bleedDps > maxBleed) maxBleed = res.offence.bleedDps;
      const contribDps =
        Math.round((groupHit + res.offence.igniteDps + res.offence.bleedDps) * 100) / 100;
      breakdown.push({
        groupId: grp.id,
        label: grp.label,
        skillName: res.offence.mainSkillName,
        count,
        dps: contribDps,
      });
    }
    if (breakdown.length > 0) {
      mainResult.offence.fullDps =
        Math.round((sumHitAndStackDps + maxIgnite + maxBleed) * 100) / 100;
      mainResult.offence.fullDpsBreakdown = breakdown;
    }
  }

  return mainResult.offence;
}

function computeGroupOffence(
  build: Build,
  baseBuses: ActorModBuses,
  _defence: CalcDefenceOutput,
  mainGroup: Build['skills'][number] | undefined,
  uniqueGearResult?: SpecialUniqueGearResult,
  activePowerCharges = 0,
  squireBridgedSupports: GemInstance[] = [],
  preUniqueRes?: PreStatUniqueResult,
  postUniqueRes?: PostPoolUniqueResult,
  expandPoe2LocalRunes?: (slot: string, item: Item) => Item,
  hollowBellInput?: HollowBellInput,
): { offence: CalcOffenceOutput; activeCount: number; groupStackingDps?: number; attackHitRate?: number; attackCritRate?: number; bellTriggerRate?: number } {
  const emptyRanges: Record<DamageType, DamageRange> = {
    Physical: { min: 0, max: 0, average: 0 },
    Lightning: { min: 0, max: 0, average: 0 },
    Cold: { min: 0, max: 0, average: 0 },
    Fire: { min: 0, max: 0, average: 0 },
    Chaos: { min: 0, max: 0, average: 0 },
  };

  if (!mainGroup) {
    return {
      activeCount: 1,
      offence: {
        mainSkillName: { en: 'No Active Skill', zh: '未选择主动技能' },
        skillType: 'None',
        damageByType: emptyRanges,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 150,
        hitChance: 100,
        effectiveCritMultiplier: 1,
        hitDps: 0,
        igniteDps: 0,
        bleedDps: 0,
        poisonDps: 0,
        totalDps: 0,
        manaCost: 0,
        manaPerSecond: 0,
      },
    };
  }

  let activeDef: GemDefinition | undefined;
  let activeBaseLevel = 20;
  let activeLevel = 20;
  let activeQuality = 0;
  let activeCount = 1;
  const skillDb = baseBuses.playerDb.clone();
  if (build.game === 'poe1') skillDb.separateInheritedDamageMultipliers();
  const groupEnemyDb = baseBuses.enemyDb.clone();
  const groupMinionDb = baseBuses.minionDb.clone();
  if (build.game === 'poe2') {
    evaluatePoe2AlternateQualityBuffs(build.skills, build.activeWeaponSet, skillDb, groupEnemyDb,
      (id) => getGemById('poe2', id));
  }

  if (build.game === 'poe2' && build.config.rawInputs?.conditionEnemyArmourBroken &&
    Number(build.config.rawInputs.multiplierArmourBreak ?? 0) < 1) {
    // The Armour Broken checkbox defaults to Fully Broken Armour; an explicit
    // positive broken amount selects partial break instead (ConfigOptions).
    skillDb.setCondition('EnemyArmourFullyBroken', true);
    groupEnemyDb.setCondition('ArmourFullyBroken', true);
  }
  if (build.game === 'poe2') {
    // Unlike PoE 1's attack-only Intimidate, PoB 2 applies its enemy damage
    // taken modifier to every damage source, including spells and ailments.
    const intimidation = groupEnemyDb.calcStat('DamageTaken', ModFlag.Attack).sources.reduce((sum, mod) =>
      sum + (mod.source === 'Intimidated' && mod.type === 'INC' && typeof mod.value === 'number' ? mod.value : 0), 0);
    if (intimidation !== 0) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: intimidation,
        flags: 0, keywordFlags: 0, source: 'PoE 2 Intimidated scope' });
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: -intimidation,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'PoE 2 Intimidated scope' });
    } else if (build.config.rawInputs?.conditionEnemyIntimidated && !build.config.enemyIntimidated) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: 10,
        flags: 0, keywordFlags: 0, source: 'PoE 2 Intimidated scope' });
    }
  }

  if (build.game === 'poe1') {
    const stationarySeconds = Number(build.config.rawInputs?.multiplierStationarySeconds ?? 0);
    skillDb.setMultiplier('GraspingVinesCount', Math.min(10, Math.max(0,
      Number(build.config.rawInputs?.multiplierGraspingVinesCount ?? stationarySeconds * 2))));
    if (build.config.rawInputs?.warcryPower === undefined && skillDb.getEvalContext().stats.WarcryPower === 20) {
      // PoB's unconfigured warcry buff uses its capped 25 power. The shared
      // defence pass uses boss power, so correct the offensive Infernal buff.
      for (const [, mods] of skillDb.entriesByPrefix('PhysicalDamageGainAsFire')) {
        for (let index = 0; index < mods.length; index++) {
          const mod = mods[index]!;
          if (mod.source === 'Skill: Infernal Cry' && mod.type === 'BASE' && typeof mod.value === 'number') {
            mods[index] = { ...mod, value: Math.floor(mod.value * 25 / 20) };
          }
        }
      }
    }
    if (build.config.rawInputs?.buffConvergence !== true && build.config.rawInputs?.conditionConvergence !== true) {
      for (const [, mods] of skillDb.entriesByPrefix('ElementalDamage')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (mods[index]!.source === 'Ascendancy: Heart of Destruction') mods.splice(index, 1);
        }
      }
    }
    if (skillDb.flag('HasAspectOfSolaris')) {
      const stacks = Math.max(0, Math.min(5, Number(build.config.rawInputs?.aspectOfSolarisSunscaldStacks ?? 5)));
      const effect = 15 * stacks;
      for (const element of ['Fire', 'Cold', 'Lightning']) {
        const name = `${element}Resist`;
        const exposure = groupEnemyDb.calcStat(name).sources.filter(mod => /Exposure/i.test(mod.source) &&
          mod.type === 'BASE' && typeof mod.value === 'number').reduce((sum, mod) => sum + Number(mod.value), 0);
        if (exposure < 0) groupEnemyDb.addMod({ name, type: 'BASE', value: -Math.floor(-exposure * effect / 100),
          flags: 0, keywordFlags: 0, source: 'Aspect of Solaris exposure effect' });
      }
    }
    // Affliction charms are inactive in the current PoB 1 ruleset, including
    // obsolete exports that place their item IDs in tree jewel sockets.
    const inactiveCharmSources = Object.entries(build.tree.socketedJewels ?? {}).flatMap(([node, id]) =>
      /\b(?:Ursine|Corvine|Lupine) Charm\b/i.test(build.items[id]?.baseName ?? '') ? [`Jewel (${node}):`] : []);
    for (const [, mods] of skillDb.entriesByPrefix('')) {
      for (let index = mods.length - 1; index >= 0; index--) {
        if (/^Item \(Charm \d+\):/.test(mods[index]!.source) ||
            inactiveCharmSources.some(source => mods[index]!.source.startsWith(source))) mods.splice(index, 1);
      }
    }
    if (skillDb.flag('RamakoDotFireRes') && !skillDb.getEvalContext().conditions.Stationary) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('FireResistDotOverride')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (mods[index]!.type === 'OVERRIDE') mods.splice(index, 1);
        }
      }
    }
    const ashMods = groupEnemyDb.entriesByPrefix('FireDamageTaken').flatMap(([, mods]) => mods);
    if (ashMods.some(mod => /Covered in Ash/i.test(mod.source) && mod.source !== 'Covered in Ash')) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('FireDamageTaken')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (mods[index]!.source === 'Covered in Ash') mods.splice(index, 1);
        }
      }
    }
    // Modern PoE 1 bosses do not reduce Temporal Chains debuff expiration.
    for (const [, mods] of groupEnemyDb.entriesByPrefix('BuffExpireFaster')) {
      for (let index = mods.length - 1; index >= 0; index--) {
        if (mods[index]!.source === 'Temporal Chains (Boss Curse Effect)') mods.splice(index, 1);
      }
    }
    const enabledDefinitions = build.skills.filter(group => group.enabled).flatMap(group =>
      group.gems.filter(gem => gem.enabled).map(gem => getGemById('poe1', gem.gemId)));
    if (enabledDefinitions.some(def => def?.name.en === 'Pride')) skillDb.setCondition('AffectedByPride', true);
    const golems = enabledDefinitions.filter((def): def is GemDefinition =>
      Boolean(def && def.category === 'active' && def.tags.some(tag => /^golem$/i.test(tag))));
    const golemBase = Math.max(1, ...golems.map(def => Math.max(0,
      ...(def.compiledMods ?? []).filter(mod => mod.name === 'ActiveGolemLimit' &&
        mod.type === 'BASE' && typeof mod.value === 'number').map(mod => Number(mod.value)))));
    const golemLimit = Math.max(0, Math.floor((golemBase + skillDb.sum('BASE', 'ActiveGolemLimit')) *
      skillDb.more('ActiveGolemLimit')));
    skillDb.setStat('ActiveGolemLimit', golemLimit);
    if (golems.length) skillDb.setMultiplier('ActiveGolem', golemLimit);
    const haveMinionSkill = enabledDefinitions.some(def => def &&
      (def.minionBase || def.skillTypes?.some(type => /^(CreatesMinion|Minion)$/i.test(type))));
    if (haveMinionSkill && build.config.rawInputs?.conditionUsedMinionSkillRecently !== false) {
      skillDb.setCondition('UsedMinionSkillRecently', true);
      groupMinionDb.setCondition('UsedMinionSkillRecently', true);
    }
    const haveTotemSkill = enabledDefinitions.some(def => def &&
      (def.tags.some(tag => /totem/i.test(tag)) || def.skillTypes?.some(type => /SummonsTotem/i.test(type))));
    const havePermanentMinion = enabledDefinitions.some(def => def &&
      !def.tags.some(tag => /^(duration|vaal)$/i.test(tag)) &&
      (def.minionBase || def.skillTypes?.some(type => /^CreatesMinion$/i.test(type))));
    if (havePermanentMinion) {
      skillDb.setMultiplier('PermanentMinion', Math.max(1,
        skillDb.getEvalContext().multipliers.NonVaalSummonedMinion ?? 0));
    }
    if (haveTotemSkill) {
      skillDb.setCondition('HaveTotem', true);
      if (build.config.rawInputs?.conditionSummonedTotemRecently !== false) skillDb.setCondition('SummonedTotemRecently', true);
    }
  }

  // Resolve slot item for PoE 1 matching socket quality bonus (`CalcSetup.lua:19-31`), Dialla's Malefaction,
  // `+N to Level/Quality of Socketed Gems`, and item-granted `Socketed Gems are Supported by Level X ...` pseudo-links
  const slotItem =
    mainGroup.slot && build.equipped[mainGroup.slot]
      ? build.items[build.equipped[mainGroup.slot]!]
      : undefined;
  const socketedRules = slotItem
    ? parseSocketedGemBonuses([...slotItem.implicits, ...slotItem.explicits])
    : [];
  const slotSocketColors: string[] = [];
  let slotAlwaysMatchesSocketColor = false;
  let isDiallasMalefaction = false;
  if (build.game === 'poe1' && slotItem) {
    isDiallasMalefaction = [...slotItem.implicits, ...slotItem.explicits].some((line) =>
      /^Gems Socketed in Red Sockets have \+\d+ to Level$/i.test(line));
    // Note: "Gems can be Socketed in this Item ignoring Socket Colour" (Dialla's Malefaction) allows
    // off-colour socketing but does NOT grant +10% matching-colour socket quality to mismatched colours.
    if (slotItem.sockets) {
      for (const ch of slotItem.sockets.toUpperCase()) {
        if (ch === 'R' || ch === 'G' || ch === 'B' || ch === 'W' || ch === 'A') {
          slotSocketColors.push(ch);
        }
      }
    } else {
      // Official PoB1 Item.lua:1533: items without explicit Sockets default to `socketLimit` sockets of dominant base colour
      let defaultCol: string | null = null;
      if (slotItem.armourStats) {
        const a = slotItem.armourStats.armour ?? 0;
        const e = slotItem.armourStats.evasion ?? 0;
        const es = slotItem.armourStats.energyShield ?? 0;
        if (a >= e && a >= es && a > 0) defaultCol = 'R';
        else if (e >= a && e >= es && e > 0) defaultCol = 'G';
        else if (es > 0) defaultCol = 'B';
      } else if (slotItem.weaponStats) {
        const wt = slotItem.weaponStats.weaponType;
        if (wt === 'Wand' || wt === 'Staff') defaultCol = 'B';
        else if (wt === 'Bow' || wt === 'Claw' || wt === 'Dagger') defaultCol = 'G';
        else defaultCol = 'R';
      }
      if (defaultCol) {
        for (let i = 0; i < 6; i++) slotSocketColors.push(defaultCol);
      }
    }
  }
  const gemSocketColorByInstance = new Map<string, string>();
  if (build.game === 'poe1' && slotSocketColors.length > 0) {
    const socketGroups = mainGroup.gems.some(gem => gem.fromItem)
      ? build.skills.filter(group => group.enabled && group.slot === mainGroup.slot)
      : [mainGroup];
    let sockCursor = 0;
    for (const group of socketGroups) {
      for (const gm of group.gems) {
        if (gm.fromItem) continue;
        const col = slotSocketColors[sockCursor];
        if (col) gemSocketColorByInstance.set(gm.instanceId, col);
        sockCursor++;
      }
    }
  }
  const consumeMatchingSocketBonus = (
    def: GemDefinition,
    gemInstanceId?: string,
  ): { qualBonus: number; diallaLevelBonus: number; diallaQualBonus: number } => {
    if (build.game !== 'poe1' || !slotItem || slotSocketColors.length === 0) {
      return { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 };
    }
    const colorKey = def.color === 'red' ? 'R' : def.color === 'green' ? 'G' : def.color === 'blue' ? 'B' : null;
    const sockCol = gemInstanceId ? gemSocketColorByInstance.get(gemInstanceId) : undefined;
    // Official PoB1 CalcSetup.lua:19-31: matching socket quality ONLY on explicit R/G/B match (NEVER White unless colourAlwaysMatches)
    let qualBonus = 0;
    if (slotAlwaysMatchesSocketColor || (colorKey && sockCol === colorKey)) {
      qualBonus = 10;
    }
    let diallaLevelBonus = 0;
    let diallaQualBonus = 0;
    if (isDiallasMalefaction) {
      let redLv = 2;
      let greenQual = 30;
      for (const rawL of [...slotItem.implicits, ...slotItem.explicits]) {
        const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
        const mRed = cl.match(/^Gems Socketed in Red Sockets have \+(\d+) to Level$/i);
        if (mRed) redLv = Number(mRed[1]);
        const mGreen = cl.match(/^Gems Socketed in Green Sockets have \+(\d+)% Quality$/i);
        if (mGreen) greenQual = Number(mGreen[1]);
      }
      if (sockCol === 'R' || (!sockCol && colorKey === 'R')) {
        diallaLevelBonus = redLv;
      } else if (sockCol === 'G' || (!sockCol && colorKey === 'G')) {
        diallaQualBonus = greenQual;
      }
    }
    return { qualBonus, diallaLevelBonus, diallaQualBonus };
  };

  const applyGemQualityStats = (
    def: GemDefinition,
    rawQuality: number,
    sourcePrefix: string,
    extraSocketBonus = 0,
    overrideBaseCmods?: GemDefinition['compiledMods'],
    mirrorQualityToMinion = false,
  ) => {
    const effectiveQuality = rawQuality + extraSocketBonus;
    if (effectiveQuality <= 0) return effectiveQuality;
    if (def.qualityCompiledMods && def.qualityCompiledMods.length > 0) {
      const baseCmods = overrideBaseCmods ?? def.compiledMods ?? [];
      const scaledQMods = def.qualityCompiledMods
        .map((qm) => {
          if (build.game === 'poe1' && sourcePrefix === 'Skill' && overrideBaseCmods) {
            qm = { ...qm, tags: qm.tags?.map((tag) =>
              (tag.type === 'Multiplier' && tag.var === 'ShockEffect') ||
              (tag.type === 'PerStat' && tag.stat === 'ShockEffect' && tag.div === 5)
                ? { type: 'PerStat' as const, stat: 'EnemyShockEffect', div: 5 } : tag) };
          }
          if (typeof qm.value === 'number') {
            const v = Math.trunc(qm.value * effectiveQuality + Math.sign(qm.value) * 1e-9);
            if (v === 0) return null;
            // Upstream PoB sums qualityStats into matching same-gem constantStats/levelStats before converting to MORE
            // (applies across PoE 1 & PoE 2, Skill & Support gems, positive & negative quality deltas, with matching tags).
            if (qm.type === 'MORE') {
              const qmTagsKey = JSON.stringify(qm.tags ?? []);
              const matchingBase = baseCmods.find(
                (bm) =>
                  bm.name === qm.name &&
                  bm.type === 'MORE' &&
                  typeof bm.value === 'number' &&
                  bm.value !== 0 &&
                  100 + bm.value > 0 &&
                  100 + bm.value + v > 0 &&
                  ((bm.flags ?? 0) === (qm.flags ?? 0) || def.id === 'poe1_moltenstrike') &&
                  ((bm.keywordFlags ?? 0) === (qm.keywordFlags ?? 0) || def.id === 'poe1_moltenstrike') &&
                  JSON.stringify(bm.tags ?? []) === qmTagsKey,
              );
              if (matchingBase && typeof matchingBase.value === 'number') {
                if (build.game === 'poe1' && sourcePrefix === 'Skill' && overrideBaseCmods &&
                    matchingBase.tags?.some((tag) => tag.type === 'Multiplier' || tag.type === 'PerStat')) {
                  // Active cmods are copied for this calculation. Merge before
                  // dynamic stack scaling: (base + quality) * stacks, rather
                  // than multiplying independently scaled MORE modifiers.
                  matchingBase.value += v;
                  return null;
                }
                const effRelMore = ((100 + matchingBase.value + v) / (100 + matchingBase.value) - 1) * 100;
                return { ...qm, value: effRelMore };
              }
            }
            return { ...qm, value: v };
          }
          return qm;
        })
        .filter((m): m is NonNullable<typeof m> => m !== null);
      if (scaledQMods.length > 0) {
        injectCompiledGemMods(
          skillDb,
          groupEnemyDb,
          groupMinionDb,
          scaledQMods,
          `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`,
          { game: build.game },
        );
        if (build.game === 'poe1' && sourcePrefix === 'Support' && mirrorQualityToMinion) {
          injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, scaledQMods.filter((mod) =>
            (!mod.target || mod.target === 'skill') &&
            /^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(mod.name)
          ).map((mod) => ({ ...mod, target: 'minion' as const })),
          `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`, { game: build.game });
        }
      }
    } else if (def.qualityStats) {
      for (const qs of def.qualityStats) {
        const val = Math.trunc(effectiveQuality * qs.perQuality);
        if (val !== 0) {
          const line = qs.template.replace('{v}', String(val));
          routeModsToActorBuses(
            { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
            parseModLines([line], `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`),
            { game: build.game },
          );
        }
      }
    } else if (build.game === 'poe1' && def.category === 'active' && rawQuality > 0 && !(def.compiledMods && def.compiledMods.length > 0)) {
      // Fallback for uncurated PoE 1 active gems without explicit qualityStats
      const val = Math.trunc(rawQuality * 0.5);
      if (val > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: val,
          flags: 0,
          keywordFlags: 0,
          source: `${def.name.en} Quality`,
        });
      }
    }
    return effectiveQuality;
  };

  const activeCandidates: Array<{ inst: GemInstance; def: GemDefinition; fromVaalGem?: boolean }> = [];
  const supportCandidates: Array<{ gem: GemDefinition; instance: GemInstance; enabled: boolean; preScaledBySquire?: boolean }> = [];

  for (const gemInst of mainGroup.gems) {
    if (!gemInst.enabled) continue;
    let def = getGemById(build.game, gemInst.gemId);
    if (!def) continue;
    const minionSkillTypes = build.game === 'poe1' ? poe1SelectedMinionSkillTypes(gemInst) : undefined;
    if (minionSkillTypes) def = { ...def, minionSkillTypes };
    const isDamagingMineSkill =
      def.tags.some((t) => t.toLowerCase() === 'mine') ||
      (def.skillTypes ?? []).some((t) => {
        const tl = t.toLowerCase();
        return tl === 'remotemined' || tl === 'mine';
      });
    if (def.category === 'active' && (build.game === 'poe1' || !def.isAuraOrBuff || isDamagingMineSkill ||
      (martialArtistOption(build, 'hollowBellsTriggerDps') && isMartialArtistSkill(def, 'poe2_hollowfocus', 'HollowFocusPlayer')) ||
      (build.game === 'poe2' && Boolean(resolvePoe2MinionProfile(gemInst, def.minionBase))))) {
      if (build.game === 'poe1' && /^Vaal\s+/i.test(def.name.en)) {
        // In PoB 1 Data/Gems.lua, Vaal gems expose [1] Vaal <Skill> (enableGlobal1) and [2] Base <Skill> (enableGlobal2)
        // Keep `baseDef` free of `'vaal'` so Multistrike / Spell Echo / Warcry Exertion are NOT falsely excluded!
        const baseName = def.name.en
          .replace(/^Vaal\s+Domination(?=\s+of\b|$)/i, 'Dominating Blow')
          .replace(/^Vaal\s+/i, '')
          .trim();
        const slug = `poe1_${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
        const baseDef =
          getGemById('poe1', slug) ?? resolveGemFromPobRef('poe1', { nameSpec: baseName });
        if (baseDef && baseDef.id !== def.id) {
          if (gemInst.enableGlobal1 !== false) {
            activeCandidates.push({ inst: gemInst, def, fromVaalGem: true });
          }
          if (gemInst.enableGlobal2 !== false) {
            activeCandidates.push({ inst: gemInst, def: baseDef, fromVaalGem: true });
          }
          if (gemInst.enableGlobal1 === false && gemInst.enableGlobal2 === false) {
            activeCandidates.push({ inst: gemInst, def: baseDef, fromVaalGem: true });
          }
          continue;
        }
      }
      activeCandidates.push({ inst: gemInst, def });
      const secondary = getPoe2SecondaryGrantedEffect(def, (id) => getGemById(build.game, id));
      if (secondary) activeCandidates.push({ inst: secondary.id === 'poe2_defaultunarmedattack'
        ? { ...gemInst, level: 1, quality: 0, fromItem: true } : gemInst, def: secondary });
    } else if (def.category === 'support') {
      supportCandidates.push({ gem: def, instance: gemInst, enabled: true });
      const secondary = getPoe2SecondaryGrantedEffect(def, (id) => getGemById(build.game, id));
      if (secondary) {
        const parent = activeCandidates.find((candidate) => candidate.def.category === 'active');
        const parentBonus = parent ? resolveGemBonuses(parent.def, baseBuses.playerDb, socketedRules).levelBonus : 0;
        activeCandidates.push({ inst: { ...gemInst, level: parent ? parent.inst.level + parentBonus : gemInst.level,
          fromItem: true }, def: secondary });
      }
      // PoE 1 support gems that also grant a triggered active skill (e.g. Shockwave Support, Void Shockwave Support)
      if (build.game === 'poe1' && def.tags.includes('grants_active_skill')) {
        const grantedActiveId =
          def.id === 'poe1_supportshockwave'
            ? 'poe1_supportbluntweaponshockwave'
            : def.id === 'poe1_supportvoidshockwave'
              ? 'poe1_triggeredsupportvoidshockwave'
              : def.id === 'poe1_supportwindburst'
                ? 'poe1_triggeredsupportwindburst'
              : undefined;
        const grantedDef = grantedActiveId ? getGemById('poe1', grantedActiveId) : undefined;
        if (grantedDef) {
          activeCandidates.push({ inst: gemInst, def: grantedDef });
        }
      }
    }
  }
  // Item-granted skills inherit supports socketed in their granting item.
  if (build.game === 'poe1' && mainGroup.slot &&
      (mainGroup.source?.startsWith('Item:') || activeCandidates.some(candidate => candidate.inst.fromItem))) {
    const existing = new Set(supportCandidates.map(candidate => candidate.gem.id));
    for (const group of build.skills) {
      if (!group.enabled || group.id === mainGroup.id || group.slot !== mainGroup.slot) continue;
      for (const instance of group.gems) {
        if (!instance.enabled) continue;
        const gem = getGemById('poe1', instance.gemId);
        if (gem?.category !== 'support' || existing.has(gem.id)) continue;
        existing.add(gem.id);
        supportCandidates.push({ gem, instance, enabled: true });
      }
    }
  }
  if (build.game === 'poe1' && mainGroup.slot === 'Body Armour' && skillDb.flag('AmuletSupportsBodyArmour')) {
    const existing = new Set(supportCandidates.map(candidate => candidate.gem.id));
    for (const group of build.skills) {
      if (!group.enabled || group.slot !== 'Amulet') continue;
      for (const instance of group.gems) {
        const gem = instance.enabled ? getGemById('poe1', instance.gemId) : undefined;
        if (!gem || gem.category !== 'support' || existing.has(gem.id)) continue;
        existing.add(gem.id);
        supportCandidates.push({ gem, instance, enabled: true, preScaledBySquire: true });
      }
    }
  }
  // Merge The Squire off-hand supports into Weapon 1 skill groups
  if (build.game === 'poe1' && mainGroup.slot && activeCandidates.some((candidate) =>
    candidate.inst.fromItem && (candidate.def.modFlags & ModFlag.Attack) !== 0)) {
    const supportIds = new Set(supportCandidates.map((entry) => entry.gem.id));
    for (const group of build.skills) {
      if (!group.enabled || group.id === mainGroup.id || group.slot !== mainGroup.slot) continue;
      for (const instance of group.gems) {
        if (!instance.enabled) continue;
        const gem = getGemById('poe1', instance.gemId);
        if (gem?.category !== 'support' || supportIds.has(gem.id)) continue;
        supportIds.add(gem.id);
        supportCandidates.push({ gem, instance, enabled: true });
      }
    }
  }
  if (mainGroup.slot === 'Weapon 1' && squireBridgedSupports.length > 0) {
    for (const bridgedInst of squireBridgedSupports) {
      const def = getGemById(build.game, bridgedInst.gemId);
      if (def && def.category === 'support') {
        supportCandidates.push({
          gem: def,
          instance: bridgedInst,
          enabled: true,
          preScaledBySquire: true,
        });
      }
    }
  }
  // Instantiate PoE 1 item-granted pseudo-link supports (`Socketed Gems are Supported by Level X <Support>`)
  if (build.game === 'poe1' && slotItem) {
    const existingSupIds = new Set(supportCandidates.map((s) => s.gem.id));
    for (const rawLine of [...slotItem.implicits, ...slotItem.explicits]) {
      const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
      const mSup = clean.match(/^Socketed Gems are Supported by Level (\d+) (.+)$/i);
      if (!mSup) continue;
      const supLevel = Math.max(1, Math.min(40, Number(mSup[1])));
      const supName = mSup[2]!.trim().replace(/\s+Support$/i, '');
      const supDef = resolveGemFromPobRef('poe1', { nameSpec: supName });
      if (supDef && supDef.category === 'support' && !existingSupIds.has(supDef.id)) {
        existingSupIds.add(supDef.id);
        supportCandidates.push({
          gem: supDef,
          instance: {
            instanceId: `item_sup_${slotItem.id}_${supDef.id}`,
            gemId: supDef.id,
            level: supLevel,
            quality: 0,
            enabled: true,
            fromItem: true,
          },
          enabled: true,
          preScaledBySquire: true,
        });
      }
    }
  }

  // Detect PoE 2 Meta Gem wrapper groups (`Cast on Critical`, `Cast on Shock`, `Cast on Freeze`, `Elemental Invocation`, etc.)
  const poe2MetaResolution =
    build.game === 'poe2'
      ? resolvePoe2MetaGemGroup(mainGroup, (id) => getGemById(build.game, id))
      : null;

  let triggerAttackDef: GemDefinition | undefined;
  let chosenActiveInst: GemInstance | undefined;
  let resolvedPartStats: ReturnType<typeof resolveActiveSkillPartAndStats> | undefined;
  const compatibleSupportNames = new Set<string>();
  const supportEffectiveLevels = new Map<string, number>();
  let poe1SupportCostMultiplier = 1;
  let effectiveSkillTypeSet = new Set<string>();

  // Tree-granted supports (for example Tukohama) support attacks socketed in
  // the specified equipment slot, including when a disabled copy is present.
  if (build.game === 'poe1' && mainGroup.slot && activeCandidates.some((candidate) =>
    (candidate.def.modFlags & ModFlag.Attack) !== 0)) {
    for (const [name] of skillDb.entriesByPrefix(`ExtraSupport:${mainGroup.slot}:`)) {
      const level = skillDb.sum('BASE', name);
      const supportName = name.slice(`ExtraSupport:${mainGroup.slot}:`.length);
      const definition = resolveGemFromPobRef('poe1', { nameSpec: supportName });
      if (level <= 0 || definition?.category !== 'support') continue;
      const existing = supportCandidates.find((candidate) => candidate.gem.id === definition.id);
      if (existing && existing.instance.level >= level) continue;
      if (existing) supportCandidates.splice(supportCandidates.indexOf(existing), 1);
      supportCandidates.push({ gem: definition, enabled: true, instance: {
        instanceId: `tree-support-${definition.id}`, gemId: definition.id,
        level, quality: 0, enabled: true, fromItem: true,
      } });
    }
  }

  const effectiveActiveCandidates =
    poe2MetaResolution?.isMetaGroup && poe2MetaResolution.payloadActives.length > 0
      ? poe2MetaResolution.payloadActives
      : activeCandidates;

  if (effectiveActiveCandidates.length > 0) {
    const pickIdx = Math.max(
      0,
      Math.min(effectiveActiveCandidates.length - 1, (mainGroup.mainActiveSkillIndex ?? 1) - 1),
    );
    let chosen = effectiveActiveCandidates[pickIdx]!;
    if (martialArtistOption(build, 'hollowBellsTriggerDps') &&
        isMartialArtistSkill(chosen.def, 'poe2_hollowfocus', 'HollowFocusPlayer')) {
      chosen = { ...chosen, inst: { ...chosen.inst, skillPart: 2, statSetIndex: 2 } };
    }
    if (build.game === 'poe1' && chosen.def.tags.some(tag => tag.toLowerCase() === 'aura') &&
        !(chosen.def.skillTypes ?? []).some(type => /^(Damage|DamageOverTime)$/i.test(type))) {
      // PoB falls back to the weapon's default attack when the selected entry
      // only supplies an aura and has no offensive active effect.
      chosen = { ...chosen, def: { ...chosen.def, id: 'poe1_defaultattack',
        name: { en: 'Default Attack', zh: '默认攻击' }, tags: ['attack'],
        modFlags: ModFlag.Attack, keywordFlags: KeywordFlag.Attack,
        skillTypes: ['Attack', 'Damage'], baseDamage: {}, compiledMods: [],
        qualityCompiledMods: [], qualityStats: [], stats: [], levelScaling: undefined,
        skillData: {}, castTime: undefined, cooldown: undefined, attackDamageMultiplierPct: 100,
        damageEffectivenessPct: 100, isAuraOrBuff: false }, inst: { ...chosen.inst, level: 1, quality: 0 } };
    }
    // Generic wrapper -> secondary payload skill delegation (e.g. PoE 1 Frozen Legion -> Frozen Sweep)
    const SECONDARY_PAYLOAD_SKILL_ID: Record<string, string> = {
      poe1_frozenlegion: 'poe1_frozensweep',
    };
    const delegatedId = SECONDARY_PAYLOAD_SKILL_ID[chosen.def.id];
    const delegatedDef = delegatedId ? getGemById(build.game, delegatedId) : undefined;
    activeDef = delegatedDef
      ? {
          ...delegatedDef,
          skillData: {
            ...(chosen.def.skillData ?? {}),
            ...(delegatedDef.skillData ?? {}),
          },
        }
      : chosen.def;
    if (build.game === 'poe2' && ['poe2_bloodboil', 'poe2_harbingerofmadness', 'poe2_bloodbarrierplayer'].includes(activeDef.id)) {
      activeDef = { ...activeDef, castTime: 0 };
    }
    chosenActiveInst = chosen.inst;
    activeBaseLevel = chosen.inst.level;

    // Two-pass PoB RPN SkillType compatibility filtering across linked supports.
    // Merge PoE 2 Meta wrapper `addedSkillTypes` (e.g. Spell Totem -> Totem/UsedByTotem/SummonsTotem)
    // BEFORE compatibility filtering so totem/meta supports like Urgent Totems III are accepted.
    const usedByGeneralsCry = build.game === 'poe1' && activeDef.tags.some((tag) => tag.toLowerCase() === 'attack') &&
      (activeDef.modFlags & ModFlag.Melee) !== 0 &&
      (activeDef.name.en === 'Blade Flurry' || (!activeDef.tags.some((tag) => tag.toLowerCase() === 'channelling') &&
      !(activeDef.skillTypes ?? []).some((type) => type.toLowerCase() === 'channel'))) &&
      mainGroup.gems.some((gem) => gem.enabled && getGemById('poe1', gem.gemId)?.name.en === "General's Cry");
    const activeDefForSupportCompat =
      poe2MetaResolution?.addedSkillTypes && poe2MetaResolution.addedSkillTypes.length > 0
        ? {
            ...activeDef,
            skillTypes: [
              ...new Set([...(activeDef.skillTypes ?? []), ...poe2MetaResolution.addedSkillTypes]),
            ],
          }
        : usedByGeneralsCry
          ? { ...activeDef, skillTypes: [...(activeDef.skillTypes ?? []), 'NonRepeatable', 'OtherThingUsesSkill'] }
          : activeDef;
    const supportCompatDef = activeDef.skillData?.usesDefaultSkillFlags
      ? activeCandidates[0]?.def ?? activeDefForSupportCompat
      : activeDefForSupportCompat;
    const supportResolution = resolveCompatibleSupports(
      supportCompatDef,
      activeDef.id === 'poe2_bloodbarrierplayer' ? [] : supportCandidates,
      { activeInstance: chosen.inst },
    );
    if (build.game === 'poe2') {
      for (const [semantic, stat, color] of [
        ['SkillDamageIncreasedPerRedSupport', 'Damage', 'red'],
        ['SkillSpeedIncreasedPerGreenSupport', 'Speed', 'green'],
        ['SkillCritChanceIncreasedPerBlueSupport', 'CritChance', 'blue'],
      ] as const) {
        const parsed = skillDb.entriesByPrefix(semantic).find(([key]) => key === semantic)?.[1]
          .find((mod) => mod.type === 'FLAG' && typeof mod.value === 'number');
        if (!parsed) continue;
        // Parsed passives supersede the legacy ascendancy fallback. Count
        // supports for this active skill, including support-granted attacks.
        for (const [key, mods] of skillDb.entriesByPrefix(stat)) {
          if (key !== stat) continue;
          for (let i = mods.length - 1; i >= 0; i--) {
            if (mods[i]!.source === 'Ascendancy: Integrated Efficiency') mods.splice(i, 1);
          }
        }
        const supportSource = getGemById(build.game, chosen.inst.gemId);
        const connected = [...supportResolution.compatible];
        // The granting support remains attached to its secondary skill, while
        // other supports are checked against that secondary skill's types.
        if (supportSource?.category === 'support' && !connected.some((support) => support.gem.id === supportSource.id)) {
          const granting = supportCandidates.find((support) => support.gem.id === supportSource.id);
          if (granting) connected.push(granting);
        }
        const count = connected.filter((support) => support.gem.color === color).length;
        skillDb.addMod({ name: stat, type: 'INC', value: count * Number(parsed.value),
          flags: 0, keywordFlags: 0, source: parsed.source });
      }
    }
    effectiveSkillTypeSet = activeDef.skillData?.usesDefaultSkillFlags
      ? new Set<string>() : supportResolution.effectiveSkillTypes;
    if (poe2MetaResolution?.addedSkillTypes) {
      for (const st of poe2MetaResolution.addedSkillTypes) {
        effectiveSkillTypeSet.add(st.toLowerCase());
      }
    }
    if (build.game === 'poe2') {
      const ballista = effectiveSkillTypeSet.has('totemsareballistae') ||
        Boolean(poe2MetaResolution?.metaDef?.skillTypes?.some((type) => type.toLowerCase() === 'totemsareballistae'));
      skillDb.setCondition('BallistaSkill', ballista);
      if (effectiveSkillTypeSet.has('usedbytotem')) {
        // Totems inherit the player's offensive stats and also receive the
        // player's explicit ally accuracy bonus (e.g. Presence Present).
        for (const type of ['BASE', 'INC'] as const) {
          const accuracy = baseBuses.playerDb.sum(type, 'AllyAccuracy');
          if (accuracy !== 0) skillDb.addMod({ name: 'Accuracy', type, value: accuracy,
            flags: 0, keywordFlags: 0, source: 'Ally Accuracy' });
        }
      }
    }
    if (poe2MetaResolution?.metaSupportMods && poe2MetaResolution.metaSupportMods.length > 0) {
      skillDb.addMods(poe2MetaResolution.metaSupportMods);
    }
    if (build.game === 'poe2' && poe2MetaResolution?.isSpellTotemMeta) {
      const configured = build.config.rawInputs?.totemsSummoned ?? build.config.rawInputs?.multiplierSummonedTotem;
      const limit = Math.max(1, skillDb.override('ActiveTotemLimit') ?? 2);
      const count = typeof configured === 'number' ? Math.max(0, configured) : limit;
      skillDb.setMultiplier('SummonedTotem', count);
      skillDb.setMultiplier('ActiveTotem', count);
      skillDb.setMultiplier('TotemsSummoned', count);
      if (skillDb.flag('GemlingQuality') && poe2MetaResolution.metaDef && poe2MetaResolution.metaGem) {
        const bonus = resolveGemBonuses(poe2MetaResolution.metaDef, skillDb, socketedRules);
        const quality = Math.max(0, poe2MetaResolution.metaGem.quality + bonus.qualityBonus);
        skillDb.addMod({ name: 'Speed', type: 'INC', value: Math.trunc(quality * 0.5),
          flags: ModFlag.Cast, keywordFlags: 0, source: 'Spell Totem alternate quality',
          tags: [{ type: 'Multiplier', var: 'SummonedTotem' }] });
      }
    }
    // PoE 2 Meta / Trigger-socketed spells (Cast on Critical, Cast on Elemental Ailment, Spellslinger, Invocations, etc.)
    // MUST receive SkillType `Triggered` and Condition `SkillIsTriggered` so "Triggered Spells deal X% increased Spell Damage" applies!
    if (build.game === 'poe2') {
      const activeLower = activeDef.name.en.trim().toLowerCase();
      const POE2_META_TRIGGERS = new Set([
        'cast on critical',
        'cast on critical strike',
        'cast on elemental ailment',
        'cast on freeze',
        'cast on shock',
        'cast on ignite',
        'cast on minion death',
        'cast on dodge',
        'spellslinger',
        'barrier invocation',
        'elemental invocation',
        "reaper's invocation",
      ]);
      const hasMetaTriggerInGroup =
        !POE2_META_TRIGGERS.has(activeLower) &&
        mainGroup.gems.some((gm) => {
          if (!gm.enabled || gm === chosen.inst) return false;
          const gd = getGemById('poe2', gm.gemId);
          return Boolean(gd && POE2_META_TRIGGERS.has(gd.name.en.trim().toLowerCase()));
        });
      if (hasMetaTriggerInGroup || effectiveSkillTypeSet.has('triggered') || effectiveSkillTypeSet.has('inbuilttrigger')) {
        effectiveSkillTypeSet.add('triggered');
        skillDb.setCondition('SkillIsTriggered', true);
      }
    }

    // Populate SkillType context on skillDb & groupMinionDb so SkillType-tagged cmods evaluate accurately
    const skillTypeMap: Record<string, boolean> = {};
    for (const st of effectiveSkillTypeSet) {
      skillTypeMap[st] = true;
      if (st === 'triggered') skillTypeMap.Triggered = true;
    }
    for (const st of activeDef.skillTypes ?? []) {
      skillTypeMap[st] = true;
    }
    for (const st of poe2MetaResolution?.addedSkillTypes ?? []) {
      skillTypeMap[st] = true;
    }
    if ((activeDef.modFlags & ModFlag.Attack) !== 0) {
      skillTypeMap['Attack'] = true;
      skillTypeMap['attack'] = true;
    }
    if (
      Boolean((chosen as { fromVaalGem?: boolean }).fromVaalGem && /^Vaal\s+/i.test(activeDef.name.en)) ||
      effectiveSkillTypeSet.has('vaal')
    ) {
      skillTypeMap['Vaal'] = true;
      skillTypeMap['vaal'] = true;
    }

    // PoE 1 slot-scoped `Socketed Gems / Socketed Skills / Socketed Vaal Skills` modifiers
    // (Elder/Shaper/Essence pseudo-links, Triumvirate Authority, etc.)
    if (mainGroup.slot) {
      const preCtx = skillDb.getEvalContext();
      skillDb.setEvalContext({
        ...preCtx,
        skillTypes: build.game === 'poe2' ? skillTypeMap : { ...(preCtx.skillTypes ?? {}), ...skillTypeMap },
        socketedIn: mainGroup.slot,
      });
    }
    if (build.game === 'poe1' && slotItem && !chosen.inst.fromItem) {
      const isVaalActive =
        Boolean((chosen as { fromVaalGem?: boolean }).fromVaalGem && /^Vaal\s+/i.test(activeDef.name.en)) ||
        effectiveSkillTypeSet.has('vaal');
      const slotModSrc = `Item (${mainGroup.slot ?? 'Socketed'}): ${slotItem.name}`;
      for (const rawLine of [...slotItem.implicits, ...slotItem.explicits]) {
        const line = rawLine.replace(/\{[^}]*\}/g, '').trim();
        let m = line.match(
          /^Socketed (?:(Vaal) )?(?:Gems|Skills) deal (\d+)% (more|less) (Attack |Spell |Elemental |Physical |Chaos |Fire |Cold |Lightning |Area |Projectile )?Damage( over Time)?(?: while on (Low|Full) Life)?$/i,
        );
        if (m) {
          if (m[1] && !isVaalActive) continue;
          const val = (m[3]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[2]);
          const qual = (m[4] ?? '').trim().toLowerCase();
          const isDot = Boolean(m[5]);
          const lifeCondition = m[6] ? `${m[6].toLowerCase() === 'low' ? 'Low' : 'Full'}Life` : undefined;
          let statName = 'Damage';
          let mFlags = isDot ? ModFlag.Dot : 0;
          if (qual === 'attack') mFlags |= ModFlag.Attack;
          else if (qual === 'spell') mFlags |= ModFlag.Spell;
          else if (qual === 'area') mFlags |= ModFlag.Area;
          else if (qual === 'projectile') mFlags |= ModFlag.Projectile;
          else if (qual === 'elemental') statName = 'ElementalDamage';
          else if (qual === 'physical') statName = 'PhysicalDamage';
          else if (qual === 'chaos') statName = 'ChaosDamage';
          else if (qual === 'fire') statName = 'FireDamage';
          else if (qual === 'cold') statName = 'ColdDamage';
          else if (qual === 'lightning') statName = 'LightningDamage';
          const alreadyFromSocketedIn = skillDb.entriesByPrefix(statName).some(([, mods]) => mods.some((mod) =>
            mod.name === statName && mod.type === 'MORE' && Number(mod.value) === val && mod.flags === mFlags &&
            mod.source.includes(slotItem.name) &&
            (lifeCondition
              ? mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === lifeCondition)
              : !mod.tags?.some((tag) => tag.type === 'Condition')),
          ));
          if (!alreadyFromSocketedIn) {
            skillDb.addMod({ name: statName, type: 'MORE', value: val, flags: mFlags, keywordFlags: 0, source: slotModSrc,
              ...(lifeCondition ? { tags: [{ type: 'Condition' as const, var: lifeCondition }] } : {}) });
          }
          continue;
        }
        m = line.match(/^Socketed (?:Gems|Skills) have (\d+)% (more|less) (Attack and Cast|Attack|Cast) Speed$/i);
        if (m) {
          const val = (m[2]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[1]);
          const kind = m[3]!.toLowerCase();
          if (
            (kind === 'attack and cast' || kind === 'attack') &&
            !skillDb
              .calcStat('Speed', ModFlag.Attack, 0)
              .sources.some((s) => s.type === 'MORE' && Number(s.value) === val && s.source.includes(slotItem.name))
          ) {
            skillDb.addMod({ name: 'Speed', type: 'MORE', value: val, flags: ModFlag.Attack, keywordFlags: 0, source: slotModSrc });
          }
          if (
            (kind === 'attack and cast' || kind === 'cast') &&
            !skillDb
              .calcStat('Speed', ModFlag.Spell, 0)
              .sources.some((s) => s.type === 'MORE' && Number(s.value) === val && s.source.includes(slotItem.name))
          ) {
            skillDb.addMod({ name: 'Speed', type: 'MORE', value: val, flags: ModFlag.Spell, keywordFlags: 0, source: slotModSrc });
          }
          continue;
        }
        m = line.match(/^Socketed (?:Gems|Skills) have \+(\d+(?:\.\d+)?)% to Critical Strike Chance$/i);
        if (m) {
          skillDb.addMod({ name: 'BaseCritChance', type: 'BASE', value: Number(m[1]), flags: 0, keywordFlags: 0, source: slotModSrc });
          continue;
        }
        m = line.match(/^Socketed (?:Gems|Skills) have \+(\d+)% to Critical Strike Multiplier$/i);
        if (m) {
          skillDb.addMod({ name: 'CritMultiplier', type: 'BASE', value: Number(m[1]), flags: 0, keywordFlags: 0, source: slotModSrc });
          continue;
        }
        m = line.match(/^Socketed (?:Attack |Spell )?(?:Gems|Skills) have (\d+)% increased (Attack Speed|Cast Speed|Critical Strike Chance|Area of Effect|Damage)$/i);
        if (m) {
          const val = Number(m[1]);
          const target = m[2]!.toLowerCase();
          if (target === 'attack speed') {
            skillDb.addMod({ name: 'Speed', type: 'INC', value: val, flags: ModFlag.Attack, keywordFlags: 0, source: slotModSrc });
          } else if (target === 'cast speed') {
            skillDb.addMod({ name: 'Speed', type: 'INC', value: val, flags: ModFlag.Spell, keywordFlags: 0, source: slotModSrc });
          } else if (target === 'critical strike chance') {
            skillDb.addMod({ name: 'CritChance', type: 'INC', value: val, flags: 0, keywordFlags: 0, source: slotModSrc });
          } else if (target === 'area of effect') {
            skillDb.addMod({ name: 'AreaOfEffect', type: 'INC', value: val, flags: 0, keywordFlags: 0, source: slotModSrc });
          } else {
            skillDb.addMod({ name: 'Damage', type: 'INC', value: val, flags: 0, keywordFlags: 0, source: slotModSrc });
          }
          continue;
        }
        m = line.match(/^Socketed (?:Vaal )?(?:Gems|Skills) (?:gain|have) (\d+)% increased Damage$/i);
        if (m) {
          if (/^Socketed Vaal/i.test(line) && !isVaalActive) continue;
          skillDb.addMod({ name: 'Damage', type: 'INC', value: Number(m[1]), flags: 0, keywordFlags: 0, source: slotModSrc });
          continue;
        }
        if (/^Socketed (?:Gems|Skills) deal Double Damage$/i.test(line)) {
          skillDb.addMod({ name: 'DoubleDamageChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: slotModSrc });
        }
      }
    }
    const existingCtx = skillDb.getEvalContext();
    const enrichedCtx = {
      ...existingCtx,
      skillTypes: build.game === 'poe2' ? skillTypeMap : { ...(existingCtx.skillTypes ?? {}), ...skillTypeMap },
      ...(mainGroup.slot ? { socketedIn: mainGroup.slot } : {}),
    };
    skillDb.setEvalContext(enrichedCtx);
    groupMinionDb.setEvalContext(enrichedCtx);

    let empowerLevelBonus = 0;
    let enhanceQualityBonus = 0;
    let awakenedSupActiveLevelBonus = 0;
    let spellTotemEffLevel: number | undefined;
    const gemcraftNonExceptionalBonus = Math.round(
      baseBuses.playerDb.sum('BASE', 'GemLevelSup:non-exceptional'),
    );

    for (const supEntry of supportResolution.compatible) {
      const def = supEntry.gem as GemDefinition;
      const gemInst = supEntry.instance;
      const isSquireBridged = Boolean(
        (supEntry as { preScaledBySquire?: boolean }).preScaledBySquire,
      );
      const supSock = isSquireBridged || gemInst.fromItem
        ? { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 }
        : consumeMatchingSocketBonus(def, gemInst.instanceId);
      const explicitSupCorrupted = (gemInst as { corrupted?: boolean }).corrupted;
      const supIsCorrupted =
        explicitSupCorrupted !== undefined
          ? explicitSupCorrupted
          : Boolean(
              gemInst.level >= 21 ||
                gemInst.quality >= 21 ||
                def.tags.some((t) => t.toLowerCase() === 'vaal') ||
                (/^awakened\s+/i.test(def.name.en) && gemInst.level >= 6),
            );
      const supBonus = isSquireBridged
        ? resolveGemBonuses(def, baseBuses.playerDb, [], { isCorrupted: supIsCorrupted })
        : resolveGemBonuses(def, baseBuses.playerDb, socketedRules, { isCorrupted: supIsCorrupted });
      const lower = def.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      const isExceptionalSupport =
        lower === 'empower' ||
        lower === 'awakened empower' ||
        lower === 'enhance' ||
        lower === 'awakened enhance' ||
        lower === 'enlighten' ||
        lower === 'awakened enlighten';
      const extraNonExc = !isExceptionalSupport ? gemcraftNonExceptionalBonus : 0;
      const extraCritSupLv =
        build.game === 'poe1' && def.tags.some((t) => t.toLowerCase() === 'critical')
          ? Math.round(baseBuses.playerDb.sum('BASE', 'GemLevelSup:critical'))
          : 0;
      const effSupLevel = Math.min(
        40,
        Math.max(1, gemInst.level + supBonus.levelBonus + extraNonExc + extraCritSupLv + supSock.diallaLevelBonus),
      );
      const effSupQuality = gemInst.quality + supBonus.qualityBonus + supSock.diallaQualBonus;
      supportEffectiveLevels.set(def.id, effSupLevel);
      if (build.game === 'poe1') {
        poe1SupportCostMultiplier *= Number(resolveGemLevelEntry(def, effSupLevel)?.skillData?.supportCostMultiplier ??
          def.skillData?.supportCostMultiplier ?? 1);
      }
      compatibleSupportNames.add(lower);
      if (lower === 'spell totem' || lower === 'ballista totem') {
        spellTotemEffLevel = effSupLevel;
        if (build.game === 'poe1') effectiveSkillTypeSet.add('totem');
      }

      // PoE 2 Support Gem Level & Quality grants (Cold/Lightning/Fire/Chaos/Physical Mastery +1, Uhtred's Omen +2, Dialla's Desire +1/+5%Q, etc.)
      if (build.game === 'poe2') {
        const supLvCmods = resolveGemLevelEntry(def, effSupLevel)?.compiledMods ?? def.compiledMods ?? [];
        const activeTagsLowerForSup = new Set(chosen.def.tags.map((t) => t.toLowerCase()));
        for (const cm of supLvCmods) {
          if (cm.type !== 'BASE' || typeof cm.value !== 'number' || cm.value === 0) continue;
          if (cm.name === 'SupportedGemLevel') {
            awakenedSupActiveLevelBonus += cm.value;
          } else if (cm.name === 'SupportedGemQuality') {
            enhanceQualityBonus += cm.value;
          } else if (cm.name.startsWith('SupportedGemLevel:')) {
            const reqTag = cm.name.slice('SupportedGemLevel:'.length).toLowerCase();
            if (
              activeTagsLowerForSup.has(reqTag) ||
              (reqTag === 'cold' && (chosen.def.keywordFlags & KeywordFlag.Cold) !== 0) ||
              (reqTag === 'fire' && (chosen.def.keywordFlags & KeywordFlag.Fire) !== 0) ||
              (reqTag === 'lightning' && (chosen.def.keywordFlags & KeywordFlag.Lightning) !== 0) ||
              (reqTag === 'chaos' && (chosen.def.keywordFlags & KeywordFlag.Chaos) !== 0) ||
              (reqTag === 'physical' && (chosen.def.keywordFlags & KeywordFlag.Physical) !== 0)
            ) {
              awakenedSupActiveLevelBonus += cm.value;
            }
          }
        }
      }
      if (build.game === 'poe1' && effSupLevel >= 5) {
        const activeTagsLower = new Set(chosen.def.tags.map((t) => t.toLowerCase()));
        const awkBonus = effSupLevel >= 10 ? 2 : 1;
        if (lower === 'awakened minion damage' && activeTagsLower.has('minion')) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened burning damage' && activeTagsLower.has('fire')) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened added fire damage' && (activeTagsLower.has('physical') || (chosen.def.keywordFlags & KeywordFlag.Physical) !== 0)) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened added cold damage' && (activeTagsLower.has('cold') || (chosen.def.keywordFlags & KeywordFlag.Cold) !== 0)) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (lower === 'awakened added lightning damage' && (activeTagsLower.has('lightning') || (chosen.def.keywordFlags & KeywordFlag.Lightning) !== 0)) {
          awakenedSupActiveLevelBonus += awkBonus;
        } else if (
          (lower === 'awakened added chaos damage' || lower === 'awakened void manipulation') &&
          (activeTagsLower.has('chaos') || (chosen.def.keywordFlags & KeywordFlag.Chaos) !== 0)
        ) {
          awakenedSupActiveLevelBonus += awkBonus;
        }
      }
      if (build.game === 'poe1' && lower === 'arcane surge') {
        skillDb.setCondition('AffectedByArcaneSurge', true);
      }
      if (build.game === 'poe1' && lower === 'invert the rules') {
        const INVERT_RULES_TABLE = [35, 38, 41, 44, 45, 47, 48, 50, 51, 53, 54, 56, 57, 59, 60];
        const invChance = INVERT_RULES_TABLE[Math.min(INVERT_RULES_TABLE.length - 1, Math.max(0, effSupLevel - 1))] ?? 35;
        skillDb.addMod({
          name: 'InvertEleResChance',
          type: 'BASE',
          value: invChance,
          flags: 0,
          keywordFlags: 0,
          source: `Support: Invert the Rules (Lv.${effSupLevel})`,
        });
        if ((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0) {
          groupMinionDb.addMod({ name: 'InvertEleResChance', type: 'BASE', value: invChance,
            flags: 0, keywordFlags: 0, source: `Support: Invert the Rules (Lv.${effSupLevel})` });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus, undefined,
          Boolean((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0));
        continue;
      }
      if (build.game === 'poe1' && lower === 'unholy trinity') {
        // PoB1 `sup_dex.lua:4307`: 6/6/7/7/8/8% MORE Damage per 10 lowest Unholy Resonance (`div: 10`)
        // plus 90/95/100% Chance to Ignore Chaos/Lightning Res & Enemy PDR while >=25 Unholy Resonance.
        const morePer10 = Math.min(12, Math.max(6, Math.floor((effSupLevel + 1) / 2) + 5));
        const ignorePct = Math.min(100, Math.max(90, 85 + effSupLevel * 5));
        const utSrc = `Support: Unholy Trinity (Lv.${effSupLevel})`;
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: morePer10,
          flags: 0,
          keywordFlags: 0,
          source: utSrc,
          tags: [{ type: 'PerStat', stat: 'UnholyResonanceCount', div: 10 }],
        });
        for (const igStat of [
          'ChanceToIgnoreChaosResistance',
          'ChanceToIgnoreLightningResistance',
          'ChanceToIgnoreEnemyPhysicalDamageReduction',
        ] as const) {
          skillDb.addMod({
            name: igStat,
            type: 'BASE',
            value: ignorePct,
            flags: 0,
            keywordFlags: 0,
            source: utSrc,
            tags: [{ type: 'Condition', var: 'MultiplierThreshold:UnholyResonanceCount:25' }],
          });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus);
        continue;
      }

      if (build.game === 'poe2' && (def.id === 'poe2_profanitysupport' || lower === 'profanity i')) {
        if (
          build.config.rawInputs?.conditionConsumedCorpseRecently ||
          skillDb.getEvalContext().conditions.ConsumedCorpseRecently
        ) {
          skillDb.addMod({
            name: 'ChaosDamage',
            type: 'MORE',
            value: 30,
            flags: 0,
            keywordFlags: 0,
            source: `Support: ${def.name.en}`,
          });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus);
        continue;
      }
      if (lower === 'empower' || lower === 'awakened empower') {
        empowerLevelBonus += Math.max(0, effSupLevel - 1);
        continue;
      }
      if (lower === 'enhance' || lower === 'awakened enhance') {
        enhanceQualityBonus += Math.max(0, effSupLevel - 1) * 8;
        continue;
      }
      if (build.game === 'poe1' && lower === 'rage') {
        const maxRage = Math.max(0, 30 + Math.round(baseBuses.playerDb.sum('BASE', 'MaximumRage')));
        const activeRage = Math.min(maxRage, Math.max(0, Math.round(build.config.rage ?? 0)));
        if (activeRage >= 10) {
          const rageAs = Math.floor((effSupLevel + 19) / 2);
          skillDb.addMod({
            name: 'Speed',
            type: 'INC',
            value: rageAs,
            flags: ModFlag.Attack,
            keywordFlags: 0,
            source: `Support: Rage (Lv.${effSupLevel}, >=10 Rage)`,
          });
        }
        applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus);
        continue;
      }

      if (build.game === 'poe2' && lower === 'innervate' && skillDb.flag('InnervateBuffApplied')) continue;
      // Exceptional attack supports store their nominal level in the base
      // record (usually level 3), omitting it from the compact level map.
      const supportLevels = Object.keys(def.levelScaling ?? {}).map(Number).filter((level) => level !== 20);
      const missingSupportLevels = build.game === 'poe1' && (activeDef.modFlags & ModFlag.Attack) !== 0 &&
        def.tags.includes('low_max_level') && supportLevels.length > 0
        ? Array.from({ length: Math.max(...supportLevels) }, (_, index) => index + 1)
          .filter((level) => !def.levelScaling?.[level]) : [];
      const levelEntry = missingSupportLevels.length === 1 && effSupLevel === missingSupportLevels[0]
        ? undefined : resolveGemLevelEntry(def, effSupLevel);
      // Text-only levels override the matching compiled stat, while retaining
      // semantic support mechanics that have no exported display text.
      const supCmods = levelEntry?.compiledMods ??
        (build.game === 'poe1' && levelEntry?.stats !== undefined
          ? (() => {
              const parsed = parseModLines(levelEntry.stats, `Support: ${def.name.en}`);
              return def.compiledMods?.map((base) => {
                const matches = parsed.filter((mod) =>
                  !mod.tags?.length && mod.name === base.name && mod.type === base.type &&
                  mod.flags === (base.flags ?? 0) && mod.keywordFlags === (base.keywordFlags ?? 0));
                const override = !base.tags?.length && matches.length === 1 ? matches[0] : undefined;
                return override ? { ...base, value: override.value } : base;
              });
            })()
          : def.compiledMods);
      const effectiveStats = levelEntry?.stats ?? def.stats;
      const supSrc = `Support: ${def.name.en}`;

      const isCocSupport =
        lower === 'cast on critical strike' || lower === 'awakened cast on critical strike';
      if (isCocSupport) {
        skillDb.addMod({
          name: 'CastOnCrit',
          type: 'FLAG',
          value: true,
          flags: 0,
          keywordFlags: 0,
          source: supSrc,
        });
      }

      const cocOnlyHasTriggerPart =
        isCocSupport &&
        Boolean(supCmods && supCmods.every((m) => m.name === 'chanceToTriggerOnCrit'));

      if (supCmods && supCmods.length > 0 && !cocOnlyHasTriggerPart) {
        // PoE 2 Arakaali's Lust: 8% more Hit Damage per Poison Stack capped by Multiplier:ArakaaliMaxHitDamage (40% = 5 stacks)
        // + PoE 2 MultiplierThreshold:* gating (e.g. Rageforged I/II requires Rage >= 10)
        const baseAdjustedSupCmods =
          build.game === 'poe2' && lower === "arakaali's lust"
            ? supCmods.map((cm) => {
                if (
                  cm.name === 'Damage' &&
                  cm.type === 'MORE' &&
                  typeof cm.value === 'number' &&
                  cm.value > 0 &&
                  cm.tags?.some((t) => t.type === 'Multiplier' && t.var === 'PoisonStacks')
                ) {
                  const maxHitMod = supCmods.find(
                    (x) => x.name === 'Multiplier:ArakaaliMaxHitDamage' && typeof x.value === 'number',
                  );
                  const maxMorePct = typeof maxHitMod?.value === 'number' && maxHitMod.value > 0 ? maxHitMod.value : 40;
                  return {
                    ...cm,
                    tags: cm.tags.map((t) =>
                      t.type === 'Multiplier' && t.var === 'PoisonStacks'
                        ? { ...t, limit: maxMorePct, limitTotal: true }
                        : t,
                    ),
                  };
                }
                return cm;
              })
            : build.game === 'poe2' && lower === "atalui's bloodletting"
              ? supCmods.map((cm) => {
                  if (
                    cm.name === 'DamageGainAsPhysical' &&
                    cm.type === 'BASE' &&
                    typeof cm.value === 'number' &&
                    cm.value > 0 &&
                    cm.tags?.some((t) => t.type === 'PerStat' && t.stat === 'LifeCost' && t.limit === 40)
                  ) {
                    // Upstream PoB 2 `sup_str.lua:483` uses `limitTotal = true, limit = 40` (40% max total = 20 steps of +2%)
                    return {
                      ...cm,
                      tags: cm.tags.map((t) =>
                        t.type === 'PerStat' && t.stat === 'LifeCost' && t.limit === 40
                          ? { ...t, limitTotal: true }
                          : t,
                      ),
                    };
                  }
                  return cm;
                })
              : supCmods;
        const evalMultsForSup = skillDb.getEvalContext().multipliers;
        const adjustedSupCmods =
          build.game === 'poe2'
            ? baseAdjustedSupCmods.filter((cm) => {
                // Avoid double-applying target='player' support buffs (e.g. Ice Bite I/II) already propagated via applyAuraAndBuffSkills
                if (
                  cm.target === 'player' &&
                  typeof cm.value === 'number' &&
                  skillDb
                    .calcStat(cm.name, cm.flags ?? 0, cm.keywordFlags ?? 0)
                    .sources.some(
                      (s) =>
                        s.type === cm.type &&
                        Number(s.value) === cm.value &&
                        s.source.toLowerCase().includes(lower),
                    )
                ) {
                  return false;
                }
                for (const tg of cm.tags ?? []) {
                  if (tg.type === 'Condition' && typeof tg.var === 'string' && tg.var.startsWith('MultiplierThreshold:')) {
                    const parts = tg.var.split(':');
                    const mVar = parts[1];
                    // Presence is resolved after supports and skill actors; keep
                    // its dynamic threshold until the damage pass evaluates it.
                    if (mVar === 'MinionPresenceCount') continue;
                    const thresh = Number(parts[2] ?? 0);
                    if (mVar && Number.isFinite(thresh)) {
                      const curVal =
                        mVar === 'Rage'
                          ? Math.max(evalMultsForSup.Rage ?? 0, Math.round(build.config.rage ?? 0))
                          : (evalMultsForSup[mVar] ?? 0);
                      const ok = curVal >= thresh;
                      skillDb.setCondition(tg.var, ok);
                      if (!ok) return false;
                    }
                  }
                }
                return true;
              })
            : build.game === 'poe1' && /^(?:awakened |greater )?multistrike$/.test(lower) &&
                effectiveSkillTypeSet.has('requiresshield')
              ? baseAdjustedSupCmods.filter((cm) => cm.tags?.some((tag) =>
                  tag.type === 'SkillType' && tag.skillType === 'RequiresShield') ||
                  !baseAdjustedSupCmods.some((other) => other.name === cm.name && other.type === cm.type &&
                    other.value === cm.value && other.tags?.some((tag) =>
                      tag.type === 'SkillType' && tag.skillType === 'RequiresShield')))
              : baseAdjustedSupCmods;
        injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, adjustedSupCmods, supSrc, {
          game: build.game,
        });
        // Route skill-targeted support combat mods into groupMinionDb for minion active skills
        // (e.g. Controlled Destruction, Awakened Vicious Projectiles, Awakened Void Manipulation, Elemental Focus)
        const activeIsMinionForSup =
          Boolean(
            chosen.def.minionBase ||
              (build.game === 'poe2' && resolvePoe2MinionProfile(chosen.inst, chosen.def.minionBase)) ||
              (build.game === 'poe1' && chosen.def.id === 'poe1_raisespectre'),
          ) && ((chosen.def.modFlags & ModFlag.Attack) === 0 ||
            (build.game === 'poe1' && chosen.inst.enableGlobal1 === false && chosen.inst.enableGlobal2 === true));
        if (activeIsMinionForSup) {
          const explicitMinionStatNames = new Set(
            adjustedSupCmods.filter((cm) => cm.target === 'minion').map((cm) => cm.name),
          );
          const minionMirroredSupCmods = adjustedSupCmods
            .filter(
              (cm) =>
                (!cm.target || cm.target === 'skill') &&
                !explicitMinionStatNames.has(cm.name) &&
                (/^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|.*DotMultiplier|DotMultiplier|.*Ailment.*|PoisonChance|BleedChance|IgniteChance|(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|NonChaos)?DamageGainAs.*|Skill.*Convert.*|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max)|RepeatCount|Multistrike.*|ProjectileCount|ChainCount.*|PierceChance|Cannot(?:Crit|Ignite|Freeze|Shock|Poison|Bleed)|DealNo(?:Physical|Fire|Cold|Lightning|Chaos|Elemental|Non.*))$/i.test(
                  cm.name,
                ) ||
                  (build.game === 'poe1' && /^Repeat/.test(cm.name)) ||
                  (build.game === 'poe2' && /^(?:Min|Max)(?:Physical|Fire|Cold|Lightning|Chaos)?Damage$/.test(cm.name))),
            )
            .map((cm) => ({ ...cm, target: 'minion' as const }));
          if (minionMirroredSupCmods.length > 0) {
            injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, minionMirroredSupCmods, supSrc, {
              game: build.game,
            });
          }
        }
      } else if (cocOnlyHasTriggerPart && (chosen.def.modFlags & ModFlag.Attack) === 0) {
        const isAwakenedCoc = lower === 'awakened cast on critical strike';
        const cocSpellMore = isAwakenedCoc
          ? effSupLevel <= 10
            ? -(9 - Math.floor((effSupLevel - 1) / 2))
            : -Math.max(0, 5 - Math.floor((effSupLevel - 9) / 3))
          : -Math.max(0, 19 - Math.floor((effSupLevel - 1) / 2));
        if (cocSpellMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: cocSpellMore,
            flags: ModFlag.Spell,
            keywordFlags: 0,
            source: supSrc,
          });
        }
        if (isAwakenedCoc) {
          const cocCdrInc =
            effSupLevel <= 10
              ? 10 + (effSupLevel - 1) * 3
              : 37 + Math.floor((effSupLevel - 10) * 1.5);
          skillDb.addMod({
            name: 'CooldownRecovery',
            type: 'INC',
            value: cocCdrInc,
            flags: 0,
            keywordFlags: 0,
            source: supSrc,
          });
        }
      } else {
        routeModsToActorBuses(
          { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
          parseModLines(effectiveStats, supSrc),
          { game: build.game },
        );
      }
      applyGemQualityStats(def, effSupQuality, 'Support', supSock.qualBonus, supCmods,
        Boolean((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0));
    }
    if (build.game === 'poe1' && slotItem && spellTotemEffLevel === undefined) {
      for (const rawL of [...slotItem.implicits, ...slotItem.explicits]) {
        const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
        const mSt = cl.match(/^Socketed (?:Gems|Skills) are Supported by Level (\d+) (?:Spell Totem|Ballista Totem)/i);
        if (mSt) {
          spellTotemEffLevel = Number(mSt[1]);
          effectiveSkillTypeSet.add('totem');
          break;
        }
      }
    }

    const isSupportGrantedActive =
      build.game === 'poe1' &&
      (chosen.def.id.startsWith('poe1_triggeredsupport') ||
        chosen.def.id === 'poe1_supportbluntweaponshockwave');
    const activeSock =
      chosen.inst.fromItem || isSupportGrantedActive
        ? { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 }
        : consumeMatchingSocketBonus(chosen.def, chosen.inst.instanceId);
    const defForBonus =
      (chosen as { fromVaalGem?: boolean }).fromVaalGem &&
      !chosen.def.tags.some((t) => t.toLowerCase() === 'vaal')
        ? { ...chosen.def, tags: [...chosen.def.tags, 'vaal'] }
        : chosen.def;
    const explicitCorrupted = (chosen.inst as { corrupted?: boolean }).corrupted;
    const activeIsCorrupted =
      explicitCorrupted !== undefined
        ? explicitCorrupted
        : Boolean(
            (chosen as { fromVaalGem?: boolean }).fromVaalGem ||
              (build.game === 'poe1' &&
                (chosen.inst.level >= 21 || chosen.inst.quality >= 21)) ||
              defForBonus.tags.some((t) => t.toLowerCase() === 'vaal') ||
              (build.game === 'poe1' &&
                socketedRules.some((r) => r.filterKey.split('+').includes('corrupted'))),
          );
    const activeBonus = resolveGemBonuses(defForBonus, baseBuses.playerDb, socketedRules, {
      isCorrupted: activeIsCorrupted,
      ...(build.game === 'poe2' && /\b(?:acidic|poisonous|shattering) concoction\b/i.test(activeDef.name.en)
        ? { excludedLevelSource: `Item (Weapon 2${build.activeWeaponSet === 2 ? ' Swap' : ''}):` }
        : {}),
    });
    const prismBonus =
      uniqueGearResult?.skillSpecificGemLevels[chosen.def.name.en.trim().toLowerCase()] ?? 0;
    const isFixedLevelItemSkill = Boolean(chosen.inst.fromItem) || isSupportGrantedActive;
    const effGemLevelBonus = isFixedLevelItemSkill
      ? 0
      : activeBonus.levelBonus + activeSock.diallaLevelBonus;
    const effExtraActiveLevels = isFixedLevelItemSkill
      ? 0
      : empowerLevelBonus + awakenedSupActiveLevelBonus + prismBonus;
    activeLevel = Math.min(
      40,
      Math.max(1, chosen.inst.level + effGemLevelBonus + effExtraActiveLevels),
    );
    const effActiveQualityBonus = isFixedLevelItemSkill ? 0 : activeBonus.qualityBonus;
    const prePartQuality =
      chosen.inst.quality + effActiveQualityBonus + enhanceQualityBonus + activeSock.diallaQualBonus + activeSock.qualBonus;
    const prePartIsTotem =
      effectiveSkillTypeSet.has('totem') || effectiveSkillTypeSet.has('summonsattacktotem');
    resolvedPartStats = resolveActiveSkillPartAndStats(activeDef, chosen.inst, mainGroup, activeLevel, {
      enemyLevel: build.config.enemyLevel,
      game: build.game,
      playerMaxLife: _defence.life,
      isTotem: prePartIsTotem,
      ...(prePartIsTotem && build.game === 'poe1'
        ? {
            totemSkillLevel: spellTotemEffLevel ?? activeLevel,
            totemLifeIncPct: skillDb.sum('INC', 'TotemLife'),
            totemLifeMoreMult: skillDb.more('TotemLife'),
          }
        : {}),
      effectiveQuality: prePartQuality,
    });
    activeCount = computeSkillInstanceCountMultiplier(
      chosen.inst,
      mainGroup,
      resolvedPartStats.skillData,
    );
    const chosenLevelEntry = resolveGemLevelEntry(activeDef, activeLevel);
    const hasPartOverride = Boolean(
      resolvedPartStats.selectedPart || resolvedPartStats.corpseExplosionDamageType,
    );
    const activeCmods = (
      hasPartOverride && resolvedPartStats.compiledMods.length > 0
        ? resolvedPartStats.compiledMods
        : (chosenLevelEntry?.compiledMods ?? activeDef.compiledMods))?.filter((mod) =>
          build.game !== 'poe1' || mod.target !== 'player' ||
          !skillDb.calcStat(mod.name).sources.some((source) =>
            source.source.toLowerCase().startsWith(`aura/buff: ${chosen.def.name.en.toLowerCase()}`)))
      .map((mod) => build.game === 'poe1' && chosen.def.id === 'poe1_shieldcharge' &&
        mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'DistanceRamp')
        ? { ...mod, flags: ModFlag.Hit, tags: mod.tags.map((tag) =>
            tag.type === 'Condition' && tag.var === 'DistanceRamp'
              ? { ...tag, var: 'DistanceRamp:0:0,60:1' } : tag) }
        : { ...mod, tags: mod.tags?.map((tag) => build.game === 'poe1' &&
            ((tag.type === 'Multiplier' && tag.var === 'ShockEffect') ||
             (tag.type === 'PerStat' && tag.stat === 'ShockEffect' && tag.div === 5))
              ? { type: 'PerStat' as const, stat: 'EnemyShockEffect', div: 5 } : tag) });
    const chosenEffectiveStats = chosenLevelEntry?.stats ?? activeDef.stats;
    activeQuality = applyGemQualityStats(
      activeDef,
      chosen.inst.quality + effActiveQualityBonus + enhanceQualityBonus + activeSock.diallaQualBonus,
      'Skill',
      activeSock.qualBonus,
      activeCmods,
    );
    const skillSrc = `Skill: ${activeDef.name.en}`;
    if (activeCmods && activeCmods.length > 0) {
      const lowerActive = activeDef.name.en.trim().toLowerCase();
      // Avoid double-applying enemy aura/debuff mods (e.g. Pyroclast Mine FireExposure)
      // when evaluateAurasAndWatchersEye already injected the exact same skill into groupEnemyDb.
      let alreadyInEnemyDb = false;
      for (const [, list] of groupEnemyDb.entriesByPrefix('')) {
        if (list.some((m) => m.source.toLowerCase().includes(lowerActive))) {
          alreadyInEnemyDb = true;
          break;
        }
      }
      const dedupedActiveCmods = (alreadyInEnemyDb
        ? activeCmods.filter((cm) => cm.target !== 'enemy')
        : activeCmods
      ).map((cm) => {
        // Upstream PoB 2 act_int.lua:7090: Falling Thunder quality adds +1% per quality to
        // `lightning_strike_damage_+%_final_per_power_charge` (additive with base 50% per RemovablePowerCharge).
        if (
          build.game === 'poe2' &&
          chosen.def.id === 'poe2_fallingthunder' &&
          cm.name === 'Damage' &&
          cm.type === 'MORE' &&
          typeof cm.value === 'number' &&
          cm.tags?.some((t) => t.type === 'Multiplier' && t.var === 'RemovablePowerCharge')
        ) {
          const consumedEffect = Math.max(0, 1 + (skillDb.sum('INC', 'ConsumedPowerChargeEffect') +
            skillDb.sum('BASE', 'Multiplier:ConsumedPowerChargeEffect')) / 100);
          return { ...cm, value: (cm.value + Math.max(0, activeQuality)) * consumedEffect };
        }
        return cm;
      });
      injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, dedupedActiveCmods, skillSrc, {
        game: build.game,
      });
    } else {
      routeModsToActorBuses(
        { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
        parseModLines(chosenEffectiveStats, skillSrc),
        { game: build.game },
      );
      if (build.game === 'poe1' && chosen.def.id === 'poe1_arc') {
        const baseChains = 4 + Math.floor((Math.max(1, Math.min(40, activeLevel)) - 1) / 5);
        const qualityChains = Math.trunc(Math.max(0, activeQuality) * 0.05);
        const totalChains = baseChains + qualityChains;
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: totalChains * 15,
          flags: 0,
          keywordFlags: 0,
          source: `Arc (${totalChains} Remaining Chains)`,
        });
      }
    }
    // PoE 1 Ice Spear Second Form (Parts 2 & 4): scale `CritMultiplier` by gem level (`29 + lv`, baked 49 at Lv20) + quality (`+2%` per 1% Q; `act_int.lua:9923`)
    if (
      build.game === 'poe1' &&
      chosen.def.id === 'poe1_icespear' &&
      (resolvedPartStats.partIndex === 2 || resolvedPartStats.partIndex === 4)
    ) {
      const targetSecondFormMulti = 29 + Math.min(40, Math.max(1, activeLevel)) + Math.max(0, activeQuality) * 2;
      const existingSkillMulti = skillDb
        .calcStat('CritMultiplier')
        .sources.filter((s) => s.type === 'BASE' && s.source === skillSrc)
        .reduce((acc, s) => acc + (typeof s.value === 'number' ? s.value : 0), 0);
      const deltaMulti = targetSecondFormMulti - existingSkillMulti;
      skillDb.addMod({ name: 'IceSpearSecondFormQualityApplied', type: 'FLAG', value: true,
        flags: 0, keywordFlags: 0, source: skillSrc });
      if (deltaMulti !== 0) {
        skillDb.addMod({
          name: 'CritMultiplier',
          type: 'BASE',
          value: deltaMulti,
          flags: 0,
          keywordFlags: 0,
          source: `${skillSrc} (Second Form Lv/Qual)`,
        });
      }
    }
    const partHasOwnCmods = Boolean(
      resolvedPartStats.selectedPart?.compiledMods?.length ||
        resolvedPartStats.selectedPart?.levels ||
        resolvedPartStats.selectedPart?.attackDamageMultiplierPct !== undefined,
    );
    if (!partHasOwnCmods && resolvedPartStats.sequenceDamageMultiplier !== 1) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: (resolvedPartStats.sequenceDamageMultiplier - 1) * 100,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: `${chosen.def.name.en} (${resolvedPartStats.partName})`,
      });
    }

    const companionAtk = activeCandidates.find(
      (c) => c.inst !== chosen.inst && (c.def.modFlags & ModFlag.Attack) !== 0,
    );
    triggerAttackDef = companionAtk?.def;
  }

  if (!activeDef) {
    return {
      activeCount: 1,
      offence: {
        mainSkillName: { en: 'No Active Skill', zh: '未选择主动技能' },
        skillType: 'None',
        damageByType: emptyRanges,
        averageHit: 0,
        speed: 0,
        critChance: 0,
        critMultiplier: 150,
        hitChance: 100,
        effectiveCritMultiplier: 1,
        hitDps: 0,
        igniteDps: 0,
        bleedDps: 0,
        poisonDps: 0,
        totalDps: 0,
        manaCost: 0,
        manaPerSecond: 0,
      },
    };
  }

  const activeLevelEntry = resolveGemLevelEntry(activeDef, activeLevel);
  const usePartOverride = Boolean(
    resolvedPartStats?.selectedPart || resolvedPartStats?.corpseExplosionDamageType,
  );
  const mergedActiveSkillData: Record<string, number | boolean | string> = {
    ...(activeDef.skillData ?? {}),
    ...(activeLevelEntry?.skillData ?? {}),
    ...(usePartOverride && resolvedPartStats ? resolvedPartStats.skillData : {}),
  };
  if (build.game === 'poe2' && effectiveSkillTypeSet.has('activeblock') && effectiveSkillTypeSet.has('requiresshield')) {
    mergedActiveSkillData.setOffHandPhysicalMin = 0;
    mergedActiveSkillData.setOffHandPhysicalMax = 0;
    mergedActiveSkillData.setOffHandAttackTime = Number(mergedActiveSkillData.attackTime ?? 550);
  }
  if (build.game === 'poe1' && usePartOverride && resolvedPartStats?.selectedPart &&
    !Object.keys(resolvedPartStats.selectedPart.levels ?? {}).length) {
    // A part with no level table inherits the skill's level-scaled values.
    // Shared exported level-20 defaults must not replace those values, while
    // constants that differ for this part (e.g. duration) remain authoritative.
    const partDefaults = resolvedPartStats.selectedPart.skillData ?? {};
    for (const [key, value] of Object.entries(activeLevelEntry?.skillData ?? {})) {
      if (partDefaults[key] === activeDef.skillData?.[key]) {
        mergedActiveSkillData[key] = value;
      }
    }
  }
  const activeSkillData: Record<string, number | boolean | string> | undefined =
    Object.keys(mergedActiveSkillData).length > 0 ? mergedActiveSkillData : undefined;
  if (build.game === 'poe2' && (activeDef.id === 'poe2_pinnacleofpower' ||
    (activeDef.id === 'poe2_winddancer' && (chosenActiveInst?.statSetIndex ?? mainGroup.statSetIndex ?? 1) === 1))) {
    const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
    disabled.offence.skillType = 'Spell';
    disabled.offence.mainSkillName = activeDef.name;
    return disabled;
  }
  if (build.game === 'poe2' && activeSkillData) {
    if (activeDef.id === 'poe2_bloodboil') {
      activeSkillData.PhysicalDot = getPoe2MonsterLife(build.config.enemyLevel) * 0.02;
      activeSkillData.noDirectHit = true;
      activeSkillData.dotIsArea = false;
    } else if (activeDef.id === 'poe2_bloodbarrierplayer') {
      activeSkillData.PhysicalDot = _defence.life * 0.5;
      activeSkillData.noDirectHit = true;
      activeSkillData.dotIsArea = false;
    }
  }
  if (build.game === 'poe1' && activeDef.name.en.toLowerCase() === 'storm burst' && activeSkillData) {
    activeSkillData.duration = Number(activeSkillData.duration ?? 1.2) + activeQuality * 0.02;
  }
  if (build.game === 'poe1' && activeDef.name.en.toLowerCase() === 'frozen sweep') {
    const configuredRage = Number(build.config.rawInputs?.multiplierRage ?? build.config.rage ?? 0);
    if (configuredRage > 0 && !skillDb.calcStat('Damage', ModFlag.Attack).sources.some(source => source.source.startsWith('Rage ('))) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: configuredRage,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Statue inherited Rage' });
    }
    const parent = mainGroup.gems.find(instance => getGemById('poe1', instance.gemId)?.name.en === 'Frozen Legion');
    const parentDef = parent && getGemById('poe1', parent.gemId);
    if (parent && parentDef && activeSkillData) {
      const recovery = (1 + (skillDb.sum('INC', 'CooldownRecovery') + parent.quality) / 100) * skillDb.more('CooldownRecovery');
      const cooldown = Number(parentDef.skillData?.cooldown ?? parentDef.cooldown ?? 0.8);
      activeSkillData.hitTimeOverride = Math.ceil(cooldown / recovery / 0.033) * 0.033;
      activeSkillData.showAverage = false;
    }
  }
  if (build.game === 'poe1' && /^Nearby enemies are scorched$/im.test(build.config.customMods) &&
      !groupEnemyDb.entriesByPrefix('').some(([, mods]) => mods.some(mod =>
        /^(?:Elemental|Fire|Cold|Lightning)Resist$/.test(mod.name) && /scorch/i.test(mod.source)))) {
    const effect = Number(build.config.customMods.match(/^(\d+)% increased effect of scorch$/im)?.[1] ?? 0);
    const magnitude = Math.min(30, Math.floor(10 * (1 + effect / 100)));
    for (const element of ['Fire', 'Cold', 'Lightning']) {
      groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE', value: -magnitude,
        flags: 0, keywordFlags: 0, source: 'Custom nearby Scorch' });
    }
  }
  // Upstream PoB 2 SkillStatMap.lua:1321-1324 (`display_fake_attack_hit_poison`):
  // Poison Burst (Poisonburst Arrow part 2) & Poison Cloud (Gas Arrow / Gas Grenade) always poison on hit (100% BASE).
  if (build.game === 'poe2' && Boolean(activeSkillData?.poisonDurationIsSkillDuration)) {
    skillDb.addMod({
      name: 'PoisonChance',
      type: 'BASE',
      value: 100,
      flags: ModFlag.Attack,
      keywordFlags: 0,
      source: `Skill: ${activeDef.name.en}`,
    });
  }
  // Hybrid Attack+Minion skills (e.g. Dominating Blow / of Inspiring) default to Player Melee Attack in PoB1 (`CalcOffence.lua`)
  const selectedMinion = build.game === 'poe1'
    ? resolvePoe1SelectedMinion(chosenActiveInst, activeLevel, activeSkillData, groupMinionDb, build.level) : undefined;
  let resolvedMinionBase: MinionBaseProfile | undefined =
    selectedMinion?.profile ??
    (build.game === 'poe2' ? resolvePoe2MinionProfile(chosenActiveInst, activeDef.minionBase) : activeDef.minionBase) ??
    (build.game === 'poe1' && activeDef.id === 'poe1_raisespectre'
      ? (() => {
          const sp = getPoe1SpectreProfile((chosenActiveInst as { skillMinion?: string })?.skillMinion);
          const atkTime = sp?.attackTime ?? 1.5;
          const dmgMult = sp?.damageMult ?? 1.0;
          const baseDmg = Math.round(550 * dmgMult);
          return {
            physicalMin: Math.round(baseDmg * 0.8),
            physicalMax: Math.round(baseDmg * 1.2),
            attacksPerSecond: 1 / Math.max(0.2, atkTime),
            critChance: 5,
            critMultiplier: 130,
            defaultCount: 2,
            limitStat: 'ActiveSpectreLimit',
            baseLevel: 20,
          };
        })()
      : undefined);
  if (build.game === 'poe1' && chosenActiveInst?.skillMinion === 'AnimatedArmour') {
    const equipped = (build.itemSets?.find((set) => set.id === chosenActiveInst.skillMinionItemSet) ?? build.itemSets?.[0])?.equipped ?? build.equipped;
    const main = build.items[equipped['Weapon 1'] ?? ''];
    const weapon = main ? resolveItemEffectiveStats(main, 'poe1').weaponStats : undefined;
    if (weapon) {
      const smite = chosenActiveInst.skillMinionSkill === 2 || activeDef.id === 'poe1_animateguardianaltx';
      const mult = smite ? 3.25 : 1;
      resolvedMinionBase = { physicalMin: weapon.physicalMin * mult, physicalMax: weapon.physicalMax * mult,
        elementalDamage: Object.fromEntries(Object.entries(weapon.elementalDamage ?? {}).map(([type, range]) =>
          [type, range?.map((value) => value * mult)])),
        attacksPerSecond: weapon.attacksPerSecond, critChance: weapon.critChance, critMultiplier: 130,
        modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit | (smite ? ModFlag.Area : 0) |
          weaponTypeToModFlags(weapon.weaponType, weapon.twoHanded),
        conversions: smite ? { PhysicalToLightning: 50 } : {}, damageEffectivenessPct: mult * 100, baseLevel: activeLevel };
      for (const slot of ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots'] as const) {
        const item = build.items[equipped[slot] ?? ''];
        if (!item) continue;
        const resolved = resolveItemEffectiveStats(item, 'poe1');
        groupMinionDb.addMods(parseModLines([...resolved.globalImplicits, ...resolved.globalExplicits], `Minion equipment: ${slot}`, { game: 'poe1' })
          .filter((mod) => !mod.name.startsWith('Minion') && !mod.name.startsWith('Enemy') &&
            /^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|.*Penetration|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max))$/.test(mod.name)));
      }
    }
  }
  const isMinion = Boolean(resolvedMinionBase) && (activeDef.modFlags & ModFlag.Attack) === 0;

  // Full PoE 1 & PoE 2 Minion Offence Delegation (`minionDb` + `enemyDb` + `Data/Minions.lua`)
  if (isMinion && resolvedMinionBase) {
    if (build.game === 'poe1') {
      if (groupMinionDb.flag('AttackCritIsEqualToParentMainHand') && !resolvedMinionBase.isSpell) {
        const mainWeapon = getActiveWeapons(build).main;
        const critChance = mainWeapon ? resolveItemEffectiveStats(mainWeapon, 'poe1').weaponStats?.critChance : undefined;
        if (critChance !== undefined) resolvedMinionBase = { ...resolvedMinionBase, critChance };
      }
      const raw = build.config.rawInputs ?? {};
      groupMinionDb.setCondition('MinionFullLife',
        raw.minionsConditionFullLife === true || raw.minionConditionFullLife === true);
      groupMinionDb.setCondition('MinionConstruct', Boolean(chosenActiveInst?.skillMinion &&
        /^(?:AnimatedWeapon|AnimatedArmour|HolyLivingRelic|GuardianRelic)/.test(chosenActiveInst.skillMinion)));
      groupMinionDb.setMultiplier('ParentPowerChargeMax', 3 + skillDb.sum('BASE', ['MaxPowerCharges', 'PowerChargesMax']));
      groupMinionDb.setCondition('EnemyHasDeathmark', Boolean(raw.deathmarkDeathmarkActive));
      if (Number(raw.multiplierNearbyCorpse ?? 0) > 0) groupMinionDb.setCondition('CorpseNearby', true);
      for (const [key, value] of Object.entries(skillDb.getEvalContext().multipliers)) {
        if (groupMinionDb.getEvalContext().multipliers[key] === undefined) groupMinionDb.setMultiplier(key, value);
      }
      const addMinionMod = (name: string, type: Mod['type'], value: number) =>
        groupMinionDb.addMod({ name, type, value, flags: 0, keywordFlags: 0, source: 'Minion Configuration' });
      for (const [element, color] of [['Fire', 'Red'], ['Cold', 'Green'], ['Lightning', 'Blue'], ['Chaos', 'White']] as const) {
        const perSocket = groupMinionDb.sum('BASE', `PhysConvertTo${element}Per${color}Socket`);
        const sockets = skillDb.getEvalContext().multipliers[`${color}SocketInGloves`] ?? 0;
        if (perSocket > 0 && sockets > 0) addMinionMod(`PhysicalDamageConvertTo${element}`, 'BASE', perSocket * sockets);
      }
      for (const [key, value] of Object.entries(raw)) {
        if (key.startsWith('minionsCondition')) groupMinionDb.setCondition(key.slice(16), Boolean(value));
        if (key.startsWith('minionCondition')) groupMinionDb.setCondition(key.slice(15), Boolean(value));
      }
      if (raw.minionsUsePowerCharges) {
        const charges = Math.max(0, Number(raw.minionsOverridePowerCharges ?? 3));
        groupMinionDb.setMultiplier('PowerCharge', charges);
        addMinionMod('CritChance', 'INC', 50 * charges);
      }
      if (raw.minionsUseFrenzyCharges) {
        const charges = Math.max(0, Number(raw.minionsOverrideFrenzyCharges ?? 3));
        groupMinionDb.setMultiplier('FrenzyCharge', charges);
        addMinionMod('Speed', 'INC', 4 * charges);
        addMinionMod('Damage', 'MORE', 4 * charges);
      }
      if (raw.minionbuffChaoticMight) addMinionMod('PhysicalDamageGainAsChaos', 'BASE', 30);
      if (raw.minionBuffOnslaught) addMinionMod('Speed', 'INC', 20);
      if (raw.minionbuffUnholyMight && !groupMinionDb.flag('UnholyMight')) {
        addMinionMod('PhysicalDamageConvertToChaos', 'BASE', 100);
      }
      if (raw.feedingFrenzyFeedingFrenzyActive) {
        addMinionMod('Damage', 'MORE', 10);
        addMinionMod('Speed', 'INC', 10);
      }
      if (activeDef.id === 'poe1_heraldofagony' && typeof raw.heraldOfAgonyVirulenceStack === 'number') {
        const bonusMaxStacks = baseBuses.playerDb.calcStat(
          ['VirulenceStacksMax', 'MaxVirulenceStacks', 'Multiplier:VirulenceStacksMax']).sources
          .filter((mod) => mod.type === 'BASE' && !/^(?:Aura\/Buff:|Skill:)/.test(mod.source))
          .reduce((sum, mod) => sum + (typeof mod.value === 'number' ? mod.value : 0), 0);
        const maxStacks = 40 + bonusMaxStacks + Math.floor(activeQuality * 0.25);
        groupMinionDb.setMultiplier('VirulenceStack', Math.max(0, Math.min(maxStacks, raw.heraldOfAgonyVirulenceStack)));
      }
    }
    const unitSpirit = chosenActiveInst?.spiritReservationOverride ?? activeDef.spiritReservation ?? 0;
    const totalGroupSpirit =
      unitSpirit > 0
        ? unitSpirit * Math.max(1, chosenActiveInst?.count ?? 1)
        : undefined;
    if (build.game === 'poe1') {
      const unholyMight = skillDb.flag('MinionUnholyMight') || groupMinionDb.flag('UnholyMight') ||
        groupMinionDb.flag('Condition:UnholyMight') || Boolean(build.config.rawInputs?.minionBuffUnholyMight);
      const chaoticMight = groupMinionDb.flag('Condition:ChaoticMight') || groupMinionDb.flag('ChaoticMight');
      if (unholyMight) {
        groupMinionDb.addMod({ name: 'PhysicalDamageConvertToChaos', type: 'BASE', value: 100,
          flags: 0, keywordFlags: 0, source: 'Unholy Might' });
      }
      if (chaoticMight) {
        groupMinionDb.addMod({ name: 'PhysicalDamageGainAsChaos', type: 'BASE', value: 30,
          flags: 0, keywordFlags: 0, source: 'Chaotic Might' });
      }
    }
    const minionRes = computeMinionGroupOffence({
      game: build.game,
      minionBase: resolvedMinionBase,
      minionDb: groupMinionDb,
      enemyDb: groupEnemyDb,
      playerDb: skillDb,
      effLevel: activeLevel,
      gemInst: chosenActiveInst,
      minionUnholyMight: Boolean(build.config.rawInputs?.minionbuffUnholyMight),
      offeringSupportEffects: build.game === 'poe2'
        ? resolvePoe2OfferingSupportEffects(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      enemyMarked: typeof build.config.rawInputs?.conditionEnemyMarked === 'boolean'
        ? build.config.rawInputs.conditionEnemyMarked
        : build.skills.some(group => group.enabled &&
          (!group.weaponSets?.length || group.weaponSets.includes(build.activeWeaponSet)) &&
          group.gems.some(gem => gem.enabled && getGemById(build.game, gem.gemId)?.tags.includes('mark'))),
      persistentMinionTypes: build.game === 'poe2'
        ? resolvePoe2PersistentMinionTypes(build.skills, build.activeWeaponSet, id => getGemById('poe2', id)) : undefined,
      equipmentAugments: build.game === 'poe2' ? countPoe2EquipmentAugments(
        Object.entries(build.equipped)
          .filter(([slot]) => !slot.startsWith('Weapon ') || slot.includes('Swap') === (build.activeWeaponSet === 2))
          .flatMap(([, id]) => id && build.items[id] ? [build.items[id]!] : []),
      ) : undefined,
      mainWeaponStats: (() => {
        const weapon = getActiveWeapons(build).main;
        if (!weapon) return undefined;
        const slot = build.activeWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
        return resolveItemEffectiveStats(expandPoe2LocalRunes ? expandPoe2LocalRunes(slot, weapon) : weapon, build.game).weaponStats;
      })(),
      spiritReserved: totalGroupSpirit,
      skillData: selectedMinion ? { ...activeSkillData,
        minionCooldown: selectedMinion.cooldown ?? 0,
        minionDpsMultiplier: selectedMinion.dpsMultiplier ?? 1,
        minionShowAverage: selectedMinion.showAverage ?? false,
      } : activeSkillData,
      enemyConfig: {
        enemyLevel: build.config.enemyLevel,
        enemyFireResist: build.config.enemyFireResist,
        enemyColdResist: build.config.enemyColdResist,
        enemyLightningResist: build.config.enemyLightningResist,
        enemyChaosResist: build.config.enemyChaosResist,
        enemyArmour: build.config.enemyArmour,
        enemyEvasion: build.config.enemyEvasion,
      },
    });
    const pm = minionRes.perMinion;
    const manaCost = activeLevelEntry?.manaCost ?? activeDef.manaCost ?? 15;
    const castSpeed =
      activeDef.castTime && activeDef.castTime > 0
        ? Math.round(
            (1 / activeDef.castTime) *
              (1 + skillDb.sum('INC', 'Speed', ModFlag.Spell | ModFlag.Cast) / 100) *
              skillDb.more('Speed', ModFlag.Spell | ModFlag.Cast) *
              100,
          ) / 100
        : pm.speed;
    return {
      activeCount: minionRes.activeCount,
      groupStackingDps:
        minionRes.total.hitDps +
        minionRes.total.impaleDps +
        minionRes.total.poisonDps +
        minionRes.total.skillDotDps,
      offence: {
        mainSkillName: activeDef.name,
        mainSkillLevel: activeLevel,
        mainSkillBaseLevel: activeBaseLevel,
        mainSkillQuality: activeQuality,
        skillType: 'Spell',
        damageByType: pm.damageByType,
        averageHit: pm.averageHit,
        speed: pm.speed,
        critChance: pm.critChance,
        critMultiplier: pm.critMultiplier,
        hitChance: pm.hitChance,
        effectiveCritMultiplier: pm.effectiveCritMultiplier,
        hitDps: pm.hitDps,
        ...(pm.impaleDps > 0 ? { impaleDps: pm.impaleDps } : {}),
        igniteDps: pm.igniteDps,
        bleedDps: pm.bleedDps,
        poisonDps: pm.poisonDps,
        totalDps: pm.totalDps,
        manaCost,
        manaPerSecond: Math.round(manaCost * castSpeed * 10) / 10,
      },
    };
  }

  const activeWeapons = getActiveWeapons(build);
  const hollowPalmActive = build.game === 'poe2' && !activeWeapons.main && !activeWeapons.off &&
    (skillDb.flag('HollowPalmTechnique') || Boolean(skillDb.getEvalContext().conditions.HollowPalm));
  const mainSlotLabel =
    build.game === 'poe2' && build.activeWeaponSet === 2
      ? 'Weapon 1 Swap'
      : 'Weapon 1';
  const offSlotLabel =
    build.game === 'poe2' && build.activeWeaponSet === 2
      ? 'Weapon 2 Swap'
      : 'Weapon 2';
  const energyBladeWeaponStats = postUniqueRes?.energyBlade?.active
    ? postUniqueRes.energyBlade.weaponStats
    : undefined;
  const mainWeaponStats = energyBladeWeaponStats
    ? energyBladeWeaponStats
    : activeWeapons.main
      ? resolveItemEffectiveStats(
          expandPoe2LocalRunes
            ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
            : activeWeapons.main,
          build.game,
        ).weaponStats
      : undefined;
  const rawOffWeaponStats = energyBladeWeaponStats
    ? (postUniqueRes?.energyBlade?.twoHanded ? undefined : activeWeapons.off ? energyBladeWeaponStats : undefined)
    : activeWeapons.off
      ? resolveItemEffectiveStats(
          expandPoe2LocalRunes
            ? expandPoe2LocalRunes(offSlotLabel, activeWeapons.off)
            : activeWeapons.off,
          build.game,
        ).weaponStats
      : undefined;
  const canWield2HIn1H = canWieldTwoHandedMartialInOneHand(build);
  const isDualWield = Boolean(
    mainWeaponStats &&
      rawOffWeaponStats &&
      canWieldWeaponInOneHand(mainWeaponStats, canWield2HIn1H) &&
      canWieldWeaponInOneHand(rawOffWeaponStats, canWield2HIn1H),
  );
  const offWeaponStats = isDualWield ? rawOffWeaponStats : undefined;
  const weaponStats = mainWeaponStats;

  const isAttack =
    usePartOverride && resolvedPartStats
      ? resolvedPartStats.attack
      : (activeDef.modFlags & ModFlag.Attack) !== 0;
  const isSpell = effectiveSkillTypeSet.has('spell') || activeDef.tags.some((tag) => tag.toLowerCase() === 'spell');
  if (build.game === 'poe1' && isAttack) {
    // PoB's default Animate Guardian equipment set is set 1. When there is
    // only one loadout, its nearby enemy resistance auras stack with ours.
    if (!build.itemSets?.length && build.skills.some((group) => group.enabled &&
      group.gems.some((gem) => gem.enabled && gem.gemId === 'poe1_animateguardian'))) {
      for (const { slot, item } of getActiveEquippedItems(build)) {
        if (!['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(slot)) continue;
        const resistanceAuras = [...item.implicits, ...item.explicits].filter((line) =>
          /^Nearby Enemies have -\d+% to (?:Fire|Cold|Lightning|Chaos|all Elemental) Resistances?$/i.test(line));
        routeModsToActorBuses({ playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
          parseModLines(resistanceAuras, `Animate Guardian: ${item.name}`, { game: 'poe1' }), { game: 'poe1' });
      }
    }
    if (skillDb.flag('ResoluteTechniqueWithoutElementalOverload') &&
      !skillDb.getEvalContext().conditions.HaveElementalOverload) {
      skillDb.setCondition('HaveResoluteTechnique', true);
      for (const name of ['NeverCrit', 'HitsCantBeEvaded']) skillDb.addMod({
        name, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: 'Resolute Technique' });
    }
    if (skillDb.flag('DiamondShrineWhenNoFlasks')) skillDb.addMod({ name: 'DiamondShrineCrit', type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: 'Diamond Shrine' });
  }
  const isShieldOffHandEarly =
    typeof (activeSkillData?.setOffHandPhysicalMin ?? activeDef.skillData?.setOffHandPhysicalMin) === 'number' ||
    typeof (activeSkillData?.setOffHandFireMin ?? activeDef.skillData?.setOffHandFireMin) === 'number' ||
    (typeof (activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime) === 'number' &&
      Number(activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime) > 0);
  const isUnarmedConcoctionEarly =
    effectiveSkillTypeSet.has('requiresoffhandnotweapon') ||
    (build.game === 'poe2' && /\bconcoction\b/i.test(activeDef.name.en));
  const isNonWeaponAttack = build.game === 'poe2' && effectiveSkillTypeSet.has('nonweaponattack') &&
    effectiveSkillTypeSet.has('useglobalstats');
  if (build.game === 'poe2' && isAttack && !effectiveSkillTypeSet.has('usedbytotem')) {
    const requiredWeapons = activeDef.id === 'poe2_defaultunarmedattack'
      ? undefined : getPoe2SkillWeaponTypes(activeDef, chosenActiveInst?.skillIdAttr);
    const hasUsableWeaponBase = !activeWeapons.main?.rawText ||
      !/^(?:Bow|Crossbow|Quarterstaff|Spear|Mace|Talisman)$/i.test(activeWeapons.main.baseName) ||
      Boolean(getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon);
    const matchesWeapon = (type: string) => {
      if (type === 'None') return isUnarmedConcoctionEarly || !mainWeaponStats;
      if (type === 'Staff' && hollowPalmActive) return true;
      if (!hasUsableWeaponBase) return false;
      if (type === 'Spear') return /\bspear\b/i.test(activeWeapons.main?.baseName ?? '');
      if (type === 'Staff') return hollowPalmActive || mainWeaponStats?.weaponType === 'Quarterstaff';
      if (type === 'One Hand Mace') return mainWeaponStats?.weaponType === 'Mace' && !mainWeaponStats.twoHanded;
      if (type === 'Two Hand Mace') return mainWeaponStats?.weaponType === 'Mace' && mainWeaponStats.twoHanded;
      return mainWeaponStats?.weaponType === type;
    };
    if (requiredWeapons?.length && !requiredWeapons.some(matchesWeapon)) {
      const disabled = computeGroupOffence(build, baseBuses, _defence, undefined);
      disabled.offence.skillType = 'Attack';
      disabled.offence.mainSkillName = activeDef.name;
      return disabled;
    }
  }
  const weaponModFlags =
    isAttack && !isShieldOffHandEarly && !isUnarmedConcoctionEarly && !isNonWeaponAttack
      ? weaponTypeToModFlags(hollowPalmActive ? 'Quarterstaff' : weaponStats?.weaponType, hollowPalmActive || weaponStats?.twoHanded) |
        (build.game === 'poe1' && skillDb.flag('CountsAsAllOneHandedMeleeWeaponTypes')
          ? ModFlag.Weapon1H | ModFlag.Sword | ModFlag.Axe | ModFlag.Mace | ModFlag.Dagger | ModFlag.Claw
          : 0)
      : 0;
  let partModFlags = activeDef.modFlags;
  if (usePartOverride && resolvedPartStats) {
    if (resolvedPartStats.melee) partModFlags |= ModFlag.Melee;
    else partModFlags &= ~ModFlag.Melee;
    if (resolvedPartStats.projectile) partModFlags |= ModFlag.Projectile;
    else partModFlags &= ~ModFlag.Projectile;
    if (resolvedPartStats.area) partModFlags |= ModFlag.Area;
    else partModFlags &= ~ModFlag.Area;
  }
  const activeNameLower = activeDef.name.en.trim().toLowerCase();
  if (build.game === 'poe1' && isAttack && activeNameLower === 'shield charge') {
    skillDb.setStat('SkillDistance', Number(build.config.rawInputs?.enemyDistance ??
      build.config.rawInputs?.meleeDistance ?? build.config.rawInputs?.projectileDistance ?? 15));
  }
  if (isAttack && (isUnarmedConcoctionEarly || (!weaponStats && !isShieldOffHandEarly))) {
    skillDb.setCondition('UsingUnarmed', true);
    skillDb.setCondition('Unarmed', true);
  }
  const secondaryCorpseExplosion = build.game === 'poe1' &&
    activeNameLower === 'detonate dead of scavenging' && Boolean(resolvedPartStats?.corpseExplosionDamageType);
  const isSecondaryHerald = build.game === 'poe1' && effectiveSkillTypeSet.has('herald') && !isAttack;
  const flags = activeSkillData?.usesDefaultSkillFlags
    ? ModFlag.Hit
    : secondaryCorpseExplosion
      ? (partModFlags & ~(ModFlag.Spell | ModFlag.Cast)) | ModFlag.Hit
      : isAttack
        ? partModFlags | ModFlag.Attack | ModFlag.Hit | weaponModFlags
        : isSecondaryHerald
          ? (partModFlags & ~ModFlag.Spell) | ModFlag.Cast | ModFlag.Hit
          : build.game === 'poe2' && !isSpell
            ? partModFlags | ModFlag.Hit
            : partModFlags | ModFlag.Spell | ModFlag.Cast | ModFlag.Hit;
  if (hollowPalmActive && isAttack) {
    const [min, max] = POE2_HOLLOW_PALM_PHYSICAL[activeLevel - 1] ?? [0, 0];
    const armourSlots = ['Helmet', 'Body Armour', 'Gloves', 'Boots'] as const;
    const eva = armourSlots.reduce((sum, slot) => sum + (skillDb.getEvalContext().stats[`EvasionOn${slot}`] ?? 0), 0);
    const es = armourSlots.reduce((sum, slot) => sum + (skillDb.getEvalContext().stats[`EnergyShieldOn${slot}`] ?? 0), 0);
    skillDb.addMod({ name: 'PhysicalMin', type: 'BASE', value: min, flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'PhysicalMax', type: 'BASE', value: max, flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'Speed', type: 'MORE', value: Math.floor(eva / 75) * skillDb.sum('BASE', 'HollowPalmAttackSpeedPerEvasion', flags) * 75,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
    skillDb.addMod({ name: 'BaseCritChance', type: 'BASE', value: Math.floor(es / 10) * skillDb.sum('BASE', 'HollowPalmCritPerEs', flags) * 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Hollow Palm Technique' });
  }
  const proxyKwFlags =
    (effectiveSkillTypeSet.has('totem') ||
    effectiveSkillTypeSet.has('summonsattacktotem') ||
    (build.game === 'poe2' &&
      (effectiveSkillTypeSet.has('usedbytotem') || effectiveSkillTypeSet.has('summonstotem')))
      ? KeywordFlag.Totem
      : 0) |
    (effectiveSkillTypeSet.has('trap') || effectiveSkillTypeSet.has('trapped')
      ? KeywordFlag.Trap
      : 0) |
    (effectiveSkillTypeSet.has('mine') || effectiveSkillTypeSet.has('remotemined')
      ? KeywordFlag.Mine
      : 0);
  const kwFlags = activeSkillData?.usesDefaultSkillFlags ? KeywordFlag.Attack | KeywordFlag.Hit : (
    (isAttack
      ? activeDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit
      : isSecondaryHerald
        ? (activeDef.keywordFlags & ~KeywordFlag.Spell) | KeywordFlag.Hit
        : activeDef.keywordFlags | (build.game === 'poe2' && !isSpell ? 0 : KeywordFlag.Spell) | KeywordFlag.Hit) | proxyKwFlags) &
    // PoB 2 sustained ground channels do not have the `hit` base flag.
    // Keep their source damage available for ignite without hit keywords.
    (build.game === 'poe2' && effectiveSkillTypeSet.has('sustained') &&
      effectiveSkillTypeSet.has('createsgroundeffect') && effectiveSkillTypeSet.has('damageovertime')
      ? ~KeywordFlag.Hit : ~0);
  if (martialArtistOption(build, 'haveMountainsTeachings') && skillDb.flag('HasWayOfTheMountain') &&
      isAttack && !activeDef.minionBase && proxyKwFlags === 0 &&
      (!effectiveSkillTypeSet.has('usedbyproxy') || effectiveSkillTypeSet.has('supportedbyhollowform') ||
       isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer') ||
       isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer'))) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: 15, flags: ModFlag.Attack,
      keywordFlags: 0, source: 'Way of the Mountain' });
  }
  if (build.game === 'poe2') {
    if (activeDef.id === 'poe2_perfectstrike' && activeQuality > 0) {
      // PerfectStrikePlayer.altQualityStats is applied alongside its primary
      // quality stat in PoB 2: 2% more Attack Speed per quality.
      skillDb.addMod({ name: 'Speed', type: 'MORE', value: 2 * activeQuality,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Perfect Strike quality' });
    }
    if (!effectiveSkillTypeSet.has('thorns')) {
      // The compact data cannot represent upstream's Thorns mod flag. Its
      // Scavenged Plating flat damage belongs exclusively to reflected Thorns.
      for (const name of ['PhysicalMin', 'PhysicalMax'] as const) {
        const thornsFlat = skillDb.calcStat(name, flags, kwFlags).sources.reduce((sum, mod) =>
          sum + (mod.type === 'BASE' && mod.source === 'Aura/Buff: Scavenged Plating' &&
            typeof mod.value === 'number' ? mod.value : 0), 0);
        if (thornsFlat !== 0) skillDb.addMod({ name, type: 'BASE', value: -thornsFlat,
          flags: 0, keywordFlags: 0, source: 'Scavenged Plating Thorns scope' });
      }
    }
    for (const resource of ['Life', 'Mana'] as const) {
      const percent = skillDb.sum('BASE', `Multiplier:${resource}FlaskMaxChargesPercent`);
      if (percent <= 0) continue;
      let consumed = 0;
      for (const slot of ['Flask 1', 'Flask 2'] as const) {
        const id = build.equipped[slot];
        const flask = id ? build.items[id] : undefined;
        if (!flask || !flask.baseName.toLowerCase().includes(`${resource.toLowerCase()} flask`)) continue;
        const lines = [...flask.implicits, ...flask.explicits];
        const headerMax = Number((flask.rawText ?? '').match(/Consumes \d+ of (\d+) Charges on use/i)?.[1] ?? 0);
        const chargeInc = lines.reduce((n, line) => {
          const match = line.match(/^(\d+)% (increased|reduced) (?:Maximum )?Charges$/i);
          return n + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
        }, 0);
        const maxCharges = headerMax || Math.floor(75 * Math.max(0, 1 + chargeInc / 100));
        consumed += Math.floor(maxCharges * percent / 100);
      }
      skillDb.setMultiplier(`${resource}FlaskChargeConsumed`, consumed);
    }
    // A zero-effect curse is still a curse on the enemy (e.g. Liminal Coil).
    if (skillDb.more('CurseEffect') === 0) {
      const curses = new Set<string>();
      const curseNames = new Set<string>();
      for (const group of build.skills) {
        if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
        for (const gem of group.gems) {
          if (!gem.enabled) continue;
          const def = getGemById('poe2', gem.gemId);
          // CalcPerform counts populated curse slots, excluding marks and
          // curses whose effect is not implemented upstream (e.g. Repulsion).
          // An implemented curse with zero scaled magnitude still has a slot.
          if (def?.category === 'active' && def.tags.includes('curse') && !def.tags.includes('mark') &&
            (def.compiledMods ?? []).some((mod) => mod.target === 'enemy')) {
            curses.add(def.id);
            curseNames.add(def.name.en);
          }
        }
      }
      skillDb.setMultiplier('CurseOnEnemy', Math.min(curses.size,
        Math.max(1, 1 + skillDb.sum('BASE', ['AdditionalCurse', 'CurseLimit', 'EnemyCurseLimit']))));
      // Preserve the occupied slots above while removing their magnitudes.
      // Aura evaluation and the subsequent curse correction can otherwise
      // leave resistance penalties behind despite 100% less Curse Effect.
      for (const [, mods] of groupEnemyDb.entriesByPrefix('')) {
        for (let i = mods.length - 1; i >= 0; i--) {
          const source = mods[i]!.source;
          if (source.startsWith('PoE2 Curse Scaling (') || [...curseNames].some((name) =>
            source === `Aura/Buff: ${name}` || source.startsWith(`Aura/Buff: ${name} (`))) mods.splice(i, 1);
        }
      }
    }
  }

  // Populate dynamic skill stats & combat multipliers on skillDb for ModTag evaluation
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
  // PoE 2 Minion Pact II (`MultiplierThreshold:MinionPresenceCount:1`): auto-detect ONLY sacrificeable active minions
  // (exclude Companion/Rhoa Mount linked with Brutus' Brain or unconfigured companion mounts!)
  if (
    build.game === 'poe2' &&
    (skillDb.getEvalContext().multipliers.MinionPresenceCount ?? 0) <= 0 &&
    build.config.rawInputs?.multiplierMinionPresenceCount === undefined
  ) {
    const hasSacrificeableMinion = build.skills.some((grp) => {
      if (!grp.enabled) return false;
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
        const n = gd.name.en.trim().toLowerCase();
        if (n === 'rhoa mount') return false;
        return Boolean(gd.minionBase || gd.tags.some((t) => t.toLowerCase() === 'minion'));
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
        const newRageMore = Math.floor(curRage * Math.max(0, 1 + totalRageEffInc / 100) + 1e-9);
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
      const skillShockEffMult =
        Math.max(
          0,
          1 +
            (skillDb.sum('INC', shockStatNames, flags, kwFlags) +
              groupEnemyDb.sum('INC', enemyShockStatNames, flags, kwFlags)) /
              100,
        ) *
        skillDb.more(shockStatNames, flags, kwFlags) *
        groupEnemyDb.more(enemyShockStatNames, flags, kwFlags);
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
  // PoE 1 Momentum Support (`MomentumStacks` default 3 -> +60% Attack Speed INC on Shield Charge/attacks)
  if (build.game === 'poe1' && compatibleSupportNames.has('momentum')) {
    skillDb.setMultiplier('MomentumStacks', 3);
    skillDb.setStat('MomentumStacks', 3);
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
      skillDb.sum('BASE', isAttack ? 'IntimidateOnHitChance' : ['IntimidateOnHitChance', 'ChanceToIntimidateOnHit'], flags, kwFlags) > 0 ||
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
      !groupEnemyDb.getEvalContext().conditions.Unnerved &&
      !skillDb.getEvalContext().conditions.EnemyUnnerved
    ) {
      groupEnemyDb.setCondition('Unnerved', true);
      skillDb.setCondition('EnemyUnnerved', true);
      groupEnemyDb.addMod({
        name: 'SpellDamageTaken',
        type: 'INC',
        value: 10,
        flags: 0,
        keywordFlags: 0,
        source: 'Unnerved (On Hit)',
      });
    }
  }
  // PoE 1 Sap of the Seasons `ManaBurn` multiplier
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
      skillDb.setMultiplier('ManaBurn', rawManaBurn);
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
  const effFrenzyCharges = skillDb.getEvalContext().multipliers.FrenzyCharge ?? (build.config.useFrenzyCharges ? build.config.frenzyCharges : 0);
  if (effFrenzyCharges > 0) {
    skillDb.setMultiplier('FrenzyCharge', effFrenzyCharges);
    skillDb.setStat('FrenzyCharges', effFrenzyCharges);
    skillDb.setMultiplier('RemovableFrenzyCharge', effFrenzyCharges);
  }
  const effEnduranceCharges = skillDb.getEvalContext().multipliers.EnduranceCharge ?? (build.config.useEnduranceCharges ? build.config.enduranceCharges : 0);
  if (effEnduranceCharges > 0) {
    skillDb.setMultiplier('EnduranceCharge', effEnduranceCharges);
    skillDb.setStat('EnduranceCharges', effEnduranceCharges);
    skillDb.setMultiplier('RemovableEnduranceCharge', effEnduranceCharges);
  }
  if (
    (build.config.enemyChilled || skillDb.getEvalContext().conditions.EnemyChilled) &&
    skillDb.getEvalContext().multipliers.EnemyChillEffect === undefined
  ) {
    skillDb.setMultiplier('EnemyChillEffect', 10);
  }
  const arcQualChains =
    build.game === 'poe1' &&
    activeNameLower === 'arc' &&
    !(activeDef.qualityCompiledMods && activeDef.qualityCompiledMods.length > 0)
      ? Math.trunc(Math.max(0, activeQuality) * 0.05)
      : 0;
  const rawExtraProj = Math.max(
    0,
    skillDb.sum('BASE', 'ProjectileCount', flags, kwFlags) +
      skillDb.sum('BASE', `ProjectileCount:${activeNameLower}`, flags, kwFlags),
  );
  const addProjAsChains = skillDb.flag('AdditionalProjectilesAddChainsInstead', flags, kwFlags);
  // PoE 1 3.28+ Pact Uptime (CalcOffence.lua:2923-2985: Pact of Beidat / Ghorr / K'Tash / Lycia)
  let pactBeidatExtraChains = 0;
  if (build.game === 'poe1' && !isAttack) {
    let activePactGem: { gem: GemInstance; def: GemDefinition } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (
          gd &&
          (gd.id === 'poe1_pactofbeidat' ||
            gd.id === 'poe1_pactofghorr' ||
            gd.id === 'poe1_pactofktash' ||
            gd.id === 'poe1_pactoflycia')
        ) {
          activePactGem = { gem: gm, def: gd };
          break;
        }
      }
      if (activePactGem) break;
    }
    if (activePactGem) {
      const { gem: pactGem, def: pactDef } = activePactGem;
      const spellSpdMult =
        Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', ModFlag.Spell, 0) / 100) *
        skillDb.more('Speed', ModFlag.Spell, 0);
      const mainSpdMult =
        Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
        skillDb.more('Speed', flags, kwFlags);
      const mainBaseCastTime = Math.max(0.05, activeDef.castTime ?? 0.75);
      const mainPrelimSpeed = mainSpdMult / mainBaseCastTime;
      const repeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
      const empoweredUseRate = Math.max(0.01, mainPrelimSpeed / repeats);
      const pactCastTime = (pactDef.castTime ?? 0.8) / spellSpdMult;
      const pactCdr =
        Math.max(
          0,
          skillDb.sum('INC', 'CooldownRecovery', 0, 0) +
            (pactDef.id === 'poe1_pactofktash' ? Math.floor(Math.max(0, pactGem.quality) * 0.5) : 0),
        );
      const pactCd = (pactDef.cooldown ?? (pactDef.id === 'poe1_pactofktash' ? 6 : 4)) / (1 + pactCdr / 100);
      const pactCount =
        pactDef.id === 'poe1_pactofbeidat'
          ? 6 + Math.floor(Math.max(0, pactGem.quality) * 0.1)
          : pactDef.id === 'poe1_pactofktash'
            ? 1
            : 3;
      const storedUses = 1;
      const uptime = Math.min(1, Math.max(0, ((pactCount / empoweredUseRate) / (pactCd + pactCastTime)) * storedUses));
      const pactMode = String(build.config.rawInputs?.pactMode ?? 'AVERAGE').toUpperCase();
      const effectMult = pactMode === 'MAX' ? 1 : uptime;
      if (pactDef.id === 'poe1_pactofbeidat' && activeNameLower.startsWith('arc')) {
        const sharedEffect = skillDb.calcStat('BeidatPactEffect');
        pactBeidatExtraChains = 4 * (sharedEffect.sources.length ? sharedEffect.base : effectMult);
      }
      if (pactDef.id === 'poe1_pactofghorr') {
        const fleshrendStacks = Number(build.config.rawInputs?.fleshrendStacks ?? 0);
        if (Number.isFinite(fleshrendStacks) && fleshrendStacks > 0) {
          groupEnemyDb.addMod({
            name: 'DamageTakenOverTime',
            type: 'INC',
            value: fleshrendStacks * 25,
            flags: 0,
            keywordFlags: 0,
            source: `Pact of Ghorr (${fleshrendStacks} Fleshrend)`,
          });
        }
      }
    }
  }
  const rawChainBase =
    skillDb.sum('BASE', 'ChainCountMax', flags, kwFlags) +
    arcQualChains +
    pactBeidatExtraChains +
    (addProjAsChains && !skillDb.flag('SingleProjectile', flags, kwFlags)
      ? Math.floor(rawExtraProj * skillDb.more('ProjectileCount', flags, kwFlags))
      : 0);
  const chainMax = Math.max(
    0,
    Math.floor(rawChainBase * skillDb.more('ChainCountMax', flags, kwFlags)),
  );
  const skillChainsUsed = Math.max(
    0,
    Math.min(
      chainMax,
      Number(build.config.rawInputs?.skillChainCount ?? skillDb.sum('BASE', 'ChainCount', flags, kwFlags)),
    ),
  );
  const chainRemaining = Math.max(0, chainMax - skillChainsUsed);
  if (build.game === 'poe1') {
    skillDb.setStat('Chain', skillChainsUsed);
    skillDb.setMultiplier('Chain', skillChainsUsed);
  }
  skillDb.setStat('ChainMax', chainMax);
  skillDb.setMultiplier('ChainMax', chainMax);
  skillDb.setStat('ChainRemaining', chainRemaining);
  skillDb.setMultiplier('ChainRemaining', chainRemaining);
  if (build.game === 'poe2' && activeDef.id === 'poe2_arc' && skillDb.flag('GemlingQuality')) {
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: Math.trunc(Math.max(0, activeQuality) * 0.15),
      flags: ModFlag.Projectile, keywordFlags: 0, source: 'Arc alternate quality',
      tags: [{ type: 'Multiplier', var: 'ChainRemaining' }] });
  }
  const projCount =
    addProjAsChains || skillDb.flag('NoAdditionalProjectiles', flags, kwFlags) ||
    skillDb.flag('SingleProjectile', flags, kwFlags)
      ? 1
      : Math.max(1, Math.floor((1 + rawExtraProj) * skillDb.more('ProjectileCount', flags, kwFlags)));
  skillDb.setStat('ProjectileCount', projCount);
  skillDb.setMultiplier('ProjectileCount', projCount);

  // Kinetic Fusillade Part 1 sequential projectile MORE damage (must apply BEFORE Step E hit damage!)
  if (
    (activeNameLower === 'kinetic fusillade' || activeNameLower === 'kinetic fusillade of detonation') &&
    (resolvedPartStats?.partIndex ?? 1) === 1
  ) {
    const rawMorePerProj =
      typeof activeSkillData?.damagePerProjectile === 'number' ? activeSkillData.damagePerProjectile : 0;
    // PoB1 `act_int.lua:11220`: Kinetic Fusillade scales base `3..9%` by gem level (`floor(3 + (lv-1)*0.25 + 0.5)`) + `0.2%` per 1% quality
    const morePerProj =
      activeNameLower === 'kinetic fusillade'
        ? Math.floor(3 + Math.max(0, Math.min(40, activeLevel) - 1) * 0.25 + 0.5) +
          Math.trunc(Math.max(0, activeQuality) * 0.2)
        : rawMorePerProj;
    if (morePerProj !== 0 && projCount > 1) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: (morePerProj * (projCount - 1)) / 2,
        flags: 0,
        keywordFlags: 0,
        source: `Skill: ${activeDef.name.en}`,
      });
    }
  }

  // Sync skill-injected `Multiplier:*` BASE mods and `Condition:*` FLAG mods into skillDb's eval context
  // (e.g. Blade Vortex `Multiplier:BladeVortexBlade`, `Condition:HaveBladeVortex`, brand/stage part multipliers)
  for (const [mKey] of skillDb.entriesByPrefix('Multiplier:')) {
    const varName = mKey.slice('Multiplier:'.length);
    if (!varName || varName.endsWith('MaxStages')) continue;
    const mVal = skillDb.sum('BASE', mKey, flags, kwFlags);
    if (mVal !== 0) {
      skillDb.setMultiplier(varName, mVal);
    }
  }
  for (const [cKey] of skillDb.entriesByPrefix('Condition:')) {
    const condName = cKey.slice('Condition:'.length);
    if (!condName) continue;
    if (skillDb.flag(cKey, flags, kwFlags)) {
      skillDb.setCondition(condName, true);
    }
  }

  const linkedSnipe = build.game === 'poe1' && activeDef.id !== 'poe1_snipe'
    ? activeCandidates.find((candidate) => candidate.def.id === 'poe1_snipe') : undefined;
  let linkedSnipeStages = 0;
  if (linkedSnipe) {
    const bonuses = resolveGemBonuses(linkedSnipe.def, baseBuses.playerDb, socketedRules);
    const quality = linkedSnipe.inst.quality + bonuses.qualityBonus +
      consumeMatchingSocketBonus(linkedSnipe.def, linkedSnipe.inst.instanceId).qualBonus;
    const level = linkedSnipe.inst.level + bonuses.levelBonus;
    const maxStages = 6 + Math.floor(quality * 0.05);
    linkedSnipeStages = Math.max(1, Math.min(maxStages, Number(build.config.rawInputs?.configSnipeStages ?? maxStages)));
    const mods = resolveGemLevelEntry(linkedSnipe.def, level)?.compiledMods ?? linkedSnipe.def.compiledMods ?? [];
    const value = (name: string) => Number(mods.find((mod) => mod.name === name)?.value ?? 0);
    for (const [perStage, damageFlags] of [[value('snipeHitMulti'), ModFlag.Hit], [value('snipeAilmentMulti'), ModFlag.Ailment]]) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: perStage! * linkedSnipeStages,
        flags: damageFlags!, keywordFlags: 0, source: 'Snipe' });
    }
    skillDb.addMod({ name: 'Damage', type: 'MORE', value: -40, flags: ModFlag.Hit,
      keywordFlags: 0, source: 'Channelled Snipe Support' });
  }
  // PoE 1 Snipe Support (`snipeHitMulti` / `snipeAilmentMulti` * Snipe stages, default 6 max stages)
  if (build.game === 'poe1' && skillDb.flag('TriggeredBySnipe', flags, kwFlags)) {
    const snipeStages = Math.max(
      1,
      Math.round(
        Number(
          build.config.rawInputs?.configSnipeStages ??
            build.config.rawInputs?.snipeStages ??
            skillDb.getEvalContext().multipliers.SnipeStage ??
            6,
        ),
      ),
    );
    const snipeHit = skillDb.sum('BASE', 'snipeHitMulti', flags, kwFlags);
    const snipeAil = skillDb.sum('BASE', 'snipeAilmentMulti', flags, kwFlags);
    if (snipeHit > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: snipeHit * snipeStages,
        flags: ModFlag.Hit,
        keywordFlags: 0,
        source: `Snipe (${snipeStages} stages)`,
      });
    }
    if (snipeAil > 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: snipeAil * snipeStages,
        flags: ModFlag.Ailment,
        keywordFlags: 0,
        source: `Snipe (${snipeStages} stages)`,
      });
    }
  }

  if (build.game === 'poe1') {
    // Configured mana expenditure is additive with expenditure from guard skills.
    const spentContext = skillDb.getEvalContext();
    const configuredManaSpent = spentContext.stats.ManaSpentRecently ?? 0;
    if (configuredManaSpent > 0) {
      skillDb.setMultiplier('ManaSpentRecently', configuredManaSpent +
        (spentContext.multipliers.ManaSpentRecently ?? 0));
    }
  }

  if (build.game === 'poe1' && effectiveSkillTypeSet.has('brand') &&
      skillDb.getEvalContext().multipliers.BrandsAttachedToEnemy === undefined) {
    const attached = Math.max(1, skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags));
    skillDb.setMultiplier('BrandsAttachedToEnemy', attached);
    groupEnemyDb.setMultiplier('BrandsAttachedToEnemy', attached);
  }

  if (build.game === 'poe1') {
    // Bonechill includes generic non-damaging ailment effect as well as chill effect.
    const genericChillEffect = skillDb.sum('INC', 'NonDamagingAilmentEffect');
    const configuredChill = Number(build.config.rawInputs?.conditionEnemyChilledEffect ?? 0) ||
      (!isAttack && (build.config.enemyChilled || build.config.rawInputs?.conditionEnemyChilled === true) ? 30 : 0);
    if (genericChillEffect !== 0 || configuredChill > 0) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('ColdDamageTaken')) {
        for (let index = 0; index < mods.length; index++) {
          const mod = mods[index]!;
          if (mod.source === 'Support: Bonechill' && mod.type === 'INC' && typeof mod.value === 'number') {
            mods[index] = { ...mod, value: Math.min(30, Math.max(configuredChill, mod.value + Math.floor(genericChillEffect / 10))) };
          }
        }
      }
    }
  }

  if (build.game === 'poe1' && build.config.enemyShocked) {
    const shockCap = 50 + Math.max(0, skillDb.sum('BASE', ['ShockMax', 'MaximumShock', 'ShockMaxEffect']));
    const currentShock = skillDb.getEvalContext().multipliers.EnemyShockEffect ?? 0;
    const configuredShock = build.config.shockValue;
    const skillShock = Math.min(shockCap, Math.max(currentShock, configuredShock));
    if (skillShock > currentShock) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: skillShock - currentShock,
        flags: 0, keywordFlags: 0, source: 'Skill maximum shock effect' });
      skillDb.setMultiplier('EnemyShockEffect', skillShock);
      skillDb.setMultiplier('ShockEffect', skillShock / 5);
    }
  }

  if (build.game === 'poe1') {
    for (const slot of ['Weapon 1', 'Weapon 2'] as const) {
      const item = build.items[build.equipped[slot] ?? ''];
      const unlinked = item?.sockets?.trim().split(/\s+/).filter(group => /^[RGBWA]$/i.test(group)).length ?? 0;
      skillDb.setMultiplier(`UnlinkedSocketIn${slot}`, unlinked);
    }
  }

  // Stage multipliers for Channelling & Brand stage skills (CalcPerform.lua:2375-2392)
  const xmlExplicitStages = chosenActiveInst?.stageCount ?? mainGroup.stageCount;
  const blightBaseMaxStages = Math.round(skillDb.sum('BASE', 'BlightBaseMaxStages', flags, kwFlags));
  const isBlightVariant =
    activeNameLower === 'blight' ||
    activeNameLower === 'blight of contagion' ||
    activeNameLower === 'blight of atrophy';
  let declaredMaxStages = Math.round(
    skillDb.sum('BASE', build.game === 'poe1'
      ? [...skillDb.entriesByPrefix('Multiplier:')].find(([key]) => key.toLowerCase() === `multiplier:${noSpaceSkill}maxstages`.toLowerCase())?.[0] ?? `Multiplier:${noSpaceSkill}MaxStages`
      : `Multiplier:${noSpaceSkill}MaxStages`) ||
      (activeNameLower === 'scorching ray' || activeNameLower === 'scorching ray of immolation' ? 8 : 0) ||
      (activeNameLower === 'vaal flameblast' ? 15 : 0) ||
      (activeNameLower === 'bonestorm' ? 20 : 0),
  );
  if (isBlightVariant && (resolvedPartStats?.partIndex ?? 1) === 2) {
    const baseDur =
      typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
        ? activeSkillData.duration
        : 2.5;
    const estCastRate =
      (1 / (activeDef.castTime ?? 0.25)) *
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const estDur =
      baseDur *
      Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
      skillDb.more('Duration', flags, kwFlags);
    const maxCap = blightBaseMaxStages > 0 ? blightBaseMaxStages : activeNameLower === 'blight' ? 20 : 6;
    const sustAfterFirst = Math.max(0, Math.min(Math.floor(estCastRate * estDur) - 1, maxCap - 1));
    declaredMaxStages = sustAfterFirst + 1;
    const lcOfSkill = noSpaceSkill.replace(/Of/g, 'of');
    skillDb.setMultiplier(`${noSpaceSkill}Stage`, declaredMaxStages);
    skillDb.setMultiplier(`${noSpaceSkill}StageAfterFirst`, sustAfterFirst);
    skillDb.setMultiplier(`${lcOfSkill}Stage`, declaredMaxStages);
    skillDb.setMultiplier(`${lcOfSkill}StageAfterFirst`, sustAfterFirst);
  } else if (declaredMaxStages > 0 || isBlightVariant) {
    const effMaxCap =
      declaredMaxStages > 0
        ? declaredMaxStages
        : blightBaseMaxStages > 0
          ? blightBaseMaxStages
          : activeNameLower === 'blight'
            ? 20
            : 6;
    let effStages =
      xmlExplicitStages !== undefined
        ? Math.max(1, Math.min(effMaxCap, xmlExplicitStages))
        : build.game === 'poe2' && (activeNameLower === 'supercharged slam' || activeNameLower === 'flameblast')
          ? 1
          : effMaxCap;
    if (activeNameLower === 'penance brand of dissipation' && xmlExplicitStages === undefined) {
      effStages = Math.min(20, effMaxCap);
    }
    const afterFirst = Math.max(0, effStages - 1);
    const lcOfSkill = noSpaceSkill.replace(/Of/g, 'of');
    skillDb.setMultiplier(`${noSpaceSkill}Stage`, effStages);
    skillDb.setMultiplier(`${noSpaceSkill}StageAfterFirst`, afterFirst);
    skillDb.setMultiplier(`${lcOfSkill}Stage`, effStages);
    skillDb.setMultiplier(`${lcOfSkill}StageAfterFirst`, afterFirst);
  }
  // Bane / Bane of Condemnation: `Multiplier:CurseApplied` = count of enabled linked Curse gems
  if (build.game === 'poe1' && (activeNameLower === 'bane' || activeNameLower === 'bane of condemnation')) {
    let linkedCurses = 0;
    for (const gm of mainGroup.gems) {
      if (!gm.enabled || gm === chosenActiveInst) continue;
      const gd = getGemById('poe1', gm.gemId);
      if (gd && gd.tags.some((t) => t.toLowerCase() === 'curse' || t.toLowerCase() === 'hex')) {
        linkedCurses++;
      }
    }
    if (linkedCurses > 0) {
      skillDb.setMultiplier('CurseApplied', linkedCurses);
    }
  }
  // Elemental Hit: 10% more Damage per Elemental Ailment on Enemy (only when not already provided by compiledMods)
  if (build.game === 'poe1' && activeNameLower.startsWith('elemental hit')) {
    const conds = skillDb.getEvalContext().conditions;
    const eConds = groupEnemyDb.getEvalContext().conditions;
    let eleAilments = 0;
    for (const [pKey, eKey] of [
      ['EnemyIgnited', 'Ignited'],
      ['EnemyChilled', 'Chilled'],
      ['EnemyFrozen', 'Frozen'],
      ['EnemyShocked', 'Shocked'],
      ['EnemyScorched', 'Scorched'],
      ['EnemyBrittle', 'Brittle'],
      ['EnemySapped', 'Sapped'],
    ] as const) {
      if (conds[pKey] || eConds[eKey]) eleAilments++;
    }
    if (eleAilments > 0) {
      skillDb.setMultiplier('ElementalHitAilmentOnEnemy', eleAilments);
      const damageEntry = skillDb.entriesByPrefix('Damage').find(([k]) => k === 'Damage');
      const alreadyHasEhCmod = Boolean(
        damageEntry &&
          damageEntry[1].some(
            (m) =>
              m.type === 'MORE' &&
              m.tags?.some((t) => t.type === 'Multiplier' && t.var === 'ElementalHitAilmentOnEnemy'),
          ),
      );
      if (!alreadyHasEhCmod) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: eleAilments * 10,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: `Elemental Hit (${eleAilments} Elemental Ailments)`,
        });
      }
    }
  }

  // Wintertide Brand Part 1 (Average Damage) & Part 2 (Manual Stages) stage multiplier (PoB1 act_int.lua:21275)
  if (activeNameLower === 'wintertide brand') {
    const wbMaxStages = Math.max(1, Math.round(skillDb.sum('BASE', 'Multiplier:WintertideBrandMaxStages') || 20));
    const wbDmgPerStage = skillDb.sum('BASE', 'Multiplier:WintertideBrandDamagePerStage') || 20;
    const wbPartIdx = resolvedPartStats?.partIndex ?? 1;
    if (wbPartIdx === 1) {
      const repFreq =
        typeof activeSkillData?.repeatFrequency === 'number' && activeSkillData.repeatFrequency > 0
          ? activeSkillData.repeatFrequency
          : 0.25;
      const actRate =
        (1 + skillDb.sum('INC', ['Speed', 'BrandActivationFrequency'], flags, kwFlags) / 100) *
        skillDb.more('BrandActivationFrequency', flags, kwFlags);
      const hitInterval = repFreq / Math.max(0.05, actRate);
      const baseDur =
        typeof activeSkillData?.duration === 'number' && activeSkillData.duration > 0
          ? activeSkillData.duration
          : 3.0;
      const durMult =
        Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const effDur = baseDur * durMult;
      const reachedStages = Math.min(Math.floor(effDur / Math.max(0.01, hitInterval)), wbMaxStages);
      const timeToMax = reachedStages * hitInterval;
      const timeAtMax = Math.max(0, effDur - timeToMax);
      const avgStages =
        effDur > 0
          ? ((reachedStages * (reachedStages - 1) * 0.5) * hitInterval + reachedStages * timeAtMax) / effDur
          : reachedStages;
      const avgDmgMult = avgStages * wbDmgPerStage;
      const endBase = typeof activeSkillData?.durationTertiary === 'number' ? activeSkillData.durationTertiary : 1.0;
      const endDur = endBase * durMult;
      const endUptime = effDur > 0 ? Math.min(1, endDur / effDur) : 0;
      const attachedLimit = Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)));
      const endDmgMult = reachedStages * wbDmgPerStage;
      const wbTotalMore = attachedLimit * (100 + avgDmgMult) + endUptime * (100 + endDmgMult) - 100;
      if (wbTotalMore !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: wbTotalMore,
          flags: ModFlag.Dot,
          keywordFlags: 0,
          source: 'Wintertide Brand Average Multiplier',
        });
      }
    } else if (wbPartIdx === 2 && wbDmgPerStage > 20) {
      // Part 2 cmods already apply base 20% MORE per stage; apply only the quality delta (+0.25%/Q per stage)
      const manualStages = Math.min(wbMaxStages, Math.max(0, xmlExplicitStages ?? wbMaxStages));
      if (manualStages > 0) {
        const baseMult = 100 + manualStages * 20;
        const qualMult = 100 + manualStages * wbDmgPerStage;
        const qualDeltaMore = (qualMult / baseMult - 1) * 100;
        if (qualDeltaMore > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: qualDeltaMore,
            flags: ModFlag.Dot,
            keywordFlags: 0,
            source: `Wintertide Brand Quality (${manualStages} Stages)`,
          });
        }
      }
    }
  }

  // Blood Sacrament (Relic of the Pact): ChannelledLifeReservedPerStage (PoB1 other.lua:669-688)
  if (activeNameLower === 'blood sacrament' && _defence.life > 1) {
    // The legacy parser names generic efficiency ManaReservationEfficiency.
    // Resolve the generic text separately here so mana-only efficiency cannot affect life reservation.
    const reservationTree = getTreeForGame('poe1', build.tree.treeVersion);
    const genericLines = build.config.customMods.split(/\r?\n/);
    const activeItemIds = new Set([...Object.values(build.equipped), ...Object.values(build.tree.socketedJewels ?? {})]);
    for (const id of activeItemIds) {
      const item = build.items[id];
      if (item) genericLines.push(...item.implicits, ...item.explicits);
    }
    for (const id of build.tree.allocatedNodeIds) {
      const node = reservationTree.nodes[id];
      if (!node) continue;
      const override = build.tree.nodeOverrides?.[id];
      genericLines.push(...(override?.stats ?? node.stats));
      if (!override) genericLines.push(...(node.masteryEffects?.find(effect =>
        effect.id === Number(build.tree.masteryEffects?.[id]))?.stats ?? []));
    }
    const genericEfficiency = genericLines.reduce((sum, line) => {
      const match = line.replace(/\{[^}]*\}/g, '').trim()
        .match(/^(\d+)% (increased|reduced) Reservation Efficiency of Skills$/i);
      return sum + (match ? Number(match[1]) * (match[2]!.toLowerCase() === 'reduced' ? -1 : 1) : 0);
    }, 0);
    const efficiency = genericEfficiency + skillDb.sum('INC', 'LifeReservationEfficiency', flags, kwFlags);
    const reservedMore = skillDb.more(['LifeReserved', 'Reserved'], flags, kwFlags);
    const reservedInc = skillDb.sum('INC', ['LifeReserved', 'Reserved'], flags, kwFlags);
    const percentPerStage = Math.round(200 * poe1SupportCostMultiplier *
      (1 + reservedInc / 100) * reservedMore / Math.max(0.001, 1 + efficiency / 100)) / 100;
    const reservedPercent = percentPerStage * (xmlExplicitStages ?? declaredMaxStages);
    const canRelease = reservedPercent < 100;
    skillDb.setMultiplier('ChannelledLifeReservedPercentPerStage', canRelease ? reservedPercent : 0);
    skillDb.setMultiplier('ChannelledLifeReservedPerStage',
      canRelease ? Math.floor(_defence.life * reservedPercent / 1000) : 0);
  }

  // Boneshatter / Complex Trauma sustainable TraumaStacks (CalcOffence.lua:2890-2928)
  if (build.game === 'poe1' && skillDb.flag('HasTrauma', flags, kwFlags)) {
    const explicitTrauma = Number(build.config.rawInputs?.traumaStacks ?? build.config.rawInputs?.multiplierTraumaStacks ?? 0);
    let traumaStacks = explicitTrauma > 0 ? Math.round(explicitTrauma) : 0;
    if (traumaStacks <= 0) {
      const baseTraumaDur = Math.max(1, skillDb.sum('BASE', 'TraumaDuration', flags, kwFlags) || 6);
      const durMult =
        Math.max(0.1, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) *
        skillDb.more('Duration', flags, kwFlags);
      const effTraumaDur = baseTraumaDur * durMult;
      const wAps = weaponStats?.attacksPerSecond ?? 1.2;
      const atkSpdMult = activeDef.attackSpeedMultiplier ?? 0.85;
      const minActionSpeed = skillDb.max('MinimumActionSpeed', flags, kwFlags) ??
        (skillDb.flag('OneStepAhead', flags, kwFlags) ? 105 : 0);
      const actionSpeed = Math.max(minActionSpeed, 100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags), 1) / 100;
      const speedPerTrauma = skillDb.sum('INC', 'SpeedPerTrauma', flags, kwFlags);
      const speedInc = skillDb.sum('INC', 'Speed', flags, kwFlags);
      const rateBeforeInc =
        wAps *
        atkSpdMult *
        skillDb.more('Speed', flags, kwFlags) * actionSpeed;
      const repeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
      const traumaPerAttack = 1 + Math.min(skillDb.sum('BASE', 'ExtraTrauma', flags, kwFlags), 100) / 100;
      const accuracy = Math.max(1, skillDb.calcStat('Accuracy', flags, kwFlags).total * skillDb.more('AccuracyVsEnemy', flags, kwFlags));
      const enemyEvasion = Math.max(1, (build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion')) *
        Math.max(0.1, 1 + groupEnemyDb.sum('INC', 'Evasion') / 100) * groupEnemyDb.more('Evasion') *
        (build.config.enemyBlinded || skillDb.getEvalContext().conditions.EnemyBlinded || groupEnemyDb.getEvalContext().conditions.Blinded
          ? Math.max(0.1, 1 - 0.2 * Math.max(0, 1 + skillDb.sum('INC', 'BlindEffect') / 100)) : 1));
      const hitChance = skillDb.flag('HitsCantBeEvaded', flags, kwFlags) || skillDb.flag('CannotBeEvaded', flags, kwFlags) || activeSkillData?.cannotBeEvaded
        ? 1 : Math.min(100, Math.max(5, Math.round(125 * accuracy / (accuracy + Math.pow(enemyEvasion / 5, 0.9))) *
          Math.max(0, 1 + skillDb.sum('INC', 'HitChance', flags, kwFlags) / 100) * skillDb.more('HitChance', flags, kwFlags))) / 100;
      const traumaRate = traumaPerAttack * hitChance * rateBeforeInc / repeats;
      // Solve the feedback from attack speed per Trauma; upstream retains the
      // fractional sustainable count and floors only when a modifier asks for it.
      traumaStacks = traumaRate * Math.max(0.05, 1 + speedInc / 100) /
        (1 / effTraumaDur - traumaRate * speedPerTrauma / 100);
      if (traumaStacks < 0 || rateBeforeInc * (1 + (speedInc + speedPerTrauma * traumaStacks) / 100) > repeats / 0.033) {
        traumaStacks = traumaPerAttack * hitChance * effTraumaDur / 0.033;
      }
      // The skill's Multiplier tag enforces TraumaStacksMax. The hit that
      // reaches the cap still receives its damage bonus before stacks clear.
    }
    skillDb.setMultiplier('TraumaStacks', traumaStacks);
    skillDb.setMultiplier('SustainableTraumaStacks', traumaStacks);
  }

  // Nightblade Elusive Crit Multiplier scaling (PoB1 CalcPerform.lua:828-855 & CalcOffence.lua:558-562)
  if (
    build.game === 'poe1' &&
    skillDb.flag('SupportedByNightblade') &&
    (Boolean(build.config.rawInputs?.buffElusive) || skillDb.flag('Condition:CanBeElusive'))
  ) {
    skillDb.setCondition('Elusive', true);
    const nbBase = skillDb.sum('BASE', 'NightbladeElusiveCritMultiplier', flags, kwFlags);
    if (nbBase > 0) {
      const overrideElusive =
        typeof build.config.rawInputs?.overrideBuffElusive === 'number'
          ? build.config.rawInputs.overrideBuffElusive
          : typeof build.config.rawInputs?.overrideElusive === 'number'
            ? build.config.rawInputs.overrideElusive
            : undefined;
      const maxSkillElusiveInc = Math.max(0, skillDb.max('ElusiveEffect', flags, kwFlags) ?? 40);
      const elusiveInc =
        skillDb.sum(
          'INC',
          ['ElusiveEffect', 'NightbladeElusiveEffect', 'NightbladeSupportedElusiveEffect', 'BuffEffectOnSelf', 'BuffEffect'],
          flags,
          kwFlags,
        ) + maxSkillElusiveInc;
      const elusiveMore = skillDb.more(['ElusiveEffect', 'BuffEffectOnSelf'], flags, kwFlags);
      const peakElusivePct = Math.max(0, (100 + elusiveInc) * elusiveMore);
      const avgElusivePct =
        overrideElusive !== undefined ? Math.min(overrideElusive, peakElusivePct) : peakElusivePct * 0.5;
      const nbCritBonus = Math.floor((nbBase * Math.max(0, avgElusivePct)) / 100 + 1e-9);
      if (nbCritBonus > 0) {
        skillDb.addMod({
          name: 'CritMultiplier',
          type: 'BASE',
          value: nbCritBonus,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Nightblade (Elusive)',
        });
      }
    }
  }

  // Cruelty default DoT multiplier when linked (40% max Cruelty unless overridden)
  if (skillDb.flag('Cruelty') && skillDb.getEvalContext().multipliers.Cruelty === undefined) {
    skillDb.setMultiplier('Cruelty', 40);
  }
  // Linking Lifetap converts the cost; its damage buff is configured separately.
  if (compatibleSupportNames.has('lifetap')) {
    skillDb.setCondition('Lifetap', build.game !== 'poe1' || Boolean(
      build.config.rawInputs?.buffLifetap === true ||
      skillDb.getEvalContext().conditions.Lifetap ||
      skillDb.flag('Condition:Lifetap'),
    ));
  }
  if (build.game === 'poe1' && skillDb.flag('CostLifeInsteadOfMana', flags, kwFlags)) {
    skillDb.addMod({ name: 'HybridManaAndLifeCost_Life', type: 'BASE', value: 100,
      flags: 0, keywordFlags: 0, source: 'Life Cost Conversion' });
  }
  if (compatibleSupportNames.has('inspiration') || compatibleSupportNames.has('awakened inspiration')) {
    const maxInsp = Math.max(5, 5 + skillDb.sum('BASE', 'InspirationMaxCharges', flags, kwFlags));
    skillDb.setMultiplier('InspirationCharge', maxInsp);
  }
  if (compatibleSupportNames.has('trinity') || compatibleSupportNames.has('awakened trinity')) {
    if (
      build.config.rawInputs?.configResonanceCount === undefined &&
      skillDb.getEvalContext().multipliers.ResonanceCount === undefined
    ) {
      const resVal = build.game === 'poe2' ? 0 : 50;
      skillDb.setMultiplier('ResonanceCount', resVal);
      skillDb.setStat('ResonanceCount', resVal);
    }
  }
  if (build.game === 'poe1' && compatibleSupportNames.has('unholy trinity')) {
    if (
      build.config.rawInputs?.configUnholyResonanceCount === undefined &&
      skillDb.getEvalContext().multipliers.UnholyResonanceCount === undefined
    ) {
      skillDb.setMultiplier('UnholyResonanceCount', 0);
      skillDb.setStat('UnholyResonanceCount', 0);
    }
  }
  skillDb.setCondition('MeleeProximity', true);
  skillDb.setCondition('averageRepeat', true);
  const stoicismSec = Number(build.config.rawInputs?.stoicismSeconds ?? 0);
  if (
    stoicismSec > 0 &&
    (compatibleSupportNames.has('stoicism i') || compatibleSupportNames.has('stoicism ii'))
  ) {
    skillDb.setCondition('UsingStoicism', true);
    skillDb.setMultiplier('StoicismSeconds', Math.min(10, stoicismSec));
  }
  if (
    effectiveSkillTypeSet.has('channelling') ||
    effectiveSkillTypeSet.has('channel') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'channelling')
  ) {
    skillDb.setCondition('Channelling', true);
    if (build.game === 'poe2') {
      const burgeonCap = skillDb.sum('BASE', 'Multiplier:BurgeonDamageCap', flags, kwFlags);
      const burgeonPerSec = compatibleSupportNames.has('burgeon ii') ? 20 : 10;
      const maxChanSec = burgeonCap > 0 ? burgeonCap / burgeonPerSec : 2;
      // PoB 2 defaults ChannellingTime to 0 unless explicitly configured (prevents bogus Burgeon II +40% MORE)
      const rawChanSec = Number(build.config.rawInputs?.channellingTime ?? 0);
      if (Number.isFinite(rawChanSec) && rawChanSec > 0) {
        skillDb.setMultiplier('ChannellingTime', Math.min(maxChanSec, rawChanSec));
      }
    } else {
      // PoE 1 Focused Channelling (`24% MORE/s`, cap 60% = 2.5s)
      const rawChanSec = Number(
        build.config.rawInputs?.configChannellingTime ??
          build.config.rawInputs?.channellingTime ??
          (compatibleSupportNames.has('focused channelling') ? 2.5 : 0),
      );
      if (Number.isFinite(rawChanSec) && rawChanSec > 0) {
        skillDb.setMultiplier('ChannellingTime', Math.min(2.5, rawChanSec));
      }
    }
  }
  const hasLevelManaCost = activeLevelEntry?.manaCost !== undefined;
  const rawBaseMana = activeLevelEntry?.manaCost ?? activeDef.manaCost ?? Math.round(8 + activeLevel * 1.6);
  const levelScaledMana = hasLevelManaCost
    ? rawBaseMana
    : rawBaseMana * Math.pow(1.09, Math.max(0, activeLevel - 20));
  const supCostMult =
    build.game === 'poe2'
      ? Math.pow(1.12, Math.max(0, compatibleSupportNames.size))
      : poe1SupportCostMultiplier;
  const baseSkillManaCost = levelScaledMana * supCostMult;
  const lifeCostConvPct = Math.min(
    100,
    Math.max(
      skillDb.flag('BloodMagic') ? 100 : 0,
      skillDb.sum('BASE', ['HybridManaAndLifeCost_Life', 'SkillManaCostConvertToLifeCost'], flags, kwFlags),
    ),
  );
  const lifeCostMore = skillDb.more('LifeCost', flags, kwFlags);
  const nonChanLifeCostPct =
    build.game === 'poe2' &&
    !isAttack &&
    !effectiveSkillTypeSet.has('channelling') &&
    !effectiveSkillTypeSet.has('channel')
      ? Math.max(0, skillDb.sum('BASE', 'NonChannellingSpellLifeCostPct', flags, kwFlags))
      : 0;
  const extraNonChanLifeCost =
    nonChanLifeCostPct > 0 ? Math.round((_defence.life * nonChanLifeCostPct) / 100) : 0;
  const estLifeCost = build.game === 'poe1'
    ? Math.floor(((levelScaledMana * lifeCostConvPct / 100 + skillDb.sum('BASE', 'LifeCostBase', flags, kwFlags)) *
      supCostMult * Math.max(0, 1 + skillDb.sum('INC', ['Cost', 'LifeCost', 'ManaCost'], flags, kwFlags) / 100) *
      skillDb.more(['Cost', 'LifeCost'], flags, kwFlags)) + 1e-6)
    : Math.round(((baseSkillManaCost * lifeCostConvPct) / 100) * lifeCostMore) + extraNonChanLifeCost;
  const estManaCost = Math.max(0, Math.round(baseSkillManaCost - estLifeCost));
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
    activeSkillData?.triggeredByGeneralsCry || (isAttack && (flags & ModFlag.Melee) !== 0 &&
      !effectiveSkillTypeSet.has('channel') && !effectiveSkillTypeSet.has('channelling') &&
      mainGroup.gems.some((gem) => gem.enabled && getGemById('poe1', gem.gemId)?.name.en === "General's Cry")));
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
  if (isExertableMelee) {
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
    const exertActionSpeed = Math.max(
      skillDb.max('MinimumActionSpeed', flags, kwFlags) ?? 0,
      100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags), 100,
    ) / 100;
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
          // Socketed modifiers are deliberately excluded from the global bus.
          // Reintroduce them only for this item's warcries (e.g. extra stored uses).
          cryDb.addMods(parseModLines(cryItemLines, `Warcry Item: ${cryItem?.name ?? ''}`, { game: 'poe1' })
            .filter((m) => m.tags?.some((t) => t.type === 'SocketedIn' && !t.slotName)));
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
            (gd.castTime ?? 0.8) / (Math.max(0.001, 1 + cryDb.sum('INC', 'WarcrySpeed', 0, cryKw) / 100) * cryDb.more('WarcrySpeed', 0, cryKw) * exertActionSpeed));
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
      if (exertingWarcries.has('rallying cry')) {
        // PoB1 act_str.lua: Rallying Cry exerts for 5% MORE Attack Damage per nearby ally (max 25% at 5 allies; 0% with 0 allies)
        const rawAllies =
          build.config.rawInputs?.multiplierNearbyAlly ??
          build.config.rawInputs?.multiplierNearbyAllies ??
          build.config.rawInputs?.nearbyAllies ??
          build.config.rawInputs?.alliesInPresence;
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
  const linkedGeneralsCryGem =
    build.game === 'poe1' &&
    isAttack &&
    (flags & ModFlag.Melee) !== 0 &&
    (activeNameLower === 'blade flurry' || (!effectiveSkillTypeSet.has('channel') &&
    !activeDef.tags.some((t) => t.toLowerCase() === 'channelling')))
      ? mainGroup.gems.find((g) => {
          if (!g.enabled) return false;
          const d = getGemById('poe1', g.gemId);
          return Boolean(d && d.name.en.trim().toLowerCase() === "general's cry");
        })
      : undefined;
  if (linkedGeneralsCryGem) {
    skillDb.addMod({ name: 'ForceMainHand', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: "General's Cry" });
    const gcDef = getGemById('poe1', linkedGeneralsCryGem.gemId)!;
    const gcLv = Math.min(40, Math.max(1, linkedGeneralsCryGem.level));
    const gcSupportDef = getGemById('poe1', 'poe1_generalscrysupport') ?? gcDef;
    const gcEntry = resolveGemLevelEntry(gcSupportDef, gcLv);
    const gcCmods = gcEntry?.compiledMods ?? gcSupportDef.compiledMods ?? [];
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
  if (
    isAttack &&
    weaponStats?.weaponType === 'Bow' &&
    (skillDb.flag('ProjSpeedAppliesToBowDamage', flags, kwFlags) ||
      skillDb.flag('ProjectileSpeedAppliesToBowDamage', flags, kwFlags))
  ) {
    const projSpeedInc = skillDb.sum('INC', 'ProjectileSpeed', flags, kwFlags);
    if (projSpeedInc !== 0) {
      skillDb.addMod({
        name: 'Damage',
        type: 'INC',
        value: projSpeedInc,
        flags: ModFlag.Bow,
        keywordFlags: 0,
        source: 'Feathered Fletching (Projectile Speed)',
      });
    }
  }

  // PoE 2 Lich Price of Power: Spells consume a Power Charge if able to deal 40% more Damage
  if (!isAttack && activePowerCharges > 0) {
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

  const hasResolvedPartDmg = Boolean(
    usePartOverride && resolvedPartStats && Object.keys(resolvedPartStats.baseDamage).length > 0,
  );
  const inheritsPartDamage = build.game === 'poe1' && hasResolvedPartDmg &&
    !Object.keys(resolvedPartStats?.selectedPart?.levels ?? {}).length &&
    DAMAGE_TYPES.every(type => (resolvedPartStats?.baseDamage[type] ?? []).every((value, index) =>
      value === activeDef.baseDamage?.[type]?.[index]) &&
      Boolean(resolvedPartStats?.baseDamage[type]) === Boolean(activeDef.baseDamage?.[type]));
  const resolvedPartOrBaseDmg = inheritsPartDamage
    ? (activeLevelEntry?.baseDamage ?? activeDef.baseDamage)
    : hasResolvedPartDmg ? resolvedPartStats!.baseDamage
      : (activeLevelEntry?.baseDamage ?? activeDef.baseDamage);
  const levelFactor = activeLevelEntry || hasResolvedPartDmg ? 1 : getLevelScalingFactor(activeLevel);
  let effectiveness =
    ((usePartOverride && !inheritsPartDamage ? resolvedPartStats?.damageEffectivenessPct : undefined) ??
      activeLevelEntry?.damageEffectivenessPct ??
      activeDef.damageEffectivenessPct ??
      100) / 100;

  if (build.game === 'poe1' && (kwFlags & KeywordFlag.Totem) !== 0) {
    skillDb.setCondition('SummonedTotemRecently', true);
    const configured = build.config.rawInputs?.TotemsSummoned;
    const limit = resolvePoe1TotemLimit(skillDb, flags, kwFlags,
      compatibleSupportNames.has('ballista totem') || effectiveSkillTypeSet.has('totemsareballistae'));
    const summoned = typeof configured === 'number' && Number.isFinite(configured)
      ? Math.max(0, Math.floor(configured))
      : Math.max(limit, skillDb.getEvalContext().multipliers.SummonedTotem ?? 0);
    skillDb.setStat('ActiveTotemLimit', limit);
    for (const name of ['SummonedTotem', 'TotemsSummoned', 'ActiveTotem']) {
      skillDb.setMultiplier(name, summoned);
      groupEnemyDb.setMultiplier(name, summoned);
    }
  }

  // Step A: Base Min/Max per DamageType before conversion
  const baseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const baseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };

  if (build.game === 'poe1' && isAttack && isDualWield && mainWeaponStats && offWeaponStats) {
    skillDb.setCondition('WieldingDifferentWeaponTypes', mainWeaponStats.weaponType !== offWeaponStats.weaponType);
  }
  const forceMainHand = build.game === 'poe1' && skillDb.flag('ForceMainHand', flags, kwFlags);
  const doubleHitsDualWield = Boolean(
    build.game === 'poe1' && isDualWield && !forceMainHand && activeSkillData?.doubleHitsWhenDualWielding,
  );
  const mainHandDamageScale = (dt: DamageType): number => {
    if (!doubleHitsDualWield && !forceMainHand) return 1;
    const names = ['Damage', `${dt}Damage`, ...(['Fire', 'Cold', 'Lightning'].includes(dt) ? ['ElementalDamage'] : [])];
    const conditions = skillDb.getEvalContext().conditions;
    const previousMain = Boolean(conditions.MainHandAttack);
    const previousOff = Boolean(conditions.OffHandAttack);
    skillDb.setCondition('MainHandAttack', false);
    skillDb.setCondition('OffHandAttack', false);
    const ordinary = skillDb.more(names, flags, kwFlags) * Math.max(0, 1 + skillDb.sum('INC', names, flags, kwFlags) / 100);
    skillDb.setCondition('MainHandAttack', true);
    const mainNames = [...names, 'MainHandDamage'];
    const main = skillDb.more(mainNames, flags, kwFlags) * Math.max(0, 1 + skillDb.sum('INC', mainNames, flags, kwFlags) / 100);
    skillDb.setCondition('MainHandAttack', previousMain);
    skillDb.setCondition('OffHandAttack', previousOff);
    return ordinary > 0 ? main / ordinary : 1;
  };
  if (build.game === 'poe2' && isDualWield && activeSkillData?.doubleHitsWhenDualWielding) {
    skillDb.addMod({
      name: 'DPS',
      type: 'MORE',
      value: 100,
      flags: 0,
      keywordFlags: 0,
      source: 'Hits with both weapons',
    });
  }
  const rawOffHandMin = activeSkillData?.setOffHandPhysicalMin ?? activeDef.skillData?.setOffHandPhysicalMin;
  const rawOffHandMax = activeSkillData?.setOffHandPhysicalMax ?? activeDef.skillData?.setOffHandPhysicalMax;
  const rawOffHandFireMin = activeSkillData?.setOffHandFireMin ?? activeDef.skillData?.setOffHandFireMin;
  const rawOffHandFireMax = activeSkillData?.setOffHandFireMax ?? activeDef.skillData?.setOffHandFireMax;
  const rawOffHandAtkTime = activeSkillData?.setOffHandAttackTime ?? activeDef.skillData?.setOffHandAttackTime;
  const offHandSetMin = typeof rawOffHandMin === 'number' ? rawOffHandMin : undefined;
  const offHandSetMax = typeof rawOffHandMax === 'number' ? rawOffHandMax : undefined;
  const offHandFireMin = typeof rawOffHandFireMin === 'number' ? rawOffHandFireMin : undefined;
  const offHandFireMax = typeof rawOffHandFireMax === 'number' ? rawOffHandFireMax : undefined;
  const offHandAttackTimeMs =
    typeof rawOffHandAtkTime === 'number' && rawOffHandAtkTime > 0
      ? rawOffHandAtkTime
      : undefined;
  const isShieldOffHandAttack =
    offHandSetMin !== undefined ||
    offHandFireMin !== undefined ||
    offHandAttackTimeMs !== undefined;
  if (isShieldOffHandAttack) {
    skillDb.setCondition('OffHandAttack', true);
  }
  const isUnarmedConcoction =
    effectiveSkillTypeSet.has('requiresoffhandnotweapon') ||
    (build.game === 'poe2' && /\bconcoction\b/i.test(activeDef.name.en));

  if (isAttack) {
    const partAtkMultPct = usePartOverride ? resolvedPartStats?.attackDamageMultiplierPct : undefined;
    const baseAtkPct =
      partAtkMultPct ??
      activeLevelEntry?.attackDamageMultiplierPct ??
      activeDef.attackDamageMultiplierPct ??
      100;
    const atkMult =
      activeLevelEntry || partAtkMultPct !== undefined
        ? baseAtkPct / 100
        : (baseAtkPct / 100) * Math.pow(1.03, activeLevel - 20);
    // PoB 2 CalcOffence.lua:4131-4136: all PoE 2 attacks (including Concoctions) scale added flat damage by level-scaled `baseMultiplier` (`atkMult`)
    if (build.game === 'poe2') {
      effectiveness = atkMult;
    }
    if (isShieldOffHandAttack) {
      if (offHandSetMin !== undefined && offHandSetMax !== undefined) {
        baseMin.Physical += offHandSetMin * atkMult;
        baseMax.Physical += offHandSetMax * atkMult;
      }
      if (offHandFireMin !== undefined && offHandFireMax !== undefined) {
        baseMin.Fire += offHandFireMin * atkMult;
        baseMax.Fire += offHandFireMax * atkMult;
      }
      // `off_hand_minimum/maximum_added_physical_damage_per_15_shield_armour_and_evasion_rating` uses `statList` in PoB
      // so `cmods` has the per-15 base value without a single-stat PerStat tag; add remaining `(chunks - 1)` shield bonus here.
      const shieldArmEva =
        (skillDb.getEvalContext().stats['ArmourOnWeapon 2'] ?? 0) +
        (skillDb.getEvalContext().stats['EvasionOnWeapon 2'] ?? 0);
      const chunks15 = Math.floor(shieldArmEva / 15);
      if (chunks15 > 1) {
        const cmodsList = activeLevelEntry?.compiledMods ?? activeDef.compiledMods ?? [];
        const per15Min = cmodsList.find(
          (m) =>
            m.name === 'PhysicalMin' &&
            typeof m.value === 'number' &&
            m.tags?.some((t) => t.type === 'Condition' && t.var === 'OffHandAttack') &&
            !m.tags?.some((t) => t.type === 'PerStat'),
        );
        const per15Max = cmodsList.find(
          (m) =>
            m.name === 'PhysicalMax' &&
            typeof m.value === 'number' &&
            m.tags?.some((t) => t.type === 'Condition' && t.var === 'OffHandAttack') &&
            !m.tags?.some((t) => t.type === 'PerStat'),
        );
        if (per15Min && typeof per15Min.value === 'number') {
          baseMin.Physical += per15Min.value * (chunks15 - 1) * atkMult;
        }
        if (per15Max && typeof per15Max.value === 'number') {
          baseMax.Physical += per15Max.value * (chunks15 - 1) * atkMult;
        }
      }
    } else if (isUnarmedConcoction) {
      const srcDmg = resolvedPartOrBaseDmg;
      if (srcDmg) {
        for (const dt of DAMAGE_TYPES) {
          const range = srcDmg[dt];
          if (range) {
            baseMin[dt] += range[0] * levelFactor;
            baseMax[dt] += range[1] * levelFactor;
          }
        }
      }
      // PoE 1 Poisonous Concoction / of Bouncing: Added Chaos Damage from highest-recovery equipped Life Flask
      // Official PoB1 (CalcSetup.lua / act_dex.lua): uses the flask's local recovery amount (base * quality * local inc)
      // scaled by `ChaosPerLifeFlaskPercent` (gem level scaling), and only when Part 2 ("Life") is active (not Part 1 "No Flask").
      if (
        build.game === 'poe1' &&
        activeNameLower.startsWith('poisonous concoction') &&
        (resolvedPartStats?.partIndex ?? 2) !== 1
      ) {
        let bestFlaskLife = 0;
        // CalcSetup uses Item.flaskData.lifeTotal, computed from local recovery and quality.
        // Global recovery/effect modifiers change recovery on use, not the flask's item amount.
        const lifeBases: Record<string, number> = {
          small: 70, medium: 150, large: 250, greater: 360, grand: 640,
          giant: 830, colossal: 1000, sacred: 1200, hallowed: 1990,
          sanctified: 1460, divine: 2400, eternal: 2080,
        };
        for (const fSlot of ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'] as const) {
          const fId = build.equipped[fSlot];
          const fItem = fId ? build.items[fId] : undefined;
          if (!fItem || !/life flask/i.test(fItem.baseName)) continue;
          const bn = fItem.baseName.toLowerCase();
          const baseType = bn.match(/\b(\w+) life flask\b/)?.[1] ?? '';
          const rawBase = lifeBases[baseType] ?? 0;
          let localRecInc = 0;
          for (const fl of [...fItem.implicits, ...fItem.explicits]) {
            const mInc = fl.match(/(\d+)%\s+increased\s+(?:Amount\s+Recovered|Life\s+Recovered)/i);
            if (mInc) localRecInc += Number(mInc[1]);
            const mRed = fl.match(/(\d+)%\s+reduced\s+(?:Amount\s+Recovered|Life\s+Recovered)/i);
            if (mRed) localRecInc -= Number(mRed[1]);
          }
          const qualMult = 1 + Math.max(0, fItem.quality || 0) / 100;
          const totalRec = rawBase * qualMult * Math.max(0, 1 + localRecInc / 100);
          if (totalRec > bestFlaskLife) bestFlaskLife = totalRec;
        }
        if (bestFlaskLife > 0) {
          const gemFlaskPct = skillDb.sum('BASE', 'ChaosPerLifeFlaskPercent', flags, kwFlags);
          const flaskPct =
            gemFlaskPct > 0
              ? gemFlaskPct / 100
              : activeNameLower.includes('bouncing')
                ? 0.18
                : 0.09;
          const flatFlaskChaos = bestFlaskLife * flaskPct;
          baseMin.Chaos += flatFlaskChaos;
          baseMax.Chaos += flatFlaskChaos;
        }
      }
    } else if (typeof activeSkillData?.setMainHandPhysicalMin === 'number' &&
      typeof activeSkillData.setMainHandPhysicalMax === 'number') {
      baseMin.Physical += activeSkillData.setMainHandPhysicalMin * atkMult;
      baseMax.Physical += activeSkillData.setMainHandPhysicalMax * atkMult;
    } else if (isDualWield && mainWeaponStats && offWeaponStats) {
      const dwDiv = doubleHitsDualWield || forceMainHand ? 1 : 2;
      const mainPhysicalScale = mainHandDamageScale('Physical');
      baseMin.Physical += ((mainWeaponStats.physicalMin * mainPhysicalScale + (forceMainHand ? 0 : offWeaponStats.physicalMin)) / dwDiv) * atkMult;
      baseMax.Physical += ((mainWeaponStats.physicalMax * mainPhysicalScale + (forceMainHand ? 0 : offWeaponStats.physicalMax)) / dwDiv) * atkMult;
      for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const mRange = mainWeaponStats.elementalDamage?.[dt];
        const oRange = forceMainHand ? undefined : offWeaponStats.elementalDamage?.[dt];
        if (mRange || oRange) {
          const mainScale = mainHandDamageScale(dt);
          baseMin[dt] += (((mRange?.[0] ?? 0) * mainScale + (oRange?.[0] ?? 0)) / dwDiv) * atkMult;
          baseMax[dt] += (((mRange?.[1] ?? 0) * mainScale + (oRange?.[1] ?? 0)) / dwDiv) * atkMult;
        }
      }
    } else {
      const wMin = Number(activeSkillData?.setMainHandPhysicalMin ?? weaponStats?.physicalMin ?? (hollowPalmActive ? 2 : 15));
      const wMax = Number(activeSkillData?.setMainHandPhysicalMax ?? weaponStats?.physicalMax ?? (hollowPalmActive ? 5 : 30));
      if (!skillDb.flag('DealNoPhysical', flags, kwFlags)) {
        baseMin.Physical += wMin * atkMult;
        baseMax.Physical += wMax * atkMult;
      }
      // PoE 2 Amazon Penetrate: "Gain Added Physical Damage equal to 25% of the Accuracy Rating on the Weapon"
      // Guard against double-counting when ascendancyMods.ts already emitted AmazonPenetrateWeaponAccPct.
      if (
        build.game === 'poe2' &&
        activeWeapons.main &&
        skillDb.sum('BASE', 'AmazonPenetrateWeaponAccPct') === 0
      ) {
        const accAsPhysPct = skillDb.sum('BASE', 'WeaponAccuracyAsAddedPhysPct', flags, kwFlags);
        if (accAsPhysPct > 0) {
          const expandedMain = expandPoe2LocalRunes
            ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
            : activeWeapons.main;
          let weaponLocalAcc = 0;
          const mainEnchants = (expandedMain as { enchants?: string[] }).enchants ?? [];
          for (const rawL of [...mainEnchants, ...expandedMain.implicits, ...expandedMain.explicits]) {
            const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
            const mAcc = cl.match(/^\+(\d+)\s+to\s+Accuracy\s+Rating$/i);
            if (mAcc) weaponLocalAcc += Number(mAcc[1]);
          }
          // Include unbaked local weapon runes (e.g. Greater Vision Rune: +120 Accuracy Rating, isLocalBaked=false)
          const runeDs = getPoe2RunesData();
          if (runeDs) {
            const unbakedRuneRes = evaluatePoe2UnbakedSocketedRunes(
              [{ slot: mainSlotLabel, item: expandedMain }],
              build.game,
              { datasetRunes: runeDs },
            );
            for (const entry of unbakedRuneRes.addedStatLines) {
              for (const rawL of entry.lines) {
                const cl = rawL.replace(/^\{[^}]*\}/g, '').trim();
                const mAcc = cl.match(/^\+?(\d+)\s+to\s+Accuracy\s+Rating$/i);
                if (mAcc) weaponLocalAcc += Number(mAcc[1]);
              }
            }
          }
          if (weaponLocalAcc > 0) {
            const addedPhys = Math.floor((weaponLocalAcc * accAsPhysPct) / 100 + 1e-9);
            baseMin.Physical += addedPhys * atkMult;
            baseMax.Physical += addedPhys * atkMult;
          }
        }
      }
      if (weaponStats?.elementalDamage) {
        for (const [el, range] of Object.entries(weaponStats.elementalDamage)) {
          if (!range) continue;
          const dt = el as DamageType;
          baseMin[dt] += range[0] * atkMult;
          baseMax[dt] += range[1] * atkMult;
        }
      }
      const srcDmg = resolvedPartOrBaseDmg;
      if (srcDmg) {
        for (const dt of DAMAGE_TYPES) {
          const range = srcDmg[dt];
          if (range) {
            baseMin[dt] += range[0] * levelFactor;
            baseMax[dt] += range[1] * levelFactor;
          }
        }
      }
    }
  } else if (resolvedPartOrBaseDmg) {
    const srcDmg = resolvedPartOrBaseDmg;
    for (const dt of DAMAGE_TYPES) {
      const range = srcDmg[dt];
      if (range) {
        baseMin[dt] += range[0] * levelFactor;
        baseMax[dt] += range[1] * levelFactor;
      }
    }
  }
  if (build.game === 'poe1') {
    for (const type of DAMAGE_TYPES) {
      baseMin[type] += skillDb.sum('BASE', `SkillBase${type}Min`, flags, kwFlags);
      baseMax[type] += skillDb.sum('BASE', `SkillBase${type}Max`, flags, kwFlags);
      // Marks add damage to the hit after the skill's damage effectiveness.
      baseMin[type] += groupEnemyDb.sum('BASE', `Self${type}Min`, flags, kwFlags);
      baseMax[type] += groupEnemyDb.sum('BASE', `Self${type}Max`, flags, kwFlags);
    }
  }
  // Supplement any missing damage types from `activeSkillData` (e.g. PoE 2 Cold-Infused Spark, Penance Brand, item skills)
  if (activeSkillData) {
    for (const dt of DAMAGE_TYPES) {
      const sMin = activeSkillData[`${dt}Min`];
      const sMax = activeSkillData[`${dt}Max`];
      if (typeof sMin === 'number' && typeof sMax === 'number' && (sMin > 0 || sMax > 0)) {
        if (baseMin[dt] === 0 && baseMax[dt] === 0) {
          baseMin[dt] = sMin;
          baseMax[dt] = sMax;
        }
      }
    }
    // PoE 1 Blade Blast of Dagger Detonation (`gainPercentBaseDaggerDamageToSpells`, e.g. 675% of main-hand dagger base damage)
    const daggerPct = activeSkillData.gainPercentBaseDaggerDamageToSpells;
    if (build.game === 'poe1' && !isAttack && typeof daggerPct === 'number' && daggerPct > 0) {
      const daggerWeapons = [
        { stats: mainWeaponStats, item: activeWeapons.main },
        { stats: offWeaponStats, item: activeWeapons.off },
      ].filter(({ stats, item }) => stats && (stats.weaponType === 'Dagger' ||
        [...(item?.implicits ?? []), ...(item?.explicits ?? [])].some((line) => /Counts as all One Handed Melee Weapon Types/i.test(line))));
      const mult = daggerPct / 100 / Math.max(1, daggerWeapons.length);
      for (const dt of DAMAGE_TYPES) {
        const ranges = daggerWeapons.map(({ stats }) => dt === 'Physical'
          ? [stats!.physicalMin, stats!.physicalMax]
          : stats!.elementalDamage?.[dt] ?? [0, 0]);
        baseMin[dt] += Math.floor(ranges.reduce((sum, range) => sum + range[0]!, 0) * mult);
        baseMax[dt] += Math.floor(ranges.reduce((sum, range) => sum + range[1]!, 0) * mult);
      }
    }
  }

  // Detect active special support / buff gems (Rakiata's Flow, Garukhan's Resolve, Archmage, Ephemeral Edge, Righteous Fire)
  const linkedSupportNames = new Set<string>(compatibleSupportNames);
  if (build.game === 'poe1' && isAttack) {
    if (linkedSupportNames.has('damage on full life') && !skillDb.flag('ChaosInoculation')) {
      skillDb.setCondition('FullLife', Boolean(build.config.conditionFullLife || build.config.rawInputs?.conditionFullLife));
    }
    const feedingFrenzy = build.config.rawInputs?.feedingFrenzyFeedingFrenzyActive === true && build.skills.some((group) => group.enabled && group.gems.some((gem) =>
      gem.enabled && gem.gemId === 'poe1_supportfeedingfrenzy' && gem.enableGlobal1 !== false));
    if (feedingFrenzy) skillDb.addMod({ name: 'Speed', type: 'INC', value: 10,
      flags: ModFlag.Attack, keywordFlags: 0, source: 'Feeding Frenzy' });
  }
  let archmageLevel = 0;
  for (const gi of mainGroup.gems) {
    if (!gi.enabled) continue;
    const d = getGemById(build.game, gi.gemId);
    if (!d) continue;
    const lowerEn = d.name.en.trim().toLowerCase();
    linkedSupportNames.add(lowerEn);
    if (lowerEn === 'archmage' || lowerEn === 'archmage support') {
      archmageLevel = Math.max(archmageLevel, gi.level);
    }
  }
  if (build.game === 'poe2' && archmageLevel === 0) {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gi of grp.gems) {
        if (!gi.enabled) continue;
        const d = getGemById(build.game, gi.gemId);
        if (d && d.name.en.trim().toLowerCase() === 'archmage') {
          archmageLevel = Math.max(archmageLevel, gi.level);
        }
      }
    }
  }
  let rfBuffLevel = 0;
  let rfArcaneDevotionLevel = 0;
  if (build.game === 'poe1' && activeDef.name.en.trim().toLowerCase() !== 'righteous fire') {
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gi of grp.gems) {
        if (!gi.enabled) continue;
        const d = getGemById(build.game, gi.gemId);
        const dn = d?.name.en.trim().toLowerCase();
        if (dn === 'righteous fire') {
          rfBuffLevel = Math.max(rfBuffLevel, gi.level);
        } else if (dn === 'righteous fire of arcane devotion') {
          rfArcaneDevotionLevel = Math.max(rfArcaneDevotionLevel, gi.level);
        }
      }
    }
  }
  if (rfBuffLevel > 0 && !isAttack) {
    const alreadyHasRfSpellMore = skillDb
      .calcStat('Damage', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('righteous fire'));
    if (!alreadyHasRfSpellMore) {
      skillDb.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 20 + (rfBuffLevel - 1),
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: `Righteous Fire (Lv.${rfBuffLevel})`,
      });
    }
  }
  if (
    rfArcaneDevotionLevel > 0 &&
    !isAttack &&
    _defence.lifeUnreserved > 1 &&
    _defence.mana > 0
  ) {
    const alreadyHasRfArcCastMore = skillDb
      .calcStat('Speed', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('righteous fire'));
    if (!alreadyHasRfArcCastMore) {
      skillDb.addMod({
        name: 'Speed',
        type: 'MORE',
        value: 5 + (rfArcaneDevotionLevel - 1),
        flags: ModFlag.Cast,
        keywordFlags: 0,
        source: `Righteous Fire of Arcane Devotion (Lv.${rfArcaneDevotionLevel})`,
      });
    }
  }

  const hasEphemeralEdge = Boolean(
    activeWeapons.main && activeWeapons.main.name.trim().toLowerCase() === 'ephemeral edge',
  );
  const ephemeralAlreadyApplied = (postUniqueRes?.ephemeralEdgeLightningMax ?? 0) > 0;
  const isDetonateDeadHandledByPart = Boolean(resolvedPartStats?.corpseExplosionDamageType);
  const hasCompiledSkillMods = Boolean(
    (activeLevelEntry?.compiledMods ?? activeDef.compiledMods)?.length ||
      activeLevelEntry?.skillData ||
      activeDef.skillData,
  );
  const hasSkillDotData = Boolean(
    activeSkillData &&
      (typeof activeSkillData.PhysicalDot === 'number' ||
        typeof activeSkillData.FireDot === 'number' ||
        typeof activeSkillData.ColdDot === 'number' ||
        typeof activeSkillData.LightningDot === 'number' ||
        typeof activeSkillData.ChaosDot === 'number' ||
        activeSkillData.dotDamageByType),
  );
  const flickExtraPowerCharge =
    build.game === 'poe2' &&
    activeNameLower === 'flicker strike' &&
    weaponStats?.weaponType === 'Quarterstaff' &&
    skillDb.flag('QuarterstaffSkillsConsumeAdditionalPowerCharge', flags, kwFlags)
      ? 1
      : 0;
  const specialSkillDmg = computeSkillSpecialDamage(
    isDetonateDeadHandledByPart ? '__dd_handled_by_part__' : activeDef.name.en,
    build.game,
    {
      gemLevel: activeLevel,
      enemyLevel: build.config.enemyLevel,
      maxLife: _defence.life,
      maxMana: _defence.mana,
      maxEs: _defence.energyShield,
      ephemeralEdge: isAttack && hasEphemeralEdge && !ephemeralAlreadyApplied,
      ...(build.game === 'poe1' && hasEphemeralEdge ? {
        ephemeralEdgePct: Number(activeWeapons.main?.explicits.map((line) =>
          line.match(/Added Maximum Lightning Damage equal to ([\d.]+)% of (?:your|player'?s?) Maximum Energy Shield/i)?.[1]
        ).find((value) => value !== undefined) ?? 20),
      } : {}),
      powerCharges: activePowerCharges > 0 ? activePowerCharges + flickExtraPowerCharge : 0,
      stages:
        xmlExplicitStages ??
        (build.game === 'poe1' && activeNameLower === 'vaal flameblast' ? 15 : undefined),
      isChannelling: activeDef.tags.some((t) => t.toLowerCase() === 'channelling'),
      hasCompiledSkillMods,
      hasSkillDotData,
    },
  );
  for (const dt of DAMAGE_TYPES) {
    const extraRange = specialSkillDmg.flatAddedDamage[dt];
    if (extraRange) {
      const addedEffectiveness = build.game === 'poe1' && isAttack && hasEphemeralEdge &&
        !ephemeralAlreadyApplied && dt === 'Lightning' ? effectiveness : 1;
      baseMin[dt] += extraRange.min * addedEffectiveness;
      baseMax[dt] += extraRange.max * addedEffectiveness;
    }
  }
  if (specialSkillDmg.hitMoreMult !== 1) {
    skillDb.addMod({
      name: 'Damage',
      type: 'MORE',
      value: (specialSkillDmg.hitMoreMult - 1) * 100,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: `${activeDef.name.en} Stage/Skill Multiplier`,
    });
  }

  // PoE 1 Archmage fallback; compiled modifiers already use the effective support level.
  if (build.game === 'poe1' && archmageLevel > 0 && !isAttack) {
    const lMaxEntry = skillDb.entriesByPrefix('LightningMax').find(([k]) => k === 'LightningMax');
    const hasArchmageFlat = Boolean(
      lMaxEntry && lMaxEntry[1].some((m) => m.type === 'BASE' && /archmage/i.test(m.source)),
    );
    const am = computeArchmageBonus('poe1', _defence.manaUnreserved, archmageLevel);
    if (!hasArchmageFlat && am.flatLightningMax > 0) {
      baseMin.Lightning += am.flatLightningMin * effectiveness;
      baseMax.Lightning += am.flatLightningMax * effectiveness;
    }
  }
  // PoE 1 Mind of the Council: Attacks have Added Lightning Damage equal to X% of Maximum Mana
  if (build.game === 'poe1' && isAttack && _defence.mana > 0) {
    const motcPct = skillDb.sum('BASE', 'MindOfTheCouncilManaPct', flags, kwFlags);
    if (motcPct > 0) {
      const motcFlat = Math.floor((_defence.mana * motcPct) / 100);
      baseMin.Lightning += motcFlat * effectiveness;
      baseMax.Lightning += motcFlat * effectiveness;
    }
  }

  // PoE 1 Sacrifice Support (`sacrificeLifePercent` * `sacrificeLifeAsChaos` -> flat Chaos Spell Damage)
  if (build.game === 'poe1' && !isAttack && compatibleSupportNames.has('sacrifice') && _defence.life > 1) {
    if ((kwFlags & KeywordFlag.Totem) !== 0) {
      skillDb.setStat('ActiveTotemLimit', resolvePoe1TotemLimit(skillDb, flags, kwFlags,
        compatibleSupportNames.has('ballista totem') || effectiveSkillTypeSet.has('totemsareballistae')));
    }
    const sacEntry = supportCandidates.find((s) => s.gem.id === 'poe1_supportsacrifice');
    const sacBonus = sacEntry ? resolveGemBonuses(sacEntry.gem, baseBuses.playerDb, socketedRules) : undefined;
    const sacLv = sacEntry
      ? supportEffectiveLevels.get(sacEntry.gem.id) ?? Math.min(40, Math.max(1, sacEntry.instance.level + (sacBonus?.levelBonus ?? 0)))
      : 20;
    const sacLvData = sacEntry ? resolveGemLevelEntry(sacEntry.gem, sacLv)?.skillData : undefined;
    const sacLifePct = Number(
      sacLvData?.sacrificeLifePercent ?? sacEntry?.gem.skillData?.sacrificeLifePercent ?? 20,
    );
    const sacAsChaos = Number(
      sacLvData?.sacrificeLifeAsChaos ?? sacEntry?.gem.skillData?.sacrificeLifeAsChaos ?? 54,
    );
    const sacrificeLife = (kwFlags & KeywordFlag.Totem) !== 0
      ? Math.round(getPoe1TotemBaseLife(Number(activeSkillData?.totemLevel ?? getPoe1SpellTotemLevel(activeLevel))) *
          Math.max(0, 1 + skillDb.sum('INC', 'TotemLife', flags, kwFlags) / 100) *
          skillDb.more('TotemLife', flags, kwFlags))
      : _defence.lifeUnreserved;
    const sacChaos = Math.floor(sacrificeLife * (sacLifePct / 100) * (sacAsChaos / 100));
    if (sacChaos > 0) {
      baseMin.Chaos += sacChaos * effectiveness;
      baseMax.Chaos += sacChaos * effectiveness;
    }
  }

  // Battlemage uses the resolved weapon, including an active Energy Blade transform.
  if (build.game === 'poe1' && !isAttack && mainWeaponStats && skillDb.flag('Battlemage')) {
    const ratio = (skillDb.max('MainHandWeaponDamageAppliesToSpells', flags, kwFlags) ?? 100) / 100;
    baseMin.Physical += Math.floor(mainWeaponStats.physicalMin * ratio) * effectiveness;
    baseMax.Physical += Math.floor(mainWeaponStats.physicalMax * ratio) * effectiveness;
    for (const dt of ['Lightning', 'Cold', 'Fire', 'Chaos'] as const) {
      const range = mainWeaponStats.elementalDamage?.[dt];
      if (range) {
        baseMin[dt] += Math.floor(range[0] * ratio) * effectiveness;
        baseMax[dt] += Math.floor(range[1] * ratio) * effectiveness;
      }
    }
  }

  // PoE 1 Spellblade Support (adds 1H melee weapon / Energy Blade damage to Spells)
  if (
    build.game === 'poe1' &&
    !isAttack &&
    compatibleSupportNames.has('spellblade') &&
    mainWeaponStats &&
    !mainWeaponStats.twoHanded &&
    mainWeaponStats.weaponType !== 'Wand' &&
    mainWeaponStats.weaponType !== 'Bow'
  ) {
    const sbEntry = supportCandidates.find((s) => s.gem.id === 'poe1_supportspellblade');
    const sbLv = sbEntry ? Math.min(40, Math.max(1, sbEntry.instance.level)) : 20;
    const sbLvData = sbEntry ? resolveGemLevelEntry(sbEntry.gem, sbLv)?.skillData : undefined;
    const sbPct = Number(
      sbLvData?.spellbladeWeaponDamagePct ??
        sbEntry?.gem.skillData?.spellbladeWeaponDamagePct ??
        (115 + Math.min(20, sbLv) + Math.max(0, sbLv - 20) * 1.5),
    );
    const sbMult = (sbPct / 100) * effectiveness;
    baseMin.Physical += mainWeaponStats.physicalMin * sbMult;
    baseMax.Physical += mainWeaponStats.physicalMax * sbMult;
    if (mainWeaponStats.elementalDamage) {
      for (const [el, rng] of Object.entries(mainWeaponStats.elementalDamage)) {
        if (!rng) continue;
        const dt = el as DamageType;
        baseMin[dt] += rng[0] * sbMult;
        baseMax[dt] += rng[1] * sbMult;
      }
    }
  }

  // PoE 1 Spellslinger (adds Equipped Wand damage to supported Spells)
  if (
    build.game === 'poe1' &&
    !isAttack &&
    (skillDb.flag('Condition:SupportedBySpellslinger') ||
      linkedSupportNames.has('spellslinger') ||
      mainGroup.gems.some((g) => g.enabled && getGemById('poe1', g.gemId)?.id === 'poe1_spellslinger'))
  ) {
    const wands = [mainWeaponStats, offWeaponStats].filter(
      (w): w is NonNullable<typeof w> => Boolean(w && w.weaponType === 'Wand'),
    );
    for (const w of wands) {
      baseMin.Physical += w.physicalMin * effectiveness;
      baseMax.Physical += w.physicalMax * effectiveness;
      if (w.elementalDamage) {
        for (const [el, rng] of Object.entries(w.elementalDamage)) {
          if (!rng) continue;
          const dt = el as DamageType;
          baseMin[dt] += rng[0] * effectiveness;
          baseMax[dt] += rng[1] * effectiveness;
        }
      }
    }
  }

  // Add flat damage modifiers scaled by effectiveness (doubled when dual-wielding simultaneous hit skills)
  const flatEffectiveness = doubleHitsDualWield ? effectiveness * 2 : effectiveness;
  const redirectAddedDamage: DamageType | undefined = build.game === 'poe1' && isAttack
    ? skillDb.flag('CryogenesisLightning') && _defence.int > Math.max(_defence.str, _defence.dex)
      ? 'Lightning'
      : skillDb.flag('CryogenesisCold') && _defence.dex > Math.max(_defence.str, _defence.int)
        ? 'Cold' : undefined
    : undefined;
  for (const dt of DAMAGE_TYPES) {
    const addMin = skillDb.sum('BASE', `${dt}Min`, flags, kwFlags);
    const addMax = skillDb.sum('BASE', `${dt}Max`, flags, kwFlags);
    const handEffectiveness = forceMainHand ? effectiveness * mainHandDamageScale(dt)
      : doubleHitsDualWield ? effectiveness * (1 + mainHandDamageScale(dt)) : flatEffectiveness;
    baseMin[redirectAddedDamage ?? dt] += addMin * handEffectiveness;
    baseMax[redirectAddedDamage ?? dt] += addMax * handEffectiveness;
  }
  if (build.game === 'poe1' && isAttack && !isShieldOffHandAttack && mainWeaponStats) {
    const lifeFire = skillDb.sum('BASE', 'WeaponAddedFireFromLifePct', flags, kwFlags) * _defence.life / 100;
    const weaponMultiplier = (usePartOverride ? resolvedPartStats?.attackDamageMultiplierPct : undefined) ??
      activeLevelEntry?.attackDamageMultiplierPct ?? activeDef.attackDamageMultiplierPct ?? 100;
    baseMin[redirectAddedDamage ?? 'Fire'] += lifeFire * weaponMultiplier / 100;
    baseMax[redirectAddedDamage ?? 'Fire'] += lifeFire * weaponMultiplier / 100;
  }
  // PoE 1 Champion: Master of Metal (`You and nearby Allies deal 6 to 12 added Physical Damage for each Impale on Enemy`)
  if (build.game === 'poe1' && isAttack && skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags) > 0) {
    const momMin = skillDb.sum('BASE', 'MasterOfMetalPhysMinPerImpale');
    const momMax = skillDb.sum('BASE', 'MasterOfMetalPhysMaxPerImpale');
    // The generic parser already emits multiplier-tagged PhysicalMin/Max for
    // this wording. Retain the fallback only when that semantic mod is absent.
    const hasParsedMetalDamage = skillDb.entriesByPrefix('PhysicalMin').some(([, mods]) =>
      mods.some((m) => m.tags?.some((tag) => tag.type === 'Multiplier' && tag.var === 'EnemyImpaleStacks')),
    );
    if ((momMin > 0 || momMax > 0) && !hasParsedMetalDamage) {
      const momStacks = 5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags);
      baseMin.Physical += momMin * momStacks * flatEffectiveness;
      baseMax.Physical += momMax * momStacks * flatEffectiveness;
    }
  }

  // PoE 1 Flame Wall: Added Fire Damage to Projectiles passing through Flame Wall (`flameWallAddedDamage`)
  if (
    build.game === 'poe1' &&
    (flags & ModFlag.Projectile) !== 0 &&
    Boolean(build.config.rawInputs?.flameWallAddedDamage) &&
    !skillDb.getEvalContext().conditions.FlameWallAddedDamage
  ) {
    skillDb.setCondition('FlameWallAddedDamage', true);
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe1', gm.gemId);
        if (!gd || gd.name.en.trim().toLowerCase() !== 'flame wall') continue;
        const fwBonus = resolveGemBonuses(gd, baseBuses.playerDb, []);
        const fwLv = Math.min(40, Math.max(1, gm.level + fwBonus.levelBonus));
        const fwEntry = resolveGemLevelEntry(gd, fwLv);
        const fwCmods = fwEntry?.compiledMods ?? gd.compiledMods ?? [];
        const fMin = fwCmods.find((m) => m.name === 'FireMin' && typeof m.value === 'number')?.value;
        const fMax = fwCmods.find((m) => m.name === 'FireMax' && typeof m.value === 'number')?.value;
        if (typeof fMin === 'number' && typeof fMax === 'number' && fMax > 0) {
          const lvScale = fwEntry ? 1 : Math.pow(1.08, fwLv - 20);
          baseMin.Fire += fMin * lvScale * effectiveness;
          baseMax.Fire += fMax * lvScale * effectiveness;
        }
        break;
      }
    }
  }

  // PoE 2 Amazon Penetrate: Attacks using your Weapons have Added Physical Damage equal to 25% of Weapon Accuracy
  if (build.game === 'poe2' && isAttack && activeWeapons.main) {
    const penAccPct = skillDb.sum('BASE', 'AmazonPenetrateWeaponAccPct', flags, kwFlags);
    if (penAccPct > 0) {
      const expandedMain = expandPoe2LocalRunes
        ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
        : activeWeapons.main;
      let localWepAcc = 0;
      const mainEnchants = (expandedMain as { enchants?: string[] }).enchants ?? [];
      for (const rawLine of [...mainEnchants, ...expandedMain.implicits, ...expandedMain.explicits]) {
        const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
        const mAcc = clean.match(/^\+?(\d+) to Accuracy Rating$/i);
        if (mAcc) localWepAcc += Number(mAcc[1]);
      }
      // Include unbaked local weapon runes (e.g. Greater Vision Rune: +120 Accuracy Rating, isLocalBaked=false)
      const runeDs = getPoe2RunesData();
      if (runeDs) {
        const unbakedRuneRes = evaluatePoe2UnbakedSocketedRunes(
          [{ slot: mainSlotLabel, item: expandedMain }],
          build.game,
          { datasetRunes: runeDs },
        );
        for (const entry of unbakedRuneRes.addedStatLines) {
          for (const rawLine of entry.lines) {
            const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
            const mAcc = clean.match(/^\+?(\d+) to Accuracy Rating$/i);
            if (mAcc) localWepAcc += Number(mAcc[1]);
          }
        }
      }
      const addedPhysFromAcc = Math.floor((localWepAcc * penAccPct) / 100);
      if (addedPhysFromAcc > 0) {
        baseMin.Physical += addedPhysFromAcc * effectiveness;
        baseMax.Physical += addedPhysFromAcc * effectiveness;
      }
    }
  }

  // PoE 2 Uptime Scaled Infernal Cry & Empowered / Ancestrally Boosted Attacks (`CalcOffence.lua:3458-3780`)
  const isPoe2ExertableMelee =
    build.game === 'poe2' &&
    isAttack &&
    ((flags & ModFlag.Melee) !== 0 || effectiveSkillTypeSet.has('melee') || effectiveSkillTypeSet.has('slam')) &&
    !effectiveSkillTypeSet.has('neverexertable') &&
    !effectiveSkillTypeSet.has('triggered') &&
    !effectiveSkillTypeSet.has('otherthingusesskill') &&
    activeNameLower !== 'mace strike';
  if (isPoe2ExertableMelee) {
    let infernalCryGem: { def: GemDefinition; level: number; quality: number; extraCdr: number; cdrMore: number } | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      const icInst = grp.gems.find((g) => {
        if (!g.enabled) return false;
        const d = getGemById('poe2', g.gemId);
        return Boolean(d && d.name.en.trim().toLowerCase() === 'infernal cry');
      });
      if (icInst) {
        const icDef = getGemById('poe2', icInst.gemId)!;
        let extraCdr = 0;
        let cdrMore = 1;
        for (const sg of grp.gems) {
          if (!sg.enabled) continue;
          const sd = getGemById('poe2', sg.gemId);
          if (!sd || sd.category !== 'support') continue;
          for (const mod of sd.compiledMods ?? []) {
            if (mod.name !== 'CooldownRecovery' || typeof mod.value !== 'number') continue;
            if (mod.type === 'INC') extraCdr += mod.value;
            if (mod.type === 'MORE') cdrMore *= 1 + mod.value / 100;
          }
        }
        infernalCryGem = { def: icDef, level: icInst.level, quality: icInst.quality ?? 0, extraCdr, cdrMore };
        break;
      }
    }
    const fixedAttackTime = offHandAttackTimeMs ??
      (isShieldOffHandAttack && typeof activeSkillData?.attackTime === 'number' ? activeSkillData.attackTime : undefined);
    const estWepAps = fixedAttackTime && fixedAttackTime > 0
      ? 1000 / fixedAttackTime
      : weaponStats?.attacksPerSecond ?? 1.2;
    const estAtkSpd =
      estWepAps *
      (activeDef.attackSpeedMultiplier ?? 1) *
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    let infernalUptime = 0;
    if (infernalCryGem) {
      const icLv = Math.min(40, Math.max(1, infernalCryGem.level));
      const lvEntry = resolveGemLevelEntry(infernalCryGem.def, icLv);
      const icCmods = lvEntry?.compiledMods ?? infernalCryGem.def.compiledMods ?? [];
      const basePerPower =
        (icCmods.find((m) => m.name === 'InfernalExtraFireDamageMultiplier' && typeof m.value === 'number')?.value as number | undefined) ??
        29 + icLv;
      const qualPerPower = Math.trunc(Math.max(0, infernalCryGem.quality) * 0.5);
      // PoB2 CalcPerform.lua:1413 & CalcOffence.lua:3504: InfernalExtraFireDamage = base + quality (not scaled by power/10)
      const infernalExtraFire = basePerPower + qualPerPower;
      const baseCd = typeof infernalCryGem.def.skillData?.cooldown === 'number' ? infernalCryGem.def.skillData.cooldown : 8;
      const cryDb = baseBuses.playerDb;
      const warcryKeywords = KeywordFlag.Warcry;
      const speedStats = ['WarcrySpeed', 'Speed'];
      const cdrStats = ['CooldownRecovery', 'WarcryCooldownRecovery', 'WarcryCooldownRecoveryRate'];
      const cryTree = getTreeForGame(build.game, build.tree.treeVersion);
      const crySmallPassiveMult = computeSmallPassiveEffectMultiplier(build.tree.allocatedNodeIds
        .map((id) => cryTree.nodes[id]).filter((node): node is PassiveNode => Boolean(node)));
      const passiveDbForSet = (weaponSet: number) => {
        const passiveDb = new ModDB();
        const shared = new Set(build.tree.allocatedNodeIds);
        const ids = weaponSet === 2 ? build.tree.weaponSet2NodeIds : build.tree.weaponSet1NodeIds;
        for (const id of new Set(ids)) {
          if (shared.has(id)) continue;
          const node = cryTree.nodes[id];
          if (!node) continue;
          const mods = parseModLines(build.tree.nodeOverrides?.[id]?.stats ?? node.stats, `Warcry passive: ${id}`);
          passiveDb.addMods(node.kind === 'small' && !node.ascendancyId
            ? scaleSmallPassiveMods(mods, crySmallPassiveMult) : mods);
        }
        return passiveDb;
      };
      const activePassives = passiveDbForSet(build.activeWeaponSet);
      // SkillsTab:GetSocketGroupWeaponSet uses the active weapon set for a
      // group enabled in both sets, or its explicitly selected set otherwise.
      const cryWeaponSets = build.skills.find((grp) => grp.enabled && grp.gems.some(
        (gem) => gem.enabled && gem.gemId === infernalCryGem!.def.id))?.weaponSets;
      const cryWeaponSet = cryWeaponSets?.includes(build.activeWeaponSet) || !cryWeaponSets?.length
        ? build.activeWeaponSet : cryWeaponSets[0]!;
      const passives = passiveDbForSet(cryWeaponSet);
      const warcrySpdInc = cryDb.sum('INC', speedStats, 0, warcryKeywords) -
        activePassives.sum('INC', speedStats, 0, warcryKeywords) + passives.sum('INC', speedStats, 0, warcryKeywords);
      const cdrInc = cryDb.sum('INC', cdrStats, 0, warcryKeywords) + infernalCryGem.extraCdr -
        activePassives.sum('INC', cdrStats, 0, warcryKeywords) + passives.sum('INC', cdrStats, 0, warcryKeywords);
      const hasWarcryNoCooldown = skillDb.flag('WarcryNoCooldown');
      const rawIcCd = baseCd / Math.max(0.1, (1 + cdrInc / 100) * infernalCryGem.cdrMore);
      const effIcCd = hasWarcryNoCooldown ? 0 : Math.ceil(rawIcCd / 0.033 - 1e-9) * 0.033;
      const effIcCast = 0.8 / Math.max(0.1, 1 + warcrySpdInc / 100);
      // PoB2 CalcPerform.lua:2201-2211 & CalcOffence.lua:3487,3505:
      // baseEmpowers = floor(min(warcryPower, 50) / 10); Boss/Pinnacle grants 20 WarcryPower (2 empowers), Normal=0.
      // When baseEmpowers > 0, add ExtraEmpoweredAttacks (`Echoing Cry` / tree). WarcryMaxHit (`warcryMode=MAX`) forces 100%.
      const isWarcryMaxHit = Boolean(
        skillDb.flag('Condition:WarcryMaxHit') ||
          skillDb.getEvalContext().conditions.WarcryMaxHit ||
          String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
      );
      const warcryPowerOverride = skillDb.override('WarcryPower');
      const baseBossPower = build.config.enemyIsBoss !== 'None' ? 20 : 0;
      const rawWarcryPower =
        warcryPowerOverride !== null
          ? warcryPowerOverride
          : Math.max(
              (baseBossPower + skillDb.sum('BASE', 'WarcryPower')) *
                Math.max(0, 1 + skillDb.sum('INC', 'WarcryPower') / 100),
              skillDb.sum('BASE', 'MinimumWarcryPower'),
            );
      const basePowerEmpowers = Math.floor(Math.min(50, Math.max(0, rawWarcryPower)) / 10);
      const directInfernalEmpowers = skillDb.sum('BASE', 'NumInfernalEmpowers');
      const totalEmpowers =
        basePowerEmpowers + directInfernalEmpowers > 0
          ? (basePowerEmpowers +
              directInfernalEmpowers +
              skillDb.sum('BASE', 'ExtraEmpoweredAttacks')) *
            skillDb.more('ExtraEmpoweredAttacks')
          : 0;
      const storedUses = Math.max(1, 1 + skillDb.sum('BASE', 'AdditionalCooldownUses'));
      infernalUptime = isWarcryMaxHit
        ? 1
        : estAtkSpd > 0 && totalEmpowers > 0
          ? Math.min(1, Math.min((totalEmpowers / estAtkSpd) / Math.max(0.1, effIcCd + effIcCast), 1) * storedUses)
          : 0;
      const scaledFireGain = infernalExtraFire * infernalUptime;
      if (scaledFireGain > 0) {
        skillDb.addMod({
          name: 'DamageGainAsFire',
          type: 'BASE',
          value: scaledFireGain,
          flags: ModFlag.Melee,
          keywordFlags: 0,
          source: 'Uptime Scaled Infernal Cry',
        });
      }
    }
    const maxEmpFlag =
      skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) ||
      skillDb.flag('MaxEmpoweredUptimeRatio', flags, kwFlags);
    const fowCd = skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags);
    const isSlamBoostEligible =
      effectiveSkillTypeSet.has('slam') &&
      // A slam's secondary projectile does not inherit its melee boost.
      !((flags & ModFlag.Projectile) !== 0 && (flags & ModFlag.Melee) === 0) &&
      !effectiveSkillTypeSet.has('vaal') &&
      !effectiveSkillTypeSet.has('otherthingusesskill');
    const fowUptime =
      fowCd > 0 && estAtkSpd > 0 && isSlamBoostEligible ? Math.min(1, (1 / estAtkSpd) / fowCd) : 0;
    const hasAncestralEmpowerment =
      isSlamBoostEligible && skillDb.flag('AncestralEmpowerment', flags, kwFlags);
    const maximumAncestralHit = (hasAncestralEmpowerment || (isSlamBoostEligible && fowCd > 0)) && Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX');
    const ancestralUptime = skillDb.flag('MaxBoostedUptimeRatio', flags, kwFlags) || maximumAncestralHit
      ? 1
      : hasAncestralEmpowerment
        ? Math.min(1, 0.5 + fowUptime)
        : fowUptime;
    const empoweredUptime = maxEmpFlag ? 1 : Math.max(infernalUptime, ancestralUptime);
    if (empoweredUptime > 0) {
      const empInc = skillDb.sum('INC', ['EmpoweredIncrease', 'ExertIncrease'], flags, kwFlags);
      if (empInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: empInc * empoweredUptime,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Empowered Attacks',
        });
      }
    }
    if (ancestralUptime > 0) {
      const ancInc = skillDb.sum('INC', 'AncestralBoostIncrease', flags, kwFlags);
      if (ancInc !== 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'INC',
          value: ancInc * ancestralUptime,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Ancestrally Boosted Attacks',
        });
      }
      // PoE 2 Ancestral Boost (`CalcOffence.lua:3691-3712`): only apply MORE damage when AncestralBoostMoreDamage or
      // Fist of War III (`Multiplier:AncestralBoostEffect`) grants it, and never inflate `showAverage` single-hit display (e.g. Sunder).
      const ancBoostEffExtra = skillDb.sum('BASE', 'Multiplier:AncestralBoostEffect', flags, kwFlags);
      const ancExplicitMore = skillDb.sum('BASE', 'AncestralBoostMoreDamage', flags, kwFlags);
      const ancMoreBase =
        ancExplicitMore > 0
          ? ancExplicitMore
          : (maximumAncestralHit || ancBoostEffExtra > 0) && !activeSkillData?.showAverage
            ? 30 * (1 + ancBoostEffExtra)
            : 0;
      if (ancMoreBase > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: Math.round(ancMoreBase * ancestralUptime * 100) / 100,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Uptime Scaled Ancestral Boost',
        });
      }
    }
  }

  // Step B: Full PoE Conversion & Gain-as-Extra Pipeline (Physical -> Lightning -> Cold -> Fire -> Chaos)
  // PoE 2 strictly separates Conversion from Gain-as-Extra (Gained damage NEVER re-converts or double-dips into further Gains!)
  const DMG_BIT: Record<DamageType, number> = {
    Physical: 1,
    Lightning: 2,
    Cold: 4,
    Fire: 8,
    Chaos: 16,
  };
  const ELE_MASK = DMG_BIT.Lightning | DMG_BIT.Cold | DMG_BIT.Fire;
  const packets: Record<DamageType, Map<number, [number, number]>> = {
    Physical: new Map(),
    Lightning: new Map(),
    Cold: new Map(),
    Fire: new Map(),
    Chaos: new Map(),
  };
  const poe2GainPackets: Record<DamageType, Map<number, [number, number]>> = {
    Physical: new Map(),
    Lightning: new Map(),
    Cold: new Map(),
    Fire: new Map(),
    Chaos: new Map(),
  };
  const addPacketTo = (
    dest: Record<DamageType, Map<number, [number, number]>>,
    target: DamageType,
    mask: number,
    mn: number,
    mx: number,
  ) => {
    if (mn <= 0 && mx <= 0) return;
    const prev = dest[target].get(mask);
    if (prev) {
      prev[0] += mn;
      prev[1] += mx;
    } else {
      dest[target].set(mask, [mn, mx]);
    }
  };
  const addPacket = (target: DamageType, mask: number, mn: number, mx: number) =>
    addPacketTo(packets, target, mask, mn, mx);
  const addGainPacket = (target: DamageType, mask: number, mn: number, mx: number) =>
    addPacketTo(build.game === 'poe2' ? poe2GainPackets : packets, target, mask, mn, mx);
  for (const dt of DAMAGE_TYPES) {
    addPacket(dt, DMG_BIT[dt], baseMin[dt], baseMax[dt]);
  }

  if (build.game === 'poe1' && isAttack && skillDb.flag('AvatarOfFire', flags, kwFlags)) {
    for (const type of ['Physical', 'Lightning', 'Cold']) {
      const stat = `${type}DamageConvertToFire`;
      const existing = skillDb.calcStat(stat).sources.some((source) => /avatar of fire/i.test(source.source));
      if (!existing) skillDb.addMod({ name: stat, type: 'BASE', value: 50,
        flags: 0, keywordFlags: 0, source: 'Keystone: Avatar of Fire' });
    }
  }
  const embitterOnlyCold = skillDb.flag('DamageGainIsOnlyCold', flags, kwFlags);

  const applyConversionStage = (
    source: DamageType,
    targets: readonly DamageType[],
    convModPrefix: string,
    gainModPrefix?: string,
  ) => {
    const srcEntries = [...packets[source].entries()];
    if (srcEntries.length === 0) return;
    const skillConvs = targets.map((t) => Math.max(0, skillDb.sum('BASE', `Skill${convModPrefix}${t}`, flags, kwFlags)));
    const skillConvSum = skillConvs.reduce((a, b) => a + b, 0);
    const skillScale = skillConvSum > 100 ? 100 / skillConvSum : 1;
    const scaledSkillConvs = skillConvs.map((v) => v * skillScale);
    const remForDb = Math.max(0, 100 - Math.min(100, skillConvSum));

    const dbConvs = targets.map((t) => Math.max(0, skillDb.sum('BASE', `${convModPrefix}${t}`, flags, kwFlags)));
    const dbConvSum = dbConvs.reduce((a, b) => a + b, 0);
    const dbScale = dbConvSum > remForDb && dbConvSum > 0 ? remForDb / dbConvSum : 1;

    const convPcts = targets.map((_, i) => scaledSkillConvs[i]! + dbConvs[i]! * dbScale);
    const convSum = convPcts.reduce((a, b) => a + b, 0);
    const convScale = convSum > 100 ? 100 / convSum : 1;
    const rawGainPcts = gainModPrefix
      ? targets.map((t) =>
          Math.max(
            0,
            skillDb.sum('BASE', `${gainModPrefix}${t}`, flags, kwFlags) +
              (build.game === 'poe1' && skillDb.flag('CastOnCrit') && t === 'Chaos'
                ? skillDb.sum('BASE', 'NonChaosDamageGainAsChaos', flags, kwFlags) : 0) +
              skillDb.sum('BASE', `Skill${gainModPrefix}${t}`, flags, kwFlags),
          ),
        )
      : targets.map(() => 0);
    const gainSum = rawGainPcts.reduce((a, b) => a + b, 0);
    const gainPcts = embitterOnlyCold
      ? targets.map((t) => (t === 'Cold' ? gainSum : 0))
      : rawGainPcts;
    if (convSum <= 0 && gainSum <= 0) return;

    const totalConvFrac = Math.min(1, (convSum * convScale) / 100);
    const remainingFrac = Math.max(0, 1 - totalConvFrac);
    packets[source].clear();

    for (const [mask, [mn, mx]] of srcEntries) {
      if (remainingFrac > 0) {
        addPacket(source, mask, mn * remainingFrac, mx * remainingFrac);
      }
      targets.forEach((target, i) => {
        const cFrac = (convPcts[i]! * convScale) / 100;
        const gFrac = gainPcts[i]! / 100;
        const nextMask = build.game === 'poe1' ? mask | DMG_BIT[target] : DMG_BIT[target];
        if (cFrac > 0) {
          addPacket(target, nextMask, mn * cFrac, mx * cFrac);
        }
        if (gFrac > 0) {
          addGainPacket(target, nextMask, mn * gFrac, mx * gFrac);
        }
      });
    }
  };

  if (build.game === 'poe2') {
    // Upstream PoB 2 CalcOffence.lua:141-175 (`calcConvertedDamage` -> `calcGainedDamage`):
    // All damage conversions resolve first; type-specific `Gain as Extra` then scales post-conversion amounts only.
    applyConversionStage('Physical', ['Lightning', 'Cold', 'Fire', 'Chaos'], 'PhysicalDamageConvertTo');
    applyConversionStage('Lightning', ['Cold', 'Fire', 'Chaos'], 'LightningDamageConvertTo');
    applyConversionStage('Cold', ['Fire', 'Chaos'], 'ColdDamageConvertTo');
    applyConversionStage('Fire', ['Chaos'], 'FireDamageConvertTo');
    const poe2GainStages: ReadonlyArray<readonly [DamageType, readonly DamageType[], string]> = [
      ['Physical', ['Lightning', 'Cold', 'Fire', 'Chaos'], 'PhysicalDamageGainAs'],
      ['Lightning', ['Cold', 'Fire', 'Chaos'], 'LightningDamageGainAs'],
      ['Cold', ['Fire', 'Chaos'], 'ColdDamageGainAs'],
      ['Fire', ['Chaos'], 'FireDamageGainAs'],
    ];
    for (const [source, targets, gainModPrefix] of poe2GainStages) {
      const srcEntries = [...packets[source].entries()];
      if (srcEntries.length === 0) continue;
      const rawGainPcts = targets.map((t) =>
        Math.max(
          0,
          skillDb.sum('BASE', `${gainModPrefix}${t}`, flags, kwFlags) +
            skillDb.sum('BASE', `Skill${gainModPrefix}${t}`, flags, kwFlags),
        ),
      );
      const gainSum = rawGainPcts.reduce((a, b) => a + b, 0);
      if (gainSum <= 0) continue;
      const gainPcts = embitterOnlyCold ? targets.map((t) => (t === 'Cold' ? gainSum : 0)) : rawGainPcts;
      for (const [, [mn, mx]] of srcEntries) {
        targets.forEach((target, i) => {
          const gFrac = gainPcts[i]! / 100;
          if (gFrac > 0) {
            addGainPacket(target, DMG_BIT[target], mn * gFrac, mx * gFrac);
          }
        });
      }
    }
  } else {
    applyConversionStage('Physical', ['Lightning', 'Cold', 'Fire', 'Chaos'], 'PhysicalDamageConvertTo', 'PhysicalDamageGainAs');
    applyConversionStage('Lightning', ['Cold', 'Fire', 'Chaos'], 'LightningDamageConvertTo', 'LightningDamageGainAs');
    applyConversionStage('Cold', ['Fire', 'Chaos'], 'ColdDamageConvertTo', 'ColdDamageGainAs');
    applyConversionStage('Fire', ['Chaos'], 'FireDamageConvertTo', 'FireDamageGainAs');
  }

  // Elemental Damage Gain as Extra Fire / Cold / Lightning / Chaos (PoE 2 RC-1: 7+ builds!)
  for (const destType of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
    const eleExtraPct = skillDb.sum('BASE', `ElementalDamageGainAs${destType}`, flags, kwFlags);
    if (eleExtraPct <= 0) continue;
    const frac = eleExtraPct / 100;
    const targetType: DamageType = embitterOnlyCold ? 'Cold' : destType;
    for (const el of ['Lightning', 'Cold', 'Fire'] as const) {
      for (const [mask, [mn, mx]] of packets[el].entries()) {
        const nextMask = build.game === 'poe1' ? mask | DMG_BIT[targetType] : DMG_BIT[targetType];
        addGainPacket(targetType, nextMask, mn * frac, mx * frac);
      }
    }
  }

  // Generic "Gain X% of Damage as Extra Physical/Fire/Cold/Lightning/Chaos/Random Element Damage" (including SkillDamageGainAs* & Embitter)
  const randomEleExtra =
    skillDb.sum('BASE', ['DamageGainAsRandom', 'DamageGainAsRandomElement', 'SkillDamageGainAsRandomElement'], flags, kwFlags) / 3;
  const rawGenericExtraPcts: Record<DamageType, number> = {
    Physical: skillDb.sum('BASE', ['DamageGainAsPhysical', 'SkillDamageGainAsPhysical'], flags, kwFlags),
    Fire: skillDb.sum('BASE', ['DamageGainAsFire', 'SkillDamageGainAsFire'], flags, kwFlags) + randomEleExtra,
    Cold: skillDb.sum('BASE', ['DamageGainAsCold', 'SkillDamageGainAsCold'], flags, kwFlags) + randomEleExtra,
    Lightning: skillDb.sum('BASE', ['DamageGainAsLightning', 'SkillDamageGainAsLightning'], flags, kwFlags) + randomEleExtra,
    Chaos: skillDb.sum('BASE', ['DamageGainAsChaos', 'SkillDamageGainAsChaos'], flags, kwFlags),
  };
  const totalGenericExtraSum =
    rawGenericExtraPcts.Physical +
    rawGenericExtraPcts.Fire +
    rawGenericExtraPcts.Cold +
    rawGenericExtraPcts.Lightning +
    rawGenericExtraPcts.Chaos;
  const genericExtraPcts: Record<DamageType, number> = embitterOnlyCold
    ? { Physical: 0, Fire: 0, Cold: totalGenericExtraSum, Lightning: 0, Chaos: 0 }
    : rawGenericExtraPcts;
  if (totalGenericExtraSum > 0) {
    let totalPreMin = 0;
    let totalPreMax = 0;
    for (const dt of DAMAGE_TYPES) {
      for (const [mn, mx] of packets[dt].values()) {
        totalPreMin += mn;
        totalPreMax += mx;
      }
    }
    for (const target of DAMAGE_TYPES) {
      const pct = genericExtraPcts[target];
      if (pct > 0) {
        const extraFrac = pct / 100;
        addGainPacket(target, DMG_BIT[target], totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
  }

  // PoE 2 Archmage: Gain X% of ALL Damage as Extra Fire/Cold/Lightning/Chaos per 100 Maximum Mana (Non-Channelling Spells)
  const isChannellingSkill = activeDef.tags.some((t) => t.toLowerCase() === 'channelling');
  if (!isAttack && !isChannellingSkill && _defence.mana >= 100) {
    const manaHundreds = Math.floor(_defence.mana / 100);
    let totalPreMin = 0;
    let totalPreMax = 0;
    for (const dt of DAMAGE_TYPES) {
      for (const [mn, mx] of packets[dt].values()) {
        totalPreMin += mn;
        totalPreMax += mx;
      }
    }
    let appliedPerMana100 = false;
    for (const target of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      const per100 = skillDb.sum('BASE', `SpellGainAs${target}PerMana100`, flags, kwFlags);
      if (per100 > 0) {
        appliedPerMana100 = true;
        const extraFrac = (per100 * manaHundreds) / 100;
        addGainPacket(target, DMG_BIT[target], totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
    const hasArchmageGainCmod = skillDb
      .calcStat('DamageGainAsLightning', flags, kwFlags)
      .sources.some((s) => s.source.toLowerCase().includes('archmage'));
    if (!appliedPerMana100 && !hasArchmageGainCmod && build.game === 'poe2' && archmageLevel > 0) {
      const am2 = computeArchmageBonus('poe2', _defence.mana, archmageLevel);
      if (am2.gainAsExtraLightningPct > 0) {
        const extraFrac = am2.gainAsExtraLightningPct / 100;
        addGainPacket('Lightning', DMG_BIT.Lightning, totalPreMin * extraFrac, totalPreMax * extraFrac);
      }
    }
  }

  if (build.game === 'poe2') {
    for (const dt of DAMAGE_TYPES) {
      for (const [mask, [mn, mx]] of poe2GainPackets[dt].entries()) {
        addPacket(dt, mask, mn, mx);
      }
    }
  }

  const finalBaseMin: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const finalBaseMax: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  const finalBaseAvg: Record<DamageType, number> = { Physical: 0, Lightning: 0, Cold: 0, Fire: 0, Chaos: 0 };
  for (const dt of DAMAGE_TYPES) {
    for (const [mn, mx] of packets[dt].values()) {
      finalBaseMin[dt] += mn;
      finalBaseMax[dt] += mx;
    }
    finalBaseAvg[dt] = (finalBaseMin[dt] + finalBaseMax[dt]) / 2;
  }


  // Step C: Enemy mitigation & DamageTaken from groupEnemyDb (with Double & Triple Damage + High-Impact Mine aura)
  const ruleset = getRuleset(build.game);
  let highImpactMineDd = 0;
  let mineNearbyTakenInc = 0;
  if (build.game === 'poe1') {
    const isMineEarly =
      effectiveSkillTypeSet.has('mine') ||
      effectiveSkillTypeSet.has('remotemined') ||
      activeDef.tags.some((t) => t.toLowerCase() === 'mine');
    const minePerDd = groupEnemyDb.sum('BASE', 'SelfDoubleDamageChance', flags, kwFlags);
    const rawCfgMines =
      build.config.rawInputs?.multiplierActiveMines ??
      build.config.rawInputs?.activeMineCount ??
      (isMineEarly ? build.config.rawInputs?.multiplierMineDetonatedRecently : undefined);
    const parsedCfgMines = rawCfgMines !== undefined ? Number(rawCfgMines) : 0;
    const maxActiveMines = Math.max(1, 15 + Math.round(skillDb.sum('BASE', 'ActiveMineLimit', flags, kwFlags)));
    const effMines =
      Number.isFinite(parsedCfgMines) && parsedCfgMines > 0
        ? Math.min(maxActiveMines, Math.max(1, parsedCfgMines))
        : 0;
    if (minePerDd > 0 && effMines > 0) {
      const mineAuraMult = Math.max(0, 1 + skillDb.sum('INC', ['MineAuraEffect', 'AuraEffect'], flags, kwFlags) / 100);
      highImpactMineDd = Math.floor(minePerDd * effMines * mineAuraMult + 1e-9);
    }
    const mineTakenCap = skillDb.sum('BASE', 'MineNearbyEnemyDmgTakenCap', flags, kwFlags);
    if (mineTakenCap > 0 && effMines > 0) {
      mineNearbyTakenInc = Math.min(mineTakenCap, effMines * 2);
    }
  }
  const baseDoubleDamagePct = skillDb.sum('BASE', 'DoubleDamageChance', flags, kwFlags) + highImpactMineDd;
  const hasEleSkillTriple =
    skillDb.flag('TripleDamageElementalSkill') &&
    ((kwFlags & (KeywordFlag.Fire | KeywordFlag.Cold | KeywordFlag.Lightning)) !== 0 ||
      activeDef.tags.some((t) => /^(fire|cold|lightning|elemental|prismatic)$/i.test(t)));
  const baseTripleDamagePct =
    (hasEleSkillTriple ? 100 : 0) +
    skillDb.sum('BASE', 'TripleDamageChance', flags, kwFlags) +
    groupEnemyDb.sum('BASE', 'SelfTripleDamageChance', flags, kwFlags);

  // DamageTakenConsecratedGround applies ONLY when the ENEMY is on Consecrated Ground (not player-only conditionOnConsecratedGround!).
  const enemyOnConsecGround = Boolean(
    (build.game === 'poe1' ? groupEnemyDb.flag('Condition:OnConsecratedGround')
      : groupEnemyDb.getEvalContext().conditions.OnConsecratedGround) ||
      skillDb.getEvalContext().conditions.EnemyOnConsecratedGround ||
      build.config.rawInputs?.conditionEnemyOnConsecratedGround,
  );
  const consecGroundTakenInc = enemyOnConsecGround
    ? Math.floor(
        groupEnemyDb.sum('INC', 'DamageTakenConsecratedGround') *
          Math.max(0, 1 + skillDb.sum('INC', 'ConsecratedGroundEffect') / 100) +
          1e-9,
      )
    : 0;
  const yokePerAilment = skillDb.sum('BASE', 'EnemyDamageTakenPerAilmentType', flags, kwFlags);
  let yokeTakenInc = 0;
  if (yokePerAilment > 0) {
    const pConds = skillDb.getEvalContext().conditions;
    const eConds = groupEnemyDb.getEvalContext().conditions;
    let ailmentTypes = 0;
    for (const [pKey, eKey] of [
      ['EnemyIgnited', 'Ignited'],
      ['EnemyChilled', 'Chilled'],
      ['EnemyFrozen', 'Frozen'],
      ['EnemyShocked', 'Shocked'],
      ['EnemyBleeding', 'Bleeding'],
      ['EnemyPoisoned', 'Poisoned'],
      ['EnemyScorched', 'Scorched'],
      ['EnemyBrittle', 'Brittle'],
      ['EnemySapped', 'Sapped'],
    ] as const) {
      if (pConds[pKey] || eConds[eKey]) ailmentTypes++;
    }
    yokeTakenInc = yokePerAilment * ailmentTypes;
  }
  const enemyGlobalDmgTakenInc =
    groupEnemyDb.sum('INC', 'DamageTaken', flags, kwFlags) +
    ((flags & ModFlag.Projectile) !== 0 ? groupEnemyDb.sum('INC', 'ProjectileDamageTaken', flags, kwFlags) : 0) +
    ((flags & ModFlag.Area) !== 0 ? groupEnemyDb.sum('INC', 'AreaDamageTaken', flags, kwFlags) : 0) +
    consecGroundTakenInc +
    yokeTakenInc +
    mineNearbyTakenInc;
  const enemyGlobalDmgTakenMore = groupEnemyDb.more('DamageTaken', flags, kwFlags);
  const curseEleRes = groupEnemyDb.sum('BASE', 'ElementalResist', flags, kwFlags);
  if (build.game === 'poe1' && isAttack && skillDb.flag('ElementalEquilibrium')) {
    const hitElements = (['Fire', 'Cold', 'Lightning'] as const).filter((element) =>
      build.config.rawInputs?.[`enemyConditionHitBy${element}Damage`] === true);
    if (hitElements.length > 0) {
      for (const element of ['Fire', 'Cold', 'Lightning'] as const) {
        if (hitElements.includes(element)) continue;
        const priorExposure = Math.max(0, ...groupEnemyDb.calcStat(`${element}Resist`).sources
          .filter((source) => source.type === 'BASE' && typeof source.value === 'number' &&
            source.value < 0 && /exposure/i.test(source.source)).map((source) => -Number(source.value)));
        if (priorExposure < 25) groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE',
          value: priorExposure - 25, flags: 0, keywordFlags: 0, source: 'Elemental Equilibrium Exposure' });
      }
    }
  }
  // PoE 2 Exposure (`CalcPerform.lua:3478-3509`): take the SINGLE strongest Fire/Cold/LightningExposure source
  // (never sum stacking sources like Primal Strikes 50 + Lightning Exposure Support 20!), then scale by ExposureEffect & boss -50% ExposureEffectOnSelf.
  // Also normalize raw Fire/Cold/LightningResist BASE < 0 injected directly by main-skill Exposure gems (e.g. Frost Bomb as main skill!).
  if (build.game === 'poe2' && (activeNameLower === 'frost bomb' || activeNameLower === 'primal strikes')) {
    const els: ReadonlyArray<'Fire' | 'Cold' | 'Lightning'> = ['Fire', 'Cold', 'Lightning'];
    const mainSkillSrc = `Skill: ${activeDef.name.en}`;
    for (const el of els) {
      const stName = `${el}Resist`;
      for (const s of groupEnemyDb.calcStat(stName).sources) {
        if (s.type === 'BASE' && typeof s.value === 'number' && s.value < 0 && s.source === mainSkillSrc) {
          groupEnemyDb.addMod({ name: stName, type: 'BASE', value: -s.value, flags: 0, keywordFlags: 0, source: `Normalize Main Exposure (${activeDef.name.en})` });
          groupEnemyDb.addMod({ name: `${el}Exposure`, type: 'MAX', value: Math.abs(s.value), flags: 0, keywordFlags: 0, source: mainSkillSrc });
        }
      }
    }
  }
  const resolvePoe2Exposure = (el: 'Fire' | 'Cold' | 'Lightning'): number => {
    if (build.game !== 'poe2') return 0;
    const expSources = groupEnemyDb.calcStat(`${el}Exposure`).sources;
    let rawExp = Math.max(0, groupEnemyDb.max(`${el}Exposure`) ?? 0);
    for (const s of expSources) {
      if ((s.type === 'BASE' || s.type === 'MAX') && typeof s.value === 'number' && s.value > rawExp) {
        rawExp = s.value;
      }
    }
    if (rawExp <= 0) return 0;
    const extraExp =
      groupEnemyDb.sum('BASE', ['ExtraExposure', `Extra${el}Exposure`]) +
      skillDb.sum('BASE', ['ExtraExposure', `Extra${el}Exposure`]);
    const expEffInc =
      skillDb.sum('INC', ['ExposureEffect', `${el}ExposureEffect`]) +
      groupEnemyDb.sum('INC', ['ExposureEffect', `${el}ExposureEffect`]);
    const expOnSelfMore = groupEnemyDb.more('ExposureEffectOnSelf');
    return Math.floor((rawExp + extraExp) * Math.max(0, 1 + expEffInc / 100) * expOnSelfMore + 1e-9);
  };
  const poe2FireExp = resolvePoe2Exposure('Fire');
  const poe2ColdExp = resolvePoe2Exposure('Cold');
  const poe2LightExp = resolvePoe2Exposure('Lightning');
  // Exposure changes enemy resistance for both hits and damage over time.
  for (const [element, magnitude] of [['Fire', poe2FireExp], ['Cold', poe2ColdExp], ['Lightning', poe2LightExp]] as const) {
    if (magnitude > 0) groupEnemyDb.addMod({ name: `${element}Resist`, type: 'BASE', value: -magnitude,
      flags: 0, keywordFlags: 0, source: `${element} Exposure` });
  }
  const curseFireRes = curseEleRes + groupEnemyDb.sum('BASE', 'FireResist', flags, kwFlags);
  const curseColdRes = curseEleRes + groupEnemyDb.sum('BASE', 'ColdResist', flags, kwFlags);
  const curseLightRes = curseEleRes + groupEnemyDb.sum('BASE', 'LightningResist', flags, kwFlags);
  const curseChaosRes = groupEnemyDb.sum('BASE', 'ChaosResist', flags, kwFlags);

  // Step D: Accuracy / Hit Chance (exact PoE 1 & PoE 2 PoB formulas incl. Enemy Blind & AccuracyVsEnemy)
  let hitChance = 100;
  const cannotBeEvaded =
    skillDb.flag('HitsCantBeEvaded', flags, kwFlags) ||
    skillDb.flag('CannotBeEvaded', flags, kwFlags) ||
    Boolean(activeSkillData?.cannotBeEvaded) || isNonWeaponAttack;
  const canExceedHitChance =
    build.game === 'poe2' &&
    isAttack &&
    (skillDb.flag('HitChanceCanExceed100', flags, kwFlags) ||
      skillDb.flag('Condition:HitChanceCanExceed100', flags, kwFlags));
  if (isAttack && (!cannotBeEvaded || canExceedHitChance)) {
    let accuracy = Math.max(
      1,
      skillDb.calcStat('Accuracy', flags, kwFlags).total * skillDb.more('AccuracyVsEnemy', flags, kwFlags),
    );
    // PoE 2 Accuracy distance falloff (`CalcOffence.lua:2715-2731`: AccuracyFalloffStart=20, End=90, MaxPenalty=90%)
    if (build.game === 'poe2' && !skillDb.flag('NoAccuracyDistancePenalty', flags, kwFlags)) {
      const rawEnemyDist = Number(
        build.config.rawInputs?.enemyDistance ??
          build.config.rawInputs?.projectileDistance ??
          build.config.rawInputs?.enemyDistancePlaceholder ??
          20,
      );
      const distUnits = Number.isFinite(rawEnemyDist) ? rawEnemyDist : 20;
      const distCapped = Math.max(20, Math.min(90, distUnits));
      if (distCapped > 20) {
        const penMod =
          Math.max(0, 1 + skillDb.sum('INC', 'AccuracyPenalty', flags, kwFlags) / 100) *
          skillDb.more('AccuracyPenalty', flags, kwFlags);
        const maxPenPct = Math.floor(90 * penMod);
        const accPenaltyFactor = Math.max(0.05, 1 - ((distCapped - 20) / 70) * (maxPenPct / 100));
        accuracy = Math.max(1, Math.floor(accuracy * accPenaltyFactor));
      }
    }
    const enemyEvaBase = Math.max(0, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
    const enemyBlindMult =
      (build.config.enemyBlinded ||
        groupEnemyDb.getEvalContext().conditions.Blinded ||
        skillDb.getEvalContext().conditions.EnemyBlinded)
        ? Math.max(0.1, 1 - 0.2 * Math.max(0, 1 + skillDb.sum('INC', 'BlindEffect') / 100))
        : 1;
    const enemyEva = Math.max(
      1,
      enemyEvaBase *
        Math.max(0.1, 1 + groupEnemyDb.sum('INC', 'Evasion') / 100) *
        groupEnemyDb.more('Evasion') *
        enemyBlindMult,
    );
    const hitChanceMod =
      Math.max(0, 1 + skillDb.sum('INC', 'HitChance', flags, kwFlags) / 100) *
      skillDb.more('HitChance', flags, kwFlags);
    const rawHitChance =
      build.game === 'poe2'
        ? ((accuracy * 1.25) / (accuracy + enemyEva * 0.3)) * 100
        : (accuracy / (accuracy + Math.pow(enemyEva / 5, 0.9))) * 125;
    if (!cannotBeEvaded) {
      hitChance = Math.min(100, Math.max(5, Math.round(rawHitChance) * hitChanceMod));
    }
    if (canExceedHitChance) {
      const hasAscCriticalStrike = skillDb
        .calcStat('BaseCritChance', flags, kwFlags)
        .sources.some((s) => s.source === 'Ascendancy: Critical Strike');
      const uncappedHitChance = Math.max(
        hitChance,
        Math.max(5, Math.round(rawHitChance)) * hitChanceMod,
      );
      if (!hasAscCriticalStrike && uncappedHitChance > 100) {
        skillDb.setMultiplier('ExcessHitChance', Math.round((uncappedHitChance - 100) * 100) / 100);
      }
    }
  }

  // Precise Technique & Point Blank (PoE 1)
  if (build.game === 'poe1' && isAttack) {
    const ptMorePct = skillDb.sum('BASE', 'PreciseTechniqueMorePct', flags, kwFlags);
    if (ptMorePct > 0) {
      const accCheck = skillDb.calcStat('Accuracy', flags, kwFlags).total;
      if (accCheck > _defence.life) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: ptMorePct,
          flags: ModFlag.Attack,
          keywordFlags: 0,
          source: 'Precise Technique',
        });
      }
    }
    if (skillDb.flag('FarShot', flags, kwFlags) && (flags & ModFlag.Projectile) !== 0) {
      // Historical builds may resolve to a newer static tree when their exact
      // tree is unavailable; the pre-3.25 Far Shot keyword still uses its old ramp.
      const treeVersion = build.tree.treeVersion.match(/^(\d+)[_.](\d+)/);
      const legacyFarShot = !skillDb.flag('FarShotModern') ||
        (treeVersion !== null && Number(treeVersion[1]) === 3 && Number(treeVersion[2]) < 25);
      skillDb.setCondition('LegacyFarShot', legacyFarShot);
      const projDist = Number(build.config.rawInputs?.projectileDistance ?? 0);
      if (legacyFarShot && projDist > 0) {
        let fsMore = 0;
        if (projDist <= 10) fsMore = -20;
        else if (projDist <= 25) fsMore = -20 * (1 - (projDist - 10) / 15);
        else fsMore = 60 * Math.min(1, (projDist - 25) / 45);
        if (fsMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: Math.round(fsMore * 100) / 100,
            flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Far Shot',
          });
        }
      }
    }
    if (skillDb.flag('PointBlank', flags, kwFlags) && (flags & ModFlag.Projectile) !== 0) {
      // PoB1 ConfigOptions defaults travel distance to 40; zero is an explicit
      // point-blank hit, and the penalty reaches its cap at 120 units.
      const projDist = Number(build.config.rawInputs?.projectileDistance ?? 40);
      if (Number.isFinite(projDist) && projDist >= 0) {
        let pbMore = 0;
        if (projDist <= 10) pbMore = 30;
        else if (projDist <= 35) pbMore = 30 * (1 - (projDist - 10) / 25);
        else pbMore = -30 * Math.min(1, (projDist - 35) / 85);
        if (pbMore !== 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: pbMore,
            flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
            keywordFlags: 0,
            source: 'Point Blank',
          });
        }
      }
    }
  } else if (
    build.game === 'poe2' &&
    isAttack &&
    (flags & ModFlag.Projectile) !== 0 &&
    skillDb.flag('PointBlank', flags, kwFlags)
  ) {
    // PoE 2 Point Blank (`Tree:41875` / Deadeye): up to 20% MORE within 3.5m (35 units), scaling to 0% at 7m (70 units)
    // Skip if already injected via `modParserPoe2` DistanceRamp rule so it never double-counts.
    const alreadyHasPbRamp = skillDb
      .calcStat('Damage', flags, kwFlags)
      .sources.some((s) => s.type === 'MORE' && s.source.toLowerCase().includes('point blank'));
    if (!alreadyHasPbRamp) {
      const dist = Number(
        build.config.rawInputs?.enemyDistance ?? build.config.rawInputs?.projectileDistance ?? 20,
      );
      const d = Number.isFinite(dist) ? dist : 20;
      const pbMore = d <= 35 ? 20 : d >= 70 ? 0 : 20 * (1 - (d - 35) / 35);
      if (pbMore > 0) {
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: Math.round(pbMore * 100) / 100,
          flags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile,
          keywordFlags: 0,
          source: 'Point Blank',
        });
      }
    }
  }

  // Step E: Crit Chance & Crit Multiplier (PoE 1 additive CritMulti vs PoE 2 scaled CritDamageBonus + Lucky/Bifurcated)
  const neverCrit = skillDb.flag('NeverCrit', flags, kwFlags);
  const isPoe1PerfectAgony = build.game === 'poe1' && skillDb.flag('PerfectAgony', flags, kwFlags);
  const noCritExtra =
    skillDb.flag('NoCritExtraDamage', flags, kwFlags) ||
    skillDb.flag('ElementalOverload', flags, kwFlags) ||
    isPoe1PerfectAgony;
  const hasDiamondShrine = skillDb.flag('DiamondShrineCrit');
  const enemyCritBonus = groupEnemyDb.sum('BASE', ['SelfCritChance', 'CritChance'], flags, kwFlags);
  let flatBaseCrit = skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], flags, kwFlags);
  const enemyCritMulti = groupEnemyDb.sum('BASE', ['SelfCritMultiplier', 'CritMultiplier'], flags, kwFlags);
  const weaponCritOverride = skillDb.override('WeaponBaseCritChance', flags, kwFlags);
  let spellCritOverride =
    skillDb.override('SpellBaseCritOverride', flags, kwFlags) ??
    (skillDb.sum('BASE', 'SpellBaseCritOverride', flags, kwFlags) || null);
  // PoE 1 Sandstorm Visage: Base Spell Critical Strike Chance is equal to Main Hand Weapon Crit Chance
  if (
    build.game === 'poe1' &&
    !isAttack &&
    skillDb.flag('SpellCritChanceFromMainHandWeapon', flags, kwFlags) &&
    mainWeaponStats &&
    mainWeaponStats.critChance > 0
  ) {
    spellCritOverride = mainWeaponStats.critChance;
  }
  // PoE 1 Seething Fury: +OffHandBaseCritPer10ShieldEs & +OffHandCritMultiPer10ShieldEs on off-hand shield attacks
  let seethingFuryCritMulti = 0;
  if (build.game === 'poe1' && isShieldOffHandAttack) {
    const shieldEsVal = skillDb.getEvalContext().stats.ShieldES ?? 0;
    const shieldEs10 = Math.floor(shieldEsVal / 10);
    if (shieldEs10 > 0) {
      const sfCritPer10 = skillDb.sum('BASE', 'OffHandBaseCritPer10ShieldEs', flags, kwFlags);
      const sfMultiPer10 = skillDb.sum('BASE', 'OffHandCritMultiPer10ShieldEs', flags, kwFlags);
      if (sfCritPer10 > 0) flatBaseCrit += shieldEs10 * sfCritPer10;
      if (sfMultiPer10 > 0) seethingFuryCritMulti = shieldEs10 * sfMultiPer10;
    }
  }
  const sdataBaseCrit =
    typeof activeSkillData?.CritChance === 'number' && activeSkillData.CritChance > 0
      ? activeSkillData.CritChance
      : undefined;
  const rawWeaponBaseCrit =
    offHandSetMin !== undefined || isNonWeaponAttack
      ? (sdataBaseCrit ?? activeDef.baseCritChance ?? 5)
      : isUnarmedConcoction
        ? (sdataBaseCrit ?? activeDef.baseCritChance ?? 0)
        : isDualWield && mainWeaponStats && offWeaponStats
          ? (mainWeaponStats.critChance + offWeaponStats.critChance) / 2
          : (weaponStats?.critChance ?? sdataBaseCrit ?? activeDef.baseCritChance ?? 5);
  const weaponBaseCrit = weaponCritOverride !== null ? weaponCritOverride : rawWeaponBaseCrit;
  const resolvedSkillBaseCrit = !isAttack && spellCritOverride !== null
    ? spellCritOverride
    : isAttack
      ? weaponBaseCrit
      : (sdataBaseCrit ?? activeDef.baseCritChance ?? 6);
  const baseCrit = build.game === 'poe2' && ((!isAttack && !isSpell) || activeSkillData?.noDirectHit)
    ? 0 : resolvedSkillBaseCrit + enemyCritBonus + flatBaseCrit;
  // PoE 2 Inexorable Critical I / II (`SecondsSinceInevitableCrit` default 10s + `InevitableCritCap` / `InevitableCritMultCap` clamping)
  if (build.game === 'poe2') {
    const inevCritCap = skillDb.sum('BASE', 'Multiplier:InevitableCritCap', flags, kwFlags);
    if (inevCritCap > 0) {
      const inevMultCap = skillDb.sum('BASE', 'Multiplier:InevitableCritMultCap', flags, kwFlags);
      const rawInevSecs =
        typeof build.config.rawInputs?.SecondsSinceInevitableCrit === 'number'
          ? build.config.rawInputs.SecondsSinceInevitableCrit
          : 10;
      const satSecs = inevMultCap < 0 ? 5 : 10;
      const clampedSecs = Math.max(0, Math.min(rawInevSecs, satSecs));
      skillDb.setMultiplier('SecondsSinceInevitableCrit', clampedSecs);
      if (rawInevSecs < 4) {
        skillDb.setCondition('CritRecently', true);
        skillDb.setCondition('SkillCritRecently', true);
      }
    }
  }
  const critInc = skillDb.sum('INC', 'CritChance', flags, kwFlags) +
    (build.game === 'poe1' ? groupEnemyDb.sum('INC', 'SelfCritChance', flags, kwFlags) : 0);
  const critMore = skillDb.more('CritChance', flags, kwFlags) *
    (build.game === 'poe1' ? groupEnemyDb.more('SelfCritChance', flags, kwFlags) : 1);
  const hasGarukhansResolve = linkedSupportNames.has("garukhan's resolve");
  const hasBifurcatedCrit = hasGarukhansResolve || skillDb.flag('BifurcateCrit', flags, kwFlags);
  const critChanceCapOverride =
    skillDb.override('CritChanceCap', flags, kwFlags) ??
    (hasGarukhansResolve ? 50 : null);
  const effLowLife = Boolean(skillDb.getEvalContext().conditions.LowLife);
  const effFullLife = Boolean(skillDb.getEvalContext().conditions.FullLife);

  let critChance: number;
  let critMultiplier: number;
  let effectiveCritMultiplier: number;
  let rawPoe1CritMulti = 150;

  if (build.game === 'poe2') {
    const flatCritBonus = skillDb.sum('BASE', 'CritDamageBonusFlat', flags, kwFlags);
    const incCritBonus =
      Math.max(0, skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) - ruleset.baseCritMultiplier) +
      skillDb.sum('INC', 'CritDamageBonusInc', flags, kwFlags) +
      skillDb.sum('INC', 'CritMultiplier', flags, kwFlags);
    const paLowLifeMore =
      effLowLife ? skillDb.sum('BASE', 'CritDamageBonusLowLifeMore', flags, kwFlags) : 0;
    const paFullLifeMore =
      effFullLife ? skillDb.sum('BASE', 'CritDamageBonusFullLifeMore', flags, kwFlags) : 0;
    const moreCritBonusMult =
      skillDb.more('CritDamageBonusInc', flags, kwFlags) *
      skillDb.more('CritMultiplier', flags, kwFlags) *
      (1 + paLowLifeMore / 100) *
      (1 + paFullLifeMore / 100);
    const overridePoe2Bonus =
      skillDb.override('CritDamageBonusOverride', flags, kwFlags) ??
      skillDb.override('CritMultiplier', flags, kwFlags);
    const critChanceOverride = activeSkillData?.noDirectHit ? 0 : skillDb.override('CritChance', flags, kwFlags);
    const hasInevitable = skillDb.flag('InevitableCriticalHits', flags, kwFlags);
    const poe2Crit = computePoe2CritMultiplier({
      baseCritChance: hasDiamondShrine ? 100 : baseCrit,
      incCritChancePct: critInc,
      moreCritChanceMult: critMore,
      ...(critChanceOverride !== null ? { critChanceOverride } : {}),
      ...(critChanceCapOverride !== null ? { critChanceCap: critChanceCapOverride } : {}),
      ...(isAttack ? { accuracyHitChancePct: hitChance } : {}),
      flatBonusPct: flatCritBonus,
      incBonusPct: incCritBonus,
      moreBonusMult: moreCritBonusMult,
      ...(overridePoe2Bonus !== null ? { overrideBonusPct: overridePoe2Bonus } : {}),
      enemyExtraCritFlatPct: enemyCritMulti,
      enemyExtraCritIncPct: groupEnemyDb.sum('INC', 'SelfCritMultiplier', flags, kwFlags),
      luckyCrit:
        skillDb.flag('CritChanceIsLucky', flags, kwFlags) ||
        skillDb.flag('CritChanceLucky', flags, kwFlags),
      bifurcatedCrit: hasBifurcatedCrit,
      inevitableCrits: hasInevitable,
      neverCrit,
      noCritMultiplier: noCritExtra,
    });
    const effPoe2Crit =
      (hasDiamondShrine || (hasInevitable && poe2Crit.effectiveCritChance > 0)) && !neverCrit
        ? 100
        : poe2Crit.effectiveCritChance;
    critChance = hasInevitable && effPoe2Crit >= 100
      ? 100
      : Math.round(effPoe2Crit * 100) / 100;
    critMultiplier = neverCrit ? 0 : Math.round(poe2Crit.critMultiplierPct);
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, poe2Crit.critMultiplierPct / 100 - 1);
  } else {
    let preLuckyCrit: number;
    if (neverCrit) {
      preLuckyCrit = 0;
    } else if (hasDiamondShrine) {
      preLuckyCrit = 100;
    } else if (
      isAttack &&
      isDualWield &&
      mainWeaponStats &&
      offWeaponStats &&
      weaponCritOverride === null &&
      offHandSetMin === undefined &&
      !isUnarmedConcoction
    ) {
      // Upstream PoB1 CalcOffence.lua: dual-wield computes MH & OH crit separately (each with its own weapon-type flags & <=100% clamp), then averages.
      const baseNonWepFlags = flags & ~weaponModFlags;
      const mhFlags = baseNonWepFlags | weaponTypeToModFlags(mainWeaponStats.weaponType, mainWeaponStats.twoHanded);
      const ohFlags = baseNonWepFlags | weaponTypeToModFlags(offWeaponStats.weaponType, offWeaponStats.twoHanded);
      const mhBaseCrit =
        mainWeaponStats.critChance +
        enemyCritBonus +
        skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], mhFlags, kwFlags);
      const ohBaseCrit =
        offWeaponStats.critChance +
        enemyCritBonus +
        skillDb.sum('BASE', ['BaseCritChance', 'CritChance'], ohFlags, kwFlags);
      const mhCrit = Math.min(
        100,
        mhBaseCrit *
          (1 + skillDb.sum('INC', 'CritChance', mhFlags, kwFlags) / 100) *
          skillDb.more('CritChance', mhFlags, kwFlags),
      );
      const ohCrit = Math.min(
        100,
        ohBaseCrit *
          (1 + skillDb.sum('INC', 'CritChance', ohFlags, kwFlags) / 100) *
          skillDb.more('CritChance', ohFlags, kwFlags),
      );
      preLuckyCrit = (mhCrit + ohCrit) / 2;
    } else {
      preLuckyCrit = Math.min(100, baseCrit * (1 + critInc / 100) * critMore);
    }
    const isUnexcitingCrit = skillDb.flag('Unexciting', flags, kwFlags);
    const isLuckyCrit =
      skillDb.flag('CritChanceIsLucky', flags, kwFlags) ||
      skillDb.flag('CritChanceLucky', flags, kwFlags);
    const isUnluckyCrit =
      skillDb.flag('CritChanceIsUnlucky', flags, kwFlags) ||
      skillDb.flag('CritChanceUnlucky', flags, kwFlags);
    const pCrit = preLuckyCrit / 100;
    const preBifurcateCrit =
      !neverCrit && !hasDiamondShrine
        ? isUnexcitingCrit && isLuckyCrit !== isUnluckyCrit
          ? (3 * pCrit * pCrit - 2 * pCrit * pCrit * pCrit) * 100
          : isLuckyCrit && !isUnluckyCrit
            ? (1 - Math.pow(1 - pCrit, 2)) * 100
            : isUnluckyCrit && !isLuckyCrit
              ? pCrit * pCrit * 100
              : preLuckyCrit
        : preLuckyCrit;
    let postUseCrit =
      hasBifurcatedCrit && !neverCrit && !hasDiamondShrine
        ? (1 - Math.pow(1 - preBifurcateCrit / 100, 2)) * 100
        : preBifurcateCrit;
    if (!neverCrit && !hasDiamondShrine) {
      if (skillDb.flag('Every3UseCrit', flags, kwFlags)) {
        postUseCrit = (2 * postUseCrit + 100) / 3;
      }
      if (skillDb.flag('Every5UseCrit', flags, kwFlags)) {
        postUseCrit = (4 * postUseCrit + 100) / 5;
      }
      if (skillDb.flag('Every6UseCrit', flags, kwFlags)) {
        postUseCrit = (5 * postUseCrit + 100) / 6;
      }
    }
    const postBifurcateCrit = postUseCrit;
    critChance = Math.round(postBifurcateCrit * (isAttack ? hitChance / 100 : 1) * 100) / 100;
    const overridePoe1Multi = skillDb.override('CritMultiplierOverride', flags, kwFlags);
    const enemyCritMultiInc = 1 + groupEnemyDb.sum('INC', 'SelfCritMultiplier', flags, kwFlags) / 100;
    const hasSkillQualityCritMulti = skillDb.flag('IceSpearSecondFormQualityApplied') || skillDb
      .calcStat('CritMultiplier', flags, kwFlags)
      .sources.some((s) => /quality/i.test(s.source));
    const iceSpearSecondFormQualMulti =
      !hasSkillQualityCritMulti &&
      (activeNameLower === 'ice spear' || activeNameLower === 'ice spear of splitting') &&
      ((resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1) === 2 ||
        (resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1) === 4)
        ? Math.max(0, activeQuality) * 2
        : 0;
    const baseExtraCritPct =
      overridePoe1Multi !== null
        ? Math.max(0, overridePoe1Multi - 100)
        : Math.max(0, (skillDb.sum('BASE', 'CritMultiplier', flags, kwFlags) + seethingFuryCritMulti + iceSpearSecondFormQualMulti - 100 + enemyCritMulti) * enemyCritMultiInc);
    rawPoe1CritMulti = Math.round(100 + baseExtraCritPct);
    let effPoe1CritMulti = rawPoe1CritMulti;
    if (hasBifurcatedCrit && !neverCrit && !noCritExtra && !hasDiamondShrine && postBifurcateCrit > 0) {
      // PoB1 CalcOffence.lua:3265-3302 (Assassin Spell Critical Strike Chance Bifurcates)
      const bifurcateMultiChance = (preBifurcateCrit * preBifurcateCrit) / 100;
      const conditionalBifurcateChance = Math.min(1, bifurcateMultiChance / postBifurcateCrit);
      effPoe1CritMulti = Math.round(100 + baseExtraCritPct * (1 + conditionalBifurcateChance));
    }
    critMultiplier = neverCrit
      ? 0
      : noCritExtra
        ? 100
        : effPoe1CritMulti;
    effectiveCritMultiplier =
      neverCrit || noCritExtra ? 1 : 1 + (critChance / 100) * Math.max(0, critMultiplier / 100 - 1);

    // PoE 1 Lightning Tendrils / Lightning Tendrils of Eccentricity: Average Pulse Damage (`act_int.lua:12735-12740`)
    if (
      typeof activeSkillData?.pulseDamage === 'number' &&
      activeSkillData.pulseDamage > 0 &&
      typeof activeSkillData?.pulseInterval === 'number' &&
      activeSkillData.pulseInterval > 1
    ) {
      const pulseDmgFrac = activeSkillData.pulseDamage / 100;
      const pulseInt = activeSkillData.pulseInterval;
      const partIdx = resolvedPartStats?.partIndex ?? chosenActiveInst?.skillPart ?? 1;
      const partNameLower = (resolvedPartStats?.partName ?? activeDef.parts?.[partIdx - 1]?.name ?? '').toLowerCase();
      const isStrongerPulsePart =
        partNameLower.includes('stronger') || (!partNameLower && partIdx === 3);
      const isNormalPulsePart =
        partNameLower.includes('normal') || (!partNameLower && partIdx === 2);
      if (isStrongerPulsePart) {
        // Stronger Pulse: guaranteed crit + full pulseDamage MORE
        if (!neverCrit && !hasDiamondShrine) {
          critChance = 100;
          effectiveCritMultiplier = noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        }
        skillDb.addMod({
          name: 'Damage',
          type: 'MORE',
          value: activeSkillData.pulseDamage,
          flags: 0,
          keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment,
          source: 'Stronger Pulse Damage',
        });
      } else if (!isNormalPulsePart) {
        // Part 1 ("Average DPS"): exact PoB1 weighted average across (interval - 1) normal pulses + 1 guaranteed-crit stronger pulse
        const cm = noCritExtra || neverCrit ? 1 : Math.max(1, critMultiplier / 100);
        const preC = neverCrit ? 0 : Math.min(1, Math.max(0, preBifurcateCrit / 100));
        const effC = neverCrit ? 0 : Math.min(1, Math.max(0, critChance / 100));
        const denom = pulseInt * (1 - effC + cm * effC);
        const avgPulseMore =
          denom > 0
            ? 100 * (((pulseInt - 1) * (1 + preC * (cm - 1)) + (1 + pulseDmgFrac) * cm) / denom - 1)
            : 0;
        if (avgPulseMore > 0) {
          skillDb.addMod({
            name: 'Damage',
            type: 'MORE',
            value: avgPulseMore,
            flags: 0,
            keywordFlags: KeywordFlag.Hit | KeywordFlag.Ailment,
            source: 'Average Pulse Damage',
          });
        }
      }
    }
  }
  if (
    (specialSkillDmg.canHit || build.game === 'poe1') &&
    !neverCrit &&
    critChance > 0 &&
    (build.game === 'poe1'
      ? build.config.rawInputs?.conditionCritInPast8Sec !== false
      : build.config.rawInputs?.conditionCritInPast8Sec === true)
  ) {
    skillDb.setCondition('CritInPast8Sec', true);
  }
  // PoE 1 Oscillating Sceptre / Foulborn Xoph's Blood / Keystone Elemental Overload:
  // +40% MORE Elemental Hit & Ailment Damage ONLY when CritInPast8Sec is active (and deduped against tree/amulet/item sources).
  // If an unconditional +40% MORE ElementalDamage was emitted by parser despite !CritInPast8Sec (e.g. NeverCrit / Resolute Technique / conditionCritInPast8Sec=false), neutralize it.
  if (build.game === 'poe1' && skillDb.flag('ElementalOverload', flags, kwFlags)) {
    const eoDisabled = neverCrit || build.config.rawInputs?.conditionCritInPast8Sec === false;
    const eoActive = !eoDisabled && Boolean(skillDb.getEvalContext().conditions.CritInPast8Sec);
    const alreadyHasEoHit = skillDb
      .calcStat('ElementalDamage', flags, kwFlags)
      .sources.some(
        (s) =>
          s.type === 'MORE' &&
          Number(s.value) === 40 &&
          /elemental overload|custom|tree|keystone|amulet|item/i.test(s.source),
      );
    const alreadyHasEoAilment = skillDb
      .calcStat('ElementalDamage', ModFlag.Ailment | ModFlag.Dot, KeywordFlag.Ailment)
      .sources.some(
        (s) =>
          s.type === 'MORE' &&
          Number(s.value) === 40 &&
          /elemental overload|custom|tree|keystone|amulet|item/i.test(s.source),
      );
    if (eoActive) {
      if (!alreadyHasEoHit) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: 40,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Elemental Overload',
        });
      }
      if (!alreadyHasEoAilment) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: 40,
          flags: 0,
          keywordFlags: KeywordFlag.Ailment,
          source: 'Elemental Overload',
        });
      }
    } else if (eoDisabled) {
      if (alreadyHasEoHit) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: (1 / 1.4 - 1) * 100,
          flags: ModFlag.Hit,
          keywordFlags: 0,
          source: 'Elemental Overload (Inactive: !CritInPast8Sec)',
        });
      }
      if (alreadyHasEoAilment) {
        skillDb.addMod({
          name: 'ElementalDamage',
          type: 'MORE',
          value: (1 / 1.4 - 1) * 100,
          flags: 0,
          keywordFlags: KeywordFlag.Ailment,
          source: 'Elemental Overload (Inactive: !CritInPast8Sec)',
        });
      }
    }
  }

  // Double & Triple Damage including On-Crit chances (PoB1 CalcOffence.lua:3321-3330)
  const critShareForMult = neverCrit ? 0 : Math.min(1, Math.max(0, critChance / 100));
  const ddOnCritPct = Math.min(100, Math.max(0, skillDb.sum('BASE', 'DoubleDamageChanceOnCrit', flags, kwFlags)));
  const tdOnCritPct = Math.min(100, Math.max(0, skillDb.sum('BASE', 'TripleDamageChanceOnCrit', flags, kwFlags)));
  const repeatMode = build.config.rawInputs?.repeatMode;
  const finalRepeatDoubleDamage = build.game === 'poe1' && repeatCountVal > 1 && repeatMode !== 'NONE' &&
    !skillDb.flag('NoRepeatBonuses', repeatQueryFlags, kwFlags) && !skillDb.flag('CannotRepeat', repeatQueryFlags, kwFlags)
    ? skillDb.sum('BASE', 'RepeatFinalDoubleDamageChance', repeatQueryFlags, kwFlags) /
      (repeatMode === 'FINAL' || repeatMode === 'FINAL_DPS' ? 1 : repeatCountVal)
    : 0;
  const doubleDamagePct = Math.min(100, Math.max(0, baseDoubleDamagePct + finalRepeatDoubleDamage + ddOnCritPct * critShareForMult));
  const tripleDamagePct = Math.min(100, Math.max(0, baseTripleDamagePct + tdOnCritPct * critShareForMult));
  const effDoubleDamagePct = Math.max(0, doubleDamagePct * (1 - tripleDamagePct / 100));
  const doubleDamageMult = 1 + effDoubleDamagePct / 100 + (2 * tripleDamagePct) / 100;

  const damageByType: Record<DamageType, DamageRange> = { ...emptyRanges };
  const preMitigationHitByType: Record<DamageType, number> = {
    Physical: 0,
    Lightning: 0,
    Cold: 0,
    Fire: 0,
    Chaos: 0,
  };
  const dealNoPhys = skillDb.flag('DealNoPhysical', flags, kwFlags);
  const dealNoFire = skillDb.flag('DealNoFire', flags, kwFlags);
  const dealNoCold = skillDb.flag('DealNoCold', flags, kwFlags);
  const dealNoLight = skillDb.flag('DealNoLightning', flags, kwFlags);
  const dealNoEle =
    skillDb.flag('DealNoElemental', flags, kwFlags) || (dealNoFire && dealNoCold && dealNoLight);
  const dealNoChaos = skillDb.flag('DealNoChaos', flags, kwFlags);
  const dealNoNonPhys = skillDb.flag('DealNoNonPhysical', flags, kwFlags);
  const dealNoNonFire = skillDb.flag('DealNoNonFire', flags, kwFlags);
  if (build.game === 'poe1' && isAttack) {
    for (const [, mods] of groupEnemyDb.entriesByPrefix('FireDamageTaken')) {
      const ash = mods.filter((mod) => mod.type === 'INC' && /covered in ash/i.test(mod.source));
      const strongest = ash.reduce<Mod | undefined>((best, mod) => !best || Number(mod.value) > Number(best.value) ? mod : best, undefined);
      if (strongest) for (let index = mods.length - 1; index >= 0; index--) {
        if (mods[index] !== strongest && ash.includes(mods[index]!)) mods.splice(index, 1);
      }
    }
  }
  const dealNoNonCold = skillDb.flag('DealNoNonCold', flags, kwFlags);
  const dealNoNonLight = skillDb.flag('DealNoNonLightning', flags, kwFlags);
  const dealNoNonChaos = skillDb.flag('DealNoNonChaos', flags, kwFlags);
  const globalMinMore = skillDb.more('MinDamage', flags, kwFlags);
  const globalMaxMore = skillDb.more('MaxDamage', flags, kwFlags);
  const isUnexcitingDmg = skillDb.flag('Unexciting', flags, kwFlags);
  const hasLuckyHits = !isUnexcitingDmg && (skillDb.flag('LuckyHits', flags | ModFlag.Hit, kwFlags) ||
    (build.game === 'poe1' && skillDb.flag('DamageIsLucky', flags | ModFlag.Hit, kwFlags)));
  const hasUnluckyHits = !isUnexcitingDmg && skillDb.flag('DamageIsUnlucky', flags | ModFlag.Hit, kwFlags);
  const hasLightningNoCritLucky = !isUnexcitingDmg && skillDb.flag('LightningNoCritLucky', flags | ModFlag.Hit, kwFlags);
  let totalAvgHit = 0;

  const poe2ArmourBroken =
    build.game === 'poe2' &&
    Boolean(
      build.config.rawInputs?.conditionEnemyArmourBroken ||
        build.config.rawInputs?.enemyIsArmourBroken ||
        groupEnemyDb.getEvalContext().conditions.ArmourBroken ||
        skillDb.getEvalContext().conditions.EnemyArmourBroken,
    );
  // Upstream PoB 2 CalcPerform.lua:727-741: Fully Broken Armour base 20% scales with FullyBrokenArmourEffect
  // and applies to Physical (or all hits / specific elements via ArmourBreak*DamageTaken flags).
  const poe2ArmourBrokenEffect = poe2ArmourBroken
    ? 20 * Math.max(0, 1 + skillDb.sum('INC', 'FullyBrokenArmourEffect', flags, kwFlags) / 100)
    : 0;
  const poe2ArmourBreakAllHits =
    poe2ArmourBroken && skillDb.flag('FullyBrokenArmourIncreasesAllDamageFromHits', flags, kwFlags);

  for (const dt of DAMAGE_TYPES) {
    const isEle = dt === 'Fire' || dt === 'Cold' || dt === 'Lightning';
    if (
      (dt === 'Physical' && dealNoPhys) ||
      (dt === 'Fire' && dealNoFire) ||
      (dt === 'Cold' && dealNoCold) ||
      (dt === 'Lightning' && dealNoLight) ||
      (isEle && dealNoEle) ||
      (dt === 'Chaos' && dealNoChaos) ||
      (dealNoNonPhys && dt !== 'Physical') ||
      (dealNoNonFire && dt !== 'Fire') ||
      (dealNoNonCold && dt !== 'Cold') ||
      (dealNoNonLight && dt !== 'Lightning') ||
      (dealNoNonChaos && dt !== 'Chaos')
    ) {
      damageByType[dt] = { min: 0, max: 0, average: 0 };
      continue;
    }
    let rawMin = 0;
    let rawMax = 0;
    const typeMinMore =
      globalMinMore * skillDb.more([`${dt}MinDamage`, `Min${dt}Damage`], flags, kwFlags);
    const typeMaxMore =
      globalMaxMore * skillDb.more([`${dt}MaxDamage`, `Max${dt}Damage`], flags, kwFlags);
    for (const [mask, [pMin, pMax]] of packets[dt].entries()) {
      const statNames: string[] = ['Damage'];
      if ((mask & ELE_MASK) !== 0) statNames.push('ElementalDamage');
      for (const srcType of DAMAGE_TYPES) {
        if ((mask & DMG_BIT[srcType]) !== 0) {
          statNames.push(`${srcType}Damage`);
        }
      }
      const inc = skillDb.sum('INC', statNames, flags, kwFlags);
      const more = skillDb.more(statNames, flags, kwFlags);
      const mult = Math.max(0, 1 + inc / 100) * more;
      // Type-specific damage rolls follow the source through conversion, just
      // as increased/more damage does. Each source type is included once.
      const rollTypes = build.game === 'poe1' ? DAMAGE_TYPES.filter(type => (mask & DMG_BIT[type]) !== 0) : [];
      const packetMinMore = build.game === 'poe1' ? globalMinMore * skillDb.more(
        rollTypes.flatMap(type => [`${type}MinDamage`, `Min${type}Damage`]), flags, kwFlags) : typeMinMore;
      const packetMaxMore = build.game === 'poe1' ? globalMaxMore * skillDb.more(
        rollTypes.flatMap(type => [`${type}MaxDamage`, `Max${type}Damage`]), flags, kwFlags) : typeMaxMore;
      rawMin += pMin * mult * packetMinMore;
      rawMax += pMax * mult * packetMaxMore;
    }
    const typeLuckyChance = isUnexcitingDmg
      ? 0
      : hasLuckyHits
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              skillDb.sum('BASE', ['LuckyHitsChance', `${dt}LuckyHitsChance`], flags, kwFlags) / 100,
            ),
          );
    const rawAvg =
      typeLuckyChance > 0 && !hasUnluckyHits
        ? typeLuckyChance * ((rawMin + 2 * rawMax) / 3) + (1 - typeLuckyChance) * ((rawMin + rawMax) / 2)
        : hasUnluckyHits && typeLuckyChance === 0
          ? rawMin + (rawMax - rawMin) / 3
          : (rawMin + rawMax) / 2;
    preMitigationHitByType[dt] = rawAvg * effectiveCritMultiplier * doubleDamageMult;

    // Enemy mitigation (Resistances + Curses + Penetration; separate Non-Crit & Crit Enemy Armour PDR + Negative PDR)
    let enemyFactor = 1;
    let typeDmgTakenInc = enemyGlobalDmgTakenInc;
    let typeDmgTakenMore = enemyGlobalDmgTakenMore;
    if (dt === 'Physical') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', 'PhysicalDamageTaken', flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more('PhysicalDamageTaken', flags, kwFlags);
      if (poe2ArmourBroken) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
      }
      const eArm = poe2ArmourBroken
        ? 0
        : Math.max(
            0,
            (build.config.enemyArmour + groupEnemyDb.sum('BASE', 'Armour')) *
              Math.max(0, 1 + groupEnemyDb.sum('INC', 'Armour') / 100) *
              groupEnemyDb.more('Armour'),
          );
      const isEnemyCrushed =
        (skillDb.flag('CrushesEnemiesOnHit', flags, kwFlags) ||
          (build.game === 'poe1' && skillDb.flag('CrushOnFullLifeHit', flags, kwFlags)) ||
          Boolean(build.config.rawInputs?.conditionEnemyCrushed) ||
          Boolean(groupEnemyDb.getEvalContext().conditions.Crushed));
      // Upstream PoB 2 CalcSetup.lua:106: Crushed enemies have -15% Physical Damage Reduction
      const crushedPdr = isEnemyCrushed ? -15 : 0;
      const baseEnemyPdr =
        (groupEnemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags) +
          skillDb.sum('BASE', 'EnemyPhysicalDamageReduction', flags, kwFlags) +
          crushedPdr) /
        100;
      const pdrFloor = build.game === 'poe2' ? -1.0 : 0;
      const pdrCap = 0.75;
      if ((eArm > 0 || baseEnemyPdr !== 0) && rawAvg > 0) {
        // Fist of War modifies the physical hit before armour is evaluated.
        // Its damage multiplier is applied after this pass, so scale only the
        // hit used by the armour formula here, using the same exert attack rate.
        const armourHit = rawAvg * doubleDamageMult * poe1FistOfWarHitEffect;
        const armPdrNonCrit = eArm > 0 ? eArm / (eArm + ruleset.armourFormulaFactor * armourHit) : 0;
        let ignorePdrChance = build.game === 'poe1'
          ? Math.min(100, Math.max(0, skillDb.sum('BASE',
              ['ChanceToIgnoreEnemyPhysicalDamageReduction', 'EnemyPhysicalDamageReductionIgnoreChance'], flags, kwFlags) +
              groupEnemyDb.sum('BASE', 'PhysicalDamageReductionIgnoreChance', flags, kwFlags)))
          : 0;
        if (build.game === 'poe1' && ignorePdrChance > 0 && ignorePdrChance < 100) {
          const mode = build.config.rawInputs?.ChanceToIgnoreEnemyPhysicalDamageReductionMode;
          if (mode === 'MAX') ignorePdrChance = 100;
          else if (mode === 'MIN') ignorePdrChance = 0;
        }
        const fullyIgnorePdr = build.game === 'poe1' && skillDb.flag('IgnoreEnemyPhysicalDamageReduction', flags, kwFlags);
        const partialIgnore = build.game === 'poe1'
          ? skillDb.sum('BASE', 'PartialIgnoreEnemyPhysicalDamageReduction', flags, kwFlags) : 0;
        const effectivePdr = (armourPdr: number) => {
          if (fullyIgnorePdr || ignorePdrChance >= 100) return 0;
          const pdr = Math.max(pdrFloor, Math.min(pdrCap, armourPdr + baseEnemyPdr));
          return pdr > 0 ? pdr * Math.max(0, 1 - (partialIgnore + ignorePdrChance) / 100) : pdr;
        };
        const pdrNonCrit = effectivePdr(armPdrNonCrit);
        const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
        const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
        if (eArm > 0 && critFrac > 0 && critFactor > 1) {
          const armPdrCrit = eArm / (eArm + ruleset.armourFormulaFactor * armourHit * critFactor);
          const pdrCrit = effectivePdr(armPdrCrit);
          const weightedPhys = (1 - critFrac) * (1 - pdrNonCrit) + critFrac * critFactor * (1 - pdrCrit);
          enemyFactor = weightedPhys / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - pdrNonCrit;
        }
      }
    } else if (dt === 'Fire' || dt === 'Cold' || dt === 'Lightning') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', ['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more(['ElementalDamageTaken', `${dt}DamageTaken`], flags, kwFlags);
      if (
        poe2ArmourBroken &&
        (poe2ArmourBreakAllHits || skillDb.flag(`ArmourBreak${dt}DamageTaken`, flags, kwFlags))
      ) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
      }
      const hasRakiata =
        linkedSupportNames.has("rakiata's flow") ||
        linkedSupportNames.has('rakiatas flow') ||
        skillDb.flag('InvertEnemyEleRes', flags, kwFlags);
      const invertEleResChance = hasRakiata
        ? 1
        : Math.min(
            1,
            Math.max(
              0,
              (skillDb.sum(
                'BASE',
                ['InvertEleResChance', 'HitsInvertEleResChance', 'InvertEnemyEleResChance'],
                flags,
                kwFlags,
              ) +
                skillDb.sum('BASE', [`Invert${dt}ResChance`, `HitsInvert${dt}ResChance`], flags, kwFlags)) /
                100,
            ),
          );
      const allEnemyEle = {
        Fire: build.config.enemyFireResist + curseFireRes,
        Cold: build.config.enemyColdResist + curseColdRes,
        Lightning:
          postUniqueRes?.enemyLightningResistOverride !== null &&
          postUniqueRes?.enemyLightningResistOverride !== undefined
            ? postUniqueRes.enemyLightningResistOverride
            : build.config.enemyLightningResist + curseLightRes,
      };
      const baseEnemyRes = allEnemyEle[dt];
      const pen =
        skillDb.sum('BASE', `${dt}Penetration`, flags, kwFlags) +
        skillDb.sum('BASE', 'ElementalPenetration', flags, kwFlags);
      const poe2MinPen =
        build.game === 'poe2'
          ? (skillDb.override('ElementalPenetrationMinimum', flags, kwFlags) ?? 0)
          : undefined;
      const hitsIgnoreEleRes =
        skillDb.flag(`Ignore${dt}Resistance`, flags, kwFlags) ||
        skillDb.flag('IgnoreElementalResistances', flags, kwFlags) ||
        skillDb.flag('IgnoreElementalResistance', flags, kwFlags) ||
        groupEnemyDb.flag(`SelfIgnore${dt}Resistance`, flags, kwFlags);
      const critIgnoresEleRes =
        skillDb.flag('CritIgnoresEleRes', flags, kwFlags) ||
        skillDb.flag(`CritIgnores${dt}Res`, flags, kwFlags);
      const critIgnoresNonNegEleRes = skillDb.flag('CritIgnoresNonNegativeEleRes', flags, kwFlags);
      const hitsIgnoreNonNegEleRes =
        skillDb.flag('HitsIgnoreNonNegativeEleResFrozen', flags, kwFlags) &&
        Boolean(build.config.rawInputs?.conditionEnemyFrozen || build.config.rawInputs?.conditionFrozen ||
          skillDb.getEvalContext().conditions.EnemyFrozen || groupEnemyDb.getEvalContext().conditions.Frozen);
      const effBaseEnemyRes = hitsIgnoreNonNegEleRes ? Math.min(0, baseEnemyRes) : baseEnemyRes;
      const nonCritElePen = skillDb.sum('BASE', 'NonCritElePen', flags, kwFlags);
      const critElePen = build.game === 'poe1' ? skillDb.sum('BASE', [`Crit${dt}Penetration`, 'CritElementalPenetration'], flags, kwFlags) : 0;
      if (hitsIgnoreEleRes) {
        enemyFactor = 1;
      } else if (hasRakiata || invertEleResChance > 0 || uniqueGearResult?.enemyResistLowestElement) {
        const resEval = computeEffectiveEnemyResistance(effBaseEnemyRes, {
          element: dt,
          allElementalResists: allEnemyEle,
          penetrationPct: pen,
          ...(poe2MinPen !== undefined ? { minPenRes: poe2MinPen } : {}),
          invertEnemyEleRes: hasRakiata,
          invertChance: invertEleResChance,
          useLowestEleRes: Boolean(uniqueGearResult?.enemyResistLowestElement),
          // Upstream PoB 2 CalcOffence.lua:3431 (`useThisResist`): Ignore<Type>Resistance on Crit (e.g. Choir of the Storm)
          // still sets enemy resistance to 0% even when Rakiata's Flow is linked.
          ignoreOnCrit: critIgnoresEleRes || (critIgnoresNonNegEleRes && effBaseEnemyRes > 0),
          critChancePct: neverCrit || noCritExtra ? 0 : critChance,
        });
        enemyFactor = resEval.damageMult;
      } else {
        const minPenFloor = poe2MinPen ?? 0;
        const nonCritRes =
          build.game === 'poe2'
            ? (effBaseEnemyRes > minPenFloor ? Math.max(minPenFloor, Math.min(75, effBaseEnemyRes) - pen - nonCritElePen) : effBaseEnemyRes)
            : Math.min(75, effBaseEnemyRes) - pen - nonCritElePen;
        const critRes = critIgnoresEleRes
          ? 0
          : critIgnoresNonNegEleRes
            ? Math.min(0, effBaseEnemyRes)
            : build.game === 'poe2'
              ? (effBaseEnemyRes > minPenFloor ? Math.max(minPenFloor, Math.min(75, effBaseEnemyRes) - pen) : effBaseEnemyRes)
              : Math.min(75, effBaseEnemyRes) - pen - critElePen;
        if (critIgnoresEleRes || critIgnoresNonNegEleRes || nonCritElePen !== 0 || critElePen !== 0) {
          const critFactor = neverCrit || noCritExtra ? 1 : Math.max(1, critMultiplier / 100);
          const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
          const nonCritMult = Math.max(0.05, 1 - nonCritRes / 100);
          const critMult = Math.max(0.05, 1 - critRes / 100);
          enemyFactor = ((1 - critFrac) * nonCritMult + critFrac * critFactor * critMult) / effectiveCritMultiplier;
        } else {
          enemyFactor = 1 - nonCritRes / 100;
        }
      }
      const ignoreEleResChance = Math.min(
        1,
        Math.max(0, skillDb.sum('BASE', `ChanceToIgnore${dt}Resistance`, flags, kwFlags) / 100),
      );
      if (ignoreEleResChance > 0) {
        enemyFactor = (1 - ignoreEleResChance) * enemyFactor + ignoreEleResChance;
      }
    } else if (dt === 'Chaos') {
      typeDmgTakenInc += groupEnemyDb.sum('INC', 'ChaosDamageTaken', flags, kwFlags);
      typeDmgTakenMore *= groupEnemyDb.more('ChaosDamageTaken', flags, kwFlags);
      if (poe2ArmourBreakAllHits) {
        typeDmgTakenInc += poe2ArmourBrokenEffect;
      }
      const chaosPen = skillDb.sum('BASE', 'ChaosPenetration', flags, kwFlags);
      const baseChaosEnemyRes =
        preUniqueRes?.enemyChaosResistOverride !== null &&
        preUniqueRes?.enemyChaosResistOverride !== undefined
          ? preUniqueRes.enemyChaosResistOverride
          : Math.min(75, build.config.enemyChaosResist + curseChaosRes);
      const hitsIgnoreChaosRes =
        skillDb.flag('IgnoreChaosResistance', flags, kwFlags) ||
        groupEnemyDb.flag('SelfIgnoreChaosResistance', flags, kwFlags);
      const usesLowestRes =
        build.game === 'poe1' &&
        (skillDb.flag('ChaosDamageUsesLowestResistance', flags, kwFlags) ||
          activeNameLower.startsWith('hexblast'));
      if (hitsIgnoreChaosRes) {
        enemyFactor = 1;
      } else if (usesLowestRes) {
        const candRes: Array<{ el: 'Fire' | 'Cold' | 'Lightning' | 'Chaos'; res: number; pen: number }> = [
          {
            el: 'Fire',
            res: Math.min(75, build.config.enemyFireResist + curseFireRes),
            pen: skillDb.sum('BASE', ['FirePenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          {
            el: 'Cold',
            res: Math.min(75, build.config.enemyColdResist + curseColdRes),
            pen: skillDb.sum('BASE', ['ColdPenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          {
            el: 'Lightning',
            res:
              postUniqueRes?.enemyLightningResistOverride !== null &&
              postUniqueRes?.enemyLightningResistOverride !== undefined
                ? postUniqueRes.enemyLightningResistOverride
                : Math.min(75, build.config.enemyLightningResist + curseLightRes),
            pen: skillDb.sum('BASE', ['LightningPenetration', 'ElementalPenetration'], flags, kwFlags),
          },
          { el: 'Chaos', res: baseChaosEnemyRes, pen: chaosPen },
        ];
        candRes.sort((a, b) => a.res - b.res);
        const lowest = candRes[0]!;
        const effRes = lowest.res - lowest.pen;
        enemyFactor = 1 - effRes / 100;
      } else {
        const effRes = baseChaosEnemyRes - chaosPen;
        enemyFactor = 1 - effRes / 100;
      }
      const ignoreChaosResChance = Math.min(
        1,
        Math.max(0, skillDb.sum('BASE', 'ChanceToIgnoreChaosResistance', flags, kwFlags) / 100),
      );
      if (ignoreChaosResChance > 0) {
        enemyFactor = (1 - ignoreChaosResChance) * enemyFactor + ignoreChaosResChance;
      }
    }

    const finalMult =
      Math.max(0.05, enemyFactor) * Math.max(0, 1 + typeDmgTakenInc / 100) * typeDmgTakenMore;
    const min = rawMin * finalMult;
    const max = rawMax * finalMult;
    let average: number;
    if (typeLuckyChance > 0 && !hasUnluckyHits) {
      average = typeLuckyChance * ((min + 2 * max) / 3) + (1 - typeLuckyChance) * ((min + max) / 2);
    } else if (hasUnluckyHits && typeLuckyChance === 0) {
      average = min + (max - min) / 3;
    } else if (dt === 'Lightning' && hasLightningNoCritLucky) {
      const critFrac = neverCrit || noCritExtra ? 0 : critChance / 100;
      const noCritShare = effectiveCritMultiplier > 0 ? (1 - critFrac) / effectiveCritMultiplier : 1;
      const luckyAvg = (min + 2 * max) / 3;
      const normalAvg = (min + max) / 2;
      average = noCritShare * luckyAvg + (1 - noCritShare) * normalAvg;
    } else {
      average = (min + max) / 2;
    }
    damageByType[dt] = { min: Math.round(min), max: Math.round(max), average: Math.round(average * 100) / 100 };
    totalAvgHit += average;
  }

  // Step F: Attack / Cast Speed (with Dual-Wield harmonic APS, Trap/Mine throw times, Cooldowns & CoC)
  const isTrapSkill =
    effectiveSkillTypeSet.has('trap') ||
    effectiveSkillTypeSet.has('trapped') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'trap');
  const isMineSkill =
    effectiveSkillTypeSet.has('mine') ||
    effectiveSkillTypeSet.has('remotemined') ||
    activeDef.tags.some((t) => t.toLowerCase() === 'mine');
  // PoE 2 Unarmed / Concoction base attack rate is 1.65 (Data/Misc.lua; Concoctions apply -15% -> 1.4025)
  const weaponBaseAps =
    isNonWeaponAttack ? 1 / Math.max(0.001, activeDef.castTime ?? 1)
      : build.game === 'poe2' && isUnarmedConcoction
      ? 1.65
      : forceMainHand && mainWeaponStats
        ? mainWeaponStats.attacksPerSecond
      : build.game === 'poe1' && isDualWield && offWeaponStats && skillDb.flag('UseOffhandAttackSpeed', flags, kwFlags)
        ? offWeaponStats.attacksPerSecond
      : isDualWield && mainWeaponStats && offWeaponStats
        ? 2 / (1 / Math.max(0.1, mainWeaponStats.attacksPerSecond) + 1 / Math.max(0.1, offWeaponStats.attacksPerSecond))
        : (weaponStats?.attacksPerSecond ?? (build.game === 'poe2' ? 1.65 : 1.2));
  const rawFixedAttackTime = activeSkillData?.attackTime ?? activeDef.skillData?.attackTime;
  const skillFixedAttackTimeMs =
    offHandAttackTimeMs ??
    ((build.game !== 'poe2' || isShieldOffHandAttack) && typeof rawFixedAttackTime === 'number' && rawFixedAttackTime > 0
      ? rawFixedAttackTime
      : undefined);
  const sdataAtkSpeedMult =
    activeDef.attackSpeedMultiplier === undefined && typeof activeSkillData?.attackSpeedMultiplier === 'number'
      ? Math.max(0.05, 1 + activeSkillData.attackSpeedMultiplier / 100)
      : undefined;
  const resolvedAtkSpeedMult =
    (usePartOverride ? resolvedPartStats?.attackSpeedMultiplier : undefined) ??
    activeDef.attackSpeedMultiplier ??
    sdataAtkSpeedMult ??
    1;
  // PoE 2 Barrage Repeats buff (`CalcOffence.lua:1114-1127`)
  if (
    build.game === 'poe2' &&
    effectiveSkillTypeSet.has('barrageable') &&
    !skillDb.flag('OneShotProj', flags, kwFlags) &&
    !skillDb.flag('NoAdditionalProjectiles', flags, kwFlags)
  ) {
    let barrageGemQual: number | undefined;
    for (const grp of build.skills) {
      if (!grp.enabled) continue;
      for (const gm of grp.gems) {
        if (!gm.enabled) continue;
        const gd = getGemById('poe2', gm.gemId);
        if (gd && gd.id === 'poe2_barrage') {
          barrageGemQual = gm.quality ?? 0;
          break;
        }
      }
      if (barrageGemQual !== undefined) break;
    }
    if (barrageGemQual !== undefined) {
      const removableFrenzy = skillDb.flag('CannotConsumeCharges', flags, kwFlags)
        ? 0
        : (skillDb.getEvalContext().multipliers.RemovableFrenzyCharge ?? 0);
      const barrageRepeats = 2 + Math.max(0, removableFrenzy);
      const repeatDmgMod = 0.5 + Math.trunc(Math.max(0, barrageGemQual) * 0.25) / 100;
      const dpsMulti = (1 + barrageRepeats) * repeatDmgMod;
      if (dpsMulti > 0) {
        skillDb.addMod({
          name: 'DPS',
          type: 'MORE',
          value: dpsMulti,
          flags: 0,
          keywordFlags: 0,
          source: 'Barrage Repeats',
        });
      }
    }
  }

  // PoE 2 Hazards `Chance To Rearm` (`CalcOffence.lua:1647-1650`) & `GrenadeActivateTwice` (`CalcOffence.lua:1281-1284`)
  if (build.game === 'poe2' && skillDb.flag('CanCreateHazards', flags, kwFlags)) {
    const rearmChance = Math.min(100, Math.max(0, skillDb.sum('BASE', 'HazardRearmChance', flags, kwFlags)));
    if (rearmChance > 0) {
      skillDb.addMod({
        name: 'DPS',
        type: 'MORE',
        value: rearmChance,
        flags: 0,
        keywordFlags: 0,
        source: 'Chance To Rearm',
      });
    }
  }
  if (
    build.game === 'poe2' &&
    (effectiveSkillTypeSet.has('grenade') || activeDef.tags.some((t) => t.toLowerCase() === 'grenade'))
  ) {
    const grenadeTwice = Math.min(100, Math.max(0, skillDb.sum('BASE', 'GrenadeActivateTwice', flags, kwFlags)));
    if (grenadeTwice > 0) {
      skillDb.addMod({
        name: 'DPS',
        type: 'MORE',
        value: grenadeTwice,
        flags: 0,
        keywordFlags: 0,
        source: 'Repeating Explosives',
      });
    }
  }
  // PoE 2 Dance with Death (`25% more Skill Speed while Off Hand is empty and using a 1H Martial Weapon`)
  if (
    build.game === 'poe2' &&
    !activeWeapons.off &&
    !build.equipped[offSlotLabel] &&
    mainWeaponStats &&
    !mainWeaponStats.twoHanded &&
    mainWeaponStats.weaponType !== 'Wand' &&
    (mainWeaponStats.weaponType as string) !== 'Sceptre' &&
    !/sceptre/i.test(activeWeapons.main?.baseName ?? '')
  ) {
    const dwdMore = skillDb.sum('BASE', 'DanceWithDeathSkillSpeedMore', flags, kwFlags);
    if (dwdMore > 0) {
      skillDb.addMod({
        name: 'Speed',
        type: 'MORE',
        value: dwdMore,
        flags: 0,
        keywordFlags: 0,
        source: 'Dance with Death',
      });
    }
  }

  // PoE 1 sustained Unleash: seals recover independently of cast speed, including
  // Spell Echo's speed bonus. The original cast has a 10% additional time penalty.
  if (build.game === 'poe1' && !isAttack && effectiveSkillTypeSet.has('canrapidfire') &&
    skillDb.flag('HasSeals', flags, kwFlags) && !skillDb.flag('NoRepeatBonuses', flags, kwFlags) &&
    !activeSkillData?.hitTimeOverride && !skillDb.flag('UseMaxUnleash', flags, kwFlags)) {
    const sealFrequency = skillDb.sum('BASE', 'SealGainFrequency', flags, kwFlags);
    const sealGainMod = Math.max(0, 1 + skillDb.sum('INC', ['SealGainFrequency', 'UnleashSealGainFrequency'], flags, kwFlags) / 100) *
      skillDb.more('SealGainFrequency', flags, kwFlags);
    const sealRepeatMod = Math.max(0, 1 + skillDb.sum('INC', 'SealRepeatPenalty', flags, kwFlags) / 100) *
      skillDb.more('SealRepeatPenalty', flags, kwFlags);
    const castSpeedMod = Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const actionSpeed = Math.max(skillDb.max('MinimumActionSpeed', flags, kwFlags) ?? 0,
      100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags)) / 100;
    if (sealFrequency > 0 && actionSpeed > 0) {
      const extraHits = sealGainMod / sealFrequency * (activeDef.castTime ?? 0.75) /
        (1.1 * castSpeedMod * actionSpeed) * sealRepeatMod;
      skillDb.addMod({ name: 'DPS', type: 'MORE', value: extraHits * 100,
        flags: 0, keywordFlags: 0, source: 'Unleash seal recovery' });
    }
  }

  // PoE 2 Unleash Seals (`HasSeals` + `DamageSeal`, `CalcOffence.lua:1291-1313`)
  if (
    build.game === 'poe2' &&
    !isAttack &&
    skillDb.flag('HasSeals', flags, kwFlags) &&
    skillDb.flag('DamageSeal', flags, kwFlags) &&
    !skillDb.flag('NoRepeatBonuses', flags, kwFlags) &&
    !(typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0)
  ) {
    const rawCastTime = activeDef.castTime ?? 0.75;
    const rawCastSpdMult =
      Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', flags, kwFlags) / 100) *
      skillDb.more('Speed', flags, kwFlags);
    const totalCastSpd = rawCastTime > 0 ? (1 / rawCastTime) * rawCastSpdMult : 0;
    const sealFreqBase = skillDb.sum('BASE', 'SealGainFrequency', flags, kwFlags);
    const sealFreqMod =
      Math.max(0.05, 1 + skillDb.sum('INC', 'SealGainFrequency', flags, kwFlags) / 100) *
      skillDb.more('SealGainFrequency', flags, kwFlags);
    const sealCooldown = (rawCastTime * sealFreqBase) / sealFreqMod / 100;
    const sealRepeatMult =
      Math.max(0, 1 + skillDb.sum('INC', 'SealRepeatPenalty', flags, kwFlags) / 100) *
      skillDb.more('SealRepeatPenalty', flags, kwFlags);
    if (sealCooldown > 0 && totalCastSpd > 0) {
      const unleashDpsMore =
        Math.round(((1 / sealCooldown / (totalCastSpd * 1.1)) * sealRepeatMult) * 10000) / 100;
      if (unleashDpsMore > 0) {
        skillDb.addMod({
          name: 'DPS',
          type: 'MORE',
          value: unleashDpsMore,
          flags: 0,
          keywordFlags: 0,
          source: 'Unleash',
        });
      }
    }
  }

  const flatBaseSpeedTime = skillDb.sum('BASE', 'Speed', flags, kwFlags);
  let baseTimeSec: number;
  if (isMineSkill) {
    baseTimeSec = 0.3;
  } else if (isTrapSkill) {
    baseTimeSec = 0.6;
  } else if (isAttack) {
    if (build.game === 'poe2' && Boolean(activeSkillData?.castTimeOverridesAttackTime)) {
      let localWepSpdInc = 0;
      if (activeWeapons.main) {
        const expMain = expandPoe2LocalRunes
          ? expandPoe2LocalRunes(mainSlotLabel, activeWeapons.main)
          : activeWeapons.main;
        for (const rl of [...expMain.implicits, ...expMain.explicits]) {
          const cl = rl.replace(/^\{[^}]*\}/g, '').trim();
          const mSpd = cl.match(/^(\d+)% (increased|reduced) Attack Speed$/i);
          if (mSpd) {
            localWepSpdInc += (mSpd[2]!.toLowerCase() === 'reduced' ? -1 : 1) * Number(mSpd[1]);
          }
        }
      }
      baseTimeSec = (activeDef.castTime ?? 1) / Math.max(0.1, 1 + localWepSpdInc / 100);
    } else if (skillFixedAttackTimeMs !== undefined) {
      baseTimeSec = skillFixedAttackTimeMs / 1000 / Math.max(0.05, resolvedAtkSpeedMult) + flatBaseSpeedTime;
    } else {
      baseTimeSec = 1 / Math.max(0.05, weaponBaseAps * resolvedAtkSpeedMult) + flatBaseSpeedTime;
    }
  } else {
    baseTimeSec = (activeDef.castTime ?? 0.75) + flatBaseSpeedTime;
  }
  const hasMultistrikeSup =
    compatibleSupportNames.has('multistrike') ||
    compatibleSupportNames.has('awakened multistrike') ||
    compatibleSupportNames.has('greater multistrike');
  const baseSpeedQueryFlags =
    isAttack && hasMultistrikeSup && (activeDef.modFlags & ModFlag.Melee) !== 0
      ? flags | ModFlag.Melee
      : flags;
  const speedQueryFlags =
    isAttack && skillDb.flag('CastSpeedAppliesToAttackSpeed', flags, kwFlags)
      ? baseSpeedQueryFlags | ModFlag.Cast | ModFlag.Spell
      : baseSpeedQueryFlags;
  if (build.game === 'poe1' && isAttack && postUniqueRes?.perseveranceGrantedOnslaught) {
    const suppliedOnslaught = skillDb.calcStat('Speed', speedQueryFlags, kwFlags).sources
      .filter((source) => source.type === 'INC' && /perseverance.*onslaught/i.test(source.source))
      .reduce((sum, source) => sum + Number(source.value), 0);
    if (suppliedOnslaught > 0) {
      const scaledOnslaught = Math.floor(20 * Math.max(0,
        1 + skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf'], flags, kwFlags) / 100));
      skillDb.addMod({ name: 'Speed', type: 'INC', value: scaledOnslaught - suppliedOnslaught,
        flags: ModFlag.Attack, keywordFlags: 0, source: 'Onslaught effect' });
    }
  }
  if (build.game === 'poe1' && skillDb.flag('OnslaughtFromRecentSkill', speedQueryFlags, kwFlags) &&
      !skillDb.calcStat('Speed', speedQueryFlags, kwFlags).sources.some(source => /onslaught/i.test(source.source))) {
    const value = Math.floor(20 * Math.max(0,
      1 + skillDb.sum('INC', ['OnslaughtEffect', 'BuffEffectOnSelf']) / 100));
    // Separate attack and cast modifiers let Wilma inherit both increases.
    for (const flag of [ModFlag.Attack, ModFlag.Cast]) {
      skillDb.addMod({ name: 'Speed', type: 'INC', value, flags: flag,
        keywordFlags: 0, source: 'Onslaught' });
    }
  }
  const speedInc =
    (build.game === 'poe1' && isMineSkill
      ? skillDb.sum('INC', 'MineLayingSpeed', speedQueryFlags, kwFlags)
      : build.game === 'poe1' && isTrapSkill
        ? skillDb.sum('INC', 'TrapThrowingSpeed', speedQueryFlags, kwFlags)
        : skillDb.sum('INC', 'Speed', speedQueryFlags, kwFlags) +
          (isMineSkill ? skillDb.sum('INC', 'MineLayingSpeed', speedQueryFlags, kwFlags) : 0) +
          (isTrapSkill ? skillDb.sum('INC', 'TrapThrowingSpeed', speedQueryFlags, kwFlags) : 0)) +
    specialSkillDmg.hitRateIncPct;
  const isPoe2Flicker = build.game === 'poe2' && activeNameLower === 'flicker strike';
  // Wilma redirects increases/reductions, not more/less cast-speed multipliers.
  const speedMoreQueryFlags = build.game === 'poe1' ? baseSpeedQueryFlags : speedQueryFlags;
  const skillTimeDiv = isAttack
    ? Math.max(0.1, skillDb.more('SkillAttackTime', speedQueryFlags, kwFlags))
    : 1;
  const speedMore =
    (build.game === 'poe1' && isMineSkill
      ? skillDb.more('MineLayingSpeed', speedQueryFlags, kwFlags)
      : build.game === 'poe1' && isTrapSkill
        ? skillDb.more('TrapThrowingSpeed', speedQueryFlags, kwFlags)
        : (skillDb.more('Speed', speedMoreQueryFlags, kwFlags) / skillTimeDiv) *
          (isMineSkill ? skillDb.more('MineLayingSpeed', speedQueryFlags, kwFlags) : 1) *
          (isTrapSkill ? skillDb.more('TrapThrowingSpeed', speedQueryFlags, kwFlags) : 1)) *
    (isPoe2Flicker ? 1 : specialSkillDmg.hitRateMoreMult);
  const combinedSpeedMult =
    build.game === 'poe2'
      ? Math.round(Math.max(0.05, 1 + speedInc / 100) * speedMore * 100) / 100
      : Math.max(0.05, 1 + speedInc / 100) * speedMore;
  const extraTotalAttackTime = isAttack ? Math.max(0, skillDb.sum('BASE', 'TotalAttackTime', flags, kwFlags)) : 0;
  const extraTotalCastTime = !isAttack ? Math.max(0, skillDb.sum('BASE', 'TotalCastTime', flags, kwFlags)) : 0;
  const totalUseTimeSec =
    baseTimeSec > 0 && combinedSpeedMult > 0
      ? baseTimeSec / combinedSpeedMult + extraTotalAttackTime + extraTotalCastTime
      : 0;
  // Action Speed (Boots Eldritch implicit + Tailwind + Trickster One Step Ahead 108% floor; PoB1 CalcOffence.lua)
  // Also evaluate conditional Tailwind (e.g. Hunter boots "You have Tailwind if you have dealt a Critical Strike Recently")
  // if it became active once skillDb's combat CritRecently condition is populated.
  if (
    build.game === 'poe1' &&
    skillDb.flag('Condition:Tailwind', flags, kwFlags) &&
    !skillDb.calcStat('ActionSpeed', flags, kwFlags).sources.some((s) => s.source === 'Tailwind')
  ) {
    const twEff = skillDb.sum('INC', 'TailwindEffect', flags, kwFlags);
    const twVal = Math.floor(8 * Math.max(0, 1 + twEff / 100) + 1e-9);
    if (twVal > 0) {
      skillDb.addMod({ name: 'ActionSpeed', type: 'INC', value: twVal, flags: 0, keywordFlags: 0, source: 'Tailwind' });
    }
  }
  const minActionSpeedPct =
    build.game === 'poe1'
      ? (skillDb.max('MinimumActionSpeed', flags, kwFlags) ??
        (skillDb.flag('OneStepAhead', flags, kwFlags) ? 105 : 0))
      : 0;
  const actionSpeedMult = build.game === 'poe1' && (proxyKwFlags & KeywordFlag.Totem) !== 0
    ? Math.max(0.01, 1 + skillDb.sum('INC', 'TotemActionSpeed') / 100)
    : Math.max(minActionSpeedPct, Math.max(1, 100 + skillDb.sum('INC', 'ActionSpeed', flags, kwFlags))) / 100;
  let speedExact = totalUseTimeSec > 0 ? (1 / totalUseTimeSec) * actionSpeedMult : 0;
  if (build.game === 'poe2' && activeDef.castTime === 0 && effectiveSkillTypeSet.has('noattackorcasttime')) {
    speedExact = 0;
  }
  // PoE 1 MineThrowCount (Minefield +4 -> 5 / 1.4 = 3.571x effective mines/sec; PoB1 CalcOffence.lua:1365-1377)
  if (isMineSkill && speedExact > 0) {
    const mineThrowCount = Math.max(1, 1 + skillDb.sum('BASE', 'MineThrowCount', flags, kwFlags));
    if (mineThrowCount > 1) {
      speedExact = (speedExact * mineThrowCount) / (1 + (mineThrowCount - 1) * 0.1);
    }
  }
  let supportAddedCooldown = 0;
  if (build.game === 'poe2') {
    for (const gm of mainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe2', gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (/^poe2_supportmeta/i.test(gd.id)) continue;
      const supCd =
        gd.cooldown ??
        (typeof gd.skillData?.cooldown === 'number' && gd.skillData.cooldown > 0
          ? gd.skillData.cooldown
          : 0);
      if (supCd > 0) supportAddedCooldown += supCd;
    }
  }
  const baseSkillCooldown =
    activeDef.cooldown ??
    (typeof activeSkillData?.cooldown === 'number' && activeSkillData.cooldown > 0
      ? activeSkillData.cooldown
      : 0);
  const rawEffCooldown =
    baseSkillCooldown +
    supportAddedCooldown +
    Math.max(0, skillDb.sum('BASE', 'CooldownTime', flags, kwFlags));
  const effCooldown = rawEffCooldown > 0 ? rawEffCooldown : undefined;
  if (effCooldown && effCooldown > 0 && !specialSkillDmg.bypassCooldown) {
    const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
    const cdRepeats = Math.max(1, 1 + skillDb.sum('BASE', 'RepeatCount', flags, kwFlags));
    const rawCooldownTime = effCooldown / ((1 + cdr / 100) *
      (build.game === 'poe1' ? skillDb.more('CooldownRecovery', flags, kwFlags) : 1));
    const cooldownTime = build.game === 'poe1' && Number(activeSkillData?.storedUses ?? 1) <= 1
      ? Math.ceil(rawCooldownTime / 0.033 - 1e-9) * 0.033 : rawCooldownTime;
    const cdRate = cdRepeats / cooldownTime;
    speedExact = Math.min(speedExact, cdRate);
  }
  let triggerRate: number | undefined;

  if (linkedSnipe && linkedSnipeStages > 0) {
    const index = activeCandidates.indexOf(linkedSnipe);
    const source = computeGroupOffence(build, baseBuses, _defence,
      { ...mainGroup, mainActiveSkillIndex: index + 1 }, uniqueGearResult,
      activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes,
      expandPoe2LocalRunes).offence;
    speedExact = source.speed / Math.max(0.5, linkedSnipeStages - 0.5);
    triggerRate = Math.round(speedExact * 100) / 100;
  } else if (build.game === 'poe1' && !isAttack && compatibleSupportNames.has('cast when stunned')) {
    const cdr = skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags);
    speedExact = computeTriggeredSkillRate({ cooldown: 0.1, icdrPct: cdr,
      attackCritRate: Infinity }).triggerCap;
    triggerRate = Math.round(speedExact * 100) / 100;
  } else if (!isAttack && skillDb.flag('CastOnCrit') && triggerAttackDef) {
    const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
    const atkFlags = triggerAttackDef.modFlags | ModFlag.Attack | ModFlag.Hit | weaponTypeToModFlags(weaponStats?.weaponType, weaponStats?.twoHanded);
    const atkKw = triggerAttackDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit;
    const trigSkillData = triggerAttackDef.skillData;
    const trigNameLower = triggerAttackDef.name.en.trim().toLowerCase();
    const rawTrigAtkSpdMult =
      triggerAttackDef.attackSpeedMultiplier ??
      (typeof trigSkillData?.attackSpeedMultiplier === 'number'
        ? Math.max(0.05, 1 + trigSkillData.attackSpeedMultiplier / 100)
        : 1);
    const trigAtkSpdMult =
      rawTrigAtkSpdMult === 1 && (trigNameLower === 'cyclone' || trigNameLower === 'vaal cyclone')
        ? 3
        : rawTrigAtkSpdMult;
    const trigStageSpeedMore =
      trigNameLower === 'cyclone of tumult'
        ? 1 + 0.25 * (skillDb.getEvalContext().multipliers.CycloneofTumultStage ?? 5)
        : 1;
    const atkBaseAps = weaponBaseAps * trigAtkSpdMult;
    // Include Attack-only supports (e.g. Faster Attacks socketed or granted by weapon "Supported by Level X Faster Attacks")
    // that were excluded from Spell skillDb when computing Cyclone / trigger attack APS.
    let extraTrigAtkSpeedInc = 0;
    const cocSlotItem = mainGroup.slot ? build.items[build.equipped[mainGroup.slot] ?? ''] : undefined;
    if (cocSlotItem) {
      for (const rawL of [...cocSlotItem.implicits, ...cocSlotItem.explicits]) {
        const cleanL = rawL.replace(/\{[^}]*\}/g, '').trim();
        const mFa = cleanL.match(/^Socketed Gems are Supported by Level (\d+) Faster Attacks$/i);
        if (mFa) {
          const faLv = Math.max(1, Math.min(30, Number(mFa[1])));
          extraTrigAtkSpeedInc += 25 + faLv - 1; // Faster Attacks: 25% at Lv1, +1% per level (44% at Lv20)
        }
      }
    }
    for (const gm of mainGroup.gems) {
      if (!gm.enabled) continue;
      const gd = getGemById('poe1', gm.gemId);
      if (!gd || gd.category !== 'support') continue;
      if (gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '') === 'faster attacks') {
        const faLv = Math.max(1, Math.min(30, gm.level));
        extraTrigAtkSpeedInc += 25 + faLv - 1 + Math.floor((gm.quality ?? 0) * 0.5);
      }
    }
    let atkAps =
      atkBaseAps *
      Math.max(0.05, 1 + (skillDb.sum('INC', 'Speed', atkFlags, atkKw) + extraTrigAtkSpeedInc) / 100) *
      skillDb.more('Speed', atkFlags, atkKw) *
      trigStageSpeedMore *
      actionSpeedMult;
    const trigGemInst = mainGroup.gems.find(
      (g) => g.enabled && getGemById(build.game, g.gemId)?.id === triggerAttackDef.id,
    );
    if (trigNameLower === 'lancing steel of spraying' && trigGemInst?.skillPart === 2) {
      const lancingProj = Math.max(1, 8 + skillDb.sum('BASE', 'ProjectileCount', atkFlags, atkKw));
      atkAps *= lancingProj;
    }

    let atkHitChance = 100;
    if (!skillDb.flag('HitsCantBeEvaded', atkFlags, atkKw) && !skillDb.flag('CannotBeEvaded', atkFlags, atkKw)) {
      const acc = Math.max(1, skillDb.calcStat('Accuracy', atkFlags, atkKw).total);
      const eEva = Math.max(1, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
      const rawHit = (acc / (acc + Math.pow(eEva / 5, 0.9))) * 125;
      atkHitChance = Math.min(100, Math.max(5, Math.round(rawHit)));
    }
    const atkNeverCrit = skillDb.flag('NeverCrit', atkFlags, atkKw);
    const atkFlatBaseCrit = skillDb.sum('BASE', 'BaseCritChance', atkFlags, atkKw);
    let atkPreCrit = atkNeverCrit
      ? 0
      : Math.min(
          100,
          (weaponBaseCrit + enemyCritBonus + atkFlatBaseCrit) *
            Math.max(0, 1 + skillDb.sum('INC', 'CritChance', atkFlags, atkKw) / 100) *
            skillDb.more('CritChance', atkFlags, atkKw),
        );
    if (build.game === 'poe1' && (compatibleSupportNames.has('controlled destruction') ||
      compatibleSupportNames.has('awakened controlled destruction') || hasDiamondShrine)) {
      // The trigger attack has its own support eligibility and skill context.
      // Spell-only supports must not change the attack's critical strike chance.
      const triggerIndex = activeCandidates.findIndex((candidate) => candidate.def === triggerAttackDef);
      const attack = computeGroupOffence(build, baseBuses, _defence,
        { ...mainGroup, mainActiveSkillIndex: triggerIndex + 1 }, uniqueGearResult,
        activePowerCharges, squireBridgedSupports, preUniqueRes, postUniqueRes,
        expandPoe2LocalRunes).offence;
      atkAps = attack.speed;
      atkHitChance = attack.hitChance;
      // The reported attack critical chance already contains its accuracy
      // validation; computeTriggeredSkillRate applies that validation below.
      atkPreCrit = attack.hitChance > 0 ? attack.critChance * 100 / attack.hitChance : 0;
    }
    const trigRes = computeTriggeredSkillRate({
      cooldown: 0.15,
      icdrPct: cdr,
      attackAps: atkAps,
      attackHitChancePct: atkHitChance,
      attackCritChancePct: atkPreCrit,
    });
    const effRate = (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) *
      (build.game === 'poe1' && skillDb.flag('HaveTriggerBots') ? 2 : 1);
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (compatibleSupportNames.has('cast while channelling') ||
      compatibleSupportNames.has('awakened cast while channelling'))
  ) {
    const cwcGem = mainGroup.gems.find((g) => {
      if (!g.enabled) return false;
      const gd = getGemById('poe1', g.gemId);
      if (!gd) return false;
      const n = gd.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      return n === 'cast while channelling' || n === 'awakened cast while channelling';
    });
    const isAwk = Boolean(cwcGem && /awakened/i.test(getGemById('poe1', cwcGem.gemId)?.name.en ?? ''));
    const cwcLv = Math.max(1, cwcGem?.level ?? (isAwk ? 5 : 20));
    const interval = isAwk
      ? Math.max(0.28, 0.35 - Math.max(0, cwcLv - 1) * 0.0125)
      : Math.max(0.30, 0.445 - Math.max(0, cwcLv - 1) * 0.005);
    const effRate = 1 / interval;
    speedExact = effRate;
    triggerRate = Math.round(effRate * 100) / 100;
  } else if (
    build.game === 'poe1' &&
    !isAttack &&
    (mainGroup.slot === 'Weapon 1' || mainGroup.slot === 'Weapon 2')
  ) {
    // PoE 1 Weapon-Triggered Spells: Mjolner (0.25s CD on hit, Lightning spells) & Cospri's Malice (0.25s CD on melee crit, Cold spells)
    const sockItemId = build.equipped[mainGroup.slot];
    const sockItem = sockItemId ? build.items[sockItemId] : undefined;
    const sockNameL = (sockItem?.name ?? '').trim().toLowerCase();
    const isMjolner =
      (sockNameL === 'mjolner' || sockNameL === 'mjölner') &&
      ((kwFlags & KeywordFlag.Lightning) !== 0 || activeDef.tags.some((t) => t.toLowerCase() === 'lightning'));
    const isCospris =
      sockNameL === "cospri's malice" &&
      ((kwFlags & KeywordFlag.Cold) !== 0 || activeDef.tags.some((t) => t.toLowerCase() === 'cold'));
    if (isMjolner || isCospris) {
      // Find best enabled melee attack trigger skill in another skill group (e.g. Cyclone)
      let trigAtkDef: GemDefinition | undefined;
      for (const grp of build.skills) {
        if (!grp.enabled || grp.slot === mainGroup.slot) continue;
        for (const gm of grp.gems) {
          if (!gm.enabled) continue;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active') continue;
          if ((gd.modFlags & ModFlag.Attack) !== 0 && (gd.modFlags & ModFlag.Melee) !== 0) {
            const gn = gd.name.en.trim().toLowerCase();
            if (gn.startsWith('cyclone') || !trigAtkDef) {
              trigAtkDef = gd;
            }
          }
        }
      }
      if (trigAtkDef) {
        const cdr = Math.max(0, skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags));
        const trigWep = mainGroup.slot === 'Weapon 2' ? (offWeaponStats ?? weaponStats) : weaponStats;
        const trigBaseAps = trigWep?.attacksPerSecond ?? 1.2;
        const atkFlags =
          trigAtkDef.modFlags |
          ModFlag.Attack |
          ModFlag.Hit |
          weaponTypeToModFlags(trigWep?.weaponType, trigWep?.twoHanded);
        const atkKw = trigAtkDef.keywordFlags | KeywordFlag.Attack | KeywordFlag.Hit;
        const tNameL = trigAtkDef.name.en.trim().toLowerCase();
        const rawMult =
          trigAtkDef.attackSpeedMultiplier ??
          (typeof trigAtkDef.skillData?.attackSpeedMultiplier === 'number'
            ? Math.max(0.05, 1 + trigAtkDef.skillData.attackSpeedMultiplier / 100)
            : 1);
        const tMult = rawMult === 1 && (tNameL === 'cyclone' || tNameL === 'vaal cyclone') ? 3 : rawMult;
        const atkAps =
          trigBaseAps *
          tMult *
          Math.max(0.05, 1 + skillDb.sum('INC', 'Speed', atkFlags, atkKw) / 100) *
          skillDb.more('Speed', atkFlags, atkKw) *
          actionSpeedMult;
        let atkHitChance = 100;
        if (!skillDb.flag('HitsCantBeEvaded', atkFlags, atkKw) && !skillDb.flag('CannotBeEvaded', atkFlags, atkKw)) {
          const acc = Math.max(1, skillDb.calcStat('Accuracy', atkFlags, atkKw).total);
          const eEva = Math.max(1, build.config.enemyEvasion + groupEnemyDb.sum('BASE', 'Evasion'));
          atkHitChance = Math.min(100, Math.max(5, Math.round((acc / (acc + Math.pow(eEva / 5, 0.9))) * 125)));
        }
        let atkCritChance = 100;
        if (isCospris) {
          const atkNeverCrit = skillDb.flag('NeverCrit', atkFlags, atkKw);
          const atkFlatCrit = skillDb.sum('BASE', 'BaseCritChance', atkFlags, atkKw);
          atkCritChance = atkNeverCrit
            ? 0
            : Math.min(
                100,
                ((trigWep?.critChance ?? 5.5) + enemyCritBonus + atkFlatCrit) *
                  Math.max(0, 1 + skillDb.sum('INC', 'CritChance', atkFlags, atkKw) / 100) *
                  skillDb.more('CritChance', atkFlags, atkKw),
              );
        }
        // Count enabled matching spells socketed in the same trigger weapon (Mjolner/Cospri's rotates through them!)
        const sameSlotSpells = mainGroup.gems.filter((gm) => {
          if (!gm.enabled) return false;
          const gd = getGemById('poe1', gm.gemId);
          if (!gd || gd.category !== 'active' || (gd.modFlags & ModFlag.Spell) === 0) return false;
          return isMjolner
            ? (gd.keywordFlags & KeywordFlag.Lightning) !== 0 || gd.tags.some((t) => t.toLowerCase() === 'lightning')
            : (gd.keywordFlags & KeywordFlag.Cold) !== 0 || gd.tags.some((t) => t.toLowerCase() === 'cold');
        }).length;
        const trigRes = computeTriggeredSkillRate({
          cooldown: 0.25,
          icdrPct: cdr,
          attackAps: atkAps,
          attackHitChancePct: atkHitChance,
          attackCritChancePct: atkCritChance,
          simulateServerTicks: true,
        });
        const effRate = (trigRes.syncedTriggerRate ?? trigRes.effectiveTriggerRate) / Math.max(1, sameSlotSpells);
        speedExact = effRate;
        triggerRate = Math.round(effRate * 100) / 100;
      }
    }
  } else if (
    poe2MetaResolution?.isMetaGroup &&
    poe2MetaResolution.estimatedTriggerRate > 0
  ) {
    speedExact = poe2MetaResolution.estimatedTriggerRate;
    triggerRate = poe2MetaResolution.estimatedTriggerRate;
  }
  // PoE 2 Crossbows: adjust effective firing rate ONLY when skill explicitly defines `reloadTime > 0` (CalcOffence.lua:3020)
  const crossbowBoltCount =
    build.game === 'poe2'
      ? (typeof activeSkillData?.boltCount === 'number' && activeSkillData.boltCount > 0
          ? activeSkillData.boltCount
          : skillDb.sum('BASE', 'CrossbowBoltCount', flags, kwFlags))
      : 0;
  const crossbowBaseReloadTable: Record<string, number> = {
    'makeshift crossbow': 0.8,
    'tense crossbow': 0.85,
    'sturdy crossbow': 0.75,
    'varnished crossbow': 0.8,
    'dyad crossbow': 1.1,
    'alloy crossbow': 0.7,
    'bombard crossbow': 0.75,
    'construct crossbow': 0.8,
    'blackfire crossbow': 0.85,
    'piercing crossbow': 0.85,
    'cumbrous crossbow': 0.9,
    'dedalian crossbow': 0.85,
    'esoteric crossbow': 0.8,
    'taut crossbow': 0.85,
    'robust crossbow': 0.75,
    'painted crossbow': 0.8,
    'twin crossbow': 1.1,
    'cannonade crossbow': 0.75,
    'bleak crossbow': 0.8,
    'runeforged makeshift crossbow': 0.8,
    'runeforged tense crossbow': 0.85,
    'runemastered tense crossbow': 0.6,
    'runeforged sturdy crossbow': 0.85,
    'runeforged dyad crossbow': 1.1,
    'runemastered dyad crossbow': 0.75,
    'runeforged bombard crossbow': 0.75,
    'stout crossbow': 0.75,
    'engraved crossbow': 0.8,
    'flexed crossbow': 0.85,
    'gemini crossbow': 1.1,
    'siege crossbow': 0.75,
    'desolate crossbow': 0.8,
    'elegant crossbow': 0.85,
  };
  const rawWeaponCrossbowReload =
    activeWeapons.main?.baseName
      ? crossbowBaseReloadTable[activeWeapons.main.baseName.trim().toLowerCase()]
      : undefined;
  let weaponCrossbowReload = rawWeaponCrossbowReload;
  if (rawWeaponCrossbowReload && activeWeapons.main && weaponStats) {
    // PoB 2 Classes/Item.lua:2510-2513:
    // weaponData.ReloadSpeedInc = calcLocal(modList, "ReloadSpeed", "INC", ModFlag.Attack) + weaponData.AttackSpeedInc
    // weaponData.ReloadTime = round(ReloadTimeBase / (1 + ReloadSpeedInc / 100), 2)
    const rawBaseAps = getBaseItemStats(activeWeapons.main.baseName, 0, 'poe2')?.weapon?.attacksPerSecond;
    const localAsMult =
      rawBaseAps && rawBaseAps > 0 && weaponStats.attacksPerSecond > 0
        ? weaponStats.attacksPerSecond / rawBaseAps
        : 1;
    if (localAsMult > 0 && Math.abs(localAsMult - 1) > 1e-4) {
      weaponCrossbowReload = Math.round((rawWeaponCrossbowReload / localAsMult) * 100) / 100;
    }
  }
  const crossbowBaseReload =
    build.game === 'poe2' &&
    weaponStats?.weaponType === 'Crossbow' &&
    !effectiveSkillTypeSet.has('grenade')
      ? typeof activeSkillData?.reloadTime === 'number' && activeSkillData.reloadTime > 0
        ? activeSkillData.reloadTime
        : crossbowBoltCount > 0 && activeNameLower !== 'crossbow shot'
          ? (weaponCrossbowReload ?? 0.8)
          : 0
      : 0;
  // A matching ammo effect copies its actual bolt count, including zero.
  // The upstream minimum-one fallback is only for an unmatched ammo effect.
  if (build.game === 'poe2' && weaponStats?.weaponType === 'Crossbow' &&
      activeDef.skillTypes?.includes('CrossbowAmmoSkill') && crossbowBoltCount <= 0 &&
      !effectiveSkillTypeSet.has('grenade')) {
    speedExact = 0;
  }
  if (crossbowBaseReload > 0 && crossbowBoltCount > 0 && speedExact > 0) {
    const noConsumePct = Math.min(
      100,
      Math.max(0, skillDb.sum('BASE', ['ChanceToNotConsumeAmmo', 'CrossbowNoConsumeAmmoChance'], flags, kwFlags)),
    );
    const instantReloadPct = Math.min(
      100,
      Math.max(0, skillDb.sum('BASE', ['InstantReloadChance', 'CrossbowInstantReloadChance'], flags, kwFlags)),
    );
    if (noConsumePct < 100) {
      const effBolts = crossbowBoltCount / Math.max(0.01, 1 - noConsumePct / 100);
      const reloadInc = skillDb.sum('INC', ['ReloadSpeed', 'Speed'], flags, kwFlags);
      const reloadMore =
        skillDb.more('ReloadSpeed', flags, kwFlags) * skillDb.more('Speed', flags, kwFlags);
      const effReloadSec =
        (crossbowBaseReload / Math.max(0.05, (1 + reloadInc / 100) * reloadMore)) *
        (1 - instantReloadPct / 100);
      const totalFiringTime = effBolts / speedExact;
      speedExact = effBolts / Math.max(0.01, totalFiringTime + effReloadSec);
    }
  }
  // The channel spawns parallel one-use clones. Its clock belongs to the meta
  // skill, so neither the payload attack time nor clone speed supports enter it.
  const hollowFormChannel = martialArtistOption(build, 'hollowFormChannelDps') &&
    isMartialArtistSkill(poe2MetaResolution?.metaDef, 'poe2_hollowform', 'MetaHollowFormPlayer');
  if (hollowFormChannel) {
    const channelDb = baseBuses.playerDb.clone();
    const metaDef = poe2MetaResolution!.metaDef!;
    const metaGem = poe2MetaResolution!.metaGem!;
    const channelSupports = resolveCompatibleSupports(metaDef, supportCandidates, { activeInstance: metaGem });
    channelDb.setEvalContext({ ...channelDb.getEvalContext(),
      skillTypes: Object.fromEntries([...channelSupports.effectiveSkillTypes].map(type => [type, true])) });
    for (const support of channelSupports.compatible) {
      const bonus = resolveGemBonuses(support.gem, baseBuses.playerDb, socketedRules);
      const level = Math.max(1, Math.min(40, support.instance.level + bonus.levelBonus));
      const quality = support.instance.quality + bonus.qualityBonus;
      const levelEntry = resolveGemLevelEntry(support.gem, level);
      const mods = (levelEntry?.compiledMods ?? support.gem.compiledMods ?? []).filter(mod =>
        mod.name === 'Speed' || mod.name === 'ActionSpeed');
      const qualityMods = (support.gem.qualityCompiledMods ?? []).filter(mod =>
        mod.name === 'Speed' || mod.name === 'ActionSpeed').map(mod => ({ ...mod,
          value: typeof mod.value === 'number' ? mod.value * quality : mod.value }));
      injectCompiledGemMods(channelDb, groupEnemyDb, groupMinionDb, [...mods, ...qualityMods],
        `Channel support: ${support.gem.name.en}`, { game: build.game });
    }
    const channelFlags = ModFlag.Attack | ModFlag.Melee | weaponModFlags;
    const channelKw = KeywordFlag.Attack;
    const channelSpeedMult = Math.max(0.05, 1 + channelDb.sum('INC', 'Speed', channelFlags, channelKw) / 100) *
      channelDb.more('Speed', channelFlags, channelKw);
    const illusions = (build.config.usePowerCharges && (build.config.powerCharges ?? 0) > 0 ? 3 : 1) *
      Math.max(1, poe2MetaResolution?.metaGem?.count ?? 1);
    const channelActionSpeed = Math.max(0.01, 1 + channelDb.sum('INC', 'ActionSpeed', channelFlags, channelKw) / 100);
    speedExact = 0.7 * channelSpeedMult * channelActionSpeed * illusions;
  }
  const sustainedFocus = martialArtistOption(build, 'hollowBellsTriggerDps') &&
    isMartialArtistSkill(activeDef, 'poe2_hollowfocus', 'HollowFocusPlayer');
  const sustainedResonance = martialArtistOption(build, 'hollowBellsTriggerDps') &&
    isMartialArtistSkill(activeDef, 'poe2_hollowresonance', 'HollowResonancePlayer');
  if (sustainedFocus) speedExact = hollowFocusTriggerRate(activeLevel,
    skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags), hollowBellInput?.hitRate ?? 0);
  if (sustainedResonance) speedExact = hollowResonanceTriggerRate(
    skillDb.sum('INC', 'CooldownRecovery', flags, kwFlags),
    (hollowBellInput?.critRate ?? 0) + (hollowBellInput?.focusCritRate ?? 0));
  const speed = Math.round(speedExact * 100) / 100;

  // Fist of War cooldown-uptime average multiplier (CalcOffence.lua:2812)
  const fowDmgMult = isAttack ? skillDb.sum('BASE', 'FistOfWarDamageMultiplier', flags, kwFlags) : 0;
  let fowAvgMult = 1;
  if (fowDmgMult > 0 && speedExact > 0) {
    const fowCd = Math.max(0.1, skillDb.sum('BASE', 'FistOfWarCooldown', flags, kwFlags) || 1.8);
    const maxFistOfWar = build.game === 'poe1' && Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
      String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
    const fowUptime = maxFistOfWar ? 1 : Math.min(1, (1 / speedExact) / fowCd);
    fowAvgMult = poe1FistOfWarHitEffect > 1 ? poe1FistOfWarHitEffect : 1 + (fowDmgMult / 100) * fowUptime;
  }

  // Dynamic PoB `preDamageFunc` multi-projectile & sequence `dpsMultiplier` rules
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

  const attachedBrandsMult =
    effectiveSkillTypeSet.has('brand') && activeNameLower !== 'wintertide brand'
      ? Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)))
      : 1;
  let seismicPulseRate: number | undefined;
  if (build.game === 'poe1' && activeNameLower === 'seismic trap') {
    seismicPulseRate = Math.max(0.01,
      (1 + skillDb.sum('INC', ['TrapThrowingSpeed', 'SeismicPulseFrequency'], flags, kwFlags) / 100) *
      skillDb.more(['TrapThrowingSpeed', 'SeismicPulseFrequency'], flags, kwFlags) / Number(activeSkillData?.repeatInterval ?? 0.9));
    const area = Math.max(0, 1 + skillDb.sum('INC', 'AreaOfEffect', flags, kwFlags) / 100) *
      skillDb.more('AreaOfEffect', flags, kwFlags);
    const radius = (base: number) => Math.floor(base * Math.floor(100 * Math.sqrt(area)) / 100);
    const enemyRadius = skillDb.override('EnemyRadius', flags, kwFlags) ?? Number(build.config.rawInputs?.enemyRadius ?? 3);
    const fullRadius = Math.max(1, radius(Number(activeSkillData?.radius ?? 18)));
    const waveRadius = radius(Number(activeSkillData?.radiusSecondary ?? 9));
    const overlap = Math.min(1, Math.pow((waveRadius + enemyRadius - 1) / fullRadius, 2));
    const waves = Math.max(1, skillDb.sum('BASE', 'MaximumWaves', flags, kwFlags));
    const duration = Number(activeSkillData?.duration ?? 3.5) *
      Math.max(0, 1 + skillDb.sum('INC', 'Duration', flags, kwFlags) / 100) * skillDb.more('Duration', flags, kwFlags);
    const trapCooldown = (effCooldown ?? 8) /
      ((1 + skillDb.sum('INC', ['CooldownRecovery', 'TrapCooldownRecovery'], flags, kwFlags) / 100) * skillDb.more('CooldownRecovery', flags, kwFlags));
    const activeTraps = Math.floor(duration * seismicPulseRate) / seismicPulseRate / Math.max(0.001, trapCooldown);
    dynamicPreDamageDpsMult *= (partIdxForDps >= 4 ? activeTraps : 1) *
      ([2, 5].includes(partIdxForDps) ? waves * overlap : [3, 6].includes(partIdxForDps) ? waves : 1);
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
  } else if (build.game === 'poe1' && /^flameblast(?: of|$)/.test(activeNameLower)) {
    hitRateForDps = speedExact / Math.max(1, declaredMaxStages - skillDb.sum('BASE', 'Multiplier:FlameblastMinimumStage', flags, kwFlags));
  } else if (build.game === 'poe1' && activeNameLower === 'void sphere of rending') {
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
        ? (skillDb.getEvalContext().multipliers.BladeVortexBlade ?? declaredMaxStages)
        : declaredMaxStages,
    );
    hitRateForDps = (1 + bladeStages * perBlade) / activeSkillData.hitFrequency;
  } else if (
    build.game === 'poe1' &&
    activeNameLower === 'winter orb' &&
    typeof activeSkillData?.repeatFrequency === 'number' &&
    activeSkillData.repeatFrequency > 0
  ) {
    const woFreqInc = skillDb.sum('INC', ['HitRate', 'Speed'], flags, kwFlags);
    const woFreqMore = skillDb.more('HitRate', flags, kwFlags) * skillDb.more('Speed', flags, kwFlags);
    hitRateForDps =
      (1 / activeSkillData.repeatFrequency) * Math.max(0.05, 1 + woFreqInc / 100) * woFreqMore * actionSpeedMult;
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
      ['HeraldStormFrequency', 'HeraldOfThunderHitFrequency', 'HitRate'],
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

  const isPoe2PureDotPart =
    build.game === 'poe2' &&
    activeNameLower === 'essence drain' &&
    (resolvedPartStats?.partIndex ?? 1) === 2;
  if (build.game === 'poe2' && typeof activeSkillData?.maxHitRatePerEnemy === 'number' && activeSkillData.maxHitRatePerEnemy > 0) {
    hitRateForDps = Math.min(hitRateForDps, 1 / activeSkillData.maxHitRatePerEnemy);
  }
  const effectiveCanHit = specialSkillDmg.canHit && !isPoe2PureDotPart && !activeSkillData?.noDirectHit &&
    !(build.game === 'poe2' && activeDef.castTime === 0 && !effectiveSkillTypeSet.has('attack') && !effectiveSkillTypeSet.has('spell'));
  const avgHitWithCrit = effectiveCanHit
    ? Math.round(totalAvgHit * effectiveCritMultiplier * doubleDamageMult * fowAvgMult * 100) / 100
    : 0;
  const whirlingStrikes = build.game === 'poe2' &&
    isMartialArtistSkill(activeDef, 'poe2_whirlingassault', 'WhirlingAssaultPlayer')
      ? Math.max(1, chosenActiveInst?.stageCount ?? mainGroup.stageCount ?? 1) : 1;
  const strikesPerUse = hollowFormChannel
    ? Math.max(1, chosenActiveInst?.stageCount ?? mainGroup.stageCount ?? 1) : whirlingStrikes;
  if (hollowFormChannel || sustainedFocus || sustainedResonance) hitRateForDps = speedExact;
  hitRateForDps *= strikesPerUse;
  const hitDps = effectiveCanHit
    ? Math.round(avgHitWithCrit * hitRateForDps * dpsMult * (hitChance / 100) * 100) / 100
    : 0;

  // Impale DPS (PoB 1 CalcOffence.lua:5648-5680: 10% stored PRE-MITIGATION phys hit * (1 + impaleEffect) * impaleStacks,
  // mitigated by enemy armour against the combined impale hit + EnemyImpalePhysicalDamageReduction, capped at 75% PDR)
  const spellCritImpales = build.game === 'poe1' && !isAttack && skillDb.flag('SpellCritInflictsImpale', flags, kwFlags);
  const canImpale = isAttack || spellCritImpales;
  const impaleChanceNonCrit = isAttack
    ? Math.min(100, Math.max(0, skillDb.sum('BASE', 'ImpaleChance', flags, kwFlags)))
    : 0;
  const impaleChanceOnCrit = spellCritImpales ? 100 : isAttack
    ? Math.min(
        100,
        Math.max(
          0,
          impaleChanceNonCrit + skillDb.sum('BASE', 'ImpaleChanceOnCrit', flags, kwFlags),
        ),
      )
    : 0;
  const impaleCritFrac = Math.min(1, Math.max(0, critChance / 100));
  const impaleChance = canImpale
    ? impaleChanceNonCrit * (1 - impaleCritFrac) + impaleChanceOnCrit * impaleCritFrac
    : 0;
  let impaleDps = 0;
  if (canImpale && impaleChance > 0 && preMitigationHitByType.Physical > 0) {
    const bleedChanceForImpale = Math.min(
      1,
      Math.max(0, skillDb.sum('BASE', 'BleedChance', flags, kwFlags) / 100),
    );
    const impaleEffectOnBleed =
      skillDb.sum('INC', 'ImpaleEffectOnBleed', flags, kwFlags) * bleedChanceForImpale;
    const impaleEffectInc =
      skillDb.sum('INC', 'ImpaleEffect', flags, kwFlags) + impaleEffectOnBleed;
    const impaleEffectMore = Math.round(skillDb.more('ImpaleEffect', flags, kwFlags) * 100) / 100;
    const impaleStoredDamage = 0.1 * Math.max(0, 1 + impaleEffectInc / 100) * impaleEffectMore;
    const impaleAddDurMult =
      1 + Math.max(0, skillDb.sum('BASE', build.game === 'poe1' ? ['ImpaleAdditionalDurationChance', 'ImpaleAdditionalHitChance'] : 'ImpaleAdditionalDurationChance', flags, kwFlags)) / 100;
    const rawMaxImpaleHits =
      (5 + skillDb.sum('BASE', 'ImpaleStacksMax', flags, kwFlags)) * impaleAddDurMult;
    const configImpaleStacks = groupEnemyDb.sum('BASE', 'Multiplier:ImpaleStacks');
    const maxImpaleHits =
      configImpaleStacks > 0 ? Math.min(rawMaxImpaleHits, configImpaleStacks) : rawMaxImpaleHits;
    const impaleHitDamageMod = impaleStoredDamage * maxImpaleHits;
    const storedHitAvg = preMitigationHitByType.Physical * fowAvgMult *
      (spellCritImpales && effectiveCritMultiplier > 0
        ? impaleCritFrac * (noCritExtra ? 1 : critMultiplier / 100) / effectiveCritMultiplier : 1);
    const impaleEnemyArmour = Math.max(
      0,
      (build.config.enemyArmour + groupEnemyDb.sum('BASE', 'Armour')) *
        Math.max(0, 1 + groupEnemyDb.sum('INC', 'Armour') / 100) *
        groupEnemyDb.more('Armour'),
    );
    const impaleArmourPdr =
      impaleEnemyArmour > 0 && impaleHitDamageMod * storedHitAvg > 0
        ? impaleEnemyArmour / (impaleEnemyArmour + ruleset.armourFormulaFactor * impaleHitDamageMod * storedHitAvg)
        : 0;
    const impaleBasePdr =
      (groupEnemyDb.sum('BASE', 'PhysicalDamageReduction', flags, kwFlags) +
        skillDb.sum('BASE', 'EnemyImpalePhysicalDamageReduction', flags, kwFlags) +
        (build.game === 'poe1' && (build.config.rawInputs?.conditionEnemyCrushed ||
          skillDb.flag('CrushesEnemiesOnHit', flags, kwFlags) || groupEnemyDb.getEvalContext().conditions.Crushed) ? -15 : 0)) /
      100;
    const impaleResist = skillDb.flag('IgnoreEnemyImpalePhysicalDamageReduction', flags, kwFlags)
      ? 0
      : Math.min(0.75, Math.max(0, impaleBasePdr + impaleArmourPdr));
    // Upstream PoB1 CalcOffence.lua:5670-5672: Impale reflected damage taken uses `ModFlag.Hit` only
    // (excludes Attack/Melee-scoped modifiers like Intimidated's +10% Attack Damage Taken).
    const impalePhysTakenInc = groupEnemyDb.sum(
      'INC',
      ['DamageTaken', 'PhysicalDamageTaken', 'ReflectedDamageTaken'],
      ModFlag.Hit,
      0,
    );
    const impalePhysTakenMore = groupEnemyDb.more(
      ['DamageTaken', 'PhysicalDamageTaken', 'ReflectedDamageTaken'],
      ModFlag.Hit,
      0,
    );
    const impaleEnemyFactor =
      (1 - impaleResist) * Math.max(0, 1 + impalePhysTakenInc / 100) * impalePhysTakenMore;
    const impaleDmgMod = impaleHitDamageMod * impaleEnemyFactor * (impaleChance / 100);
    impaleDps =
      Math.round(storedHitAvg * impaleDmgMod * hitRateForDps * dpsMult * (hitChance / 100) * 100) / 100;
  }

  if (build.game === 'poe2') {
    // PoB 2 CalcOffence explicitly zeros the legacy Impale chance. Its new
    // extraction mechanic does not automatically repeat stored damage on hits.
    impaleDps = 0;
  }

  // Authentic Ailments (Poison stacks, Mamba single-poison, Crimson Dance/Aggravated Bleed, Ignite) & skillData DoTs
  const wintertideAttachedLimit =
    build.game === 'poe1' && activeNameLower === 'wintertide brand'
      ? Math.max(1, Math.round(skillDb.sum('BASE', 'BrandsAttachedLimit', flags, kwFlags)))
      : 0;
  const mergedSkillData: Record<string, unknown> = {
    ...(activeSkillData ?? {}),
    ...(build.game === 'poe1' ? { dotIsArea: Boolean(activeSkillData?.dotIsArea),
      dotIsProjectile: Boolean(activeSkillData?.dotIsProjectile) } : {}),
    ...(wintertideAttachedLimit > 1 ? { dotMaxStacks: wintertideAttachedLimit } : {}),
    ...(Object.keys(specialSkillDmg.baseDotDps).length > 0
      ? {
          dotDamageByType: specialSkillDmg.baseDotDps,
          spellDmgAppliesToDot: specialSkillDmg.spellDmgAppliesToDot,
        }
      : {}),
  };
  if (fowAvgMult > 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (fowAvgMult - 1) * 100,
      flags: ModFlag.Ailment | ModFlag.Dot,
      keywordFlags: 0,
      source: 'Fist of War (Ailment Average)',
    });
  }
  if (specialSkillDmg.ailmentMoreMult !== 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (specialSkillDmg.ailmentMoreMult - 1) * 100,
      flags: ModFlag.Ailment | ModFlag.Dot,
      keywordFlags: 0,
      source: `${activeDef.name.en} Ailment Multiplier`,
    });
  }
  if (specialSkillDmg.dotMoreMult !== 1) {
    skillDb.addMod({
      name: 'DotDamage',
      type: 'MORE',
      value: (specialSkillDmg.dotMoreMult - 1) * 100,
      flags: ModFlag.Dot,
      keywordFlags: 0,
      source: `${activeDef.name.en} DoT Multiplier`,
    });
  }
  // Skills with inherent Ignite keyword in curated gems have at least 25% base ignite chance if none in cmods
  if (
    build.game === 'poe1' &&
    (kwFlags & KeywordFlag.Ignite) !== 0 &&
    skillDb.sum('BASE', 'IgniteChance', flags, kwFlags) === 0
  ) {
    skillDb.addMod({
      name: 'IgniteChance',
      type: 'BASE',
      value: 25,
      flags: ModFlag.Hit,
      keywordFlags: 0,
      source: `Skill: ${activeDef.name.en}`,
    });
  }

  // PoE 1 Assassin: Noxious Strike (`5% increased Poison Duration for each Poison you have inflicted Recently`)
  if (build.game === 'poe1') {
    const perRecentPoison = skillDb.sum('BASE', 'PoisonDurationPerRecentPoison');
    const recentPoisons = Number(build.config.rawInputs?.multiplierPoisonAppliedRecently ?? 0);
    if (perRecentPoison > 0 && Number.isFinite(recentPoisons) && recentPoisons > 0) {
      skillDb.addMod({
        name: 'PoisonDuration',
        type: 'INC',
        value: perRecentPoison * recentPoisons,
        flags: 0,
        keywordFlags: 0,
        source: 'Tree: Noxious Strike',
      });
    }
  }

  const baseRangeByType: Record<DamageType, [number, number]> = {
    Physical: [finalBaseMin.Physical, finalBaseMax.Physical],
    Lightning: [finalBaseMin.Lightning, finalBaseMax.Lightning],
    Cold: [finalBaseMin.Cold, finalBaseMax.Cold],
    Fire: [finalBaseMin.Fire, finalBaseMax.Fire],
    Chaos: [finalBaseMin.Chaos, finalBaseMax.Chaos],
  };
  const hitsPerUseForAilments = Math.max(1, dpsMult * (doubleHitsDualWield ? 2 : 1));
  // Expected value of poison's chance to deal 100% more damage; the chance modifier
  // carries its own condition (e.g. Master Toxicist requires UsingFlask).
  if (build.game === 'poe1') {
    const poisonDoubleChance = Math.min(100, Math.max(0,
      skillDb.sum('BASE', 'PoisonDoubleDamageChance', flags, kwFlags | KeywordFlag.Poison)));
    if (poisonDoubleChance > 0) {
      skillDb.addMod({ name: 'Damage', type: 'MORE', value: poisonDoubleChance,
        flags: 0, keywordFlags: KeywordFlag.Poison, source: 'Poison double damage chance' });
    }
  }
  const dotResult = computeAuthenticAilmentAndSkillDots({
    game: build.game,
    skillDb,
    enemyDb: groupEnemyDb,
    baseDamageByType: finalBaseAvg,
    baseDamageRangeByType: baseRangeByType,
    preMitigationHitByType,
    hitDamageRangeByType: damageByType,
    flags,
    keywordFlags: kwFlags,
    speed: hitRateForDps,
    hitChancePct: hitChance,
    critChancePct: critChance,
    critMultiplierPct: critMultiplier,
    ...(build.game === 'poe1' ? { rawCritMultiplierPct: rawPoe1CritMulti -
      (isPoe1PerfectAgony ? groupEnemyDb.sum('BASE', 'SelfCritMultiplier', flags, kwFlags) : 0) } : {}),
    hitsPerUse: hitsPerUseForAilments,
    isAttack,
    // PoB1 applies generic skill duration to poison only for poisonIsSkillEffect
    // (e.g. Viper Strike), not merely because the skill has a duration (Caustic Arrow).
    skillHasDurationTag: build.game !== 'poe1' && effectiveSkillTypeSet.has('duration'),
    skillData:
      Object.keys(mergedSkillData).length > 0
        ? {
            ...mergedSkillData,
            ...(activeDef.skillData?.dotIsProjectile ? { dotIsProjectile: true } : {}),
            ...(activeDef.skillData?.dotIsArea ? { dotIsArea: true } : {}),
          }
        : undefined,
    enemyConfig: {
      enemyLevel: build.config.enemyLevel,
      enemyFireResist: build.config.enemyFireResist,
      enemyColdResist: build.config.enemyColdResist,
      enemyLightningResist: build.config.enemyLightningResist,
      enemyChaosResist: build.config.enemyChaosResist,
      enemyArmour: build.config.enemyArmour,
      enemyEvasion: build.config.enemyEvasion,
    },
  } as Parameters<typeof computeAuthenticAilmentAndSkillDots>[0]);

  const DOT_DPS_CAP = 35_791_394; // floor((2^31 - 1) / 60), shared by both games
  const capPoe1Dot = (v: number) => Math.min(DOT_DPS_CAP, v);
  const igniteDps = capPoe1Dot(dotResult.ignite.totalDps);
  const bleedDps = capPoe1Dot(dotResult.bleed.totalDps);
  const poisonDps = capPoe1Dot(dotResult.poison.totalDps);
  const spellDotDps = capPoe1Dot(dotResult.skillDot.totalDps);
  const causticGroundDps = capPoe1Dot(dotResult.causticGroundDps ?? 0);
  const burningGroundDps = capPoe1Dot(dotResult.burningGroundDps ?? 0);

  // Mirage Archer, Sacred Wisps & General's Cry CombinedDPS contribution (CalcMirages.lua / CalcOffence.lua)
  let mirageAndWispsDps = 0;
  if (build.game === 'poe1') {
    const mirageableDps = hitDps + impaleDps + poisonDps;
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
      mirageAndWispsDps += mirageableDps * maMult;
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
      mirageAndWispsDps += mirageableDps * swMult;
    }
    if (linkedGeneralsCryGem && avgHitWithCrit > 0) {
      const gcDef = getGemById('poe1', linkedGeneralsCryGem.gemId)!;
      const gcQualBonus = Math.floor(Math.max(0, linkedGeneralsCryGem.quality ?? 0) * 0.05);
      const maxWarriors = Math.max(
        1,
        Math.round(5 + gcQualBonus + skillDb.sum('BASE', 'GeneralsCryDoubleMaxCount', flags, kwFlags)),
      );
      const gcBaseCd = typeof gcDef.skillData?.cooldown === 'number' ? gcDef.skillData.cooldown : 3;
      const gcKeywords = KeywordFlag.Warcry;
      let gcCdr = skillDb.sum('INC', ['CooldownRecovery', 'WarcryCooldownRecoveryRate'], 0, gcKeywords);
      if (activeNameLower === 'blade flurry') {
        for (const gem of mainGroup.gems) {
          if (!gem.enabled || !['poe1_autoexertion', 'poe1_supportautoexertion'].includes(gem.gemId)) continue;
          const support = getGemById('poe1', 'poe1_supportautoexertion');
          if (!support) continue;
          for (const mod of resolveGemLevelEntry(support, gem.level)?.compiledMods ?? support.compiledMods ?? []) {
            if (mod.name === 'CooldownRecovery' && mod.type === 'INC' && typeof mod.value === 'number') gcCdr += mod.value;
          }
          for (const mod of support.qualityCompiledMods ?? []) {
            if (mod.name === 'CooldownRecovery' && mod.type === 'INC' && typeof mod.value === 'number') gcCdr += mod.value * gem.quality;
          }
        }
      }
      const gcCooldown = skillDb.override('CooldownRecovery', 0, gcKeywords) ??
        (gcBaseCd + skillDb.sum('BASE', 'CooldownRecovery', 0, gcKeywords)) /
        Math.max(0.001, (1 + gcCdr / 100) * skillDb.more('CooldownRecovery', 0, gcKeywords));
      const gcStoredUses = Number(gcDef.skillData?.storedUses ?? 1) +
        skillDb.sum('BASE', 'AdditionalCooldownUses', 0, gcKeywords);
      const roundedCooldown = gcStoredUses > 1 ? gcCooldown : Math.ceil(gcCooldown / 0.033) * 0.033;
      // CalcMirages caps the cry rate by attack time. ModDB rounds its DPS MORE
      // factor to two decimals before multiplying by the warrior count.
      const effGcCd = Math.max(roundedCooldown, 1 / Math.max(0.001, hitRateForDps));
      const warriorRate = maxWarriors * Math.round(100 / effGcCd) / 100;
      // General's Cry LESS damage is already baked into `skillDb` (and therefore `avgHitWithCrit` & `hitDps`).
      const channelHits = activeNameLower === 'blade flurry' ? speedExact : 1;
      const gcHitDps = avgHitWithCrit * warriorRate * dpsMult * channelHits * (hitChance / 100);
      const gcImpaleDps =
        impaleDps > 0 && hitDps > 0 ? impaleDps * (gcHitDps / hitDps) : 0;
      mirageAndWispsDps += (gcHitDps + gcImpaleDps) - (hitDps + impaleDps);
    }
  }

  // Culling Strike Multiplier (PoB1 CalcOffence.lua:3345-3352 & PoB2 CalcOffence.lua:4069-4079)
  const effHitRateForCull = Math.max(0, hitRateForDps * dpsMult * (hitChance / 100));
  let cullPct = 0;
  if (build.game === 'poe2') {
    const enemyRarityThreshold = build.config.enemyIsBoss !== 'None' ? 5 : 30;
    const critCullOverride = skillDb.override('CriticalCullPercent', flags, kwFlags);
    const hasCritCull =
      skillDb.flag('CritCanCull', flags, kwFlags) ||
      skillDb.flag('CritCullingStrike', flags, kwFlags);
    let critCull = critCullOverride ?? (hasCritCull ? enemyRarityThreshold : 0);
    if (critCull > 0 && effHitRateForCull > 0) {
      critCull = Math.min(critCull, critCull * (1 - Math.pow(Math.max(0, 1 - critChance / 100), effHitRateForCull)));
    }
    const regCullOverride = skillDb.override('CullPercent', flags, kwFlags);
    const attritionCullSecs = skillDb.sum('BASE', 'Multiplier:AttritionCullSeconds', flags, kwFlags);
    const enemyPresenceSecs = Number(build.config.rawInputs?.enemyMultiplierEnemyPresenceSeconds ?? 0);
    let hasValidCanCull = skillDb.flag('CanCull', flags, kwFlags);
    if (hasValidCanCull && attritionCullSecs > 0 && enemyPresenceSecs < attritionCullSecs) {
      // PoE 2 Attrition grants CanCull only once EnemyPresenceSeconds >= AttritionCullSeconds
      const canCullMods = skillDb
        .entriesByPrefix('CanCull')
        .filter(([k]) => k === 'CanCull')
        .flatMap(([, mods]) => mods)
        .filter((m) => m.type === 'FLAG' && m.value === true);
      if (canCullMods.length > 0 && canCullMods.every((m) => /attrition/i.test(m.source ?? ''))) {
        hasValidCanCull = false;
      }
    }
    const hasRegCull =
      hasValidCanCull ||
      skillDb.flag('CullingStrike', flags, kwFlags) ||
      compatibleSupportNames.has('culling strike') ||
      compatibleSupportNames.has('culling strike i') ||
      compatibleSupportNames.has('culling strike ii');
    const regCull = regCullOverride ?? (hasRegCull ? enemyRarityThreshold : 0);
    const incCullMult = Math.max(0, 1 + skillDb.sum('INC', 'CullPercent', flags, kwFlags) / 100);
    cullPct = Math.min(90, Math.max(critCull, regCull) * incCullMult);
  } else {
    const critCullBase = Math.max(
      skillDb.max('CriticalCullPercent', flags, kwFlags) ?? 0,
      skillDb.sum('BASE', 'CriticalCullPercent', flags, kwFlags),
      skillDb.flag('CritCullingStrike', flags, kwFlags) ? 10 : 0,
    );
    const critCull =
      critCullBase > 0 && effHitRateForCull > 0
        ? Math.min(
            critCullBase,
            critCullBase * (1 - Math.pow(Math.max(0, 1 - critChance / 100), effHitRateForCull)),
          )
        : 0;
    const regCull = Math.max(
      skillDb.max('CullPercent', flags, kwFlags) ?? 0,
      skillDb.sum('BASE', 'CullPercent', flags, kwFlags),
      skillDb.sum('BASE', 'CullingStrikeThreshold', flags, kwFlags),
      skillDb.flag('CullingStrike', flags, kwFlags) || compatibleSupportNames.has('culling strike') ||
        /^power siphon(?: of|$)/.test(activeNameLower) ? 10 : 0,
    );
    cullPct = Math.min(90, Math.max(critCull, regCull));
  }
  const cullMult = cullPct > 0 ? 100 / (100 - cullPct) : 1;
  const enemyReservationPct = build.game === 'poe2'
    ? Math.min(99, Math.max(0, groupEnemyDb.sum('BASE', 'LifeReservationPercent', flags, kwFlags)))
    : 0;
  const reservationDpsMult = 100 / (100 - enemyReservationPct);

  const isPoe2CrossbowNonGrenade =
    build.game === 'poe2' &&
    weaponStats?.weaponType === 'Crossbow' &&
    !effectiveSkillTypeSet.has('grenade');
  const hasHitTimeOverride =
    typeof activeSkillData?.hitTimeOverride === 'number' && activeSkillData.hitTimeOverride > 0;
  const selfCastCooldownDisablesAvg =
    Boolean(baseSkillCooldown > 0) &&
    !isTrapSkill &&
    !isMineSkill;
  const warcryMaxHitShowAvg =
    (build.game === 'poe2' || isExertableMelee) &&
    Boolean(
      skillDb.getEvalContext().conditions.WarcryMaxHit ||
        String(build.config.rawInputs?.warcryMode ?? '').toUpperCase() === 'MAX',
    );
  const showAverage =
    !hollowFormChannel && !sustainedFocus && !sustainedResonance &&
    (Boolean(activeSkillData?.showAverage) || warcryMaxHitShowAvg) &&
    triggerRate === undefined &&
    !isPoe2CrossbowNonGrenade &&
    (!hasHitTimeOverride || (build.game === 'poe1' && Boolean(activeSkillData?.requiresManaReservation))) &&
    (!selfCastCooldownDisablesAvg || (build.game === 'poe1' && Boolean(activeSkillData?.requiresManaReservation)));
  const avgDamagePerHit = Math.round(avgHitWithCrit * (hitChance / 100) * 100) / 100;
  const showAvgImpalePerHit =
    showAverage && impaleDps > 0 && speedExact > 0 ? impaleDps / (speedExact * whirlingStrikes) : 0;
  const totalDps = showAverage
    ? Math.round((avgDamagePerHit + showAvgImpalePerHit) * cullMult * reservationDpsMult * whirlingStrikes * 100) / 100
    : Math.round(
        (hitDps +
          impaleDps +
          Math.min(DOT_DPS_CAP, igniteDps +
          bleedDps +
          poisonDps +
          spellDotDps +
          causticGroundDps +
          burningGroundDps) +
          mirageAndWispsDps) *
          cullMult * reservationDpsMult *
          100,
      ) / 100;
  const manaCost = activeLevelEntry?.manaCost ?? activeDef.manaCost ?? 15;
  const manaPerSecond = Math.round(manaCost * speed * 10) / 10;

  return {
    activeCount,
    ...(sustainedFocus ? { bellTriggerRate: speedExact } : {}),
    attackHitRate: isAttack ? hitRateForDps * hitChance / 100 : 0,
    attackCritRate: isAttack ? hitRateForDps * hitChance / 100 * critChance / 100 : 0,
    offence: {
      mainSkillName: activeDef.name,
      mainSkillLevel: activeLevel,
      mainSkillBaseLevel: activeBaseLevel,
      mainSkillQuality: activeQuality,
      skillType: isAttack ? 'Attack' : 'Spell',
      damageByType,
      averageHit: avgHitWithCrit,
      speed,
      critChance,
      critMultiplier,
      hitChance,
      effectiveCritMultiplier: Math.round(effectiveCritMultiplier * 100) / 100,
      hitDps,
      ...(impaleDps > 0 ? { impaleDps } : {}),
      igniteDps,
      bleedDps,
      poisonDps,
      totalDps,
      ...(triggerRate !== undefined ? { triggerRate } : {}),
      manaCost,
      manaPerSecond,
    },
  };
}
