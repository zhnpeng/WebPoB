import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { ModDB } from '../modDb.js';
import { injectCompiledGemMods } from '../actorBusRuntime.js';

const cache = process.env.WEBPOB_POE2_ORACLE_CACHE ?? fileURLToPath(new URL('../../../../.cache', import.meta.url));
const upstream = resolve(cache, 'upstream-pob2/src');

it.skipIf(!existsSync(upstream))('upstream still only reads ReturningProjectile in the two SkillStatMap consumers', () => {
  const uses: string[] = [];
  for (const file of readdirSync(upstream, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.lua')) continue;
    const lines = readFileSync(resolve(upstream, file), 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/\bReturningProjectile\b/.test(line)) uses.push([file, lines[i - 1]?.trim(), line.trim()].join(' '));
    });
  }
  // Reconcile any new producer with the skill-stage event before updating this contract.
  expect(uses).toEqual([
    'Data/SkillStatMap.lua ["active_skill_returning_projectile_damage_+%_final"] = { mod("Damage", "MORE", nil, 0, 0, { type = "Condition", var = "ReturningProjectile" }),',
    'Data/SkillStatMap.lua ["returning_projectiles_always_pierce"] = { flag("PierceAllTargets", { type = "Condition", var = "ReturningProjectile" }),',
  ]);
});

it('applies damage and piercing only to the returning projectile', () => {
  const db = new ModDB();
  const tags = [{ type: 'Condition' as const, var: 'ReturningProjectile' }];
  injectCompiledGemMods(db, new ModDB(), new ModDB(), [
    { name: 'Damage', type: 'MORE', value: -30, tags },
    { name: 'PierceAllTargets', type: 'FLAG', value: true, tags },
  ], 'Projectile', { game: 'poe2' });
  expect(db.more('Damage')).toBe(1);
  expect(db.flag('PierceAllTargets')).toBe(false);
  const returning = db.clone();
  returning.setEvalContext({ ...db.getEvalContext(), projectileStage: 'return' });
  expect(returning.more('Damage')).toBeCloseTo(0.7);
  expect(returning.flag('PierceAllTargets')).toBe(true);
  expect(db.flag('PierceAllTargets')).toBe(false);
  returning.setEvalContext({ ...returning.getEvalContext(), projectileStage: 'outbound' });
  expect(returning.more('Damage')).toBe(1);
  expect(returning.flag('PierceAllTargets')).toBe(false);
});
