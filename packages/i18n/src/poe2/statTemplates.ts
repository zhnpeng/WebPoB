type StatTemplate = readonly [en: string, cn: string, tw: string];
const elements = [
  ['Fire', '火焰', '火焰'],
  ['Cold', '冰霜', '冰冷'],
  ['Lightning', '闪电', '閃電'],
] as const;
const damageTypes = [...elements, ['Physical', '物理', '物理'], ['Chaos', '混沌', '混沌']] as const;
const pools = [
  ['Life', '生命', '生命'],
  ['Mana', '魔力', '魔力'],
  ['Energy Shield', '能量护盾', '能量護盾'],
] as const;

// Keep display and clipboard wording together, including the distinct player and enemy gains.
const templates: StatTemplate[] = [
  [
    'Chaos Resistance of Enemies in your Presence is 0',
    '你在场范围内敌人的混沌抗性为 0',
    '在你存在範圍內的敵人混沌抗性為 0',
  ],
  [
    'Gain {0}% of Physical Damage as Extra Fire Damage',
    '获得等同于{0}%物理伤害的额外火焰伤害',
    '獲得 {0}% 物理傷害的火焰傷害',
  ],
  // Use the full client descriptions for related conditional armour and Presence
  // modifiers. Generic suffixes lose the native word order on clipboard import.
  [
    '{0}% increased Armour and Evasion Rating while Leeching',
    '偷取时护甲和闪避值提高 {0}%',
    '在偷取期間，增加{0}%護甲值和閃避值',
  ],
  [
    '{0}% increased Armour and Evasion Rating when on Low Life',
    '低血时，护甲和闪避值提高 {0}%',
    '貧血狀態時，增加{0}%護甲值和閃避值',
  ],
  [
    '{0}% increased Mana Regeneration Rate while Shocked',
    '感电时魔力再生率提高 {0}%',
    '被感電時，增加{0}%魔力回復率',
  ],
  [
    'Allies in your Presence have {0}% increased Glory generation',
    '你在场范围内的友军荣耀产生速度提高 {0}%',
    '處於你存在範圍中的友方增加{0}%生成的榮耀',
  ],
  [
    '{0}% increased Attack Damage while Surrounded',
    '被包围时攻击伤害提高 {0}%',
    '被包圍時，增加{0}%攻擊傷害',
  ],
];

for (const [type, cn, tw] of [...elements, ['Elemental', '元素', '元素']] as const) {
  templates.push([
    `{0}% of Armour also applies to ${type} Damage`,
    `{0}% 的护甲同样作用于${cn}伤害`,
    `{0}% 護甲也套用於${tw}傷害`,
  ]);
}

for (const [type, cn, tw] of damageTypes) {
  for (const [extra, extraCn, extraTw] of damageTypes) {
    templates.push([
      `Enemies in your Presence Gain {0}% of their ${type} Damage as Extra ${extra} Damage`,
      `在场的敌人获得等同于${cn}伤害 {0}% 的额外${extraCn}伤害`,
      `在你存在範圍內的敵人獲得相當於其${tw}傷害 {0}% 的額外${extraTw}傷害`,
    ]);
  }
  for (const [pool, poolCn, poolTw] of pools) {
    templates.push([
      `{0}% of ${type} Damage prevented Recouped as ${pool}`,
      `将避免的${cn}伤害的 {0}% 吸纳为${poolCn}`,
      `所防止的${tw}傷害的 {0}% 回復為${poolTw}`,
    ]);
  }
}

export const POE2_STAT_TEMPLATES: readonly StatTemplate[] = templates;
