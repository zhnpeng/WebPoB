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

export function identifyItemGrant(grant: ItemGrantedSkillRef): ItemGrantedSkillRef {
  const effect = poe2ItemEffect(grant.name);
  return effect ? { ...grant, name: effect.name, skillId: grant.skillId || effect.skillId } : grant;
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
