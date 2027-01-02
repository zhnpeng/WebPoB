import { identifyGrantLine, grantDefinition, grantSourceId, orderedActiveEffects, subtractInjectedEnemyMods } from './grantedEffects.js';
import { scaleParsedMods } from './equipmentAndFlasks.js';
import { applyPoisonPart, itemPustule, poisonSecondary } from './poe2/poe2Sync2779Mechanics.js';
import type { Mod, SkillGroup } from '@webpob/core';
import type { SocketedGemBonusRule } from './gemBonus.js';
import type { Poe2MetaGemResolution, ResolvedSkillPartStats } from './multiPartAndMetaRuntime.js';
import { itemGrantedSkillQuality, resolvePoe2GrantSourceItem } from './grantedSkills.js';
/** Active skill, socketed support and item-granted skill selection and effective gem setup. */
import {
  getWeaponSlotsForSet,
  isSlotActiveForWeaponSet,
  KeywordFlag,
  ModFlag,
  type Build,
  type CalcDefenceOutput,
  type GemDefinition,
  type GemInstance,
  type ItemGrantedSupportSummary,
} from '@webpob/core';
import { getGemById, resolveGemFromPobRef } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { calcActionSpeedMod, matchesModSource, resolveGemLevelEntry } from './calcSharedHelpers.js';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { isSingleLevelSkill, parseSocketedGemBonuses, resolveGemBonuses } from './gemBonus.js';
import {
  activeMatchesItemSupportScope, siblingSupports,
  parseItemGrantedSupports,
  selectBestSupportChoices,
} from './itemPseudoLinks.js';
import { isMartialArtistSkill, martialArtistOption } from './poe2/martialArtistRuntime.js';
import { isPoe2SpectreOrCompanionGemId, resolveBoundPoe2SummonGemId } from './poe2/poe2SpectreOffence.js';
import { ModDB } from './modDb.js';
import { isMinionSupportCombatStat, isReaperMinionPenalty } from './actorBusRuntime.js';
import { parseModLines } from './modParser.js';
import { primePoe1GolemCounts, primePoe2ArmourBreakConditions } from './setupConfigAndCharges.js';
import {
  computeSkillInstanceCountMultiplier,
  evaluatePoe2AlternateQualityBuffs,
  getPoe2SecondaryGrantedEffect,
  resolveActiveSkillPartAndStats,
  resolvePoe2MetaGemGroup,
} from './multiPartAndMetaRuntime.js';
import { poe1SelectedMinionSkillTypes } from './poe1/poe1MinionRuntime.js';
import {
  injectCompiledGemMods,
  resolveCompatibleSupports,
  resolvePoe2MinionProfile,
  routeModsToActorBuses,
  type ActorModBuses,
} from './skillActorRuntime.js';
import { enduringLegacy, supportsBanner, POE2_GEM_LEVEL_REQS } from './poe2/bannerSupports.js';
import { enumerateGroupActiveSkills, type GroupActiveSkill } from './poe2/poe2SupportGrantedSkills.js';
import { poe1CostMultiplier } from './poe1/gemTagProducersPoe1.js';
import { resolveSquireAttack, resolveSquireEquipment } from './poe2/squireRuntime.js';

const DYNAMIC_INHERIT_SKILL_TYPE_RE = /^(?:DynamicDamageTag|InheritDamageTag)$/i;
const DYNAMIC_INHERIT_STAT_RE =
  /^(?:Damage|PhysicalDamage|FireDamage|ColdDamage|LightningDamage|ChaosDamage|ElementalDamage|Speed|CritChance|CritMultiplier|CritDamageBonus.*|(?:Physical|Fire|Cold|Lightning|Chaos)(?:Min|Max)|DamageGainAs.*|.*Penetration|.*DotMultiplier|DotMultiplier|Bleed.*|Ignite.*|Poison.*)$/i;

/**
 * PoE 2 1.0 dynamic support damage-tag inheritance:
 * Damage-dealing support gems marked with `inheritMainSkillDamageTag` (or carrying
 * `DynamicDamageTag`/`InheritDamageTag` metadata or dual `Attack | Spell` ModFlags)
 * dynamically specialize their modifier `flags` to match the linked active skill's
 * `Attack` vs `Spell` damage type.
 */
export function resolveDynamicSupportModFlags<
  T extends {
    name: string;
    flags?: number;
    tags?: readonly import('@webpob/core').ModTag[];
  },
>(
  mod: T,
  activeIsAttack: boolean,
  activeIsSpell: boolean,
  supportDef?: Pick<GemDefinition, 'inheritMainSkillDamageTag' | 'tags' | 'skillTypes'>,
): T {
  const rawFlags = mod.flags ?? 0;
  const hasDualBranch =
    (rawFlags & (ModFlag.Attack | ModFlag.Spell)) === (ModFlag.Attack | ModFlag.Spell);
  const hasInheritTag = Boolean(
    mod.tags?.some(
      (t) => t.type === 'SkillType' && DYNAMIC_INHERIT_SKILL_TYPE_RE.test(t.skillType),
    ),
  );
  const supportInherits = Boolean(
    supportDef?.inheritMainSkillDamageTag ||
      supportDef?.tags?.some((t) => DYNAMIC_INHERIT_SKILL_TYPE_RE.test(t)) ||
      supportDef?.skillTypes?.some((t) => DYNAMIC_INHERIT_SKILL_TYPE_RE.test(t)),
  );

  if (!hasDualBranch && !hasInheritTag && !supportInherits) {
    return mod;
  }

  let nextFlags = rawFlags;
  const shouldSpecialize =
    hasDualBranch ||
    hasInheritTag ||
    (supportInherits && DYNAMIC_INHERIT_STAT_RE.test(mod.name));
  if (shouldSpecialize) {
    if (activeIsAttack && !activeIsSpell) {
      nextFlags = (nextFlags & ~ModFlag.Spell) | ModFlag.Attack;
    } else if (activeIsSpell && !activeIsAttack) {
      nextFlags = (nextFlags & ~ModFlag.Attack) | ModFlag.Spell;
    }
  }

  const nextTags = hasInheritTag
    ? mod.tags?.filter(
        (t) => !(t.type === 'SkillType' && DYNAMIC_INHERIT_SKILL_TYPE_RE.test(t.skillType)),
      )
    : mod.tags;

  if (nextFlags === rawFlags && nextTags === mod.tags) {
    return mod;
  }
  return {
    ...mod,
    flags: nextFlags,
    ...(nextTags !== undefined ? { tags: nextTags } : {}),
  };
}

export interface ActiveSkillResolutionInput {
  baseBuses: ActorModBuses;
  build: Build;
  mainGroup: SkillGroup;
  squireBridgedSupports: GemInstance[];
  uniqueGearResult: SpecialUniqueGearResult | undefined;
  _defence: CalcDefenceOutput;
  /**
   * Optional exact `GemInstance.instanceId` override used when computing per-active-gem effective
   * quality across non-main groups so every gem uses the exact same support/socket pipeline as the
   * main skill without triggering Aura -> Default Attack fallback.
   */
  targetActiveInstanceId?: string;
  solvedEnergy?: import('./poe2/poe2MetaTriggers.js').Poe2EnergyResult;
  energySources?: import('./poe2/poe2MetaTriggers.js').Poe2EnergySource[];
}
type ActiveCandidate = GroupActiveSkill & { fromVaalGem?: boolean };

const poe1SupportGrantedActives: Readonly<Record<string, string>> = {
  poe1_supportshockwave: 'poe1_supportbluntweaponshockwave',
  poe1_supportvoidshockwave: 'poe1_triggeredsupportvoidshockwave',
  poe1_supportwindburst: 'poe1_triggeredsupportwindburst',
  poe1_supportsummonphantasm: 'poe1_triggeredsummonghostonkill',
  poe1_supportprismaticburst: 'poe1_prismaticburst',
  poe1_supportimpendingdoom: 'poe1_doomblast',
};

export function findPoe1GeneralsCry(build: Build, mainGroup: SkillGroup) {
  const findGem = (group: SkillGroup) => group.gems.find(gem =>
    gem.enabled && getGemById('poe1', gem.gemId)?.id === 'poe1_generalscry');
  const linkedGem = findGem(mainGroup);
  if (linkedGem) return { gem: linkedGem, group: mainGroup };
  if (!mainGroup.slot) return;
  for (const group of build.skills) {
    if (group === mainGroup || !group.enabled || group.slot !== mainGroup.slot ||
      (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
    const gem = findGem(group);
    if (gem) return { gem, group };
  }
}

export interface ActiveSkillResolutionResult {
  activeCount: number;
  activeDef: GemDefinition | undefined;
  activeLevel: number;
  resolvedPartStats: ResolvedSkillPartStats | undefined;
  effectiveSkillTypeSet: Set<string>;
  chosenActiveInst: GemInstance | undefined;
  activeQuality: number;
  skillDb: ModDB;
  groupEnemyDb: ModDB;
  groupMinionDb: ModDB;
  activeBaseLevel: number;
  compatibleSupportNames: Set<string>;
  activeCandidates: ActiveCandidate[];
  socketedRules: SocketedGemBonusRule[];
  consumeMatchingSocketBonus: (def: GemDefinition, gemInstanceId?: string) => { qualBonus: number; diallaLevelBonus: number; diallaQualBonus: number; };
  poe1SupportCostMultiplier: number;
  supportCandidates: { gem: GemDefinition; instance: GemInstance; enabled: boolean; preScaledBySquire?: boolean; requiredScope?: string; }[];
  supportEffectiveLevels: Map<string, number>;
  triggerAttackDef: GemDefinition | undefined;
  poe2MetaResolution: Poe2MetaGemResolution | null;
  appliedItemSupports: ItemGrantedSupportSummary[];
}

/** Resolve socket order once for the calculator and reference skill selectors.
 * Level bonuses and trigger stats affect effect values, not the selection order. */
export function resolveGroupActiveCandidates(
  build: Build,
  mainGroup: SkillGroup,
  options: {
    targetActiveInstanceId?: string;
    resolveLevel?: (def: GemDefinition, inst: GemInstance) => number;
    energyContext?: Parameters<typeof resolvePoe2MetaGemGroup>[2];
  } = {},
) {
  const socketedActives: ActiveCandidate[] = [];
  const supportCandidates: ActiveSkillResolutionResult['supportCandidates'] = [];

  for (const gemInst of mainGroup.gems) {
    if (!gemInst.enabled) continue;
    let def = getGemById(build.game, gemInst.gemId, build.tree.treeVersion);
    if (!def && build.game === 'poe2') def = itemPustule(gemInst);
    if (!def && build.game === 'poe2' && /^poe2_.+ammoplayer$/i.test(gemInst.gemId)) {
      def = getGemById('poe2', gemInst.gemId.slice(5), build.tree.treeVersion);
    }
    // The former Artillery effect's second stat set predates the current
    // Ripwire metadata alias. PoB migrates those instances to Siege Ballista.
    if (build.game === 'poe2' && def?.id === 'poe2_artilleryballista' &&
        gemInst.skillIdAttr === 'ArtilleryBallistaPlayer' &&
        (gemInst.statSetIndex ?? gemInst.statSetByEffect?.ArtilleryBallistaPlayer) === 2) {
      def = getGemById('poe2', 'poe2_siegeballista') ?? def;
    }
    if (!def) continue;
    const minionSkillTypes = build.game === 'poe1' ? poe1SelectedMinionSkillTypes(gemInst) : undefined;
    if (minionSkillTypes) def = { ...def, minionSkillTypes };
    const isDamagingMineSkill =
      def.tags.some((t) => t.toLowerCase() === 'mine') ||
      (def.skillTypes ?? []).some((t) => {
        const tl = t.toLowerCase();
        return tl === 'remotemined' || tl === 'mine';
      });
    const isExplicitQualityTarget = Boolean(
      options.targetActiveInstanceId && gemInst.instanceId === options.targetActiveInstanceId,
    );
    const isUnboundOrInvalidPoe2Summon =
      build.game === 'poe2' &&
      isPoe2SpectreOrCompanionGemId(gemInst.gemId) &&
      !resolvePoe2MinionProfile(gemInst, def.minionBase);
    if (
      def.category === 'active' &&
      (isExplicitQualityTarget ||
        (!isUnboundOrInvalidPoe2Summon &&
          (build.game === 'poe1' ||
            !def.isAuraOrBuff || (def.grants?.length ?? 0) > 1 || def.id === 'poe2_plaguebearer' ||
            isDamagingMineSkill ||
            (martialArtistOption(build, 'hollowBellsTriggerDps') &&
              isMartialArtistSkill(def, 'poe2_hollowfocus', 'HollowFocusPlayer')) ||
            (build.game === 'poe2' && Boolean(resolvePoe2MinionProfile(gemInst, def.minionBase))))))
    ) {
      if (def.grants?.length) {
        const lookup = (id: string) => getGemById(build.game, id, build.tree.treeVersion);
        const specialized = build.game === 'poe2' ? poisonSecondary(def) ?? getPoe2SecondaryGrantedEffect(def, lookup) : undefined;
        for (const effect of orderedActiveEffects(def, gemInst, lookup, specialized)) {
          const inst = effect.def.id === 'poe2_siegeballistaprojectileplayer' && def.id !== gemInst.gemId
            ? { ...gemInst, statSetIndex: 1 } : gemInst;
          socketedActives.push({ ...effect, inst, fromVaalGem: Boolean(effect.grant.baseEffectId) });
        }
        if (build.game === 'poe1') {
          for (const grant of def.grants.filter(g => g.support && !g.unsupported)) {
            // The mirage calculation in offenceCostAndScaling already
            // applies the level-scaled General's Cry support penalty.
            if (grant.effectId === 'GeneralsCrySupport') continue;
            const support = grantDefinition(def, grant, lookup);
            if (support) supportCandidates.push({ gem: support, instance: gemInst, enabled: true });
          }
        }
        continue;
      }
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
          // Legacy synthetic definitions have no upstream grant flags.
          const hasGlobalBuff = (effect: GemDefinition) => effect.tags.some(tag => /^(aura|buff)$/i.test(tag)) ||
            effect.skillTypes?.some(type => /^(aura|buff|guard)$/i.test(type));
          const hasVaalGlobalEffect = hasGlobalBuff(def);
          const enableVaal = gemInst.enableGlobal1 !== false || !hasVaalGlobalEffect;
          const enableBase = gemInst.enableGlobal2 !== false;
          if (enableVaal) {
            socketedActives.push({ inst: gemInst, def, fromVaalGem: true });
          }
          if (enableBase || !enableVaal) {
            socketedActives.push({ inst: gemInst, def: baseDef, fromVaalGem: true });
          }
          continue;
        }
      }
      socketedActives.push({ inst: gemInst, def });
      if (build.game === 'poe1' && def.id === 'poe1_autoexertion') {
        const support = getGemById('poe1', 'poe1_supportautoexertion');
        if (support) supportCandidates.push({ gem: support, instance: gemInst, enabled: true });
      }
      if (build.game === 'poe1' && def.id === 'poe1_spellslinger') {
        const ssSupport = getGemById('poe1', 'poe1_supportspellslinger');
        if (ssSupport) {
          supportCandidates.push({ gem: ssSupport, instance: gemInst, enabled: true });
        }
      }
      const secondary = poisonSecondary(def) ?? getPoe2SecondaryGrantedEffect(def, (id) => getGemById(build.game, id));
      if (secondary) {
        const secondaryInst = secondary.id === 'poe2_defaultunarmedattack'
          ? { ...gemInst, level: 1, quality: 0, fromItem: true }
          : secondary.id === 'poe2_siegeballistaprojectileplayer' && def.id !== gemInst.gemId
            ? { ...gemInst, statSetIndex: 1 }
            : gemInst;
        socketedActives.push({ inst: secondaryInst, def: secondary });
      }
    } else if (def.category === 'support') {
      supportCandidates.push({ gem: def, instance: gemInst, enabled: true });
      // Secondary effects occupy their own active-skill index.
      if (build.game === 'poe1') {
        if (def.grants?.length) {
          for (const effect of orderedActiveEffects(def, gemInst, id => getGemById('poe1', id))) {
            socketedActives.push({ ...effect, supportInstanceId: gemInst.instanceId });
          }
          continue;
        }
        const grantedActiveId = poe1SupportGrantedActives[def.id];
        const grantedDef = grantedActiveId ? getGemById('poe1', grantedActiveId) : undefined;
        if (grantedDef) {
          socketedActives.push({ inst: gemInst, def: grantedDef, supportInstanceId: gemInst.instanceId });
        }
      }
    }
  }

  const lookup = (id: string) => getGemById(build.game, id);
  const poe2MetaResolution = build.game === 'poe2'
    ? resolvePoe2MetaGemGroup(mainGroup, lookup, options.energyContext)
    : null;
  const activeCandidates: ActiveCandidate[] = build.game === 'poe2'
    ? enumerateGroupActiveSkills(build.game, mainGroup, lookup, options.resolveLevel, socketedActives)
    : socketedActives;
  const effectiveActiveCandidates: ActiveCandidate[] =
    poe2MetaResolution?.isMetaGroup && poe2MetaResolution.payloadActives.length > 0
      ? poe2MetaResolution.payloadActives.map(entry => activeCandidates.find(candidate =>
          candidate.inst.instanceId === entry.inst.instanceId && candidate.def.id === entry.def.id) ?? entry)
      : activeCandidates;

  const pickIdx = Math.max(
    0,
    Math.min(effectiveActiveCandidates.length - 1, (mainGroup.mainActiveSkillIndex ?? 1) - 1),
  );
  let primary = effectiveActiveCandidates[pickIdx];
  if (
    build.game === 'poe2' &&
    !(mainGroup.mainActiveSkillIndex && mainGroup.mainActiveSkillIndex > 1) &&
    primary &&
    primary.def.id !== 'poe2_unloadammoplayer' &&
    /AmmoPlayer$/i.test(primary.inst.gemId)
  ) {
    const { instanceId, gemId } = primary.inst;
    const rawLower = gemId.toLowerCase();
    primary = effectiveActiveCandidates.find(
      (c) =>
        c.inst.instanceId === instanceId &&
        (c.def.id.toLowerCase() === rawLower ||
          c.def.altIds?.some((a) => a.toLowerCase() === rawLower || /AmmoPlayer$/i.test(a))) &&
        c.def.hit === false,
    ) ?? primary;
  }
  return { activeCandidates, supportCandidates, poe2MetaResolution, effectiveActiveCandidates, primary };
}

const qualityTemplates = new Map<string, Mod[]>();

export function resolveActiveSkill(input: ActiveSkillResolutionInput): ActiveSkillResolutionResult {
  const { baseBuses, build, mainGroup, squireBridgedSupports, uniqueGearResult, _defence } = input;
  let activeDef: GemDefinition | undefined;
  let activeBaseLevel = 20;
  let activeLevel = 20;
  let activeQuality = 0;
  let activeCount = 1;
  const skillDb = baseBuses.playerDb.clone();
  skillDb.separateInheritedDamageMultipliers();
  const groupEnemyDb = baseBuses.enemyDb.clone();
  const groupMinionDb = baseBuses.minionDb.clone();
  if (build.game === 'poe2') {
    evaluatePoe2AlternateQualityBuffs(build.skills, build.activeWeaponSet, skillDb, groupEnemyDb,
      (id) => getGemById('poe2', id));
  }

  primePoe2ArmourBreakConditions(build, skillDb, groupEnemyDb);
  if (build.game === 'poe2') {
    // Unlike PoE 1's attack-only Intimidate, PoB 2 applies its enemy damage
    // taken modifier to every damage source, including spells and ailments.
    const intimidation = groupEnemyDb.calcStat('DamageTaken', ModFlag.Attack).sources.reduce((sum, mod) =>
      sum + (matchesModSource(mod, 'mech:poe2.intimidated', 'Intimidated') && mod.type === 'INC' && typeof mod.value === 'number' ? mod.value : 0), 0);
    if (intimidation !== 0) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: intimidation,
        flags: 0, keywordFlags: 0, sourceId: 'mech:poe2.intimidated_scope', source: 'PoE 2 Intimidated scope' });
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: -intimidation,
        flags: ModFlag.Attack, keywordFlags: 0, sourceId: 'mech:poe2.intimidated_scope', source: 'PoE 2 Intimidated scope' });
    } else if (build.config.rawInputs?.conditionEnemyIntimidated &&
        build.config.enemyIntimidated === undefined &&
        !groupEnemyDb.flag('EnemyIntimidated')) {
      groupEnemyDb.addMod({ name: 'DamageTaken', type: 'INC', value: 10,
        flags: 0, keywordFlags: 0, sourceId: 'mech:poe2.intimidated_scope', source: 'PoE 2 Intimidated scope' });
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
          if (matchesModSource(mod, 'mech:poe1.infernal_cry', 'Skill: Infernal Cry') && mod.type === 'BASE' && typeof mod.value === 'number') {
            mods[index] = { ...mod, value: Math.floor(mod.value * 25 / 20) };
          }
        }
      }
    }
    if (build.config.rawInputs?.buffConvergence !== true && build.config.rawInputs?.conditionConvergence !== true) {
      for (const [, mods] of skillDb.entriesByPrefix('ElementalDamage')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (matchesModSource(mods[index]!, 'mech:poe1.heart_of_destruction', 'Ascendancy: Heart of Destruction')) mods.splice(index, 1);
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
    if (ashMods.some(mod => mod.sourceId != null
        ? mod.sourceId.startsWith('mech:poe1.covered_in_ash:')
        : /Covered in Ash/i.test(mod.source) && mod.source !== 'Covered in Ash')) {
      for (const [, mods] of groupEnemyDb.entriesByPrefix('FireDamageTaken')) {
        for (let index = mods.length - 1; index >= 0; index--) {
          if (matchesModSource(mods[index]!, 'mech:poe1.covered_in_ash', 'Covered in Ash')) mods.splice(index, 1);
        }
      }
    }
    // Modern PoE 1 bosses do not reduce Temporal Chains debuff expiration.
    for (const [, mods] of groupEnemyDb.entriesByPrefix('BuffExpireFaster')) {
      for (let index = mods.length - 1; index >= 0; index--) {
        if (matchesModSource(mods[index]!, 'mech:poe1.temporal_chains_boss', 'Temporal Chains (Boss Curse Effect)')) mods.splice(index, 1);
      }
    }
    const enabledDefinitions = build.skills.filter(group => group.enabled).flatMap(group =>
      group.gems.filter(gem => gem.enabled).map(gem => getGemById('poe1', gem.gemId)));
    if (enabledDefinitions.some(def => def?.name.en === 'Pride')) skillDb.setCondition('AffectedByPride', true);
    primePoe1GolemCounts(build, skillDb);
    const haveMinionSkill = enabledDefinitions.some(def => def &&
      (def.minionBase || def.skillTypes?.some(type => /^(CreatesMinion|Minion)$/i.test(type))));
    if (haveMinionSkill && build.config.rawInputs?.conditionUsedMinionSkillRecently !== false) {
      skillDb.setCondition('UsedMinionSkillRecently', true);
      groupMinionDb.setCondition('UsedMinionSkillRecently', true);
    }
    const haveTotemSkill = enabledDefinitions.some(def => def &&
      (def.tags.some(tag => /totem/i.test(tag)) || def.skillTypes?.some(type => /Summons(?:Attack)?Totem/i.test(type))));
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
    mainGroup.slot && isSlotActiveForWeaponSet(mainGroup.slot, build.activeWeaponSet, build.game) && build.equipped[mainGroup.slot]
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
    const socketGroups = build.skills.filter(group => group.slot === mainGroup.slot);
    let sockCursor = 0;
    for (const group of socketGroups) {
      for (const gm of group.gems) {
        // CalcSetup.lua indexes every entry, including grants, before group filtering.
        if (gm.fromItem) { sockCursor++; continue; }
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
    sourceId?: string,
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
                if (def.id === 'poe2_ascendancyfulminatingconcoction' && qm.name === 'EnemyShockMagnitude' && overrideBaseCmods) {
                  matchingBase.value += v;
                  return null;
                }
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
          { game: build.game, sourceId },
        );
        if (build.game === 'poe1' && sourcePrefix === 'Support' && mirrorQualityToMinion) {
          injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, scaledQMods.filter((mod) =>
            (!mod.target || mod.target === 'skill') &&
            isMinionSupportCombatStat(mod.name, build.game)
          ).map((mod) => ({ ...mod, target: 'minion' as const })),
          `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`, { game: build.game });
        }
      }
    } else if (def.qualityStats) {
      for (const qs of def.qualityStats) {
        const val = Math.trunc(effectiveQuality * qs.perQuality);
        if (val !== 0) {
          // Older data only supplies a template. Compile its unit effect once per game.
          const key = `${build.game}:${qs.template}`;
          let unit = qualityTemplates.get(key);
          if (!unit) {
            unit = parseModLines([qs.template.replace('{v}', '1')], 'Quality', { game: build.game });
            qualityTemplates.set(key, unit);
          }
          const source = `${sourcePrefix}: ${def.name.en} (Q${effectiveQuality})`;
          routeModsToActorBuses(
            { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
            scaleParsedMods(unit, val).map(mod => ({ ...mod, source })),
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

  const { activeCandidates, supportCandidates, poe2MetaResolution, effectiveActiveCandidates, primary } =
    resolveGroupActiveCandidates(build, mainGroup, {
      targetActiveInstanceId: input.targetActiveInstanceId,
      resolveLevel: (def, inst) => inst.level + resolveGemBonuses(def, baseBuses.playerDb, socketedRules).levelBonus,
      energyContext: build.game === 'poe2' ? {
        db: baseBuses.playerDb, sources: input.energySources, solvedEnergy: input.solvedEnergy,
        movementSpeedMod: Math.max(0, baseBuses.playerDb.calcStat('MovementSpeed').total / 100),
        actionSpeedMod: calcActionSpeedMod(baseBuses.playerDb, build.game, 0, 0),
      } : undefined,
    });
  const supportInstances = new Set(supportCandidates.map(entry => entry.instance.instanceId));
  const addSupport = (instance: GemInstance, preScaledBySquire = false) => {
    if (!instance.enabled || supportInstances.has(instance.instanceId)) return;
    const gem = getGemById(build.game, instance.gemId);
    if (gem?.category !== 'support') return;
    supportInstances.add(instance.instanceId);
    supportCandidates.push({ gem, instance, enabled: true, preScaledBySquire });
  };
  for (const instance of siblingSupports(build, mainGroup, slotItem)) addSupport(instance);
  if (build.game === 'poe1' && mainGroup.slot === 'Body Armour' && build.equipped.Amulet &&
      build.items[build.equipped.Amulet] && skillDb.flag('AmuletSupportsBodyArmour')) {
    for (const group of build.skills) {
      if (!group.enabled || group.slot !== 'Amulet') continue;
      for (const instance of group.gems) addSupport(instance, true);
    }
  }
  if (mainGroup.slot === getWeaponSlotsForSet(build.activeWeaponSet).main) {
    for (const instance of squireBridgedSupports) addSupport(instance, true);
  }
  // Instantiate PoE 1 item-granted pseudo-link supports (`Socketed [Scope] Gems/Skills are Supported by Level X <Support>`).
  // Keep each item-granted support independent with its `requiredScope` and `fromItem: true` so:
  // 1. Scope filtering happens AFTER the real active skill (`mainActiveSkillIndex` / Vaal / delegation) is chosen.
  // 2. Effective (level, quality) comparison follows upstream PoB1 `CalcSetup.lua:440` (`addBestSupport`),
  //    never grafting physical gem quality or `+Level of Socketed Support Gems` onto an item-granted support.
  const parsedItemSupports =
    build.game === 'poe1' && slotItem && mainGroup.slot
      ? parseItemGrantedSupports(slotItem, mainGroup.slot)
      : [];
  if (build.game === 'poe1' && slotItem && mainGroup.slot) {
    for (const mod of skillDb.rawMods('SocketedTriggerSupport')) {
      if (mod.sourceSlot !== mainGroup.slot || typeof mod.value !== 'string') continue;
      const gem = getGemById('poe1', mod.value);
      if (gem?.category !== 'support') continue;
      parsedItemSupports.push({ slot: mainGroup.slot, itemName: slotItem.name, gem, level: 1,
        rawLine: slotItem.explicits[mod.sourceLine ?? -1] ?? mod.source });
    }
  }
  const itemSupportMetaByInstanceId = new Map<
    string,
    { slot: NonNullable<SkillGroup['slot']>; itemName: string; requiredScope?: string }
  >();
  if (parsedItemSupports.length > 0 && slotItem) {
    let itemSupSeq = 0;
    for (const parsed of parsedItemSupports) {
      const instanceId = `item_sup_${slotItem.id}_${parsed.gem.id}_${itemSupSeq++}`;
      itemSupportMetaByInstanceId.set(instanceId, {
        slot: parsed.slot,
        itemName: parsed.itemName,
        ...(parsed.requiredScope ? { requiredScope: parsed.requiredScope } : {}),
      });
      supportCandidates.push({
        gem: parsed.gem,
        instance: {
          instanceId,
          gemId: parsed.gem.id,
          level: parsed.level,
          quality: 0,
          enabled: true,
          fromItem: true,
        },
        enabled: true,
        preScaledBySquire: true,
        requiredScope: parsed.requiredScope,
      });
    }
  }

  let triggerAttackDef: GemDefinition | undefined;
  let chosenActiveInst: GemInstance | undefined;
  let resolvedPartStats: ReturnType<typeof resolveActiveSkillPartAndStats> | undefined;
  const compatibleSupportNames = new Set<string>();
  const supportEffectiveLevels = new Map<string, number>();
  let poe1SupportCostMultiplier = 1;
  let effectiveSkillTypeSet = new Set<string>();
  const appliedItemSupports: ItemGrantedSupportSummary[] = [];

  // Tree-granted supports (for example Tukohama) support attacks socketed in
  // the specified equipment slot, including when a disabled copy is present.
  if (build.game === 'poe1' && mainGroup.slot) {
    for (const [name] of skillDb.entriesByPrefix(`ExtraSupport:${mainGroup.slot}:`)) {
      const level = skillDb.sum('BASE', name);
      const supportName = name.slice(`ExtraSupport:${mainGroup.slot}:`.length);
      const definition = resolveGemFromPobRef('poe1', { nameSpec: supportName });
      if (level <= 0 || definition?.category !== 'support') continue;
      supportCandidates.push({
        gem: definition,
        enabled: true,
        requiredScope: 'attack',
        instance: {
          instanceId: `tree-support-${definition.id}`,
          gemId: definition.id,
          level,
          quality: 0,
          enabled: true,
          fromItem: true,
        },
      });
    }
  }

  if (effectiveActiveCandidates.length > 0 || (input.targetActiveInstanceId && activeCandidates.length > 0)) {
    let chosen = primary;
    if (input.targetActiveInstanceId) {
      const matchesTarget = (candidate: ActiveCandidate) => candidate.inst.instanceId === input.targetActiveInstanceId;
      chosen = effectiveActiveCandidates.find(matchesTarget) ?? activeCandidates.find(matchesTarget) ?? primary;
    }
    if (!chosen) {
      return {
        activeCount, activeDef, activeLevel, resolvedPartStats,
        effectiveSkillTypeSet, chosenActiveInst, activeQuality, skillDb,
        groupEnemyDb, groupMinionDb, activeBaseLevel, compatibleSupportNames,
        activeCandidates, socketedRules, consumeMatchingSocketBonus, poe1SupportCostMultiplier,
        supportCandidates, supportEffectiveLevels, triggerAttackDef, poe2MetaResolution, appliedItemSupports,
      };
    }
    if (martialArtistOption(build, 'hollowBellsTriggerDps') &&
        isMartialArtistSkill(chosen.def, 'poe2_hollowfocus', 'HollowFocusPlayer')) {
      chosen = { ...chosen, inst: { ...chosen.inst, skillPart: 2, statSetIndex: 2 } };
    }
    if (!input.targetActiveInstanceId &&
        build.game === 'poe1' && chosen.def.tags.some(tag => tag.toLowerCase() === 'aura') &&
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
    const delegatedId =
      SECONDARY_PAYLOAD_SKILL_ID[chosen.def.id] ??
      (build.game === 'poe2' ? resolveBoundPoe2SummonGemId(chosen.inst) : undefined);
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
    if (build.game === 'poe2' && supportsBanner(chosen.def)) {
      const legacy = enduringLegacy(mainGroup, skillDb);
      if (legacy) {
        for (const [name, value] of [['AreaOfEffect', legacy.areaMore], ['AuraEffect', legacy.auraMore]] as const) {
          skillDb.addMod({ name, value, type: 'MORE', source: 'Support: Enduring Legacy', flags: 0, keywordFlags: 0 });
        }
      }
    }
    activeBaseLevel = chosen.inst.level;

    // Two-pass PoB RPN SkillType compatibility filtering across linked supports.
    // Merge PoE 2 Meta wrapper `addedSkillTypes` (e.g. Spell Totem -> Totem/UsedByTotem/SummonsTotem)
    // BEFORE compatibility filtering so totem/meta supports like Urgent Totems III are accepted.
    const generalsCryExcludedTypes = new Set([
      'summonstotem', 'trapped', 'remotemined', 'hasreservation', 'vaal',
      'instant', 'spell', 'triggered', 'inbuilttrigger', 'ownercannotuse', 'cooldown',
    ]);
    const activeSkillTypesLower = (activeDef.skillTypes ?? []).map((type) => type.toLowerCase());
    const activeHasCooldown =
      activeSkillTypesLower.some((type) => generalsCryExcludedTypes.has(type)) ||
      (typeof activeDef.skillData?.cooldown === 'number' && activeDef.skillData.cooldown > 0);
    const usedByGeneralsCry = build.game === 'poe1' && activeDef.tags.some((tag) => tag.toLowerCase() === 'attack') &&
      (activeDef.modFlags & ModFlag.Melee) !== 0 &&
      !activeHasCooldown &&
      (activeDef.name.en === 'Blade Flurry' || (!activeDef.tags.some((tag) => tag.toLowerCase() === 'channelling') &&
      !activeSkillTypesLower.includes('channel'))) &&
      !!findPoe1GeneralsCry(build, mainGroup);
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
    const scopedSupportCandidates = supportCandidates.filter((entry) =>
      activeMatchesItemSupportScope(entry.requiredScope, activeDef!),
    );
    const supportResolution = resolveCompatibleSupports(
      supportCompatDef,
      activeDef.id === 'poe2_bloodbarrierplayer' ? [] : scopedSupportCandidates,
      { activeInstance: chosen.inst },
    );
    const squireMeta = poe2MetaResolution?.isSquireMeta ? poe2MetaResolution : undefined;
    const isSquirePayload = squireMeta?.payloadActives.some(({ inst }) => inst.instanceId === chosen.inst.instanceId);
    const isSquireSummon = squireMeta?.metaGem?.instanceId === chosen.inst.instanceId;
    if (isSquirePayload && squireMeta?.metaDef) {
      // Supports that modify the summon (such as Feeding Frenzy) also affect its attacks.
      const summonSupports = scopedSupportCandidates.filter(entry =>
        !supportResolution.compatible.includes(entry) &&
        entry.gem.requireSkillTypes?.some(type => /^(?:CreatesMinion|CreatesCompanion)$/i.test(type)));
      supportResolution.compatible.push(...resolveCompatibleSupports(squireMeta.metaDef, summonSupports, {
        activeInstance: squireMeta.metaGem,
      }).compatible);
    }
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
            if (matchesModSource(mods[i]!, 'mech:poe2.integrated_efficiency', 'Ascendancy: Integrated Efficiency')) mods.splice(i, 1);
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
          flags: 0, keywordFlags: 0, source: parsed.source, sourceId: parsed.sourceId, sourceNodeId: parsed.sourceNodeId });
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
    if (build.game === 'poe2' && poe2MetaResolution?.metaDef?.id === 'poe2_elementalinvocation' &&
      poe2MetaResolution.metaGem && skillDb.flag('GemlingQuality') &&
      poe2MetaResolution.payloadActives.some(payload => payload.inst.instanceId === chosen.inst.instanceId)) {
      const bonus = resolveGemBonuses(poe2MetaResolution.metaDef, skillDb, socketedRules);
      const quality = Math.max(0, poe2MetaResolution.metaGem.quality + bonus.qualityBonus);
      if (quality > 0) skillDb.addMod({ name: 'Damage', type: 'INC', value: quality,
        flags: 0, keywordFlags: 0, source: 'Elemental Invocation alternate quality' });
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
      skillTypeMap['SummonsTotem'] ||
      skillTypeMap['UsedByTotem'] ||
      effectiveSkillTypeSet.has('summonstotem') ||
      effectiveSkillTypeSet.has('totem') ||
      (activeDef.keywordFlags & KeywordFlag.Totem) !== 0
    ) {
      skillTypeMap['Totem'] = true;
      skillTypeMap['totem'] = true;
    }
    if (
      skillTypeMap['Retaliation'] ||
      effectiveSkillTypeSet.has('retaliation') ||
      activeDef.tags.some((t) => t.toLowerCase() === 'retaliation')
    ) {
      skillTypeMap['Retaliation'] = true;
      skillTypeMap['retaliation'] = true;
    }
    if (
      (chosen.grant?.vaal ?? Boolean(chosen.fromVaalGem && /^Vaal\s+/i.test(activeDef.name.en))) ||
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
        (chosen.grant?.vaal ?? Boolean(chosen.fromVaalGem && /^Vaal\s+/i.test(activeDef.name.en))) ||
        effectiveSkillTypeSet.has('vaal');
      const slotModSrc = `Item (${mainGroup.slot ?? 'Socketed'}): ${slotItem.name}`;
      const hasSlotMod = (
        statName: string,
        type: 'BASE' | 'INC' | 'MORE',
        val: number,
        flags: number,
        lifeCondition?: string,
      ): boolean =>
        skillDb.entriesByPrefix(statName).some(([, mods]) =>
          mods.some(
            (mod) =>
              mod.name === statName &&
              mod.type === type &&
              Number(mod.value) === val &&
              mod.flags === flags &&
              mod.source.includes(slotItem.name) &&
              (lifeCondition
                ? mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === lifeCondition)
                : !mod.tags?.some((tag) => tag.type === 'Condition')),
          ),
        );
      const addSlotModIfMissing = (
        statName: string,
        type: 'BASE' | 'INC' | 'MORE',
        val: number,
        flags: number,
        keywordFlags = 0,
        lifeCondition?: string,
      ) => {
        if (!hasSlotMod(statName, type, val, flags, lifeCondition)) {
          skillDb.addMod({
            name: statName,
            type,
            value: val,
            flags,
            keywordFlags,
            source: slotModSrc,
            ...(lifeCondition ? { tags: [{ type: 'Condition' as const, var: lifeCondition }] } : {}),
          });
        }
      };

      for (const rawLine of [...slotItem.implicits, ...slotItem.explicits]) {
        const line = normalizeStatLineToEn(rawLine.replace(/\{[^}]*\}/g, '').trim());
        let m = line.match(
          /^Socketed (?:(Vaal) )?(?:(Attacks|Spells)|(?:Gems|Skills)) deal (\d+)% (more|less) (Attack |Spell |Elemental |Physical |Chaos |Fire |Cold |Lightning |Area |Projectile )?Damage( over Time)?(?: while on (Low|Full) Life)?$/i,
        );
        if (m) {
          if (m[1] && !isVaalActive) continue;
          const directScope = (m[2] ?? '').toLowerCase();
          const val = (m[4]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[3]);
          const qual = (m[5] ?? '').trim().toLowerCase();
          const isDot = Boolean(m[6]);
          const lifeCondition = m[7] ? `${m[7].toLowerCase() === 'low' ? 'Low' : 'Full'}Life` : undefined;
          let statName = 'Damage';
          let mFlags = isDot ? ModFlag.Dot : 0;
          if (directScope === 'attacks') mFlags |= ModFlag.Attack;
          else if (directScope === 'spells') mFlags |= ModFlag.Spell;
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
          addSlotModIfMissing(statName, 'MORE', val, mFlags, 0, lifeCondition);
          continue;
        }
        m = line.match(/^Socketed (?:(Attacks|Spells)|(?:Gems|Skills)) have (\d+)% (more|less) (Attack and Cast|Attack|Cast) Speed$/i);
        if (m) {
          const val = (m[3]!.toLowerCase() === 'less' ? -1 : 1) * Number(m[2]);
          const kind = m[4]!.toLowerCase();
          if (kind === 'attack and cast' || kind === 'attack') {
            addSlotModIfMissing('Speed', 'MORE', val, ModFlag.Attack);
          }
          if (kind === 'attack and cast' || kind === 'cast') {
            addSlotModIfMissing('Speed', 'MORE', val, ModFlag.Spell);
          }
          continue;
        }
        // Essence of Horror (`+3.5% Critical Strike Chance` without `to`) + Shaper/Elder (`Socketed Attacks/Spells have +X% to Critical Strike Chance`)
        m = line.match(/^Socketed (?:(Attacks|Spells)|(?:(Attack|Spell) )?(?:Gems|Skills)) have \+(\d+(?:\.\d+)?)% (?:to )?Critical Strike Chance$/i);
        if (m) {
          const scope = (m[1] ?? m[2] ?? '').toLowerCase();
          const flags = scope.startsWith('attack') ? ModFlag.Attack : scope.startsWith('spell') ? ModFlag.Spell : 0;
          addSlotModIfMissing('BaseCritChance', 'BASE', Number(m[3]), flags);
          continue;
        }
        m = line.match(/^Socketed (?:(Attacks|Spells)|(?:(Attack|Spell) )?(?:Gems|Skills)) have \+(\d+)% to Critical Strike Multiplier$/i);
        if (m) {
          const scope = (m[1] ?? m[2] ?? '').toLowerCase();
          const flags = scope.startsWith('attack') ? ModFlag.Attack : scope.startsWith('spell') ? ModFlag.Spell : 0;
          addSlotModIfMissing('CritMultiplier', 'BASE', Number(m[3]), flags);
          continue;
        }
        // Shaper/Elder hybrid speed, crit, AoE, and damage (`Socketed Gems/Attacks/Spells have/deal X% increased ...`)
        m = line.match(
          /^Socketed (?:(Attacks|Spells)|(?:(Attack|Spell|Vaal) )?(?:Gems|Skills)) (?:have|deal|gain) (\d+)% increased (Attack and Cast Speed|Attack Speed|Cast Speed|Critical Strike Chance|Area of Effect|Projectile Speed|Damage over Time|(?:Attack |Spell |Elemental |Physical |Chaos |Fire |Cold |Lightning |Area |Projectile |Trap |Mine )?Damage)$/i,
        );
        if (m) {
          const scope = (m[1] ?? m[2] ?? '').toLowerCase();
          if (scope === 'vaal' && !isVaalActive) continue;
          const scopeFlags = scope.startsWith('attack') ? ModFlag.Attack : scope.startsWith('spell') ? ModFlag.Spell : 0;
          const val = Number(m[3]);
          const target = m[4]!.toLowerCase();
          if (target === 'attack and cast speed') {
            addSlotModIfMissing('Speed', 'INC', val, ModFlag.Attack);
            addSlotModIfMissing('Speed', 'INC', val, ModFlag.Spell);
          } else if (target === 'attack speed') {
            addSlotModIfMissing('Speed', 'INC', val, ModFlag.Attack);
          } else if (target === 'cast speed') {
            addSlotModIfMissing('Speed', 'INC', val, ModFlag.Spell);
          } else if (target === 'critical strike chance') {
            addSlotModIfMissing('CritChance', 'INC', val, scopeFlags);
          } else if (target === 'area of effect') {
            addSlotModIfMissing('AreaOfEffect', 'INC', val, scopeFlags);
          } else if (target === 'projectile speed') {
            addSlotModIfMissing('ProjectileSpeed', 'INC', val, scopeFlags);
          } else if (target === 'damage over time') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags | ModFlag.Dot);
          } else if (target === 'projectile damage') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags | ModFlag.Projectile);
          } else if (target === 'area damage') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags | ModFlag.Area);
          } else if (target === 'attack damage') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags | ModFlag.Attack);
          } else if (target === 'spell damage') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags | ModFlag.Spell);
          } else if (target === 'trap damage') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags, KeywordFlag.Trap);
          } else if (target === 'mine damage') {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags, KeywordFlag.Mine);
          } else if (target === 'elemental damage') {
            addSlotModIfMissing('ElementalDamage', 'INC', val, scopeFlags);
          } else if (target === 'physical damage') {
            addSlotModIfMissing('PhysicalDamage', 'INC', val, scopeFlags);
          } else if (target === 'fire damage') {
            addSlotModIfMissing('FireDamage', 'INC', val, scopeFlags);
          } else if (target === 'cold damage') {
            addSlotModIfMissing('ColdDamage', 'INC', val, scopeFlags);
          } else if (target === 'lightning damage') {
            addSlotModIfMissing('LightningDamage', 'INC', val, scopeFlags);
          } else if (target === 'chaos damage') {
            addSlotModIfMissing('ChaosDamage', 'INC', val, scopeFlags);
          } else {
            addSlotModIfMissing('Damage', 'INC', val, scopeFlags);
          }
          continue;
        }
        // Essence of Hysteria Gloves (`Socketed Gems deal 175 to 225 extra Fire Damage`)
        m = line.match(/^Socketed (?:Gems|Skills) deal (\d+) to (\d+) extra (Fire|Cold|Lightning|Chaos|Physical) Damage$/i);
        if (m) {
          const el = m[3]!.charAt(0).toUpperCase() + m[3]!.slice(1).toLowerCase();
          addSlotModIfMissing(`${el}Min`, 'BASE', Number(m[1]), 0);
          addSlotModIfMissing(`${el}Max`, 'BASE', Number(m[2]), 0);
          continue;
        }
        if (/^Socketed (?:Gems|Skills) deal Double Damage$/i.test(line)) {
          addSlotModIfMissing('DoubleDamageChance', 'BASE', 100, 0);
        }
      }
    }
    const existingCtx = skillDb.getEvalContext();
    const enrichedCtx = {
      ...existingCtx,
      skillName: activeDef.name.en,
      skillId: activeDef.id,
      skillPart: resolveActiveSkillPartAndStats(activeDef, chosen.inst, mainGroup, activeLevel, { activeEffectId: chosen.grant?.effectId }).partIndex,
      skillNameAliases: activeDef.name.en.includes(' of ') ? [activeDef.name.en.split(' of ')[0]!] : [],
      skillTypes: build.game === 'poe2' ? skillTypeMap : { ...(existingCtx.skillTypes ?? {}), ...skillTypeMap },
      ...(mainGroup.slot ? { socketedIn: mainGroup.slot } : {}),
    };
    skillDb.setEvalContext(enrichedCtx);
    const monsterTypes = build.game === 'poe1' ? poe1SelectedMinionSkillTypes(chosen.inst) : undefined;
    groupMinionDb.setEvalContext(monsterTypes ? {
      ...enrichedCtx,
      skillTypes: Object.fromEntries(monsterTypes.flatMap(type => [[type, true], [type.toLowerCase(), true]])),
    } : enrichedCtx);

    let empowerLevelBonus = 0;
    let enhanceQualityBonus = 0;
    let awakenedSupActiveLevelBonus = 0;
    let spellTotemEffLevel: number | undefined;
    const gemcraftNonExceptionalBonus = Math.round(
      baseBuses.playerDb.sum('BASE', 'GemLevelSup:non-exceptional'),
    );

    // Resolve effective (level, quality) independently for every compatible support source
    // (physical gem vs item/tree-granted `fromItem` support) and pick ONE complete winning source
    // per support id (`level` desc, tie-break `quality` desc; Awakened supersedes base), matching
    // upstream PoB1 `CalcSetup.lua:440` (`addBestSupport`).
    interface ResolvedSupportChoice {
      supEntry: (typeof supportResolution.compatible)[number];
      def: GemDefinition;
      lower: string;
      effSupLevel: number;
      effSupQuality: number;
    }
    const resolvedCompatibleSupports: ResolvedSupportChoice[] = [];
    for (const supEntry of supportResolution.compatible) {
      const def = supEntry.gem as GemDefinition;
      const gemInst = supEntry.instance;
      const lower = def.name.en.trim().toLowerCase().replace(/\s+support$/i, '');
      const isSquireBridged = Boolean(
        (supEntry as { preScaledBySquire?: boolean }).preScaledBySquire,
      );
      if (gemInst.fromItem) {
        // Item-granted / tree-granted pseudo-link supports have fixed level and 0 quality:
        // they never receive socketed or global +Level/+Quality or Dialla's socket bonuses.
        resolvedCompatibleSupports.push({
          supEntry,
          def,
          lower,
          effSupLevel: Math.min(40, Math.max(1, gemInst.level)),
          effSupQuality: 0,
        });
        continue;
      }
      const supSock = isSquireBridged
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
      const effSupQuality = gemInst.quality + supBonus.qualityBonus + supSock.diallaQualBonus + supSock.qualBonus;
      resolvedCompatibleSupports.push({ supEntry, def, lower, effSupLevel, effSupQuality });
    }

    const bestSupports = selectBestSupportChoices(resolvedCompatibleSupports);

    const winningInstanceIds = new Set(bestSupports.map((b) => b.supEntry.instance.instanceId));
    const compatibleInstanceIds = new Set(
      supportResolution.compatible.map((c) => c.instance.instanceId),
    );
    for (const [instId, meta] of itemSupportMetaByInstanceId.entries()) {
      const cand = supportCandidates.find((c) => c.instance.instanceId === instId);
      if (!cand) continue;
      const isScopeOk = activeMatchesItemSupportScope(meta.requiredScope, activeDef!);
      const isWinner = winningInstanceIds.has(instId);
      const isCompat = compatibleInstanceIds.has(instId);
      appliedItemSupports.push({
        gemId: cand.gem.id,
        name: cand.gem.name,
        level: cand.instance.level,
        slot: meta.slot,
        itemName: meta.itemName,
        ...(meta.requiredScope ? { requiredScope: meta.requiredScope } : {}),
        applied: isWinner,
        ...(!isWinner
          ? {
              inactiveReason: !isScopeOk
                ? ('scope' as const)
                : isCompat
                  ? ('higher_socketed' as const)
                  : ('incompatible' as const),
            }
          : {}),
      });
    }

    // PoB rounds explicit minion modifiers on the actor separately from
    // ordinary supports on its attack. Defer the latter until the actor is complete.
    const minionSkillMods = build.game === 'poe1' && chosen.def.minionBase ? new ModDB() : undefined;
    for (const { supEntry, def, lower, effSupLevel, effSupQuality } of bestSupports) {
      const parent = getGemById(build.game, supEntry.instance.gemId);
      const supportGrant = parent?.grants?.find(g => g.support && (g.origin === 'primary' ||
        g.effect?.id === def.id || def.altIds?.includes(g.effectId)));
      const supportSourceId = grantSourceId(supEntry.instance, supportGrant?.slot);
      const activeIsAttackForSup = (chosen.def.modFlags & ModFlag.Attack) !== 0;
      const activeIsSpellForSup = (chosen.def.modFlags & ModFlag.Spell) !== 0 ||
        (!activeIsAttackForSup && chosen.def.tags.some(t => t.toLowerCase() === 'spell'));
      supportEffectiveLevels.set(def.id, effSupLevel);
      if (build.game === 'poe1') {
        // These supports waive costs only for the winning, compatible link.
        if (def.skillData?.triggeredByTemporalMirage || def.compiledMods?.some(mod => mod.name === 'triggeredByMjolner')) {
          skillDb.addMod({ name: 'HasNoCost', type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
            source: def.name.en, sourceId: supportSourceId });
        }
        const levelData = resolveGemLevelEntry(def, effSupLevel)?.skillData;
        const multiplier = levelData?.manaMultiplier ?? def.skillData?.manaMultiplier;
        poe1SupportCostMultiplier *= Number(levelData?.supportCostMultiplier ?? def.skillData?.supportCostMultiplier ??
          (typeof multiplier === 'number' ? 1 + multiplier / 100 : poe1CostMultiplier(def.id, effSupLevel)));
      }
      compatibleSupportNames.add(lower);
      if (lower === 'spell totem' || lower === 'ballista totem') {
        spellTotemEffLevel = effSupLevel;
        if (build.game === 'poe1') effectiveSkillTypeSet.add('totem');
      }

      // Eclipse and PoE 2 mastery / Uhtred lineage supports grant level and quality via the same compiled stats.
      const uhtredRequiredOtherSupports =
        def.id === 'poe2_uhtredexodussupport'
          ? 0
          : def.id === 'poe2_uhtredomensupport'
            ? 1
            : def.id === 'poe2_uhtredaugurysupport'
              ? 2
              : undefined;
      const uhtredCountSatisfied =
        uhtredRequiredOtherSupports === undefined || bestSupports.length - 1 === uhtredRequiredOtherSupports;
      // CalcActiveSkill.getSourceGemPropertyInfo requires gemData. An item-granted
      // action can take ordinary supports and global levels, but is not a socketed gem.
      const hasSourceGem = build.game === 'poe2' && !chosen.inst.fromItem && !chosen.def.skillData?.fromItem;
      if ((hasSourceGem || def.id === 'poe1_supporteclipse' ||
          (build.game === 'poe1' && def.skillData?.auraCannotAffectSelf && !chosen.inst.fromItem)) && uhtredCountSatisfied) {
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
        applyGemQualityStats(def, effSupQuality, 'Support', 0, undefined,
          Boolean((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0), supportSourceId);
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
        applyGemQualityStats(def, effSupQuality, 'Support', 0, undefined, false, supportSourceId);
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
        applyGemQualityStats(def, effSupQuality, 'Support', 0, undefined, false, supportSourceId);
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
              const parsed = parseModLines(levelEntry.stats, `Support: ${def.name.en}`, { game: build.game });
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
      const itemMeta = itemSupportMetaByInstanceId.get(supEntry.instance.instanceId);
      const supSrc = itemMeta
        ? `Support: ${def.name.en} (${itemMeta.slot} Lv.${effSupLevel})`
        : supEntry.instance.fromItem
          ? `Support: ${def.name.en} (${mainGroup.slot ?? 'Item'} Lv.${effSupLevel})`
          : `Support: ${def.name.en}`;
      if (build.game === 'poe2' && !supCmods?.some((mod) => mod.name === 'SupportManaMultiplier')) {
        const manaMultiplier = levelEntry?.skillData?.manaMultiplier ?? def.skillData?.manaMultiplier;
        if (typeof manaMultiplier === 'number' && manaMultiplier !== 0) {
          skillDb.addMod({
            name: 'SupportManaMultiplier', type: 'MORE', value: manaMultiplier,
            flags: 0, keywordFlags: 0, source: supSrc,
          });
        }
      }

      const isCocSupport =
        lower === 'cast on critical strike' || lower === 'awakened cast on critical strike';
      if (build.game === 'poe1' &&
          (lower === 'cast while channelling' || lower === 'awakened cast while channelling') &&
          !effectiveSkillTypeSet.has('channel') && !effectiveSkillTypeSet.has('channelling')) {
        const interval = supCmods?.find(mod => mod.name === 'triggerTime')?.value;
        if (typeof interval === 'number') {
          skillDb.addMod({ name: 'CwcTriggerInterval', type: 'BASE', value: interval,
            flags: 0, keywordFlags: 0, source: supSrc });
        }
        skillDb.addMod({ name: 'Damage', type: 'MORE', value: -20,
          flags: 0, keywordFlags: 0, source: supSrc });
      }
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
        const adjustedSupCmods =
          build.game === 'poe2'
            ? baseAdjustedSupCmods.filter((cm) => {
                // These buffs belong to the global buff and companion collectors.
                if (cm.target === 'player' && (def.id === 'poe2_blazingcriticalsupport' || def.id === 'poe2_loyaltysupport' ||
                    /^poe2_refractionsupport(?:two)?$/.test(def.id))) return false;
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
                        (s.sourceId ? s.sourceId === supportSourceId : s.source === `Support Buff: ${def.name.en}`),
                    )
                ) {
                  return false;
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
        const dynamicAdjustedSupCmods = build.game === 'poe2'
          ? adjustedSupCmods.map(cm => resolveDynamicSupportModFlags(cm,
              activeIsAttackForSup, activeIsSpellForSup, def))
          : adjustedSupCmods;
        const globalPlayerSupport = def.id === 'poe1_supportinnervate' || def.id === 'poe1_supportcompanionship';
        const globalSupportSource = `Support Buff: ${def.name.en}`;
        const routedSupportMods = globalPlayerSupport ? dynamicAdjustedSupCmods.filter(mod =>
          mod.target !== 'player' || !skillDb.entriesByPrefix(mod.name).some(([name, mods]) => name === mod.name &&
            mods.some(existing => existing.sourceId ? existing.sourceId === supportSourceId : existing.source === globalSupportSource))) : dynamicAdjustedSupCmods;
        injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, routedSupportMods, supSrc, {
          game: build.game, sourceId: supportSourceId,
        });
        // Route skill-targeted support combat mods into groupMinionDb for minion active skills
        // (e.g. Controlled Destruction, Awakened Vicious Projectiles, Awakened Void Manipulation, Elemental Focus)
        const activeIsMinionForSup =
          Boolean(
            chosen.def.minionBase ||
              (build.game === 'poe2' && resolvePoe2MinionProfile(chosen.inst, chosen.def.minionBase)) ||
              (build.game === 'poe1' && chosen.def.id === 'poe1_raisespectre'),
          ) && ((chosen.def.modFlags & ModFlag.Attack) === 0 ||
            (build.game === 'poe1' && (chosen.grant ? Boolean(chosen.grant.baseEffectId && !chosen.grant.vaal) : chosen.inst.enableGlobal1 === false && chosen.inst.enableGlobal2 === true)));
        if (activeIsMinionForSup) {
          const explicitMinionStatNames = new Set(
            adjustedSupCmods.filter((cm) => cm.target === 'minion').map((cm) => cm.name),
          );
          const minionMirroredSupCmods = adjustedSupCmods
            .filter(
              (cm) =>
                (!cm.target || cm.target === 'skill') &&
                !explicitMinionStatNames.has(cm.name) &&
                isMinionSupportCombatStat(cm.name, build.game),
            )
            .map((cm) => ({ ...cm, target: 'minion' as const }));
          if (minionMirroredSupCmods.length > 0) {
            injectCompiledGemMods(skillDb, groupEnemyDb, minionSkillMods ?? groupMinionDb, minionMirroredSupCmods, supSrc, {
              game: build.game, sourceId: supportSourceId,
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
          parseModLines(effectiveStats, supSrc, { game: build.game }).map(mod =>
            build.game === 'poe2' ? resolveDynamicSupportModFlags(mod,
              activeIsAttackForSup, activeIsSpellForSup, def) : mod),
          { game: build.game },
        );
      }
      applyGemQualityStats(def, effSupQuality, 'Support', 0, supCmods,
        Boolean((chosen.def.minionBase || chosen.def.id === "poe1_raisespectre") && (chosen.def.modFlags & ModFlag.Attack) === 0), supportSourceId);
    }
    if (minionSkillMods) {
      groupMinionDb.separateInheritedDamageMultipliers();
      for (const [, mods] of minionSkillMods.entriesByPrefix('')) groupMinionDb.addMods(mods);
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
      chosen.inst.fromItem || isSupportGrantedActive || isSquirePayload
        ? { qualBonus: 0, diallaLevelBonus: 0, diallaQualBonus: 0 }
        : consumeMatchingSocketBonus(chosen.def, chosen.inst.instanceId);
    const boundPoe2SummonId =
      build.game === 'poe2' ? resolveBoundPoe2SummonGemId(chosen.inst) : undefined;
    const parentGem = build.game === 'poe2' ? getGemById(build.game, chosen.inst.gemId) : undefined;
    const defForBonus = boundPoe2SummonId
      ? activeDef
      : parentGem && parentGem.id !== chosen.def.id && parentGem.category === 'active'
        ? parentGem
        : chosen.fromVaalGem &&
      !chosen.def.tags.some((t) => t.toLowerCase() === 'vaal')
        ? { ...chosen.def, tags: [...chosen.def.tags, 'vaal'] }
        : chosen.def;
    const explicitCorrupted = (chosen.inst as { corrupted?: boolean }).corrupted;
    const activeIsCorrupted =
      explicitCorrupted !== undefined
        ? explicitCorrupted
        : Boolean(
            chosen.fromVaalGem ||
              (build.game === 'poe1' &&
                (chosen.inst.level >= 21 || chosen.inst.quality >= 21)) ||
              defForBonus.tags.some((t) => t.toLowerCase() === 'vaal') ||
              (build.game === 'poe1' &&
                socketedRules.some((r) => r.filterKey.split('+').includes('corrupted'))),
          );
    const squireEquipment = isSquirePayload || isSquireSummon ? resolveSquireEquipment(build) : undefined;
    const squireBonusDb = isSquirePayload && squireEquipment ? new ModDB() : undefined;
    if (squireEquipment && squireBonusDb) {
      squireBonusDb.addMods(squireEquipment.mods.filter(({ name }) => /^Gem(?:Level|Quality):/.test(name)));
    }
    const activeBonus = resolveGemBonuses(defForBonus, squireBonusDb ?? baseBuses.playerDb, isSquirePayload ? [] : socketedRules, {
      isCorrupted: activeIsCorrupted,
      ...(build.game === 'poe2' && /\b(?:acidic|poisonous|shattering) concoction\b/i.test(activeDef.name.en)
        ? { excludedLevelSource: `Item (${getWeaponSlotsForSet(build.activeWeaponSet).off}):` }
        : {}),
    });
    const prismBonus = isSquirePayload ? 0 :
      uniqueGearResult?.skillSpecificGemLevels[chosen.def.name.en.trim().toLowerCase()] ?? 0;
    // PoE 1: global `+N to Level of all Skill Gems` excludes item-granted skills (`fromItem`).
    // PoE 2: global `+N to Level of all ... Skills` applies to item-granted skills (e.g. Raise Shield,
    // Mace Strike, Sigil of Power) per upstream PoB2 `CalcActiveSkill.lua`; also resolve base level
    // from the granting item's `Grants Skill: Level N <SkillName>` line when the XML stores `level="1"`.
    const isPoe2ItemGranted =
      build.game === 'poe2' &&
      !chosen.inheritsGemLevel &&
      (Boolean(chosen.inst.fromItem) || Boolean(mainGroup.source?.startsWith('Item:')));
    const grantSourceItem = isPoe2ItemGranted ? resolvePoe2GrantSourceItem(build, mainGroup) : undefined;
    if (isPoe2ItemGranted) {
      const grantingItem = grantSourceItem ?? slotItem;
      if (grantingItem) {
        const targetSkillLower = activeDef.name.en.trim().toLowerCase();
        for (const rawLine of [...grantingItem.implicits, ...grantingItem.explicits]) {
          const clean = rawLine.replace(/\{[^}]*\}/g, '').trim();
          const mGrant = clean.match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i);
          if (mGrant && mGrant[2]!.trim().toLowerCase() === targetSkillLower) {
            const grantedLv = Number(mGrant[1]);
            if (Number.isFinite(grantedLv) && grantedLv >= 1) {
              activeBaseLevel = grantedLv;
            }
            break;
          }
        }
      }
      // Upstream PoB2 `CalcSetup.lua:675` (`getGrantedSkillLevel`): item-granted skill base level
      // is capped at the highest gem level whose levelRequirement <= characterLevel before `+Skill Level` mods.
      // Skills with zero level requirement (reqLevels [0, 0], e.g. Black Powder Blitz, Pinnacle of Power)
      // or fixed single-level requirements are never lowered by the standard 1..20 gem progression table.
      const reqMinLv = activeDef.reqLevels?.[0] ?? 0;
      const reqMaxLv = activeDef.reqLevels?.[1] ?? 0;
      const hasScalingLevelReq = reqMaxLv > 0 && reqMinLv !== reqMaxLv;
      if (hasScalingLevelReq && build.level > 0 && build.level < reqMaxLv && activeBaseLevel <= POE2_GEM_LEVEL_REQS.length) {
        let maxUsableLv = activeBaseLevel;
        while (maxUsableLv > 1 && (POE2_GEM_LEVEL_REQS[maxUsableLv - 1] ?? 0) > build.level) {
          maxUsableLv--;
        }
        activeBaseLevel = maxUsableLv;
      }
    }
    const isFixedLevelItemSkill =
      isSupportGrantedActive ||
      (build.game === 'poe1' && Boolean(chosen.inst.fromItem)) ||
      (isPoe2ItemGranted && isSingleLevelSkill(activeDef));
    // PoE 2 support grants inherit the parent's uncapped level with gear bonuses already applied.
    const effGemLevelBonus = isFixedLevelItemSkill || chosen.inheritsGemLevel
      ? 0
      : activeBonus.levelBonus + activeSock.diallaLevelBonus;
    const effExtraActiveLevels = isFixedLevelItemSkill || chosen.inheritsGemLevel
      ? 0
      : empowerLevelBonus + awakenedSupActiveLevelBonus + prismBonus;
    activeLevel = Math.min(
      40,
      Math.max(1, activeBaseLevel + effGemLevelBonus + effExtraActiveLevels),
    );
    const baseActiveQuality = isPoe2ItemGranted ? itemGrantedSkillQuality(grantSourceItem) : chosen.inst.quality;
    const effActiveQualityBonus = isFixedLevelItemSkill || isPoe2ItemGranted ? 0 : activeBonus.qualityBonus;
    const prePartQuality =
      baseActiveQuality + effActiveQualityBonus + enhanceQualityBonus + activeSock.diallaQualBonus + activeSock.qualBonus;
    const prePartIsTotem =
      effectiveSkillTypeSet.has('totem') || effectiveSkillTypeSet.has('summonsattacktotem');
    resolvedPartStats = resolveActiveSkillPartAndStats(activeDef, chosen.inst, mainGroup, activeLevel, {
      activeEffectId: chosen.grant?.effectId,
      enemyLevel: build.config.enemyLevel,
      ...(Number.isFinite(Number(build.config.rawInputs?.detonateDeadCorpseLife ?? build.config.rawInputs?.corpseLife)) &&
        Number(build.config.rawInputs?.detonateDeadCorpseLife ?? build.config.rawInputs?.corpseLife) > 0
        ? { corpseLife: Number(build.config.rawInputs?.detonateDeadCorpseLife ?? build.config.rawInputs?.corpseLife) } : {}),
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
    // A shared level table overrides the part's damage values but omits
    // constant part-only counters (for example, the selected Blade Vortex blades).
    if (build.game === 'poe1' && resolvedPartStats.selectedPart) {
      for (const mod of resolvedPartStats.selectedPart.compiledMods ?? []) {
        if (mod.type === 'BASE' && mod.name.startsWith('Multiplier:') &&
            !resolvedPartStats.compiledMods.some(existing => existing.name === mod.name)) {
          resolvedPartStats.compiledMods.push(mod);
        }
      }
    }
    const activeCmods = (
      (hasPartOverride || activeDef.id === 'poe2_radiance') && resolvedPartStats.compiledMods.length > 0
        ? resolvedPartStats.compiledMods
        : (chosenLevelEntry?.compiledMods ?? activeDef.compiledMods))?.map(identifyGrantLine).filter((mod) => {
        if (build.game === 'poe1' && (isReaperMinionPenalty(mod) || (mod.target === 'minion' &&
          mod.tags?.some(tag => tag.type === 'Condition' && tag.var === 'HolyRelicBoonActive')))) return false;
        if (mod.target !== 'player') return true;
        if (build.game === 'poe1' && bestSupports.some(({ def }) => def.skillData?.auraCannotAffectSelf)) return false;
        // The reservation effect never owns the activated buff's stats.
        if (chosen.grant?.reservationRef && !chosen.grant.global && chosen.def.grants?.some(g => g.global)) return false;
        if (chosen.grant && build.game === 'poe1') {
          const id = grantSourceId(chosen.inst, chosen.grant.slot);
          return !skillDb.entriesByPrefix(mod.name).some(([name, mods]) =>
            name === mod.name && mods.some(existing => existing.sourceId === id));
        }
        const source = `Aura/Buff: ${chosen.def.name.en}`;
        if (build.game === 'poe1') return !skillDb.calcStat(mod.name).sources.some(existing =>
          existing.source.toLowerCase().startsWith(source.toLowerCase()));
        return !['poe2_manatempest', 'poe2_manabattery', 'poe2_attrition'].includes(chosen.def.id) ||
          !skillDb.entriesByPrefix(mod.name).some(([name, mods]) => name === mod.name && mods.some(existing =>
            existing.source === source || existing.source.startsWith(`${source} (`)));
      })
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
      baseActiveQuality + effActiveQualityBonus + enhanceQualityBonus + activeSock.diallaQualBonus,
      'Skill',
      activeSock.qualBonus,
      activeCmods, false, grantSourceId(chosen.inst, chosen.grant?.slot),
    );
    if (build.game === 'poe2') {
      applyPoisonPart(build, activeDef, resolvedPartStats.partIndex, activeQuality, resolvedPartStats.skillData, skillDb, groupEnemyDb);
    }
    const skillSrc = `Skill: ${activeDef.name.en}`;
    if (activeCmods && activeCmods.length > 0) {
      const sourceId = grantSourceId(chosen.inst, chosen.grant?.slot);
      const dedupedActiveCmods = subtractInjectedEnemyMods(activeCmods, sourceId,
        groupEnemyDb.entriesByPrefix('').flatMap(([, mods]) => mods));
      if (build.game === 'poe2' && chosen.def.id === 'poe2_fallingthunder') {
        const chargeModIndex = dedupedActiveCmods.findIndex((cm) =>
          cm.name === 'Damage' && cm.type === 'MORE' && typeof cm.value === 'number' &&
          cm.tags?.some((t) => t.type === 'Multiplier' && t.var === 'RemovablePowerCharge'));
        const chargeMod = dedupedActiveCmods[chargeModIndex];
        const chargeDb = isSquirePayload ? groupMinionDb.createChild() : skillDb;
        if (isSquirePayload && squireEquipment) {
          for (const name of ['ConsumedPowerChargeEffect', 'Multiplier:ConsumedPowerChargeEffect']) {
            chargeDb.addMods(squireEquipment.mods.filter(mod => mod.name === name));
            chargeDb.addMods(skillDb.rawMods(name).filter(mod => mod.source.startsWith('Support: ') &&
              !groupMinionDb.rawMods(name).includes(mod)));
          }
        }
        const consumedEffect = Math.max(0, 1 + (chargeDb.sum('INC', 'ConsumedPowerChargeEffect') +
          chargeDb.sum('BASE', 'Multiplier:ConsumedPowerChargeEffect')) / 100);
        const qualityDamage = Math.max(0, activeQuality) * (/^0[._]/.test(build.tree.treeVersion) ? 1 : 1.5);
        // Merge the quality bonus with the projectile's base per-charge modifier.
        if (chargeMod && typeof chargeMod.value === 'number') {
          dedupedActiveCmods[chargeModIndex] = { ...chargeMod, value: (chargeMod.value + qualityDamage) * consumedEffect };
        } else if (isSquirePayload && resolvedPartStats.melee && qualityDamage > 0) {
          dedupedActiveCmods.push({
            name: 'Damage', type: 'MORE', value: qualityDamage * consumedEffect,
            flags: ModFlag.Melee, keywordFlags: 0, tags: [{ type: 'Multiplier', var: 'RemovablePowerCharge' }],
          });
        }
      }
      injectCompiledGemMods(skillDb, groupEnemyDb, groupMinionDb, dedupedActiveCmods, skillSrc, {
        game: build.game, sourceId,
      });
    } else {
      routeModsToActorBuses(
        { playerDb: skillDb, enemyDb: groupEnemyDb, minionDb: groupMinionDb },
        parseModLines(chosenEffectiveStats, skillSrc, { game: build.game }),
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
    if (squireEquipment && squireMeta?.metaDef && squireMeta.metaGem) {
      const bonus = resolveGemBonuses(squireMeta.metaDef, baseBuses.playerDb, socketedRules);
      const minionBase = resolveSquireAttack({
        build, meta: squireMeta, equipment: squireEquipment,
        level: Math.min(40, Math.max(1, squireMeta.metaGem.level + bonus.levelBonus)),
        quality: Math.max(0, squireMeta.metaGem.quality + bonus.qualityBonus),
        active: activeDef, activeLevel, part: resolvedPartStats, player: _defence,
        playerDb: baseBuses.playerDb, skillDb, minionDb: groupMinionDb,
      });
      // The summoner owns the wrapper, the minion profile owns the attack.
      // Preserve the original payload for support matching and skill selection.
      activeDef = { ...activeDef, modFlags: activeDef.modFlags & ~ModFlag.Attack, minionBase };
      triggerAttackDef = undefined;
    }
  }
  return {
    activeCount, activeDef, activeLevel, resolvedPartStats,
    effectiveSkillTypeSet, chosenActiveInst, activeQuality, skillDb,
    groupEnemyDb, groupMinionDb, activeBaseLevel, compatibleSupportNames,
    activeCandidates, socketedRules, consumeMatchingSocketBonus, poe1SupportCostMultiplier,
    supportCandidates, supportEffectiveLevels, triggerAttackDef, poe2MetaResolution, appliedItemSupports,
  };
}

/**
 * Computes the exact effective quality bonus (`effectiveQuality - baseQuality`) for EVERY
 * active gem instance across all skill groups by reusing `resolveActiveSkill` with an explicit
 * `targetActiveInstanceId` (never taking a `mainOffence` shortcut that could reflect a fallback
 * skill like Default Attack, and allowing targeted PoE 2 persistent buff/spirit skills such as
 * Ghost Dance and Grim Feast to evaluate their compatible supports).
 *
 * Because the calculation does not depend on `mainSkillGroupId` or `mainActiveSkillIndex`,
 * main-skill-switch invariance holds strictly by construction across all active gems (damage
 * skills, PoE 1 Auras, PoE 2 persistent buffs, The Squire, item-granted Enhance, and duplicate
 * quality supports).
 */
export function computeAllActiveGemQualityBonuses(input: {
  build: Build;
  baseBuses: ActorModBuses;
  defence: CalcDefenceOutput;
  squireBridgedSupports: GemInstance[];
  uniqueGearResult?: SpecialUniqueGearResult;
}): Record<string, number> {
  const { build, baseBuses, defence, squireBridgedSupports, uniqueGearResult } = input;
  const bonuses: Record<string, number> = {};

  for (const group of build.skills) {
    for (const gemInst of group.gems) {
      const def = getGemById(build.game, gemInst.gemId);
      if (!def || def.category !== 'active') continue;
      if (gemInst.fromItem) {
        bonuses[gemInst.instanceId] = 0;
        continue;
      }
      const evalGroup: SkillGroup = gemInst.enabled
        ? group
        : {
            ...group,
            gems: group.gems.map((g) =>
              g.instanceId === gemInst.instanceId ? { ...g, enabled: true } : g,
            ),
          };
      const resolved = resolveActiveSkill({
        baseBuses,
        build,
        mainGroup: evalGroup,
        squireBridgedSupports,
        uniqueGearResult,
        _defence: defence,
        targetActiveInstanceId: gemInst.instanceId,
      });
      if (resolved.chosenActiveInst?.instanceId === gemInst.instanceId) {
        bonuses[gemInst.instanceId] = Math.max(0, resolved.activeQuality - gemInst.quality);
      } else {
        bonuses[gemInst.instanceId] = Math.max(
          0,
          Math.round(baseBuses.playerDb.sum('BASE', 'GemQuality:all')),
        );
      }
    }
  }
  return bonuses;
}
