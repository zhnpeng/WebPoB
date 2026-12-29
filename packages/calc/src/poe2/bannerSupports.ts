import type { GemDefinition, GemInstance, SkillGroup } from '@webpob/core';
import { getGemById } from '@webpob/data';
import { resolveGemBonuses, resolveSupportGemLevelBonus } from '../gemBonus.js';
import type { ModDB } from '../modDb.js';
import { parseSupportFamily, resolveCompatibleSupports } from '../supportCompatibility.js';

export const POE2_GEM_LEVEL_REQS = [0, 3, 6, 10, 14, 18, 22, 26, 31, 36, 41, 46, 52, 58, 64, 66, 72, 78, 84, 90];

export function isEnduringLegacy(def: GemDefinition): boolean {
  return def.id === 'poe2_enduringlegacy' || def.name.en === 'Enduring Legacy';
}

export function supportsBanner(def: GemDefinition): boolean {
  const types = def.skillTypes ?? [];
  return def.category === 'active' && (types.includes('Banner') || def.gemType === 'Banner') &&
    !types.includes('UsedByProxy') && !types.includes('Triggered');
}

const uhtredOtherSupports: Readonly<Partial<Record<string, number>>> = {
  poe2_uhtredexodussupport: 0,
  poe2_uhtredomensupport: 1,
  poe2_uhtredaugurysupport: 2,
};

type LinkedSupport = { gem: GemDefinition; instance: GemInstance };
type SocketedBonuses = Parameters<typeof resolveGemBonuses>[2];

export function resolvePoe2LinkedSupports(
  def: GemDefinition, gem: GemInstance, group: SkillGroup, supports: readonly LinkedSupport[],
): LinkedSupport[] {
  const { compatible } = resolveCompatibleSupports(def, supports, {
    activeInstance: gem,
    activeIsFromItem: Boolean(gem.fromItem || group.source?.startsWith('Item:')),
  });
  const byFamily = new Map<string, LinkedSupport>();
  for (const support of compatible) {
    const { familyKey, tier } = parseSupportFamily(support.gem);
    const existing = byFamily.get(familyKey);
    if (existing?.gem.id === support.gem.id) {
      const { level, quality } = support.instance;
      const isStronger = level > existing.instance.level
        || (level === existing.instance.level && quality > existing.instance.quality);
      if (!isStronger) continue;
    } else if (existing && tier < parseSupportFamily(existing.gem).tier) {
      continue;
    }
    // Distinct gems of the same tier replace the earlier socket in their family.
    byFamily.set(familyKey, support);
  }
  const otherSupports = byFamily.size - 1;
  return [...byFamily.values()].filter(({ gem }) => {
    const required = uhtredOtherSupports[gem.id];
    return required === undefined || required === otherSupports;
  });
}

export function resolvePoe2LinkedSupportEffects(
  def: GemDefinition, gem: GemInstance, group: SkillGroup, supports: readonly LinkedSupport[],
  db: ModDB, rules: SocketedBonuses,
) {
  return resolvePoe2LinkedSupports(def, gem, group, supports).map(support => {
    const { gem: supportDef, instance } = support;
    const supportBonus = resolveGemBonuses(supportDef, db, rules);
    const level = Math.min(40, Math.max(1, instance.level + supportBonus.levelBonus));
    const quality = instance.quality + supportBonus.qualityBonus;
    const levelMods = level === 20 ? undefined : supportDef.levelScaling?.[level]?.compiledMods;
    const bonus = resolveSupportGemLevelBonus(levelMods ? { ...supportDef, compiledMods: levelMods } : supportDef, def, level);
    return { ...support, level, quality, ...bonus };
  });
}

export function resolvePoe2LinkedGemBonuses(
  def: GemDefinition, gem: GemInstance, group: SkillGroup, supports: readonly LinkedSupport[],
  db: ModDB, rules: SocketedBonuses,
) {
  let levelBonus = 0;
  let qualityBonus = 0;
  for (const bonus of resolvePoe2LinkedSupportEffects(def, gem, group, supports, db, rules)) {
    levelBonus += bonus.levelBonus;
    qualityBonus += bonus.qualityBonus;
  }
  return { levelBonus, qualityBonus };
}

export function enduringLegacy(
  group: SkillGroup, db: ModDB, rules: SocketedBonuses = [], lookupGem = getGemById,
) {
  for (const gem of group.gems) {
    if (!gem.enabled || gem.enableGlobal1 === false) continue;
    const def = lookupGem('poe2', gem.gemId);
    if (!def || !isEnduringLegacy(def)) continue;
    const supports = group.gems.flatMap(instance => {
      const support = instance.enabled && lookupGem('poe2', instance.gemId);
      return support && support.category === 'support' ? [{ gem: support, instance }] : [];
    });
    const bonus = resolveGemBonuses(def, db, rules);
    const linked = resolvePoe2LinkedGemBonuses(def, gem, group, supports, db, rules);
    const level = Math.max(1, Math.min(40, gem.level + bonus.levelBonus + linked.levelBonus));
    return { areaMore: level - 61, auraMore: level - 70 };
  }
}

export function isPoe2BannerActive(
  enduringLegacyAuraMore: number | undefined, bannerPlanted: unknown, globalBannerPlanted: boolean | undefined,
): boolean {
  return enduringLegacyAuraMore !== undefined
    ? bannerPlanted !== false
    : Boolean(globalBannerPlanted || bannerPlanted === true);
}

export function ezomyteCurseMultiplier(def: GemDefinition, level: number, quality: number): number | undefined {
  if (!def.skillTypes?.includes('AppliesCurse') || def.skillTypes.includes('InbuiltTrigger')) return undefined;
  // CalcTools.buildSkillInstanceStats truncates quality before adding the level stat.
  return (44 + Math.max(1, Math.min(40, level)) + Math.trunc(Math.max(0, quality) / 4)) / 100;
}
