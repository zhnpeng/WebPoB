import { activeGrants, orderedActiveEffects } from '../grantedEffects.js';
import type { GrantV1 } from '@webpob/core';
import { itemPustule, poisonSecondary, poisonSpores } from './poe2Sync2779Mechanics.js';
import { KeywordFlag, ModFlag, type CompiledGemMod, type GameId, type GemDefinition, type GemInstance, type GemLevelStats, type SkillGroup, type DamageType } from '@webpob/core';
import { canSupportActiveSkill } from '../supportCompatibility.js';
import { getPoe2SecondaryGrantedEffect, getPoe2SecondarySkillData, isPoe2MetaGemDefinition } from '../multiPartAndMetaRuntime.js';
import {
  SKITTERING_STONE,
  isPoe2SpectreOrCompanionGemId,
  resolveBoundPoe2SummonGemId,
  resolvePoe2MinionProfile,
} from './poe2SpectreOffence.js';

interface SupportEffectMetadata {
  compiledMods?: CompiledGemMod[];
  skillData?: GemLevelStats['skillData'];
  supportContext?: 'attack' | 'spell';
  customName?: { en: string; zh: string; zhTw?: string };
  skillTypes: string[];
  castTime: number;
  cooldown: number;
  baseCritChance: number;
  attackMultipliers?: number[];
  damageType?: DamageType;
  damageByLevel?: number[][];
  elementalDamageByLevel?: number[][];
  triggerOnCrit: boolean;
  allowTriggered: boolean;
  manaFlareCurrentManaPct?: number;
  triggerOnUse?: boolean;
  requiresFullMana?: boolean;
  explodeCorpse?: boolean;
  corpseExplosionLifeMultiplier?: number;
  corpseExplosionDamageType?: DamageType;
  hitTimeOverride?: number;
  duration?: number;
  radius?: number;
  decayPerSecondByLevel?: number[];
  corruptedBloodAmountByLevel?: number[];
  debuff?: boolean;
  noDirectHit?: boolean;
  dotIsArea?: boolean;
  requiresEnemyCondition?: 'Ignited' | 'Frozen' | 'Pinned' | 'Bleeding';
  triggerChancePct?: number;
  assumingEveryHitKills?: boolean;
  detonationTime?: number;
  remainingBleedDamagePct?: number;
  baseProjectiles?: number;
  globalMaxFragments?: number;
}

const CORRUPTED_CRY_AMOUNT_BY_LEVEL = [
  13, 24, 41, 60, 82, 108, 138, 173, 213, 259,
  314, 377, 450, 536, 636, 752, 889, 1049, 1237, 1458,
  1717, 2023, 2385, 2811, 3317, 3916, 4628, 5475, 6485, 7691,
  9134, 10863, 12940, 15438, 18448, 22084, 26483, 31816, 38296, 46183,
];

const TWISTED_PACT_AMOUNT_BY_LEVEL = [
  25, 48, 79, 116, 158, 206, 260, 323, 395, 476,
  570, 678, 801, 943, 1105, 1292, 1507, 1755, 2041, 2372,
  2754, 3196, 3708, 4303, 4994, 5798, 6735, 7828, 9105, 10599,
  12349, 14403, 16817, 19658, 23007, 26960, 31636, 37173, 43741, 51546,
];

const FALLBACK_SUPPORT_GRANTED_EFFECTS: Record<string, readonly string[]> = {
  SupportLivingLightningPlayer: ['LivingLightningZapAttack', 'LivingLightningZapSpell'],
  SupportLivingLightningPlayerTwo: ['LivingLightningZapAttackTwo', 'LivingLightningZapSpellTwo'],
  SupportSkitteringStonePlayer: ['TriggeredSkitteringStonePlayer'],
  SupportSkitteringStonePlayerTwo: ['TriggeredSkitteringStonePlayerTwo'],
  SupportBurstingPlaguePlayer: ['PlagueBurstPlayer'],
  SupportPoisonSporesPlayer: ['TriggeredPoisonSporesPustulePlayer'],
  SupportBloodNovaPlayer: ['TriggeredBloodNovaPlayer'],
  SupportElementalDischargePlayer: ['TriggeredElementalDischargePlayer'],
  SupportCorruptingCryPlayer: ['TriggeredCorruptingCryPlayer'],
  SupportCorruptingCryPlayerTwo: ['TriggeredCorruptingCryTwoPlayer'],
  SupportCorruptingCryPlayerThree: ['TriggeredCorruptingCryThreePlayer'],
  SupportHaemocrystalsPlayer: ['TriggeredHaemocrystalsPlayer'],
};

const CORRUPTED_CRY: SupportEffectMetadata = {
  customName: { en: 'Corrupted Cry', zh: '腐化战吼', zhTw: '汙染戰吼' },
  skillTypes: ['Duration', 'Triggerable', 'Triggered', 'InbuiltTrigger', 'AttackInPlace', 'SkillGrantedBySupport'],
  castTime: 1, cooldown: 0, baseCritChance: 0,
  debuff: true, noDirectHit: true, dotIsArea: false,
  triggerOnCrit: false, allowTriggered: true,
  corruptedBloodAmountByLevel: CORRUPTED_CRY_AMOUNT_BY_LEVEL,
  compiledMods: [
    { name: 'UsesMonsterPower', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, target: 'player' },
    { name: 'CorruptedBloodMultiplyByMonsterPower', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
    { name: 'CorruptedBlood', type: 'MORE', value: -50, flags: 0, keywordFlags: 0,
      tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Unique' }] },
  ],
};

const BLOOD_NOVA_LIFE_PCT = 25;

function barbsEffect(tier: 'I' | 'II' | 'III'): SupportEffectMetadata {
  return {
    customName: { en: `Barbs ${tier}`, zh: `荆棘倒刺 ${tier}`, zhTw: `倒刺 ${tier}` },
    skillTypes: ['Damage', 'SkillGrantedBySupport', 'AttackInPlace', 'Thorns'],
    castTime: 0, cooldown: 0, baseCritChance: 0,
    triggerOnCrit: false, allowTriggered: true,
    skillData: { thorns: true, triggeredOnHitBySupportedSkill: true },
    compiledMods: tier === 'III'
      ? [{ name: 'DoubleDamageChance', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 }]
      : [],
  };
}

/** Explicit secondary-effect contract from PoB2 Data/Skills/sup_*.lua.
 * IDs are opaque: FanTheFlamesPlayer is an attack despite lacking an Attack suffix. */
const skitteringStone: SupportEffectMetadata = {
  customName: { en: 'Skittering Stone', zh: '飞掠石', zhTw: '飛掠之石' },
  skillTypes: ['SkillGrantedBySupport', 'CreatesMinion', 'Triggerable', 'Triggered', 'InbuiltTrigger', 'Duration', 'AttackInPlace'],
  castTime: 1, cooldown: 0, duration: 20, baseCritChance: 0, triggerOnCrit: false, allowTriggered: true,
};

// Both tiers use the same level 1–40 tables from minion.lua. Only the minion limit changes.
function livingBolt(attack: boolean): SupportEffectMetadata {
  return {
    customName: attack ? { en: 'Living Bolt (Attack)', zh: '活体电光（攻击）', zhTw: '活體電光（攻擊）' }
      : { en: 'Living Bolt (Spell)', zh: '活体电光（法术）', zhTw: '活體電光（法術）' },
    supportContext: attack ? 'attack' : 'spell',
    skillTypes: [...(attack ? ['Attack', 'Melee', 'AttackInPlace'] : ['Spell']), 'Hit', 'Lightning', 'Chains',
      'CannotTerrainChain', 'UsedByProxy', 'SkillGrantedBySupport', 'Cooldown'],
    castTime: attack ? 1 : 2.5, cooldown: 0.25, baseCritChance: attack ? 0 : 9,
    allowTriggered: true, triggerOnCrit: false,
    skillData: { livingBolt: true, timeOverride: 0.14, hitTimeOverride: 0.14, showAverage: false },
    compiledMods: [
      { name: 'ChainCountMax', type: 'BASE', value: 3, flags: 0, keywordFlags: 0 },
      ...(attack ? [{ name: 'SkillPhysicalDamageConvertToLightning', type: 'BASE' as const, value: 100, flags: 0, keywordFlags: 0 }] : []),
    ],
    ...(attack ? { attackMultipliers: [10,11,12,13,14,15,16,17,18,18,19,20,21,21,22,23,24,25,26,26,27,28,29,30,31,32,33,34,35,37,38,39,40,42,43,44,46,47,49,51] }
      : { damageType: 'Lightning' as const, damageByLevel: [[1,2],[1,3],[1,4],[1,5],[1,7],[1,8],[1,10],[1,11],[1,14],[1,16],[1,18],[1,21],[1,24],[1,28],[2,32],[2,36],[2,41],[2,46],[3,52],[3,58],[3,66],[4,74],[4,83],[5,94],[6,105],[6,118],[7,133],[8,149],[9,167],[10,188],[11,211],[12,237],[14,267],[16,300],[18,337],[20,379],[22,427],[25,481],[29,543],[32,612]] }),
  };
}

const SUPPORT_EFFECTS: Record<string, SupportEffectMetadata> = {
  LivingLightningZapAttack: livingBolt(true),
  LivingLightningZapAttackTwo: livingBolt(true),
  LivingLightningZapSpell: livingBolt(false),
  LivingLightningZapSpellTwo: livingBolt(false),
  TriggeredSkitteringStonePlayer: skitteringStone,
  TriggeredSkitteringStonePlayerTwo: skitteringStone,
  PlagueBurstPlayer: {
    customName: { en: 'Plague Burst', zh: '疫源爆发', zhTw: '疫源爆發' },
    skillTypes: ['Triggerable', 'Triggered', 'InbuiltTrigger', 'Hit', 'SkillGrantedBySupport',
      'Area', 'Physical', 'Chaos', 'AttackInPlace', 'Cooldown'],
    castTime: 1, cooldown: 0.1, baseCritChance: 5, radius: 18,
    triggerOnCrit: false, allowTriggered: true,
    compiledMods: [{ name: 'CannotPoison', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 }],
  },
  TriggeredPoisonSporesPustulePlayer: poisonSpores,
  TriggeredBloodNovaPlayer: {
    customName: { en: 'Blood Nova', zh: '鲜血新星', zhTw: '鮮血新星' },
    supportContext: 'attack',
    skillTypes: ['Attack', 'Hit', 'Physical', 'SkillGrantedBySupport', 'Triggerable', 'Cooldown',
      'Triggered', 'InbuiltTrigger', 'Area', 'AttackInPlace', 'NonWeaponAttack', 'UseGlobalStats', 'Duration'],
    castTime: 0, cooldown: 4, baseCritChance: 8, radius: 20,
    triggerOnCrit: false, allowTriggered: true,
    skillData: { currentLifePercentage: true, bloodNovaCurrentLifePct: BLOOD_NOVA_LIFE_PCT,
      storedUses: 1, cannotBeEvaded: true, showAverage: true },
    // SkillStatMap divides the consumed percentage by 100 before PercentStat rounds it up.
    compiledMods: ['PhysicalMin', 'PhysicalMax'].map((name): CompiledGemMod => ({
      name, type: 'BASE', value: BLOOD_NOVA_LIFE_PCT / 100, flags: 0, keywordFlags: 0,
      tags: [{ type: 'PercentStat', stat: 'LifeUnreserved', percentVar: 'CurrentLifePercentage' }],
    })),
    attackMultipliers: [
      100, 110, 121, 131, 141, 151, 160, 169, 176, 183,
      191, 198, 206, 214, 222, 230, 238, 247, 255, 264,
      272, 281, 291, 300, 310, 321, 331, 342, 354, 365,
      378, 390, 403, 416, 430, 445, 459, 475, 490, 507,
    ],
  },
  TriggeredBarbsPlayer: barbsEffect('I'),
  TriggeredBarbsPlayerTwo: barbsEffect('II'),
  TriggeredBarbsPlayerThree: barbsEffect('III'),
  StompingGroundShockwavePlayer: {
    customName: { en: 'Stomping Ground Shockwave', zh: '震撼大地冲击波', zhTw: '重踏地面衝擊波' },
    skillTypes: ['Attack', 'Hit', 'Area', 'Triggered', 'InbuiltTrigger', 'Triggerable',
      'SkillGrantedBySupport', 'NoAttackOrCastTime', 'AttackInPlace'],
    castTime: 1, cooldown: 0, baseCritChance: 0, radius: 20,
    triggerOnCrit: false, allowTriggered: true, triggerOnUse: true,
    skillData: { showAverage: true },
    attackMultipliers: [
      50, 55, 60, 66, 71, 77, 82, 87, 91, 96,
      101, 106, 111, 116, 122, 128, 135, 141, 149, 156,
      164, 172, 181, 190, 199, 209, 219, 230, 242, 254,
      267, 280, 294, 309, 324, 340, 357, 375, 394, 414,
    ],
  },
  TriggeredBoneShrapnelPlayer: {
    customName: {"en": "Bone Shrapnel", "zh": "骨片飞溅", "zhTw": "骨片飛濺"},
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "Physical", "SkillGrantedBySupport", "AttackInPlace", "Spell"],
    castTime: 1,
    cooldown: 0,
    baseCritChance: 13,
    radius: 20,
    explodeCorpse: true,
    corpseExplosionLifeMultiplier: 0.25,
    corpseExplosionDamageType: "Physical",
    triggerOnCrit: false,
    allowTriggered: true,
    assumingEveryHitKills: true,
    requiresEnemyCondition: "Pinned",
  },
  TriggeredSupportFrozenSpiteIceFragmentPlayer: {
    customName: {"en": "Ice Fragments", "zh": "冰霜碎片", "zhTw": "冰霜碎片"},
    skillTypes: ["InbuiltTrigger", "Triggered", "Triggerable", "Hit", "Projectile", "ProjectileNoCollision", "DetonatesAfterTime", "Area", "Cold", "AttackInPlace", "Fragment", "IceFragment", "SkillGrantedBySupport"],
    castTime: 0,
    cooldown: 0,
    baseCritChance: 0,
    explodeCorpse: true,
    corpseExplosionLifeMultiplier: 0.1,
    corpseExplosionDamageType: "Cold",
    triggerOnCrit: false,
    allowTriggered: true,
    requiresEnemyCondition: "Frozen",
  },
  TriggeredFieryDeathPlayer: {
    customName: {"en": "Fiery Death", "zh": "烈焰之死", "zhTw": "烈焰之死"},
    skillTypes: ["Spell", "Hit", "SkillGrantedBySupport", "Triggerable", "Triggered", "InbuiltTrigger", "Fire", "TargetsDestructibleCorpses", "Area", "AttackInPlace"],
    castTime: 1,
    cooldown: 0,
    baseCritChance: 8,
    explodeCorpse: true,
    corpseExplosionLifeMultiplier: 0.1,
    corpseExplosionDamageType: "Fire",
    triggerOnCrit: false,
    allowTriggered: true,
    requiresEnemyCondition: "Ignited",
    triggerChancePct: 60,
    assumingEveryHitKills: true,
  },
  TriggeredLundarasGalePlayer: {
    customName: {"en": "Gale", "zh": "狂风", "zhTw": "狂風"},
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "Wind", "InteractsWithElementalGround", "AttackInPlace", "Spell", "Projectile", "ProjectilesNotFromUser", "Duration", "Physical"],
    castTime: 0,
    cooldown: 0,
    baseCritChance: 7,
    hitTimeOverride: 0.66,
    duration: 2,
    damageType: "Physical",
    damageByLevel: [[7.0, 10.0], [9.0, 14.0], [12.0, 19.0], [16.0, 24.0], [20.0, 30.0], [25.0, 37.0], [30.0, 45.0], [35.0, 53.0], [42.0, 63.0], [49.0, 73.0], [56.0, 85.0], [65.0, 98.0], [75.0, 112.0], [85.0, 128.0], [97.0, 146.0], [111.0, 166.0], [125.0, 188.0], [142.0, 213.0], [160.0, 240.0], [180.0, 271.0], [203.0, 305.0], [229.0, 343.0], [257.0, 386.0], [289.0, 434.0], [325.0, 487.0], [365.0, 547.0], [410.0, 615.0], [460.0, 690.0], [517.0, 775.0], [580.0, 870.0], [652.0, 978.0], [732.0, 1098.0], [823.0, 1234.0], [925.0, 1388.0], [1041.0, 1561.0], [1171.0, 1757.0], [1319.0, 1979.0], [1486.0, 2230.0], [1676.0, 2514.0], [1891.0, 2836.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredElementalDischargePlayer: {
    customName: { en: 'Elemental Discharge', zh: '元素解放', zhTw: '元素解放' },
    skillTypes: ['Spell', 'Hit', 'SkillGrantedBySupport', 'Triggerable', 'Cooldown', 'Triggered', 'InbuiltTrigger',
      'Area', 'AttackInPlace', 'Cold', 'Fire', 'Lightning'],
    castTime: 1, cooldown: 1, baseCritChance: 10, triggerOnCrit: false, allowTriggered: true,
    compiledMods: [
      { name: 'DealNoPhysical', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
      { name: 'DealNoChaos', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
      ...(['Fire', 'Cold', 'Lightning'] as const).map((type, index): CompiledGemMod => ({
        name: `DealNo${type}`, type: 'FLAG', value: true, flags: 0, keywordFlags: 0,
        tags: [{ type: 'Condition', var: ['IgniteConsumed', 'FreezeConsumed', 'ShockConsumed'][index]!, neg: true }],
      })),
    ],
    elementalDamageByLevel: [[6,9,1,15,16,23],[9,14,1,21,23,34],[13,20,2,31,33,49],[18,27,2,42,44,66],[23,34,3,55,57,86],[29,44,4,69,73,109],[36,54,4,85,90,135],[44,66,5,104,110,164],[53,79,7,125,132,198],[63,95,8,150,158,237],[75,112,9,178,187,281],[88,133,11,210,221,332],[104,156,13,247,260,390],[122,183,15,289,304,456],[142,213,18,337,355,533],[165,248,21,393,414,621],[192,289,24,457,481,722],[223,335,28,531,559,838],[259,389,32,616,648,972],[301,451,38,714,751,1127],[348,522,44,827,871,1306],[403,605,50,958,1009,1513],[467,701,58,1110,1168,1753],[542,812,68,1286,1354,2031],[628,942,78,1491,1569,2354],[728,1092,91,1729,1820,2729],[845,1267,106,2006,2111,3167],[981,1471,123,2329,2452,3677],[1140,1709,142,2706,2849,4273],[1325,1988,166,3148,3313,4970],[1543,2315,193,3665,3858,5786],[1798,2698,225,4271,4496,6744],[2098,3148,262,4984,5246,7869],[2451,3677,306,5822,6128,9192],[2867,4301,358,6810,7168,10752],[3358,5037,420,7975,8395,12593],[3938,5908,492,9354,9846,14769],[4625,6938,578,10985,11564,17346],[5440,8161,680,12921,13601,20401],[6408,9613,801,15220,16021,24032]],
  },
  TriggeredDecayingHexPlayer: {
    compiledMods: [{ name: 'Multiplier:ChaosDebuff', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, target: 'enemy' }],
    customName: {"en": "Profane Decay", "zh": "亵渎腐朽", "zhTw": "褻瀆腐朽"},
    skillTypes: ["Chaos", "Spell", "DamageOverTime", "AppliesDecay", "Duration", "Triggerable", "Triggered", "InbuiltTrigger", "SkillGrantedBySupport"],
    castTime: 1,
    cooldown: 0,
    baseCritChance: 0,
    duration: 8,
    decayPerSecondByLevel: [4.1, 5.966666666666667, 8.633333333333333, 11.683333333333334, 15.166666666666666, 19.15, 23.716666666666665, 28.916666666666668, 34.85, 41.666666666666664, 49.43333333333333, 58.35, 68.56666666666666, 80.28333333333333, 93.71666666666667, 109.18333333333334, 126.95, 147.41666666666666, 171.01666666666668, 198.26666666666668, 229.73333333333332, 266.15, 308.3333333333333, 357.26666666666665, 414.1, 480.18333333333334, 557.1666666666666, 646.9333333333333, 751.7666666666667, 874.3666666666667, 1017.9666666666667, 1186.4166666666667, 1384.3166666666666, 1617.1666666666667, 1891.55, 2215.383333333333, 2598.2166666666667, 3051.516666666667, 3589.133333333333, 4227.783333333334],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredCorruptingCryPlayer: CORRUPTED_CRY,
  TriggeredCorruptingCryTwoPlayer: CORRUPTED_CRY,
  TriggeredCorruptingCryThreePlayer: {
    ...CORRUPTED_CRY,
    customName: { en: 'Twisted Pact', zh: '扭曲契约', zhTw: '扭曲契約' },
    corruptedBloodAmountByLevel: TWISTED_PACT_AMOUNT_BY_LEVEL,
  },
  // PoB2 #2750 (01b8050f8) Data/Skills/sup_str.lua:4388-4430: Haemocrystals granted fragment skill
  TriggeredHaemocrystalsPlayer: {
    customName: { en: 'Haemocrystals', zh: '赤炼水晶', zhTw: '血晶' },
    skillTypes: [
      'Triggerable', 'Triggered', 'InbuiltTrigger', 'Hit', 'Area', 'Physical',
      'SkillGrantedBySupport', 'AttackInPlace', 'Fragment', 'DetonatesAfterTime',
      'Projectile', 'ProjectileNoCollision', 'Cooldown',
    ],
    castTime: 1,
    cooldown: 0.5,
    baseCritChance: 0,
    radius: 20,
    detonationTime: 1.5,
    remainingBleedDamagePct: 8,
    baseProjectiles: 4,
    globalMaxFragments: 20,
    requiresEnemyCondition: 'Bleeding',
    compiledMods: [
      { name: 'CannotBleed', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
      { name: 'ProjectileCount', type: 'BASE', value: 3, flags: 0, keywordFlags: 0 },
    ],
    triggerOnCrit: false,
    allowTriggered: true,
  },

  // PoB2 1c90fe15 Data/Skills/sup_int.lua: Curse supports grant a
  // single spell effect, without an attack/spell display context.
  DoomBlastPlayer: {
    customName: { en: 'Doom Blast', zh: '末日爆裂', zhTw: '末日爆裂' },
    skillTypes: ['Spell', 'Area', 'Hit', 'Triggerable', 'Triggered', 'AreaSpell', 'Chaos', 'Cooldown', 'InbuiltTrigger', 'SkillGrantedBySupport'],
    castTime: 1,
    cooldown: 0.15,
    baseCritChance: 7,
    damageType: 'Chaos',
    damageByLevel: [[10, 18], [13, 24], [18, 33], [23, 42], [29, 54], [36, 66], [43, 80], [52, 96], [62, 115], [73, 135], [85, 158], [99, 184], [115, 214], [133, 247], [153, 285], [177, 328], [203, 376], [232, 431], [266, 494], [304, 565], [348, 646], [397, 738], [454, 843], [518, 963], [592, 1100], [676, 1256], [773, 1435], [883, 1641], [1010, 1876], [1156, 2147], [1324, 2458], [1516, 2816], [1739, 3229], [1996, 3706], [2292, 4257], [2636, 4895], [3033, 5634], [3495, 6491], [4031, 7486], [4655, 8645]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  DoomBlastPlayerTwo: {
    customName: { en: 'Doom Blast', zh: '末日爆裂', zhTw: '末日爆裂' },
    skillTypes: ['Spell', 'Area', 'Hit', 'Triggerable', 'Triggered', 'AreaSpell', 'Chaos', 'InbuiltTrigger', 'SkillGrantedBySupport'],
    castTime: 1,
    cooldown: 0,
    baseCritChance: 7,
    damageType: 'Chaos',
    damageByLevel: [[10, 18], [13, 24], [18, 33], [23, 43], [29, 54], [36, 67], [44, 82], [53, 98], [63, 117], [75, 138], [88, 163], [102, 190], [119, 222], [139, 257], [160, 298], [185, 344], [214, 397], [246, 457], [283, 526], [325, 604], [374, 694], [429, 798], [493, 916], [566, 1052], [651, 1208], [748, 1389], [859, 1596], [989, 1836], [1138, 2113], [1310, 2433], [1510, 2805], [1742, 3236], [2012, 3736], [2326, 4319], [2691, 4997], [3117, 5789], [3615, 6714], [4198, 7796], [4880, 9063], [5681, 10551]],
    triggerOnCrit: false,
    allowTriggered: false,
    triggerOnUse: true,
    skillData: { doomBlastOnCurseRemoved: true },
  },
  TriggeredExplosiveGrowthPlayerTwo: {
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "AttackInPlace", "Spell", "Physical"],
    castTime: 0.0,
    cooldown: 0.0,
    baseCritChance: 10.0,
    damageType: "Physical",
    damageByLevel: [[5.0, 7.0], [7.0, 10.0], [10.0, 15.0], [13.0, 20.0], [17.0, 26.0], [22.0, 33.0], [27.0, 40.0], [33.0, 49.0], [40.0, 59.0], [47.0, 71.0], [56.0, 84.0], [66.0, 100.0], [78.0, 117.0], [91.0, 137.0], [107.0, 160.0], [124.0, 186.0], [144.0, 216.0], [168.0, 251.0], [194.0, 292.0], [225.0, 338.0], [261.0, 392.0], [303.0, 454.0], [351.0, 526.0], [406.0, 609.0], [471.0, 706.0], [546.0, 819.0], [633.0, 950.0], [735.0, 1103.0], [855.0, 1282.0], [994.0, 1491.0], [1157.0, 1736.0], [1349.0, 2023.0], [1574.0, 2361.0], [1838.0, 2758.0], [2150.0, 3226.0], [2519.0, 3778.0], [2954.0, 4431.0], [3469.0, 5204.0], [4080.0, 6120.0], [4806.0, 7209.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredExplosiveGrowthPlayer: {
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "AttackInPlace", "Spell", "Physical"],
    castTime: 0.0,
    cooldown: 0.0,
    baseCritChance: 10.0,
    damageType: "Physical",
    damageByLevel: [[3.0, 5.0], [5.0, 7.0], [7.0, 10.0], [9.0, 13.0], [11.0, 17.0], [15.0, 22.0], [18.0, 27.0], [22.0, 33.0], [26.0, 40.0], [32.0, 47.0], [37.0, 56.0], [44.0, 66.0], [52.0, 78.0], [61.0, 91.0], [71.0, 107.0], [83.0, 124.0], [96.0, 144.0], [112.0, 168.0], [130.0, 194.0], [150.0, 225.0], [174.0, 261.0], [202.0, 303.0], [234.0, 351.0], [271.0, 406.0], [314.0, 471.0], [364.0, 546.0], [422.0, 633.0], [490.0, 735.0], [570.0, 855.0], [663.0, 994.0], [772.0, 1157.0], [899.0, 1349.0], [1049.0, 1574.0], [1226.0, 1838.0], [1434.0, 2150.0], [1679.0, 2519.0], [1969.0, 2954.0], [2313.0, 3469.0], [2720.0, 4080.0], [3204.0, 4806.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredCatalysingDischargePlayer: {
    supportContext: "spell",
    skillTypes: ["Spell", "Hit", "SkillGrantedBySupport", "Triggerable", "Cooldown", "Triggered", "InbuiltTrigger", "Area", "AttackInPlace", "Cold", "Fire", "Lightning", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.5,
    baseCritChance: 0.0,
    damageType: "Fire",
    damageByLevel: [],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredDeadlyCurrentPlayer: {
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Lightning", "SkillGrantedBySupport", "AttackInPlace", "Projectile", "ProjectilesNotFromUser", "Chains", "Spell", "Cooldown", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.2,
    baseCritChance: 10.0,
    damageType: "Lightning",
    damageByLevel: [[1.0, 11.0], [1.0, 14.0], [1.0, 19.0], [1.0, 25.0], [1.0, 32.0], [1.0, 39.0], [1.0, 47.0], [1.0, 56.0], [2.0, 66.0], [2.0, 77.0], [2.0, 89.0], [3.0, 103.0], [3.0, 119.0], [3.0, 136.0], [4.0, 156.0], [5.0, 177.0], [5.0, 202.0], [6.0, 229.0], [7.0, 259.0], [8.0, 294.0], [9.0, 332.0], [10.0, 375.0], [11.0, 423.0], [12.0, 478.0], [14.0, 539.0], [16.0, 608.0], [18.0, 686.0], [20.0, 773.0], [22.0, 872.0], [25.0, 984.0], [28.0, 1111.0], [32.0, 1254.0], [36.0, 1417.0], [41.0, 1601.0], [46.0, 1811.0], [53.0, 2049.0], [59.0, 2320.0], [67.0, 2629.0], [76.0, 2981.0], [87.0, 3383.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredShockingRiftPlayer: {
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "SkillGrantedBySupport", "Area", "Sustained", "Lightning", "AttackInPlace", "Hit", "Spell", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.0,
    baseCritChance: 9.0,
    damageType: "Lightning",
    damageByLevel: [[1.0, 6.0], [1.0, 7.0], [1.0, 10.0], [1.0, 13.0], [1.0, 16.0], [1.0, 20.0], [1.0, 24.0], [2.0, 29.0], [2.0, 34.0], [2.0, 40.0], [2.0, 47.0], [3.0, 54.0], [3.0, 62.0], [4.0, 71.0], [4.0, 81.0], [5.0, 93.0], [6.0, 105.0], [6.0, 120.0], [7.0, 135.0], [8.0, 153.0], [9.0, 173.0], [10.0, 196.0], [12.0, 221.0], [13.0, 249.0], [15.0, 281.0], [17.0, 317.0], [19.0, 358.0], [21.0, 404.0], [24.0, 455.0], [27.0, 514.0], [31.0, 580.0], [34.0, 655.0], [39.0, 740.0], [44.0, 836.0], [50.0, 945.0], [56.0, 1070.0], [64.0, 1211.0], [72.0, 1372.0], [82.0, 1556.0], [93.0, 1766.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredManaFlarePlayer: {
    supportContext: "spell",
    skillTypes: ["Spell", "Hit", "SkillGrantedBySupport", "Triggerable", "Cooldown", "Triggered", "InbuiltTrigger", "Area", "AttackInPlace", "UseGlobalStats"],
    castTime: 1.0,
    cooldown: 1.0,
    baseCritChance: 7.0,
    triggerOnCrit: true,
    allowTriggered: false,
    manaFlareCurrentManaPct: 25,
  },
  TriggeredStaticShocksPlayer: {
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "Lightning", "AttackInPlace", "Cooldown", "Sustained", "Spell", "Duration", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.4,
    baseCritChance: 9.0,
    damageType: "Lightning",
    damageByLevel: [[1.0, 4.0], [1.0, 6.0], [1.0, 8.0], [1.0, 11.0], [1.0, 13.0], [1.0, 17.0], [1.0, 20.0], [1.0, 24.0], [2.0, 29.0], [2.0, 34.0], [2.0, 40.0], [2.0, 46.0], [3.0, 54.0], [3.0, 62.0], [4.0, 71.0], [4.0, 82.0], [5.0, 94.0], [6.0, 108.0], [7.0, 124.0], [7.0, 142.0], [9.0, 162.0], [10.0, 185.0], [11.0, 211.0], [13.0, 241.0], [15.0, 276.0], [17.0, 315.0], [19.0, 360.0], [22.0, 411.0], [25.0, 470.0], [28.0, 538.0], [32.0, 616.0], [37.0, 706.0], [43.0, 809.0], [49.0, 929.0], [56.0, 1067.0], [65.0, 1226.0], [74.0, 1411.0], [86.0, 1626.0], [99.0, 1876.0], [114.0, 2166.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredExplosiveGrowthAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "AttackInPlace", "Attack", "NonWeaponAttack", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.0,
    baseCritChance: 0.0,
    attackMultipliers: [30.0, 33.0, 36.0, 40.0, 43.0, 47.0, 51.0, 55.0, 59.0, 63.0, 68.0, 73.0, 79.0, 86.0, 93.0, 101.0, 111.0, 121.0, 133.0, 146.0, 161.0, 177.0, 194.0, 214.0, 235.0, 259.0, 285.0, 313.0, 344.0, 379.0, 417.0, 458.0, 504.0, 555.0, 610.0, 671.0, 738.0, 812.0, 893.0, 983.0],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredCatalysingDischargeAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Attack", "Hit", "SkillGrantedBySupport", "Triggerable", "Cooldown", "Triggered", "InbuiltTrigger", "Area", "AttackInPlace", "Cold", "Fire", "Lightning", "NonWeaponAttack", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.5,
    baseCritChance: 0.0,
    damageType: "Fire",
    damageByLevel: [],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredDeadlyCurrentAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Lightning", "SkillGrantedBySupport", "AttackInPlace", "Attack", "Projectile", "ProjectilesNotFromUser", "Chains", "NonWeaponAttack", "Cooldown", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.2,
    baseCritChance: 0.0,
    attackMultipliers: [40.0, 44.0, 48.0, 53.0, 57.0, 61.0, 65.0, 69.0, 72.0, 75.0, 79.0, 82.0, 86.0, 90.0, 94.0, 98.0, 102.0, 107.0, 111.0, 116.0, 121.0, 126.0, 131.0, 137.0, 143.0, 149.0, 155.0, 161.0, 168.0, 175.0, 182.0, 190.0, 198.0, 206.0, 215.0, 224.0, 234.0, 243.0, 254.0, 264.0],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredShockingRiftAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "SkillGrantedBySupport", "Area", "Sustained", "Lightning", "AttackInPlace", "Hit", "Attack", "NonWeaponAttack", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.0,
    baseCritChance: 0.0,
    attackMultipliers: [20.0, 22.0, 24.0, 26.0, 28.0, 30.0, 33.0, 34.0, 36.0, 38.0, 39.0, 41.0, 43.0, 45.0, 47.0, 49.0, 51.0, 53.0, 56.0, 58.0, 60.0, 63.0, 66.0, 68.0, 71.0, 74.0, 77.0, 81.0, 84.0, 88.0, 91.0, 95.0, 99.0, 103.0, 108.0, 112.0, 117.0, 122.0, 127.0, 132.0],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredExplosiveGrowthAttackPlayerTwo: {
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "AttackInPlace", "Attack", "NonWeaponAttack", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.0,
    baseCritChance: 0.0,
    attackMultipliers: [45.0, 49.0, 55.0, 60.0, 65.0, 71.0, 77.0, 83.0, 88.0, 95.0, 102.0, 110.0, 119.0, 128.0, 140.0, 152.0, 166.0, 182.0, 199.0, 219.0, 241.0, 265.0, 292.0, 321.0, 353.0, 388.0, 427.0, 470.0, 517.0, 568.0, 625.0, 688.0, 756.0, 832.0, 915.0, 1007.0, 1107.0, 1218.0, 1340.0, 1474.0],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredManaFlareTwoPlayer: {
    supportContext: "spell",
    skillTypes: ["Spell", "Hit", "SkillGrantedBySupport", "Triggerable", "Cooldown", "Triggered", "InbuiltTrigger", "Area", "AttackInPlace", "UseGlobalStats"],
    castTime: 1.0,
    cooldown: 1.0,
    baseCritChance: 7.0,
    triggerOnCrit: false,
    allowTriggered: true,
    manaFlareCurrentManaPct: 25,
    triggerOnUse: true,
    requiresFullMana: true,
  },
  TriggeredManaFlareTwoAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Attack", "Hit", "SkillGrantedBySupport", "Triggerable", "Cooldown", "Triggered", "InbuiltTrigger", "Area", "AttackInPlace", "UseGlobalStats", "NonWeaponAttack"],
    castTime: 1.0,
    cooldown: 1.0,
    baseCritChance: 7.0,
    triggerOnCrit: false,
    allowTriggered: true,
    manaFlareCurrentManaPct: 25,
    triggerOnUse: true,
    requiresFullMana: true,
  },
  TriggeredManaFlareAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Attack", "Hit", "SkillGrantedBySupport", "Triggerable", "Cooldown", "Triggered", "InbuiltTrigger", "Area", "AttackInPlace", "UseGlobalStats", "NonWeaponAttack"],
    castTime: 1.0,
    cooldown: 1.0,
    baseCritChance: 7.0,
    triggerOnCrit: true,
    allowTriggered: false,
    manaFlareCurrentManaPct: 25,
  },
  TriggeredSupportSplinteringIceIceFragmentSpellPlayer: {
    supportContext: "spell",
    skillTypes: ["InbuiltTrigger", "Triggered", "Triggerable", "Hit", "Projectile", "ProjectileNoCollision", "DetonatesAfterTime", "Area", "Cold", "AttackInPlace", "Fragment", "IceFragment", "SkillGrantedBySupport", "Spell", "Cooldown"],
    castTime: 0.0,
    cooldown: 0.2,
    baseCritChance: 13.0,
    damageType: "Cold",
    damageByLevel: [[4.0, 7.0], [6.0, 9.0], [8.0, 12.0], [10.0, 16.0], [13.0, 20.0], [16.0, 24.0], [20.0, 29.0], [23.0, 35.0], [28.0, 41.0], [32.0, 49.0], [38.0, 57.0], [44.0, 66.0], [51.0, 76.0], [58.0, 88.0], [67.0, 101.0], [77.0, 115.0], [88.0, 132.0], [100.0, 150.0], [114.0, 171.0], [130.0, 195.0], [148.0, 222.0], [168.0, 252.0], [191.0, 287.0], [217.0, 325.0], [246.0, 370.0], [280.0, 420.0], [318.0, 477.0], [361.0, 541.0], [410.0, 615.0], [466.0, 699.0], [530.0, 795.0], [603.0, 905.0], [687.0, 1030.0], [783.0, 1174.0], [893.0, 1339.0], [1019.0, 1528.0], [1163.0, 1745.0], [1330.0, 1995.0], [1522.0, 2283.0], [1743.0, 2615.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredSupportSplinteringIceIceFragmentAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["InbuiltTrigger", "Triggered", "Triggerable", "Hit", "Projectile", "ProjectileNoCollision", "DetonatesAfterTime", "Area", "Cold", "AttackInPlace", "Fragment", "IceFragment", "SkillGrantedBySupport", "Attack", "RangedAttack", "Cooldown"],
    castTime: 0.0,
    cooldown: 0.2,
    baseCritChance: 0.0,
    attackMultipliers: [45.0, 49.0, 54.0, 59.0, 64.0, 69.0, 74.0, 78.0, 82.0, 86.0, 90.0, 95.0, 100.0, 105.0, 110.0, 115.0, 121.0, 127.0, 134.0, 140.0, 147.0, 155.0, 162.0, 171.0, 179.0, 188.0, 197.0, 207.0, 218.0, 229.0, 240.0, 252.0, 265.0, 278.0, 292.0, 306.0, 322.0, 338.0, 355.0, 372.0],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredStaticShocksAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "SkillGrantedBySupport", "Lightning", "AttackInPlace", "Cooldown", "Sustained", "Attack", "Duration", "NonWeaponAttack", "UseGlobalStats"],
    castTime: 0.0,
    cooldown: 0.4,
    baseCritChance: 9.0,
    damageType: "Lightning",
    damageByLevel: [[1.0, 4.0], [1.0, 6.0], [1.0, 8.0], [1.0, 11.0], [1.0, 13.0], [1.0, 17.0], [1.0, 20.0], [1.0, 24.0], [2.0, 29.0], [2.0, 34.0], [2.0, 40.0], [2.0, 46.0], [3.0, 54.0], [3.0, 62.0], [4.0, 71.0], [4.0, 82.0], [5.0, 94.0], [6.0, 108.0], [7.0, 124.0], [7.0, 142.0], [9.0, 162.0], [10.0, 185.0], [11.0, 211.0], [13.0, 241.0], [15.0, 276.0], [17.0, 315.0], [19.0, 360.0], [22.0, 411.0], [25.0, 470.0], [28.0, 538.0], [32.0, 616.0], [37.0, 706.0], [43.0, 809.0], [49.0, 929.0], [56.0, 1067.0], [65.0, 1226.0], [74.0, 1411.0], [86.0, 1626.0], [99.0, 1876.0], [114.0, 2166.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredFanTheFlamesPlayer: {
    requiresEnemyCondition: 'Ignited',
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "Fire", "SkillGrantedBySupport", "AttackInPlace", "Attack", "UseGlobalStats", "Cooldown", "NonWeaponAttack"],
    castTime: 0.0,
    cooldown: 0.1,
    baseCritChance: 7.0,
    attackMultipliers: [45.0, 49.0, 54.0, 60.0, 64.0, 70.0, 75.0, 80.0, 84.0, 89.0, 94.0, 100.0, 106.0, 112.0, 119.0, 127.0, 135.0, 143.0, 153.0, 163.0, 174.0, 185.0, 198.0, 211.0, 225.0, 240.0, 256.0, 273.0, 291.0, 311.0, 331.0, 353.0, 377.0, 402.0, 429.0, 457.0, 488.0, 520.0, 555.0, 592.0],
    damageType: "Fire",
    damageByLevel: [[7.0, 11.0], [12.0, 18.0], [18.0, 28.0], [25.0, 38.0], [33.0, 49.0], [41.0, 61.0], [49.0, 73.0], [57.0, 86.0], [67.0, 100.0], [76.0, 114.0], [86.0, 129.0], [97.0, 145.0], [108.0, 161.0], [119.0, 178.0], [131.0, 196.0], [143.0, 214.0], [156.0, 233.0], [169.0, 253.0], [182.0, 273.0], [196.0, 294.0], [211.0, 316.0], [226.0, 338.0], [241.0, 361.0], [257.0, 385.0], [273.0, 409.0], [289.0, 434.0], [307.0, 460.0], [324.0, 486.0], [342.0, 513.0], [360.0, 541.0], [379.0, 569.0], [399.0, 598.0], [418.0, 628.0], [439.0, 658.0], [459.0, 689.0], [480.0, 720.0], [502.0, 753.0], [524.0, 785.0], [546.0, 819.0], [569.0, 853.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredFanTheFlamesPlayerTwo: {
    requiresEnemyCondition: 'Ignited',
    supportContext: "attack",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "Fire", "SkillGrantedBySupport", "AttackInPlace", "Attack", "UseGlobalStats", "Cooldown", "NonWeaponAttack"],
    castTime: 0.0,
    cooldown: 0.1,
    baseCritChance: 7.0,
    attackMultipliers: [45.0, 49.0, 54.0, 60.0, 64.0, 70.0, 75.0, 80.0, 84.0, 89.0, 94.0, 100.0, 106.0, 112.0, 119.0, 127.0, 135.0, 143.0, 153.0, 163.0, 174.0, 185.0, 198.0, 211.0, 225.0, 240.0, 256.0, 273.0, 291.0, 311.0, 331.0, 353.0, 377.0, 402.0, 429.0, 457.0, 488.0, 520.0, 555.0, 592.0],
    damageType: "Fire",
    damageByLevel: [[7.0, 11.0], [12.0, 18.0], [18.0, 28.0], [25.0, 38.0], [33.0, 49.0], [41.0, 61.0], [49.0, 73.0], [57.0, 86.0], [67.0, 100.0], [76.0, 114.0], [86.0, 129.0], [97.0, 145.0], [108.0, 161.0], [119.0, 178.0], [131.0, 196.0], [143.0, 214.0], [156.0, 233.0], [169.0, 253.0], [182.0, 273.0], [196.0, 294.0], [211.0, 316.0], [226.0, 338.0], [241.0, 361.0], [257.0, 385.0], [273.0, 409.0], [289.0, 434.0], [307.0, 460.0], [324.0, 486.0], [342.0, 513.0], [360.0, 541.0], [379.0, 569.0], [399.0, 598.0], [418.0, 628.0], [439.0, 658.0], [459.0, 689.0], [480.0, 720.0], [502.0, 753.0], [524.0, 785.0], [546.0, 819.0], [569.0, 853.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredFanTheFlamesSpellPlayer: {
    requiresEnemyCondition: 'Ignited',
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "Fire", "SkillGrantedBySupport", "AttackInPlace", "UseGlobalStats", "Cooldown", "Spell"],
    castTime: 0.0,
    cooldown: 0.1,
    baseCritChance: 7.0,
    damageType: "Fire",
    damageByLevel: [[7.0, 11.0], [12.0, 18.0], [18.0, 28.0], [25.0, 38.0], [33.0, 49.0], [41.0, 61.0], [49.0, 73.0], [57.0, 86.0], [67.0, 100.0], [76.0, 114.0], [86.0, 129.0], [97.0, 145.0], [108.0, 161.0], [119.0, 178.0], [131.0, 196.0], [143.0, 214.0], [156.0, 233.0], [169.0, 253.0], [182.0, 273.0], [196.0, 294.0], [211.0, 316.0], [226.0, 338.0], [241.0, 361.0], [257.0, 385.0], [273.0, 409.0], [289.0, 434.0], [307.0, 460.0], [324.0, 486.0], [342.0, 513.0], [360.0, 541.0], [379.0, 569.0], [399.0, 598.0], [418.0, 628.0], [439.0, 658.0], [459.0, 689.0], [480.0, 720.0], [502.0, 753.0], [524.0, 785.0], [546.0, 819.0], [569.0, 853.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  TriggeredFanTheFlamesSpellPlayerTwo: {
    requiresEnemyCondition: 'Ignited',
    supportContext: "spell",
    skillTypes: ["Triggerable", "Triggered", "InbuiltTrigger", "Hit", "Area", "Fire", "SkillGrantedBySupport", "AttackInPlace", "UseGlobalStats", "Cooldown", "Spell"],
    castTime: 0.0,
    cooldown: 0.1,
    baseCritChance: 7.0,
    damageType: "Fire",
    damageByLevel: [[7.0, 11.0], [12.0, 18.0], [18.0, 28.0], [25.0, 38.0], [33.0, 49.0], [41.0, 61.0], [49.0, 73.0], [57.0, 86.0], [67.0, 100.0], [76.0, 114.0], [86.0, 129.0], [97.0, 145.0], [108.0, 161.0], [119.0, 178.0], [131.0, 196.0], [143.0, 214.0], [156.0, 233.0], [169.0, 253.0], [182.0, 273.0], [196.0, 294.0], [211.0, 316.0], [226.0, 338.0], [241.0, 361.0], [257.0, 385.0], [273.0, 409.0], [289.0, 434.0], [307.0, 460.0], [324.0, 486.0], [342.0, 513.0], [360.0, 541.0], [379.0, 569.0], [399.0, 598.0], [418.0, 628.0], [439.0, 658.0], [459.0, 689.0], [480.0, 720.0], [502.0, 753.0], [524.0, 785.0], [546.0, 819.0], [569.0, 853.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  CloudOfVipersAttackPlayer: {
    supportContext: "attack",
    skillTypes: ["Attack", "Physical", "Unleashable", "Area", "Duration", "Sustained", "Hit", "Triggered", "Triggerable", "InbuiltTrigger", "SkillGrantedBySupport", "Totemable", "Nature"],
    castTime: 1.0,
    cooldown: 0.0,
    baseCritChance: 0.0,
    attackMultipliers: [15.0, 17.0, 18.0, 20.0, 22.0, 24.0, 25.0, 27.0, 29.0, 31.0, 33.0, 35.0, 37.0, 40.0, 43.0, 46.0, 49.0, 53.0, 57.0, 61.0, 66.0, 71.0, 77.0, 82.0, 89.0, 96.0, 103.0, 111.0, 120.0, 129.0, 139.0, 150.0, 161.0, 174.0, 187.0, 202.0, 217.0, 234.0, 252.0, 271.0],
    triggerOnCrit: false,
    allowTriggered: true,
  },
  CloudOfVipersSpellPlayer: {
    supportContext: "spell",
    skillTypes: ["Spell", "Physical", "Unleashable", "Area", "Duration", "Sustained", "Hit", "Triggered", "Triggerable", "InbuiltTrigger", "SkillGrantedBySupport", "Totemable", "Nature"],
    castTime: 1.0,
    cooldown: 0.0,
    baseCritChance: 0.0,
    damageType: "Physical",
    damageByLevel: [[1.0, 2.0], [2.0, 3.0], [3.0, 4.0], [4.0, 5.0], [5.0, 7.0], [6.0, 8.0], [7.0, 10.0], [8.0, 12.0], [10.0, 15.0], [12.0, 18.0], [14.0, 21.0], [16.0, 24.0], [19.0, 28.0], [22.0, 33.0], [25.0, 38.0], [29.0, 44.0], [33.0, 50.0], [39.0, 58.0], [44.0, 67.0], [51.0, 77.0], [59.0, 88.0], [67.0, 101.0], [77.0, 116.0], [89.0, 133.0], [102.0, 153.0], [117.0, 176.0], [135.0, 202.0], [155.0, 232.0], [178.0, 267.0], [205.0, 308.0], [237.0, 355.0], [273.0, 410.0], [315.0, 473.0], [364.0, 547.0], [422.0, 633.0], [489.0, 733.0], [567.0, 850.0], [658.0, 987.0], [765.0, 1147.0], [890.0, 1336.0]],
    triggerOnCrit: false,
    allowTriggered: true,
  },
};

/** Resolves secondary skills without inheriting the granting support's modifiers. */
export function resolvePoe2SupportGrantedEffects(support: GemDefinition,
  lookup: (id: string) => GemDefinition | undefined, inst?: GemInstance): GemDefinition[] {
  if (support.game !== 'poe2' || support.category !== 'support') return [];
  // New editor supports can start with both switches enabled. Imported
  // instances carry explicit defaults from SkillsTab through the codec.
  const switches = inst && inst.enableGlobalSlots === undefined && inst.enableGlobal2 === undefined
    ? { ...inst, enableGlobal2: true } : inst;
  const grants = support.grants?.length ? activeGrants(support, switches) : undefined;
  const effectIds = grants?.map(g => g.effectId) ?? support.additionalGrantedEffectIds ??
    (support.altIds?.flatMap(altId => FALLBACK_SUPPORT_GRANTED_EFFECTS[altId] ?? []) ?? []);
  return effectIds.flatMap(id => {
    const metadata = SUPPORT_EFFECTS[id];
    const direct = lookup(id);
    const existing = direct?.id === id ? direct :
      grants?.find(g => g.effectId === id)?.effect ?? lookup(`poe2_${id.toLowerCase()}`) ?? direct;
    if (!metadata) {
      if (!existing) return [];
      // The catalog supplies the damage curve, but some triggers (e.g. cursed
      // ground frogs) also need runtime fields specific to this grant.
      const defaults = getPoe2SecondarySkillData(support.id, id);
      return defaults ? [{ ...existing, skillData: { ...defaults, ...existing.skillData } }] : [existing];
    }
    const attack = metadata.supportContext === 'attack' || metadata.skillTypes.includes('Attack');
    const flags = (attack ? ModFlag.Attack : metadata.skillTypes.includes('Spell') ? ModFlag.Spell : 0) |
      (metadata.skillTypes.includes('Hit') ? ModFlag.Hit : 0) |
      (metadata.skillTypes.includes('Area') ? ModFlag.Area : 0) |
      (metadata.skillTypes.includes('Projectile') ? ModFlag.Projectile : 0);
    const levelScaling = Object.fromEntries(Array.from({ length: Math.max(metadata.damageByLevel?.length ?? 0, metadata.elementalDamageByLevel?.length ?? 0,
      metadata.attackMultipliers?.length ?? 0, metadata.decayPerSecondByLevel?.length ?? 0,
      metadata.corruptedBloodAmountByLevel?.length ?? 0) }, (_, i) => [i + 1, {
        ...(metadata.damageType && metadata.damageByLevel?.[i] ? {
          baseDamage: { [metadata.damageType]: metadata.damageByLevel[i] as [number, number] },
        } : {}),
        ...(metadata.elementalDamageByLevel?.[i] ? { baseDamage: {
          Fire: metadata.elementalDamageByLevel[i]!.slice(0, 2) as [number, number],
          Lightning: metadata.elementalDamageByLevel[i]!.slice(2, 4) as [number, number],
          Cold: metadata.elementalDamageByLevel[i]!.slice(4, 6) as [number, number],
        } } : {}),
        ...(metadata.attackMultipliers?.[i] !== undefined ? { attackDamageMultiplierPct: metadata.attackMultipliers[i] } : {}),
        ...(metadata.corruptedBloodAmountByLevel?.[i] !== undefined ? {
          compiledMods: [
            { name: 'CorruptedBlood', type: 'BASE' as const, value: metadata.corruptedBloodAmountByLevel[i],
              flags: 0, keywordFlags: 0 },
            ...(metadata.compiledMods ?? []),
          ],
        } : {}),
        ...(metadata.decayPerSecondByLevel?.[i] !== undefined || metadata.corruptedBloodAmountByLevel?.[i] !== undefined
          ? {
              skillData: {
                ...(metadata.decayPerSecondByLevel?.[i] !== undefined
                  ? { decayPerSecond: metadata.decayPerSecondByLevel[i] }
                  : {}),
                ...(metadata.corruptedBloodAmountByLevel?.[i] !== undefined
                  ? {
                      CorruptedBloodAmount: metadata.corruptedBloodAmountByLevel[i]!,
                    }
                  : {}),
              },
            }
          : {}),
      }]));
    return [{
      ...existing,
      id: `poe2_${id.toLowerCase()}`, altIds: [id], game: 'poe2' as const, category: 'active' as const,
      color: support.color,
      name: metadata.customName ?? { en: `${support.name.en} (${attack ? 'Attack' : 'Spell'})`,
        zh: `${support.name.zh}（${attack ? '攻击' : '法术'}）`,
        ...(support.name.zhTw ? { zhTw: `${support.name.zhTw}（${attack ? '攻擊' : '法術'}）` } : {}) },
      supportContext: metadata.supportContext, skillTypes: metadata.skillTypes,
      ...(metadata === skitteringStone ? { minionSkillTypes: [...SKITTERING_STONE.minionSkillTypes] } : {}),
      tags: metadata.skillTypes.map(type => type.toLowerCase()),
      modFlags: flags, keywordFlags: 0, stats: [], compiledMods: metadata.compiledMods ?? [],
      castTime: metadata.castTime, cooldown: metadata.cooldown, baseCritChance: metadata.baseCritChance,
      ...levelScaling[20], levelScaling,
      skillData: { fromSupport: 1, triggered: 1, triggerOnCrit: Number(metadata.triggerOnCrit),
        ...metadata.skillData,
        ...(metadata.radius !== undefined ? { radius: metadata.radius } : {}),
        ...levelScaling[20]?.skillData,
        ...Object.fromEntries(['explodeCorpse', 'corpseExplosionLifeMultiplier', 'corpseExplosionDamageType',
          'hitTimeOverride', 'duration', 'requiresEnemyCondition', 'triggerChancePct', 'assumingEveryHitKills',
          'debuff', 'noDirectHit', 'dotIsArea', 'detonationTime', 'remainingBleedDamagePct',
          'baseProjectiles', 'globalMaxFragments']
          .flatMap(key => {
            const value = metadata[key as keyof SupportEffectMetadata];
            return value === undefined ? [] : [[key, value as string | number | boolean]];
          })),
        allowTriggered: Number(metadata.allowTriggered),
        triggerOnUse: Number(metadata.triggerOnUse ?? false), requiresFullMana: Number(metadata.requiresFullMana ?? false), ...(metadata.manaFlareCurrentManaPct !== undefined
          ? { manaFlareCurrentManaPct: metadata.manaFlareCurrentManaPct } : {}) },
    }];
  });
}

function supportGrant(parent: GemDefinition, def: GemDefinition) {
  return parent.grants?.find(g => def.altIds?.includes(g.effectId) || def.id === `poe2_${g.effectId.toLowerCase()}`);
}

export interface GroupActiveSkill {
  grant?: GrantV1;
  inst: GemInstance;
  def: GemDefinition;
  supportInstanceId?: string;
  inheritsGemLevel?: boolean;
  supportedBy?: string[];
}

/** Two passes ensure compatibility and inherited levels are independent of gem order.
 * Contexts belong to individual support instances, including the standalone-first fallback. */
export function enumerateGroupActiveSkills(game: GameId, group: SkillGroup,
  lookup: (id: string) => GemDefinition | undefined,
  resolveLevel: (def: GemDefinition, inst: GemInstance) => number = (_def, inst) => inst.level,
  overrideActives?: readonly GroupActiveSkill[],
): GroupActiveSkill[] {
  const resolved = group.gems.filter(inst => inst.enabled).flatMap(inst => {
    const effectiveId = game === 'poe2' ? (resolveBoundPoe2SummonGemId(inst) ?? inst.gemId) : inst.gemId;
    const def = lookup(effectiveId) ?? lookup(inst.gemId) ?? (game === 'poe2' ? itemPustule(inst) : undefined);
    return def ? [{ inst, def }] : [];
  });
  const actives: GroupActiveSkill[] = overrideActives
    ? overrideActives.filter(({ def }) => !def.supportContext)
    : resolved.filter(({ inst, def }) => {
        if (def.category !== 'active' || def.supportContext) return false;
        if (game !== 'poe2') return true;
        if (isPoe2MetaGemDefinition(def)) return false;
        if (isPoe2SpectreOrCompanionGemId(inst.gemId)) {
          return Boolean(resolvePoe2MinionProfile(inst, def.minionBase));
        }
        return (def.grants?.length ?? 0) > 1 || def.id === 'poe2_plaguebearer' || !def.isAuraOrBuff || Boolean(resolvePoe2MinionProfile(inst, def.minionBase));
      });
  if (game !== 'poe2') return overrideActives ? actives : actives.flatMap<GroupActiveSkill>(a =>
    a.def.grants?.length ? orderedActiveEffects(a.def, a.inst, lookup) : [a]);
  const out: GroupActiveSkill[] = overrideActives ? [...overrideActives] : [];
  if (!overrideActives) {
    for (const active of actives) {
      const secondary = poisonSecondary(active.def) ?? getPoe2SecondaryGrantedEffect(active.def, lookup);
      if (active.def.grants?.length) {
        out.push(...orderedActiveEffects(active.def, active.inst, lookup, secondary));
        continue;
      }
      out.push(active);
      if (secondary) out.push({ inst: secondary.id === 'poe2_defaultunarmedattack'
        ? { ...active.inst, level: 1, quality: 0, fromItem: true } : active.inst, def: secondary });
    }
  }
  // A compact Dark Effigy without a grant selection represents the totem's
  // projectile. Keep its placement modifiers (limit and chaos debuff count)
  // while resolving supports against the hitting spell.
  if (group.mainActiveSkillIndex === undefined) {
    for (const [index, active] of out.entries()) {
      if (active.grant?.effectId !== 'DarkEffigyPlayer' || active.inst.enableGlobalSlots ||
          active.inst.enableGlobal2 !== undefined) continue;
      const grant = active.def.grants?.find(g => g.effectId === 'DarkEffigyProjectilePlayer');
      if (!grant?.effect) continue;
      const projectile = grant.effect;
      out[index] = { ...active, grant, def: {
        ...projectile, name: active.def.name, tags: active.def.tags,
        skillTypes: [...(projectile.skillTypes ?? []), 'Totem'],
        keywordFlags: projectile.keywordFlags | KeywordFlag.Totem,
        compiledMods: [...(active.def.compiledMods ?? []), ...(projectile.compiledMods ?? [])],
      } };
    }
  }
  // LivingLightning is one gem family. The higher tier supersedes all lower-tier grants.
  const living = resolved.find(({ def }) => def.altIds?.includes('SupportLivingLightningPlayerTwo')) ??
    resolved.find(({ def }) => def.altIds?.includes('SupportLivingLightningPlayer'));
  const supports = resolved.filter(entry => entry.def.category === 'support' &&
    (!entry.def.altIds?.some(id => /^SupportLivingLightningPlayer(?:Two)?$/.test(id)) || entry === living));
  // Include the gem's own secondary effects, but keep support-granted effects for pass 2.
  const activeEffects = out.filter(active => !active.supportInstanceId && !active.def.supportContext);
  for (const support of supports) {
    const supported = activeEffects.filter(active => canSupportActiveSkill(support.def, active.def,
      { activeIsFromItem: Boolean(active.inst.fromItem), effectiveSkillTypes: [
        ...(active.def.skillTypes ?? active.def.tags),
        ...(active.def.modFlags & ModFlag.Hit ? ['Hit'] : []),
      ] }));
    for (const active of supported) (active.supportedBy ??= []).push(support.inst.instanceId);
    const contexts = { attack: supported.some(({ def }) => Boolean(def.modFlags & ModFlag.Attack)),
      spell: supported.some(({ def }) => Boolean(def.modFlags & ModFlag.Spell)) };
    if (support === living && !supported.length) continue;
    // The two Living Lightning summon effects create the proxy. Their
    // action time and damage belong to the matching Living Bolt only.
    const effects = resolvePoe2SupportGrantedEffects(support.def, lookup, support.inst)
      .filter(effect => support !== living || effect.skillTypes?.includes('UsedByProxy') || effect.supportContext);
    const legacy = !support.def.grants?.length && effects.length === 0 ? getPoe2SecondaryGrantedEffect(support.def, lookup) : undefined;
    if (supported.length === 0 && effects.some(def =>
      def.id.startsWith('poe2_triggeredskitteringstone') || def.altIds?.includes('TriggeredDecayingHexPlayer') || def.altIds?.includes('PlagueBurstPlayer'))) continue;
    for (const { def } of prunePoe2SupportContexts([...effects, ...(legacy ? [legacy] : [])].map(def => ({ def })), contexts)) {
      const parent = supported.find(({ def: active }) => !def.supportContext ||
        Boolean(active.modFlags & (def.supportContext === 'attack' ? ModFlag.Attack : ModFlag.Spell)));
      const skillData: GemLevelStats['skillData'] = def.skillData;
      if (skillData?.bloodNovaCurrentLifePct) {
        if (!parent) continue;
        skillData.infoMessage = `${def.name.en}'s Trigger: ${parent.def.name.en}`;
      }
      // Imported levels already include corruption; granted effects inherit
      // the parent's effective level bonuses but exclude its corruption delta.
      const inheritedLevel = parent
        ? Math.max(resolveLevel(parent.def, parent.inst) - (parent.inst.corruptLevel ?? 0), 1)
        : Math.max(support.inst.level - (support.inst.corruptLevel ?? 0), 1);
      out.push({ def, grant: supportGrant(support.def, def), supportInstanceId: support.inst.instanceId, inheritsGemLevel: Boolean(parent),
        inst: { ...support.inst, level: inheritedLevel, corruptLevel: 0, fromItem: true } });
    }
  }
  // Resolve against a fixed snapshot so secondary contexts and inherited levels
  // are independent of support order, and newly added contexts cannot loop.
  const sourceCandidates = [...out];
  for (const support of supports) {
    const supported = sourceCandidates.filter(active => active.supportInstanceId !== support.inst.instanceId &&
      canSupportActiveSkill(support.def, active.def, {
        activeIsFromItem: Boolean(active.inst.fromItem && !active.supportInstanceId),
        effectiveSkillTypes: [...(active.def.skillTypes ?? active.def.tags),
          ...(active.def.modFlags & ModFlag.Hit ? ['Hit'] : [])],
      }));
    for (const active of supported) {
      const supportedBy = active.supportedBy ??= [];
      if (!supportedBy.includes(support.inst.instanceId)) supportedBy.push(support.inst.instanceId);
    }
    if (!supported.some(active => active.supportInstanceId)) continue;
    const granted = resolvePoe2SupportGrantedEffects(support.def, lookup, support.inst)
      .filter(effect => support !== living || effect.skillTypes?.includes('UsedByProxy') || effect.supportContext);
    if (granted.length === 0) continue;
    const contexts = { attack: supported.some(({ def }) => Boolean(def.modFlags & ModFlag.Attack)),
      spell: supported.some(({ def }) => Boolean(def.modFlags & ModFlag.Spell)) };
    const effects = prunePoe2SupportContexts(granted.map(def => ({ def })), contexts);
    const retainedIds = new Set(effects.map(({ def }) => def.id));
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i]!.supportInstanceId === support.inst.instanceId && out[i]!.def.supportContext &&
        !retainedIds.has(out[i]!.def.id)) out.splice(i, 1);
    }
    for (const { def } of effects) {
      const parent = supported.find(({ def: active }) => !def.supportContext ||
        Boolean(active.modFlags & (def.supportContext === 'attack' ? ModFlag.Attack : ModFlag.Spell)))!;
      const parentLevel = parent.inheritsGemLevel ? parent.inst.level : resolveLevel(parent.def, parent.inst);
      const level = Math.max(parentLevel - (parent.inst.corruptLevel ?? 0), 1);
      const existing = out.find(active => active.supportInstanceId === support.inst.instanceId && active.def.id === def.id);
      if (existing) {
        existing.inst = { ...existing.inst, level };
        existing.inheritsGemLevel = true;
      } else out.push({ def, grant: supportGrant(support.def, def), supportInstanceId: support.inst.instanceId, inheritsGemLevel: true,
        inst: { ...support.inst, level, corruptLevel: 0, fromItem: true } });
    }
  }
  // Old editor groups store mainActiveSkillIndex in two-pass order.
  // XML groups carry runtime slot switches and index in socket order.
  if (!group.gems.some(g => g.enableGlobalSlots)) return out;
  const socket = new Map(group.gems.map((inst, i) => [inst.instanceId, i]));
  return out.sort((a, b) => (socket.get(a.inst.instanceId) ?? 0) - (socket.get(b.inst.instanceId) ?? 0) ||
    (a.grant?.slot ?? 1) - (b.grant?.slot ?? 1));
}

export function prunePoe2SupportContexts<T extends { def: GemDefinition }>(entries: readonly T[],
  supported: { attack: boolean; spell: boolean }): T[] {
  let keptFallback = false;
  return entries.filter(({ def }) => {
    if (!def.supportContext) return true;
    if (supported.attack || supported.spell) return supported[def.supportContext];
    if (keptFallback) return false;
    keptFallback = true;
    return true;
  });
}
