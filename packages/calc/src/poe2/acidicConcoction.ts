import type { GemDefinition, SkillPartDefinition } from '@webpob/core';

// Mini Flasks share the flask's flat damage but have their own attack multipliers (other.lua).
const miniFlaskMultipliers = [
  80, 88, 97, 107, 116, 126, 136, 145, 154, 164, 175, 187, 199, 213, 228, 244, 262, 282, 303, 327,
  352, 379, 408, 440, 474, 511, 550, 593, 638, 688, 741, 798, 860, 926, 998, 1075, 1158, 1248, 1344, 1448,
];

export function explosiveConcoctionParts(gem: GemDefinition): SkillPartDefinition[] | undefined {
  if (gem.id !== 'poe2_ascendancyexplosiveconcoction' || (gem.parts?.length ?? 0) >= 2) return gem.parts;
  return [
    { index: 1, name: 'Flask', attack: true, projectile: true, area: true, hit: true,
      levels: gem.levelScaling, compiledMods: gem.compiledMods, attackDamageMultiplierPct: gem.attackDamageMultiplierPct },
    { index: 2, name: 'Mini Flasks', attack: true, projectile: true, area: true, hit: true,
      skillData: { radius: 14, attackTime: 714 },
      levels: Object.fromEntries(miniFlaskMultipliers.map((pct, i) => [i + 1, {
        attackDamageMultiplierPct: pct,
        compiledMods: (gem.levelScaling?.[i + 1]?.compiledMods ?? gem.compiledMods ?? [])
          .filter(mod => mod.name !== 'EnemyIgniteChance'),
      }])) },
  ];
}
