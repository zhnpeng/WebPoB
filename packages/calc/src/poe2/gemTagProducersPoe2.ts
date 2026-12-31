import { getGemById } from '@webpob/data';
import { resolveGemLevelEntry } from '../calcSharedHelpers.js';
import { CONFIG_FIELDS, isSlotActiveForWeaponSet, type Build, type BuildConfig } from '@webpob/core';
import { canSupportActiveSkill } from '../supportCompatibility.js';
import { spiritSkillAvailability } from './spiritReservation.js';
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
  const combat = Combat !== false;
  db.setCondition('BlockedRecently', combat && (raw?.conditionBlockedRecently === true ||
    raw?.conditionActiveBlockedRecently === true || raw?.conditionBlockedAttackRecently === true ||
    raw?.conditionBlockedSpellRecently === true));
  db.setCondition('HitMeleeRecently', combat && raw?.conditionHitMeleeRecently === true);
  db.setCondition('HitProjectileRecently', combat && raw?.conditionHitProjectileRecently === true);
  db.setCondition('UsedTravelSkillRecently', combat &&
    (raw?.conditionUsedTravelSkillRecently === true || raw?.conditionUsedDashRecently === true));
  db.setMultiplier('LocustStacks', combat ? CONFIG_FIELDS.poe2.locustStacks.resolve({ rawInputs: raw }).value : 0);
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

/** Styrn's Mountain buffs other skills after a block. Its ActiveBlock exclusion remains on the modifier. */
export function applyPoe2BlockSupport(build: Build, db: ModDB) {
  if (!db.getEvalContext().conditions.BlockedRecently) return;
  for (const group of build.skills) {
    if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
        !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, 'poe2')) continue;
    const gem = group.gems.find(g => g.enabled && g.enableGlobal1 !== false && g.gemId === 'poe2_styrnsmountainsupport');
    const support = gem && getGemById('poe2', gem.gemId);
    if (!gem || !support || !group.gems.some(active => {
      if (!active.enabled || active.enableGlobal1 === false) return false;
      const def = getGemById('poe2', active.gemId);
      return def?.category === 'active' && canSupportActiveSkill(support, def) &&
        spiritSkillAvailability(build, group, active, def, db) !== 'weapon_requirement';
    })) continue;
    const mods = resolveGemLevelEntry(support, gem.level)?.compiledMods ?? support.compiledMods ?? [];
    for (const mod of mods) {
      if (mod.target === 'player') db.addMod({ ...mod, source: 'Support Buff: ' + support.name.en });
    }
    return;
  }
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
