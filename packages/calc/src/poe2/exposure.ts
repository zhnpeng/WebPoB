import { isSlotActiveForWeaponSet, type Build } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { resolveGemBonuses } from '../gemBonus.js';
import type { ModDB } from '../modDb.js';
import { resolveCompatibleSupports } from '../supportCompatibility.js';

/** Exposure effect belongs to the skill that applied it. Config uses the best eligible skill. */
export function collectPoe2ExposureEffects(build: Build, player: ModDB, enemy: ModDB): void {
  for (const group of build.skills) {
    if (!group.enabled || !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, build.game) ||
      (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet))) continue;
    const gems = group.gems.flatMap(instance => {
      const gem = instance.enabled && getGemById('poe2', instance.gemId);
      return gem ? [{ gem, instance }] : [];
    });
    if (!gems.some(({ gem }) => gem.compiledMods?.some(mod => mod.name.includes('Exposure')))) continue;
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
      for (const element of ['Fire', 'Cold', 'Lightning']) {
        const stat = element + 'Exposure';
        // Generic InflictExposure qualifies every element. Direct sources such
        // as Frost Bomb scale their own magnitude independently of Config.
        const canApply = mods.some(mod => mod.name === stat + 'Chance' || mod.name === 'InflictExposure');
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
    }
  }
}
