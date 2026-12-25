import type { ItemGrantedSkillRef } from '@webpob/core';
import { findGemByName, findPoe2ItemTriggeredSkill, getGemById } from '@webpob/data';

// PoB2 Skills/other.lua effects without a skill gem. The support's secondary
// effect can have a different name and trigger from the item effect.
const effects = [
  ['Crater', 'TriggeredCraterFromEnduranceChargePlayer', 'SupportCraterPlayer'],
  ['Bone Shrapnel Explosion', 'TriggeredBoneShrapnelOnPinPlayer', 'SupportBoneShrapnelPlayer', 'Bone Shrapnel'],
  ['Accelerated Growth', 'TriggeredAcceleratedGrowthOnDrenchPlayer', 'SupportExplosiveGrowthPlayer'],
  ['Elemental Discharge', 'TriggeredElementalDischargeOnConsumeIgnitePlayer', 'SupportElementalDischargePlayer'],
] as const;

export function itemGrantKey(name: string, level: number): string {
  return `${level}:${name.trim().toLowerCase()}`;
}

// Item text encodes only the display name and level. Keep any other identity
// on the XML Item so it survives even when there's no linked Skill group.
export function itemGrantIdOverrides(grants: ItemGrantedSkillRef[] | undefined): string | undefined {
  const overrides = grants?.filter(g => g.skillId && g.skillId !== poe2ItemEffect(g.name)?.skillId);
  if (!overrides?.length) return;
  return JSON.stringify(Object.fromEntries(overrides.map(g => [itemGrantKey(g.name, g.level), g.skillId])));
}

export function parseItemGrantIds(raw: string | undefined): Map<string, string> | undefined {
  if (!raw) return;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const ids = new Map<string, string>();
    for (const [key, id] of Object.entries(parsed)) {
      if (typeof id === 'string' && id.trim()) ids.set(key, id.trim());
    }
    return ids;
  } catch {
    // Malformed optional metadata must not prevent the normal item text import.
    return;
  }
}

export function identifyItemGrant(grant: ItemGrantedSkillRef, overrides?: ReadonlyMap<string, string>): ItemGrantedSkillRef {
  const effect = poe2ItemEffect(grant.name);
  const name = effect?.name ?? grant.name;
  const skillId = grant.skillId || overrides?.get(itemGrantKey(name, grant.level)) || effect?.skillId;
  return skillId ? { ...grant, name, skillId } : grant;
}

export function poe2ItemEffect(ref: string | undefined) {
  const key = ref?.trim().toLowerCase();
  if (!key) return;
  const gem = findGemByName('poe2', key);
  const triggered = findPoe2ItemTriggeredSkill(key);
  for (const [name, skillId, supportId, alias] of effects) {
    if (key !== skillId.toLowerCase() && key !== name.toLowerCase() &&
        key !== alias?.toLowerCase() &&
        triggered?.id !== skillId &&
        !gem?.altIds?.includes(supportId)) continue;
    // GemInstance requires a local key even when upstream emits only skillId.
    const active = getGemById('poe2', skillId);
    return { name, skillId, supportId, gemId: active?.category === 'active' ? active.id : skillId };
  }
}
