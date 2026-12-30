import { normalizeTreeVersion } from '@webpob/data';
import type { ModDB } from '../modDb.js';

export const FESTERING_WOUNDS_RAW_KEYS = [
  'multiplierFesteringWounds',
  'multiplierFesteringWoundStackCount',
  'multiplierFesteringWoundStack',
] as const;

export function getRawFesteringWoundsStacks(rawInputs?: Record<string, unknown>): unknown {
  const key = FESTERING_WOUNDS_RAW_KEYS.find(key => rawInputs?.[key] !== undefined);
  return key === undefined ? undefined : rawInputs?.[key];
}

export function isPoe2FesteringWoundsTreeSupported(treeVersion?: string): boolean {
  const normalized = normalizeTreeVersion(treeVersion ?? '');
  return !/^0_/.test(normalized);
}

export function normalizeFesteringWoundsStacks(raw: unknown): number {
  if (typeof raw === 'string' && raw.trim() === '') return 0;
  if (typeof raw === 'boolean' || raw == null) return 0;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(20, Math.trunc(n)));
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
    name === 'PoisonDamageTaken' && mods.some(mod => mod.type === 'MORE' && mod.source === 'Festering Wounds' &&
      mod.tags?.some(tag => tag.type === 'Multiplier' && tag.var === 'FesteringWounds')));
  if (!hasModifier && stacks > 0) {
    enemyDb.addMod({
      name: 'PoisonDamageTaken',
      type: 'MORE',
      value: 2,
      flags: 0,
      keywordFlags: 0,
      tags: [{ type: 'Multiplier', var: 'FesteringWounds' }],
      source: 'Festering Wounds',
    });
  }
  enemyDb.setMultiplier('FesteringWounds', stacks);
  enemyDb.setCondition('EnemyHasFesteringWounds', stacks > 0);
  return stacks;
}
