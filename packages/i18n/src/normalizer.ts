import type { Locale } from '@webpob/core';
import { toSimplifiedZh, toTraditionalZh } from './traditional.js';

interface StatRewriteRule {
  zhPattern: RegExp;
  toEn: (...args: string[]) => string;
}

interface EnToZhRule {
  enPattern: RegExp;
  toZh: (...args: string[]) => string;
}

function lookupStatTerm(terms: Record<string, string>, term: string): string {
  const key = Object.keys(terms).find(key => key.toLowerCase() === term.toLowerCase());
  return key ? terms[key]! : term;
}

/** One source of truth for item templates in both directions. `#` is a signed number.
 * Keep local defences, global defences, Skills and Skill Gems distinct: these
 * words affect calculation and must survive an item clipboard round trip.
 */
const ITEM_STAT_SUBJECTS: ReadonlyArray<readonly [string, string]> = [
  ['Melee Damage', '近战伤害'], ['Projectile Damage', '投射物伤害'], ['Area Damage', '范围伤害'],
  ['Attack Speed', '攻击速度'], ['Cast Speed', '施法速度'], ['Movement Speed', '移动速度'],
  ['Armour', '护甲'], ['Evasion Rating', '闪避值'], ['Energy Shield', '能量护盾'],
  ['maximum Life', '最大生命'], ['maximum Mana', '最大魔力'], ['maximum Energy Shield', '最大能量护盾'],
  ['Damage', '伤害'], ['Attack Damage', '攻击伤害'], ['Spell Damage', '法术伤害'],
  ['Critical Strike Chance', '暴击率'], ['Accuracy Rating', '命中值'], ['Attack and Cast Speed', '攻击和施法速度'],
  ['Physical Damage', '物理伤害'], ['Fire Damage', '火焰伤害'], ['Cold Damage', '冰霜伤害'],
  ['Lightning Damage', '闪电伤害'], ['Chaos Damage', '混沌伤害'], ['Elemental Damage', '元素伤害'],
  ['Chaos Damage over Time', '混沌持续伤害'], ['Attack Damage while holding a Shield', '持盾时攻击伤害'],
  ['Melee Physical Damage', '近战物理伤害'], ['Spell Critical Strike Chance', '法术暴击率'],
  ['Block chance', '格挡几率'], ['bonuses gained from Equipped Quiver', '装备箭袋提供的加成'],
  ['Elemental Damage with Melee Weapons', '近战武器元素伤害'], ['Ignite Duration on you', '自身点燃持续时间'],
  ['Bleed Duration on you', '自身流血持续时间'], ['Freeze Duration on you', '自身冻结持续时间'],
  ['Effect of Shock on you', '自身感电效果'], ['Effect of Chill on you', '自身冰缓效果'],
  ['Critical Strike Chance against Enemies on Consecrated Ground', '对奉献地面上的敌人的暴击率'],
  ['Despair Curse Effect', '绝望诅咒效果'], ['Cooldown Recovery Rate of Travel Skills', '位移技能冷却回复速度'],
  ['Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels', '镶嵌腐化魔法珠宝的珠宝插槽天赋效果'],
  ['Freeze Buildup', '冻结积蓄值'], ['Attack Speed with Quarterstaves', '节杖攻击速度'],
  ['Attack Speed with Bows', '弓类攻击速度'], ['Attack Speed while holding a Shield', '持盾时攻击速度'],
  ['Block Recovery', '格挡回复'], ['Life Recovered', '生命回复量'],
  ['Effect of Socketed Abyss Jewels', '插槽中的深渊珠宝效果'], ['Ignite Magnitude', '点燃强度'],
  ['Stun Buildup with Maces', '锤类晕眩积蓄值'], ['Critical Damage Bonus with Spears', '战矛暴击伤害加成'],
  ['Magnitude of Non-Damaging Ailments you inflict', '你造成的非伤害性异常状态强度'],
  ['Energy Shield from Equipped Focus', '装备的法器提供的能量护盾'],
  ['Critical Strike Chance with Melee Weapons', '近战武器暴击率'], ['Graftblood gained', '获得的移植物之血'],
  ['Damage with Bows', '弓类伤害'], ['Attack Speed with Claws', '爪类攻击速度'],
  ['Defences from Equipped Shield', '装备的盾牌提供的防御'],
  ['Effect of Buffs granted by your Golems', '魔像提供的增益效果'],
  ['Effect of Non-Curse Auras from your Skills on Enemies', '你的技能的非诅咒光环对敌人的效果'],
  ['Enemy Stun Threshold with this Weapon', '此武器的敌人晕眩阈值'],
  ['effect of Socketed Runes', '镶嵌的符文效果'],
  ['Mana Cost of Skills', '技能魔力消耗'], ['Totem Damage', '图腾伤害'],
  ['Explicit Resistance Modifier magnitudes', '抗性显式词缀幅度'],
  ['Duration of Elemental Ailments on Enemies', '敌人元素异常状态持续时间'],
  ['Quantity of Gold Dropped by Slain Enemies', '击败敌人掉落的金币数量'],
  ['Rarity of Items found', '物品稀有度'], ['effect', '效果'],
  ['Armour, Evasion and Energy Shield', '护甲、闪避和能量护盾'],
  ['Armour and Energy Shield', '护甲和能量护盾'], ['Evasion and Energy Shield', '闪避和能量护盾'],
  ['Armour and Evasion', '护甲和闪避'], ['Global Defences', '全局防御'],
  ['Global Armour, Evasion and Energy Shield', '全局护甲、闪避和能量护盾'],
  ['Duration', '持续时间'], ['Mana Regeneration Rate', '魔力再生率'],
  ['Stun and Block Recovery', '晕眩及格挡回复'], ['Charges per use', '每次使用消耗充能'],
  ['Amount Recovered', '回复量'], ['Charges', '充能数量'], ['Charge Recovery', '充能回复'],
  ['Charges gained', '充能获取'], ['Light Radius', '照亮范围'],
  ['Effect of Suffixes', '后缀效果'], ['Effect of Prefixes', '前缀效果'],
  ['Global Critical Strike Chance', '全局暴击率'], ['Critical Hit Chance', '暴击率'],
  ['Critical Hit Chance for Spells', '法术暴击率'], ['Critical Hit Chance for Attacks', '攻击暴击率'],
  ['Area of Effect', '效果范围'], ['Cooldown Recovery Rate', '冷却回复速度'],
  ['Life Regeneration rate', '生命再生率'], ['Reservation Efficiency of Skills', '技能保留效能'],
  ['Action Speed', '行动速度'], ['Chance to Block', '格挡几率'],
  ['Energy Shield Recharge Rate', '能量护盾充能速度'], ['Recovery rate', '回复速率'],
  ['Global Accuracy Rating', '全局命中值'], ['Intelligence', '智慧'], ['Strength', '力量'],
  ['Dexterity', '敏捷'], ['Attributes', '属性'], ['Global Physical Damage', '全局物理伤害'],
  ['Explicit Defence Modifier magnitudes', '防御显式词缀幅度'],
  ['Explicit Modifier magnitudes', '显式词缀幅度'], ['Suffix Modifier magnitudes', '后缀词缀幅度'],
  ['Flask Life Recovery rate', '药剂生命回复速率'], ['Flask Mana Recovery rate', '药剂魔力回复速率'],
  ['Flask Charges gained', '药剂充能获取'], ['Mine Throwing Speed', '地雷投掷速度'],
  ['Stun Duration on Enemies', '敌人晕眩持续时间'], ['Mana Cost of Attacks', '攻击魔力消耗'],
  ['effect of Socketed Augment Items', '镶嵌的增幅物品效果'],
  ['effect of Socketed Items', '镶嵌物品效果'], ['Experience Gain of Gems', '宝石经验获取'],
  ['Elemental Damage with Attacks', '攻击的元素伤害'], ['Skill Effect Duration', '技能效果持续时间'],
  ['Mana Cost Efficiency', '魔力消耗效能'], ['Enemy Stun Threshold', '敌人晕眩阈值'],
  ['Charm Effect Duration', '护符效果持续时间'], ['Flask Effect Duration', '药剂效果持续时间'],
  ['Magnitude of Ailments you inflict', '你造成的异常状态强度'], ['Life Recovery from Flasks', '药剂生命回复量'],
  ['Mana Recovery from Flasks', '药剂魔力回复量'], ['Flask Charges used', '药剂充能消耗'],
  ['Effect of Non-Damaging Ailments', '非伤害性异常状态效果'], ['Skill Speed', '技能速度'],
  ['Presence Area of Effect', '在场效果范围'], ['Duration of Ailments on Enemies', '敌人异常状态持续时间'],
  ['Totem Placement speed', '图腾放置速度'], ['Burning Damage', '燃烧伤害'],
  ['Damage over Time', '持续伤害'], ['Melee Weapon Attack Speed', '近战武器攻击速度'],
  ['Stun Buildup', '晕眩积蓄值'], ['Character Size', '角色体型'], ['Effect of Scorch', '烧灼效果'],
  ['Explicit Physical Modifier magnitudes', '物理显式词缀幅度'], ['Mana Burn rate', '魔力燃烧速率'],
  ['Damage with Bow Skills', '弓技能伤害'], ['Damage with Quarterstaves', '节杖伤害'],
  ['Damage with Spears', '战矛伤害'], ['Damage with Maces', '锤类伤害'],
];

const ITEM_TEMPLATES: Array<readonly [string, string]> = [
  ["Your Hits can't be Evaded", '你的击中无法被闪避'],
  ['Possessed by Spirit Of The Stag for # seconds on use', '使用时被雄鹿之灵附身 # 秒'],
  ['Possessed by Spirit Of The Cat for # seconds on use', '使用时被灵猫之灵附身 # 秒'],
  ['Primordial', '先祖'], ['Gain Adrenaline for # seconds on Kill', '击败时获得肾上腺素，持续 # 秒'],
  ['Enemies Ignited by you during Effect have Malediction', '效果期间被你点燃的敌人受到恶语术影响'],
  ['#% chance to gain Phasing for # seconds on Kill', '击败时有 #% 几率获得迷踪，持续 # 秒'],
  ['Sap Enemies when you Block their Damage', '格挡敌人伤害时使其精疲力尽'],
  ['#% chance to Intimidate Enemies for # seconds on Hit', '击中时有 #% 几率威吓敌人 # 秒'],
  ['Melee Weapon Damage Penetrates #% Elemental Resistances', '近战武器伤害穿透 #% 元素抗性'],
  ['Maximum number of Summoned Golems is Doubled', '召唤魔像数量上限翻倍'],
  ['Cannot have Minions other than Summoned Golems', '不能拥有召唤魔像以外的召唤生物'],
  ['Attacks have #% chance to cause Bleeding', '攻击有 #% 几率造成流血'],
  ['Grants Level # Herald of the Hive Skill', '授予 # 级蜂群之捷技能'],
  ['Pride has #% increased Aura Effect', '骄傲的光环效果提高 #%'],
  ['Recover #% of Energy Shield when you Kill an Enemy during Effect', '效果期间击败敌人时回复 #% 能量护盾'],
  ['Lose all Power Charges on reaching Maximum Power Charges', '达到暴击球数量上限时失去所有暴击球'],
  ['Recover #% of Life when you Block', '格挡时回复 #% 生命'],
  ['Socketed Skills deal #% more Attack Damage', '插槽中的技能造成的攻击伤害总增 #%'],
  ['Has # Abyssal Sockets', '拥有 # 个深渊插槽位'],
  ['Can roll Marksman modifiers', '可出现神射手词缀'],
  ['#% to Chaos Resistance per Socket filled', '每个已填充插槽提供 #% 混沌抗性'],
  ['+# to Spirit per Socket filled', '每个已填充插槽提供 +# 精魂'],
  ['Only Runes can be Socketed in this item', '此物品只能镶嵌符文'],
  ['#% increased Critical Strike Chance per #% Quality', '暴击率提高 #%，每 #% 品质生效一次'],
  ['#% increased Attack Speed per #% Quality', '攻击速度提高 #%，每 #% 品质生效一次'],
  ['Grants #% increased Area of Effect per #% Quality', '效果范围提高 #%，每 #% 品质生效一次'],
  ['#% of Physical Damage Leeched as Life', '物理伤害的 #% 偷取为生命值'],
  ['#% of Physical Damage Leeched as Mana', '物理伤害的 #% 偷取为魔力值'],
  ['+# to Level of Socketed AoE Gems', '插槽中的范围效果宝石等级 +#'],
  ['+# to Level of Socketed Support Gems', '插槽中的辅助宝石等级 +#'],
  ['+# to Level of Socketed Skill Gems', '插槽中的技能宝石等级 +#'],
  ['+#% to all maximum Elemental Resistances', '所有元素抗性上限 +#%'],
  ['+#% to Critical Hit Chance', '暴击率 +#%'],
  ['#% to Critical Strike Multiplier with Elemental Skills', '元素技能的暴击伤害加成 #%'],
  ['Idols socketed in this item gain the benefits of their Bonded modifiers', '此物品中镶嵌的神像获得羁绊词缀的加成'],
  ['Raven-Touched', '渡鸦触碰'], ['Passage', '通路'], ['Abyss', '深渊'],
  ['Damage Penetrates #% Elemental Resistances', '伤害穿透 #% 元素抗性'],
  ['#% increased Elemental Damage with Hits and Ailments for each type of Elemental Ailment on Enemy', '敌人身上每种元素异常状态使击中及异常状态的元素伤害提高 #%'],
  ['Herald of Agony has #% increased Mana Reservation Efficiency', '苦痛之捷的魔力保留效能提高 #%'],
  ['Regenerate # Energy Shield per second while a Rare or Unique Enemy is Nearby', '周围有稀有或传奇敌人时每秒再生 # 能量护盾'],
  ['#% increased Movement Speed per Frenzy Charge', '每个狂怒球使移动速度提高 #%'],
  ['#% increased Damage with Hits against Chilled Enemies', '对冰缓敌人的击中伤害提高 #%'],
  ['#% to Critical Strike Multiplier while affected by Precision', '受到精准影响时暴击伤害加成 #%'],
  ['Curse Enemies with Temporal Chains on Hit', '击中时对敌人施加时空锁链诅咒'],
  ['Passive Skills in Radius can be Allocated without being connected to your tree', '范围内的天赋技能无需连接天赋树即可配置'],
  ['Gain #% of Fire Damage as Extra Chaos Damage', '获得火焰伤害的 #% 作为额外混沌伤害'],
  ['Gain #% of Elemental Damage as Extra Cold Damage', '获得元素伤害的 #% 作为额外冰霜伤害'],
  ['#% increased Armour during Flask effect', '药剂效果期间护甲提高 #%'],
  ['#% to Damage over Time Multiplier while affected by Malevolence', '受到怨毒影响时持续伤害加成 #%'],
  ['Recover #% of Energy Shield when you Block', '格挡时回复 #% 能量护盾'],
  ['Requires Class Witch', '限定女巫职业'], ['Nearby Enemies are Scorched', '周围敌人被烧灼'],
  ['Effects of Consecrated Ground you create Linger for # seconds', '你产生的奉献地面效果残留 # 秒'],
  ['Effects of Profane Ground you create Linger for # seconds', '你产生的亵渎地面效果残留 # 秒'],
  ['Removes all Burning when used', '使用时移除所有燃烧'],
  ['#% more Recovery if used while on Low Life', '低血时使用回复量总增 #%'],
  ['Projectiles Pierce an additional Target', '投射物额外穿透一个目标'],
  ['Melee Hits have #% chance to Fortify', '近战击中有 #% 几率获得护体'],
  ['Recovers # Life over # Seconds', '回复 # 点生命，历时 # 秒'],
  ['Regenerate #% of maximum Life per second', '每秒再生最大生命的 #%'],
  ['Bleeding cannot be inflicted on you', '你不会被施加流血'],
  ['Effect does not Queue', '效果不会排队'],
  ['+ # to maximum Mana', '最大魔力 + #'],
  ['# to maximum Mana', '最大魔力 #'], ['# to Maximum Rage', '怒火上限 #'],
  ['+# to All Attributes', '全属性 +#'],
  ['+# to Armour and Evasion Rating', '护甲和闪避值 +#'],
  ['#% chance to Poison Enemies on Hit', '击中敌人时有 #% 几率使其中毒'],
  ['#% chance to Poison on Hit', '击中时有 #% 几率中毒'],
  ['#% chance to Shock', '有 #% 几率感电'], ['#% chance to Ignite', '有 #% 几率点燃'],
  ['#% chance to Freeze, Shock and Ignite', '有 #% 几率冻结、感电和点燃'],
  ['#% chance to Avoid being Chilled', '有 #% 几率避免冰缓'],
  ['#% chance to deal Double Damage', '有 #% 几率造成双倍伤害'],
  ['#% chance to gain Onslaught on Killing Hits with this Weapon', '此武器击败敌人时有 #% 几率获得猛攻'],
  ['#% chance to cause Bleeding on Hit', '击中时有 #% 几率造成流血'],
  ['#% chance to Blind Enemies on Hit with Attacks', '攻击击中敌人时有 #% 几率使其致盲'],
  ['#% chance to Unnerve Enemies for # seconds on Hit', '击中时有 #% 几率使敌人胆怯 # 秒'],
  ['#% chance to gain Onslaught for # seconds on Kill', '击败时有 #% 几率获得猛攻，持续 # 秒'],
  ['Grants Immunity to Bleeding for # seconds if used while Bleeding', '流血时使用可免疫流血 # 秒'],
  ['Grants Immunity to Corrupted Blood for # seconds if used while affected by Corrupted Blood', '受到腐化之血影响时使用可免疫腐化之血 # 秒'],
  ['Grants Immunity to Ignite for # seconds if used while Ignited', '点燃时使用可免疫点燃 # 秒'],
  ['Immunity to Bleeding and Corrupted Blood during Effect', '效果期间免疫流血和腐化之血'],
  ['Modifiers to Chance to Avoid being Shocked apply to all Elemental Ailments', '避免感电几率的词缀作用于所有元素异常状态'],
  ['Items and Gems have #% reduced Attribute Requirements', '物品及宝石的属性需求降低 #%'],
  ['Minions deal # to # additional Physical Damage', '召唤生物额外造成 # 至 # 点物理伤害'],
  ['Minions deal #% increased Damage if you\'ve used a Minion Skill Recently', '近期使用过召唤生物技能时召唤生物伤害提高 #%'],
  ['Companions deal #% increased Damage', '伙伴造成的伤害提高 #%'],
  ['Allies in your Presence deal #% increased Damage', '在场友军造成的伤害提高 #%'],
  ['You take #% reduced Extra Damage from Critical Strikes', '你承受的暴击额外伤害降低 #%'],
  ['# to # Physical Thorns damage', '# 至 # 点物理荆棘伤害'],
  ['Reflects # Physical Damage to Melee Attackers', '对近战攻击者反射 # 点物理伤害'],
  ['Gain # Rage on Melee Hit', '近战击中时获得 # 点怒火'],
  ['Elemental Resistances are capped by your highest Maximum Elemental Resistance instead', '元素抗性改用最高的元素抗性上限'],
  ['Consecrated Ground created by this Flask has Tripled Radius', '此药剂产生的奉献地面范围为三倍'],
  ['Consecrated Ground created during Effect applies #% increased Damage taken to Enemies', '效果期间产生的奉献地面使敌人承受的伤害提高 #%'],
  ['When Hit during effect, #% of Life loss from Damage taken occurs over # seconds instead', '效果期间被击中时，伤害造成的 #% 生命损失改为在 # 秒内扣除'],
  ['When you kill a Rare monster, you gain its Modifiers for # seconds', '击败稀有怪物时获得其词缀，持续 # 秒'],
  ['Destroys all Augment Sockets on the item to create a Jewel Socket', '摧毁物品上的所有增幅插槽以产生一个珠宝插槽'],
  ['Flasks applied to you have #% increased Effect', '作用于你的药剂效果提高 #%'],
  ['Item sells for much more to vendors', '物品卖给商人时价值大幅提升'],
  ['Recover Energy Shield equal to #% of Armour when you Block', '格挡时回复等于护甲 #% 的能量护盾'],
  ['Critical Strikes have Culling Strike', '暴击具有终结'],
  ['Leeches #% of Physical Damage as Life', '物理伤害的 #% 偷取为生命'],
  ['Leeches #% of Physical Damage as Mana', '物理伤害的 #% 偷取为魔力'],
  ['# Physical Damage taken from Attack Hits', '攻击击中承受的物理伤害 #'],
  ['Causes #% increased Stun Buildup', '造成的晕眩积蓄值提高 #%'],
  ['Auras from your Skills have #% increased Effect on you', '你的技能光环对你的效果提高 #%'],
  ['Non-Vaal Strike Skills target # additional nearby Enemy', '非瓦尔打击技能额外以 # 个周围敌人为目标'],
  ['Recharges # Charges when you Consume an Ignited corpse', '消耗被点燃的灵柩时回复 # 次充能'],
  ['Enemies Ignited by you during Effect take #% increased Damage', '效果期间你点燃的敌人承受的伤害提高 #%'],
  ['Spells Triggered this way have #% more Cost', '以此方式触发的法术消耗总增 #%'],
  ['Chaos Damage taken does not bypass Energy Shield during effect', '效果期间承受的混沌伤害不会穿透能量护盾'],
  ['Removes all but one Life on use', '使用时移除生命，仅保留一点'],
  ['Removed life is Regenerated as Energy Shield over # seconds', '被移除的生命在 # 秒内再生为能量护盾'],
  ['Socketed Skill Gems get a #% Cost & Reservation Multiplier', '插槽中的技能宝石获得 #% 消耗及保留倍率'],
  ['Creates a Smoke Cloud on Use', '使用时产生烟雾'],
  ['Damaging Ailments deal damage #% faster', '伤害性异常状态的伤害加快 #%'],
  ['Flasks gain # charges per Second', '药剂每秒获得 # 次充能'],
  ['#% to Quality of all Skills', '所有技能品质 #%'],
  ['#% to Quality of Socketed Support Gems', '插槽中的辅助宝石品质 #%'],
  ['#% to Maximum Quality', '品质上限 #%'],
  ['Effect is not removed when Unreserved Mana is Filled', '未保留魔力回满时不会移除效果'],
  ['Skills fire # additional Projectiles during Effect', '效果期间技能额外发射 # 个投射物'],
  ['Extra gore', '额外血腥效果'], ['Battlemage', '战斗法师'],
  ['Ignites you inflict deal Damage #% faster', '你施加的点燃伤害加快 #%'],
  ['Sockets cannot be modified', '插槽无法修改'],
  ['Grants #% of Life Recovery to Minions', '向召唤生物提供 #% 生命回复'],
  ['Gain additional Ailment Threshold equal to #% of maximum Energy Shield', '获得等于最大能量护盾 #% 的额外异常状态阈值'],
  ['Gain additional Stun Threshold equal to #% of maximum Energy Shield', '获得等于最大能量护盾 #% 的额外晕眩阈值'],
  ['Your Critical Hit Chance cannot be Rerolled', '你的暴击率无法重掷'],
  ['Adds # Passive Skills', '增加 # 个天赋技能'],
  ['# Added Passive Skills are Jewel Sockets', '# 个新增天赋技能为珠宝插槽'],
  ['# Added Passive Skill is a Jewel Socket', '# 个新增天赋技能为一个珠宝插槽'],
  ['Added Small Passive Skills have #% increased Effect', '新增小型天赋技能的效果提高 #%'],
  ['Added Small Passive Skills grant Nothing', '新增小型天赋技能不提供属性'],
  ['Used when Charges reach full', '充能达到上限时使用'],
  ['Gains no Charges during Effect', '效果期间无法获得充能'],
  ['Has # Charm Slots', '拥有 # 个护符插槽'], ['Has # Charm Slot', '拥有 # 个护符插槽位'],
  ['Has # Abyssal Socket', '拥有 # 个深渊插槽'], ['Has # Socket', '拥有 # 个插槽'],
  ['Has # Sockets', '拥有 # 个插槽位'], ['Gain # Charges when you are Hit by an Enemy', '被敌人击中时获得 # 次充能'],
  ['Gains # Charges per Second', '每秒获得 # 次充能'],
  ['# Life Regeneration per second', '每秒生命再生 #'],
  ['Non-Channelling Skills have # to Total Mana Cost', '非持续吟唱技能的总魔力消耗 #'],
  ['Channelling Skills have # to Total Mana Cost', '持续吟唱技能的总魔力消耗 #'],
  ['# Suffix Modifier allowed', '允许 # 个后缀词缀'], ['# Suffix Modifiers allowed', '允许 # 个后缀词缀数量'],
  ['# Prefix Modifier allowed', '允许 # 个前缀词缀'], ['# Prefix Modifiers allowed', '允许 # 个前缀词缀数量'],
  ['Implicit Modifiers Cannot Be Changed', '基底词缀无法改变'],
  ['Corrupted Blood cannot be inflicted on you', '你不会被施加腐化之血'],
  ['#% of Armour also applies to Elemental Damage', '#% 的护甲同样作用于元素伤害'],
  ['#% of Flask Recovery applied Instantly', '药剂回复的 #% 立即生效'],
  ['#% of Recovery applied Instantly', '回复的 #% 立即生效'],
  ['#% chance to gain a Flask Charge when you deal a Critical Strike', '暴击时有 #% 几率获得一次药剂充能'],
  ['#% Chance to gain a Charge when you kill an enemy', '击败敌人时有 #% 几率获得一次充能'],
  ['#% chance to gain a Charge on Kill', '击败时有 #% 几率获得一次充能'],
  ['Consumes # of # Charges on use', '使用时消耗 # 次充能，充能上限 #'],
  ['Currently has # Charges', '当前拥有 # 次充能'], ['# to Maximum Charges', '充能上限 #'],
  ['#% additional Physical Damage Reduction', '额外物理伤害减免 #%'],
  ['#% additional Elemental Resistances during Effect', '效果期间额外元素抗性 #%'],
  ['Quality does not increase Physical Damage', '品质不会增加物理伤害'],
  ['#% faster start of Energy Shield Recharge', '能量护盾充能提前 #% 开始'],
  ['#% Chance to Block Spell Damage', '#% 法术伤害格挡几率'],
  ['#% Chance to Block Attack Damage', '#% 攻击伤害格挡几率'],
  ['#% Chance to Block', '#% 格挡几率'],
  ['#% Chance to Block Attack Damage while wielding a Staff', '持节杖时有 #% 攻击伤害格挡几率'],
  ['#% Chance to Block Spell Damage while holding a Shield', '持盾时有 #% 法术伤害格挡几率'],
  ['Instant Recovery', '立即回复'], ['Reused at the end of this Flask\'s effect', '此药剂效果结束时再次使用'],
  ['Creates Consecrated Ground on Use', '使用时产生奉献地面'],
  ['Magic Utility Flask Effects cannot be removed', '魔法功能药剂效果无法移除'],
  ['Magic Utility Flasks cannot be Used', '无法使用魔法功能药剂'],
  ['Leftmost # Magic Utility Flasks constantly apply their Flask Effects to you', '最左侧 # 瓶魔法功能药剂持续对你生效'],
  ['This Flask cannot be Used but applies its Effect constantly', '此药剂无法使用但其效果持续作用'],
  ['This Flask cannot be used, but its Effect is always active', '此药剂无法使用，但其效果始终生效'],
  ['Energy Shield Recharge starts on use', '使用时开始能量护盾充能'],
  ['#% to all maximum Resistances', '所有抗性上限 #%'],
  ['#% to Critical Damage Bonus', '暴击伤害加成 #%'],
  ['#% increased Critical Damage Bonus', '暴击伤害加成提高 #%'],
  ['#% increased Critical Spell Damage Bonus', '法术暴击伤害加成提高 #%'],
  ['#% increased Critical Damage Bonus for Attack Damage', '攻击伤害的暴击伤害加成提高 #%'],
  ['#% to Critical Strike Multiplier for Spell Damage', '法术伤害的暴击伤害加成 #%'],
  ['#% to Melee Critical Strike Multiplier', '近战暴击伤害加成 #%'],
  ['#% of Damage is taken from Mana before Life', '承受伤害的 #% 优先从魔力扣除'],
  ['Grants Onslaught during effect', '效果期间提供猛攻'], ['Lasts # Seconds', '持续 # 秒'],
  ['Maximum Quality is #%', '品质上限为 #%'], ['Also grants # Guard', '同时获得 # 防卫'],
  ['Can have up to # Crafted Modifiers', '最多可以拥有 # 个工艺词缀'],
  ['Taunts nearby Enemies on use', '使用时嘲讽周围敌人'], ['Reflects opposite Ring', '映照对侧戒指'],
  ['Reflects your other Ring', '映照你的另一枚戒指'], ['Hits can\'t be Evaded', '击中无法被闪避'],
  ['Bow Attacks fire an additional Arrow', '弓类攻击额外发射一支箭矢'],
  ['Passives in Radius can be Allocated without being connected to your tree', '范围内的天赋无需连接天赋树即可配置'],
  ['Allocated Small Passive Skills in Radius grant nothing', '范围内配置的小型天赋不提供属性'],
  ['Adds # Jewel Socket Passive Skills', '增加 # 个珠宝插槽天赋技能'],
  ['Adds # Small Passive Skills which grant nothing', '增加 # 个不提供属性的小型天赋技能'],
  ['Grants all bonuses of Unallocated Small Passive Skills in Radius', '获得范围内未配置小型天赋的全部加成'],
  ['Your Critical Damage Bonus is #%', '你的暴击伤害加成为 #%'],
];

for (const [en, zh] of ITEM_STAT_SUBJECTS) {
  for (const [direction, directionZh] of [['increased', '提高'], ['reduced', '降低'], ['more', '总增'], ['less', '总降']]) {
    ITEM_TEMPLATES.push([`#% ${direction} ${en}`, `${zh}${directionZh} #%`]);
  }
}
for (const [en, zh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电'], ['Chaos', '混沌'], ['Physical', '物理']]) {
  ITEM_TEMPLATES.push([`Gain #% of Damage as Extra ${en} Damage`, `获得相当于伤害 #% 的额外${zh}伤害`]);
  ITEM_TEMPLATES.push([`#% of Physical Damage from Hits taken as ${en} Damage`, `承受的物理击中伤害的 #% 转为${zh}伤害`]);
  ITEM_TEMPLATES.push([`#% to Critical Strike Multiplier with ${en} Skills`, `${zh}技能的暴击伤害加成 #%`]);
  ITEM_TEMPLATES.push([`Adds # to # ${en} Damage to Spells and Attacks`, `法术和攻击附加 # 至 # 点${zh}伤害`]);
  for (const [otherEn, otherZh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电'], ['Chaos', '混沌'], ['Physical', '物理'], ['Elemental', '元素']]) {
    if (otherEn === en) continue;
    ITEM_TEMPLATES.push([`#% of ${otherEn} Damage Converted to ${en} Damage`, `#% ${otherZh}伤害转化为${zh}伤害`]);
    ITEM_TEMPLATES.push([`Gain #% of ${otherEn} Damage as Extra ${en} Damage`, `获得相当于${otherZh}伤害 #% 的额外${zh}伤害`]);
  }
}
for (const [en, zh] of [['Life', '生命'], ['Mana', '魔力'], ['Energy Shield', '能量护盾']]) {
  ITEM_TEMPLATES.push([`Regenerate # ${en} per second`, `每秒再生 # 点${zh}`]);
  ITEM_TEMPLATES.push([`Recover # ${en} when Used`, `使用时回复 # 点${zh}`]);
  ITEM_TEMPLATES.push([`Gain # ${en} per Enemy Killed`, `每击败一个敌人获得 # 点${zh}`]);
  ITEM_TEMPLATES.push([`Recover #% of ${en} on Kill`, `击败时回复 #% ${zh}`]);
  ITEM_TEMPLATES.push([`Recover #% of maximum ${en} on Kill`, `击败时回复最大${zh}的 #%`]);
  ITEM_TEMPLATES.push([`#% of Physical Attack Damage Leeched as ${en}`, `物理攻击伤害的 #% 偷取为${zh}`]);
  ITEM_TEMPLATES.push([`#% of Attack Damage Leeched as ${en}`, `攻击伤害的 #% 偷取为${zh}`]);
  ITEM_TEMPLATES.push([`Leech #% of Physical Attack Damage as ${en}`, `将物理攻击伤害的 #% 偷取为${zh}`]);
}
for (const [en, zh] of [['Karui', '卡鲁'], ['Eternal Empire', '永恒帝国'], ['Maraketh', '马拉克斯'], ['Templars', '圣堂武僧'], ['Vaal', '瓦尔']]) {
  ITEM_TEMPLATES.push([`Passives in radius are Conquered by the ${en}`, `范围内的天赋被${zh}征服`]);
}
for (const [en, zh] of [['Kaom', '冈姆'], ['Rakiata', '拉基亚塔'], ['Akoya', '阿卡娅']]) {
  ITEM_TEMPLATES.push([`Commanded leadership over # warriors under ${en}`, `统率${zh}麾下 # 名战士`]);
}
ITEM_TEMPLATES.push(['Commissioned # coins to commemorate Caspiro', '铸造 # 枚金币以纪念卡斯皮罗'],
  ['Carved to glorify # new faithful converted by High Templar Dominus', '雕刻以赞颂神主转化的 # 名新信徒'],
  ['Denoted service of # dekhara in the akhara of Balbala', '巴尔巴拉的阿卡拉中记载 # 德卡拉的奉献'],
  ['All Mage\'s Legacies have #% increased effect per duplicate Mage\'s Legacy you have', '每个重复的法师传承使所有法师传承效果提高 #%'],
  ['This Jewel\'s Socket has #% increased effect per Allocated Passive Skill between it and your Class\' starting location', '此珠宝插槽与职业起点之间每个已配置天赋使其效果提高 #%']);
for (const [en, zh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电']]) {
  ITEM_TEMPLATES.push([`Inflict ${en} Exposure on Hit, applying #% to ${en} Resistance`, `击中时施加${zh}曝露，施加 #% ${zh}抗性`]);
}
for (const [en, zh] of [['Frozen', '冻结'], ['Shocked', '感电'], ['Ignited', '点燃'], ['Stunned', '晕眩'], ['Poisoned', '中毒']]) {
  ITEM_TEMPLATES.push([`Used when you become ${en}`, `陷入${zh}时使用`]);
  ITEM_TEMPLATES.push([`#% chance to Avoid being ${en}`, `有 #% 几率避免${zh}`]);
}
ITEM_TEMPLATES.push(['Used when you start Bleeding', '开始流血时使用'], ['Used when you are affected by a Slow', '受到减速时使用'],
  ['Used when you kill a Rare or Unique enemy', '击败稀有或传奇敌人时使用'],
  ['Used when you Hit a Rare or Unique Enemy, if not already in effect', '击中稀有或传奇敌人且效果未生效时使用'],
  ['Used when an adjacent Flask is used', '相邻药剂使用时使用'],
  ['Gain #% of Damage as Extra Damage of all Elements', '获得伤害的 #% 作为所有元素类型的额外伤害'],
  ['#% chance to Avoid Elemental Ailments', '有 #% 几率避免元素异常状态'],
  ['#% chance to Avoid Bleeding', '有 #% 几率避免流血'],
  ['Grants # Life per Enemy Hit', '每击中一个敌人获得 # 点生命']);
for (const [en, zh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电']]) {
  for (const [otherEn, otherZh] of [['Cold', '冰霜'], ['Lightning', '闪电'], ['Chaos', '混沌']]) {
    if (en === otherEn) continue;
    ITEM_TEMPLATES.push([`#% to ${en} and ${otherEn} Resistances`, `${zh}和${otherZh}抗性 #%`]);
  }
}
for (const [en, zh, otherEn, otherZh] of [['Strength', '力量', 'Dexterity', '敏捷'], ['Strength', '力量', 'Intelligence', '智慧'], ['Dexterity', '敏捷', 'Intelligence', '智慧']]) {
  ITEM_TEMPLATES.push([`# to ${en} and ${otherEn}`, `${zh}和${otherZh} #`]);
}
for (const [en, zh] of [['Totem', '图腾'], ['Trap', '陷阱'], ['Mine', '地雷'], ['Spell', '法术'], ['Attack', '攻击'], ['Melee', '近战'], ['Projectile', '投射物'], ['Bow', '弓'], ['Minion', '召唤生物'], ['Aura', '光环'], ['Curse', '诅咒'], ['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电'], ['Physical', '物理'], ['Chaos', '混沌'], ['Elemental', '元素'], ['Fire Spell', '火焰法术'], ['Cold Spell', '冰霜法术'], ['Lightning Spell', '闪电法术'], ['Physical Spell', '物理法术'], ['Chaos Spell', '混沌法术']]) {
  ITEM_TEMPLATES.push([`+# to Level of all ${en} Skills`, `所有${zh}技能等级 +#`]);
  ITEM_TEMPLATES.push([`+# to Level of all ${en} Skill Gems`, `所有${zh}技能宝石等级 +#`]);
  ITEM_TEMPLATES.push([`+# to Level of Socketed ${en} Gems`, `插槽中的${zh}宝石等级 +#`]);
}

function itemTemplatePattern(template: string, chinese = false): RegExp {
  const escaped = template.split('#').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([+-]?\\d+(?:\\.\\d+)?)');
  return new RegExp(`^${chinese ? escaped.replace(/提高/g, '(?:提高|增加)').replace(/降低/g, '(?:降低|减少)').replace(/和/g, '(?:和|与)') : escaped}$`, 'i');
}
function fillItemTemplate(template: string, values: string[]): string {
  let index = 0;
  return template.replace(/#/g, () => values[index++]!);
}
const REVERSIBLE_ITEM_RULES = ITEM_TEMPLATES.map(([en, zh]) => ({
  enPattern: itemTemplatePattern(en), zhPattern: itemTemplatePattern(zh, true), en, zh,
}));

/** Client descriptions use indexed arguments because Chinese can reorder rolls. */
function compileClientTemplate(template: string): { pattern: RegExp; indices: number[] } {
  const indices: number[] = [];
  const pieces = template.split(/(\{\d+\})/g).map(piece => {
    const argument = piece.match(/^\{(\d+)\}$/);
    if (argument) {
      indices.push(Number(argument[1]));
      return '\\s*([+-]?\\d+(?:\\.\\d+)?)\\s*';
    }
    return piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*').replace(/%/g, '%\\s*');
  });
  return { pattern: new RegExp(`^${pieces.join('')}$`, 'i'), indices };
}

function formatClientTemplate(template: string, compiled: { indices: number[] }, match: RegExpMatchArray): string {
  const values = new Map(compiled.indices.map((index, position) => [index, match[position + 1]!]));
  return template.replace(/\{(\d+)\}/g, (_, index: string) => values.get(Number(index)) ?? '').trim();
}

/** Apply native TW order to fallback descriptions not present in the official overlay. */
function formatTraditionalStat(chinese: string): string {
  // Keep the scope outside a nested stat; moving it after the roll would turn
  // radius-jewel grants into player modifiers when the clipboard is re-parsed.
  const wrapper = chinese.match(/^(.+：)(.+)$/);
  if (wrapper) return toTraditionalZh(wrapper[1]!) + formatTraditionalStat(wrapper[2]!);
  return toTraditionalZh(chinese)
    .replace(/^(.+?)(?:增加|提高|延長|加快)\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '增加 $2% $1')
    .replace(/^(.+?)(?:減少|降低|縮短)\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '減少 $2% $1')
    .replace(/^(.+?)更多\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '$2% 更多$1')
    .replace(/^(.+?)更少\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '$2% 更少$1');
}

function canonicalClientEnglish(english: string): string {
  return english
    .replace(/\bSpell Critical (?:Hit|Strike) Chance\b/gi, 'Critical Strike Chance for Spells')
    .replace(/\bCritical Hit Chance\b/gi, () => /^(?:Minions|Companions|Allies in your Presence) /i.test(english) ? 'Critical Hit Chance' : 'Critical Strike Chance')
    .replace(/\bLoads an additional bolt\b/i, 'Loads an additional Bolt')
    .replace(/^Block chance is Lucky$/i, 'Chance to Block is Lucky')
    .replace(/^([\d.]+)% (more|less) damage$/i, '$1% $2 Damage')
    .replace(/Damage taken Recouped/g, 'Damage Taken Recouped')
    .replace(/increased effect of Archon Buffs/gi, 'increased Effect of Archon Buffs')
    .replace(/^(\d+)% increased Magnitude of Aura Skills$/i, 'Aura Skills have $1% increased Magnitude')
    .replace(/to all Maximum Elemental Resistances/g, 'to all maximum Elemental Resistances')
    .replace(/Critical Damage Bonus for Attacks/g, 'Critical Damage Bonus for Attack Damage')
    .replace(/^([\d.]+) Life Regeneration per second$/i, 'Regenerate $1 Life per second')
    .replace(/^Reflects opposite Ring$/i, 'Reflects your other Ring')
    .replace(/^Upgrades Radius to /i, 'Upgrades radius to ')
    .replace(/^Grants Onslaught during effect$/i, 'Gain Onslaught during Effect')
    .replace(/^(\d+)% increased Reservation Efficiency of Companion Skills$/i, 'Companion Skills have $1% increased Reservation Efficiency')
    .replace(/^Gain additional Ailment Threshold equal to (\d+)% of maximum Energy Shield$/i, 'Gain Ailment Threshold equal to $1% of Maximum Energy Shield')
    .replace(/^([\d.]+)% Chance to gain a Charge when you kill an enemy$/i, '$1% chance to gain a Charge on Kill')
    .replace(/^This Flask cannot be Used but applies its Effect constantly$/i, 'This Flask cannot be used, but its Effect is always active')
    .replace(/^Leech ([\d.]+)% of Physical Attack Damage as (Life|Mana)$/i, '$1% of Physical Attack Damage Leeched as $2')
    .replace(/ added Attack (Physical|Fire|Cold|Lightning|Chaos) Damage/gi, ' additional Attack $1 Damage');
}

// OFFICIAL_ITEM_TEMPLATES_START
/** Official client stat descriptions, with TW overrides from the published GGG overlays.
 * Indexed arguments preserve roll order; legacy wording below remains import-compatible. */
const OFFICIAL_ITEM_TEMPLATES: ReadonlyArray<readonly [string, string, string?]> = [
  ["{0} Added Passive Skill is a Jewel Socket", "其中 {0} 个增加的天赋为珠宝槽"],
  ["{0} Added Passive Skill is Advance Guard", "其中 {0} 个增加的天赋为先遣卫士"],
  ["{0} Added Passive Skill is Arcane Heroism", "其中 {0} 个增加的天赋为奥术英姿"],
  ["{0} Added Passive Skill is Assert Dominance", "其中 {0} 个增加的天赋为独断宣言"],
  ["{0} Added Passive Skill is Blast-Freeze", "其中 {0} 个增加的天赋为千里冰封"],
  ["{0} Added Passive Skill is Destructive Aspect", "其中 {0} 个增加的天赋为毁灭之相"],
  ["{0} Added Passive Skill is Doryani's Lesson", "其中 {0} 个增加的天赋为多里亚尼之训"],
  ["{0} Added Passive Skill is Fan the Flames", "其中 {0} 个增加的天赋为煽风点火"],
  ["{0} Added Passive Skill is Feast of Flesh", "其中 {0} 个增加的天赋为血肉盛宴"],
  ["{0} Added Passive Skill is Furious Assault", "其中 {0} 个增加的天赋为狂风扫荡"],
  ["{0} Added Passive Skill is Mage Hunter", "其中 {0} 个增加的天赋为法师猎人"],
  ["{0} Added Passive Skill is Magnifier", "其中 {0} 个增加的天赋为放大器"],
  ["{0} Added Passive Skill is Martial Prowess", "其中 {0} 个增加的天赋为武艺精湛"],
  ["{0} Added Passive Skill is One with the Shield", "其中 {0} 个增加的天赋为顽强壁垒"],
  ["{0} Added Passive Skill is Overlord", "其中 {0} 个增加的天赋为霸主"],
  ["{0} Added Passive Skill is Overshock", "其中 {0} 个增加的天赋为霹雳雷震"],
  ["{0} Added Passive Skill is Primordial Bond", "其中 {0} 个增加的天赋为原初之缚"],
  ["{0} Added Passive Skill is Prismatic Dance", "其中 {0} 个增加的天赋为棱光之舞"],
  ["{0} Added Passive Skill is Prismatic Heart", "其中 {0} 个增加的天赋为棱光之心"],
  ["{0} Added Passive Skill is Rote Reinforcement", "其中 {0} 个增加的天赋为刻板援军"],
  ["{0} Added Passive Skill is Rotten Claws", "其中 {0} 个增加的天赋为腐烂之爪"],
  ["{0} Added Passive Skill is Sap Psyche", "其中 {0} 个增加的天赋为心灵枯竭"],
  ["{0} Added Passive Skill is Spring Back", "其中 {0} 个增加的天赋为折回冲刺"],
  ["{0} Added Passive Skill is Strike Leader", "其中 {0} 个增加的天赋为领军之将"],
  ["{0} Added Passive Skill is Vast Power", "其中 {0} 个增加的天赋为无垠之力"],
  ["{0} Added Passive Skills are Jewel Sockets", "其中 {0} 个增加的天赋为珠宝槽"],
  ["{0} Life Regeneration per second", "生命每秒再生 {0}"],
  ["{0} Physical Damage taken from Attack Hits", "攻击击中承受 {0} 物理伤害"],
  ["{0} Prefix Modifier allowed", "允许的前缀 {0}"],
  ["{0} Prefix Modifiers allowed", "允许的前缀 {0}"],
  ["{0} Suffix Modifier allowed", "允许的后缀 {0}"],
  ["{0} Suffix Modifiers allowed", "允许的后缀 {0}"],
  ["{0} to {1} Added Cold Damage with Sword Attacks", "剑类攻击附加 {0} - {1} 冰霜伤害"],
  ["{0} to {1} Added Fire Damage with Sword Attacks", "剑类攻击附加 {0} 到 {1} 点火焰伤害"],
  ["{0} to {1} Added Lightning Damage with Sword Attacks", "剑类攻击附加 {0} 到 {1} 点闪电伤害"],
  ["{0} to {1} Physical Thorns damage", "{0} - {1} 物理荆棘伤害"],
  ["{0} to Dexterity and Intelligence", "{0} 敏捷和智慧"],
  ["{0} to Level of all Lightning Skill Gems", "所有闪电主动技能石等级 {0}"],
  ["{0} to Maximum Charges", "{0} 充能上限"],
  ["{0} to maximum Mana", "{0} 魔力上限"],
  ["{0} to Maximum Rage", "{0} 怒火上限"],
  ["{0} to maximum Sockets", "插槽上限为 {0} 个"],
  ["{0} to Strength and Dexterity", "{0} 力量和敏捷"],
  ["{0} to Strength and Intelligence", "{0} 力量和智慧"],
  ["{0}% additional Elemental Resistances during Effect", "生效期间，元素抗性额外提高 {0}%"],
  ["{0}% additional Physical Damage Reduction", "{0}% 额外物理伤害减免"],
  ["{0}% additional Physical Damage Reduction per Endurance Charge", "每有 1 个耐力球，便获得 {0}% 额外物理伤害减免", "每顆耐力球有 {0}% 額外物理傷害減免"],
  ["{0}% chance to Avoid being Chilled", "{0}% 几率避免被冰缓", "{0}% 機率避免被冰緩"],
  ["{0}% chance to Avoid being Frozen", "{0}% 几率避免被冰冻", "{0}% 機率避免被冰凍"],
  ["{0}% chance to Avoid being Frozen", "{0}% 几率避免被冻结", "{0}% 機率避免被冰凍"],
  ["{0}% chance to Avoid being Ignited", "{0}% 几率避免被点燃", "{0}% 機率避免被點燃"],
  ["{0}% chance to Avoid being Poisoned", "{0}% 几率避免中毒", "{0}% 機率避免被中毒"],
  ["{0}% chance to Avoid being Shocked", "{0}% 几率避免被感电", "{0}% 機率避免被感電"],
  ["{0}% chance to Avoid being Shocked during Effect", "生效期间，有 {0}% 几率避免被感电"],
  ["{0}% chance to Avoid being Stunned", "{0}% 几率避免被晕眩", "{0}% 機率避免被暈眩"],
  ["{0}% Chance to Avoid being Stunned during Effect", "生效期间，有 {0}% 几率避免被晕眩"],
  ["{0}% chance to Avoid Bleeding", "{0}% 几率避免致流血", "{0}% 機率避免流血"],
  ["{0}% chance to Avoid Elemental Ailments", "{0}% 几率避免元素异常状态", "{0}% 機率避免元素異常狀態"],
  ["{0}% chance to Blind Enemies on Hit with Attacks", "攻击击中有 {0}% 的几率致盲敌人", "攻擊擊中有{0}%機率致盲敵人"],
  ["{0}% Chance to Block", "该装备 {0}% 攻击格挡率"],
  ["{0}% Chance to Block Attack Damage", "{0}% 攻击伤害格挡率"],
  ["{0}% Chance to Block Attack Damage while wielding a Staff", "持长杖时攻击伤害格挡几率 {0}%"],
  ["{0}% Chance to Block Spell Damage", "{0}% 法术伤害格挡几率", "{0}% 法術傷害格擋率"],
  ["{0}% Chance to Block Spell Damage while holding a Shield", "持盾时法术伤害格挡几率 {0}%"],
  ["{0}% chance to cause Bleeding on Hit", "击中有 {0}% 的几率造成流血"],
  ["{0}% chance to deal Double Damage", "有 {0}% 的几率造成双倍伤害", "{0}% 機率造成兩倍傷害"],
  ["{0}% chance to Extinguish Enemies on Hit", "有 {0}% 的几率在击中时使敌人陷入熄灭状态"],
  ["{0}% chance to Freeze, Shock and Ignite", "{0}% 的几率使敌人受到冰冻，感电与点燃", "{0}% 機率使敵人冰凍、感電與點燃"],
  ["{0}% chance to Freeze, Shock and Ignite", "{0}% 的几率造成冰冻、感电与点燃效果", "{0}% 機率使敵人冰凍、感電與點燃"],
  ["{0}% Chance to gain a Charge when you kill an enemy", "击败敌人时有 {0}% 的几率获得一个能量球"],
  ["{0}% chance to gain a Flask Charge when you deal a Critical Strike", "暴击时有 {0}% 的几率获得 1 充能"],
  ["{0}% chance to gain a Frenzy Charge on Critical Strike", "暴击时有 {0}% 的几率获得狂怒球"],
  ["{0}% chance to gain a Power Charge on Hit", "击中时有 {0}% 的几率获得暴击球"],
  ["{0}% chance to gain a Power Charge when you Cast a Curse Spell", "当你施放诅咒法术时，有 {0}% 的几率获得一个暴击球"],
  ["{0}% chance to gain an additional random Charge when you gain a Charge", "获得一个能量球时，有 {0}% 的几率随机获得一个额外的能量球"],
  ["{0}% chance to gain Onslaught for {1} seconds on Kill", "击败敌人时有 {0}% 的几率获得 {1} 秒猛攻状态", "擊殺時 {0}% 機率獲得 {1} 秒猛攻"],
  ["{0}% chance to gain Onslaught for {1} seconds on Kill", "击败敌人时有 {0}% 的几率获得猛攻状态，持续 {1} 秒", "擊殺時 {0}% 機率獲得 {1} 秒猛攻"],
  ["{0}% chance to gain Onslaught on Killing Hits with this Weapon", "此武器进行造成最后一击时有 {0}% 的几率获得猛攻"],
  ["{0}% chance to gain Phasing for {1} seconds on Kill", "击败敌人时有 {0}% 的几率获得 {1} 秒迷踪状态", "擊殺時有 {0}% 機率獲得 {1} 秒迷蹤效果"],
  ["{0}% chance to gain Unholy Might for {1} seconds on Kill", "击败敌人时有 {0}% 的几率获得不洁之力 {1} 秒"],
  ["{0}% chance to Hinder Enemies on Hit with Spells", "有 {0}% 的几率在法术击中时使敌人缓速", "法術擊中時有{0}%機率阻礙敵人"],
  ["{0}% chance to Ignite", "有 {0}% 的几率点燃", "{0}% 機率使用火焰傷害擊中敵人造成點燃效果"],
  ["{0}% chance to Ignite", "火焰伤害击中时有 {0}% 的几率点燃敌人", "{0}% 機率使用火焰傷害擊中敵人造成點燃效果"],
  ["{0}% chance to Impale Enemies on Hit with Attacks", "攻击击中时有 {0}% 的几率穿刺敌人", "攻擊擊中時有 {0}% 機率穿刺敵人"],
  ["{0}% chance to inflict Bleeding on Hit", "击中时有 {0}% 的几率造成流血", "擊中時有{0}%機率造成流血"],
  ["{0}% chance to Intimidate Enemies for {1} seconds on Hit", "击中时有 {0}% 的几率威吓敌人 {1} 秒"],
  ["{0}% chance to lose a Frenzy Charge when you use a Travel Skill", "当你使用位移技能时，有 {0}% 的几率失去一个狂怒球"],
  ["{0}% chance to lose a Power Charge when you gain Elusive", "获得灵巧有 {0}% 的几率失去一个暴击球"],
  ["{0}% chance to Poison on Hit", "击中时有 {0}% 的几率使目标中毒", "擊中時有{0}%機率造成中毒"],
  ["{0}% chance to Shock", "闪电伤害击中时有 {0}% 的几率使敌人受到感电效果影响", "{0}% 機率使用閃電傷害擊中敵人造成感電效果"],
  ["{0}% chance to Taunt Enemies on Hit with Attacks", "攻击击中有 {0}% 的几率嘲讽敌人"],
  ["{0}% chance to Trigger Level {1} Shade Form when you Use a Socketed Skill", "当你使用物品上的技能时，有 {0}% 的几率触发 {1} 级的 暗影姿态"],
  ["{0}% chance to Unnerve Enemies for {1} seconds on Hit", "击中时有 {0}% 的几率恐惧敌人 {1} 秒"],
  ["{0}% chance when you Kill a Scorched Enemy to Burn Each surrounding", "你击败灼烧的敌人时有 {0}% 的几率使周围所有敌人燃烧 4 秒，"],
  ["{0}% chance when you Reload a Crossbow to be immediate", "装填战弩时有 {0}% 的几率立即完成", "你的十字弓有{0}%機率立即裝填"],
  ["{0}% faster start of Energy Shield Recharge", "能量护盾充能时间提前 {0}%", "能量護盾開始充能速度加快{0}%"],
  ["{0}% increased Accuracy Rating", "命中值提高 {0}%", "增加{0}%命中值"],
  ["{0}% increased Accuracy Rating with Quarterstaves", "节杖的命中值提高 {0}%", "增加{0}%細杖命中值"],
  ["{0}% increased Accuracy Rating with Spears", "战矛的命中值提高 {0}%", "戰矛增加{0}%命中值"],
  ["{0}% increased Action Speed", "行动速度提高 {0}%"],
  ["{0}% increased Amount Recovered", "回复量提高 {0}%"],
  ["{0}% increased Area Damage", "范围伤害提高 {0}%", "增加 {0}% 範圍傷害"],
  ["{0}% increased Area of Effect", "效果区域扩大 {0}%", "增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect", "效果区域提高 {0}%", "增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect per Endurance Charge", "每个耐力球使效果区域扩大 {0}%", "每顆耐力球增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect per Endurance Charge", "每个耐力球可使效果区域提高 {0}%", "每顆耐力球增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect per Power Charge", "每个暴击球使效果区域扩大 {0}%", "每顆暴擊球增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect per Power Charge", "每个暴击球可使效果区域的提高 {0}%", "每顆暴擊球增加 {0}% 範圍效果"],
  ["{0}% increased Armour", "该装备的护甲提高 {0}%", "增加{0}%護甲值"],
  ["{0}% increased Armour", "护甲提高 {0}%", "增加{0}%護甲值"],
  ["{0}% increased Armour and Energy Shield", "护甲与能量护盾提高 {0}%"],
  ["{0}% increased Armour and Evasion", "护甲与闪避提高 {0}%"],
  ["{0}% increased Armour during Effect", "生效期间，护甲提高 {0}%"],
  ["{0}% increased Armour during Flask effect", "药剂持续期间，护甲提高 {0}%"],
  ["{0}% increased Armour if you haven't been Hit Recently", "如果你近期未被击中，护甲提高 {0}%"],
  ["{0}% increased Armour per {1} Reserved Mana", "护甲值按照每 {1} 点保留魔力提高 {0}%"],
  ["{0}% increased Armour per Endurance Charge", "每有一个耐力球，护甲提高 {0}%", "每顆耐力球增加 {0}% 護甲"],
  ["{0}% increased Armour, Evasion and Energy Shield", "护甲，闪避与能量护盾提高 {0}%", "增加{0}%護甲、閃避、和能量護盾"],
  ["{0}% increased Attack and Cast Speed", "攻击与施法速度加快 {0}%", "增加 {0}% 攻擊與施放速度"],
  ["{0}% increased Attack and Cast Speed", "攻击和施法速度提高 {0}%", "增加 {0}% 攻擊與施放速度"],
  ["{0}% increased Attack Damage", "攻击伤害提高 {0}%", "增加{0}%攻擊傷害"],
  ["{0}% increased Attack Damage against Bleeding Enemies", "攻击伤害对流血的敌人提高 {0}%", "對流血的敵人增加{0}%攻擊傷害"],
  ["{0}% increased Attack Damage against Rare or Unique Enemies", "对稀有或传奇敌人的攻击伤害提高 {0}%", "增加{0}%對稀有或傳奇敵人的攻擊傷害"],
  ["{0}% increased Attack Damage while holding a Shield", "持盾牌时造成的攻击伤害提高 {0}%"],
  ["{0}% increased Attack Damage while Leeching", "偷取时攻击伤害提高 {0}%", "偷取時增加 {0}% 攻擊傷害"],
  ["{0}% increased Attack Speed", "攻击速度加快 {0}%", "增加{0}%攻擊速度"],
  ["{0}% increased Attack Speed", "攻击速度提高 {0}%", "增加{0}%攻擊速度"],
  ["{0}% increased Attack Speed during any Flask Effect", "药剂持续期间，攻击速度提高 {0}%", "在任何藥劑效果期間，增加{0}%攻擊速度"],
  ["{0}% increased Attack Speed per {1}% Quality", "每 {1}% 品质使攻击速度提高 {0}%"],
  ["{0}% increased Attack Speed per Frenzy Charge", "每个狂怒球使攻击速度加快 {0}%", "每個狂怒球增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed per Frenzy Charge", "每个狂怒球可使攻击速度提高 {0}%", "每個狂怒球增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed while holding a Shield", "持盾牌时攻击速度加快 {0}%", "持盾時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed while holding a Shield", "持盾牌时攻击速度提高 {0}%", "持盾時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed while Leeching", "生命偷取时攻击速度加快 {0}%", "增加{0}%偷取時攻擊速度"],
  ["{0}% increased Attack Speed while Leeching", "生命偷取时攻击速度提高 {0}%", "增加{0}%偷取時攻擊速度"],
  ["{0}% increased Attack Speed with Bows", "弓类攻击的攻击速度加快 {0}%", "使用弓類武器時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed with Bows", "弓类攻击的攻击速度提高 {0}%", "使用弓類武器時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed with Claws", "爪类攻击的攻击速度加快 {0}%", "使用爪類武器時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed with Claws", "爪类攻击的攻击速度提高 {0}%", "使用爪類武器時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed with Quarterstaves", "节杖的攻击速度提高 {0}%", "增加{0}%細杖攻擊速度"],
  ["{0}% increased Attack Speed with Spears", "战矛的攻击速度提高 {0}%", "增加{0}%戰矛攻擊速度"],
  ["{0}% increased Attribute Requirements", "属性需求提高 {0}%"],
  ["{0}% increased Attributes", "所有属性提高 {0}%", "增加{0}%能力值"],
  ["{0}% increased Bleed Duration on you", "你受到的流血持续时间提高 {0}%"],
  ["{0}% increased Block chance", "格挡几率提高 {0}%", "增加{0}%格擋率"],
  ["{0}% increased Block Recovery", "格挡回复提高 {0}%", "增加 {0}% 格擋恢復"],
  ["{0}% increased bonuses gained from Equipped Quiver", "装备箭袋获得的加成提高 {0}%", "增加{0}%從已裝備箭袋獲得的加成"],
  ["{0}% increased Burning Damage", "燃烧伤害提高 {0}%"],
  ["{0}% increased Cast Speed", "施法速度加快 {0}%", "增加 {0}% 施放速度"],
  ["{0}% increased Cast Speed", "施法速度提高 {0}%", "增加 {0}% 施放速度"],
  ["{0}% increased Cast Speed if you've dealt a Critical Strike Recently", "若你近期内有打出过暴击，则施法速度加快 {0}%"],
  ["{0}% increased Cast Speed when on Full Life", "满血时施法速度提高 {0}%", "滿血時增加{0}%施法速度"],
  ["{0}% increased Cast Speed when on Low Life", "低血时施法速度提高 {0}%", "貧血狀態時增加{0}%施法速度"],
  ["{0}% increased Chance to Block", "格挡几率提高 {0}%"],
  ["{0}% increased chance to inflict Bleeding", "造成流血的几率提高 {0}%"],
  ["{0}% increased Chaos Damage", "混沌伤害提高 {0}%", "增加{0}%混沌傷害"],
  ["{0}% increased Chaos Damage over Time", "持续混沌伤害提高 {0}%"],
  ["{0}% increased Character Size", "角色体型增大 {0}%"],
  ["{0}% increased Character Size", "角色体型提高 {0}%"],
  ["{0}% increased Charge Recovery", "充能回复量提高 {0}%"],
  ["{0}% increased Charges", "充能次数提高 {0}%"],
  ["{0}% increased Charges gained", "获得的充能提高 {0}%"],
  ["{0}% increased Charges per use", "每次使用消耗的充能次数提高 {0}%"],
  ["{0}% increased Charm Effect Duration", "咒符效果的持续时间提高 {0}%", "增加{0}%護符效果持續時間"],
  ["{0}% increased Cold Damage", "冰霜伤害提高 {0}%", "增加{0}%冰冷傷害"],
  ["{0}% increased Cold Damage with Attack Skills", "攻击技能的冰霜伤害提高 {0}%", "攻擊技能增加 {0}% 冰冷傷害"],
  ["{0}% increased Cooldown Recovery Rate", "冷却回复速度提高 {0}%", "增加{0}%冷卻時間恢復率"],
  ["{0}% increased Cooldown Recovery Rate of Travel Skills", "位移技能的冷却回复率提高 {0}%"],
  ["{0}% increased Critical Damage Bonus", "暴击伤害加成提高 {0}%", "增加{0}%暴擊傷害加成"],
  ["{0}% increased Critical Damage Bonus for Attack Damage", "攻击伤害的暴击伤害加成 {0}%", "增加{0}%攻擊傷害的暴擊傷害加成"],
  ["{0}% increased Critical Damage Bonus with Crossbows", "战弩的暴击伤害加成提高 {0}%", "增加{0}%十字弓暴擊傷害加成"],
  ["{0}% increased Critical Damage Bonus with Quarterstaves", "节杖的暴击伤害加成提高 {0}%", "增加{0}%細杖的暴擊傷害加成"],
  ["{0}% increased Critical Damage Bonus with Spears", "战矛的暴击伤害加成提高 {0}%", "增加{0}%使用戰矛時暴擊傷害加成"],
  ["{0}% increased Critical Hit Chance", "暴击率提高 {0}%", "增加{0}%暴擊率"],
  ["{0}% increased Critical Hit Chance against Shocked Enemies", "对感电敌人的暴击几率提高 {0}%", "增加{0}%對感電敵人的暴擊機率"],
  ["{0}% increased Critical Hit Chance for Attacks", "攻击暴击率提高 {0}%", "增加{0}%攻擊暴擊率"],
  ["{0}% increased Critical Hit Chance for Spells", "法术暴击率提高 {0}%", "增加{0}%法術暴擊率"],
  ["{0}% increased Critical Hit Chance with Crossbows", "战弩的暴击率提高 {0}%", "增加{0}%十字弓暴擊率"],
  ["{0}% increased Critical Hit Chance with Quarterstaves", "节杖的暴击率提高 {0}%", "增加{0}%細杖的暴擊率"],
  ["{0}% increased Critical Hit Chance with Spears", "战矛的暴击率提高 {0}%", "增加{0}%戰矛的暴擊率"],
  ["{0}% increased Critical Spell Damage Bonus", "法术暴击伤害加成提高 {0}%", "增加{0}%法術暴擊傷害加成"],
  ["{0}% increased Critical Strike Chance", "暴击率提高 {0}%", "增加 {0}% 暴擊率"],
  ["{0}% increased Critical Strike Chance against Shocked Enemies", "对感电目标的暴击率提高 {0}%", "對感電的敵人增加 {0}% 暴擊率"],
  ["{0}% increased Critical Strike Chance during Effect", "生效期间，暴击率提高 {0}%"],
  ["{0}% increased Critical Strike Chance per {1}% Quality", "每 {1}% 品质使暴击率提高 {0}%"],
  ["{0}% increased Critical Strike Chance per Power Charge", "每个暴击球暴击率提高 {0}%", "每個暴擊球增加 {0}% 暴擊率"],
  ["{0}% increased Critical Strike Chance with Melee Weapons", "近战武器暴击几率提高 {0}%"],
  ["{0}% increased Crossbow Reload Speed", "战弩装填速度提高 {0}%", "增加{0}%十字弓裝填速度"],
  ["{0}% increased Culling Strike Threshold", "终结阈值提高 {0}%", "增加{0}%撲殺門檻"],
  ["{0}% increased Culling Strike Threshold against Immobilised Enemies", "对不可移动敌人的终结阈值提高 {0}%", "增加{0}%對受禁錮敵人的撲殺門檻"],
  ["{0}% increased Culling Strike Threshold against Rare or Unique Enemies", "对稀有或传奇敌人的终结阈值提高 {0}%", "增加{0}%對稀有或傳奇敵人的撲殺門檻"],
  ["{0}% increased Curse Magnitudes", "诅咒强度提高 {0}%", "增加{0}%詛咒幅度"],
  ["{0}% increased Damage", "伤害提高 {0}%", "增加{0}%傷害"],
  ["{0}% increased Damage against Immobilised Enemies", "对不可移动敌人的伤害提高 {0}%", "增加{0}%對受禁錮敵人的傷害"],
  ["{0}% increased Damage during any Flask Effect", "药剂持续期间，伤害提高 {0}%", "在任何藥劑效果期間，增加{0}%傷害"],
  ["{0}% increased Damage over Time", "持续伤害提高 {0}%", "增加 {0}% 持續傷害"],
  ["{0}% increased Damage per {1} Strength", "每 {1} 点力量可使伤害提高 {0}%", "每{1}點力量增加{0}%傷害"],
  ["{0}% increased Damage per Endurance Charge", "每个耐力球使伤害提高 {0}%", "每個耐力球增加 {0}% 傷害"],
  ["{0}% increased Damage per Endurance Charge", "每个耐力球都使伤害提高 {0}%", "每個耐力球增加 {0}% 傷害"],
  ["{0}% increased Damage per Frenzy Charge", "每个狂怒球使伤害提高 {0}%", "每顆狂怒球增加 {0}% 傷害"],
  ["{0}% increased Damage per Frenzy Charge", "每个狂怒球都使伤害提高 {0}%", "每顆狂怒球增加 {0}% 傷害"],
  ["{0}% increased Damage per Power Charge", "每个暴击球使伤害提高 {0}%", "每顆暴擊球增加 {0}% 傷害"],
  ["{0}% increased Damage while Leeching", "偷取时伤害提高 {0}%", "偷取時增加{0}%傷害"],
  ["{0}% increased Damage while on Consecrated Ground", "在奉献地面上时，伤害提高 {0}%"],
  ["{0}% increased Damage with Bow Skills", "弓类技能伤害提高 {0}%"],
  ["{0}% increased Damage with Bows", "弓类伤害提高 {0}%", "持弓類武器時增加 {0}% 傷害"],
  ["{0}% increased Damage with Crossbows", "战弩的伤害提高 {0}%", "增加{0}%十字弓傷害"],
  ["{0}% increased Damage with Crossbows for each type of Ammunition fired in the past {1} seconds", "过去 {1} 秒内每发射过一种类型的弹药，战弩的伤害提高 {0}%", "十字弓在過去{1}秒內每發射過一種彈藥，增加{0}%其傷害"],
  ["{0}% increased Damage with Hits against Chilled Enemies", "击中冰缓敌人的伤害提高 {0}%", "擊中冰緩敵人增加{0}%傷害"],
  ["{0}% increased Damage with Hits against Rare monsters", "击中伤害对稀有怪物提高 {0}%"],
  ["{0}% increased Damage with Maces", "锤类的伤害提高 {0}%", "增加{0}%錘傷害"],
  ["{0}% increased Damage with Quarterstaves", "节杖的伤害提高 {0}%"],
  ["{0}% increased Damage with Spears", "战矛的伤害提高 {0}%", "增加{0}%戰矛傷害"],
  ["{0}% increased Defences from Equipped Shield", "从盾牌获取的防御提高 {0}%", "增加 {0}% 從盾牌獲取的防禦"],
  ["{0}% increased Deflection Rating", "偏转值提高 {0}%", "增加{0}%偏斜值"],
  ["{0}% increased Despair Curse Effect", "绝望的诅咒效果提高 {0}%"],
  ["{0}% increased Dexterity", "敏捷提高 {0}%", "增加{0}%敏捷"],
  ["{0}% increased Duration", "持续时间延长 {0}%"],
  ["{0}% increased Duration of Ailments on Enemies", "造成的异常状态持续时间提高 {0}%"],
  ["{0}% increased Duration of Damaging Ailments on Enemies", "敌人受到伤害性异常状态的持续时间提高 {0}%", "增加{0}%敵人身上的傷害型異常狀態持續時間"],
  ["{0}% increased Duration of Elemental Ailments on Enemies", "敌人受到的元素异常状态时间延长 {0}%", "增加 {0}% 敵人身上元素異常狀態時間"],
  ["{0}% increased Duration of Elemental Ailments on Enemies", "敌人受到的元素异常状态时间提高 {0}%", "增加 {0}% 敵人身上元素異常狀態時間"],
  ["{0}% increased effect", "效果提高 {0}%"],
  ["{0}% increased effect of Arcane Surge on you while affected by Clarity", "当你受到清晰影响时，你受到的秘术增强效果提高 {0}%"],
  ["{0}% increased effect of Archon Buffs on you", "你身上的执政官增益效果提高 {0}%", "增加{0}%你的統治者增益效果"],
  ["{0}% increased Effect of Buffs granted by your Golems", "魔像的增益效果提高 {0}%", "魔像的增益效果增加 {0}%"],
  ["{0}% increased Effect of Chill on you", "你受到的冰缓效果提高 {0}%"],
  ["{0}% increased Effect of Elusive on you per Power Charge", "每个暴击球使你的灵巧效果提高 {0}%"],
  ["{0}% increased effect of Fully Broken Armour", "护甲完全破损效果提高 {0}%", "增加{0}%完全破甲的效果"],
  ["{0}% increased effect of Non-Curse Auras from your Skills", "你技能的非诅咒类光环效果提高 {0}%", "增加 {0}% 你技能的非詛咒光環效果"],
  ["{0}% increased Effect of Non-Curse Auras from your Skills on Enemies", "你的技能施加给敌人的非诅咒光环效果提高 {0}%", "增加 {0}% 你技能在敵人身上非詛咒光環的效果"],
  ["{0}% increased Effect of Non-Curse Auras from your Skills while you have a Linked Target", "有羁绊目标时，你的技能的非诅咒光环效果提高 {0}%"],
  ["{0}% increased Effect of Non-Damaging Ailments", "非伤害型异常状态效果提高 {0}%", "增加 {0}% 非傷害型異常狀態的效果"],
  ["{0}% increased Effect of non-Keystone Passive Skills in Radius", "范围内的非核心天赋技能效果提高 {0}%"],
  ["{0}% increased Effect of Notable Passive Skills in Radius", "范围内的核心天赋效果提高 {0}%"],
  ["{0}% increased Effect of Prefixes", "前缀效果提高 {0}%"],
  ["{0}% increased Effect of Scorch", "灼烧效果提高 {0}%"],
  ["{0}% increased Effect of Shock on you", "你受到的感电效果提高 {0}%"],
  ["{0}% increased Effect of Socketed Abyss Jewels", "插槽内的深渊珠宝效果提高 {0}%"],
  ["{0}% increased effect of Socketed Augment Items", "镶嵌的增幅器物品效果提高 {0}%"],
  ["{0}% increased effect of Socketed Items", "镶嵌的物品效果提高 {0}%"],
  ["{0}% increased effect of Socketed Runes", "镶嵌的符文效果提高 {0}%"],
  ["{0}% increased Effect of Suffixes", "后缀效果提高 {0}%"],
  ["{0}% increased Effect of Withered", "死亡凋零效果提高 {0}%", "增加 {0}% 凋零效果"],
  ["{0}% increased Effect of your Curses", "你所施放诅咒的效果提高 {0}%", "增加 {0}% 你所施放詛咒的效果"],
  ["{0}% increased Elemental Damage", "元素伤害提高 {0}%", "增加{0}%元素傷害"],
  ["{0}% increased Elemental Damage during any Flask Effect", "药剂持续期间，元素伤害提高 {0}%", "在任何藥劑效果持續時間內，增加 {0}% 元素傷害"],
  ["{0}% increased Elemental Damage taken", "受到的元素伤害提高 {0}%"],
  ["{0}% increased Elemental Damage with Attack Skills", "攻击技能的元素伤害提高 {0}%", "攻擊技能增加 {0}% 元素傷害"],
  ["{0}% increased Elemental Damage with Attack Skills during any Flask Effect", "攻击技能的元素伤害在任意药剂生效期间提高 {0}%", "在任意藥劑效果期間，增加{0}%攻擊的元素傷害"],
  ["{0}% increased Elemental Damage with Attacks", "攻击的元素伤害提高 {0}%", "增加{0}%攻擊元素傷害"],
  ["{0}% increased Elemental Damage with Melee Weapons", "近战武器造成的元素伤害提高 {0}%"],
  ["{0}% increased Enemy Stun Threshold", "敌人晕眩阈值提高 {0}%"],
  ["{0}% increased Enemy Stun Threshold with this Weapon", "该武器使敌人晕眩阈值提高 {0}%"],
  ["{0}% increased Energy Shield", "能量护盾提高 {0}%"],
  ["{0}% increased Energy Shield from Equipped Body Armour", "装备身体护甲的能量护盾提高 {0}%", "增加{0}%已裝備身體護甲的能量護盾"],
  ["{0}% increased Energy Shield from Equipped Focus", "装备法器的能量护盾提高 {0}%", "增加{0}%來自已裝備法器的能量護盾"],
  ["{0}% increased Energy Shield Recharge Rate", "能量护盾充能率提高 {0}%", "增加 {0}% 能量護盾充能率"],
  ["{0}% increased Energy Shield Recharge Rate while Shapeshifted", "变形时，能量护盾充能率提高 {0}%", "你變形期間，增加{0}%能量護盾充能率。"],
  ["{0}% increased Evasion and Energy Shield", "闪避与能量护盾提高 {0}%"],
  ["{0}% increased Evasion Rating", "该装备的闪避值提高 {0}%", "增加{0}%閃避值"],
  ["{0}% increased Evasion Rating and Armour", "闪避值与护甲提高 {0}%", "增加 {0}% 閃避值與護甲"],
  ["{0}% increased Evasion Rating during Effect", "生效期间，闪避值提高 {0}%"],
  ["{0}% increased Evasion Rating from Equipped Body Armour", "来自你身体护甲的闪避值提高 {0}%"],
  ["{0}% increased Evasion Rating if you haven't been Hit Recently", "若你近期内没有被击中，则闪避值提高 {0}%", "若你近期沒有被擊中，增加{0}%閃避值"],
  ["{0}% increased Evasion Rating per Frenzy Charge", "每个狂怒球提高 {0}% 闪避值", "每個狂怒球增加 {0}% 閃避值"],
  ["{0}% increased Evasion Rating when on Full Life", "满血时闪避值提高 {0}%", "滿血時增加{0}%閃避值"],
  ["{0}% increased Experience Gain of Gems", "宝石经验值获取提高 {0}%"],
  ["{0}% increased Explicit Defence Modifier magnitudes", "外延防御词缀增幅提高 {0}%"],
  ["{0}% increased Explicit Modifier magnitudes", "外延词缀幅度提高 {0}%"],
  ["{0}% increased Explicit Physical Modifier magnitudes", "外延物理词缀增幅提高 {0}%"],
  ["{0}% increased Explicit Resistance Modifier magnitudes", "外延抗性词缀增幅提高 {0}%"],
  ["{0}% increased Fire Damage", "火焰伤害提高 {0}%", "增加{0}%火焰傷害"],
  ["{0}% increased Fire Damage with Attack Skills", "攻击技能的火焰伤害提高 {0}%", "攻擊技能增加 {0}% 火焰傷害"],
  ["{0}% increased Flammability Magnitude", "易燃强度提高 {0}%", "增加{0}%易燃幅度"],
  ["{0}% increased Flask Charges gained", "药剂充能获取提高 {0}%", "增加 {0}% 藥劑充能獲取"],
  ["{0}% increased Flask Charges gained", "获得的药剂充能提高 {0}%", "增加 {0}% 藥劑充能獲取"],
  ["{0}% increased Flask Charges gained if you've dealt a Critical Strike Recently", "若你近期造成过暴击，则药剂充能获取率提高 {0}%", "若你近期有造成暴擊，增加 {0}% 藥劑充能獲得"],
  ["{0}% increased Flask Charges used", "使用的药剂充能提高 {0}%"],
  ["{0}% increased Flask Effect Duration", "药剂效果的持续时间延长 {0}%", "增加 {0}% 藥劑效果持續時間"],
  ["{0}% increased Flask Effect Duration", "药剂效果的持续时间提高 {0}%", "增加 {0}% 藥劑效果持續時間"],
  ["{0}% increased Flask Life Recovery rate", "药剂生命回复速度提高 {0}%", "增加{0}%藥劑生命恢復率"],
  ["{0}% increased Flask Mana Recovery rate", "药剂魔力回复速度提高 {0}%"],
  ["{0}% increased Freeze Buildup", "冻结积蓄值提高 {0}%", "增加{0}%冰凍累積"],
  ["{0}% increased Freeze Buildup with Empowered Attacks", "被强化攻击时，冻结积蓄提高 {0}%", "強化攻擊增加{0}%冰凍冰凍累積"],
  ["{0}% increased Freeze Buildup with Quarterstaves", "节杖的冻结积蓄值提高 {0}%", "增加{0}%細杖的冰凍累積"],
  ["{0}% increased Freeze Duration on you", "你被冰冻的持续时间提高 {0}%"],
  ["{0}% increased Global Accuracy Rating", "命中值提高 {0}%"],
  ["{0}% increased Global Armour, Evasion and Energy Shield", "全局护甲，闪避与能量护盾提高 {0}%"],
  ["{0}% increased Global Critical Strike Chance", "全域暴击率提高 {0}%"],
  ["{0}% increased Global Defences", "全局防御提高 {0}%"],
  ["{0}% increased Global Physical Damage", "全局物理伤害提高 {0}%"],
  ["{0}% increased Graftblood gained", "获得的移植物之血提高 {0}%"],
  ["{0}% increased Ignite Duration on you", "你被点燃的持续时间提高 {0}%"],
  ["{0}% increased Ignite Magnitude", "点燃强度提高 {0}%", "增加{0}%點燃幅度"],
  ["{0}% increased Impale Effect", "穿刺的效果提高 {0}%", "增加 {0}% 穿刺效果"],
  ["{0}% increased Intelligence", "智慧提高 {0}%", "增加 {0}% 智慧"],
  ["{0}% increased Life Recovered", "生命回复提高 {0}%"],
  ["{0}% increased Life Recovery from Flasks", "药剂给予的生命恢复提高 {0}%", "增加{0}%藥劑的生命恢復"],
  ["{0}% increased Life Recovery from Flasks", "药剂的生命回复提高 {0}%", "增加{0}%藥劑的生命恢復"],
  ["{0}% increased Life Regeneration rate", "生命再生率提高 {0}%", "增加{0}%生命回復率"],
  ["{0}% increased Light Radius", "照亮范围扩大 {0}%", "增加 {0}% 照亮範圍"],
  ["{0}% increased Light Radius", "照亮范围提高 {0}%", "增加 {0}% 照亮範圍"],
  ["{0}% increased Lightning Damage", "闪电伤害提高 {0}%", "增加{0}%閃電傷害"],
  ["{0}% increased Lightning Damage with Attack Skills", "攻击技能的闪电伤害提高 {0}%", "攻擊技能增加 {0}% 閃電傷害"],
  ["{0}% increased Magnitude of Ailments you inflict", "你造成的异常状态强度提高 {0}%", "增加{0}%你所施加之異常狀態的幅度"],
  ["{0}% increased Magnitude of Ailments you inflict against Marked Enemies", "你对被标记的敌人施加的异常状态强度提高 {0}%", "增加{0}%你對帶有印記敵人施加的異常狀態的幅度"],
  ["{0}% increased Magnitude of Damaging Ailments you inflict", "你造成的伤害性异常状态强度提高 {0}%", "增加{0}%你所施加之傷害型異常狀態的幅度"],
  ["{0}% increased Magnitude of Non-Damaging Ailments you inflict", "你造成的非伤害性异常状态强度提高 {0}%", "增加{0}%你所施加之非傷害型異常狀態的幅度"],
  ["{0}% increased Magnitude of Non-Damaging Ailments you inflict with Critical Hits", "你的暴击造成的非伤害性异常状态强度提高 {0}%", "增加{0}%你以暴擊施加之非傷害型異常狀態的幅度"],
  ["{0}% increased Magnitude of Shock you inflict", "你造成的感电强度提高 {0}%", "增加{0}%你所施加之感電的幅度"],
  ["{0}% increased Mana Burn rate", "魔力燃烧速度加快 {0}%"],
  ["{0}% increased Mana Cost Efficiency", "魔力消耗效能提高 {0}%", "增加{0}%魔力消耗效用"],
  ["{0}% increased Mana Cost of Attacks", "攻击的魔力消耗提高 {0}%"],
  ["{0}% increased Mana Cost of Skills", "技能魔力消耗提高 {0}%", "增加{0}%技能魔力消耗"],
  ["{0}% increased Mana Recovery from Flasks", "药剂给予的魔力恢复提高 {0}%", "增加{0}%藥劑的魔力恢復"],
  ["{0}% increased Mana Recovery from Flasks", "药剂的魔力回复提高 {0}%", "增加{0}%藥劑的魔力恢復"],
  ["{0}% increased Mana Recovery Rate while affected by Clarity", "受到清晰影响时，魔力回复速度提高 {0}%"],
  ["{0}% increased Mana Regeneration Rate", "魔力再生率提高 {0}%", "增加{0}%魔力回復率"],
  ["{0}% increased Mana Regeneration Rate per Power Charge", "每个暴击球使魔力再生速度提高 {0}%", "每個暴擊球增加 {0}% 魔力恢復率"],
  ["{0}% increased Mana Regeneration Rate per Power Charge", "每个暴击球使魔力再生率提高 {0}%", "每個暴擊球增加 {0}% 魔力恢復率"],
  ["{0}% increased Mana Reservation Efficiency of Skills", "技能的魔力保留效能提高 {0}%", "增加 {0}% 技能的魔力保留效用"],
  ["{0}% increased maximum Energy Shield", "能量护盾上限提高 {0}%", "增加 {0}% 最大能量護盾"],
  ["{0}% increased maximum Life", "生命上限提高 {0}%", "增加 {0}% 最大生命"],
  ["{0}% increased Maximum Life for each Corrupted Item Equipped", "生命上限按照每件已装备的腐化物品提高 {0}%", "每件裝備的已汙染物品增加 {0}% 最大生命"],
  ["{0}% increased Maximum Life for each Corrupted Item Equipped", "每已装备一件腐化物品，生命上限提高 {0}%", "每件裝備的已汙染物品增加 {0}% 最大生命"],
  ["{0}% increased Maximum Life per Abyss Jewel affecting you", "每个影响你的深渊珠宝可使生命上限提高 {0}%"],
  ["{0}% increased maximum Mana", "魔力上限提高 {0}%", "增加 {0}% 最大魔力"],
  ["{0}% increased Maximum Mana per Abyss Jewel affecting you", "每个影响你的深渊珠宝可使魔力上限提高 {0}%"],
  ["{0}% increased Melee Damage", "近战伤害提高 {0}%", "增加{0}%近戰傷害"],
  ["{0}% increased Melee Damage with Spears while Surrounded", "被包围时战矛近战伤害提高 {0}%", "被包圍時，增加{0}%戰矛近戰傷害"],
  ["{0}% increased Melee Physical Damage", "近战物理伤害提高 {0}%", "增加 {0}% 近戰物理傷害"],
  ["{0}% increased Melee Weapon Attack Speed", "近战武器攻击速度加快 {0}%"],
  ["{0}% increased Mine Throwing Speed", "地雷投掷速度加快 {0}%", "增加 {0}% 地雷投擲速度"],
  ["{0}% increased Mine Throwing Speed", "地雷投掷速度提高 {0}%", "增加 {0}% 地雷投擲速度"],
  ["{0}% increased Movement Speed", "移动速度提高 {0}%", "增加{0}%移動速度"],
  ["{0}% increased Movement Speed during any Flask Effect", "药剂持续期间，移动速度加快 {0}%", "任何藥劑效果持續時間內，增加 {0}% 移動速度"],
  ["{0}% increased Movement Speed during any Flask Effect", "药剂持续期间，移动速度提高 {0}%", "任何藥劑效果持續時間內，增加 {0}% 移動速度"],
  ["{0}% increased Movement Speed during Effect", "生效期间，移动速度提高 {0}%"],
  ["{0}% increased Movement Speed if you haven't been Hit Recently", "若你近期内没有被击中，则移动速度提高 {0}%"],
  ["{0}% increased Movement Speed per Frenzy Charge", "每个狂怒球使移动速度加快 {0}%", "每個狂怒球增加 {0}% 移動速度"],
  ["{0}% increased Movement Speed per Frenzy Charge", "每个狂怒球可使移动速度提高 {0}%", "每個狂怒球增加 {0}% 移動速度"],
  ["{0}% increased Movement Speed when on Full Life", "满血时移动速度提高 {0}%"],
  ["{0}% increased Movement Speed when on Low Life", "低血时移动速度提高 {0}%"],
  ["{0}% increased Movement Speed while affected by a Magic Abyss Jewel", "受到魔法深渊珠宝影响时，移动速度提高 {0}%"],
  ["{0}% increased Movement Speed while Sprinting", "奔跑时移动速度提高 {0}%", "衝刺時增加{0}%移動速度"],
  ["{0}% increased Physical Damage", "物理伤害提高 {0}%", "增加{0}%物理傷害"],
  ["{0}% increased Physical Damage while you have Resolute Technique", "获得坚毅之心时物理伤害提高 {0}%"],
  ["{0}% increased Presence Area of Effect", "在场范围提高 {0}%", "增加{0}%存在範圍的範圍效果"],
  ["{0}% increased Projectile Damage", "投射物伤害提高 {0}%", "增加{0}%投射物傷害"],
  ["{0}% increased Projectile Damage with Spears while there are no Enemies within {1}m", "{1} 米内没有敌人时，战矛的投射物伤害提高 {0}%", "{1}公尺範圍內無敵人時，增加{0}%戰矛的投射物傷害"],
  ["{0}% increased Projectile Speed", "投射物速度提高 {0}%", "增加{0}%投射物速度"],
  ["{0}% increased Projectile Stun Buildup", "投射物的晕眩积蓄提高 {0}%", "增加{0}%投射物暈眩累積"],
  ["{0}% increased Quantity of Gold Dropped by Slain Enemies", "被击败的敌人掉落的金币数量提高 {0}%"],
  ["{0}% increased Rarity of Items Dropped by Enemies killed with a Critical Strike", "暴击击败敌人时物品稀有度提高 {0}%"],
  ["{0}% increased Rarity of Items found", "物品稀有度提高 {0}%"],
  ["{0}% increased Rarity of Items found during Effect", "生效期间，找到的物品稀有度提高 {0}%"],
  ["{0}% increased Recovery rate", "回复速度提高 {0}%"],
  ["{0}% increased Reservation Efficiency of Companion Skills", "伙伴技能的保留效用提高 {0}%", "盟友技能增加{0}%保留效用"],
  ["{0}% increased Reservation Efficiency of Companion Skills", "伙伴技能的保留效能提高 {0}%", "盟友技能增加{0}%保留效用"],
  ["{0}% increased Reservation Efficiency of Skills", "技能的保留效能提高 {0}%", "增加 {0}% 技能的保留效用"],
  ["{0}% increased Reservation Efficiency of Skills while affected by a Unique Abyss Jewel", "受到传奇深渊珠宝影响时，技能的保留效能提高 {0}%"],
  ["{0}% increased Skill Effect Duration", "技能效果持续时间提高 {0}%", "增加{0}%技能效果持續時間"],
  ["{0}% increased Skill Speed", "技能速度提高 {0}%", "增加{0}%技能速度"],
  ["{0}% increased Spell Critical Strike Chance", "法术暴击几率提高 {0}%", "增加 {0}% 法術暴擊率"],
  ["{0}% increased Spell Damage", "法术伤害提高 {0}%", "增加{0}%法術傷害"],
  ["{0}% increased Spell damage per {1} Strength", "每 {1} 点力量会使法术伤害提高 {0}%", "每{1}點力量增加{0}%法術傷害"],
  ["{0}% increased Spell damage per {1} Strength", "每 {1} 点力量提高 {0}% 的法术伤害", "每{1}點力量增加{0}%法術傷害"],
  ["{0}% increased Spell Damage per Power Charge", "每个暴击球使法术伤害提高 {0}%", "每個暴擊球增加 {0}% 法術傷害"],
  ["{0}% increased Spell Damage while holding a Shield", "法术伤害在持盾牌时提高 {0}%", "持盾時增加 {0}% 法術傷害"],
  ["{0}% increased Spirit", "精魂提高 {0}%", "增加{0}%精魂"],
  ["{0}% increased Strength", "力量提高 {0}%", "增加{0}%力量"],
  ["{0}% increased Strength if {1} Warlord Items are Equipped", "若装备 {1} 件督军物品，力量提高 {0}%"],
  ["{0}% increased Stun and Block Recovery", "晕眩回复和格挡回复提高 {0}%", "增加 {0}% 暈眩恢復和格擋恢復"],
  ["{0}% increased Stun and Block Recovery", "晕眩和格挡回复降低 {0}%", "增加 {0}% 暈眩恢復和格擋恢復"],
  ["{0}% increased Stun Buildup", "晕眩积蓄值提高 {0}%", "增加{0}%暈眩累積"],
  ["{0}% increased Stun Buildup against Enemies that are on Low Life", "对低血敌人造成的晕眩积蓄提高 {0}%", "增加{0}%對貧血狀態敵人造成的暈眩累積"],
  ["{0}% increased Stun Buildup against enemies within {1} metres", "对 {1} 米内的敌人的晕眩积蓄值提高 {0}%", "增加{0}%對{1}公尺內敵人的暈眩累積"],
  ["{0}% increased Stun Buildup with Maces", "锤类的晕眩积蓄提高 {0}%", "使用錘時，增加{0}%暈眩累積"],
  ["{0}% increased Stun Buildup with Melee Damage", "近战伤害的晕眩积蓄值提高 {0}%", "增加{0}%近戰傷害的暈眩累積"],
  ["{0}% increased Stun Buildup with Quarterstaves", "节杖的晕眩积蓄值提高 {0}%", "增加{0}%細杖的暈眩累積"],
  ["{0}% increased Stun Duration on Enemies", "敌人的晕眩时间延长 {0}%", "增加 {0}% 敵人暈眩時間"],
  ["{0}% increased Stun Duration on Enemies", "敌人的晕眩时间提高 {0}%", "增加 {0}% 敵人暈眩時間"],
  ["{0}% increased Stun Duration on Enemies per Endurance Charge", "每个耐力球使敌人被晕眩时间延长 {0}%", "每顆耐力球增加敵人 {0}% 暈眩持續時間"],
  ["{0}% increased Stun Duration on Enemies per Endurance Charge", "每个耐力球可使敌人被晕眩时间提高 {0}%", "每顆耐力球增加敵人 {0}% 暈眩持續時間"],
  ["{0}% increased Stun Threshold", "晕眩阈值提高 {0}%", "增加{0}%暈眩門檻"],
  ["{0}% increased Suffix Modifier magnitudes", "后缀幅度提高 {0}%"],
  ["{0}% increased Thorns damage", "荆棘伤害提高 {0}%", "增加{0}%荊棘傷害"],
  ["{0}% increased Thorns damage if you've Blocked Recently", "若你近期格挡过，荆棘伤害提高 {0}%", "若你近期有格擋，增加{0}%荊棘傷害"],
  ["{0}% increased Totem Damage", "图腾伤害提高 {0}%", "增加{0}%圖騰傷害"],
  ["{0}% increased Totem Placement speed", "图腾放置速度增加 {0}%", "增加{0}%圖騰設置速度"],
  ["{0}% increased Totem Placement speed", "你的图腾放置速度提高 {0}%", "增加{0}%圖騰設置速度"],
  ["{0}% increased Withered Magnitude", "死亡凋零强度提高 {0}%", "增加{0}%凋零幅度"],
  ["{0}% less Accuracy Rating", "总命中值总降 {0}%"],
  ["{0}% less Area of Effect", "总效果区域总降 {0}%"],
  ["{0}% less Armour", "护甲总降 {0}%"],
  ["{0}% less Armour, Evasion and Energy Shield", "护甲，闪避与能量护盾总降 {0}%"],
  ["{0}% less Attack Damage", "攻击伤害总降 {0}%"],
  ["{0}% less Attack Speed", "攻击速度总降 {0}%"],
  ["{0}% less Attributes", "属性总降 {0}%", "減少{0}%能力值"],
  ["{0}% less Block chance", "格挡几率总降 {0}%"],
  ["{0}% less Burning Damage", "燃烧伤害总降 {0}%"],
  ["{0}% less Cast Speed", "施法速度总降 {0}%"],
  ["{0}% less Chaos Damage", "总混沌伤害总降 {0}%"],
  ["{0}% less Cold Damage", "总冰霜伤害总降 {0}%"],
  ["{0}% less Critical Hit Chance", "暴击率总降 {0}%"],
  ["{0}% less Critical Strike Chance", "总暴击率总降 {0}%"],
  ["{0}% less Damage", "伤害总降 {0}%"],
  ["{0}% less Damage over Time", "持续性伤害总降 {0}%"],
  ["{0}% less Duration", "持续时间总降 {0}%"],
  ["{0}% less Elemental Damage", "元素伤害总降 {0}%"],
  ["{0}% less Energy Shield Recharge Rate", "能量护盾充能率总降 {0}%"],
  ["{0}% less Evasion Rating", "闪避值总降 {0}%", "{0}%更少閃避值"],
  ["{0}% less Flask Charges gained", "获得的药剂充能总降 {0}%"],
  ["{0}% less Flask Charges used", "药剂充能消耗总降 {0}%"],
  ["{0}% less Flask Effect Duration", "药剂效果持续时间总降 {0}%"],
  ["{0}% less Flask Life Recovery rate", "{0}% less Flask Life Recovery rate", "{0}%更少藥劑生命恢復率"],
  ["{0}% less Freeze Buildup", "冻结积蓄总降 {0}%"],
  ["{0}% less Ignite Magnitude", "点燃强度总降 {0}%"],
  ["{0}% less Life Recovered", "生命回复总降 {0}%"],
  ["{0}% less Life Recovery from Flasks", "药剂的生命回复效果总降 {0}%", "{0}%更少藥劑生命恢復量"],
  ["{0}% less Life Regeneration rate", "生命再生速度总降 {0}%"],
  ["{0}% less Lightning Damage", "闪电伤害总降 {0}%"],
  ["{0}% less Magnitude of Non-Damaging Ailments you inflict", "你造成的非伤害性异常状态强度总降 {0}%"],
  ["{0}% less Mana Cost of Skills", "技能的魔力消耗总降 {0}%"],
  ["{0}% less Mana Regeneration Rate", "魔力回复速度总降 {0}%"],
  ["{0}% less maximum Energy Shield", "能量护盾上限总降 {0}%"],
  ["{0}% less maximum Life", "生命上限总降 {0}%", "{0}%更少最大生命"],
  ["{0}% less maximum Mana", "魔力上限总降 {0}%", "{0}%更少最大魔力"],
  ["{0}% less Melee Physical Damage", "近战物理伤害总降 {0}%"],
  ["{0}% less Mine Throwing Speed", "地雷投掷速度总降 {0}%"],
  ["{0}% less Movement Speed", "移动速度总降 {0}%"],
  ["{0}% less Physical and Chaos Damage Taken while Sane", "理智状态下，承受的物理和混沌伤害总降 {0}%"],
  ["{0}% less Physical Damage", "物理伤害总降 {0}%"],
  ["{0}% less Skill Effect Duration", "技能效果持续时间总降 {0}%"],
  ["{0}% less Spell Critical Strike Chance", "法术暴击几率总降 {0}%", "{0}% 更少法術暴擊率"],
  ["{0}% less Spell Damage", "法术伤害总降 {0}%"],
  ["{0}% less Stun Buildup", "晕眩积蓄总降 {0}%"],
  ["{0}% more Accuracy Rating", "总命中值总增 {0}%"],
  ["{0}% more Accuracy Rating per Frenzy Charge", "每个狂怒球使命中值总增 {0}%", "每顆狂怒球有 {0}% 更多命中值"],
  ["{0}% more Area of Effect", "效果范围总增 {0}%"],
  ["{0}% more Armour", "护甲总增 {0}%"],
  ["{0}% more Armour, Evasion and Energy Shield", "护甲，闪避与能量护盾总增 {0}%"],
  ["{0}% more Attack Damage", "攻击伤害总增 {0}%"],
  ["{0}% more Attack Speed", "攻击速度总增 {0}%"],
  ["{0}% more Attributes", "属性总增 {0}%"],
  ["{0}% more Block chance", "格挡几率总增 {0}%"],
  ["{0}% more Burning Damage", "燃烧伤害总增 {0}%"],
  ["{0}% more Cast Speed", "施法速度总增 {0}%"],
  ["{0}% more Chaos Damage", "总混沌伤害总增 {0}%", "{0}% 更多混沌傷害"],
  ["{0}% more Cold Damage", "总冰霜伤害总增 {0}%", "{0}% 更多冰冷傷害"],
  ["{0}% more Critical Hit Chance", "暴击率总增 {0}%"],
  ["{0}% more Critical Strike Chance", "总暴击率总增 {0}%"],
  ["{0}% more Critical Strike Chance while Insane", "疯狂状态下，总暴击率总增 {0}%"],
  ["{0}% more Damage", "伤害总增 {0}%", "{0}% 更多傷害"],
  ["{0}% more Damage over Time", "持续性伤害总增 {0}%"],
  ["{0}% more Duration", "持续时间总增 {0}%"],
  ["{0}% more Elemental Damage", "元素伤害总增 {0}%"],
  ["{0}% more Energy Shield Recharge Rate", "能量护盾充能率总增 {0}%"],
  ["{0}% more Energy Shield Recharge Rate while on Low Energy Shield", "处于低能量护盾状态时，能量护盾充能率总增 {0}%", "你貧能量護盾狀態時擁有{0}%更多能量護盾充能率"],
  ["{0}% more Evasion Rating", "闪避值总增 {0}%"],
  ["{0}% more Flask Charges gained", "获得的药剂充能总增 {0}%"],
  ["{0}% more Flask Charges used", "药剂充能消耗总增 {0}%"],
  ["{0}% more Flask Effect Duration", "药剂效果持续时间总增 {0}%"],
  ["{0}% more Freeze Buildup", "冻结积蓄总增 {0}%"],
  ["{0}% more Global Accuracy Rating", "全局命中值总增 {0}%"],
  ["{0}% more Ignite Magnitude", "点燃强度总增 {0}%"],
  ["{0}% more Life Recovered", "生命回复总增 {0}%"],
  ["{0}% more Life Recovery from Flasks", "药剂的生命回复效果总增 {0}%"],
  ["{0}% more Lightning Damage", "闪电伤害总增 {0}%"],
  ["{0}% more Magnitude of Non-Damaging Ailments you inflict", "你造成的非伤害性异常状态强度总增 {0}%"],
  ["{0}% more Mana Cost of Skills", "技能的魔力消耗总增 {0}%"],
  ["{0}% more Mana Regeneration Rate", "魔力回复速度总增 {0}%"],
  ["{0}% more maximum Energy Shield", "能量护盾上限总增 {0}%"],
  ["{0}% more maximum Life", "生命上限总增 {0}%", "{0}%更多最大生命"],
  ["{0}% more maximum Mana", "魔力上限总增 {0}%"],
  ["{0}% more Melee Physical Damage", "近战物理伤害总增 {0}%"],
  ["{0}% more Mine Throwing Speed", "地雷投掷速度总增 {0}%"],
  ["{0}% more Movement Speed", "移动速度总增 {0}%"],
  ["{0}% more Physical Damage", "物理伤害总增 {0}%"],
  ["{0}% more Recovery if used while on Low Life", "恢复效果在低血状态下使用时总增 {0}%"],
  ["{0}% more Skill Effect Duration", "技能效果持续时间总增 {0}%"],
  ["{0}% more Spell Critical Strike Chance", "法术暴击几率总增 {0}%"],
  ["{0}% more Spell Damage", "法术伤害总增 {0}%"],
  ["{0}% more Spell Damage when on Low Life", "低血时法术伤害总增 {0}%", "貧血時有 {0}% 更多法術傷害"],
  ["{0}% more Stun Buildup", "晕眩积蓄总增 {0}%"],
  ["{0}% more Stun Buildup with Critical Hits", "暴击的晕眩累积总增 {0}%", "暴擊有{0}%更多暈眩累積"],
  ["{0}% of Armour also applies to Elemental Damage", "{0}% 的护甲同样作用于元素伤害"],
  ["{0}% of Attack Damage Leeched as Life", "攻击伤害的 {0}% 转化为生命偷取", "{0}% 攻擊傷害偷取生命"],
  ["{0}% of Attack Damage Leeched as Mana", "攻击伤害的 {0}% 转化为魔力偷取", "{0}% 攻擊傷害偷取魔力"],
  ["{0}% of Cold Damage Converted to Chaos Damage", "{0}% 的冰霜伤害转换为混沌伤害"],
  ["{0}% of Cold Damage Converted to Fire Damage", "{0}% 的冰霜伤害转化为火焰伤害"],
  ["{0}% of Cold Damage Converted to Lightning Damage", "冰霜伤害的 {0}% 转化为闪电伤害"],
  ["{0}% of Cold Damage Leeched as Life", "冰霜伤害的 {0}% 转化为生命偷取"],
  ["{0}% of Damage is taken from Mana before Life", "{0}% 的伤害优先从魔力扣除", "生命值所受的{0}%傷害由魔力扣除"],
  ["{0}% of Damage Leeched as Energy Shield", "伤害的 {0}% 转化为能量护盾偷取", "{0}% 傷害偷取能量護盾"],
  ["{0}% of Damage Leeched as Energy Shield against Frozen Enemies", "对被冰冻的敌人时，伤害的 {0}% 转化为能量护盾偷取"],
  ["{0}% of Damage Leeched as Life against Shocked Enemies", "对感电敌人造成伤害的 {0}% 转化为生命偷取"],
  ["{0}% of Damage taken from Mana before Life while affected by Clarity", "受到清晰影响时，受到伤害的 {0}% 伤害优先从魔力扣除"],
  ["{0}% of Damage taken Recouped as Life", "将所受伤害的{0}%吸纳为生命", "承受的{0}%傷害補償為生命"],
  ["{0}% of Damage taken Recouped as Mana", "将所受伤害的{0}%吸纳为魔力", "承受的{0}%傷害補償為魔力"],
  ["{0}% of Damage taken while affected by Clarity Recouped as Mana", "被清晰影响时，将承受伤害的 {0}% 吸纳为魔力"],
  ["{0}% of Elemental Damage Converted to Chaos Damage", "元素伤害的 {0}% 转化为混沌"],
  ["{0}% of Elemental Damage Converted to Cold Damage", "元素伤害的 {0}% 转化为冰霜伤害"],
  ["{0}% of Elemental Damage Converted to Fire Damage", "元素伤害的 {0}% 转化为火焰伤害"],
  ["{0}% of Elemental Damage Converted to Lightning Damage", "元素伤害的 {0}% 转化为闪电伤害"],
  ["{0}% of Fire Damage Converted to Chaos Damage", "{0}% 的火焰伤害转换为混沌伤害"],
  ["{0}% of Fire Damage Converted to Cold Damage", "火焰伤害的 {0}% 转化为冰霜伤害"],
  ["{0}% of Fire Damage Converted to Lightning Damage", "火焰伤害的 {0}% 转化为闪电伤害"],
  ["{0}% of Fire Damage Leeched as Life while affected by Anger", "受到愤怒影响时，火焰伤害的 {0}% 转化为生命偷取"],
  ["{0}% of Flask Recovery applied Instantly", "{0}% 的药剂回复量立即生效"],
  ["{0}% of Lightning Damage Converted to Chaos Damage", "{0}% 的闪电伤害转换为混沌伤害"],
  ["{0}% of Lightning Damage Converted to Chaos Damage", "闪电伤害的 {0}% 转化为混沌伤害"],
  ["{0}% of Lightning Damage Converted to Cold Damage", "{0}% 的闪电伤害转化为冰霜伤害"],
  ["{0}% of Lightning Damage Converted to Fire Damage", "{0}% 的闪电伤害转换为火焰伤害"],
  ["{0}% of Physical Attack Damage Leeched as Life", "物理攻击伤害的 {0}% 会转化为生命偷取", "{0}% 的物理攻擊傷害偷取生命"],
  ["{0}% of Physical Attack Damage Leeched as Mana", "物理攻击伤害的 {0}% 转化为魔力偷取", "{0}% 物理攻擊傷害偷取魔力"],
  ["{0}% of Physical Damage Converted to Chaos Damage", "{0}% 的物理伤害转化为混沌伤害"],
  ["{0}% of Physical Damage Converted to Cold Damage", "{0}% 的物理伤害转化为冰霜伤害"],
  ["{0}% of Physical Damage Converted to Fire Damage", "{0}% 的物理伤害转化为火焰伤害"],
  ["{0}% of Physical Damage Converted to Lightning Damage", "物理伤害的 {0}% 转化为闪电伤害"],
  ["{0}% of Physical damage dealt by your Hits causes Blood Loss", "击中时，你造成物理伤害的 {0}% 会造成失血"],
  ["{0}% of Physical Damage from Hits taken as Chaos Damage", "受到击中物理伤害的 {0}% 转化为混沌伤害"],
  ["{0}% of Physical Damage from Hits taken as Cold Damage", "受到击中物理伤害的 {0}% 转化为冰霜伤害"],
  ["{0}% of Physical Damage from Hits taken as Fire Damage", "受到击中物理伤害的 {0}% 转化为火焰伤害"],
  ["{0}% of Physical Damage from Hits taken as Lightning Damage", "受到击中物理伤害的 {0}% 转化为闪电伤害"],
  ["{0}% of Physical Damage Leeched as Life", "物理伤害的 {0}% 转化为生命偷取"],
  ["{0}% of Physical Damage Leeched as Mana", "物理伤害的 {0}% 转化为魔力偷取"],
  ["{0}% of Recovery applied Instantly", "立即回复{0}% 回复量"],
  ["{0}% reduced Accuracy Rating", "命中值降低 {0}%", "減少{0}%命中值"],
  ["{0}% reduced Action Speed", "行动速度降低 {0}%"],
  ["{0}% reduced Amount Recovered", "回复量降低 {0}%"],
  ["{0}% reduced Area of Effect", "效果区域降低 {0}%", "減少{0}%範圍效果"],
  ["{0}% reduced Armour", "护甲降低 {0}%", "減少{0}%護甲值"],
  ["{0}% reduced Armour and Energy Shield", "护甲与能量护盾降低 {0}%"],
  ["{0}% reduced Armour and Evasion", "护甲与闪避降低 {0}%"],
  ["{0}% reduced Armour, Evasion and Energy Shield", "护甲，闪避与能量护盾降低 {0}%", "減少{0}%護甲、閃避、和能量護盾"],
  ["{0}% reduced Attack and Cast Speed", "攻击和施法速度降低 {0}%"],
  ["{0}% reduced Attack Damage", "攻击伤害降低 {0}%"],
  ["{0}% reduced Attack Damage while holding a Shield", "持盾牌时造成的攻击伤害降低 {0}%"],
  ["{0}% reduced Attack Speed", "攻击速度降低 {0}%", "減少{0}%攻擊速度"],
  ["{0}% reduced Attack Speed while holding a Shield", "持盾牌时攻击速度降低 {0}%"],
  ["{0}% reduced Attack Speed with Bows", "弓类攻击的攻击速度降低 {0}%"],
  ["{0}% reduced Attack Speed with Claws", "爪类攻击的攻击速度降低 {0}%"],
  ["{0}% reduced Attack Speed with Crossbows", "战弩的攻击速度降低 {0}%", "減少{0}%十字弓攻擊速度"],
  ["{0}% reduced Attack Speed with Quarterstaves", "节杖的攻击速度降低 {0}%"],
  ["{0}% reduced Attribute Requirements", "属性需求降低 {0}%"],
  ["{0}% reduced Attributes", "所有属性降低 {0}%"],
  ["{0}% reduced Bleed Duration on you", "你受到的流血持续时间降低 {0}%", "減少 {0}% 你身上流血的持續時間"],
  ["{0}% reduced Bleeding Duration", "流血持续时间降低 {0}%"],
  ["{0}% reduced Block chance", "格挡几率降低 {0}%"],
  ["{0}% reduced Block Recovery", "格挡回复降低 {0}%"],
  ["{0}% reduced bonuses gained from Equipped Quiver", "装备箭袋获得的加成降低 {0}%"],
  ["{0}% reduced Burning Damage", "燃烧伤害降低 {0}%"],
  ["{0}% reduced Cast Speed", "施法速度降低 {0}%", "減少{0}%施法速度"],
  ["{0}% reduced Chance to Block", "格挡几率降低 {0}%"],
  ["{0}% reduced Chaos Damage", "混沌伤害降低 {0}%"],
  ["{0}% reduced Chaos Damage over Time", "持续混沌伤害降低 {0}%"],
  ["{0}% reduced Character Size", "角色体型降低 {0}%"],
  ["{0}% reduced Charge Recovery", "充能回复量降低 {0}%"],
  ["{0}% reduced Charges", "充能次数降低 {0}%"],
  ["{0}% reduced Charges gained", "获得的充能降低 {0}%"],
  ["{0}% reduced Charges per use", "每次使用消耗的充能次数降低 {0}%"],
  ["{0}% reduced Charm Effect Duration", "咒符效果的持续时间降低 {0}%"],
  ["{0}% reduced Cold Damage", "冰霜伤害降低 {0}%"],
  ["{0}% reduced Cooldown Recovery Rate", "冷却回复速度降低 {0}%"],
  ["{0}% reduced Cooldown Recovery Rate of Travel Skills", "位移技能的冷却回复率降低 {0}%"],
  ["{0}% reduced Critical Hit Chance", "暴击率降低 {0}%", "減少{0}%暴擊率"],
  ["{0}% reduced Critical Hit Chance for Attacks", "攻击暴击率降低 {0}%"],
  ["{0}% reduced Critical Hit Chance for Spells", "法术暴击率降低 {0}%"],
  ["{0}% reduced Critical Strike Chance", "暴击率降低 {0}%"],
  ["{0}% reduced Critical Strike Chance with Melee Weapons", "近战武器暴击几率降低 {0}%"],
  ["{0}% reduced Damage", "伤害降低 {0}%", "減少{0}%傷害"],
  ["{0}% reduced Damage over Time", "持续伤害降低 {0}%"],
  ["{0}% reduced Damage with Bow Skills", "弓类技能伤害降低 {0}%"],
  ["{0}% reduced Damage with Bows", "弓类伤害降低 {0}%"],
  ["{0}% reduced Damage with Maces", "锤类的伤害降低 {0}%"],
  ["{0}% reduced Damage with Quarterstaves", "节杖的伤害降低 {0}%"],
  ["{0}% reduced Damage with Spears", "战矛的伤害降低 {0}%"],
  ["{0}% reduced Defences from Equipped Shield", "从盾牌获取的防御降低 {0}%"],
  ["{0}% reduced Despair Curse Effect", "绝望的诅咒效果降低 {0}%"],
  ["{0}% reduced Dexterity", "敏捷降低 {0}%"],
  ["{0}% reduced Duration", "持续时间缩短 {0}%"],
  ["{0}% reduced Duration of Ailments on Enemies", "造成的异常状态持续时间降低 {0}%"],
  ["{0}% reduced Duration of Elemental Ailments on Enemies", "敌人受到的元素异常状态时间降低 {0}%"],
  ["{0}% reduced Duration of Elemental Ailments on You while affected by a Rare Abyss Jewel", "受到稀有深渊珠宝影响时，你受到的元素异常状态的持续时间降低 {0}%"],
  ["{0}% reduced effect", "效果降低 {0}%"],
  ["{0}% reduced Effect of Buffs granted by your Golems", "魔像的增益效果降低 {0}%"],
  ["{0}% reduced Effect of Chill on you", "你受到的冰缓效果降低 {0}%", "減少{0}%你所承受的冰緩效果"],
  ["{0}% reduced effect of Curses on you", "你受到的诅咒效果降低 {0}%", "減少{0}%你身上的詛咒效果"],
  ["{0}% reduced Effect of Curses on you during Effect", "生效期间，你受到的诅咒效果降低 {0}%"],
  ["{0}% reduced Effect of Non-Curse Auras from your Skills on Enemies", "你的技能施加给敌人的非诅咒光环效果降低 {0}%"],
  ["{0}% reduced Effect of Non-Damaging Ailments", "非伤害型异常状态效果降低 {0}%"],
  ["{0}% reduced Effect of Prefixes", "前缀效果降低 {0}%"],
  ["{0}% reduced Effect of Scorch", "灼烧效果降低 {0}%"],
  ["{0}% reduced Effect of Shock on you", "你受到的感电效果降低 {0}%", "減少{0}%你身上的感電效果"],
  ["{0}% reduced Effect of Socketed Abyss Jewels", "插槽内的深渊宝石效果降低 {0}%"],
  ["{0}% reduced effect of Socketed Augment Items", "镶嵌的增幅器物品效果降低 {0}%"],
  ["{0}% reduced effect of Socketed Items", "镶嵌的物品效果降低 {0}%"],
  ["{0}% reduced effect of Socketed Runes", "镶嵌的符文效果降低 {0}%"],
  ["{0}% reduced Effect of Suffixes", "后缀效果降低 {0}%"],
  ["{0}% reduced Elemental Damage", "元素伤害降低 {0}%"],
  ["{0}% reduced Elemental Damage with Attacks", "攻击技能的元素伤害降低 {0}%"],
  ["{0}% reduced Elemental Damage with Melee Weapons", "近战武器造成的元素伤害降低 {0}%"],
  ["{0}% reduced Enemy Stun Threshold", "敌人晕眩门槛降低 {0}%", "減少 {0}% 敵人暈眩門檻"],
  ["{0}% reduced Enemy Stun Threshold", "敌人晕眩阈值降低 {0}%", "減少 {0}% 敵人暈眩門檻"],
  ["{0}% reduced Enemy Stun Threshold during any Flask Effect", "任何药剂生效期间，敌人晕眩阈值降低 {0}%"],
  ["{0}% reduced Enemy Stun Threshold with this Weapon", "该武器使敌人晕眩阈值降低 {0}%"],
  ["{0}% reduced Energy Shield", "能量护盾降低 {0}%"],
  ["{0}% reduced Energy Shield from Equipped Focus", "装备法器的能量护盾降低 {0}%"],
  ["{0}% reduced Energy Shield Recharge Rate", "能量护盾充能率降低 {0}%", "減少{0}%能量護盾充能率"],
  ["{0}% reduced Evasion and Energy Shield", "闪避与能量护盾降低 {0}%"],
  ["{0}% reduced Evasion Rating", "闪避值 降低 {0}%"],
  ["{0}% reduced Evasion Rating if you haven't been Hit Recently", "若你近期内没有被击中，则闪避值降低 {0}%", "若你近期沒有被擊中，減少{0}%閃避值"],
  ["{0}% reduced Experience Gain of Gems", "宝石经验值获取降低 {0}%"],
  ["{0}% reduced Explicit Defence Modifier magnitudes", "外延防御词缀增幅降低 {0}%"],
  ["{0}% reduced Explicit Modifier magnitudes", "外延词缀幅度降低 {0}%"],
  ["{0}% reduced Explicit Physical Modifier magnitudes", "外延物理词缀增幅降低 {0}%"],
  ["{0}% reduced Explicit Resistance Modifier magnitudes", "外延抗性词缀增幅降低 {0}%"],
  ["{0}% reduced Fire Damage", "火焰伤害降低 {0}%"],
  ["{0}% reduced Flask Charges gained", "获得的药剂充能降低 {0}%"],
  ["{0}% reduced Flask Charges used", "药剂充能使用降低 {0}%", "減少 {0}% 藥劑充能使用"],
  ["{0}% reduced Flask Charges used", "使用的药剂充能降低 {0}%", "減少 {0}% 藥劑充能使用"],
  ["{0}% reduced Flask Effect Duration", "药剂效果的持续时间降低 {0}%"],
  ["{0}% reduced Flask Life Recovery rate", "药剂生命回复速度降低 {0}%"],
  ["{0}% reduced Flask Mana Recovery rate", "药剂魔力回复速度降低 {0}%"],
  ["{0}% reduced Freeze Buildup", "冻结积蓄值降低 {0}%"],
  ["{0}% reduced Freeze Duration on you", "你被冻结的持续时间降低 {0}%", "減少{0}%你身上的冰凍持續時間"],
  ["{0}% reduced Freeze Duration on you", "你被冰冻的持续时间降低 {0}%", "減少{0}%你身上的冰凍持續時間"],
  ["{0}% reduced Frenzy Charge Duration", "狂怒球持续时间降低 {0}%"],
  ["{0}% reduced Global Accuracy Rating", "命中值降低 {0}%"],
  ["{0}% reduced Global Armour, Evasion and Energy Shield", "全局护甲，闪避与能量护盾降低 {0}%"],
  ["{0}% reduced Global Critical Strike Chance", "全域暴击率降低 {0}%"],
  ["{0}% reduced Global Defences", "全局防御降低 {0}%"],
  ["{0}% reduced Global Physical Damage", "全局物理伤害降低 {0}%"],
  ["{0}% reduced Golem Size", "魔像体型降低 {0}%"],
  ["{0}% reduced Graftblood gained", "获得的移植物之血降低 {0}%"],
  ["{0}% reduced Ignite Duration on you", "你被点燃的持续时间缩短 {0}%", "減少 {0}% 你被點燃的持續時間"],
  ["{0}% reduced Ignite Duration on you", "你被点燃的持续时间降低 {0}%", "減少 {0}% 你被點燃的持續時間"],
  ["{0}% reduced Ignite Magnitude", "点燃强度降低 {0}%"],
  ["{0}% reduced Intelligence", "智慧降低 {0}%"],
  ["{0}% reduced Life Recovered", "生命回复降低 {0}%"],
  ["{0}% reduced Life Recovery from Flasks", "药剂的生命回复降低 {0}%"],
  ["{0}% reduced Life Regeneration rate", "生命再生率降低 {0}%", "減少{0}%生命回復率"],
  ["{0}% reduced Light Radius", "照亮范围降低 {0}%", "減少{0}%照亮範圍"],
  ["{0}% reduced Lightning Damage", "闪电伤害降低 {0}%"],
  ["{0}% reduced Magnitude of Ailments you inflict", "你造成的异常状态强度降低 {0}%"],
  ["{0}% reduced Magnitude of Non-Damaging Ailments you inflict", "你造成的非伤害性异常状态强度降低 {0}%"],
  ["{0}% reduced Mana Burn rate", "魔力燃烧速度减慢 {0}%"],
  ["{0}% reduced Mana Cost Efficiency", "魔力消耗效能降低 {0}%"],
  ["{0}% reduced Mana Cost of Attacks", "攻击的魔力消耗降低 {0}%"],
  ["{0}% reduced Mana Cost of Skills", "技能魔力消耗降低 {0}%"],
  ["{0}% reduced Mana Recovery from Flasks", "药剂的魔力回复降低 {0}%"],
  ["{0}% reduced Mana Regeneration Rate", "魔力再生率降低 {0}%"],
  ["{0}% reduced maximum Energy Shield", "能量护盾上限降低 {0}%", "減少{0}%最大能量護盾"],
  ["{0}% reduced maximum Life", "生命上限降低 {0}%", "減少{0}%最大生命"],
  ["{0}% reduced maximum Mana", "魔力上限降低 {0}%", "減少{0}%最大魔力"],
  ["{0}% reduced Melee Physical Damage", "近战物理伤害降低 {0}%"],
  ["{0}% reduced Melee Weapon Attack Speed", "近战武器攻击速度减慢 {0}%"],
  ["{0}% reduced Mine Throwing Speed", "地雷投掷速度降低 {0}%"],
  ["{0}% reduced Movement Speed", "移动速度降低 {0}%"],
  ["{0}% reduced Physical Damage", "物理伤害降低 {0}%"],
  ["{0}% reduced Presence Area of Effect", "在场范围降低 {0}%", "減少{0}%存在範圍的範圍效果"],
  ["{0}% reduced Quantity of Gold Dropped by Slain Enemies", "被击败的敌人掉落的金币数量降低 {0}%"],
  ["{0}% reduced Rarity of Items found", "物品稀有度降低 {0}%"],
  ["{0}% reduced Recovery rate", "回复速度降低 {0}%"],
  ["{0}% reduced Reservation Efficiency of Skills", "技能的保留效能降低 {0}%"],
  ["{0}% reduced Skill Effect Duration", "技能效果持续时间降低 {0}%", "減少{0}%技能效果持續時間"],
  ["{0}% reduced Skill Speed", "技能速度降低 {0}%", "減少{0}%技能速度"],
  ["{0}% reduced Slowing Potency of Debuffs on You", "你受到的异常状态的减速强度降低 {0}%", "減少{0}%你身上的減益效果緩速程度"],
  ["{0}% reduced Spell Critical Strike Chance", "法术暴击几率降低 {0}%"],
  ["{0}% reduced Spell Damage", "法术伤害降低 {0}%", "減少{0}%法術傷害"],
  ["{0}% reduced Strength", "力量降低 {0}%"],
  ["{0}% reduced Stun and Block Recovery", "晕眩和格挡回复提高 {0}%"],
  ["{0}% reduced Stun Buildup", "晕眩积蓄值降低 {0}%"],
  ["{0}% reduced Stun Buildup with Maces", "锤类的晕眩积蓄降低 {0}%"],
  ["{0}% reduced Stun Duration on Enemies", "敌人的晕眩时间降低 {0}%"],
  ["{0}% reduced Suffix Modifier magnitudes", "后缀幅度降低 {0}%"],
  ["{0}% reduced Totem Damage", "图腾伤害降低 {0}%"],
  ["{0}% reduced Totem Placement speed", "你的图腾放置速度降低 {0}%"],
  ["{0}% to all Elemental Resistances", "所有元素抗性 {0}%", "{0}%全元素抗性"],
  ["{0}% to all maximum Resistances", "{0}% 全部抗性上限"],
  ["{0}% to Chaos Resistance", "混沌抗性 {0}%", "{0}%混沌抗性"],
  ["{0}% to Chaos Resistance per Socket filled", "每个镶嵌的插槽使混沌抗性 {0}%"],
  ["{0}% to Cold and Chaos Resistances", "{0}% 冰霜与混沌抗性"],
  ["{0}% to Cold and Lightning Resistances", "{0}% 冰霜与闪电抗性"],
  ["{0}% to Cold Resistance", "冰霜抗性 {0}%"],
  ["{0}% to Critical Damage Bonus", "{0}% 暴击伤害加成"],
  ["{0}% to Critical Strike Multiplier for Spell Damage", "法术伤害的暴击伤害加成 {0}%"],
  ["{0}% to Critical Strike Multiplier while affected by Precision", "受到精准影响时，{0}% 暴击伤害加成"],
  ["{0}% to Critical Strike Multiplier with Chaos Skills", "{0}% 混沌技能暴击伤害加成"],
  ["{0}% to Critical Strike Multiplier with Cold Skills", "{0}% 冰霜技能暴击伤害加成"],
  ["{0}% to Critical Strike Multiplier with Elemental Skills", "{0}% 元素技能暴击伤害加成"],
  ["{0}% to Critical Strike Multiplier with Fire Skills", "{0}% 火焰技能暴击伤害加成"],
  ["{0}% to Critical Strike Multiplier with Lightning Skills", "{0}% 闪电技能暴击伤害加成"],
  ["{0}% to Damage over Time Multiplier while affected by Malevolence", "被怨毒光环影响时，{0}% 持续伤害加成"],
  ["{0}% to Fire and Chaos Resistances", "{0}% 火焰与混沌抗性"],
  ["{0}% to Fire and Cold Resistances", "{0}% 火焰与冰霜抗性"],
  ["{0}% to Fire and Lightning Resistances", "{0}% 火焰与闪电抗性"],
  ["{0}% to Lightning and Chaos Resistances", "{0}% 闪电与混沌抗性"],
  ["{0}% to Lightning Resistance", "闪电抗性 {0}%"],
  ["{0}% to maximum Chance to Block Attack Damage", "攻击伤害格挡率上限 {0}%"],
  ["{0}% to maximum Chance to Block Spell Damage", "法术伤害格挡率上限 {0}%"],
  ["{0}% to Maximum Quality", "品质上限 {0}%"],
  ["{0}% to Melee Critical Strike Multiplier", "{0}% 近战攻击暴击伤害加成"],
  ["{0}% to Quality of all Skills", "所有技能品质 {0}%"],
  ["{0}% to Quality of Socketed Support Gems", "此物品上装备的辅助技能石品质 {0}%"],
  ["+{0} metres to Melee Strike Range", "近战打击范围 +{0} 米", "+{0} 米近戰打擊距離"],
  ["+{0} to Accuracy Rating", "+{0} 命中值", "+{0} 命中值"],
  ["+{0} to All Attributes", "+{0} 全属性", "+{0}點全部能力值"],
  ["+{0} to Armour", "+{0} 护甲", "+{0}護甲值"],
  ["+{0} to Dexterity", "+{0} 敏捷", "+{0} 敏捷"],
  ["+{0} to Dexterity and Intelligence", "+{0} 敏捷和智慧", "增加 +{0} 敏捷與智慧"],
  ["+{0} to Evasion Rating", "+{0} 点闪避值", "+{0}閃避值"],
  ["+{0} to Intelligence", "+{0} 智慧", "+{0} 智慧"],
  ["+{0} to Level of all Chaos Skills", "所有混沌技能等级 +{0}", "+{0}全部混沌技能等級"],
  ["+{0} to Level of all Cold Skills", "所有冰霜技能等级 +{0}", "+{0}全部冰冷技能等級"],
  ["+{0} to Level of all Curse Skill Gems", "所有诅咒主动技能石等级增加 +{0}", "全部詛咒技能寶石等級+{0}"],
  ["+{0} to Maximum Endurance Charges", "耐力球数量上限 +{0}", "+{0} 最大耐力球數量"],
  ["+{0} to maximum Energy Shield", "+{0} 最大能量护盾", "+{0} 最大能量護盾"],
  ["+{0} to Maximum Frenzy Charges", "狂怒球数量上限 +{0}", "+{0} 最大狂怒球數量"],
  ["+{0} to maximum Life", "+{0} 最大生命", "+{0} 最大生命"],
  ["+{0} to maximum Mana", "+{0} 最大魔力", "+{0} 最大魔力"],
  ["+{0} to maximum number of Summoned Golems", "召唤魔像的数量上限 +{0}", "+{0} 魔像最大上限"],
  ["+{0} to Maximum Power Charges", "暴击球数量上限 +{0}", "+{0} 最大暴擊球數量"],
  ["+{0} to Maximum Rage", "怒火上限 +{0}", "+{0}層最大盛怒"],
  ["+{0} to Minimum Endurance Charges", "耐力球数量下限 +{0}", "+{0} 最小耐力球"],
  ["+{0} to Minimum Frenzy Charges", "狂怒球数量下限 +{0}", "+{0} 最小狂怒球"],
  ["+{0} to Minimum Power Charges", "暴击球数量下限 +{0}", "+{0} 最小暴擊球"],
  ["+{0} to Spirit", "+{0} 精魂", "+{0}精魂"],
  ["+{0} to Strength", "+{0} 力量", "+{0} 力量"],
  ["+{0} to Strength and Dexterity", "+{0} 力量和敏捷", "+{0}點力量與敏捷"],
  ["+{0} to Strength and Intelligence", "+{0} 力量和智慧", "增加 +{0} 力量與智慧"],
  ["+{0}% Chance to Block Attack Damage", "+{0}% 攻击伤害格挡几率", "+{0}% 攻擊傷害格擋率"],
  ["+{0}% Chance to Block Attack Damage if you've dealt a Critical Strike Recently", "若你近期内打出过暴击，则攻击伤害格挡几率 +{0}%", "若你近期有造成暴擊，+{0}% 攻擊傷害格擋率"],
  ["+{0}% Chance to Block Attack Damage while holding a Shield", "攻击伤害格挡率在持盾牌时 +{0}%", "持盾時 +{0}% 攻擊傷害格擋率"],
  ["+{0}% Chance to Block Attack Damage while wielding a Staff", "持长杖时攻击伤害格挡几率 +{0}%", "持長杖時 +{0}% 攻擊傷害格擋率"],
  ["+{0}% Chance to Block Spell Damage while holding a Shield", "持盾时法术伤害格挡几率 +{0}%", "持盾時 +{0}% 法術傷害格擋率"],
  ["+{0}% chance to Suppress Spell Damage", "法术伤害压制率 +{0}%", "+{0}% 壓抑法術傷害率"],
  ["+{0}% of Armour also applies to Elemental Damage", "+{0}% 的护甲同样作用于元素伤害", "+{0}%的護甲值也會套用至元素傷害"],
  ["+{0}% Surpassing chance to fire an additional Arrow", "+{0}% 的溢出几率发射一支额外箭矢", "+{0}%滿溢機率發射額外一枚箭矢"],
  ["+{0}% Surpassing chance to fire an additional Projectile", "+{0}% 的溢出几率发射一个额外投射物", "+{0}%滿溢機率發射一發額外投射物"],
  ["+{0}% to all Elemental Resistances", "+{0}% 所有元素抗性", "+{0}% 全部元素抗性"],
  ["+{0}% to all maximum Elemental Resistances", "+{0}% 元素抗性上限", "+{0}% 全部最大元素抗性"],
  ["+{0}% to Chaos Damage over Time Multiplier", "+{0}% 混沌持续伤害加成", "+{0}% 混沌持續傷害加成"],
  ["+{0}% to Chaos Resistance", "+{0}% 混沌抗性", "+{0}% 混沌抗性"],
  ["+{0}% to Cold Damage over Time Multiplier", "+{0}% 冰霜持续伤害加成", "+{0}% 冰冷持續傷害加成"],
  ["+{0}% to Cold Resistance", "冰霜抗性 +{0}%", "+{0}%冰冷抗性"],
  ["+{0}% to Cold Resistance", "+{0}% 冰霜抗性", "+{0}%冰冷抗性"],
  ["+{0}% to Critical Strike Chance", "暴击几率提高 +{0}%", "+{0}% 暴擊率"],
  ["+{0}% to Critical Strike Multiplier", "+{0}% 攻击和法术暴击伤害加成", "+{0}% 基礎暴擊加成"],
  ["+{0}% to Critical Strike Multiplier for Spell Damage", "法术伤害的暴击伤害加成 +{0}%", "+{0}% 法術傷害的暴擊加成"],
  ["+{0}% to Critical Strike Multiplier per Power Charge", "每个暴击球 +{0}% 暴击伤害加成", "每個暴擊球 +{0}% 暴擊加成"],
  ["+{0}% to Critical Strike Multiplier with Lightning Skills", "+{0}% 闪电技能暴击伤害加成", "+{0}% 閃電技能暴擊加成"],
  ["+{0}% to Damage over Time Multiplier", "+{0}% 持续伤害加成", "+{0}% 持續傷害加成"],
  ["+{0}% to Fire Damage over Time Multiplier", "+{0}% 火焰持续伤害加成", "+{0}% 火焰持續傷害加成"],
  ["+{0}% to Fire Resistance", "+{0}% 火焰抗性", "+{0}%火焰抗性"],
  ["+{0}% to Lightning Resistance", "闪电抗性 +{0}%", "+{0}%閃電抗性"],
  ["+{0}% to Lightning Resistance", "+{0}% 闪电抗性", "+{0}%閃電抗性"],
  ["+{0}% to maximum Chance to Block Attack Damage", "+{0}% 攻击伤害格挡几率上限", "+{0}% 最大攻擊傷害格擋率"],
  ["+{0}% to maximum Chance to Block Spell Damage", "+{0}% 法术伤害格挡几率上限", "+{0}% 最大法術傷害格擋率"],
  ["+{0}% to Maximum Chaos Resistance", "+{0}% 混沌抗性上限", "+{0}%最大混沌抗性"],
  ["+{0}% to maximum Cold Resistance", "+{0}% 冰霜抗性上限", "+{0}% 最大冰冷抗性"],
  ["+{0}% to maximum Fire Resistance", "+{0}% 火焰抗性上限", "+{0}% 最大火焰抗性"],
  ["+{0}% to maximum Lightning Resistance", "+{0}% 闪电抗性上限", "+{0}% 最大閃電抗性"],
  ["+{0}% to Melee Critical Strike Multiplier", "+{0}% 近战攻击暴击伤害加成", "+{0}% 近戰暴擊加成"],
  ["+{0}% to Physical Damage over Time Multiplier", "+{0}% 物理持续伤害加成", "+{0}% 物理持續傷害加成"],
  ["+{0}% to Quality of all Skills", "所有技能品质 +{0}%", "+{0}%至全部技能的品質"],
  ["Added Small Passive Skills also grant: Regenerate {0}% of Life per Second", "增加的小天赋还获得：每秒再生 {0}% 生命"],
  ["Added Small Passive Skills grant Nothing", "增加的小天赋无效果"],
  ["Added Small Passive Skills have {0}% increased Effect", "增加的小天赋效果提高 {0}%"],
  ["Adds {0} Jewel Socket Passive Skills", "增加 {0} 个珠宝插槽天赋"],
  ["Adds {0} Passive Skills", "增加 {0} 个天赋技能"],
  ["Adds {0} Small Passive Skills which grant nothing", "增加 {0} 个无特殊效果的小天赋"],
  ["Adds {0} to {1} Chaos damage", "该装备附加 {0} - {1} 基础混沌伤害"],
  ["Adds {0} to {1} Chaos Damage to Attacks per {2} Strength", "每 {2} 点力量都使攻击附加 {0} 到 {1} 点混沌伤害"],
  ["Adds {0} to {1} Cold Damage", "附加 {0} - {1} 基础冰霜伤害"],
  ["Adds {0} to {1} Cold damage to Attacks", "攻击附加 {0} - {1} 基础冰霜伤害"],
  ["Adds {0} to {1} Cold Damage to Spells and Attacks", "攻击和法术附加 {0} - {1} 基础冰霜伤害"],
  ["Adds {0} to {1} Cold Damage to Spells per Power Charge", "每个暴击球为法术附加 {0} - {1} 基础冰霜伤害"],
  ["Adds {0} to {1} Fire Damage", "附加 {0} - {1} 基础火焰伤害"],
  ["Adds {0} to {1} Fire Damage if you've Blocked Recently", "若你近期内有格挡，则附加 {0} - {1} 基础火焰伤害"],
  ["Adds {0} to {1} Fire damage to Attacks", "攻击附加 {0} - {1} 基础火焰伤害"],
  ["Adds {0} to {1} Fire Damage to Spells", "给法术附加 {0} 到 {1} 点火焰伤害"],
  ["Adds {0} to {1} Fire Damage to Spells and Attacks", "攻击和法术附加 {0} - {1} 基础火焰伤害"],
  ["Adds {0} to {1} Lightning Damage", "附加 {0} - {1} 基础闪电伤害"],
  ["Adds {0} to {1} Lightning damage to Attacks", "攻击附加 {0} - {1} 基础闪电伤害", "攻擊附加{0}至{1}閃電傷害"],
  ["Adds {0} to {1} Lightning Damage to Spells", "法术附加 {0} - {1} 闪电伤害"],
  ["Adds {0} to {1} Lightning Damage to Spells and Attacks", "攻击和法术附加 {0} - {1} 基础闪电伤害"],
  ["Adds {0} to {1} Physical Damage", "附加 {0} - {1} 基础物理伤害"],
  ["Adds {0} to {1} Physical Damage to Attacks", "攻击附加 {0} - {1} 物理伤害"],
  ["Adds {0} to {1} Physical Damage to Attacks with this Weapon per {2} Player Levels", "玩家等级每提高 {2} 级，该武器攻击时便附加 {0} - {1} 物理伤害"],
  ["All Damage from Critical Strikes can apply Lightning Ailments during effect", "效果持续期间，暴击造成的全部伤害可以施加闪电异常状态"],
  ["All Mage's Legacies have {0}% increased effect per duplicate Mage's Legacy you have", "你每拥有一个重复的法师遗产，所有法师遗产效果提高 {0}%"],
  ["Allies in your Presence deal {0} to {1} added Attack Cold Damage", "在场的友军附加 {0} - {1} 攻击冰霜伤害"],
  ["Allies in your Presence deal {0}% increased Damage", "在场的友军造成的伤害提高 {0}%", "增加{0}%處於你存在範圍中的友方所造成的傷害"],
  ["Allies in your Presence Gain {0}% of Damage as Extra Fire Damage", "在场的友军获得相当于伤害 {0}% 的额外火焰伤害"],
  ["Allies in your Presence have {0}% increased Attack Speed", "在场的友军的攻击速度提高 {0}%", "處於你存在範圍中的友方增加{0}%攻擊速度"],
  ["Allies in your Presence have {0}% increased Cast Speed", "在场的友军的施法速度提高 {0}%", "處於你存在範圍中的友方增加{0}%施法速度"],
  ["Allies in your Presence have {0}% increased Critical Hit Chance", "在场的友军的暴击几率提高 {0}%", "處於你存在範圍中的友方增加{0}%暴擊率"],
  ["Allies in your Presence have +{0} to Accuracy Rating", "在场的友军的命中值 +{0}", "處於你存在範圍中的友方命中值+{0}"],
  ["Allies in your Presence Regenerate {0}% of their Maximum Life per second", "在场的友军每秒再生生命上限 {0}% 的生命"],
  ["Allocated Small Passive Skills in Radius grant nothing", "范围内配置的小天赋点技能不会提供任何加成"],
  ["Allocates {0} Sinister Jewel sockets", "配置 {0} 个恶劣之珠宝插槽"],
  ["Also grants {0} Guard", "同时获得 {0} 防卫"],
  ["Archon recovery period expires {0}% faster", "执政官间隔期的消减速度加快 {0}%", "統治者增益效果恢復期加快{0}%"],
  ["Armour from Equipped Body Armour is doubled", "装备身体护甲的护甲翻倍"],
  ["Attacks have {0}% chance to cause Bleeding", "攻击有 {0}% 的几率导致流血", "攻擊有 {0}% 機率造成流血"],
  ["Aura Skills have {0}% increased Magnitudes", "光环技能的强度提高 {0}%", "光環技能增加{0}%幅度"],
  ["Aura Skills other than Clarity are Disabled", "禁用除清晰之外的其他光环技能"],
  ["Aura Skills other than Pride are Disabled", "禁用除尊严之外的其他光环技能"],
  ["Auras from your Skills have {0}% increased Effect on you", "你的技能光环对你的效果提高 {0}%"],
  ["Battlemage", "战斗法师", "戰法"],
  ["Bleeding cannot be inflicted on you", "免疫流血", "流血不會對你造成影響"],
  ["Bleeding Enemies you Kill Explode, dealing {0}% of their Maximum Life as Physical Damage", "击败流血的敌人时产生爆炸，造成等同其 {0}% 最大生命的物理伤害"],
  ["Blind enemies on Hit", "击中后使敌人致盲", "擊中敵人時致盲"],
  ["Blind enemies on Hit", "击中时致盲敌人", "擊中敵人時致盲"],
  ["Bolts fired by Crossbow Attacks have {0}% chance to not", "若你近期内装填过弹药则获得"],
  ["Bow Attacks fire an additional Arrow", "弓类攻击发射一支额外箭矢"],
  ["Bow Attacks have Culling Strike", "弓类攻击具有终结效果", "弓攻擊具有撲殺效果"],
  ["Break Armour on Critical Hit with Spells equal to {0}% of Physical Damage dealt", "法术暴击会粉碎护甲，相当于造成物理伤害的 {0}%", "法術暴擊時，破壞等同於{0}%造成的物理傷害的護甲"],
  ["Can Allocate Passive Skills from the Mercenary's starting point", "可以从佣兵的起点配置天赋技能"],
  ["Can be Anointed", "可以涂油"],
  ["Can have up to {0} Crafted Modifiers", "可以最多拥有 {0} 个工艺属性"],
  ["Can roll Chronomancy modifiers", "可以重置塑时术师词缀"],
  ["Can roll Destruction modifiers", "可以选取毁灭词缀"],
  ["Can roll Marksman modifiers", "可以重置神射手词缀"],
  ["Cannot be Ignited", "无法被点燃"],
  ["Cannot be Poisoned", "不会中毒", "不能被中毒"],
  ["Cannot deal non-Chaos Damage", "不能造成非混沌伤害"],
  ["Cannot have Minions other than Summoned Golems", "不能拥有除召唤魔像之外的其他召唤生物"],
  ["Cannot roll Caster Modifiers", "不能附加法术相关属性修正"],
  ["Carved to glorify {0} new faithful converted by High Templar Dominus", "赞美 {0} 名被神主多米纳斯转化的新信徒"],
  ["Causes {0}% increased Stun Buildup", "造成的晕眩积蓄值提高 {0}%"],
  ["Chance to Block Damage is Lucky", "格挡伤害的几率特别幸运"],
  ["Chance to Block is Lucky", "格挡几率特别幸运"],
  ["Chance to Block Spell Damage is Unlucky", "格挡法术伤害的几率会特别不幸"],
  ["Channelling Skills have {0} to Total Mana Cost", "吟唱技能的总魔力消耗 {0}"],
  ["Chaos Damage from Fire Spells Contributes to Flammability and Ignite Magnitudes", "火焰法术的混沌伤害作用于易燃和点燃强度", "來自火焰法術的混沌傷害會貢獻至易燃和點燃幅度"],
  ["Chaos Damage taken does not bypass Energy Shield during effect", "效果期间受到的混沌伤害无法穿透能量护盾"],
  ["Commanded leadership over {0} warriors under Akoya", "获得阿克雅麾下 {0} 名武士的领导权"],
  ["Commanded leadership over {0} warriors under Kaom", "获得冈姆麾下 {0} 名武士的领导权"],
  ["Commanded leadership over {0} warriors under Rakiata", "获得拉凯尔塔麾下 {0} 名武士的领导权"],
  ["Commissioned {0} coins to commemorate Caspiro", "用 {0} 枚金币纪念卡斯皮罗"],
  ["Companions deal {0}% increased Damage", "伙伴的伤害提高 {0}%", "增加{0}%盟友造成的傷害"],
  ["Companions deal {0}% increased damage against Immobilised enemies", "伙伴对不可移动敌人的伤害提高 {0}%", "增加{0}%盟友對受禁錮的敵人造成的傷害"],
  ["Companions have {0}% increased Area of Effect", "伙伴的效果范围提高 {0}%", "增加{0}%盟友的範圍效果"],
  ["Companions have {0}% increased Attack Speed", "伙伴的攻击速度提高 {0}%", "增加{0}%盟友的攻擊速度"],
  ["Companions have {0}% increased maximum Life", "伙伴的生命上限提高 {0}%", "增加{0}%盟友的最大生命"],
  ["Companions have {0}% increased Movement Speed", "伙伴的移动速度提高 {0}%", "增加{0}%盟友移動速度"],
  ["Companions have +{0}% to all Elemental Resistances", "伙伴的所有元素抗性 +{0}%", "盟友具有+{0}%全元素抗性"],
  ["Companions have +{0}% to Chaos Resistance", "伙伴的混沌抗性 +{0}%", "盟友具有+{0}%混沌抗性"],
  ["Consecrated Ground created by this Flask has Tripled Radius", "该药剂产生三倍范围的奉献地面"],
  ["Consecrated Ground created during Effect applies {0}% increased Damage taken to Enemies", "生效期间产生的奉献地面使敌人承受的伤害提高 {0}%"],
  ["contributes to Flammability and Ignite Magnitudes", "易燃和点燃强度", "會貢獻至易燃和點燃幅度"],
  ["Corrupted Blood cannot be inflicted on you", "腐化之血无法施加于你"],
  ["Corrupted Soul", "腐化的灵魂"],
  ["Count as having maximum number of Endurance Charges", "视作拥有最大数量的耐力球"],
  ["Count as having maximum number of Power Charges", "视作拥有最大数量的暴击球"],
  ["Creates a Smoke Cloud on Use", "使用时产生一片烟雾"],
  ["Creates Consecrated Ground on Use", "使用时产生奉献地面"],
  ["Creates Ignited Ground for {1} seconds when used, Igniting enemies as though dealing Fire damage equal to {0}% of your maximum Life", "使用时造成持续 {1} 秒的燃烧地面，地面点燃敌人时造成等同你生命上限 {0}% 的火焰伤害"],
  ["Critical Strikes have Culling Strike", "暴击拥有终结能力", "你的暴擊擁有撲殺能力"],
  ["Critical Strikes have Culling Strike", "暴击具有终结效果", "你的暴擊擁有撲殺能力"],
  ["Culling Strike", "终结", "撲殺"],
  ["Culling Strike against Beasts while your Companion is in your Presence", "当你的伙伴在场时，对野兽有终结效果", "當你的盟友位於你的存在範圍內，你對野獸造成撲殺"],
  ["Culling Strike against Enemies you Mark", "对被你印记的敌人具有终结", "撲殺你標上印記的敵人"],
  ["Culling Strike against Marked Enemy", "终结被标记的敌人", "對被印記的敵人有撲殺"],
  ["Curse Enemies with Temporal Chains on Hit", "击中时用时空锁链诅咒敌人"],
  ["Damage Penetrates {0}% Chaos Resistance", "伤害穿透 {0}% 混沌抗性", "傷害穿透 {0}% 混沌抗性"],
  ["Damage Penetrates {0}% Cold Resistance", "伤害穿透 {0}% 冰霜抗性", "傷害穿透{0}%冰冷抗性"],
  ["Damage Penetrates {0}% Elemental Resistances", "伤害穿透 {0}% 元素抗性", "傷害穿透{0}%元素抗性"],
  ["Damage Penetrates {0}% Fire Resistance", "伤害穿透 {0}% 火焰抗性", "傷害穿透{0}%火焰抗性"],
  ["Damage Penetrates {0}% Lightning Resistance", "伤害穿透 {0}% 的闪电抗性", "傷害穿透{0}%閃電抗性"],
  ["Damaging Ailments deal damage {0}% faster", "伤害型异常状态生效速度加快 {0}%", "傷害型異常狀態造成傷害加速 {0}%"],
  ["Deal no Elemental Damage", "无法造成元素伤害"],
  ["Defend with {0}% of Armour during effect", "效果期间以 {0}% 的护甲防御"],
  ["Denoted service of {0} dekhara in the akhara of Asenath", "在安赛娜丝的阿卡拉中指派 {0} 名德卡拉的服务"],
  ["Denoted service of {0} dekhara in the akhara of Balbala", "在巴巴拉的阿卡拉中指派 {0} 名德卡拉的服务"],
  ["Destroys all Augment Sockets on the item to create a Jewel Socket", "摧毁该物品上的所有增幅器插槽，以生成一个珠宝插槽"],
  ["Drops Scorched Ground while moving, lasting {0} seconds", "移动时留下烧灼地面，持续 {0} 秒"],
  ["Each Arrow fired is a Crescendo, Splinter, Reversing, Diamond, Covetous, or Blunt Arrow", "每支射出的箭都是渐强、裂片、回转、金刚、贪婪或钝击箭矢"],
  ["Effect does not Queue", "效果不会堆叠"],
  ["Effect is not removed when Unreserved Mana is Filled", "未保留的魔力全满时不移除效果"],
  ["Effects of Consecrated Ground you create Linger for {0} seconds", "你产生的奉献地面效果延续 {0} 秒", "你製造的奉獻地面效果多留存 {0} 秒"],
  ["Effects of Profane Ground you create Linger for {0} seconds", "你创造的渎神地面效果延续 {0} 秒"],
  ["Elemental Resistances are capped by your highest Maximum Elemental Resistance instead", "元素抗性被你最高的元素抗性上限封顶"],
  ["Elemental Resistances cannot be Penetrated", "元素抗性无法被穿透"],
  ["Empowered Attacks have {0}% increased Stun Buildup", "被强化攻击的晕眩积蓄值提高 {0}%", "增加{0}%強化攻擊的暈眩累積"],
  ["Enemies Ignited by you during Effect have Malediction", "生效期间，被你点燃的敌人的敌人受到恶语术影响"],
  ["Enemies Ignited by you during Effect take {0}% increased Damage", "生效期间，被你点燃的敌人承受的伤害提高 {0}%"],
  ["Enemies in your Presence are Blinded", "在场的敌人被致盲"],
  ["Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance", "在场的敌人根据最低的抗性抵抗元素伤害"],
  ["Enemies Killed by your Hits are destroyed while Insane", "疯狂状态下，被你的击中击败的敌人会被毁灭"],
  ["Enemies Taunted by you take {0}% increased Damage", "被你嘲讽的敌人受到的伤害提高 {0}%", "受到你嘲諷的敵人增加 {0}% 承受的傷害"],
  ["Enemies Taunted by you take {0}% increased Damage", "受到你嘲讽的敌人所承受的伤害提高 {0}%", "受到你嘲諷的敵人增加 {0}% 承受的傷害"],
  ["Enemies you Kill during Effect have a {0}% chance to Explode, dealing a tenth of their maximum Life as Damage of a Random Element", "生效期间，被你击败的敌人有 {0}% 几率爆炸，造成其生命上限十分之一的随机元素伤害"],
  ["Enemies you kill have a {0}% chance to explode, dealing a tenth of their maximum Life as Physical damage", "被你击败的敌人有 {0}% 的几率爆炸，造成等同该敌人生命上限十分之一的物理伤害"],
  ["Enemies you Kill while using Pride have {0}% chance to Explode, dealing a tenth of their maximum Life as Physical Damage", "使用尊严时消灭的敌人有{0}%的几率爆炸，造成相当于生命上限十分之一的物理伤害"],
  ["Energy Shield Recharge starts on use", "使用时开始能量护盾充能"],
  ["Every {0} seconds you gain Elemental Overload for {1} seconds", "每 {0} 秒获得一次元素超载，持续 {1} 秒"],
  ["Extra gore", "更明显打击效果"],
  ["Flasks applied to you have {0}% increased Effect", "你身上的药剂效果提高 {0}%", "作用於你的藥劑增加 {0}% 效果"],
  ["Flasks gain {0} charges per Second", "药剂每秒获得 {0} 次充能"],
  ["Gain {0} Charges when you are Hit by an Enemy", "你被敌人击中时获得 {0} 次充能"],
  ["Gain {0} Endurance Charge every second if you've been Hit Recently", "若你近期被击中，则每秒获得 {0} 个耐力球", "若你近期被擊中，每秒獲得 {0} 顆耐力球"],
  ["Gain {0} Energy Shield per Enemy Hit while affected by Discipline", "受纪律影响时每击中一名敌人获得{0}点能量护盾"],
  ["Gain {0} Energy Shield per Enemy Killed", "每击败一名敌人获得{0}点能量护盾", "每個被擊殺的敵人，獲得 {0} 能量護盾"],
  ["Gain {0} Life per Enemy Killed", "每击败一名敌人获得{0}点生命", "每個被擊殺的敵人，獲得 {0} 生命"],
  ["Gain {0} Life per Enemy Killed", "每击败一名敌人获得 {0} 点生命", "每個被擊殺的敵人，獲得 {0} 生命"],
  ["Gain {0} Mana per Enemy Killed", "每击败一名敌人获得{0}点魔力", "每個被擊殺的敵人，獲得 {0} 魔力"],
  ["Gain {0} Mana per Enemy Killed", "每击败一名敌人获得 {0} 点魔力", "每個被擊殺的敵人，獲得 {0} 魔力"],
  ["Gain {0} Rage on Melee Hit", "近战击中时获得 {0} 点怒火", "近戰擊中時，獲得{0}層盛怒"],
  ["Gain {0} Rage on Melee Hit", "近战击中时获得 {0} 怒火", "近戰擊中時，獲得{0}層盛怒"],
  ["Gain {0}% of Cold Damage as Extra Chaos Damage", "获得额外混沌伤害， 其数值等同于冰霜伤害的 {0}%"],
  ["Gain {0}% of Cold Damage as Extra Fire Damage", "获得额外火焰伤害， 其数值等同于冰霜伤害的 {0}%", "獲得 {0}% 冰冷傷害的火焰傷害"],
  ["Gain {0}% of Cold Damage as Extra Fire Damage against Frozen Enemies", "击中冻结的敌人获得等同于 {0}% 冰霜伤害的额外火焰伤害", "針對冰凍的敵人時，獲得等同於{0}%冰冷傷害的額外火焰傷害"],
  ["Gain {0}% of Cold Damage as Extra Lightning Damage", "获得相当于冰霜伤害 {0}% 的额外闪电伤害", "獲得等同於{0}%冰冷傷害的額外閃電傷害"],
  ["Gain {0}% of Cold Damage as Extra Physical Damage", "获得相当于冰霜伤害 {0}% 的额外物理伤害"],
  ["Gain {0}% of Damage as Extra Chaos Damage", "获得相当于伤害 {0}% 的额外混沌伤害", "獲得等同於傷害{0}%的額外混沌傷害"],
  ["Gain {0}% of Damage as Extra Cold Damage", "获得相当于伤害 {0}% 的额外冰霜伤害", "獲得等同於傷害{0}%的額外冰冷傷害"],
  ["Gain {0}% of Damage as Extra Damage of all Elements", "获得相当于伤害 {0}% 的所有元素额外伤害"],
  ["Gain {0}% of Damage as Extra Fire Damage", "获得相当于伤害 {0}% 的额外火焰伤害", "獲得等同於傷害{0}%的額外火焰傷害"],
  ["Gain {0}% of Damage as Extra Lightning Damage", "获得相当于伤害 {0}% 的额外闪电伤害", "獲得等同於傷害{0}%的額外閃電傷害"],
  ["Gain {0}% of Damage as Extra Physical Damage", "获得相当于伤害 {0}% 的额外物理伤害", "獲得等同於傷害{0}%的額外物理傷害"],
  ["Gain {0}% of Elemental Damage as Extra Chaos Damage", "获得额外混沌伤害，其数值等同于元素伤害的 {0}%"],
  ["Gain {0}% of Elemental Damage as Extra Cold Damage", "获得相当于元素伤害 {0}% 的额外冰霜伤害", "獲得等同於{0}%元素傷害的額外冰冷傷害"],
  ["Gain {0}% of Elemental Damage as Extra Fire Damage", "获得相当于元素伤害 {0}% 的额外火焰伤害", "獲得等同於{0}%元素傷害的額外火焰傷害"],
  ["Gain {0}% of Elemental Damage as Extra Lightning Damage", "获得相当于元素伤害 {0}% 的额外闪电伤害", "獲得等同於{0}%元素傷害的額外閃電傷害"],
  ["Gain {0}% of Fire Damage as Extra Chaos Damage", "获得额外混沌伤害， 其数值等同于火焰伤害的 {0}%", "附加 {0}% 火焰傷害的混沌傷害"],
  ["Gain {0}% of Fire Damage as Extra Lightning Damage", "获得相当于火焰伤害 {0}% 的额外闪电伤害"],
  ["Gain {0}% of Fire Damage as Extra Physical Damage", "获得相当于火焰伤害 {0}% 的额外物理伤害"],
  ["Gain {0}% of Lightning Damage as Extra Chaos Damage", "获得额外混沌伤害， 其数值等同于闪电伤害的 {0}%"],
  ["Gain {0}% of Lightning Damage as Extra Cold Damage", "获得额外冰霜伤害， 其数值等同于闪电伤害的 {0}%", "獲得等同於{0}%閃電傷害的額外冰冷傷害"],
  ["Gain {0}% of Lightning Damage as Extra Fire Damage", "获得额外火焰伤害， 其数值等同于闪电伤害的 {0}%"],
  ["Gain {0}% of Lightning Damage as Extra Physical Damage", "获得相当于闪电伤害 {0}% 的额外物理伤害"],
  ["Gain {0}% of maximum Mana as Extra maximum Energy Shield", "获得等同 {0}% 魔力的额外能量护盾", "獲得等同 {0}% 魔力的額外能量護盾"],
  ["Gain {0}% of maximum Mana as Extra maximum Energy Shield", "获得等同魔力上限 {0}% 的额外能量护盾", "獲得等同 {0}% 魔力的額外能量護盾"],
  ["Gain {0}% of Physical Damage as Extra Chaos Damage", "获得额外混沌伤害，其数值等同于物理伤害的 {0}%", "獲得等同於{0}%物理傷害的額外混沌傷害"],
  ["Gain {0}% of Physical Damage as Extra Cold Damage", "获得额外冰霜伤害， 其数值等同于物理伤害的 {0}%", "獲得 {0}% 物理傷害的冰冷傷害"],
  ["Gain {0}% of Physical Damage as Extra Cold Damage against Shocked Enemies", "攻击感电敌人会获得额外冰霜伤害，相当于物理伤害的 {0}%", "對於受感電敵人，獲得等同於物理傷害{0}%的額外冰冷傷害"],
  ["Gain {0}% of Physical Damage as Extra Fire Damage", "获得额外火焰伤害， 其数值等同于物理伤害的 {0}%", "獲得 {0}% 物理傷害的火焰傷害"],
  ["Gain {0}% of Physical Damage as Extra Lightning Damage", "获得额外闪电伤害， 其数值等同于物理伤害的 {0}%", "獲得 {0}% 物理傷害的閃電傷害"],
  ["Gain a Divine Charge on Hit", "击中时获得神圣球"],
  ["Gain a Frenzy Charge every {0} seconds", "每 {0} 秒获得一个狂怒球"],
  ["Gain a Frenzy Charge on reaching Maximum Power Charges", "暴击球达到上限时，获得 1 个狂怒球"],
  ["Gain a Power Charge after Spending a total of {0} Mana", "总计消耗 {0} 点魔力后可以获得 1 个暴击球"],
  ["Gain Accuracy Rating equal to your Strength", "获得等同于你力量数值的命中值", "獲得等同於你的力量的命中值"],
  ["Gain additional Ailment Threshold equal to {0}% of maximum Energy Shield", "获得额外异常状态阈值，相当于能量护盾上限的 {0}%", "獲得等同於最大能量護盾{0}%的額外異常狀態門檻"],
  ["Gain additional Stun Threshold equal to {0}% of maximum Energy Shield", "获得相当于能量护盾上限 {0}% 的晕眩阈值", "獲得等同於最大能量護盾{0}%的額外暈眩門檻"],
  ["Gain Adrenaline for {0} seconds on Kill", "击败敌人时能获得肾上腺素，持续{0}秒"],
  ["Gain Arcane Surge when you use a Movement Skill", "你使用位移技能时获得秘术增强"],
  ["Gain Deflection Rating equal to {0}% of Evasion Rating", "获得相当于闪避值 {0}% 的偏转值", "獲得等同{0}%閃避值的偏斜值"],
  ["Gains {0} Charges per Second", "每秒获得 {0} 次充能"],
  ["Gains no Charges during Effect", "生效期间不可充能"],
  ["Golems Deal {0}% less Damage", "魔像的伤害总降 {0}%"],
  ["Golems have {0}% increased Attack and Cast Speed", "魔像的攻击和施法速度提高 {0}%"],
  ["Golems have {0}% increased Maximum Life", "魔像的最大生命提高 {0}%", "增加魔像 {0}% 最大生命"],
  ["Golems have {0}% increased Maximum Life", "魔像的生命上限提高 {0}%", "增加魔像 {0}% 最大生命"],
  ["Golems have {0}% increased Movement Speed", "魔像移动速度提高 {0}%"],
  ["Golems have {0}% less Life", "魔像的生命总降 {0}%"],
  ["Grace has {0}% increased Aura Effect", "优雅的光环效果提高 {0}%"],
  ["Grants {0} additional Skill Slot", "获得 {0} 个额外技能栏位"],
  ["Grants {0} Life per Enemy Hit", "每击中一名敌人获得 {0} 点生命"],
  ["Grants {0}% increased Area of Effect per {1}% Quality", "每 {1}% 品质使效果区域提高 {0}%"],
  ["Grants {0}% of Life Recovery to Minions", "给召唤生物提供 {0}% 生命恢复效果"],
  ["Grants a random Divination Buff for {0} seconds when Used", "使用时获得一个随机命运增益效果，持续 {0} 秒"],
  ["Grants all bonuses of Unallocated Small Passive Skills in Radius", "范围内未配置的小天赋点技能会提供任何加成"],
  ["Grants Immunity to Bleeding for {0} seconds if used while Bleeding", "在流血时使用可以在接下来 {0} 秒免疫流血"],
  ["Grants Immunity to Corrupted Blood for {0} seconds if used while affected by Corrupted Blood", "被腐化之血影响时使用可以在接下来 {0} 秒免疫腐化之血"],
  ["Grants Immunity to Ignite for {0} seconds if used while Ignited", "被点燃时使用可以在接下来 {0} 秒免疫点燃"],
  ["Grants Level {0} Herald of the Hive Skill", "赋予 {0} 级虫群之捷技能"],
  ["Grants Level {0} Unhinge Skill", "提供 {0} 级精神失常"],
  ["Grants Onslaught during effect", "效果期间获得猛攻"],
  ["Grants Skill: Acidic Concoction", "获得技能：酸性灵药"],
  ["Grants Skill: Align Fate", "获得技能：命运同调"],
  ["Grants Skill: Ancestral Spirits", "获得技能：先祖之灵"],
  ["Grants Skill: Apocalypse", "获得技能：天灾"],
  ["Grants Skill: Archon of Chayula", "获得技能：夏乌拉执政官"],
  ["Grants Skill: Bleeding Concoction", "获得技能：创伤灵药"],
  ["Grants Skill: Blood Boil", "获得技能：血沸"],
  ["Grants Skill: Called Shots", "获得技能：言出箭随"],
  ["Grants Skill: Demon Form", "获得技能：走火入魔"],
  ["Grants Skill: Elemental Expression", "获得技能：元素表现"],
  ["Grants Skill: Elemental Storm", "获得技能：元素风暴"],
  ["Grants Skill: Elemental Surge", "获得技能：元素涌动"],
  ["Grants Skill: Encase in Jade", "获得技能：青玉囚笼"],
  ["Grants Skill: Explosive Concoction", "获得技能：爆破灵药"],
  ["Grants Skill: Fire Spell on Hit", "获得技能：击中时火焰法术"],
  ["Grants Skill: Fulminating Concoction", "获得技能：雷鸣灵药"],
  ["Grants Skill: Hollow Focus", "获得技能：虚空钟灵"],
  ["Grants Skill: Hollow Form", "获得技能：虚空魅影"],
  ["Grants Skill: Hollow Resonance", "获得技能：虚空和鸣"],
  ["Grants Skill: Inevitable Agony", "获得技能：命定苦痛"],
  ["Grants Skill: Into the Breach", "获得技能：投身裂隙"],
  ["Grants Skill: Kelari's Deception", "获得技能：凯拉里之诡计"],
  ["Grants Skill: Kelari's Judgment", "获得技能：凯拉里之审判"],
  ["Grants Skill: Kelari's Malediction", "获得技能：凯拉里之诅咒"],
  ["Grants Skill: Kelari, the Tainted Sands", "获得技能：凯拉里，污秽沙暴"],
  ["Grants Skill: Life Remnants", "获得技能：生命残片"],
  ["Grants Skill: Manifest Weapon", "获得技能：显化武器"],
  ["Grants Skill: Meditate", "获得技能：凝神思"],
  ["Grants Skill: Mirage Deadeye", "获得技能：蜃影神射"],
  ["Grants Skill: Moment of Vulnerability", "获得技能：脆弱瞬间"],
  ["Grants Skill: Navira's Fracturing", "获得技能：纳薇拉之裂"],
  ["Grants Skill: Navira's Oasis", "获得技能：纳薇拉之绿洲"],
  ["Grants Skill: Navira's Well", "获得技能：纳薇拉之井"],
  ["Grants Skill: Navira, the Last Mirage", "获得技能：纳薇拉，终末幻影"],
  ["Grants Skill: Primal Bounty", "获得技能：枭羽馈赠"],
  ["Grants Skill: Queen's Procession", "获得技能：女王仪仗"],
  ["Grants Skill: Ritual Sacrifice", "获得技能：秘法奉献"],
  ["Grants Skill: Ruzhan's Fury", "获得技能：鲁詹之怒火"],
  ["Grants Skill: Ruzhan's Reckoning", "获得技能：鲁詹之清算"],
  ["Grants Skill: Ruzhan's Trap", "获得技能：鲁詹之陷阱"],
  ["Grants Skill: Ruzhan, the Blazing Sword", "获得技能：鲁詹，炽焰之剑"],
  ["Grants Skill: Shattering Concoction", "获得技能：碎冰灵药"],
  ["Grants Skill: Sorcery Ward", "获得技能：元素结界"],
  ["Grants Skill: Summon Infernal Hound", "获得技能：召唤炽焰猎犬"],
  ["Grants Skill: Supporting Fire", "获得技能：支援火力"],
  ["Grants Skill: Temper Weapon", "获得技能：淬炼武器"],
  ["Grants Skill: Temporal Rift", "获得技能：时空裂隙"],
  ["Grants Skill: Time Freeze", "获得技能：时间冻结"],
  ["Grants Skill: Time Snap", "获得技能：时间捕捉"],
  ["Grants Skill: Unbound Avatar", "获得技能：不羁化身"],
  ["Grants Skill: Virtuous Barrier", "获得技能：美德壁垒"],
  ["Grants Skill: Vivid Stampede", "获得技能：雄鹿践踏"],
  ["Grants Skill: Void Illusion", "获得技能：虚空幻影"],
  ["Grants Skill: Wild Protector", "获得技能：野性守护"],
  ["Has {0} Abyssal Socket", "拥有 {0} 个深渊插槽"],
  ["Has {0} Abyssal Sockets", "拥有 {0} 个深渊插槽"],
  ["Has {0} Charm Slot", "具有 {0} 个咒符栏"],
  ["Has {0} Charm Slots", "具有 {0} 个咒符位"],
  ["Has {0} Socket", "有 {0} 个插槽"],
  ["Has {0} Sockets", "有 {0} 个插槽"],
  ["Herald of Agony has {0}% increased Mana Reservation Efficiency", "苦痛之捷的魔力保留效能提高 {0}%"],
  ["Hits can't be Evaded", "击中无法被闪避"],
  ["Hits that Heavy Stun Enemies have Culling Strike", "使敌人重度晕眩的击中具有终结效果", "會沉重暈眩敵人的擊中具有撲殺效果"],
  ["Idols socketed in this item gain the benefits of their Bonded modifiers", "镶嵌在该物品上的雕像获得其自身的绑定词缀的强化效果"],
  ["Ignites you inflict deal Damage {0}% faster", "你造成的点燃的伤害生效速度加快 {0}%", "加快{0}%你造成的點燃造成傷害的速度"],
  ["Immobilise enemies at {0}% buildup instead of {1}%", "积蓄至 {0}% 时使敌人不可移动，而非 {1}%"],
  ["Immunity to Bleeding and Corrupted Blood during Effect", "生效期间免疫流血和腐化之血"],
  ["Implicit Modifiers Cannot Be Changed", "基底词缀不能改变"],
  ["Increases to Cast Speed from Arcane Surge also applies to Movement Speed", "秘术增强对施法速度的加成也作用于移动速度"],
  ["Inflict Cold Exposure on Hit, applying {0}% to Cold Resistance", "击中时施加冰霜曝露，适配 {0}% 的冰霜抗性"],
  ["Inflict Fire Exposure on Hit, applying {0}% to Fire Resistance", "击中时施加火焰曝露，适配 {0}% 的火焰抗性"],
  ["Inflict Lightning Exposure on Hit, applying {0}% to Lightning Resistance", "击中时施加闪电曝露，适配 {0}% 的闪电抗性"],
  ["Instant Recovery", "立即回复"],
  ["Instant Recovery when on Low Life", "低血时立即回复"],
  ["Item sells for much more to vendors", "物品出售给商人的价值提高"],
  ["Items and Gems have {0}% reduced Attribute Requirements", "装备和技能石的属性需求降低 {0}%"],
  ["Leech {0}% of Physical Attack Damage as Life", "物理攻击伤害的 {0}% 转化为生命偷取"],
  ["Leech {0}% of Physical Attack Damage as Mana", "物理攻击伤害的 {0}% 转化为魔力偷取"],
  ["Leeches {0}% of maximum Life when you Cast a Spell", "当你施放法术时，获得生命上限 {0}% 的生命偷取"],
  ["Leeches {0}% of Physical Damage as Life", "物理伤害的 {0}% 转化为生命偷取"],
  ["Leeches {0}% of Physical Damage as Mana", "物理伤害的 {0}% 转化为魔力偷取"],
  ["Leftmost {0} Magic Utility Flasks constantly apply their Flask Effects to you", "最左边的 {0} 个魔法非恢复类药剂给你持续提供药剂效果"],
  ["Life Leech effects are not removed when Unreserved Life is Filled", "未保留的生命全满时不会移除生命偷取效果", "未保留生命滿時，生命偷取效果不會被移除"],
  ["Life Leech effects are not removed when Unreserved Life is Filled", "未保留的生命全满时不移除生命偷取效果", "未保留生命滿時，生命偷取效果不會被移除"],
  ["Linked Targets always count as in range of Non-Curse Auras from your Skills", "羁绊目标始终始终处于你的技能的非诅咒光环的范围内"],
  ["Lose {0}% Life per second while you have no Runic Ward during Effect", "效果期间没有符文结界时，每秒损失 {0}% 的生命"],
  ["Lose all Divine Charges when you gain Divinity", "获得神性时失去所有神圣球"],
  ["Lose all Power Charges on reaching Maximum Power Charges", "暴击球达到上限时，失去所有的暴击球"],
  ["Magebane", "法师克星"],
  ["Magic Utility Flask Effects cannot be removed", "不能移除魔法非恢复类药剂效果"],
  ["Magic Utility Flasks cannot be Used", "不能使用魔法非恢复类药剂"],
  ["Mana Recovery from Flasks can Overflow maximum Mana during Effect", "效果期间来自药剂的魔力回复可溢出魔力上限"],
  ["Maximum Life becomes {0}, Immune to Chaos Damage", "最大生命上限变成 {0}，免疫混沌伤害", "最大生命變成 {0}，免疫混沌傷害"],
  ["Maximum number of Summoned Golems is Doubled", "召唤魔像的最大数量翻倍"],
  ["Maximum Quality is {0}%", "品质上限为 {0}%"],
  ["Melee Hits have {0}% chance to Fortify", "近战击中有 {0}% 的几率提供护体状态", "近戰擊中有 {0}% 機率護體"],
  ["Melee Weapon Damage Penetrates {0}% Elemental Resistances", "近战武器伤害穿透 {0}% 元素抗性"],
  ["Minions cause {0}% increased Stun Buildup", "召唤生物造成的晕眩积蓄提高 {0}%", "增加{0}%召喚物造成的暈眩累積"],
  ["Minions deal {0} to {1} additional Physical Damage", "召唤生物附加 {0} - {1} 基础物理伤害"],
  ["Minions deal {0}% increased Damage", "召唤生物的伤害提高 {0}%", "增加{0}%召喚物造成的傷害"],
  ["Minions deal {0}% increased Damage if you've used a Minion Skill Recently", "若你近期内使用了召唤生物技能，则召唤生物的伤害提高 {0}%", "若你近期有使用召喚物技能，召喚物增加 {0}% 傷害"],
  ["Minions deal {0}% increased Damage while you are affected by a Herald", "你受捷影响时，召唤生物的伤害提高 {0}%"],
  ["Minions deal {0}% more damage", "召唤生物造成的伤害总增 {0}%", "召喚物造成的傷害增加 {0}%"],
  ["Minions have {0}% additional Physical Damage Reduction", "召唤生物有 {0}% 额外物理伤害减免", "召喚物有{0}%額外物理傷害減免"],
  ["Minions have {0}% chance to deal Double Damage", "召唤生物有 {0}% 的几率造成双倍伤害", "召喚物有 {0}% 機率造成兩倍傷害"],
  ["Minions have {0}% chance to deal Double Damage", "召唤生物有 {0}% 的几率伤害翻倍", "召喚物有 {0}% 機率造成兩倍傷害"],
  ["Minions have {0}% chance to gain Onslaught for {1} seconds on Kill", "击败敌人时，召唤生物有 {0}% 的几率获得 {1} 秒猛攻状态", "召喚物擊殺時有 {0}% 機率獲得猛攻 {1} 秒"],
  ["Minions have {0}% chance to Poison Enemies on Hit", "召唤生物击中时有 {0}% 的几率使目标中毒", "召喚物擊中時有 {0}% 機率使敵人中毒"],
  ["Minions have {0}% increased Area of Effect", "召唤生物的范围效果扩大 {0}%", "增加{0}%召喚物的範圍效果"],
  ["Minions have {0}% increased Area of Effect", "召唤生物的效果区域提高 {0}%", "增加{0}%召喚物的範圍效果"],
  ["Minions have {0}% increased Attack and Cast Speed", "召唤生物的攻击和施法速度提高 {0}%", "召喚物增加{0}%攻擊和施法速度"],
  ["Minions have {0}% increased Attack Speed", "召唤生物的攻击速度加快 {0}%", "召喚物增加 {0}% 攻擊速度"],
  ["Minions have {0}% increased Attack Speed", "召唤生物的攻击速度提高 {0}%", "召喚物增加 {0}% 攻擊速度"],
  ["Minions have {0}% increased Cast Speed", "召唤生物的施法速度加快 {0}%", "召喚物增加 {0}% 施放速度"],
  ["Minions have {0}% increased Cast Speed", "召唤生物的施法速度提高 {0}%", "召喚物增加 {0}% 施放速度"],
  ["Minions have {0}% increased Cooldown Recovery Rate", "召唤生物的冷却回复率提高 {0}%", "增加{0}%召喚物的冷卻時間恢復率"],
  ["Minions have {0}% increased Cooldown Recovery Rate for Command Skills", "召唤生物的命令技能的冷却回复速度提高 {0}%", "增加{0}%召喚物的號令技能冷卻時間恢復率"],
  ["Minions have {0}% increased Critical Damage Bonus", "召唤生物的暴击伤害加成提高 {0}%", "召喚物增加{0}%暴擊傷害加成"],
  ["Minions have {0}% increased Critical Hit Chance", "召唤生物的暴击率提高 {0}%", "增加{0}%召喚物的暴擊率"],
  ["Minions have {0}% increased Critical Strike Chance", "召唤生物的暴击率提高 {0}%", "召喚物增加 {0}% 暴擊率"],
  ["Minions have {0}% increased Evasion Rating", "召唤生物的闪避值提高 {0}%", "增加{0}%召喚物的閃避值"],
  ["Minions have {0}% increased maximum Life", "召唤生物的最大生命提高 {0}%", "召喚物增加{0}%最大生命"],
  ["Minions have {0}% increased maximum Life", "召唤生物的生命上限提高 {0}%", "召喚物增加{0}%最大生命"],
  ["Minions have {0}% increased Movement Speed", "召唤生物的移动速度加快 {0}%", "增加{0}%召喚物移動速度"],
  ["Minions have {0}% increased Movement Speed", "召唤生物的移动速度提高 {0}%", "增加{0}%召喚物移動速度"],
  ["Minions have {0}% more Maximum Life", "召唤生物的最大生命总值总增 {0}%", "召喚物有 {0}% 更多最大生命"],
  ["Minions have {0}% more Maximum Life", "召唤生物的生命上限总增 {0}%", "召喚物有 {0}% 更多最大生命"],
  ["Minions have {0}% reduced Attack Speed", "召唤生物的攻击速度降低 {0}%", "召喚物減少{0}%攻擊速度"],
  ["Minions have {0}% reduced Cast Speed", "召唤生物的施法速度降低 {0}%", "召喚物減少{0}%施法速度"],
  ["Minions have +{0}% Chance to Block Attack Damage", "召唤生物有+{0}% 攻击伤害格挡几率", "召喚物有 +{0}% 攻擊傷害格擋率"],
  ["Minions have +{0}% Chance to Block Spell Damage", "召唤生物获得 +{0}% 格挡法术伤害率", "召喚物有 +{0}% 格擋法術傷害機率"],
  ["Minions have +{0}% to all Elemental Resistances", "召唤生物获得 +{0}% 元素抗性", "召喚物+{0}%全部元素抗性"],
  ["Minions have +{0}% to all Maximum Elemental Resistances", "召唤生物获得 +{0}% 元素抗性上限", "召喚物+{0}%全部最大元素抗性"],
  ["Minions have +{0}% to Chaos Resistance", "召唤生物有 +{0}% 混沌抗性", "召喚物+{0}%混沌抗性"],
  ["Minions have +{0}% to Cold Resistance", "召唤生物有 +{0}% 冰霜抗性", "召喚物具有+{0}%冰冷抗性"],
  ["Minions have +{0}% to Critical Strike Multiplier", "召唤生物 +{0}% 暴击伤害加成", "召喚物 +{0}% 暴擊加成"],
  ["Minions have +{0}% to Fire Resistance", "召唤生物的火焰抗性 +{0}%", "召喚物+{0}%火焰抗性"],
  ["Minions have +{0}% to Lightning Resistance", "召唤生物的闪电抗性 +{0}%", "召喚物具有+{0}%閃電抗性"],
  ["Misty Footprints", "迷雾足迹"],
  ["Modifiers to Chance to Avoid being Shocked apply to all Elemental Ailments", "你避免感电的几率加成也适用于所有元素异常状态", "避免被感電機率的詞綴套用至全部元素異常狀態"],
  ["Nearby Allies' Action Speed cannot be modified to below Base Value", "周围友军的行动速度无法被减速至基础以下"],
  ["Nearby Enemies are Intimidated", "周围的敌人会被威吓"],
  ["Nearby Enemies are Scorched", "周围敌人被灼烧"],
  ["Nearby Enemies cannot deal Critical Strikes", "周围敌人不能造成暴击"],
  ["Nearby Enemies have {0}% to Chaos Resistance", "周围敌人获得 {0}% 混沌抗性"],
  ["Nearby Enemies have {0}% to Chaos Resistance", "周围敌人的混沌抗性 {0}%"],
  ["Nearby Enemies have {0}% to Cold Resistance", "周围敌人获得 {0}% 冰霜抗性"],
  ["Nearby Enemies have {0}% to Cold Resistance", "周围敌人的冰霜抗性 {0}%"],
  ["Non-Channelling Skills have {0} to Total Mana Cost", "非吟唱技能的总魔力消耗 {0}"],
  ["Non-Curse Auras from your Skills only apply to you and Linked Targets", "技能的非诅咒光环法术仅对你和羁绊目标生效"],
  ["Non-Vaal Strike Skills target {0} additional nearby Enemies", "非瓦尔打击技能以周围额外 {0} 名敌人为目标"],
  ["Non-Vaal Strike Skills target {0} additional nearby Enemy", "非瓦尔打击技能以周围额外 {0} 名敌人为目标"],
  ["Notable Passive Skills in Radius grant nothing", "范围内配置的核心天赋技能不会提供任何加成"],
  ["Only Runes can be Socketed in this item", "该物品仅能镶嵌符文"],
  ["Parry has {0}% increased Stun Buildup", "招架的晕眩积蓄提高 {0}%", "增加{0}%招架的暈眩累積"],
  ["Passage", "通途"],
  ["Passive Skills in Radius also grant {0}% increased Energy Shield", "范围内的天赋还会使能量护盾提高 {0}%"],
  ["Passive Skills in Radius also grant {0}% increased Global Critical Strike Chance", "范围内的天赋还会使全局暴击几率提高 {0}%"],
  ["Passive Skills in Radius can be Allocated without being connected to your tree", "范围内的天赋技能无需连接到你的天赋树即可配置"],
  ["Passives affected are Conquered by the Abyssal", "受影响的天赋被深渊抑制"],
  ["Passives in radius are Conquered by the Eternal Empire", "范围内的天赋被永恒帝国抑制"],
  ["Passives in radius are Conquered by the Karui", "范围内的天赋被卡鲁抑制"],
  ["Passives in radius are Conquered by the Maraketh", "范围中的天赋被马拉克斯抑制"],
  ["Passives in radius are Conquered by the Templars", "范围内的天赋被圣堂教团抑制"],
  ["Passives in radius are Conquered by the Vaal", "范围内的天赋被瓦尔抑制"],
  ["Passives in Radius can be Allocated without being connected to your tree", "未连结至天赋树的技能，仍然可以在范围内配置"],
  ["Penetrate {0}% Elemental Resistances per Abyss Jewel affecting you", "你每受一个深渊珠宝影响，穿透 {0}% 的元素抗性"],
  ["Physical damage from Hits Contributes to Chill Magnitude and Freeze Buildup", "击中造成的物理伤害作用于冰缓强度和冻结积蓄"],
  ["Possessed by Spirit Of The Cat for {0} seconds on use", "使用时被豹之灵附身 {0} 秒"],
  ["Possessed by Spirit Of The Stag for {0} seconds on use", "使用时被雄鹿之灵附身 {0} 秒"],
  ["Presence Radius is doubled", "在场范围翻倍"],
  ["Prevent +{0}% of Suppressed Spell Damage", "阻挡被压制的法术伤害 +{0}%", "阻止 +{0}% 的壓抑法術傷害"],
  ["Pride has {0}% increased Aura Effect", "尊严的光环效果提高 {0}%"],
  ["Primordial", "起源珠宝"],
  ["Projectiles Pierce {0} additional Targets", "投射物会穿透 {0} 个额外目标"],
  ["Projectiles Pierce an additional Target", "投射物会穿透 1 个额外目标", "投射物穿透一個額外目標"],
  ["Quality does not increase Physical Damage", "品质不提高物理伤害"],
  ["Raven-Touched", "渡鸦触碰"],
  ["Recharges {0} Charges when you Consume an Ignited corpse", "你消耗一具点燃的灵枢可恢复 {0} 次充能"],
  ["Recover {0} Life when Used", "使用时回复 {0} 生命"],
  ["Recover {0} Mana when Used", "使用时回复 {0} 魔力"],
  ["Recover {0}% of Energy Shield on Kill", "能量护盾在击败敌人时恢复 {0}%", "擊殺時恢復 {0}% 能量護盾"],
  ["Recover {0}% of Energy Shield when you Block", "格挡时补充 {0}% 的能量护盾"],
  ["Recover {0}% of Energy Shield when you Kill an Enemy during Effect", "生效期间，每击败一个敌人回复 {0}% 能量护盾"],
  ["Recover {0}% of Life on Kill", "生命在击败敌人时恢复 {0}%", "擊殺時恢復 {0}% 生命"],
  ["Recover {0}% of Life when you Block", "格挡时回复 {0}% 生命"],
  ["Recover {0}% of Life when you Kill an Enemy during Effect", "生效期间，每击败一个敌人回复 {0}% 生命"],
  ["Recover {0}% of Mana on Kill", "魔力在击败敌人时恢复 {0}%", "擊殺時恢復 {0}% 魔力"],
  ["Recover {0}% of Mana on Kill", "击败敌人会回复 {0}% 魔力", "擊殺時恢復 {0}% 魔力"],
  ["Recover {0}% of maximum Energy Shield on Kill", "能量护盾在击败敌人时恢复 {0}%"],
  ["Recover {0}% of maximum Life on Kill", "生命在击败敌人时恢复 {0}%", "擊殺時恢復{0}%生命"],
  ["Recover {0}% of maximum Mana on Kill", "魔力在击败敌人时恢复 {0}%", "擊殺時恢復{0}%魔力"],
  ["Recover {0}% of Missing Life before being Hit by an Enemy", "被敌人击中前回复已损失生命的 {0}%"],
  ["Recover Energy Shield equal to {0}% of Armour when you Block", "格挡时回复相当于 {0}% 护甲的能量护盾"],
  ["Reflects {0} Physical Damage to Melee Attackers", "反射 {0} 物理伤害给近战攻击者", "反射 {0} 物理傷害給近戰攻擊者"],
  ["Reflects opposite Ring", "映射另一枚戒指"],
  ["Reflects your other Ring", "反射你的另一枚戒指"],
  ["Regenerate {0} Energy Shield per second", "每秒再生 {0} 能量护盾", "每秒回復 {0} 能量護盾"],
  ["Regenerate {0} Energy Shield per second", "每秒回复 {0} 能量护盾", "每秒回復 {0} 能量護盾"],
  ["Regenerate {0} Energy Shield per second while a Rare or Unique Enemy is Nearby", "周围有稀有或传奇敌人时，每秒回复 {0} 能量护盾"],
  ["Regenerate {0} Life per second", "生命每秒再生 {0}", "{0} 每秒生命回復"],
  ["Regenerate {0} Life per second", "每秒回复 {0} 生命", "{0} 每秒生命回復"],
  ["Regenerate {0} Mana per second", "每秒回复 {0} 魔力", "每秒 {0} 基本魔力回復"],
  ["Regenerate {0} Mana per second", "魔力每秒再生 {0}", "每秒 {0} 基本魔力回復"],
  ["Regenerate {0}% Life over one second when Hit while Sane", "理智状态下，被击中时在一秒内再生 {0}% 生命"],
  ["Regenerate {0}% of Energy Shield per Second while affected by Discipline", "受到纪律影响时每秒再生 {0}% 能量护盾"],
  ["Regenerate {0}% of Life per second", "每秒再生 {0}% 生命", "每秒回復 {0}% 生命"],
  ["Regenerate {0}% of Life per second during Effect", "生效期间每秒再生 {0}% 生命"],
  ["Regenerate {0}% of Life per second per Endurance Charge", "每个耐力球使你每秒再生 {0}% 生命", "每顆耐力球每秒回復 {0}% 生命"],
  ["Regenerate {0}% of maximum Life per second", "生命每秒再生 {0}%", "每秒回復{0}%生命"],
  ["Removed life is Regenerated as Energy Shield over {0} seconds", "扣除的生命将在 {0} 秒内转换为能量护盾"],
  ["Removes all Burning when used", "使用时移除所有燃烧效果"],
  ["Removes all but one Life on use", "使用时将生命扣至剩余 1 点"],
  ["Reused at the end of this Flask's effect", "该药剂效果结束时自动重新使用"],
  ["Sap Enemies when you Block their Damage", "你格挡敌人的伤害时使它们精疲力尽"],
  ["Shocked Enemies you Kill Explode, dealing {0}% of their Life as Lightning Damage which cannot Shock", "感电的敌人被你击败时会爆炸，造成等同敌人生命 {0}% 的闪电伤害，该伤害无法造成感电"],
  ["Shocks you when you reach maximum Power Charges", "暴击球达到上限时，你被感电"],
  ["Skills fire {0} additional Projectiles during Effect", "生效期间，技能发射 {0} 个额外投射物"],
  ["Socketed Gems are Supported by Level {0} Cast when Damage Taken", "此物品上的技能石受到 {0} 级的受伤时施放辅助"],
  ["Socketed Gems are Supported by Level {0} Faster Attacks", "此物品上的技能石受到 {0} 级的快速攻击辅助"],
  ["Socketed Gems are Supported by Level {0} Fortify", "插入的宝石被 {0} 级的护体辅助"],
  ["Socketed Skill Gems get a {0}% Cost & Reservation Multiplier", "插入的技能石的消耗及保留加成为原来的 {0}%"],
  ["Socketed Skills deal {0}% more Attack Damage", "插槽内的技能造成的攻击伤害总增 {0}%"],
  ["Socketed Support Gems can also Support Skills from your Main Hand", "插入的辅助宝石也能辅助你主手上的技能"],
  ["Sockets cannot be modified", "插槽无法被调整"],
  ["Spells have {0}% reduced Critical Strike Chance per Intensity", "每层凝聚使法术的暴击率降低 {0}%"],
  ["Spells Triggered this way have {0}% more Cost", "通过这种方式触发的法术消耗总增 {0}%"],
  ["Spells which have gained Intensity Recently gain {1} Intensity every {0} Seconds", "近期内获得过凝聚的法术每 {0} 秒获得 {1} 层凝聚"],
  ["Strength's Damage Bonus instead grants {0}% increased Melee Physical Damage per {1} Strength", "不再通过力量获得伤害加成，每 {1} 点力量会使近战物理伤害提高 {0}%"],
  ["Subjugating {0} souls in the thrall of Kurgal", "征服 {0} 个受古加尔奴役的灵魂"],
  ["Taunts nearby Enemies on use", "使用时嘲讽周围敌人"],
  ["The Bodach haunts your Presence", "博达赫萦绕于你的在场范围内"],
  ["This Flask cannot be Used but applies its Effect constantly", "此药剂无法使用，但效果持续生效"],
  ["This Jewel's Socket has {0}% increased effect per Allocated Passive Skill between it and your Class' starting location", "从你职业的出发位置到该珠宝槽之间每一点配置的天赋就使该珠宝插槽的效果提高 {0}%"],
  ["Transfiguration of Body", "身体幻化", "肉體扭曲"],
  ["Transfiguration of Mind", "心灵幻化", "意志扭曲"],
  ["Transfiguration of Soul", "灵魂幻化", "靈體扭曲"],
  ["Trigger a Socketed Bow Skill when you Attack with a Bow, with a {0} second Cooldown", "你用弓类攻击时触发一个插入的弓类技能，它有 {0} 秒冷却时间"],
  ["Trigger a Socketed Elemental Spell on Block, with a {0} second Cooldown", "格挡时触发一个镶嵌的元素法术，冷却时间 {0} 秒"],
  ["Trigger a Socketed Spell when you Attack with this Weapon, with a {0} second Cooldown", "你用该武器攻击时触发一个插入的法术，它有 {0} 秒冷却时间"],
  ["Trigger Level {0} Consecrate when you deal a Critical Strike", "暴击时触发 {0} 级的奉献"],
  ["Triggers Level {0} Death Walk when Equipped", "装备时触发 {0} 级的泯灭之舞"],
  ["Unaffected by Poison", "不受中毒影响"],
  ["Upgrades Radius to Very Large", "将范围升级为极大型"],
  ["Used when an adjacent Flask is used", "跟接邻的药剂一起自动使用"],
  ["Used when Charges reach full", "充能全满时自动使用"],
  ["Used when you are affected by a Slow", "当你受到减速影响时使用"],
  ["Used when you become Frozen", "陷入冻结时自动使用"],
  ["Used when you become Ignited", "被点燃时自动使用"],
  ["Used when you become Poisoned", "陷入中毒时自动使用"],
  ["Used when you become Shocked", "陷入感电时自动使用"],
  ["Used when you become Stunned", "当你被晕眩时使用"],
  ["Used when you Hit a Rare or Unique Enemy, if not already in effect", "若你没有任何药剂效果时击中稀有或传奇敌人，便自动使用"],
  ["Used when you kill a Rare or Unique enemy", "当你击败稀有或传奇敌人时使用"],
  ["Used when you start Bleeding", "你开始流血时自动使用"],
  ["When Hit during effect, {0}% of Life loss from Damage taken occurs over {1} seconds instead", "效果持续期间受到击中伤害，则生命损失的 {0}% 会改为在 {1} 秒内逐渐丧失"],
  ["When you kill a Rare monster, you gain its Modifiers for {0} seconds", "当你击败稀有怪物时，获得它的词缀，持续 {0} 秒"],
  ["When you Kill an Ignited Enemy, inflict an equivalent Ignite on each nearby Enemy", "当你击败 1 名点燃敌人，对周围敌人造成相同的点燃效果"],
  ["You and nearby allies gain {0}% increased Damage", "你和友军的伤害提高 {0}%"],
  ["You can apply an additional Curse", "你能施加一个额外诅咒", "你可以套用一個額外詛咒"],
  ["You can only Socket Corrupted Gems in this item", "只能在此物品上放入已腐化的技能石"],
  ["You cannot be Cursed with Silence", "免疫沉默诅咒"],
  ["You cannot be Hindered", "你无法被缓速"],
  ["You cannot be Maimed", "你无法被瘫痪"],
  ["You cannot have non-Golem Minions", "你无法拥有非魔像类召唤生物"],
  ["You gain Divinity for {0} seconds on reaching maximum Divine Charges", "满神圣球时，你获得神性，持续 {0} 秒"],
  ["You have Resolute Technique while you do not have Elemental Overload", "当你没有获得元素超载时，获得坚毅之心"],
  ["You take {0}% of damage from Blocked Hits", "击中被格挡时，你承受伤害的 {0}%", "你受到來自格擋擊中的{0}%傷害"],
  ["You take {0}% reduced Extra Damage from Critical Strikes", "受到的暴击伤害降低 {0}%", "減少 {0}% 承受的暴擊傷害"],
  ["Your Critical Damage Bonus is {0}%", "你的暴击伤害加成为 {0}%"],
  ["Your Critical Hit Chance cannot be Rerolled", "你的暴击率不能被重置"],
  ["Your Curse Limit is equal to your maximum Power Charges", "你的诅咒上限等于你的暴击球数量上限"],
  ["Your Hits can't be Evaded", "你的击中无法被闪避"],
  ["Your Maximum Frenzy Charges is equal to your Maximum Power Charges", "你的狂怒球数量上限等于你的暴击球数量上限"],
  ["Your Skills deal you {0}% of Mana Spent on Upfront Skill Mana Costs as Physical Damage", "你的技能对你造成物理伤害，等于预支技能魔力消耗的 {0}%"],
];
// OFFICIAL_ITEM_TEMPLATES_END

const OFFICIAL_ITEM_RULES = OFFICIAL_ITEM_TEMPLATES.map(([en, cn, tw]) => ({
  en, cn, tw,
  english: compileClientTemplate(en),
  chinese: compileClientTemplate(toSimplifiedZh(cn)),
  traditional: compileClientTemplate(toSimplifiedZh(tw ?? formatTraditionalStat(cn))),
}));

type OfficialItemRule = typeof OFFICIAL_ITEM_RULES[number];
function clientTemplateKey(text: string): string {
  return text.toLowerCase().replace(/[+-]?\{\d+\}|[+-]?\d+(?:\.\d+)?/g, '#').replace(/\s+/g, '');
}
const officialEnglish = new Map<string, OfficialItemRule[]>();
const officialChinese = new Map<string, OfficialItemRule[]>();
for (const rule of OFFICIAL_ITEM_RULES) {
  const englishKey = clientTemplateKey(rule.en);
  officialEnglish.set(englishKey, [...(officialEnglish.get(englishKey) ?? []), rule]);
  for (const text of new Set([toSimplifiedZh(rule.cn), toSimplifiedZh(rule.tw ?? formatTraditionalStat(rule.cn))])) {
    const chineseKey = clientTemplateKey(text);
    officialChinese.set(chineseKey, [...(officialChinese.get(chineseKey) ?? []), rule]);
  }
}
// CN calls both PoE 1 Strike Chance and PoE 2 Hit Chance 暴击率.
// Keep the PoE 1 canonical alias here; the PoE 2 adapter restores Hit Chance.
for (const candidates of officialChinese.values()) {
  const priority = (rule: OfficialItemRule): number => Number(/Critical Hit Chance/i.test(rule.en));
  candidates.sort((a, b) => priority(a) - priority(b));
}

function normalizeClientDescription(normalized: string): string | undefined {
  for (const rule of officialChinese.get(clientTemplateKey(normalized)) ?? []) {
    for (const compiled of [rule.chinese, rule.traditional]) {
      const match = normalized.match(compiled.pattern);
      if (!match) continue;
      let english = canonicalClientEnglish(formatClientTemplate(rule.en, compiled, match));
      const sockets = english.match(/^(\d+) Added Passive Skills? (?:is|are) (?:a )?Jewel Sockets?$/i);
      if (sockets) english = Number(sockets[1]) === 1 ? '1 Added Passive Skill is a Jewel Socket' : `${sockets[1]} Added Passive Skills are Jewel Sockets`;
      english = english.replace(/^Has (\d+) (Abyssal )?Sockets?$/i, (_, count: string, abyssal: string) => `Has ${count} ${abyssal ?? ''}Socket${Number(count) === 1 ? '' : 's'}`);
      english = english.replace(/^Grants (\d+) additional Skill Slots?$/i, (_, count: string) => `Grants ${count} additional Skill Slot${Number(count) === 1 ? '' : 's'}`);
      english = english.replace(/^Non-Vaal Strike Skills target (\d+) additional nearby Enem(?:y|ies)$/i, (_, count: string) => `Non-Vaal Strike Skills target ${count} additional nearby ${Number(count) === 1 ? 'Enemy' : 'Enemies'}`);
      english = english.replace(/^Projectiles Pierce 1 additional Targets?$/i, 'Projectiles Pierce an additional Target');
      english = english.replace(/^(-?\d+) (Prefix|Suffix) Modifiers? allowed$/i, (_, count: string, kind: string) => `${count} ${kind} Modifier${Math.abs(Number(count)) === 1 ? '' : 's'} allowed`);
      for (const legacy of ZH_TO_EN_RULES) {
        const legacyMatch = normalized.match(legacy.zhPattern);
        if (!legacyMatch) continue;
        const alias = legacy.toEn(...legacyMatch);
        if (alias.toLowerCase() === english.toLowerCase()) return alias;
      }
      return english;
    }
  }
  return undefined;
}

const ITEM_WRAPPERS: ReadonlyArray<readonly [string, string, string, string]> = [
  ['Added Small Passive Skills grant: ', '', '新增小型天赋技能提供：', ''],
  ['Added Small Passive Skills also grant: ', '', '新增小型天赋技能还提供：', ''],
  ['Notable Passive Skills in Radius also grant ', '', '范围内的核心天赋还提供：', ''],
  ['Small Passive Skills in Radius also grant ', '', '范围内的小型天赋还提供：', ''],
  ['Minions have ', '', '召唤生物拥有：', ''],
  ['Companions have ', '', '伙伴拥有：', ''],
  ['Golems have ', '', '魔像拥有：', ''],
  ['Allies in your Presence ', '', '在场友军：', ''],
  ['Allies in your Presence have ', '', '在场友军拥有：', ''],
  ['Minions deal ', '', '召唤生物造成：', ''],
  ['Companions deal ', '', '伙伴造成：', ''],
  ['Passive Skills in Radius also grant ', '', '范围内的天赋还提供：', ''],
  ['', ' during Effect', '', '（效果期间）'],
  ['', ' while Leeching', '', '（偷取期间）'],
  ['', ' when on Low Life', '', '（低血时）'],
  ['', ' while Focused', '', '（专注时）'],
  ['', ' while you are affected by a Herald', '', '（受到捷影响时）'],
  ['', ' if you haven\'t been Hit Recently', '', '（近期未被击中时）'],
  ['', ' if you\'ve dealt a Critical Strike Recently', '', '（近期造成过暴击时）'],
  ['', ' per Frenzy Charge', '', '（每个狂怒球）'],
  ['', ' per Power Charge', '', '（每个暴击球）'],
  ['', ' per Endurance Charge', '', '（每个耐力球）'],
  ['', ' while affected by Clarity', '', '（受到清晰影响时）'],
  ['', ' while affected by Discipline', '', '（受到纪律影响时）'],
  ['', ' while affected by Purity of Fire', '', '（受到火焰净化影响时）'],
  ['', ' during any Flask Effect', '', '（任意药剂效果期间）'],
  ['', ' if you\'ve Blocked Recently', '', '（近期格挡过时）'],
  ['', ' against Shocked Enemies', '', '（对感电敌人）'],
  ['', ' against Frozen Enemies', '', '（对冻结敌人）'],
];

// Named entities remain independently replaceable by data overlays. Preserve
// unknown names verbatim rather than losing the modifier's syntactic meaning.
const ITEM_NAMED_TEMPLATES: ReadonlyArray<readonly [string, string]> = [
  ['Allocates ', '配置 '], ['Grants Skill: ', '授予技能：'], ['Legacy of ', '传承：'],
  ['1 Added Passive Skill is ', '其中 1 个增加的天赋为 '],
  ['Upgrades Radius to ', '将范围升级为 '], ['Only affects Passives in ', '仅影响范围：'],
];
const ITEM_ENTITY_NAMES: ReadonlyArray<readonly [string, string, string?]> = [
  ["Charisma", "魅力", "魅力"],
  ["Whispers of Doom", "灭世之语", "滅世之語"],
  ["Sovereignty", "主权", "主權"],
  ["Martial Prowess", "武艺精湛", "武術英勇"],
  ["Prismatic Heart", "棱光之心", "多稜之心"],
  ["Widespread Destruction", "毁天灭地", "毀滅擴散"],
  ["Primordial Bond", "原初之缚", "原始連繫"],
  ["Unwaveringly Evil", "不动之恶", "堅定邪靈"],
  ["Enduring Composure", "持久冷静", "耐久鎮靜"],
  ["Pure Agony", "纯粹苦痛", "純粹苦痛"],
  ["Renewal", "复兴", "換新"],
  ["Sublime Form", "崇高之形", "昇華之型"],
  ["Feed the Fury", "怒火盛宴", "豢養狂怒"],
  ["Uncompromising", "决不妥协", "永不妥協"],
  ["Mage Hunter", "法师猎人", "魔術獵手"],
  ["Conjured Wall", "咒法之墙", "召喚之壁"],
  ["Towering Threat", "胁迫如山", "聳天威脅"],
  ["Unholy Grace", "渎神雅量", "不潔優雅"],
  ["Rotten Claws", "腐烂之爪", "腐爛之爪"],
  ["Pressure Points", "直攻要害", "壓力點"],
  ["Vast Power", "无垠之力", "投入力量"],
  ["Doryani's Lesson", "多里亚尼之训", "多里亞尼的教程"],
  ["Wicked Pall", "邪恶烟云", "邪惡棺木"],
  ["Fuel the Fight", "充能备战", "刺激戰鬥"],
  ["Repeater", "连发", "連發者"],
  ["Storm Drinker", "风暴痛饮", "風暴狂飲"],
  ["Low Tolerance", "低容忍", "低容忍"],
  ["Raise Shield", "架盾", "展開護盾"],
  ["Spear Throw", "战矛飞掷", "長矛投擲"],
  ["Sigil of Power", "威能法印", "咒符之力"],
  ["Spellslinger", "法术节魔", "拋法者"],
  ["Discipline", "纪律", "紀律"],
  ["Quicksilver", "水银"],
  ["Bismuth", "灰岩"],
  ["Silver", "白银"],
  ["Gold", "黄金"],
  ["Diamond", "宝钻"],
  ["Sulphur", "硫磺"],
  ["Very Large", "极大型"],
  ["Massive Ring", "巨大环形"],
];
function translateItemName(line: string, toEnglish: boolean, locale: Locale = 'zh-CN', knownOnly = false): string | undefined {
  for (const [en, zh] of ITEM_NAMED_TEMPLATES) {
    const prefix = toEnglish ? zh : en;
    const prefixPattern = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i');
    const prefixMatch = line.match(prefixPattern);
    if (!prefixMatch) continue;
    let name = line.slice(prefixMatch[0].length).trim();
    const level = name.match(toEnglish ? /^等级 (\d+) (.+)$/ : /^Level (\d+) (.+)$/i);
    if (level) name = level[2]!;
    const pair = ITEM_ENTITY_NAMES.find(pair => toEnglish
      ? [pair[1], pair[2]].some(localized => localized && toSimplifiedZh(localized).toLowerCase() === name.toLowerCase())
      : pair[0].toLowerCase() === name.toLowerCase());
    if (!pair && knownOnly) continue;
    name = pair ? toEnglish ? pair[0] : locale === 'zh-TW' ? pair[2] ?? toTraditionalZh(pair[1]) : pair[1] : name;
    const localizedPrefix = toEnglish ? en : locale === 'zh-TW' ? toTraditionalZh(zh) : zh;
    return localizedPrefix + (level ? `${toEnglish ? 'Level' : locale === 'zh-TW' ? '等級' : '等级'} ${level[1]} ` : '') + name;
  }
  return undefined;
}

function translateItemWrapper(line: string, toEnglish: boolean, locale: Locale = 'zh-CN'): string | undefined {
  for (const [enPrefix, enSuffix, zhPrefix, zhSuffix] of ITEM_WRAPPERS) {
    const prefix = toEnglish ? zhPrefix : enPrefix;
    const suffix = toEnglish ? zhSuffix : enSuffix;
    if (!line.toLowerCase().startsWith(prefix.toLowerCase()) || !line.toLowerCase().endsWith(suffix.toLowerCase())) continue;
    const inner = line.slice(prefix.length, suffix.length ? -suffix.length : undefined);
    if (!inner || inner === line) continue;
    const translated = toEnglish ? normalizeStatLineToEn(inner) : localizeStatLine(inner, locale);
    if (translated === inner) continue;
    return toEnglish ? enPrefix + translated + enSuffix
      : locale === 'zh-TW' ? toTraditionalZh(zhPrefix) + translated + toTraditionalZh(zhSuffix)
      : zhPrefix + translated + zhSuffix;
  }
  return undefined;
}

const ZH_DAMAGE_TYPE_TO_EN: Record<string, string> = {
  物理: 'Physical',
  火焰: 'Fire',
  冰霜: 'Cold',
  冰冷: 'Cold',
  闪电: 'Lightning',
  混沌: 'Chaos',
  元素: 'Elemental',
};

const EN_DAMAGE_TYPE_TO_ZH: Record<string, string> = {
  Physical: '物理',
  Fire: '火焰',
  Cold: '冰霜',
  Lightning: '闪电',
  Chaos: '混沌',
  Elemental: '元素',
};

const ZH_ATTR_TO_EN: Record<string, string> = {
  力量: 'Strength',
  敏捷: 'Dexterity',
  智慧: 'Intelligence',
  全属性: 'all Attributes',
  所有属性: 'all Attributes',
};

const EN_ATTR_TO_ZH: Record<string, string> = {
  Strength: '力量',
  Dexterity: '敏捷',
  Intelligence: '智慧',
  'all Attributes': '全属性',
};

const ZH_TO_EN_RULES: StatRewriteRule[] = [
  // PoE 2 CN character exports use these client phrasings in equipment and augments.
  { zhPattern: /^使用时造成持续 (\d+) 秒的燃烧地面，地面点燃敌人时造成等同你最大生命 (\d+)% 的火焰伤害$/, toEn: (_, t, n) => `Creates Burning Ground on use for ${t} seconds that Ignites Enemies for ${n}% of your maximum Life as Fire Damage` },
  { zhPattern: /^你近期因击中失去的每 (\d+)% 符文结界上限，使符文结界再生率总增 (\d+)%，最多总增 (\d+)%$/, toEn: (_, per, n, cap) => `${n}% more Runic Ward Regeneration rate per ${per}% of maximum Runic Ward lost to Hits Recently, up to ${cap}%` },
  { zhPattern: /^总共消耗 (\d+) 点魔力后，能量护盾充能开始，每 (\d+) 秒最多触发一次$/, toEn: (_, mana, t) => `Energy Shield Recharge starts after Spending a total of ${mana} Mana, no more than once every ${t} seconds` },
  { zhPattern: /^植物首次进入在场范围时，有 (\d+)% 的几率立即蔓生$/, toEn: (_, n) => `${n}% chance for Plants to Overgrow immediately when first entering your Presence` },
  { zhPattern: /^赞颂以阿曼娜姆之名亵渎的 (\d+) 个灵魂 范围内的天赋被深渊抑制 渎灵会使物品不稳定。$/, toEn: (_, n) => `Honouring ${n} souls desecrated in the name of Amanamu\nPassives in radius are Conquered by the Abyss\nDesecration makes this item Unstable` },
  { zhPattern: /^纪念 (\d+) 件(欧罗什|沃拉娜)世系值得传唱的事迹 范围内的天赋被卡古兰抑制$/, toEn: (_, n, name) => `Remembrancing ${n} songworthy deeds by the line of ${name === '欧罗什' ? 'Olroth' : 'Vorana'}\nPassives in radius are Conquered by the Kalguur` },
  { zhPattern: /^每消耗总计 (\d+) 点怒火，获得 (\d+) 点德鲁伊之力$/, toEn: (_, rage, n) => `Gain ${n} Druidic Prowess per ${rage} Rage Spent` },
  { zhPattern: /^使用时被(巨熊|头狼|野猪|蛮牛|枭|豹|狂猿|蛇)之灵附身 (\d+) 秒$/, toEn: (_, t, n) => `Possessed by the Spirit of the ${({ 巨熊: 'Bear', 头狼: 'Wolf', 野猪: 'Boar', 蛮牛: 'Ox', 枭: 'Owl', 豹: 'Cat', 狂猿: 'Primate', 蛇: 'Serpent' } as Record<string, string>)[t]} for ${n} seconds on use` },
  { zhPattern: /^使用时回复 (\d+) (生命|魔力)$/, toEn: (_, n, t) => `Recover ${n} ${t === '生命' ? 'Life' : 'Mana'} on use` },
  { zhPattern: /^使用时回复等于(生命|魔力)药剂回复量的 (\d+)% 的(生命|魔力)$/, toEn: (_, a, n, b) => `Recover ${n}% of ${a === '生命' ? 'Life' : 'Mana'} Flask Recovery as ${b === '生命' ? 'Life' : 'Mana'} on use` },
  { zhPattern: /^效果期间，每秒回复符文结界上限的 (\d+(?:\.\d+)?)%$/, toEn: (_, n) => `Regenerate ${n}% of maximum Runic Ward per second during Effect` },
  { zhPattern: /^效果结束时，获得相当于当前符文结界的防卫，持续 (\d+) 秒$/, toEn: (_, n) => `Gain Guard equal to Current Runic Ward for ${n} seconds when Effect ends` },
  { zhPattern: /^溢出生命回复转化为防卫，持续 (\d+) 秒$/, toEn: (_, n) => `Excess Life Recovery added as Guard for ${n} seconds` },
  { zhPattern: /^效果期间以 (\d+)% 的护甲防御$/, toEn: (_, n) => `Defend with ${n}% of Armour during Effect` },
  { zhPattern: /^效果期间没有符文结界时，每秒损失 (\d+)% 的生命$/, toEn: (_, n) => `Lose ${n}% Life per second while you have no Runic Ward during Effect` },
  { zhPattern: /^效果期间，你被击中时阻挡的混沌伤害的 (\d+)% 吸纳为生命和魔力$/, toEn: (_, n) => `Recoup ${n}% of Chaos Damage prevented from Hits as Life and Mana during Effect` },
  { zhPattern: /^当你击败稀有怪物时，获得它的词缀，持续 (\d+) 秒$/, toEn: (_, n) => `When you kill a Rare monster, you gain its Modifiers for ${n} seconds` },
  { zhPattern: /^使用时会移除魔力，等同于生命回复值的 (\d+)%$/, toEn: (_, n) => `Removes Mana equal to ${n}% of Life Recovery on use` },
  { zhPattern: /^被击败的敌人掉落的金币数量提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Quantity of Gold Dropped by Slain Enemies` },
  { zhPattern: /^若你近期内造成过暴击，则符文结界回复速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Runic Ward Recovery rate if you've dealt a Critical Hit Recently` },
  { zhPattern: /^护甲完全破损效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Effect of Fully Broken Armour` },
  { zhPattern: /^在低魔时，魔力消耗效能提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Mana Cost Efficiency while on Low Mana` },
  { zhPattern: /^(\d+)% 的几率穿透一个敌人$/, toEn: (_, n) => `${n}% chance to Pierce an Enemy` },
  { zhPattern: /^此武器的近战打击范围提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Melee Strike Range with this Weapon` },
  { zhPattern: /^光环技能的强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Magnitude of Aura Skills` },
  { zhPattern: /^在场的友军每秒回复相当于你最大生命 (\d+)% 的生命$/, toEn: (_, n) => `Allies in your Presence Regenerate ${n}% of your Maximum Life per second` },
  { zhPattern: /^非凡技能获得的能量提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Energy gained by Meta Skills` },
  { zhPattern: /^品质上限为 (\d+)%$/, toEn: (_, n) => `Maximum Quality is ${n}%` },
  { zhPattern: /^品质上限 \+(\d+)%$/, toEn: (_, n) => `+${n}% to Maximum Quality` },
  { zhPattern: /^获得 (\d+) 个额外技能栏位$/, toEn: (_, n) => `Grants ${n} additional Skill Slots` },
  { zhPattern: /^敌人击中你的伤害有 (\d+)% 的几率不幸$/, toEn: (_, n) => `Damage of Enemy Hits against you is Unlucky with ${n}% chance` },
  { zhPattern: /^收集元素灌注时有 (\d+)% 的几率 额外获得一个同类型的元素灌注$/, toEn: (_, n) => `${n}% chance to gain an additional Infusion of the same type when you Collect an Elemental Infusion` },
  { zhPattern: /^当你施放法术时，获得最大生命 (\d+)% 的生命偷取$/, toEn: (_, n) => `Leech ${n}% of maximum Life when you Cast a Spell` },
  { zhPattern: /^每个耐力球每秒受到 (\d+) 点混沌伤害$/, toEn: (_, n) => `Take ${n} Chaos damage per second per Endurance Charge` },
  { zhPattern: /^\+(\d+)% 的溢出几率发射(一支额外箭矢|一个额外投射物)$/, toEn: (_, n, t) => `${n}% chance to fire an additional ${t.includes('箭矢') ? 'Arrow' : 'Projectile'}` },
  { zhPattern: /^若你近期未被晕眩，晕眩阈值提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Stun Threshold if you haven't been Stunned Recently` },
  { zhPattern: /^招架伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Parry Damage` },
  { zhPattern: /^诅咒激活速度加快 (\d+)%$/, toEn: (_, n) => `Curses activate ${n}% faster` },
  { zhPattern: /^法术技能有 (\d+)% 的几率发射 (\d+) 个额外投射物$/, toEn: (_, n, count) => `Spell Skills have ${n}% chance to fire ${count} additional Projectiles` },
  { zhPattern: /^每一点怒火还会使法术伤害提高 (\d+)%$/, toEn: (_, n) => `Every Rage also grants ${n}% increased Spell Damage` },
  { zhPattern: /^所有(高爆榴弹|震地战吼|冰霜新星|爆炸射击|剧毒增生)技能等级 \+(\d+)$/, toEn: (_, s, n) => `+${n} to Level of all ${({ 高爆榴弹: 'Explosive Grenade', 震地战吼: 'Seismic Cry', 冰霜新星: 'Ice Nova', 爆炸射击: 'Explosive Shot', 剧毒增生: 'Toxic Growth' } as Record<string, string>)[s]} Skills` },
  { zhPattern: /^裂缝技能的上限 \+(\d+)$/, toEn: (_, n) => `+${n} to Limit of Breach Skills` },
  { zhPattern: /^击败敌人时有 (\d+)% 的几率为所有战弩技能装填一发弩箭$/, toEn: (_, n) => `${n}% chance to load a bolt into all Crossbow skills on Kill` },
  { zhPattern: /^献祭 (\d+) 生命，以在发射时不消耗最后一发弩箭$/, toEn: (_, n) => `Sacrifice ${n} Life to not consume the last bolt when firing` },
  { zhPattern: /^处于怒火上限状态时，获得一个随机能量球，每 (\d+(?:\.\d+)?) 秒只能获得一次$/, toEn: (_, n) => `Gain a random Charge on reaching Maximum Rage, no more than once every ${n} seconds` },
  { zhPattern: /^过去 (\d+) 秒内每使用一次需要荣耀的技能时，怒火上限 \+(\d+)$/, toEn: (_, t, n) => `+${n} to Maximum Rage per Glory Skill used in the past ${t} seconds` },
  { zhPattern: /^近期每施放一个不同的非瞬发法术，施法速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Cast Speed for each different Non-Instant Spell you've Cast Recently` },
  { zhPattern: /^巨熊形态技能将 (\d+)% 的物理伤害转化为火焰伤害$/, toEn: (_, n) => `Bear Form Skills Convert ${n}% of Physical Damage to Fire Damage` },
  { zhPattern: /^需要荣耀的技能每 (\d+) 秒再生 (\d+) 点荣耀$/, toEn: (_, t, n) => `Glory Skills Regenerate ${n} Glory every ${t} seconds` },
  { zhPattern: /^技能在效果持续期间的完美时机窗口延长 (\d+)%$/, toEn: (_, n) => `Skills have ${n}% longer Perfect Timing window during effect` },
  { zhPattern: /^你的印记技能效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Effect of your Mark Skills` },
  { zhPattern: /^危害伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Hazard Damage` },
  { zhPattern: /^奉献的最大生命提高 (\d+)%$/, toEn: (_, n) => `Offerings have ${n}% increased maximum Life` },
  { zhPattern: /^攻击投射物会在穿透至少 (\d+) 次后归返$/, toEn: (_, n) => `Attack Projectiles Return to you after Piercing at least ${n} targets` },
  { zhPattern: /^你生成的残片效果(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Effect of Remnants you create` },
  { zhPattern: /^残片收集距离延长 (\d+)%$/, toEn: (_, n) => `${n}% increased Remnant Pickup Range` },
  { zhPattern: /^曝露效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Exposure Effect` },
  { zhPattern: /^获得的魔力药剂充能提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Mana Flask Charges gained` },
  { zhPattern: /^植物技能的效果持续时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Skill Effect Duration of Plant Skills` },
  { zhPattern: /^格挡时回复 (\d+) 层符文结界$/, toEn: (_, n) => `Recover ${n} Runic Ward on Block` },
  { zhPattern: /^符文结界全满时，所有元素抗性上限 \+(\d+)%$/, toEn: (_, n) => `+${n}% to all Maximum Elemental Resistances while on Full Runic Ward` },
  { zhPattern: /^技能效果持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Skill Effect Duration` },
  { zhPattern: /^每 (\d+)% 格挡几率获得相当于伤害 (\d+)% 的火焰伤害$/, toEn: (_, per, n) => `Gain ${n}% of damage as Fire damage per ${per}% Chance to Block` },
  { zhPattern: /^战吼引爆灵柩，造成其生命 (\d+)% 的物理伤害$/, toEn: (_, n) => `Warcries Explode Corpses dealing ${n}% of their Life as Physical Damage` },
  { zhPattern: /^含有被腐化的魔法珠宝的 珠宝插槽天赋效果提高 (\d+)%$/, toEn: (_, n) => `Jewel Socket Passive Skills containing Corrupted Magic Jewels have ${n}% increased Effect` },
  { zhPattern: /^(\d+)% 的偷取立即生效$/, toEn: (_, n) => `${n}% of Leech is Instant` },
  { zhPattern: /^物品稀有度提高 (\d+)% 你的其他 物品稀有度词缀均不生效$/, toEn: (_, n) => `${n}% increased Rarity of Items found\nOther Modifiers to Rarity of Items found do not apply` },
  { zhPattern: /^榴弹有 (\d+)% 的几率再次激活$/, toEn: (_, n) => `Grenades have ${n}% chance to Reactivate` },
  { zhPattern: /^致盲效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Blind Effect` },
  { zhPattern: /^投射物分叉时，有 (\d+)% 的几率发射一个额外投射物$/, toEn: (_, n) => `${n}% chance to fire an additional Projectile when Forking` },
  { zhPattern: /^你身上的减益消失速度加快 (\d+)%$/, toEn: (_, n) => `Debuffs on you expire ${n}% faster` },
  { zhPattern: /^若你在过去 (\d+) 秒内造成过投射物攻击击中，近战伤害提高 (\d+)%$/, toEn: (_, t, n) => `${n}% increased Melee Damage if you've Hit with a Projectile Attack in the past ${t} seconds` },
  { zhPattern: /^捷技能的保留效能提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Reservation Efficiency of Herald Skills` },
  { zhPattern: /^获得(耐力球|暴击球)时有 (\d+)% 的几率额外获得一个(?:耐力球|暴击球)$/, toEn: (_, t, n) => `${n}% chance to gain an additional ${t === '耐力球' ? 'Endurance' : 'Power'} Charge when you gain ${t === '耐力球' ? 'an Endurance' : 'a Power'} Charge` },
  { zhPattern: /^回复效果在低魔下使用时总增 (\d+)%$/, toEn: (_, n) => `${n}% more Recovery if used while on Low Mana` },
  { zhPattern: /^恢复效果在低血状态下使用时总增 (\d+)%$/, toEn: (_, n) => `${n}% more Recovery if used while on Low Life` },
  { zhPattern: /^给召唤生物提供 (\d+)% 生命恢复效果$/, toEn: (_, n) => `${n}% of Life Recovery applies to Minions` },
  { zhPattern: /^具有 (\d+) 个护符栏$/, toEn: (_, n) => `Has ${n} Charm Slots` },
  { zhPattern: /^生命药剂回复总降 (\d+)%$/, toEn: (_, n) => `${n}% less Life Flask Recovery` },
  { zhPattern: /^闪避翻滚距离 \+(\d+(?:\.\d+)?) 米$/, toEn: (_, n) => `+${n} metres to Dodge Roll Distance` },
  { zhPattern: /^闪避翻滚速度提高 (\d+)%$/, toEn: (_, n) => `${n}% faster Dodge Roll` },
  { zhPattern: /^若你近期没有使用闪避翻滚，则护甲提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Armour if you haven't Dodge Rolled Recently` },
  { zhPattern: /^闪避翻滚时，获得相当于失去的能量护盾 (\d+)% 的 防卫，持续 (\d+) 秒$/, toEn: (_, n, t) => `Gain Guard equal to ${n}% of missing Energy Shield for ${t} seconds when you Dodge Roll` },
  { zhPattern: /^法术暴击会粉碎护甲，相当于造成物理伤害的 (\d+)%$/, toEn: (_, n) => `Critical Hits with Spells Break Armour equal to ${n}% of Physical Damage dealt` },
  { zhPattern: /^\+(\d+) 傀儡大师层数上限$/, toEn: (_, n) => `+${n} to Maximum Puppet Master Stacks` },
  { zhPattern: /^使用命令技能时，有 (\d+)% 的溢出几率获得一层傀儡大师$/, toEn: (_, n) => `${n}% chance to gain a Puppet Master Stack when you use a Command Skill` },
  { zhPattern: /^晕眩回复提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Stun Recovery` },
  { zhPattern: /^低血时移动速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Movement Speed when on Low Life` },
  { zhPattern: /^终结敌人时，获得 (\d+) 个恐惧化身$/, toEn: (_, n) => `Gain ${n} Fear Incarnate when you Cull a target` },
  { zhPattern: /^吸纳效果的速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Recoup Effect Speed` },
  { zhPattern: /^非吟唱法术额外消耗 (\d+)% 的最大生命$/, toEn: (_, n) => `Non-Channelling Spells cost an additional ${n}% of your maximum Life` },
  { zhPattern: /^伙伴的攻击速度提高 (\d+)%$/, toEn: (_, n) => `Companions have ${n}% increased Attack Speed` },
  { zhPattern: /^伙伴的最大生命提高 (\d+)%$/, toEn: (_, n) => `Companions have ${n}% increased maximum Life` },
  { zhPattern: /^在场的友军的攻击速度提高 (\d+)%$/, toEn: (_, n) => `Allies in your Presence have ${n}% increased Attack Speed` },
  { zhPattern: /^在场的友军的暴击伤害加成提高 (\d+)%$/, toEn: (_, n) => `Allies in your Presence have ${n}% increased Critical Damage Bonus` },
  { zhPattern: /^在场的友军的所有元素抗性 \+(\d+)%$/, toEn: (_, n) => `Allies in your Presence have +${n}% to all Elemental Resistances` },
  { zhPattern: /^当你的伙伴在你在场范围内时，攻击速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Attack Speed while your Companion is in your Presence` },
  { zhPattern: /^当你的伙伴在你在场范围内时，护甲，闪避与能量护盾提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Armour, Evasion and Energy Shield while your Companion is in your Presence` },
  { zhPattern: /^伙伴在场时，魔力回复速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Mana Recovery rate while your Companion is in your Presence` },
  { zhPattern: /^你的伙伴在场时，法术伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Spell Damage while your Companion is in your Presence` },
  { zhPattern: /^当你在场时，伙伴获得 (\d+)% 的伤害作为额外随机元素伤害$/, toEn: (_, n) => `Companions in your Presence Gain ${n}% of Damage as Extra Damage of a random Element` },
  { zhPattern: /^召唤生物获得相当于物理伤害 (\d+)% 的额外(火焰|冰霜|闪电|混沌)伤害$/, toEn: (_, n, t) => `Minions Gain ${n}% of Physical Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[t]} Damage` },
  { zhPattern: /^召唤生物的冷却回复率提高 (\d+)%$/, toEn: (_, n) => `Minions have ${n}% increased Cooldown Recovery Rate` },
  { zhPattern: /^召唤生物使用命令技能造成的伤害提高 (\d+)%$/, toEn: (_, n) => `Minions deal ${n}% increased Damage with Command Skills` },
  { zhPattern: /^召唤生物的复活速度加快 (\d+)%$/, toEn: (_, n) => `Minions Revive ${n}% faster` },
  { zhPattern: /^召唤生物技能的保留效能降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Reservation Efficiency of Minion Skills` },
  { zhPattern: /^临时召唤生物技能的召唤生物上限 \+(\d+)$/, toEn: (_, n) => `+${n} to Limit of Temporary Minions` },
  { zhPattern: /^每个召唤生物使伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Damage per Minion` },
  { zhPattern: /^若你近期内击中敌人，则召唤生物的伤害提高 (\d+)%$/, toEn: (_, n) => `Minions deal ${n}% increased Damage if you've Hit Recently` },
  { zhPattern: /^命令技能的魔力消耗效能降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Mana Cost Efficiency of Command Skills` },
  { zhPattern: /^攻击获得相当于伤害 (\d+)% 的额外(火焰|冰霜|闪电|混沌)伤害$/, toEn: (_, n, t) => `Attacks Gain ${n}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[t]} Damage` },
  { zhPattern: /^目标身上每有一层诅咒，使用法术击中时，获得相当于伤害 (\d+)% 的额外(火焰|冰霜|闪电|物理|混沌)伤害$/, toEn: (_, n, t) => `Spell Hits Gain ${n}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[t]} Damage per Curse on target` },
  { zhPattern: /^战矛的攻击速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Attack Speed with Spears` },
  { zhPattern: /^战弩的伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Damage with Crossbows` },
  { zhPattern: /^战吼的伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Warcry Damage` },
  { zhPattern: /^捷技能造成的伤害提高 (\d+)%$/, toEn: (_, n) => `Herald Skills deal ${n}% increased Damage` },
  { zhPattern: /^被触发法术的法术伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Spell Damage with Triggered Spells` },
  { zhPattern: /^能量护盾全满时，法术伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Spell Damage while on Full Energy Shield` },
  { zhPattern: /^当你低血时你的攻击伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Attack Damage when on Low Life` },
  { zhPattern: /^攻击速度降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Attack Speed` },
  { zhPattern: /^诅咒的效果范围提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Area of Effect of Curses` },
  { zhPattern: /^战吼技能的效果范围提高 (\d+)%$/, toEn: (_, n) => `Warcry Skills have ${n}% increased Area of Effect` },
  { zhPattern: /^效果区域提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Area of Effect` },
  { zhPattern: /^受到你诅咒的敌人承受的伤害提高 (\d+)%$/, toEn: (_, n) => `Enemies you Curse take ${n}% increased Damage` },
  { zhPattern: /^技能速度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Skill Speed` },
  { zhPattern: /^生命再生率(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Life Regeneration rate` },
  { zhPattern: /^回复速度降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Recovery rate` },
  { zhPattern: /^充能次数降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Charges` },
  { zhPattern: /^每秒获得 (\d+(?:\.\d+)?) 次充能$/, toEn: (_, n) => `Gains ${n} Charges per Second` },
  { zhPattern: /^护符每秒获得 (\d+(?:\.\d+)?) 次充能$/, toEn: (_, n) => `Charms gain ${n} Charges per second` },
  { zhPattern: /^获得的(?:护符|咒符)充能(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Charm Charges gained` },
  { zhPattern: /^使用的(?:护符|咒符)充能(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Charm Charges used` },
  { zhPattern: /^(?:护符|咒符)效果的持续时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Charm Effect Duration` },
  { zhPattern: /^装填速度降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Reload Speed` },
  { zhPattern: /^装备(左|右)边戒指获得的加成提高 (\d+)%$/, toEn: (_, side, n) => `${n}% increased bonuses gained from ${side === '左' ? 'left' : 'right'} Equipped Ring` },
  { zhPattern: /^镶嵌的符文效果提高 (\d+)%$/, toEn: (_, n) => `${n}% increased effect of Socketed Runes` },
  { zhPattern: /^此物品可作为(头盔|手套)获得镶嵌物的加成$/, toEn: (_, slot) => `This item gains bonuses from Socketed Items as though it was a ${slot === '头盔' ? 'Helmet' : 'Gloves'}` },
  { zhPattern: /^外延(速度|元素伤害|物理伤害|抗性)词缀增幅提高 (\d+)%$/, toEn: (_, t, n) => `${n}% increased Explicit ${({ 速度: 'Speed', 元素伤害: 'Elemental', 物理伤害: 'Physical', 抗性: 'Resistance' } as Record<string, string>)[t]} Modifier magnitudes` },
  { zhPattern: /^照亮范围(提高|降低) (\d+)%$/, toEn: (_, d, n) => `${n}% ${d === '提高' ? 'increased' : 'reduced'} Light Radius` },
  { zhPattern: /^在场范围降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Presence Area of Effect` },
  { zhPattern: /^\+(\d+) (智慧|力量|敏捷)需求$/, toEn: (_, n, t) => `+${n} ${ZH_ATTR_TO_EN[t]} Requirement` },
  { zhPattern: /^获得相当于能量护盾上限 (\d+)% 的晕眩阈值$/, toEn: (_, n) => `Gain Stun Threshold equal to ${n}% of maximum Energy Shield` },
  { zhPattern: /^每有一级玩家等级，\+(\d+) 闪避值$/, toEn: (_, n) => `+${n} to Evasion Rating per Level` },
  { zhPattern: /^每有一级玩家等级，\+(\d+) 能量护盾上限$/, toEn: (_, n) => `+${n} to maximum Energy Shield per Level` },
  { zhPattern: /^攻击击中承受 (-\d+) 物理伤害$/, toEn: (_, n) => `${n} Physical Damage taken from Attack Hits` },
  { zhPattern: /^每个镶嵌的插槽使晕眩阈值 \+(\d+)$/, toEn: (_, n) => `+${n} to Stun Threshold per Socketed Item` },
  { zhPattern: /^被包围需要的敌人减少 (\d+) 名$/, toEn: (_, n) => `Require ${n} fewer enemies to be Surrounded` },
  { zhPattern: /^击中时(?:赋予|获得) (\d+) 点?怒火$/, toEn: (_, n) => `Gain ${n} Rage on Hit` },
  { zhPattern: /^近战击中时获得 (\d+) 怒火$/, toEn: (_, n) => `Gain ${n} Rage on Melee Hit` },
  { zhPattern: /^被敌人击中时获得 (\d+) 点怒火$/, toEn: (_, n) => `Gain ${n} Rage when Hit by an Enemy` },
  { zhPattern: /^击中时有 (\d+)% 的几率造成流血$/, toEn: (_, n) => `${n}% chance to cause Bleeding on Hit` },
  { zhPattern: /^击中时有 (\d+)% 的几率使目标中毒$/, toEn: (_, n) => `${n}% chance to Poison on Hit` },
  { zhPattern: /^击中时有 (\d+)% 的几率使目标恍惚$/, toEn: (_, n) => `${n}% chance to Daze on Hit` },
  { zhPattern: /^击中有 (\d+)% 的几率获得 (\d+) 秒猛攻$/, toEn: (_, n, t) => `${n}% chance to gain Onslaught for ${t} seconds on Hit` },
  { zhPattern: /^此武器进行造成最后一击时有 (\d+)% 的几率获得猛攻$/, toEn: (_, n) => `${n}% chance to gain Onslaught on Killing Blow with this Weapon` },
  { zhPattern: /^造成异常状态的几率提高 (\d+)%$/, toEn: (_, n) => `${n}% increased chance to inflict Ailments` },
  { zhPattern: /^中毒持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Poison Duration` },
  { zhPattern: /^目标可以同时受到你造成的 \+(\d+) 个中毒效果影响$/, toEn: (_, n) => `Targets can be affected by +${n} of your Poisons at the same time` },
  { zhPattern: /^点燃强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Ignite Magnitude` },
  { zhPattern: /^易燃强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Flammability Magnitude` },
  { zhPattern: /^敌人被点燃的持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Ignite Duration on Enemies` },
  { zhPattern: /^敌人被冰缓的持续时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Chill Duration on Enemies` },
  { zhPattern: /^敌人受到的元素异常状态时间提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Elemental Ailment Duration on Enemies` },
  { zhPattern: /^你被感电的持续时间降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Shock Duration on you` },
  { zhPattern: /^你受到的非伤害性异常状态的效果降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Effect of Non-Damaging Ailments on you` },
  { zhPattern: /^你的暴击造成的伤害性异常状态强度提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Magnitude of Damaging Ailments you inflict with Critical Hits` },
  { zhPattern: /^法术伤害的 (\d+)% 转化为生命偷取$/, toEn: (_, n) => `${n}% of Spell Damage Leeched as Life` },
  { zhPattern: /^(生命|魔力)偷取量提高 (\d+)%$/, toEn: (_, t, n) => `${n}% increased amount of ${t === '生命' ? 'Life' : 'Mana'} Leeched` },
  { zhPattern: /^对你的击中的暴击伤害加成降低 (\d+)%$/, toEn: (_, n) => `${n}% reduced Extra Damage taken from Critical Hits` },
  { zhPattern: /^使用技能时失去 (\d+) 生命$/, toEn: (_, n) => `Lose ${n} Life when you use a Skill` },
  { zhPattern: /^每点燃 1 个敌人，则受到 (\d+) 火焰伤害$/, toEn: (_, n) => `Take ${n} Fire Damage when you Ignite an Enemy` },
  { zhPattern: /^(\d+) - (\d+) 物理荆棘伤害$/, toEn: (_, a, b) => `${a} to ${b} Physical Thorns damage` },
  { zhPattern: /^荆棘伤害提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Thorns Damage` },
  // Flat Life / Mana / ES / Spirit / Ward (supports PoE 1 最大生命, PoE 2 生命上限, and TW variants)
  {
    zhPattern: /^(?:(?:最大生命值?|生命值?上限)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大生命值?|生命值?上限|生命))$/,
    toEn: (_, a, b) => `+${a || b} to maximum Life`,
  },
  {
    zhPattern: /^(?:(?:最大魔力值?|魔力值?上限)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大魔力值?|魔力值?上限|魔力))$/,
    toEn: (_, a, b) => `+${a || b} to maximum Mana`,
  },
  {
    zhPattern: /^(?:(?:最大能量护盾|能量护盾上限|能量护盾)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大能量护盾|能量护盾上限|能量护盾))$/,
    toEn: (_, a, b) => `+${a || b} to maximum Energy Shield`,
  },
  {
    zhPattern: /^(?:(?:最大精魂|精魂上限|精魂)\s*\+?(\d+)|\+(\d+)\s*点?(?:最大)?精魂(?:上限)?)$/,
    toEn: (_, a, b) => `+${a || b} to Spirit`,
  },
  {
    zhPattern: /^(?:(?:最大)?(?:符文)?结界(?:上限)?\s*\+?(\d+)|\+(\d+)\s*点?(?:最大)?(?:符文)?结界(?:上限)?)$/,
    toEn: (_, a, b) => `+${a || b} to Ward`,
  },
  // Increased % Life / ES / Mana / Armour / Evasion / Ward / Hybrid Defences
  {
    zhPattern: /^(?:最大生命值?|生命值?上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Life`,
  },
  {
    zhPattern: /^(?:最大能量护盾|能量护盾上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Energy Shield`,
  },
  {
    zhPattern: /^能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Energy Shield`,
  },
  {
    zhPattern: /^(?:最大魔力值?|魔力值?上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Mana`,
  },
  {
    zhPattern: /^(?:符文)?结界(?:上限)?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Ward`,
  },
  {
    zhPattern: /^全局护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Global Defences`,
  },
  {
    zhPattern: /^护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour, Evasion and Energy Shield`,
  },
  {
    zhPattern: /^护甲值?[和与]闪避值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour and Evasion`,
  },
  {
    zhPattern: /^闪避值?[和与]护甲值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating and Armour`,
  },
  {
    zhPattern: /^(?:护甲值?[和与]能量护盾|能量护盾[和与]护甲值?)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour and Energy Shield`,
  },
  {
    zhPattern: /^(?:闪避值?[和与]能量护盾|能量护盾[和与]闪避值?)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion and Energy Shield`,
  },
  {
    zhPattern: /^护甲值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour`,
  },
  {
    zhPattern: /^闪避值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating`,
  },
  {
    zhPattern: /^(?:护甲值?\s*\+(\d+)|\+(\d+)\s*点?护甲值?)$/,
    toEn: (_, a, b) => `+${a || b} to Armour`,
  },
  {
    zhPattern: /^(?:闪避值?\s*\+(\d+)|\+(\d+)\s*点?闪避值?)$/,
    toEn: (_, a, b) => `+${a || b} to Evasion Rating`,
  },
  // Attributes (single, dual, all)
  {
    zhPattern: /^(?:\+(\d+)\s*(力量|敏捷|智慧)[和与](力量|敏捷|智慧)|(力量|敏捷|智慧)[和与](力量|敏捷|智慧)\s*\+(\d+))$/,
    toEn: (_, v1, a1, b1, a2, b2, v2) => {
      const v = v1 || v2;
      const first = ZH_ATTR_TO_EN[a1 || a2] ?? (a1 || a2);
      const second = ZH_ATTR_TO_EN[b1 || b2] ?? (b1 || b2);
      return `+${v} to ${first} and ${second}`;
    },
  },
  {
    zhPattern: /^\+(\d+)\s*点?(力量|敏捷|智慧|全属性|所有属性)$/,
    toEn: (_, v, attr) => `+${v} to ${ZH_ATTR_TO_EN[attr] ?? attr}`,
  },
  {
    zhPattern: /^(力量|敏捷|智慧|全属性|所有属性)\s*\+(\d+)$/,
    toEn: (_, attr, v) => `+${v} to ${ZH_ATTR_TO_EN[attr] ?? attr}`,
  },
  // Resistances (all elemental, dual, max, single)
  {
    zhPattern: /^(?:全元素抗性|所有元素抗性)\s*([+-]?\d+)%$/,
    toEn: (_, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^([+-]?\d+)%\s*(?:全元素抗性|所有元素抗性)$/,
    toEn: (_, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^(?:(?:所有|全)?元素抗性上限\s*([+-]?\d+)%|([+-]?\d+)%\s*(?:所有|全)?元素抗性上限)$/,
    toEn: (_, a, b) => {
      const raw = (a || b)!;
      const signed = raw.startsWith('-') ? raw : `+${raw.replace(/^\+/, '')}`;
      return `${signed}% to all maximum Elemental Resistances`;
    },
  },
  // PoE 2 Mageblood Legacies, Kalandra's Touch, Morior Invictus (per Socket filled), Atziri's Disdain & 0.5 CN mods
  {
    zhPattern: /^(紫晶|玄武岩|灰岩|钻石|黄金|坚岩|青玉|水银|红玉|蓝玉|白银|辉锑|硫磺|黄玉)\s*继承$/,
    toEn: (_, k) => {
      const legacyMap: Record<string, string> = {
        紫晶: 'Amethyst',
        玄武岩: 'Basalt',
        灰岩: 'Bismuth',
        钻石: 'Diamond',
        黄金: 'Gold',
        坚岩: 'Granite',
        青玉: 'Jade',
        水银: 'Quicksilver',
        红玉: 'Ruby',
        蓝玉: 'Sapphire',
        白银: 'Silver',
        辉锑: 'Stibnite',
        硫磺: 'Sulphur',
        黄玉: 'Topaz',
      };
      return `Legacy of ${legacyMap[k] ?? k}`;
    },
  },
  {
    zhPattern: /^你每拥有一个重复的法师遗产[，,]\s*所有法师遗产效果提高\s*(\d+)%$/,
    toEn: (_, v) => `All Mage's Legacies have ${v}% increased effect per duplicate Mage's Legacy you have`,
  },
  {
    zhPattern: /^映射另一枚戒指$/,
    toEn: () => 'Reflects your other Ring',
  },
  {
    zhPattern: /^每个镶嵌的插槽使所有元素抗性\s*\+?(\d+)%$/,
    toEn: (_, v) => `+${v}% to all Elemental Resistances per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(火焰|冰霜|冰冷|闪电|混沌)抗性\s*\+?(\d+)%$/,
    toEn: (_, el, v) => `+${v}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使所有属性\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to all Attributes per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(力量|敏捷|智慧)\s*\+?(\d+)$/,
    toEn: (_, attr, v) => `+${v} to ${ZH_ATTR_TO_EN[attr] ?? attr} per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使精魂\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to Spirit per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(?:最大生命|生命上限)\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to maximum Life per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(?:最大魔力|魔力上限)\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to maximum Mana per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使(?:最大能量护盾|能量护盾上限)\s*\+?(\d+)$/,
    toEn: (_, v) => `+${v} to maximum Energy Shield per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使?(?:最大生命|生命上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Life per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使?(?:最大魔力|魔力上限)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased maximum Mana per Socket filled`,
  },
  {
    zhPattern: /^每个镶嵌的插槽使?全局护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Global Defences per Socket filled`,
  },
  {
    zhPattern: /^(?:最大生命|生命上限)总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less maximum Life`,
  },
  {
    zhPattern: /^(?:最大生命|生命上限)总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more maximum Life`,
  },
  {
    zhPattern: /^(?:最大能量护盾|能量护盾上限)总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less maximum Energy Shield`,
  },
  {
    zhPattern: /^(?:最大能量护盾|能量护盾上限)总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more maximum Energy Shield`,
  },
  {
    zhPattern: /^你的抗性上限为\s*(\d+)%$/,
    toEn: (_, v) => `Your Maximum Resistances are ${v}%`,
  },
  {
    zhPattern: /^每个暴击球使所有元素抗性\s*([+-]?\d+)%$/,
    toEn: (_, v) => `${v}% to all Elemental Resistances per Power Charge`,
  },
  {
    zhPattern: /^每件有(火焰|冰霜|冰冷|闪电|混沌)抗性词缀的装备物品[，,]\s*使(火焰|冰霜|冰冷|闪电|混沌)[与和](火焰|冰霜|冰冷|闪电|混沌)抗性\s*\+(\d+)%$/,
    toEn: (_, condEl, e1, e2, v) =>
      `+${v}% to ${ZH_DAMAGE_TYPE_TO_EN[e1] ?? e1} and ${ZH_DAMAGE_TYPE_TO_EN[e2] ?? e2} Resistances per Equipped Item with a ${ZH_DAMAGE_TYPE_TO_EN[condEl] ?? condEl} Resistance Modifier`,
  },
  {
    zhPattern: /^(前缀|后缀)效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, affix, v) => `${v}% increased effect of ${affix === '前缀' ? 'Prefix' : 'Suffix'} Modifiers`,
  },
  {
    zhPattern: /^(力量|敏捷|智慧)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, attr, v) => `${v}% increased ${ZH_ATTR_TO_EN[attr] ?? attr}`,
  },
  {
    zhPattern: /^(?:所有|全)属性(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attributes`,
  },
  {
    zhPattern: /^获得等同(?:于)?(?:最大生命|生命上限)\s*(\d+)%\s*的额外(?:最大)?能量护盾$/,
    toEn: (_, v) => `Gain ${v}% of Maximum Life as Extra Maximum Energy Shield`,
  },
  {
    zhPattern: /^\+?(\d+)%\s*的护甲同样作用于元素伤害$/,
    toEn: (_, v) => `${v}% of Armour also applies to Elemental Damage`,
  },
  {
    zhPattern: /^镶嵌的增幅器物品效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased effect of Socketed Items`,
  },
  {
    zhPattern: /^镶嵌在该物品上的雕像获得其自身的绑定词缀的强化效果$/,
    toEn: () => 'Idols socketed in this item gain the benefits of their Bonded modifiers',
  },
  {
    zhPattern: /^已装备的头盔每有\s*(\d+)\s*点护甲[，,]\s*(?:最大生命|生命上限)\s*\+(\d+)$/,
    toEn: (_, per, val) => `+${val} to maximum Life per ${per} Armour on Equipped Helmet`,
  },
  {
    zhPattern: /^装备法器的能量护盾(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Energy Shield from Equipped Focus`,
  },
  {
    zhPattern: /^同时获得\s*(\d+)\s*防卫$/,
    toEn: (_, v) => `+${v} to Ward`,
  },
  {
    zhPattern: /^冷却回复速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Cooldown Recovery Rate`,
  },
  {
    zhPattern: /^召唤生物的暴击伤害加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Critical Damage Bonus`,
  },
  {
    zhPattern: /^具有\s*(\d+)\s*个(?:咒|护)符位$/,
    toEn: (_, v) => `Has ${v} Charm Slots`,
  },
  {
    zhPattern: /^(?:(火焰|冰霜|冰冷|闪电|混沌)[和与](火焰|冰霜|冰冷|闪电|混沌)抗性\s*\+?(\d+)%|\+(\d+)%\s*(火焰|冰霜|冰冷|闪电|混沌)[和与](火焰|冰霜|冰冷|闪电|混沌)抗性)$/,
    toEn: (_, e1, e2, v1, v2, e3, e4) => {
      const v = v1 || v2;
      const first = ZH_DAMAGE_TYPE_TO_EN[e1 || e3] ?? (e1 || e3);
      const second = ZH_DAMAGE_TYPE_TO_EN[e2 || e4] ?? (e2 || e4);
      return `+${v}% to ${first} and ${second} Resistances`;
    },
  },
  {
    zhPattern: /^(火焰|冰霜|冰冷|闪电|混沌)抗性上限\s*([+-]?\d+)%$/,
    toEn: (_, el, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^([+-]?\d+)%\s*(?:最大)?(火焰|冰霜|冰冷|闪电|混沌)抗性上限$/,
    toEn: (_, v, el) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^\+(\d+)%\s*最大(火焰|冰霜|冰冷|闪电|混沌)抗性$/,
    toEn: (_, v, el) => `+${v}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^(火焰|冰霜|冰冷|闪电|混沌)抗性\s*([+-]?\d+)%$/,
    toEn: (_, el, v) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^([+-]?\d+)%\s*(火焰|冰霜|冰冷|闪电|混沌)抗性$/,
    toEn: (_, v, el) => `${v.startsWith('-') ? v : `+${v.replace(/^\+/, '')}`}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  // Added flat damage
  {
    zhPattern: /^(?:击中)?附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?(?:基础)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) => `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^法术附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?(?:基础)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) => `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage to Spells`,
  },
  {
    zhPattern: /^攻击附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?(?:基础)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) => `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage to Attacks`,
  },
  // Gain as Extra Damage (PoE 1 & PoE 2)
  {
    zhPattern: /^获得相当于伤害\s*(\d+)%\s*的所有元素额外伤害$/,
    toEn: (_, v) => `Gain ${v}% of Damage as Extra Damage of all Elements`,
  },
  {
    zhPattern: /^获得相当于伤害\s*(\d+)%\s*的额外(火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得相当于物理伤害\s*(\d+)%\s*的额外(火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Physical Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得相当于元素伤害\s*(\d+)%\s*的额外混沌伤害$/,
    toEn: (_, v) => `Gain ${v}% of Elemental Damage as Extra Chaos Damage`,
  },
  // Increased / More Damage
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌|元素)伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, el, v) => `${v}% increased ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^攻击(?:技能的?)?(物理|火焰|冰霜|冰冷|闪电|混沌|元素)伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, el, v) => `${v}% increased ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage with Attack Skills`,
  },
  {
    zhPattern: /^法术伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spell Damage`,
  },
  {
    zhPattern: /^攻击伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Damage`,
  },
  {
    zhPattern: /^投射物伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Projectile Damage`,
  },
  {
    zhPattern: /^近战物理伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Melee Physical Damage`,
  },
  {
    zhPattern: /^近战伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Melee Damage`,
  },
  {
    zhPattern: /^范围伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Area Damage`,
  },
  {
    zhPattern: /^伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌|元素)伤害总增\s*(\d+)%$/,
    toEn: (_, el, v) => `${v}% more ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^法术伤害总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more Spell Damage`,
  },
  {
    zhPattern: /^攻击伤害总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more Attack Damage`,
  },
  {
    zhPattern: /^伤害总增\s*(\d+)%$/,
    toEn: (_, v) => `${v}% more Damage`,
  },
  // Speed
  {
    zhPattern: /^攻击[和与]施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack and Cast Speed`,
  },
  {
    zhPattern: /^攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed`,
  },
  {
    zhPattern: /^施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Cast Speed`,
  },
  {
    zhPattern: /^移动速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Movement Speed`,
  },
  // Crit
  {
    zhPattern: /^法术暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Strike Chance for Spells`,
  },
  {
    zhPattern: /^全局暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Global Critical Strike Chance`,
  },
  {
    zhPattern: /^(?:攻击)?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Strike Chance`,
  },
  {
    zhPattern: /^(?:全局|法术)?暴击伤害加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `+${v}% to Global Critical Strike Multiplier`,
  },
  {
    zhPattern: /^(?:全局|法术)?暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `+${v}% to Global Critical Strike Multiplier`,
  },
  {
    zhPattern: /^\+(\d+)%\s*(?:全局|法术)?暴击伤害加成$/,
    toEn: (_, v) => `+${v}% to Global Critical Strike Multiplier`,
  },
  // Accuracy, Block, Spell Suppression, Regen, Mana Regen, Penetration
  {
    zhPattern: /^(?:命中值?\s*\+?(\d+)|\+(\d+)\s*点?命中值?)$/,
    toEn: (_, a, b) => `+${a || b} to Accuracy Rating`,
  },
  {
    zhPattern: /^命中值?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Accuracy Rating`,
  },
  {
    zhPattern: /^魔力(?:再生率|回复速度)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Mana Regeneration Rate`,
  },
  {
    zhPattern: /^(?:法术伤害压制率\s*\+?(\d+)%|\+(\d+)%\s*法术伤害压制率)$/,
    toEn: (_, a, b) => `+${a || b}% chance to Suppress Spell Damage`,
  },
  {
    zhPattern: /^(?:\+(\d+)%\s*攻击格挡(?:率|几率)|攻击格挡(?:率|几率)\s*\+?(\d+)%)$/,
    toEn: (_, a, b) => `+${a || b}% Chance to Block Attack Damage`,
  },
  {
    zhPattern: /^(?:\+(\d+)%\s*法术格挡(?:率|几率)|法术格挡(?:率|几率)\s*\+?(\d+)%)$/,
    toEn: (_, a, b) => `+${a || b}% Chance to Block Spell Damage`,
  },
  {
    zhPattern: /^(?:每秒再生\s*(\d+(?:\.\d+)?)\s*(?:点)?生命|每秒(?:生命再生|回复)\s*(\d+(?:\.\d+)?)\s*(?:点)?生命?)$/,
    toEn: (_, a, b) => `Regenerate ${a || b} Life per second`,
  },
  {
    zhPattern: /^每秒(?:再生|回复|生命再生)\s*(\d+(?:\.\d+)?)%\s*(?:最大)?生命$/,
    toEn: (_, v) => `Regenerate ${v}% of Life per second`,
  },
  {
    zhPattern: /^(?:伤害|该武器的攻击)穿透\s*(\d+)%\s*的?(火焰|冰霜|冰冷|闪电|混沌|元素)抗性$/,
    toEn: (_, v, el) => `Damage Penetrates ${v}% ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^武器攻击的基础暴击率为\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Base Critical Strike Chance for Attacks with Weapons is ${v}%`,
  },
  {
    zhPattern: /^击中基础暴击率\s*\+?(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Hits have +${v}% to Critical Strike Chance`,
  },
  {
    zhPattern: /^装备的胸甲提供的护甲翻倍$/,
    toEn: () => `Armour from Equipped Body Armour is doubled`,
  },
  {
    zhPattern: /^护甲值的\s*(\d+)%\s*同样作用于承受的火焰、冰霜和闪电击中伤害$/,
    toEn: (_, v) => `${v}% of Armour applies to Fire, Cold and Lightning Damage taken from Hits`,
  },
  {
    zhPattern: /^最大(暴击|狂怒|耐力)球数量\s*\+?(\d+)$/,
    toEn: (_, charge, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `+${v} to Maximum ${lookupStatTerm(map, charge)} Charges`;
    },
  },
  {
    zhPattern: /^非诅咒光环效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased effect of Non-Curse Auras from your Skills`,
  },
  {
    zhPattern: /^诅咒效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Effect of your Curses`,
  },
  {
    zhPattern: /^(\d+)%\s*闪电伤害转化为冰霜伤害$/,
    toEn: (_, v) => `${v}% of Lightning Damage Converted to Cold Damage`,
  },
  {
    zhPattern: /^(\d+)%\s*冰霜伤害转化为火焰伤害$/,
    toEn: (_, v) => `${v}% of Cold Damage Converted to Fire Damage`,
  },
  {
    zhPattern: /^(\d+)%\s*火焰伤害转化为混沌伤害$/,
    toEn: (_, v) => `${v}% of Fire Damage Converted to Chaos Damage`,
  },
  {
    zhPattern: /^额外物理伤害减免\s*\+?(\d+)%$/,
    toEn: (_, v) => `+${v}% additional Physical Damage Reduction`,
  },
  {
    zhPattern: /^每个(暴击|狂怒|耐力)球使(法术)?伤害提高\s*(\d+)%$/,
    toEn: (_, charge, spell, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `${v}% increased ${spell ? 'Spell ' : ''}Damage per ${lookupStatTerm(map, charge)} Charge`;
    },
  },
  {
    zhPattern: /^每个暴击球提供\s*\+?(\d+)%\s*暴击伤害加成$/,
    toEn: (_, v) => `+${v}% to Critical Strike Multiplier per Power Charge`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点(力量|敏捷|智慧)使(法术|攻击)?伤害提高\s*(\d+)%$/,
    toEn: (_, n, attr, scope, v) => {
      const scopeEn = scope === '法术' ? 'Spell ' : scope === '攻击' ? 'Attack ' : '';
      return `${v}% increased ${scopeEn}Damage per ${n} ${ZH_ATTR_TO_EN[attr] ?? attr}`;
    },
  },
  {
    zhPattern: /^伤害的\s*(\d+(?:\.\d+)?)%\s*偷取为(生命|能量护盾|魔力)$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 能量护盾: 'Energy Shield', 魔力: 'Mana' };
      return `${v}% of Damage Leeched as ${lookupStatTerm(map, pool)}`;
    },
  },
  {
    zhPattern: /^获得等同于最大魔力\s*(\d+)%\s*的额外最大能量护盾$/,
    toEn: (_, v) => `Gain ${v}% of Maximum Mana as Extra Maximum Energy Shield`,
  },
  {
    zhPattern: /^周围敌人的(火焰|冰霜|闪电|混沌)抗性\s*([+-]?\d+)%$/,
    toEn: (_, el, v) => `Nearby Enemies have ${v}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
  },
  {
    zhPattern: /^被你嘲讽的敌人承受的伤害提高\s*(\d+)%$/,
    toEn: (_, v) => `Enemies Taunted by you take ${v}% increased Damage`,
  },
  {
    zhPattern: /^闪避值和护甲提高\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating and Armour`,
  },
  {
    zhPattern: /^最小(暴击|狂怒|耐力)球数量\s*\+?(\d+)$/,
    toEn: (_, charge, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `+${v} to Minimum ${lookupStatTerm(map, charge)} Charges`;
    },
  },
  {
    zhPattern: /^每点怒火(?:同时)?提供\s*(\d+)%\s*攻击速度(?:提高|增加)$/,
    toEn: (_, v) => `Every Rage also grants ${v}% increased Attack Speed`,
  },
  {
    zhPattern: /^力量的伤害加成也作用于所有法术伤害$/,
    toEn: () => `Strength's Damage bonus applies to all Spell Damage as well`,
  },
  {
    zhPattern: /^受到的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage taken`,
  },
  // Skill Gem Level & Quality bonuses (PoE 1 & PoE 2 Chinese/TW clipboard / custom mods)
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有技能(?:宝石|石)的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, b) => `+${a || b} to Level of all Skill Gems`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有技能的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, b) => `+${a || b} to Level of all Skills`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有(火焰|冰霜|冰冷|闪电|物理|混沌|元素)法术技能(?:宝石|石)?的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, el, b) => `+${a || b} to Level of all ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Spell Skill Gems`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*)?所有(法术|攻击|近战|投射物|弓|召唤生物|光环|诅咒|火焰|冰霜|冰冷|闪电|物理|混沌|元素)技能(?:宝石|石)?的?等级(?:\s*\+(\d+))?$/,
    toEn: (_, a, tag, b) => {
      const map: Record<string, string> = {
        法术: 'Spell',
        攻击: 'Attack',
        近战: 'Melee',
        投射物: 'Projectile',
        弓: 'Bow',
        召唤生物: 'Minion',
        光环: 'Aura',
        诅咒: 'Curse',
        ...ZH_DAMAGE_TYPE_TO_EN,
      };
      return `+${a || b} to Level of all ${lookupStatTerm(map, tag)} Skill Gems`;
    },
  },
  {
    zhPattern: /^(?:\+(\d+)%\s*)?所有技能(?:宝石|石)?的?品质(?:\s*\+(\d+)%)?$/,
    toEn: (_, a, b) => `+${a || b}% to Quality of all Skill Gems`,
  },
  {
    zhPattern: /^所有元素抗性上限\s*\+(\d+)%$/,
    toEn: (_, v) => `+${v}% to all maximum Elemental Resistances`,
  },
  {
    zhPattern: /^此物品上插槽中(?:(?:火焰|冰霜|冰冷|闪电|物理|混沌|元素|召唤生物|法术|攻击|光环|辅助|力量|敏捷|智慧)?)?(?:技能)?宝石等级\s*\+(\d+)$/,
    toEn: (full, v) => {
      const m = full.match(/插槽中(火焰|冰霜|冰冷|闪电|物理|混沌|元素|召唤生物|法术|攻击|光环|辅助|力量|敏捷|智慧)/);
      const map: Record<string, string> = {
        召唤生物: 'Minion',
        法术: 'Spell',
        攻击: 'Attack',
        光环: 'Aura',
        辅助: 'Support',
        力量: 'Strength',
        敏捷: 'Dexterity',
        智慧: 'Intelligence',
        ...ZH_DAMAGE_TYPE_TO_EN,
      };
      const tag = m?.[1] ? `${map[m[1]] ?? m[1]} ` : '';
      return `+${v} to Level of Socketed ${tag}Gems`;
    },
  },
  // PoE 2 Crossbow reload / bolt count
  {
    zhPattern: /^(?:弩|十字弓)装填速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Crossbow Reload Speed`,
  },
  {
    zhPattern: /^(?:弩|十字弓)可额外装填\s*1\s*发弩箭$/,
    toEn: () => 'Crossbows load an additional Bolt',
  },
  {
    zhPattern: /^可额外装填\s*1\s*发弩箭$/,
    toEn: () => 'Loads an additional Bolt',
  },
  {
    zhPattern: /^有\s*(\d+)%\s*几率不消耗弩箭$/,
    toEn: (_, v) => `${v}% chance to not consume a Bolt`,
  },
  // PoE 2 Archon / Culling / Spirit / Reservation / Exposure / Curse & Ailment Magnitudes
  {
    zhPattern: /^执政官增益效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Effect of Archon Buffs on you`,
  },
  {
    zhPattern: /^扑杀阈值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Culling Strike Threshold`,
  },
  {
    zhPattern: /^扑杀$/,
    toEn: () => 'Culling Strike',
  },
  {
    zhPattern: /^(?:最大)?精魂(?:上限)?(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spirit`,
  },
  {
    zhPattern: /^精魂保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spirit Reservation Efficiency`,
  },
  {
    zhPattern: /^技能的?魔力保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Mana Reservation Efficiency of Skills`,
  },
  {
    zhPattern: /^(?:你施加的)?诅咒幅度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Curse Magnitudes`,
  },
  {
    zhPattern: /^光环技能幅度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Aura Skills have ${v}% increased Magnitude`,
  },
  {
    zhPattern: /^你可以额外施加\s*1\s*个诅咒$/,
    toEn: () => 'You can apply an additional Curse',
  },
  {
    zhPattern: /^你施加的曝露使对应抗性额外降低\s*(\d+)%$/,
    toEn: (_, v) => `Exposure you inflict lowers the affected Resistance by an additional ${v}%`,
  },
  {
    zhPattern: /^你施加的(火焰|冰霜|冰冷|闪电)曝露使总(?:火焰|冰霜|冰冷|闪电)抗性额外降低\s*(\d+)%$/,
    toEn: (_, el, v) => {
      const enEl = ZH_DAMAGE_TYPE_TO_EN[el] ?? el;
      return `${enEl} Exposure you inflict lowers Total ${enEl} Resistance by an extra ${v}%`;
    },
  },
  {
    zhPattern: /^(?:你施加的)?凋零(?:幅度|效果)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Withered Magnitude`,
  },
  {
    zhPattern: /^(?:你施加的)?感电(?:幅度|效果)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Magnitude of Shock you inflict`,
  },
  {
    zhPattern: /^(?:符文)?结界恢复速度加快\s*(\d+)%$/,
    toEn: (_, v) => `${v}% faster Restoration of Ward`,
  },
  // PoE 1 Impale / Overleech / Suppression / DoT Multiplier
  {
    zhPattern: /^攻击击中时有\s*(\d+)%\s*几率穿刺敌人$/,
    toEn: (_, v) => `${v}% chance to Impale Enemies on Hit with Attacks`,
  },
  {
    zhPattern: /^穿刺效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Impale Effect`,
  },
  {
    zhPattern: /^未保留生命回满时不会移除生命偷取效果$/,
    toEn: () => 'Life Leech effects are not removed when Unreserved Life is Filled',
  },
  {
    zhPattern: /^压制法术伤害时额外防止\s*\+?(\d+)%\s*伤害$/,
    toEn: (_, v) => `Prevent +${v}% of Suppressed Spell Damage`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌)?持续伤害加成\s*\+?(\d+)%$/,
    toEn: (_, el, v) =>
      el
        ? `+${v}% to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage over Time Multiplier`
        : `+${v}% to Damage over Time Multiplier`,
  },
  // Keystones (PoE 1 3.30 / Timeless / Bloodline & PoE 2)
  { zhPattern: /^灵魂[升昇]华$/, toEn: () => 'Transfiguration of Soul' },
  { zhPattern: /^心灵[升昇]华$/, toEn: () => 'Transfiguration of Mind' },
  { zhPattern: /^躯体[升昇]华$/, toEn: () => 'Transfiguration of Body' },
  { zhPattern: /^腐化之魂$/, toEn: () => 'Corrupted Soul' },
  { zhPattern: /^神圣血肉$/, toEn: () => 'Divine Flesh' },
  { zhPattern: /^永恒青春$/, toEn: () => 'Eternal Youth' },
  { zhPattern: /^苦痛灵曲$/, toEn: () => 'Pain Attunement' },
  { zhPattern: /^钢铁意志$/, toEn: () => 'Iron Will' },
  { zhPattern: /^零点射击$/, toEn: () => 'Point Blank' },
  { zhPattern: /^巨人之血$/, toEn: () => "Giant's Blood" },
  // PoE 2 WeGame CN high-frequency item & passive lines (Wave 6G Addendum)
  {
    zhPattern: /^(?:(?:暴击几率|暴击率)\s*\+(\d+(?:\.\d+)?)%|\+(\d+(?:\.\d+)?)%\s*(?:暴击几率|暴击率))$/,
    toEn: (_, a, b) => `+${a || b}% to Critical Hit Chance`,
  },
  {
    zhPattern: /^(暴击|狂怒|耐力)球数量上限\s*\+?(\d+)$/,
    toEn: (_, charge, v) => {
      const map: Record<string, string> = { 暴击: 'Power', 狂怒: 'Frenzy', 耐力: 'Endurance' };
      return `+${v} to Maximum ${lookupStatTerm(map, charge)} Charges`;
    },
  },
  {
    zhPattern: /^召唤生物的?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions deal ${v}% increased Damage`,
  },
  {
    zhPattern: /^投射物速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Projectile Speed`,
  },
  {
    zhPattern: /^获得相当于闪避值\s*(\d+)%\s*的偏转值$/,
    toEn: (_, v) => `Gain Deflection Rating equal to ${v}% of Evasion Rating`,
  },
  {
    zhPattern: /^将所受伤害的\s*(\d+(?:\.\d+)?)%\s*吸纳为(生命|魔力|能量护盾)$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `${v}% of Damage Taken Recouped as ${lookupStatTerm(map, pool)}`;
    },
  },
  {
    zhPattern: /^生命每秒再生\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Regenerate ${v}% of Life per second`,
  },
  {
    zhPattern: /^生命每秒再生\s*(\d+(?:\.\d+)?)$/,
    toEn: (_, v) => `Regenerate ${v} Life per second`,
  },
  {
    zhPattern: /^在场的友军获得相当于伤害\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) =>
      `Allies in your Presence Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^在场的敌人根据最低的抗性抵抗元素伤害$/,
    toEn: () => 'Enemies in your Presence resist Elemental Damage based on their Lowest Resistance',
  },
  {
    zhPattern: /^属性需求(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Attribute Requirements`,
  },
  {
    zhPattern: /^你受到的诅咒效果(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, v) =>
      `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Effect of Curses on you`,
  },
  {
    zhPattern: /^晕眩阈值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Stun Threshold`,
  },
  {
    zhPattern: /^(?:\+(\d+)\s*晕眩阈值|晕眩阈值\s*\+(\d+))$/,
    toEn: (_, a, b) => `+${a || b} to Stun Threshold`,
  },
  // Wave 6H: High-frequency poe2-wegame-cn combat, defence, minion, presence, flask & unique lines
  { zhPattern: /^你不具有精魂$/, toEn: () => 'You have no Spirit' },
  { zhPattern: /^你不具有元素抗性$/, toEn: () => 'You have no Elemental Resistances' },
  {
    zhPattern: /^(\d+)%\s*的伤害优先从魔力扣除$/,
    toEn: (_, v) => `${v}% of Damage is taken from Mana before Life`,
  },
  {
    zhPattern: /^(?:最大生命|生命上限)的\s*(\d+)%\s*转化为能量护盾$/,
    toEn: (_, v) => `${v}% of Maximum Life Converted to Energy Shield`,
  },
  {
    zhPattern: /^你的暴击伤害加成为\s*(\d+)%$/,
    toEn: (_, v) => `Your Critical Damage Bonus is ${v}%`,
  },
  {
    zhPattern: /^攻击伤害的暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus for Attack Damage`,
  },
  {
    zhPattern: /^法术伤害的暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus for Spells`,
  },
  {
    zhPattern: /^战矛暴击伤害加成\s*\+?(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus with Spears`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?(?:最大生命|生命上限)使非吟唱(?:法术|技能)的(?:法术)?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, per, v) => `Non-Channelling Spells have ${v}% increased Critical Hit Chance per ${per} maximum Life`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?(?:最大生命|生命上限)使非吟唱(?:法术|技能)的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, per, v) => `Non-Channelling Spells deal ${v}% increased Damage per ${per} maximum Life`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?(?:最大魔力|魔力上限)使非吟唱(?:法术|技能)的(?:法术)?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, per, v) => `Non-Channelling Spells have ${v}% increased Critical Hit Chance per ${per} maximum Mana`,
  },
  {
    zhPattern: /^消耗生命的法术造成的法术伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spell Damage with Spells that Cost Life`,
  },
  {
    zhPattern: /^召唤生物的攻击[和与]施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Attack and Cast Speed`,
  },
  {
    zhPattern: /^召唤生物的暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Critical Hit Chance`,
  },
  {
    zhPattern: /^召唤生物的(?:生命上限|最大生命)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased maximum Life`,
  },
  {
    zhPattern: /^召唤生物有\s*\+?(\d+)%\s*(?:所有|全)?元素抗性$/,
    toEn: (_, v) => `Minions have +${v}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^召唤生物技能的保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minion Skills have ${v}% increased Reservation Efficiency`,
  },
  {
    zhPattern: /^技能的精魂保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Spirit Reservation Efficiency of Skills`,
  },
  {
    zhPattern: /^在场的友军(?:造成的)?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Allies in your Presence deal ${v}% increased Damage`,
  },
  {
    zhPattern: /^在场的友军的暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Allies in your Presence have ${v}% increased Critical Hit Chance`,
  },
  {
    zhPattern: /^在场的友军附加\s*(\d+)\s*(?:-|–|~|到|至)\s*(\d+)\s*点?攻击(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) =>
      `Allies in your Presence deal ${min} to ${max} additional Attack ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^在场的友军每秒再生\s*(\d+(?:\.\d+)?)\s*点?生命$/,
    toEn: (_, v) => `Allies in your Presence Regenerate ${v} Life per second`,
  },
  {
    zhPattern: /^在场的友军每秒再生(?:生命上限|最大生命)\s*(\d+(?:\.\d+)?)%\s*的生命$/,
    toEn: (_, v) => `Allies in your Presence Regenerate ${v}% of maximum Life per second`,
  },
  {
    zhPattern: /^在场范围(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Presence Area of Effect`,
  },
  {
    zhPattern: /^物理攻击伤害的\s*(\d+(?:\.\d+)?)%\s*转化为(生命|魔力|能量护盾)偷取$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `${v}% of Physical Attack Damage Leeched as ${lookupStatTerm(map, pool)}`;
    },
  },
  {
    zhPattern: /^格挡(?:几率|率)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Block chance`,
  },
  {
    zhPattern: /^物品稀有度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Rarity of Items found`,
  },
  {
    zhPattern: /^持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Duration`,
  },
  {
    zhPattern: /^此药剂无法使用[，,]\s*但效果持续生效$/,
    toEn: () => 'This Flask cannot be used, but its Effect is always active',
  },
  {
    zhPattern: /^装备的戒指加成效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased bonuses gained from Equipped Rings`,
  },
  {
    zhPattern: /^击败敌人时有\s*(\d+)%\s*的几率获得一个能量球$/,
    toEn: (_, v) => `${v}% chance to gain a Charge on Kill`,
  },
  {
    zhPattern: /^(生命|魔力|能量护盾)在击败敌人时恢复\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, pool, v) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `Recover ${v}% of ${lookupStatTerm(map, pool)} on Kill`;
    },
  },
  {
    zhPattern: /^你身上的执政官增益效果(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Effect of Archon Buffs on you`,
  },
  {
    zhPattern: /^(?:你施加的)?诅咒强度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Curse Magnitudes`,
  },
  {
    zhPattern: /^变形时伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage while Shapeshifted`,
  },
  { zhPattern: /^效果期间获得猛攻$/, toEn: () => 'Gain Onslaught during Effect' },
  {
    zhPattern: /^未保留的生命全满时不移除效果$/,
    toEn: () => 'Effects are not removed when Unreserved Life is Filled',
  },
  {
    zhPattern: /^法术的魔力消耗效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Mana Cost Efficiency of Spells`,
  },
  {
    zhPattern: /^生命回复总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less Life Recovery`,
  },
  // Wave 6I: Rare/Unique enemy conditional damage (caught on poe2-wegame-254w8rfct6)
  {
    zhPattern: /^对稀有或传奇敌人的(攻击|法术)?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, scope, v) => {
      const scopeEn = scope === '攻击' ? 'Attack ' : scope === '法术' ? 'Spell ' : '';
      return `${v}% increased ${scopeEn}Damage against Rare or Unique Enemies`;
    },
  },
  {
    zhPattern: /^对传奇敌人的(攻击|法术)?伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, scope, v) => {
      const scopeEn = scope === '攻击' ? 'Attack ' : scope === '法术' ? 'Spell ' : '';
      return `${v}% increased ${scopeEn}Damage against Unique Enemies`;
    },
  },
  // Wave 6M: Remaining top poe2-wegame-cn Bonded, Flask, Charm & Affix lines
  {
    zhPattern: /^使用时开始能量护盾充能$/,
    toEn: () => 'Energy Shield Recharge starts on use',
  },
  {
    zhPattern: /^效果期间将所受伤害的\s*(\d+(?:\.\d+)?)%\s*吸纳为(生命|魔力|能量护盾)$/,
    toEn: (_, v, pool) => {
      const map: Record<string, string> = { 生命: 'Life', 魔力: 'Mana', 能量护盾: 'Energy Shield' };
      return `${v}% of Damage Taken Recouped as ${lookupStatTerm(map, pool)} during Effect`;
    },
  },
  {
    zhPattern: /^效果期间被敌人击中时获得\s*(\d+)\s*点?怒火$/,
    toEn: (_, v) => `Gain ${v} Rage when Hit by an Enemy during Effect`,
  },
  {
    zhPattern: /^效果期间不具有固有的怒火损失$/,
    toEn: () => 'No inherent loss of Rage during Effect',
  },
  {
    zhPattern: /^执政官间隔期的消减速度加快\s*(\d+)%$/,
    toEn: (_, v) => `Archon recovery period expires ${v}% faster`,
  },
  {
    zhPattern: /^获得一个能量球时[，,]\s*有\s*(\d+)%\s*的几率随机获得一个额外的能量球$/,
    toEn: (_, v) => `${v}% chance to gain an additional random Charge when you gain a Charge`,
  },
  {
    zhPattern: /^你受到的异常状态的减速强度(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Slowing Potency of Debuffs on you`,
  },
  {
    zhPattern: /^你使用的(?:咒|护)符有\s*(\d+)%\s*的几率不消耗充能$/,
    toEn: (_, v) => `${v}% chance for Charms you use to not consume Charges`,
  },
  {
    zhPattern: /^充能次数(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charges`,
  },
  {
    zhPattern: /^获得的充能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charges gained`,
  },
  {
    zhPattern: /^每次使用消耗的充能次数(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Charges per use`,
  },
  {
    zhPattern: /^回复量(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, v) =>
      `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Amount Recovered`,
  },
  {
    zhPattern: /^允许的(前缀|后缀)\s*([+-]?\d+)$/,
    toEn: (_, kind, v) => `${v} ${kind === '前缀' ? 'Prefix' : 'Suffix'} Modifier allowed`,
  },
  {
    zhPattern: /^生命回复(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Life Recovery`,
  },
  // Wave 7A poe2-wegame-cn near-5% combat, weapon, ailment, defence & flask/charm blitz
  {
    zhPattern: /^(?:节杖|细杖)的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Quarterstaves`,
  },
  {
    zhPattern: /^战矛的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Spears`,
  },
  {
    zhPattern: /^战矛的暴击伤害加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Critical Damage Bonus with Spears`,
  },
  {
    zhPattern: /^战弩的攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed with Crossbows`,
  },
  {
    zhPattern: /^弓类技能伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Bow Skills`,
  },
  {
    zhPattern: /^弓类伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Bows`,
  },
  {
    zhPattern: /^弓类攻击的攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed with Bows`,
  },
  {
    zhPattern: /^箭矢速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Arrow Speed`,
  },
  {
    zhPattern: /^技能效果持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Skill Effect Duration`,
  },
  {
    zhPattern: /^战吼速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Warcry Speed`,
  },
  {
    zhPattern: /^法术技能的效果区域(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Area of Effect of Spell Skills`,
  },
  {
    zhPattern: /^获得相当于(?:伤害|总伤害)\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得相当于元素伤害\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Elemental Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得等同\s*(\d+)%\s*伤害的\s*1\s*个随机元素伤害$/,
    toEn: (_, v) => `Gain ${v}% of Damage as Extra Damage of a random Element`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|元素)伤害的\s*(\d+)%\s*转化为(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, from, v, to) =>
      `${v}% of ${ZH_DAMAGE_TYPE_TO_EN[from] ?? from} Damage Converted to ${ZH_DAMAGE_TYPE_TO_EN[to] ?? to} Damage`,
  },
  {
    zhPattern: /^你造成的(异常状态|伤害性异常状态|伤害型异常状态|中毒|流血|点燃|感电|冰缓|冰冻)强度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, kind, v) => {
      const map: Record<string, string> = {
        异常状态: 'Ailments',
        伤害性异常状态: 'Damaging Ailments',
        伤害型异常状态: 'Damaging Ailments',
        中毒: 'Poison',
        流血: 'Bleeding',
        点燃: 'Ignite',
        感电: 'Shock',
        冰缓: 'Chill',
        冰冻: 'Freeze',
      };
      return `${v}% increased Magnitude of ${map[kind] ?? kind} you inflict`;
    },
  },
  {
    zhPattern: /^伤害(?:型|性)异常状态生效速度加快\s*(\d+)%$/,
    toEn: (_, v) => `Damaging Ailments deal damage ${v}% faster`,
  },
  {
    zhPattern: /^敌人受到伤害(?:性|型)异常状态的持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Duration of Damaging Ailments on Enemies`,
  },
  {
    zhPattern: /^中毒持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Poison Duration`,
  },
  {
    zhPattern: /^元素异常状态阈值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Elemental Ailment Threshold`,
  },
  {
    zhPattern: /^能量护盾充能率(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Energy Shield Recharge Rate`,
  },
  {
    zhPattern: /^能量护盾充能时间提前\s*(\d+)%$/,
    toEn: (_, v) => `${v}% faster start of Energy Shield Recharge`,
  },
  {
    zhPattern: /^装备身体护甲的(护甲|闪避值|能量护盾)(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, def, v) => {
      const map: Record<string, string> = {
        护甲: 'Armour',
        闪避值: 'Evasion Rating',
        能量护盾: 'Energy Shield',
      };
      return `${v}% increased ${map[def] ?? def} from Equipped Body Armour`;
    },
  },
  {
    zhPattern: /^装备箭袋获得的加成(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased bonuses gained from Equipped Quiver`,
  },
  {
    zhPattern: /^\+?(\d+)%\s*的护甲同样作用于(火焰|冰霜|冰冷|闪电|混沌|元素)伤害$/,
    toEn: (_, v, el) => `${v}% of Armour also applies to ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^不会受到暴击所造成的额外暴击伤害$/,
    toEn: () => 'You take no Extra Damage from Critical Hits',
  },
  {
    zhPattern: /^魔力回复速度总降\s*(\d+)%$/,
    toEn: (_, v) => `${v}% less Mana Recovery Rate`,
  },
  {
    zhPattern: /^在场的友军的施法速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Allies in your Presence have ${v}% increased Cast Speed`,
  },
  {
    zhPattern: /^消耗效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Cost Efficiency`,
  },
  {
    zhPattern: /^非凡技能的保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Reservation Efficiency of Meta Skills`,
  },
  {
    zhPattern: /^召唤生物的命令技能的冷却回复速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minion Command Skills have ${v}% increased Cooldown Recovery Rate`,
  },
  {
    zhPattern: /^伙伴的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Companions deal ${v}% increased Damage`,
  },
  {
    zhPattern: /^伙伴对你的印记目标造成的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Companions deal ${v}% increased Damage to Marked Enemies`,
  },
  {
    zhPattern: /^\+(\d+)\s*怒火上限$/,
    toEn: (_, v) => `+${v} to Maximum Rage`,
  },
  {
    zhPattern: /^击中稀有和传奇敌人的伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage with Hits against Rare and Unique Enemies`,
  },
  {
    zhPattern: /^投射物每穿透一次[，,]?\s*造成的击中伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Projectiles deal ${v}% increased Damage with Hits for each enemy Pierced`,
  },
  {
    zhPattern: /^投射物每穿透一次[，,]?\s*暴击几率(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Projectiles have ${v}% increased Critical Hit Chance for each enemy Pierced`,
  },
  {
    zhPattern: /^消耗生命的法术获得\s*(\d+)%\s*的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Spells that Cost Life Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^所有被腐化法术技能宝石等级(?:提高\s*)?\+(\d+)$/,
    toEn: (_, v) => `+${v} to Level of all Corrupted Spell Skill Gems`,
  },
  {
    zhPattern: /^攻击点燃目标时附加\s*(\d+)\s*[-–~]\s*(\d+)\s*基础(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) =>
      `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage to Attacks against Ignited Enemies`,
  },
  {
    zhPattern: /^对被感电敌人附加\s*(\d+)\s*[-–~]\s*(\d+)\s*基础(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, el) =>
      `Adds ${min} to ${max} ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage against Shocked Enemies`,
  },
  {
    zhPattern: /^(\d+)%\s*的药剂回复量立即生效$/,
    toEn: (_, v) => `${v}% of Flask Recovery applied Instantly`,
  },
  {
    zhPattern: /^立即回复\s*(\d+)%\s*回复量$/,
    toEn: (_, v) => `${v}% of Recovery applied Instantly`,
  },
  {
    zhPattern: /^技能有\s*(\d+)%\s*的几率不移除能量球[，,]?\s*但仍视作消耗了它们$/,
    toEn: (_, v) => `Skills have a ${v}% chance to not remove Charges when consuming them`,
  },
  {
    zhPattern: /^每次使用消耗的充能次数(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charges per use`,
  },
  {
    zhPattern: /^药剂每秒获得\s*(\d+(?:\.\d+)?)\s*次充能$/,
    toEn: (_, v) => `Flasks gain ${v} Charges per second`,
  },
  {
    zhPattern: /^药剂生命回复速度(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, v) =>
      `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Life Recovery rate from Flasks`,
  },
  {
    zhPattern: /^获得的药剂充能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Flask Charges gained`,
  },
  {
    zhPattern: /^榴弹技能发射\s*(\d+)\s*个额外投射物$/,
    toEn: (_, n) =>
      `Grenade Skills fire ${n === '1' ? 'an additional Projectile' : `${n} additional Projectiles`}`,
  },
  {
    zhPattern: /^移动时偏转值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Deflection Rating while moving`,
  },
  {
    zhPattern: /^受到流血的持续时间(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Bleed Duration on you`,
  },
  {
    zhPattern: /^使用的咒符充能(?:降低|减少)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% reduced Charm Charges used`,
  },
  {
    zhPattern: /^奉献的生命上限(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Offerings have ${v}% increased Maximum Life`,
  },
  // Wave 7G live WeGame Bonded / Idol / Defence / Companion CN rules
  {
    zhPattern: /^每级\s*\+(\d+)\s*(?:最大生命|生命上限)$/,
    toEn: (_, v) => `+${v} to maximum Life per Level`,
  },
  {
    zhPattern: /^获得额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害[，,]?\s*其数值等同于(物理|火焰|冰霜|冰冷|闪电|元素)伤害的\s*(\d+)%$/,
    toEn: (_, toEl, fromEl, v) =>
      `Gain ${v}% of ${ZH_DAMAGE_TYPE_TO_EN[fromEl] ?? fromEl} Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[toEl] ?? toEl} Damage`,
  },
  {
    zhPattern: /^耐力球[，,]?\s*狂怒球[，,]?\s*以及暴击球的持续时间(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Endurance, Frenzy and Power Charge Duration`,
  },
  {
    zhPattern: /^变形时[，,]?\s*技能速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Skill Speed while Shapeshifted`,
  },
  {
    zhPattern: /^你在场范围内的伙伴的所有元素抗性\s*([+-]?\d+)%$/,
    toEn: (_, v) => `Companions in your Presence have ${v}% to all Elemental Resistances`,
  },
  {
    zhPattern: /^你在场范围内的伙伴的混沌抗性\s*([+-]?\d+)%$/,
    toEn: (_, v) => `Companions in your Presence have ${v}% to Chaos Resistance`,
  },
  {
    zhPattern: /^粉碎的护甲(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Armour Break`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点(?:最大生命|生命上限)使增益技能的精魂保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, div, v) => `${v}% increased Spirit Reservation Efficiency of Buff Skills per ${div} maximum Life`,
  },
  {
    zhPattern: /^所受伤害吸纳为生命时还会吸纳为能量护盾$/,
    toEn: () => 'Damage Taken Recouped as Life is also Recouped as Energy Shield',
  },
  {
    zhPattern: /^受到伤害的\s*(\d+)%\s*穿透能量护盾$/,
    toEn: (_, v) => `${v}% of Damage taken bypasses Energy Shield`,
  },
  // Wave 7H remaining live WeGame combat, defence, ailment, ward & minion CN rules
  {
    zhPattern: /^敌人每受到一种元素异常状态影响[，,]?\s*伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage for each type of Elemental Ailment on the Enemy`,
  },
  {
    zhPattern: /^(物理|火焰|冰霜|冰冷|闪电|混沌)伤害的\s*(\d+(?:\.\d+)?)%\s*转化为(生命|魔力)偷取$/,
    toEn: (_, el, v, res) =>
      `${v}% of ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage Leeched as ${res === '生命' ? 'Life' : 'Mana'}`,
  },
  {
    zhPattern: /^在场每有一种不同的伙伴[，,]?\s*伤害(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Damage per different Companion in your Presence`,
  },
  {
    zhPattern: /^(?:节杖|细杖)的攻击速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Attack Speed with Quarterstaves`,
  },
  {
    zhPattern: /^奔跑时闪避值(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Evasion Rating while Sprinting`,
  },
  {
    zhPattern: /^奔跑时移动速度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Movement Speed while Sprinting`,
  },
  {
    zhPattern: /^获得相当于(?:最大生命|生命上限)\s*(\d+)%\s*的额外符文结界上限$/,
    toEn: (_, v) => `Gain ${v}% of Maximum Life as Extra Maximum Ward`,
  },
  {
    zhPattern: /^每击败一名敌人获得\s*(\d+)\s*点?(生命|魔力)$/,
    toEn: (_, v, res) => `Gain ${v} ${res === '生命' ? 'Life' : 'Mana'} per Enemy Killed`,
  },
  {
    zhPattern: /^攻击技能的效果区域(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Area of Effect of Attack Skills`,
  },
  {
    zhPattern: /^你造成的非伤害性异常状态强度(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Magnitude of Non-Damaging Ailments you inflict`,
  },
  {
    zhPattern: /^伙伴技能的保留效能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Companion Skills have ${v}% increased Reservation Efficiency`,
  },
  {
    zhPattern: /^药剂的生命回复(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Life Recovery from Flasks`,
  },
  {
    zhPattern: /^获得的(?:咒|护)符充能(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `${v}% increased Charm Charges gained`,
  },
  {
    zhPattern: /^召唤生物的效果区域(?:提高|增加)\s*(\d+)%$/,
    toEn: (_, v) => `Minions have ${v}% increased Area of Effect`,
  },
  {
    zhPattern: /^获得额外异常状态阈值[，,]?\s*相当于(?:最大能量护盾|能量护盾上限)的\s*(\d+)%$/,
    toEn: (_, v) => `Gain Ailment Threshold equal to ${v}% of Maximum Energy Shield`,
  },
];

const EN_TO_ZH_RULES: EnToZhRule[] = [
  { enPattern: /^\+(\d+) to maximum Life$/i, toZh: (_, v) => `最大生命 +${v}` },
  { enPattern: /^\+(\d+) to maximum Mana$/i, toZh: (_, v) => `最大魔力 +${v}` },
  { enPattern: /^\+(\d+) to maximum Energy Shield$/i, toZh: (_, v) => `最大能量护盾 +${v}` },
  { enPattern: /^\+(\d+) to Spirit$/i, toZh: (_, v) => `最大精魂 +${v}` },
  { enPattern: /^(\d+)% increased maximum Life$/i, toZh: (_, v) => `最大生命提高 ${v}%` },
  { enPattern: /^(\d+)% increased maximum Energy Shield$/i, toZh: (_, v) => `最大能量护盾提高 ${v}%` },
  { enPattern: /^(\d+)% increased Energy Shield$/i, toZh: (_, v) => `能量护盾提高 ${v}%` },
  { enPattern: /^(\d+)% increased maximum Mana$/i, toZh: (_, v) => `最大魔力提高 ${v}%` },
  { enPattern: /^(\d+)% increased Armour$/i, toZh: (_, v) => `护甲提高 ${v}%` },
  { enPattern: /^(\d+)% increased Evasion Rating$/i, toZh: (_, v) => `闪避值提高 ${v}%` },
  { enPattern: /^\+(\d+) to Armour$/i, toZh: (_, v) => `护甲 +${v}` },
  { enPattern: /^\+(\d+) to Evasion Rating$/i, toZh: (_, v) => `闪避值 +${v}` },
  {
    enPattern: /^\+(\d+) to (Strength|Dexterity|Intelligence|all Attributes)$/i,
    toZh: (_, v, attr) => `${lookupStatTerm(EN_ATTR_TO_ZH, attr)} +${v}`,
  },
  {
    enPattern: /^([+-]?\d+)% to all Elemental Resistances$/i,
    toZh: (_, v) => `全元素抗性 ${v}%`,
  },
  {
    enPattern: /^\+(\d+)% to maximum (Fire|Cold|Lightning|Chaos) Resistance$/i,
    toZh: (_, v, el) => `${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}抗性上限 +${v}%`,
  },
  {
    enPattern: /^([+-]?\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/i,
    toZh: (_, v, el) => `${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}抗性 ${v}%`,
  },
  {
    enPattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to Spells$/i,
    toZh: (_, min, max, el) => `法术附加 ${min} - ${max} 点${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害`,
  },
  {
    enPattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage to Attacks$/i,
    toZh: (_, min, max, el) => `攻击附加 ${min} - ${max} 点${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害`,
  },
  {
    enPattern: /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, min, max, el) => `附加 ${min} - ${max} 点${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害`,
  },
  {
    enPattern: /^(\d+)% increased (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage with Attack Skills$/i,
    toZh: (_, v, el) => `攻击${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage$/i,
    toZh: (_, v, el) => `${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% more (Physical|Fire|Cold|Lightning|Chaos|Elemental) Damage$/i,
    toZh: (_, v, el) => `${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害总增 ${v}%`,
  },
  { enPattern: /^(\d+)% increased Spell Damage$/i, toZh: (_, v) => `法术伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Spell Damage$/i, toZh: (_, v) => `法术伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Attack Damage$/i, toZh: (_, v) => `攻击伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Attack Damage$/i, toZh: (_, v) => `攻击伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Projectile Damage$/i, toZh: (_, v) => `投射物伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Projectile Damage$/i, toZh: (_, v) => `投射物伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Melee Damage$/i, toZh: (_, v) => `近战伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Melee Damage$/i, toZh: (_, v) => `近战伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Area Damage$/i, toZh: (_, v) => `范围伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Area Damage$/i, toZh: (_, v) => `范围伤害总增 ${v}%` },
  { enPattern: /^(\d+)% increased Damage$/i, toZh: (_, v) => `伤害提高 ${v}%` },
  { enPattern: /^(\d+)% more Damage$/i, toZh: (_, v) => `伤害总增 ${v}%` },
  { enPattern: /^(\d+)% less Damage$/i, toZh: (_, v) => `伤害总降 ${v}%` },
  { enPattern: /^(\d+)% increased Attack and Cast Speed$/i, toZh: (_, v) => `攻击和施法速度提高 ${v}%` },
  { enPattern: /^(\d+)% increased Attack Speed$/i, toZh: (_, v) => `攻击速度提高 ${v}%` },
  { enPattern: /^(\d+)% more Attack Speed$/i, toZh: (_, v) => `攻击速度总增 ${v}%` },
  { enPattern: /^(\d+)% increased Cast Speed$/i, toZh: (_, v) => `施法速度提高 ${v}%` },
  { enPattern: /^(\d+)% more Cast Speed$/i, toZh: (_, v) => `施法速度总增 ${v}%` },
  { enPattern: /^(\d+)% increased Movement Speed$/i, toZh: (_, v) => `移动速度提高 ${v}%` },
  { enPattern: /^(\d+)% increased Critical Strike Chance for Spells$/i, toZh: (_, v) => `法术暴击率提高 ${v}%` },
  { enPattern: /^(\d+)% increased Critical Strike Chance$/i, toZh: (_, v) => `暴击率提高 ${v}%` },
  { enPattern: /^\+(\d+)% to Global Critical Strike Multiplier$/i, toZh: (_, v) => `全局暴击伤害加成 +${v}%` },
  { enPattern: /^\+(\d+)% to Critical Strike Multiplier$/i, toZh: (_, v) => `暴击伤害加成 +${v}%` },
  {
    enPattern: /^(?:Hits have )?\+(\d+(?:\.\d+)?)% to Critical Strike Chance$/i,
    toZh: (_, v) => `击中基础暴击率 +${v}%`,
  },
  {
    enPattern: /^Armour from Equipped Body Armour is doubled$/i,
    toZh: () => `装备的胸甲提供的护甲翻倍`,
  },
  {
    enPattern: /^(\d+)% of Armour applies to Fire, Cold and Lightning Damage taken from Hits$/i,
    toZh: (_, v) => `护甲值的 ${v}% 同样作用于承受的火焰、冰霜和闪电击中伤害`,
  },
  {
    enPattern: /^\+(\d+) to Maximum (Power|Frenzy|Endurance) Charges?$/i,
    toZh: (_, v, charge) => {
      const map: Record<string, string> = { Power: '暴击', Frenzy: '狂怒', Endurance: '耐力' };
      return `最大${lookupStatTerm(map, charge)}球数量 +${v}`;
    },
  },
  {
    enPattern: /^(\d+)% increased effect of Non-Curse Auras from your Skills$/i,
    toZh: (_, v) => `非诅咒光环效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Aura Effect$/i,
    toZh: (_, v) => `非诅咒光环效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Effect of (?:your )?Curses$/i,
    toZh: (_, v) => `诅咒效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% of Lightning Damage Converted to Cold Damage$/i,
    toZh: (_, v) => `${v}% 闪电伤害转化为冰霜伤害`,
  },
  {
    enPattern: /^(\d+)% of Cold Damage Converted to Fire Damage$/i,
    toZh: (_, v) => `${v}% 冰霜伤害转化为火焰伤害`,
  },
  {
    enPattern: /^(\d+)% of Fire Damage Converted to Chaos Damage$/i,
    toZh: (_, v) => `${v}% 火焰伤害转化为混沌伤害`,
  },
  {
    enPattern: /^\+(\d+)% additional Physical Damage Reduction$/i,
    toZh: (_, v) => `额外物理伤害减免 +${v}%`,
  },
  {
    enPattern: /^(\d+)% increased (Spell )?Damage per (Power|Frenzy|Endurance) Charge$/i,
    toZh: (_, v, spell, charge) => {
      const map: Record<string, string> = { Power: '暴击', Frenzy: '狂怒', Endurance: '耐力' };
      return `每个${lookupStatTerm(map, charge)}球使${spell ? '法术' : ''}伤害提高 ${v}%`;
    },
  },
  {
    enPattern: /^\+(\d+)% to Critical Strike Multiplier per Power Charge$/i,
    toZh: (_, v) => `每个暴击球提供 +${v}% 暴击伤害加成`,
  },
  {
    enPattern: /^(\d+)% increased (Spell |Attack |)?Damage per (\d+) (Strength|Dexterity|Intelligence)$/i,
    toZh: (_, v, scope, n, attr) => {
      const scopeZh = scope?.trim() === 'Spell' ? '法术' : scope?.trim() === 'Attack' ? '攻击' : '';
      return `每 ${n} 点${lookupStatTerm(EN_ATTR_TO_ZH, attr)}使${scopeZh}伤害提高 ${v}%`;
    },
  },
  {
    enPattern: /^(\d+(?:\.\d+)?)% of Damage Leeched as (Life|Energy Shield|Mana)$/i,
    toZh: (_, v, pool) => {
      const map: Record<string, string> = { Life: '生命', 'Energy Shield': '能量护盾', Mana: '魔力' };
      return `伤害的 ${v}% 偷取为${lookupStatTerm(map, pool)}`;
    },
  },
  {
    enPattern: /^Gain (\d+)% of Maximum Mana as Extra Maximum Energy Shield$/i,
    toZh: (_, v) => `获得等同于最大魔力 ${v}% 的额外最大能量护盾`,
  },
  {
    enPattern: /^Nearby Enemies have ([+-]?\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/i,
    toZh: (_, v, el) => `周围敌人的${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}抗性 ${v}%`,
  },
  {
    enPattern: /^Enemies Taunted by you take (\d+)% increased Damage$/i,
    toZh: (_, v) => `被你嘲讽的敌人承受的伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Evasion Rating and Armour$/i,
    toZh: (_, v) => `闪避值和护甲提高 ${v}%`,
  },
  {
    enPattern: /^\+(\d+) to Minimum (Power|Frenzy|Endurance) Charges?$/i,
    toZh: (_, v, charge) => {
      const map: Record<string, string> = { Power: '暴击', Frenzy: '狂怒', Endurance: '耐力' };
      return `最小${lookupStatTerm(map, charge)}球数量 +${v}`;
    },
  },
  { enPattern: /^\+(\d+) to Accuracy Rating$/i, toZh: (_, v) => `命中值 +${v}` },
  { enPattern: /^\+(\d+)% chance to Suppress Spell Damage$/i, toZh: (_, v) => `法术伤害压制率 +${v}%` },
  { enPattern: /^\+(\d+)% Chance to Block Attack Damage$/i, toZh: (_, v) => `攻击格挡率 +${v}%` },
  { enPattern: /^\+(\d+)% Chance to Block Spell Damage$/i, toZh: (_, v) => `法术格挡率 +${v}%` },
  { enPattern: /^Regenerate (\d+(?:\.\d+)?) Life per second$/i, toZh: (_, v) => `每秒再生 ${v} 生命` },
  { enPattern: /^Regenerate (\d+(?:\.\d+)?)% of Life per second$/i, toZh: (_, v) => `每秒再生 ${v}% 生命` },
  {
    enPattern: /^Damage Penetrates (\d+)% (Fire|Cold|Lightning|Chaos|Elemental) Resistance$/i,
    toZh: (_, v, el) => `伤害穿透 ${v}% ${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}抗性`,
  },
  {
    enPattern: /^(\d+)% of Physical Damage Converted to (Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, v, el) => `${v}% 物理伤害转化为${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害`,
  },
  {
    enPattern: /^Gain (\d+)% of Physical Damage as Extra (Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, v, el) => `获得相当于物理伤害 ${v}% 的额外${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害`,
  },
  {
    enPattern: /^Gain (\d+)% of Elemental Damage as Extra Chaos Damage$/i,
    toZh: (_, v) => `获得相当于元素伤害 ${v}% 的额外混沌伤害`,
  },
  {
    enPattern: /^Your Hits can't be Evaded$/i,
    toZh: () => `你的击中无法被闪避`,
  },
  {
    enPattern: /^Never deal Critical Strikes$/i,
    toZh: () => `永远不会造成暴击`,
  },
  {
    enPattern: /^Maximum Life becomes 1, Immune to Chaos Damage$/i,
    toZh: () => `最大生命变为 1，免疫混沌伤害`,
  },
  {
    enPattern: /^30% of Damage is taken from Mana before Life$/i,
    toZh: () => `承受伤害的 30% 优先从魔力扣除`,
  },
  {
    enPattern: /^\+(\d+) to Level of all Skill Gems$/i,
    toZh: (_, v) => `所有技能宝石等级 +${v}`,
  },
  {
    enPattern: /^\+(\d+) to Level of all Skills$/i,
    toZh: (_, v) => `所有技能等级 +${v}`,
  },
  {
    enPattern: /^\+(\d+)% to Quality of all Skill Gems$/i,
    toZh: (_, v) => `所有技能宝石品质 +${v}%`,
  },
  {
    enPattern: /^\+(\d+) to Level of all (Fire|Cold|Lightning|Physical|Chaos|Elemental) Spell (?:Skill Gems|Skills)$/i,
    toZh: (_, v, el) => {
      const map: Record<string, string> = {
        Fire: '火焰',
        Cold: '冰霜',
        Lightning: '闪电',
        Physical: '物理',
        Chaos: '混沌',
        Elemental: '元素',
      };
      return `所有${lookupStatTerm(map, el)}法术技能等级 +${v}`;
    },
  },
  {
    enPattern: /^\+(\d+) to Level of all (Spell|Attack|Melee|Projectile|Bow|Minion|Aura|Curse|Fire|Cold|Lightning|Physical|Chaos|Elemental) (?:Skill Gems|Skills)$/i,
    toZh: (_, v, tag) => {
      const map: Record<string, string> = {
        Spell: '法术',
        Attack: '攻击',
        Melee: '近战',
        Projectile: '投射物',
        Bow: '弓',
        Minion: '召唤生物',
        Aura: '光环',
        Curse: '诅咒',
        Fire: '火焰',
        Cold: '冰霜',
        Lightning: '闪电',
        Physical: '物理',
        Chaos: '混沌',
        Elemental: '元素',
      };
      return `所有${lookupStatTerm(map, tag)}技能等级 +${v}`;
    },
  },
  {
    enPattern: /^\+(\d+) to Level of Socketed Gems$/i,
    toZh: (_, v) => `此物品上插槽中宝石等级 +${v}`,
  },
  {
    enPattern: /^\+(\d+)% to all maximum Elemental Resistances$/i,
    toZh: (_, v) => `所有元素抗性上限 +${v}%`,
  },
  // PoE 2 Crossbow / Archon / Culling / Spirit / Exposure / Curse & Ailment Magnitudes / Ward
  { enPattern: /^\+(\d+) to Ward$/i, toZh: (_, v) => `结界 +${v}` },
  { enPattern: /^(\d+)% increased Ward$/i, toZh: (_, v) => `结界提高 ${v}%` },
  { enPattern: /^(\d+)% faster Restoration of Ward$/i, toZh: (_, v) => `结界恢复速度加快 ${v}%` },
  { enPattern: /^(\d+)% increased Spirit$/i, toZh: (_, v) => `精魂提高 ${v}%` },
  {
    enPattern: /^(\d+)% increased Spirit Reservation Efficiency$/i,
    toZh: (_, v) => `精魂保留效能提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Mana Reservation Efficiency of Skills$/i,
    toZh: (_, v) => `技能的魔力保留效能提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Crossbow Reload Speed$/i,
    toZh: (_, v) => `弩装填速度提高 ${v}%`,
  },
  {
    enPattern: /^Crossbows load an additional Bolt$/i,
    toZh: () => `弩可额外装填 1 发弩箭`,
  },
  {
    enPattern: /^Loads an additional Bolt$/i,
    toZh: () => `可额外装填 1 发弩箭`,
  },
  {
    enPattern: /^(\d+)% chance to not consume a Bolt$/i,
    toZh: (_, v) => `有 ${v}% 几率不消耗弩箭`,
  },
  {
    enPattern: /^(\d+)% increased Critical Spell Damage Bonus$/i,
    toZh: (_, v) => `法术暴击伤害加成提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Critical Damage Bonus$/i,
    toZh: (_, v) => `暴击伤害加成提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Effect of Archon Buffs on you$/i,
    toZh: (_, v) => `执政官增益效果提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Culling Strike Threshold$/i,
    toZh: (_, v) => `扑杀阈值提高 ${v}%`,
  },
  { enPattern: /^Culling Strike$/i, toZh: () => `扑杀` },
  {
    enPattern: /^(\d+)% increased (?:Curse Magnitudes?|Magnitude of Curses you inflict)$/i,
    toZh: (_, v) => `诅咒幅度提高 ${v}%`,
  },
  {
    enPattern: /^Aura Skills have (\d+)% increased Magnitudes?$/i,
    toZh: (_, v) => `光环技能幅度提高 ${v}%`,
  },
  {
    enPattern: /^You can apply an additional Curse$/i,
    toZh: () => `你可以额外施加 1 个诅咒`,
  },
  {
    enPattern: /^Exposure you inflict lowers the affected Resistance by an additional (\d+)%$/i,
    toZh: (_, v) => `你施加的曝露使对应抗性额外降低 ${v}%`,
  },
  {
    enPattern: /^(Fire|Cold|Lightning) Exposure you inflict lowers Total \1 Resistance by an extra (\d+)%$/i,
    toZh: (_, el, v) => {
      const zhEl = lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el);
      return `你施加的${zhEl}曝露使总${zhEl}抗性额外降低 ${v}%`;
    },
  },
  {
    enPattern: /^(\d+)% increased (?:Withered Magnitudes?|Effect of Withered)$/i,
    toZh: (_, v) => `凋零幅度提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased (?:Magnitude of Shock you inflict|Shock Magnitudes?)$/i,
    toZh: (_, v) => `感电幅度提高 ${v}%`,
  },
  // PoE 1 Impale / Overleech / Suppression / DoT Multiplier
  {
    enPattern: /^(\d+)% chance to Impale Enemies on Hit with Attacks$/i,
    toZh: (_, v) => `攻击击中时有 ${v}% 几率穿刺敌人`,
  },
  {
    enPattern: /^(\d+)% increased Impale Effect$/i,
    toZh: (_, v) => `穿刺效果提高 ${v}%`,
  },
  {
    enPattern: /^Life Leech effects are not removed when Unreserved Life is Filled$/i,
    toZh: () => `未保留生命回满时不会移除生命偷取效果`,
  },
  {
    enPattern: /^Prevent \+(\d+)% of Suppressed Spell Damage$/i,
    toZh: (_, v) => `压制法术伤害时额外防止 +${v}% 伤害`,
  },
  {
    enPattern: /^\+(\d+)% to (?:(Physical|Fire|Cold|Lightning|Chaos) )?Damage over Time Multiplier$/i,
    toZh: (_, v, el) =>
      el
        ? `${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}持续伤害加成 +${v}%`
        : `持续伤害加成 +${v}%`,
  },
  // Keystones (PoE 1 3.30 / Timeless / Bloodline & PoE 2)
  { enPattern: /^Transfiguration of Soul$/i, toZh: () => `灵魂升华` },
  { enPattern: /^Transfiguration of Mind$/i, toZh: () => `心灵升华` },
  { enPattern: /^Transfiguration of Body$/i, toZh: () => `躯体升华` },
  { enPattern: /^Corrupted Soul$/i, toZh: () => `腐化之魂` },
  { enPattern: /^Divine Flesh$/i, toZh: () => `神圣血肉` },
  { enPattern: /^Eternal Youth$/i, toZh: () => `永恒青春` },
  { enPattern: /^Pain Attunement$/i, toZh: () => `苦痛灵曲` },
  { enPattern: /^Iron Will$/i, toZh: () => `钢铁意志` },
  { enPattern: /^Point Blank$/i, toZh: () => `零点射击` },
  { enPattern: /^Giant's Blood$/i, toZh: () => `巨人之血` },
  // PoE 2 WeGame CN high-frequency item & passive lines (Wave 6G Addendum)
  {
    enPattern: /^\+(\d+(?:\.\d+)?)% to Critical Hit Chance$/i,
    toZh: (_, v) => `暴击几率 +${v}%`,
  },
  {
    enPattern: /^Minions deal (\d+)% increased Damage$/i,
    toZh: (_, v) => `召唤生物的伤害提高 ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Projectile Speed$/i,
    toZh: (_, v) => `投射物速度提高 ${v}%`,
  },
  {
    enPattern: /^Gain Deflection Rating equal to (\d+)% of Evasion Rating$/i,
    toZh: (_, v) => `获得相当于闪避值 ${v}% 的偏转值`,
  },
  {
    enPattern: /^(\d+(?:\.\d+)?)% of Damage Taken Recouped as (Life|Mana|Energy Shield)$/i,
    toZh: (_, v, pool) => {
      const map: Record<string, string> = { Life: '生命', Mana: '魔力', 'Energy Shield': '能量护盾' };
      return `将所受伤害的${v}%吸纳为${lookupStatTerm(map, pool)}`;
    },
  },
  {
    enPattern: /^Allies in your Presence Gain (\d+)% of Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage$/i,
    toZh: (_, v, el) => `在场的友军获得相当于伤害 ${v}% 的额外${lookupStatTerm(EN_DAMAGE_TYPE_TO_ZH, el)}伤害`,
  },
  {
    enPattern: /^Enemies in your Presence resist Elemental Damage based on their Lowest Resistance$/i,
    toZh: () => `在场的敌人根据最低的抗性抵抗元素伤害`,
  },
  {
    enPattern: /^(\d+)% reduced Attribute Requirements$/i,
    toZh: (_, v) => `属性需求降低 ${v}%`,
  },
  {
    enPattern: /^(\d+)% (increased|reduced) Effect of Curses on you$/i,
    toZh: (_, v, dir) =>
      `你受到的诅咒效果${dir.toLowerCase() === 'increased' ? '提高' : '降低'} ${v}%`,
  },
  {
    enPattern: /^(\d+)% increased Stun Threshold$/i,
    toZh: (_, v) => `晕眩阈值提高 ${v}%`,
  },
  {
    enPattern: /^\+(\d+) to Stun Threshold$/i,
    toZh: (_, v) => `+${v} 晕眩阈值`,
  },
  {
    enPattern: /^(\d+)% increased (Attack |Spell )?Damage against Rare or Unique Enemies$/i,
    toZh: (_, v, scope) => {
      const scopeZh = scope?.trim().toLowerCase() === 'attack' ? '攻击' : scope?.trim().toLowerCase() === 'spell' ? '法术' : '';
      return `对稀有或传奇敌人的${scopeZh}伤害提高 ${v}%`;
    },
  },
];

/**
 * Resolves Path of Building item range syntax such as
 * `{range:0.5}+(27-37)% to Chaos Resistance` -> `{range:0.5}+32% to Chaos Resistance`.
 */
export function interpolatePobRanges(rawLine: string): string {
  if (!rawLine.includes('(')) return rawLine;
  const rangeTag = rawLine.match(/\{range:([0-9.]+)\}/i);
  const ratio = rangeTag ? Math.min(1, Math.max(0, Number(rangeTag[1]))) : 0.5;
  const effectiveRatio = Number.isFinite(ratio) ? ratio : 0.5;

  return rawLine.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_all, minStr: string, maxStr: string) => {
    const mn = Number(minStr);
    const mx = Number(maxStr);
    if (!Number.isFinite(mn) || !Number.isFinite(mx)) return _all;
    const isFloat = minStr.includes('.') || maxStr.includes('.');
    const val = mn + (mx - mn) * effectiveRatio;
    return isFloat ? String(Math.round(val * 10) / 10) : String(Math.round(val));
  });
}

/**
 * Normalizes a Chinese (or already English) modifier line into canonical English
 * so `@webpob/calc`'s ModParser produces identical results regardless of input language.
 */
const POE2_CN_FIXED_STATS: Record<string, string> = {
  '可以重置神射手词缀': 'Can roll Deadeye Modifiers',
  '可以重置塑时术师词缀': 'Can roll Chronomancer Modifiers',
  '可以选取毁灭词缀': 'Can roll Destruction Modifiers',
  '可以重置腐蚀词缀': 'Can roll Corruption Modifiers',
  '可以重置灵魂词缀': 'Can roll Soul Modifiers',
  '效果期间来自药剂的魔力回复可溢出最大魔力': 'Mana Recovery from Flasks can Overflow maximum Mana during Effect',
  '击中时施加深渊损耗': 'Inflict Abyssal Decay on Hit',
  '你施加的深渊耗散同样使目标有 10% 的几率在死亡时爆炸，造成相当于生命值十分之一的物理伤害': 'Abyssal Decay you inflict also grants a 10% chance to Explode on Death, dealing a tenth of their Life as Physical Damage',
  '你可以拥有任意数量的不同类型的伙伴': 'You can have any number of Companions of different types',
  '在场的友军与你共享能量球': 'Allies in your Presence share Charges with you',
  '召唤生物伤害提高或降低，将同样作用于自身': 'Increases and Reductions to Minion Damage also affect you',
  '你能获得召唤生物攻击速度的增强与减弱效果': 'Increases and Reductions to Minion Attack Speed also affect you',
  '在场的敌人没有元素抗性': 'Enemies in your Presence have no Elemental Resistances',
  '你的暴击率不能被重置': 'Your Critical Hit Chance cannot be Rerolled',
  '攻击消耗一个耐力球以造成暴击': 'Attacks consume an Endurance Charge to Critically Hit',
  '你造成的诅咒强度为 0': 'Magnitudes of Curses you inflict are zero',
  '你施加的诅咒无视诅咒上限': 'Curses you inflict ignore Curse limit',
  '魔力回复同样作用于符文结界': 'Mana Recovery also applies to Runic Ward',
  '药剂的生命回复效果也作用于能量护盾': 'Life Recovery from Flasks also applies to Energy Shield',
  '生命偷取回复量由你的闪电伤害和物理伤害决定': 'Life Leech recovers based on your Lightning damage as well as Physical damage',
  '击中造成的混沌伤害也会作用于感电几率': 'Chaos Damage from Hits also Contributes to Shock Chance',
  '击中造成的物理伤害作用于冰缓强度和冻结积蓄': 'Physical damage from Hits Contributes to Chill Magnitude and Freeze Buildup',
  '当前能量护盾也会提供元素伤害减免': 'Current Energy Shield also grants Elemental Damage reduction',
  '在场范围翻倍': 'Presence Radius is doubled',
  '该物品仅能镶嵌符文': 'Only Runes can be Socketed in this item',
  '你只能在该物品中镶嵌蓝玉珠宝': 'Only Sapphire Jewels can be Socketed in this item',
  '摧毁该物品上的所有增幅器插槽，以生成一个珠宝插槽': 'Destroys all Augment Sockets on this item to create a Jewel Socket',
  '你施加的点燃造成混沌伤害而非火焰伤害': 'Ignite you inflict deals Chaos Damage instead of Fire Damage',
  '你施加的死亡凋零还会使承受的火焰伤害提高': 'Withered you inflict also increases Fire Damage taken',
  '被你点燃的敌人身上的死亡凋零不会消减': 'Withered does not expire on Enemies Ignited by you',
  '防卫上限改为由能量护盾计算': 'Maximum amount of Guard is based on maximum Energy Shield instead',
  '偏转击中无法造成轻度晕眩': 'Cannot be Light Stunned by Deflected Hits',
  '在场的敌人被致盲': 'Enemies in your Presence are Blinded',
  '博达赫萦绕于你的在场范围内': 'The Bodach haunts your Presence',
  '暴击的偷取立即生效': 'Leech from Critical Hits is Instant',
  '格挡伤害的几率特别幸运': 'Chance to Block Damage is Very Lucky',
  '穿戴对人物属性无需求': 'Items have no Attribute Requirements',
  '装备对属性无需求': 'Equipment has no Attribute Requirements',
  '不能手动使用': 'Cannot be Used manually',
  '在你于完美时机释放技能时使用': 'Used when you release a skill with Perfect Timing',
  '使用时产生奉献地面': 'Creates Consecrated Ground on Use',
  '立即回复': 'Instant Recovery',
  '使用时获得达到上限的怒火': 'Gain Maximum Rage on use',
  '当你击败稀有或传奇敌人时使用': 'Used when you Kill a Rare or Unique Enemy',
  '陷入冻结时自动使用': 'Used when you become Frozen',
  '被点燃时自动使用': 'Used when you become Ignited',
  '当你被晕眩时使用': 'Used when you become Stunned',
  '陷入中毒时自动使用': 'Used when you become Poisoned',
  '你开始流血时自动使用': 'Used when you start Bleeding',
  '当你受到减速影响时使用': 'Used when you are affected by a Slow',
  '当你受到击中混沌伤害时使用': 'Used when you take Chaos Damage from a Hit',
  '当你受到击中火焰伤害时使用': 'Used when you take Fire Damage from a Hit',
  '弓类攻击发射一支额外箭矢': 'Bow Attacks fire an additional Arrow',
  '当你在场时，敌人受到曝露效果': 'Enemies in your Presence are Exposed',
  '当你在场时，敌人受到阻滞效果': 'Enemies in your Presence are Hindered',
  '使用命令技能时移除一个伤害性异常状态': 'Remove a Damaging Ailment when you use a Command Skill',
  '在你的在场范围内，每 4 秒创造一个神圣碎片': 'Create a Fragment of Divinity in your Presence every 4 seconds',
  '获得梦想隐忍神龛的效果': 'Grants effect of Dreaming Gloom Shrine',
  '神圣斗魄': 'Divine Flight',
  '渡鸦触碰': 'Raven-Touched',
  '壁垒': 'Bulwark',
  '史实': 'Historic',
  '可被元素地面效果加持的风系技能可被多种元素地面效果加持': 'Wind Skills which can be boosted by Elemental Ground Surfaces can be boosted by multiple Elemental Ground Surfaces',
  '可被元素地面效果加持的风系技能视作 被点燃地面，感电地面和冰缓地面加持': 'Wind Skills which can be boosted by Elemental Ground Surfaces count as being boosted by Ignited, Shocked, and Chilled Ground',
  '无法使用生命药剂 非传奇生命药剂的效果持续生效 生命药剂的回复效果无法瞬间完成 你的生命药剂回复效果仅对你自己生效': 'Cannot use Life Flasks\nNon-Unique Life Flasks apply their Effects constantly\nRecovery from Life Flasks cannot be Instant\nRecovery from your Life Flasks cannot be applied to anything other than you',
};

/** PoE 2 Desktop PoB uses different critical-stat wording from PoE 1. */
export function normalizeStatLineToPoe2En(rawLine: string, options?: { target?: 'import' | 'export'; item?: boolean }): string {
  if (/[\r\n]/.test(rawLine)) {
    return rawLine.split(/\r?\n/).map(line => normalizeStatLineToPoe2En(line, options)).join('\n');
  }
  if (/^\s*(?:#|\/\/)/.test(rawLine) || !rawLine.trim()) return rawLine;
  const tags = rawLine.match(/^(?:\{[^}]+\})+/)?.[0] ?? '';
  return normalizeStatLineToEn(rawLine.slice(tags.length)).split(/\r?\n/).map(line => {
    const critical = line
    .replace(/Critical Strike Chance/gi, 'Critical Hit Chance')
    .replace(/([+-]?\d+(?:\.\d+)?)% to (?:Global )?Critical Strike Multiplier/gi, (_, value: string) =>
      `${Math.abs(Number(value))}% ${Number(value) < 0 ? 'reduced' : 'increased'} Critical Damage Bonus`);
    // Existing importer consumers retain their accepted non-critical aliases.
    // Desktop export also needs the exact wording recognized by upstream Lua.
    if (options?.target === 'import') {
      // Preserve the established ASCII import alias, while restoring the exact
      // Augment Items scope from native client wording for local rune scaling.
      let imported = critical.replace(/^Gain ([\d.]+)% of Damage as Extra Elemental Damage$/i, 'Gain $1% of Damage as Extra Damage of all Elements');
      if (options.item && /增幅器/.test(toSimplifiedZh(rawLine))) {
        imported = imported.replace(/effect of Socketed Items/gi, 'effect of Socketed Augment Items');
      }
      // Both client languages omit "maximum" in percentage on-kill recovery.
      // The PoE 2 item description is still a percentage of the maximum pool.
      if (options.item && /[\u3400-\u9fff]/.test(rawLine)) {
        imported = imported.replace(/^Recover ([\d.]+)% of (Life|Mana|Energy Shield) on Kill$/i, 'Recover $1% of maximum $2 on Kill');
      }
      return tags + imported;
    }
    const allElements = critical.match(/^Gain ([\d.]+)% of Damage as Extra (?:Elemental Damage|Damage of all Elements)$/i);
    if (allElements) {
      return ['Fire', 'Cold', 'Lightning'].map(type => `${tags}Gain ${allElements[1]}% of Damage as Extra ${type} Damage`).join('\n');
    }
    const localDefence = options?.item && critical.match(/^(?:Has )?\+([\d.]+) to (Evasion Rating|(?:maximum )?Energy Shield|Armour|Runic Ward) per (?:player )?Level$/i);
    if (localDefence) {
      const defence = /energy shield/i.test(localDefence[2]!) ? 'maximum Energy Shield' : localDefence[2];
      return `${/\{unscalable\}/i.test(tags) ? tags : '{unscalable}' + tags}Has +${localDefence[1]} to ${defence} per player level`;
    }
    return tags + critical
    .replace(/^Reflects your other Ring$/i, 'Reflects opposite Ring')
    .replace(/increased effect of (Prefix|Suffix) Modifiers/gi, (_, kind: string) => `increased Effect of ${kind.toLowerCase() === 'prefix' ? 'Prefixes' : 'Suffixes'}`)
    .replace(/increased effect of Socketed Items/gi, 'increased effect of Socketed Augment Items')
    .replace(/^(Minion|Companion) Skills have (\d+)% increased Reservation Efficiency$/i, '$2% increased Reservation Efficiency of $1 Skills')
    .replace(/^Minion Command Skills have (\d+)% increased Cooldown Recovery Rate$/i, 'Minions have $1% increased Cooldown Recovery Rate for Command Skills')
    .replace(/^(Companions deal \d+% increased Damage) to Marked Enemies$/i, '$1 to your Marked targets')
    .replace(/^Gain (Ailment|Stun) Threshold equal to/i, 'Gain additional $1 Threshold equal to')
    .replace(/^(\d+)% increased Recoup Effect Speed$/i, '$1% increased speed of Recoup Effects')
    .replace(/^(\d+)% increased Damage for each type of Elemental Ailment on the Enemy$/i, '$1% increased Damage for each type of Elemental Ailment on Enemy')
    .replace(/^Enemies in your Presence are Exposed$/i, 'Enemies in your Presence have Exposure')
    .replace(/^(\d+)% increased Spell Damage with Triggered Spells$/i, 'Triggered Spells deal $1% increased Spell Damage')
    .replace(/^(\d+)% increased Magnitude of Aura Skills$/i, '$1% increased Aura Magnitudes')
    .replace(/^(\d+)% increased Reservation Efficiency of Meta Skills$/i, 'Meta Skills have $1% increased Reservation Efficiency')
    .replace(/^(\d+)% increased Energy gained by Meta Skills$/i, 'Meta Skills gain $1% increased Energy')
    .replace(/^(\d+)% increased Area of Effect of (Attack|Spell) Skills$/i, '$1% increased Area of Effect for $2s')
    .replace(/^Offering Skills have (\d+)% increased Effect$/i, 'Offering Skills have $1% increased Buff effect')
    .replace(/^Small Passive Skills in Radius have (\d+)% increased Effect$/i, '$1% increased effect of Small Passive Skills in Radius')
    .replace(/^Jewel Socket Passive Skills containing Corrupted Magic Jewels have (\d+)% increased Effect$/i, '$1% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels')
    .replace(/^(\d+)% chance to fire an additional (Projectile|Arrow)$/i, '+$1% Surpassing chance to fire an additional $2')
    .replace(/^Spell Skills have (\d+)% chance to fire 2 additional Projectiles$/i, '$1% chance for Spell Skills to fire 2 additional Projectiles')
    .replace(/^You take no Extra Damage from Critical Hits$/i, 'Take no Extra Damage from Critical Hits')
    .replace(/^(\d+)% (reduced|increased) Extra Damage taken from Critical Hits$/i, 'You take $1% $2 Extra Damage from Critical Hits')
    .replace(/^Spells that Cost Life Gain (\d+)% of Damage as Extra (Physical|Fire|Cold|Lightning|Chaos) Damage$/i, 'Gain $1% of Damage as Extra $2 Damage with Spells that Cost Life');
  }).join('\n');
}

export function normalizeStatLineToEn(rawLine: string): string {
  // Preserve English keys embedded in PoE 2 / WeGame inline markup before stripping brackets:
  // e.g. "配置 [DeliriumAnoint_Paragon|典范]" -> "Allocates Paragon"
  // e.g. "[LegacyOfBismuth|灰岩] 继承" -> "Legacy of Bismuth"
  const rawTrimmed = interpolatePobRanges(rawLine).trim();
  // Preserve the original importer alias for explicitly keyed WeGame markup.
  // The PoE 2 adapter converts this alias back to Critical Damage Bonus.
  const keyedCritical = rawTrimmed.match(/^\[CriticalDamageBonus\|[^\]]+\](?:提高|增加)\s*(\d+)%$/i);
  if (keyedCritical) return `+${keyedCritical[1]}% to Global Critical Strike Multiplier`;
  const legacyMarkup = rawTrimmed.match(/^\[LegacyOf([A-Za-z]+)\|[^\]]+\]\s*继承$/i);
  if (legacyMarkup) {
    return `Legacy of ${legacyMarkup[1]}`;
  }
  const anointMarkup = rawTrimmed.match(/^配置\s*\[DeliriumAnoint_([A-Za-z0-9_]+)\|[^\]]+\]$/i);
  if (anointMarkup) {
    const spaced = anointMarkup[1]!
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
    return `Allocates ${spaced}`;
  }

  const preCleaned = rawTrimmed
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
    .replace(/^\{[^}]+\}\s*/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(/（(?:已增强|未满足|基底|工艺|附魔)）/g, '')
    .replace(
      /\((?:implicit|crafted|enchant|fractured|rune|desecrated|scourge|mutated|augmented|unmet|crucible|veiled|synthetic)\)/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!preCleaned) return '';

  // Preserve PoE 2 Shaman-only Bonded prefix ("Bonded:" / "羁绊：" / "羈絆：") so the calc engine
  // activates Bonded modifiers ONLY for Shaman ascendancy characters.
  const bondedMatch = preCleaned.match(/^(?:Bonded|羁绊|羈絆)\s*[：:]\s*(.+)$/i);
  const isBonded = Boolean(bondedMatch);
  const cleaned = bondedMatch ? bondedMatch[1]!.trim() : preCleaned;
  if (!cleaned) return '';

  const wrapBonded = (en: string) => (isBonded ? `Bonded: ${en}` : en);

  // Fast path if purely ASCII
  if (/^[\x00-\x7F]+$/.test(cleaned)) {
    return wrapBonded(cleaned);
  }

  // Normalize Traditional Chinese (International TW) modifiers to Simplified Chinese
  // so both CN and TW client lines reuse the full rule table seamlessly.
  const normalized = toSimplifiedZh(cleaned);
  if (/^(?:映射另一枚戒指|映照对侧戒指|映照你的另一枚戒指)$/.test(normalized)) return wrapBonded('Reflects your other Ring');
  // Native client descriptions must retain their mechanic and scope in one mod line.
  // WeGame's older 增幅器 wording retains its generic import alias; item-aware
  // PoE 2 normalization below restores Augment Items for local rune calculations.
  const socketedEffect = normalized.match(/^镶嵌的?(增幅器?)?物品效果(?:提高|增加)\s*([\d.]+)%$/);
  if (socketedEffect) return wrapBonded(`${socketedEffect[2]}% increased effect of Socketed ${socketedEffect[1] === '增幅' ? 'Augment ' : ''}Items`);
  const elementalAttacks = normalized.match(/^攻击(技能)?的?元素伤害(?:提高|增加)\s*([\d.]+)%$/);
  if (elementalAttacks) return wrapBonded(`${elementalAttacks[2]}% increased Elemental Damage with ${elementalAttacks[1] ? 'Attack Skills' : 'Attacks'}`);
  const attackCriticalBonus = normalized.match(/^攻击伤害的暴击伤害加成(?:(?:提高|增加)\s*|\s*\+?)([\d.]+)%$/);
  if (attackCriticalBonus) return wrapBonded(`${attackCriticalBonus[1]}% increased Critical Damage Bonus for Attack Damage`);
  const damageMultiplier = normalized.match(/^(近战伤害|投射物伤害|范围伤害|元素伤害|法术伤害|攻击伤害|物理伤害|火焰伤害|冰霜伤害|闪电伤害|混沌伤害|持续伤害|伤害)(总增|总降)\s*([\d.]+)%$/);
  if (damageMultiplier) {
    const subjects: Record<string, string> = {
      近战伤害: 'Melee Damage', 投射物伤害: 'Projectile Damage', 范围伤害: 'Area Damage',
      元素伤害: 'Elemental Damage', 法术伤害: 'Spell Damage', 攻击伤害: 'Attack Damage',
      物理伤害: 'Physical Damage', 火焰伤害: 'Fire Damage', 冰霜伤害: 'Cold Damage',
      闪电伤害: 'Lightning Damage', 混沌伤害: 'Chaos Damage', 持续伤害: 'Damage over Time', 伤害: 'Damage',
    };
    return wrapBonded(`${damageMultiplier[3]}% ${damageMultiplier[2] === '总增' ? 'more' : 'less'} ${subjects[damageMultiplier[1]!]}`);
  }
  const lifeRecovery = normalized.match(/^生命回复(?:提高|增加)\s*(\d+)%$/);
  if (lifeRecovery) return wrapBonded(`${lifeRecovery[1]}% increased Life Recovery`);
  const lessManaRecovery = normalized.match(/^魔力回复速度总降\s*(\d+)%$/);
  if (lessManaRecovery) return wrapBonded(`${lessManaRecovery[1]}% less Mana Recovery Rate`);
  const minionCritical = normalized.match(/^召唤生物的?暴击(?:率|几率)(?:提高|增加)\s*(\d+)%$/);
  if (minionCritical) return wrapBonded(`Minions have ${minionCritical[1]}% increased Critical Hit Chance`);
  const weaponSpeed = normalized.match(/^节杖(?:的)?攻击速度(?:提高|增加)\s*(\d+)%$/);
  if (weaponSpeed) return wrapBonded(`${weaponSpeed[1]}% increased Attack Speed with Quarterstaves`);
  if (/^暴击(?:具有|拥有)(?:终结|扑杀)(?:能力)?$/.test(normalized)) return wrapBonded('Critical Strikes have Culling Strike');
  const manaCost = normalized.match(/^魔力消耗(?:降低|减少)\s*(\d+)%$/);
  if (manaCost) return wrapBonded(`${manaCost[1]}% reduced Mana Cost`);
  const wardRestoration = normalized.match(/^结界恢复速度(?:提高|增加)\s*(\d+)%$/);
  if (wardRestoration) return wrapBonded(`${wardRestoration[1]}% faster Restoration of Ward`);
  const clientDescription = normalizeClientDescription(normalized)
    ?? normalizeClientDescription(normalized.replace(/增加/g, '提高').replace(/减少/g, '降低'));
  if (clientDescription) return wrapBonded(clientDescription);
  const wrapped = translateItemWrapper(normalized, true);
  if (wrapped) return wrapBonded(wrapped);
  if (/^(?:增加|提高|降低|减少)\s*[\d.]+%/.test(normalized)) {
    for (const rule of officialChinese.get(clientTemplateKey(normalized)) ?? []) {
      const match = normalized.match(rule.traditional.pattern);
      if (match) return wrapBonded(canonicalClientEnglish(formatClientTemplate(rule.en, rule.traditional, match)));
    }
  }
  const twMore = normalized.match(/^([\d.]+)%\s*(总增|总降)\s*(.+)$/);
  if (twMore) return wrapBonded(normalizeStatLineToEn(`${twMore[3]}${twMore[2]} ${twMore[1]}%`));
  const twPrefix = normalized.match(/^(增加|提高|减少|降低)\s*([\d.]+)%\s*(.+)$/);
  if (twPrefix) return wrapBonded(normalizeStatLineToEn(`${twPrefix[3]}${/增加|提高/.test(twPrefix[1]!) ? '提高' : '降低'} ${twPrefix[2]}%`));
  for (const rule of REVERSIBLE_ITEM_RULES) {
    const match = normalized.match(rule.zhPattern);
    if (match) return wrapBonded(fillItemTemplate(rule.en, match.slice(1)));
  }
  if (POE2_CN_FIXED_STATS[normalized]) return wrapBonded(POE2_CN_FIXED_STATS[normalized]!);

  // PoE 2 Time-Lost / Against the Darkness / Controlled Metamorphosis radius jewel modifiers
  // Also handle pre-normalized mixed-language lines like "Notable Passive Skills in Radius also grant <ZH>"
  const mEnNotableGrant = normalized.match(/^Notable Passive Skills in Radius also grant\s+(.+)$/i);
  if (mEnNotableGrant) {
    return wrapBonded(`Notable Passive Skills in Radius also grant ${normalizeStatLineToEn(mEnNotableGrant[1]!)}`);
  }
  const mEnSmallGrant = normalized.match(/^Small Passive Skills in Radius also grant\s+(.+)$/i);
  if (mEnSmallGrant) {
    return wrapBonded(`Small Passive Skills in Radius also grant ${normalizeStatLineToEn(mEnSmallGrant[1]!)}`);
  }
  const mNotableGrant = normalized.match(/^范围内的?(?:核心|显赫)天赋同时提供\s*(.+)$/);
  if (mNotableGrant) {
    return wrapBonded(`Notable Passive Skills in Radius also grant ${normalizeStatLineToEn(mNotableGrant[1]!)}`);
  }
  const mSmallGrant = normalized.match(/^范围内的?小型?天赋同时提供\s*(.+)$/);
  if (mSmallGrant) {
    return wrapBonded(`Small Passive Skills in Radius also grant ${normalizeStatLineToEn(mSmallGrant[1]!)}`);
  }
  const mNotableEff = normalized.match(/^范围内的核心天赋效果(?:提高|增加)\s*(\d+)%$/);
  if (mNotableEff) {
    return wrapBonded(`Notable Passive Skills in Radius have ${mNotableEff[1]}% increased Effect`);
  }
  const mSmallEff = normalized.match(/^范围内的小型?天赋效果(?:提高|增加)\s*(\d+)%$/);
  if (mSmallEff) {
    return wrapBonded(`Small Passive Skills in Radius have ${mSmallEff[1]}% increased Effect`);
  }
  const mUpgradeRadius = normalized.match(/^将范围升级为(中型|大型|极大型)$/);
  if (mUpgradeRadius) {
    const rMap: Record<string, string> = { 中型: 'Medium', 大型: 'Large', 极大型: 'Very Large' };
    return wrapBonded(`Upgrades radius to ${rMap[mUpgradeRadius[1]!] ?? mUpgradeRadius[1]}`);
  }
  const mRingRadius = normalized.match(/^只影响(小型|中型|大型|非常大型|巨大)环形范围内的天赋$/);
  if (mRingRadius) {
    const rMap: Record<string, string> = {
      小型: 'Small',
      中型: 'Medium',
      大型: 'Large',
      非常大型: 'Very Large',
      巨大: 'Massive',
    };
    return wrapBonded(`Only affects Passives in ${rMap[mRingRadius[1]!] ?? mRingRadius[1]} Ring`);
  }
  if (/^未连结至天赋树的技能[，,]?\s*仍然可以在范围内配置$/.test(normalized)) {
    return wrapBonded('Passives in Radius can be Allocated without being connected to your tree');
  }
  const mSplitStart = normalized.match(
    /^可以从(暗影|武僧|魔巫|女巫|游侠|女猎手|战士|野蛮人|佣兵|决斗者|圣堂武僧|德鲁伊)的起点配置天赋技能$/,
  );
  if (mSplitStart) {
    const cMap: Record<string, string> = {
      暗影: 'Shadow',
      武僧: 'Shadow',
      魔巫: 'Sorceress',
      女巫: 'Sorceress',
      游侠: 'Ranger',
      女猎手: 'Ranger',
      战士: 'Warrior',
      野蛮人: 'Warrior',
      佣兵: 'Mercenary',
      决斗者: 'Mercenary',
      圣堂武僧: 'Templar',
      德鲁伊: 'Templar',
    };
    return wrapBonded(`Can Allocate Passive Skills from the ${cMap[mSplitStart[1]!] ?? mSplitStart[1]}'s starting point`);
  }
  const mSinister = normalized.match(/^配置\s*(\d+)\s*个恶劣之珠宝插槽$/);
  if (mSinister) {
    return wrapBonded(`Allocates ${mSinister[1]} Sinister Jewel sockets`);
  }
  const namedItem = translateItemName(normalized, true);
  if (namedItem) return wrapBonded(namedItem);
  // Strip local-item prefixes like "该装备的护甲提高 85%" / "该武器附加 12 - 24 点物理伤害"
  const withoutLocalPrefix = normalized.replace(/^(?:该|此)(?:装备|物品|武器)的?\s*/, '').trim();
  const baseCandidates =
    withoutLocalPrefix && withoutLocalPrefix !== normalized
      ? [normalized, withoutLocalPrefix]
      : [normalized];

  const candidates: string[] = [];
  for (const base of baseCandidates) {
    candidates.push(base);
    candidates.push(base.replace(/增加/g, '提高').replace(/减少/g, '降低'));
    // Handle TW prefix-style "提高/增加 X% Y伤害" (e.g. "增加 24% 法術傷害" -> "法术伤害提高 24%")
    const twPrefixInc = base.match(/^(?:提高|增加)\s*(\d+)%\s*(.+)$/);
    if (twPrefixInc) {
      candidates.push(`${twPrefixInc[2]!.trim()}提高 ${twPrefixInc[1]}%`);
    }
  }

  for (const cand of candidates) {
    for (const rule of ZH_TO_EN_RULES) {
      const match = cand.match(rule.zhPattern);
      if (match) {
        return wrapBonded(rule.toEn(...match));
      }
    }
  }

  if (withoutLocalPrefix !== normalized) return wrapBonded(normalizeStatLineToEn(withoutLocalPrefix));

  return wrapBonded(cleaned);
}

/**
 * Formats a canonical English stat line into the active UI locale.
 */
export function localizeStatLine(enLine: string, locale: Locale): string {
  if (locale === 'en') return enLine;
  const trimmed = enLine.trim();
  const bondedMatch = trimmed.match(/^Bonded:\s*(.+)$/i);
  const body = bondedMatch ? bondedMatch[1]!.trim() : trimmed;
  const prefix = bondedMatch ? (locale === 'zh-TW' ? '羈絆：' : '羁绊：') : '';
  for (const rule of officialEnglish.get(clientTemplateKey(body)) ?? []) {
    const match = body.match(rule.english.pattern);
    if (match) {
      const named = locale === 'zh-TW' && !rule.tw ? translateItemName(body, false, locale, true) : undefined;
      if (named) return prefix + named;
      const template = locale === 'zh-TW' ? rule.tw ?? formatTraditionalStat(rule.cn) : rule.cn;
      return prefix + formatClientTemplate(template, rule.english, match);
    }
  }
  const extended = REVERSIBLE_ITEM_RULES.find(rule => rule.enPattern.test(body));
  if (extended) {
    const translated = fillItemTemplate(extended.zh, body.match(extended.enPattern)!.slice(1));
    return prefix + (locale === 'zh-TW' ? formatTraditionalStat(translated) : translated);
  }
  for (const rule of EN_TO_ZH_RULES) {
    const match = body.match(rule.enPattern);
    if (match) {
      const zh = rule.toZh(...match);
      return `${prefix}${locale === 'zh-TW' ? formatTraditionalStat(zh) : zh}`;
    }
  }
  const wrapped = translateItemWrapper(body, false, locale);
  if (wrapped) return prefix + wrapped;
  const translated = translateItemName(body, false, locale);
  if (translated) return prefix + translated;
  return `${prefix}${locale === 'zh-TW' ? toTraditionalZh(body) : body}`;
}
