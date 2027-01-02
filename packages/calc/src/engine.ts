import { synthesizeUnmountedTreeSkillGroups } from './grantedSkills.js';
import { enumerateGroupActiveSkills } from './poe2/poe2SupportGrantedSkills.js';
// Setup evaluates seed → presence_preliminary → preCurse → effects.
// Resolve pools_conditions before defence_activation_offence. A changed
// ally signature restarts from the same immutable weapon-set seed.
import {
  getWeaponSlotsForSet,
  isPoe2SquireGem,
  isShieldItemType,
  ALL_WEAPON_SETS,
  ModFlag,
  type Build,
  type CalcOutput,
  type NodePowerDelta,
  type Mod,
  type GemDefinition,
  type PassiveNode,
  type WeaponSetId,
} from '@webpob/core';
import {
  getBaseItemStats, getGemById, getTreeForGame, getGemsForGame, getUniquesForGame,
  getClassesForGame, getRuleset, getGameRuntimeConstants, getLocaleOverlay, getPassiveMods,
  getStatMatcher, getTimelessJewelData, getPoe2RunesData, getOfficialPoe2SpectresPayload,
  getAllClusterNotables, listBaseItemsForGame,
} from '@webpob/data';
import { normalizeStatLineToPoe2En } from '@webpob/i18n';
import { isAllySummonGem, needsActiveGrant } from './skillGroupEligibility.js';
import { applyAllyPresenceOverrides, computeAllySummariesAndAggregates, summarizeAllyPresence } from './allySummary.js';
import { assembleCalcOutput, computeNodePowerWithRunner, isSkillRecoveryRow } from './calcBreakdown.js';
import { runCalcDefence, type CalcDefenceResult } from './calcDefence.js';
import { computeOffence, getMainSkillMinionBreakdownMeta, prepareTriggerActivation } from './calcOffence.js';
import { prepareCalcSetup, runCalcSetup, type CalcSetupResult } from './calcSetup.js';
import { normalizeApostrophes } from './calcSharedHelpers.js';
import { parseModLines } from './modParser.js';
import { sourceIds } from './modProvenance.js';
import { hasPoe2AdditionalWeaponSet } from './poe2/weaponSets.js';
import { setReservationDefaultWeaponSet } from './poe2/spiritReservation.js';
import {
  getEffectivePoe2SkillWeaponTypes,
  getPoe2SkillWeaponTypes,
  isPoe2GrenadeSkill,
  isPoe2MetaGemDefinition,
  matchesPoe2WeaponType,
  resolveEffectiveWeaponSetForSkill,
} from './multiPartAndMetaRuntime.js';

export {
canWieldTwoHandedMartialInOneHand,
canWieldWeaponInOneHand,
hasCantUseBodyArmour
} from './calcSharedHelpers.js';

function getMainSkillGroup(build: Build) {
  return build.skills.find(g => g.id === build.mainSkillGroupId) ?? build.skills.find(g => g.enabled);
}

function resolveBuildWeaponSet(inputBuild: Build, initialMainGroup = getMainSkillGroup(inputBuild)): WeaponSetId {
  let resolvedWeaponSet = resolveEffectiveWeaponSetForSkill(
    initialMainGroup,
    inputBuild.activeWeaponSet,
    inputBuild.game,
  );
  if (
    inputBuild.game === 'poe2' &&
    resolvedWeaponSet === inputBuild.activeWeaponSet &&
    initialMainGroup &&
    !initialMainGroup.gems.some(gem => gem.enabled && isPoe2SquireGem(gem)) &&
    !initialMainGroup.slot &&
    (!initialMainGroup.weaponSets || initialMainGroup.weaponSets.length !== 1)
  ) {
    // In PoE 2, non-Shapeshift Spells (e.g. Volcano) auto-swap away from an Animal Talisman set if the alternate set holds a non-Talisman weapon
    const activeCandidates = enumerateGroupActiveSkills('poe2', initialMainGroup, id => getGemById('poe2', id));
    const chosenActive = activeCandidates[Math.max(0, Math.min(activeCandidates.length - 1,
      (initialMainGroup.mainActiveSkillIndex ?? 1) - 1))];
    const chosenActiveInst = chosenActive?.inst;
    const mainActiveDef = chosenActive?.def;
    const isHumanSpell =
      mainActiveDef &&
      (mainActiveDef.tags.includes('spell') || (mainActiveDef.skillTypes ?? []).some((t) => t.toLowerCase() === 'spell')) &&
      !(mainActiveDef.skillTypes ?? []).some((t) => /^(?:shapeshift|bear|wolf|wyvern)$/i.test(t));
    const isAttackMain = Boolean(mainActiveDef && (mainActiveDef.modFlags & ModFlag.Attack) !== 0);
    const reqTalisman = Boolean(
      mainActiveDef &&
        ((mainActiveDef.modFlags & ModFlag.Talisman) !== 0 ||
          (mainActiveDef.skillTypes ?? []).some((t) => /^(?:shapeshift|bear|wolf|wyvern)$/i.test(t))),
    );
    const reqQuarterstaff = Boolean(
      isAttackMain &&
        mainActiveDef &&
        (getPoe2SkillWeaponTypes(mainActiveDef)?.every((type) => type === 'Staff') ||
          (mainActiveDef.modFlags & (ModFlag.Quarterstaff | ModFlag.Staff)) !== 0 ||
          (mainActiveDef.skillTypes ?? []).some((t) => /^quarterstaff$/i.test(t))),
    );
    const reqMaceOnly = Boolean(
      isAttackMain &&
        mainActiveDef &&
        (mainActiveDef.modFlags & ModFlag.Mace) !== 0 &&
        (mainActiveDef.modFlags & (ModFlag.Sword | ModFlag.Axe | ModFlag.Quarterstaff | ModFlag.Staff | ModFlag.Bow | ModFlag.Crossbow)) === 0 &&
        !/shield/i.test(mainActiveDef.name.en),
    );
    const isGrenadeMain = Boolean(mainActiveDef && isPoe2GrenadeSkill(mainActiveDef));
    const effectiveSkillWeapons = isAttackMain && mainActiveDef && mainActiveDef.id !== 'poe2_defaultunarmedattack'
      ? getPoe2SkillWeaponTypes(mainActiveDef, chosenActiveInst?.skillIdAttr) : undefined;
    const grenadeSetFlags = new Map<WeaponSetId, boolean>();
    const reqCrossbow = Boolean(
      isAttackMain &&
        mainActiveDef &&
        ((mainActiveDef.modFlags & ModFlag.Crossbow) !== 0 ||
          mainActiveDef.tags.includes('ammunition') ||
          isGrenadeMain ||
          (mainActiveDef.skillTypes ?? []).some((t) => /crossbow/i.test(t))),
    );
    const reqAmmo = Boolean(
      reqCrossbow &&
        mainActiveDef &&
        (mainActiveDef.tags.includes('ammunition') ||
          (mainActiveDef.skillTypes ?? []).some((t) => /crossbowammoskill/i.test(t))),
    );
    const reqDualWieldOnly = Boolean(
      isAttackMain &&
        mainActiveDef &&
        (chosenActiveInst?.skillIdAttr === 'MeleeMaceMacePlayer' ||
          chosenActiveInst?.skillIdAttr === 'PlayerDefaultMaceMace' ||
          ((mainActiveDef.skillTypes ?? []).some((t) => t.toLowerCase() === 'dualwieldonly') &&
            mainActiveDef.id !== 'poe2_playerdefault1hmace')),
    );
    const reqBothHands = Boolean(
      isAttackMain &&
        mainActiveDef &&
        (mainActiveDef.skillTypes ?? []).some((t) => t.toLowerCase() === 'requiresbothhands'),
    );
    const reqBow = Boolean(isAttackMain && mainActiveDef && (mainActiveDef.modFlags & ModFlag.Bow) !== 0);
    const isSetWeaponCompatible = (setId: WeaponSetId): boolean => {
      if (isGrenadeMain && !grenadeSetFlags.has(setId)) {
        // A weapon-set passive or equipped weapon can grant this flag only in one set.
        const candidate = { ...inputBuild, activeWeaponSet: setId };
        grenadeSetFlags.set(setId, runCalcSetup(candidate).db.flag('CanUseGrenadesWithAnyMartialWeapon'));
      }
      const canUseGrenadesWithAnyMartialWeapon = grenadeSetFlags.get(setId) ?? false;
      const candidateWeapons = mainActiveDef ? getEffectivePoe2SkillWeaponTypes(mainActiveDef, {
        skillId: chosenActiveInst?.skillIdAttr, canUseGrenadesWithAnyMartialWeapon,
      }) : undefined;
      const w1Slot = getWeaponSlotsForSet(setId).main;
      const w2Slot = getWeaponSlotsForSet(setId).off;
      const w1 = inputBuild.equipped[w1Slot] ? inputBuild.items[inputBuild.equipped[w1Slot]!] : undefined;
      const w2 = inputBuild.equipped[w2Slot] ? inputBuild.items[inputBuild.equipped[w2Slot]!] : undefined;
      const bn = (w1?.baseName ?? '').toLowerCase();
      const w1Stats = w1 ? (w1.weaponStats ?? getBaseItemStats(w1.baseName, 0, 'poe2')?.weapon) : undefined;
      const offHandBase = w2 && getBaseItemStats(w2.baseName, 0, 'poe2');
      const w2Stats = w2?.weaponStats ?? offHandBase?.weapon;
      const wt = w1Stats?.weaponType;
      const isDualWieldSet = Boolean(w1Stats && w2Stats);
      const w2Shield = Boolean(
        w2 &&
          ((w2.armourStats?.blockChance ?? 0) > 0 ||
            /\b(?:shield|buckler|targe)\b/i.test(w2.baseName) ||
            isShieldItemType(offHandBase?.itemType)),
      );
      if (reqDualWieldOnly && !isDualWieldSet) return false;
      if (reqBothHands && !isDualWieldSet && !w1Stats?.twoHanded) return false;
      if (isDualWieldSet && (reqDualWieldOnly || reqBothHands) && candidateWeapons?.length &&
        !candidateWeapons.some((t) => matchesPoe2WeaponType(t, { weaponStats: w2Stats, item: w2 }))) return false;
      if (reqTalisman) return Boolean(w1 && /\btalisman\b/i.test(bn));
      if (reqQuarterstaff) {
        const unarmedHollowPalm = !w1 && !w2;
        return Boolean(
          unarmedHollowPalm ||
            wt === 'Quarterstaff' ||
            wt === 'Staff' ||
            /\bquarterstaff\b/i.test(bn),
        );
      }
      if (reqMaceOnly) {
        if (candidateWeapons?.length) {
          return candidateWeapons.some((t) =>
            matchesPoe2WeaponType(t, { weaponStats: w1Stats, item: w1, usingShield: w2Shield, offHandBase }),
          );
        }
        return Boolean(wt === 'Mace' || /\b(?:mace|maul|club|hammer|greathammer)\b/i.test(bn));
      }
      if (reqCrossbow) {
        if (isGrenadeMain && canUseGrenadesWithAnyMartialWeapon && candidateWeapons?.length) {
          return candidateWeapons.some((t) =>
            matchesPoe2WeaponType(t, { weaponStats: w1Stats, item: w1, usingShield: w2Shield, offHandBase }),
          );
        }
        if (!(wt === 'Crossbow' || /\bcrossbow\b/i.test(bn))) return false;
        if (reqAmmo && w1) {
          const cannotAmmo = [...w1.implicits, ...w1.explicits].some((l) =>
            /Cannot load or fire Ammunition/i.test(l),
          );
          if (cannotAmmo) return false;
        }
        return true;
      }
      if (reqBow) return Boolean(wt === 'Bow' || /\bbow\b/i.test(bn));
      if (candidateWeapons?.length) {
        const mainOk = candidateWeapons.some((t) =>
          matchesPoe2WeaponType(t, { weaponStats: w1Stats, item: w1, usingShield: w2Shield, offHandBase }),
        );
        if (!mainOk) return false;
        return true;
      }
      return true;
    };
    const hasWeaponConstraint = Boolean(
      reqTalisman ||
        reqQuarterstaff ||
        reqMaceOnly ||
        reqCrossbow ||
        reqBow ||
        reqDualWieldOnly ||
        reqBothHands ||
        effectiveSkillWeapons?.length,
    );
    if (isHumanSpell || hasWeaponConstraint) {
      const curSlot = getWeaponSlotsForSet(resolvedWeaponSet).main;
      const curWep = inputBuild.items[inputBuild.equipped[curSlot] ?? ''];
      const hasAdditionalWeaponSet = hasPoe2AdditionalWeaponSet(inputBuild);
      const allowSet3 = inputBuild.activeWeaponSet === 3 || hasAdditionalWeaponSet;
      const availableSets = ALL_WEAPON_SETS.filter(set =>
        set !== resolvedWeaponSet &&
        (set !== 3 || allowSet3) &&
        (!initialMainGroup.weaponSets?.length || initialMainGroup.weaponSets.includes(set)),
      );
      for (const altSet of availableSets) {
        const altSlot = getWeaponSlotsForSet(altSet).main;
        const altWep = inputBuild.items[inputBuild.equipped[altSlot] ?? ''];
        if (isHumanSpell && curWep && /\btalisman\b/i.test(curWep.baseName) &&
            altWep && !/\btalisman\b/i.test(altWep.baseName)) {
          resolvedWeaponSet = altSet;
          break;
        }
        if (hasWeaponConstraint && !isSetWeaponCompatible(resolvedWeaponSet) && isSetWeaponCompatible(altSet)) {
          resolvedWeaponSet = altSet;
          break;
        }
      }
    }
  }
  return resolvedWeaponSet;
}

/** Calculate a PoE 1 or PoE 2 build, including detailed stats by default. */
export function calculateBuild(inputBuild: Build, { skipBreakdowns = false }: { skipBreakdowns?: boolean } = {}): CalcOutput {
  const initialMainGroup = getMainSkillGroup(inputBuild);
  const defaultSet = inputBuild.activeWeaponSet;
  const resolvedWeaponSet = resolveBuildWeaponSet(inputBuild, initialMainGroup);
  if (resolvedWeaponSet !== defaultSet) {
    // A selected granted pet cannot switch back to its source after the player swaps away.
    if (initialMainGroup?.gems.some(gem => gem.enabled && needsActiveGrant(initialMainGroup, gem) &&
      isAllySummonGem(inputBuild.game, getGemById(inputBuild.game, gem.gemId), gem))) {
      return calculateBuildSingleWeaponSet(inputBuild, defaultSet, skipBreakdowns);
    }
    const skillBuild = { ...inputBuild, activeWeaponSet: resolvedWeaponSet };
    // A shared skill forced to swap weapons leaves its planted Banner behind.
    // Keep the viewed set for defence and the Banner snapshot, while evaluating
    // offence on the compatible weapon set without leaking persistent supports.
    const forcedSwap = inputBuild.game === 'poe2' &&
      resolveEffectiveWeaponSetForSkill(initialMainGroup, defaultSet, inputBuild.game) === defaultSet;
    const defOut = calculateBuildSingleWeaponSet(inputBuild, defaultSet, skipBreakdowns);
    const offOut = calculateBuildSingleWeaponSet(skillBuild, defaultSet, skipBreakdowns, forcedSwap ? defaultSet : resolvedWeaponSet);
    const fromSkill = (row: CalcOutput['breakdowns'][number]) => row.category === 'offence' || isSkillRecoveryRow(row);
    return {
      ...defOut,
      defence: {
        ...defOut.defence,
        lifeLeechRate: offOut.defence.lifeLeechRate,
        manaLeechRate: offOut.defence.manaLeechRate,
        esLeechRate: offOut.defence.esLeechRate,
      },
      offence: offOut.offence,
      breakdowns: skipBreakdowns ? defOut.breakdowns : [
        ...offOut.breakdowns.filter(fromSkill),
        ...defOut.breakdowns.filter(row => !fromSkill(row)),
      ],
    };
  }
  return calculateBuildSingleWeaponSet(inputBuild, defaultSet, skipBreakdowns);
}

const poolConditions = ['LowMana', 'LowLife', 'FullLife'] as const;

// A reservation can flip a condition after the first pool estimate. Rebuild
// only when a pool modifier depends on a changed input. Never reuse a DB to
// which defence has already appended conversions or recovery modifiers.
export function evaluateDefencePhase(build: Build, checkpoint: () => CalcSetupResult) {
  let setup = checkpoint();
  let seen = 0;
  for (;;) {
    const { db } = setup;
    const signature = () => poolConditions.reduce((mask, name, i) =>
      db.getEvalContext().conditions[name] ? mask | (1 << i) : mask, 0);
    const before = signature();
    const def = runCalcDefence(build, setup);
    const after = signature();
    if (before === after) return { setup, def };
    const changed = (name?: string) => poolConditions.some((key, i) =>
      (key === name || 'On' + key === name) && ((before ^ after) & (1 << i)));
    const affected = ['Armour', 'Evasion', 'EnergyShield', 'Life', 'Mana', 'Spirit'].some(name =>
      db.rawMods(name).some(mod => changed(mod.condition?.var) ||
        mod.tags?.some(tag => tag.type === 'Condition' && (changed(tag.var) || tag.varList?.some(changed)))));
    if (!affected) return { setup, def };
    seen |= 1 << before;
    if (seen & (1 << after)) {
      setup.warnings.push({ code: 'pool_condition_cycle', message: {
        en: 'Resource conditions did not stabilize. Check your reservations.',
        zh: '资源状态无法稳定，请检查保留设置。', zhTw: '資源狀態無法穩定，請檢查保留設定。',
      } });
      return { setup, def };
    }
    setup = checkpoint();
    poolConditions.forEach((name, i) => setup.db.setCondition(name, Boolean(after & (1 << i))));
  }
}

function calculateBuildSingleWeaponSet(build: Build, defaultWeaponSet: WeaponSetId, skipBreakdowns: boolean,
  reservationSet = defaultWeaponSet): CalcOutput {
  const evaluate = prepareCalcSetup(build);
  build = evaluate.build;
  setReservationDefaultWeaponSet(build, reservationSet);
  const { setup, def } = evaluateDefencePhase(build, evaluate);
  return finishPreparedCalculation(build, setup, def, undefined, evaluate, defaultWeaponSet, skipBreakdowns);
}

function finishPreparedCalculation(build: Build, setup: CalcSetupResult, def: CalcDefenceResult,
  coverage?: CalcOutput['coverage'], evaluate?: ReturnType<typeof prepareCalcSetup>,
  defaultSet = build.activeWeaponSet, skipBreakdowns = false): CalcOutput {
  let life: number | undefined;
  const seen = new Set<string>();
  const signature = (presence: CalcSetupResult['allyPresence'], hp?: number) => JSON.stringify([
    presence.effectiveNearbyAllies, presence.allyInPresence, presence.hasCompanion, presence.companionInPresence, hp,
  ]);
  let allyBundle: ReturnType<typeof computeAllySummariesAndAggregates>;
  for (;;) {
    setup.activation = prepareTriggerActivation(build, setup, def, defaultSet, life);
    allyBundle = computeAllySummariesAndAggregates(build, setup, def);
    const detected = summarizeAllyPresence(build, allyBundle.allies, allyBundle.hasCompanionActive);
    const next = applyAllyPresenceOverrides(build, detected);
    const nextLife = build.game === 'poe1' && setup.db.sum('BASE', 'takenFromMinionBeforeYou') > 0
      ? allyBundle.allies.find(ally => ally.activeCount > 0 &&
        ally.supportGems.some(support => support.gemId === 'poe1_supportcompanionship') &&
        !getGemById('poe1', ally.gemId)?.skillTypes?.includes('MinionsAreUndamagable'))?.life
      : undefined;
    const current = signature(setup.allyPresence, life);
    const target = signature(next, nextLife);
    if (current === target) {
      setup.allyPresence = next;
      setup.activation = { ...setup.activation, presence: next };
      break;
    }
    seen.add(current);
    if (seen.has(target) || seen.size >= 6) {
      setup.warnings.push({ code: 'ally_presence_cycle', message: {
        en: 'Ally presence did not stabilize. Check your nearby ally settings.',
        zh: '友军数量无法稳定，请检查附近友军设置。', zhTw: '友軍數量無法穩定，請檢查附近友軍設定。',
      } });
      break;
    }
    const replay = evaluate ??= prepareCalcSetup(build);
    life = nextLife;
    ({ setup, def } = evaluateDefencePhase(build, () => replay(detected, life)));
    coverage = undefined;
  }
  const offence = computeOffence(
    build,
    setup.db,
    def.defence,
    setup.uniqueGearResult,
    setup.activePower,
    setup.auraMinionDb,
    setup.auraEnemyDb,
    setup.preUniqueRes,
    def.postUniqueRes,
    setup.expandPoe2LocalRunes,
    setup.activation,
  );
  const minion = build.game === 'poe2' ? getMainSkillMinionBreakdownMeta(offence) : undefined;
  if (minion?.minionDb.getEvalContext().stats.SquireGemLevel && (minion.flags & ModFlag.Projectile)) {
    const { minionDb, flags, kwFlags } = minion;
    const names = ['ProjectileCount', `ProjectileCount:${offence.mainSkillName.en.toLowerCase()}`];
    const extra = minionDb.sum('BASE', names, flags, kwFlags) +
      minionDb.sum('BASE', 'ExtraProjectileChance', flags, kwFlags) / 100;
    offence.projectileCount = minionDb.flag(['NoAdditionalProjectiles', 'SingleProjectile', 'AdditionalProjectilesAddChainsInstead'], flags, kwFlags)
      ? 1 : Math.max(1, Math.floor((1 + Math.max(0, extra)) * minionDb.more('ProjectileCount', flags, kwFlags)));
  }
  return assembleCalcOutput(build, setup, def, offence, coverage, allyBundle.allies, {
    alliesFullDps: allyBundle.alliesFullDps,
    alliesArmyDps: allyBundle.alliesArmyDps,
  }, skipBreakdowns);
}

// Only stats whose consumers are downstream of PoE 2 setup can be injected into a replay.
const replayableCustomStats = new Set([
  'Accuracy', 'AilmentThreshold', 'BleedingMagnitude', 'ChaosDamage', 'ColdDamage', 'CritChance',
  'CritDamageBonusInc', 'ElementalDamage', 'FireDamage', 'FreezeBuildup', 'LifeLeechAmount',
  'LightningDamage', 'ManaRegen', 'PhysicalDamage', 'PierceChance', 'PoisonMagnitude',
  'ProjectileSpeed', 'Speed', 'StunBuildup', 'StunThreshold', 'TerrainChainChance',
]);
const replayableCustomTypes = new Set<Mod['type']>(['BASE', 'INC', 'MORE', 'OVERRIDE']);
const customLineScope = /[:：{}]|^[•·●▪‣]|^-\s|^(?:#|\/\/|--)/;

function canReusePreparedSetupForCustomLines(lines: readonly string[], parsedMods: readonly Mod[], build: Build): boolean {
  const sourceLines = lines.filter(line => line.trim());
  const parsedLines = new Set(parsedMods.map(mod => mod.sourceLine));
  return sourceLines.length === parsedLines.size &&
    sourceLines.every((line, index) => !customLineScope.test(line.trim()) && parsedLines.has(index)) &&
    parsedMods.every(mod => replayableCustomStats.has(mod.name) && replayableCustomTypes.has(mod.type) &&
      typeof mod.value === 'number' && Number.isFinite(mod.value) && (!mod.target || mod.target === 'player') &&
      !mod.condition && !mod.tags?.length && !mod.actor) &&
    !Object.entries(build.config.rawInputs ?? {}).some(([key, value]) =>
      key.startsWith('__questMods') && typeof value === 'string' && value.split('\n').some(line => lines.includes(line)));
}

/** Evaluate each independent addition to the same custom configuration. */
export function evaluateCustomModLinesBatch(
  baseBuild: Build,
  entries: ReadonlyArray<{ id: string; lines: readonly string[] }>,
): { baseline: CalcOutput; outputs: Record<string, CalcOutput> } {
  const baseline = calculateBuild(baseBuild, { skipBreakdowns: true });
  const canReuse = baseBuild.game === 'poe2' && !customLineScope.test(baseBuild.config.customMods) &&
    resolveBuildWeaponSet(baseBuild) === baseBuild.activeWeaponSet;
  let checkpoint: ReturnType<typeof prepareCalcSetup> | undefined;
  const outputs = Object.fromEntries(entries.map(({ id, lines }) => {
    const customMods = lines.join('\n');
    if (canReuse) {
      const sourceLines = customMods.split(/\r?\n/);
      const normalized = sourceLines.map(normalizeApostrophes)
        .flatMap(line => normalizeStatLineToPoe2En(line, { target: 'import' }).split(/\r?\n/))
        .map(line => line.trim()).filter(Boolean);
      const parsedMods = parseModLines(normalized, 'Custom Config', { game: baseBuild.game, origin: { sourceId: sourceIds.custom } });
      if (normalized.length === sourceLines.filter(line => line.trim()).length &&
          normalized.every(line => !customLineScope.test(line)) &&
          canReusePreparedSetupForCustomLines(sourceLines, parsedMods, baseBuild)) {
        const prepared = checkpoint ??= prepareCalcSetup(baseBuild);
        const { build } = prepared;
        setReservationDefaultWeaponSet(build, build.activeWeaponSet);
        const evaluate = Object.assign((...args: Parameters<typeof prepared>) => {
          const setup = prepared(...args);
          setup.db.addMods(parsedMods.map(mod => ({ ...mod, source: 'Custom Modifiers' })));
          return setup;
        }, { build });
        const { setup, def } = evaluateDefencePhase(build, evaluate);
        return [id, finishPreparedCalculation(build, setup, def, undefined, evaluate, build.activeWeaponSet, true)];
      }
    }
    const candidate = { ...baseBuild, config: {
      ...baseBuild.config, customMods: [baseBuild.config.customMods, customMods].filter(Boolean).join('\n'),
    } };
    return [id, calculateBuild(candidate, { skipBreakdowns: true })];
  }));
  return { baseline, outputs };
}

/**
 * Simulates toggling a passive skill node (allocating shortest path or removing+pruning)
 * to compute live `NodePowerDelta` (`ΔDPS`, `ΔLife`, `ΔES`, `ΔEHP`) for tree hover tooltips.
 */
export function computeNodePower(
  build: Build,
  nodeId: number,
  baseline?: CalcOutput,
): NodePowerDelta {
  return computeNodePowerWithRunner(build, nodeId, calculateBuild, baseline);
}

// An explicit allowlist is intentional: new supports default to full calculation until their
// setup/reservation dependencies are audited. Display names here identify gem mechanics, not items.
const OFFENCE_ONLY_SUPPORTS = new Set([
  'added fire damage', 'added cold damage', 'added lightning damage', 'faster attacks',
  'faster casting', 'melee physical damage', 'controlled destruction', 'elemental focus',
  'increased critical strikes', 'increased critical damage', 'fire penetration',
  'cold penetration', 'lightning penetration', 'brutality', 'vicious projectiles',
]);

export function isOffenceOnlySupport(gem: GemDefinition): boolean {
  return gem.category === 'support' && !gem.isAuraOrBuff && !gem.spiritReservation &&
    !gem.manaReservationPct && !gem.manaReservationFlat &&
    OFFENCE_ONLY_SUPPORTS.has(gem.name.en.toLowerCase().replace(/\s+support$/i, ''));
}

/** Conservative boundary shared by support and passive advisors. Complex builds retain the full pipeline. */
function canReuseSetup(build: Build, forNodes = false): boolean {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  if ((forNodes && build.ascendancyId && build.ascendancyId !== 'None') || /gemling/i.test(build.ascendancyId ?? '') || build.config.customMods.trim() ||
    Object.keys(build.tree.socketedJewels ?? {}).length || Object.keys(build.tree.masteryEffects).length ||
    Object.keys(build.tree.nodeOverrides ?? {}).length || Object.keys(build.tree.attributeOverrides ?? {}).length ||
    build.tree.weaponSet1NodeIds.length || build.tree.weaponSet2NodeIds.length || (build.tree.weaponSet3NodeIds?.length ?? 0) ||
    build.tree.allocatedNodeIds.some(id => id >= 65536 || (forNodes && tree.nodes[id]?.ascendancyId) || tree.nodes[id]?.kind === 'keystone' || tree.nodes[id]?.stats.some(line => /support gem|support.*(?:colour|color)|(?:red|green|blue).*support/i.test(line)))) return false;
  // Unique, flask, skill-granting and gem-scaling equipment can depend on the supported group.
  for (const [slot, id] of Object.entries(build.equipped)) {
    const item = id && build.items[id];
    if (!item) continue;
    if (item.rarity === 'UNIQUE' || /Flask|Charm/.test(slot) ||
      (build.game === 'poe2' && /Weapon/.test(slot)) ||
      [...item.implicits, ...item.explicits].some(line => /support|socket|gem|skill|reserv|spirit|奉献|技能|插槽|保留/i.test(line))) return false;
  }
  const groups = build.skills.filter(group => group.enabled);
  if (groups.length !== 1 || groups[0]!.source ||
    (build.mainSkillGroupId && groups[0]!.id !== build.mainSkillGroupId) ||
    resolveEffectiveWeaponSetForSkill(groups[0], build.activeWeaponSet, build.game) !== build.activeWeaponSet) return false;
  const defs = groups[0]!.gems.filter(gem => gem.enabled).map(gem => getGemById(build.game, gem.gemId));
  const active = defs.filter(gem => gem?.category === 'active');
  return active.length === 1 && defs.every(gem => gem && (gem.category === 'support'
    ? isOffenceOnlySupport(gem)
    : !gem.isAuraOrBuff && !gem.spiritReservation && !gem.manaReservationPct && !gem.manaReservationFlat &&
      !gem.tags.some(tag => /^(minion|totem|trap|mine|brand|trigger|meta|herald|aura|curse|warcry|guard|vaal)$/i.test(tag))));
}

export interface PreparedBuildOffenceRunner {
  baseline: CalcOutput;
  /** Diagnostics count actual pipeline runs, avoiding noisy wall-clock assertions in tests. */
  diagnostics: { setupRuns: number; reusedCandidates: number; fullCandidates: number };
  evaluateSkills(skills: Build['skills']): CalcOutput;
  evaluateNodeMods(build: Build, mods: readonly Mod[]): CalcOutput;
  canReuse: boolean;
  canReuseNodes: boolean;
}

/** Prepare immutable setup once; every candidate gets isolated modifier and actor buses. */
export function prepareBuildOffenceRunner(build: Build, suppliedBaseline?: CalcOutput): PreparedBuildOffenceRunner {
  const canReuse = canReuseSetup(build) && !synthesizeUnmountedTreeSkillGroups(build).length;
  const diagnostics = { setupRuns: 1, reusedCandidates: 0, fullCandidates: 0 };
  if (!canReuse) {
    const baseline = suppliedBaseline ?? calculateBuild(build);
    if (suppliedBaseline) diagnostics.setupRuns = 0;
    const full = (candidate: Build) => { diagnostics.setupRuns++; diagnostics.fullCandidates++; return calculateBuild(candidate); };
    return { baseline, diagnostics, canReuse, canReuseNodes: false, evaluateSkills: skills => full({ ...build, skills }), evaluateNodeMods: full };
  }
  setReservationDefaultWeaponSet(build, build.activeWeaponSet);
  const { setup: prepared, def: defence } = evaluateDefencePhase(build, prepareCalcSetup(build));
  const isolate = (source: CalcSetupResult): CalcSetupResult => ({ ...source,
    db: source.db.createChild(), auraMinionDb: source.auraMinionDb.clone(),
    auraEnemyDb: source.auraEnemyDb.clone(), warnings: [...source.warnings],
  });
  // Preserve bit-for-bit addition order: fractional/tag-scaled INC buckets keep the full pipeline.
  const orderSensitiveIncNames = new Set(prepared.db.entriesByPrefix('').filter(([, mods]) =>
    mods.some(mod => mod.type === 'INC' && (!Number.isSafeInteger(mod.value) || mod.tags?.length || mod.condition)))
    .map(([name]) => name));
  const canReuseNodes = canReuseSetup(build, true) && !prepared.db.entriesByPrefix('').some(([, mods]) =>
    mods.some(mod => mod.tags?.some(tag =>
      ('var' in tag && /Allocated|Notable|Passive|Mastery/.test(String(tag.var))) ||
      ('stat' in tag && /Allocated|Notable|Passive|Mastery/.test(String(tag.stat))))));
  const baseline = suppliedBaseline ?? finishPreparedCalculation(build, isolate(prepared), { ...defence, defence: { ...defence.defence } });
  return {
    baseline, diagnostics, canReuse, canReuseNodes,
    evaluateSkills(skills) {
      const candidate = { ...build, skills };
      // Check the complete enabled group, including supports already present in the build.
      const sameGroups = skills.length === build.skills.length && skills.every((group, index) => {
        const original = build.skills[index]!;
        const { gems: before, ...beforeMetadata } = original;
        const { gems: after, ...afterMetadata } = group;
        return sameAdvisorInput(beforeMetadata, afterMetadata) && after.length >= before.length &&
          before.every((gem, i) => sameAdvisorInput(gem, after[i]));
      });
      if (!sameGroups || !canReuseSetup(candidate)) {
        diagnostics.setupRuns++; diagnostics.fullCandidates++;
        return calculateBuild(candidate);
      }
      diagnostics.reusedCandidates++;
      return finishPreparedCalculation(candidate, isolate(prepared), { ...defence, defence: { ...defence.defence } }, baseline.coverage);
    },
    evaluateNodeMods(candidate, mods) {
      const sameBuild = Object.keys(build).every(key => key === 'tree' ||
        build[key as keyof Build] === candidate[key as keyof Build]);
      const sameTree = Object.keys(build.tree).every(key => key === 'allocatedNodeIds' ||
        build.tree[key as keyof Build['tree']] === candidate.tree[key as keyof Build['tree']]);
      const addedIds = candidate.tree.allocatedNodeIds.filter(id => !build.tree.allocatedNodeIds.includes(id));
      const plainNodes = addedIds.length > 0 && build.tree.allocatedNodeIds.every(id => candidate.tree.allocatedNodeIds.includes(id)) &&
        addedIds.every(id => canReusePassiveNodeStats(prepared.tree.nodes[id]));
      if (!sameBuild || !sameTree || !plainNodes || !canReuseNodes || !canReuseSetup(candidate, true) || !arePreparedNodeModsSafe(mods) ||
        mods.some(mod => orderSensitiveIncNames.has(mod.name))) {
        diagnostics.setupRuns++; diagnostics.fullCandidates++;
        return calculateBuild(candidate);
      }
      diagnostics.reusedCandidates++;
      const setup = isolate(prepared);
      setup.db.addMods(mods);
      setup.activeTreeNodes = new Set(candidate.tree.allocatedNodeIds);
      setup.allAllocatedNodeDefs = candidate.tree.allocatedNodeIds.map(id => setup.tree.nodes[id]!).filter(Boolean);
      return finishPreparedCalculation(candidate, setup, { ...defence, defence: { ...defence.defence } });
    },
  };
}

const PREPARED_NODE_STATS = new Set([
  'Damage', 'PhysicalDamage', 'FireDamage', 'ColdDamage', 'LightningDamage', 'ChaosDamage',
  'ElementalDamage', 'SpellDamage', 'ProjectileDamage', 'AreaDamage', 'MeleeDamage',
  'AttackDamage', 'DotMultiplier', 'CritChance', 'CritMultiplier',
]);
/** Contextual and structured-only nodes must use CalcSetup's complete passive resolver. */
export function canReusePassiveNodeStats(node: PassiveNode | undefined): node is PassiveNode {
  return Boolean(node && node.id < 65536 && !node.ascendancyId && !node.classOptions && node.stats.length > 0 &&
    !node.stats.some(line => /:\s*(?:\r?\n|$)/.test(line)) && (node.kind === 'small' || node.kind === 'notable'));
}

/** Flat unconditional offensive deltas cannot change setup, equipment or defence thresholds. */
export function arePreparedNodeModsSafe(mods: readonly Mod[]): boolean {
  return mods.length > 0 && mods.every(mod => mod.type === 'INC' && typeof mod.value === 'number' && Number.isSafeInteger(mod.value) &&
    PREPARED_NODE_STATS.has(mod.name) && !mod.tags?.length && !mod.condition &&
    (!mod.target || mod.target === 'player'));
}

// Build records are structured-clone data. JSON would conflate -0, absent keys,
// explicit undefined, NaN and sparse arrays. Preserve insertion order as well.
function sameAdvisorInput(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
  } else if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) {
    return false;
  }
  const keys = Object.keys(a), other = Object.keys(b);
  return keys.length === other.length && keys.every((key, i) => key === other[i] &&
    sameAdvisorInput((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

const advisorAssets = new Map<Build['game'], { refs: unknown[]; token: object }>();

/** Also invalidate in-place hydration and Timeless buffer loads in the worker. */
export function invalidateAdvisorAssets(game: Build['game']) {
  advisorAssets.delete(game);
}

function advisorAssetGeneration(game: Build['game']): object {
  // Registrations replace catalog objects. Bases and clusters instead replace
  // entries inside a stable registry, so compare their ordered entry identities.
  const refs = [
    getUniquesForGame(game), getGemsForGame(game), getClassesForGame(game), getRuleset(game),
    getLocaleOverlay(game, 'zh-TW'), getStatMatcher(game), getPassiveMods(game), getTimelessJewelData(game),
    ...(game === 'poe2' ? [getPoe2RunesData(), getOfficialPoe2SpectresPayload()] : getAllClusterNotables()),
    ...listBaseItemsForGame(game).map(base => base.entry),
  ];
  const existing = advisorAssets.get(game);
  if (existing && existing.refs.length === refs.length && refs.every((ref, i) => ref === existing.refs[i])) {
    return existing.token;
  }
  const token = {};
  advisorAssets.set(game, { refs, token });
  return token;
}

/** One bounded cache per advisor. Only publish completed, privately owned lists. */
export class AdvisorResultCache<T> {
  private entries: Array<{
    generation: object;
    tree: object;
    passives: object | null;
    key: unknown;
    results: T[];
  }> = [];

  rank(build: Build, inputs: unknown, limit: number, compute: (generation: object) => T[]): T[] {
    const generation = advisorAssetGeneration(build.game);
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    const passives = getPassiveMods(build.game, tree.version);
    const key = { build, inputs, version: tree.version, constants: getGameRuntimeConstants(build.game) };
    const index = this.entries.findIndex(entry => entry.generation === generation && entry.tree === tree &&
      entry.passives === passives && sameAdvisorInput(entry.key, key));
    const entry = index >= 0 ? this.entries.splice(index, 1)[0]! : {
      generation, tree, passives, key: structuredClone(key), results: structuredClone(compute(generation)),
    };
    this.entries.unshift(entry);
    if (this.entries.length > 4) this.entries.pop();
    return structuredClone(entry.results.slice(0, limit));
  }
}
