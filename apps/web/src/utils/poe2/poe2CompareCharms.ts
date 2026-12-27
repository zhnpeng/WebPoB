import { evaluateModTags, runCalcSetup } from '@webpob/calc';
import { getCleanItemModLines, getWeaponSetNodeIds, type Build } from '@webpob/core';
import { getSelectedPassiveVariantEffect, getTreeForGame } from '@webpob/data';

export interface Poe2CompareCharmEligibility {
  /** Version-capped total charm slots (`0..3` on `0.x` trees, `0..6` on `1.0+` trees). */
  totalSlots: number;
  /** Usable charm slots (`0` when `cannotUseCharms && !hasEquippedCharmConsumer`, else `totalSlots`). */
  usableSlots: number;
  cannotUseCharms: boolean;
  hasEquippedCharmConsumer: boolean;
}

function countRawPoe2CharmSlotGrants(build: Build): number {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  let slots = 0;
  const count = (lines: readonly string[]) => {
    for (const line of lines) {
      const match = /^(Has |\+)(\d+) Charm Slots?$/i.exec(line.replace(/\{[^}]*\}/g, '').trim());
      if (match) slots = match[1] === '+' ? slots + Number(match[2]) : Math.max(slots, Number(match[2]));
    }
  };
  const belt = build.items[build.equipped.Belt ?? ''];
  if (belt) {
    count(getCleanItemModLines(belt));
    slots ||= belt.charmSlots || Number(belt.rawText?.match(/^\s*Charm Slots\s*:\s*(\d+)/im)?.[1]) || 1;
  }
  const activeIds = new Set([...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]);
  for (const id of activeIds) {
    const node = tree.nodes[id];
    if (node) count(getSelectedPassiveVariantEffect(node, build.tree.masteryEffects[id])?.stats ?? node.stats);
  }
  count((build.config.customMods ?? '').split(/\r?\n/));
  if (!build.tree.allocatedNodeIds.includes(22820)) slots += Number(build.config.rawInputs?.__questCharmSlots ?? 0);
  return slots;
}

/**
 * Shared version-aware PoE 2 charm slot eligibility for Compare Items & Compare Power Report,
 * isolated from main-thread chrome bundles so `runCalcSetup` stays inside the lazy Compare chunk.
 */
export function resolvePoe2CompareCharmEligibility(build: Build): Poe2CompareCharmEligibility {
  if (build.game !== 'poe2') {
    return { totalSlots: 0, usableSlots: 0, cannotUseCharms: false, hasEquippedCharmConsumer: false };
  }
  const maxCharmCap = /^0[_.]/.test(build.tree.treeVersion || '') ? 3 : 6;
  const calcInput = build.tree.allocatedNodeIds.includes(22820) && build.config.rawInputs?.__questCharmSlots !== undefined
    ? { ...build, config: { ...build.config, rawInputs: { ...build.config.rawInputs, __questCharmSlots: 0 } } }
    : build;
  const { db } = runCalcSetup(calcInput);
  const ctx = db.getEvalContext();
  const explicitOverride = db.override('CharmLimit') ?? db.override('CharmSlots');
  const cannotUseCharms = db.flag('CannotUseCharms') || explicitOverride === 0;
  const hasEquippedCharmConsumer =
    db.flag('WildwoodEmpowermentsFromCharms') &&
    db.entriesByPrefix('WildwoodEmpowermentsFromCharms')
      .flatMap(([, mods]) => mods)
      .some(
        mod =>
          mod.name === 'WildwoodEmpowermentsFromCharms' &&
          mod.type === 'FLAG' &&
          mod.value === true &&
          !mod.flags &&
          !mod.keywordFlags &&
          evaluateModTags(mod, ctx).active,
      );
  const rawSlots =
    explicitOverride !== null
      ? explicitOverride
      : Math.max(Number(ctx.stats.CharmLimit ?? 0), countRawPoe2CharmSlotGrants(build));
  const totalSlots = Math.min(maxCharmCap, Math.max(0, rawSlots));
  const usableSlots = cannotUseCharms && !hasEquippedCharmConsumer ? 0 : totalSlots;
  return { totalSlots, usableSlots, cannotUseCharms, hasEquippedCharmConsumer };
}
