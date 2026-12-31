import { FESTERING_WOUNDS_CONFIG_SPEC as spec } from '@webpob/core';
import type { ModDB } from '../modDb.js';

export const FESTERING_WOUNDS_RAW_KEYS = spec.rawAliases;
const SOURCE_ID = 'mech:poe2.festering_wounds';

export function parseFesteringWoundsStacks(value: unknown): number | undefined {
  return spec.parseValue(value);
}

export function getRawFesteringWoundsStacks(rawInputs?: Record<string, unknown>): number | undefined {
  const { state, value } = spec.resolve({ rawInputs });
  return state === 'valid' || state === 'explicit_zero' ? value : undefined;
}

export function isPoe2FesteringWoundsTreeSupported(treeVersion?: string): boolean {
  return spec.isSupported({ treeVersion });
}

export function normalizeFesteringWoundsStacks(raw: unknown): number {
  return spec.parseValue(raw) ?? spec.defaultValue;
}

/** Apply Festering Wounds to the shared enemy ModDB. */
export function applyPoe2FesteringWoundsToEnemyDb(enemyDb: ModDB, rawStacks?: unknown, treeVersion?: string): number {
  if (!isPoe2FesteringWoundsTreeSupported(treeVersion)) {
    enemyDb.setMultiplier('FesteringWounds', 0);
    enemyDb.setCondition('EnemyHasFesteringWounds', false);
    return 0;
  }

  const stacks = rawStacks !== undefined
    ? normalizeFesteringWoundsStacks(rawStacks)
    : normalizeFesteringWoundsStacks(enemyDb.getEvalContext().multipliers.FesteringWounds ?? 0);
  const hasModifier = enemyDb.entriesByPrefix('PoisonDamageTaken').some(([name, mods]) =>
    name === 'PoisonDamageTaken' && mods.some(mod => mod.type === 'MORE' && (mod.sourceId === undefined ? mod.source === 'Festering Wounds' : mod.sourceId === SOURCE_ID) &&
      mod.tags?.some(tag => tag.type === 'Multiplier' && tag.var === 'FesteringWounds')));
  if (!hasModifier && stacks > 0) {
    enemyDb.addMod({
      name: 'PoisonDamageTaken',
      type: 'MORE',
      value: 2,
      flags: 0,
      keywordFlags: 0,
      tags: [{ type: 'Multiplier', var: 'FesteringWounds' }],
      sourceId: SOURCE_ID,
      source: 'Festering Wounds',
    });
  }
  enemyDb.setMultiplier('FesteringWounds', stacks);
  enemyDb.setCondition('EnemyHasFesteringWounds', stacks > 0);
  return stacks;
}
