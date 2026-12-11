/** Linked-support compatibility and buff-effect scaling for PoE 2 Offerings. */
import { type GemDefinition, type SkillGroup, type WeaponSetId } from '@webpob/core';
import { ModDB } from '../modDb.js';
import { resolveCompatibleSupports } from '../supportCompatibility.js';

/** Linked BuffEffect supports scale Offering buffs separately from their damage. */
export function resolvePoe2OfferingSupportEffects(
  groups: readonly SkillGroup[],
  weaponSet: WeaponSetId,
  getGem: (id: string) => GemDefinition | undefined,
): Record<string, number> {
  const effects: Record<string, number> = {};
  for (const group of groups) {
    if (!group.enabled || group.weaponSets?.length && !group.weaponSets.includes(weaponSet)) continue;
    for (const instance of group.gems) {
      const active = getGem(instance.gemId);
      if (!instance.enabled || active?.category !== 'active' || !active.skillTypes?.includes('Offering')) continue;
      const supports = group.gems.filter(gem => gem.enabled).flatMap(gem => {
        const def = getGem(gem.gemId);
        return def?.category === 'support' ? [def] : [];
      });
      const db = new ModDB();
      const context = db.getEvalContext();
      db.setEvalContext({ ...context, skillTypes: Object.fromEntries((active.skillTypes ?? []).map(type => [type, true])) });
      for (const support of resolveCompatibleSupports(active, supports).compatible) {
        db.addMods((support.compiledMods ?? []).filter(mod => mod.name === 'BuffEffect').map(mod => ({
          ...mod, flags: mod.flags ?? 0, keywordFlags: mod.keywordFlags ?? 0, source: 'Offering support effect',
        })));
      }
      effects[active.name.en] = Math.max(0, 1 + db.sum('INC', 'BuffEffect') / 100) * db.more('BuffEffect');
    }
  }
  return effects;
}
