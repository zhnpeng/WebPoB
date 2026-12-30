import type { ModDB } from '../modDb.js';

export function isPoe2FesteringWoundsTreeSupported(treeVersion?: string): boolean {
  return !/^0[_.]/.test((treeVersion ?? '').trim());
}

export function normalizeFesteringWoundsStacks(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(20, Math.trunc(n)));
}

/** Apply Festering Wounds to the shared enemy ModDB. */
export function applyPoe2FesteringWoundsToEnemyDb(enemyDb: ModDB, rawStacks?: number, treeVersion?: string): number {
  if (!isPoe2FesteringWoundsTreeSupported(treeVersion)) return 0;

  const stacks = rawStacks !== undefined
    ? normalizeFesteringWoundsStacks(rawStacks)
    : normalizeFesteringWoundsStacks(enemyDb.getEvalContext().multipliers.FesteringWounds ?? 0);
  const stored = enemyDb.entriesByPrefix('PoisonDamageTaken').find(([name]) => name === 'PoisonDamageTaken')?.[1];
  if (stored) {
    for (let index = stored.length - 1; index >= 0; index--) {
      const mod = stored[index]!;
      if (mod.type === 'MORE' && mod.source?.startsWith('Festering Wounds (')) stored.splice(index, 1);
    }
  }
  if (stacks > 0) {
    enemyDb.addMod({
      name: 'PoisonDamageTaken',
      type: 'MORE',
      value: 2 * stacks,
      flags: 0,
      keywordFlags: 0,
      source: `Festering Wounds (${stacks})`,
    });
  }
  enemyDb.setMultiplier('FesteringWounds', stacks);
  enemyDb.setCondition('EnemyHasFesteringWounds', stacks > 0);
  return stacks;
}
