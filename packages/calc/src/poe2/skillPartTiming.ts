import type { CompiledGemMod, GemDefinition } from '@webpob/core';

/** Adapt older compact stat sets on the per-calculation copies only. */
export function applyPoe2PartTiming(
  gem: GemDefinition, partName: string, data: Record<string, number | boolean | string>, mods: CompiledGemMod[],
) {
  // Sword Slash variants share a stat set. Cyclone uses its own overlapping disk calculation.
  if (/^Sand Dis[ck]s?$/i.test(partName) || gem.id === 'poe2_sandofthedunes') {
    data.hitTimeOverride ??= 0.15;
    data.singleSandDisk = true;
    data.infoMessage = 'DPS of a single disk';
  }
  if (gem.id !== 'poe2_detonatingarrow') return;
  // Explosion has no stage cap of its own. Reuse Arrow's base stats before
  // quality is applied, including the gain omitted by older Explosion exports.
  const arrow = gem.parts?.[0]?.compiledMods ?? gem.compiledMods ?? [];
  const cap = 'Multiplier:DetonatingArrowMaxStages';
  const gain = (m: CompiledGemMod) => (m.name === 'DamageGainAsFire' || m.name === 'SkillDamageGainAsFire') &&
    m.tags?.some(tag => tag.type === 'Multiplier' && tag.var === 'DetonatingArrowStage');
  const maxStages = arrow.find(m => m.name === cap);
  if (maxStages && !mods.some(m => m.name === cap)) mods.push(maxStages);
  const perStage = arrow.find(gain);
  if (perStage) {
    const index = mods.findIndex(gain);
    mods[index < 0 ? mods.length : index] = { ...perStage, name: 'SkillDamageGainAsFire' };
  }
}
