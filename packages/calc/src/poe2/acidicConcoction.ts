import type { Build, GemDefinition } from '@webpob/core';

// PoB2 76a451c474 Modules/Data.lua:639 and CalcSetup.lua:2187. The main-hand
// source is separate from the skill's flat damage. This does not grant the
// Unarmed Attack tag or allow unarmed-specific bonuses.
const rangerUnarmedBase = { physicalMin: 2, physicalMax: 5 } as const;

export function acidicConcoctionUnarmedBase(
  build: Pick<Build, 'game' | 'classId'>,
  skill: Pick<GemDefinition, 'id'>,
  hasMainHand: boolean,
) {
  if (build.game !== 'poe2' || build.classId !== 'Ranger' || hasMainHand ||
      skill.id !== 'poe2_ascendancypoisonousconcoction') return undefined;
  return rangerUnarmedBase;
}
