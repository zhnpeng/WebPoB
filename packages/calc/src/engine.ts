/**
 * Pure TypeScript Path of Building calculation engine (5-Stage Pipeline Orchestrator).
 *
 * Pipeline stages:
 *   1. `calcSetup.ts`       — Character base, passive tree/jewels/timeless/tattoos, items/runes/flasks, auras/curses, config
 *   2. `calcDefence.ts`     — Attributes, resource pools & conversions, mitigation, EHP & post-pool unique mechanics
 *   3. `calcOffence.ts`     — Active skill selection, support resolution, hits/crit/ailments/DoT/totems/meta/minions
 *   4. `calcBreakdown.ts`   — Post-offence leech caps, transparent Calcs Breakdown rows & tree node power deltas
 *   5. `calcSharedHelpers.ts` — Shared equipment, weapon-set, attribute/charge scaling & gem curve helpers
 */
import { ModFlag, type Build, type CalcOutput, type NodePowerDelta } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { assembleCalcOutput, computeNodePowerWithRunner } from './calcBreakdown.js';
import { runCalcDefence } from './calcDefence.js';
import { computeOffence } from './calcOffence.js';
import { runCalcSetup } from './calcSetup.js';
import { setReservationDefaultWeaponSet } from './spiritReservation.js';
import {
  getPoe2SkillWeaponTypes,
  isPoe2MetaGemDefinition,
  resolveEffectiveWeaponSetForSkill,
} from './multiPartAndMetaRuntime.js';

export {
canWieldTwoHandedMartialInOneHand,
canWieldWeaponInOneHand,
hasCantUseBodyArmour
} from './calcSharedHelpers.js';

/**
 * Pure TypeScript Path of Building calculation engine.
 * Supports both PoE 1 and PoE 2 via `GameRuleset`, with full stat breakdowns.
 */
export function calculateBuild(inputBuild: Build): CalcOutput {
  const initialMainGroup =
    inputBuild.skills.find((g) => g.id === inputBuild.mainSkillGroupId) ??
    inputBuild.skills.find((g) => g.enabled);
  let resolvedWeaponSet = resolveEffectiveWeaponSetForSkill(
    initialMainGroup,
    inputBuild.activeWeaponSet,
    inputBuild.game,
  );
  if (
    inputBuild.game === 'poe2' &&
    resolvedWeaponSet === inputBuild.activeWeaponSet &&
    initialMainGroup &&
    !initialMainGroup.slot &&
    (!initialMainGroup.weaponSets || initialMainGroup.weaponSets.length !== 1)
  ) {
    // In PoE 2, non-Shapeshift Spells (e.g. Volcano) auto-swap away from an Animal Talisman set if the alternate set holds a non-Talisman weapon
    const mainActiveDef = initialMainGroup.gems
      .filter((gm) => gm.enabled)
      .map((gm) => getGemById('poe2', gm.gemId))
      .find((d) => d && d.category === 'active' && !isPoe2MetaGemDefinition(d));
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
    const reqCrossbow = Boolean(
      isAttackMain &&
        mainActiveDef &&
        ((mainActiveDef.modFlags & ModFlag.Crossbow) !== 0 ||
          mainActiveDef.tags.includes('ammunition') ||
          (mainActiveDef.skillTypes ?? []).some((t) => /crossbow/i.test(t))),
    );
    const reqAmmo = Boolean(
      reqCrossbow &&
        mainActiveDef &&
        (mainActiveDef.tags.includes('ammunition') ||
          (mainActiveDef.skillTypes ?? []).some((t) => /crossbowammoskill/i.test(t))),
    );
    const reqBow = Boolean(isAttackMain && mainActiveDef && (mainActiveDef.modFlags & ModFlag.Bow) !== 0);
    const isSetWeaponCompatible = (setId: 1 | 2): boolean => {
      const w1Slot = setId === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const w2Slot = setId === 2 ? 'Weapon 2 Swap' : 'Weapon 2';
      const w1 = inputBuild.equipped[w1Slot] ? inputBuild.items[inputBuild.equipped[w1Slot]!] : undefined;
      const w2 = inputBuild.equipped[w2Slot] ? inputBuild.items[inputBuild.equipped[w2Slot]!] : undefined;
      const bn = (w1?.baseName ?? '').toLowerCase();
      const wt = w1?.weaponStats?.weaponType;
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
        return Boolean(wt === 'Mace' || /\b(?:mace|maul|club|hammer|greathammer)\b/i.test(bn));
      }
      if (reqCrossbow) {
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
      return true;
    };
    if (isHumanSpell || reqTalisman || reqQuarterstaff || reqMaceOnly || reqCrossbow || reqBow) {
      const curSlot = resolvedWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const altSet: 1 | 2 = resolvedWeaponSet === 2 ? 1 : 2;
      const altSlot = altSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const curWep = inputBuild.equipped[curSlot] ? inputBuild.items[inputBuild.equipped[curSlot]!] : undefined;
      const altWep = inputBuild.equipped[altSlot] ? inputBuild.items[inputBuild.equipped[altSlot]!] : undefined;
      if (
        isHumanSpell &&
        curWep &&
        /\btalisman\b/i.test(curWep.baseName) &&
        altWep &&
        !/\btalisman\b/i.test(altWep.baseName)
      ) {
        resolvedWeaponSet = altSet;
      } else if (
        (reqTalisman || reqQuarterstaff || reqMaceOnly || reqCrossbow || reqBow) &&
        !isSetWeaponCompatible(resolvedWeaponSet) &&
        isSetWeaponCompatible(altSet)
      ) {
        return calculateBuildSingleWeaponSet({
          ...inputBuild,
          activeWeaponSet: altSet,
        }, inputBuild.activeWeaponSet);
      }
    }
  }
  if (resolvedWeaponSet !== inputBuild.activeWeaponSet) {
    const defOut = calculateBuildSingleWeaponSet(inputBuild);
    const offOut = calculateBuildSingleWeaponSet({
      ...inputBuild,
      activeWeaponSet: resolvedWeaponSet,
    }, inputBuild.activeWeaponSet);
    return {
      ...defOut,
      offence: offOut.offence,
    };
  }
  return calculateBuildSingleWeaponSet(inputBuild);
}

function calculateBuildSingleWeaponSet(build: Build, defaultWeaponSet = build.activeWeaponSet): CalcOutput {
  setReservationDefaultWeaponSet(build, defaultWeaponSet);
  const setup = runCalcSetup(build);
  const def = runCalcDefence(build, setup);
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
  );
  return assembleCalcOutput(build, setup, def, offence);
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
