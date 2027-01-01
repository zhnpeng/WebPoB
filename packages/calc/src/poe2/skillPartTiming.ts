import type { CompiledGemMod, GemDefinition } from '@webpob/core';

// 1c42e596 act_str.lua, levels 1–40. The compact catalog converted these
// to rounded mc values, losing the fraction needed before support scaling.
const resonatingShieldManaPerMinute = [
  417, 482, 552, 627, 708, 794, 886, 984, 1090, 1202,
  1321, 1449, 1585, 1730, 1885, 2049, 2223, 2409, 2607, 2816,
  3039, 3276, 3527, 3793, 4076, 4375, 4693, 5029, 5386, 5763,
  6163, 6586, 7034, 7508, 8009, 8539, 9100, 9692, 10318, 10980,
];

const furyManaPerMinute = [
  444, 513, 588, 668, 753, 845, 943, 1048, 1160, 1279,
  1406, 1542, 1687, 1841, 2006, 2180, 2366, 2564, 2774, 2997,
  3235, 3486, 3754, 4037, 4338, 4657, 4994, 5353, 5732, 6134,
  6559, 7010, 7486, 7990, 8524, 9088, 9685, 10315, 10982, 11686,
];
// 1c42e596 other.lua, native Life cost (not converted Mana).
const perfectDrawLife = [
  1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 7,
  8, 9, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 27, 28, 30,
];

export function poe2BaseLifeCost(gem: GemDefinition, level: number, data?: Record<string, number>) {
  return data?.baseLifeCost ?? data?.LifeCost ?? gem.skillData?.baseLifeCost ??
    (gem.altIds?.includes('PerfectDrawPlayer') ? perfectDrawLife[Math.min(level, 40) - 1] : undefined);
}

export function poe2ManaPerMinute(gem: GemDefinition, level: number, data?: Record<string, number>) {
  const raw = data?.ManaPerMinute ?? data?.manaPerMinute ?? gem.skillData?.ManaPerMinute ?? gem.skillData?.manaPerMinute;
  if (raw !== undefined) return raw;
  if (gem.altIds?.includes('BearFuryOfTheMountainPlayer')) return furyManaPerMinute[Math.min(level, 40) - 1];
  if (gem.altIds?.includes('ResonatingShieldPlayer')) {
    return resonatingShieldManaPerMinute[Math.min(level, resonatingShieldManaPerMinute.length) - 1];
  }
  return undefined;
}

// The older compact catalog merges a gem's activation with its follow-up.
// Recover the first stat set's missing native flags (1c42e596 Data/Skills).
// Keep these scoped to the primary effect so an explicit child can still hit.
const setupAttacks = new Set([
  'poe2_ascendancyelementalexpression', 'poe2_elementalsundering', 'poe2_rollingslam',
  'poe2_cracklingpalm', 'poe2_gelidpalm', 'poe2_sandblast', 'poe2_toxicdomain',
  'poe2_seethingmetal', 'poe2_nightmare', 'poe2_conduitofthestormyseas', 'poe2_tempestofthesnowypeaks',
]);
const zeroCastTime = new Set([
  'poe2_archonofchayulatornadoplayer', 'poe2_heartofice', 'poe2_trailofcaltrops', 'poe2_vividstampede',
  'poe2_voidillusion', 'poe2_shadowillusion', 'poe2_frostflame', 'poe2_seethingmetal', 'poe2_radiance',
  'poe2_dreamerspath', 'poe2_eternalscreams', 'poe2_flamewalker', 'poe2_chargedflame',
  'poe2_triggeredimpalingbladeonstun', 'poe2_triggeredskitteringstoneonslam',
]);

export function primaryPoe2Action(gem: GemDefinition, index: number, effectId?: string) {
  const primary = gem.grants?.find(grant => grant.origin === 'primary')?.effectId ?? gem.grantedEffectId;
  if (!effectId || index !== 1 || (primary && effectId !== primary)) return;
  const types = gem.skillTypes ?? [];
  const part = gem.parts?.[0];
  const setupSpell = part?.spell && !part.baseDamage && gem.parts?.some(p => p.spell && p.baseDamage) &&
    !part.skillData?.fakeHit && !part.skillData?.explodeCorpse;
  const utility = !types.some(t => ['Hit', 'Damage', 'Attack', 'Projectile'].includes(t)) &&
    (types.includes('Mark') || types.includes('AppliesCurse') || types.includes('CreatesShades') ||
      types.includes('EmpowersOtherSkill') || types.includes('InbuiltTrigger') ||
      (types.includes('HasReservation') && gem.tags.includes('trigger')));
  const castOnly = utility && gem.grants?.some(grant => grant.origin === 'additional') &&
    !gem.skillData?.usesDefaultSkillFlags;
  return {
    castOnly, setupSpell, setupAttack: setupAttacks.has(gem.id),
    attackContainer: setupAttacks.has(gem.id) && !types.includes('HasReservation') &&
      (gem.parts?.length ?? 0) < 2 && gem.grants?.some(grant => grant.origin === 'additional'),
    zeroTime: zeroCastTime.has(gem.id) || (gem.castTime === 0 && types.includes('InbuiltTrigger')),
  };
}

// CalcTriggers.lua chooses an Elemental Expression for each trigger in
// proportion to the corresponding attribute. The parent has no such roll.
export function elementalExpressionShare(part: string, { str, dex, int }: { str: number; dex: number; int: number }) {
  const value = part === 'Fiery Explosion' ? str : part === 'Icy Wave' ? int : part === 'Arcing Bolt' ? dex : undefined;
  const total = str + dex + int;
  return value === undefined ? 1 : total > 0 ? value / total : 1 / 3;
}

const doubleHitSkills = new Set([
  'earthshatter', 'volcanicfissure', 'eviscerate', 'cyclone', 'arcticcyclone', 'bladeconduit',
  'gladiatorsprowess', 'guillotine', 'sandblast', 'swordslash',
]);
const alternatingSkills = new Set(['forgeofthemoltenone', 'tempestofthesnowypeaks', 'haemorrhage', 'perforate']);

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
  const id = gem.id.replace(/^poe2_/, '');
  // Compact gem stats may describe the follow-up hit instead of activation.
  if ((id === 'frozenlocus' && partName === 'Crystal') ||
      (id === 'hollowfocus' && partName === 'Bells') ||
      (id === 'ascendancyelementalstorm' && partName === 'Elemental Storm') ||
      (!gem.castTime && gem.skillTypes?.includes('NoAttackOrCastTime') && gem.skillTypes.includes('Persistent') &&
        partName === gem.name.en)) {
    data.activationOnly = true;
  }
  // The display stat belongs to a stat set. Older files also have stale true
  // values on the alternating strikes of Haemorrhage and Perforate.
  if (doubleHitSkills.has(id) || alternatingSkills.has(id)) {
    let doubleHit = doubleHitSkills.has(id);
    if (id === 'gladiatorsprowess' && /Explosion|Sand Disks/i.test(partName)) doubleHit = false;
    if (id === 'swordslash' && /^(Strike|Blood Wave|Sand Disk)$/i.test(partName)) doubleHit = false;
    if (id === 'sandblast' && partName === 'Base') doubleHit = false;
    if (id === 'haemorrhage' && partName === 'Final Strike') doubleHit = true;
    if (id === 'perforate' && /Blood Waves|Sand Disks/i.test(partName)) doubleHit = true;
    data.doubleHitsWhenDualWielding = doubleHit;
  }
  if (id === 'batwingbrume') data.hitTimeOverride ??= 0.33;
  if (id === 'worldcutter' && /sand/i.test(partName)) data.hitTimeOverride ??= 0.15;
  if (id === 'voltaicbarrier') data.hitTimeOverride ??= 0.25;
  if (/bladepillar/i.test(id) || /Blade Pillar/i.test(partName)) data.hitTimeOverride ??= 0.8;
  if (id === 'thunderstorm') {
    data.hitTimeOverride ??= 0.35;
    data.maxHitRatePerEnemy ??= 0.5;
  }
  if (data.hitTimeOverride && !gem.skillTypes?.includes('InbuiltTrigger')) data.showAverage = false;
  const ensure = (name: string, type: 'BASE' | 'FLAG', value: number | boolean) => {
    if (!mods.some(mod => mod.name === name)) mods.push({ name, type, value, flags: 0, keywordFlags: 0 });
  };
  if (id === 'radiance') {
    data.fakeHit = true;
    data.showAverage = false;
    ensure('EnemyIgniteChance', 'BASE', 100);
    ensure('NeverCrit', 'FLAG', true);
    ensure('LightRadiusAppliesToAreaOfEffect', 'BASE', 100);
  }
  if (id.startsWith('ascendancy') && id.endsWith('concoction')) {
    if (gem.parts?.[1]?.name === 'Acidic Burst') {
      // Pre-1.0 acidic burst is a separate historical skill with a weapon-based hit.
      data.legacyAcidicBurst = true;
    } else data.attackTime ??= 714;
  }
  if (id === 'ascendancyexplosiveconcoction' && /Mini Flasks/i.test(partName)) ensure('CannotIgnite', 'FLAG', true);
  if (id === 'ascendancybleedingconcoction') data.aggravateBleedingOnHitChance ??= 100;
  if (id === 'ascendancypoisonousconcoction' && partName === 'Gas Cloud') {
    for (const name of ['Damage', 'AreaOfEffect']) {
      if (!mods.some(mod => mod.name === name && mod.tags?.some(tag => tag.type === 'Multiplier' && tag.var === 'PoisonsConverted'))) {
        mods.push({ name, type: 'MORE', value: 30, flags: 0, keywordFlags: 0,
          tags: [{ type: 'Multiplier', var: 'PoisonsConverted' }] });
      }
    }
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
