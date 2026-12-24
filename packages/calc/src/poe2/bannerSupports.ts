import type { GemDefinition, SkillGroup } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { resolveGemBonuses } from '../gemBonus.js';
import type { ModDB } from '../modDb.js';

export const POE2_GEM_LEVEL_REQS = [0, 3, 6, 10, 14, 18, 22, 26, 31, 36, 41, 46, 52, 58, 64, 66, 72, 78, 84, 90];

export function isEnduringLegacy(def: GemDefinition): boolean {
  return def.id === 'poe2_enduringlegacy' || def.name.en === 'Enduring Legacy';
}

export function supportsBanner(def: GemDefinition): boolean {
  const types = def.skillTypes ?? [];
  return def.category === 'active' && (types.includes('Banner') || def.gemType === 'Banner') &&
    !types.includes('UsedByProxy') && !types.includes('Triggered');
}

export function enduringLegacy(group: SkillGroup, db: ModDB) {
  for (const gem of group.gems) {
    if (!gem.enabled) continue;
    const def = getGemById('poe2', gem.gemId);
    if (!def || !isEnduringLegacy(def)) continue;
    const level = Math.max(1, Math.min(40, gem.level + resolveGemBonuses(def, db, []).levelBonus));
    return { areaMore: level - 61, auraMore: level - 70 };
  }
}

export function ezomyteCurseMultiplier(def: GemDefinition, level: number, quality: number): number | undefined {
  if (!def.skillTypes?.includes('AppliesCurse') || def.skillTypes.includes('InbuiltTrigger')) return undefined;
  // CalcTools.buildSkillInstanceStats truncates quality before adding the level stat.
  return (44 + Math.max(1, Math.min(40, level)) + Math.trunc(Math.max(0, quality) / 4)) / 100;
}
