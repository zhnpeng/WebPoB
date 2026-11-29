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
import type { Build, CalcOutput, NodePowerDelta } from '@webpob/core';
import { getGemById } from '@webpob/data';
import {
  isPoe2MetaGemDefinition,
  resolveEffectiveWeaponSetForSkill,
} from './multiPartAndMetaRuntime.js';
import { runCalcSetup } from './calcSetup.js';
import { runCalcDefence } from './calcDefence.js';
import { computeOffence } from './calcOffence.js';
import { assembleCalcOutput, computeNodePowerWithRunner } from './calcBreakdown.js';

export {
  canWieldTwoHandedMartialInOneHand,
  canWieldWeaponInOneHand,
  hasCantUseBodyArmour,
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
    if (isHumanSpell) {
      const curSlot = resolvedWeaponSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const altSet: 1 | 2 = resolvedWeaponSet === 2 ? 1 : 2;
      const altSlot = altSet === 2 ? 'Weapon 1 Swap' : 'Weapon 1';
      const curWep = inputBuild.equipped[curSlot] ? inputBuild.items[inputBuild.equipped[curSlot]!] : undefined;
      const altWep = inputBuild.equipped[altSlot] ? inputBuild.items[inputBuild.equipped[altSlot]!] : undefined;
      if (
        curWep &&
        /\btalisman\b/i.test(curWep.baseName) &&
        altWep &&
        !/\btalisman\b/i.test(altWep.baseName)
      ) {
        resolvedWeaponSet = altSet;
      }
    }
  }
  if (resolvedWeaponSet !== inputBuild.activeWeaponSet) {
    const defOut = calculateBuildSingleWeaponSet(inputBuild);
    const offOut = calculateBuildSingleWeaponSet({
      ...inputBuild,
      activeWeaponSet: resolvedWeaponSet,
    });
    return {
      ...defOut,
      offence: offOut.offence,
    };
  }
  return calculateBuildSingleWeaponSet(inputBuild);
}

function calculateBuildSingleWeaponSet(build: Build): CalcOutput {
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
