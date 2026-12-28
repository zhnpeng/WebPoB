import {
  KeywordFlag,
  ModFlag,
  type CompiledGemMod,
  type DamageType,
  type GemDefinition,
} from '@webpob/core';

type HydratedLevelScaling = NonNullable<GemDefinition['levelScaling']>;

const ITEM_TRIGGERED_LEVEL_REQUIREMENTS = [
  0, 3, 6, 10, 14, 18, 22, 26, 31, 36, 41, 46, 52, 58, 64, 66, 72, 78, 84,
];

const CRATER_MULTIPLIERS = [
  35, 38, 42, 46, 50, 54, 57, 61, 64, 67,
  70, 74, 78, 81, 86, 90, 94, 99, 104, 109,
  115, 120, 126, 133, 139, 146, 154, 161, 169, 178,
  187, 196, 206, 216, 227, 238, 250, 263, 276, 290,
] as const;

const BONE_SHRAPNEL_EXPLOSION_PHYSICAL: ReadonlyArray<readonly [number, number]> = [
  [8, 12], [11, 17], [16, 25], [22, 33], [29, 43],
  [36, 54], [45, 67], [55, 82], [66, 99], [79, 118],
  [94, 141], [111, 166], [130, 195], [152, 228], [178, 266],
  [207, 310], [241, 361], [279, 419], [324, 486], [376, 563],
  [435, 653], [504, 756], [584, 876], [677, 1015], [785, 1177],
  [910, 1365], [1056, 1584], [1226, 1839], [1424, 2137], [1657, 2485],
  [1929, 2893], [2248, 3372], [2623, 3934], [3064, 4596], [3584, 5376],
  [4198, 6296], [4923, 7384], [5782, 8673], [6800, 10201], [8011, 12016],
];

const ACCELERATED_GROWTH_PHYSICAL: ReadonlyArray<readonly [number, number]> = [
  [3, 5], [5, 7], [7, 10], [9, 13], [11, 17],
  [15, 22], [18, 27], [22, 33], [26, 40], [32, 47],
  [37, 56], [44, 66], [52, 78], [61, 91], [71, 107],
  [83, 124], [96, 144], [112, 168], [130, 194], [150, 225],
  [174, 261], [202, 303], [234, 351], [271, 406], [314, 471],
  [364, 546], [422, 633], [490, 735], [570, 855], [663, 994],
  [772, 1157], [899, 1349], [1049, 1574], [1226, 1838], [1434, 2150],
  [1679, 2519], [1969, 2954], [2313, 3469], [2720, 4080], [3204, 4806],
];

const ELEMENTAL_DISCHARGE_DAMAGE: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [6, 9, 1, 15, 16, 23],
  [9, 14, 1, 21, 23, 34],
  [13, 20, 2, 31, 33, 49],
  [18, 27, 2, 42, 44, 66],
  [23, 34, 3, 55, 57, 86],
  [29, 44, 4, 69, 73, 109],
  [36, 54, 4, 85, 90, 135],
  [44, 66, 5, 104, 110, 164],
  [53, 79, 7, 125, 132, 198],
  [63, 95, 8, 150, 158, 237],
  [75, 112, 9, 178, 187, 281],
  [88, 133, 11, 210, 221, 332],
  [104, 156, 13, 247, 260, 390],
  [122, 183, 15, 289, 304, 456],
  [142, 213, 18, 337, 355, 533],
  [165, 248, 21, 393, 414, 621],
  [192, 289, 24, 457, 481, 722],
  [223, 335, 28, 531, 559, 838],
  [259, 389, 32, 616, 648, 972],
  [301, 451, 38, 714, 751, 1127],
  [348, 522, 44, 827, 871, 1306],
  [403, 605, 50, 958, 1009, 1513],
  [467, 701, 58, 1110, 1168, 1753],
  [542, 812, 68, 1286, 1354, 2031],
  [628, 942, 78, 1491, 1569, 2354],
  [728, 1092, 91, 1729, 1820, 2729],
  [845, 1267, 106, 2006, 2111, 3167],
  [981, 1471, 123, 2329, 2452, 3677],
  [1140, 1709, 142, 2706, 2849, 4273],
  [1325, 1988, 166, 3148, 3313, 4970],
  [1543, 2315, 193, 3665, 3858, 5786],
  [1798, 2698, 225, 4271, 4496, 6744],
  [2098, 3148, 262, 4984, 5246, 7869],
  [2451, 3677, 306, 5822, 6128, 9192],
  [2867, 4301, 358, 6810, 7168, 10752],
  [3358, 5037, 420, 7975, 8395, 12593],
  [3938, 5908, 492, 9354, 9846, 14769],
  [4625, 6938, 578, 10985, 11564, 17346],
  [5440, 8161, 680, 12921, 13601, 20401],
  [6408, 9613, 801, 15220, 16021, 24032],
];

function buildMultiplierLevels(multipliers: readonly number[]): HydratedLevelScaling {
  const levels: HydratedLevelScaling = {};
  multipliers.forEach((pct, index) => {
    levels[index + 1] = {
      reqLevel: ITEM_TRIGGERED_LEVEL_REQUIREMENTS[index] ?? 90,
      attackDamageMultiplierPct: pct,
      damageEffectivenessPct: pct,
      skillData: { BaseMultiplier: pct / 100, showAverage: 1 },
    };
  });
  return levels;
}

function buildSingleDamageLevels(
  damageType: DamageType,
  rows: ReadonlyArray<readonly [number, number]>,
  critChance: number,
): HydratedLevelScaling {
  const levels: HydratedLevelScaling = {};
  rows.forEach(([min, max], index) => {
    levels[index + 1] = {
      reqLevel: ITEM_TRIGGERED_LEVEL_REQUIREMENTS[index] ?? 90,
      baseDamage: { [damageType]: [min, max] },
      skillData: { [`${damageType}Min`]: min, [`${damageType}Max`]: max, CritChance: critChance, showAverage: 1 },
    };
  });
  return levels;
}

function buildElementalDischargeLevels(): HydratedLevelScaling {
  const levels: HydratedLevelScaling = {};
  ELEMENTAL_DISCHARGE_DAMAGE.forEach(([fMin, fMax, lMin, lMax, cMin, cMax], index) => {
    levels[index + 1] = {
      reqLevel: ITEM_TRIGGERED_LEVEL_REQUIREMENTS[index] ?? 90,
      baseDamage: { Fire: [fMin, fMax], Lightning: [lMin, lMax], Cold: [cMin, cMax] },
      skillData: {
        FireMin: fMin,
        FireMax: fMax,
        LightningMin: lMin,
        LightningMax: lMax,
        ColdMin: cMin,
        ColdMax: cMax,
        CritChance: 10,
        cooldown: 1,
        storedUses: 1,
        showAverage: 1,
      },
    };
  });
  return levels;
}

const CRATER_MODS: CompiledGemMod[] = [
  { name: 'SkillPhysicalDamageConvertToFire', type: 'BASE', value: 80, flags: 0, keywordFlags: 0 },
];

const BONE_SHRAPNEL_MODS: CompiledGemMod[] = [
  { name: 'CannotPin', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
  {
    name: 'Damage',
    type: 'MORE',
    value: 100,
    flags: 0,
    keywordFlags: 0,
    tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Unique' }],
  },
];

const ELEMENTAL_DISCHARGE_MODS: CompiledGemMod[] = [
  { name: 'DealNoPhysical', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
  { name: 'DealNoChaos', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
];

const ICE_FRAGMENTS_ON_HIT_MULTIPLIERS = [
  60, 66, 73, 79, 85, 92, 98, 104, 109, 115,
  121, 127, 133, 140, 147, 154, 162, 170, 178, 187,
  196, 206, 217, 227, 239, 251, 263, 276, 290, 305,
  320, 336, 353, 371, 389, 408, 429, 450, 473, 497,
];

const ICE_FRAGMENTS_ON_HIT_ID = 'TriggeredIceFragmentsOnHitPlayer';

/**
 * Hidden `fromItem = true` PoE 2 active skills from `Data/Skills/other.lua` with no standalone
 * skill-gem entry in `poe2-gems.json`.
 * Kept separate from `getGemsForGame('poe2')` so public gem pickers and catalog counts stay intact,
 * while `getGemById('poe2', skillId)`, Skills UI, and `calculateBuild` resolve them natively.
 */
export const POE2_ITEM_TRIGGERED_SKILLS: readonly GemDefinition[] = [
  {
    id: 'TriggeredCraterFromEnduranceChargePlayer',
    altIds: [
      'Metadata/Items/Gems/SkillGemTriggeredCraterFromEnduranceCharge',
      'SkillGemTriggeredCraterFromEnduranceCharge',
      'TriggeredCraterFromEnduranceCharge',
      'poe2_triggeredcraterfromendurancecharge',
      'poe2_triggeredcraterfromendurancechargeplayer',
    ],
    grantedEffectId: 'TriggeredCraterFromEnduranceChargePlayer',
    internalOnly: true,
    uniqueTriggered: true,
    name: { en: 'Crater', zh: '陨坑', zhTw: '隕石坑' },
    description: {
      en: 'Spends an Endurance Charge to create multiple Fissures when you Slam.',
      zh: '当你施展猛击时，消耗 1 个耐力球以创造多道裂缝。',
      zhTw: '當你使用重擊時，消耗一顆耐力球以製造數道裂縫。',
    },
    category: 'active',
    game: 'poe2',
    color: 'white',
    tags: ['area', 'attack', 'duration', 'fire', 'grants_active_skill', 'melee', 'trigger'],
    skillTypes: [
      'Area',
      'Attack',
      'AttackInPlace',
      'CreatesFissure',
      'Duration',
      'Fire',
      'Hit',
      'InbuiltTrigger',
      'Limit',
      'Melee',
      'Triggerable',
      'Triggered',
    ],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee | ModFlag.Area,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit | KeywordFlag.Fire,
    isAuraOrBuff: false,
    attackDamageMultiplierPct: 109,
    damageEffectivenessPct: 109,
    castTime: 0,
    attackSpeedMultiplier: 1,
    stats: ['80% of Physical Damage Converted to Fire Damage'],
    statsZh: ['80% 的物理伤害转化为火焰伤害'],
    statsZhTw: ['80% 物理傷害轉換為火焰傷害'],
    compiledMods: CRATER_MODS,
    skillData: { BaseMultiplier: 1.09, radius: 15, duration: 10, fromItem: 1, showAverage: 1 },
    levelScaling: buildMultiplierLevels(CRATER_MULTIPLIERS),
    gemType: 'Skill',
    gemClasses: [],
  },
  {
    id: 'TriggeredBoneShrapnelOnPinPlayer',
    altIds: [
      'Metadata/Items/Gems/SkillGemTriggeredBoneShrapnelOnPin',
      'SkillGemTriggeredBoneShrapnelOnPin',
      'TriggeredBoneShrapnelOnPin',
      'poe2_triggeredboneshrapnelonpin',
      'poe2_triggeredboneshrapnelonpinplayer',
    ],
    grantedEffectId: 'TriggeredBoneShrapnelOnPinPlayer',
    internalOnly: true,
    uniqueTriggered: true,
    name: { en: 'Bone Shrapnel Explosion', zh: '钙质碎片爆破', zhTw: '骨片爆炸' },
    description: {
      en: 'Deal Physical Spell Area Damage when you Pin an enemy.',
      zh: '对敌人施加定身时，造成物理法术范围伤害。',
      zhTw: '當你使敵人陷入釘身狀態時，造成物理法術範圍傷害。',
    },
    category: 'active',
    game: 'poe2',
    color: 'white',
    tags: ['area', 'grants_active_skill', 'physical', 'spell', 'trigger'],
    skillTypes: [
      'Area',
      'AttackInPlace',
      'Hit',
      'InbuiltTrigger',
      'Physical',
      'Spell',
      'Triggerable',
      'Triggered',
    ],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Area,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit | KeywordFlag.Physical,
    isAuraOrBuff: false,
    baseDamage: { Physical: [376, 563] },
    damageEffectivenessPct: 100,
    castTime: 0,
    baseCritChance: 13,
    stats: ['Deals 376 to 563 Physical Damage', '100% more Damage against Unique Enemies', 'Cannot Pin'],
    statsZh: ['造成 376 - 563 物理伤害', '对传奇敌人造成的伤害总增 100%', '无法钉身'],
    statsZhTw: ['造成 376 至 563 物理傷害', '對傳奇敵人造成 100% 更多傷害', '無法釘身'],
    compiledMods: BONE_SHRAPNEL_MODS,
    skillData: { PhysicalMin: 376, PhysicalMax: 563, CritChance: 13, radius: 22, fromItem: 1, showAverage: 1 },
    levelScaling: buildSingleDamageLevels('Physical', BONE_SHRAPNEL_EXPLOSION_PHYSICAL, 13),
    gemType: 'Skill',
    gemClasses: [],
  },
  {
    id: 'TriggeredAcceleratedGrowthOnDrenchPlayer',
    altIds: [
      'Metadata/Items/Gems/SkillGemTriggeredAcceleratedGrowthOnDrench',
      'SkillGemTriggeredAcceleratedGrowthOnDrench',
      'TriggeredAcceleratedGrowthOnDrench',
      'poe2_triggeredacceleratedgrowthondrench',
      'poe2_triggeredacceleratedgrowthondrenchplayer',
    ],
    grantedEffectId: 'TriggeredAcceleratedGrowthOnDrenchPlayer',
    internalOnly: true,
    uniqueTriggered: true,
    name: { en: 'Accelerated Growth', zh: '迅猛绽放', zhTw: '飛速生長' },
    description: {
      en: 'Spawn a verdant flower that grows and explodes.',
      zh: '召唤一株翠绿的花朵，其将持续生长并爆炸。',
      zhTw: '生成一朵翠綠的花朵，使其生長並爆炸。',
    },
    category: 'active',
    game: 'poe2',
    color: 'white',
    tags: ['area', 'grants_active_skill', 'physical', 'spell', 'trigger'],
    skillTypes: [
      'Area',
      'AttackInPlace',
      'Hit',
      'InbuiltTrigger',
      'Physical',
      'Spell',
      'Triggerable',
      'Triggered',
    ],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Area,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit | KeywordFlag.Physical,
    isAuraOrBuff: false,
    baseDamage: { Physical: [150, 225] },
    damageEffectivenessPct: 100,
    castTime: 0,
    baseCritChance: 10,
    stats: ['Deals 150 to 225 Physical Damage'],
    statsZh: ['造成 150 - 225 物理伤害'],
    statsZhTw: ['造成 150 至 225 物理傷害'],
    skillData: {
      PhysicalMin: 150,
      PhysicalMax: 225,
      CritChance: 10,
      radius: 18,
      radiusSecondary: 10,
      fromItem: 1,
      showAverage: 1,
    },
    levelScaling: buildSingleDamageLevels('Physical', ACCELERATED_GROWTH_PHYSICAL, 10),
    gemType: 'Skill',
    gemClasses: [],
  },
  {
    id: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
    altIds: [
      'Metadata/Items/Gems/SkillGemTriggeredElementalDischargeOnConsumeIgnite',
      'SkillGemTriggeredElementalDischargeOnConsumeIgnite',
      'TriggeredElementalDischargeOnConsumeIgnite',
      'poe2_triggeredelementaldischargeonconsumeignite',
      'poe2_triggeredelementaldischargeonconsumeigniteplayer',
    ],
    grantedEffectId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
    internalOnly: true,
    uniqueTriggered: true,
    name: { en: 'Elemental Discharge', zh: '元素解放', zhTw: '元素解放' },
    description: {
      en: 'Triggered when supported skill Consumes Ignite, to deal Fire Damage.',
      zh: '被辅助技能消耗点燃效果时触发，造成火焰伤害。',
      zhTw: '當受輔助技能消耗點燃時觸發，造成火焰傷害。',
    },
    category: 'active',
    game: 'poe2',
    color: 'white',
    tags: ['area', 'fire', 'grants_active_skill', 'spell', 'trigger'],
    skillTypes: [
      'Area',
      'AttackInPlace',
      'Cooldown',
      'Fire',
      'Hit',
      'InbuiltTrigger',
      'Spell',
      'Triggerable',
      'Triggered',
    ],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Area,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit | KeywordFlag.Fire,
    isAuraOrBuff: false,
    baseDamage: { Fire: [301, 451], Lightning: [38, 714], Cold: [751, 1127] },
    damageEffectivenessPct: 100,
    castTime: 0,
    cooldown: 1,
    baseCritChance: 10,
    stats: [
      'Deals 301 to 451 Fire Damage',
      'Deals 38 to 714 Lightning Damage',
      'Deals 751 to 1127 Cold Damage',
    ],
    statsZh: [
      '造成 301 - 451 火焰伤害',
      '造成 38 - 714 闪电伤害',
      '造成 751 - 1127 冰霜伤害',
    ],
    statsZhTw: [
      '造成 301 至 451 火焰傷害',
      '造成 38 至 714 閃電傷害',
      '造成 751 至 1127 冰冷傷害',
    ],
    compiledMods: ELEMENTAL_DISCHARGE_MODS,
    skillData: {
      FireMin: 301,
      FireMax: 451,
      LightningMin: 38,
      LightningMax: 714,
      ColdMin: 751,
      ColdMax: 1127,
      CritChance: 10,
      cooldown: 1,
      storedUses: 1,
      radius: 20,
      fromItem: 1,
      showAverage: 1,
    },
    levelScaling: buildElementalDischargeLevels(),
    gemType: 'Skill',
    gemClasses: [],
  },
  {
    id: ICE_FRAGMENTS_ON_HIT_ID,
    altIds: [
      'Metadata/Items/Gems/SkillGemTriggeredIceFragmentsOnHit',
      'SkillGemTriggeredIceFragmentsOnHit',
      'TriggeredIceFragmentsOnHit',
      'poe2_triggeredicefragmentsonhit',
      'poe2_triggeredicefragmentsonhitplayer',
    ],
    grantedEffectId: ICE_FRAGMENTS_ON_HIT_ID,
    internalOnly: true,
    uniqueTriggered: true,
    name: { en: 'Ice Fragments', zh: '冰霜碎片', zhTw: '寒冰碎片' },
    description: {
      en: 'Trigger Ice Fragments when you hit a Frozen target. Ice Fragments are Projectiles which explode to deal Attack Cold Damage in an area after a short delay.',
      zh: '击中冰冻目标时触发冰霜碎片。冰霜碎片是投射物，会在短暂延迟后爆炸，在范围内造成冰霜攻击伤害。',
      zhTw: '擊中冰凍目標時觸發寒冰碎片。寒冰碎片是投射物，會在短暫延遲後爆炸，在範圍內造成冰冷攻擊傷害。',
    },
    category: 'active',
    game: 'poe2',
    color: 'white',
    tags: ['area', 'attack', 'cold', 'fragment', 'grants_active_skill', 'projectile', 'trigger'],
    skillTypes: [
      'Area', 'Attack', 'AttackInPlace', 'Cold', 'Cooldown', 'DetonatesAfterTime', 'Fragment',
      'Hit', 'IceFragment', 'InbuiltTrigger', 'Projectile', 'ProjectileNoCollision', 'RangedAttack',
      'Triggerable', 'Triggered',
    ],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile | ModFlag.Area,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit | KeywordFlag.Cold,
    isAuraOrBuff: false,
    attackDamageMultiplierPct: 187,
    damageEffectivenessPct: 187,
    castTime: 0,
    cooldown: 0.3,
    stats: ['100% of Physical Damage Converted to Cold Damage'],
    statsZh: ['100% 的物理伤害转化为冰霜伤害'],
    statsZhTw: ['100% 物理傷害轉換為冰冷傷害'],
    compiledMods: [
      { name: 'SkillPhysicalDamageConvertToCold', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 },
      { name: 'ProjectileSpeed', type: 'MORE', value: 50, flags: 0, keywordFlags: 0 },
      { name: 'ProjectileCount', type: 'BASE', value: 4, flags: 0, keywordFlags: 0 },
      { name: 'DetonationTime', type: 'BASE', value: 2.5, flags: 0, keywordFlags: 0 },
    ],
    skillData: { BaseMultiplier: 1.87, radius: 18, cooldown: 0.3, storedUses: 4, fromItem: 1 },
    levelScaling: buildMultiplierLevels(ICE_FRAGMENTS_ON_HIT_MULTIPLIERS),
    gemType: 'Attack',
    gemClasses: [],
  },
];

const POE2_ITEM_TRIGGERED_BY_KEY: ReadonlyMap<string, GemDefinition> = (() => {
  const map = new Map<string, GemDefinition>();
  for (const skill of POE2_ITEM_TRIGGERED_SKILLS) {
    map.set(skill.id.toLowerCase(), skill);
    for (const alt of skill.altIds ?? []) {
      const key = alt.toLowerCase();
      map.set(key, skill);
      map.set(key.slice(key.lastIndexOf('/') + 1), skill);
    }
  }
  return map;
})();

const POE2_ITEM_TRIGGERED_BY_NAME_OR_KEY: ReadonlyMap<string, GemDefinition> = (() => {
  const map = new Map<string, GemDefinition>(POE2_ITEM_TRIGGERED_BY_KEY);
  for (const skill of POE2_ITEM_TRIGGERED_SKILLS) {
    if (skill.id === ICE_FRAGMENTS_ON_HIT_ID) continue;
    for (const label of [skill.name.en, skill.name.zh, skill.name.zhTw]) {
      const key = label?.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, skill);
    }
  }
  const boneShrapnel = POE2_ITEM_TRIGGERED_BY_KEY.get('triggeredboneshrapnelonpinplayer');
  if (boneShrapnel) {
    for (const alias of ['bone shrapnel', '钙质碎片', '骨片', '钙质碎片爆炸', '骨片爆破']) {
      if (!map.has(alias)) map.set(alias, boneShrapnel);
    }
  }
  return map;
})();

export function getPoe2ItemTriggeredSkillById(gemId: string): GemDefinition | undefined {
  const key = gemId.trim().toLowerCase();
  return key ? POE2_ITEM_TRIGGERED_BY_KEY.get(key) : undefined;
}

export function findPoe2ItemTriggeredSkill(ref: string | undefined): GemDefinition | undefined {
  const key = ref?.trim().toLowerCase();
  return key ? POE2_ITEM_TRIGGERED_BY_NAME_OR_KEY.get(key) : undefined;
}
