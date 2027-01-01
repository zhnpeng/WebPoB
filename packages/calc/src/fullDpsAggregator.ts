import { candidateIdentity, grantOwnerKey, groupActivation } from './triggerActivation.js';
import { chargePlagueBearer, type PoisonOutput } from './poe2/poe2Sync2779Mechanics.js';
import { computePoe2DecaySummary } from './poe2/poe2Decay.js';
import { appendDecayBreakdowns } from './offenceBreakdown.js';
import { enumerateGroupActiveSkills } from './poe2/poe2SupportGrantedSkills.js';
/** FullDPS group evaluation and strongest non-stacking ailment aggregation. */
import {
  isSlotActiveForWeaponSet,
  type Build,
  type CalcDefenceOutput,
  type CalcOffenceOutput,
  type GameId,
  type Item,
} from '@webpob/core';
import { getGemById } from '@webpob/data';
import { isVirtualTreeGroup } from './grantedSkills.js';
import { isAllySummonGem, isSkillGroupValidForActiveWeaponSet, isTreeSkillGroup, manualTreeGem } from './skillGroupEligibility.js';
import { computeAllActiveGemQualityBonuses } from './activeSkillResolver.js';
import { round2 } from './actorRuntimeTypes.js';
import { mergeModDbInto, strongestShockOverride } from './calcSharedHelpers.js';
import type { SpecialUniqueGearResult } from './equipmentAndFlasks.js';
import { isMartialArtistSkill, martialArtistOption, type HollowBellInput } from './poe2/martialArtistRuntime.js';
import { ModDB } from './modDb.js';
import { activeSquireBridge } from './itemPseudoLinks.js';
import type { GroupOffenceCalculator } from './offenceRuntimeTypes.js';
import { reconcilePoe1StrongestScorch } from './poe1/poe1MinionRuntime.js';
import { splitModDBIntoActorBuses } from './skillActorRuntime.js';
import type { PostPoolUniqueResult, PreStatUniqueResult } from './uniqueMechanicsRuntime.js';
export function buildOffenceBaseBuses(
  build: Build,
  globalDb: ModDB,
  auraMinionDb?: ModDB,
  auraEnemyDb?: ModDB,
) {
  const baseBuses = splitModDBIntoActorBuses(globalDb, { game: build.game });
  if (auraMinionDb) mergeModDbInto(baseBuses.minionDb, auraMinionDb);
  if (auraEnemyDb) mergeModDbInto(baseBuses.enemyDb, auraEnemyDb);
  if (build.game === 'poe1') {
    reconcilePoe1StrongestScorch(build, globalDb, baseBuses.enemyDb);
  }
  const shockOverrideVal = strongestShockOverride(globalDb, baseBuses.enemyDb);
  const shockMinBase = Math.max(0, globalDb.sum('BASE', 'ShockMinimum'));
  if (build.config.enemyShocked || shockOverrideVal > 0 || shockMinBase > 0) {
    if (build.config.enemyShocked) {
      baseBuses.playerDb.setCondition('EnemyShocked', true);
      baseBuses.enemyDb.setCondition('Shocked', true);
    }
    const defaultShock = 20;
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
    // Upstream PoB 1 (`CalcPerform.lua:3718`): `conditionEnemyShocked` with `conditionShockEffect = 0`
    // enables `Condition:Shocked` without inventing a default 15% DamageTaken shock; only explicit
    // `shockValue > 0`, guaranteed `ShockOverride`, or `ShockMinimum` (e.g. Shaper of Storms) applies
    // Shock `DamageTaken`. PoE 2 Shock is always a flat 20% base magnitude scaled by Shock Magnitude.
    const scaledDefaultShock = build.config.enemyShocked
      ? build.game === 'poe2'
        ? Math.max(build.config.shockValue, Math.floor(defaultShock * shockEffMult + 1e-9))
        : build.config.shockValue > 0
          ? build.config.shockValue
          : 0
      : 0;
    // Upstream PoB 1 CalcOffence.lua (Shaper of Storms): ShockMinimum (25%) scales with ShockEffect!
    const scaledShockMin = shockMinBase > 0 ? Math.floor(shockMinBase * shockEffMult + 1e-9) : 0;
    const rawShockVal = Math.max(scaledDefaultShock, shockOverrideVal, scaledShockMin);
    const shockStacks = Math.max(1, Number(build.config.rawInputs?.ShockStacks ?? 1));
    const maxShock =
      build.game === 'poe2' || shockStacks > 1
        ? 100
        : Math.min(100, globalDb.override('ShockMax') ?? 50 + Math.max(0, globalDb.sum('BASE', ['ShockMax', 'MaximumShock', 'ShockMaxEffect'])));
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
  return baseBuses;
}

const DOT_DPS_CAP = 35_791_394;
type GroupOffenceResult = ReturnType<GroupOffenceCalculator>;

interface DpsTotals {
  hitAndProxyDps: number;
  stackingDotDps: number;
  igniteDps: number;
  bleedDps: number;
  burningGroundDps: number;
  causticGroundDps: number;
  cullMult: number;
  reservationDpsMult: number;
}

/** Keep PoE 2 ordinary and gas cloud poisons separate until their strongest sources are known. */
function countAwareGroupDps(game: GameId, res: GroupOffenceResult, activeCount = res.activeCount) {
  const { offence, fullDpsComponents: comp } = res;
  const count = Math.max(0, activeCount);
  const scaleCount = comp?.alreadyCountScaled ? 1 : count;
  const poison = offence as PoisonOutput;
  const poisonDps = (comp?.poisonDps ?? offence.poisonDps) + (comp?.mirageAndWispsPoisonDps ?? 0);
  const strongestOnly = game === 'poe2' && !poison.necroticPoison && poisonDps > 0;
  const stackingPoison = strongestOnly ? 0 : poisonDps * scaleCount;
  const hitAndProxyDps = comp
    ? (comp.hitDps + comp.impaleDps + comp.mirageAndWispsDps) * scaleCount
    : res.groupStackingDps ?? (offence.hitDps + (offence.impaleDps ?? 0)) * count;
  const stackingDotDps = comp
    ? stackingPoison + comp.spellDotDps * (comp.dotCanStack ? scaleCount : 1)
    : res.groupStackingDps === undefined ? stackingPoison : 0;
  return {
    count,
    hitAndProxyDps,
    stackingDotDps,
    strongestPoisonDps: strongestOnly ? poisonDps : 0,
    igniteDps: comp?.igniteDps ?? offence.igniteDps,
    bleedDps: comp?.bleedDps ?? offence.bleedDps,
    burningGroundDps: comp?.burningGroundDps ?? 0,
    causticGroundDps: comp?.causticGroundDps ?? 0,
    cullMult: comp?.cullMult ?? 1,
    reservationDpsMult: comp?.reservationDpsMult ?? 1,
  };
}

function combinedDps(dps: DpsTotals, strongestPoisonDps = 0): number {
  const dot = Math.min(DOT_DPS_CAP, dps.stackingDotDps + strongestPoisonDps +
    dps.igniteDps + dps.bleedDps + dps.burningGroundDps + dps.causticGroundDps);
  return (dps.hitAndProxyDps + dot) * dps.cullMult * dps.reservationDpsMult;
}

/** A group viewed on its own wins its own non-stacking poison. */
export function computeCountAwareGroupCombinedDps(
  game: GameId,
  res: GroupOffenceResult,
  activeCountOverride?: number,
): number {
  const group = countAwareGroupDps(game, res, activeCountOverride);
  return round2(combinedDps(group, group.strongestPoisonDps));
}

/**
 * Aggregates multiple group offence evaluations with the exact Full DPS rules:
 * stacking hit/impale/mirage/poison/stacking-DoT by count, strongest single source
 * for Ignite/Bleed/BurningGround/CausticGround (and PoE 2 non-necrotic ordinary/cloud poison),
 * 32-bit/min DoT cap, and shared highest cull/reservation multipliers, rounded once at the end.
 */
export function aggregateGroupCombinedDps(
  game: GameId,
  entries: ReadonlyArray<{ res: GroupOffenceResult; activeCount?: number }>,
): number {
  if (entries.length === 0) return 0;
  const total: DpsTotals = {
    hitAndProxyDps: 0,
    stackingDotDps: 0,
    igniteDps: 0,
    bleedDps: 0,
    burningGroundDps: 0,
    causticGroundDps: 0,
    cullMult: 1,
    reservationDpsMult: 1,
  };
  let bestOrdinaryPoison = 0;
  let bestCloudPoison = 0;
  let hasAny = false;
  for (const { res, activeCount } of entries) {
    if (res.offence.skillType === 'None' || (activeCount ?? res.activeCount) <= 0) continue;
    hasAny = true;
    const group = countAwareGroupDps(game, res, activeCount);
    if (group.strongestPoisonDps > 0) {
      const isCloud = Boolean((res.offence as PoisonOutput).gasCloudPoison);
      if (isCloud) bestCloudPoison = Math.max(bestCloudPoison, group.strongestPoisonDps);
      else bestOrdinaryPoison = Math.max(bestOrdinaryPoison, group.strongestPoisonDps);
    }
    total.hitAndProxyDps += group.hitAndProxyDps;
    total.stackingDotDps += group.stackingDotDps;
    total.igniteDps = Math.max(total.igniteDps, group.igniteDps);
    total.bleedDps = Math.max(total.bleedDps, group.bleedDps);
    total.burningGroundDps = Math.max(total.burningGroundDps, group.burningGroundDps);
    total.causticGroundDps = Math.max(total.causticGroundDps, group.causticGroundDps);
    total.cullMult = Math.max(total.cullMult, group.cullMult);
    total.reservationDpsMult = Math.max(total.reservationDpsMult, group.reservationDpsMult);
  }
  if (!hasAny) return 0;
  total.stackingDotDps += bestOrdinaryPoison + bestCloudPoison;
  return round2(combinedDps(total));
}

export function aggregateFullDps(
  computeGroupOffence: GroupOffenceCalculator,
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
  activation?: import('./triggerActivation.js').TriggerActivationSummary,
): CalcOffenceOutput {
  const baseBuses = buildOffenceBaseBuses(build, globalDb, auraMinionDb, auraEnemyDb);
  baseBuses.activation = activation;

  const squireBridge = activeSquireBridge(build);

  const decaySummary = build.game === 'poe2'
    ? computePoe2DecaySummary(build, baseBuses, defence, squireBridge.bridgedSupports, uniqueGearResult) : undefined;

  const valid = (group: Build['skills'][number]) =>
    isSkillGroupValidForActiveWeaponSet(build, group, undefined, globalDb);
  // PoB 1 includes the selected socket group even when the group or slot is disabled.
  // PoE 2 inactive weapon-set summons must yield to an enabled skill.
  const selected = build.skills.find(g => g.id === build.mainSkillGroupId);
  const summon = selected?.gems.some(gem => gem.enabled &&
    isAllySummonGem(build.game, getGemById(build.game, gem.gemId), gem));
  // Setup-only grants supply passive effects and reservations. They cannot
  // take over the preview when the selected skill is absent or suspended.
  const fallback = (group: Build['skills'][number]) => !isVirtualTreeGroup(group) && valid(group);
  const needsOwner = selected && build.game === 'poe2' && (summon || isTreeSkillGroup(selected));
  let mainGroup = selected && (!needsOwner || valid(selected)) ? selected : undefined;
  // Some imports select a manual alias and also carry its mounted tree
  // group. Prefer that owner before trying an unrelated skill.
  if (!mainGroup && selected && build.game === 'poe2') {
    const alias = manualTreeGem(selected);
    if (alias) mainGroup = build.skills.find(group => group.source && isTreeSkillGroup(group) &&
      group.gems.some(gem => gem.enabled && gem.gemId === alias.gemId) && fallback(group));
  }
  mainGroup ??= build.skills.find(fallback);

  if (build.game === 'poe2') {
    chargePlagueBearer(build, baseBuses.playerDb, group => computeGroupOffence(
      build, baseBuses, defence, group, uniqueGearResult, activePowerCharges, squireBridge.bridgedSupports,
      preUniqueRes, postUniqueRes, expandPoe2LocalRunes, undefined, false, false, decaySummary,
    ).offence);
  }
  const preview = build.game === 'poe1' && selected && mainGroup === selected &&
    !isSlotActiveForWeaponSet(selected.slot, build.activeWeaponSet, build.game);
  let mainResult = computeGroupOffence(
    build,
    preview ? { ...baseBuses, activation: undefined } : baseBuses,
    defence,
    mainGroup,
    uniqueGearResult,
    activePowerCharges,
    squireBridge.bridgedSupports,
    preUniqueRes,
    postUniqueRes,
    expandPoe2LocalRunes,
    undefined,
    true,
    false,
    decaySummary,
  );

  if (mainResult.offence.skillType === 'None') {
    for (const candidateGrp of build.skills) {
      if (candidateGrp === mainGroup || !fallback(candidateGrp)) continue;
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
        undefined,
        true,
        false,
        decaySummary,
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
    const evaluateGroup = (group: Build['skills'][number], input?: HollowBellInput, withBreakdowns = false) => computeGroupOffence(
      build, baseBuses, defence, group, uniqueGearResult, activePowerCharges,
      squireBridge.bridgedSupports, preUniqueRes, postUniqueRes, expandPoe2LocalRunes, input, withBreakdowns, false, decaySummary);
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
    if (mainGroup && containsBell(mainGroup)) mainResult = evaluateGroup(mainGroup, hollowBellInput, true);
  }

  // PoB-compatible Full DPS aggregation across all enabled `includeInFullDps` skill groups
  // Mirrors upstream PoB1 `Calcs.lua:261-335`: hit/impale/poison/mirage stack by count;
  // skill DoT stacks by count only when `dotCanStack`; ignite/bleed/burningGround/causticGround
  // take the strongest source; total combined DoT is capped at PoE's 32-bit/min cap;
  // highest culling & enemy reservation multipliers apply to the aggregated Full DPS.
  const fullDpsGroups = build.skills.filter(group => group.includeInFullDps &&
    (valid(group) || (build.game === 'poe1' && group === selected)));
  // Direct computeOffence callers can omit the graph. Keep their selection
  // deterministic too, without changing ordinary socket display order.
  if (!activation && fullDpsGroups.some(group => group.sourceItemId)) {
    fullDpsGroups.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  }
  if (fullDpsGroups.length > 0) {
    const total: DpsTotals = {
      hitAndProxyDps: 0, stackingDotDps: 0, igniteDps: 0, bleedDps: 0,
      burningGroundDps: 0, causticGroundDps: 0, cullMult: 1, reservationDpsMult: 1,
    };
    const breakdown: NonNullable<CalcOffenceOutput['fullDpsBreakdown']> = [];
    const bestPoison: Partial<Record<'ordinary' | 'cloud', typeof breakdown[number]>> = {};
    let hasSelectedEffect = false;
    const included = new Set<string>();
    for (const originalGroup of fullDpsGroups) {
      const entries = build.game === 'poe2' ? enumerateGroupActiveSkills('poe2', originalGroup,
        id => getGemById('poe2', id)) : [];
      const selectedIndex = (originalGroup.mainActiveSkillIndex ?? 1) - 1;
      const indices = build.game === 'poe2' ? entries.flatMap((entry, index) => {
        if (entry.supportInstanceId) {
          const first = entries.findIndex(candidate => candidate.supportInstanceId === entry.supportInstanceId &&
            candidate.def.id === entry.def.id);
          return index === first ? [index + 1] : [];
        }
        // Legacy secondary effects are alternative calculations of one active gem.
        // Preserve its selected effect while counting separate socketed gems once each.
        const chosen = entries[selectedIndex]?.inst.instanceId === entry.inst.instanceId ? selectedIndex :
          entries.findIndex(candidate => candidate.inst.instanceId === entry.inst.instanceId);
        return index === chosen ? [index + 1] : [];
      }) : [originalGroup.mainActiveSkillIndex ?? 1];
      // Evaluate producers before consumers, then restore socket display order.
      const livingBoltSources = new Set<string>();
      const evaluated = new Map<number, ReturnType<typeof computeGroupOffence>>();
      const isBolt = (index: number) => Boolean(entries[index - 1]?.def.skillData?.livingBolt);
      for (const activeIndex of [...indices].sort((a, b) => Number(isBolt(a)) - Number(isBolt(b)))) {
        const entry = entries[activeIndex - 1];
        if (isBolt(activeIndex) && !livingBoltSources.has(
          `${entry?.supportInstanceId}:${entry?.def.supportContext}`)) continue;
        const grp = activeIndex === (originalGroup.mainActiveSkillIndex ?? 1) ? originalGroup
          : { ...originalGroup, mainActiveSkillIndex: activeIndex };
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
                false,
                false,
                decaySummary,
              );
        if (res.offence.skillType === 'None') continue;
        if (entry && !entry.supportInstanceId && res.offence.hitChance > 0 &&
            res.offence.triggerRate !== 0 && res.offence.hitDps > 0 &&
            res.offence.damageByType.Lightning.average > 0) {
          for (const supportId of entry.supportedBy ?? []) {
            livingBoltSources.add(`${supportId}:${res.offence.skillType.toLowerCase()}`);
          }
        }
        hasSelectedEffect = true;
        evaluated.set(activeIndex, res);
      }
      for (const activeIndex of indices) {
        const res = evaluated.get(activeIndex);
        if (!res || res.activeCount <= 0) continue;
        const node = preview && originalGroup === selected ? undefined : groupActivation(activation, originalGroup.id, activeIndex);
        const entry = entries[activeIndex - 1];
        const owner = node?.grantOwnerKey ?? node?.contributionKey ??
          (entry && grantOwnerKey(candidateIdentity(build, originalGroup, entry)));
        if ((node?.grantOwnerKey && !node.usable) || (owner && included.has(owner))) continue;
        if (owner) included.add(owner);
        const name = res.offence.mainSkillName;
        const contribute = (group: ReturnType<typeof countAwareGroupDps>, groupId: string, skillName: typeof name) => {
          const source = { groupId, label: originalGroup.label, skillName };
          if (group.strongestPoisonDps > 0) {
            const kind = (res.offence as PoisonOutput).gasCloudPoison ? 'cloud' : 'ordinary';
            if (group.strongestPoisonDps > (bestPoison[kind]?.dps ?? 0)) {
              bestPoison[kind] = { ...source, count: 1, dps: group.strongestPoisonDps };
            }
          }
          total.hitAndProxyDps += group.hitAndProxyDps;
          total.stackingDotDps += group.stackingDotDps;
          total.igniteDps = Math.max(total.igniteDps, group.igniteDps);
          total.bleedDps = Math.max(total.bleedDps, group.bleedDps);
          total.burningGroundDps = Math.max(total.burningGroundDps, group.burningGroundDps);
          total.causticGroundDps = Math.max(total.causticGroundDps, group.causticGroundDps);
          total.cullMult = Math.max(total.cullMult, group.cullMult);
          total.reservationDpsMult = Math.max(total.reservationDpsMult, group.reservationDpsMult);

          const groupContribRaw = combinedDps(group);
          if (!group.strongestPoisonDps || groupContribRaw > 0) {
            breakdown.push({ ...source, count: group.count, dps: round2(groupContribRaw) });
          }
        };
        contribute(countAwareGroupDps(build.game, res), originalGroup.id, name);
        const army = res.offence.minionOffence;
        const summon = node && activation?.summons[node.key];
        if (summon && (included.has(summon) || !activation?.byKey[summon]?.canDamage)) continue;
        if (res.minionComponents && army && army.activeCount > 0 && army.totalDps > 0) {
          if (summon) included.add(summon);
          contribute(countAwareGroupDps(build.game, { ...res, fullDpsComponents: res.minionComponents }, army.activeCount),
            originalGroup.id + ':minion', {
              en: name.en + ' (Minions)', zh: name.zh + '（召唤生物）',
              ...(name.zhTw ? { zhTw: name.zhTw + '（召喚物）' } : {}),
            });
        }
      }
    }
    for (const winner of Object.values(bestPoison)) {
      total.stackingDotDps += winner.dps;
      breakdown.push({ ...winner, dps: round2(winner.dps) });
    }
    // A checked effect with zero active instances still has explicit zero
    // Full DPS. Leaving it absent makes node deltas fall back to the preview.
    if (hasSelectedEffect) {
      mainResult.offence.fullDps = round2(combinedDps(total));
      mainResult.offence.fullDpsBreakdown = breakdown;
    }
  }

  mainResult.offence.activeGemQualityBonusByInstanceId = computeAllActiveGemQualityBonuses({
    build,
    baseBuses,
    defence,
    squireBridgedSupports: squireBridge.bridgedSupports,
    uniqueGearResult,
  });

  if (decaySummary?.hasInteraction) appendDecayBreakdowns(mainResult.offence, decaySummary);
  return mainResult.offence;
}
