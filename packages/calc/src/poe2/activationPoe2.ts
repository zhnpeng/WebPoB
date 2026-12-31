import { KeywordFlag, type GemDefinition } from '@webpob/core';

// PoB2 1c42e596, Skills/other.lua, ByrnabasTornadoLightningPlayer.
// The compact catalog shares the cold parent and only stores variant grant IDs.
const lightning: [number, number][] = [
  [1,6],[1,8],[1,11],[1,14],[1,18],[1,22],[1,27],[2,33],[2,39],[2,46],
  [3,54],[3,64],[4,74],[5,86],[5,99],[6,115],[7,133],[8,153],[9,176],[11,202],
  [12,232],[14,266],[16,306],[18,351],[21,404],[24,464],[28,533],[32,613],[37,706],[43,813],
  [49,937],[57,1081],[66,1248],[76,1443],[88,1669],[102,1934],[118,2243],[137,2604],[159,3028],[186,3525],
];

export function lightningStormCaster(parent: GemDefinition): GemDefinition {
  const { ColdMin, ColdMax, ...common } = parent.skillData ?? {};
  return {
    ...parent, grantedEffectId: 'ByrnabasTornadoLightningPlayer',
    stats: ['Deals 11 to 202 Lightning Damage'], statsZh: ['造成 11 至 202 闪电伤害'], statsZhTw: ['造成 11 至 202 閃電傷害'],
    baseCritChance: 9, baseDamage: { Lightning: lightning[19]! },
    keywordFlags: (parent.keywordFlags & ~KeywordFlag.Cold) | KeywordFlag.Lightning,
    tags: parent.tags.map(tag => tag === 'cold' ? 'lightning' : tag),
    skillTypes: parent.skillTypes?.map(type => type === 'Cold' ? 'Lightning' : type),
    skillData: { ...common, CritChance: 9, LightningMin: 11, LightningMax: 202 },
    levelScaling: Object.fromEntries(lightning.map((range, i) => [i + 1, {
      baseDamage: { Lightning: range },
    }])),
  };
}

// These item effects require an external event. Cooldown only limits the
// frequency of an existing event and cannot create one by itself.
export const externalItemTriggers = new Set([
  'poe2_triggeredbloodnovafromlifeflask', 'poe2_triggeredmoonbeamfrompowercharge',
  'poe2_triggeredburiedbladefromfrenzycharge',
  'poe2_triggeredtoxicpustuleonpoison', 'poe2_triggeredfleshchunksonkill',
  'poe2_triggeredskitteringstoneonslam', 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
]);
