import { ModFlag, getWeaponSlotsForSet, isSlotActiveForWeaponSet, type Build } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { weaponTypeToModFlags } from '../calcSharedHelpers.js';
import { resolveGemBonuses } from '../gemBonus.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import type { ModDB } from '../modDb.js';
import { resolveCompatibleSupports } from '../supportCompatibility.js';

/** Exposure effect belongs to the skill that applied it. Config uses the best eligible skill. */
export function collectPoe2ExposureEffects(build: Build, player: ModDB, enemy: ModDB): void {
  const prevCtx = player.getEvalContext();
  const { main: mhSlot, off: ohSlot } = getWeaponSlotsForSet(build.activeWeaponSet);
  const mhItem = build.items[build.equipped[mhSlot] ?? ''];
  const ohItem = build.items[build.equipped[ohSlot] ?? ''];
  const mhWeapon = mhItem ? resolveItemEffectiveStats(mhItem, 'poe2').weaponStats : undefined;
  const ohWeapon = ohItem ? resolveItemEffectiveStats(ohItem, 'poe2').weaponStats : undefined;
  const activeWeaponFlags =
    (mhWeapon ? weaponTypeToModFlags(mhWeapon.weaponType, mhWeapon.twoHanded, 'poe2') : 0) |
    (ohWeapon ? weaponTypeToModFlags(ohWeapon.weaponType, ohWeapon.twoHanded, 'poe2') : 0);

  for (const group of build.skills) {
    if (!group.enabled || !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) ||
      (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
    const gems = group.gems.flatMap(instance => {
      const gem = instance.enabled && getGemById('poe2', instance.gemId);
      return gem ? [{ gem, instance }] : [];
    });
    const supports = gems.filter(({ gem }) => gem.category === 'support');
    for (const { gem, instance } of gems) {
      if (gem.category !== 'active') continue;
      const { compatible } = resolveCompatibleSupports(gem, supports, { activeInstance: instance });
      const effects = [{ gem, instance }, ...compatible];
      const mods = effects.flatMap(({ gem: def, instance: inst }) => {
        const base = def.compiledMods ?? [];
        const qualityMods = def.qualityCompiledMods?.filter(mod => mod.name.endsWith('ExposureEffect'));
        if (!qualityMods?.length) return base;
        const quality = Math.max(0, inst.quality + resolveGemBonuses(def, player, []).qualityBonus);
        return [...base, ...qualityMods.map(mod => ({ ...mod, value: Math.trunc(Number(mod.value) * quality) }))];
      });
      const skillTypes: Record<string, boolean> = { ...(prevCtx.skillTypes ?? {}) };
      for (const st of [...(gem.skillTypes ?? []), ...compatible.flatMap(c => c.gem.addSkillTypes ?? [])]) {
        skillTypes[st] = true;
        skillTypes[st.toLowerCase().replace(/[\s_-]+/g, '')] = true;
      }
      const isAttack = Boolean((gem.modFlags ?? 0) & ModFlag.Attack);
      const skillFlags =
        (gem.modFlags ?? 0) |
        (gem.skillTypes?.includes('Hit') ? ModFlag.Hit : 0) |
        (isAttack ? activeWeaponFlags : 0);
      const skillKw = gem.keywordFlags ?? 0;
      player.setEvalContext({ ...prevCtx, skillTypes });
      try {
        for (const element of ['Fire', 'Cold', 'Lightning']) {
          const stat = element + 'Exposure';
          // Generic InflictExposure qualifies every element. Active skills also inherit
          // eligible player/equipment Exposure chance sources (`CalcPerform.lua:382-398, 3750-3753`),
          // establishing Config availability even when no gem has its own Exposure mod.
          const skillCanApply = mods.some(mod => mod.name === stat + 'Chance' || mod.name === 'InflictExposure');
          const inheritedCanApply =
            player.sum('BASE', stat + 'Chance', skillFlags, skillKw) > 0 ||
            player.flag('InflictExposure', skillFlags, skillKw);
          const canApply = skillCanApply || inheritedCanApply;
          if (canApply) enemy.setCondition('SkillCanApply' + stat, true);
          const inc = mods.reduce((total, mod) =>
            mod.type === 'INC' && (mod.name === stat + 'Effect' || mod.name === 'ExposureEffect')
              ? total + Number(mod.value) : total, 0);
          if (!inc) continue;
          const sources = effects.filter(({ gem }) => gem.compiledMods?.some(mod => mod.name === stat))
            .map(({ gem }) => gem.name.en);
          if (canApply) sources.push('Config');
          for (const source of sources) {
            enemy.addMod({ name: stat + 'Effect:' + source, type: 'MAX', value: inc,
              flags: 0, keywordFlags: 0, source: gem.name.en });
          }
        }
      } finally {
        player.setEvalContext(prevCtx);
      }
    }
  }
}
