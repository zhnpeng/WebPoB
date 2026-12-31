import { getGemById } from '@webpob/data';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import { isSlotActiveForWeaponSet, type Build, type BuildConfig } from '@webpob/core';
import type { ModDB } from '../modDb.js';

const whirlwindOptions = [
  ['whirlwindBuffCold', 'WhirlwindBuffCold', 'Chilled'],
  ['whirlwindBuffFire', 'WhirlwindBuffFire', 'Ignited'],
  ['whirlwindBuffLightning', 'WhirlwindBuffLightning', 'Shocked'],
] as const;

export function confluxOption(raw: BuildConfig['rawInputs']): number {
  const value = raw?.elementalConfluxElement;
  if (value === 'Lightning') return 2;
  if (value === 'Cold') return 3;
  if (value === 'Fire') return 4;
  return [2, 3, 4].includes(Number(value)) ? Number(value) : 1;
}

export function primePoe2GemTags(db: ModDB, auraEnemyDb: ModDB, raw: BuildConfig['rawInputs']) {
  db.addMod({ name: 'Multiplier:DemonFlameMaximum', type: 'BASE', value: 10, flags: 0, keywordFlags: 0, source: 'Base' });
  db.setCondition('EyeOfWinterCold', raw?.eyeOfWinterCold === true);
  db.setCondition('EyeOfWinterFire', raw?.eyeOfWinterFire === true);
  db.setCondition('EyeOfWinterLightning', raw?.eyeOfWinterLightning === true);
  const { Combat, Effective } = db.getEvalContext().conditions;
  for (const [input, condition, ailment] of whirlwindOptions) {
    if (raw?.[input] !== true) continue;
    if (Combat !== false) db.setCondition(condition, true);
    if (Effective !== false) {
      auraEnemyDb.setCondition(condition, true);
      auraEnemyDb.setCondition(ailment, true);
      db.setCondition(`Enemy${ailment}`, true);
    }
  }

  // Average uses a divisor of three in the compiled buff, each single element uses one.
  const option = confluxOption(raw);
  db.setMultiplier('ElementalConfluxLightningEffect', option === 1 ? 3 : Number(option === 2));
  db.setMultiplier('ElementalConfluxColdEffect', option === 1 ? 3 : Number(option === 3));
  db.setMultiplier('ElementalConfluxFireEffect', option === 1 ? 3 : Number(option === 4));
}

/** Tactician #4086. A second placement of the same aura does not stack. */
export function applyEmbankmentAuras(build: Build, db: ModDB) {
  if (!db.flag('StrategicEmbankments')) return;
  const raw = build.config.rawInputs;
  const placed = raw?.totemsSummoned ?? raw?.multiplierSummonedTotem ?? raw?.multiplierActiveTotem ?? raw?.TotemsSummoned;
  if (placed !== undefined && !(Number(placed) > 0)) return;
  const granted = new Set<string>();
  for (const group of build.skills) {
    if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
        !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, 'poe2')) continue;
    for (const gem of group.gems) {
      if (!gem.enabled) continue;
      const def = getGemById('poe2', gem.gemId);
      if (!def?.skillTypes?.includes('SummonsTotem') || granted.has(def.id)) continue;
      const mods = resolveGemLevelEntry(def, gem.level)?.compiledMods ?? def.compiledMods ?? [];
      for (const mod of mods) {
        if (mod.target !== 'player' || !mod.tags?.some(tag =>
          tag.type === 'Condition' && tag.var === 'StrategicEmbankments')) continue;
        db.setCondition('StrategicEmbankments', true);
        granted.add(def.id);
        // The active skill resolver already installs the source totem's own compiled mods.
        db.addMod({ ...mod, source: 'Embankment: ' + def.name.en, sourceId: 'mech:poe2.embankment:' + def.id,
          tags: [...mod.tags, { type: 'SkillName', skillName: def.name.en, neg: true }] });
      }
    }
  }
}
