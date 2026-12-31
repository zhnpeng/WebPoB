/** CalcOffence.lua clears showAverage on repeatable throws. A cooldown still belongs to its payload. */
export function poe1ProxyShowAverage(
  requested: boolean, types: ReadonlySet<string>, cooldown?: number, trapCooldown?: number,
): boolean {
  const thrown = types.has('trapped') || types.has('trap') || types.has('remotemined') || types.has('mine');
  return requested && (!thrown || (cooldown ?? 0) > 0 || (trapCooldown ?? 0) > 0);
}

/** One displayed debuff by default. The attachment limit alone does not apply another Wintertide. */
export function poe1AttachedBrands(limit: number, attached?: number): number {
  const count = attached !== undefined && Number.isFinite(attached) ? Math.trunc(attached) : 1;
  return Math.max(1, Math.min(Math.max(1, Math.trunc(limit)), count));
}

/** Glove enchants with base_skill_show_average_damage_instead_of_dps in glove.lua. */
export function isInfernoOnKill(id: string): boolean {
  return /^poe1_enchantmentofinfernoonkill[234]?$/.test(id);
}
