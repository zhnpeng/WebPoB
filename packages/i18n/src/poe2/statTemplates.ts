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
  // Time-Lost jewel grants also appear as standalone stats in the item picker.
  [
    '{0}% increased Critical Hit Chance with Daggers',
    '匕首攻击的暴击率提高 {0}%',
    '增加{0}%匕首的暴擊率',
  ],
  [
    'Shades have {0}% increased maximum Life',
    '幽影生命上限提高 {0}%',
    '增加{0}%幽影最大生命',
  ],
  [
    '{0}% increased Shade duration',
    '幽影持续时间提高 {0}%',
    '增加{0}%幽影持續時間',
  ],
  [
    'Hazards have {0}% Surpassing Chance to Rearm',
    '危害有 {0}% 溢出几率重新武装',
    '危險有{0}%滿溢機率再次武裝',
  ],
  [
    'Fragment Skills deal {0}% increased Damage',
    '碎片技能的伤害提高 {0}%',
    '增加{0}%碎片技能的傷害',
  ],
  [
    'Sand Disks have {0}% increased Area of Effect',
    '沙盘的效果区域提高 {0}%',
    '沙盤增加{0}%範圍效果',
  ],
  [
    '{0}% increased Sand Disk Travel Distance',
    '沙盘移动距离提高 {0}%',
    '增加{0}%沙盤的移動距離',
  ],
  [
    '{0}% Surpassing Chance to create an additional Fissure',
    '有 {0}% 溢出几率额外产生一条裂缝',
    '{0}%滿溢機率創造一個額外裂縫',
  ],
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

  // Amulets
  ['{0}% Chance to Block per Undead Minion', '每有一个亡灵召唤生物，格挡几率 {0}%', '每一不死召喚物{0}%格擋機率'],
  ['Minions Revive {0}% slower', '召唤生物的复活速度减慢 {0}%', '召喚物的復甦速度減緩{0}%'],
  ['{0} to Armour per Undead Minion', '每有一个亡灵召唤生物，护甲 {0}', '每一不死召喚物{0}護甲'],
  [
    'Lose all Rage when you use a Warcry to empower 1 additional Attack per {0} Rage Lost',
    '使用战吼时失去全部怒火，每失去 {0} 点怒火，额外强化 1 次攻击',
    '使用戰吼時失去所有盛怒，每失去 {0} 點盛怒便額外賦能 1 次攻擊',
  ],
  [
    'Recover {0}% of maximum Life per maximum Rage over 4 seconds when you Warcry while at maximum Rage',
    '怒火达到上限时使用战吼，每有 1 点怒火上限，就在 4 秒内回复生命上限的 {0}%',
    '盛怒達到上限時使用戰吼，每 1 點最大盛怒使你在 4 秒內恢復 {0}% 最大生命',
  ],
  ['Feral', '狂野', '蠻野'],
  ['Gain a Power Charge every {0} seconds while Sprinting', '冲刺时每 {0} 秒获得一个暴击球', '衝刺期間每{0}秒獲得一顆暴擊球'],
  ['Gain {0} Rage per second while Sprinting', '冲刺时每秒获得 {0} 点怒火', '衝刺期間每秒獲得{0}盛怒'],
  [
    'Skills have {0}% chance to not expend their Cooldowns when used',
    '使用技能时有 {0}% 的几率不消耗冷却次数',
    '使用技能時有{0}%機率不消耗其冷卻時間',
  ],
  [
    '{0}% chance for Recouped Life or Mana to have {1}% increased Recoup Speed',
    '有 {0}% 的几率使生命或魔力的吸纳速度提高 {1}%',
    '回復的生命或魔力有 {0}% 機率使回復速度增加 {1}%',
  ],
  ['Hits that Freeze targets always inflict Bleeding', '冻结目标的击中必定施加流血', '會冰凍目標的擊中總是會施加流血'],
  ['Every Rage also Grants {0}% increased Freeze Buildup', '每点怒火同样使冻结积蓄值提高 {0}%', '每一盛怒同時會增加{0}%冰凍累積'],
  ['Every Rage also grants {0}% increased Spell Damage', '每一点怒火还会使法术伤害提高 {0}%', '每 1 盛怒同時增加 {0}% 法術傷害'],
  ['Losing Life causes you to gain that much Corrupted Blood', '损失生命时，你会获得等量的腐化之血', '失去生命會使你獲得等量的腐化之血'],
  ['{0}% reduced additional Life Loss from Corrupted Blood', '腐化之血造成的额外生命损失降低 {0}%', '減少{0}%來自腐化之血的額外生命失去'],
  [
    'When Corrupted Blood reaches half your maximum Life, remove it to gain Petrified Blood',
    '当腐化之血达到你生命上限的一半时，可将其移除并获得赤血凝结',
    '當腐化之血抵達你最大生命的一半時，將其移除以獲得石化之血',
  ],
  ['Inevitable Attack Critical Hits', '命定攻击暴击', '攻擊具有絕對暴擊'],
  ['Life Recovery from Regeneration is not applied', '生命再生的回复效果不生效', '不套用來自生命回復的恢復效果'],
  ['Life Regeneration is applied to Energy Shield instead', '生命再生改为能量护盾再生', '生命回復套用到能量護盾上'],
  [
    'Hits treat Frozen Enemy Monster Elemental Resistance values as inverted',
    '击中将冻结的敌方怪物的元素抗性值视作反转',
    '擊中冰凍敵人時視怪物元素抗性數值為顛倒',
  ],
  ['Incubating a new Modifier on drop', '掉落时正在孕育一条新词缀', '掉落時正在培育一條新詞綴'],
  ['Gain an additional Charge when you gain a Charge', '获得一个能量球时，获得一个额外能量球', '當你獲得一顆能量球時，獲得一顆額外的能量球'],
  [
    '{0}% to Block chance per 10% of maximum Mana you have',
    '当前魔力每达到魔力上限的 10%，格挡几率 {0}%',
    '目前魔力每達最大魔力的 10%，格擋機率 {0}%',
  ],
  ['Lose {0}% of your maximum Mana when you Block', '格挡时失去魔力上限的 {0}%', '當你格擋時，你損失{0}%最大魔力'],
  ['Skills which leap into the air grant Agility when you land', '会跳跃的技能在落地时提供敏捷', '會躍至空中的技能會於落地時賦予你靈敏'],
  ['{0} metre to Dodge Roll distance', '闪避翻滚距离 {0} 米', '閃避翻滾距離{0}公尺'],
  [
    "{0}% increased Evasion Rating if you've Dodge Rolled Recently",
    '若你近期使用过闪避翻滚，闪避值提高 {0}%',
    '若你近期用過閃避翻滾，增加{0}%閃避值',
  ],
  [
    'When you cast a Spell, set a Mana Flask with greater than 50% of maximum Charges remaining to 50%',
    '施放法术时，将一瓶剩余充能超过上限 50% 的魔力药剂的充能设为 50%',
    '施放法術時，將一瓶剩餘充能超過上限 50% 的魔力藥劑的充能設為 50%',
  ],
  [
    'That Spell deals {0}% more Chaos Damage over Time per Flask Charge removed this way',
    '以此方式每移除 1 点药剂充能，该法术造成的混沌持续伤害总增 {0}%',
    '每以此方式移除 1 點藥劑充能，該法術造成 {0}% 更多混沌持續傷害',
  ],
  [
    'Consume all Power Charges every 8 seconds to cause Mana Flasks to gain {0} Flask Charges per Power Charge Consumed',
    '每 8 秒消耗所有暴击球，每消耗一个暴击球，魔力药剂获得 {0} 点充能',
    '每 8 秒消耗所有暴擊球，每消耗一顆暴擊球，魔力藥劑獲得 {0} 點充能',
  ],
  ['{0}% of Non-Fire Damage is taken as Fire damage', '受到的非火焰伤害的 {0}% 视为火焰伤害', '{0}%的非火焰傷害承受為火焰傷害'],
  ['Enemies in your Presence have {0}% to Fire Resistance', '在场范围内的敌人的火焰抗性 {0}%', '你存在範圍內的敵人具有{0}%火焰抗性'],

  // Belts
  ['Ammunition Skills load {0}% increased number of Bolts', '弹药技能装填的弩箭数量提高 {0}%', '增加{0}%彈藥技能裝填的弩箭數量'],
  [
    '{0}% chance when you Reload an empty clip for that Crossbow skill to not expend Ammunition for 4 seconds',
    '为该战弩技能装填空弹匣时，有 {0}% 的几率不消耗弹药，持续 4 秒',
    '當你裝填空彈匣時，有{0}%機率使該十字弓技能在 4 秒內不消耗彈藥',
  ],
  ['You are Cursed with Despair', '你遭到了绝望诅咒', '你受到絕望詛咒'],
  ['You count as on Low Life', '你视作低血', '你視為貧血'],
  [
    '{0} seconds to Minion Revival timer when you cast Bunkerbuster',
    '施放堡垒粉碎者时，召唤生物复活计时器 {0} 秒',
    '施放掩體爆彈時，召喚物復甦倒數時間 {0} 秒',
  ],
  [
    'Ignites you inflict on Blinded targets deal Damage {0}% faster',
    '你对被致盲的目标施加的点燃造成伤害的速度提高 {0}%',
    '加快{0}%你施加於被致盲目標上的點燃造成傷害的速度',
  ],
  ['Targets Blinded by you cannot inflict Damaging Ailments', '被你致盲的目标无法施加伤害性异常状态', '被你致盲的目標無法施加傷害型異常狀態'],
  ['Trigger Geyser Skill when you use a Flask', '使用药剂时触发地泉技能', '當你使用藥劑時觸發噴泉技能'],
  [
    'Gain {0} Rage when any Life Flask effect ends if you have at least 200 Strength',
    '你拥有至少 200 点力量时，任意生命药剂效果结束时获得 {0} 点怒火',
    '若你擁有至少200力量，任意生命藥劑效果結束時獲得{0}盛怒',
  ],
  [
    'Skills which require Glory generate {0} Glory every second if you have used a Life Flask Recently',
    '若你近期使用过生命药剂，需要荣耀的技能每秒产生 {0} 点荣耀',
    '若你近期使用過生命藥劑，需求榮耀的技能每秒生成 {0} 點榮耀',
  ],
  ['Gain Arcane Surge when you use a Mana Flask', '使用魔力药剂时获得秘术增强', '當你使用一個魔力藥劑時獲得秘能波動'],
  ['Your Life Flask also applies to your Minions', '你的生命药剂同样作用于你的召唤生物', '你的生命藥劑同時作用於你的召喚物'],
  ['Undead Minions cannot be killed', '亡灵召唤生物无法被击败', '不死召喚物無法被擊殺'],
  [
    'Undead Minions deal {0}% less damage per 5% of maximum Life they have missing',
    '亡灵召唤生物每损失 5% 生命上限，造成的伤害总降 {0}%',
    '不死召喚物每失去5%最大生命，即造成{0}%更少傷害',
  ],

  // Body armour
  ['Cannot be Heavy Stunned while Sprinting', '奔跑时无法被重度晕眩', '衝刺時無法被沉重暈眩'],
  ['Possessed by Spirit Of The Boar', '被野猪之灵附身', '受到野豬之魂附身'],
  ['Gain 1 Leviathan Scale every {0} seconds', '每 {0} 秒获得 1 层利维坦之铠', '每{0}秒獲得1層利維坦鱗片'],
  [
    'Gain {0} Leviathan Scales for each Endurance Charge you consume',
    '每消耗一个耐力球获得 {0} 层利维坦之铠',
    '每消耗一顆耐力球，獲得{0}層利維坦鱗片',
  ],
  ['You have no Lightning Resistance', '你没有闪电抗性', '你沒有閃電抗性'],
  ['Deflect all Hits you take while you have Endurance Charges', '拥有耐力球时偏斜你受到的所有击中', '當你擁有耐力球時，偏斜所有你承受的擊中'],
  ['{0}% to amount of Damage Prevented by Deflection', '偏斜所防止的伤害量 {0}%', '{0}%偏斜抵禦傷害量'],
  [
    'Lose {0} Endurance Charge when you take Damage from a Deflected Hit',
    '受到偏斜击中的伤害时失去 {0} 个耐力球',
    '承受偏斜擊中的傷害時失去 {0} 顆耐力球',
  ],
  ['Cannot be Light Stunned', '无法被轻度晕眩', '不會被輕微暈眩'],
  ['You have no Life Regeneration', '你没有生命再生', '你沒有生命回復'],
  ['Consume a Corpse in your Presence every {0} seconds', '每 {0} 秒消耗一个在场的灵柩', '每{0}秒消耗你存在範圍的一具屍體'],
  [
    '{0}% chance to gain a Frenzy Charge when you Consume a Corpse',
    '消耗灵柩时有 {0}% 的几率获得一个狂怒球',
    '消耗屍體時有{0}%機率獲得一顆狂怒球',
  ],
  ['Gain {0} Life Flask Charges when you Consume a Corpse', '消耗灵柩时获得 {0} 点生命药剂充能', '消耗屍體時獲得{0}生命藥劑充能'],
  ['Gain {0} Mana Flask Charges when you Consume a Corpse', '消耗灵柩时获得 {0} 点魔力药剂充能', '消耗屍體時獲得{0}魔力藥劑充能'],
  ['{0}% increased Life and Mana Regeneration Rate', '生命和魔力再生速度提高 {0}%', '增加{0}%生命和魔力回復率'],
  ['Gain 1 Fragile Regrowth each second', '每秒获得 1 次脆弱重生', '每秒獲得1層脆弱再生'],
  ['{0}% reduced Experience gained per 5 Player levels', '玩家每升 5 级，获得的经验值降低 {0}%', '玩家每升 5 級，減少 {0}% 獲得的經驗值'],
  ['You cannot increase the Rarity of Items found', '你无法提高物品稀有度', '你不能增加掉落物品稀有度'],
  ['Wayfarer', '远行者', '旅行者'],
  ['Life Recovery from Flasks can Overflow Maximum Life', '药剂的生命回复可以溢出生命上限', '來自藥劑的生命回復可以使最大生命溢出'],
  ['Life Recovery from Flasks is instant', '药剂的生命回复立即生效', '藥劑的生命恢復會立即生效'],
  [
    'Enemies in your Presence have Lightning Resistance equal to yours',
    '在场的敌人的闪电抗性与你相同',
    '敵人處於你的存在範圍之中時，其閃電抗性與你相同',
  ],
  [
    'Allies in your Presence gain {0}% of the total Armour on your equipped Armour Items',
    '在场的友军获得你已装备护甲物品总护甲值的 {0}%',
    '你存在範圍內的友方獲得你已裝備護甲物品總護甲值的 {0}%',
  ],
  [
    'Allies in your Presence gain {0}% of the total Evasion on your equipped Armour Items',
    '在场的友军获得你已装备护甲物品总闪避值的 {0}%',
    '你存在範圍內的友方獲得你已裝備護甲物品總閃避值的 {0}%',
  ],
  ['Bleeding you inflict is Aggravated', '你造成的流血为恶性', '你施加的流血會加劇'],
  [
    'Shades cannot be damaged by enemies while you have no Equipped Helmet',
    '未装备头盔时，幽影不会受到敌人的伤害',
    '未裝備頭盔時，幽影不會受到敵人的傷害',
  ],
  ['Shade duration is infinite', '幽影持续时间为无限', '幽影擁有無限的持續時間'],
  ['Evasion Rating is doubled while Sprinting', '冲刺时闪避值翻倍', '衝刺時閃避值加倍'],
  [
    'Lose {0}% of maximum Life per second while you have a Soul',
    '当你有灵魂时，每秒失去生命上限的 {0}%',
    '當你擁有一個靈魂時每秒失去{0}%最大生命',
  ],
  ['Life Regeneration can Overflow Maximum Life', '生命再生可以溢出生命上限', '生命回復可以溢出最大生命'],
  ['{0}% increased Life Regeneration rate per Soul', '每点灵魂使生命再生速度提高 {0}%', '每一靈魂增加{0}%生命回復率'],
  ['Soul Eater', '噬魂者', '噬魂者'],

  // Boots
  ['Flammability cannot be inflicted on you', '你不会被施加易燃', '你無法被施加易燃'],
  [
    'Gain 1 Crushing Pressure every {0} seconds while stationary, up to a maximum of 15',
    '静止时每 {0} 秒获得 1 层碾迫，最多 15 层',
    '處於靜止狀態時，每{0}秒獲得1層猛碎壓迫，最多15層',
  ],
  [
    "Consume 1 Crushing Pressure to Trigger Mountain's Wake every {0} seconds while moving",
    '移动时每 {0} 秒消耗 1 层碾迫并触发山岳醒觉',
    '移動時每{0}秒消耗1層猛碎壓迫以觸發山巔甦醒',
  ],
  ['{0}% increased Hazard Critical Hit Chance', '危害暴击率提高 {0}%', '增加{0}%危險暴擊率'],
  ['{0}% increased Hazard Critical Damage Bonus', '危害暴击伤害加成提高 {0}%', '增加{0}%危險暴擊傷害加成'],
  ['{0}% increased Block chance while Sprinting', '冲刺时格挡几率提高 {0}%', '衝刺時增加 {0}% 格擋機率'],
  ['{0} Physical damage taken from Projectile Attacks', '承受投射物攻击造成的物理伤害 {0}', '{0}受到的投射物攻擊物理傷害'],
  [
    'Totems gain Fire Thorns damage equal to {0}% of their maximum Life',
    '图腾获得等同于其生命上限 {0}% 的火焰荆棘伤害',
    '圖騰獲得等同於其{0}%最大生命的火焰荊棘傷害',
  ],
  [
    'Your Totems Ignite Enemies within a radius of 2 metres as though dealing Base Fire Damage equal to {0}% of their maximum Life',
    '你的图腾会点燃 2 米范围内的敌人，视作造成等同于其生命上限 {0}% 的基础火焰伤害',
    '你的圖騰會點燃範圍2公尺內的敵人，視同造成等同於其{0}%最大生命的基礎火焰傷害',
  ],
  [
    'Skills which leap into the air Trigger Thunderous Impact when you land',
    '会跳跃的技能在落地时触发雷鸣冲击',
    '會躍至空中的技能會於落地時觸發雷霆衝擊',
  ],
  ['Gain {0} Valour for every metre travelled', '每移动一米，获得 {0} 点胆魄', '每移動1公尺，即獲得{0}英勇'],
  ['Alternating every {0} seconds:', '每 {0} 秒交替一次：', '每 {0} 秒在以下兩者間切換：'],
  [
    'Aggravate Bleeding on Enemies when they Enter your Presence',
    '敌人进入在场范围时使流血效果变为恶性',
    '敵人進入你的存在範圍時，加劇其身上的流血',
  ],
  ['{0}% chance to Knock Back Bleeding Enemies with Hits', '击中时有 {0}% 的几率击退流血的敌人', '以擊中使敵人流血時，有{0}%機率擊退敵人'],
  [
    '{0}% chance when you spawn a Remnant for it to be a Power Charge Remnant instead',
    '生成残片时，有 {0}% 的几率改为生成暴击球残片',
    '生成痕跡時有 {0}% 機率改為生成暴擊球痕跡',
  ],

  // Bows, crossbows and daggers
  [
    'Ignites inflicted with this Weapon Spread to other Enemies that stay within 2 metres for 0.5 seconds',
    '使用此武器施加的点燃会扩散至在 2 米范围内停留 0.5 秒的其他敌人',
    '由此武器施加的點燃會擴散至在 2 公尺內停留 0.5 秒的其他敵人',
  ],
  [
    'Modifiers which make Ignite deal damage faster also affect how quickly it Spreads',
    '使点燃更快造成伤害的词缀同样影响其扩散速度',
    '使點燃更快造成傷害的詞綴也會影響其擴散速度',
  ],
  ['Bolts Pierce {0} additional target', '弩箭穿透 {0} 个额外目标', '弩箭會額外穿透{0}名目標'],
  [
    'Hits with this weapon have {0} to {1} Added Physical Damage per 10 Spirit',
    '使用该武器击中时，每有 10 点精魂，附加 {0} 到 {1} 点物理伤害',
    '以此武器造成的擊中每有10精魂，即擁有{0}至{1}附加物理傷害',
  ],
  ['{0}% increased Reservation Efficiency of Totem Skills', '图腾技能的保留效能提高 {0}%', '增加{0}%圖騰技能的保留效用'],
  ['Place up to your Totem Limit when placing a Ballista Totem', '放置弩炮图腾时，可一次放至你的图腾上限', '放置砲塔圖騰時會放置至你的圖騰上限'],
  ['Inactive Ammunition Skills Overload a bolt every second', '未激活的弹药技能每秒超载一支弩箭', '未啟用的彈藥技能會每秒過載裝填一發箭矢'],
  [
    'Enemies killed with this Weapon explode, dealing {0}% of their maximum Life as Physical Damage per Impale on them to targets within 2 metres',
    '被此武器击败的敌人会爆炸，其身上每有一层穿刺，就对 2 米内的目标造成等同于其生命上限 {0}% 的物理伤害',
    '被此武器擊殺的敵人會爆炸，其身上每有一層穿刺，便對 2 公尺內的目標造成等同於其最大生命 {0}% 的物理傷害',
  ],
  ['Projectile Attacks Chain an additional time', '投射物攻击额外连锁一次', '投射物攻擊會額外連鎖一次'],
  ['Hits with this Weapon Impale {0} times', '使用此武器击中时穿刺 {0} 次', '以此武器造成的擊中會穿刺 {0} 次'],
  [
    'Extracting Impales causes you to recover {0}% of Extracted damage as life over 4 seconds',
    '提取穿刺时，在 4 秒内回复等同于所提取伤害 {0}% 的生命',
    '抽取穿刺時，在 4 秒內恢復等同於抽取傷害 {0}% 的生命',
  ],
  [
    'Targets you have Extracted Impale from cannot ever recover life',
    '被你提取穿刺的目标无法回复生命',
    '被你抽取穿刺的目標會再也無法恢復生命',
  ],
  [
    'Ambushing Hits with this Weapon inflict Corrupted Blood on Hit equal to {0}% of Damage dealt',
    '使用此武器造成的伏击击中会施加等同于所造成伤害 {0}% 的腐化之血',
    '以此武器伏擊並擊中時，施加等同於所造成傷害 {0}% 的腐化之血',
  ],
  [
    'Regenerate {0} Life per second per 10 Corrupted Blood removed by your Hits Recently',
    '近期你的击中每移除 10 点腐化之血，每秒回复 {0} 点生命',
    '你近期每以擊中移除10腐化之血，即每秒回復{0}生命',
  ],
  [
    'Projectiles from Dagger Skills can Chain from any number of Bleeding targets',
    '匕首技能的投射物可从任意数量的流血目标处连锁',
    '來自匕首技能的投射物可以從任意數量的流血目標連鎖',
  ],
  [
    'Hits with this Weapon Impale Frozen Enemies {0} times',
    '使用此武器击中时会穿刺冻结的敌人 {0} 次',
    '以此武器所造成的擊中會穿刺冰凍敵人{0}次',
  ],
  ['Freezes targets with Opening Blows', '起手重击会冻结目标', '起手打擊目標時造成冰凍'],
  ['{0}% less Freeze Duration on Enemies', '敌人被冻结的持续时间总降 {0}%', '{0}%更少作用於敵人的冰凍持續時間'],

  // Flasks
  [
    'Lose {0}% of current Runic Ward when Effect ends to gain {1}% of that amount as Guard for {2} seconds',
    '效果结束时失去当前符文结界的 {0}%，获得等同于损失量 {1}% 的护卫，持续 {2} 秒',
    '效果結束時失去目前符文結界的 {0}%，獲得等同於失去量 {1}% 的守護，持續 {2} 秒',
  ],
  ['No Mana Recovery', '无法回复魔力', '沒有魔力恢復'],
  [
    "Gains {0} Charges when you use a skill per 1% of maximum Life in that Skill's Upfront Cost",
    '使用技能时，该技能的预支花费每占生命上限 1%，获得 {0} 点充能',
    '當你使用技能時，其每有1%最大生命的前期消耗，即獲得{0}充能',
  ],
  ['Requires no charge to use', '使用时无需充能', '不需充能即可使用'],
  [
    'Consumes all charges when used to grant Bloodwell for {0} seconds',
    '使用时消耗全部充能，获得血井，持续 {0} 秒',
    '使用時消耗所有充能以獲得鮮血之井，持續{0}秒',
  ],

  // Gloves
  [
    '{0}% chance for Energy Shield Recharge to start when you Kill an Enemy',
    '击败敌人时有 {0}% 的几率开始能量护盾充能',
    '當你擊殺一名敵人時，有 {0}% 機率開始能量護盾充能',
  ],
  [
    'Critical Hits with Spells apply {0} Stack of Critical Weakness',
    '法术暴击施加 {0} 层暴击弱点',
    '以法術暴擊時，施加{0}層的暴擊弱點',
  ],
  [
    'Aftershocks of Slam skills have {0}% chance to create Jagged Ground',
    '猛击技能的余震有 {0}% 的几率产生崎岖之地',
    '重擊技能的餘震有{0}%機率創造碎裂地面',
  ],
  ['Melee Skills have {0}% reduced Detonation Time', '近战技能的引爆时间降低 {0}%', '減少{0}%近戰技能的引爆時間'],
  ['Lose all Rage on reaching Maximum Rage', '达到怒火上限时失去所有怒火', '達到最大盛怒時失去所有盛怒'],
  [
    'Inflict Sundered Armour on Knocking back enemies with Fully Broken Armour',
    '击退护甲被完全粉碎的敌人时，施加护甲撕裂',
    '擊退護甲被完全破壞的敵人時，施加破碎護甲',
  ],
  ['Gain Fortified when you Block a Hit while your Shield is Raised', '举起盾牌时，格挡击中会使你获得护体', '你舉盾期間格擋擊中時獲得護體'],
  ['Your Armour cannot be Broken', '你的护甲无法被粉碎', '你的護甲無法被破壞'],
  ['Ignore Strength Requirements of main hand Weapon', '无视主手武器的力量需求', '無視主手武器的裝備力量需求'],
  ['{0}% increased Skill Speed while on Full Mana', '处于满魔时，技能速度提高 {0}%', '滿魔力時增加{0}%技能速度'],
  [
    'You count as on Full Mana while at {0}% of maximum Mana or above',
    '达到或高于魔力上限的 {0}% 时将你视作满魔',
    '當你處於最大魔力的{0}%或更高時，視為滿魔狀態',
  ],
  ['Spells have {0} seconds to Total Cast Time', '法术的总施放时间 {0} 秒', '{0}秒法術總施法時間'],
  ['Gain Deflection Rating equal to {0}% of Missing Armour', '获得等同于损失护甲 {0}% 的偏斜值', '獲得等同於失去護甲 {0}% 的偏斜值'],
  [
    'Break your Armour equal to {0}% of Physical Damage you deal with Hits',
    '击中时粉碎自身护甲，粉碎量等同于击中造成的物理伤害的 {0}%',
    '擊中時破壞自身護甲，破壞量等同於擊中所造成物理傷害的 {0}%',
  ],
  ['You have Divine Strikes while your Armour is Fully Broken', '你的护甲被完全粉碎时，获得至圣打击', '當你的護甲被完全破壞時擁有神聖打擊'],
  [
    'Hits against you Break Armour equal to {0}% of Physical Damage',
    '对你造成的击中会粉碎护甲，粉碎量等同于物理伤害的 {0}%',
    '你承受的擊中會破壞等同於{0}%物理傷害的護甲',
  ],
  [
    "Gain {0} Reaper's Touch per Power of slain Rare or Unique Enemies",
    '击败的稀有或传奇敌人每有一点威力值，获得 {0} 点死神之触',
    '擊殺的稀有或傳奇敵人每1強度獲得{0}死神之觸',
  ],
  [
    'Cold Damage from Hits also Contributes to Flammability and Ignite Magnitudes',
    '击中造成的冰霜伤害也会作用于易燃和点燃强度',
    '擊中造成的冰冷傷害也會貢獻至易燃和點燃幅度',
  ],
  ['Reveal Weaknesses against Rare and Unique enemies', '对稀有和传奇敌人揭示弱点', '使稀有和傳奇敵人暴露弱點'],
  ['Eat a Soul when you Hit an enemy with an Open Weakness', '击中弱点暴露的敌人时，吞噬一个灵魂', '擊中有暴露破綻的敵人時，吞噬一個靈魂'],
  [
    '{0}% of damage taken from enemies with an Open Weakness Recouped as Life',
    '将来自弱点暴露的敌人所造成伤害的 {0}% 吸纳为生命',
    '承受來自有暴露破綻的敵人的傷害時，將 {0}% 的傷害回復為生命',
  ],
  ['{0}% increased Mana Cost Efficiency of Curses', '诅咒的魔力消耗效能提高 {0}%', '增加{0}%詛咒的魔力消耗效用'],

  // Helmets
  ['Flasks do not recover Life', '药剂无法回复生命', '藥劑無法恢復生命'],
  ['On-Kill Effects happen twice', '击败效果生效两次', '擊殺效果會觸發兩次'],
  [
    'Attacks gain added Physical damage equal to {0}% of their Life Cost',
    '攻击获得等同于生命消耗 {0}% 的附加物理伤害',
    '攻擊獲得等同於{0}%其生命消耗的附加物理傷害',
  ],
  ['Extra blood', '额外鲜血', '額外鮮血'],
  [
    'Enemies in your Presence have at least {0}% of Life Reserved',
    '在场的敌人至少保留 {0}% 的生命',
    '在你存在範圍內的敵人至少擁有{0}%生命保留',
  ],
  [
    'Leech {0}% of Physical Attack Damage as Life against Ignited Enemies',
    '敌人被点燃时，对其造成的物理攻击伤害的 {0}% 转化为生命偷取',
    '對被點燃敵人偷取{0}%物理攻擊傷害為生命',
  ],
  [
    'Life Leech recovers based on your Fire damage as well as Physical damage',
    '生命偷取回复量由你的火焰伤害和物理伤害决定',
    '生命偷取的恢復量同時取決於你的火焰和物理傷害',
  ],
  ['Packleader', '怪物群首领', '盟群領袖'],
  ['{0} to maximum Life per Charm', '每有一个咒符，{0} 生命上限', '每一護符{0}最大生命'],
  ['Charms use no Charges', '咒符不消耗充能', '護符不使用充能'],
  ['You have Executioner', '你具有处刑者', '你擁有處刑者'],
  [
    'Increases and Reductions to Light Radius also apply to Ignite Magnitude',
    '照亮范围的提高和降低同样作用于点燃强度',
    '照亮範圍的增減同時套用至點燃幅度',
  ],
  ['Targets you Fully Armour Break count as on Full Life', '被你完全粉碎护甲的目标视作满血', '被你完全破壞護甲的敵人視為滿血'],
  ['Critical Hits Break {0} Armour', '暴击击中会粉碎 {0} 点护甲', '暴擊會破壞{0}護甲'],
  [
    'Chance to Deflect Hits is Lucky if Stealth has broken Recently',
    '若你近期打破过潜行状态，偏斜击中的几率为幸运',
    '若你近期脫離過潛行狀態，偏斜擊中的機率很幸運',
  ],
  ['Surprise enemies in your Presence when you break Stealth', '打破潜行状态时，使在场的敌人惊愕', '當你脫離潛行時使你存在範圍內的敵人驚嚇'],
  ['Trigger Curtain Call when your Marks Activate', '你的印记激活时，触发谢幕', '當你的印記啟動時觸發終章謝幕'],

  // Jewels, maces, quivers and rings
  ...([
    ['Adjuration', '祈祝', '祈祝'],
    ['Aegis', '神盾', '神盾'],
    ['Agility', '敏捷', '敏捷'],
    ['Alacrity', '迅捷', '迅捷'],
    ['Anemia', '失血', '失血'],
    ['Anima', '灵魄', '靈魄'],
    ['Arcana', '奥秘', '奧秘'],
    ['Arctic', '极寒', '極寒'],
    ['Assault', '突袭', '突襲'],
    ['Bastion', '壁垒', '壁壘'],
    ['Berserk', '狂暴', '狂暴'],
    ['Bewitchment', '蛊惑', '蠱惑'],
    ['Boast', '战吼', '戰吼'],
    ['Bond', '羁绊', '羈絆'],
    ['Charged', '充能', '充能'],
    ['Conduction', '传导', '傳導'],
    ['Crushing', '粉碎', '粉碎'],
    ['Defiance', '抗争', '抗爭'],
    ['Dispersion', '消散', '消散'],
    ['Elusion', '闪避', '閃避'],
    ['Enhancement', '强化', '強化'],
    ['Entropy', '熵灭', '熵滅'],
    ['Flow', '涌流', '湧流'],
    ['Fulmination', '雷鸣', '雷鳴'],
    ['Gelid', '冰封', '冰封'],
    ['Glacial', '冰川', '冰川'],
    ['Horde', '群魔', '群魔'],
    ['Hunger', '饥渴', '飢渴'],
    ['Idolatry', '崇奉', '崇奉'],
    ['Impact', '冲击', '衝擊'],
    ['Infernal', '炼狱', '煉獄'],
    ['Influence', '威能', '威能'],
    ['Initiative', '先机', '先機'],
    ['Insulation', '绝缘', '絕緣'],
    ['Lancing', '贯刺', '貫刺'],
    ['Leadership', '统御', '統御'],
    ['Liturgy', '圣仪', '聖儀'],
    ['Marksman', '射手', '射手'],
    ['Menace', '威慑', '威懾'],
    ['Molten', '熔火', '熔火'],
    ['Monument', '丰碑', '豐碑'],
    ['Morale', '士气', '士氣'],
    ['Order', '秩序', '秩序'],
    ['Osteomancy', '骨术', '骨術'],
    ['Principle', '法理', '法理'],
    ['Reaper', '收割', '收割'],
    ['Resilience', '坚韧', '堅韌'],
    ['Root', '扎根', '扎根'],
    ['Ruination', '破灭', '破滅'],
    ['Sanguimancy', '血术', '血術'],
    ['Satiety', '盈满', '盈滿'],
    ['Scorching', '灼热', '灼熱'],
    ['Siege', '攻城', '攻城'],
    ['Skulking', '潜行', '潛行'],
    ['Slinger', '投掷', '投擲'],
    ['Static', '静电', '靜電'],
    ['Subdual', '压制', '壓制'],
    ['Thirst', '渴饮', '渴飲'],
    ['Tumble', '翻滚', '翻滾'],
    ['Vigour', '活力', '活力'],
    ['Virulence', '剧毒', '劇毒'],
    ['Viscera', '血肉', '血肉'],
    ['Vitae', '生命', '生命'],
    ['Wasting', '枯萎', '枯萎'],
    ['Welling', '泉涌', '泉湧'],
  ] as const).flatMap(([en, zh, zhTw]): Array<[string, string, string]> => [
    [`Grants Lesser ${en} Affinity`, `获得次级${zh}亲和`, `賦予次級${zhTw}親和`],
    [`Grants Moderate ${en} Affinity`, `获得中级${zh}亲和`, `賦予中級${zhTw}親和`],
    [`Grants Greater ${en} Affinity`, `获得高级${zh}亲和`, `賦予高級${zhTw}親和`],
  ]),
  ['Gain {0} Reckoning when Hit by an Enemy', '被敌人击中时获得 {0} 层清算', '被敵人擊中時獲得{0}層清算'],
  [
    'Damaging Attacks which do not already consume Endurance Charges consume an Endurance Charges if able to Gain {0}% of damage as Chaos damage',
    '原本不消耗耐力球的伤害性攻击会在可行时消耗一个耐力球，获得等同于伤害 {0}% 的混沌伤害',
    '原本不消耗耐力球的傷害性攻擊會在可行時消耗一顆耐力球，獲得等同於傷害 {0}% 的混沌傷害',
  ],
  [
    'Trigger Anchor Drop Skill when you Heavy Stun Rare and Unique Enemies',
    '当你对稀有和传奇敌人造成重度晕眩时，触发落锚技能',
    '當你沉重暈眩稀有和傳奇敵人時，觸發錨落技能',
  ],
  [
    'Bow Attacks Sacrifice a random Reviving Minion to fire {0} additional Arrows',
    '弓类攻击献祭一个随机的可复活召唤生物，并额外发射 {0} 支箭矢',
    '弓攻擊會獻祭一名隨機的復甦召喚物以發射{0}枚額外箭矢',
  ],
  ['Bow Attacks that Sacrifice a Minion are Pinning', '献祭召唤生物的弓类攻击会定身敌人', '獻祭了一名召喚物的弓攻擊會施加釘身'],
  [
    'Bow Attacks that Sacrifice a Minion Gain {0}% of Damage as Extra Physical Damage',
    '献祭召唤生物的弓类攻击获得等同于 {0}% 伤害的额外物理伤害',
    '獻祭了一名召喚物的弓攻擊會獲得等同於{0}%傷害的額外物理傷害',
  ],
  ['Benefits granted by Archmage also apply to Attacks', '大法师提供的加成同样作用于攻击', '魔幻賦予的加成同時會套用至攻擊'],
  [
    'Mana Leech recovers based on Lightning Damage as well as Physical Damage',
    '魔力偷取回复量由闪电伤害和物理伤害决定',
    '魔力偷取恢復同時會基於閃電和物理傷害',
  ],
  ['Benefits granted by Mana Tempest also apply to Attacks', '魔力风暴提供的加成同样作用于攻击', '魔力暴風賦予的加成同時會套用至攻擊'],
  ['Bleeding Enemies you Kill with Hits Shatter', '被你的击中所击败的流血敌人会破碎', '你擊中擊殺流血的敵人會粉碎'],

  // Sceptres and shields
  [
    'Gain Unholy Might for {0} seconds when your Minions Revive',
    '你的召唤生物复活时，你获得不洁之力，持续 {0} 秒',
    '你的召喚物復甦時，你獲得不潔之力，持續 {0} 秒',
  ],
  [
    'Your Minions Gain Unholy Might for {0} seconds when they Revive',
    '你的召唤生物复活时会获得不洁之力，持续 {0} 秒',
    '你的召喚物復甦時會獲得不潔之力，持續 {0} 秒',
  ],
  [
    'All Damage dealt by Minions Contributes to Freeze Buildup',
    '召唤生物造成的所有伤害都会作用于冻结积蓄值',
    '所有由召喚物造成的傷害都會貢獻至冰凍累積',
  ],
  ['Has No Spirit', '没有精魂', '沒有精魂'],
  ['Raise Zombie does not Consume a Corpse or Power Charge', '魔卫复苏不会消耗灵柩或暴击球', '殭屍復甦不會消耗屍體或暴擊球'],
  [
    'Take Physical Damage equal to {0}% of your maximum Life plus maximum Energy Shield when you Raise a Zombie',
    '复苏魔卫时，受到等同于你生命上限与能量护盾上限之和 {0}% 的物理伤害',
    '復甦殭屍時，承受等同於你最大生命與最大能量護盾總和 {0}% 的物理傷害',
  ],
  ['Raised Zombies are always empowered', '复苏的魔卫必定被强化', '殭屍復甦總是會被強化'],
  ['Raised Zombies have infinite Duration', '复苏的魔卫拥有无限持续时间', '殭屍復甦擁有無限的持續時間'],
  [
    'When a Party Member in your Presence Casts a Spell, you Sacrifice {0}% of Mana and they Leech that Mana',
    '在场的队伍成员施放法术时，你献祭 {0}% 的魔力并使其偷取等量的魔力',
    '你存在範圍內的隊員施放法術時，你獻祭 {0}% 的魔力，該隊員會偷取這些魔力',
  ],
  ['Grants effect of Guided Tempest Shrine', '获得导引风暴神龛的效果', '賦予引導暴風神殿的效果'],
  [
    '{0}% increased Mana Regeneration Rate per 10 Reserved Spirit',
    '每有 10 点已保留的精魂，魔力再生速度提高 {0}%',
    '每10保留精魂，增加{0}%魔力回復率',
  ],
  [
    '{0}% increased Spell Damage per 10 Unreserved Spirit',
    '每有 10 点未保留的精魂，法术伤害提高 {0}%',
    '每10未保留的精魂，即增加{0}%法術傷害',
  ],
  ['Trigger Suspend in Time on casting a Spell', '施放法术时，触发时空凝滞', '在施放法術時觸發時禁凝滯'],
  ['{0}% of Fire damage taken as Cold damage', '受到的火焰伤害的 {0}% 转化为冰霜伤害', '{0}%承受的火焰傷害改為冰冷傷害'],
  ['{0}% of Lightning damage taken as Cold damage', '受到的闪电伤害的 {0}% 转化为冰霜伤害', '{0}%承受的閃電傷害改為冰冷傷害'],
  ['Enemies in your Presence have double Power', '在场敌人的威力值翻倍', '處於你存在範圍中的敵人視為擁有兩倍強度'],
  [
    'Gain Redblade Ferocity for {1} seconds when your Warcry counts at least {0} Power',
    '当你的战吼计入至少 {0} 点威力值时，获得红刃狂暴，持续 {1} 秒',
    '當你的戰吼視為擁有至少{0}強度時，獲得紅刃殘惡，持續{1}秒',
  ],
  [
    "Deal Physical damage equal to {0}% of target's Corrupted Blood when inflicting Parried",
    '施加被招架时，造成等同于目标腐化之血 {0}% 的物理伤害',
    '施加受招架時造成等同於{0}%目標腐化之血的物理傷害',
  ],
  [
    'Prevent {0}% of Damage from Deflected Hits while you have a Magic Barrier',
    '拥有魔法屏障时，防止来自偏斜击中的 {0}% 伤害',
    '擁有魔法護盾時，抵禦來自偏斜擊中的 {0}% 傷害',
  ],
  ['Gain 1 Magic Barrier when you inflict Parried', '施加被招架时获得 1 层魔法屏障', '當你施加受招架時獲得1魔法護盾'],
  [
    'Recover Energy Shield equal to {0}% of Armour over 4 seconds when you Block',
    '格挡时，在 4 秒内回复等同于护甲 {0}% 的能量护盾',
    '當你格擋時，在4秒內恢復等同於{0}%護甲的能量護盾',
  ],
  [
    'Strikes are Ancestrally Boosted, no more than once every {0} seconds',
    '打击获得先祖加持，每 {0} 秒最多获得一次',
    '打擊會受到先祖強化，每 {0} 秒最多一次',
  ],
  [
    'Gain {0}% of Damage as Extra Cold Damage against Frozen targets',
    '敌人被冻结时，获得等同于伤害 {0}% 的额外冰霜伤害',
    '對冰凍目標獲得等同於{0}%傷害的額外冰冷傷害',
  ],
  [
    '{0}% increased Freeze Buildup inflicted on Parried targets',
    '对被招架目标施加的冻结积蓄提高 {0}%',
    '增加{0}%施加於被招架目標的冰凍累積',
  ],

  // Staves and quarterstaves
  ['Enemies you Hinder are Dazed', '被你缓速的敌人陷入恍惚', '被你阻礙的敵人會目眩'],
  ['Enemies Pinned by you are Pacified', '被你定身的敌人获得平静', '被你釘身的敵人會被平靜'],
  ['Trigger Eternal Screams when you Pin a target', '你定身目标时，触发永恒尖啸', '當你釘身一名目標時觸發永恆尖嘯'],
  ['Trigger Ember Fusillade Skill on casting a Spell', '施放法术时触发余烬连射技能', '施放法術時觸發餘燼齊射技能'],
  ['Trigger Spark Skill on killing a Shocked Enemy', '击败感电的敌人时触发电球技能', '擊殺感電敵人時觸發電球技能'],
  [
    'Minions explode on death, dealing {0}% of their maximum life as Physical Damage to enemies within 2 metres',
    '召唤生物死亡时爆炸，对 2 米内的敌人造成等同于其生命上限 {0}% 的物理伤害',
    '召喚物死亡時爆炸，對 2 公尺內的敵人造成等同於其最大生命 {0}% 的物理傷害',
  ],
  ['Strike skills which create Bells are Ancestrally Boosted', '生成钟的打击技能获得先祖加持', '會創造鐘的打擊技能會被先祖強化'],
  ['Skills which create Bells have {0} to Limit', '{0} 生成钟的技能上限', '會創造鐘的技能擁有{0}上限'],
  ['Bells you create are Immune to Elemental Ailments', '你生成的钟免疫元素异常状态', '你所創造的鐘免疫元素異常狀態'],
  [
    'Hits with this weapon do not count towards the number of Hits Bells take to destroy',
    '使用该武器造成的击中不会计入摧毁钟所需的击中次数',
    '以此武器造成的擊中不會被記入鐘被摧毀所需的擊中次數',
  ],
  [
    'Ignites you inflict deal Damage {0}% faster per Ignite you have inflicted Recently, up to a maximum of 200%',
    '近期每施加过一次点燃，你施加的点燃造成伤害的速度提高 {0}%，最高 200%',
    '你近期每施加一次點燃，你施加的點燃造成傷害的速度便加快 {0}%，最多加快 200%',
  ],

  // Swords
  ["Insufficient Mana doesn't prevent your Sword Skills", '魔力不足不会阻止你使用剑类技能', '魔力不足仍然可以使用劍技能'],
  ['Gain Sand-Ingrained after using a Skill from Ready Stance', '在准备姿态下使用技能后，获得沙袭', '從準備姿態下使用技能後獲得沙埋'],
  ['Parried lasts for an additional {0} second', '被招架额外持续 {0} 秒', '受招架持續額外{0}秒'],
  ['Engage applies Parried on Hit while in Off-hand', '装备在副手时，迅猛突刺击中时会施加被招架', '裝備在副手時，無畏突刺擊中時會施加受招架'],
  [
    'Hits do not remove the Parried Debuff while in your Main Hand',
    '装备在主手时，击中不会移除被招架减益',
    '裝備在主手時，擊中不會移除受招架減益效果',
  ],
  [
    'All Hits count as Consuming the Parried Debuff while in your Main Hand',
    '装备在主手时，所有击中均视作消耗了被招架减益',
    '裝備在主手時，所有擊中皆視為消耗受招架減益效果',
  ],
  [
    'You count as on Low Life if you reached Low Life in the past {0} seconds',
    '若你在过去 {0} 秒内曾达到低血，则仍被视为处于低血',
    '若你在過去{0}秒內達到貧血狀態，你視為處於貧血狀態',
  ],
  ['Hits from your Sand Disks inflict {0} Wind Blade', '你的沙盘击中时会施加 {0} 层疾风刃', '你沙盤的擊中會施加{0}疾風刀刃'],
  [
    'Hits which inflict Wind Blades on Unique targets inflict {0} Wind Blade',
    '击中传奇目标并施加疾风刃时，施加的疾风刃层数 {0}',
    '擊中傳奇目標並施加疾風刀刃時，施加的疾風刀刃數量 {0}',
  ],
  [
    'Gain Sand-Ingrained after inflicting a total of {0} Wind Blades',
    '总共施加 {0} 层疾风刃后获得沙袭',
    '總共施加 {0} 把疾風刀刃後獲得沙埋',
  ],
  ['You are Blood-Soaked', '你处于浸血状态', '你被血浸'],
  [
    'Attacks that consume Blood-Soaked deal {0} to {1} Added Physical Damage per 10 Blood Loss on you',
    '你每有 10 点失血，消耗浸血的攻击附加 {0} 到 {1} 点物理伤害',
    '你每有 10 點失血，消耗血浸的攻擊附加 {0} 至 {1} 點物理傷害',
  ],
  [
    'Take Physical Damage equal to {0}% of your maximum Life when you use an Attack',
    '使用攻击时，受到等同于你生命上限 {0}% 的物理伤害',
    '使用攻擊時，承受等同於你最大生命 {0}% 的物理傷害',
  ],
  ['Physical damage taken this way causes Blood Loss', '以此方式受到的物理伤害会造成失血', '以此方式承受的物理傷害會造成失血'],
  [
    'Take {0} Chaos Damage per second per Entropic Wasting while not on Low Life',
    '未处于低血时，每层熵能耗散每秒受到 {0} 点混沌伤害',
    '當你不為貧血時，每1熵蝕會使你每秒承受{0}混沌傷害',
  ],
  [
    "Gain 1 Entropic Wasting every {0} seconds if you haven't Perfectly Timed a Skill Recently",
    '若你近期未以完美时机使用技能，每 {0} 秒获得 1 层熵能耗散',
    '若你近期並未捕捉技能的完美時機，每{0}秒獲得1熵蝕',
  ],
  [
    'Lose all Entropic Wasting when you Perfectly Time a Skill',
    '你以完美时机使用技能时，失去全部熵能耗散',
    '當你在完美時機下使用技能時，失去所有熵蝕',
  ],
  [
    'Sword Skills Convert {0}% of Physical Damage to Chaos Damage',
    '剑技能将 {0}% 的物理伤害转化为混沌伤害',
    '劍技能會將{0}%的物理傷害轉換為混沌傷害',
  ],

  // Wands
  [
    'The next {0} Fire Spells you cast after gaining a Fire Infusion are Ancestrally Boosted',
    '获得火焰灌注后，你施放的下 {0} 个火焰法术会获得先祖加持',
    '你在獲得火焰灌注後接下來的{0}次火焰法術會被先祖強化',
  ],
  [
    'Ancestral Boost has {0}% increased effect on your skills per summoned Spirit of Ngamahu',
    '每有一个你召唤的努葛玛呼之灵，作用于你技能的先祖加持效果提高 {0}%',
    '每有一個你召喚的拿馬乎之魂，增加 {0}% 作用於你技能的先祖強化效果',
  ],
  ['+{0} to maximum Fire Infusions', '火焰灌注上限 +{0}', '+{0}最大火焰灌注'],
  ['Lose {0} Life per enemy killed', '每击败一名敌人损失 {0} 点生命', '每個被擊殺的敵人，失去{0}生命'],
  ['{0} to Level of Temporal Chains Skills', '时空锁链技能等级提高 {0}', '{0}時空鎖鏈技能等級'],
  [
    'Spells you cast remove {0}% of your maximum Life from a nearby Minion to deal {1}% more Damage',
    '你施放的法术从附近一个召唤生物身上移除等同于你生命上限 {0}% 的生命，使该法术造成的伤害总增 {1}%',
    '你施放的法術從附近一個召喚物身上移除等同於你最大生命 {0}% 的生命，使該法術造成 {1}% 更多傷害',
  ],
  ['Trigger Raise Husk if a Minion is killed this way', '若以此方式击败召唤生物，触发复苏躯壳', '若一名召喚物以此方式被擊殺，則觸發喚醒軀殼'],
  [
    'Regenerate {0} Life per second if you have cast a Spell Recently',
    '若近期施放过法术，每秒回复 {0} 点生命',
    '若你近期施放過一個法術，每秒回復{0}生命',
  ],
  [
    'Trigger Blood Moon Crystals on Hitting a Bleeding and Frozen target',
    '击中同时流血和冻结的目标时，触发血月水晶',
    '會於擊中一名流血和冰凍的目標時觸發血月結晶',
  ],
  [
    '{0}% chance to inflict Bleeding on Critical Hit with Spells',
    '法术暴击击中时有 {0}% 的几率施加流血',
    '以法術暴擊時有{0}%機率施加流血',
  ],
  ['Cold Damage also Contributes to Bleeding Magnitude', '冰霜伤害也作用于流血强度', '冰冷傷害同時會貢獻至流血幅度'],
  ['Aggravate Bleeding on targets you Freeze', '使你冻结的目标身上的流血效果变为恶性', '使你冰凍目標身上的流血加劇'],
];

// Granted skill names can differ from the gem name (e.g. Load Graven Stakes).
for (const [skill, cn, tw] of [
  ['Load Graven Stakes', '装填刻纹尖桩', '裝填銘文樁矢'],
  ['Skeletal Warrior Minion', '魔侍武士召唤生物', '骷髏戰士召喚物'],
  ['Lightless Stalker', '暗光潜行者', '黯光懼靈'],
  ['Spirits of Ngamahu', '努葛玛呼之灵', '拿馬乎之魂'],
] as const) {
  templates.push([
    `Grants Skill: Level {0} ${skill}`,
    `获得技能：等级 {0} ${cn}`,
    `獲得技能：等級 {0} ${tw}`,
  ]);
}

for (const [type, cn, tw] of [...elements, ['Elemental', '元素', '元素']] as const) {
  templates.push([
    `{0}% of Armour also applies to ${type} Damage`,
    `{0}% 的护甲同样作用于${cn}伤害`,
    `{0}% 護甲也套用於${tw}傷害`,
  ]);
}

for (const [type, cn, tw] of damageTypes) {
  templates.push([
    `{0}% more Spell ${type} Damage`,
    `法术${cn}伤害总增 {0}%`,
    `{0}%更多法術${tw}傷害`,
  ]);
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
