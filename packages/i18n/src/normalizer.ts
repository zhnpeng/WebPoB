import type { GameId, Locale, TimelessJewelDataset } from '@webpob/core';
import { POE1_CLUSTER_NOTABLE_NAMES, POE1_CRAFT_TEMPLATES } from './poe1/craftTemplates.js';
import { localizePoe2AffinityGrantLine, normalizePoe2AffinityGrantLine } from './poe2/poe2Affinities.js';
import {
  POE2_CATALOG_TEMPLATES,
  POE2_CRAFT_CLIENT_TEMPLATES,
  POE2_PASSIVE_IMPORTS,
  POE2_STAT_TEMPLATES,
  POE2_TIMELESS_DESECRATED_OVERRIDES,
  POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS,
  POE2_TIMELESS_NOTABLES,
} from './poe2/statTemplates.js';
import { toSimplifiedZh, toTraditionalZh } from './traditional.js';
import {
  INITIAL_OFFICIAL_ITEM_TEMPLATES,
  type OfficialItemTemplateTuple,
} from './officialItemTemplatesSource.js';

export type { OfficialItemTemplateTuple };

// Specific jewel sentences run before the broad client templates in both directions.
// A numeric placeholder keeps the canonical English and both localized word orders together.
const POE2_JEWEL_SENTENCES: ReadonlyArray<readonly [string, string, string]> = [
  // Rite of Passage variants take precedence over legacy client animal names.
  ['Possessed by Spirit Of The Owl for # seconds on use', '使用时被猫头鹰之灵附身 # 秒', '使用時被貓頭鷹之靈附身 # 秒'],
  ['Possessed by Spirit Of The Serpent for # seconds on use', '使用时被巨蛇之灵附身 # 秒', '使用時被巨蛇之靈附身 # 秒'],
  ['Possessed by Spirit Of The Primate for # seconds on use', '使用时被狂猿之灵附身 # 秒', '使用時被狂猿之靈附身 # 秒'],
  ['Possessed by Spirit Of The Bear for # seconds on use', '使用时被巨熊之灵附身 # 秒', '使用時被巨熊之靈附身 # 秒'],
  ['Possessed by Spirit Of The Boar for # seconds on use', '使用时被野猪之灵附身 # 秒', '使用時被野豬之靈附身 # 秒'],
  ['Possessed by Spirit Of The Ox for # seconds on use', '使用时被蛮牛之灵附身 # 秒', '使用時被蠻牛之靈附身 # 秒'],
  ['Possessed by Spirit Of The Wolf for # seconds on use', '使用时被恶狼之灵附身 # 秒', '使用時被惡狼之靈附身 # 秒'],
  ['Possessed by Spirit Of The Stag for # seconds on use', '使用时被雄鹿之灵附身 # 秒', '使用時被雄鹿之靈附身 # 秒'],
  ['Possessed by Spirit Of The Cat for # seconds on use', '使用时被灵猫之灵附身 # 秒', '使用時被靈貓之靈附身 # 秒'],
  // PoE 2 1.0 class-option mechanics, with variable rolls in both directions.
  ["Gain # Life on dealing an Opening Blow","造成先手一击时获得 # 点生命","造成先手一擊時獲得 # 生命"],
  ["Attack Skills deal #% increased Damage while holding a Shield","持盾牌时，攻击技能的伤害提高 #%","持盾時攻擊技能增加 #% 傷害"],
  ["#% increased Physical Damage while Shapeshifted","变形时，物理伤害提高 #%","你變形期間，增加 #% 物理傷害"],
  ["#% increased Evasion Rating while Parrying","招架时闪避值提高 #%","招架期間增加 #% 閃避值"],
  ["#% increased Stun Threshold while Parrying","招架时的晕眩阈值提高 #%","招架期間增加 #% 暈眩門檻"],
  ["#% increased Blind Duration","致盲的持续时间延长 #%","增加 #% 致盲持續時間"],
  ["Enemies are Intimidated for # seconds when you Immobilise them","当你对敌人施加不可移动时，敌人被威吓 # 秒","當你禁錮敵人時，對其造成威嚇，持續 # 秒"],
  ["#% increased Critical Hit Chance against targets that are on Low Life","对低血目标的暴击几率提高 #%","對低血目標增加 #% 暴擊率"],
  ["Recover # Mana when you Kill an Enemy with a Critical Hit","使用暴击击败敌人时恢复 # 点魔力","以暴擊擊殺敵人時回復 # 魔力"],
  ["#% increased Damage if your Hits have Extracted Impale in the past 8 seconds","若过去 8 秒内你的击中提取过穿刺，伤害提高 #%","若過去 8 秒內你的擊中曾抽取穿刺，增加 #% 傷害"],
  ["#% increased Damage if you've inflicted a Damaging Ailment in the past 8 seconds","若过去 8 秒内你施加过伤害性异常状态，伤害提高 #%","若過去 8 秒內你曾施加傷害性異常狀態，增加 #% 傷害"],
  ["#% increased Critical Hit Chance with One Handed Melee Weapons","近战单手武器的攻击暴击率提高 #%","增加 #% 單手近戰武器的暴擊率"],
  ["#% increased Area of Effect while wielding a Two Handed Melee Weapon","持双手近战武器时，效果区域扩大 #%","持雙手近戰武器時，增加 #% 範圍效果"],
  ["#% increased Stun Threshold while on Full Life","满血时晕眩阈值提高 #%","滿血狀態時增加 #% 暈眩門檻"],
  ["#% increased Evasion Rating if you have Hit an Enemy Recently","若你近期内击中过敌人，则闪避值提高 #%","若你近期擊中過一名敵人，增加 #% 閃避"],
  ["#% increased Damage with Ambushing Skills","伏击技能造成的伤害提高 #%","伏擊技能增加 #% 傷害"],
  ["#% increased Evasion Rating if Stealth has broken Recently","若近期内潜行被打破，则闪避值提高 #%","若近期內潛行被打破，增加 #% 閃避值"],
  ["#% increased Movement Speed while in Stealth","潜行状态下，移动速度提高 #%","潛行狀態下，增加 #% 移動速度"],
  ['#% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels', '含有腐化魔法珠宝的珠宝插槽天赋效果提高 #%', '鑲嵌已汙染魔法珠寶的珠寶插槽天賦效果增加 #%'],
  ['#% increased Effect of Jewel Socket Passive Skills', '珠宝插槽天赋效果提高 #%', '珠寶插槽天賦效果增加 #%'],
  ['containing Corrupted Magic Jewels', '含有腐化魔法珠宝', '鑲嵌已汙染魔法珠寶'],
  ['#% increased Maximum Life per socketed Grand Spectrum', '每颗镶嵌的聚光之石使最大生命提高 #%', '每顆鑲嵌的聚光之石使最大生命增加 #%'],
  ['#% increased Spirit per socketed Grand Spectrum', '每颗镶嵌的聚光之石使精魂提高 #%', '每顆鑲嵌的聚光之石使精魂增加 #%'],
  ['+#% to all Elemental Resistances per socketed Grand Spectrum', '每颗镶嵌的聚光之石使所有元素抗性 +#%', '每顆鑲嵌的聚光之石使所有元素抗性 +#%'],
  ['Allocates # Sinister Jewel sockets', '配置 # 个恶劣珠宝插槽', '配置 # 個惡劣珠寶插槽'],
  ['Passives in radius are Conquered by the Kalguur', '范围内的天赋被卡古兰征服', '範圍內的天賦被卡古爾征服'],
  ['Non-Unique Time-Lost Jewels have #% increased radius', '非传奇失落珠宝范围提高 #%', '非傳奇失落珠寶範圍增加 #%'],
  ['#% less Spirit', '精魂总降低 #%', '精魂更少 #%'],
  ['#% more Spirit', '精魂总提高 #%', '精魂更多 #%'],
  ['Gain additional Ailment Threshold equal to #% of maximum Energy Shield', '获得额外异常状态阈值，相当于能量护盾上限的 #%', '獲得等同於最大能量護盾#%的額外異常狀態門檻'],
  ['Minions gain #% of their maximum Life as Extra maximum Energy Shield', '召唤生物获得相当于生命上限 #% 的能量护盾上限', '召喚物獲得等同於其最大生命#%的額外最大能量護盾'],
  ['#% chance to Aggravate Bleeding on targets you Hit with Attacks', '攻击击中有 #% 的几率使目标身上的流血效果变为恶性', '你的攻擊擊中時，有#%機率加劇目標身上的流血'],
  ['Recover #% of maximum Life on Killing a Poisoned Enemy', '生命在击败中毒的敌人时恢复 #%', '擊殺一個中毒的敵人時，恢復#%最大生命'],
  ['#% chance for Trigger skills to refund half of Energy Spent', '触发技能有 #% 的几率返还消耗能量的一半', '有#%機率使觸發技能返還消耗的一半能量'],
  ['Recover #% of maximum Mana when a Charm is used', '使用咒符时回复 #% 魔力', '使用護符時恢復#%魔力'],
  ['#% chance when a Charm is used to use another Charm without consuming Charges', '使用咒符时有 #% 的几率使用另一个咒符且不消耗充能', '使用一個護符時，有#%機率使用另一個護符且不消耗充能'],
  ['Charms applied to you have #% increased Effect', '对你生效的咒符效果提高 #%', '增加#%對你生效的護符效果'],
  ['+#% to Thorns Critical Hit Chance', '荆棘暴击几率 +#%', '+#%荊棘的暴擊率'],
  ['Gain Physical Thorns damage equal to #% of Item Armour on Equipped Body Armour', '获得物理荆棘伤害，相当于已装备胸甲上物品护甲的 #%', '獲得等同於已裝備身體護甲的物品護甲值#%的物理荊棘傷害'],
];

const jewelSentencePatterns = new Map<string, RegExp>();
function matchJewelSentence(line: string, template: string): RegExpMatchArray | null {
  let pattern = jewelSentencePatterns.get(template);
  if (!pattern) {
    const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/#/g, '(\\([+-]?[\\d.]+-[+-]?[\\d.]+\\)|[\\d.]+)');
    pattern = new RegExp(`^${escaped}$`, 'i');
    jewelSentencePatterns.set(template, pattern);
  }
  return line.match(pattern);
}

function jewelSentenceKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[+-]?\([+-]?[\d.]+-[+-]?[\d.]+\)/g, '#')
    .replace(/[+-]?#|[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, '');
}

const POE2_JEWEL_SENTENCES_BY_EN = new Map<string, Array<readonly [string, string, string]>>();
for (const entry of POE2_JEWEL_SENTENCES) {
  const k = jewelSentenceKey(entry[0]);
  const bucket = POE2_JEWEL_SENTENCES_BY_EN.get(k);
  if (bucket) bucket.push(entry);
  else POE2_JEWEL_SENTENCES_BY_EN.set(k, [entry]);
}

const POE2_JEWEL_RINGS: ReadonlyArray<readonly [string, string, string, readonly string[]]> = [
  ['Very Small', '极小型环', '極小型環', ['极小环', '极小型范围']],
  ['Small', '小型环', '小型環', ['小环', '小圈']],
  ['Medium-Small', '中小型环', '中小型環', ['中小环']],
  ['Medium', '中型环', '中型環', ['中环', '中圈']],
  ['Medium-Large', '中大型环', '中大型環', ['中大环']],
  ['Large', '大型环', '大型環', ['大环', '大圈']],
  ['Very Large', '极大型环', '極大型環', ['非常大型环', '特大圈']],
  ['Massive', '巨型环', '巨型環', ['巨大环']],
];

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
  ['Physical Damage over Time', '物理持续伤害'],
  ['Energy Shield Recovery rate', '能量护盾回复速率'],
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
  ['Enchantment Modifier magnitudes', '附魔词缀幅度'],
  ['Flask Life Recovery rate', '药剂生命回复速率'], ['Flask Mana Recovery rate', '药剂魔力回复速率'],
  ['Flask Charges gained', '药剂充能获取'], ['Mine Throwing Speed', '地雷投掷速度'],
  ['Stun Duration on Enemies', '敌人晕眩持续时间'], ['Mana Cost of Attacks', '攻击魔力消耗'],
  ['effect of Socketed Augment Items', '镶嵌的增幅物品效果'],
  ['effect of Socketed Items', '镶嵌物品效果'], ['Experience Gain of Gems', '宝石经验获取'],
  ['Elemental Damage with Attacks', '攻击的元素伤害'], ['Skill Effect Duration', '技能效果持续时间'],
  ['Mana Cost Efficiency', '魔力消耗效能'], ['Enemy Stun Threshold', '敌人晕眩阈值'],
  ['Charm Effect Duration', '咒符效果持续时间'], ['Flask Effect Duration', '药剂效果持续时间'],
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
  ['Damage with Daggers', '匕首伤害'], ['Damage with Claws', '爪类伤害'],
  ['Damage with Crossbows', '战弩伤害'], ['Damage with Wands', '魔杖伤害'],
  ['Damage with Swords', '剑类伤害'], ['Damage with Axes', '斧类伤害'],
  ['Damage with Staves', '长杖伤害'],
  // Equipment crafting pools, including Abyss, Breach and Essence modifiers.
  ['Critical Hit Chance with Traps', '陷阱暴击率'],
  ['Strength and Dexterity', '力量和敏捷'], ['Strength and Intelligence', '力量和智慧'],
  ['Dexterity and Intelligence', '敏捷和智慧'], ['chance to Poison', '中毒几率'],
  ['Grenade Damage', '手雷伤害'], ['Grenade Duration', '手雷持续时间'],
  ['Reload Speed', '装填速度'], ['Weapon Swap Speed', '武器切换速度'],
  ['Archon Buff duration', '执政官增益持续时间'], ['Runic Ward Regeneration Rate', '符文结界再生率'],
  ['Life Cost Efficiency', '生命消耗效能'], ['Rage Cost Efficiency', '怒火消耗效能'],
  ['Cost Efficiency of Attacks', '攻击消耗效能'], ['Deflection Rating', '偏斜值'],
  ['Ailment Threshold', '异常状态阈值'],
  ['Duration of Ailments on You', '自身异常状态持续时间'],
  ['Explicit Fire Modifier magnitudes', '火焰显式词缀幅度'],
  ['Explicit Cold Modifier magnitudes', '冰霜显式词缀幅度'],
  ['Explicit Lightning Modifier magnitudes', '闪电显式词缀幅度'],
  ['Explicit Mana Modifier magnitudes', '魔力显式词缀幅度'],
  ['Explicit Critical Modifier magnitudes', '暴击显式词缀幅度'],
  ['Fishing Line Strength', '鱼线强度'], ['Fishing Pool Consumption', '鱼群消耗'],
  ['Fishing Range', '钓鱼范围'], ['Quantity of Fish Caught', '钓获鱼类数量'],
  ['Rarity of Fish Caught', '钓获鱼类稀有度'],
  ['Effect of Chill and Shock on you', '自身冰缓和感电效果'],
  ['Effect of Freeze on you', '自身冻结效果'],
];

const POE1_INFLUENCE_SUPPORT_GEMS: ReadonlyArray<readonly [string, string, string]> = [
  ['Advanced Traps', '高级陷阱', '進階陷阱'],
  ['Ancestral Call', '先祖召唤', '先祖怒嚎'],
  ['Arcane Surge', '秘术增强', '秘能波動'],
  ['Ballista Totem', '弩炮图腾', '砲塔圖騰'],
  ['Blastchain Mine', '链爆地雷', '連鎖爆破地雷'],
  ['Brutality', '残暴', '殘虐'],
  ['Burning Damage', '增加燃烧伤害', '燃燒傷害'],
  ['Cast on Melee Kill', '近战击败时施放', '近戰擊殺時施放'],
  ['Cast when Damage Taken', '受伤时施放', '受傷時施放'],
  ['Cast while Channelling', '吟唱时施放', '引導時施放'],
  ['Chance to Bleed', '流血几率', '機率流血'],
  ['Chance to Poison', '低阶毒化', '機率中毒'],
  ['Cold Penetration', '冰霜穿透', '冰冷穿透'],
  ['Concentrated Effect', '集中效应', '集中效應'],
  ['Controlled Destruction', '精准破坏', '精準破壞'],
  ['Critical Strike Affliction', '毒化', '暴擊苦痛'],
  ['Efficacy', '效能', '效能'],
  ['Elemental Focus', '元素集中', '元素集中'],
  ['Endurance Charge on Melee Stun', '近战击晕获得耐力球', '近戰擊暈獲得耐力球'],
  ['Faster Attacks', '快速攻击', '快速攻擊'],
  ['Fire Penetration', '火焰穿透', '火焰穿透'],
  ['Hypothermia', '急冻', '急凍'],
  ['Immolate', '献祭', '犧牲'],
  ['Increased Critical Strikes', '提高暴击', '增加暴擊率'],
  ['Innervate', '闪电支配', '亢奮'],
  ['Item Rarity', '物品稀有度增幅', '物品稀有度增幅'],
  ['Less Duration', '缩短时间', '持續時間縮短'],
  ['Lightning Penetration', '闪电穿透', '閃電穿透'],
  ['Maim', '瘫痪', '癱瘓'],
  ['Mana Leech', '魔力偷取', '魔力偷取'],
  ['Melee Physical Damage', '近战物理伤害', '近戰物理傷害'],
  ['Minion Damage', '召唤生物伤害', '召喚物傷害'],
  ['Minion Life', '召唤生物生命', '召喚物生命'],
  ['More Duration', '持续时间总增', '持續時間延長'],
  ['Power Charge On Critical', '暴击获得暴击球', '暴擊獲得暴擊球'],
  ['Ruthless', '无情', '殘暴'],
  ['Slower Projectiles', '投射物减速', '投射物減速'],
  ['Spell Cascade', '多重范围施法', '秘能爆發'],
  ['Spell Echo', '法术回响', '施放迴響'],
  ['Spell Totem', '法术图腾', '法術圖騰'],
  ['Trap', '陷阱', '陷阱'],
  ['Trap and Mine Damage', '陷阱及地雷伤害', '陷阱及地雷傷害'],
  ['Unbound Ailments', '异常爆发', '無邊異能'],
  ['Volley', '齐射', '齊射'],
];

// Native client wording for shared crafting/passive descriptions. Indexed rolls
// preserve thresholds when Chinese moves them before the modifier magnitude.
// ITEM_TEMPLATES also retains legacy wording for existing clipboard imports.
const CRAFT_ITEM_CLIENT_TEMPLATES: readonly OfficialItemTemplateTuple[] = [
  ...POE1_INFLUENCE_SUPPORT_GEMS.map(([en, cn, tw]): OfficialItemTemplateTuple => [
    `Socketed Gems are Supported by Level {0} ${en} Support`,
    `插槽中的宝石受到 {0} 级${cn}辅助`,
    `插槽中的寶石由 {0} 級的${tw}輔助`,
  ]),
  ['Grants Level {0} Herald of Ice', '授予 {0} 级寒冰之捷', '授予 {0} 級冰霜之捷'],
  ["{0}% increased Maximum total Life Recovery per second from Leech", "偷取的每秒最大生命总恢复量提高 {0}%", "增加 {0}% 來自偷取每秒最大總生命恢復"],
  ["{0}% increased Maximum total Energy Shield Recovery per second from Leech", "偷取的每秒最大能量护盾总恢复量提高 {0}%", "增加 {0}% 來自偷取每秒最大總能量護盾恢復"],
  ["Enemies within {0} metres are Blinded", "{0} 米内的敌人被致盲", "{0} 公尺內的敵人被致盲"],
  ["{0}% chance to Ignore Stuns while Casting", "施法时有 {0}% 的几率无视眩晕", "施放時，有 {0}% 機率無視暈眩"],
  ["Every second, inflicts Critical Weakness on enemies in your Presence for 1 second", "每秒对在场范围内的敌人施加暴击弱点，持续 1 秒", "每秒對存在範圍內的敵人施加暴擊弱點，持續 1 秒"],
  ["{0}% increased Area of Effect if you've Killed Recently", "若你近期内有击败敌人，则效果区域扩大 {0}%", "若你近期有擊殺，增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect if you have Stunned an Enemy Recently", "若你近期内晕眩过敌人，则效果区域扩大 {0}%", "若近期有暈眩敵人，增加 {0}% 範圍效果"],
  ["{0}% increased Attack Speed if you've been Hit Recently", "若你近期内被击中，则攻击速度提高 {0}%", "若你近期被擊中，增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed if you've Killed Recently", "若你近期内有击败敌人，则攻击速度提高 {0}%", "若你近期有擊殺，增加 {0}% 攻擊速度"],
  ["{0}% chance to gain an Endurance Charge when you Block", "格挡时 {0}% 的几率获得耐力球", "格擋時 {0}% 機率獲得耐力球"],
  ["{0}% chance to gain a Frenzy Charge when you Block", "你格挡时有 {0}% 的几率获得 1 个狂怒球", "當你格擋時有 {0}% 機率獲得 1 顆狂怒球"],
  ["{0} Armour if you've Blocked Recently", "格挡后的近期内 {0} 护甲", "近期若你有格擋則 {0} 護甲"],
  ["Grants Level {0} Envy", "获得 {0} 级嫉妒技能", "獲得 {0} 級嫉妒技能"],
  ["Melee Hits which Stun have {0}% chance to Fortify", "带眩晕效果的近战击中有 {0}% 的几率提供护体状态", "近戰擊中造成暈眩有 {0}% 機率護體"],
  ["Skills supported by Unleash have +{0} to maximum number of Seals", "技能被释出辅助时 +{0} 封印数量上限", "受到釋出輔助的技能的封印數量上限 +{0}"],
  ["{0}% increased Mana Recovery rate", "魔力回复率提高 {0}%", "增加 {0}% 魔力回復速度"],
  ["{0}% chance to Defend with {1}% of Armour", "护甲值有 {0}% 的几率以 {1}% 进行防御", "有 {0}% 機率以 {1}% 護甲值防禦"],
  ["{0}% increased Critical Strike Chance against Blinded Enemies", "对致盲敌人的暴击率提高 {0}%", "對致盲的敵人增加 {0}% 暴擊率"],
  ["Your Hits can't be Evaded\nNever deal Critical Hits", "你的击中无法被闪避\n无法造成暴击", "你的擊中不能被閃避\n不能造成暴擊"],
  ["Chance to Block Attack Damage is doubled Chance to Block Spell Damage is doubled You take {0}% of Damage from Blocked Hits", "攻击格挡率翻倍\n法术格挡率翻倍\n被格挡的击中对你造成 {0}% 伤害", "格擋攻擊傷害率加倍\n格擋法術傷害率加倍\n你承受 {0}% 已格擋擊中的傷害"],
  ['Adds {0} to {1} Cold Damage to Attacks with this Weapon per {2} Dexterity', '每拥有 {2} 点敏捷，此武器的攻击附加 {0} 至 {1} 点冰霜伤害', '每有 {2} 點敏捷，此武器的攻擊附加 {0} 至 {1} 點冰冷傷害'],
  ['{0}% chance to Shock Attackers for {1} seconds on Block', '格挡时有 {0}% 几率使攻击者感电 {1} 秒'],
  ["{0}% reduced Effect of Chill and Shock on you", "你身上的冰缓和感电效果降低 {0}%", "減少 {0}% 你身上冰緩和感電的效果"],
  ["Inherent Rage Loss starts {0} second later", "固有的怒火损失延迟 {0} 秒开始", "失去固有盛怒的時間延緩 {0} 秒"],
  ["{0}% increased Cost Efficiency of Attacks", "攻击的消耗效能提高 {0}%", "增加 {0}% 攻擊的消耗效用"],
  ["{0}% chance for Flasks you use to not consume Charges", "你使用药剂时有 {0}% 的几率不消耗次数", "{0}% 機率使你使用藥劑時不消耗充能"],
  ["Inherent Rage Loss starts {0} seconds later", "固有的怒火损失延迟 {0} 秒开始", "開始失去固有盛怒的時間延後 {0} 秒"],
  ["{0}% reduced Duration of Ailments on You", "你处于异常状态的时间减少{0}%", "減少 {0}% 你身上的異常狀態持續時間"],
  ["Skills fire an additional Projectile", "技能会发射一枚额外投射物", "技能有額外一個投射物"],
  ["{0}% chance to gain a Power Charge when you Block", "格挡时有 {0}% 的几率获得暴击球", "格擋時有 {0}% 機率獲得暴擊球"],
  ["{0}% increased Attack Speed when on Full Life", "满血时攻击速度加快 {0}%", "滿血時增加 {0}% 攻擊速度"],
  ["Invocated skills have {0}% increased Maximum Energy", "祈唤技能的能量上限提高 {0}%", "增加{0}%祈願技能的最大能量"],
  ["Projectiles deal {0}% increased Damage with Hits against Enemies further than {1}m", "投射物对 {1} 米外的敌人造成的击中伤害提高 {0}%", "增加{0}%投射物對距離超過{1}公尺的敵人造成的擊中傷害"],
  ["Invocated Spells deal {0}% increased Damage", "祈唤法术伤害提高 {0}%", "祈願法術增加{0}%造成的傷害"],
  ["{0}% Chance to build an additional Combo on Hit", "击中时有 {0}% 的几率额外积累一次连击", "擊中時有{0}%機率額外累積一個連擊"],
  ["{0}% of Spell Mana Cost Converted to Life Cost", "法术魔力消耗的 {0}% 转化为生命消耗", "{0}%法術魔力消耗轉換為生命消耗"],
  ["{0}% increased Archon Buff duration", "执政官增益状态持续时间提高 {0}%", "增加{0}%統治者持續時間"],
  ["{0}% increased Spell Damage while wielding a Melee Weapon", "装备近战武器时法术伤害提高 {0}%", "使用近戰武器時，增加{0}%法術傷害"],
  ["Projectiles have {0}% increased Critical Damage Bonus against Enemies within {1}m", "投射物对 {1} 米内的敌人的暴击伤害加成提高 {0}%", "增加{0}%投射物對{1}公尺內敵人的暴擊傷害加成"],
  ["Projectiles deal {0}% increased Damage with Hits against Enemies within {1}m", "投射物对 {1} 米内的敌人造成的击中伤害提高 {0}%", "增加{0}%投射物對距離{1}公尺內的敵人造成的擊中傷害"],
  ["Arrows Pierce an additional Target", "箭矢会穿透 1 个额外目标", "箭矢會穿透額外1名目標"],
  ["{0}% chance for Attack Hits to apply Incision", "攻击击中有 {0}% 的几率施加创口", "攻擊擊中時，有{0}%機率施加切割"],
  ["Projectiles have {0}% increased Critical Hit Chance against Enemies further than {1}m", "投射物暴击率提高 {0}%，对 {1} 米外敌人生效", "增加{0}%投射物對距離超過{1}公尺的敵人暴擊機率"],
  ["{0}% of Damage taken from Deflected Hits Recouped as Life", "偏转击中造成伤害的 {0}% 吸纳为生命", "承受來自偏斜擊中的傷害時，受到傷害的{0}%補償為生命"],
  ["Sealed Skills have {0}% increased Seal gain frequency", "封印技能获得封印的频率提高 {0}%", "增加{0}%被封印的技能獲取封印的頻率"],
  ["{0}% chance for Mace Slam Skills you use yourself to cause an additional Aftershock", "你对自己使用的锤类猛击技能有 {0}% 的几率造成一次额外余震", "你自身使用的錘重擊技能有{0}%機率造成額外一次餘震"],
  ["Charms gain {0} charges per Second", "咒符每秒获得 {0} 次充能", "護符每秒獲得{0}充能"],
  ["Projectiles have {0}% chance to Fork if you've dealt a Melee Hit in the past eight seconds", "若你在过去 8 秒内造成过近战击中，投射物有 {0}% 的几率分叉", "如果你在過去8秒內以近戰擊中，則投射物有{0}%機率分裂"],
  ["{0}% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill", "使用命令技能时，有 {0}% 的溢出几率获得一层傀儡大师", "每當你使用號令技能時，有{0}%滿溢機率獲得一層傀儡大師"],
  ["Hits have {0}% reduced Critical Hit Chance against you", "击中对你的暴击率降低 {0}%", "對你的擊中減少{0}%暴擊率"],
  ["Leech Life {0}% faster", "生命偷取速度加快 {0}%", "加快{0}%生命偷取速度"],
  ["{0}% reduced Grenade Damage", "榴弹伤害降低 {0}%", "減少{0}%擲彈傷害"],
  ["{0}% increased Grenade Damage", "榴弹伤害提高 {0}%", "增加{0}%擲彈傷害"],
  ["{0}% increased Damage while you have a Totem", "当你有图腾存在时，伤害提高 {0}%", "當你有一個圖騰，增加{0}%傷害"],
  ["Skills which create Fissures have a {0}% chance to create an additional Fissure", "生成裂缝的技能有 {0}% 几率生成一道额外裂缝", "創造裂縫的技能有{0}%機率創造額外一道裂縫"],
  ["Invocated Spells have {0}% chance to consume half as much Energy", "祈唤法术有 {0}% 的几率消耗一半能量", "祈願法術有{0}%機率消耗一半的能量"],
  ["Melee Attack Skills have +{0} to maximum number of Summoned Totems", "近战攻击技能获得 +{0} 召唤图腾数量上限", "近戰攻擊技能+{0}召喚圖騰的最大數量"],
  ["{0}% increased Life Regeneration rate during Effect of any Life Flask", "任意生命药剂生效期间，生命回复速度提高 {0}%", "在任何生命藥劑效果期間，增加{0}%生命回復率"],
  ["{0}% increased Magnitude of Impales inflicted with Spells", "法术造成的穿刺强度提高 {0}%", "增加{0}%法術所造成之穿刺的幅度"],
  ["Attack Hits Aggravate any Bleeding on targets which is older than {0} seconds", "攻击击中会使目标身上已消减 {0} 秒的流血效果变为恶性", "攻擊擊中會加劇目標身上任何超過{0}秒的流血"],
  ["+{0} to Limit for Elemental Skills", "元素技能上限 +{0}", "元素技能的上限+{0}"],
  ["Prevent +{0}% of Damage from Deflected Hits", "阻止 +{0}% 的偏转击中伤害", "抵禦偏斜擊中的+{0}%傷害"],
  ["+{0}% to Thorns Critical Hit Chance", "荆棘暴击率 +{0}%", "+{0}%荊棘的暴擊率"],
  ["Minions Break Armour equal to {0}% of Physical damage dealt", "召唤生物粉碎护甲，相当于造成物理伤害的 {0}%", "召喚物破壞的護甲值等同於所造成物理傷害的{0}%"],
  ["Projectile Attacks have a {0}% chance to fire two additional Projectiles while moving", "移动时，投射物攻击有 {0}% 的几率额外发射两个投射物", "移動時，投射物攻擊有{0}%機率發射2個額外投射物"],
  ["Grenade Skills have +{0} Cooldown Use", "榴弹技能拥有 +{0} 次冷却使用次数", "擲彈技能有+{0}次冷卻使用次數"],
  ["Increases and Reductions to Projectile Speed also apply to Damage with Bows", "投射物速度的增幅和减益也会作用于弓类伤害", "投射物速度增減也會套用於弓的傷害"],
  ["{0}% increased Life Regeneration Rate while moving", "移动时生命再生速度提高 {0}%", "移動時增加{0}%的生命回復率"],
  ["Your Heavy Stun buildup empties {0}% faster", "你的重度晕眩积蓄清空速度加快 {0}%", "你的沉重暈眩累積消退速度加快{0}%"],
  ["Gain {0}% of Physical Damage as Extra Cold Damage against Dazed Enemies", "攻击恍惚敌人会获得额外冰霜伤害，相当于物理伤害的 {0}%", "對於受目眩敵人，獲得等同於物理傷害{0}%的額外冰冷傷害"],
  ["Grenades have {0}% chance to activate a second time", "榴弹有 {0}% 的几率再次激活", "擲彈有{0}%機率啟動第二次"],
  ["Tornado Shot fires {0} additional secondary Projectiles", "龙卷射击额外发射 {0} 支次级投射物", "龍捲射擊額外發射 {0} 支次級投射物"],
  ["Tornado Shot fires an additional secondary Projectile", "龙卷射击额外发射 1 支次级投射物", "龍捲射擊額外發射 1 支次級投射物"],
  // PoE 2 Prospero's Coin modifiers with reordered placeholders or official CN/TW wording
  ["{0}% increased Life Recovery rate per {1}% missing Unreserved Life", "每失去 {1}% 未保留生命，生命回复速度提高 {0}%", "每損失{1}%未保留生命，增加{0}%生命回復率"],
  ["{0}% increased Magnitude of Unholy Might Buffs you grant per {1} maximum Mana", "每 {1} 魔力上限使你提供的不洁之力增益的强度提高 {0}%", "每{1}最大魔力，增加{0}%你所賦予的不潔之力增益效果幅度"],
  ["{0}% of Blood Loss on enemies Leeched as Life on Killing Blow", "造成击杀一击时，将敌人失血量的 {0}% 偷取为生命", "造成擊殺一擊時，將敵人失血量的 {0}% 偷取為生命"],
  ["{0}% of Damage from Hits is taken from your nearest Totem's Life before you", "有 {0}% 被击中的伤害优先由你的图腾承受", "擊中傷害在扣除你的生命前，其{0}%傷害先從距離你最近的圖騰扣除生命"],
  ["{0}% of Life Loss from Hits is prevented, then that much Life is lost over {1} seconds instead", "受到击中的生命损失的 {0}% 被阻挡，并在 {1} 秒内逐渐丧失等量的生命", "避免承受擊中傷害的{0}%生命損失，改為在{1}秒內逐漸被扣除"],
  ["+{0} to Level of all Skills with a Dexterity requirement", "所有需要敏捷的技能等级 +{0}", "+{0}全部具有敏捷需求的技能等級"],
  ["+{0} to Level of all Skills with a Strength requirement", "所有需要力量的技能等级 +{0}", "+{0}全部具有力量需求的技能等級"],
  ["+{0} to Level of all Skills with an Intelligence requirement", "所有需要智慧的技能等级 +{0}", "+{0}全部具有智慧需求的技能等級"],
  ["+{0}% to Maximum Cold Resistance per {1} Blue Support Gems Socketed", "每镶嵌 {1} 个蓝色辅助宝石，冰霜抗性上限 +{0}%", "每插入{1}顆藍色輔助寶石，最大冰冷抗性+{0}%"],
  ["+{0}% to Maximum Fire Resistance per {1} Red Support Gems Socketed", "每镶嵌 {1} 个红色辅助宝石，火焰抗性上限 +{0}%", "每插入{1}顆紅色輔助寶石，最大火焰抗性+{0}%"],
  ["+{0}% to Maximum Lightning Resistance per {1} Green Support Gems Socketed", "每镶嵌 {1} 个绿色辅助宝石，闪电抗性上限 +{0}%", "每插入{1}顆綠色輔助寶石，最大閃電抗性+{0}%"],
  ["Allies in your Presence gain added Attack Damage equal to {0}% of your main hand Weapon's damage", "在场的友军的攻击附加相当于你的主手武器伤害 {0}% 的伤害", "在場的友軍的攻擊附加相當於你的主手武器傷害 {0}% 的傷害"],
  ["Enemies take {0}% increased Cold Damage for each time you have Consumed Freeze from them in the past {1} seconds", "过去 {1} 秒内你每从敌人身上消耗一次冻结，其受到的冰霜伤害提高 {0}%", "過去 {1} 秒內你每從敵人身上消耗一次冰凍，其受到的冰冷傷害增加 {0}%"],
  ["Gain {0}% of Evasion Rating as extra Ailment Threshold", "获得 {0}% 闪避值的额外异常状态抗性", "獲得等同於{0}%閃避值的額外異常狀態門檻"],
  ["Gain {0}% of Evasion Rating as extra Armour", "获得 {0}%的闪避值作为额外护甲", "獲得等同於{0}%閃避值的額外護甲值"],
  ["Gain Guard for {0} seconds equal to {1}% of Damage Blocked", "获得等于所格挡伤害 {1}% 的防卫，持续 {0} 秒", "獲得等於所格擋傷害 {1}% 的防衛，持續 {0} 秒"],
  ["Inflict {0} Critical Weakness on Enemies within {1} metres of Shades you create", "对你创造的幻影 {1} 米内的敌人施加 {0} 层暴击弱点", "對你創造的幻影 {1} 公尺內的敵人施加 {0} 層暴擊弱點"],
  ["Intimidate enemies in your Presence on kill", "击杀时威吓周围敌人", "擊殺時威嚇周圍敵人"],
  ["Projectiles deal {0}% more Hit damage to targets in the first {1} metres of their movement, scaling down with distance travelled to reach {2}% after {3} metres", "投射物对飞行前 {1} 米内的目标造成的击中伤害总增 {0}% ，随飞行距离降低，至 {3} 米处为 {2}%", "投射物對最初{1}公尺內目標造成{0}%更多擊中傷害，隨飛行距離減少，在{3}公尺後為{2}%"],
  ["Projectiles deal {0}% more Hit damage to targets in the first {1} metres of their movement, scaling up with distance travelled to reach {2}% after {3} metres", "投射物对飞行前 {1} 米内的目标造成的击中伤害总增 {0}% ，随飞行距离提高，至 {3} 米处为 {2}%", "投射物對最初{1}公尺內目標造成{0}%更多擊中傷害，隨飛行距離增加，在{3}公尺後為{2}%"],
  ["Skills can build and retain Combo regardless of Weapon Set", "技能可在不考虑武器组的情况下继续并保留连击", "技能可以無視武器組合累積並維持連擊數"],
  ["Skills have {0}% increased Critical Hit Chance per Connected Blue Support Gem", "技能每连接一个蓝色辅助宝石使其的暴击率提高 {0}%", "增加{0}%每個連接的藍色輔助寶石使技能暴擊率"],
  ["Skills have {0}% increased Skill Speed per Connected Green Support Gem", "技能每连接一个绿色辅助宝石使其的技能速度提高 {0}%", "增加{0}%每個連接的綠色輔助寶石使技能技能速度"],
  ["Skills which require Glory generate {0} Glory every {1} seconds", "需要荣耀的技能每 {1} 秒再生 {0} 点荣耀", "需要榮耀的技能每 {1} 秒再生 {0} 點榮耀"],
  ["Slam Skills you use yourself have {0}% increased Aftershock Area of Effect", "你对自己使用的猛击技能使余震的效果范围提高 {0}%", "你所使用的重擊技能增加{0}%餘震範圍效果"],
  ["{0}% chance on Shocking Enemies to created Shocked Ground", "使敌人感电时有 {0}% 的几率产生感电地面", "感電中的敵人有{0}%機率產生感電地面"],
  ["{0}% chance when you gain a Frenzy Charge to gain an additional Frenzy Charge", "获得狂怒球时有 {0}% 的几率额外获得一个狂怒球", "當你獲得一顆狂怒球時，有{0}%機率獲得一顆額外的狂怒球"],
  ["{0}% increased bonuses gained from Equipped Rings and Amulets", "装备戒指和项链获得的加成提高 {0}%", "增加{0}%自已裝備戒指和項鍊獲得的加成"],
  ["{0}% increased effect of Small Passive Skills", "小型天赋效果提高 {0}%", "增加{0}%小型天賦效果"],
  ["{0}% increased Electrocute Buildup", "触电积蓄提高 {0}%", "增加{0}%觸電累積"],
  ["{0}% increased Magnitude of Chill you inflict", "你造成的冰缓强度提高 {0}%", "增加{0}%你所施加之冰緩的幅度"],
  ["{0}% increased Reservation Efficiency of Skills per Idol in your Equipment", "你的装备中每有一个雕像，技能的保留效能提高 {0}%", "裝備中每擁有一個魔偶，即增加{0}%保留效用"],
  ["{0}% less Damage taken of each Elemental Damage Type per matching Adaptation", "每层匹配的适应使受到的每种元素伤害类型总降 {0}%", "每一適應賦予{0}%更少相應元素傷害類型的承受傷害"],
  ["{0}% less Poison Duration", "中毒持续时间总降 {0}%", "{0}%更少中毒期間"],
  ["{0}% more Armour from Equipped Body Armour", "装备胸甲的护甲总增 {0}%", "來自已裝備的身體護甲有{0}%更多護甲值"],
  ["{0}% more Damage against Heavy Stunned Enemies", "对重度晕眩的敌人的伤害总增 {0}%", "增加{0}%對遭沉重暈眩的敵人的傷害"],
  ["{0}% more Immobilisation buildup", "不可移动积蓄总增 {0}%", "{0}%更多禁錮累積"],
  ["{0}% of Evasion Rating also grants Elemental Damage reduction", "{0}% 的闪避值也会提供元素伤害减免", "閃避值的{0}%也會賦予元素傷害減免"],
  ["{0}% of Physical Damage taken as Chaos Damage", "受到的物理伤害的 {0}% 视作混沌伤害", "{0}%物理傷害承受為混沌傷害"],
  ["+{0} to Spirit for each of your empty Charm slots", "每个可用的空咒符栏 +{0} 点精魂", "每個空的護符欄位+{0}精魂"],
  ["Adapt to the highest Elemental Damage Type of each Hit you take", "每次受到击中时，你会适应击中伤害最高的元素伤害类型", "根據承受的每一擊中適應最高的元素傷害種類"],
  ["Ancestrally Boosted Attacks deal {0}% increased Damage", "先祖加持的攻击伤害提高 {0}%", "被先祖強化的攻擊增加{0}%傷害"],
  ["Apply {0} Critical Weakness to Enemies when Consuming a Mark on them", "消耗敌人身上的印记时，对其施加 {0} 层暴击弱点", "對敵人消耗印記時，施加{0}層暴擊弱點"],
  ["Banners gain {0} Glory per second", "旗帜每秒获得 {0} 点荣耀", "鬥旗每秒獲得{0}榮耀"],
  ["Benefits from consuming Frenzy Charges for your Skills have {0}% chance to be doubled", "技能消耗狂怒球获得的效果有 {0}% 的几率翻倍", "消耗狂怒球使你的技能獲得的增益有{0}%機率加倍"],
  ["Cascadable Spells have {0}% chance to Echo", "可秘能爆发的法术有 {0}% 的几率产生回响", "可爆發的法術有{0}%機率迴響"],
  ["Companions deal {0}% increased damage per Idol in your Equipment", "你装备中的每个雕像使伙伴造成的伤害提高 {0}%", "裝備中每擁有一個魔偶，即增加{0}%盟友造成的傷害"],
  ["Companions gain added Attack damage equal to {0}% of your main hand Weapon's damage", "伙伴造成相当于你的主手武器伤害 {0}% 的额外攻击伤害", "盟友造成等同於{0}%你主手武器傷害的額外攻擊傷害"],
  ["Critical Hits ignore non-negative Enemy Monster Elemental Resistances", "暴击忽略敌方怪物的非负值元素抗性", "暴擊無視敵方怪物的非負值元素抗性"],
  ["Cursed Enemies killed by you, or by Allies in your Presence, have a {0}% chance to explode, dealing a quarter of their maximum Life as Chaos damage", "被你或在场的友军击败的被诅咒的敌人有 {0}% 的几率爆炸，造成其生命上限四分之一的混沌伤害", "被你或你存在範圍內的友方擊殺的受詛咒的敵人有{0}%機率爆炸，造成等同於其最大生命四分之一的混沌傷害"],
  ["Enemies in your Presence are Slowed by {0}%", "在场的敌人被减速 {0}%", "處於你的存在範圍中的敵人會被減緩{0}%"],
  ["Gain additional maximum Life equal to {0}% of the Item Energy Shield on Equipped Body Armour", "获得额外生命上限，相当于已装备胸甲物品能量护盾的 {0}%", "獲得等同於已裝備身體護甲的物品能量護盾{0}%的額外最大生命"],
  ["Gain Combo from all Attack Hits", "从所有攻击击中获得连击", "從所有攻擊擊中中獲得連擊"],
  ["Gain Deflection Rating equal to {0}% of Armour", "获得相当于护甲 {0}% 的偏转值", "獲得等同{0}%護甲值的偏斜值"],
  ["Minions Revive {0}% faster if all your Minions are Companions", "若你所有的召唤生物都是伙伴，召唤生物的复活速度加快 {0}%", "若你所有的召喚物皆為盟友，則召喚物復活速度加快{0}%"],
  ["On Freezing Enemies create Chilled Ground", "冻结敌人时产生冰缓地面", "冰凍敵人時產生冰緩地面"],
  ["Pinned enemies cannot perform actions", "被定身的敌人无法做出行动", "被釘身的敵人無法行動"],
  ["Regenerate Mana equal to {0}% of maximum Life per second", "每秒再生相当于生命上限 {0}% 的魔力", "每秒回復等同於{0}%最大生命的魔力"],
  ["Skills deal {0}% increased Damage per Connected Red Support Gem", "技能每连接一个红色辅助宝石使其造成的伤害提高 {0}%", "增加{0}%每個連接的紅色輔助寶石使技能傷害"],
];

const ITEM_TEMPLATES: Array<readonly [en: string, zh: string, zhTw?: string]> = [
  // PoE 1 bench crafts and corrupted implicits retain their own terminology.
  ['Tornado Shot fires # additional secondary Projectiles', '龙卷射击额外发射 # 支次级投射物'],
  ['Tornado Shot fires an additional secondary Projectile', '龙卷射击额外发射 1 支次级投射物'],
  ['Socketed Gems have #% more Attack and Cast Speed', '插槽内宝石的攻击和施法速度总增 #%'],
  ['Socketed Gems deal #% more Attack Damage', '插槽内宝石造成的攻击伤害总增 #%'],
  ['Socketed Gems deal #% more Elemental Damage', '插槽内宝石造成的元素伤害总增 #%'],
  ['Socketed Gems deal #% more Damage over Time', '插槽内宝石造成的持续伤害总增 #%'],
  ['+#% Chaos Resistance against Damage Over Time', '对持续伤害的混沌抗性 +#%'],
  ['#% chance to Avoid Damage of each Element from Hits during Soul Gain Prevention', '阻灵术期间有 #% 几率避免各元素的击中伤害'],
  ['+# to Armour during Soul Gain Prevention', '阻灵术期间护甲 +#'],
  ['You have Onslaught during Soul Gain Prevention', '阻灵术期间获得猛攻'],
  ['+#% Critical Strike Multiplier while a Rare or Unique Enemy is within # metres', '暴击伤害加成 +#%，在 # 米内有稀有或传奇敌人时生效'],
  ['#% increased Attack Speed while a Rare or Unique Enemy is within # metres', '攻击速度提高 #%，在 # 米内有稀有或传奇敌人时生效'],
  ['Regenerate # Energy Shield per second while a Rare or Unique Enemy is within # metres', '每秒再生 # 能量护盾，在 # 米内有稀有或传奇敌人时生效'],
  ['Shock Enemies within # metres for # Seconds when you Focus', '专注时使 # 米内的敌人感电，持续 # 秒'],
  ['#% of Evasion Rating is Regenerated as Life per second while Focused', '专注时每秒再生等于闪避值 #% 的生命'],
  ['You are Immune to Ailments while Focused', '专注时免疫异常状态'],
  ['You have Vaal Pact while Focused', '专注时获得瓦尔冥约'],
  ['Minions Recover #% of their Life when you Focus', '你专注时召唤生物回复其生命的 #%'],
  ['+#% to Item Rarity from Slain Rare or Unique Enemies', '击败稀有或传奇敌人的物品稀有度 +#%'],
  ['Banner Skills have #% increased Aura Effect', '战旗技能的光环效果提高 #%'],
  ['Trigger Level # Summon Spectral Wolf on Kill', '击败时触发 # 级召唤幽狼'],
  ['+#% to Item Rarity during Effect', '效果期间物品稀有度 +#%'],
  ['Prevent +#% of Reflected Damage during Effect', '效果期间额外防止 #% 反射伤害'],
  ['# Prefix Modifier cannot be changed', '# 个前缀词缀无法被改变'],
  ['# Prefix Modifiers cannot be changed', '# 个前缀词缀无法被改变'],
  ['Prefix Modifiers cannot be changed', '前缀词缀无法被改变'],
  ['# Suffix Modifier cannot be changed', '# 个后缀词缀无法被改变'],
  ['# Suffix Modifiers cannot be changed', '# 个后缀词缀无法被改变'],
  ['Suffix Modifiers cannot be changed', '后缀词缀无法被改变'],
  ['Cannot roll Attack Modifiers', '无法出现攻击词缀'],
  ['Cannot roll Caster Modifiers', '无法出现法术词缀'],
  ['#% chance to Cause Monsters to Flee', '有 #% 几率使怪物逃跑'],
  ['Can have up to # additional Trap placed at a time', '同时放置的陷阱数量上限额外 +#'],
  ['Arrows Pierce an additional Target', '箭矢额外穿透一个目标'],
  ['You can catch Corrupted Fish', '你可以钓到腐化的鱼'],
  ['+# to Global Evasion Rating while moving', '移动时全局闪避值 +#'],
  ['Arrows Chain +# times', '箭矢连锁次数 +#'],
  ['Skills fire an additional Projectile', '技能额外发射一个投射物'],
  ['Curse Enemies with Conductivity on Hit', '击中时对敌人施加导电诅咒'],
  ['Curse Enemies with Punishment on Hit', '击中时对敌人施加惩戒诅咒'],
  ['+#% chance to Suppress Spell Damage while moving', '移动时法术伤害压制率 +#%'],
  ['Gain a Frenzy Charge after Spending a total of # Mana', '累计消耗 # 魔力后获得一个狂怒球'],
  ['Projectiles deal #% increased Damage with Hits and Ailments for each time they have Chained', '投射物每连锁一次，其击中和异常状态伤害提高 #%'],
  ['Projectiles deal #% increased Damage with Hits and Ailments for each Enemy Pierced', '投射物每穿透一个敌人，其击中和异常状态伤害提高 #%'],
  ['Unaffected by Desecrated Ground', '不受亵渎地面影响'],
  ['#% reduced Damage taken from Projectile Hits', '受到的投射物击中伤害降低 #%'],
  ['Regenerate # Life per second while moving', '移动时每秒再生 # 生命'],
  ['Versatile Combatant', '全能斗士'],
  ['+# to Level of Socketed Trap or Mine Gems', '插槽中的陷阱或地雷宝石等级 +#'],
  ['+# to Level of Socketed Warcry Gems', '插槽中的战吼宝石等级 +#'],
  ['+#% to Item Rarity', '物品稀有度 +#%'],
  ['+# to Critical Damage Bonus with Traps', '陷阱暴击伤害加成 +#'],
  ['+#% to Critical Damage Bonus with Traps', '陷阱暴击伤害加成 +#%'],
  ['Triggers Level # Spectral Spirits when Equipped +# to maximum number of Spectral Spirits', '装备时触发 # 级幽魂之灵，幽魂之灵数量上限 +#'],
  ['Inflict Anaemia on Hit Anaemia allows +# Corrupted Blood debuffs to be inflicted on enemies', '击中时施加贫血，贫血使敌人可被施加的腐化之血减益数量 +#'],
  ['Enemies Hindered by you take #% increased Elemental Damage', '被你阻滞的敌人受到的元素伤害提高 #%'],
  ['+# Charm Slots', '咒符栏位 +#'],
  ['Grenade Skills have +# Cooldown Use', '手雷技能冷却使用次数 +#'],
  ['Grenade Skills have +# Cooldown Uses', '手雷技能冷却使用次数 +#'],
  ['Bears the Mark of the Abyssal Lord', '带有深渊领主印记'],
  ['+#% chance to Block Projectile Attack Damage', '格挡投射物攻击伤害的几率 +#%'],
  ['Rhoa Feather Lure', '恐喙鸟羽毛鱼饵'], ['Karui Stone Hook', '卡鲁石制鱼钩'],
  ['Leech Life #% faster', '生命偷取加快 #%'],
  ['Socketed Gems deal # to # Added Fire Damage', '插槽中的宝石附加 # 至 # 点火焰伤害'],
  ['Socketed Gems have +#% Critical Hit Chance', '插槽中的宝石暴击率 +#%'],
  ['# to # Added Cold Damage per Frenzy Charge', '每个狂怒球附加 # 至 # 点冰霜伤害'],
  ['You and your Minions take #% reduced Reflected Damage', '你和你的召唤生物受到的反射伤害降低 #%'],
  ['#% chance to gain a Power Charge when you Block', '格挡时有 #% 几率获得一个暴击球'],
  ['Chill Nearby Enemies when you Block', '格挡时冰缓周围敌人'],
  ['#% chance to Recover #% of maximum Mana when you use a Skill', '使用技能时有 #% 几率回复最大魔力的 #%'],
  ['#% chance to Crush on Hit', '击中时有 #% 几率施加碾压'],
  ['#% chance to gain a Power, Frenzy, or Endurance Charge on kill', '击败时有 #% 几率获得一个暴击球、狂怒球或耐力球'],
  ['Socketed Non-Curse Aura Gems have #% increased Aura Effect', '插槽中的非诅咒光环宝石的光环效果提高 #%'],
  ['Cast Level # Fire Burst on Hit', '击中时施放 # 级烈焰爆破'],
  ['Triggers Level # Spectral Spirits when Equipped', '装备时触发 # 级幽魂之灵'],
  ['+# to maximum number of Spectral Spirits', '幽魂之灵数量上限 +#'],
  ['Gain Onslaught for # seconds when Hit', '被击中时获得猛攻，持续 # 秒'],
  ['You gain Onslaught for # seconds when Hit', '被击中时你获得猛攻，持续 # 秒'],
  ['Your Hits inflict Decay, dealing # Chaos Damage per second for # seconds', '你的击中施加腐化，每秒造成 # 点混沌伤害，持续 # 秒'],
  ['#% increased Movement speed while on Burning, Chilled or Shocked ground', '在燃烧、冰缓或感电地面上时移动速度提高 #%'],
  ['#% increased Mana Regeneration Rate while Shocked', '感电时魔力再生率提高 #%'],
  ['Recover #% of your maximum Mana when you Block', '格挡时回复最大魔力的 #%'],
  ['Inflict Anaemia on Hit', '击中时施加贫血'],
  ['Anaemia allows +# Corrupted Blood debuffs to be inflicted on enemies', '贫血使敌人可被施加的腐化之血减益数量 +#'],
  ['+#% to Fire Spell Critical Hit Chance', '火焰法术暴击率 +#%'],
  ['Sealed Skills have +# to maximum Seals', '封印技能的封印数量上限 +#'],
  ['+# to maximum number of Elemental Infusions', '元素灌注数量上限 +#'],
  ['Sealed Skills have #% increased Seal gain frequency', '封印技能的封印获取频率提高 #%'],
  ['Offering Skills have #% increased Buff effect', '奉献技能的增益效果提高 #%'],
  ['Minions Break Armour equal to #% of Physical damage dealt', '召唤生物破坏护甲，数值等于造成的物理伤害的 #%'],
  ['Minions have #% increased Magnitude of Damaging Ailments', '召唤生物的伤害性异常状态强度提高 #%'],
  ['Minions have #% increased Skill Speed with Command Skills', '召唤生物的指令技能速度提高 #%'],
  ['#% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill', '使用命令技能时，有 #% 的溢出几率获得一层傀儡大师'],
  ['Invocated skills have #% increased Maximum Energy', '祈愿技能的能量上限提高 #%'],
  ['#% increased Magnitude of Impales inflicted with Spells', '法术施加的穿刺强度提高 #%'],
  ["Skills have #% chance to not remove Elemental Infusions but still count as consuming them if you've lost an Archon Buff in the past # seconds", '技能有 #% 几率不移除元素灌注但仍视为消耗，条件为你在过去 # 秒内失去过执政官增益'],
  ['#% increased Magnitude of Elemental Ailments you inflict with Spells', '你用法术施加的元素异常状态强度提高 #%'],
  ['#% to gain Archon of Undeath when you create an Offering', '创造奉献时有 #% 几率获得不死执政官'],
  ['#% increased Minion Damage per different Command Skill used in the past # seconds', '召唤生物伤害提高 #%，每种过去 # 秒内使用过的不同指令技能分别生效'],
  ['Your Minions are Gigantic if they have Revived Recently', '你的召唤生物若近期复活过则会变得巨大'],
  ['#% increased Attack Speed while missing Runic Ward', '缺失符文结界时攻击速度提高 #%'],
  ['Recover # Runic Ward when a Charm is used', '咒符使用时回复 # 符文结界'],
  ['#% chance to Chain an additional time', '有 #% 几率额外连锁一次'],
  ["#% chance to gain Nature's Archon when your Plants Overgrow", '你的植物繁茂生长时有 #% 几率获得自然执政官'],
  ['+# to Limit for Elemental Skills', '元素技能数量上限 +#'],
  ['#% chance for Skills to retain #% of Glory on use', '技能使用时有 #% 几率保留 #% 荣耀'],
  ['Tempest Bells are destroyed after an additional # Hits', '风暴之钟在额外承受 # 次击中后才会被摧毁'],
  ['+# to maximum number of Summoned Ballista Totems', '召唤的弩炮图腾数量上限 +#'],
  ['Lightning Damage from Hits also Contributes to Flammability and Ignite Magnitudes', '击中的闪电伤害也计入易燃和点燃强度'],
  ['#% more Attack damage while on Low Mana', '低魔时攻击伤害总增 #%'],
  ['Gain # Life per Enemy Hit with Attacks if you have dealt a Critical Hit Recently', '若你近期造成过暴击，攻击每击中一个敌人获得 # 生命'],
  ['Prevent +#% of Damage from Deflected Hits', '偏斜击中额外防止 #% 伤害'],
  ['Chance to Poison is calculated from your base chance to inflict Bleeding instead', '中毒几率改为根据你的基础流血几率计算'],
  ['Chance to inflict Bleeding is calculated from your base chance to Poison instead', '流血几率改为根据你的基础中毒几率计算'],
  ['Attack Hits Aggravate any Bleeding on targets which is older than # seconds', '攻击击中使目标身上已持续超过 # 秒的流血加剧'],
  ['Gain #% of Physical Damage as Extra Cold Damage against Dazed Enemies', '对迷乱敌人获得物理伤害的 #% 作为额外冰霜伤害'],
  ['Life Leech can Overflow Maximum Life', '生命偷取可以溢出最大生命'],
  ['#% increased Attack Speed when on Full Life', '满血时攻击速度提高 #%'],
  ['Burning Enemies you kill have a #% chance to Explode, dealing a tenth of their maximum Life as Fire Damage', '你击败的燃烧敌人有 #% 几率爆炸，造成其最大生命十分之一的火焰伤害'],
  ['+# to Ailment Threshold', '异常状态阈值 +#'],
  ['Enemies take #% increased Damage for each Elemental Ailment type among your Ailments on them', '敌人身上每种由你施加的元素异常状态使其受到的伤害提高 #%'],
  ['#% increased Evasion while Leeching', '偷取时闪避提高 #%'],
  ['Damage with Weapons Penetrates #% Chaos Resistance', '武器伤害穿透 #% 混沌抗性'],
  ['Gain # Life per Cursed Enemy Hit with Attacks', '攻击每击中一个被诅咒的敌人获得 # 生命'],
  ['Gain # Mana per Cursed Enemy Hit with Attacks', '攻击每击中一个被诅咒的敌人获得 # 魔力'],
  ['Melee Attacks fire an additional Projectile', '近战攻击额外发射一个投射物'],
  ['Melee Attacks fire # additional Projectiles', '近战攻击额外发射 # 个投射物'],
  ['Projectiles have #% chance to Shock', '投射物有 #% 几率造成感电'],
  ['Attacks Chain an additional time', '攻击额外连锁一次'],
  ['Attacks Chain # additional times', '攻击额外连锁 # 次'],
  ["Projectiles have #% chance to Fork if you've dealt a Melee Hit in the past eight seconds", '若你在过去八秒内造成过近战击中，投射物有 #% 几率分裂'],
  ['When your Marks are Consumed, they have #% chance to Mark another Enemy within # metres', '你的印记被消耗时，有 #% 几率标记 # 米内的另一个敌人'],
  ['#% increased Damage with Hits against Marked Enemy', '对被标记敌人的击中伤害提高 #%'],
  ['Projectiles have #% chance to Fork', '投射物有 #% 几率分裂'],
  ['#% chance for Remnants you pick up to count as picking up an additional Remnant', '拾取残余时有 #% 几率视为额外拾取一个残余'],
  ['#% chance to gain a Power Charge when you Stun', '晕眩敌人时有 #% 几率获得一个暴击球'],
  ['#% of Damage taken from Deflected Hits Recouped as Life', '承受的偏斜击中伤害的 #% 补偿为生命'],
  ['Charms gain # charges per Second', '咒符每秒获得 # 次充能'],
  ['Life Flasks gain # charges per Second', '生命药剂每秒获得 # 次充能'],
  ['Recover #% of your maximum Mana when an Enemy dies in your Presence', '敌人在你的在场范围内死亡时回复最大魔力的 #%'],
  ['Non-Channelling Skills Cost # Mana', '非引导技能魔力消耗 #'],
  ['Dazes on Hit', '击中时造成迷乱'],
  ['Attacks have added Chaos damage equal to #% of maximum Life', '攻击附加等于最大生命 #% 的混沌伤害'],
  ['#% increased Damage for each Poison on you up to a maximum of #%', '自身每层中毒使伤害提高 #%，最多提高 #%'],
  ['#% increased Movement Speed for each Poison on you up to a maximum of #%', '自身每层中毒使移动速度提高 #%，最多提高 #%'],
  ['Regenerate #% of maximum Life per second while Frozen', '冻结时每秒再生最大生命的 #%'],
  ['#% increased Damage with Hits per Curse on Enemy', '敌人身上每个诅咒使击中伤害提高 #%'],
  ['Gain #% of Physical Damage as Extra Fire Damage per Rage', '每点怒火获得物理伤害的 #% 作为额外火焰伤害'],
  ['Spells have #% increased Cooldown Recovery Rate', '法术的冷却回复速度提高 #%'],
  ['Inherent Rage loss starts # second later', '固有怒火流失延后 # 秒开始'],
  ['Inherent Rage loss starts # seconds later', '固有怒火流失延后 # 秒开始'],
  ['#% chance to build an additional Combo on Hit', '击中时有 #% 几率额外积攒一点连击'],
  ['+# to Level of all Mark Skills', '所有印记技能等级 +#'],
  ['#% chance for Attack Hits to apply Incision', '攻击击中有 #% 几率施加切创'],
  ["#% increased Skill Speed if you've consumed a Frenzy Charge Recently", '若你近期消耗过狂怒球，技能速度提高 #%'],
  ['#% chance for Flasks you use to not consume Charges', '你使用的药剂有 #% 几率不消耗充能'],
  ['#% increased Life Regeneration rate during Effect of any Life Flask', '任意生命药剂效果期间生命再生率提高 #%'],
  ["#% reduced Slowing Potency of Debuffs on You if you've used a Charm Recently", '若你近期使用过咒符，自身减益的减速强度降低 #%'],
  ['# to # Fire Thorns damage per # maximum Life', '提供 # 至 # 点火焰荆棘伤害，每 # 点最大生命生效一次'],
  ['+#% to Thorns Critical Hit Chance', '荆棘暴击率 +#%'],
  ['Hits have #% reduced Critical Hit Chance against you', '击中对你的暴击率降低 #%'],
  ['#% of Physical Damage taken as Lightning while your Shield is raised', '举盾时承受的物理伤害的 #% 转为闪电伤害'],
  ['You take #% of damage from Blocked Hits with a raised Shield', '你承受举盾格挡的击中伤害的 #%'],
  ['Shield Skills fully Break Armour when they Heavy Stun targets', '盾牌技能造成重度晕眩时完全破坏目标护甲'],
  ['Your Heavy Stun buildup empties #% faster', '你的重度晕眩积蓄值清空速度加快 #%'],
  ['#% increased Spell Damage while wielding a Melee Weapon', '持近战武器时法术伤害提高 #%'],
  ['#% of Spell Mana Cost Converted to Life Cost', '法术魔力消耗的 #% 转为生命消耗'],
  ['Invocated Spells deal #% increased Damage', '祈愿法术造成的伤害提高 #%'],
  ['#% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type', '拾取元素灌注时有 #% 几率额外获得一个同类型的元素灌注'],
  ['Increases and Reductions to Projectile Speed also apply to Damage with Bows', '投射物速度的提高和降低也套用于弓类伤害'],
  ['Projectile Attacks have a #% chance to fire two additional Projectiles while moving', '移动时投射物攻击有 #% 几率额外发射两个投射物'],
  ['Projectiles deal #% increased Damage with Hits against Enemies within #m', '投射物击中伤害提高 #%，对 # 米内敌人生效'],
  ['Projectiles have #% increased Critical Damage Bonus against Enemies within #m', '投射物暴击伤害加成提高 #%，对 # 米内敌人生效'],
  ['Projectiles deal #% increased Damage with Hits against Enemies further than #m', '投射物击中伤害提高 #%，对 # 米外敌人生效'],
  ['Projectiles have #% increased Critical Hit Chance against Enemies further than #m', '投射物暴击率提高 #%，对 # 米外敌人生效'],
  ["#% increased Magnitude of Shock if you've consumed a Frenzy Charge Recently", '若你近期消耗过狂怒球，感电强度提高 #%'],
  ["#% increased Magnitude of Ignite if you've consumed an Endurance Charge Recently", '若你近期消耗过耐力球，点燃强度提高 #%'],
  ["#% increased Freeze Buildup if you've consumed an Power Charge Recently", '若你近期消耗过暴击球，冻结积蓄值提高 #%'],
  ['Equipment and Skill Gems have #% reduced Attribute Requirements', '装备和技能宝石的属性需求降低 #%'],
  ['Invocated Spells have #% chance to consume half as much Energy', '祈愿法术有 #% 几率仅消耗一半能量'],
  ['#% increased Spell Damage per # Maximum Life', '法术伤害提高 #%，每 # 点最大生命生效一次'],
  ['#% increased Cast Speed while on Full Mana', '满魔时施法速度提高 #%'],
  ['Melee Attack Skills have +# to maximum number of Summoned Totems', '近战攻击技能召唤的图腾数量上限 +#'],
  ['#% increased Damage while you have a Totem', '拥有图腾时伤害提高 #%'],
  ['Skills which create Fissures have a #% chance to create an additional Fissure', '产生裂隙的技能有 #% 几率额外产生一个裂隙'],
  ['#% chance for Mace Slam Skills you use yourself to cause an additional Aftershock', '你亲自使用的锤类猛击技能有 #% 几率额外产生一次余震'],
  ['Recover #% of Maximum Life when you expend at least # Combo', '回复最大生命的 #%，条件为消耗至少 # 点连击'],
  ['Recover #% of Maximum Mana when you expend at least # Combo', '回复最大魔力的 #%，条件为消耗至少 # 点连击'],
  ['Grenades have #% chance to activate a second time', '手雷有 #% 几率再次触发'],
  ['#% increased Life Regeneration Rate while moving', '移动时生命再生率提高 #%'],
  ['#% chance to Poison on Hit with this weapon', '此武器击中时有 #% 几率造成中毒'],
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
  // PoE 2 Prospero's Coin crafting modifiers
  ['-# seconds to base Energy Shield Recharge delay', '基础能量护盾充能延迟 -# 秒'],
  ['#% chance when collecting an Elemental Infusion to gain another different Elemental Infusion', '拾取元素灌注时有 #% 几率额外获得一个不同类型的元素灌注'],
  ['#% increased Cost Efficiency of Skills used by Totems', '图腾使用的技能消耗效益提高 #%'],
  ['#% increased Damage while Channelling', '吟唱时伤害提高 #%'],
  ['#% increased Damage with Ambushing Skills', '伏击技能伤害提高 #%'],
  ['#% increased damage with Shades', '幻影造成的伤害提高 #%'],
  ['#% increased Damage with Unarmed Attacks', '空手攻击伤害提高 #%'],
  ['#% increased Electrocution Duration', '触电持续时间延长 #%'],
  ['#% increased Magnitude of Critical Weakness inflicted', '你施加的暴击弱点强度提高 #%'],
  ['#% increased Magnitude of Poison you inflict per Shade you have', '每拥有一个幻影，你造成的中毒强度提高 #%'],
  ['#% increased Mana Cost Efficiency of Skills used by Totems', '图腾使用的技能魔力消耗效益提高 #%'],
  ['#% increased Movement Speed while in Stealth', '潜行时移动速度提高 #%'],
  ['#% increased Shade duration', '幻影持续时间延长 #%'],
  ['#% more Ignite duration', '点燃持续时间总增 #%'],
  ['#% of Cold Damage from Hits taken as Fire Damage', '受到的击中冰霜伤害的 #% 转为火焰伤害'],
  ['#% of Life Recovery from Flasks also applies to Mana', '药剂生命回复量的 #% 也作用于魔力'],
  ['#% of Lightning Damage from Hits taken as Fire Damage', '受到的击中闪电伤害的 #% 转为火焰伤害'],
  ['#% of Mana Recovery from Flasks also applies to Life', '药剂魔力回复量的 #% 也作用于生命'],
  ['#% of your current Energy Shield is added to your Armour for determining your Physical Damage Reduction from Armour', '你当前能量护盾的 #% 会计入你的护甲，用于计算护甲提供的物理伤害减免'],
  ['+# to Limit for Cold Skills', '冰霜技能上限 +#'],
  ['+# to Limit for Fire Skills', '火焰技能上限 +#'],
  ['+# to Limit for Lightning Skills', '闪电技能上限 +#'],
  ['+# to Maximum Darkness', '黑暗上限 +#'],
  ['+# to Shade Limit', '幻影上限 +#'],
  ['+#% to all Elemental Resistances per Rune in your Equipment', '你的装备中每有一个符文，所有元素抗性 +#%'],
  ['+#% to Spell Critical Hit Chance', '法术暴击率 +#%'],
  ['Ambushing Hits inflict Corrupted Blood equal to #% of Damage', '伏击击中施加等于伤害 #% 的腐化之血'],
  ['Attacks using your Weapons have Added Physical Damage equal to #% of the Accuracy Rating on the Weapon', '使用你的武器的攻击附加相当于武器命中值 #% 的物理伤害'],
  ['Consume all Power Charges when you enter Stealth to gain equivalent Reaper\'s Touch', '进入潜行时消耗所有暴击球，获得等量死神之触'],
  ['Deflecting grants a Frenzy Charge if you haven\'t Deflected Recently', '若你近期未偏转过，偏转时获得一个狂怒球'],
  ['Fissures Branch an additional time', '裂隙额外分支一次'],
  ['Gain #% increased Critical Hit Chance each second, up to #%. This Critical Hit Chance is lost whenever you Critically Hit', '每秒暴击率提高 #%，最高 #%，暴击时失去该加成'],
  ['Generate # Glory when you kill an enemy', '击杀敌人时产生 # 点荣耀'],
  ['Hits have #% chance to ignore Enemy Monster Physical Damage Reduction', '击中有 #% 的几率忽略敌方怪物的物理伤害减免'],
  ['Hits with Empowered Attacks Impale', '受强化攻击击中时施加穿刺'],
  ['Ignites you inflict spread to other Enemies that stay within # metres for # seconds', '你造成的点燃扩散给在 # 米内停留 # 秒的其他敌人'],
  ['Lightning damage from Hits does not Contribute to Shock Chance', '击中造成的闪电伤害不会作用于感电几率'],
  ['Maximum base Critical Hit Chance for Spells is #%', '法术基础暴击率上限为 #%'],
  ['Physical Damage from Hits also Contributes to Chill Magnitude', '击中造成的物理伤害也会作用于冰缓强度'],
  ['Physical Damage is Pinning', '物理伤害可造成定身'],
  ['Projectiles have #% additional chance to Chain', '投射物有 #% 的额外连锁几率'],
  ['Repeatable Attacks have #% chance to Repeat an additional time', '可重复的攻击有 #% 的几率额外重复一次'],
  ['Repeatable Spells have #% chance to Repeat an additional time', '可重复的法术有 #% 的几率额外重复一次'],
  ['Shades have #% increased maximum Life', '幻影的生命上限提高 #%'],
  ['Targets Cursed by you have #% reduced Life Regeneration Rate', '被你诅咒的目标生命再生速度降低 #%'],
  ['Your Strikes are Vampirically Boosted once every # seconds', '你的打击每 # 秒获得一次吸血增幅'],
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
  ['Has # Charm Slots', '拥有 # 个咒符插槽'], ['Has # Charm Slot', '拥有 # 个咒符插槽位'],
  ['Has # Abyssal Socket', '拥有 # 个深渊插槽'], ['Has # Socket', '拥有 # 个插槽'],
  ['Has # Sockets', '拥有 # 个插槽位'], ['Gain # Charges when you are Hit by an Enemy', '被敌人击中时获得 # 次充能'],
  ['Gains # Charges per Second', '每秒获得 # 次充能'],
  ['# Life Regeneration per second', '每秒生命再生 #'],
  ['Non-Channelling Skills have # to Total Mana Cost', '非持续吟唱技能的总魔力消耗 #'],
  ['Channelling Skills have # to Total Mana Cost', '持续吟唱技能的总魔力消耗 #'],
  ['Socketed Attacks have # to Total Mana Cost', '插槽中的攻击技能的总魔力消耗 #'],
  ['Socketed Gems deal #% more Elemental Damage', '插槽中的宝石造成的元素伤害总增 #%'],
  ['Socketed Attacks have #% to Critical Strike Multiplier', '插槽中的攻击技能的暴击伤害加成 #%'],
  ['Socketed Attacks have #% to Critical Strike Chance', '插槽中的攻击技能的暴击率 #%'],
  ['Socketed Movement Skills Cost no Mana', '插槽中的位移技能不消耗魔力'],
  ['Socketed Gems Chain # additional times', '插槽中的宝石额外连锁 # 次'],
  ['Projectiles from Socketed Gems Fork', '插槽中宝石发射的投射物会分裂'],
  ['Adds # to # Cold Damage against Chilled or Frozen Enemies', '对冰缓或冻结的敌人附加 # 至 # 点冰霜伤害'],
  ['# to # Fire Damage per Endurance Charge', '每个耐力球附加 # 至 # 点火焰伤害'],
  ['# to # Lightning Damage per Power Charge', '每个暴击球附加 # 至 # 点闪电伤害'],
  ['#% to Damage over Time Multiplier for Poison inflicted with this Weapon', '此武器施加的中毒的持续伤害加成 #%'],
  ['+#% Chance to Block Attack Damage if there are at least # Enemies within # metres', '有 +#% 几率格挡攻击伤害，条件为至少有 # 名敌人在 # 米内'],
  ['#% increased Area of Effect per # Strength', '效果范围提高 #%，每 # 点力量生效一次'],
  ['#% increased Attack Speed while Fortified', '拥有护体时，攻击速度提高 #%'],
  ['#% increased Critical Strike Chance against Poisoned Enemies', '对中毒敌人的暴击率提高 #%'],
  ['#% to Critical Strike Multiplier if you haven\'t dealt a Critical Strike Recently', '近期内没有造成暴击时，暴击伤害加成 #%'],
  ['#% to Critical Strike Multiplier against Enemies that are on Full Life', '对满血敌人的暴击伤害加成 #%'],
  ['#% to Critical Strike Multiplier if you have Blocked Recently', '近期内格挡过时，暴击伤害加成 #%'],
  ['#% chance to deal Double Damage if you have Stunned an Enemy Recently', '近期内击晕过敌人时，有 #% 几率造成双倍伤害'],
  ['#% increased Physical Attack Damage while Dual Wielding', '双持武器时，物理攻击伤害提高 #%'],
  ['Enemies Killed with Attack or Spell Hits Explode, dealing #% of their Life as Fire Damage', '被攻击或法术击中击败的敌人会爆炸，造成其生命 #% 的火焰伤害'],
  ['Enemies have #% reduced Evasion if you have Hit them Recently', '近期内被你击中过的敌人的闪避降低 #%'],
  ['#% chance to gain a Frenzy Charge when you Hit a Rare or Unique Enemy', '击中稀有或传奇敌人时有 #% 几率获得一个狂怒球'],
  ['#% chance to Gain Arcane Surge when you deal a Critical Strike', '造成暴击时有 #% 几率获得秘术增强'],
  ['#% chance to gain an Endurance Charge when you Hit a Bleeding Enemy', '击中流血的敌人时有 #% 几率获得一个耐力球'],
  ['Gain an Endurance Charge every # seconds while Stationary', '静止时每 # 秒获得一个耐力球'],
  ['When you Kill a Rare Monster, #% chance to gain one of its Modifiers for # seconds', '击败稀有怪物时有 #% 几率获得其一个词缀，持续 # 秒'],
  ['Auras from your Skills grant #% increased Damage to you and Allies', '你的技能的光环使你和友军的伤害提高 #%'],
  ['#% increased Projectile Attack Damage per # Accuracy Rating', '投射物攻击伤害提高 #%，每 # 点命中值生效一次'],
  ['Gain # Life per Blinded Enemy Hit with this Weapon', '此武器每击中一个致盲的敌人便获得 # 点生命'],
  ['Hits with this Weapon have #% chance to ignore Enemy Physical Damage Reduction', '此武器的击中有 #% 几率无视敌人的物理伤害减免'],
  ['+# metres to Melee Strike Range if you have Killed Recently', '近期内击败过敌人时，近战打击范围 +# 米'],
  ['#% increased Movement Speed if you\'ve Hit an Enemy Recently', '近期内击中过敌人时，移动速度提高 #%'],
  ['#% to Physical Damage over Time Multiplier with Attack Skills', '攻击技能的物理持续伤害加成 #%'],
  ['#% to Item Rarity from Slain Unique Enemies', '击败传奇敌人掉落的物品稀有度 #%'],
  ['You are affected by Delirium Fog', '你受到惊悸迷雾影响'],
  ['Drops Burning Ground while moving, dealing # Fire Damage per second for # seconds', '移动时留下燃烧地面，每秒造成 # 点火焰伤害，持续 # 秒'],
  ['#% chance to Recover #% of Mana when you use a Skill', '使用技能时有 #% 几率回复 #% 魔力'],
  ['You and your Minions prevent #% of Reflected Damage', '你和召唤生物阻止 #% 的反射伤害'],
  ['Chill Enemies within # metres when you Block', '格挡时使 # 米内的敌人冰缓'],
  ['Socketed Gems gain #% of Physical Damage as extra Lightning Damage', '插槽中的宝石获得相当于物理伤害 #% 的额外闪电伤害'],
  ['+#% Chance to Block Spell Damage while on Low Life', '低血时有 +#% 几率格挡法术伤害'],
  ['+#% Chance to Block Attack Damage if you have Blocked Attack Damage Recently', '近期内格挡过攻击伤害时，有 +#% 几率格挡攻击伤害'],
  ['+#% Chance to Block Spell Damage if you have Blocked Spell Damage Recently', '近期内格挡过法术伤害时，有 +#% 几率格挡法术伤害'],
  ['#% chance to gain an Endurance Charge on Critical Strike', '暴击时有 #% 几率获得一个耐力球'],
  ['Remove Chill and Freeze when you use a Flask', '使用药剂时移除冰缓和冻结'],
  ['Remove Ignite and Burning when you use a Flask', '使用药剂时移除点燃和燃烧'],
  ['Remove Shock when you use a Flask', '使用药剂时移除感电'],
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

for (const [en, zh] of [
  ['Purity of Elements', '元素净化'], ['Purity of Fire', '火焰净化'],
  ['Purity of Ice', '冰霜净化'], ['Purity of Lightning', '闪电净化'],
  ["Assassin's Mark", '刺客印记'], ["Sniper's Mark", '狙击印记'],
  ['Wrath', '雷霆'], ['Hatred', '憎恨'], ['Anger', '愤怒'], ['Determination', '坚定'],
  ['Grace', '优雅'], ['Discipline', '纪律'], ['Clarity', '清晰'], ['Haste', '迅捷'],
  ['Vitality', '活力'], ['Malevolence', '怨毒'], ['Zealotry', '奋锐光环'], ['Pride', '骄傲'],
  ['Elemental Weakness', '元素要害'], ['Vulnerability', '脆弱'], ['Frostbite', '冻伤'],
  ['Flammability', '易燃'], ['Conductivity', '导电'], ['Temporal Chains', '时空锁链'],
  ['Despair', '绝望'],
]) {
  ITEM_TEMPLATES.push([`Grants Level # ${en}`, `授予 # 级${zh}`]);
  ITEM_TEMPLATES.push([`${en} has #% increased Aura Effect`, `${zh}的光环效果提高 #%`]);
  ITEM_TEMPLATES.push([`${en} has #% increased Mana Reservation Efficiency`, `${zh}的魔力保留效能提高 #%`]);
}
for (const [en, zh] of [
  ['Convocation', '号召'], ['Intimidating Cry', '威吓战吼'], ['Enduring Cry', '坚决战吼'],
  ['Rallying Cry', '激励战吼'], ['Decoy Totem', '诱饵图腾'],
  ['Herald of Ash', '灰烬之捷'], ['Herald of Thunder', '闪电之捷'],
]) {
  ITEM_TEMPLATES.push([`Grants Level # ${en}`, `授予 # 级${zh}`]);
}
for (const [en, zh] of [
  ['Cast when Stunned', '晕眩时施放'], ['Cast On Critical Strike', '暴击时施放'],
  ['Melee Splash', '近战伤害扩散'], ['Added Fire Damage', '附加火焰伤害'],
  ['Stun', '晕眩'], ['Elemental Proliferation', '元素扩散'], ['Additional Accuracy', '额外命中'],
  ['Multistrike', '多重打击'], ['Increased Area of Effect', '增大范围'], ['Life Leech', '生命偷取'],
  ['Increased Critical Damage', '提高暴击伤害'], ['Fork', '分裂'],
  ['Elemental Damage with Attacks', '攻击元素伤害'], ['Faster Casting', '快速施法'],
  ['Blind', '致盲'], ['Lifetap', '赤炼'], ['Faster Projectiles', '快速投射'], ['Chain', '连锁'],
  ['Multiple Projectiles', '多重投射'], ['Fortify', '护体'], ['Life Gain on Hit', '击中生命回复'],
  ['Momentum', '动量'], ['Inspiration', '启迪'], ['Elemental Penetration', '元素穿透'],
  ['Added Chaos Damage', '附加混沌伤害'], ['Cruelty', '残酷'], ['Rage', '怒火'], ['Impale', '穿刺'],
]) {
  ITEM_TEMPLATES.push([`Socketed Gems are Supported by Level # ${en} Support`, `插槽中的宝石受到 # 级${zh}辅助`]);
}

for (const [en, zh] of ITEM_STAT_SUBJECTS) {
  for (const [direction, directionZh] of [['increased', '提高'], ['reduced', '降低'], ['more', '总增'], ['less', '总降']]) {
    ITEM_TEMPLATES.push([`#% ${direction} ${en}`, `${zh}${directionZh} #%`]);
  }
}
for (const [en, zh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电'], ['Chaos', '混沌'], ['Physical', '物理']]) {
  ITEM_TEMPLATES.push([`Gain #% of Damage as Extra ${en} Damage with Spells`, `法术获得伤害的 #% 作为额外${zh}伤害`]);
  ITEM_TEMPLATES.push([`Gain #% of Damage as Extra ${en} Damage while you are missing Runic Ward`, `缺失符文结界时获得伤害的 #% 作为额外${zh}伤害`]);
  ITEM_TEMPLATES.push([`#% of ${en} Damage taken Recouped as Life`, `承受的${zh}伤害的 #% 补偿为生命`]);
  ITEM_TEMPLATES.push([`Enemies Hindered by you take #% increased ${en} Damage`, `被你阻滞的敌人受到的${zh}伤害提高 #%`]);
  ITEM_TEMPLATES.push([`Attacks with this Weapon Penetrate #% ${en} Resistance`, `此武器的攻击穿透 #% ${zh}抗性`]);
  ITEM_TEMPLATES.push([`Gain #% of Damage as Extra ${en} Damage`, `获得相当于伤害 #% 的额外${zh}伤害`]);
  ITEM_TEMPLATES.push([`#% of Physical Damage from Hits taken as ${en} Damage`, `承受的物理击中伤害的 #% 转为${zh}伤害`]);
  ITEM_TEMPLATES.push([`#% to Critical Strike Multiplier with ${en} Skills`, `${zh}技能的暴击伤害加成 #%`]);
  ITEM_TEMPLATES.push([`Adds # to # ${en} Damage to Spells and Attacks`, `法术和攻击附加 # 至 # 点${zh}伤害`]);
  ITEM_TEMPLATES.push([`#% of ${en} Damage Leeched as Energy Shield`, `${zh}伤害的 #% 偷取为能量护盾`]);
  ITEM_TEMPLATES.push([`#% chance to inflict ${en} Exposure on Hit`, `击中时有 #% 几率施加${zh}曝露`]);
  ITEM_TEMPLATES.push([`Enemies within # metres have #% to ${en} Resistance`, `# 米内的敌人的${zh}抗性 #%`]);
  for (const [otherEn, otherZh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电'], ['Chaos', '混沌'], ['Physical', '物理'], ['Elemental', '元素']]) {
    if (otherEn === en) continue;
    ITEM_TEMPLATES.push([`#% of ${otherEn} Damage Converted to ${en} Damage`, `#% ${otherZh}伤害转化为${zh}伤害`]);
    ITEM_TEMPLATES.push([`Gain #% of ${otherEn} Damage as Extra ${en} Damage`, `获得相当于${otherZh}伤害 #% 的额外${zh}伤害`]);
    ITEM_TEMPLATES.push([`Attacks Gain #% of ${otherEn} Damage as Extra ${en} Damage`, `攻击获得相当于${otherZh}伤害 #% 的额外${zh}伤害`]);
  }
}
for (const [en, zh] of [['Elemental', '元素'], ['Physical', '物理']]) {
  ITEM_TEMPLATES.push([`You and your Minions prevent #% of Reflected ${en} Damage`, `你和召唤生物阻止 #% 的反射${zh}伤害`]);
  ITEM_TEMPLATES.push([`Enemies within # metres take #% increased ${en} Damage`, `# 米内的敌人受到的${zh}伤害提高 #%`]);
}
for (const [en, zh] of [
  ['Attack Speed', '攻击速度'],
  ['Cast Speed', '施法速度'], ['Critical Strike Chance', '暴击率'],
]) {
  for (const contraction of ["you've", 'you have']) {
    ITEM_TEMPLATES.push([`#% increased ${en} if ${contraction} Killed Recently`, `近期内击败过敌人时，${zh}提高 #%`]);
  }
}
for (const [en, zh] of [['Chilling', '冰缓'], ['Igniting', '点燃'], ['Shocking', '感电']]) {
  ITEM_TEMPLATES.push([`You have ${en} Conflux for # seconds every # seconds`, `获得${zh}汇流，持续 # 秒，每隔 # 秒生效一次`]);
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
for (const [en, zh] of [
  ['Karui', '卡鲁'],
  ['Eternal Empire', '永恒帝国'],
  ['Maraketh', '马拉克斯'],
  ['Templars', '圣堂武僧'],
  ['Vaal', '瓦尔'],
  ['Kalguur', '卡古兰'],
  ['Abyss', '深渊'],
  ['Abyssals', '深渊'],
]) {
  ITEM_TEMPLATES.push([`Passives in radius are Conquered by the ${en}`, `范围内的天赋被${zh}征服`]);
}
for (const [en, zh] of [['Doryani', '多里亚尼'], ['Xibaqua', '夏巴夸亚'], ['Ahuana', '阿华纳'], ['Zerphi', '泽佛伊']]) {
  ITEM_TEMPLATES.push([`Bathed in the blood of # sacrificed in the name of ${en}`, `以${zh}的名义用 # 名祭品之血浸染`]);
}
for (const [en, zh] of [['Kaom', '冈姆'], ['Rakiata', '拉基亚塔'], ['Akoya', '阿卡娅'], ['Kiloava', '基洛瓦']]) {
  ITEM_TEMPLATES.push([`Commanded leadership over # warriors under ${en}`, `统率${zh}麾下 # 名战士`]);
}
for (const [en, zh] of [['Balbala', '贝尔巴拉'], ['Asenath', '安赛娜丝'], ['Nasima', '纳西玛'], ['Deshret', '德什雷特']]) {
  ITEM_TEMPLATES.push([`Denoted service of # dekhara in the akhara of ${en}`, `在${zh}的阿卡拉中指派 # 名德卡拉的服务`]);
}
for (const [en, zh] of [['Dominus', '多米纳斯'], ['Maxarius', '玛萨留斯'], ['Avarius', '阿瓦留斯'], ['Venarius', '维纳留斯']]) {
  ITEM_TEMPLATES.push([`Carved to glorify # new faithful converted by High Templar ${en}`, `赞美 # 名被神主${zh}转化的新信徒`]);
}
for (const [en, zh] of [['Cadiro', '卡迪罗'], ['Victario', '维多里奥'], ['Caspiro', '卡斯皮罗'], ['Chitus', '奇塔斯']]) {
  ITEM_TEMPLATES.push([`Commissioned # coins to commemorate ${en}`, `用 # 枚金币纪念${zh}`]);
}
for (const [en, zh, legacyZh] of [['Vorana', '沃拉娜'], ['Medved', '梅德维德', '梅德韦德'], ['Olroth', '欧罗什'], ['Uhtred', '乌特雷德']] as const) {
  const description = (name: string) => `纪念 # 件${name}世系值得传唱的事迹`;
  ITEM_TEMPLATES.push([`Remembrancing # songworthy deeds by the line of ${en}`, description(zh), legacyZh && formatTraditionalStat(description(legacyZh))]);
}
for (const [en, zh, legacyZh] of [['Amanamu', '阿曼娜姆'], ['Kulemak', '库勒马克'], ['Kurgal', '古加尔'], ['Tecrod', '特克罗', '特克罗德'], ['Ulaman', '乌拉曼']] as const) {
  const description = (name: string) => `赞颂以${name}之名亵渎的 # 个灵魂`;
  ITEM_TEMPLATES.push([`Glorifying the defilement of # souls in tribute to ${en}`, description(zh), legacyZh && formatTraditionalStat(description(legacyZh))]);
}
for (const [en, zh, legacyZh] of [['Tecrod', '特克罗', '特克罗德'], ['Ulaman', '乌拉曼'], ['Kurgal', '古加尔'], ['Amanamu', '阿曼娜姆']] as const) {
  const description = (name: string) => `征服 # 个受${name}奴役的灵魂`;
  ITEM_TEMPLATES.push([`Subjugating # souls in the thrall of ${en}`, description(zh), legacyZh && formatTraditionalStat(description(legacyZh))]);
}
ITEM_TEMPLATES.push(
  ['Binding # souls to phylacteries to sustain Zorath', '将 # 个灵魂绑定于护符匣以供养佐拉斯'],
  ['Commissioned # coins to commemorate Caspiro', '铸造 # 枚金币以纪念卡斯皮罗'],
  ['Carved to glorify # new faithful converted by High Templar Dominus', '雕刻以赞颂神主转化的 # 名新信徒'],
  ['Denoted service of # dekhara in the akhara of Balbala', '巴尔巴拉的阿卡拉中记载 # 德卡拉的奉献'],
  ['All Mage\'s Legacies have #% increased effect per duplicate Mage\'s Legacy you have', '每个重复的法师传承使所有法师传承效果提高 #%'],
  ['This Jewel\'s Socket has #% increased effect per Allocated Passive Skill between it and your Class\' starting location', '此珠宝插槽与职业起点之间每个已配置天赋使其效果提高 #%']);
for (const [en, zh] of [['Fire', '火焰'], ['Cold', '冰霜'], ['Lightning', '闪电']]) {
  ITEM_TEMPLATES.push([`#% increased ${en} Damage if you've collected a ${en} Infusion in the last # seconds`, `${zh}伤害提高 #%，条件为在过去 # 秒内拾取过${zh}灌注`]);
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
  const escaped = template.split('#').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([+-]?(?:\\d+(?:\\.\\d+)?|\\([+-]?\\d+(?:\\.\\d+)?-[+-]?\\d+(?:\\.\\d+)?\\)))');
  return new RegExp(`^${chinese ? escaped.replace(/提高/g, '(?:提高|增加)').replace(/降低/g, '(?:降低|减少)').replace(/和/g, '(?:和|与)') : escaped}$`, 'i');
}
function fillItemTemplate(template: string, values: string[]): string {
  let index = 0;
  return template.replace(/#/g, () => values[index++]!);
}
const REVERSIBLE_ITEM_RULES = ITEM_TEMPLATES.map(([en, zh, zhTw]) => ({
  enPattern: itemTemplatePattern(en), zhPattern: itemTemplatePattern(zh, true), en, zh, zhTw,
}));

const MAX_STAT_LINE_CHARS = 512;
const MAX_STAT_BLOCK_LINES = 512;

/** Client descriptions use indexed arguments because Chinese can reorder rolls. */
function compileClientTemplate(template: string): { pattern: RegExp; indices: number[] } {
  const indices: number[] = [];
  const pieces = template.split(/(\{\d+\})/g).map(piece => {
    const argument = piece.match(/^\{(\d+)\}$/);
    if (argument) {
      // A single rolled value may appear twice in the translated description.
      // Never merge independent rolls into a single English modifier.
      const previous = indices.indexOf(Number(argument[1]));
      if (previous >= 0) return '\\s*(?:\\' + (previous + 1) + ')\\s*';
      indices.push(Number(argument[1]));
      // Unrolled item previews can use a literal # in place of a value or range.
      return '\\s*([+-]?(?:#|\\d+(?:\\.\\d+)?|\\([+-]?[\\d.]+-[+-]?[\\d.]+\\)))\\s*';
    }
    return piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*').replace(/%/g, '%\\s*');
  });
  const collapsed = pieces.join('').replace(/(?:\\s\*){2,}/g, '\\s*');
  return { pattern: new RegExp(`^${collapsed}$`, 'i'), indices };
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
    // The standalone 冰霜抗性 phrase does not cover paired resistances.
    .replace(/冰霜(?=與(?:火焰|閃電|混沌)抗性)/g, '冰冷')
    .replace(/^(.+?)(?:增加|提高|延長|加快)\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '增加 $2% $1')
    .replace(/^(.+?)(?:減少|降低|縮短)\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '減少 $2% $1')
    .replace(/^(.+?)更多\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '$2% 更多$1')
    .replace(/^(.+?)更少\s*([+-]?(?:[\d.]+|\{\d+\}))%$/, '$2% 更少$1');
}

function canonicalCraftCounts(english: string): string {
  return english
    // Chinese uses the same noun for singular and plural counts.
    .replace(/^Grenade Skills have \+(\d+) Cooldown Uses?$/i, (_, count: string) =>
      `Grenade Skills have +${count} Cooldown Use${Number(count) === 1 ? '' : 's'}`)
    .replace(/^Inherent Rage Loss starts (\d+) seconds? later$/i, (_, count: string) =>
      `Inherent Rage Loss starts ${count} second${Number(count) === 1 ? '' : 's'} later`)
    .replace(/^Has \+(\d+) Charm Slots?$/i, (_, count: string) =>
      `Has +${count} Charm Slot${Number(count) === 1 ? '' : 's'}`);
}

function canonicalClientEnglish(english: string): string {
  return canonicalCraftCounts(english)
    .replace(/^Grenade Skills Fire 1 additional Projectiles?$/i, 'Grenade Skills fire an additional Projectile')
    .replace(/^([+-]?[\d.]+) Maximum Life per Level$/i, '$1 to maximum Life per Level')
    .replace(/^Break ([\d.]+)% increased Armour$/i, '$1% increased Armour Break')
    .replace(/for each type of Elemental Ailment on Enemy$/i, 'for each type of Elemental Ailment on the Enemy')
    .replace(/^Gain ([\d.]+)% of maximum Life as Extra maximum Runic Ward$/i, 'Gain $1% of Maximum Life as Extra Maximum Ward')
    .replace(/^([\d.]+)% increased Area of Effect for Attacks$/i, '$1% increased Area of Effect of Attack Skills')
    .replace(/^Skills have ([\d.]+)% chance to not remove Charges but still count as consuming them$/i, 'Skills have a $1% chance to not remove Charges when consuming them')
    .replace(/^Spells which cost Life Gain /i, 'Spells that Cost Life Gain ')
    .replace(/^\+([\d.]+)% of Armour also applies to /i, '$1% of Armour also applies to ')
    .replace(/^([\d.]+)% of Damage taken during effect Recouped as (Life|Mana|Energy Shield)$/i, '$1% of Damage Taken Recouped as $2 during Effect')
    .replace(/^Your hits can't be Evaded$/i, "Your Hits can't be Evaded")
    .replace(/\bSpell Critical (?:Hit|Strike) Chance\b/gi, match => /^Base | per Raised Spectre$/i.test(english) ? match : 'Critical Strike Chance for Spells')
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

type CompiledClientTemplate = { pattern: RegExp; indices: number[] };

interface OfficialItemRule {
  en: string;
  cn: string;
  tw?: string;
  english?: CompiledClientTemplate;
  chinese?: CompiledClientTemplate;
  traditional?: CompiledClientTemplate;
}

function getRuleEnglish(rule: OfficialItemRule): CompiledClientTemplate {
  return (rule.english ??= compileClientTemplate(rule.en));
}

function getRuleChinese(rule: OfficialItemRule): CompiledClientTemplate {
  return (rule.chinese ??= compileClientTemplate(toSimplifiedZh(rule.cn)));
}

function getRuleTraditional(rule: OfficialItemRule): CompiledClientTemplate {
  return (rule.traditional ??= compileClientTemplate(
    toSimplifiedZh(rule.tw ?? formatTraditionalStat(rule.cn)),
  ));
}

function clientTemplateKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[+-]?\([+-]?[\d.]+-[+-]?[\d.]+\)/g, '#')
    .replace(/[+-]?\{\d+\}|[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, '');
}

const CONQUERED_GRANT_ZH = /^被(?:抑制|征服)的(属性|能力值|小型?|核心|显赫)?天赋(?:技能)?\s*(?:还会|同时|也会)(?:提供|赋予|使)[:：\s]*(.+)$/;

function conqueredGrantStat(scope: string, stat: string): string {
  return scope === 'attribute' ? stat.replace(/\s*点\s*(?=贡[品礼]|力量|敏捷|智慧|全属性|全部能力值)/g, '') : stat;
}

const poe2TimelessGrantChinese = new Map(
  POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.flatMap(({ scope, en, zhCn, zhTw }) =>
    [zhCn, zhTw].map(template => {
      const inner = CONQUERED_GRANT_ZH.exec(toSimplifiedZh(template))![2]!;
      const stat = conqueredGrantStat(scope, inner);
      return [`${scope}:${clientTemplateKey(stat)}`, { en, compiled: compileClientTemplate(stat) }] as const;
    }),
  ),
);

// PoE 1 masteries, cluster passives and equipment used before catalog registration.
const poe1Resistances = [
  ['Fire', '火焰', '火焰'], ['Cold', '冰霜', '冰冷'],
  ['Lightning', '闪电', '閃電'], ['Chaos', '混沌', '混沌'],
] as const;
const poe1DamageTypes = [...poe1Resistances, ['Physical', '物理', '物理'], ['Elemental', '元素', '元素']] as const;
const poe1GemColours = [
  ['Red', '红色', '紅色'], ['Green', '绿色', '綠色'], ['Blue', '蓝色', '藍色'], ['White', '白色', '白色'],
] as const;

const POE1_STAT_TEMPLATES: ReadonlyArray<readonly [en: string, cn: string, tw: string, ...importAliases: string[]]> = [
  ...([
    ['Power', '暴击', '暴擊'], ['Frenzy', '狂怒', '狂怒'], ['Endurance', '耐力', '耐力'],
  ] as const).map(([en, cn, tw]) => [
    `You can apply an additional Curse while at maximum ${en} Charges`,
    `满${cn}球时，你能施加一个额外诅咒`, `滿${tw}球時，你可以套用一個額外詛咒`,
    `满${cn}球时，你可以施加一个额外诅咒`,
  ] as const),
  ...([
    ['Word', '语', '語'], ['Edict', '令', '令'], ['Decree', '敕', '敕'], ['Commandment', '诫', '誡'],
  ] as const).map(([en, cn, tw]) => [
    `Trigger ${en} of Inferno on Kill`, `击败敌人时触发炼狱之${cn}`, `擊殺時觸發煉獄之${tw}`,
    `击杀时触发炼狱之${cn}`, `擊敗敵人時觸發煉獄之${tw}`,
  ] as const),
  ['{0}% increased Damage Over Time with Bow Skills', '弓类技能的持续伤害效果提高 {0}%', '增加 {0}% 弓技能持續傷害'],
  ['Retaliation Skills deal {0}% increased Damage', '反击技能造成的伤害提高 {0}%', '復仇技能增加 {0}% 傷害'],
  ['{0}% increased Critical Strike Chance while wielding a Staff', '持握长杖时，暴击几率提高 {0}%', '持長杖時增加 {0}% 暴擊率'],
  ['+{0}% to Critical Strike Multiplier while wielding a Staff', '持握长杖时，暴击伤害加成 +{0}%', '持長杖時 +{0}% 暴擊加成'],
  ['Projectile Attack Skills have {0}% increased Critical Strike Chance', '投射物攻击技能的暴击率提高 {0}%', '投射物攻擊技能增加 {0}% 暴擊率'],
  ['{0}% increased Critical Strike Chance with Mines', '地雷暴击率提高 {0}%', '增加 {0}% 地雷暴擊率'],
  ['{0}% increased Critical Strike Chance with Totem Skills', '图腾施放的技能暴击率提高 {0}%', '圖騰技能增加 {0}% 暴擊率'],
  ['+{0}% to Critical Strike Multiplier with Mines', '+{0}% 地雷暴击伤害加成', '+{0}% 地雷暴擊加成'],
  ['+{0}% to Critical Strike Multiplier with Totem Skills', '+{0}% 图腾技能暴击伤害加成', '+{0}% 圖騰技能暴擊加成'],
  ['+{0}% Elemental Resistances while holding a Shield', '持盾牌时 +{0}% 元素抗性', '持盾時 +{0}% 元素抗性'],
  ['+{0}% Chance to Block Attack Damage while Dual Wielding or holding a Shield', '双持或持盾牌时攻击伤害格挡几率 +{0}%', '雙持或持盾時 +{0}% 攻擊傷害格擋率'],
  ['+{0}% chance to Block Spell Damage while holding a Staff or Shield', '法术伤害格挡率在持握长杖或盾牌时 +{0}%', '持長杖或盾牌時 +{0}% 法術傷害格擋率'],
  ['{0}% increased Physical Attack Damage while holding a Shield', '持盾牌时攻击造成的物理伤害提高 {0}%', '持盾時增加 {0}% 攻擊物理傷害'],
  ['Attack Skills deal {0}% increased Damage with Ailments while holding a Shield', '持盾牌时，攻击技能造成的异常状态伤害提高 {0}%', '持盾時攻擊技能增加 {0}% 異常狀態傷害'],
  ['Link Skills have {0}% increased Cast Speed', '羁绊技能的施法速度加快 {0}%', '連結技能增加 {0}% 施放速度'],
  ['{0}% increased Mana Cost Efficiency', '魔力消耗效率提高 {0}%', '增加 {0}% 魔力消耗效率'],
  ['{0}% increased Warcry Cooldown Recovery Rate', '战吼冷却回复速度加快 {0}%', '增加 {0}% 戰吼冷卻時間恢復率'],
  ['Attacks with Two Handed Melee Weapons deal {0}% increased Damage with Ailments', '双手近战武器攻击造成的异常状态伤害提高 {0}%', '雙手近戰武器攻擊增加 {0}% 異常狀態傷害'],
  ['Attacks with One Handed Melee Weapons deal {0}% increased Damage with Ailments', '单手近战武器攻击造成的异常状态伤害提高 {0}%', '單手近戰武器攻擊增加 {0}% 異常狀態傷害'],
  ...([
    ['Axe', 'Axes', '斧类', '斧', '持斧時'], ['Sword', 'Swords', '剑类', '劍', '持劍時'],
    ['Dagger', 'Daggers', '匕首', '匕首', '使用匕首類武器時'], ['Claw', 'Claws', '爪类', '爪', '使用爪類武器時'],
    ['Staff', 'Staves', '长杖', '長杖', '長杖'], ['Wand', 'Wands', '法杖', '法杖', '法杖'],
    ['Mace or Sceptre', 'Maces or Sceptres', '锤类或短杖', '錘或權杖', '錘和權杖'],
  ] as const).flatMap(([weapon, plural, cn, tw, critTw]) => [
    [`${weapon} Attacks deal {0}% increased Damage with Ailments`, `${cn}攻击造成的异常状态伤害提高 {0}%`, `${tw}攻擊增加 {0}% 異常狀態傷害`],
    [`${weapon} Attacks deal {0}% increased Damage with Hits and Ailments`, `${cn}攻击造成的击中和异常状态伤害提高 {0}%`, `${tw}攻擊增加 {0}% 擊中和異常狀態傷害`],
    [`{0}% increased Critical Strike Chance with ${plural}`, `${cn}攻击的暴击率提高 {0}%`, `${critTw}增加 {0}% 暴擊率`, `${cn}的暴击率提高 {0}%`],
    [`+{0}% to Critical Strike Multiplier with ${plural}`, `+{0}% ${cn}暴击伤害加成`, `+{0}% ${tw}暴擊加成`],
  ] as const),
  ['{0}% increased effect of Non-Curse Auras from your Skills',
    '你技能的非诅咒类光环效果提高 {0}%', '增加 {0}% 你技能的非詛咒光環效果',
    '光环效果提高 {0}%', '非诅咒光环效果提高 {0}%', '非诅咒类光环效果提高 {0}%',
    '非诅咒类光环技能效果提高 {0}%', '非詛咒類光環技能效果增加 {0}%'],
  ['{0}% increased Action Speed', '行动速度提高 {0}%', '增加 {0}% 行動速度', '行动速度加快 {0}%'],
  ['{0}% increased Mana Reservation Efficiency of Skills',
    '技能的魔力保留效能提高 {0}%', '增加 {0}% 技能的魔力保留效用',
    '魔力保留效能提高 {0}%', '增加 {0}% 魔力保留效用'],
  ['+{0}% chance to Suppress Spell Damage', '法术伤害压制率 +{0}%', '+{0}% 壓抑法術傷害率',
    '法术伤害压制几率 +{0}%', '压制法术伤害几率 +{0}%', '法術傷害壓抑機率 +{0}%',
    '+{0}% 機率壓抑法術傷害', '+{0}% 法術傷害壓抑率'],
  ...poe1Resistances.map(([en, cn, tw]) => [
    `{0}% reduced ${en} Resistance`, `${cn}抗性降低 {0}%`, `${tw}抗性減少 {0}%`,
  ] as const),
  ...poe1Resistances.slice(0, 3).flatMap(([en, cn, tw]) => [
    [`Inflict ${en} Exposure on Hit, applying {0}% to ${en} Resistance`,
      `击中时施加${cn}曝露，适配 {0}% 的${cn}抗性`, `擊中時施加${tw}曝曬，使${tw}抗性 {0}%`],
    [`Inflict ${en} Exposure on Hit, applying -{0}% to ${en} Resistance`,
      `击中时施加${cn}曝露，使${cn}抗性降低 {0}%`, `擊中時造成${tw}曝曬，減少 {0}% ${tw}抗性`],
    [`Inflict ${en} Exposure on Hit`, `击中时施加${cn}曝露`, `擊中時造成${tw}曝曬`, `擊中時施加${tw}曝曬`],
    [`{0}% chance to inflict ${en} Exposure on Hit`,
      `击中时有 {0}% 的几率施加${cn}曝露`, `擊中時有 {0}% 的機率造成${tw}曝曬`,
      `有 {0}% 几率在击中时施加${cn}曝露`],
  ] as const),
  ...poe1Resistances.flatMap(([en, cn, tw]) => poe1GemColours.map(([colour, colourCn, colourTw]) => [
    `+{0}% to ${en} Resistance when Socketed with a ${colour} Gem`,
    `镶嵌${colourCn}宝石时${cn}抗性 +{0}%`,
    `插入${colourTw}寶石時${tw}抗性 +{0}%`,
  ] as const)),
  ...poe1DamageTypes.flatMap(([en, cn, tw]) => poe1DamageTypes
    .filter(([target]) => target !== en)
    .map(([target, targetCn, targetTw]) => [
      `{0}% of ${en} Damage from Hits taken as ${target} Damage`,
      `受到击中的${cn}伤害的 {0}% 视为${targetCn}伤害`,
      `承受擊中的 {0}% ${tw}傷害視為${targetTw}傷害`,
      `受到击中${cn}伤害的 {0}% 视作${targetCn}伤害`,
      ...(en === 'Physical' ? [
        `受到的${cn}伤害有 {0}% 转化为${targetCn}伤害`,
        `受到的${tw}傷害有 {0}% 轉化為${targetTw}傷害`,
      ] : []),
    ] as const)),
  ["{0}% chance to Trigger Level {1} Animate Weapon on Kill", "击败敌人时有 {0}% 的几率触发 {1} 级幻化武器", "擊殺敵人時有 {0}% 的機率觸發等級 {1} 的幻化武器"],
  // Gem summaries and conditional modifiers from unique equipment.
  ["Cursed enemies take {0}% increased Physical Damage", "被诅咒的敌人受到的物理伤害提高 {0}%", "被詛咒的敵人受到的物理傷害增加 {0}%"],
  ["Chains +{0} times", "连锁 +{0} 次", "連鎖 +{0} 次"],
  ["{0}% more Maximum Damage", "最大伤害总增 {0}%", "{0}% 更多最大傷害"],
  ["{0}% less Minimum Damage", "最小伤害总降 {0}%", "{0}% 更少最小傷害"],
  ["Grants Level {0} Shaper's Devastation, which will be used by Shaper Memory", "获得 {0} 级塑界者的毁灭，由塑界者的记忆使用", "獲得等級 {0} 的塑界者的毀滅，由塑界者的記憶使用"],
  ["You have Phasing while on Low Life", "低血时获得迷踪", "貧血時獲得迷蹤"],
  ["Cannot Leech Life", "无法偷取生命", "無法偷取生命"],
  ["Cannot Leech or Regenerate Mana", "无法偷取或再生魔力", "無法偷取或再生魔力"],
  ["Cannot inflict Ignite", "无法造成点燃", "無法造成點燃"],
  ["Cannot inflict Shock", "无法造成感电", "無法造成感電"],
  ["Cannot inflict Freeze or Chill", "无法造成冰冻或冰缓", "無法造成冰凍或冰緩"],
  ["Arrows Pierce all Targets", "箭矢穿透所有目标", "箭矢穿透所有目標"],
  ["Lose {0} Rage per second", "每秒失去 {0} 点怒火", "每秒失去 {0} 點盛怒"],
  ["+{0} to Maximum Rage while wielding a Sword", "持剑时怒火上限 +{0}", "持劍時盛怒上限 +{0}"],
  ["+{0}% to Critical Strike Multiplier if you've gained a Power Charge Recently", "若近期获得过暴击球，暴击伤害加成 +{0}%", "若近期獲得過暴擊球，暴擊加成 +{0}%"],
  ["{0}% increased Attack and Cast Speed if you've summoned a Totem Recently", "若近期召唤过图腾，攻击和施法速度提高 {0}%", "若近期召喚過圖騰，攻擊和施放速度增加 {0}%"],
  ["Totems' Action Speed cannot be modified to below Base Value", "图腾的行动速度无法被降至基础值以下", "圖騰的行動速度無法被降至基礎值以下"],
  ["Gain Arcane Surge after Channelling for {0} seconds", "持续吟唱 {0} 秒后获得秘术增强", "持續引導 {0} 秒後獲得秘能波動"],
  ["+{0}% to Cold Resistance while affected by Herald of Ice", "受寒冰之捷影响时冰霜抗性 +{0}%", "受冰霜之捷影響時冰冷抗性 +{0}%"],
  ["+{0}% to Lightning Resistance while affected by Herald of Thunder", "受闪电之捷影响时闪电抗性 +{0}%", "受閃電之捷影響時閃電抗性 +{0}%"],
  ["+{0}% to Fire Resistance while affected by Herald of Ash", "受灰烬之捷影响时火焰抗性 +{0}%", "受灰燼之捷影響時火焰抗性 +{0}%"],
  ["{0}% chance to gain Adrenaline for {1} Seconds when Leech is", "有 {0}% 的几率获得持续 {1} 秒的肾上腺素，条件是偷取", "有 {0}% 的機率獲得持續 {1} 秒的腎上腺素，條件是偷取"],
  ["{0}% chance to gain Onslaught for {1} Seconds when Leech is", "有 {0}% 的几率获得持续 {1} 秒的猛攻，条件是偷取", "有 {0}% 的機率獲得持續 {1} 秒的猛攻，條件是偷取"],
  ["also grant an equal chance to gain a Frenzy Charge on Kill", "还会提供等量的击败敌人获得狂怒球的几率", "還會提供等量的擊殺敵人獲得狂怒球的機率"],
  ["also grant an equal chance to gain a Power Charge on Kill", "还会提供等量的击败敌人获得暴击球的几率", "還會提供等量的擊殺敵人獲得暴擊球的機率"],
  ["also grant an equal chance to gain an Endurance Charge on Kill", "还会提供等量的击败敌人获得耐力球的几率", "還會提供等量的擊殺敵人獲得耐力球的機率"],
  ["Accuracy Rating while wielding a Sword", "持剑时的命中值", "持劍時的命中值"],
  ["dealt by Frost Blades Penetrates {0}% Cold Resistance", "冰霜之刃造成的伤害穿透 {0}% 冰霜抗性", "冰霜之刃造成的傷害穿透 {0}% 冰冷抗性"],
  ["Zombies' Slam Attack has {0}% increased Cooldown Recovery Rate", "魔卫的猛击攻击冷却回复速度提高 {0}%", "殭屍的猛擊攻擊冷卻回復速度增加 {0}%"],
  ["Cold-only Splash Damage to surrounding targets", "只对周围目标造成冰霜溅射伤害", "只對周圍目標造成冰冷濺射傷害"],
  ["to grant an Endurance Charge when you Stun an Enemy", "在你晕眩敌人时给予一个耐力球", "在你暈眩敵人時給予一個耐力球"],
  ["wielding a Bow, with a {0} second Cooldown", "持弓，冷却时间为 {0} 秒", "持弓，冷卻時間為 {0} 秒"],
  ["Curses for remaining Hex Duration", "在魔咒剩余持续时间内免疫诅咒", "在魔咒剩餘持續時間內免疫詛咒"],
  ["Ghastly Eye Jewel affecting you, up to a maximum of +{0}%", "影响你的极惧之眼珠宝，最多 +{0}%", "影響你的極懼之眼珠寶，最多 +{0}%"],
  ["Hypnotic Eye Jewel affecting you, up to a maximum of {0}%", "影响你的催眠之眼珠宝，最多 {0}%", "影響你的催眠之眼珠寶，最多 {0}%"],
  ["Murderous Eye Jewel affecting you, up to a maximum of {0}%", "影响你的凶残之眼珠宝，最多 {0}%", "影響你的殺戮之眼珠寶，最多 {0}%"],
  ["Searching Eye Jewel affecting you, up to a maximum of {0}%", "影响你的勘查之眼珠宝，最多 {0}%", "影響你的勘查之眼珠寶，最多 {0}%"],
  // Item-only skills include trigger conditions and occasionally reorder the rolls.
  ["Grants Summon Greater Harbinger of Brutality", "获得召唤高等残暴先驱者", "獲得召喚高等殘暴先驅者"],
  ["Grants Summon Greater Harbinger of Directions", "获得召唤高等射术先驱者", "獲得召喚高等射術先驅者"],
  ["Grants Summon Greater Harbinger of Focus", "获得召唤高等不屈先驱者", "獲得召喚高等不屈先驅者"],
  ["Grants Summon Greater Harbinger of Storms", "获得召唤高等冰雷先驱者", "獲得召喚高等冰雷先驅者"],
  ["Grants Summon Greater Harbinger of the Arcane", "获得召唤高等秘法先驱者", "獲得召喚高等秘法先驅者"],
  ["Grants Summon Greater Harbinger of Time", "获得召唤高等时空先驱者", "獲得召喚高等時空先驅者"],
  ["Grants Summon Harbinger of Brutality", "获得召唤残暴先驱者", "獲得召喚殘暴先驅者"],
  ["Grants Summon Harbinger of Directions", "获得召唤射术先驱者", "獲得召喚射術先驅者"],
  ["Grants Summon Harbinger of Focus", "获得召唤不屈先驱者", "獲得召喚不屈先驅者"],
  ["Grants Summon Harbinger of Storms", "获得召唤冰雷先驱者", "獲得召喚冰雷先驅者"],
  ["Grants Summon Harbinger of the Arcane", "获得召唤秘法先驱者", "獲得召喚秘法先驅者"],
  ["Grants Summon Harbinger of Time", "获得召唤时空先驱者", "獲得召喚時空先驅者"],
  ["Trigger Level {0} Gore Shockwave on Melee Hit if you have at least {1} Strength", "力量至少为 {1} 时，近战击中触发 {0} 级涂炭震波", "力量至少為 {1} 時，近戰擊中觸發等級 {0} 的塗炭震波"],
  ["Trigger Level {0} Storm Cascade when you Attack", "攻击时触发 {0} 级风暴突袭", "攻擊時觸發等級 {0} 的風暴突襲"],
  ["Triggers Level {0} Manifest Dancing Dervishes on Rampage", "暴走时触发 {0} 级召唤幻化之刃德尔维希", "暴走時觸發等級 {0} 的召喚幻化之刃德爾維希"],
  ["Trigger Level {0} Arcane Wake after Spending a total of {1} Mana", "累计消耗 {1} 点魔力后触发 {0} 级秘法余波", "累計消耗 {1} 點魔力後觸發等級 {0} 的秘法餘波"],
  ["Trigger Level {0} Assassin's Mark when you Hit a Rare or Unique Enemy and have no Mark", "没有印记时，击中稀有或传奇敌人触发 {0} 级刺客印记", "沒有印記時，擊中稀有或傳奇敵人觸發等級 {0} 的刺客印記"],
  ["Trigger Level {0} Bone Nova when you Hit a Bleeding Enemy", "击中流血的敌人时触发 {0} 级裂骨新星", "擊中流血的敵人時觸發等級 {0} 的裂骨新星"],
  ["Trigger Level {0} Cinders when Equipped", "装备时触发 {0} 级烬火", "裝備時觸發等級 {0} 的燼火"],
  ["Trigger Level {0} Contaminate when you Kill an Enemy", "击败敌人时触发 {0} 级玷污", "擊殺敵人時觸發等級 {0} 的玷污"],
  ["Trigger Level {0} Death Aura when Equipped", "装备时触发 {0} 级陨命光环", "裝備時觸發等級 {0} 的隕命光環"],
  ["Trigger Level {0} Elemental Warding on Melee Hit while Cursed", "受诅咒时，近战击中触发 {0} 级元素守卫", "受詛咒時，近戰擊中觸發等級 {0} 的元素守衛"],
  ["Trigger Level {0} Feast of Flesh every {1} seconds", "每 {1} 秒触发 {0} 级血肉盛宴", "每 {1} 秒觸發等級 {0} 的血肉盛宴"],
  ["Trigger Level {0} Fog of War when your Trap is triggered", "陷阱触发时触发 {0} 级战争迷雾", "陷阱觸發時觸發等級 {0} 的戰爭迷霧"],
  ["Trigger Level {0} Glimpse of Eternity when Hit", "被击中时触发 {0} 级永恒一瞥", "被擊中時觸發等級 {0} 的永恆一瞥"],
  ["Trigger Level {0} Goreblossom after spending {1}% of your Maximum Life on Spells", "施法消耗生命达到生命上限的 {1}% 后触发 {0} 级血腥绽放", "施法消耗生命達到生命上限的 {1}% 後觸發等級 {0} 的血腥綻放"],
  ["Trigger Level {0} Icicle Burst when you Hit a Frozen Enemy", "击中冰冻的敌人时触发 {0} 级爆环冰刺", "擊中冰凍的敵人時觸發等級 {0} 的爆環冰刺"],
  ["Trigger Level {0} Intimidating Cry when you lose Cat's Stealth", "失去猫之隐匿时触发 {0} 级威吓战吼", "失去貓之隱匿時觸發等級 {0} 的威嚇戰吼"],
  ["Trigger Level {0} Rain of Arrows when you Attack with a Bow", "用弓攻击时触发 {0} 级箭雨", "用弓攻擊時觸發等級 {0} 的箭雨"],
  ["Trigger Level {0} Raise Spiders on Kill", "击败敌人时触发 {0} 级召唤毒蛛", "擊殺敵人時觸發等級 {0} 的召喚毒蛛"],
  ["Trigger Level {0} Shade Form when Hit", "被击中时触发 {0} 级暗影姿态", "被擊中時觸發等級 {0} 的暗影姿態"],
  ["Trigger Level {0} Spirit Burst when you Use a Skill while you have a Spirit Charge", "拥有精神球时使用技能会触发 {0} 级精神冲击", "擁有精神球時使用技能會觸發等級 {0} 的精神衝擊"],
  ["Trigger Level {0} Stalking Pustule on Kill", "击败敌人时触发 {0} 级尾随之疮", "擊殺敵人時觸發等級 {0} 的尾隨之瘡"],
  ["Trigger Level {0} Starfall on Melee Critical Strike", "近战暴击时触发 {0} 级星辰坠落", "近戰暴擊時觸發等級 {0} 的星辰墜落"],
  ["Trigger Level {0} Summon Void Spawn every {1} seconds", "每 {1} 秒触发 {0} 级召唤虚空造物", "每 {1} 秒觸發等級 {0} 的召喚虛空造物"],
  ["Trigger Level {0} Tawhoa's Chosen when you Attack with", "以以下技能攻击时触发 {0} 级塔赫亚神选：", "以以下技能攻擊時觸發等級 {0} 的塔赫亞神選："],
  ["Trigger Level {0} Tears of Rot when Equipped", "装备时触发 {0} 级腐朽之泪", "裝備時觸發等級 {0} 的腐朽之淚"],
  ["Trigger Level {0} Toxic Rain when you Attack with a Bow", "用弓攻击时触发 {0} 级毒雨", "用弓攻擊時觸發等級 {0} 的腐蝕毒雨"],
  ["Trigger Level {0} Twister when you gain Avian's Might or Avian's Flight", "获得鸟之力量或鸟之飞行时触发 {0} 级混沌之风", "獲得鳥之力量或鳥之飛行時觸發等級 {0} 的混沌之風"],
  ["Trigger Level {0} Unseen Strike every {1} seconds while Phasing", "迷踪时每 {1} 秒触发 {0} 级隐形打击", "迷蹤時每 {1} 秒觸發等級 {0} 的隱形打擊"],
  ["Triggers Level {0} Abberath's Fury when Equipped", "装备时触发 {0} 级艾贝拉斯之怒", "裝備時觸發等級 {0} 的艾貝拉斯之怒"],
  ["Triggers Level {0} Blinding Aura when Equipped", "装备时触发 {0} 级致盲光环", "裝備時觸發等級 {0} 的致盲光環"],
  ["Triggers Level {0} Cold Aegis when Equipped", "装备时触发 {0} 级凝冰守护", "裝備時觸發等級 {0} 的凝冰守護"],
  ["Triggers Level {0} Elemental Aegis when Equipped", "装备时触发 {0} 级元素守护", "裝備時觸發等級 {0} 的元素守護"],
  ["Triggers Level {0} Fire Aegis when Equipped", "装备时触发 {0} 级烈焰守护", "裝備時觸發等級 {0} 的烈焰守護"],
  ["Triggers Level {0} Lightning Aegis when Equipped", "装备时触发 {0} 级闪电护盾", "裝備時觸發等級 {0} 的閃電護盾"],
  // Some catalog sentences are split across adjacent modifier rows. Keep the
  // continuations separate so copying either row restores its original wording.
  ["{0}% Chance to Cause Monster to Flee on Block", "格挡时有 {0}% 的几率使怪物逃跑", "格擋時有 {0}% 的機率使怪物逃跑"],
  ["{0}% chance to Avoid being Shocked while Chilled", "被冰缓时有 {0}% 的几率避免感电", "被冰緩時有 {0}% 的機率避免感電"],
  ["{0}% increased Attack and Cast Speed per Summoned Raging Spirit", "每个召唤的愤怒狂灵使攻击和施法速度提高 {0}%", "每個召喚的憤怒狂靈使攻擊和施法速度增加 {0}%"],
  ["{0}% increased Damage if you Summoned a Golem in the past {1} seconds", "若过去 {1} 秒内召唤过魔像，伤害提高 {0}%", "若過去 {1} 秒內召喚過魔像，傷害增加 {0}%"],
  ["{0}% increased Damage taken while on Full Energy Shield", "能量护盾全满时受到的伤害提高 {0}%", "能量護盾全滿時受到的傷害增加 {0}%"],
  ["{0}% increased Damage with Hits and Ailments against Blinded Enemies", "对致盲敌人的击中和异常状态伤害提高 {0}%", "對致盲敵人的擊中和異常狀態傷害增加 {0}%"],
  ["{0}% increased Mana Recovery Rate per {1} Intelligence on Allocated Passives in Radius", "范围内已配置的天赋每提供 {1} 点智慧，魔力恢复率提高 {0}%", "範圍內已配置的天賦每提供 {1} 點智慧，魔力回復率增加 {0}%"],
  ["{0}% increased Movement Speed while Phasing", "迷踪时移动速度提高 {0}%", "迷蹤時移動速度增加 {0}%"],
  ["{0}% increased Skeleton Duration", "骷髅持续时间延长 {0}%", "骷髏持續時間延長 {0}%"],
  ["{0}% less Flask Charges gained from Kills", "击败敌人获得的药剂充能总降 {0}%", "擊殺敵人獲得的藥劑充能更少 {0}%"],
  ["{0}% of Life Regenerated per second per Fragile Regrowth", "每层脆弱重生每秒再生 {0}% 生命", "每層脆弱重生每秒再生 {0}% 生命"],
  ["{0}% reduced Maximum Recovery per Life Leech", "每次生命偷取的最大恢复量降低 {0}%", "每次生命偷取的最大回復量減少 {0}%"],
  ["{0}% reduced Trap Duration", "陷阱持续时间缩短 {0}%", "陷阱持續時間縮短 {0}%"],
  ["{0}% reduced Trap Throwing Speed", "陷阱投掷速度降低 {0}%", "陷阱投擲速度減少 {0}%"],
  ["+{0} to Evasion Rating while on Low Life", "低血时闪避值 +{0}", "貧血時閃避值 +{0}"],
  ["+{0} to Maximum Spirit Charges per Abyss Jewel affecting you", "每颗影响你的深渊珠宝使精神球上限 +{0}", "每顆影響你的深淵珠寶使精神球上限 +{0}"],
  ["+{0}% Chance to Block Attack Damage while you have at least {1} Crab Barriers", "拥有至少 {1} 层蟹之屏障时，攻击伤害格挡几率 +{0}%", "擁有至少 {1} 層蟹之屏障時，攻擊傷害格擋機率 +{0}%"],
  ["+{0}% to Rarity of Items Dropped by Enemies killed with a Critical Strike", "暴击击败的敌人掉落物品的稀有度 +{0}%", "暴擊擊殺的敵人掉落物品的稀有度 +{0}%"],
  ["-{0} Intelligence per {1} Intelligence on Allocated Passives in Radius", "范围内已配置的天赋每提供 {1} 点智慧，智慧 -{0}", "範圍內已配置的天賦每提供 {1} 點智慧，智慧 -{0}"],
  ["-{0} Physical Damage taken from Projectile Attacks", "受到的投射物攻击物理伤害 -{0}", "受到的投射物攻擊物理傷害 -{0}"],
  ["Adds {0} to {1} Cold Damage to Attacks per {2} Dexterity", "每 {2} 点敏捷使攻击附加 {0} 到 {1} 点冰霜伤害", "每 {2} 點敏捷使攻擊附加 {0} 到 {1} 點冰冷傷害"],
  ["Adds {0} to {1} Fire Damage in Main Hand", "主手附加 {0} 到 {1} 点火焰伤害", "主手附加 {0} 到 {1} 點火焰傷害"],
  ["Adds {0} to {1} Fire Damage to Attacks per {2} Strength", "每 {2} 点力量使攻击附加 {0} 到 {1} 点火焰伤害", "每 {2} 點力量使攻擊附加 {0} 到 {1} 點火焰傷害"],
  ["Adds {0} to {1} Physical Damage to Attacks per Level", "每级使攻击附加 {0} 到 {1} 点物理伤害", "每級使攻擊附加 {0} 到 {1} 點物理傷害"],
  ["Cannot Leech when on Low Life", "低血时无法偷取", "貧血時無法偷取"],
  ["Cannot be used with Chaos Inoculation", "无法与异灵之体一同使用", "無法與異靈之體一同使用"],
  ["Curse Enemies with Vulnerability on Block", "格挡时对敌人施加脆弱诅咒", "格擋時對敵人施加脆弱詛咒"],
  ["Enemies killed explode dealing {0}% of their Life as Fire Damage", "被击败的敌人爆炸，造成等同于其生命 {0}% 的火焰伤害", "被擊殺的敵人爆炸，造成等同於其生命 {0}% 的火焰傷害"],
  ["Flasks applied to you have {0}% reduced Effect", "作用于你的药剂效果降低 {0}%", "作用於你的藥劑效果減少 {0}%"],
  ["Gain {0} Life per Ignited Enemy Killed", "每击败一个被点燃的敌人获得 {0} 点生命", "每擊殺一個被點燃的敵人獲得 {0} 點生命"],
  ["Gain {0}% of Physical Attack Damage as Extra Lightning Damage", "获得等同于物理攻击伤害 {0}% 的额外闪电伤害", "獲得等同於物理攻擊傷害 {0}% 的額外閃電傷害"],
  ["Gain {0}% of Weapon Physical Damage as Extra Damage of a random Element", "获得等同于武器物理伤害 {0}% 的随机元素额外伤害", "獲得等同於武器物理傷害 {0}% 的隨機元素額外傷害"],
  ["Golems Summoned in the past {0} seconds deal {1}% increased Damage", "过去 {0} 秒内召唤的魔像造成的伤害提高 {1}%", "過去 {0} 秒內召喚的魔像造成的傷害增加 {1}%"],
  ["Hex Reflection", "魔咒反射", "魔咒反射"],
  ["Ignited Enemies Killed by your Hits are destroyed", "被你击中击败的点燃敌人会被摧毁", "被你擊中擊殺的點燃敵人會被摧毀"],
  ["Increases and Reductions to Cast Speed also Apply to Trap Throwing Speed", "施法速度的增减也作用于陷阱投掷速度", "施法速度的增減也作用於陷阱投擲速度"],
  ["Items and Gems have {0}% increased Attribute Requirements", "物品和宝石的属性需求提高 {0}%", "物品和寶石的屬性需求增加 {0}%"],
  ["Lose {0} Mana when you use a Skill", "使用技能时失去 {0} 点魔力", "使用技能時失去 {0} 點魔力"],
  ["Manifested Dancing Dervishes die when Rampage ends", "暴走结束时幻化之刃德尔维希死亡", "暴走結束時幻化之刃德爾維希死亡"],
  ["Manifested Dancing Dervishes disables both weapon slots", "幻化之刃德尔维希使两个武器栏位失效", "幻化之刃德爾維希使兩個武器欄位失效"],
  ["Maximum {0} Fragile Regrowth", "最多拥有 {0} 层脆弱重生", "最多擁有 {0} 層脆弱重生"],
  ["Melee Hits count as Rampage Kills", "近战击中视为暴走击败", "近戰擊中視為暴走擊殺"],
  ["Minions Recover {0}% of their Life when they Block", "召唤生物格挡时恢复其 {0}% 生命", "召喚生物格擋時回復其 {0}% 生命"],
  ["Passives granting Cold Resistance or all Elemental Resistances in Radius", "范围内提供冰霜抗性或所有元素抗性的天赋", "範圍內提供冰冷抗性或所有元素抗性的天賦"],
  ["Passives granting Lightning Resistance or all Elemental Resistances in Radius", "范围内提供闪电抗性或所有元素抗性的天赋", "範圍內提供閃電抗性或所有元素抗性的天賦"],
  ["Physical Damage per {0} Strength", "物理伤害（每 {0} 点力量）", "物理傷害（每 {0} 點力量）"],
  ["Recover {0} Life when you Ignite an Enemy", "点燃敌人时恢复 {0} 点生命", "點燃敵人時回復 {0} 點生命"],
  ["Recover {0} Life when your Trap is triggered by an Enemy", "敌人触发你的陷阱时恢复 {0} 点生命", "敵人觸發你的陷阱時回復 {0} 點生命"],
  ["Reflects {0} to {1} Lightning Damage to Attackers on Block", "格挡时对攻击者反射 {0} 到 {1} 点闪电伤害", "格擋時對攻擊者反射 {0} 到 {1} 點閃電傷害"],
  ["Regenerate {0}% of Life per second while on Low Life", "低血时每秒再生 {0}% 生命", "貧血時每秒再生 {0}% 生命"],
  ["Removes {0}% of Life when Used", "使用时移除 {0}% 生命", "使用時移除 {0}% 生命"],
  ["Reserves {0}% of Life", "保留 {0}% 生命", "保留 {0}% 生命"],
  ["Strength's Damage Bonus instead grants {0}% increased Melee", "力量的伤害加成改为提高 {0}% 近战", "力量的傷害加成改為增加 {0}% 近戰"],
  ["Summoned Golems are Aggressive", "召唤的魔像具有侵略性", "召喚的魔像具有侵略性"],
  ["Summoned Raging Spirits deal {0}% increased Damage", "召唤的愤怒狂灵造成的伤害提高 {0}%", "召喚的憤怒狂靈造成的傷害增加 {0}%"],
  ["This Weapon's Critical Strike Chance is {0}%", "此武器的暴击几率为 {0}%", "此武器的暴擊機率為 {0}%"],
  ["Trigger a Socketed Spell when you Attack with a Bow, with a {0} second Cooldown", "用弓攻击时触发一个插槽内的法术，冷却时间为 {0} 秒", "用弓攻擊時觸發一個插槽中的法術，冷卻時間為 {0} 秒"],
  ["While your Passive Skill Tree connects to a class' starting location, you gain:", "当天赋树连接到某个职业的起点时，你获得：", "當天賦樹連接到某個職業的起點時，你獲得："],
  ["You have Phasing if you have Blocked Recently", "若近期格挡过，则获得迷踪", "若近期格擋過，則獲得迷蹤"],
  ["removed by Filling Unreserved Life", "因未保留的生命回满而移除时", "因未保留的生命回滿而移除時"],
  ["{0}% Chance for Traps to Trigger an additional time", "陷阱有 {0}% 的几率额外触发一次", "陷阱有 {0}% 的機率額外觸發一次"],
  ["{0}% chance to Gain Unholy Might for {1} seconds on Melee Kill", "近战击败敌人时有 {0}% 的几率获得持续 {1} 秒的不洁之力", "近戰擊殺敵人時有 {0}% 的機率獲得持續 {1} 秒的不潔之力"],
  ["{0}% chance to Trigger Level {1} Molten Burst on Melee Hit", "近战击中时有 {0}% 的几率触发 {1} 级熔岩爆破", "近戰擊中時有 {0}% 的機率觸發 {1} 級熔岩爆破"],
  ["{0}% chance to Trigger Level {1} Summon Spectral Wolf on Critical Strike with this Weapon", "此武器暴击时有 {0}% 的几率触发 {1} 级召唤幽狼", "此武器暴擊時有 {0}% 的機率觸發 {1} 級召喚幽狼"],
  ["{0}% chance to Trigger Level {1} Tentacle Whip on Kill", "击败敌人时有 {0}% 的几率触发 {1} 级藤蔓抽击", "擊殺敵人時有 {0}% 的機率觸發 {1} 級藤蔓抽擊"],
  ["{0}% chance to Trigger Socketed Spell on Kill, with a {1} second Cooldown", "击败敌人时有 {0}% 的几率触发插槽内的法术，冷却时间为 {1} 秒", "擊殺敵人時有 {0}% 的機率觸發插槽中的法術，冷卻時間為 {1} 秒"],
  ["{0}% chance to Trigger Socketed Spells when you Spend at least {1} Mana on an", "有 {0}% 的几率触发插槽内的法术，条件是至少消耗 {1} 点魔力来支付", "有 {0}% 的機率觸發插槽中的法術，條件是至少消耗 {1} 點魔力來支付"],
  ["{0}% chance to Trigger Summon Spirit of Akoya on Kill", "击败敌人时有 {0}% 的几率触发召唤阿扣亚之灵", "擊殺敵人時有 {0}% 的機率觸發召喚阿扣亞之靈"],
  ["{0}% chance to gain a Frenzy Charge on Killing an Enemy affected by at least {1} Poisons", "击败身上有至少 {1} 层中毒的敌人时，有 {0}% 的几率获得狂怒球", "擊殺身上有至少 {1} 層中毒的敵人時，有 {0}% 的機率獲得狂怒球"],
  ["{0}% chance to gain a Siphoning Charge when you use a Skill", "使用技能时有 {0}% 的几率获得虹吸球", "使用技能時有 {0}% 的機率獲得虹吸球"],
  ["{0}% chance to gain an additional Vaal Soul on Kill", "击败敌人时有 {0}% 的几率额外获得一个瓦尔灵魂", "擊殺敵人時有 {0}% 的機率額外獲得一個瓦爾靈魂"],
  ["{0}% chance to gain an additional Vaal Soul per Enemy Shattered", "每粉碎一个敌人有 {0}% 的几率额外获得一个瓦尔灵魂", "每粉碎一個敵人有 {0}% 的機率額外獲得一個瓦爾靈魂"],
  ["{0}% increased Area of Effect per Red Socket", "每个红色插槽使效果区域提高 {0}%", "每個紅色插槽使效果區域增加 {0}%"],
  ["{0}% increased Attack Speed if you haven't gained a Frenzy Charge Recently", "若近期未获得狂怒球，攻击速度提高 {0}%", "若近期未獲得狂怒球，攻擊速度增加 {0}%"],
  ["{0}% increased Attack Speed while Chilled", "被冰缓时攻击速度提高 {0}%", "被冰緩時攻擊速度增加 {0}%"],
  ["{0}% increased Cast Speed while Chilled", "被冰缓时施法速度提高 {0}%", "被冰緩時施法速度增加 {0}%"],
  ["{0}% increased Chaos Damage per {1} Intelligence from Allocated Passives in Radius", "范围内已配置的天赋每提供 {1} 点智慧，混沌伤害提高 {0}%", "範圍內已配置的天賦每提供 {1} 點智慧，混沌傷害增加 {0}%"],
  ["{0}% increased Chaos Damage per Level", "每级使混沌伤害提高 {0}%", "每級使混沌傷害增加 {0}%"],
  ["{0}% increased Claw Physical Damage per {1} Dexterity Allocated in Radius", "范围内每配置 {1} 点敏捷，爪类物理伤害提高 {0}%", "範圍內每配置 {1} 點敏捷，爪類物理傷害增加 {0}%"],
  ["{0}% increased Critical Strike Chance if you haven't gained a Power Charge Recently", "若近期未获得暴击球，暴击几率提高 {0}%", "若近期未獲得暴擊球，暴擊機率增加 {0}%"],
  ["{0}% increased Critical Strike Chance with Traps", "陷阱暴击几率提高 {0}%", "陷阱暴擊機率增加 {0}%"],
  ["{0}% increased Critical Strike Chance with arrows that Fork", "分裂的箭矢暴击几率提高 {0}%", "分裂的箭矢暴擊機率增加 {0}%"],
  ["{0}% increased Damage for each Magic Item Equipped", "每装备一件魔法物品，伤害提高 {0}%", "每裝備一件魔法物品，傷害增加 {0}%"],
  ["{0}% increased Damage with Hits against Frozen Enemies", "击中冰冻敌人的伤害提高 {0}%", "擊中冰凍敵人的傷害增加 {0}%"],
  ["{0}% increased Effect of Arcane Surge on you per", "你身上的秘术增强效果提高 {0}%，每有一颗", "你身上的秘能波動效果增加 {0}%，每有一顆"],
  ["{0}% increased Effect of Buffs granted by Socketed Golem Skills", "插槽内魔像技能提供的增益效果提高 {0}%", "插槽中魔像技能提供的增益效果增加 {0}%"],
  ["{0}% increased Evasion Rating per {1} Dexterity Allocated in Radius", "范围内每配置 {1} 点敏捷，闪避值提高 {0}%", "範圍內每配置 {1} 點敏捷，閃避值增加 {0}%"],
  ["{0}% increased Experience Gain for Corrupted Gems", "腐化宝石获得的经验提高 {0}%", "腐化寶石獲得的經驗增加 {0}%"],
  ["{0}% increased Fire Damage with Hits and Ailments against Blinded Enemies", "对致盲敌人的击中和异常状态火焰伤害提高 {0}%", "對致盲敵人的擊中和異常狀態火焰傷害增加 {0}%"],
  ["{0}% increased Global Physical Damage per Red Socket", "每个红色插槽使全局物理伤害提高 {0}%", "每個紅色插槽使全局物理傷害增加 {0}%"],
  ["{0}% increased Intelligence Requirement", "智慧需求提高 {0}%", "智慧需求增加 {0}%"],
  ["{0}% increased Main Hand Critical Strike Chance per", "主手暴击几率提高 {0}%，每有一颗", "主手暴擊機率增加 {0}%，每有一顆"],
  ["{0}% increased Melee Damage against Bleeding Enemies", "对流血敌人的近战伤害提高 {0}%", "對流血敵人的近戰傷害增加 {0}%"],
  ["{0}% increased Movement Speed if you've Warcried Recently", "若近期使用过战吼，移动速度提高 {0}%", "若近期使用過戰吼，移動速度增加 {0}%"],
  ["{0}% increased Physical Damage per socketed Murderous Eye Jewel", "每镶嵌一颗凶残之眼珠宝，物理伤害提高 {0}%", "每鑲嵌一顆殺戮之眼珠寶，物理傷害增加 {0}%"],
  ["{0}% increased Physical Weapon Damage per {1} Strength", "每 {1} 点力量使武器物理伤害提高 {0}%", "每 {1} 點力量使武器物理傷害增加 {0}%"],
  ["{0}% increased Projectile Damage while in Blood Stance", "血姿态下投射物伤害提高 {0}%", "血姿態下投射物傷害增加 {0}%"],
  ["{0}% increased Quantity of Items Dropped by Slain Normal Enemies", "被击败的普通敌人掉落的物品数量提高 {0}%", "被擊殺的普通敵人掉落的物品數量增加 {0}%"],
  ["{0}% increased Shock Duration on you", "你身上的感电持续时间延长 {0}%", "你身上的感電持續時間延長 {0}%"],
  ["{0}% increased Spell Damage while no Mana is Reserved", "未保留魔力时法术伤害提高 {0}%", "未保留魔力時法術傷害增加 {0}%"],
  ["{0}% increased Totem Life per {1} Strength Allocated in Radius", "范围内每配置 {1} 点力量，图腾生命提高 {0}%", "範圍內每配置 {1} 點力量，圖騰生命增加 {0}%"],
  ["{0}% increased Trap Trigger Area of Effect", "陷阱触发范围扩大 {0}%", "陷阱觸發範圍擴大 {0}%"],
  ["{0}% increased Vaal Skill Critical Strike Chance", "瓦尔技能暴击几率提高 {0}%", "瓦爾技能暴擊機率增加 {0}%"],
  ["{0}% more Attack Speed with Unarmed Melee Attacks", "空手近战攻击的攻击速度总增 {0}%", "空手近戰攻擊的攻擊速度更多 {0}%"],
  ["{0}% of Suppressed Spell Damage taken bypasses Energy Shield", "受到的被压制法术伤害有 {0}% 穿透能量护盾", "受到的被壓制法術傷害有 {0}% 穿透能量護盾"],
  ["{0}% reduced Cost of Aura Skills that summon Totems", "召唤图腾的光环技能消耗降低 {0}%", "召喚圖騰的光環技能消耗減少 {0}%"],
  ["{0}% reduced Mana Cost of Raise Spectre", "召唤灵体的魔力消耗降低 {0}%", "喚醒幽魂的魔力消耗減少 {0}%"],
  ["{0}% reduced Quantity of Items found", "物品掉落数量降低 {0}%", "物品掉落數量減少 {0}%"],
  ["{0}% reduced Skeleton Duration", "骷髅持续时间缩短 {0}%", "骷髏持續時間縮短 {0}%"],
  ["+{0} second to Summon Skeleton Cooldown", "召唤骷髅的冷却时间 +{0} 秒", "召喚骷髏的冷卻時間 +{0} 秒"],
  ["+{0} to Level of all Movement Skill Gems", "所有位移技能宝石等级 +{0}", "所有位移技能寶石等級 +{0}"],
  ["+{0} to Maximum Siphoning Charges per Elder or Shaper Item Equipped", "每装备一件裂界者或塑界者物品，虹吸球上限 +{0}", "每裝備一件裂界者或塑界者物品，虹吸球上限 +{0}"],
  ["+{0}% to Damage over Time Multiplier if you've dealt a Critical Strike in the past {1} seconds", "若过去 {1} 秒内造成过暴击，持续伤害加成 +{0}%", "若過去 {1} 秒內造成過暴擊，持續傷害加成 +{0}%"],
  ["+{0}% to Damage over Time Multiplier per {1} Intelligence on Unallocated Passives in Radius", "范围内未配置的天赋每有 {1} 点智慧，持续伤害加成 +{0}%", "範圍內未配置的天賦每有 {1} 點智慧，持續傷害加成 +{0}%"],
  ["+{0}% to Item Rarity with a Normal Item Equipped", "装备普通物品时物品稀有度 +{0}%", "裝備普通物品時物品稀有度 +{0}%"],
  ["+{0}% to Rarity of Items Dropped by Slain Magic Enemies", "被击败的魔法敌人掉落物品的稀有度 +{0}%", "被擊殺的魔法敵人掉落物品的稀有度 +{0}%"],
  ["-{0} to Level of Socketed Non-Vaal Gems", "插槽内非瓦尔宝石等级 -{0}", "插槽中非瓦爾寶石等級 -{0}"],
  ["Adds {0} maximum Lightning Damage to Attacks per {1} Dexterity Allocated in Radius", "范围内每配置 {1} 点敏捷，攻击附加 {0} 点最大闪电伤害", "範圍內每配置 {1} 點敏捷，攻擊附加 {0} 點最大閃電傷害"],
  ["Adds {0} to {1} Cold Damage in Off Hand", "副手附加 {0} 到 {1} 点冰霜伤害", "副手附加 {0} 到 {1} 點冰冷傷害"],
  ["Adds {0} to {1} Fire Attack Damage per Buff on you", "你身上每有一个增益，攻击附加 {0} 到 {1} 点火焰伤害", "你身上每有一個增益，攻擊附加 {0} 到 {1} 點火焰傷害"],
  ["Adds {0} to {1} Fire Spell Damage per Buff on you", "你身上每有一个增益，法术附加 {0} 到 {1} 点火焰伤害", "你身上每有一個增益，法術附加 {0} 到 {1} 點火焰傷害"],
  ["Adds {0} to Maximum Life per {1} Intelligence Allocated in Radius", "范围内每配置 {1} 点智慧，生命上限增加 {0} 点", "範圍內每配置 {1} 點智慧，生命上限增加 {0} 點"],
  ["All Damage from Critical Strikes can apply Cold Ailments during effect", "效果期间暴击的所有伤害都能施加冰霜异常状态", "效果期間暴擊的所有傷害都能施加冰冷異常狀態"],
  ["All Damage inflicts Poison while affected by Glorious Madness", "受辉煌的疯狂影响时所有伤害都会造成中毒", "受輝煌的瘋狂影響時所有傷害都會造成中毒"],
  ["An Enemy Writhing Worm spawns every {0} seconds", "每 {0} 秒生成一只敌对的蠕虫", "每 {0} 秒生成一隻敵對的蠕蟲"],
  ["Attacks Chain an additional time when in Main Hand", "在主手时攻击额外连锁一次", "在主手時攻擊額外連鎖一次"],
  ["Attacks you use yourself Repeat an additional time", "你亲自使用的攻击额外重复一次", "你親自使用的攻擊額外重複一次"],
  ["Avoid Projectiles that have Chained", "避免已连锁的投射物", "避免已連鎖的投射物"],
  ["Bathed in the blood of {0} sacrificed in the name of Mazcotl", "沐浴在以玛兹科托之名献祭的 {0} 人之血中", "沐浴在以瑪茲科托之名獻祭的 {0} 人之血中"],
  ["Brand Skills have {0}% increased Duration", "烙印技能持续时间延长 {0}%", "烙印技能持續時間延長 {0}%"],
  ["Call of Steel deals Reflected Damage with {0}% increased Area of Effect", "钢铁呼唤造成的反射伤害范围扩大 {0}%", "鋼鐵呼喚造成的反射傷害範圍擴大 {0}%"],
  ["Can Consume {0} Uncorrupted Support Gems", "可吞噬 {0} 颗未腐化的辅助宝石", "可吞噬 {0} 顆未腐化的輔助寶石"],
  ["Can have {0} fewer Traps placed at a time", "可同时放置的陷阱数量减少 {0} 个", "可同時放置的陷阱數量減少 {0} 個"],
  ["Can't use Life Flasks", "无法使用生命药剂", "無法使用生命藥劑"],
  ["Can't use Mana Flasks", "无法使用魔力药剂", "無法使用魔力藥劑"],
  ["Can't use other Rings", "无法使用其他戒指", "無法使用其他戒指"],
  ["Cannot Leech Life from Critical Strikes", "暴击无法偷取生命", "暴擊無法偷取生命"],
  ["Cannot gain Intangibility", "无法获得虚无缥缈", "無法獲得虛無縹緲"],
  ["Chaos Damage taken does not bypass Minions' Energy Shield", "混沌伤害不会穿透召唤生物的能量护盾", "混沌傷害不會穿透召喚生物的能量護盾"],
  ["Chaos Resistance of Enemies within {0} metres is {1}", "{0} 米范围内敌人的混沌抗性为 {1}", "{0} 公尺範圍內敵人的混沌抗性為 {1}"],
  ["Chill Effect and Freeze Duration on you are based on {0}% of Energy Shield", "你受到的冰缓效果和冰冻持续时间以 {0}% 能量护盾为基准", "你受到的冰緩效果和冰凍持續時間以 {0}% 能量護盾為基準"],
  ["Chill Enemies within {0} metres when you Focus, causing {1}% reduced Action Speed", "专注时冰缓 {0} 米范围内的敌人，使其行动速度降低 {1}%", "專注時冰緩 {0} 公尺範圍內的敵人，使其行動速度減少 {1}%"],
  ["Consumes Socketed Uncorrupted Support Gems when they reach Maximum Level", "插槽内未腐化的辅助宝石达到最高等级时将被吞噬", "插槽中未腐化的輔助寶石達到最高等級時將被吞噬"],
  ["Crimson Jewel", "赤红珠宝", "赤紅珠寶"],
  ["Critical Strikes deal no Damage", "暴击不造成伤害", "暴擊不造成傷害"],
  ["Curse Enemies with Socketed Hex Curse Gem on Hit", "击中时用插槽内的魔咒宝石诅咒敌人", "擊中時用插槽中的魔咒寶石詛咒敵人"],
  ["Deal no Cold Damage", "不造成冰霜伤害", "不造成冰冷傷害"],
  ["Deal no Non-Physical Damage", "不造成非物理伤害", "不造成非物理傷害"],
  ["Debilitate Enemies within {0} metres for {1} Seconds when Effect ends", "效果结束时使 {0} 米范围内的敌人虚弱 {1} 秒", "效果結束時使 {0} 公尺範圍內的敵人虛弱 {1} 秒"],
  ["Dexterity and Intelligence from passives in Radius count towards Strength Melee Damage bonus", "范围内天赋提供的敏捷和智慧计入力量的近战伤害加成", "範圍內天賦提供的敏捷和智慧計入力量的近戰傷害加成"],
  ["Enemies display their Monster Category", "显示敌人的怪物类别", "顯示敵人的怪物類別"],
  ["Enemies within {0} metres are Hindered, with {1}% reduced Movement Speed", "使 {0} 米范围内的敌人受到干扰，移动速度降低 {1}%", "使 {0} 公尺範圍內的敵人受到干擾，移動速度減少 {1}%"],
  ["Enemies you Attack Reflect {0} Physical Damage to you", "你攻击的敌人向你反射 {0} 点物理伤害", "你攻擊的敵人向你反射 {0} 點物理傷害"],
  ["Energy Shield: {0}", "能量护盾：{0}", "能量護盾：{0}"],
  ["Flasks gain {0} Charges every {1} seconds while they are inactive", "药剂未生效时每 {1} 秒获得 {0} 点充能", "藥劑未生效時每 {1} 秒獲得 {0} 點充能"],
  ["Flasks gain {0} Charges when you hit a Non-Unique Enemy, no more than once per second", "击中非传奇敌人时药剂获得 {0} 点充能，每秒最多一次", "擊中非傳奇敵人時藥劑獲得 {0} 點充能，每秒最多一次"],
  ["Gain Onslaught for {0} seconds when you Cast Socketed Golem Skill", "施放插槽内的魔像技能时获得持续 {0} 秒的猛攻", "施放插槽中的魔像技能時獲得持續 {0} 秒的猛攻"],
  ["Golem Skills have {0}% increased Cooldown Recovery Rate", "魔像技能冷却回复速度提高 {0}%", "魔像技能冷卻回復速度增加 {0}%"],
  ["Grants Last Breath when you Use a Skill during Effect, for {0}% of Mana Cost", "效果期间使用技能时获得最后的呼吸，数值为魔力消耗的 {0}%", "效果期間使用技能時獲得最後的呼吸，數值為魔力消耗的 {0}%"],
  ["Grants level {0} Affliction", "获得 {0} 级苦痛", "獲得 {0} 級苦痛"],
  ["Grows four random Passive Skills when Anointed", "涂油时长出四个随机天赋", "塗油時長出四個隨機天賦"],
  ["Hexes applied by Socketed Curse Skills are Reflected back to you", "插槽内诅咒技能施加的魔咒会反射给你", "插槽中詛咒技能施加的魔咒會反射給你"],
  ["Immunity to Freeze, Chill, Curses and Stuns during Effect", "效果期间免疫冰冻、冰缓、诅咒和晕眩", "效果期間免疫冰凍、冰緩、詛咒和暈眩"],
  ["Increases and Reductions to Cold Damage in Radius are Transformed to apply to Physical Damage", "范围内冰霜伤害的增减改为作用于物理伤害", "範圍內冰冷傷害的增減改為作用於物理傷害"],
  ["Increases and Reductions to Energy Shield in Radius are Transformed to apply to Armour at {0}% of their value", "范围内能量护盾的增减改为以其数值的 {0}% 作用于护甲", "範圍內能量護盾的增減改為以其數值的 {0}% 作用於護甲"],
  ["Increases and Reductions to Light Radius also apply to Area of Effect at {0}% of their value", "照亮范围的增减也以其数值的 {0}% 作用于效果区域", "照亮範圍的增減也以其數值的 {0}% 作用於效果區域"],
  ["Increases and Reductions to Physical Damage in Radius are Transformed to apply to Cold Damage", "范围内物理伤害的增减改为作用于冰霜伤害", "範圍內物理傷害的增減改為作用於冰冷傷害"],
  ["Increases and Reductions to other Damage Types in Radius are Transformed to apply to Fire Damage", "范围内其他伤害类型的增减改为作用于火焰伤害", "範圍內其他傷害類型的增減改為作用於火焰傷害"],
  ["Inflict Fire, Cold and Lightning Exposure on Enemies within {0} metres when used", "使用时对 {0} 米范围内的敌人施加火焰、冰霜和闪电曝露", "使用時對 {0} 公尺範圍內的敵人施加火焰、冰霜和閃電曝露"],
  ["Inflict Socketed Hexes on Enemies that trigger your Traps", "对触发你陷阱的敌人施加插槽内的魔咒", "對觸發你陷阱的敵人施加插槽中的魔咒"],
  ["Intelligence from Passives in Radius is Transformed to Strength", "范围内天赋提供的智慧转化为力量", "範圍內天賦提供的智慧轉化為力量"],
  ["Link Skills have {0}% increased Cast Speed", "连接技能施法速度提高 {0}%", "連接技能施法速度增加 {0}%"],
  ["Lose {0} Life per Enemy Hit with Spells", "法术每击中一个敌人失去 {0} 点生命", "法術每擊中一個敵人失去 {0} 點生命"],
  ["Lose {0} Life per second", "每秒失去 {0} 点生命", "每秒失去 {0} 點生命"],
  ["Lose {0}% of Life on Kill", "击败敌人时失去 {0}% 生命", "擊殺敵人時失去 {0}% 生命"],
  ["Lose a Frenzy Charge each second", "每秒失去一个狂怒球", "每秒失去一個狂怒球"],
  ["Lose a Power Charge each second", "每秒失去一个暴击球", "每秒失去一個暴擊球"],
  ["Lose an Endurance Charge each second", "每秒失去一个耐力球", "每秒失去一個耐力球"],
  ["Marauder: {0}% of Life Regenerated per second", "野蛮人：每秒再生 {0}% 生命", "野蠻人：每秒再生 {0}% 生命"],
  ["Marauder: Melee Skills have {0}% increased Area of Effect", "野蛮人：近战技能效果区域提高 {0}%", "野蠻人：近戰技能效果區域增加 {0}%"],
  ["Melee Strike Skills deal Splash Damage to surrounding targets", "近战打击技能对周围目标造成溅射伤害", "近戰打擊技能對周圍目標造成濺射傷害"],
  ["Minion Spells Triggered by this Item have a {0} second Cooldown with {1} Uses", "此物品触发的召唤生物法术冷却时间为 {0} 秒，可使用 {1} 次", "此物品觸發的召喚生物法術冷卻時間為 {0} 秒，可使用 {1} 次"],
  ["Minions convert {0}% of Physical Damage to Fire Damage per Socketed Red Gem", "每镶嵌一颗红色宝石，召唤生物将 {0}% 的物理伤害转化为火焰伤害", "每鑲嵌一顆紅色寶石，召喚生物將 {0}% 的物理傷害轉化為火焰傷害"],
  ["Minions have {0}% chance to inflict Withered on Hit", "召唤生物击中时有 {0}% 的几率施加凋零", "召喚生物擊中時有 {0}% 的機率施加凋零"],
  ["Minions have +{0}% to Damage over Time Multiplier per", "召唤生物的持续伤害加成 +{0}%，每有一颗", "召喚生物的持續傷害加成 +{0}%，每有一顆"],
  ["Passive Skills grown are influenced by Oils used when Anointing", "长出的天赋受涂油时使用的圣油影响", "長出的天賦受塗油時使用的聖油影響"],
  ["Passive Skills in Radius also grant: {0}% increased Unarmed Attack Speed with Melee Skills", "范围内的天赋还会提供：近战技能的空手攻击速度提高 {0}%", "範圍內的天賦還會提供：近戰技能的空手攻擊速度增加 {0}%"],
  ["Passive Skills in Radius also grant: Traps and Mines deal {0} to {1} added Physical Damage", "范围内的天赋还会提供：陷阱和地雷附加 {0} 到 {1} 点物理伤害", "範圍內的天賦還會提供：陷阱和地雷附加 {0} 到 {1} 點物理傷害"],
  ["Players have +{0} to Accuracy Rating for each Empty Green Socket on any Equipped Item", "所有装备上每有一个空的绿色插槽，玩家命中值 +{0}", "所有裝備上每有一個空的綠色插槽，玩家命中值 +{0}"],
  ["Players have +{0} to maximum Life for each Empty Red Socket on any Equipped Item", "所有装备上每有一个空的红色插槽，玩家生命上限 +{0}", "所有裝備上每有一個空的紅色插槽，玩家生命上限 +{0}"],
  ["Players have Resonating Shrine Buff while affected by no Flasks", "未受药剂影响时玩家获得共鸣神龛增益", "未受藥劑影響時玩家獲得共鳴神龕增益"],
  ["Projectiles have {0}% chance to be able to Chain when colliding with terrain per", "投射物撞击地形时有 {0}% 的几率连锁，每有一颗", "投射物撞擊地形時有 {0}% 的機率連鎖，每有一顆"],
  ["Queen's Demand can Trigger Level {0} Flames of Judgement", "女王敕令可以触发 {0} 级审判之焰", "女王敕令可以觸發 {0} 級審判之焰"],
  ["Queen's Demand can Trigger Level {0} Storm of Judgement", "女王敕令可以触发 {0} 级审判风暴", "女王敕令可以觸發 {0} 級審判風暴"],
  ["Raised Zombies have +{0} to maximum Life", "召唤的魔卫生命上限 +{0}", "殭屍最大生命 +{0}"],
  ["Raised Zombies have +{0}% to all Resistances", "召唤的魔卫所有抗性 +{0}%", "殭屍所有抗性 +{0}%"],
  ["Reflects {0} Physical Damage to Attackers on Block", "格挡时向攻击者反射 {0} 点物理伤害", "格擋時向攻擊者反射 {0} 點物理傷害"],
  ["Regenerate {0} Life per Second while in Blood Stance", "血姿态下每秒再生 {0} 点生命", "血姿態下每秒再生 {0} 點生命"],
  ["Removes {0}% of your maximum Energy Shield on use", "使用时移除能量护盾上限的 {0}%", "使用時移除能量護盾上限的 {0}%"],
  ["Shocks Enemies within {0} metres during Effect, causing {1}% increased Damage taken", "效果期间使 {0} 米范围内的敌人感电，使其受到的伤害提高 {1}%", "效果期間使 {0} 公尺範圍內的敵人感電，使其受到的傷害增加 {1}%"],
  ["Skeletons gain Added Chaos Damage equal to {0}% of Maximum Energy Shield on your Equipped Shield", "骷髅获得等同于你装备的盾牌上能量护盾上限 {0}% 的附加混沌伤害", "骷髏獲得等同於你裝備的盾牌上能量護盾上限 {0}% 的附加混沌傷害"],
  ["Socketed Gems have {0}% less Mana Cost", "插槽内宝石的魔力消耗总降 {0}%", "插槽中寶石的魔力消耗更少 {0}%"],
  ["Socketed Gems have {0}% reduced Reservation Efficiency", "插槽内宝石的保留效能降低 {0}%", "插槽中寶石的保留效能減少 {0}%"],
  ["Socketed Gems have Elemental Equilibrium", "插槽内的宝石拥有元素之相", "插槽中的寶石擁有元素之相"],
  ["Socketed Gems have Secrets of Suffering", "插槽内的宝石拥有苦难秘辛", "插槽中的寶石擁有苦難秘辛"],
  ["Socketed Golem Skills gain {0}% of Maximum Life as Extra Maximum Energy Shield", "插槽内魔像技能获得等同于生命上限 {0}% 的额外能量护盾上限", "插槽中魔像技能獲得等同於生命上限 {0}% 的額外能量護盾上限"],
  ["Socketed Golem Skills have {0}% chance to Taunt on Hit", "插槽内魔像技能击中时有 {0}% 的几率嘲讽", "插槽中魔像技能擊中時有 {0}% 的機率嘲諷"],
  ["Socketed Golem Skills have {0}% increased Attack and Cast Speed", "插槽内魔像技能的攻击和施法速度提高 {0}%", "插槽中魔像技能的攻擊和施法速度增加 {0}%"],
  ["Socketed Golem Skills have Minions Regenerate {0}% of Life per second", "插槽内魔像技能的召唤生物每秒再生 {0}% 生命", "插槽中魔像技能的召喚生物每秒再生 {0}% 生命"],
  ["Socketed Minion Gems are Supported by Level {0} Life Leech", "插槽内的召唤生物宝石受到 {0} 级生命偷取辅助", "插槽中的召喚生物寶石受到 {0} 級生命偷取輔助"],
  ["Socketed Projectile Spells deal {0}% more Damage with Hits", "插槽内投射物法术的击中伤害总增 {0}%", "插槽中投射物法術的擊中傷害更多 {0}%"],
  ["Socketed Projectile Spells have +{0} seconds to Cooldown", "插槽内投射物法术的冷却时间 +{0} 秒", "插槽中投射物法術的冷卻時間 +{0} 秒"],
  ["Socketed Spells are Supported by level {0} Crab Totem", "插槽内的法术受到 {0} 级螃蟹图腾辅助", "插槽中的法術受到 {0} 級螃蟹圖騰輔助"],
  ["Socketed Travel Skills deal {0}% more Damage", "插槽内旅行技能的伤害总增 {0}%", "插槽中旅行技能的傷害更多 {0}%"],
  ["Socketed Vaal Skills have {0}% increased Aura Effect", "插槽内瓦尔技能的光环效果提高 {0}%", "插槽中瓦爾技能的光環效果增加 {0}%"],
  ["Spells have {0}% increased Critical Strike Chance per Intensity", "每层凝聚使法术暴击几率提高 {0}%", "每層凝聚使法術暴擊機率增加 {0}%"],
  ["Summon {0} additional Skeletons with Summon Skeletons", "召唤骷髅额外召唤 {0} 个骷髅", "召喚骷髏額外召喚 {0} 個骷髏"],
  ["Summoned Golems have {0}% increased Cooldown Recovery Rate", "召唤的魔像冷却回复速度提高 {0}%", "召喚的魔像冷卻回復速度增加 {0}%"],
  ["That Which Was Taken", "被夺之物", "被奪之物"],
  ["This Jewel's Socket has {0}% increased effect per Allocated Passive Skill between", "每配置一个位于以下两点之间的天赋，此珠宝插槽的效果提高 {0}%：", "每配置一個位於以下兩點之間的天賦，此珠寶插槽的效果增加 {0}%："],
  ["Topaz Flasks applied to you have {0}% increased Effect", "作用于你的黄玉药剂效果提高 {0}%", "作用於你的黃玉藥劑效果增加 {0}%"],
  ["Totems cannot be Stunned", "图腾无法被晕眩", "圖騰無法被暈眩"],
  ["Totems have {0}% increased Movement Speed", "图腾移动速度提高 {0}%", "圖騰移動速度增加 {0}%"],
  ["Traps and Mines have a {0}% chance to Poison on Hit", "陷阱和地雷击中时有 {0}% 的几率造成中毒", "陷阱和地雷擊中時有 {0}% 的機率造成中毒"],
  ["Trigger Commandment of Inferno on Critical Strike", "暴击时触发炼狱之诫", "暴擊時觸發煉獄之誡"],
  ["Trigger Socketed Minion Spells on Kill with this Weapon", "用此武器击败敌人时触发插槽内的召唤生物法术", "用此武器擊殺敵人時觸發插槽中的召喚生物法術"],
  ["Trigger a Socketed Bow Skill when you Cast a Spell while", "在以下状态施法时触发一个插槽内的弓技能：", "在以下狀態施法時觸發一個插槽中的弓技能："],
  ["Trigger a Socketed Spell on Unarmed Melee Critical Strike, with a {0} second Cooldown", "空手近战暴击时触发一个插槽内的法术，冷却时间为 {0} 秒", "空手近戰暴擊時觸發一個插槽中的法術，冷卻時間為 {0} 秒"],
  ["Trigger a Socketed Spell when a Hit from this", "当此武器的击中满足以下条件时触发一个插槽内的法术：", "當此武器的擊中滿足以下條件時觸發一個插槽中的法術："],
  ["Trigger level {0} Suspend in Time on Casting a Spell", "施放法术时触发 {0} 级时间停滞", "施放法術時觸發 {0} 級時間停滯"],
  ["Trigger level {0} Temporal Mirage on using a Movement Attack", "使用位移攻击时触发 {0} 级时空幻影", "使用位移攻擊時觸發 {0} 級時空幻影"],
  ["Upfront Cost to Use or Trigger a Skill, with a {0} second Cooldown", "使用或触发技能的初始消耗，冷却时间为 {0} 秒", "使用或觸發技能的初始消耗，冷卻時間為 {0} 秒"],
  ["Vaal Skills have {0}% chance to regain consumed Souls when used", "使用瓦尔技能时有 {0}% 的几率重新获得消耗的灵魂", "使用瓦爾技能時有 {0}% 的機率重新獲得消耗的靈魂"],
  ["Vaal Skills have {0}% increased Skill Effect Duration", "瓦尔技能的技能效果持续时间延长 {0}%", "瓦爾技能的技能效果持續時間延長 {0}%"],
  ["Ward does not Break during Effect", "效果期间守卫不会破坏", "效果期間守衛不會破壞"],
  ["Weapon Freezes a Target, with a {0} second Cooldown", "武器冰冻目标，冷却时间为 {0} 秒", "武器冰凍目標，冷卻時間為 {0} 秒"],
  ["When you Kill an Enemy Cursed with a Non-Aura Hex, become Immune to", "击败受非光环魔咒诅咒的敌人时，获得以下免疫效果：", "擊殺受非光環魔咒詛咒的敵人時，獲得以下免疫效果："],
  ["With {0} Corrupted Items Equipped: {1}% of Chaos Damage taken does not bypass Energy Shield, and {2}% of Physical Damage taken bypasses Energy Shield", "装备 {0} 件腐化物品时，受到的混沌伤害有 {1}% 不穿透能量护盾，受到的物理伤害有 {2}% 穿透能量护盾", "裝備 {0} 件腐化物品時，受到的混沌傷害有 {1}% 不穿透能量護盾，受到的物理傷害有 {2}% 穿透能量護盾"],
  ["With {0} Corrupted Items Equipped: Life Leech recovers based on your Chaos Damage instead", "装备 {0} 件腐化物品时，生命偷取改为根据你的混沌伤害恢复", "裝備 {0} 件腐化物品時，生命偷取改為根據你的混沌傷害回復"],
  ["With {0} Intelligence in Radius, Glacial Cascade has an additional Burst", "范围内有 {0} 点智慧时，冰川之刺额外爆发一次", "範圍內有 {0} 點智慧時，冰川之刺額外爆發一次"],
  ["With {0} total Strength and Intelligence in Radius, Prismatic Skills deal {1}% less Cold Damage", "范围内力量和智慧合计达到 {0} 点时，棱光技能的冰霜伤害总降 {1}%", "範圍內力量和智慧合計達到 {0} 點時，稜光技能的冰冷傷害更少 {1}%"],
  ["With a Searching Eye Jewel Socketed, Attacks have {0}% chance to grant Onslaught On Kill", "镶嵌勘查之眼珠宝时，攻击击败敌人有 {0}% 的几率获得猛攻", "鑲嵌勘查之眼珠寶時，攻擊擊殺敵人有 {0}% 的機率獲得猛攻"],
  ["With at least {0} Dexterity in Radius, Animate Weapon can Animate up to {1} Ranged Weapons", "范围内至少有 {0} 点敏捷时，幻化武器最多可幻化 {1} 把远程武器", "範圍內至少有 {0} 點敏捷時，幻化武器最多可幻化 {1} 把遠程武器"],
  ["With at least {0} Dexterity in Radius, Barrage fires an additional {1} projectiles simultaneously on the first and final attacks", "范围内至少有 {0} 点敏捷时，弹幕的首次和末次攻击同时额外发射 {1} 个投射物", "範圍內至少有 {0} 點敏捷時，彈幕的首次和末次攻擊同時額外發射 {1} 個投射物"],
  ["With at least {0} Dexterity in Radius, Dual Strike has {1}% increased", "范围内至少有 {0} 点敏捷时，双持打击使以下属性提高 {1}%：", "範圍內至少有 {0} 點敏捷時，雙持打擊使以下屬性增加 {1}%："],
  ["With at least {0} Dexterity in Radius, Ethereal Knives fires Projectiles in a circle", "范围内至少有 {0} 点敏捷时，虚空匕首向四周发射投射物", "範圍內至少有 {0} 點敏捷時，虛空匕首向四周發射投射物"],
  ["With at least {0} Dexterity in Radius, Galvanic Arrow has {1}% increased Area of Effect", "范围内至少有 {0} 点敏捷时，电光箭的效果区域提高 {1}%", "範圍內至少有 {0} 點敏捷時，電流箭矢的效果區域增加 {1}%"],
  ["With at least {0} Dexterity in Radius, Ice Shot has {1}% increased Area of Effect", "范围内至少有 {0} 点敏捷时，冰霜射击的效果区域提高 {1}%", "範圍內至少有 {0} 點敏捷時，冰霜射擊的效果區域增加 {1}%"],
  ["With at least {0} Dexterity in Radius, Melee Damage", "范围内至少有 {0} 点敏捷时，以下近战伤害获得穿透效果：", "範圍內至少有 {0} 點敏捷時，以下近戰傷害獲得穿透效果："],
  ["With at least {0} Dexterity in Radius, Viper Strike deals {1}% increased Damage with Hits and Poison for each Poison on the Enemy", "范围内至少有 {0} 点敏捷时，敌人每有一层中毒，毒蛇打击的击中和中毒伤害提高 {1}%", "範圍內至少有 {0} 點敏捷時，敵人每有一層中毒，毒蛇打擊的擊中和中毒傷害增加 {1}%"],
  ["With at least {0} Dexterity in Radius, each Spectral Throw Projectile gains {1}% increased Damage each time it Hits", "范围内至少有 {0} 点敏捷时，灵体投掷的每个投射物每次击中后伤害提高 {1}%", "範圍內至少有 {0} 點敏捷時，靈體投擲的每個投射物每次擊中後傷害增加 {1}%"],
  ["With at least {0} Intelligence in Radius, {1}% of Damage taken Recouped as Mana if you've Warcried Recently", "范围内至少有 {0} 点智慧且近期使用过战吼时，受到伤害的 {1}% 转为魔力补偿", "範圍內至少有 {0} 點智慧且近期使用過戰吼時，受到傷害的 {1}% 轉為魔力補償"],
  ["With at least {0} Intelligence in Radius, Blight inflicts Withered for {1} seconds", "范围内至少有 {0} 点智慧时，枯萎施加持续 {1} 秒的凋零", "範圍內至少有 {0} 點智慧時，萎滅施加持續 {1} 秒的凋零"],
  ["With at least {0} Intelligence in Radius, Cold Snap grants Power Charges instead of Frenzy Charges when Enemies die in its Area", "范围内至少有 {0} 点智慧时，敌人在霜暴范围内死亡会改为给予暴击球而非狂怒球", "範圍內至少有 {0} 點智慧時，敵人在霜暴範圍內死亡會改為給予暴擊球而非狂怒球"],
  ["With at least {0} Intelligence in Radius, Discharge has {1}% less Area of Effect", "范围内至少有 {0} 点智慧时，解放的效果区域总降 {1}%", "範圍內至少有 {0} 點智慧時，解放的效果區域更少 {1}%"],
  ["With at least {0} Intelligence in Radius, Fireball cannot ignite", "范围内至少有 {0} 点智慧时，火球无法点燃", "範圍內至少有 {0} 點智慧時，火球無法點燃"],
  ["With at least {0} Intelligence in Radius, Freezing Pulse fires {1} additional Projectiles", "范围内至少有 {0} 点智慧时，冰霜脉冲额外发射 {1} 个投射物", "範圍內至少有 {0} 點智慧時，冰霜脈衝額外發射 {1} 個投射物"],
  ["With at least {0} Intelligence in Radius, Frostbolt fires {1} additional Projectiles", "范围内至少有 {0} 点智慧时，寒冰弹额外发射 {1} 个投射物", "範圍內至少有 {0} 點智慧時，寒冰彈額外發射 {1} 個投射物"],
  ["With at least {0} Intelligence in Radius, Raised", "范围内至少有 {0} 点智慧时，召唤的", "範圍內至少有 {0} 點智慧時，召喚的"],
  ["With at least {0} Intelligence in Radius, Raised Spectres have a {1}% chance to gain Soul Eater for {2} seconds on Kill", "范围内至少有 {0} 点智慧时，召唤的灵体击败敌人有 {1}% 的几率获得持续 {2} 秒的噬魂者", "範圍內至少有 {0} 點智慧時，召喚的靈體擊殺敵人有 {1}% 的機率獲得持續 {2} 秒的噬魂者"],
  ["With at least {0} Intelligence in Radius, Rolling Magma deals {1}% less Damage", "范围内至少有 {0} 点智慧时，熔岩奔涌的伤害总降 {1}%", "範圍內至少有 {0} 點智慧時，熔岩翻騰的傷害更少 {1}%"],
  ["With at least {0} Intelligence in Radius, Spark fires Projectiles in a circle", "范围内至少有 {0} 点智慧时，电球向四周发射投射物", "範圍內至少有 {0} 點智慧時，電球向四周發射投射物"],
  ["With at least {0} Strength in Radius, +{1}% to Rarity of Items dropped by Enemies Shattered by Glacial Hammer", "范围内至少有 {0} 点力量时，冰霜之锤粉碎的敌人掉落物品的稀有度 +{1}%", "範圍內至少有 {0} 點力量時，冰霜之錘粉碎的敵人掉落物品的稀有度 +{1}%"],
  ["With at least {0} Strength in Radius, Attacks Exerted by Infernal Cry deal {1}% more Damage with Ignite", "范围内至少有 {0} 点力量时，炼狱战吼竭尽的攻击造成的点燃伤害总增 {1}%", "範圍內至少有 {0} 點力量時，煉獄戰吼竭盡的攻擊造成的點燃傷害更多 {1}%"],
  ["With at least {0} Strength in Radius, Combust is Disabled", "范围内至少有 {0} 点力量时，禁用燃烧", "範圍內至少有 {0} 點力量時，禁用燃燒"],
  ["With at least {0} Strength in Radius, Glacial Hammer deals", "范围内至少有 {0} 点力量时，冰霜之锤造成", "範圍內至少有 {0} 點力量時，冰霜之錘造成"],
  ["With at least {0} Strength in Radius, Ground Slam has a {1}% chance", "范围内至少有 {0} 点力量时，裂地之击有 {1}% 的几率", "範圍內至少有 {0} 點力量時，裂地之擊有 {1}% 的機率"],
  ["With at least {0} Strength in Radius, Heavy Strike has a", "范围内至少有 {0} 点力量时，重击有", "範圍內至少有 {0} 點力量時，沉重之擊有"],
  ["With at least {0} Strength in Radius, Hits with Cleave Fortify", "范围内至少有 {0} 点力量时，劈砍击中时获得护体", "範圍內至少有 {0} 點力量時，劈砍擊中時獲得護體"],
  ["With at least {0} Strength in Radius, Hits with Vigilant Strike Fortify you and Allies within a {1} metre base radius for {2} seconds", "范围内至少有 {0} 点力量时，戒备打击击中时使你和基础半径 {1} 米内的友军获得持续 {2} 秒的护体", "範圍內至少有 {0} 點力量時，戒備打擊擊中時使你和基礎半徑 {1} 米內的友軍獲得持續 {2} 秒的護體"],
  ["With at least {0} Strength in Radius, Molten Strike Projectiles Chain on impacting ground", "范围内至少有 {0} 点力量时，熔岩之击的投射物落地时会连锁", "範圍內至少有 {0} 點力量時，熔岩之擊的投射物落地時會連鎖"],
  ["You can Cast an additional Brand", "你可以额外施放一个烙印", "你可以額外施放一個烙印"],
  ["You cannot Cast Socketed Hex Curse Skills", "你无法施放插槽内的魔咒技能", "你無法施放插槽中的魔咒技能"],
  ["You have Consecrated Ground around you while", "满足以下条件时你周围有奉献地面：", "滿足以下條件時你周圍有奉獻地面："],
  ["Your Fire Damage can Shock but not Ignite", "你的火焰伤害可以感电但无法点燃", "你的火焰傷害可以感電但無法點燃"],
  ["a Non-Vaal Slam or Strike Skill near an Enemy", "在敌人附近使用非瓦尔猛击或打击技能", "在敵人附近使用非瓦爾猛擊或打擊技能"],
  ["it and your Class' starting location", "此珠宝与职业起点", "此珠寶與職業起點"],
  ["stationary if Strength is your highest Attribute", "力量为最高属性且静止时", "力量為最高屬性且靜止時"],
  ["Recover {0}% of Energy Shield when you Kill a Cursed Enemy", "击败被诅咒的敌人时恢复 {0}% 能量护盾", "擊殺被詛咒的敵人時回復 {0}% 能量護盾"],
  ["You and nearby Allies Regenerate {0}% of Life per second", "你和周围友军每秒再生 {0}% 生命", "你和附近友方每秒再生 {0}% 生命"],
  ["Unattached Brands gain {0}% increased Brand Attachment Range per second, up to a maximum of {1}%", "未附着的烙印每秒使烙印附着范围提高 {0}%，最多提高 {1}%", "未附著的烙印每秒增加 {0}% 烙印附著範圍，最多增加 {1}%"],
  ["Unattached Brands gain {0}% increased Brand Attachment Range per", "未附着的烙印每秒使烙印附着范围提高 {0}%，", "未附著的烙印每秒增加 {0}% 烙印附著範圍，"],
  ["second, up to a maximum of {0}%", "每秒累积，最多提高 {0}%", "每秒累積，最多增加 {0}%"],
  ["Socketed Gems are Supported by Level {0} Ice Bite Support", "插槽内的宝石受到 {0} 级霜咬辅助", "插槽中寶石受到等級 {0} 的霜咬輔助"],
  ["Socketed Gems are Supported by Level {0} Blasphemy Support", "插槽内的宝石受到 {0} 级诅咒光环辅助", "插槽中寶石受到等級 {0} 的詛咒光環輔助"],
  ["Socketed Gems are Supported by Level {0} Cold to Fire Support", "插槽内的宝石受到 {0} 级寒冰转烈焰辅助", "插槽中寶石受到等級 {0} 的寒冰轉烈焰輔助"],
  ["Socketed Gems are Supported by Level {0} Chance to Flee Support", "插槽内的宝石受到 {0} 级几率逃跑辅助", "插槽中寶石受到等級 {0} 的機率逃跑輔助"],
  ["Gain {0}% of Physical Attack Damage as Extra Fire Damage", "获得等同于攻击物理伤害 {0}% 的额外火焰伤害", "獲得等同於攻擊物理傷害 {0}% 的額外火焰傷害"],
  ["-{0}% to Item Rarity", "物品稀有度 -{0}%", "物品稀有度 -{0}%"],
  ["+{0}% to Rarity of Items Dropped by Frozen Enemies", "被冰冻的敌人掉落的物品稀有度 +{0}%", "被冰凍的敵人掉落的物品稀有度 +{0}%"],
  ["Regenerate {0} Life per second if you have at least {1} Maximum Energy Shield", "若能量护盾上限至少为 {1}，每秒再生 {0} 点生命", "若最大能量護盾至少為 {1}，每秒再生 {0} 點生命"],
  ["{0}% increased Attack and Cast Speed while Channelling", "持续吟唱时攻击和施法速度提高 {0}%", "引導時攻擊與施放速度增加 {0}%"],
  ["Enemies you Curse are Unnerved", "你诅咒的敌人受到胆怯效果", "你詛咒的敵人受到膽怯效果"],
  ["You have Culling Strike against Cursed Enemies", "你对被诅咒的敌人具有终结效果", "你對被詛咒的敵人具有撲殺效果"],
  ["Mace, Sceptre or Staff Attacks deal {0}% increased Damage with Hits and Ailments", "锤、短杖或长杖攻击的击中和异常状态伤害提高 {0}%", "錘、權杖或長杖攻擊的擊中和異常狀態傷害增加 {0}%"],
  ["{0}% increased Brand Damage", "烙印伤害提高 {0}%", "烙印傷害增加 {0}%"],
  ["Axe or Sword Attacks deal {0}% increased Damage with Ailments", "斧或剑攻击的异常状态伤害提高 {0}%", "斧或劍攻擊的異常狀態傷害增加 {0}%"],
  ["{0}% increased Physical Damage with Axes or Swords", "使用斧或剑时物理伤害提高 {0}%", "使用斧或劍時物理傷害增加 {0}%"],
  ["{0}% increased Movement Speed while holding a Shield", "持盾时移动速度提高 {0}%", "持盾時移動速度增加 {0}%"],
  ["{0}% chance to Freeze, Shock and Ignite while affected by a Herald", "受到捷光环影响时，有 {0}% 的几率造成冰冻、感电和点燃", "受到捷光環影響時，有 {0}% 的機率造成冰凍、感電和點燃"],
  ["{0}% increased Elemental Damage while affected by a Herald", "受到捷光环影响时元素伤害提高 {0}%", "受到捷光環影響時元素傷害增加 {0}%"],
  ["{0}% increased Fortification Duration", "护体持续时间延长 {0}%", "護體持續時間增加 {0}%"],
  ["{0}% increased Damage with Attack Skills while Fortified", "拥有护体时攻击技能伤害提高 {0}%", "擁有護體時攻擊技能傷害增加 {0}%"],
  ["Fortifying Hits grant {0}% increased Fortification", "提供护体的击中给予的护体层数提高 {0}%", "提供護體的擊中給予的護體層數增加 {0}%"],
  ["Totems Regenerate {0}% of Life per second", "图腾每秒再生 {0}% 生命", "圖騰每秒再生 {0}% 生命"],
  ["Gain Arcane Surge when you Summon a Totem", "召唤图腾时获得秘术增强", "召喚圖騰時獲得秘能波動"],
  ["Spells cast by Totems deal {0}% increased Damage", "图腾施放的法术伤害提高 {0}%", "圖騰施放的法術傷害增加 {0}%"],
  ["Totems gain +{0}% to Chaos Resistance", "图腾的混沌抗性 +{0}%", "圖騰的混沌抗性 +{0}%"],
  ["{0}% increased Totem Placement range", "图腾放置范围提高 {0}%", "圖騰放置範圍增加 {0}%"],
  ['Can socket a Medium/Small Cluster Jewel or standard Jewel', '可镶嵌中型或小型星团珠宝或普通珠宝', '可鑲嵌中型或小型星團珠寶或一般珠寶'],
  ['Can socket a Small Cluster Jewel or standard Jewel', '可镶嵌小型星团珠宝或普通珠宝', '可鑲嵌小型星團珠寶或一般珠寶'],
  ["{0}% increased maximum Life if there are no Life Modifiers on Equipped Body Armour", "若装备的胸甲没有生命词缀，生命上限提高 {0}%", "若裝備的胸甲沒有生命詞綴，最大生命增加 {0}%"],
  ["+{0}% Chance to Block Attack Damage per {1}% Chance to Block on Equipped Shield", "装备的盾牌每有 {1}% 格挡几率，攻击伤害格挡几率 +{0}%", "裝備的盾牌每有 {1}% 格擋機率，攻擊傷害格擋機率 +{0}%"],
  ["+{0}% Chance to Block Spell Damage per {1}% Chance to Block Attack Damage", "每有 {1}% 攻击伤害格挡几率，法术伤害格挡几率 +{0}%", "每有 {1}% 攻擊傷害格擋機率，法術傷害格擋機率 +{0}%"],
  ["{0}% increased Physical Damage with Skills that Cost Life", "消耗生命的技能的物理伤害提高 {0}%", "消耗生命的技能的物理傷害增加 {0}%"],
  ["{0}% increased Damage per Summoned Golem", "每召唤一个魔像，伤害提高 {0}%", "每召喚一個魔像，傷害增加 {0}%"],
  ["Golems have {0}% increased Maximum Life", "魔像的生命上限提高 {0}%", "魔像的最大生命增加 {0}%"],
  ["{0}% more Damage while there is at most one Rare or Unique Enemy nearby", "周围最多有一个稀有或传奇敌人时，伤害总增 {0}%", "附近至多有一個稀有或傳奇敵人時，造成 {0}% 更多傷害"],
  ["{0}% less Damage taken while there are at least two Rare or Unique Enemies nearby", "周围至少有两个稀有或传奇敌人时，受到的伤害总降 {0}%", "附近至少有兩個稀有或傳奇敵人時，承受 {0}% 更少傷害"],
  ["+{0}% to Critical Strike Multiplier against Unique Enemies", "对传奇敌人的暴击伤害加成 +{0}%", "對傳奇敵人的暴擊加成 +{0}%"],
  ["{0}% increased Damage per Endurance, Frenzy or Power Charge", "每个耐力球、狂怒球或暴击球使伤害提高 {0}%", "每個耐力球、狂怒球或暴擊球使傷害增加 {0}%"],
  ["{0}% of Elemental Damage Leeched as Life", "将元素伤害的 {0}% 偷取为生命", "將元素傷害的 {0}% 偷取為生命"],
  ["Freezes you inflict spread to other Enemies within {0} metres", "你施加的冰冻扩散至 {0} 米内的其他敌人", "你施加的冰凍擴散至 {0} 米內的其他敵人"],
  ["{0}% increased Area of Effect if you've Killed at least {1} Enemies Recently", "若你近期击败了至少 {1} 个敌人，效果区域提高 {0}%", "若你近期擊殺了至少 {1} 個敵人，範圍效果增加 {0}%"],
  ["{0}% increased Area of Effect per Power Charge, up to a maximum of {1}%", "每个暴击球使效果区域提高 {0}%，最多提高 {1}%", "每個暴擊球使範圍效果增加 {0}%，最多增加 {1}%"],
  ["{0}% increased Attack Speed per Enemy in Close Range", "近距离内每个敌人使攻击速度提高 {0}%", "近距離內每個敵人使攻擊速度增加 {0}%"],
  ["+{0} Armour per {1} Strength", "每 {1} 点力量使护甲 +{0}", "每 {1} 點力量使護甲 +{0}"],
  ["Staff Attacks deal {0}% increased Damage with Hits and Ailments", "长杖攻击的击中和异常状态伤害提高 {0}%", "長杖攻擊的擊中和異常狀態傷害增加 {0}%"],
  ["Mace or Sceptre Attacks deal {0}% increased Damage with Hits and Ailments", "锤或短杖攻击的击中和异常状态伤害提高 {0}%", "錘或權杖攻擊的擊中與異常狀態傷害增加 {0}%"],
  ["{0}% increased Damage with Maces, Sceptres or Staves", "使用锤、短杖或长杖时伤害提高 {0}%", "使用錘、權杖或長杖時傷害增加 {0}%"],
  ["Melee Hits with Maces, Sceptres or Staves Fortify for {0} seconds", "使用锤、短杖或长杖近战击中时获得护体，持续 {0} 秒", "使用錘、權杖或長杖近戰擊中時獲得護體，持續 {0} 秒"],
  ["{0}% increased Damage with Ailments from Attack Skills", "攻击技能造成的异常状态伤害提高 {0}%", "攻擊技能造成的異常狀態傷害增加 {0}%"],
  ["Added Small Passive Skills grant: Staff Attacks deal {0}% increased Damage with Hits and Ailments", "增加的小型天赋赋予：长杖攻击的击中和异常状态伤害提高 {0}%", "增加的小型天賦賦予：長杖攻擊的擊中和異常狀態傷害增加 {0}%"],
  ["Added Small Passive Skills grant: Mace or Sceptre Attacks deal {0}% increased Damage with Hits and Ailments", "增加的小型天赋赋予：锤或短杖攻击的击中和异常状态伤害提高 {0}%", "新增的小型天賦給予：錘或權杖攻擊的擊中與異常狀態傷害增加 {0}%"],
  ["Increases and reductions to Maximum Mana also apply to Shock Effect at {0}% of their value", "魔力上限的提高和降低也以其数值的 {0}% 作用于感电效果", "最大魔力的增加和減少也以其數值的 {0}% 作用於感電效果"],
  ["Spells which can gain Intensity have +{0} to maximum Intensity", "可以获得法术凝聚的法术的凝聚层数上限 +{0}", "可以獲得強化的法術最大強化層數 +{0}"],
  ["{0}% chance to gain Arcane Surge when you Hit a Unique enemy", "击中传奇敌人时有 {0}% 的几率获得秘术增强", "擊中傳奇敵人時有 {0}% 機率獲得秘能波動"],
  ["Regenerate {0}% of Energy Shield per second if you've Cursed an Enemy Recently", "若你近期诅咒过敌人，每秒再生 {0}% 能量护盾", "若你近期詛咒過敵人，每秒再生 {0}% 能量護盾"],
  ["{0}% increased Effect of Arcane Surge on you per Hypnotic Eye Jewel affecting you, up to a maximum of {1}%", "每个影响你的催眠之眼珠宝使你身上的秘术增强效果提高 {0}%，最多提高 {1}%", "每個影響你的催眠之眼珠寶使你身上的秘能波動效果增加 {0}%，最多增加 {1}%"],
  ["Non-Curse Aura Skills have {0}% increased Duration", "非诅咒光环技能的持续时间延长 {0}%", "非詛咒光環技能的持續時間增加 {0}%"],
  ["{0}% increased Energy Shield from Equipped Helmet", "从装备的头盔获得的能量护盾提高 {0}%", "從裝備的頭盔獲得的能量護盾增加 {0}%"],
  ["{0}% increased Main Hand Critical Strike Chance per Murderous Eye Jewel affecting you, up to a maximum of {1}%", "每个影响你的凶残之眼珠宝使主手暴击率提高 {0}%，最多提高 {1}%", "每個影響你的凶殘之眼珠寶使主手暴擊率增加 {0}%，最多增加 {1}%"],
  ["+{0}% to Off Hand Critical Strike Multiplier per Murderous Eye Jewel affecting you, up to a maximum of +{1}%", "每个影响你的凶残之眼珠宝使副手暴击伤害加成 +{0}%，最多 +{1}%", "每個影響你的凶殘之眼珠寶使副手暴擊加成 +{0}%，最多 +{1}%"],
  ["Your Critical Strikes do not deal extra Damage", "你的暴击不造成额外伤害", "你的暴擊不造成額外傷害"],
  ["{0}% increased Stun and Block Recovery nearby Enemies take {1}% increased Elemental Damage", "晕眩和格挡回复提高 {0}%，周围敌人受到的元素伤害提高 {1}%", "暈眩和格擋回復增加 {0}%，周圍敵人受到的元素傷害增加 {1}%"],
  ["{0}% increased Movement Speed nearby Enemies are Scorched", "移动速度提高 {0}%，周围敌人被烧灼", "移動速度增加 {0}%，周圍敵人被燒灼"],
  ["You and nearby Allies deal {0} to {1} additional Cold Damage", "你和周围友军附加 {0} 至 {1} 点冰霜伤害", "你和周圍友方附加 {0} 至 {1} 點冰冷傷害"],
  ["Blind you inflict is permanent", "你施加的致盲永久生效", "你施加的致盲永久生效"],
  ["Gain a random Shrine Buff for {0} seconds when you Blind a non-Blinded Rare or Unique Enemy", "致盲未被致盲的稀有或传奇敌人时，获得随机神龛增益，持续 {0} 秒", "致盲未被致盲的稀有或傳奇敵人時，獲得隨機神殿增益，持續 {0} 秒"],
  ["Attacks with this Weapon have {0}% chance to deal Triple Damage", "使用此武器攻击时有 {0}% 的几率造成三倍伤害", "使用此武器攻擊時有 {0}% 的機率造成三倍傷害"],
  ["{0}% increased Charge Duration", "充能球持续时间延长 {0}%", "充能球持續時間增加 {0}%"],
  ["Inherent Attack Speed bonus from Dual Wielding is doubled while wielding two Claws", "双持爪时，双持固有的攻击速度加成翻倍", "雙持爪時，雙持固有的攻擊速度加成翻倍"],
  ["{0}% chance to gain a Frenzy Charge when you Hit your Marked Enemy", "击中你标记的敌人时有 {0}% 的几率获得一个狂怒球", "擊中你標記的敵人時有 {0}% 的機率獲得一個狂怒球"],
  ["-{0} to Accuracy Rating per Level", "每级命中值 -{0}", "每級命中值 -{0}"],
  ["Each Mine applies {0}% increased Damage taken to Enemies within {1} metres", "每个地雷使 {1} 米内敌人受到的伤害提高 {0}%", "每個地雷使 {1} 米內敵人受到的傷害增加 {0}%"],
  ["{0}% chance when you Kill a Scorched Enemy to Burn Each surrounding Enemy for {1} seconds, dealing {2}% of the Killed Enemy's Life as Fire Damage per second", "你击败烧灼的敌人时有 {0}% 的几率使周围所有敌人燃烧 {1} 秒，每秒造成被击败敌人 {2}% 生命的火焰伤害", "你擊殺燒灼的敵人時有 {0}% 的機率使周圍所有敵人燃燒 {1} 秒，每秒造成被擊殺敵人 {2}% 生命的火焰傷害"],
  ["Crafted: true", "已工艺制作：是", "已工藝製作：是"],
  ["This item can be anointed by Cassia", "卡西娅可为此物品涂油", "卡西亞可以為此物品塗油"],
  ["Gore Footprints", "血腥足迹", "血腥足跡"],
  ["Far Shot", "远射", "遠射"],
  ["Can have a second Enchantment Modifier", "可以拥有第二条附魔词缀", "可以擁有第二條附魔詞綴"],
  ["Crucible Passive Skill Tree is removed if this Modifier is removed", "移除此词缀会移除熔炉天赋树", "移除此詞綴會移除熔爐天賦樹"],
  ["Notable Passive Skills in Radius are Transformed to", "范围内的核心天赋转化为", "範圍內的核心天賦轉化為"],
  ["Survival", "生存", "生存"],
  ["+{0} to Level of Socketed Golem Gems", "插槽内的魔像宝石等级 +{0}", "插槽內的魔像寶石等級 +{0}"],
  ["{0}% increased Global Damage", "全局伤害提高 {0}%", "全局傷害增加 {0}%"],
  ["Talisman Tier: {0}", "魔符阶级：{0}", "魔符階級：{0}"],
  ["{0}% of Damage Leeched as Life on Critical Strike", "暴击时将伤害的 {0}% 偷取为生命", "暴擊時將傷害的 {0}% 偷取為生命"],
  ["{0}% increased Global Critical Strike Chance per Level", "每级使全局暴击率提高 {0}%", "每級使全局暴擊率增加 {0}%"],
  ["Counts as Dual Wielding", "视为双持", "視為雙持"],
  ["+{0}% to all Elemental Resistances while you have at least {1} Strength", "至少拥有 {1} 点力量时，所有元素抗性 +{0}%", "至少擁有 {1} 點力量時，所有元素抗性 +{0}%"],
  ["Chaos Damage taken does not bypass Energy Shield", "受到的混沌伤害不会穿透能量护盾", "受到的混沌傷害不會穿透能量護盾"],
  ["{0}% of Life loss from Damage taken occurs over {1} seconds instead",
    "伤害造成的 {0}% 生命损失改为在 {1} 秒内扣除", "傷害造成的 {0}% 生命損失改為在 {1} 秒內扣除"],
  ["{0}% of Armour also applies to Chaos Damage taken from Hits",
    "护甲值的 {0}% 也套用至承受的混沌击中伤害", "護甲值的 {0}% 也套用至承受的混沌擊中傷害"],
  ["Gain additional Elemental Damage Reduction equal to half your Chaos Resistance",
    "获得等同于你混沌抗性一半的额外元素伤害减免", "獲得等同於你一半混沌抗性的額外元素傷害減免"],
  ["Maximum Endurance, Frenzy and Power Charges is 0",
    "耐力球、狂怒球和暴击球上限为 0", "耐力球、狂怒球和暴擊球上限為 0",
    "最大耐力球、狂怒球和暴击球数量为 0", "最大耐力球、狂怒球與暴擊球為 0"],
  ["Maximum Damage Reduction for any Damage Type is {0}%",
    "任何伤害类型的伤害减免上限为 {0}%", "任何傷害類型的傷害減免上限為 {0}%"],
  ["Damage taken from Unblocked hits always bypasses Energy Shield",
    "未格挡的击中伤害总是穿透能量护盾", "未格擋的擊中傷害總是穿透能量護盾"],
  ["Damage taken from Blocked Hits cannot bypass Energy Shield",
    "被格挡的击中伤害无法穿透能量护盾", "被格擋的擊中傷害無法穿透能量護盾"],
  ["Strength provides no bonus to Maximum Life", "力量不对最大生命提供加成", "力量不再提供最大生命加成"],
  ["+{0} metres to Melee Strike Range with Unarmed Attacks", "空手攻击的近战打击距离 +{0} 米", "空手攻擊的近戰打擊距離 +{0} 米"],
  ["{0}% chance to be inflicted with Bleeding when Hit by an Attack", "被攻击击中时有 {0}% 的几率流血", "被攻擊擊中時有 {0}% 的機率流血"],
  ["When you Kill an Ignited Enemy, inflict an equivalent Ignite on each Enemy within {0} metres", "击败被点燃的敌人时，对 {0} 米内的每个敌人施加等效的点燃", "擊殺被點燃的敵人時，對 {0} 米內的每個敵人施加等效的點燃"],
  ["You have Onslaught while not on Low Mana", "非低魔时获得猛攻", "非低魔時獲得猛攻"],
  ["{0}% increased Movement Speed while Ignited", "被点燃时移动速度提高 {0}%", "被點燃時移動速度增加 {0}%"],
  ["You have Phasing if you've Killed Recently", "若近期击败过敌人，则获得迷踪", "若近期有擊殺，則獲得迷蹤"],
  ["Celestial Footprints", "星空足迹", "星空足跡"],
  ["{0}% reduced Projectile Speed", "投射物速度降低 {0}%", "投射物速度減少 {0}%"],
  ["Your Chaos Damage can Shock", "你的混沌伤害可以造成感电", "你的混沌傷害可以造成感電"],
  ["Can be modified while Corrupted", "已腐化时仍可修改", "已汙染時仍可修改"],
  ["Can have up to {0} Implicit Modifiers while Item has this Modifier", "物品拥有此词缀时最多可以拥有 {0} 条基底词缀", "物品擁有此詞綴時最多可以擁有 {0} 條基底詞綴"],
  ["Socketed Gems are Supported by Level {0} Cruelty Support", "插槽中的宝石受到 {0} 级残酷辅助", "插槽中的寶石受到 {0} 級殘酷輔助"],
  ["Socketed Gems are Supported by Level {0} Multiple Projectiles Support", "插槽中的宝石受到 {0} 级多重投射辅助", "插槽中的寶石受到 {0} 級多重投射輔助"],
  ["{0}% increased Mana Recovery rate", "魔力回复率提高 {0}%", "增加 {0}% 魔力回復速度"],
  ...POE1_CRAFT_TEMPLATES,
  ['Regenerate {0} Life per second for each Uncorrupted Item Equipped', '每件未腐化装备每秒再生 {0} 生命', '每件未汙染裝備每秒回復 {0} 生命'],
  ['-{0} to Total Mana Cost of Skills for each Corrupted Item Equipped', '每件已腐化装备使技能总魔力消耗 -{0}', '每件已汙染裝備使技能總魔力消耗 -{0}'],
  ['{0}% increased maximum Life and reduced Fire Resistance', '生命上限提高 {0}%，火焰抗性降低 {0}%', '增加 {0}% 最大生命，減少 {0}% 火焰抗性'],
  ['{0}% increased maximum Mana and reduced Cold Resistance', '魔力上限提高 {0}%，冰霜抗性降低 {0}%', '增加 {0}% 最大魔力，減少 {0}% 冰冷抗性'],
  ['{0}% increased Global maximum Energy Shield and reduced Lightning Resistance', '全局能量护盾上限提高 {0}%，闪电抗性降低 {0}%', '增加 {0}% 全域最大能量護盾，減少 {0}% 閃電抗性'],
];

// Import-only passive phrases. Match the entire qualified sentence, preserving
// argument order even when the client puts a condition before the magnitude.
const POE1_PASSIVE_IMPORTS: readonly (readonly [string, ...string[]])[] = [
  ['Every second, inflict Withered on Enemies within {0} metres for {1} seconds', '每秒对 {0} 米内的敌人施加凋零，持续 {1} 秒', '每秒對{0}公尺範圍內的敵人施加凋零，持續{1}秒'],
  ["With at least one corpse within 6 metres, you and Allies within 6 metres deal {0}% more Damage", "若 6 米内至少有一个灵柩，你和 6 米内的友军造成的伤害总增 {0}%", "若 6 公尺內至少有 1 個屍體，你和 6 公尺內的友方造成 {0}% 更多傷害"],
  ["With at least one corpse within 6 metres, Enemies within 6 metres deal {0}% reduced Damage", "若 6 米内至少有一个灵柩，6 米内的敌人造成的伤害降低 {0}%", "若 6 公尺內至少有 1 個屍體，6 公尺內的敵人減少 {0}% 傷害"],
  ["Attacks have {0}% chance to Ignite", "攻击有 {0}% 的几率点燃敌人"],
  ["1% additional Physical Damage Reduction per Minion, up to 10%", "每有 1 个召唤生物，便获得 1% 额外物理伤害减免，最多 10%"],
  ["You can inflict Bleeding on an Enemy up to 8 times\nYour Bleeding does not deal extra Damage while the Enemy is moving and cannot be Aggravated\n50% less Damage with Bleeding", "你可以对 1 个敌人造成最多 8 次流血 当敌人移动时，你的流血无法造成额外伤害，且无法被加剧 流血伤害总降 50%", "你可以對敵人造成流血，最多 8 層 當敵人移動時你的流血不能造成額外傷害，且無法被加劇 50% 更少流血傷害"],
  ["1% increased Mana Regeneration Rate per 1% Chance to Block Spell Damage", "每 1% 的法术伤害格挡几率使魔力再生速度提高 1%", "每 1% 法術傷害格擋率，增加 1% 魔力恢復率"],
  ["+{0}% to Critical Strike Multiplier against Enemies that are not on Low Life", "对非低血状态敌人的暴击伤害加成 +{0}%"],
  ["Your hits can't be Evaded\nNever deal Critical Strikes", "你的击中无法被闪避 无法造成暴击"],
  ["Chance to Block Attack Damage is doubled\nChance to Block Spell Damage is doubled\nYou take {0}% of Damage from Blocked Hits", "攻击格挡率翻倍 法术格挡率翻倍 被格挡的击中对你造成 {0}% 伤害"],
  ["{0}% increased Effect of Arcane Surge on you per {1} Mana spent Recently, up to {2}%", "最近你每消耗 {1} 点魔力 你身上的秘术增强效果提高 {0}%，最多 {2}%"],
  ["Every Rage also grants {0}% increased Armour", "每一点怒火还会使护甲提高 {0}%"],
  ["1% increased Critical Strike Chance per point of Strength or Intelligence, whichever is lower", "取力量和智慧之间的较低者，每 1 点可使暴击率提高 1%"],
  ["Every {0} seconds, gain {1}% of Physical Damage\nas Extra Fire Damage for {2} seconds", "每 {0} 秒，獲得 {1}% 物理傷害的額外火焰傷害 {2} 秒"],
  ["Enemies Chilled by your Hits have Cold Damage taken increased by Chill Effect\nEnemies in your Chilling Areas have Cold Damage taken increased by Chill Effect\nCannot deal non-Cold Damage", "受到你擊中而冰緩的敵人會根據冰緩效果增加承受傷害 位於你冰緩區域內的敵人會根據冰緩效果增加承受傷害 無法造成非冰冷傷害"],
  ["Projectiles Pierce 2 additional Targets", "投射物穿透兩個額外目標"],
  ["{0}% less Life Regeneration Rate\n{1}% less maximum Total Life Recovery per Second from Leech\nEnergy Shield Recharge instead applies to Life", "{0}% 更少生命回復率 {1}% 更少來自偷取的每秒最大總恢復 能量護盾充能套用至生命"],
  ["Your Warcries do not grant Buffs or Charges to You\n{0}% more Warcry Duration", "你的戰吼不會給予你增益效果或充能球 {0}% 更多戰吼持續時間"],
  ["Cannot Recover Energy Shield to above Evasion Rating\nEvery 2 seconds, gain a Ghost Shroud, up to a maximum of 3\nWhen Hit, lose a Ghost Shroud to Recover Energy Shield equal to 3% of your Evasion Rating", "能量護盾不能回復超過閃避值 每 2 秒獲得 1 層幽魂屍布，最多 3 層。 被擊中時，失去 1 層幽魂屍布以回復 3% 等同你閃避值的能量護盾"],
  ["You have Consecrated Ground around you while stationary", "你站立時，你 4 公尺內的會有奉獻地面"],
  ["-1 to maximum number of Summoned Totems\nYou can have an additional Brand Attached to an Enemy", "-1 召喚圖騰的最大數量 你可以對敵人附著 1 個額外烙印"],
  ["-{0}% to maximum Chance to Block Attack Damage\n-{1}% to maximum Chance to Block Spell Damage\n+{2}% Chance to Block Spell Damage for each {3}% Overcapped Chance to Block Attack Damage", "-{0}% 最大攻擊傷害格擋率 -{1}% 最大法術傷害格擋率 每 {3}% 超過上限的攻擊傷害格擋率 +{2}% 法術傷害格擋率"],
  ["Dexterity provides no inherent bonus to Evasion Rating\n+{0}% Chance to Suppress Spell Damage per {1} Dexterity", "敏捷不提供固有的閃避值加成 每 {1} 點敏捷 +{0}% 法術傷害壓抑率"],
  ["{0}% chance to gain an Endurance Charge on Kill while holding a Shield", "持盾時有 {0}% 機率在擊殺時獲得 1 顆耐力球"],
  ["{0}% chance to gain a Power Charge on Non-Critical Strike", "非暴擊有 {0}% 機率獲得 1 顆暴擊球"],
  ["{0}% chance to gain a Frenzy Charge when your Trap is triggered by an Enemy", "當你的陷阱被敵人觸發時有 {0}% 機率獲得 1 顆狂怒球"],
  ["Inherent Bonuses from Dual Wielding are doubled", "雙持武器的固有加成變為 2 倍"],
  ["Auras from your Skills grant {0}% increased Attack and Cast Speed to you and Allies", "你的技能光環給予你和友方增加 {0}% 攻擊和施放速度"],
  ["Life Leech from Melee Damage is Instant\nCannot Recover Life other than from Leech", "近戰傷害的生命偷取變為立即生效 無法從偷取以外方式回復生命"],
  ["Tinctures inflict Weeping Wounds instead of Mana Burn\nEffects that interact with Mana Burn interact with Weeping Wounds instead", "萃取物造成啼泣創傷而不是魔力灼燒 與魔力灼燒互動的效果改為與啼泣創傷互動"],
  ["Attacks fire an additional Projectile", "攻擊發射 1 個額外投射物"],
  ["{0}% more Damage while there is at most one Rare or Unique Enemy within {1} metres", "當 {1} 公尺內的最多至有 1 個稀有或傳奇敵人，你造成 {0}% 更多傷害"],
  ["Removes all Energy Shield\nWhile not on Full Life, Sacrifice {0}% of Mana per Second to Recover that much Life", "移除所有能量護盾 當不是滿血時，每秒獻祭 {0}% 魔力回復等值的生命"],
  ["Leech Energy Shield instead of Life\nMaximum total Energy Shield Recovery per second from Leech is doubled\nCannot Recharge Energy Shield", "偷取能量護盾而不是生命 來自偷取每秒能量護盾的最大總恢復加倍 能量護盾不能充能"],
  ["{0}% chance to gain a Power Charge when your Trap is triggered by an Enemy", "當你的陷阱被敵人觸發時有 {0}% 的機會獲得 1 顆暴擊球"],
  ["Skills that have dealt a Critical Strike in the past {0} seconds deal {1}% more Elemental Damage with Hits and Ailments\nYour Critical Strikes do not deal extra Damage\nAilments never count as being from Critical Strikes", "過去 {0} 秒內技能造成暴擊，造成 {1}% 更多元素擊中和異常狀態傷害 你的暴擊不會造成額外傷害 異常狀態永不透過暴擊計算"],
  ["Damage over Time Multiplier for Ailments is equal to Critical Strike Multiplier\nCritical Strikes do not deal extra Damage\nNon-Critical Strikes cannot inflict Ailments", "異常狀態的持續傷害加成等同於暴擊加成 暴擊不會造成額外傷害 非暴擊無法造成異常狀態"],
  ["Energy Shield Recharge is not interrupted by Damage if Recharge began Recently\n{0}% less Energy Shield Recharge Rate", "若能量護盾在近期開始充能，則不會被傷害阻斷 {0}% 更少能量護盾充能率"],
  ["{0}% chance to Defend with {1}% of Armour\nMaximum Damage Reduction for any Damage Type is {2}%", "{0}% 機率用 {1}% 護甲防禦 對任何傷害類型的最大傷害減免為 {2}%"],
  ["Every {0} seconds, Regenerate {1}% of Life over one second", "每 {0} 秒在 1 秒內回復 {1}% 生命"],
  ["{0}% chance to gain a Power, Frenzy or Endurance Charge on Kill", "擊殺時有 {0}% 機率獲得 1 顆暴擊、狂怒或耐力球"],
  ["Your hits can't be Evaded\nNever deal Critical Strikes", "你的擊中不能被閃避 不能造成暴擊"],
  ["Warcries Exert twice as many Attacks", "戰吼竭盡造成 2 倍攻擊次數"],
  ["{0}% chance to gain a Power Charge when your Mine is Detonated targeting an Enemy", "當你的地雷對敵人爆炸時有 {0}% 的機會獲得 1 顆暴擊球"],
  ["Hits that deal Elemental Damage remove Exposure to those Elements and inflict Exposure to other Elements\nExposure inflicted this way applies -{0}% to Resistances", "擊中造成的元素傷害移除該元素曝曬並造成其他元素曝曬 以此方式造成的曝曬 -{0}% 抗性"],
  ["{0}% chance to gain a Power Charge when you Stun with Melee Damage", "當你使用近戰傷害暈眩時，有 {0}% 的機率獲得 1 顆暴擊球"],
  ["Chance to Block Attack Damage is doubled\nChance to Block Spell Damage is doubled\nYou take {0}% of Damage from Blocked Hits", "格擋攻擊傷害率加倍 格擋法術傷害率加倍 你承受 {0}% 已格擋擊中的傷害"],
  ["{0}% more Maximum Lightning Damage\n{1}% less Minimum Lightning Damage\nCannot deal non-Lightning Damage", "{0}% 更多最大閃電傷害 {1}% 更少最小閃電傷害 無法造成非閃電傷害"],
  ["Gain Arcane Surge when you or your Totems Hit an Enemy with a Spell", "当你或你的图腾使用法术击中 1 名敌人，便获得秘术增强效果"],
  ["Cannot Evade enemy Attacks\nCannot be Stunned", "不能閃避敵人攻擊 不會被暈眩"],
  ["Your Hexes have infinite Duration\n{0}% less Effect of your Curses", "你的咒術有無限的持續時間 {0}% 更少你的詛咒效果"],
  ["Gain Accuracy Rating equal to twice your Strength", "獲得等同你力量 2 倍的命中值"],
  ["{0}% of Physical, Cold and Lightning Damage Converted to Fire Damage\nDeal no Non-Fire Damage", "{0}% 物理、冰冷、閃電傷害轉換成火焰傷害。 除火焰傷害外不造成其他傷害"],
  ["{0}% increased Critical Strike Chance for each Mine Detonated Recently, up to {1}%", "近期每个引爆的地雷可使暴击率提高 {0}%，最多 {1}%", "近期每個爆炸的地雷增加 {0}% 暴擊率， 最多 {1}%"],
  ["+{0}% to Critical Strike Multiplier for each Mine Detonated Recently, up to {1}%", "近期每个引爆的地雷可 +{0}% 暴击伤害加成，最多 {1}%", "近期每個爆炸的地雷 +{0}% 暴擊加成， 最多 {1}%"],
  ["Auras from your Skills can only affect you\nAura Skills have {0}% more Aura Effect per {1}% of maximum Mana they Reserve\n{2}% more Mana Reservation of Aura Skills", "來自你技能的光環只會影響你 每 {1}% 光環保留的最大魔力，使光環技能有 {0}% 更多光環效果 {2}% 更多光環技能的魔力保留"],
  ["{0}% increased Effect of Arcane Surge on you per {1} Mana spent Recently, up to {2}%", "近期每消耗 {1} 魔力， 增加你身上秘能波動 {0}% 效果，最多 {2}%"],
  ["{0}% chance to gain an Endurance Charge on Melee Critical Strike", "近戰攻擊暴擊時有 {0}% 機率獲得 1 個耐力球"],
  ["Bow Attacks fire an additional Arrow", "弓攻擊發射 1 個額外箭矢"],
  ["Armour from Equipped Body Armour is doubled", "來自裝備胸甲的護甲為 2 倍"],
  ["Modifiers to Chance to Suppress Spell Damage instead apply to Chance to Dodge Spell Hits at {0}% of their value\nMaximum Chance to Dodge Spell Hits is {1}%", "壓抑法術傷害率詞綴以 {0}% 它們的值套用至躲避法術擊中率 最大躲避法術擊中率為 {1}%"],
  ["Cannot Recover Energy Shield to above Armour\n{0}% of Physical Damage prevented from Hits Recently is Regenerated as Energy Shield per second", "能量護盾不能回復超過護甲 近期被防止擊中的 {0}% 總物理傷害，以每秒回復為能量護盾"],
  ["{0}% chance to gain a Frenzy Charge when you Block Attack Damage", "當你格擋攻擊傷害時，有 {0}% 機率獲得 1 顆狂怒球"],
  ["Intelligence provides no inherent bonus to Energy Shield\n{0}% reduced Duration of Elemental Ailments on you per {1} Intelligence", "智慧不提供固有的能量護盾加成 每 {1} 點智慧減少 {0}% 你身上元素異常狀態的持續時間"],
  ["Gain a Power Charge after Spending a total of {0} Mana", "總消耗 {0} 點魔力時獲得 1 顆暴擊球"],
  ["Take {0}% less Damage over Time if you've started taking Damage over Time in the past second\n{1}% more Duration of Ailments on you", "若你在過去 1 秒開始受到持續傷害，承受 {0}% 更少持續傷害。 {1}% 更多你身上異常狀態的持續時間"],
  ["{0}% more Attack Damage if Accuracy Rating is higher than Maximum Life\nNever deal Critical Strikes", "若命中值高於最大生命，有 {0}% 更多攻擊傷害 不會造成暴擊"],
  ["You can inflict an additional Ignite on each Enemy\nBase Ignite Duration is {0} second\n{1}% less Damage with Ignite\nCannot deal non-Fire Damage", "你可以為每一敵人額外施加一個點燃 基礎點燃持續時間為{0}秒 點燃造成 {1}% 更少傷害 無法造成非火焰傷害"],
  ["{0}% chance to gain a Power Charge when you Block Spell Damage", "當你格擋法術傷害，有 {0}% 機率獲得 1 顆暴擊球"],
  ["You can't deal Damage with Skills yourself\n+{0} to maximum number of Summoned Totems", "你的技能不能造成傷害 +{0} 召喚圖騰的最大上限"],
  ["Spend Energy Shield before Mana for Skill Mana Costs\nEnergy Shield protects Mana instead of Life\n{0}% less Energy Shield Recharge Rate", "優先使用能量護盾代替魔力消耗 能量護盾從生命護盾變成魔力護盾 {0}% 更少能量護盾充能速度"],
  ["Removes all mana\n{0}% more maximum Life\nSkills Cost Life instead of Mana\nSkills Reserve Life instead of Mana", "移除全部魔力 {0}% 更多最大生命 技能消耗生命而不是魔力 技能保留生命而不是魔力"],
  ["You can inflict Bleeding on an Enemy up to {0} times", "你可以对 1 个敌人造成最多 {0} 次流血"],
  ["{0}% chance to double Stun Duration", "有 {0}% 的几率使晕眩时间延长 1 倍", "有 {0}% 機率增加暈眩時間 1 倍"],
  ["If you've Consumed a corpse Recently, you and your Minions have {0}% increased Area of Effect", "若你近期内有吞噬 1 个灵柩，你和你的召唤生物的效果区域提高 {0}%"],
  ["Attacks fire an additional Projectile", "攻击可以额外发射 1 个投射物"],
  ["Auras from your Skills grant {0}% increased Attack and Cast Speed to you and Allies", "你技能的光环可使你和周围友军的攻击和施法速度加快 {0}%"],
  ["+{0} Ring Slot", "+{0} 戒指栏"],
  ["+{0} metres to Melee Strike Range with Swords", "剑类近战打击范围 +{0} 米", "使用劍時，+{0} 米近戰打擊距離"],
  ["+{0} to Accuracy Rating with Axes", "斧类攻击 +{0} 点命中值", "使用斧類武器時 +{0} 點命中"],
  ["+{0} to Accuracy Rating with Swords", "剑类攻击 +{0} 点命中值", "使用劍類武器時 +{0} 點命中"],
  ["+{0} to Level of all Link Skill Gems", "所有羁绊技能宝石等级提高 +{0}", "全部連結技能寶石等級 +{0}"],
  ["+{0} to Maximum Power Charges and Maximum Endurance Charges", "+{0} 最大暴擊球和耐力球數量"],
  ["+{0} to Maximum Rage", "增加+{0}最大怒氣"],
  ["+{0} to maximum Energy Shield per {1} Evasion Rating on Equipped Body Armour", "装备胸甲的每 {1} 闪避值使能量护盾上限 +{0}", "裝備的胸甲每 {1} 點閃避值 +{0} 最大能量護盾"],
  ["+{0} to maximum Valour", "胆魄上限 +{0}", "+{0} 最大勇氣"],
  ["+{0} to maximum number of Summoned Totems", "召唤图腾数量上限 +{0}"],
  ["+{0}% Chance to Block Attack Damage while Dual Wielding or holding a Shield", "雙持或持盾 +{0}% 攻擊傷害格擋率"],
  ["+{0}% Chance to Block Spell Damage for each {1}% Overcapped Chance to Block Attack Damage", "法术伤害格挡率按照每 {1}% 超量的攻击伤害格挡率 +{0}%"],
  ["+{0}% Chance to Suppress Spell Damage per {1} Dexterity", "法术伤害压制率按照每 {1} 点敏捷 +{0}%"],
  ["+{0}% chance to Block Spell Damage while holding a Staff or Shield", "持長杖或盾牌時，+{0}% 法術傷害格擋率"],
  ["+{0}% chance to Suppress Spell Damage if you've Hit an Enemy Recently", "法术伤害压制率在你近期内击中过敌人的情况下 +{0}%", "若你近期有擊中敵人，+{0}% 壓抑法術傷害率"],
  ["+{0}% chance to Suppress Spell Damage while on Full Energy Shield", "法术伤害压制率在能量护盾全满时 +{0}%", "滿能量護盾時，+{0}% 壓抑法術傷害率"],
  ["+{0}% chance to Suppress Spell Damage while on Full Life", "法术伤害压制率在满血时 +{0}%", "滿血時，+{0}% 壓抑法術傷害率"],
  ["+{0}% to Attack Critical Strike Multiplier while Dual Wielding", "双持武器时， +{0}% 攻击暴击伤害加成", "雙持時 +{0}% 攻擊暴擊加成"],
  ["+{0}% to Brand Critical Strike Multiplier", "+{0}% 烙印暴击伤害加成", "+{0}% 烙印暴擊加成"],
  ["+{0}% to Critical Strike Multiplier against Bleeding Enemies", "对流血敌人的暴击伤害加成提高 +{0}%", "對流血中的敵人增加 +{0}% 暴擊加成"],
  ["+{0}% to Critical Strike Multiplier against Enemies that are not on Low Life", "對非貧血的敵人 +{0}% 暴擊加成"],
  ["+{0}% to Critical Strike Multiplier against Enemies that are on Low Life", "对低血状态敌人的暴击伤害加成 +{0}%", "對貧血的敵人 +{0}% 暴擊加成"],
  ["+{0}% to Critical Strike Multiplier per Enemy within {1} metres, up to +{2}%", "{1} 米内每有一名敌人，暴击伤害加成 +{0}%，最多 +{2}%", "{1} 公尺內的每個敵人 +{0}% 暴擊加成，最多 +{2}%"],
  ["+{0}% to Critical Strike Multiplier with Traps", "+{0}% 陷阱暴击伤害加成", "+{0}% 陷阱暴擊加成"],
  ["+{0}% to Damage Over Time Multiplier with Spell Skills", "+{0}% 法術技能的持續傷害加成"],
  ["+{0}% to Damage over Time Multiplier for Ailments from Critical Strikes", "暴击造成异常状态时，+{0}% 持续伤害加成", "來自暴擊的異常狀態 +{0}% 持續傷害加成"],
  ["+{0}% to all Elemental Resistances if you have an Equipped Helmet with no Socketed Gems", "若装备的头盔没有镶嵌宝石，+{0}% 所有元素抗性"],
  ["-{0} to maximum number of Summoned Totems", "召唤图腾的上限 -{0}"],
  ["-{0}% to all Resistances for each Corrupted Item Equipped", "所有抗性都按照每件已装备的腐化物品 -{0}%", "每件裝備的已汙染物品 -{0}% 全部抗性"],
  ["-{0}% to maximum Chance to Block Attack Damage", "攻击伤害格挡率上限 -{0}%"],
  ["-{0}% to maximum Chance to Block Spell Damage", "法术伤害格挡率上限 -{0}%"],
  ["Action Speed cannot be modified to below Base Value if you have Equipped Boots with no Socketed Gems", "若已装备的鞋子上没有镶嵌宝石，则行动速度无法被减速至基础值以下"],
  ["Ailments never count as being from Critical Strikes", "暴击造成的异常状态不在其内"],
  ["All Damage can Ignite", "所有伤害均可点燃", "所有傷害可以造成點燃"],
  ["All Damage can Shock", "所有伤害均可感电", "所有傷害可以造成感電"],
  ["All Damage from Hits can Poison", "所有击中伤害都可以造成中毒状态", "全部來自擊中的傷害可以造成中毒"],
  ["Allies within {0} metres count as having Fortification equal to yours", "{0} 米内的友军视为拥有与你相同的护体层数", "{0} 公尺內的友方視為獲得等同於你擁有的護體"],
  ["Arcane Surge also grants {0}% more Spell Damage to you", "秘术增强也会使你的法术伤害总增 {0}%", "秘能波動同時會賦予你{0}%更多法術傷害"],
  ["Attack Damage Penetrates {0}% of Enemy Elemental Resistances", "攻击伤害穿透敌人 {0}% 的元素抗性", "攻擊傷害穿透 {0}% 敵人的元素抗性"],
  ["Attack Skills Cost Life instead of {0}% of Mana Cost", "攻击技能消耗魔力的 {0}% 改为消耗生命", "攻擊技能 {0}% 的魔力消耗，改為消耗生命"],
  ["Attack Skills deal {0}% increased Damage while Dual Wielding", "雙持時攻擊技能增加 {0}% 傷害"],
  ["Attack Skills deal {0}% increased Damage with Ailments while Dual Wielding", "双持时，攻击技能造成的异常状态伤害提高 {0}%", "雙持武器時攻擊技能增加 {0}% 異常狀態傷害"],
  ["Attack Skills have +{0} to maximum number of Summoned Ballista Totems", "攻击技能获得 +{0} 召唤弩炮图腾数量上限", "攻擊技能使召喚砲塔圖騰最大數量 +{0}"],
  ["Attacks have {0}% chance to Ignite", "火焰傷害的攻擊有 {0}% 機率點燃敵人"],
  ["Attacks with Melee Weapons deal {0}% increased Damage with Ailments", "近战武器攻击造成的异常状态伤害提高 {0}%", "使用近戰武器攻擊增加 {0}% 異常狀態傷害"],
  ["Attacks with One Handed Melee Weapons deal {0}% increased Damage with Ailments", "使用單手近戰武器攻擊增加 {0}% 異常狀態傷害"],
  ["Attacks with One Handed Weapons deal {0}% increased Damage with Ailments", "单手武器攻击造成的异常状态伤害提高 {0}%", "使用單手武器攻擊增加 {0}% 異常狀態傷害"],
  ["Attacks with Two Handed Melee Weapons deal {0}% increased Damage with Ailments", "使用雙手近戰武器攻擊增加 {0}% 異常狀態傷害"],
  ["Attacks with Two Handed Melee Weapons deal {0}% increased Damage with Hits and Ailments", "双手近战武器攻击造成的击中和异常状态伤害提高 {0}%", "使用雙手近戰武器攻擊增加 {0}% 擊中和異常狀態傷害"],
  ["Banner Skills have {0}% increased Area of Effect", "旗帜技能的效果范围扩大 {0}%", "鬥旗技能增加 {0}% 範圍效果"],
  ["Banner Skills have {0}% increased Aura Effect", "鬥旗技能增加 {0}% 光環效果"],
  ["Banners also grant +{0}% to all Elemental Resistances to you and Allies", "旗帜使你和友军的所有元素抗性 +{0}%", "鬥旗也會使你和友方獲得 +{0}% 全部元素抗性"],
  ["Base Critical Strike Chance for Attacks with Weapons is {0}%", "基础武器暴击率为 {0}%", "此武器攻擊的基礎暴擊率為 {0}%"],
  ["Base Ignite Duration is {0} second", "基础点燃持续时间为{0}秒"],
  ["Bleeding you inflict is Aggravated", "你造成的流血为恶性", "你造成的流血為加劇"],
  ["Brand Recall has {0}% increased Cooldown Recovery Rate", "烙印召回冷却回复速度加快 {0}%", "烙印呼喚增加 {0}% 冷卻時間恢復率"],
  ["Brand Skills have {0}% increased Duration", "烙印技能的持续时间延长 {0}%", "烙印技能增加 {0}% 持續時間"],
  ["Brands have {0}% more Activation Frequency if {1}% of Attached Duration expired", "若附着持续时间耗减了 {1}%，则烙印激活频率总增 {0}%", "若烙印附著持續時間過去 {1}%，烙印有 {0}% 更多啟動頻率"],
  ["Can have up to {0} additional Remote Mines placed at a time", "同时可以放置最多 {0} 个额外的遥控地雷", "同時最多可以有 {0} 個額外已放置的遙控地雷"],
  ["Can have up to {0} additional Traps placed at a time", "同时可以放置最多 {0} 个额外陷阱", "同時最多可以放置 {0} 個額外陷阱"],
  ["Cannot Be Stunned while you have Energy Shield", "你有能量护盾时不能被眩晕", "當你有能量護盾時不能被暈眩"],
  ["Cannot Evade enemy Attacks", "无法闪避敌人攻击"],
  ["Cannot Recharge Energy Shield", "能量护盾不能充能"],
  ["Cannot Recover Energy Shield to above Armour", "回复能量护盾不能超过护甲"],
  ["Cannot Recover Energy Shield to above Evasion Rating", "恢复的能量护盾不能超过闪避值"],
  ["Cannot Recover Life other than from Leech", "无法通过非偷取途径回复生命"],
  ["Cannot be Stunned", "免疫晕眩"],
  ["Cannot be Stunned if you have an Equipped Helmet with no Socketed Gems", "若已装备的头盔没有镶嵌宝石，则免疫晕眩"],
  ["Cannot be Stunned while Leeching", "生命偷取时免疫晕眩", "生命偷取時不能被暈眩"],
  ["Cannot deal non-Cold Damage", "无法造成非冰冷伤害"],
  ["Cannot deal non-Fire Damage", "无法造成非火焰伤害"],
  ["Cannot deal non-Lightning Damage", "无法造成非闪电伤害"],
  ["Cannot take Reflected Elemental Damage", "不会承受反射的元素伤害", "不會承受反射的元素傷害"],
  ["Chance to Block Attack Damage is doubled", "攻击格挡率翻倍"],
  ["Chance to Block Attack or Spell Damage is Lucky if you've Blocked Recently", "若近期格挡过，格挡攻击或法术伤害的几率特别幸运", "若你近期有格擋，攻擊或法術傷害格擋率變為幸運"],
  ["Chance to Block Spell Damage is doubled", "法术格挡率翻倍"],
  ["Consecrated Ground you create applies {0}% increased Damage taken to Enemies", "你创造的奉献地面可以使敌人受到的伤害提高 {0}%", "你製造的奉獻地面使敵人增加 {0}% 承受傷害"],
  ["Consecrated Ground you create grants {0}% increased Accuracy Rating to you and Allies", "你创造的奉献地面使你和友军的命中值提高 {0}%", "你創造的奉獻地面會增加{0}%你和友方的命中值"],
  ["Create Profane Ground instead of Consecrated Ground", "创造渎神地面来代替奉献地面"],
  ["Critical Strikes do not deal extra Damage", "暴击不造成额外伤害"],
  ["Critical Strikes ignore Enemy Monster Elemental Resistances", "造成暴擊時無視敵人的元素抗性"],
  ["Crush Enemies for {0} seconds when you Hit them while they are on Full Life", "你击中满血的敌人时碾压敌人 {0} 秒", "當敵人滿血時，你擊中時壓碎他們 {0} 秒"],
  ["Curses are inflicted on you instead of Linked targets", "对羁绊目标造成的诅咒改为由你承受", "對你造成詛咒，而不是連結的目標"],
  ["Damage of Enemies Hitting you is Unlucky", "敌人对你的击中伤害不幸", "敵人擊中你的傷害很不幸"],
  ["Damage over Time Multiplier for Ailments is equal to Critical Strike Multiplier", "异常状态的持续伤害加成等同于暴击加成"],
  ["Damage with Hits is Unlucky", "击中伤害特别不幸", "擊中的傷害很不幸"],
  ["Deal no Non-Fire Damage", "只能造成火焰伤害"],
  ["Deal up to {0}% more Melee Damage to Enemies, based on proximity", "基于距离对敌人的总近战伤害最多总增 {0}%", "根據敵人離多近，造成至少 {0}% 更多近戰傷害"],
  ["Deal {0}% more Damage with Hits and Ailments to Rare and Unique Enemies for each second they've ever been in your Presence, up to a maximum of {1}%", "稀有和传奇怪物每在场一秒，对其造成的击中和异常状态伤害总增 {0}%，最多 {1}%"],
  ["Deal {0}% more Damage with Hits and Ailments to Rare and Unique Enemies for every {1} seconds they've ever been in your Presence, up to a maximum of {2}%", "稀有和传奇怪物每在场 {1} 秒，对其造成的击中和异常状态伤害总增 {0}%，最多 {2}%", "稀有或傳奇敵人每出現在你視線內 {1} 秒，對它們造成 {0}% 更多擊中和異常狀態傷害，最多 {2}%"],
  ["Defences from Equipped Body Armour are doubled if it has no Socketed Gems", "若装备的胸甲没有镶嵌宝石，其防御翻倍"],
  ["Dexterity provides no inherent bonus to Evasion Rating", "敏捷不给闪避值提供属性加成"],
  ["Each Totem applies {0}% increased Damage taken to Enemies within {1} metres", "每个图腾使 {1} 米内的敌人承受的伤害提高 {0}%", "每個圖騰對其 {1} 公尺內的敵人增加 {0}% 承受傷害"],
  ["Effects that interact with Mana Burn interact with Weeping Wounds instead", "与魔力燃烧互动的效果改为对泣血创伤生效"],
  ["Elemental Ailments cannot be inflicted on you if you have an Equipped Body Armour with no Socketed Gems", "若已装备的胸甲没有镶嵌宝石，则免疫元素异常状态"],
  ["Enemies Chilled by your Hits have Cold Damage taken increased by Chill Effect", "受到你击中而冰缓的敌人会根据冰缓效果增加承受伤害"],
  ["Enemies Cursed by you have {0}% reduced Life Regeneration Rate", "被你诅咒的敌人生命再生速度降低 {0}%", "被你詛咒的敵人減少 {0}% 生命回復率"],
  ["Enemies Ignited or Chilled by you have -{0}% to Elemental Resistances", "被你点燃或冰缓的敌人的元素抗性 -{0}%", "被你點燃或冰緩的敵人 -{0}% 元素抗性"],
  ["Enemies Pacified by you take {0}% increased Damage", "被你止心的敌人受到的伤害提高 {0}%"],
  ["Enemies Poisoned by you have -{0}% to Chaos Resistance", "因你而中毒的敌人 -{0}% 混沌抗性", "被你中毒影響的敵人 -{0}% 混沌抗性"],
  ["Enemies Taunted by you cannot Evade Attacks", "被你嘲讽的敌人无法闪避攻击", "被你嘲諷的敵人不能閃避攻擊"],
  ["Enemies in your Chilling Areas have Cold Damage taken increased by Chill Effect", "位於你冰缓区域内的敌人会根据冰缓效果增加承受伤害"],
  ["Enemies near corpses you Spawned Recently are Chilled and Shocked", "敌人若位于你近期所生成的灵柩周围，则使其受到冰缓和感电", "敵人靠近你近期產生的屍體被冰緩和感電"],
  ["Enemies permanently take {0}% increased Damage for each second they've ever been Chilled by you, up to a maximum of {1}%", "敌人每受一秒你造成的冰缓影响，其受到的伤害永久提高 {0}%，最多 {1}%", "敵人根據被你冰緩的秒數，永久增加承受 {0}% 傷害，最多 {1}%"],
  ["Enemies take {0}% increased Damage for each of your Brands Attached to them", "你每使敌人附着一种烙印，它们受到的伤害便提高 {0}%", "每個你附著敵人身上的烙印，增加 {0}% 他們承受傷害"],
  ["Enemies within {0} metres are Covered in Ash if you haven't moved in the past {1} seconds", "若过去 {1} 秒内你没有移动，{0} 米内的敌人被灰烬缠身", "若過去 {1} 秒你沒有移動， {0} 公尺內的敵人被餘燼纏身"],
  ["Enemies you or your Totems Kill have {0}% chance to Explode, dealing {1}% of their maximum Life as Fire Damage", "被你或你的图腾击败的敌人有 {0}% 的几率爆炸，造成其生命上限 {1}% 的火焰伤害", "你或你圖騰擊殺的敵人有 {0}% 機率爆炸，造成 {1}% 它們最大生命的火焰傷害"],
  ["Energy Shield protects Mana instead of Life", "能量护盾保护魔力而非生命"],
  ["Every Rage also grants {0}% increased Attack Speed", "每一点怒火还会使攻击速度加快 {0}%", "每層盛怒增加 {0}% 攻擊速度"],
  ["Every {0} seconds, gain a Ghost Shroud, up to a maximum of {1}", "每 {0} 秒获得一层鬼影缠身，最多 {1} 层"],
  ["Every {0} seconds, gain {1}% of Physical Damage as Extra Fire Damage for {2} seconds", "每 {0} 秒，在 {2} 秒内获得等同于物理伤害 {1}% 的额外火焰伤害"],
  ["Exposure inflicted this way applies -{0}% to Resistances", "通过这种方式施加的元素曝露使其抗性 -{0}%"],
  ["Exposure you inflict applies an extra -{0}% to the affected Resistance", "你施加的曝露效果会使受影响的抗性额外 -{0}%", "你造成的曝曬使對應抗性額外 -{0}%"],
  ["Gain Arcane Surge when you or your Totems Hit an Enemy with a Spell", "當你或你的圖騰使用法術擊中敵人時獲得秘能波動"],
  ["Gain {0} Mana per Enemy Hit with Attacks if you've used a Mana Flask in the past {1} seconds", "魔力在你过去 {1} 秒内使用过魔力药剂的情况下，按照每个被攻击击中的敌人获得 {0} 点", "若過去 {1} 秒你有使用魔力藥劑，每次敵人攻擊擊中獲得 {0} 魔力"],
  ["Gain {0} Rage on Hit with Axes", "斧类击中时获得 {0} 点怒火", "以斧擊中時獲得 {0} 層盛怒"],
  ["Gain {0} Rage on Hit with Retaliation Skills", "反击技能击中时获得 {0} 点怒火", "以復仇技能擊中時獲得 {0} 層盛怒"],
  ["Gain {0} Rage when Hit by an Enemy", "被敵人擊中時獲得 {0} 層盛怒"],
  ["Gain {0}% Chance to Block from Equipped Shield instead of the Shield's value", "装备盾牌的格挡几率为 {0}%，不使用盾牌的数值", "從裝備的盾牌獲得 {0}% 格擋率，而不是盾牌的數值"],
  ["Gain {0}% increased Attack Speed for {1} seconds when you Kill a Rare or Unique Enemy", "击败稀有或者传奇敌人使攻击速度加快 {0}%，持续 {1} 秒", "當你擊殺稀有或傳奇敵人時，增加 {0}% 攻擊速度，持續 {1} 秒"],
  ["Gain {0}% increased Movement Speed for {1} seconds when you Kill an Enemy", "击败敌人使移动速度加快 {0}%，持续 {1} 秒", "當你擊殺敵人時，增加 {0}% 移動速度，持續 {1} 秒"],
  ["Gain {0}% of Wand Physical Damage as Extra Lightning Damage", "获得额外闪电伤害， 其数值等同于法杖物理伤害的 {0}%", "獲得等同 {0}% 法杖物理傷害的額外閃電傷害"],
  ["Gain {0}% of Weapon Physical Damage as Extra Damage of a random Element", "获得等同武器物理伤害 {0}% 的随机一种额外火焰，冰霜，或者闪电伤害", "獲得 {0}% 武器物理傷害的額外一種元素傷害"],
  ["Grace has {0}% increased Aura Effect while at Minimum Frenzy Charges", "达到狂怒球下限时，优雅的光环效果提高 {0}%"],
  ["Grants Embrace Madness", "赋予【拥抱疯狂】技能"],
  ["Grants Level {0} Affliction", "获得 {0} 级折磨技能"],
  ["Grants Level {0} Assassin's Mark", "获得 {0} 级暗影印记技能", "賦予等級 {0} 的刺客印記"],
  ["Grants Level {0} Barkskin", "获得 {0} 级树肤术技能"],
  ["Grants Level {0} Envy", "賦予等級 {0} 的忌妒"],
  ["Grants Level {0} Lightning Bolt", "获得 {0} 级闪电技能", "賦予等級 {0} 的雷擊"],
  ["Grants Level {0} Misty Reflection", "获得 {0} 级迷雾倒影技能"],
  ["Grants Level {0} Pacify", "获得 {0} 级宁心技能"],
  ["Grants Level {0} Ravenous", "获得 {0} 级贪噬技能"],
  ["Grants Level {0} Starfall", "获得 {0} 级星辰坠落技能", "賦予等級 {0} 的星空殞落"],
  ["Grants Level {0} Summon Bone Feeders", "赋予等级 {0}【召唤噬骨虫】技能"],
  ["Grants Level {0} Summon Dark Effigy", "获得 {0} 级召唤黑暗塑像技能"],
  ["Grants Level {0} Summon Elemental Relic", "获得 {0} 级召唤元素遗物技能", "賦予等級 {0} 的召喚元素聖物"],
  ["Grants Level {0} Summon Sentinel of Radiance", "获得 {0} 级召唤光辉哨兵技能", "賦予等級 {0} 的召喚光輝護衛"],
  ["Grants Level {0} Summon Spectral Tiger", "获得 {0} 级召唤幽虎技能"],
  ["Grants Level {0} Summon Triggerbots", "获得 {0} 级召唤触发机器人技能", "賦予等級 {0} 的召喚誘餌機械"],
  ["Grants Level {0} Surging Torrent", "获得 {0} 级激流奔涌技能"],
  ["Grants Level {0} Unbound Avatar", "获得 {0} 级不羁化身技能", "賦予等級 {0} 的無縛化身"],
  ["Grants Level {0} Ward Shatter", "获得 {0} 级结界爆破技能"],
  ["Grants Primal Aegis", "获得原能护盾技能", "賦予始祖聖盾"],
  ["Grants {0} Passive Skill Points", "獲得 {0} 點天賦點數"],
  ["Guard Skills have {0}% increased Cooldown Recovery Rate", "防卫技能的冷却回复速度加快 {0}%", "守護技能增加 {0}% 冷卻時間恢復率"],
  ["Guard Skills have {0}% increased Duration", "防卫技能的持续时间延长 {0}%", "守衛技能增加 {0}% 持續時間"],
  ["Hatred has {0}% increased Aura Effect while at maximum Frenzy Charges", "满狂怒球状态下，憎恨的光环效果提高 {0}%"],
  ["Herald Skills have {0}% increased Area of Effect", "捷技能的效果区域扩大 {0}%", "捷技能增加 {0}% 範圍效果"],
  ["Herald Skills have {0}% more Buff Effect for every {1}% of Maximum Mana they Reserve", "捷技能每保留 {1}% 最大魔力，其增益效果总增 {0}%"],
  ["Hits always Ignite", "你的击中始终具有点燃效果", "你的擊中必定點燃"],
  ["Hits always Shock", "你的击中始终具有感电效果", "你的擊中必定感電"],
  ["Hits that deal Elemental Damage remove Exposure to those Elements and inflict Exposure to other Elements", "元素伤害击中时移除该种元素曝露，并施加其它元素曝露"],
  ["If Amethyst Flask Charges are consumed, {0}% of Physical Damage as Extra Chaos Damage", "如果消耗紫晶药剂充能次数，造成相当于物理伤害 {0}% 的额外混沌伤害", "若消耗紫晶藥劑充能，有 {0}% 物理傷害的額外混沌傷害"],
  ["If Bismuth Flask Charges are consumed, Penetrate {0}% Elemental Resistances", "如果消耗灰岩药剂充能次数，穿透 {0}% 的元素抗性", "若消耗灰岩藥劑充能，穿透 {0}% 元素抗性"],
  ["If Diamond Flask Charges are consumed, +{0}% to Critical Strike Multiplier", "如果消耗宝钻药剂充能次数，暴击伤害加成 +{0}%", "如果消耗了寶鑽藥劑充能，+{0}%暴擊傷害加成"],
  ["If you've Attacked Recently, you and Allies within {0} metres have +{1}% Chance to Block Attack Damage", "近期内你若使用过攻击，你与 {0} 米内的友军攻击伤害格挡几率 +{1}%", "若你近期有攻擊，你和 {0} 公尺內的友方 +{1}% 攻擊傷害格擋率"],
  ["If you've Cast a Spell Recently, you and Allies within {0} metres have +{1}% Chance to Block Spell Damage", "近期内你若施放过法术，你与 {0} 米内的友军法术伤害格挡几率 +{1}%", "若你近期有施放法術，你和 {0} 公尺內的友方 +{1}% 法術傷害格擋率"],
  ["If you've Consumed a corpse Recently, you and your Minions have {0}% increased Area of Effect", "若你近期有消耗屍體，你和你的召喚物增加 {0}% 範圍效果"],
  ["If you've Impaled an Enemy Recently, you and Allies within {0} metres have +{1} to Armour", "若你近期内穿刺过敌人，你和 {0} 米内的友军 +{1} 护甲", "若你近期有穿刺敵人，你和 {0} 公尺內的友方 +{1} 護甲"],
  ["Immune to Ignite and Shock", "免疫点燃和感电", "免疫點燃和感電"],
  ["Impales you inflict last {0} additional Hit", "你施加的穿刺效果持续 {0} 次额外击中", "你造成的穿刺持續額外 {0} 次擊中"],
  ["Increases and Reductions to Minion Damage also affect you", "召唤生物伤害提高或降低，将同样套用于自身"],
  ["Inherent Bonuses from Dual Wielding are doubled", "双持的固有加成翻倍"],
  ["Inherent loss of Rage is {0}% slower", "失去固有的盛怒比平常慢 {0}%"],
  ["Intelligence provides no inherent bonus to Energy Shield", "智慧不给能量护盾提供属性加成"],
  ["Leech Energy Shield instead of Life", "生命偷取改为能量护盾偷取"],
  ["Life Flasks gain {0} Charges when you Suppress Spell Damage", "生命药剂在你压制法术伤害时获得 {0} 次充能", "當你壓抑法術傷害時，生命藥劑獲得 {0} 充能"],
  ["Life Leech from Melee Damage is Instant", "近战伤害的生命偷取立即生效"],
  ["Life Regeneration is applied to Energy Shield instead", "生命再生改为能量护盾再生", "生命回復套用到能量護盾上"],
  ["Link Skills have {0}% increased Buff Effect", "羁绊技能的增益效果提高 {0}%", "連結技能增加 {0}% 增益效果"],
  ["Link Skills have {0}% increased Skill Effect Duration", "羁绊技能的技能效果持续时间延长 {0}%", "連結技能增加 {0}% 技能效果持續時間"],
  ["Lose {0}% of Life per second per Rage while you are not losing Rage", "不损失怒火时，每一点怒火就会每秒失去 {0}% 生命", "當你沒有失去盛怒時，每層盛怒每秒失去 {0}% 生命"],
  ["Mace or Sceptre Attacks deal {0}% increased Damage with Ailments", "錘或權杖增加 {0}% 異常狀態傷害"],
  ["Mark Skills Cost no Mana", "咒印技能不消耗魔力", "印記技能不消耗魔力"],
  ["Marked Enemy has {0}% reduced Accuracy Rating", "被标记的敌人的命中值降低 {0}%", "被印記的敵人減少 {0}% 命中值"],
  ["Marked Enemy takes {0}% increased Damage", "被标记的敌人受到的伤害提高 {0}%", "被印記的敵人增加 {0}% 承受傷害"],
  ["Maximum Chance to Dodge Spell Hits is {0}%", "躲避法术击中的上限为 {0}%"],
  ["Maximum Damage Reduction for any Damage Type is {0}%", "任何伤害类型的最大伤害减免为 {0}%"],
  ["Maximum Energy Shield is increased by Chance to Block Spell Damage", "法术伤害格挡几率提高能量护盾上限", "最大能量護盾會因為格擋法術傷害機率而增加"],
  ["Maximum number of Raised Spectres is {0}", "复苏的灵体最大数量为 {0}"],
  ["Maximum total Energy Shield Recovery per second from Leech is doubled", "偷取的每秒总能量护盾恢复量上限翻倍"],
  ["Melee Skills have {0}% increased Area of Effect", "近战技能的范围扩大 {0}%", "近戰技能增加 {0}% 範圍效果"],
  ["Melee Strike Skills deal Splash Damage to surrounding targets", "近戰打擊技能對目標附近造成擴散傷害"],
  ["Mine Damage Penetrates {0}% Elemental Resistances", "地雷伤害可以穿透 {0}% 元素抗性", "地雷傷害穿透 {0}% 元素抗性"],
  ["Mines Hinder Enemies within {0} metres for {1} seconds when they Land", "地雷落地时会干扰 {0} 米内的敌人，持续 {1} 秒", "當地雷落地時，阻礙 {0} 公尺內的敵人 {1} 秒"],
  ["Minions Explode when reduced to Low Life, dealing {0}% of their Life as Fire Damage to surrounding Enemies", "召唤生物在低血时会爆炸，对周围敌人造成自身生命 {0}% 的火焰伤害", "召喚物瀕死時爆炸，對附近敵人造成 {0}% 最大生命的火焰傷害"],
  ["Minions deal {0}% increased Damage if you have Warcried Recently", "若你近期使用了战吼，召唤物造成的伤害提高 {0}%"],
  ["Minions deal {0}% more Damage while they are on Low Life", "召唤生物处于濒血状态时造成的伤害总增 {0}%"],
  ["Minions gain {0}% of Maximum Life as Extra Maximum Energy Shield", "召唤生物获得等同 {0}% 最大生命的额外能量护盾", "召喚物獲得 {0}% 最大生命的額外最大能量護盾"],
  ["Minions have Unholy Might", "召唤生物拥有不洁之力", "召喚物有不潔之力"],
  ["Modifiers to Chance to Suppress Spell Damage instead apply to Chance to Dodge Spell Hits at {0}% of their value", "法术伤害压制率词缀改为有躲避法术击中率，其数值等于原有的 {0}%"],
  ["Nearby Chilled Enemies deal {0}% reduced Damage with Hits", "周围被冰缓敌人打出的击中伤害降低 {0}%", "附近被冰緩的敵人減少 {0}% 擊中傷害"],
  ["Nearby Enemies deal {0}% less Elemental Damage", "周围敌人造成的元素伤害总降 {0}%"],
  ["Nearby Enemies have -{0}% to Chaos Resistance", "附近敵人 -{0}% 混沌抗性"],
  ["Nearby Enemies have -{0}% to Cold Resistance", "附近敵人 -{0}% 冰冷抗性"],
  ["Nearby Enemies have -{0}% to Critical Strike Multiplier", "周围敌人获得 -{0}% 暴击伤害加成", "附近敵人 -{0}% 暴擊加成"],
  ["Nearby Enemies have {0}% reduced Cooldown Recovery Rate", "附近敌人的冷却回复率降低 {0}%", "附近敵人減少 {0}% 冷卻時間恢復率"],
  ["Nearby Enemies have {0}% reduced Life Regeneration rate", "周围敌人的生命回复降低 {0}%", "附近敵人減少 {0}% 生命回復率"],
  ["Nearby Enemies take {0}% increased Elemental Damage", "周围敌人受到的元素伤害提高 {0}%", "附近敵人增加 {0}% 承受的元素傷害"],
  ["Nearby Enemy Monsters' Action Speed is at most {0}% of base value", "附近敌方怪物的行动速度最多达到基础值的{0}%", "附近敵人的行動速度最多為基礎值的 {0}%"],
  ["Nearby Hindered Enemies deal {0}% reduced Damage over Time", "周围被干扰的敌人的持续伤害降低 {0}%", "附近受阻礙的敵人減少 {0}% 持續傷害"],
  ["Never deal Critical Strikes", "无法造成暴击", "不能造成暴击"],
  ["Non-Critical Strikes Penetrate {0}% of Enemy Elemental Resistances", "非暴击伤害穿透敌人 {0}% 的元素抗性", "非暴擊穿透敵人 {0}% 的元素抗性"],
  ["Non-Critical Strikes cannot inflict Ailments", "非暴击无法造成异常状态"],
  ["Poison you inflict with Critical Strikes deals {0}% more Damage", "你暴击造成的中毒伤害总增 {0}%", "你暴擊造成的中毒造成 {0}% 更多傷害"],
  ["Poisons you inflict during any Flask Effect have {0}% chance to deal {1}% more Damage", "在药剂生效期间，你造成的中毒效果有 {0}% 的几率伤害总增 {1}%", "藥劑效果持續時間你造成中毒有 {0}% 機率造成 {1}% 更多傷害"],
  ["Prevent +{0}% of Suppressed Spell Damage while on Full Energy Shield", "能量护盾全满状态下防止+{0}%的被压制法术伤害", "滿能量護盾時，防止 +{0}% 壓抑法術傷害"],
  ["Profane Ground you create also affects you and your Allies, granting Chaotic Might", "你创造的亵渎地面也会影响你和友军，赋予混沌之力"],
  ["Profane Ground you create inflicts Malediction on Enemies", "你产生的渎神地面会对敌人施加恶语术"],
  ["Projectile Attack Hits deal up to {0}% more Damage to targets at the start of their movement, dealing less Damage to targets as the projectile travels farther", "投射物刚射出时攻击击中造成的伤害总增最多 {0}% ，随着射出距离越远，投射物造成伤害越少", "投射物攻擊擊中目標時，在起始位置造成最多 {0}% 更多傷害，隨著投射物飛行越遠對目標造成傷害減少"],
  ["Projectile Attack Skills have +{0}% to Critical Strike Multiplier", "投射物攻击技能的暴击伤害加成 +{0}%", "投射物攻擊技能 +{0}% 暴擊加成"],
  ["Projectiles deal {0}% increased Damage with Hits to targets at the start of their movement, reducing to {1}% as they travel farther", "投射物在飞行开始时击中目标的伤害提高 {0}%，并随飞行距离逐渐衰减为 {1}%", "投射物在起始位置擊中目標增加 {0}% 傷害， 隨著飛行越遠減少至 {1}%"],
  ["Projectiles gain Damage as they travel farther, dealing up to {0}% increased Damage with Hits to targets", "投射物的伤害随着飞行距离提升，击中目标时最多提高 {0}%", "投射物傷害隨著飛行距離而提升， 擊中目標時最多增加 {0}% 傷害"],
  ["Projectiles gain Damage as they travel farther, dealing up to {0}% more Damage with Hits and Ailments", "投射物的伤害随穿越的距离而提高，造成的击中和异常状态伤害最多提高 {0}%", "投射物傷害隨著飛行距離而提升， 最多造成 {0}% 更多擊中和異常狀態傷害"],
  ["Recover {0} Energy Shield when you Block Spell Damage", "能量护盾在你格挡法术伤害时恢复 {0} 点", "當你格擋法術傷害時，恢復 {0} 能量護盾"],
  ["Recover {0}% of Energy Shield on Kill for each different type of Mastery you have Allocated", "每配置一种不同类型的专精，击败敌人回复 {0}% 能量护盾", "每配置一種不同類型的專精，擊殺時恢復 {0}% 能量護盾"],
  ["Recover {0}% of Life on Kill for each different type of Mastery you have Allocated", "每配置一种不同类型的专精，击败敌人回复 {0}% 生命", "每配置一種不同類型的專精，擊殺時恢復 {0}% 生命"],
  ["Recover {0}% of Mana on Kill for each different type of Mastery you have Allocated", "每配置一种不同类型的专精，击败敌人回复 {0}% 魔力", "每配置一種不同類型的專精，擊殺時恢復 {0}% 魔力"],
  ["Regenerate {0} Mana per second", "每秒再生 {0} 魔力"],
  ["Regenerate {0}% of Life per Second for each Trap Triggered Recently, up to {1}% per second", "近期每个触发的陷阱使你每秒再生 {0}% 生命，最多 {1}%", "近期每個你被觸發的陷阱每秒回復 {0}% 生命，最多每秒 {1}%"],
  ["Regenerate {0}% of Life per Second if you've used a Life Flask in the past {1} seconds", "过去 {1} 秒内使用生命药剂使你每秒再生 {0}% 生命", "若過去 {1} 秒你有使用生命藥劑，每秒回復 {0}% 生命"],
  ["Regenerate {0}% of Life per second for each Mine Detonated Recently, up to {1}% per second", "近期每个引爆的地雷使你每秒再生 {0}% 生命，最多 {1}%", "近期每個你爆炸的地雷每秒回復 {0}% 生命，最多每秒 {1}%"],
  ["Regenerate {0}% of Life per second if you have Stunned an Enemy Recently", "若你近期内使敌人眩晕，则每秒再生 {0}% 生命", "若你近期有暈眩敵人，每秒回復 {0}% 生命"],
  ["Regenerate {0}% of Life per second per Fortification", "每层护体使你每秒再生 {0}% 生命", "每層護體，每秒回復 {0}% 生命"],
  ["Regenerate {0}% of Life per second while on Low Life", "貧血時每秒回復 {0}% 生命"],
  ["Regenerate {0}% of Mana per second for each Summoned Totem", "每个召唤的图腾使你每秒再生 {0}% 魔力", "每個召喚的圖騰每秒回復 {0}% 魔力"],
  ["Regenerate {0}% of Mana per second if you've inflicted Exposure Recently", "近期造成曝露使你每秒再生 {0}% 魔力"],
  ["Removes all Mana", "移除所有魔力"],
  ["Retaliation Skills become Usable for {0}% longer", "反击技能可用的持续时间延长 {0}%", "復仇技能變為可使用的持續時間增加 {0}%"],
  ["Retaliation Skills have {0}% increased Area of Effect", "反击技能的效果范围扩大 {0}%", "復仇技能增加 {0}% 效果範圍"],
  ["Retaliation Skills have {0}% increased Cooldown Recovery Rate", "反击技能的冷却回复速度提高 {0}%", "復仇技能增加 {0}% 冷卻時間恢復率"],
  ["Retaliation Skills have {0}% increased Speed", "反击技能的速度加快 {0}%", "復仇技能增加 {0}% 速度"],
  ["Retaliation Skills have {0}% increased Stun Duration on Enemies", "反击技能对敌人造成的晕眩持续时间延长 {0}%", "復仇技能增加 {0}% 敵人暈眩時間"],
  ["Retaliation Skills have {0}% reduced Enemy Stun Threshold", "反击技能的敌人晕眩阈值降低 {0}%", "復仇技能減少 {0}% 敵人暈眩門檻"],
  ["Shocks from your Hits always increase Damage taken by at least {0}%", "你击中造成的感电效果始终使受到的伤害提高至少 {0}%", "你造成的感電一定會增加至少 {0}% 的承受傷害"],
  ["Skills Cost Life instead of Mana", "技能消耗生命而非魔力", "技能消耗的魔力改为消耗生命"],
  ["Skills Reserve Life instead of Mana", "保留生命而非魔力", "技能保留的魔力改为保留生命"],
  ["Skills Supported by Unleash have {0}% increased Seal gain frequency", "技能被释出辅助时，其封印获取频率提高 {0}%"],
  ["Skills from Equipped Body Armour are Supported by Level {0} Ancestral Call", "装备身体护甲的技能受 {0} 级先祖召唤辅助", "你胸甲上的技能被等級 {0} 的先祖怒嚎輔助"],
  ["Skills from Equipped Body Armour are Supported by Level {0} Fist of War", "装备身体护甲的技能受 {0} 级的战争铁拳辅助", "你胸甲上的技能被等級 {0} 的拳霸輔助"],
  ["Skills gain Added Chaos Damage equal to {0}% of Life Cost, if Life Cost is not higher than the maximum you could spend", "如果生命消耗不高于你能够消耗的最大值，技能附加相当于生命消耗 {0}% 的混沌伤害"],
  ["Skills that have dealt a Critical Strike in the past {0} seconds deal {1}% more Elemental Damage with Hits and Ailments", "在过去 {0} 秒内你造成暴击的技能造成的元素击中和异常状态伤害总增 {1}%"],
  ["Skills used by Mines deal {0}% increased Area Damage if you Detonated a Mine Recently", "若你近期内引爆过地雷，则地雷类技能造成的范围伤害提高 {0}%", "若你近期有引爆地雷，被地雷使用的技能增加 {0}% 範圍傷害"],
  ["Skills used by Mines have {0}% increased Area of Effect if you Detonated a Mine Recently", "若你近期内引爆过地雷，则地雷类技能的效果范围扩大 {0}%", "若你近期有引爆地雷，被地雷使用的技能增加 {0}% 範圍效果"],
  ["Skills used by Totems deal {0}% more Damage per maximum number of Summoned Totems", "图腾使用的技能造成的伤害按召唤图腾数量上限总增 {0}%"],
  ["Skills used by Totems have {0}% more Area of Effect per maximum number of Summoned Totems", "图腾使用的技能的效果区域按召唤图腾数量上限总增 {0}%"],
  ["Skills which Throw Traps have +{0} Cooldown Use", "投擲陷阱的技能 +{0} 冷卻使用次數"],
  ["Spell Critical Strike Chance Bifurcates", "法术暴击几率分岔", "法術暴擊率分岔"],
  ["Spell Skills have +{0}% to Damage over Time Multiplier for Poison", "法术技能 +{0}% 中毒持续伤害加成", "法術技能 +{0}% 中毒持續傷害加成"],
  ["Spells you cast yourself gain Added Physical Damage equal to {0}% of Life Cost, if Life Cost is not higher than the maximum you could spend", "如果生命消耗不高于你能够消耗的最大值，你自己施放的法术附加相当于生命消耗 {0}% 的物理伤害"],
  ["Spend Energy Shield before Mana for Skill Mana Costs", "消耗魔力的技能在消耗魔力前先消耗能量护盾"],
  ["Strength's Damage bonus applies to Projectile Attack Damage as well as Melee Damage", "力量的伤害加成作用于投射物攻击伤害和近战伤害", "力量的傷害加成套用至投射物攻擊傷害和近戰傷害"],
  ["Strength's Damage bonus applies to all Spell Damage as well", "力量可以给所有法术伤害提供伤害加成", "力量加成的傷害同時套用至全部法術"],
  ["Summoned Golems are Immune to Elemental Damage", "召唤的魔像免疫元素伤害", "召喚魔像免疫元素傷害"],
  ["Take no Extra Damage from Critical Strikes", "不会受到暴击所造成的额外暴击伤害"],
  ["Take no Extra Damage from Critical Strikes if you have Equipped Gloves with no Socketed Gems", "若已装备的手套没有镶嵌宝石，则免疫暴击的额外伤害"],
  ["Take {0}% less Damage over Time if you've started taking Damage over Time in the past second", "若你在过去一秒内开始受到持续伤害，则受到的持续伤害总降 {0}%"],
  ["Taunt on Hit", "击中时嘲讽敌人", "擊中時嘲諷"],
  ["Tincture Effects Linger on you for {0} seconds per Mana Burn on you when the Tincture was deactivated, up to a maximum of {1} seconds", "酊剂失效后，每层魔力燃烧使其效果在你身上持续 {0} 秒，最多 {1} 秒", "當萃取物停用時，你身上的每層魔力灼燒使萃取物效果多留存 {0} 秒，最多 {1} 秒"],
  ["Tincture Effects also apply to Ranged Weapons", "酊剂效果也能对远程武器生效", "萃取物效果也會套用至遠程武器"],
  ["Tinctures applied to you have {0}% increased Effect per empty Flask Slot", "每个空的药水栏位使对你生效的酊剂效果提高 {0}%"],
  ["Tinctures applied to you have {0}% less Mana Burn rate", "对你生效的酊剂的魔力燃烧速度总降 {0}%", "套用在你身上的萃取物有 {0}% 更少魔力灼燒速度"],
  ["Tinctures applied to you have {0}% reduced Mana Burn rate", "对你生效的酊剂的魔力燃烧速度减慢 {0}%", "套用在你身上的萃取物減少 {0}% 魔力灼燒速度"],
  ["Tinctures inflict Weeping Wounds instead of Mana Burn", "酊剂造成泣血创伤，而非魔力燃烧"],
  ["Totems have {0}% additional Physical Damage Reduction", "图腾有 {0}% 额外物理伤害减免", "圖騰有 {0}% 額外物理傷害減免"],
  ["Totems have {0}% increased Movement Speed", "图腾的移动速度提高 {0}%", "增加 {0}% 圖騰的移動速度"],
  ["Totems have {0}% more Life per maximum number of Summoned Totems", "图腾的生命按召唤图腾数量上限总增 {0}%"],
  ["Unaffected by Bleeding", "不受流血影响"],
  ["Unaffected by Curses", "不受诅咒影响"],
  ["Unaffected by Ignite or Shock if Maximum Life and Maximum Mana are within {0}", "若最大生命和最大魔力在 {0} 以内，则免受点燃或感电影响", "若最大生命和最大魔力在 {0} 內，不被點燃或感電影響"],
  ["Unholy Might you grant also applies {0}% Increased Effect of Withered", "你赋予的不洁之力也使死亡凋零效果提高 {0}%"],
  ["Unholy Might you grant also causes target's Damage to Penetrate {0}% Chaos Resistance", "你赋予的不洁之力也使目标的伤害穿透 {0}% 混沌抗性"],
  ["Unsealed Spells gain {0}% more Damage each time their effects Reoccur", "解封的法术每次重复释放时，伤害总增 {0}%"],
  ["Utility Flasks are Disabled", "功能药剂被禁用"],
  ["Vaal Skills require {0}% less Souls per Use", "瓦尔技能每次使用所需灵魂降低 {0}%"],
  ["Warcries Exert twice as many Attacks", "战吼增助的攻击次数翻倍"],
  ["Warcries Exert {0} additional Attack", "战吼增助 {0} 次额外攻击", "戰吼竭盡 {0} 次額外攻擊"],
  ["When Hit, lose a Ghost Shroud to Recover Energy Shield equal to {0}% of your Evasion Rating", "被击中时失去一层鬼影缠身，同时恢复等于你闪避值 {0}% 的能量护盾"],
  ["You and Allies within {0} metres have +{1}% to Elemental Resistances", "你和 {0} 米内的友军元素抗性 +{1}%", "你和 {0} 公尺內的友方 +{1}% 元素抗性"],
  ["You and nearby Allies deal {0} to {1} added Physical Damage for each Impale on Enemy", "敌人身上每有一层穿刺效果，则你和周围友军攻击附加{0}至{1}物理伤害", "敵人身上每有一層穿刺，你和附近友方附加 {0} 至 {1} 物理傷害"],
  ["You and nearby Allies have Tailwind", "你和周围友军具有提速尾流效果", "你和附近友方獲得流順之風"],
  ["You and your Totems Regenerate {0}% of Life per second for each Summoned Totem", "每个召唤的图腾使你和你的图腾每秒再生 {0}% 生命", "每個召喚的圖騰使你和你的圖騰每秒回復 {0}% 生命"],
  ["You can Cast {0} additional Brands", "可以施放 {0} 个额外烙印", "你可以施放 {0} 個額外烙印"],
  ["You can have an additional Brand Attached to an Enemy", "你可以额外附着一个烙印到敌人身上"],
  ["You can have an additional Tincture active", "你可以额外激活一种酊剂", "你可以啟用額外一個萃取物"],
  ["You can have {0} additional Tinctures active", "你可以额外激活 {0} 瓶酊剂", "你可以啟用額外{0}個萃取物"],
  ["You can inflict an additional Ignite on each Enemy", "你可以为每一敌人额外施加一个点燃"],
  ["You can't deal Damage with Skills yourself", "你自己发动的技能无法造成伤害", "你自身无法用技能造成伤害", "你無法親自以技能造成傷害", "你的技能不能造成傷害"],
  ["You gain Added Cold Damage instead of Added Damage of other types if Dexterity exceeds both other Attributes", "如果敏捷高于其他两项属性，你获得的附加其他类型伤害将转为获得附加冰霜伤害"],
  ["You gain Added Lightning Damage instead of Added Damage of other types if Intelligence exceeds both other Attributes", "如果智力高于其他两项属性，你获得的附加其他类型伤害将转为获得附加闪电伤害"],
  ["You have Consecrated Ground around you while stationary", "站定时，脚下产生奉献地面"],
  ["You have Everlasting Sacrifice if at least {0} Corrupted Items are Equipped", "若至少装备了 {0} 件腐化物品，你将拥有永恒献祭"],
  ["You have Sacrifice of Blood if at least {0} Corrupted Items are Equipped", "若至少装备了 {0} 件腐化物品，你将拥有鲜血祭品"],
  ["You have Shepherd of Souls if at least {0} Corrupted Items are Equipped", "若至少装备了 {0} 件腐化物品，你将拥有灵魂牧者"],
  ["You have your maximum Fortification", "你具有最大护体层数", "你擁有最大層數護體"],
  ["You take {0}% of Damage from Blocked Hits", "被格挡的击中对你造成 {0}% 伤害"],
  ["Your Action Speed is at least {0}% of base value", "你的行动速度至少是基础值的{0}%", "你的行動速度至少為基礎值的 {0}%"],
  ["Your Bleeding does not deal extra Damage while the Enemy is moving", "当敌人移动时，你的流血无法造成额外伤害"],
  ["Your Critical Strike Chance is Lucky", "幸运的暴击率", "你的暴擊率很幸運"],
  ["Your Critical Strikes do not deal extra Damage", "你的暴击不造成额外伤害"],
  ["Your Hexes have infinite Duration", "你的魔蛊有无限的持续时间"],
  ["Your Hits always inflict Freeze, Shock and Ignite while Unbound", "不羁期间，你的击中始终造成冻结、感电和点燃", "無縛狀態下你的擊中必定會造成冰凍、感電和點燃"],
  ["Your Hits permanently Intimidate Enemies that are on Full Life", "击中满血敌人时，将使他们永久受到威吓", "擊中滿血敵人將使它們永久受到威嚇"],
  ["Your Mercenary and their Minions deal {0}% increased Damage", "你的佣兵及其召唤生物造成的伤害提高 {0}%", "你的傭兵和其召喚物增加 {0}% 造成的傷害"],
  ["Your Mercenary and their Minions deal {0}% more Damage for each Unique item they have equipped", "你的佣兵及其召唤生物每装备一件传奇物品，造成的伤害总增 {0}%", "你的傭兵每裝備一件傳奇物品，傭兵和其召喚物有 {0}% 更多傷害"],
  ["Your Mercenary and their Minions have {0}% increased maximum Life", "你的佣兵及其召唤生物的最大生命提高 {0}%", "你的傭兵和其召喚物增加 {0}% 最大生命"],
  ["Your Mercenary has {0}% increased effect of Non-Curse Auras from Skills", "你的佣兵来自技能的非诅咒光环效果提高 {0}%", "你的傭兵增加 {0}% 來自技能的非詛咒光環效果"],
  ["Your Offering Skills also affect you", "你的奉献技能会同时影响你", "你的奉獻技能同時影響你"],
  ["Your Offerings have {0}% reduced Effect on you", "你的奉献技能对自身的效果降低 {0}%", "你的奉獻技能對你減少 {0}% 效果"],
  ["Your Warcries do not grant Buffs or Charges to You", "你的战吼不为你提供增益或能量球"],
  ["Your hits can't be Evaded", "你的击中无法被闪避"],
  ["{0}% additional Elemental Damage Reduction per Endurance Charge", "每个耐力球使元素伤害额外降低 {0}%", "每顆耐力球有 {0}% 額外元素傷害減免"],
  ["{0}% additional Physical Damage Reduction per Minion, up to {1}%", "每隻召喚物有 {0}% 額外物理傷害減免，最多 {1}%"],
  ["{0}% chance to Block Attack Damage if you've used a Retaliation Skill Recently", "若你近期使用过反击技能，有 {0}% 的几率格挡攻击伤害", "若你近期有使用復仇技能，有 {0}% 攻擊傷害格擋率"],
  ["{0}% chance to Block Spell Damage if you've used a Retaliation Skill Recently", "若你近期使用过反击技能，则有 {0}% 的几率格挡法术伤害", "若你近期有使用復仇技能，有 {0}% 法術傷害格擋率"],
  ["{0}% chance to Defend with {1}% of Armour", "有 {0}% 的几率以 {1}% 护甲值进行防御"],
  ["{0}% chance to Impale Enemies on Hit with Two Handed Weapons", "用双手武器击中时，有 {0}% 的几率穿刺敌人", "使用雙手武器擊中時，有 {0}% 機率穿刺敵人"],
  ["{0}% chance to Intimidate Enemies for {1} seconds on Hit with Attacks", "攻击击中时有 {0}% 的几率威吓敌人 {1} 秒", "攻擊擊中時，有 {0}% 機率威嚇敵人 {1} 秒"],
  ["{0}% chance to Maim Enemies on Critical Strike with Attacks", "攻击打出暴击时，有 {0}% 的几率造成瘫痪", "攻擊暴擊時有 {0}% 機率使敵人癱瘓"],
  ["{0}% chance to Poison on Hit with Spell Damage", "法术伤害击中有 {0}% 的几率施加中毒", "法術傷害擊中時有 {0}% 機率造成中毒"],
  ["{0}% chance to Steal Power, Frenzy, and Endurance Charges on Hit with Claws", "爪类攻击击中时，有 {0}% 的几率偷取暴击、狂怒和耐力球", "持爪擊中時，有 {0}% 機率偷取暴擊、狂怒和耐力球"],
  ["{0}% chance to gain a Frenzy Charge when you Block Attack Damage", "有 {0}% 的几率在你格挡攻击伤害时获得一个狂怒球"],
  ["{0}% chance to gain a Frenzy Charge when your Trap is triggered by an Enemy", "有 {0}% 的几率在敌人触发你的陷阱时获得一个狂怒球"],
  ["{0}% chance to gain a Power Charge on Critical Strike", "暴擊時 {0}% 機率獲得暴擊球"],
  ["{0}% chance to gain a Power Charge on Non-Critical Strike", "非暴击时有 {0}% 的几率获得一个暴击球"],
  ["{0}% chance to gain a Power Charge when you Block Spell Damage", "格挡法术伤害时有 {0}% 的几率获得暴击球"],
  ["{0}% chance to gain a Power Charge when you Stun with Melee Damage", "被近战伤害晕眩时有 {0}% 的几率获得暴击球"],
  ["{0}% chance to gain a Power Charge when your Mine is Detonated targeting an Enemy", "有 {0}% 的几率在你以敌人为目标引爆地雷时获得一个暴击球"],
  ["{0}% chance to gain a Power Charge when your Trap is triggered by an Enemy", "有 {0}% 的几率在敌人触发你的陷阱时获得一个暴击球"],
  ["{0}% chance to gain an Endurance Charge on Kill while holding a Shield", "持盾牌时有 {0}% 的几率在击败敌人时获得耐力球"],
  ["{0}% chance to gain an Endurance Charge on Melee Critical Strike", "有 {0}% 的几率在近战暴击时获得一个耐力球"],
  ["{0}% chance to inflict Withered for {1} seconds on Hit", "击中有 {0}% 的几率施加死亡凋零，持续 {1} 秒", "擊中時有 {0}% 機率造成凋零，持續 {1} 秒"],
  ["{0}% faster start of Energy Shield Recharge", "提前 {0}% 開始充能能量護盾"],
  ["{0}% increased Accuracy Rating while Dual Wielding", "双持攻击的命中值提高 {0}%", "雙持武器時增加 {0}% 命中值"],
  ["{0}% increased Accuracy Rating while you have an Ally within {1} metres", "{1} 米内有友军时，命中值提高 {0}%", "當你 {1} 公尺內有友方時，增加 {0}% 命中值"],
  ["{0}% increased Accuracy Rating with Two Handed Melee Weapons", "双手近战武器的攻击命中值提高 {0}%", "使用雙手近戰武器時增加 {0}% 命中值"],
  ["{0}% increased Area of Effect for Attacks", "增加攻擊技能 {0}% 範圍效果"],
  ["{0}% increased Area of Effect per Enemy killed recently, up to {1}%", "若你近期内有击败敌人，则效果区域扩大 {0}%，最多 {1}%", "近期每個擊殺敵人增加 {0}% 範圍效果，最多 {1}%"],
  ["{0}% increased Area of Effect per {1} Unreserved Maximum Mana, up to {2}%", "每 {1} 点未保留的最大魔力使效果区域扩大 {0}%，最大 {2}%", "每 {1} 未保留魔力增加 {0}% 範圍效果，最多 {2}%"],
  ["{0}% increased Area of Effect while wielding a Bow", "持弓时效果区域扩大 {0}%", "持弓時增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect while wielding a Staff", "持长杖时效果区域扩大 {0}%", "持長杖時增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect while you don't have Convergence", "你没有汇聚效果时，效果区域扩大 {0}%", "沒有聚輻時增加 {0}% 範圍效果"],
  ["{0}% increased Area of Effect while you have Arcane Surge", "拥有秘术增强时效果区域扩大 {0}%", "當你有秘能波動時增加 {0}% 範圍效果"],
  ["{0}% increased Armour and Evasion Rating during Onslaught", "护甲值和闪避值在猛攻期间提高 {0}%", "猛攻期間增加 {0}% 護甲和閃避值"],
  ["{0}% increased Armour and Evasion Rating while Fortified", "护体状态下，护甲和闪避值提高 {0}%", "護體時增加 {0}% 護甲和閃避值"],
  ["{0}% increased Armour if you have been Hit Recently", "护甲值在你近期内被击中的情况下提高 {0}%", "若你近期有被擊中，增加 {0}% 護甲"],
  ["{0}% increased Armour while stationary", "站立時，增加 {0}% 護甲"],
  ["{0}% increased Attack Damage per Raised Zombie", "每个复苏的魔卫使攻击伤害提高 {0}%"],
  ["{0}% increased Attack Damage while in Blood Stance", "血姿态下的攻击伤害提高 {0}%", "血腥姿態時，增加 {0}% 攻擊傷害"],
  ["{0}% increased Attack Damage with Main Hand while Dual Wielding", "主手攻击伤害在在双持武器时提高 {0}%", "雙持時，增加 {0}% 主手攻擊傷害"],
  ["{0}% increased Attack Physical Damage", "增加 {0}% 物理攻擊傷害"],
  ["{0}% increased Attack Speed if you've cast a Mark Spell Recently", "若你近期施放过印记法术，攻击速度加快 {0}%", "若你近期有施放印記法術，增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed per Fortification above {1}", "高于 {1} 层的每层护体令攻击速度加快 {0}%", "護體高於 {1} 層時，每層增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed per Minion, up to a maximum of {1}%", "每个召唤物使攻击速度加快 {0}%，上限为 {1}%"],
  ["{0}% increased Attack Speed while in Sand Stance", "沙姿态下的攻击速度加快 {0}%", "沙戮姿態時，增加 {0}% 攻擊速度"],
  ["{0}% increased Attack Speed with Off Hand while Dual Wielding", "副手攻击速度在双持武器时提高 {0}%", "雙持時，增加 {0}% 副手攻擊速度"],
  ["{0}% increased Attack Speed with One Handed Weapons", "单手武器攻击的攻击速度加快 {0}%", "持單手武器時增加 {0}% 攻擊速度"],
  ["{0}% increased Attack and Cast Speed per Summoned Raging Spirit", "每个召唤的怒炎之灵可使攻击和施法速度加快 {0}%"],
  ["{0}% increased Bleeding Duration", "流血持续时间延长 {0}%"],
  ["{0}% increased Brand Critical Strike Chance", "烙印暴击率提高 {0}%", "增加 {0}% 烙印暴擊率"],
  ["{0}% increased Cast Speed with Brand Skills", "烙印技能的施法速度加快 {0}%", "增加 {0}% 烙印技能施放速度"],
  ["{0}% increased Charge Duration", "能量球的持续时间提高 {0}%", "增加 {0}% 能量球持續時間"],
  ["{0}% increased Cooldown Recovery Rate", "冷却回复速度加快 {0}%"],
  ["{0}% increased Cooldown Recovery Rate for Stance Skills", "姿态技能的冷却回复速度加快 {0}%", "增加 {0}% 姿態技能冷卻時間恢復率"],
  ["{0}% increased Cooldown Recovery Rate of Movement Skills", "位移技能的的冷却恢复速度加快 {0}%", "增加 {0}% 位移技能的冷卻時間恢復率"],
  ["{0}% increased Cost Efficiency", "消耗效率提高 {0}%"],
  ["{0}% increased Cost Efficiency of Attacks", "攻击的消耗效率提高 {0}%"],
  ["{0}% increased Critical Strike Chance against Bleeding Enemies", "对流血敌人的暴击率提高 {0}%", "對流血的敵人增加 {0}% 暴擊率"],
  ["{0}% increased Critical Strike Chance against Enemies that are on Full Life", "对满血敌人的暴击几率提高 {0}%", "對滿血的敵人增加 {0}% 暴擊率"],
  ["{0}% increased Critical Strike Chance per point of Strength or Intelligence, whichever is lower", "力量點或智慧點取低者，每點增加 {0}% 暴擊率"],
  ["{0}% increased Critical Strike Chance with Axes", "增加 {0}% 斧暴擊率"],
  ["{0}% increased Critical Strike Chance with Staves", "增加 {0}% 長杖暴擊率"],
  ["{0}% increased Critical Strike Chance with Wands", "增加 {0}% 法杖暴擊率"],
  ["{0}% increased Curse Duration", "诅咒持续时间延长 {0}%", "增加 {0}% 詛咒的持續時間"],
  ["{0}% increased Damage Over Time with Spell Skills", "法术技能的持续伤害效果提高 {0}%", "法術技能的持續傷害增加 {0}%"],
  ["{0}% increased Damage for each Herald affecting you", "每有一个影响你的捷效果都使伤害提高 {0}%", "每個影響你的捷光環增加 {0}% 傷害"],
  ["{0}% increased Damage for each time you've Warcried Recently", "近期内你每次使用战吼都使伤害提高 {0}%", "近期每次你獲得戰吼增加 {0}% 傷害"],
  ["{0}% increased Damage if you have Consumed a corpse Recently", "若你近期有消耗屍體，增加 {0}% 傷害"],
  ["{0}% increased Damage if you've Shattered an Enemy Recently", "若你近期内击碎过敌人，造成的伤害提高 {0}%", "若你近期有粉碎敵人，增加 {0}% 傷害"],
  ["{0}% increased Damage taken", "承受伤害提高 {0}%", "增加 {0}% 承受傷害"],
  ["{0}% increased Damage while on Full Energy Shield", "伤害在能量护盾全满时提高 {0}%", "滿能量護盾時，增加 {0}% 傷害"],
  ["{0}% increased Damage while wielding a Wand", "伤害在持法杖时提高 {0}%", "持法杖時增加 {0}% 傷害"],
  ["{0}% increased Damage with Ailments from Attack Skills", "攻击技能的异常状态伤害提高 {0}%", "攻擊技能增加 {0}% 異常狀態傷害"],
  ["{0}% increased Damage with Attack Skills while Fortified", "攻击技能的伤害在护体状态下提高 {0}%", "護體時增加 {0}% 攻擊技能傷害"],
  ["{0}% increased Damage with Hits against Enemies that are on Low Life", "击中低血的敌人时，伤害提高 {0}%", "對貧血的敵人增加 {0}% 擊中傷害"],
  ["{0}% increased Damage with Hits and Ailments against Marked Enemy", "对抗标记的敌人时，击中和异常状态伤害提高 {0}%", "對被印記的敵人增加 {0}% 擊中和異常狀態傷害"],
  ["{0}% increased Defences per Raised Spectre", "每个复苏的灵体使防御提高 {0}%"],
  ["{0}% increased Effect of Arcane Surge on you", "增加你身上秘能波動 {0}% 效果"],
  ["{0}% increased Effect of Auras from Mines", "地雷的光环效果提高 {0}%", "增加 {0}% 來自地雷的光環效果"],
  ["{0}% increased Effect of Impales you inflict with Two Handed Weapons", "你用双手武器施加的穿刺效果提高 {0}%", "使用雙手武器時增加 {0}% 你造成的穿刺效果"],
  ["{0}% increased Effect of your Marks per maximum Power Charge", "每个最大暴击球使你的印记效果提高 {0}%", "每個最大暴擊球增加 {0}% 你的印記效果"],
  ["{0}% increased Effect of your Marks while Elusive", "拥有灵巧时，你施加的印记效果提高 {0}%"],
  ["{0}% increased Elemental Damage with Maces or Sceptres", "锤类或短杖的元素伤害提高 {0}%", "錘和權杖增加 {0}% 元素傷害"],
  ["{0}% increased Elemental Damage with Staves", "长杖攻击的元素伤害提高 {0}%", "增加 {0}% 長杖元素傷害"],
  ["{0}% increased Elemental Damage with Wands", "法杖攻击的元素伤害提高 {0}%", "使用法杖類武器時增加 {0}% 元素傷害"],
  ["{0}% increased Evasion Rating while Phasing", "闪避值在迷踪状态下提高 {0}%", "迷蹤時增加 {0}% 閃避值"],
  ["{0}% increased Flask Recovery rate", "药剂的回复速度加快 {0}%", "增加 {0}% 藥劑恢復率"],
  ["{0}% increased Fortification Duration", "增加 {0}% 護體持續時間"],
  ["{0}% increased Impale Duration", "穿刺持续时间延长 {0}%", "增加 {0}% 穿刺持續時間"],
  ["{0}% increased Life Recovery from Flasks", "增加 {0}% 來自藥劑的生命恢復"],
  ["{0}% increased Mana Cost Efficiency of Curse Skills", "诅咒技能的魔力消耗效率提高 {0}%", "增加 {0}% 詛咒技能的魔力消耗效用"],
  ["{0}% increased Mana Cost Efficiency of Link Skills", "链接技能的魔力消耗效率提高 {0}%", "增加 {0}% 連結技能的魔力消耗效用"],
  ["{0}% increased Mana Cost Efficiency of Mark Skills", "印记技能的魔力消耗效率提高 {0}%", "增加 {0}% 印記技能的魔力消耗效用"],
  ["{0}% increased Mana Cost Efficiency of Spells", "法术的魔力消耗效率提高 {0}%"],
  ["{0}% increased Mana Recovery Rate during Effect of any Mana Flask", "魔力回复率在任意魔力药剂生效期间提高 {0}%", "任何魔力藥劑效果期間，增加 {0}% 魔力恢復率"],
  ["{0}% increased Mana Recovery from Flasks", "增加 {0}% 來自藥劑的魔力恢復"],
  ["{0}% increased Mana Regeneration if you've used a Movement Skill Recently", "若你近期内使用过位移技能，则魔力再生提高 {0}%", "近期內你若有使用移動技能，增加 {0}% 魔力回復"],
  ["{0}% increased Mana Reservation Efficiency of Skills that throw Mines", "地雷投掷技能的魔力保留效能提高 {0}%", "增加 {0}% 投擲地雷技能的魔力保留效用"],
  ["{0}% increased Mana Reservation Efficiency of Stance Skills", "姿态技能的魔力保留效能提高 {0}%", "增加 {0}% 姿態技能的魔力保留效用"],
  ["{0}% increased Maximum Energy Shield for each Corrupted Item Equipped", "能量护盾上限按照每件已装备的腐化物品提高 {0}%", "每件裝備的已汙染物品增加 {0}% 最大能量護盾"],
  ["{0}% increased Maximum Life if you have Equipped Gloves with no Socketed Gems", "若装备的手套没有镶嵌宝石，生命上限提高 {0}%"],
  ["{0}% increased Maximum Recovery per Life Leech", "从生命偷取中获得的最大总恢复量提高 {0}%", "每個生命偷取增加 {0}% 最大恢復"],
  ["{0}% increased Melee Attack Speed", "近战攻击速度加快 {0}%", "增加 {0}% 近戰攻擊速度"],
  ["{0}% increased Melee Critical Strike Chance", "增加 {0}% 近戰暴擊率"],
  ["{0}% increased Melee Damage with Hits at Close Range", "近战伤害在近距离击中时提高 {0}%", "增加 {0}% 近距離的擊中近戰傷害"],
  ["{0}% increased Movement Speed if you have Equipped Boots with no Socketed Gems", "若装备的靴子没有镶嵌宝石，移动速度提高 {0}%"],
  ["{0}% increased Movement Speed per Summoned Phantasm", "每个召唤的幻灵使移动速度提高 {0}%"],
  ["{0}% increased Movement Speed per Summoned Totem", "每个召唤的图腾使移动速度加快 {0}%", "每個召喚的圖騰增加 {0}% 移動速度"],
  ["{0}% increased Movement Speed while Dual Wielding", "移动速度在双持武器时加快 {0}%", "雙持時增加 {0}% 移動速度"],
  ["{0}% increased Movement Speed while Phasing", "迷踪状态时移动速度加快 {0}%", "迷蹤效果下增加 {0}% 移動速度"],
  ["{0}% increased Physical Attack Damage while holding a Shield", "增加 {0}% 持盾時物理攻擊傷害"],
  ["{0}% increased Physical Damage with One Handed Melee Weapons", "单手近战武器的物理伤害提高 {0}%", "持近戰單手武器時增加 {0}% 物理傷害"],
  ["{0}% increased Physical Damage with Two Handed Melee Weapons", "持近戰雙手武器時增加 {0}% 物理傷害"],
  ["{0}% increased Poison Duration for each Poison you have inflicted Recently, up to a maximum of {1}%", "近期内你施加的每层中毒效果都使中毒持续时间延长 {0}%，最多可延长 {1}%", "近期每個你造成的中毒增加 {0}% 中毒持續時間，最多 {1}%"],
  ["{0}% increased Projectile Speed while you have an active Tincture", "拥有激活的酊剂时，投射物速度提高 {0}%", "當你擁有一個啟用中的萃取物時，增加{0}%投射物速度"],
  ["{0}% increased Rage Effect", "怒火效果提高 {0}%", "增加 {0}% 盛怒效果"],
  ["{0}% increased Spell Damage if you've dealt a Critical Strike in the past {1} seconds", "若过去 {1} 秒内你打出过暴击，则法术伤害提高 {0}%", "若過去 {1} 秒你有造成暴擊，增加 {0}% 法術傷害"],
  ["{0}% increased Spell Damage per Summoned Skeleton", "每个召唤的魔侍使法术伤害提高 {0}%"],
  ["{0}% increased Spell Damage per {1} Maximum Mana, up to {2}%", "每 {1} 点最大魔力会使法术伤害提高 {0}%，最多 {2}%", "每 {1} 最大魔力增加 {0}% 法術傷害，最多 {2}%"],
  ["{0}% increased Stun Duration against Enemies that are on Full Life", "对满血敌人的晕眩时间延长 {0}%", "對滿血的敵人增加 {0}% 暈眩時間"],
  ["{0}% increased Stun Duration with Bows on Enemies", "弓类攻击造成的晕眩时间延长 {0}%", "使用弓類武器時增加 {0}% 敵人暈眩時間"],
  ["{0}% increased Stun Duration with Staves on Enemies", "长杖攻击造成的晕眩时间延长 {0}%", "使用長杖類武器時增加 {0}% 敵人暈眩時間"],
  ["{0}% increased Stun Duration with Two Handed Melee Weapons on Enemies", "双手近战武器攻击造成的晕眩时间延长 {0}%", "使用雙手近戰武器時增加 {0}% 敵人暈眩時間"],
  ["{0}% increased Totem Duration", "图腾的持续时间延长 {0}%", "增加 {0}% 圖騰持續時間"],
  ["{0}% increased Trap Trigger Area of Effect", "增加 {0}% 陷阱觸發範圍"],
  ["{0}% increased Wand Damage per Power Charge", "每个暴击球使法杖攻击伤害提高 {0}%", "每個暴擊球增加 {0}% 法杖傷害"],
  ["{0}% increased Warcry Speed", "增加 {0}% 戰吼施放速度"],
  ["{0}% increased total Recovery per second from Energy Shield Leech", "从能量护盾偷取中获得的每秒总恢复量提高 {0}%", "增加 {0}% 能量護盾偷取的每秒總恢復"],
  ["{0}% less Damage Taken from Damage over Time while you have Unbroken Ward", "当你的结界未被打破时，受到的持续伤害总降 {0}%"],
  ["{0}% less Damage taken per Gale Force", "每个飓风之力都使受到的伤害总降 {0}%", "每個颶風之力承受 {0}% 更少傷害"],
  ["{0}% less Damage taken while there are at least two Rare or Unique Enemies within {1} metres", "{1} 米内至少有两名稀有或传奇敌人时，承受的伤害总降 {0}%", "{1} 公尺內至少有兩個以上的稀有或傳奇敵人時，承受 {0}% 更少傷害"],
  ["{0}% less Damage taken while you have a Totem", "拥有图腾时，承受的伤害总降 {0}%"],
  ["{0}% less Damage with Bleeding", "流血伤害总降 {0}%"],
  ["{0}% less Damage with Ignite", "点燃造成 {0}% 更少伤害"],
  ["{0}% less Damage with Triggered Spells", "触发的法术的伤害总降 {0}%", "被觸發的法術有 {0}% 更少傷害"],
  ["{0}% less Effect of your Curses", "你的诅咒效果总降 {0}%"],
  ["{0}% less Energy Shield Recharge Rate", "能量护盾充能率总降 {0}%"],
  ["{0}% less Flask Life Recovery rate", "药剂生命回复速度总降 {0}%"],
  ["{0}% less Minimum Lightning Damage", "最小闪电伤害总降 {0}%"],
  ["{0}% more Accuracy Rating while wielding a Sword", "装备剑类武器时，命中值总增 {0}%", "持劍時，命中值增加 {0}%"],
  ["{0}% more Area of Effect while wielding a Mace or Sceptre", "装备锤或短杖时，效果范围总增 {0}%", "持錘或權杖時，範圍效果增加 {0}%"],
  ["{0}% more Armour and Evasion Rating per Fortification above {1}", "高于 {1} 层的每层护体令护甲和闪避值总增 {0}%", "護體高於 {1} 層時，每層有 {0}% 更多護甲值和閃避值"],
  ["{0}% more Attack Damage for each Non-Instant Spell you've Cast in the past {1} seconds, up to a maximum of {2}%", "你在过去 {1} 秒内施放的每个非立即施放法术都使攻击伤害总增 {0}%，最多 {2}%", "過去 {1} 秒你使用的每個非立即施放的法術，有 {0}% 更多攻擊傷害，最多 {2}%"],
  ["{0}% more Attack Damage if Accuracy Rating is higher than Maximum Life", "攻击伤害在命中值大于生命上限的情况下总增 {0}%"],
  ["{0}% more Critical Strike Chance against Enemies that are not on Low Life", "对非低血状态敌人的暴击率总增 {0}%", "對非貧血的敵人有 {0}% 更多暴擊率"],
  ["{0}% more Critical Strike Chance against Enemies that are on Low Life", "对低血敌人的暴击率总增 {0}%", "對貧血的敵人有 {0}% 更多暴擊率"],
  ["{0}% more Critical Strike Chance while wielding a Dagger", "装备匕首时，暴击几率总增 {0}%", "持匕首時，增加 {0}% 暴擊率"],
  ["{0}% more Damage for each different type of Mastery you have Allocated", "每配置一种不同类型的专精，伤害总增 {0}%", "根據你配置每個不同類型的專精，有 {0}% 更多傷害"],
  ["{0}% more Damage if you've Killed Recently", "若你近期内有击败敌人，则伤害总增 {0}%", "若近期內你有造成擊殺，{0}% 更多傷害"],
  ["{0}% more Damage per Summoned Totem", "每个召唤的图腾都使伤害总增 {0}%", "每個召喚圖騰有 {0}% 更多圖騰傷害"],
  ["{0}% more Damage while there is at most one Rare or Unique Enemy within {1} metres", "{1} 米内最多只有一名稀有或传奇敌人时，伤害总增 {0}%"],
  ["{0}% more Damage with Hits and Ailments against Enemies that are on Low Life while you are wielding an Axe", "装备斧类武器时，对低血敌人造成的击中和异常状态伤害总增 {0}%", "持斧時對貧血敵人造成 {0}% 更多擊中和異常狀態傷害"],
  ["{0}% more Damage with Hits and Ailments against Unique Enemies", "对抗传奇敌人时，击中和异常状态伤害总增 {0}%", "對傳奇敵人有 {0}% 更多擊中和異常狀態傷害"],
  ["{0}% more Duration of Ailments on you", "你身上的异常状态持续时间总增 {0}%"],
  ["{0}% more Elemental Damage while Unbound", "不羁期间，元素伤害总增 {0}%", "無縛狀態下，有 {0}% 更多元素傷害"],
  ["{0}% more Maximum Lightning Damage", "最大闪电伤害总增 {0}%"],
  ["{0}% more Warcry Duration", "战吼持续时间总增 {0}%"],
  ["{0}% more maximum Life", "生命上限总增 {0}%"],
  ["{0}% of Armour also applies to Chaos Damage taken from Hits", "对击中时受到的混沌伤害施加{0}%的护甲效果", "{0}% 護甲同時套用至承受擊中的混沌傷害"],
  ["{0}% of Damage Dealt by your Minions is Leeched to you as Life", "召唤生物造成伤害的 {0}% 转化为你的生命偷取", "你召喚物造成傷害的 {0}% 會被偷取為你的生命"],
  ["{0}% of Damage is taken from Mana before Life", "所承受伤害的前 {0}% 会扣除魔力，而非生命", "生命值承受的 {0}% 傷害由魔力扣除"],
  ["{0}% of Damage taken Recouped as Life", "承受 {0}% 傷害補償為生命"],
  ["{0}% of Leech is Instant per maximum Power Charge", "每个最大暴击球使 {0}% 的偷取立即生效", "每個最大暴擊球會使 {0}% 偷取為立即"],
  ["{0}% of Leech is Instant while wielding a Claw", "装备爪类武器时，{0}% 的偷取立即生效", "持爪時， {0}% 生命偷取變為立即生效"],
  ["{0}% of Life Leech is Instant", "{0}% 的生命偷取立即生效"],
  ["{0}% of Physical Damage prevented from Hits Recently is Regenerated as Energy Shield per second", "每秒再生能量护盾，等同近期内阻挡的击中物理伤害的 {0}%"],
  ["{0}% of Physical, Cold and Lightning Damage Converted to Fire Damage", "{0}% 的物理、冰霜和闪电伤害转换为火焰伤害"],
  ["{0}% of Spell Damage Leeched as Life while you have Arcane Surge", "拥有秘术增强效果时，法术伤害的 {0}% 转化为生命偷取", "當你有秘能波動時，{0}% 法術傷害偷取生命"],
  ["{0}% reduced Damage taken from Blinded Enemies", "承受来自致盲敌人的伤害降低 {0}%", "減少承受來自致盲敵人的 {0}% 傷害"],
  ["{0}% reduced Damage taken while Leeching", "偷取时受到的伤害降低 {0}%", "偷取時減少 {0}% 承受傷害"],
  ["{0}% reduced Duration of Elemental Ailments on you per {1} Intelligence", "元素异常状态持续时间按照每 {1} 点智慧降低 {0}%"],
  ["{0}% reduced Elemental Ailment Duration on you", "自身受到的元素异常状态时间缩短 {0}%"],
  ["{0}% reduced Elemental Ailment Duration on you while holding a Shield", "持盾时你受到的异常状态时间降低 {0}%", "持盾時，減少 {0}% 你身上元素異常狀態持續時間"],
  ["{0}% reduced Enemy Stun Threshold with Bows", "弓类攻击降低 {0}% 敌人晕眩门槛", "持弓時減少 {0}% 敵人暈眩門檻"],
  ["{0}% reduced Enemy Stun Threshold with Maces or Sceptres", "锤类或短杖使敌人眩晕的门槛降低 {0}%", "錘和權杖減少 {0}% 敵人暈眩門檻"],
  ["{0}% reduced Projectile Speed", "投射物速度减慢 {0}%"],
];

function passiveIndex(templates: readonly (readonly [string, ...string[]])[]) {
  const index = new Map<string, OfficialItemRule[]>();
  for (const [en, ...aliases] of templates) {
    for (const alias of aliases) {
      // Keep native spelling: 回復 and 恢復 distinguish regeneration from recovery.
      const key = clientTemplateKey(alias);
      const bucket = index.get(key) ?? [];
      bucket.push({ en, cn: alias });
      index.set(key, bucket);
    }
  }
  return index;
}

const passiveImports = { poe1: passiveIndex(POE1_PASSIVE_IMPORTS), poe2: passiveIndex(POE2_PASSIVE_IMPORTS) };

// These catalog templates already use the exact English stored in PoB.
const catalogEnglish = new Set([...POE1_STAT_TEMPLATES, ...POE2_CATALOG_TEMPLATES].map(([en]) => en));
const poe1English = new Map<string, OfficialItemRule & { tw: string }>();
const poe1Chinese = new Map<string, OfficialItemRule>();
const poe2English = new Map<string, OfficialItemRule & { tw: string }>();
const poe2Chinese = new Map<string, OfficialItemRule>();
const craftEnglish = new Map<string, OfficialItemRule & { tw: string }>();
const craftChinese = new Map<string, OfficialItemRule>();
for (const [templates, english, chinese] of [
  [POE1_STAT_TEMPLATES, poe1English, poe1Chinese],
  [POE2_STAT_TEMPLATES, poe2English, poe2Chinese],
  [POE2_CRAFT_CLIENT_TEMPLATES, craftEnglish, craftChinese],
] as const) {
  for (const [en, cn, tw, ...importAliases] of templates) {
    const rule = { en, cn, tw };
    english.set(clientTemplateKey(en), rule);
    chinese.set(clientTemplateKey(toSimplifiedZh(cn)), rule);
    chinese.set(clientTemplateKey(toSimplifiedZh(tw)), rule);
    for (const alias of importAliases) {
      chinese.set(clientTemplateKey(toSimplifiedZh(alias)), { en, cn: alias });
    }
  }
}

const officialEnglish = new Map<string, OfficialItemRule[]>();
const officialChinese = new Map<string, OfficialItemRule[]>();
let officialTemplateCount = 0;
let officialTemplatesLoadPromise: Promise<number> | null = null;

function indexItemTemplates(templates: readonly OfficialItemTemplateTuple[]): void {
  officialEnglish.clear();
  officialChinese.clear();
  for (const [en, rawCn, tw] of [...templates, ...CRAFT_ITEM_CLIENT_TEMPLATES]) {
    const cn =
      en === 'Remembrancing {0} songworthy deeds by the line of Uhtred' && rawCn.includes('欧罗什')
        ? rawCn.replace('欧罗什', '尤特雷德')
        : rawCn;
    const rule: OfficialItemRule = tw !== undefined ? { en, cn, tw } : { en, cn };
    const englishKey = clientTemplateKey(en);
    const enBucket = officialEnglish.get(englishKey);
    if (enBucket) enBucket.push(rule);
    else officialEnglish.set(englishKey, [rule]);

    const cnSimp = toSimplifiedZh(cn);
    const twSimp = toSimplifiedZh(tw ?? formatTraditionalStat(cn));
    const cnKey = clientTemplateKey(cnSimp);
    const cnBucket = officialChinese.get(cnKey);
    if (cnBucket) cnBucket.push(rule);
    else officialChinese.set(cnKey, [rule]);

    const twKey = clientTemplateKey(twSimp);
    if (twKey !== cnKey) {
      const twBucket = officialChinese.get(twKey);
      if (twBucket) twBucket.push(rule);
      else officialChinese.set(twKey, [rule]);
    }
  }
  // CN calls both PoE 1 Strike Chance and PoE 2 Hit Chance 暴击率.
  // Keep the PoE 1 canonical alias here; the PoE 2 adapter restores Hit Chance.
  for (const candidates of officialChinese.values()) {
    if (candidates.length > 1) {
      candidates.sort(
        (a, b) => Number(/Critical Hit Chance/i.test(a.en)) - Number(/Critical Hit Chance/i.test(b.en)),
      );
    }
  }
}

/**
 * Registers official client stat description templates (en / zh-CN / optional zh-TW)
 * with lazy per-rule RegExp compilation so startup never compiles ~14,500 regexes eagerly.
 */
export function registerOfficialItemTemplates(
  templates: readonly OfficialItemTemplateTuple[],
): number {
  if (!Array.isArray(templates) || templates.length === 0) return officialTemplateCount;
  if (officialTemplateCount === templates.length) return officialTemplateCount;
  indexItemTemplates(templates);
  officialTemplateCount = templates.length;
  return officialTemplateCount;
}

export function hasOfficialItemTemplatesLoaded(): boolean {
  return officialTemplateCount > 0;
}

/**
 * Fetches and registers /data/i18n-item-templates.json in browser / Web Worker environments.
 * Deduplicated and idempotent; returns the number of registered templates.
 */
export async function loadOfficialItemTemplates(
  basePath = '/data',
  versionHash?: string,
  customJsonLoader?: () => Promise<OfficialItemTemplateTuple[]>,
): Promise<number> {
  if (officialTemplateCount > 0) return officialTemplateCount;
  if (officialTemplatesLoadPromise) return officialTemplatesLoadPromise;
  const cleanBase = basePath.replace(/\/+$/, '');
  const hashParam =
    typeof versionHash === 'string' && versionHash.trim().length > 0
      ? `?v=${encodeURIComponent(versionHash.trim())}`
      : '';
  const url = `${cleanBase}/i18n-item-templates.json${hashParam}`;
  const loadJson =
    typeof customJsonLoader === 'function'
      ? customJsonLoader
      : async () => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
          return (await res.json()) as OfficialItemTemplateTuple[];
        };
  officialTemplatesLoadPromise = loadJson()
    .then((payload) => registerOfficialItemTemplates(payload))
    .catch((err) => {
      officialTemplatesLoadPromise = null;
      console.warn('[WebPoB i18n] Failed to load official item templates:', err);
      return 0;
    });
  return officialTemplatesLoadPromise;
}

if (INITIAL_OFFICIAL_ITEM_TEMPLATES.length > 0) {
  registerOfficialItemTemplates(INITIAL_OFFICIAL_ITEM_TEMPLATES);
} else {
  // Always index built-in CRAFT_ITEM_CLIENT_TEMPLATES even in browser bundles before async JSON loads.
  indexItemTemplates([]);
}

function normalizeClientDescription(normalized: string): string | undefined {
  for (const rule of officialChinese.get(clientTemplateKey(normalized)) ?? []) {
    for (const compiled of [getRuleChinese(rule), getRuleTraditional(rule)]) {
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
        if (/^You take no Extra Damage from Critical Hits$/i.test(alias) && alias.replace(/^You /i, '').toLowerCase() === english.toLowerCase()) return alias;
        if (/^Recover [\d.]+% of (Life|Mana|Energy Shield) on Kill$/i.test(alias) && alias.replace(/ of /, ' of maximum ').toLowerCase() === english.toLowerCase()) return alias;
        // Existing native critical aliases remain import-compatible across games.
        if (alias.replace(/Critical Hit Chance/gi, 'Critical Strike Chance').toLowerCase() === english.toLowerCase()) return alias;
      }
      return english;
    }
  }
  return undefined;
}

const ITEM_WRAPPERS: ReadonlyArray<readonly [string, string, string, string, string?, string?]> = [
  ['While a Pinnacle Atlas Boss is in your Presence, ', '', '当巅峰异界首领在你周围时，', '', '當巔峰異界頭目在你周圍時，', ''],
  ['While a Unique Enemy is in your Presence, ', '', '当传奇敌人在你周围时，', '', '當傳奇敵人在你周圍時，', ''],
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
  ['', ' while affected by Purity of Ice', '', '（受到冰霜净化影响时）'],
  ['', ' while affected by Purity of Lightning', '', '（受到闪电净化影响时）'],
  ['', ' while affected by Purity of Elements', '', '（受到元素净化影响时）'],
  ['', ' while affected by Hatred', '', '（受到憎恨影响时）'],
  ['', ' while affected by Wrath', '', '（受到雷霆影响时）'],
  ['', ' while affected by Anger', '', '（受到愤怒影响时）'],
  ['', ' while affected by Precision', '', '（受到精准影响时）'],
  ['', ' while affected by Zealotry', '', '（受到奋锐光环影响时）'],
  ['', ' while affected by Determination', '', '（受到坚定影响时）'],
  ['', ' while affected by Grace', '', '（受到优雅影响时）'],
  ['', ' while affected by Vitality', '', '（受到活力影响时）'],
  ['', ' while affected by Haste', '', '（受到迅捷影响时）'],
  ['', ' while affected by Malevolence', '', '（受到怨毒光环影响时）'],
  ['', ' while using Pride', '', '（使用尊严时）'],
  ['', ' while you are using Pride', '', '（使用尊严时）'],
  ['While affected by Determination, ', '', '受到坚定影响时，', ''],
  ['While affected by Hatred, ', '', '受到憎恨影响时，', ''],
  ['While affected by Wrath, ', '', '受到雷霆影响时，', ''],
  ['While affected by Anger, ', '', '受到愤怒影响时，', ''],
  ['While affected by Grace, ', '', '受到优雅影响时，', ''],
  ['While affected by Discipline, ', '', '受到纪律影响时，', ''],
  ['While affected by Clarity, ', '', '受到清晰影响时，', ''],
  ['While affected by Precision, ', '', '受到精准影响时，', ''],
  ['While affected by Zealotry, ', '', '受到奋锐光环影响时，', ''],
  ['While affected by Vitality, ', '', '受到活力影响时，', ''],
  ['While affected by Haste, ', '', '受到迅捷影响时，', ''],
  ['While affected by Malevolence, ', '', '受到怨毒光环影响时，', ''],
  ['While affected by Purity of Elements, ', '', '受到元素净化影响时，', ''],
  ['While affected by Purity of Fire, ', '', '受到火焰净化影响时，', ''],
  ['While affected by Purity of Ice, ', '', '受到冰霜净化影响时，', ''],
  ['While affected by Purity of Lightning, ', '', '受到闪电净化影响时，', ''],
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
  ["Parry", "招架", "招架"],
  ["Spiralling Conspiracy", "鸦群密谋", "邪鴉旋纏"],
  ["Spiraling Conspiracy", "鸦群密谋", "邪鴉旋纏"],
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
const POE1_CLUSTER_NOTABLE_BY_EN = new Map<string, readonly [string, string, string]>();
const POE1_CLUSTER_NOTABLE_BY_CN_EXACT = new Map<string, string>();
const POE1_CLUSTER_NOTABLE_BY_TW_EXACT = new Map<string, string>();
const POE1_CLUSTER_NOTABLE_BY_ZH = new Map<string, string>();
for (const entry of POE1_CLUSTER_NOTABLE_NAMES) {
  POE1_CLUSTER_NOTABLE_BY_EN.set(entry[0].toLowerCase(), entry);
  POE1_CLUSTER_NOTABLE_BY_CN_EXACT.set(entry[1].toLowerCase(), entry[0]);
  POE1_CLUSTER_NOTABLE_BY_TW_EXACT.set(entry[2].toLowerCase(), entry[0]);
  POE1_CLUSTER_NOTABLE_BY_ZH.set(toSimplifiedZh(entry[1]).toLowerCase(), entry[0]);
}
for (const entry of POE1_CLUSTER_NOTABLE_NAMES) {
  const simplifiedTw = toSimplifiedZh(entry[2]).toLowerCase();
  if (!POE1_CLUSTER_NOTABLE_BY_ZH.has(simplifiedTw)) {
    POE1_CLUSTER_NOTABLE_BY_ZH.set(simplifiedTw, entry[0]);
  }
}

function translateItemName(line: string, toEnglish: boolean, locale: Locale = 'zh-CN', knownOnly = false, rawLine?: string): string | undefined {
  for (const [en, zh] of ITEM_NAMED_TEMPLATES) {
    const prefix = toEnglish ? zh : en;
    const prefixPattern = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i');
    const prefixMatch = line.match(prefixPattern);
    if (!prefixMatch) continue;
    let name = line.slice(prefixMatch[0].length).trim();
    const rawPrefixMatch = rawLine?.match(new RegExp('^' + toTraditionalZh(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i'))
      ?? rawLine?.match(prefixPattern);
    let rawName = rawPrefixMatch && rawLine ? rawLine.slice(rawPrefixMatch[0].length).trim() : name;
    const level = name.match(toEnglish ? /^等级 (\d+) (.+)$/ : /^Level (\d+) (.+)$/i);
    if (level) {
      name = level[2]!;
      const rawLevel = rawName.match(toEnglish ? /^[等][级級] (\d+) (.+)$/ : /^Level (\d+) (.+)$/i);
      if (rawLevel) rawName = rawLevel[2]!;
    }
    const pair = ITEM_ENTITY_NAMES.find(pair => toEnglish
      ? [pair[1], pair[2]].some(localized => localized && toSimplifiedZh(localized).toLowerCase() === name.toLowerCase())
      : pair[0].toLowerCase() === name.toLowerCase())
      ?? (en === '1 Added Passive Skill is '
        ? (toEnglish
          ? (() => {
              const rawLower = rawName.toLowerCase();
              const isTradInput = Boolean(rawLine && rawLine !== toSimplifiedZh(rawLine));
              const found = (isTradInput
                ? POE1_CLUSTER_NOTABLE_BY_TW_EXACT.get(rawLower) ?? POE1_CLUSTER_NOTABLE_BY_CN_EXACT.get(rawLower)
                : POE1_CLUSTER_NOTABLE_BY_CN_EXACT.get(rawLower) ?? POE1_CLUSTER_NOTABLE_BY_TW_EXACT.get(rawLower))
                ?? POE1_CLUSTER_NOTABLE_BY_ZH.get(toSimplifiedZh(name).toLowerCase());
              return found ? POE1_CLUSTER_NOTABLE_BY_EN.get(found.toLowerCase()) : undefined;
            })()
          : POE1_CLUSTER_NOTABLE_BY_EN.get(name.toLowerCase()))
        : undefined);
    if (!pair && knownOnly) continue;
    name = pair ? toEnglish ? pair[0] : locale === 'zh-TW' ? pair[2] ?? toTraditionalZh(pair[1]) : pair[1] : name;
    const localizedPrefix = toEnglish ? en : locale === 'zh-TW' ? toTraditionalZh(zh) : zh;
    return localizedPrefix + (level ? `${toEnglish ? 'Level' : locale === 'zh-TW' ? '等級' : '等级'} ${level[1]} ` : '') + name;
  }
  return undefined;
}

function translateItemWrapper(line: string, toEnglish: boolean, locale: Locale = 'zh-CN', game?: GameId): string | undefined {
  for (const [enPrefix, enSuffix, zhPrefix, zhSuffix, twPrefix, twSuffix] of ITEM_WRAPPERS) {
    const candidates: ReadonlyArray<readonly [string, string]> = toEnglish
      ? (twPrefix !== undefined || twSuffix !== undefined
        ? [[zhPrefix, zhSuffix], [toSimplifiedZh(twPrefix ?? zhPrefix), toSimplifiedZh(twSuffix ?? zhSuffix)]]
        : [[zhPrefix, zhSuffix]])
      : [[enPrefix, enSuffix]];
    for (const [prefix, suffix] of candidates) {
      if (!line.toLowerCase().startsWith(prefix.toLowerCase()) || !line.toLowerCase().endsWith(suffix.toLowerCase())) continue;
      const inner = line.slice(prefix.length, suffix.length ? -suffix.length : undefined);
      if (!inner || inner === line) continue;
      const translated = toEnglish ? normalizeStatLineToEn(inner, game) : localizeStatLine(inner, locale, game);
      if (translated === inner) continue;
      if (toEnglish) return enPrefix + translated + enSuffix;
      if (locale === 'zh-TW') {
        return (twPrefix ?? toTraditionalZh(zhPrefix)) + translated + (twSuffix ?? toTraditionalZh(zhSuffix));
      }
      return zhPrefix + translated + zhSuffix;
    }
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

const ZH_ENEMY_STATE_TO_EN: Record<string, string> = {
  冻结: 'Frozen', 冰冻: 'Frozen', 冰缓: 'Chilled', 感电: 'Shocked', 点燃: 'Ignited',
};

function weaponPenetration(n: string, element: string, state?: string): string {
  const condition = state ? ` against ${ZH_ENEMY_STATE_TO_EN[state]} Enemies` : '';
  return `Hits with this Weapon Penetrate ${n}% ${ZH_DAMAGE_TYPE_TO_EN[element]} Resistance${condition}`;
}

function stripTimelessSeedSeparators(seed: string): string {
  return seed.replace(/[,，]/g, '');
}

const TIMELESS_TEMPLARS: Record<string, string> = {
  多米纳斯: 'Dominus', 多明纳斯: 'Dominus',
  玛萨留斯: 'Maxarius', 马克萨留斯: 'Maxarius', 麦萨留斯: 'Maxarius',
  阿瓦留斯: 'Avarius', 亚瓦留斯: 'Avarius',
  维纳留斯: 'Venarius', 薇纳留斯: 'Venarius', 维纳瑞斯: 'Venarius',
};

function normalizeTemplarSeed(_: string, seed: string, name: string, conquest?: string): string {
  const line = `Carved to glorify ${stripTimelessSeedSeparators(seed)} new faithful converted by High Templar ${TIMELESS_TEMPLARS[name] ?? 'Dominus'}`;
  return conquest ? `${line}\nPassives in radius are Conquered by the Templars` : line;
}

const TIMELESS_ETERNAL_CONQUERORS: Record<string, string> = {
  卡迪罗: 'Cadiro', 卡帝罗: 'Cadiro',
  维多里奥: 'Victario', 维克塔里奥: 'Victario', 维塔里奥: 'Victario',
  卡斯皮罗: 'Caspiro', 卡斯皮洛: 'Caspiro',
  奇塔斯: 'Chitus', 切特斯: 'Chitus', 契图斯: 'Chitus',
};

function normalizeEternalSeed(_: string, seed: string, name: string, conquest?: string): string {
  const line = `Commissioned ${stripTimelessSeedSeparators(seed)} coins to commemorate ${TIMELESS_ETERNAL_CONQUERORS[name]}`;
  return conquest ? `${line}\nPassives in radius are Conquered by the Eternal Empire` : line;
}

// Item imports can contain these modifiers before the official template catalogue loads.
const POE1_DEVOTION_RULES: StatRewriteRule[] = [
  {
    zhPattern: /^图腾伤害按照每\s*(\d+)\s*点?奉献提高\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% increased Totem Damage per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献可?使(图腾|烙印|范围|元素)伤害提高\s*(\d+)%$/,
    toEn: (_, per, type, n) => {
      const damage: Record<string, string> = { 图腾: 'Totem', 烙印: 'Brand', 范围: 'Area', 元素: 'Elemental' };
      return `${n}% increased ${damage[type]} Damage per ${per} Devotion`;
    },
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使持续吟唱技能的?伤害提高\s*(\d+)%$/,
    toEn: (_, per, n) => `Channelling Skills deal ${n}% increased Damage per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献(?:\s*\+?(\d+)%\s*点?所有元素抗性|使所有元素抗性\s*\+?(\d+)%)$/,
    toEn: (_, per, prefix, suffix) => `+${prefix ?? suffix}% to all Elemental Resistances per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使对敌人施加的非伤害异常状态效果提高\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% increased Effect of non-Damaging Ailments on Enemies per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使(?:自身|你)受到的?元素异常(?:状态)?(?:持续)?时间(缩短|延长)\s*(-?\d+)%$/,
    toEn: (_, per, verb, n) => `${Math.abs(Number(n))}% ${verb === '缩短' || n.startsWith('-') ? 'reduced' : 'increased'} Elemental Ailment Duration on you per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使(?:自身|你)受到的?诅咒的?持续时间(缩短|延长)\s*(-?\d+)%$/,
    toEn: (_, per, verb, n) => `${Math.abs(Number(n))}% ${verb === '缩短' || n.startsWith('-') ? 'reduced' : 'increased'} Duration of Curses on you per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使召唤生物的?攻击和施法速度加快\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% increased Minion Attack and Cast Speed per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使召唤生物的?命中值\s*\+?(\d+)$/,
    toEn: (_, per, n) => `Minions have +${n} to Accuracy Rating per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使你每秒(?:再生|回复)\s*(\d+(?:\.\d+)?)\s*点?魔力$/,
    toEn: (_, per, n) => `Regenerate ${n} Mana per Second per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献都?使技能魔力消耗降低\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% reduced Mana Cost of Skills per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使魔力消耗效[能率]提高\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% increased Mana Cost Efficiency per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使非诅咒类光环效果提高\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% increased effect of Non-Curse Auras per ${per} Devotion`,
  },
  {
    zhPattern: /^每\s*(\d+)\s*点?奉献使盾牌获取的防御提高\s*(\d+)%$/,
    toEn: (_, per, n) => `${n}% increased Defences from Equipped Shield per ${per} Devotion`,
  },
];

const ZH_TO_EN_RULES: StatRewriteRule[] = [
  // PoE 2 CN character exports use these client phrasings in equipment and augments.
  {
    zhPattern: /^(?:使用[该此]武器击中时，每有一级玩家等级，附加|玩家每升一级，[此该]武器击中时附加|以此武器造成的击中每有\s*1\s*级?玩家等级，即拥有)\s*(\d+)\s*[-–—至到]\s*(\d+)\s*[点的]?(?:附加)?(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, min, max, element) => `Hits with this Weapon have ${min} to ${max} Added ${ZH_DAMAGE_TYPE_TO_EN[element]} Damage per Player Level`,
  },
  {
    zhPattern: /^(?:使用[该此]武器击中时|以此武器造成的击中会|此武器的击中对?)穿透(?:被?(冻结|冰冻|冰缓|感电|点燃)的?(?:敌人|怪物))?\s*(\d+)%\s*的?(火焰|冰霜|冰冷|闪电|混沌|元素)抗性$/,
    toEn: (_, state, n, element) => weaponPenetration(n, element, state),
  },
  {
    zhPattern: /^(?:此武器的击中对|使用[此该]武器击中)被?(冻结|冰冻|冰缓|感电|点燃)的?(?:敌人|怪物)时?穿透\s*(\d+)%\s*的?(火焰|冰霜|冰冷|闪电|混沌|元素)抗性$/,
    toEn: (_, state, n, element) => weaponPenetration(n, element, state),
  },
  {
    zhPattern: /^此武器的击中穿透\s*(\d+)%\s*(火焰|冰霜|冰冷|闪电|混沌|元素)抗性[（(]对(冻结|冰冻|冰缓|感电|点燃)敌人[）)]$/,
    toEn: (_, n, element, state) => weaponPenetration(n, element, state),
  },
  {
    zhPattern: /^使用[该此]武器击中(?:时穿透)?被?(感电|冰缓)的?怪物(?:时穿透)?无限的?(闪电|冰霜|冰冷)抗性$/,
    toEn: (_, state, element) => `Hits with this weapon Penetrate infinite ${ZH_DAMAGE_TYPE_TO_EN[element]} Resistance of ${ZH_ENEMY_STATE_TO_EN[state]} monsters`,
  },
  {
    zhPattern: /^以\s*(\d+(?:\.\d+)?)%\s*(物理|火焰|冰冷|冰霜|闪电|混沌)?伤害偷取(生命|魔力)$/,
    toEn: (_, n, type, resource) => `${n}% of ${type ? ZH_DAMAGE_TYPE_TO_EN[type] + ' ' : ''}Damage Leeched as ${resource === '生命' ? 'Life' : 'Mana'}`,
  },
  { zhPattern: /^\+(\d+(?:\.\d+)?)%\s*的暴击伤害加成$/, toEn: (_, n) => `+${n}% to Critical Damage Bonus` },
  { zhPattern: /^充能上限(提高|降低)\s*(\d+)%$/, toEn: (_, dir, n) => `${n}% ${dir === '提高' ? 'increased' : 'reduced'} maximum Charges` },
  { zhPattern: /^击败敌人时有\s*(\d+)%\s*的几率获得一点充能$/, toEn: (_, n) => `${n}% chance to gain a Charge when you Kill an Enemy` },
  { zhPattern: /^使用时造成持续 (\d+) 秒的燃烧地面，地面点燃敌人时造成等同你最大生命 (\d+)% 的火焰伤害$/, toEn: (_, t, n) => `Creates Burning Ground on use for ${t} seconds that Ignites Enemies for ${n}% of your maximum Life as Fire Damage` },
  { zhPattern: /^你近期因击中失去的每 (\d+)% 符文结界上限，使符文结界再生率总增 (\d+)%，最多总增 (\d+)%$/, toEn: (_, per, n, cap) => `${n}% more Runic Ward Regeneration rate per ${per}% of maximum Runic Ward lost to Hits Recently, up to ${cap}%` },
  { zhPattern: /^总共消耗 (\d+) 点魔力后，能量护盾充能开始，每 (\d+) 秒最多触发一次$/, toEn: (_, mana, t) => `Energy Shield Recharge starts after Spending a total of ${mana} Mana, no more than once every ${t} seconds` },
  { zhPattern: /^植物首次进入在场范围时，有 (\d+)% 的几率立即蔓生$/, toEn: (_, n) => `${n}% chance for Plants to Overgrow immediately when first entering your Presence` },
  {
    zhPattern: /^赞颂以(阿曼娜姆|阿曼纳姆|阿姆纳姆|库勒马克|库雷马克|古加尔|库尔加尔|库加尔|库尔加|特克罗德|特克罗|泰克罗德|乌拉曼|尤拉曼|佐拉斯|索拉斯)之名亵渎的\s*(\d[\d,，]*)\s*个灵魂(\s+(?:范围[内中]|受影响)的天赋被深渊(?:抑制|征服))?(\s+[渎瀆]灵会使物品不稳定[。.]?)?[。.]?$/,
    toEn: (_, rawName, n, conq, unstable) => {
      const map: Record<string, string> = {
        阿曼娜姆: 'Amanamu', 阿曼纳姆: 'Amanamu', 阿姆纳姆: 'Amanamu',
        库勒马克: 'Kulemak', 库雷马克: 'Kulemak',
        古加尔: 'Kurgal', 库加尔: 'Kurgal', 库尔加尔: 'Kurgal', 库尔加: 'Kurgal',
        特克罗德: 'Tecrod', 特克罗: 'Tecrod', 泰克罗德: 'Tecrod',
        乌拉曼: 'Ulaman', 尤拉曼: 'Ulaman',
        佐拉斯: 'Zorath', 索拉斯: 'Zorath',
      };
      const lines = [`Glorifying the defilement of ${stripTimelessSeedSeparators(n)} souls in tribute to ${map[rawName] ?? 'Amanamu'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Abyss');
      if (unstable) lines.push('Desecration makes this item Unstable');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^以\s*(\d[\d,，]*)\s*个玷污的灵魂荣耀(阿曼娜姆|阿曼纳姆|阿姆纳姆|库勒马克|库雷马克|古加尔|库尔加尔|库加尔|库尔加|特克罗德|特克罗|泰克罗德|乌拉曼|尤拉曼)之名(\s+(?:范围[内中]|受影响)的天赋被深渊(?:抑制|征服))?(\s+[渎瀆]灵会使物品不稳定[。.]?)?[。.]?$/,
    toEn: (_, n, rawName, conq, unstable) => {
      const map: Record<string, string> = {
        阿曼娜姆: 'Amanamu', 阿曼纳姆: 'Amanamu', 阿姆纳姆: 'Amanamu',
        库勒马克: 'Kulemak', 库雷马克: 'Kulemak',
        古加尔: 'Kurgal', 库加尔: 'Kurgal', 库尔加尔: 'Kurgal', 库尔加: 'Kurgal',
        特克罗德: 'Tecrod', 特克罗: 'Tecrod', 泰克罗德: 'Tecrod',
        乌拉曼: 'Ulaman', 尤拉曼: 'Ulaman',
      };
      const lines = [`Glorifying the defilement of ${stripTimelessSeedSeparators(n)} souls in tribute to ${map[rawName] ?? 'Amanamu'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Abyss');
      if (unstable) lines.push('Desecration makes this item Unstable');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^(?:纪念|[缅緬]怀|追忆)\s*(\d[\d,，]*)\s*(?:件|个|项)(沃拉娜|弗拉娜|梅德韦德|梅德维德|梅德伟德?|欧罗什|奥尔罗斯|奥罗斯|乌特雷德|尤特雷德)(?:世系|血脉|家族)值得(?:传唱|歌[颂頌]|铭记)的事[迹蹟](\s+范围[内中]的天赋被卡古(?:兰|尔|爾)(?:抑制|征服))?[。.]?$/,
    toEn: (_, n, rawName, conq) => {
      const map: Record<string, string> = {
        沃拉娜: 'Vorana', 弗拉娜: 'Vorana',
        梅德韦德: 'Medved', 梅德维德: 'Medved', 梅德伟德: 'Medved', 梅德伟: 'Medved',
        欧罗什: 'Olroth', 奥尔罗斯: 'Olroth', 奥罗斯: 'Olroth',
        乌特雷德: 'Uhtred', 尤特雷德: 'Uhtred',
      };
      const lines = [`Remembrancing ${stripTimelessSeedSeparators(n)} songworthy deeds by the line of ${map[rawName] ?? 'Vorana'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Kalguur');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^以(多里亚尼|多利亚尼|夏巴夸亚|希巴夸|芝巴夸|阿华纳|阿瓦纳|阿胡阿纳|泽佛伊|泽菲|泽尔菲|泽佛依|马兹科特|玛兹科托)(?:的名义|之名)用?\s*(\d[\d,，]*)\s*(?:名|个)?(?:祭品|献祭者?)的?(?:之血|鲜血)(?:浸染|沐浴)(\s+范围[内中]的天赋被瓦尔(?:征服|抑制))?[。.]?$/,
    toEn: (_, rawName, n, conq) => {
      const map: Record<string, string> = {
        多里亚尼: 'Doryani', 多利亚尼: 'Doryani',
        夏巴夸亚: 'Xibaqua', 希巴夸: 'Xibaqua', 芝巴夸: 'Xibaqua',
        阿华纳: 'Ahuana', 阿瓦纳: 'Ahuana', 阿胡阿纳: 'Ahuana',
        泽佛伊: 'Zerphi', 泽菲: 'Zerphi', 泽尔菲: 'Zerphi', 泽佛依: 'Zerphi',
        马兹科特: 'Mazcotl', 玛兹科托: 'Mazcotl',
      };
      const lines = [`Bathed in the blood of ${stripTimelessSeedSeparators(n)} sacrificed in the name of ${map[rawName] ?? 'Doryani'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Vaal');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^(?:沐浴[在处于]?|浸染[在处于]?)以?(多里亚尼|多利亚尼|夏巴夸亚|希巴夸|芝巴夸|阿华纳|阿瓦纳|阿胡阿纳|泽佛伊|泽菲|泽尔菲|泽佛依|马兹科特|玛兹科托)(?:的名义|之名)(?:献祭|牺牲)的\s*(\d[\d,，]*)\s*(?:名|个)?(?:祭品|人)?的?(?:之血|鲜血)中?(\s+范围[内中]的天赋被瓦尔(?:征服|抑制))?[。.]?$/,
    toEn: (_, rawName, n, conq) => {
      const map: Record<string, string> = {
        多里亚尼: 'Doryani', 多利亚尼: 'Doryani',
        夏巴夸亚: 'Xibaqua', 希巴夸: 'Xibaqua', 芝巴夸: 'Xibaqua',
        阿华纳: 'Ahuana', 阿瓦纳: 'Ahuana', 阿胡阿纳: 'Ahuana',
        泽佛伊: 'Zerphi', 泽菲: 'Zerphi', 泽尔菲: 'Zerphi', 泽佛依: 'Zerphi',
        马兹科特: 'Mazcotl', 玛兹科托: 'Mazcotl',
      };
      const lines = [`Bathed in the blood of ${stripTimelessSeedSeparators(n)} sacrificed in the name of ${map[rawName] ?? 'Doryani'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Vaal');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^(?:统率|获得|指挥)(?:卡鲁之王\s*)?(冈姆|卡奥姆|卡欧姆|考姆|拉凯尔塔|拉基亚塔|拉齐亚塔|阿克雅|阿卡娅|阿寇雅|阿寇亚|基洛瓦|奇洛瓦|克洛瓦)麾下\s*(\d[\d,，]*)\s*名(?:武士|战士|勇士)(?:的领导权)?(\s+范围[内中]的天赋被卡鲁(?:征服|抑制))?[。.]?$/,
    toEn: (_, rawName, n, conq) => {
      const map: Record<string, string> = {
        冈姆: 'Kaom', 卡奥姆: 'Kaom', 卡欧姆: 'Kaom', 考姆: 'Kaom',
        拉凯尔塔: 'Rakiata', 拉基亚塔: 'Rakiata', 拉齐亚塔: 'Rakiata',
        阿克雅: 'Akoya', 阿卡娅: 'Akoya', 阿寇雅: 'Akoya', 阿寇亚: 'Akoya',
        基洛瓦: 'Kiloava', 奇洛瓦: 'Kiloava', 克洛瓦: 'Kiloava',
      };
      const lines = [`Commanded leadership over ${stripTimelessSeedSeparators(n)} warriors under ${map[rawName] ?? 'Kaom'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Karui');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^在(?:卡鲁之王\s*)?(冈姆|卡奥姆|卡欧姆|考姆|拉凯尔塔|拉基亚塔|拉齐亚塔|阿克雅|阿卡娅|阿寇雅|阿寇亚|基洛瓦|奇洛瓦|克洛瓦)麾下(?:领导|统率|指挥)过?\s*(\d[\d,，]*)\s*名(?:勇士|武士|战士)(\s+范围[内中]的天赋被卡鲁(?:征服|抑制))?[。.]?$/,
    toEn: (_, rawName, n, conq) => {
      const map: Record<string, string> = {
        冈姆: 'Kaom', 卡奥姆: 'Kaom', 卡欧姆: 'Kaom', 考姆: 'Kaom',
        拉凯尔塔: 'Rakiata', 拉基亚塔: 'Rakiata', 拉齐亚塔: 'Rakiata',
        阿克雅: 'Akoya', 阿卡娅: 'Akoya', 阿寇雅: 'Akoya', 阿寇亚: 'Akoya',
        基洛瓦: 'Kiloava', 奇洛瓦: 'Kiloava', 克洛瓦: 'Kiloava',
      };
      const lines = [`Commanded leadership over ${stripTimelessSeedSeparators(n)} warriors under ${map[rawName] ?? 'Kaom'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Karui');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^在?(贝尔巴拉|巴尔巴拉|巴巴拉|芭芭拉|安赛娜丝|安塞娜丝|阿森纳斯|亚森娜丝|纳西玛|娜西玛|娜斯玛|德什雷特|黛丝瑞特|德虚瑞特|迪虚瑞特)的阿卡拉中(?:指派|记载|铭记|效力)了?\s*(\d[\d,，]*)\s*名?德卡拉的?(?:服务|奉献|服役)?(\s+范围[内中]的天赋被马拉克斯(?:征服|抑制))?[。.]?$/,
    toEn: (_, rawName, n, conq) => {
      const map: Record<string, string> = {
        贝尔巴拉: 'Balbala', 巴尔巴拉: 'Balbala', 巴巴拉: 'Balbala', 芭芭拉: 'Balbala',
        安赛娜丝: 'Asenath', 安塞娜丝: 'Asenath', 阿森纳斯: 'Asenath', 亚森娜丝: 'Asenath',
        纳西玛: 'Nasima', 娜西玛: 'Nasima', 娜斯玛: 'Nasima',
        德什雷特: 'Deshret', 黛丝瑞特: 'Deshret', 德虚瑞特: 'Deshret', 迪虚瑞特: 'Deshret',
      };
      const lines = [`Denoted service of ${stripTimelessSeedSeparators(n)} dekhara in the akhara of ${map[rawName] ?? 'Balbala'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Maraketh');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^(?:指派|记载|表扬)\s*(\d[\d,，]*)\s*名?德卡拉在(贝尔巴拉|巴尔巴拉|巴巴拉|芭芭拉|安赛娜丝|安塞娜丝|阿森纳斯|亚森娜丝|纳西玛|娜西玛|娜斯玛|德什雷特|黛丝瑞特|德虚瑞特|迪虚瑞特)的阿卡拉中的?(?:服务|奉献|服役)(\s+范围[内中]的天赋被马拉克斯(?:征服|抑制))?[。.]?$/,
    toEn: (_, n, rawName, conq) => {
      const map: Record<string, string> = {
        贝尔巴拉: 'Balbala', 巴尔巴拉: 'Balbala', 巴巴拉: 'Balbala', 芭芭拉: 'Balbala',
        安赛娜丝: 'Asenath', 安塞娜丝: 'Asenath', 阿森纳斯: 'Asenath', 亚森娜丝: 'Asenath',
        纳西玛: 'Nasima', 娜西玛: 'Nasima', 娜斯玛: 'Nasima',
        德什雷特: 'Deshret', 黛丝瑞特: 'Deshret', 德虚瑞特: 'Deshret', 迪虚瑞特: 'Deshret',
      };
      const lines = [`Denoted service of ${stripTimelessSeedSeparators(n)} dekhara in the akhara of ${map[rawName] ?? 'Balbala'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Maraketh');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^[赞讚][美颂]\s*(\d[\d,，]*)\s*名被?(?:大圣堂武僧|大圣堂教宗|最高圣堂武僧|圣堂大主教|高阶圣堂|神主)\s*(多米纳斯|多明纳斯|玛萨留斯|马克萨留斯|麦萨留斯|阿瓦留斯|亚瓦留斯|维纳留斯|薇纳留斯|维纳瑞斯)?转化的新信徒(\s+范围[内中]的天赋被(?:圣堂武僧|圣堂教团)(?:征服|抑制))?[。.]?$/,
    toEn: normalizeTemplarSeed,
  },
  {
    zhPattern: /^雕刻以(?:[赞讚][颂美]|荣耀)(?:大圣堂武僧|大圣堂教宗|最高圣堂武僧|圣堂大主教|高阶圣堂|神主)\s*(多米纳斯|多明纳斯|玛萨留斯|马克萨留斯|麦萨留斯|阿瓦留斯|亚瓦留斯|维纳留斯|薇纳留斯|维纳瑞斯)?转化的\s*(\d[\d,，]*)\s*名新信徒(\s+范围[内中]的天赋被(?:圣堂武僧|圣堂教团)(?:征服|抑制))?[。.]?$/,
    toEn: (_, name, seed, conquest) => normalizeTemplarSeed(_, seed, name, conquest),
  },
  {
    zhPattern: /^荣耀雕像\s*(\d[\d,，]*)\s*来自(?:大圣堂武僧|大圣堂教宗|最高圣堂武僧|圣堂大主教|高阶圣堂|神主)\s*(多米纳斯|多明纳斯|玛萨留斯|马克萨留斯|麦萨留斯|阿瓦留斯|亚瓦留斯|维纳留斯|薇纳留斯|维纳瑞斯)(\s+范围[内中]的天赋被(?:圣堂武僧|圣堂教团)(?:征服|抑制))?[。.]?$/,
    toEn: normalizeTemplarSeed,
  },
  {
    zhPattern: /^(?:用|铸造|委托铸造)了?\s*(\d[\d,，]*)\s*枚(?:金币|硬币)(?:以|来)?纪念(卡迪罗|卡帝罗|维多里奥|维克塔里奥|维塔里奥|卡斯皮罗|卡斯皮洛|奇塔斯|切特斯|契图斯)(\s+范围[内中]的天赋被永恒帝国(?:征服|抑制))?[。.]?$/,
    toEn: normalizeEternalSeed,
  },
  {
    zhPattern: /^授予\s*(\d[\d,，]*)\s*枚?纪念(卡迪罗|卡帝罗|维多里奥|维克塔里奥|维塔里奥|卡斯皮罗|卡斯皮洛|奇塔斯|切特斯|契图斯)的?(?:金币|硬币)(\s+范围[内中]的天赋被永恒帝国(?:征服|抑制))?[。.]?$/,
    toEn: normalizeEternalSeed,
  },
  {
    zhPattern: /^征服\s*(\d[\d,，]*)\s*个受(特克罗德|特克罗|泰克罗德|乌拉曼|尤拉曼|古加尔|库尔加尔|库加尔|库尔加|阿曼娜姆|阿曼纳姆|阿姆纳姆)奴役的灵魂(\s+(?:范围[内中]|受影响)的天赋被深渊(?:征服|抑制))?[。.]?$/,
    toEn: (_, n, rawName, conq) => {
      const map: Record<string, string> = {
        特克罗德: 'Tecrod', 特克罗: 'Tecrod', 泰克罗德: 'Tecrod',
        乌拉曼: 'Ulaman', 尤拉曼: 'Ulaman',
        古加尔: 'Kurgal', 库加尔: 'Kurgal', 库尔加尔: 'Kurgal', 库尔加: 'Kurgal',
        阿曼娜姆: 'Amanamu', 阿曼纳姆: 'Amanamu', 阿姆纳姆: 'Amanamu',
      };
      const lines = [`Subjugating ${stripTimelessSeedSeparators(n)} souls in the thrall of ${map[rawName] ?? 'Kurgal'}`];
      if (conq) lines.push('Passives in radius are Conquered by the Abyss');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^将\s*(\d[\d,，]*)\s*个灵魂绑定于护符匣以供养(佐拉斯|索拉斯)(\s+(?:范围[内中]|受影响)的天赋被深渊(?:征服|抑制))?[。.]?$/,
    toEn: (_, n, _name, conq) => {
      const lines = [`Binding ${stripTimelessSeedSeparators(n)} souls to phylacteries to sustain Zorath`];
      if (conq) lines.push('Passives in radius are Conquered by the Abyss');
      return lines.join('\n');
    },
  },
  {
    zhPattern: /^\+(\d+)\s*点?(?:贡品|贡礼)$/,
    toEn: (_, n) => `+${n} to Tribute`,
  },
  {
    zhPattern: /^(?:贡品|贡礼)\s*\+(\d+)$/,
    toEn: (_, n) => `+${n} to Tribute`,
  },
  {
    zhPattern: /^(?:贡品|贡礼)(提高|增加|降低|减少)\s*(\d+)%$/,
    toEn: (_, dir, n) => `${n}% ${dir === '降低' || dir === '减少' ? 'reduced' : 'increased'} Tribute`,
  },
  {
    zhPattern: /^\+(\d+)\s*点?(?:虔诚|奉献)$/,
    toEn: (_, n) => `+${n} to Devotion`,
  },
  {
    zhPattern: /^仅限\s*[:：]\s*(\d+)\s*(?:历史|史实)$/,
    toEn: (_, n) => `Limited to: ${n} Historic`,
  },
  { zhPattern: /^每有(?:高[于於]|超[过過])\s*0%\s*的\s*(\d+(?:\.\d+)?)%\s*混沌抗性(?:上限)?[，,]?\s*[将將](?:最大生命|生命上限)的\s*(\d+(?:\.\d+)?)%\s*[转轉]化[为為](?:[双雙]|[两兩])倍的[护護]甲$/, toEn: (_, res, life) => `Convert ${life}% of maximum Life to twice as much Armour per ${res}% Chaos Resistance above 0%` },
  { zhPattern: /^具有能量[护護]盾[时時][，,]?\s*以[护護]甲的 (\d+)% 防[守御禦]$/, toEn: (_, n) => `Defend with ${n}% of Armour while you have Energy Shield` },
  { zhPattern: /^未[处處][于於]低能量[护護]盾[时時][，,]?\s*以[护護]甲的 (\d+)% 防[守御禦]$/, toEn: (_, n) => `Defend with ${n}% of Armour while not on Low Energy Shield` },
  { zhPattern: /^以[护護]甲的 (\d+)% 防[守御禦]$/, toEn: (_, n) => `Defend with ${n}% of Armour` },
  { zhPattern: /^[持][续續][伤傷]害[无無]法穿透你的能量[护護]盾$/, toEn: () => `Damage over Time cannot bypass your Energy Shield` },
  { zhPattern: /^每消耗总计 (\d+) 点怒火，获得 (\d+) 点德鲁伊之力$/, toEn: (_, rage, n) => `Gain ${n} Druidic Prowess per ${rage} Rage Spent` },
  { zhPattern: /^使用时被(猫头鹰|巨蛇|狂猿|巨熊|野猪|蛮牛|恶狼|雄鹿|灵猫|头狼|枭|豹|蛇)之灵附身 (\d+(?:\.\d+)?) 秒$/, toEn: (_, t, n) => `Possessed by Spirit Of The ${({ 猫头鹰: 'Owl', 巨蛇: 'Serpent', 狂猿: 'Primate', 巨熊: 'Bear', 野猪: 'Boar', 蛮牛: 'Ox', 恶狼: 'Wolf', 雄鹿: 'Stag', 灵猫: 'Cat', 头狼: 'Wolf', 枭: 'Owl', 豹: 'Cat', 蛇: 'Serpent' } as Record<string, string>)[t]} for ${n} seconds on use` },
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
  { zhPattern: /^具有 (\d+) 个(?:护符|咒符)栏$/, toEn: (_, n) => `Has ${n} Charm Slots` },
  { zhPattern: /^生命药剂回复总降 (\d+)%$/, toEn: (_, n) => `${n}% less Life Flask Recovery` },
  { zhPattern: /^闪避翻滚距离 \+(\d+(?:\.\d+)?) 米$/, toEn: (_, n) => `+${n} metres to Dodge Roll Distance` },
  { zhPattern: /^闪避翻滚速度提高 (\d+)%$/, toEn: (_, n) => `${n}% faster Dodge Roll` },
  { zhPattern: /^若你近期没有使用闪避翻滚，则护甲提高 (\d+)%$/, toEn: (_, n) => `${n}% increased Armour if you haven't Dodge Rolled Recently` },
  { zhPattern: /^闪避翻滚时，获得相当于失去的能量护盾 (\d+)% 的 防卫，持续 (\d+) 秒$/, toEn: (_, n, t) => `Gain Guard equal to ${n}% of missing Energy Shield for ${t} seconds when you Dodge Roll` },
  { zhPattern: /^法术暴击会粉碎护甲，相当于造成物理伤害的 (\d+)%$/, toEn: (_, n) => `Critical Hits with Spells Break Armour equal to ${n}% of Physical Damage dealt` },
  { zhPattern: /^\+(\d+) 傀儡大师层数上限$/, toEn: (_, n) => `+${n} to Maximum Puppet Master Stacks` },
  { zhPattern: /^使用命令技能时，有 (\d+)% 的溢出几率获得一层傀儡大师$/, toEn: (_, n) => `${n}% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill` },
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
  { zhPattern: /^当你在场时，伙伴获得\s*(?:等同于\s*)?(\d+)%\s*(?:的)?伤害(?:作为|的)额外随机元素伤害$/, toEn: (_, n) => `Companions in your Presence Gain ${n}% of Damage as Extra Damage of a random Element` },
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
  { zhPattern: /^(?:护符|咒符)每秒获得 (\d+(?:\.\d+)?) 次充能$/, toEn: (_, n) => `Charms gain ${n} Charges per second` },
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
  {
    zhPattern: /^每有\s*(\d+|一)\s*级(?:玩家)?等级[，,]?\s*\+(\d+)\s*(闪避值|能量护盾上限|符文结界上限)$/,
    toEn: (_, step, n, stat) => {
      const defence = stat === '闪避值' ? 'Evasion Rating'
        : stat === '能量护盾上限' ? 'maximum Energy Shield' : 'maximum Runic Ward';
      return `+${n} to ${defence} per ${step === '一' || Number(step) === 1 ? 'Level' : `${step} player levels`}`;
    },
  },
  { zhPattern: /^(?:[没沒]有|无)能量护盾$/, toEn: () => 'Has no Energy Shield' },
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
  {
    zhPattern: /^(?:你被|你?受到的?)(感电|冰缓|冻结|冰冻|点燃|流血|中毒)的?持续时间(?:降低|减少|缩短)\s*(\d+)%$/,
    toEn: (_, kind, n) => {
      const ailments: Record<string, string> = {
        感电: 'Shock', 冰缓: 'Chill', 冻结: 'Freeze', 冰冻: 'Freeze', 点燃: 'Ignite', 流血: 'Bleed', 中毒: 'Poison',
      };
      return `${n}% reduced ${ailments[kind]} Duration on you`;
    },
  },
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
    toEn: (_, v) => `${v}% increased Global Armour, Evasion and Energy Shield per Socket filled`,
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
    toEn: (_, v) => `${v}% increased effect of Socketed Augment Items`,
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
    zhPattern: /^最大(火焰|冰霜|冰冷|闪电|混沌)抗性(?:提高|增加)?\s*\+?(\d+)%$/,
    toEn: (_, el, v) => `+${v}% to maximum ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Resistance`,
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
    zhPattern: /^魔力(?:再生率|再生速度|回复速度)(提高|增加|降低|减少)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, dir, v) => `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Mana Regeneration Rate`,
  },
  {
    zhPattern: /^生命(?:再生率|再生速度|回复率)(提高|增加|降低|减少)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, dir, v) => `${v}% ${dir === '提高' || dir === '增加' ? 'increased' : 'reduced'} Life Regeneration rate`,
  },
  {
    zhPattern: /^你(?:产生|制造)的?奉献地面的?效果(?:提高|增加)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `${v}% increased Effect of Consecrated Ground you create`,
  },
  {
    zhPattern: /^\+(\d+(?:\.\d+)?)%\s*中毒(?:的)?持续伤害加成$/,
    toEn: (_, v) => `+${v}% to Damage over Time Multiplier for Poison`,
  },
  {
    zhPattern: /^法术技能的?持续伤害加成\s*\+(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `+${v}% to Damage Over Time Multiplier with Spell Skills`,
  },
  {
    zhPattern: /^攻击造成的物理伤害(?:提高|增加)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `${v}% increased Attack Physical Damage`,
  },
  {
    zhPattern: /^物理伤害在使用双手近战武器时(?:提高|增加)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `${v}% increased Physical Damage with Two Handed Melee Weapons`,
  },
  {
    zhPattern: /^双持武器时[，,]?\s*攻击技能的伤害(?:提高|增加)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, v) => `Attack Skills deal ${v}% increased Damage while Dual Wielding`,
  },
  {
    zhPattern: /^(攻击|法术)范围伤害(?:提高|增加)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, kind, v) => `${v}% increased ${kind === '攻击' ? 'Attack' : 'Spell'} Area Damage`,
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
    zhPattern: /^在场的友军获得(?:相当于伤害\s*(\d+)%\s*的|等同于\s*(\d+)%\s*伤害的)额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, a, b, el) =>
      `Allies in your Presence Gain ${a || b}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^在场的敌人获得(?:相当于伤害\s*(\d+)%\s*的|等同于\s*(\d+)%\s*伤害的)额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, a, b, el) =>
      `Enemies in your Presence Gain ${a || b}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^若你可以获得(暴击球|狂怒球|耐力球|能量球)[，,]?\s*则在场的友军直接获得相应的\1$/,
    toEn: (_, c) => {
      const chargeMap: Record<string, string> = {
        暴击球: 'a Power Charge',
        狂怒球: 'a Frenzy Charge',
        耐力球: 'an Endurance Charge',
        能量球: 'a Charge',
      };
      return `If you would gain ${chargeMap[c] ?? 'a Charge'}, Allies in your Presence gain that Charge instead`;
    },
  },
  {
    zhPattern: /^在场的敌人根据最低的抗性抵抗元素伤害$/,
    toEn: () => 'Enemies in your Presence resist Elemental Damage based on their Lowest Resistance',
  },
  {
    zhPattern: /^(?:(?:属性|能力值)需求(?:降低|减少)\s*(\d+)%|(?:降低|减少)\s*(\d+)%\s*(?:属性|能力值)需求)$/,
    toEn: (_, a, b) => `${a || b}% reduced Attribute Requirements`,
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
    zhPattern: /^技能效果持续时间(?:提高|增加|延长)\s*(\d+)%$/,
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
    zhPattern: /^获得等同于\s*(\d+)%\s*伤害的额外(物理|火焰|冰霜|冰冷|闪电|混沌)伤害$/,
    toEn: (_, v, el) => `Gain ${v}% of Damage as Extra ${ZH_DAMAGE_TYPE_TO_EN[el] ?? el} Damage`,
  },
  {
    zhPattern: /^获得等同于\s*(\d+)%\s*伤害的额外所有元素伤害$/,
    toEn: (_, v) => `Gain ${v}% of Damage as Extra Damage of all Elements`,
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
    zhPattern: /^药剂(?:回复的(生命|魔力)|的(生命|魔力)回复)(?:提高|增加)\s*(\d+(?:\.\d+)?)%$/,
    toEn: (_, lead, tail, v) => `${v}% increased ${(lead || tail) === '生命' ? 'Life' : 'Mana'} Recovery from Flasks`,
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
    toEn: (_, v) => `Gain additional Ailment Threshold equal to ${v}% of maximum Energy Shield`,
  },
  {
    zhPattern: /^将?(?:最大能量护盾|能量护盾上限)的\s*(\d+(?:\.\d+)?)%\s*(?:加入|加至|附加至)(?:你的)?(晕眩|异常状态)(?:阈值|门槛)$/,
    toEn: (_, v, kind) => `Add ${v}% of maximum Energy Shield to your ${kind === '晕眩' ? 'Stun' : 'Ailment'} Threshold`,
  },
];

const EN_TO_ZH_RULES: EnToZhRule[] = [
  {
    enPattern: /^(?:Has )?\+(\d+) to (Evasion Rating|maximum Energy Shield|maximum Runic Ward) per (?:(\d+) )?player levels?$/i,
    toZh: (_, n, stat, step) => {
      const defence = stat.toLowerCase() === 'evasion rating' ? '闪避值'
        : stat.toLowerCase() === 'maximum energy shield' ? '能量护盾上限' : '符文结界上限';
      return `每有${!step || Number(step) === 1 ? '一级' : ` ${step} 级`}玩家等级，+${n} ${defence}`;
    },
  },
  { enPattern: /^\+(\d+) to maximum Life$/i, toZh: (_, v) => `最大生命 +${v}` },
  { enPattern: /^\+(\d+) to maximum Mana$/i, toZh: (_, v) => `最大魔力 +${v}` },
  { enPattern: /^\+(\d+) to maximum Energy Shield$/i, toZh: (_, v) => `最大能量护盾 +${v}` },
  { enPattern: /^\+(\d+) to Spirit$/i, toZh: (_, v) => `最大精魂 +${v}` },
  { enPattern: /^(\d+)% increased maximum Life$/i, toZh: (_, v) => `最大生命提高 ${v}%` },
  { enPattern: /^(\d+)% increased maximum Energy Shield$/i, toZh: (_, v) => `最大能量护盾提高 ${v}%` },
  { enPattern: /^(\d+)% increased Energy Shield$/i, toZh: (_, v) => `能量护盾提高 ${v}%` },
  // PoE 1 base item implicit templates (experimented bases, tinctures, heist, flasks, talismans)
  { enPattern: /^Gain (an|\d+) Endurance, Frenzy or Power Charges? every (\d+) seconds$/i, toZh: (_, n, s) => `每 ${s} 秒获得 ${n.toLowerCase() === 'an' ? '1' : n} 个耐力、狂怒或暴击球` },
  { enPattern: /^(\d+)% chance when you pay a Skill's Cost to gain that much Mana$/i, toZh: (_, v) => `支付技能消耗时有 ${v}% 几率回复等量魔力` },
  { enPattern: /^Secrets of Suffering$/i, toZh: () => '苦痛之秘' },
  { enPattern: /^Hits with this Weapon ignore Enemy Physical Damage Reduction$/i, toZh: () => '该武器击中无视敌人物理伤害减免' },
  { enPattern: /^(\d+)% reduced Cooldown Recovery Rate for throwing Traps$/i, toZh: (_, v) => `投掷陷阱的冷却回复速度降低 ${v}%` },
  { enPattern: /^Trap Skills have (\d+)% increased Skill Effect Duration$/i, toZh: (_, v) => `陷阱技能的技能效果持续时间延长 ${v}%` },
  { enPattern: /^Creates Chilled Ground on Use$/i, toZh: () => '使用时制造冰缓地面' },
  { enPattern: /^You are Crushed$/i, toZh: () => '你处于碾压状态' },
  { enPattern: /^Attack Critical Strikes ignore Enemy Monster Elemental Resistances$/i, toZh: () => '攻击暴击无视敌方怪物元素抗性' },
  { enPattern: /^Taunts Enemies within (\d+(?:\.\d+)?) metres on use$/i, toZh: (_, m) => `使用时嘲讽 ${m} 米内的敌人` },
  { enPattern: /^(\d+)% reduced Stun Threshold$/i, toZh: (_, v) => `晕眩门槛降低 ${v}%` },
  { enPattern: /^Warcries Exert (\d+) additional Attacks?$/i, toZh: (_, n) => `战吼额外增助 ${n} 次攻击` },
  { enPattern: /^Trigger Level (\d+) Fiery Impact on Melee Hit with this Weapon$/i, toZh: (_, lv) => `使用该武器近战击中时触发 ${lv} 级烈焰冲击` },
  { enPattern: /^Trigger Level (\d+) Flame Dash when you use a Socketed Skill$/i, toZh: (_, lv) => `使用插槽中技能时触发 ${lv} 级烈焰冲刺` },
  { enPattern: /^Trigger Level (\d+) Summon Taunting Contraption when you use a Flask$/i, toZh: (_, lv) => `使用药剂时触发 ${lv} 级召唤嘲讽装置` },
  { enPattern: /^(\d+)% chance to Freeze with Melee Weapons$/i, toZh: (_, v) => `近战武器有 ${v}% 几率冰冻敌人` },
  { enPattern: /^(\d+)% chance to Shock with Melee Weapons$/i, toZh: (_, v) => `近战武器有 ${v}% 几率感电敌人` },
  { enPattern: /^(\d+)% increased Effect of Chill from Melee Weapons$/i, toZh: (_, v) => `近战武器造成的冰缓效果提高 ${v}%` },
  { enPattern: /^(\d+)% increased Effect of Shock from Melee Weapons$/i, toZh: (_, v) => `近战武器造成的感电效果提高 ${v}%` },
  { enPattern: /^(\d+)% reduced Enemy Stun Threshold with Melee Weapons$/i, toZh: (_, v) => `近战武器使敌人晕眩门槛降低 ${v}%` },
  { enPattern: /^(\d+)% increased Stun Duration with Melee Weapons$/i, toZh: (_, v) => `近战武器造成的晕眩持续时间延长 ${v}%` },
  { enPattern: /^Properties are doubled while in a Breach$/i, toZh: () => '在裂隙内时属性翻倍' },
  { enPattern: /^Inflict Brittle on Enemies when you Block their Damage$/i, toZh: () => '格挡敌人伤害时对其施加易碎' },
  { enPattern: /^(\d+)% increased Cooldown Recovery Rate of Movement Skills$/i, toZh: (_, v) => `位移技能的冷却回复速度提高 ${v}%` },
  { enPattern: /^Cannot roll Modifiers of Non-Physical Damage Types$/i, toZh: () => '无法骰出非物理伤害类型词缀' },
  { enPattern: /^(\d+)% increased Fish Bite Sensitivity$/i, toZh: (_, v) => `鱼咬钩灵敏度提高 ${v}%` },
  { enPattern: /^Left ring slot: (\d+)% of Lightning Damage from Hits taken as Cold Damage$/i, toZh: (_, v) => `左戒指栏位：承受击中的 ${v}% 闪电伤害转化为冰霜伤害` },
  { enPattern: /^Right ring slot: (\d+)% of Cold Damage from Hits taken as Lightning Damage$/i, toZh: (_, v) => `右戒指栏位：承受击中的 ${v}% 冰霜伤害转化为闪电伤害` },
  { enPattern: /^Left ring slot: (\d+)% reduced Duration of Ailments on You$/i, toZh: (_, v) => `左戒指栏位：你身上的异常状态持续时间缩短 ${v}%` },
  { enPattern: /^Right ring slot: (\d+)% increased Duration of Ailments on You$/i, toZh: (_, v) => `右戒指栏位：你身上的异常状态持续时间延长 ${v}%` },
  { enPattern: /^(\d+)% increased maximum Mana$/i, toZh: (_, v) => `最大魔力提高 ${v}%` },
  { enPattern: /^(\d+)% increased Armour$/i, toZh: (_, v) => `护甲提高 ${v}%` },
  { enPattern: /^(\d+)% increased Evasion Rating$/i, toZh: (_, v) => `闪避值提高 ${v}%` },
  { enPattern: /^\+(\d+) to Armour$/i, toZh: (_, v) => `护甲 +${v}` },
  { enPattern: /^\+(\d+) to Evasion Rating$/i, toZh: (_, v) => `闪避值 +${v}` },
  {
    enPattern: /^\+(\d+) to Tribute$/i,
    toZh: (_, v) => `+${v} 贡品`,
  },
  {
    enPattern: /^Gain no inherent bonus from (Strength|Dexterity|Intelligence)$/i,
    toZh: (_, attr) => `不再从${lookupStatTerm(EN_ATTR_TO_ZH, attr)}获得固有加成`,
  },
  {
    enPattern: /^(\d+)% increased (Energy Shield|maximum Energy Shield|Armour|Evasion Rating) per (\d+) (Strength|Dexterity|Intelligence)$/i,
    toZh: (_, pct, def, per, attr) => {
      const defZh =
        def.toLowerCase() === 'armour'
          ? '护甲'
          : def.toLowerCase() === 'evasion rating'
            ? '闪避值'
            : def.toLowerCase().startsWith('maximum')
              ? '最大能量护盾'
              : '能量护盾';
      return `每 ${per} 点${lookupStatTerm(EN_ATTR_TO_ZH, attr)}使${defZh}提高 ${pct}%`;
    },
  },
  {
    enPattern: /^When taking damage from Hits, (\d+)% of Life Loss is prevented, then (\d+)% of Life Loss prevented this way is Lost over (\d+) seconds$/i,
    toZh: (_, prevented, lost, sec) =>
      `承受击中伤害时，阻止 ${prevented}% 的生命损失，随后在 ${sec} 秒内失去等同于该被阻止生命损失 ${lost}% 的生命`,
  },
  {
    enPattern: /^You deal (\d+)% more Damage per (\d+) total Power of your Undead Minions$/i,
    toZh: (_, dmg, power) => `你的不死召唤生物每有 ${power} 点总强度，你造成的伤害总增 ${dmg}%`,
  },
  {
    enPattern: /^Undead Minions have (\d+)% less maximum Life$/i,
    toZh: (_, pct) => `不死召唤生物的最大生命总降 ${pct}%`,
  },
  {
    enPattern: /^Mana Recovery from Regeneration Overflows maximum Mana$/i,
    toZh: () => '魔力再生提供的魔力回复可溢出最大魔力',
  },
  {
    enPattern: /^Regenerate (\d+) Life per second per (\d+) Life spent in the past (\d+) seconds$/i,
    toZh: (_, regen, spent, sec) => `过去 ${sec} 秒内每消耗 ${spent} 点生命，每秒再生 ${regen} 点生命`,
  },
  {
    enPattern: /^(\d+)% more Life Cost of Skills$/i,
    toZh: (_, pct) => `技能的生命消耗总增 ${pct}%`,
  },
  {
    enPattern: /^Projectiles do one of the following at random:$/i,
    toZh: () => '投射物随机触发以下效果之一：',
  },
  {
    enPattern: /^Projectiles do one of the following at random:\s*Fork an additional time,\s*Chain an additional time,\s*Chain from Terrain an additional time,\s*Cannot collide with targets$/i,
    toZh: () => '投射物随机触发以下效果之一：额外分裂 1 次、额外连锁 1 次、从地形额外连锁 1 次、无法与目标碰撞',
  },
  {
    enPattern: /^Fork an additional time$/i,
    toZh: () => '额外分裂 1 次',
  },
  {
    enPattern: /^Chain an additional time$/i,
    toZh: () => '额外连锁 1 次',
  },
  {
    enPattern: /^Chain from Terrain an additional time$/i,
    toZh: () => '从地形额外连锁 1 次',
  },
  {
    enPattern: /^Cannot collide with targets$/i,
    toZh: () => '无法与目标碰撞',
  },
  {
    enPattern: /^Limited to:\s*(\d+)\s*Historic$/i,
    toZh: (_, n) => `仅限：${n} 历史`,
  },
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
  {
    enPattern: /^Corrupting will always result in change$/i,
    toZh: () => '腐化必定会产生变化',
  },
  {
    enPattern: /^\+(\d+) to Level of all Nova Skill(?:s| Gems)$/i,
    toZh: (_, v) => `所有新星技能宝石等级 +${v}`,
  },
  {
    enPattern: /^Increases and Reductions to Movement Speed also apply to Energy Shield Recharge Rate$/i,
    toZh: () => '移动速度的提高和降低也会作用于能量护盾充能速率',
  },
];

export const UNSCALABLE_VALUE_SUFFIX = /\s*[—–-]\s*(?:Unscalable Value|无法缩放的数值|無法縮放的數值|数值不可调整|數值不可調整)\s*$/i;

/** Normalize Unicode dash separators inside parenthesized numeric ranges like `(10—20)` or `(-20–-10)` to ASCII `-`. */
export function normalizeNumericRangeSeparators(line: string): string {
  return line.replace(/\(([+-]?\d+(?:\.\d+)?)\s*[–—]\s*([+-]?\d+(?:\.\d+)?)\)/g, '($1-$2)');
}

/** Advanced clipboard text shows the actual roll before the possible range. */
export function stripRolledValueRanges(line: string): string {
  return line.replace(/([+-]?\d+(?:\.\d+)?)[^\S\r\n]*\([+-]?\d+(?:\.\d+)?(?:\s*[-–—]\s*[+-]?\d+(?:\.\d+)?)?\)/g, '$1');
}

const POB_RANGE_TAG_RE = /\{range:([^}]+)\}/i;

/**
 * Resolves Path of Building item range syntax such as
 * `{range:0.5}+(27-37)% to Chaos Resistance` -> `{range:0.5}+32% to Chaos Resistance`
 * and multi-range `{range:0,1}Adds (1-7) to (931-1117) Lightning Damage`.
 */
export function interpolatePobRanges(rawLine: string): string {
  if (!rawLine.includes('(')) return rawLine;
  const rangeTag = rawLine.match(POB_RANGE_TAG_RE);
  const ratios = rangeTag
    ? rangeTag[1]!
        .split(',')
        .map((s) => Number(s.trim()))
        .filter(Number.isFinite)
        .map((n) => Math.min(1, Math.max(0, n)))
    : [];
  let rangeIdx = 0;

  return normalizeNumericRangeSeparators(stripRolledValueRanges(rawLine)).replace(
    /(\+?)\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\)/g,
    (_all, plus: string, minStr: string, maxStr: string) => {
      const mn = Number(minStr);
      const mx = Number(maxStr);
      if (!Number.isFinite(mn) || !Number.isFinite(mx)) return _all;
      const effectiveRatio = ratios[rangeIdx] ?? ratios[0] ?? 0.5;
      rangeIdx++;
      const isFloat = minStr.includes('.') || maxStr.includes('.');
      const val = mn + (mx - mn) * effectiveRatio;
      const rounded = isFloat ? Math.round(val * 10) / 10 : Math.round(val);
      return (rounded < 0 ? '' : plus) + rounded;
    },
  );
}

/**
 * Normalizes a Chinese (or already English) modifier line into canonical English
 * so `@webpob/calc`'s ModParser produces identical results regardless of input language.
 */
const POE2_CN_FIXED_STATS: Record<string, string> = {
  '可以重置锐眼词缀': 'Can roll Deadeye Modifiers',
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
  '生命偷取除物理伤害外也根据冰霜伤害恢复': 'Life Leech recovers based on your Cold damage as well as Physical damage',
  '生命偷取除物理伤害外也根据冰霜伤害回复': 'Life Leech recovers based on your Cold damage as well as Physical damage',
  '生命偷取回复量由你的元素伤害和物理伤害决定': 'Life Leech recovers based on your Elemental damage as well as Physical damage',
  '生命偷取回复量由你的混沌伤害而非物理伤害决定': 'Life Leech recovers based on your Chaos damage instead of Physical damage',
  '艾格纳之牙造成流血': 'Fangs of Agnar inflicts Bleeding',
  '副手装备时，迅猛突刺击中时会施加被招架': 'Engage applies Parried on Hit while in Off-hand',
  '主手装备时，击中时不会移除被招架减益': 'Hits do not remove the Parried Debuff while in your Main Hand',
  '主手装备时，所有击中均视作消耗了被招架减益': 'All Hits count as Consuming the Parried Debuff while in your Main Hand',
  '装备在你的主手时，击中不会移除被招架减益': 'Hits do not remove the Parried Debuff while in your Main Hand',
  '装备在你的主手时，击中时不会移除被招架减益': 'Hits do not remove the Parried Debuff while in your Main Hand',
  '装备在你的主手时，所有击中均视作消耗了被招架减益': 'All Hits count as Consuming the Parried Debuff while in your Main Hand',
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
  '你身上的冰缓效果反转': 'The Effect of Chill on you is reversed',
  '你受到的冰缓效果反转': 'The Effect of Chill on you is reversed',
  '你身上的冰缓效果会反转': 'The Effect of Chill on you is reversed',
  '作用在你身上的冰缓效果反转': 'The Effect of Chill on you is reversed',
  '你身上的冰緩效果反轉': 'The Effect of Chill on you is reversed',
  '你受到的冰緩效果反轉': 'The Effect of Chill on you is reversed',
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
  '历史': 'Historic',
  '渎灵会使物品不稳定': 'Desecration makes this item Unstable',
  '渎灵会使物品不稳定。': 'Desecration makes this item Unstable',
  '可被元素地面效果加持的风系技能可被多种元素地面效果加持': 'Wind Skills which can be boosted by Elemental Ground Surfaces can be boosted by multiple Elemental Ground Surfaces',
  '可被元素地面效果加持的风系技能视作 被点燃地面，感电地面和冰缓地面加持': 'Wind Skills which can be boosted by Elemental Ground Surfaces count as being boosted by Ignited, Shocked, and Chilled Ground',
  '无法使用生命药剂 非传奇生命药剂的效果持续生效 生命药剂的回复效果无法瞬间完成 你的生命药剂回复效果仅对你自己生效': 'Cannot use Life Flasks\nNon-Unique Life Flasks apply their Effects constantly\nRecovery from Life Flasks cannot be Instant\nRecovery from your Life Flasks cannot be applied to anything other than you',
};

/** PoE 2 Desktop PoB uses different critical-stat wording from PoE 1. */
export function normalizeStatLineToPoe2En(rawLine: string, options?: { target?: 'import' | 'export'; item?: boolean }): string {
  if (typeof rawLine !== 'string') return '';
  rawLine = rawLine.replace(/^\+(\d+) to Storm Limit$/i, '+$1 to Limit of Storm Skills');
  if (/[\r\n]/.test(rawLine)) {
    // Attempt full multi-line template match before splitting on \r?\n
    // (so multi-line entries in CRAFT_ITEM_CLIENT_TEMPLATES and POE2_CN_FIXED_STATS match).
    if (rawLine.length <= MAX_STAT_LINE_CHARS && /[\u3400-\u9fff]/.test(rawLine)) {
      const resolvedBlock = POB_RANGE_TAG_RE.test(rawLine) ? interpolatePobRanges(rawLine) : rawLine;
      const blockTags = resolvedBlock.match(/^(?:\{[^}]+\})+/)?.[0] ?? '';
      const strippedBlock = resolvedBlock.slice(blockTags.length);
      const cleanedBlock = toSimplifiedZh(
        interpolatePobRanges(strippedBlock)
          .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
          .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
          .replace(/\{[^}]+\}/g, '')
          .replace(
            /[（(]\s*(?:已增强|已增強|未满足|未滿足|基底|固有|固定|工艺|工藝|附魔|符文|分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定|[亵褻][渎瀆]|渎灵|瀆靈|深渊|深淵|已腐化|已污染|已汙染|变异|變異|增幅|镶嵌物|鑲嵌物)\s*[）)]/g,
            '',
          )
          .replace(/\s+/g, ' ')
          .trim(),
      );
      if (cleanedBlock) {
        const wholeMatch =
          normalizeClientDescription(cleanedBlock) ??
          normalizeClientDescription(cleanedBlock.replace(/增加/g, '提高').replace(/减少/g, '降低')) ??
          POE2_CN_FIXED_STATS[cleanedBlock];
        if (wholeMatch) {
          return normalizeStatLineToPoe2En(blockTags + wholeMatch, options);
        }
      }
    }
    const lines = rawLine.split(/\r?\n/);
    if (lines.length > MAX_STAT_BLOCK_LINES) {
      return lines
        .slice(0, MAX_STAT_BLOCK_LINES)
        .map((line) => normalizeStatLineToPoe2En(line, options))
        .concat(lines.slice(MAX_STAT_BLOCK_LINES))
        .join('\n');
    }
    return lines.map((line) => normalizeStatLineToPoe2En(line, options)).join('\n');
  }
  if (rawLine.length > MAX_STAT_LINE_CHARS) return rawLine;
  if (/^\s*(?:#|\/\/)/.test(rawLine) || !rawLine.trim()) return rawLine;
  const resolvedRaw = POB_RANGE_TAG_RE.test(rawLine) ? interpolatePobRanges(rawLine) : rawLine;
  const tags = resolvedRaw.match(/^(?:\{[^}]+\})+/)?.[0] ?? '';
  const hasCjk = /[\u3400-\u9fff]/.test(resolvedRaw);
  const hasAugmenterWord = /增幅器/.test(toSimplifiedZh(resolvedRaw));
  return normalizeStatLineToEn(resolvedRaw.slice(tags.length), 'poe2').split(/\r?\n/).map(line => {
    const critical = line
    .replace(/Elemental Damage with Attacks$/, match => /攻击技能的元素伤害/.test(resolvedRaw) ? 'Elemental Damage with Attack Skills' : match)
    .replace(/Critical Strike Chance/gi, 'Critical Hit Chance')
    .replace(/([+-]?\d+(?:\.\d+)?)% to (?:Global )?Critical Strike Multiplier/gi, (_, value: string) =>
      `${Math.abs(Number(value))}% ${Number(value) < 0 ? 'reduced' : 'increased'} Critical Damage Bonus`);
    // Existing importer consumers retain their accepted non-critical aliases.
    // Desktop export also needs the exact wording recognized by upstream Lua.
    if (options?.target === 'import') {
      // Preserve the established ASCII import alias, while restoring the exact
      // Augment Items scope from native client wording for local rune scaling.
      let imported = critical.replace(/^Gain ([\d.]+)% of Damage as Extra Elemental Damage$/i, 'Gain $1% of Damage as Extra Damage of all Elements');
      // Shared TW wording does not mention an augmenter. Keep the generic
      // socketed-item alias for non-item contexts and that legacy wording.
      if ((!options.item && hasAugmenterWord) || /鑲嵌的物品效果/.test(resolvedRaw)) {
        imported = imported.replace(/effect of Socketed Augment Items/gi, 'effect of Socketed Items');
      }
      if (hasCjk && /% of Armour also applies to Elemental Damage$/.test(imported)) {
        imported = interpolatePobRanges(imported).replace(/^\+/, '');
      }
      // Both client languages omit "maximum" in percentage on-kill recovery.
      // The PoE 2 item description is still a percentage of the maximum pool.
      if (options.item && hasCjk) {
        imported = imported.replace(/^Recover ([\d.]+)% of (Life|Mana|Energy Shield) on Kill$/i, 'Recover $1% of maximum $2 on Kill');
      }
      return tags + imported;
    }
    const allElements = critical.match(/^Gain ([\d.]+)% of Damage as Extra (?:Elemental Damage|Damage of all Elements)$/i);
    if (allElements) {
      return ['Fire', 'Cold', 'Lightning'].map(type => `${tags}Gain ${allElements[1]}% of Damage as Extra ${type} Damage`).join('\n');
    }
    const localDefence = options?.item && critical.match(/^(?:Has )?\+([\d.]+) to (Evasion Rating|(?:maximum )?Energy Shield|Armour|(?:maximum )?Runic Ward) per (?:(\d+) player levels|(?:player )?level)$/i);
    if (localDefence) {
      const defence = /energy shield/i.test(localDefence[2]!) ? 'maximum Energy Shield' : localDefence[2];
      const interval = localDefence[3] ? `${localDefence[3]} player levels` : 'player level';
      return `${/\{unscalable\}/i.test(tags) ? tags : '{unscalable}' + tags}Has +${localDefence[1]} to ${defence} per ${interval}`;
    }
    let exported = critical
    .replace(/^Reflects your other Ring$/i, 'Reflects opposite Ring')
    .replace(/increased effect of (Prefix|Suffix) Modifiers/gi, (_, kind: string) => `increased Effect of ${kind.toLowerCase() === 'prefix' ? 'Prefixes' : 'Suffixes'}`)
    .replace(/effect of Socketed Items/gi, 'effect of Socketed Augment Items')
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
    if (options?.item && hasCjk) {
      exported = exported.replace(/^Recover ([\d.]+)% of (Life|Mana|Energy Shield) on Kill$/i, 'Recover $1% of maximum $2 on Kill');
    }
    return tags + exported;
  }).join('\n');
}

// PoE 2 non-ascendancy keystones through 1_0 and their official CN/TW names.
const POE2_JEWEL_KEYSTONES: ReadonlyArray<readonly [string, string, string]> = [
  ['Embrace the Night', '拥抱黑夜', '擁抱黑夜'],
  ['Indomitable Will', '不屈意志', '不屈意志'],
  ['Emergency Aid', '紧急救护', '緊急救護'],
  ['Trarthan Ingenuity', '特拉特斯匠心', '塔薩奇巧'],
  ['Arcane Archery', '奥法箭术', '奧術箭術'],
  ['Withering Disintegration', '枯萎崩解', '凋零崩解'],
  ["Zealot's Oath", "狂热誓言", "狂熱者的誓言"],
  ["Crimson Assault", "猩红强袭", "緋紅突擊"],
  ["Ritual Cadence", "仪式节律", "祭祀終章"],
  ["Dance with Death", "与亡共舞", "和死共舞"],
  ["Unwavering Stance", "烈士意志", "烈士意志"],
  ["Avatar of Fire", "火之化身", "火之化身"],
  ["Glancing Blows", "斗转星移", "側身之擊"],
  ["Oasis", "荒漠绿洲", "幻景綠洲"],
  ["Resonance", "共鸣", "共鳴"],
  ["Iron Reflexes", "霸体", "霸體"],
  ["Giant's Blood", "巨人之血", "巨人之血"],
  ["Vaal Pact", "瓦尔冥约", "瓦爾冥約"],
  ["Eternal Youth", "青春永驻", "青春永駐"],
  ["Conduit", "能量连接", "能量連結"],
  ["Heartstopper", "凝心者", "心靈永止"],
  ["Primal Hunger", "原始饥渴", "原初飢餓"],
  ["Necromantic Talisman", "通灵魔符", "靈能魔符"],
  ["Trusted Kinship", "情比金坚", "可信之情"],
  ["Blackflame Covenant", "黑焰血誓", "黯炎盟約"],
  ["Resolute Technique", "坚毅之心", "堅毅之心"],
  ["Ancestral Bond", "先祖魂约", "先祖魂約"],
  ["Mind Over Matter", "心灵升华", "心靈昇華"],
  ["Elemental Equilibrium", "元素之相", "元素之相"],
  ["Whispers of Doom", "灭世之语", "滅世之語"],
  ["Wildsurge Incantation", "野性涌动咒言", "荒野湧浪咒"],
  ["Scarred Faith", "创痛信仰", "創傷信仰"],
  ["Blood Magic", "祭血术", "祭血術"],
  ["Pain Attunement", "苦痛灵曲", "苦痛靈曲"],
  ["Chaos Inoculation", "异灵之体", "異靈之體"],
  ["Bulwark", "壁垒", "守護"],
  ["Eldritch Battery", "异能魔力", "異能魔力"],
  ["Lord of the Wilds", "荒野之主", "荒野領主"],
  ["Hollow Palm Technique", "空明之掌", "空掌之術"],
];

// Active gem names from the official PoE 2 catalog.
export const POE2_JEWEL_SKILLS: ReadonlyArray<readonly [string, string, string]> = [
  ["Abyssal Apparition", "深渊幻象", "深淵幻象"],
  ["Acidic Concoction", "酸性灵药", "酸性靈藥"],
  ["Alchemist's Boon", "炼金师的恩典", "煉金師恩惠"],
  ["Align Fate", "命运同调", "命運同調"],
  ["Ancestral Cry", "先祖战吼", "先祖戰吼"],
  ["Ancestral Spirits", "先祖之灵", "先祖之魂"],
  ["Ancestral Warrior Totem", "先祖战士图腾", "先祖戰士圖騰"],
  ["Animus Exchange", "命源交换", "意志轉換"],
  ["Animus Splinters", "命源碎片", "意志斷片"],
  ["Apocalypse", "天灾", "壞滅災變"],
  ["Arc", "电弧", "電弧"],
  ["Archmage", "大法师", "大法師"],
  ["Archon of Chayula", "夏乌拉执政官", "夏烏拉統治者"],
  ["Arctic Armour", "极地装甲", "極地裝甲"],
  ["Arctic Howl", "极地战嚎", "極地狂嚎"],
  ["Armour Breaker", "摧甲重击", "護甲碎擊"],
  ["Armour Piercing Rounds", "贯甲弹药", "穿甲彈藥"],
  ["Artillery Ballista", "火力弩炮", "火砲砲塔"],
  ["Attrition", "持久鏖战", "損耗"],
  ["Azmerian Swarms", "阿兹莫里虫群", "阿茲莫里群落"],
  ["Azmerian Wolf", "阿兹莫里巨狼", "阿茲莫里巨狼"],
  ["Ball Lightning", "天雷之珠", "天雷之珠"],
  ["Barkskin", "树肤术", "木質外膚"],
  ["Barrage", "弹幕", "彈幕"],
  ["Barrier Invocation", "屏障咒言", "屏障祈願"],
  ["Basic Bolt", "基础弩箭", "基礎弩箭"],
  ["Berserk", "盛怒", "狂戰"],
  ["Bitter Dead", "苦涩死亡", "苦澀衰亡"],
  ["Black Powder Blitz", "黑火药闪击", "火藥疾行"],
  ["Blasphemy", "诅咒光环", "瀆神"],
  ["Bleeding Concoction", "创伤灵药", "流血混合物"],
  ["Blink", "闪现", "閃現"],
  ["Blood Boil", "血沸", "鮮血沸騰"],
  ["Blood Hunt", "猎血寻腥", "鮮血狩獵"],
  ["Blood Nova", "鲜血新星", "鮮血新星"],
  ["Bloodbarrier", "鲜血壁垒", "鮮血壁壘"],
  ["Bloodhound's Mark", "血犬印记", "鮮血獵犬印記"],
  ["Bone Blast", "针刺爆发", "骨之爆破"],
  ["Bone Cage", "画地为牢", "骨牢"],
  ["Bone Offering", "装甲奉献", "骸骨奉獻"],
  ["Boneshatter", "七伤破", "碎骨"],
  ["Bonestorm", "尖刺风暴", "骸骨風暴"],
  ["Bow Shot", "弓射击", "弓箭射擊"],
  ["Briarpatch", "荆刺之缚", "荊棘叢"],
  ["Buried Blade", "埋藏之刃", "埋藏之刃"],
  ["Bursting Fen Toad", "爆裂沼蟾", "爆發沼地蟾蜍"],
  ["Cackling Companions", "鬣狗同伴", "奸笑鬣狗群"],
  ["Called Shots", "言出箭随", "預告射擊"],
  ["Cast on Block", "格挡时施放", "格擋時施放"],
  ["Cast on Charm Use", "使用咒符时施放", "使用護符時施放"],
  ["Cast on Critical", "暴击时施放", "暴擊時施放"],
  ["Cast on Dodge", "翻滚时施放", "閃避時施放"],
  ["Cast on Elemental Ailment", "元素异常状态时施放", "元素異常狀態時施放"],
  ["Cast on Melee Kill", "近战击败时施放", "近戰擊殺時施放"],
  ["Cast on Melee Stun", "近战击晕时施放", "近戰擊暈時施放"],
  ["Cast on Minion Death", "召唤生物死亡时施放", "召喚物死亡時施放"],
  ["Chaos Bolt", "混沌箭", "混沌弩箭"],
  ["Chaotic Surge", "混沌涌动", "混沌波動"],
  ["Charge Regulation", "能量球调节", "充能調節"],
  ["Charged Staff", "充能杖", "充能長杖"],
  ["Chayula's Will", "夏乌拉的意志", "夏烏拉的意志"],
  ["Cluster Grenade", "集束榴弹", "集束擲彈"],
  ["Coiling Bolts", "盘绕魔弹", "寂纏彈"],
  ["Combat Frenzy", "战斗狂怒", "戰鬥狂怒"],
  ["Combust", "燃尽", "燃盡"],
  ["Comet", "彗星落", "彗星"],
  ["Conductive Runes", "导电符文", "傳導符文"],
  ["Consecrate", "奉献", "奉獻"],
  ["Contagion", "瘟疫", "瘟疫"],
  ["Convalescence", "康复", "恢復期"],
  ["Crackling Palm", "霹雳掌", "閃光掌"],
  ["Crash Lightning", "崩雷闪击", "崩雷閃擊"],
  ["Cross Slash", "双爪劈击", "縱橫劈斬"],
  ["Crossbow Shot", "战弩射击", "十字弓射擊"],
  ["Crushing Fear", "恐惧终结", "死懼碎擊"],
  ["Cull The Weak", "终结弱者", "撲殺弱者"],
  ["Curse on Block", "格挡时施放诅咒", "格擋時詛咒"],
  ["Dark Effigy", "黑暗塑像", "黑暗雕像"],
  ["Compose Requiem", "谱写镇魂曲", "譜寫安魂曲"],
  ["Imminent Doom", "末日迫近", "緊迫厄運"],
  ["Loyalty", "忠诚", "忠誠"],
  ["Blazing Critical", "炽烈绝杀", "燃焰暴擊"],
  ["Decompose", "降解", "分解"],
  ["Defiance Banner", "抗争战旗", "反抗之旗"],
  ["Demon Form", "走火入魔", "惡魔變身"],
  ["Despair", "绝望", "絕望"],
  ["Detonate Dead", "爆灵术", "屍體爆破"],
  ["Detonate Living", "活体引爆", "活體引爆"],
  ["Detonate Minion", "引爆召唤生物", "引爆召喚物"],
  ["Detonating Arrow", "爆破箭", "爆破箭矢"],
  ["Devour", "吞噬", "吞噬"],
  ["Discipline", "纪律", "紀律"],
  ["Disengage", "退避三舍", "脫離戰鬥"],
  ["Dread Banner", "恐怖战旗", "恐懼之旗"],
  ["Earthquake", "震地", "震地"],
  ["Earthshatter", "尖刺战吼", "碎地重擊"],
  ["Electrocuting Arrow", "电殛箭", "電極箭矢"],
  ["Elemental Conflux", "元素汇流", "元素匯流"],
  ["Elemental Expression", "元素表现", "元素表現"],
  ["Elemental Invocation", "元素祈求", "元素祈願"],
  ["Elemental Storm", "元素风暴", "元素風暴"],
  ["Elemental Sundering", "元素碎裂", "元素崩裂"],
  ["Elemental Surge", "元素涌动", "元素波動"],
  ["Elemental Weakness", "元素要害", "元素要害"],
  ["Ember Fusillade", "灰烬连射", "餘燼齊射"],
  ["Embrace The Fall", "天陨之拥", "天隕之擁"],
  ["Emergency Reload", "紧急装填", "緊急裝填"],
  ["Encase in Jade", "青玉囚笼", "包覆於翠玉中"],
  ["Enervating Nova", "衰颓新星", "超能新星"],
  ["Enfeeble", "衰弱", "衰弱"],
  ["Entangle", "纠缠", "纏繞"],
  ["Escape Shot", "逃脱射击", "逃脫之矢"],
  ["Essence Drain", "精华吸取", "靈魂吸取"],
  ["Eternal March", "永恒行军", "永恆行軍"],
  ["Eternal Rage", "永恒狂怒", "無盡怒火"],
  ["Explosive Concoction", "爆破灵药", "爆裂物"],
  ["Explosive Grenade", "高爆榴弹", "爆炸擲彈"],
  ["Explosive Shot", "爆炸射击", "爆炸箭矢"],
  ["Explosive Spear", "爆破战矛", "爆炸長矛"],
  ["Explosive Transmutation", "烈性转化", "爆炸轉化"],
  ["Exsanguinate", "赤炼魔光", "抽血"],
  ["Eye of Winter", "凛冬之眼", "凜冬之眼"],
  ["Falling Thunder", "霹雳闪", "崩雷鳴"],
  ["Fangs of Frost", "刺骨寒冰", "刺骨寒冰"],
  ["Feast of Flesh", "血肉盛宴", "血肉盛宴"],
  ["Feral Invocation", "野性召唤", "野性祈求"],
  ["Ferocious Roar", "凶蛮咆哮", "兇猛怒吼"],
  ["Fire Spell on Hit", "击中时火焰法术", "擊中時火焰法術"],
  ["Fireball", "火球", "火球"],
  ["Firebolt", "火焰弹", "火彈"],
  ["Firestorm", "烈炎风暴", "烈炎風暴"],
  ["Flame Breath", "龙炎吐息", "火焰吐息"],
  ["Flame Wall", "烈焰之墙", "烈焰之牆"],
  ["Flameblast", "烈焰爆破", "烈焰爆破"],
  ["Flash Grenade", "闪光榴弹", "閃光擲彈"],
  ["Flesh Chunks", "血肉块", "血肉塊"],
  ["Flicker Strike", "闪现打击", "閃現打擊"],
  ["Forge Hammer", "锻造之锤", "鍛造之錘"],
  ["Fortifying Cry", "坚韧战吼", "堅韌之吼"],
  ["Fragmentation Rounds", "碎裂弹药", "分裂彈藥"],
  ["Fragments Of The Past", "往昔碎片", "往昔碎片"],
  ["Freezing Mark", "冰冻印记", "冰凍印記"],
  ["Freezing Salvo", "冻结齐射", "凍結齊射"],
  ["Freezing Shards", "急冻碎片", "冰凍裂片"],
  ["Frost Bomb", "寒霜爆", "寒霜爆"],
  ["Frost Darts", "冰霜飞镖", "寒霜之鏢"],
  ["Frost Wall", "冰墙", "冰牆"],
  ["Frostbolt", "寒冰弹", "寒冰彈"],
  ["Frostflame Nova", "霜焰新星", "霜火新星"],
  ["Frozen Locus", "冰凌座", "寒冰軌跡"],
  ["Fulminating Concoction", "雷鸣灵药", "烈性混合物"],
  ["Fulmination", "轰鸣烈焰", "劇烈爆發"],
  ["Furious Slam", "狂怒猛击", "狂暴重擊"],
  ["Fury of the Mountain", "山岳之怒", "山嶺之怒"],
  ["Future-Past", "未来的过去", "未來昔日"],
  ["Galvanic Field", "电流场", "電光領域"],
  ["Galvanic Shards", "电光散射", "電能碎片"],
  ["Gas Arrow", "瓦斯之箭", "毒氣箭矢"],
  ["Gas Grenade", "瓦斯榴弹", "毒氣擲彈"],
  ["Gathering Storm", "聚风雨", "風暴凝聚"],
  ["Gelid Palm", "寒冰掌", "冰冽掌"],
  ["Gemini Surge", "双灵涌动", "雙靈波動"],
  ["Ghost Dance", "幽灵舞步", "鬼魂之舞"],
  ["Glacial Bolt", "冰川弩箭", "冰川弩箭"],
  ["Glacial Cascade", "冰川之刺", "冰川之刺"],
  ["Glacial Lance", "冰川长枪", "冰川之槍"],
  ["Grenade", "榴弹", "爆彈投擲"],
  ["Grim Feast", "饕餮飨宴", "冷酷之宴"],
  ["Grim Pillars", "阴森之柱", "恐怖之柱"],
  ["Grisly Pyre", "恐怖燃炎", "恐怖燃炎"],
  ["Hailstorm", "冰雹风暴", "冰雹風暴"],
  ["Hailstorm Rounds", "冰雹弹药", "冰雹彈藥"],
  ["Hammer of the Gods", "诸天之锤", "眾神之錘"],
  ["Hand of Chayula", "夏乌拉之手", "夏烏拉之手"],
  ["Harbinger of Madness", "疯魔先驱", "神諭之狂"],
  ["Heart of Ice", "冰雪之心", "冰雪之心"],
  ["Herald of Ash", "灰烬之捷", "灰燼之捷"],
  ["Herald of Blood", "赤血之捷", "鮮血之捷"],
  ["Herald of Ice", "寒冰之捷", "冰霜之捷"],
  ["Herald of Plague", "荒芜之捷", "瘟疫之捷"],
  ["Herald of the Royal Queen", "皇后之捷", "女皇之捷"],
  ["Herald of Thunder", "闪电之捷", "閃電之捷"],
  ["Hexblast", "魔蛊爆炸", "咒術枯萎"],
  ["High Velocity Rounds", "高速弹药", "高速彈藥"],
  ["His Foul Emergence", "邪恶涌现", "他的惡臭降臨"],
  ["His Scattering Calamity", "撒播血祸", "他的散布災禍"],
  ["His Vile Intrusion", "恶念侵染", "他的惡毒入侵"],
  ["His Winnowing Flame", "涤荡烈焰", "他的飛舞烈焰"],
  ["Hollow Focus", "虚空钟灵", "空無專注"],
  ["Hollow Form", "虚空魅影", "空無型態"],
  ["Hollow Resonance", "虚空和鸣", "空無共鳴"],
  ["Hollow Shell", "虚空之壳", "空無披甲"],
  ["Ice Fragments", "冰霜碎片", "寒冰碎片"],
  ["Ice Nova", "冰霜新星", "冰霜新星"],
  ["Ice Shards", "冰屑", "寒冰碎片"],
  ["Ice Shot", "冰霜射击", "冰霜射擊"],
  ["Ice Strike", "幽寒打", "霜星連擊"],
  ["Ice-Tipped Arrows", "冰尖箭矢", "冰鏃箭矢"],
  ["Icestorm", "冰风暴", "冰風暴"],
  ["Impaling Blade", "穿刺之刃", "穿刺利刃"],
  ["Impurity", "不净", "不淨"],
  ["Incendiary Shot", "燃烧射击", "烈焰射擊"],
  ["Incinerate", "烧毁", "燒毀"],
  ["Inevitable Agony", "命定苦痛", "命定苦痛"],
  ["Infernal Cry", "炽焰战吼", "煉獄戰吼"],
  ["Into the Breach", "投身裂隙", "遁入裂痕"],
  ["Iron Ward", "钢铁看守", "鋼鐵守護"],
  ["Kelari, the Tainted Sands", "凯拉里，污秽沙暴", "黯染飛砂．克拉里"],
  ["Kelari's Malediction", "凯拉里之诅咒", "克拉里的惡言"],
  ["Killing Palm", "终结掌", "摧命之掌"],
  ["Leap Slam", "跃击", "躍擊"],
  ["Leylines", "地脉", "地脈"],
  ["Life Remnants", "生命残片", "生命痕跡"],
  ["Lightless Stalker", "暗光潜行者", "黯光懼靈"],
  ["Lightning Arrow", "闪电箭矢", "閃電箭矢"],
  ["Lightning Bolt", "闪电", "雷彈"],
  ["Lightning Conduit", "闪电通道", "導雷"],
  ["Lightning Rod", "引雷针", "雷霆之杖"],
  ["Lightning Spear", "闪电战矛", "閃電長矛"],
  ["Lightning Warp", "闪电传送", "閃電傳送"],
  ["Lingering Illusion", "徘徊幻影", "殘留幻象"],
  ["Living Bomb", "活动炸弹", "活體炸彈"],
  ["Lunar Assault", "月痕突袭", "月光突襲"],
  ["Lunar Blessing", "月神赐福", "月光賜福"],
  ["Mace Strike", "锤打击", "錘之打擊"],
  ["Magma Barrier", "岩浆屏障", "熔岩屏障"],
  ["Magnetic Salvo", "磁性齐射", "電磁齊射"],
  ["Malice", "怨毒", "絕滅恨惡"],
  ["Mana Drain", "魔力吸取", "魔力吸取"],
  ["Mana Remnants", "魔力残片", "魔力痕跡"],
  ["Mana Tempest", "魔力风暴", "魔力暴風"],
  ["Manifest Weapon", "显化武器", "幻化武器"],
  ["Mantra of Destruction", "毁灭之兆", "毀滅神咒"],
  ["Maul", "重殴", "爪擊"],
  ["Meditate", "凝神思", "冥想"],
  ["Meteor", "陨石", "隕石"],
  ["Midnight Zenith", "午夜天顶", "午夜天頂"],
  ["Mirage Archer", "幻影射手", "幻影射手"],
  ["Mirage Deadeye", "蜃影神射", "幻影銳眼"],
  ["Mirror of Refraction", "折射之镜", "鏡面折射"],
  ["Mist Raven", "雾鸦", "迷霧渡鴉"],
  ["Molten Blast", "熔岩爆裂", "熔火爆破"],
  ["Molten Crash", "熔岩冲击", "熔岩破滅"],
  ["Molten Shower", "熔岩骤雨", "熔火噴濺"],
  ["Moment of Vulnerability", "脆弱瞬间", "可趁之刻"],
  ["Moonbeams", "月华碎影", "映月光束"],
  ["Mortar Cannon", "迫击大炮", "迫擊砲"],
  ["Navira, the Last Mirage", "纳薇拉，终末幻影", "最終幻象．納維拉"],
  ["Oil Barrage", "黏油炮弹", "黏油轟擊"],
  ["Oil Grenade", "黏油榴弹", "燃油擲彈"],
  ["Orb of Storms", "风暴漩涡", "風暴漩渦"],
  ["Overwhelming Presence", "压迫气场", "壓倒性的存在"],
  ["Pain Offering", "苦痛奉献", "劇痛獻祭"],
  ["Parry", "招架", "招架"],
  ["Perfect Strike", "完美一击", "完美打擊"],
  ["Permafrost Bolts", "永冻弩箭", "永凍弩箭"],
  ["Phantasmal Arrow", "幻灵箭", "幻影箭矢"],
  ["Pinnacle of Power", "力量巅峰", "力量巔峰"],
  ["Plague Bearer", "瘟疫使者", "病疫之難"],
  ["Plasma Blast", "离子轰击", "電漿強擊矢"],
  ["Poisonburst Arrow", "毒爆箭", "毒爆箭矢"],
  ["Pounce", "巨狼猛扑", "猛撲"],
  ["Power Siphon", "力量抽取", "力量抽取"],
  ["Powered by Verisium", "维金供能", "維里西姆強化"],
  ["Primal Bounty", "枭羽馈赠", "原始賞金"],
  ["Primal Strikes", "原始打击", "原始打擊"],
  ["Profane Ritual", "不敬之礼", "瀆神祭祀"],
  ["Purity of Fire", "火焰净化", "火焰淨化"],
  ["Purity of Ice", "冰霜净化", "冰霜淨化"],
  ["Purity of Lightning", "闪电净化", "閃電淨化"],
  ["Quarterstaff Strike", "节杖打击", "細杖打擊"],
  ["Raging Spirits", "愤怒狂灵", "憤怒狂靈"],
  ["Rain of Arrows", "箭雨", "箭雨"],
  ["Rain of Blades", "刀刃之雨", "刀刃之雨"],
  ["Raise Shield", "架盾", "展開護盾"],
  ["Raise Zombie", "魔卫复苏", "殭屍復甦"],
  ["Rake", "斜掠", "陰爪"],
  ["Rampage", "横冲直撞", "暴怒"],
  ["Rapid Assault", "极速进攻", "極速進攻"],
  ["Rapid Shot", "快速射击", "疾射"],
  ["Ravenous Swarm", "饕餮虫群", "貪婪蟲群"],
  ["Reap", "赤炼收割", "收割"],
  ["Reaper's Invocation", "收割祈求", "收割者的祈願"],
  ["Refutation", "反制", "駁斥"],
  ["Remnants of Kalguur", "卡古兰残片", "卡爾葛之痕"],
  ["Rend", "龙爪撕裂", "撕扯"],
  ["Repulsion", "斥退", "排斥"],
  ["Requiem", "镇魂曲", "安魂曲"],
  ["Resonating Shield", "共振护盾", "共鳴之盾"],
  ["Rhoa Mount", "恐喙鸟坐骑", "恐喙鳥坐騎"],
  ["Righteous Descent", "正义天降", "神翼懲降"],
  ["Rite of Restoration", "恢复圣仪", "新生之儀"],
  ["Ritual Sacrifice", "秘法奉献", "儀式獻祭"],
  ["Rolling Magma", "熔岩奔涌", "熔岩翻騰"],
  ["Rolling Slam", "轰动猛击", "翻騰重擊"],
  ["Runic Reprieve", "符文援护", "符文喘息"],
  ["Runic Tempering", "符文淬炼", "符文冶鍊"],
  ["Ruzhan, the Blazing Sword", "鲁詹，炽焰之剑", "赤炎利劍．魯兹安"],
  ["Sacrifice", "替代牺牲", "獻祭"],
  ["Sanguine Revelry", "嗜血狂宴", "腥紅狂歡"],
  ["Savage Fury", "凶蛮怒火", "殘猛狂怒"],
  ["Scavenged Plating", "装甲回收", "拾荒者護板"],
  ["Seismic Cry", "震地战吼", "裂地戰吼"],
  ["Shard Scavenger", "碎片回收", "碎片清除者"],
  ["Shattering Concoction", "碎冰灵药", "粉碎混合物"],
  ["Shattering Palm", "冰裂掌", "粉碎之掌"],
  ["Shattering Spite", "碎裂恶意", "憎惡碎綻"],
  ["Shield Charge", "重盾冲锋", "重盾衝鋒"],
  ["Shield Wall", "盾墙", "盾牆"],
  ["Shockburst Rounds", "震爆弹药", "震爆彈藥"],
  ["Shockchain Arrow", "连环震击箭", "電鍊箭矢"],
  ["Shockwave Totem", "震波图腾", "震波圖騰"],
  ["Shred", "狼爪撕裂", "裂碎"],
  ["Siege Ballista", "攻城炮台", "攻城炮台"],
  ["Siege Cascade", "摧城倾泻", "圍城爆發"],
  ["Sigil of Power", "威能法印", "咒符之力"],
  ["Siphon Elements", "汲取元素", "虹吸元素"],
  ["Siphoning Strike", "汲能击", "虹吸打擊"],
  ["Skeletal Arsonist", "魔侍焚焰使", "骷髏縱火者"],
  ["Skeletal Brute", "魔侍蛮兵", "骷髏巨獸"],
  ["Skeletal Cleric", "魔侍祭司", "骷髏牧師"],
  ["Skeletal Frost Mage", "魔侍冰霜法师", "骷髏霜寒法師"],
  ["Skeletal Reaver", "魔侍掠夺者", "骷髏掠奪者"],
  ["Skeletal Sniper", "魔侍神射手", "骷髏狙擊手"],
  ["Skeletal Storm Mage", "魔侍风暴法师", "骷髏風暴法師"],
  ["Skeletal Warrior", "魔侍武士", "骷髏戰士"],
  ["Skittering Stone", "飞掠石", "飛掠之石"],
  ["Skyfall", "天降杀机", "天墜"],
  ["Smash to Smithereens", "碎甲崩灭", "轟碎重擊"],
  ["Snap", "激变", "迸裂"],
  ["Snipe", "狙击", "狙擊"],
  ["Sniper's Mark", "狙击印记", "狙擊者印記"],
  ["Soaring Midnight", "午夜翱翔", "午夜飛掠"],
  ["Solar Orb", "日曜球", "日耀球"],
  ["Sorcery Ward", "元素结界", "巫術護盾"],
  ["Soul Offering", "灵之奉献", "靈魂獻祭"],
  ["Soulrend", "裂魂术", "靈體撕裂"],
  ["Spark", "电球", "電球"],
  ["Spear of Solaris", "日耀之矛", "日耀長矛"],
  ["Spear Stab", "战矛突刺", "長矛刺擊"],
  ["Spear Throw", "战矛飞掷", "長矛投擲"],
  ["Spearfield", "枪林矛阵", "長矛之錐"],
  ["Spell Totem", "法术图腾", "法術圖騰"],
  ["Spellslinger", "法术节魔", "拋法者"],
  ["Spiral Volley", "螺旋齐射", "螺旋之弦"],
  ["Spiralling Conspiracy", "鸦群密谋", "邪鴉旋纏"],
  ["Spirit Vessel", "灵魂容器", "靈魂容器"],
  ["Staggering Palm", "惊风掌", "撼敵之掌"],
  ["Stampede", "奔踏", "踐踏"],
  ["Starborn Onslaught", "星辰冲击", "星裔猛襲"],
  ["Starfall", "星陨", "星隕"],
  ["Storm Lance", "岚舞长枪", "風暴之槍"],
  ["Storm Wave", "移风岚", "風暴浪湧"],
  ["Stormblast Bolts", "轰雷弩箭", "雷暴彈藥"],
  ["Stormcaller Arrow", "唤雷箭", "風暴呼喚箭矢"],
  ["Summon Infernal Hound", "召唤炽焰猎犬", "召喚獄炎獵犬"],
  ["Summon Spectre", "灵体", "幽魂"],
  ["Sunder", "大地震击", "大地震擊"],
  ["Supercharged Slam", "蓄威神锤", "超載重擊"],
  ["Supporting Fire", "支援火力", "支援火力"],
  ["Tame Beast", "驯服野兽", "馴獸"],
  ["Tamed Companion", "伙伴", "盟友"],
  ["Temper Weapon", "淬炼武器", "鍛鍊武器"],
  ["Tempest Bell", "风雷钟", "風暴之鐘"],
  ["Tempest Flurry", "风暴乱舞", "暴風亂舞"],
  ["Temporal Chains", "时空锁链", "時空鎖鏈"],
  ["Temporal Rift", "时空裂隙", "時空裂隙"],
  ["The Stars Answer", "群星召唤", "群星回應"],
  ["Thorns", "荆棘", "荊棘"],
  ["Thrashing Vines", "鞭笞藤蔓", "藤蔓痛打"],
  ["Thundergod's Wrath", "雷霆神祇之怒", "雷神之怒"],
  ["Thunderous Leap", "雷鸣飞跃", "雷霆跳躍"],
  ["Thunderstorm", "雷霆风暴", "閃電風暴"],
  ["Time Freeze", "时间冻结", "時間凍結"],
  ["Time of Need", "紧急时刻", "緊急時刻"],
  ["Time Snap", "时间捕捉", "時間短縮"],
  ["Tornado", "龙卷旋风", "龍捲風"],
  ["Tornado Shot", "龙卷射击", "龍捲射擊"],
  ["Toxic Domain", "毒性领域", "毒素領域"],
  ["Toxic Growth", "剧毒增生", "毒素植栽"],
  ["Toxic Pustules", "剧毒芽孢", "劇毒膿包"],
  ["Trail of Caltrops", "铁蒺藜之路", "蒺藜之徑"],
  ["Trinity", "三位一体", "三相"],
  ["Triskelion Cascade", "三耀辉轮", "三曲爆發"],
  ["Twister", "旋龙", "旋風"],
  ["Unbound Avatar", "不羁化身", "無縛化身"],
  ["Unearth", "开掘", "屍術矢"],
  ["Unleash", "释出", "釋放"],
  ["Valako's Charge", "瓦拉克怒冲", "瓦拉庫的衝鋒"],
  ["Vaulting Impact", "跳跃撞击", "跳躍衝擊"],
  ["Verisium Manifestations", "维金化形", "維里西姆顯化"],
  ["Vine Arrow", "藤缠箭", "藤蔓箭矢"],
  ["Virtuous Barrier", "美德壁垒", "高尚禦盾"],
  ["Vivid Stampede", "雄鹿践踏", "靈現奔竄"],
  ["Void Illusion", "虚空幻影", "虛空幻影"],
  ["Volatile Dead", "灵体火球", "致命之息"],
  ["Volcanic Fissure", "火山裂缝", "炎火脈動"],
  ["Volcano", "火山", "火山"],
  ["Voltaic Barrier", "电能屏障", "伏打電盾"],
  ["Voltaic Grenade", "电涌榴弹", "電流擲彈"],
  ["Voltaic Mark", "流电印记", "電流印記"],
  ["Vulnerability", "脆弱", "脆弱"],
  ["Walking Calamity", "灾厄行者", "行走災厄"],
  ["War Banner", "战旗", "戰爭之旗"],
  ["Wardbound Minions", "结界仆从", "戰縛召喚物"],
  ["Wave of Frost", "寒霜浪涌", "寒冰波"],
  ["Whirling Assault", "旋风击", "迴旋擊"],
  ["Whirling Slash", "回旋挥斩", "迴旋斬"],
  ["Whirlwind Lance", "旋风投枪", "旋風之槍"],
  ["Wild Protector", "野性守护", "荒野守護"],
  ["Wildwood's Gifts", "荒林之赐", "荒林禮贈"],
  ["Wind Blast", "迅风爆", "破風爆裂"],
  ["Wind Dancer", "风舞者", "風魔舞者"],
  ["Wind Serpent's Fury", "腾蛇之怒", "勁風蝮蛇之怒"],
  ["Wing Blast", "烈风吹袭", "翅翼猛襲"],
  ["Wither", "死亡凋零", "死亡凋零"],
  ["Withering Presence", "凋零姿态", "凋零光環"],
  ["Wolf Pack", "狼群", "召喚惡狼"],
  ["Punch", "拳击", "空手打擊"],
  ["Abyssal Pact","深渊契约","深淵冥約"],
  ["Anchor Drop","天降巨锚","錨落"],
  ["Arcane Parry","奥术招架","祕法招架"],
  ["Arctic Cyclone","极寒旋风斩","極地冰旋"],
  ["Arctic Tomb","极寒墓葬","極寒墓守"],
  ["Arohongui's Bloodmoon","亚欧红古的血月","艾蘿紅薇的血月"],
  ["Assassin's Mark","暗影印记","刺客印記"],
  ["Axe Slash","斧挥砍","斧鉞斬"],
  ["Bastion of Light","光明堡垒","光輝壁壘"],
  ["Batwing Brume","蝠翼迷雾","蝠翼薄霧"],
  ["Beetle Swarm","硬壳虫群","甲蟲潮群"],
  ["Bind Spectre","束缚灵体","束縛幽魂"],
  ["Blade Conduit","轰雷之剑","雷刃聚導"],
  ["Blade of Night","暗夜之刃","夜刃"],
  ["Blade Plunge","刃爆","裂地刃落"],
  ["Blade Vortex","飞刃风暴","飛刃風暴"],
  ["Blades of the Blackguard","乌旗守卫之刃","烏旗守衛之刃"],
  ["Blazing Glare","炽燃怒视","怒炎之視"],
  ["Blazing Vortex","炽焰漩涡","燃焰漩渦"],
  ["Blessing of Lunaris","月影祝福","月影祝福"],
  ["Blood of the Arena","斗场之血","競技場之血"],
  ["Blood Pool","鲜血地面","血池"],
  ["Blood Rage","狂野怒火","鮮血狂怒"],
  ["Blood Reservoir","鲜血容器","蓄血儲備"],
  ["Blood Sacrifice","鲜血献祭","鮮血獻祭"],
  ["Bloodied Blade","浸血之刃","浴血之刃"],
  ["Bloodmoon Crystals","血月晶体","血月結晶"],
  ["Bloodstalker","猎血潜行","嗜血潛獵"],
  ["Bolstered Bulwark","强化壁垒","固化壁壘"],
  ["Bonespear Field","骨矛大阵","骨矛陣"],
  ["Bunkerbuster","地堡克星","掩體爆彈"],
  ["Burning Effigy","燃烧雕塑","燃燒密偶"],
  ["Cadigan's Masterwork","卡迪甘的杰作","卡迪根的巨作"],
  ["Candlemaker's Incinerate","烛匠之焰","製燭者的焚炎"],
  ["Cast on Death","被击败时施放","死亡時施放"],
  ["Cast on Freeze","冻结时施放","冰凍時施放"],
  ["Cast on Ignite","点燃时施放","點燃時施放"],
  ["Cast on Shock","感电时施放","感電時施放"],
  ["Cast when Damage Taken","受伤时施放","受傷時施放"],
  ["Cast when Stunned","被晕眩时施放","暈眩時施放"],
  ["Cast while Channelling","吟唱时施放","引導時施放"],
  ["Charged Slash","充能挥砍","充能斬"],
  ["Chargedflame","充能烈焰","蓄能雷火"],
  ["Chayula's Grasp","夏乌拉之握","夏烏拉之握"],
  ["Claw Stab","爪突刺","利爪刺擊"],
  ["Cloak of Darkness","黑暗斗篷","黑暗斗篷"],
  ["Cluster Trap","集束陷阱","集束陷阱"],
  ["Cobra Lash","毒蛇鞭击","毒蛇鞭笞"],
  ["Concussive Trap","震荡陷阱","震盪陷阱"],
  ["Conductivity","导电","導電"],
  ["Conduit","能量连接","陷阱導雷"],
  ["Conduit of the Stormy Seas","怒海导体","怒海導引"],
  ["Contingency Plan","应急方案","應急計畫"],
  ["Covenant of Beidat","贝达特契约","貝達特盟約"],
  ["Covenant of Ghorr","咕尔契约","戈沃盟約"],
  ["Covenant of K'Tash","科塔席契约","克塔什盟約"],
  ["Crushing Earth","撕裂大地","破碎大地"],
  ["Curtain Call","华丽谢幕","終章謝幕"],
  ["Cyclone","旋风斩","旋風斬"],
  ["Dagger Stab","匕首突刺","匕首刺擊"],
  ["Dancing Mirages","蜃景之舞","舞砂影"],
  ["Dark Pact","暗夜契约","暗夜血契"],
  ["Dart Traps","飞镖陷阱","飛鏢陷阱"],
  ["Dead Ringer","亡者替身","亡者替身"],
  ["Demon Magus","恶魔术士","惡魔瑪格思"],
  ["Detonate","引爆","引爆"],
  ["Dominate","支配","支配"],
  ["Dreamer's Path","幻梦者之途","幻夢者之徑"],
  ["Duplicity","双面诡诈","複影瞬身"],
  ["Earthrend","裂地斩","裂地斬"],
  ["Echoing Strikes","回音击","迴響打擊"],
  ["Eclipse","黑暗之蚀","日蝕"],
  ["Electrocution Trap","电殛陷阱","觸電陷阱"],
  ["Elemental Siphon","元素虹吸","元素虹吸"],
  ["Empower Medallion","强能徽章","強化聖徽"],
  ["Enduring Legacy","不灭传承","傳承堅決"],
  ["Engage","迅猛突刺","無畏突刺"],
  ["Engulf in Darkness","黑暗吞噬","沒於影中"],
  ["Eternal Screams","无尽尖啸","永恆尖嘯"],
  ["Ethereal Knives","虚空匕首","虛空匕首"],
  ["Eviscerate","剔骨","剔骨"],
  ["Ezomyte Standard","艾兹麦战旗","艾茲麥之律"],
  ["Fangs of Agnar","阿格纳之牙","艾格納之牙"],
  ["Feasting Blade","噬血之刃","狂宴之刃"],
  ["Fervent Cry","狂热战吼","熱切戰吼"],
  ["Fire Trap","火焰陷阱","火焰陷阱"],
  ["Flail Strike","连枷打击","鏈錘打擊"],
  ["Flamewalker","火焰行者","火焰行者"],
  ["Flammability","易燃","易燃"],
  ["Forge of the Molten One","熔岩者的锻炉","熔主鍛爐"],
  ["Freezing Trap","冻结陷阱","急凍陷阱"],
  ["Frostflame","霜焰","冰炎"],
  ["Fungal Terrain","真菌地带","真菌領域"],
  ["Galvanic Rounds","电能弹药","電能彈藥"],
  ["Geyser","间歇冰泉","寒澈噴泉"],
  ["Gladiator's Prowess","角斗士的勇武","角鬥士之威"],
  ["Graven Stakes","刻纹尖桩","銘文樁矢"],
  ["Grim Bargain","黑暗交易","幽冥血契"],
  ["Guillotine","断头台","斷頭台"],
  ["Haemorrhage","血流不止","弒血連斬"],
  ["Herald of Chayula","夏乌拉之捷","夏烏拉之捷"],
  ["His Grave Command","坟茔命令","他的死墓命令"],
  ["Holyflame Link","圣焰羁绊","連結：聖焰"],
  ["Honourbound Blade","荣誉之刃","榮耀之劍"],
  ["Hydra Familiar","九头蛇使魔","九頭蛇近親"],
  ["Hypothermia","急冻","急凍"],
  ["Idle Hands","闲置之手","兩手空空"],
  ["Infernal Step","地狱阔步","煉獄步伐"],
  ["Intimidate","威吓","威嚇"],
  ["Into The Shadows","遁入暗影","步入陰影"],
  ["Izaro's Prototype","伊泽洛的原型","伊澤洛的原型"],
  ["Jagged Edge","锯齿锋刃","裂碎刺刃"],
  ["Kalguuran Standard","卡古兰战旗","卡爾葛之律"],
  ["Karui Standard","卡鲁战旗","卡魯之律"],
  ["Keeper of the Flame","守焰者","黯焰看守者"],
  ["Kelari's Deception","凯拉里之诡计","克拉里的欺瞞"],
  ["Kelari's Judgement","凯拉里之审判","克拉里的審判"],
  ["Kinetic Overload","动能过载","動能過載"],
  ["Liberator's Chariot","解放者战车","解放者戰車"],
  ["Maligaro's Extraction","马雷格罗的萃取","馬雷葛蘿的抽取"],
  ["Mana Battery","魔力蓄能","永恆魔力風暴"],
  ["Maraketh Standard","马拉克斯战旗","馬拉克斯之律"],
  ["Molten Forge","熔火锻炉","炎火熔爐"],
  ["Mountain's Wake","山岳之醒","山嶺復甦"],
  ["Navira's Fracturing","纳薇拉之裂","納維拉的封凍"],
  ["Navira's Oasis","纳薇拉之绿洲","納維拉的綠洲"],
  ["Navira's Well","纳薇拉之井","納維拉的水井"],
  ["Nightmare","梦魇","夢魘"],
  ["Null Trap","虚空陷阱","空無陷阱"],
  ["Oaksworn Flame","橡誓之焰","橡木炎道"],
  ["Perfect Draw","完美引弓","完美拔刀"],
  ["Perfect Squall","完美风暴","完美颮風"],
  ["Perforate","连环突刺","裂地刺穿"],
  ["Pestilent Volley","瘟疫齐射","染疫齊射"],
  ["Poison Trap","剧毒陷阱","劇毒陷阱"],
  ["Power Leylines","力量地脉","注能靈脈"],
  ["Primal Avatar","荒野化身","荒野化身"],
  ["Projected Mirage","蜃影射手","幻影投射"],
  ["Pyromantic Pact","纵火之契","火占誓約"],
  ["Queen's Procession","女王冲锋","女王進軍"],
  ["Radiance","阳炎辐照","輝耀"],
  ["Rain of Steel","钢铁之雨","鋼鐵暴雨"],
  ["Raise Husk","躯壳复苏","喚醒軀殼"],
  ["Rapid Reposition","快速换位","迅捷換位"],
  ["Redirection","借力打力","導轉偏移"],
  ["Reflection","镜像","倒影"],
  ["Release Toxins","释放毒素","毒素釋放"],
  ["Rending Dash","撕裂冲刺","風切突刺"],
  ["Ruzhan's Fury","鲁詹之怒火","魯兹安的怒火"],
  ["Ruzhan's Gambit","鲁詹之布局","魯兹安的豪賭"],
  ["Ruzhan's Reckoning","鲁詹之清算","魯兹安的清算"],
  ["Sand Blink","沙之闪现","沙影之瞬"],
  ["Sand of the Dunes","大漠之沙","沙丘之沙"],
  ["Sand Scour","沙暴斩","沙塵斬"],
  ["Sandblast","流沙冲击","沙暴衝擊"],
  ["Scapegoat","替罪羔羊","替死鬼"],
  ["Scrap Collector","废料回收","碎屑回收"],
  ["Seething Metal","沸腾金属","狂躁金屬"],
  ["Self Sacrifice","自我牺牲","自我獻祭"],
  ["Serpent Bearer","剧毒蛇主","懷蛇之難"],
  ["Shadow Assault","暗影突袭","潛影突襲"],
  ["Shadow Extraction","暗影萃取","潛影撤離"],
  ["Shadow Illusion","暗影幻象","暗影幻象"],
  ["Shadowstep","暗影步","潛影步伐"],
  ["Shard of Winter","凛冬碎片","凜冬裂片"],
  ["Shield Throw","盾牌投掷","盾牌投擲"],
  ["Shock and Awe","雷霆震慑","雷霆震懾"],
  ["Shockburst Shards","震爆弹片","震爆碎片"],
  ["Shrapnel Trap","破片陷阱","破片陷阱"],
  ["Shroud","幽影","暗影斗篷"],
  ["Siege of Sands","沙之围城","群沙狂襲"],
  ["Siege of Time","时之围城","凝時狂襲"],
  ["Siren's Scales","海妖之鳞","海妖之鱗"],
  ["Skewer","穿膛","無情刺穿"],
  ["Slicing Winds","凌迟之风","風切居合"],
  ["Soul Extraction","灵魂萃取","靈魂抽取"],
  ["Spinning Inferno","飞旋炽焰","旋轉獄火"],
  ["Spirit of Ngamahu","努葛玛呼之灵","拿馬乎之魂"],
  ["Spirits of Solerai","索瑞之灵","索拉萊之魂"],
  ["Stone Ward","磐石守卫","堅石守護"],
  ["Storm Caster","风暴歌者","風暴施法"],
  ["Stormhunt","风暴猎袭","風暴狩獵"],
  ["Sulphite Grenade","亚硫酸榴弹","硫酸爆彈"],
  ["Summon Companion","召唤同伴","召喚盟友"],
  ["Summon Squire","召唤侍从","召喚侍從"],
  ["Suspend in Time","时空凝滞","時禁凝滯"],
  ["Sword Slash","剑挥砍","劍刃斬"],
  ["Tasalio's Charge","塔萨里奥之冲刺","塔薩里奧的衝鋒"],
  ["Tear Through Reality","撕裂现实","撕裂現實"],
  ["Tempest of the Snowy Peaks","雪峰风暴","雪峰狂嵐"],
  ["Thunderous Impact","雷霆冲击","雷霆衝擊"],
  ["Transience","刹那","瞬息"],
  ["Untether","深渊心爆","解脫"],
  ["Vaal Standard","瓦尔战旗","瓦爾之律"],
  ["Viper Strike","蝮蛇打击","毒蛇打擊"],
  ["Viper's Bite","毒蛇之咬","毒蛇噬咬"],
  ["Warmth","温暖","溫暖"],
  ["Weaver's Trap","织网者陷阱","編織者陷阱"],
  ["Werewolf Pack","狼人兽群","狼人群"],
  ["Whirling Blades","回旋之刃","迴旋之刃"],
  ["Whispers of the Damned","亡者低语","詛亡低語"],
  ["Worldcutter","裂界斩","滅世天切"],
];

// Passive names have a separate namespace: skill translations can differ for the same English name.
export interface NotableNameLookupOptions {
  sourceLocale?: 'zh-CN' | 'zh-TW';
  preferAscendancy?: boolean;
}
type NotableNameLookup = (
  name: string,
  target: Locale,
  options?: NotableNameLookupOptions,
) => string | undefined;
type GemNameLookup = (name: string, target: Locale, category?: 'active' | 'support') => string | undefined;
const gemLookups: Partial<Record<GameId, GemNameLookup>> = {};
const notableLookups: Partial<Record<GameId, NotableNameLookup>> = {};

// Unique items can grant skills before the active gem catalog has loaded.
// The support suffix is part of the item line, but not the gem catalog key.
const POE1_ITEM_GEMS: ReadonlyArray<readonly [string, string, string]> = [
  ["Added Cold Damage Support", "附加冰霜伤害辅助", "附加冰冷傷害輔助"],
  ["Added Lightning Damage Support", "附加闪电伤害辅助", "附加閃電傷害輔助"],
  ["Approaching Flames", "烈焰之触", "烈焰之觸"],
  ["Arrow Nova Support", "箭矢新星辅助", "箭矢新星輔助"],
  ["Aspect of Arakaali", "阿拉卡力之势", "艾爾卡莉之勢"],
  ["Aspect of Lunaris", "月影之势", "月影之勢"],
  ["Aspect of Solaris", "日耀之势", "日耀之勢"],
  ["Aspect of the Avian", "鸟之势", "鳥之勢"],
  ["Aspect of the Brine King", "海王之势", "海洋王之勢"],
  ["Aspect of the Cat", "猫之势", "貓之勢"],
  ["Aspect of the Crab", "蟹之势", "蟹之勢"],
  ["Aspect of the Spider", "蛛之势", "蛛之勢"],
  ["Bear Trap", "捕熊陷阱", "捕熊陷阱"],
  ["Blazing Glare", "炽燃怒视", "熾燃怒視"],
  ["Blight", "枯萎", "萎滅"],
  ["Blood Offering", "生命奉献", "生命奉獻"],
  ["Blood Sacrament", "赤色誓言", "赤色誓言"],
  ["Bonechill Support", "彻骨辅助", "寒冰刺骨輔助"],
  ["Brandsurge", "烙印喷涌", "烙印噴湧"],
  ["Cast on Death Support", "死亡时施放辅助", "死亡時施放輔助"],
  ["Caustic Retribution", "腐汁复仇", "腐汁復仇"],
  ["Cluster Traps Support", "散弹陷阱辅助", "散彈陷阱輔助"],
  ["Dash", "冲刺", "幻步"],
  ["Death Wish", "死亡之愿", "死亡之願"],
  ["Divine Blessing Support", "神圣祝福辅助", "神聖祝福輔助"],
  ["Doryani's Touch", "多里亚尼之触", "多里亞尼之觸"],
  ["Earthbreaker Support", "裂地之灵辅助", "地破輔助"],
  ["Empower Support", "赋予辅助", "賦予輔助"],
  ["Enhance Support", "增幅辅助", "增幅輔助"],
  ["Enlighten Support", "启蒙辅助", "啟蒙輔助"],
  ["Frostblink", "冰霜闪现", "霜漣之瞬"],
  ["Generosity Support", "和善辅助", "和善輔助"],
  ["Gluttony of Elements", "元素饕餮", "元素饕餮"],
  ["Greater Spell Echo Support", "高阶施法回响辅助", "高階施放迴響輔助"],
  ["Greater Volley Support", "高阶齐射辅助", "高階齊射輔助"],
  ["Herald of the Hive", "虫群之捷", "蟲群之捷"],
  ["Icestorm", "冰风暴", "冰風暴"],
  ["Ignite Proliferation Support", "点燃扩散辅助", "點燃擴散輔助"],
  ["Infernal Legion Support", "炎军辅助", "煉獄軍團輔助"],
  ["Intensify Support", "法术凝聚辅助", "強化輔助"],
  ["Iron Will Support", "钢铁意志辅助", "鋼鐵意志輔助"],
  ["Knockback Support", "击退辅助", "擊退輔助"],
  ["Meat Shield Support", "肉盾辅助", "肉盾輔助"],
  ["Multiple Totems Support", "多重图腾辅助", "多重圖騰輔助"],
  ["Pacify", "宁心", "寧心"],
  ["Penance Mark", "忏悔印记", "懺悔印記"],
  ["Petrification Statue", "石化雕像", "石化雕像"],
  ["Pierce Support", "穿透辅助", "穿透輔助"],
  ["Precision", "精准", "精準"],
  ["Queen's Demand", "女王敕令", "女王敕令"],
  ["Ravenous", "贪噬", "貪噬"],
  ["Savage Barnacle", "野性藤壶", "野性藤壺"],
  ["Scorching Ray", "灼热光线", "熾灼奔流"],
  ["Smite", "惩击", "雷鳴重擊"],
  ["Snipe", "狙击", "狙擊"],
  ["Snipe Support", "狙击辅助", "狙擊輔助"],
  ["Summon Bestial Ursa", "召唤兽化之爪", "召喚獸化之爪"],
  ["Summon Doedre's Effigy Skill", "召唤德瑞的雕像技能", "召喚德瑞的雕像技能"],
  ["Summon Shaper Memory", "召唤塑界者的记忆", "召喚塑界者的記憶"],
  ["Summon Stone Golem", "召唤巨石魔像", "召喚巨石魔像"],
  ["Thirst for Blood", "鲜血渴求", "鮮血渴求"],
  ["Unhinge", "精神失常", "精神失常"],
  ["Unleash Support", "释出辅助", "釋放輔助"],
  ["Vile Toxins Support", "猛毒辅助", "罪惡毒素輔助"],
  ["Will of the Lords", "君主意志", "君主意志"],
  ["Wintertide Brand", "冬潮烙印", "冬潮烙印"],
  ["Witchhunter's Pyre", "猎巫人之柴堆", "獵巫人之柴堆"],
];

function localizePoe1GemGrant(line: string, locale: 'zh-CN' | 'zh-TW'): string | undefined {
  const match = line.match(/^(Grants|Socketed Gems are Supported by) Level (\d+|\(\d+-\d+\)) (.+)$/);
  if (!match) return undefined;
  const [, verb, level, name] = match;
  const support = verb !== 'Grants';
  const tw = locale === 'zh-TW';
  const lookup = gemLookups.poe1;
  const category = support ? 'support' : 'active';
  const registered = lookup?.(name!, locale, category)
    ?? (support ? lookup?.(name!.replace(/ Support$/, ''), locale, 'support') : undefined);
  const fallback = POE1_ITEM_GEMS.find(([en]) => en === name);
  // The gem service also returns automatically converted text for missing
  // overlays. Prefer the explicit name when this would break reverse lookup.
  const converted = tw && fallback && registered === toTraditionalZh(fallback[1]);
  const gem = registered && !converted && isLocalizedItemDescription(registered)
    ? registered
    : fallback?.[tw ? 2 : 1];
  if (!gem) return undefined;
  if (!support) return tw ? `獲得等級 ${level} 的${gem}` : `获得 ${level} 级${gem}`;
  const base = gem.replace(/(?:（辅）|（輔）|辅助|輔助)$/, '');
  return tw ? `此物品插槽中的寶石受到等級 ${level} 的${base}輔助` : `此物品上的宝石受到 ${level} 级${base}辅助`;
}

function normalizePoe1GemGrant(line: string): string | undefined {
  const grant = line.match(/^(?:获得 |獲得等級 )(\d+|\(\d+-\d+\)) (?:级|的)(.+)$/);
  const support = line.match(/^(?:此物品上的宝石受到 |此物品插槽中的寶石受到等級 )(\d+|\(\d+-\d+\)) (?:级|的)(.+(?:辅助|輔助))$/);
  const match = grant ?? support;
  if (!match) return undefined;
  const name = match[2]!;
  const fallback = POE1_ITEM_GEMS.find(([, cn, tw]) => cn === name || tw === name);
  const lookup = gemLookups.poe1;
  const category = support ? 'support' : 'active';
  const gem = fallback?.[0] ?? lookup?.(name, 'en', category)
    ?? (support
      ? lookup?.(name.replace(/(?:辅助|輔助)$/, '（辅）'), 'en', 'support')
        ?? lookup?.(name.replace(/(?:辅助|輔助)$/, ''), 'en', 'support')
      : undefined);
  if (!gem) return undefined;
  return support
    ? `Socketed Gems are Supported by Level ${match[1]} ${gem.replace(/ Support$/, '')} Support`
    : `Grants Level ${match[1]} ${gem}`;
}

/** Resolve English or localized names into the requested locale, including 'en' for paste. */
export function registerGemNameLookup(game: GameId, lookup: GemNameLookup | undefined): void {
  gemLookups[game] = lookup;
}

/** Register the active tree's notable names. Pass undefined to restore built-in names. */
export function registerNotableNameLookup(game: GameId, lookup: NotableNameLookup | undefined): void {
  notableLookups[game] = lookup;
}

const POE1_NOTABLES: ReadonlyArray<readonly [string, string, string]> = [
  ["Acrimony", "尖刻", "尖酸刻薄"],
  ["As The Mountain", "稳若泰山", "宛如神山"],
  ["Bastion Breaker", "破壁者", "破壘者"],
  ["Disciple of the Slaughter", "冷血门徒", "屠宰者之使徒"],
  ["Disciple of the Unyielding", "不屈门徒", "不屈之徒"],
  ["Force of Darkness", "黑暗之力", "黑暗之力"],
  ["High Voltage", "高压", "高壓伏特"],
  ["Knife in the Back", "背刺", "背中之刃"],
  ["Overcharge", "强化聚能", "強化聚能"],
  ["Sanctuary", "至圣所", "庇護聖所"],
  ["Veteran's Wrath", "老兵之怒", "老兵的暴怒"],
];

function lookupNotable(
  name: string,
  locale: Locale,
  game?: GameId,
  options?: NotableNameLookupOptions,
): string | undefined {
  const registered = game
    ? notableLookups[game]?.(name, locale, options)
    : notableLookups.poe1?.(name, locale, options) ?? notableLookups.poe2?.(name, locale, options);
  if (registered) return registered;
  if (game === 'poe2') return undefined;
  const entry = POE1_NOTABLES.find(([en, cn, tw]) => locale === 'en'
    ? cn === name || tw === name || toSimplifiedZh(tw) === toSimplifiedZh(name)
    : en.toLowerCase() === name.toLowerCase());
  return entry?.[locale === 'en' ? 0 : locale === 'zh-TW' ? 2 : 1];
}

const POE2_PASSIVE_NOTABLES: ReadonlyArray<readonly [string, string, string]> = [
  ["Legacy of Jade", "青玉传承", "青玉傳承"],
  ["Arcane Intensity", "秘术激荡", "秘能強化"],
  ["Barbaric Strength", "蛮族之力", "野蠻力量"],
  ["Beastial Skin", "猛兽之肤", "野獸皮膚"],
  ["Crushing Verdict", "倾力裁决", "毀滅裁決"],
  ["Easy Going", "随和", "好相處"],
  ["Efficient Inscriptions", "高效铭文", "高效銘文"],
  ["Engineered Blaze", "匠造烈焰", "工匠之焰"],
  ["Escalating Mayhem", "混乱四起", "升溫混亂"],
  ["Heavy Frost", "深厚霜寒", "厚重冰霜"],
  ["Jack of all Trades", "万事通", "萬事通"],
  ["Overflowing Power", "泛滥神力", "力量滿溢"],
  ["Pure Power", "纯粹力量", "純粹電能"],
  ["Shatter Palm", "溃裂掌", "粉碎之掌"],
  ["Stormkeeper", "雷霆守护者", "蒼雷看守者"],
  ["Subterfuge Mask", "诡计面纱", "欺詐面具"],
  ["Thaumaturgic Generator", "奇术发生器", "奇術發生器"],
  ["Zarokh's Gift", "扎洛卡之赠", "扎洛卡之贈"],
  ["Mirage Deadeye","蜃影神射","幻影銳眼"],
  ["Crushing Fear","碾碎恐惧","恐懼碾壓"],
  ["Elemental Surge","元素涌动","元素湧動"],
  ["Repulsion","反斥","排斥"],
  ["Navira's Fracturing","纳薇拉之裂","納維拉的分裂"],
  ["Ruzhan's Fury","鲁詹之怒火","魯兹安的狂怒"],
  ["Kelari's Deception","凯拉里之诡计","克拉里的欺瞞"],
  ["Fulmination","轰鸣烈焰","劇烈爆發"],
  ["Kelari's Judgement","凯拉里之审判","凱拉莉的審判"],
  ["Ruzhan's Reckoning","鲁詹之清算","魯兹安的清算"],
  ["Pyromantic Pact","纵火之契","火祭協議"],
  ["Archon of Chayula","夏乌拉执政官","夏烏拉統治者"],
  ["Kelari's Malediction","凯拉里之诅咒","克拉里的惡咒"],
  ["Convalescence","康复","恢復期"],
  ["Whirling Assault","旋风击","迴旋擊"],
  ["Bastion of Light","光明堡垒","光明堡壘"],
  ["Apocalypse","天启","天啟"],
  ["Staggering Palm","惊风掌","撼敵之掌"],
  ["Vivid Stampede","雄鹿践踏","靈現奔竄"],
  ["Navira's Well","纳薇拉之井","納維拉之井"],
  ["Lightning Rod","引雷针","雷霆之杖"],
  ["Navira's Oasis","纳薇拉之绿洲","納維拉綠洲"],
  ["Primal Bounty","枭羽馈赠","原始賞金"],
  ["Called Shots","言出箭随","預告射擊"],
  ["Wild Protector","野性守护","荒野守護"],
  ["Flamewalker","火焰行者","火焰行者"],
  ["Ruzhan's Gambit","鲁詹之布局","魯讚的奇計"],
  ["Infinite Incantation","无尽咏唱","無盡咒語"],
  ["Harmony of Elements","元素调和","元素和諧"],
];
const POE2_PASSIVE_NAMES = [...POE2_PASSIVE_NOTABLES, ...POE2_JEWEL_KEYSTONES];
// Reverse-only aliases retain clipboard compatibility with earlier CN catalogs.
const POE2_LEGACY_PASSIVE_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['Trarthan Ingenuity', '塔萨奇巧'], ['Arcane Archery', '奥术箭术'],
  ['Withering Disintegration', '凋零崩解'], ["Zealot's Oath", '狂热者誓言'],
  ['Vaal Pact', '瓦尔契约'], ['Crushing Fear', '恐惧碾压'],
  ["Kelari's Judgement", '凯拉莉的审判'], ['Pyromantic Pact', '火卜契约'],
  ["Ruzhan's Gambit", '鲁赞的奇计'],
];
const POE2_PASSIVE_TO_EN = new Map<string, string>();
for (const [en, ...names] of [...POE2_PASSIVE_NAMES, ...POE2_LEGACY_PASSIVE_NAMES]) {
  for (const name of names) POE2_PASSIVE_TO_EN.set(toSimplifiedZh(name), en);
}
const POE2_JEWEL_ZH_SENTENCES = POE2_JEWEL_SENTENCES.map(([en, ...localized]) => ({
  en,
  templates: localized.map(value => toSimplifiedZh(value).replace(/汙/g, '污')),
}));
const POE2_JEWEL_ZH_SENTENCES_BY_KEY = new Map<string, typeof POE2_JEWEL_ZH_SENTENCES>();
for (const entry of POE2_JEWEL_ZH_SENTENCES) {
  for (const tpl of entry.templates) {
    const k = jewelSentenceKey(tpl);
    const bucket = POE2_JEWEL_ZH_SENTENCES_BY_KEY.get(k);
    if (bucket) {
      if (!bucket.includes(entry)) bucket.push(entry);
    } else {
      POE2_JEWEL_ZH_SENTENCES_BY_KEY.set(k, [entry]);
    }
  }
}
const POE2_JEWEL_KEYSTONE_TO_EN = new Map<string, string>();
for (const [en, ...names] of POE2_JEWEL_KEYSTONES) {
  for (const name of names) POE2_JEWEL_KEYSTONE_TO_EN.set(toSimplifiedZh(name), en);
}
for (const [en, alias] of POE2_LEGACY_PASSIVE_NAMES) {
  if (POE2_JEWEL_KEYSTONES.some(([name]) => name === en)) POE2_JEWEL_KEYSTONE_TO_EN.set(alias, en);
}
POE2_JEWEL_KEYSTONE_TO_EN.set('混沌接种', 'Chaos Inoculation');
POE2_JEWEL_KEYSTONE_TO_EN.set('混沌接種', 'Chaos Inoculation');

const POE2_JEWEL_SKILL_TO_EN = new Map<string, string>();
for (const [en, ...names] of POE2_JEWEL_SKILLS) {
  for (const name of names) POE2_JEWEL_SKILL_TO_EN.set(toSimplifiedZh(name), en);
}
// Preserve imports made before the official 1.0 name was available.
POE2_JEWEL_SKILL_TO_EN.set('鲜血屏障', 'Bloodbarrier');
POE2_JEWEL_SKILL_TO_EN.set('闪电', 'Lightning Bolt');
POE2_JEWEL_SKILL_TO_EN.set('闪电箭', 'Lightning Bolt');
POE2_JEWEL_SKILL_TO_EN.set('躲闪时施放', 'Cast on Dodge');
POE2_JEWEL_SKILL_TO_EN.set('束缚幽魂', 'Bind Spectre');
POE2_JEWEL_SKILL_TO_EN.set('唤醒躯壳', 'Raise Husk');
POE2_JEWEL_SKILL_TO_EN.set('召唤盟友', 'Summon Companion');

// Official Tencent CN nouns are scoped to PoE 2; legacy spellings are import aliases only.
// Optional 4th entry supplies explicit official Traditional Chinese when it differs from S->T conversion.
const POE2_CN_ENTITIES: ReadonlyArray<readonly [string, string, readonly string[], string?]> = [
  ["Sorceress", "魔巫", [], "女術者"],
  ["Monk", "行者", ["武僧"], "僧侶"],
  ["Ranger", "游侠", [], "遊俠"],
  ["Warrior", "战士", [], "戰士"],
  ["Mercenary", "佣兵", [], "傭兵"],
  ["Witch", "女巫", [], "女巫"],
  ["Huntress", "女猎手", ["女猎人"], "女獵人"],
  ["Druid", "德鲁伊", [], "德魯伊"],
  ["Duelist", "决斗者", [], "決鬥者"],
  ["Shadow", "暗影", ["暗影刺客"], "暗影刺客"],
  ["Stormweaver", "风暴编织者", [], "風暴編織者"],
  ["Chronomancer", "塑时术师", ["时空法师"], "時空幻術師"],
  ["Disciple of Varashta", "瓦拉煞的门徒", ["瓦拉什塔门徒"], "瓦拉什塔門徒"],
  ["Martial Artist", "武圣", ["武术家"], "武聖"],
  ["Invoker", "祈求者", ["祈灵者"], "祈靈者"],
  ["Acolyte of Chayula", "夏乌拉追随者", ["夏乌拉侍僧"], "夏烏拉侍僧"],
  ["Deadeye", "锐眼", [], "銳眼"],
  ["Pathfinder", "追猎者", [], "追獵者"],
  ["Titan", "泰坦", [], "泰坦"],
  ["Warbringer", "战争使者", [], "戰爭使者"],
  ["Smith of Kitava", "奇塔弗匠师", ["奇塔弗铁匠"], "奇塔弗工匠"],
  ["Tactician", "战术家", [], "智勇軍師"],
  ["Witchhunter", "猎巫人", [], "女巫獵人"],
  ["Gemling Legionnaire", "古灵使徒斗士", ["宝石军团"], "古靈軍團"],
  ["Infernalist", "驱炎使", ["炼狱师"], "獄火師"],
  ["Blood Mage", "命源法师", ["血法师"], "血法師"],
  ["Lich", "巫妖", [], "巫妖"],
  ["Abyssal Lich", "深渊巫妖", [], "深淵妖巫"],
  ["Amazon", "亚马逊", [], "亞馬遜"],
  ["Spirit Walker", "灵魂行者", [], "魂靈行者"],
  ["Ritualist", "仪祭师", ["仪式师"], "儀式行者"],
  ["Oracle", "神谕者", [], "天啟先知"],
  ["Shaman", "萨满", [], "狂徒薩滿"],
  ["Master at Arms", "武器大师", [], "武器大師"],
  ["Knight", "骑士", [], "騎士"],
  ["Assassin", "刺客", [], "刺客"],
  ["Infiltrator", "潜行者", ["潜入者"], "潛入者"],
  ["From Nothing", "无根之源", ["无中生有"], "無中生有"],
  ["Megalomaniac", "妄想症", [], "妄想症"],
  ["Flesh Crucible", "血肉玄炉", ["血肉熔炉"], "血肉熔爐"],
  ["Heart of the Well", "泉井之心", ["深井之心", "井之心"], "井之心"],
  ["Controlled Metamorphosis", "可控变形", ["受控的蜕变"], "受控的蛻變"],
  ["Prism of Belief", "信念的棱镜", ["信仰棱镜"], "信仰稜鏡"],
  ["Sandstorm Visage", "禁域面容", ["沙暴面容"], "沙暴面容"],
  ["Forbidden Gaze", "荆棘凝视", ["禁忌凝视"], "禁忌凝視"],
  ["Guiding Palm", "指引之掌", ["引导之掌"], "引導之掌"],
];
const POE2_CN_ENTITY_TO_EN = new Map<string, string>();
for (const [en, cn, aliases, tw] of POE2_CN_ENTITIES) {
  for (const name of [cn, ...aliases, ...(tw ? [toSimplifiedZh(tw)] : [])]) POE2_CN_ENTITY_TO_EN.set(name, en);
}

const POE2_JEWEL_NAME_TO_EN = new Map<string, string>([
  ...POE2_JEWEL_SKILL_TO_EN,
  ...POE2_JEWEL_KEYSTONE_TO_EN,
]);

const ZH_GRANTED_SKILL = /^(?:授予|获得|獲得|赋予|賦予)技能[：:]\s*(?:等[级級]\s*(\d+|\(\d+-\d+\))\s+)?(.+)$/;

// WeGame can concatenate several independent grants without a line separator.
// Only split a complete sequence so unrelated text is never discarded.
function normalizePoe2AffinityGrants(line: string): string | undefined {
  const grants: string[] = [];
  for (const part of toSimplifiedZh(line).split(/(?=获得|赋予|授予|Grants )/)) {
    const clause = part.trim();
    const canonical = normalizePoe2AffinityGrantLine(clause);
    if (canonical) {
      grants.push(canonical);
      continue;
    }
    if (/^Grants (?:Lesser|Moderate|Greater) [A-Za-z]+ Affinity$/.test(clause)) {
      grants.push(clause);
      continue;
    }
    const match = clause.match(/^(?:获得|赋予|授予)\s*(低阶|中阶|高阶|次级|中级|高级)\s*(\p{Script=Han}+?)\s*亲和$/u);
    if (!match) return undefined;
    const tier = match[1]!.replace('低阶', '次级').replace('中阶', '中级').replace('高阶', '高级');
    const key = tier + match[2] + '亲和';
    // Some TW names retain a distinct spelling after simplification.
    const rule = poe2Chinese.get('获得' + key) ?? poe2Chinese.get('赋予' + key);
    if (!rule) return undefined;
    grants.push(rule.en);
  }
  return grants.join('\n');
}

function normalizePoe2Jewel(line: string, game?: 'poe1' | 'poe2'): string | undefined {
  const zh = toSimplifiedZh(line).replace(/汙/g, '污');
  for (const { en, templates } of POE2_JEWEL_ZH_SENTENCES_BY_KEY.get(jewelSentenceKey(zh)) ?? []) {
    for (const template of templates) {
      const match = matchJewelSentence(zh, template);
      if (match) return en.replace('#', match[1] ?? '');
    }
  }
  const adorned = zh.replace(/\s/g, '').match(/^(?:含有|镶嵌)(?:被腐化的?|腐化的?|已(?:污染|腐化))魔法珠宝的珠宝插槽天赋效果(?:提高|增加)(\d+)%$/);
  if (adorned) return `${adorned[1]}% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels`;
  const ring = zh.match(/^(?:只|仅)影响(?:范围[：:]\s*(.+)|(.+?)(?:形范围)?内的天赋)$/);
  if (ring) {
    const size = (ring[1] ?? ring[2])!.trim();
    const entry = POE2_JEWEL_RINGS.find(([, cn, , aliases]) => [cn, ...aliases].includes(size));
    if (entry) return `Only affects Passives in ${entry[0]} Ring`;
  }
  const spectrum = zh.match(/^每(?:块|颗|个)(?:(?:已)?镶嵌的?)?聚光之石使?(最大生命|生命上限|精魂|所有元素抗性|全部元素抗性)\s*(?:(?:提高|增加)\s*)?\+?(\d+)%$/);
  if (spectrum) {
    const subject = spectrum[1];
    return /元素抗性/.test(subject!)
      ? `+${spectrum[2]}% to all Elemental Resistances per socketed Grand Spectrum`
      : `${spectrum[2]}% increased ${subject === '精魂' ? 'Spirit' : 'Maximum Life'} per socketed Grand Spectrum`;
  }
  const sinister = zh.match(/^配置\s*(\d+)\s*个(?:恶劣|邪恶)之?珠宝插槽$/);
  if (sinister) return `Allocates ${sinister[1]} Sinister Jewel sockets`;
  if (game === 'poe2' && zh === '范围内的天赋被深渊抑制') return 'Passives in radius are Conquered by the Abyssals';
  if (/^范围内的天赋被卡古(?:兰|尔)(?:征服|抑制)$/.test(zh)) return 'Passives in radius are Conquered by the Kalguur';
  const grant = zh.match(/^范围内的?(核心|显赫|显著|显着|小型?)天赋(?:技能)?(?:还会赋予|还会使|同时提供|同时赋予|還提供|还提供|也会赋予|也会使|还会提供)[：:]?\s*(.+)$/);
  if (grant) return `${grant[1]!.startsWith('小') ? 'Small' : 'Notable'} Passive Skills in Radius also grant ${normalizeStatLineToEn(grant[2]!, 'poe2')}`;
  const effect =
    zh.match(/^范围内的?(核心|显赫|显著|显着|小型?)天赋的?效果(提高|增加|降低|减少|減少)\s*(\d+)%$/) ??
    (() => {
      const m = zh.match(/^(提高|增加|降低|减少|減少)\s*(\d+)%\s*范围内的?(核心|显赫|显著|显着|小型?)天赋的?效果$/);
      return m ? [m[0], m[3]!, m[1]!, m[2]!] : null;
    })();
  if (effect) {
    const kind = effect[1]!.startsWith('小') ? 'Small' : 'Notable';
    const direction = /提高|增加/.test(effect[2]!) ? 'increased' : 'reduced';
    return `${effect[3]}% ${direction} Effect of ${kind} Passive Skills in Radius`;
  }
  const twEsThreshold = zh.match(/^增加等同于你\s*(\d+)%\s*最大能量护盾的(晕眩|异常状态)门槛$/);
  if (twEsThreshold) {
    return `Add ${twEsThreshold[1]}% of maximum Energy Shield to your ${twEsThreshold[2] === '晕眩' ? 'Stun' : 'Ailment'} Threshold`;
  }
  const entwinedRadius = zh.match(
    /^(?:天赋树中)?(?:位于|在)?已配置的?(?:钥石|基石|关键)天赋(?:的|周围)?\s*(非常大型?|特大型?|极大型?|超大型?|巨大型?|巨型|大型?|中等|中型|中|小型?)\s*(?:半径)?范围内(?:的)?(?:未连[接结]的?)?非(?:钥石|基石|关键)天赋[，,]?(?:仍然可以|(?:无需|无须)(?:与|连[接结])?(?:到|至)?(?:你的)?天赋树(?:相连)?(?:即可)?)(?:配置|分配)$/,
  );
  if (entwinedRadius) {
    const rawSize = entwinedRadius[1]!;
    const sizeEn =
      /^(?:超大|巨大|巨)/.test(rawSize)
        ? 'Massive'
        : /^(?:极大|非常大|特大)/.test(rawSize)
          ? 'Very Large'
          : /^大/.test(rawSize)
            ? 'Large'
            : /^小/.test(rawSize)
              ? 'Small'
              : 'Medium';
    return `Non-Keystone Passive Skills in ${sizeEn} Radius of allocated Keystone Passive Skills can be allocated without being connected to your tree`;
  }
  const fromNothing = zh.match(/^(?:在)?(.+?)范围内的天赋(?:无需|无须|可以在未)(?:连接|连结)(?:至)?天赋树(?:即可|的情况下|便进行)配置$/);
  if (fromNothing) {
    const name = POE2_JEWEL_KEYSTONE_TO_EN.get(fromNothing[1]!) ?? POE2_JEWEL_NAME_TO_EN.get(fromNothing[1]!);
    if (name) return `Passives in radius of ${name} can be Allocated without being connected to your tree`;
  }
  const keystone = POE2_JEWEL_KEYSTONE_TO_EN.get(zh);
  if (keystone && game !== 'poe1' && (game === 'poe2' || zh !== '心灵升华')) return keystone;
  if (zh === '混沌接种' || zh === '混沌接種') return 'Chaos Inoculation';
  const skillLevel = zh.match(/^所有(【?)([^】]+?)】?技能(的?)等级\s*\+(\d+)$/);
  if (skillLevel && (skillLevel[2] !== '闪电' || Boolean(skillLevel[1] || skillLevel[3]))) {
    const name = POE2_JEWEL_SKILL_TO_EN.get(skillLevel[2]!);
    if (name) return `+${skillLevel[4]} to Level of all ${name} Skills`;
  }
  const anoint = zh.match(/^(?:配置|分配|已配置(?!的)|涂油[:：])\s*(.+)$/);
  if (anoint && !/^随机(?:核心|基石|关键)天赋/.test(anoint[1]!)) {
    const entity = ITEM_ENTITY_NAMES.find(([, cn, tw]) => [cn, tw].some(name => name && toSimplifiedZh(name) === anoint[1]));
    const notable = lookupNotable(anoint[1]!, 'en', game) ?? POE2_PASSIVE_TO_EN.get(anoint[1]!);
    return `Allocates ${notable ?? entity?.[0] ?? anoint[1]}`;
  }
  const tribute = zh.match(/^(.*?)当你(?:拥有|有)至少\s*(\d+)\s*点?(?:贡品|贡礼)时$/);
  if (tribute) return `${tribute[1] ? `${normalizeStatLineToEn(tribute[1]!.trim(), game)} ` : ''}while you have at least ${tribute[2]} Tribute`;
  const socketedTreeJewels = zh.match(
    /^(?:(?:你在)?天赋树中|当你)镶嵌有?(?:一颗)?(红玉|翡翠|翠绿|蓝玉)(?:与|和)(?:一颗)?(红玉|翡翠|翠绿|蓝玉)时[，,]?\s*(.+)$/,
  );
  if (socketedTreeJewels) {
    const jewelToEn: Record<string, string> = {
      红玉: 'a Ruby', 翡翠: 'an Emerald', 翠绿: 'an Emerald', 蓝玉: 'a Sapphire',
    };
    // PoB lists Ruby before Emerald before Sapphire regardless of client order.
    const order = ['a Ruby', 'an Emerald', 'a Sapphire'];
    const pair = [jewelToEn[socketedTreeJewels[1]!]!, jewelToEn[socketedTreeJewels[2]!]!]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const effectZh = socketedTreeJewels[3]!.trim();
    const knownReverseEffects: ReadonlyArray<readonly [RegExp, string]> = [
      [/^击中(?:[后会]?使敌人致盲|致盲敌人|敌人时致盲)$/, 'Blind Enemies on Hit'],
      [/^击中(?:会?使敌人(?:疲惫|虚弱)|(?:疲惫|虚弱)敌人)$/, 'Debilitate Enemies on Hit'],
      [/^击中[时会]?施加元素曝露$/, 'Inflict Elemental Exposure on Hit'],
    ];
    const matchedEffect = knownReverseEffects.find(([pattern]) => pattern.test(effectZh));
    const effectEn = matchedEffect ? matchedEffect[1] : normalizeStatLineToEn(effectZh, game);
    return `${effectEn} while you have ${pair.join(' and ')} socketed in your tree`;
  }
  const inherent = zh.match(/^不再从(力量|敏捷|智慧)获得固有加成$/);
  if (inherent) return `Gain no inherent bonus from ${{ 力量: 'Strength', 敏捷: 'Dexterity', 智慧: 'Intelligence' }[inherent[1]!]}`;
  const spirit = zh.match(/^精魂(?:总降低|总降)\s*(\d+)%$/);
  if (spirit) return `${spirit[1]}% less Spirit`;
  return undefined;
}

const POE2_DESECRATED_NOTABLE_EN = /^One Conquered Notable Passive Skill becomes (.+)$/i;
const POE2_DESECRATED_NOTABLE_ZH = /^(?:(?:一[个個])?被抑制的核心天[赋賦]|一[个個]被征服的(?:核心|[显顯]著)天[赋賦])(?:技能)?[变變][为為成]\s*(.+)$/;

const timelessNotableNameKey = (name: string) => name.trim().toLowerCase();
const simplifiedTimelessNotableNameKey = (name: string) => toSimplifiedZh(timelessNotableNameKey(name));
const POE2_DESECRATED_NOTABLE_BY_NAME = new Map(POE2_TIMELESS_DESECRATED_OVERRIDES.flatMap(notable =>
  [notable.en, notable.zhCn, notable.zhTw, toSimplifiedZh(notable.zhTw)]
    .map(name => [timelessNotableNameKey(name), notable] as const),
));

function lookupPoe2DesecratedNotable(name: string) {
  return POE2_DESECRATED_NOTABLE_BY_NAME.get(timelessNotableNameKey(name)) ??
    POE2_DESECRATED_NOTABLE_BY_NAME.get(simplifiedTimelessNotableNameKey(name));
}

function localizePoe2Jewel(line: string, locale: Locale, game?: GameId): string | undefined {
  const tw = locale === 'zh-TW';
  if (game !== 'poe1') {
    const replacement = line.match(POE2_DESECRATED_NOTABLE_EN);
    const notable = replacement && lookupPoe2DesecratedNotable(replacement[1]!);
    if (notable) return tw
      ? `一個被征服的核心天賦技能變為 ${notable.zhTw}`
      : `一个被抑制的核心天赋变为 ${notable.zhCn}`;
  }
  for (const [en, cn, traditional] of POE2_JEWEL_SENTENCES_BY_EN.get(jewelSentenceKey(line)) ?? []) {
    const match = matchJewelSentence(line, en);
    if (match) return (tw ? traditional : cn).replace('#', match[1] ?? '');
  }
  const ring = line.match(/^Only affects Passives in (.+) Ring$/i);
  if (ring) {
    const entry = POE2_JEWEL_RINGS.find(([en]) => en.toLowerCase() === ring[1]!.toLowerCase());
    if (entry) return tw ? `僅影響${entry[2]}內的天賦` : `仅影响${entry[1]}内的天赋`;
  }
  const entwined = line.match(
    /^Non-Keystone Passive Skills in (Small|Medium|Large|Very Large|Massive) Radius of allocated Keystone Passive Skills can be Allocated without being connected to your tree$/i,
  );
  if (entwined) {
    const sizeKey = entwined[1]!.toLowerCase();
    const sizeMap: Record<string, readonly [string, string]> = {
      small: ['小', '小型'],
      medium: ['中', '中型'],
      large: ['大', '大型'],
      'very large': ['极大', '非常大型'],
      massive: ['巨型', '巨大型'],
    };
    const label = sizeMap[sizeKey]!;
    return tw
      ? `天賦樹中在已配置的關鍵天賦${label[1]}範圍內未連結的非關鍵天賦仍然可以配置`
      : `位于已配置的基石天赋${label[0]}范围内的非基石天赋，无需与天赋树相连即可配置`;
  }
  const LEGACY_POE2_SKILL_EN_ALIASES: Readonly<Record<string, string>> = {
    'spiraling conspiracy': 'Spiralling Conspiracy',
  };
  const resolveCanonicalPoe2SkillEn = (raw: string): string =>
    LEGACY_POE2_SKILL_EN_ALIASES[raw.trim().toLowerCase()] ?? raw;
  const fromNothing = line.match(/^Passives in radius of (.+) can be Allocated without being connected to your tree$/i);
  const grantedSkill = line.match(/^Grants Skill:\s*(?:Level (\d+|\(\d+-\d+\)) )?(.+)$/i);
  if (grantedSkill) {
    const name = resolveCanonicalPoe2SkillEn(grantedSkill[2]!);
    const skill = POE2_JEWEL_SKILLS.find(([en]) => en.toLowerCase() === name.toLowerCase());
    // The TW catalog shares 寒冰碎片 between Ice Fragments and Ice Shards.
    const localized = tw && skill?.[0] === 'Ice Fragments' ? '冰霜碎片'
      : (game && gemLookups[game]?.(name, locale)) ?? skill?.[tw ? 2 : 1];
    const level = grantedSkill[1] ? (tw ? '等級 ' : '等级 ') + grantedSkill[1] + ' ' : '';
    if (localized) return '授予技能：' + level + localized;
  }
  const skillLevel = line.match(/^\+(\d+) to Level of all (.+) Skills$/i);
  const anoint = line.match(/^Allocates (.+)$/i);
  if (anoint) {
    const localized = lookupNotable(anoint[1]!, locale, game);
    if (localized) return '配置 ' + localized;
  }
  const name = fromNothing?.[1] ?? (skillLevel ? resolveCanonicalPoe2SkillEn(skillLevel[2]!) : undefined) ?? anoint?.[1] ?? line;
  const searchPool = skillLevel
    ? POE2_JEWEL_SKILLS
    : fromNothing || !anoint
      ? POE2_JEWEL_KEYSTONES
      : POE2_PASSIVE_NAMES;
  const entry = searchPool.find(([en]) => en.toLowerCase() === name.toLowerCase());
  if (entry) {
    // The official TW data calls both Ice Fragments and Ice Shards 寒冰碎片.
    // Use the converted CN name for Ice Fragments to keep modifier round trips unambiguous.
    const localized = tw
      ? entry[0] === 'Ice Fragments' ? '冰霜碎片' : anoint ? entry[2] : toTraditionalZh(entry[2] ?? entry[1])
      : game === 'poe1' && !skillLevel
        ? POE2_LEGACY_PASSIVE_NAMES.find(([en]) => en === entry[0])?.[1] ?? entry[1]
        : entry[1];
    if (fromNothing) return tw ? `${localized}範圍內的天賦無須連結天賦樹便進行配置` : `${localized}范围内的天赋无需连接天赋树即可配置`;
    if (skillLevel) return tw ? `所有【${localized}】技能等級 +${skillLevel[1]}` : `所有【${localized}】技能等级 +${skillLevel[1]}`;
    if (anoint) return `配置 ${localized}`;
    // Only bare keystones have modifier semantics; active skill names are localized above.
    return localized;
  }
  const grant = line.match(/^(Notable|Small) Passive Skills in Radius also grant (.+)$/i);
  if (grant) {
    const kind = grant[1]!.toLowerCase() === 'small' ? '小型' : (tw ? '顯著' : '核心');
    return tw ? `範圍內的${kind}天賦也會賦予 ${localizeStatLine(grant[2]!, locale, game)}` : `范围内的${kind}天赋还会赋予 ${localizeStatLine(grant[2]!, locale, game)}`;
  }
  const effect = line.match(/^(\d+)% (increased|reduced) Effect of (Notable|Small) Passive Skills in Radius$/i);
  if (effect) {
    const kind = effect[3]!.toLowerCase() === 'small' ? '小型' : (tw ? '顯著' : '核心');
    const reduced = effect[2]!.toLowerCase() === 'reduced';
    return tw
      ? `範圍內的${kind}天賦效果${reduced ? '減少' : '增加'} ${effect[1]}%`
      : `范围内的${kind}天赋效果${reduced ? '降低' : '提高'} ${effect[1]}%`;
  }
  const tribute = line.match(/^(.*?)while you have at least (\d+) Tribute$/i);
  if (tribute) return `${tribute[1] ? `${localizeStatLine(tribute[1]!.trim(), locale, game)} ` : ''}${tw ? `當你擁有至少 ${tribute[2]} 貢品時` : `当你拥有至少 ${tribute[2]} 贡品时`}`;
  const socketedTreeJewels = line.match(
    /^(.+?)\s+while you have (?:a|an) (Ruby|Emerald|Sapphire) and (?:a|an) (Ruby|Emerald|Sapphire) socketed in your tree$/i,
  );
  if (socketedTreeJewels) {
    const jewelNames: Record<string, readonly [string, string]> = {
      ruby: ['红玉', '紅玉'],
      emerald: ['翡翠', '翠綠'],
      sapphire: ['蓝玉', '藍玉'],
    };
    const first = jewelNames[socketedTreeJewels[2]!.toLowerCase()]!;
    const second = jewelNames[socketedTreeJewels[3]!.toLowerCase()]!;
    const effectRaw = socketedTreeJewels[1]!.trim();
    const knownEffects: ReadonlyArray<readonly [RegExp, string, string]> = [
      [/^Blind Enemies on Hit$/i, '击中致盲敌人', '擊中致盲敵人'],
      [/^Debilitate Enemies on Hit$/i, '击中使敌人疲惫', '擊中使敵人虛弱'],
      [/^Inflict Elemental Exposure on Hit$/i, '击中施加元素曝露', '擊中施加元素曝露'],
    ];
    const matchedEffect = knownEffects.find(([pattern]) => pattern.test(effectRaw));
    const localizedEffect = matchedEffect
      ? (tw ? matchedEffect[2] : matchedEffect[1])
      : localizeStatLine(effectRaw, locale, game);
    return tw
      ? `天賦樹中鑲嵌有${first[1]}與${second[1]}時，${localizedEffect}`
      : `天赋树中镶嵌有${first[0]}与${second[0]}时，${localizedEffect}`;
  }
  return undefined;
}

// PoE 2 1.0 descriptions must also work before the optional client template payload loads.
const POE2_V1_TEMPLATES: OfficialItemRule[] = [
  ["Extract an additional Impale on Hit", "击中时额外提取一个穿刺", "擊中時額外抽取一個穿刺"],
  ["Gain {0} Satiated each second while standing on Blood Ground", "站在鲜血地面上时，每秒获得 {0} 层饱足", "站在鮮血地面上時，每秒獲得 {0} 層飽足"],
  ["You have Onslaught while at maximum Satiated", "饱足达到上限时，你获得猛攻", "飽足達到上限時，你獲得猛攻"],
  ["{0}% increased Skill Effect Duration per Enemy you've Frozen in the past {1} seconds, up to {2}%", "过去 {1} 秒内每冰冻一名敌人，技能效果持续时间延长 {0}%，最多延长 {2}%", "過去 {1} 秒內每冰凍一名敵人，技能效果持續時間延長 {0}%，最多延長 {2}%"],
  ["{0}% increased Chaos Damage over Time per {1}% Capped Chaos Resistance", "每有 {1}% 有效混沌抗性，混沌持续伤害提高 {0}%", "每有 {1}% 有效混沌抗性，混沌持續傷害增加 {0}%"],
  ["Every five Rage also grants you {0}% increased Minion Attack Speed", "每五点怒火还会使召唤生物的攻击速度提高 {0}%", "每五點盛怒還使你的召喚物增加 {0}% 攻擊速度"],
  ["When you Reload, triggers Gemini Surge to alternately gain {0} Cold Surges or {1} Fire Surges", "装填时触发双子涌流，交替获得 {0} 层冰霜涌动或 {1} 层火焰涌动", "裝填時觸發雙子湧流，交替獲得 {0} 層冰冷湧動或 {1} 層火焰湧動"],
  // PoB2 #2725 bases, uniques and augment descriptions.
  ["You are Immune to Bleeding","你免疫流血","你免疫流血"],
  ["Gain {0} Tailwind when you enter Stealth","进入潜行时获得 {0} 层尾流","進入潛行時獲得 {0} 層順風"],
  ["+{0} to Stun and Ailment Threshold","晕眩与异常状态阈值 +{0}","+{0} 暈眩與異常狀態門檻"],
  ["Add {0}% of maximum Energy Shield to your Stun Threshold","将最大能量护盾的 {0}% 加入你的晕眩阈值","將最大能量護盾的 {0}% 加至你的暈眩門檻"],
  ["Add {0}% of maximum Energy Shield to your Ailment Threshold","将最大能量护盾的 {0}% 加入你的异常状态阈值","將最大能量護盾的 {0}% 加至你的異常狀態門檻"],
  ["Other Idols socketed in this item gain the benefits of their Bonded modifiers","此物品中镶嵌的其他神像获得其羁绊词缀的效果","鑲嵌於此物品的其他神像獲得其羈絆詞綴的效果"],
  ["After spending {0} mana your next Plant skill will be Overgrown","消耗 {0} 点魔力后，你的下一个植物技能将会繁茂生长","消耗 {0} 魔力後，你的下一個植物技能將會繁茂生長"],
  ["Poison inflicted with this weapon is Necrotic","使用此武器施加的中毒为坏死中毒","以此武器施加的中毒為壞死中毒"],
  ["Has +{0} Charm Slot","拥有额外 {0} 个咒符栏位","擁有額外 {0} 個護符欄位"],
  ["Has +{0} Charm Slots","拥有额外 {0} 个咒符栏位","擁有額外 {0} 個護符欄位"],
  ["No Movement Speed Penalty from Blocking Skills","格挡技能没有移动速度惩罚","格擋技能沒有移動速度懲罰"],
  ["Runic Influx","符文涌流","符文湧流"],
  ["{0}% increased Immobilisation Buildup","不可移动积蓄提高 {0}%","增加 {0}% 禁錮累積"],
  ["+{0}% to maximum Block chance if you've Blocked a Hit with a Blocking Skill Recently","若近期使用格挡技能格挡过击中，最大格挡几率 +{0}%","若近期使用格擋技能格擋過擊中，最大格擋率 +{0}%"],
  ["{0}% Surpassing chance for Slam Skills you use yourself to cause an Aftershock","你自己使用的猛击技能有 {0}% 的溢出几率造成余震","你自己使用的猛擊技能有 {0}% 的滿溢機率造成餘震"],
  ["{0}% Surpassing chance for Empowered Slams to cause an Aftershock","强化猛击有 {0}% 的溢出几率造成余震","強化猛擊有 {0}% 的滿溢機率造成餘震"],
  ["{0}% increased effects of Rage","怒火效果提高 {0}%","增加 {0}% 盛怒效果"],
  ["{0}% chance to inflict Bleeding","有 {0}% 的几率施加流血","有 {0}% 的機率施加流血"],
  ["{0}% increased Decay inflicted","施加的腐蚀提高 {0}%","施加的腐蝕增加 {0}%"],
  ["{0}% chance to Sunder Fully Broken Armour on hit","击中时有 {0}% 的几率崩裂完全破甲","擊中時有 {0}% 的機率崩裂完全破甲"],
  ["{0}% chance to not destroy Corpses when Consuming them","消耗灵柩时有 {0}% 的几率不摧毁灵柩","消耗靈柩時有 {0}% 的機率不摧毀靈柩"],
  ["{0}% increased Pin Duration","定身持续时间提高 {0}%","增加 {0}% 釘身持續時間"],
  ["{0}% increased Skill Effect Duration for Plant Skills","植物技能的技能效果持续时间延长 {0}%","植物技能的技能效果持續時間延長 {0}%"],
  ["{0}% increased maximum Charges","充能次数上限提高 {0}%","充能次數上限增加 {0}%"],
  ["{0}% reduced maximum Charges","充能次数上限降低 {0}%","充能次數上限減少 {0}%"],
  ["{0}% chance to count as being boosted by Chilled Ground","有 {0}% 的几率视为受到冰缓地面强化","有 {0}% 的機率視為受到冰緩地面強化"],
  ["{0}% chance to count as being boosted by Ignited Ground,","有 {0}% 的几率视为受到燃烧地面强化，","有 {0}% 的機率視為受到燃燒地面強化，"],
  ["{0}% chance to count as being boosted by Shocked Ground,","有 {0}% 的几率视为受到感电地面强化，","有 {0}% 的機率視為受到感電地面強化，"],
  ["{0}% chance to Aggravate Bleeding on targets you Critically Hit with Attacks","攻击暴击有 {0}% 的几率使目标身上的流血效果变为恶性","你的攻擊暴擊時，有 {0}% 機率加劇目標身上的流血"],
  ["{0}% reduced maximum Divinity per Corrupted Item Equipped","每装备一件腐化物品，神性上限降低 {0}%","每裝備一件汙染物品，神性上限減少 {0}%"],
  ["Attacks with this Weapon Gain {0}% of Physical damage as extra damage of each Element","此武器的攻击获得物理伤害的 {0}% 作为每种元素的额外伤害","此武器的攻擊獲得物理傷害的 {0}% 作為每種元素的額外傷害"],
  ["Bow Attacks have +{0}% Surpassing chance to fire an additional Projectile","弓攻击额外发射一个投射物的溢出几率 +{0}%","弓攻擊額外發射一個投射物的滿溢機率 +{0}%"],
  ["Bow Rain Skills fire {0}% increased number of Projectiles","弓箭雨技能的投射物数量提高 {0}%","弓箭雨技能的投射物數量增加 {0}%"],
  ["Breaks {0} Armour on Hit","击中时粉碎 {0} 点护甲","擊中時粉碎 {0} 點護甲"],
  ["Charms applied to you have {0}% increased Effect","对你生效的咒符效果提高 {0}%","對你生效的護符效果增加 {0}%"],
  ["Critical Hits Impale","暴击施加穿刺","暴擊施加穿刺"],
  ["Damaging Attacks which do not already consume Endurance Charges consume an Endurance Charges if able to Critically Hit","原本不消耗耐力球的伤害性攻击会在能够暴击时消耗一个耐力球","原本不消耗耐力球的傷害性攻擊會在能夠暴擊時消耗一個耐力球"],
  ["Every {0} seconds, Recover {1} Life for every {2} Life Recovery per second from Regeneration","每 {0} 秒，每秒再生恢复的每 {2} 点生命使你恢复 {1} 点生命","每 {0} 秒，每秒再生回復的每 {2} 點生命使你回復 {1} 點生命"],
  ["Every Rage also grants {0} Life Regeneration per second","每点怒火还提供每秒 {0} 点生命再生","每點盛怒還提供每秒 {0} 點生命再生"],
  ["Final Strikes can be performed twice in succession","终结打击可以连续施展两次","終結打擊可以連續施展兩次"],
  ["Freeze you inflict can be Consumed +{0} times before being removed","你施加的冰冻在被移除前可以额外消耗 {0} 次","你施加的冰凍在被移除前可以額外消耗 {0} 次"],
  ["Gain {0}% of Evasion Rating as extra Armour","获得闪避值的 {0}% 作为额外护甲","獲得閃避值的 {0}% 作為額外護甲"],
  ["Gain {0} Explosive Rhythm every {1} time you use a Grenade Skill","每使用 {1} 次手榴弹技能，获得 {0} 层爆炸节奏","每使用 {1} 次手榴彈技能，獲得 {0} 層爆炸節奏"],
  ["Gain {0} Rage when Critically Hit by an Enemy","被敌人暴击时获得 {0} 点怒火","被敵人暴擊時獲得 {0} 點盛怒"],
  ["Gain Accuracy Rating equal to your Intelligence","获得等同于智慧的命中值","獲得等同於你的智慧的命中值"],
  ["Grants {0}% of this item's Armour to Allies in your Presence","将此物品护甲的 {0}% 提供给你存在范围内的友军","將此物品護甲的 {0}% 提供給你存在範圍內的友軍"],
  ["Grants Skill: Level {0} Crushing Earth","获得技能：等级 {0} 破碎大地","獲得技能：等級 {0} 破碎大地"],
  ["Grants Skill: Level {0} Sand Blink","获得技能：等级 {0} 沙影之瞬","獲得技能：等級 {0} 沙影之瞬"],
  ["Grants Skill: Level {0} Transience","获得技能：等级 {0} 瞬息","獲得技能：等級 {0} 瞬息"],
  ["{0}% of Blood Loss on enemies Leeched as Life on Killing Blow","致命一击时，将敌人失血量的 {0}% 作为生命偷取","致命一擊時，將敵人失血量的 {0}% 作為生命偷取"],
  ["Heavy Stuns targets with Opening Blows","先手一击会重度晕眩目标","先手一擊會重度暈眩目標"],
  ["Ignites you inflict spread to other Enemies that stay within {0} metres for {1} seconds","你施加的点燃会扩散给在 {0} 米内停留 {1} 秒的其他敌人","你施加的點燃會擴散給在 {0} 米內停留 {1} 秒的其他敵人"],
  ["Ignites you inflict spread to other Enemies that stay within {0} metres for {1} second","你施加的点燃会扩散给在 {0} 米内停留 {1} 秒的其他敌人","你施加的點燃會擴散給在 {0} 米內停留 {1} 秒的其他敵人"],
  // Legacy PoB XML can store the wrapped halves as separate modifiers.
  ["Ignites you inflict spread to other Enemies that","你施加的点燃会扩散给符合以下条件的其他敌人：","你施加的點燃會擴散給符合以下條件的其他敵人："],
  ["stay within {0} metres for {1} seconds","在 {0} 米内停留 {1} 秒","在 {0} 米內停留 {1} 秒"],
  ["stay within {0} metres for {1} second","在 {0} 米内停留 {1} 秒","在 {0} 米內停留 {1} 秒"],
  ["Ignore all Movement Penalties from Armour","无视穿着护甲所带来的移动速度降低效果","無視穿著護甲所帶來的減少移動速度效果"],
  ["Immune to Curses","免疫诅咒","免疫詛咒"],
  ["Inflict Corrupted Blood equal to {0}% of your maximum Life when you Block","格挡时施加等同于你最大生命 {0}% 的腐化之血","格擋時施加等同於你最大生命 {0}% 的汙染之血"],
  ["Inflict Elemental Exposure to enemies {0} metres in front of you for {1} seconds, every {2} seconds while Raised","举盾时每 {2} 秒对前方 {0} 米内的敌人施加元素曝露，持续 {1} 秒","舉盾時每 {2} 秒對前方 {0} 米內的敵人施加元素曝露，持續 {1} 秒"],
  ["Inflicts Bleeding on Hit","击中时施加流血","擊中時施加流血"],
  ["Intimidate enemies when they Hit you","敌人击中你时受到威吓","敵人擊中你時受到威嚇"],
  ["Leeching Life from your Hits causes Allies in your Presence to also Leech the same amount of Life","你的击中偷取生命时，你存在范围内的友军也会偷取等量生命","你的擊中偷取生命時，你存在範圍內的友軍也會偷取等量生命"],
  ["Mark Skills have +{0} to Limit","印记技能的数量上限 +{0}","印記技能的數量上限 +{0}"],
  ["Non-Channelling Skills deal {0}% increased Spell Damage per {1} maximum Life","每 {1} 点最大生命使非吟唱技能的法术伤害提高 {0}%","每 {1} 點最大生命使非吟唱技能的法術傷害增加 {0}%"],
  ["Non-Channelling Skills have {0}% increased Spell Critical Hit Chance per {1} maximum Life","每 {1} 点最大生命使非吟唱技能的法术暴击几率提高 {0}%","每 {1} 點最大生命使非吟唱技能的法術暴擊率增加 {0}%"],
  ["Physical Damage with Hits is Lucky","击中的物理伤害为幸运","擊中的物理傷害為幸運"],
  ["Poisons you inflict deal Damage {0}% slower","你施加的中毒伤害生效减慢 {0}%","你施加的中毒傷害生效減慢 {0}%"],
  ["Projectile Attacks have {0}% chance to Chain","投射物攻击有 {0}% 的几率连锁","投射物攻擊有 {0}% 的機率連鎖"],
  ["Rain Skills fire an additional Projectile","箭雨技能额外发射一个投射物","箭雨技能額外發射一個投射物"],
  ["Stun Threshold is Doubled while Blocking","格挡时晕眩阈值翻倍","格擋時暈眩門檻翻倍"],
  ["Use a Random Charm when you Deflect a Hit","偏斜击中时使用一个随机咒符","偏斜擊中時使用一個隨機護符"],
  ["Wind Skills which can be boosted by Elemental Ground Surfaces have:","可被元素地面强化的风系技能具有：","可被元素地面強化的風系技能具有："],
  ["Withered you inflict also increases Fire Hit Damage Taken","你施加的凋零也会提高受到的火焰击中伤害","你施加的凋零也會增加受到的火焰擊中傷害"],
  ["Your Energy Shield Recharge starts when your Minions are Revived by the timer","你的召唤生物因计时器复活时，你的能量护盾开始充能","你的召喚物因計時器復活時，你的能量護盾開始充能"],
  ['Break {0}% increased Armour', '粉碎的护甲提高 {0}%', '增加{0}%護甲值破壞'],
  ['+{0} Charm Slot', '咒符栏 +{0}', '+{0}護符欄位'],
  ['+{0} metres to Dodge Roll distance', '闪避翻滚距离 +{0} 米', '+{0} 米閃避翻滾距離'],
  ["{0}% increased Armour if you haven't Dodge Rolled Recently", '若你近期没有使用闪避翻滚，则护甲提高 {0}%', '若你近期沒有使用閃避翻滾，增加 {0}% 護甲'],
  ['+{0} Intelligence Requirement', '+{0} 智慧需求', '+{0} 智慧需求'],
  ["Off-hand Hits inflict Runefather's Challenge", '副手武器击中会施加符文先祖的挑战', '副手擊中會施加符文之父的挑戰'],
  ['Cannot be Frozen', '无法被冰冻', '不能被冰凍'],
  ['{0}% Surpassing chance to extract an additional Impale', '有 {0}% 溢出几率额外提取一层穿刺', '{0}%滿溢機率穿刺可以被額外抽取一次'],
  ['{0}% reduced Movement Speed Penalty while Readied', '移动时使用预备姿态的移动速度惩罚降低 {0}%', '減少 {0}% 在準備姿態下移動的移動速度懲罰'],
  ['{0}% increased Movement Speed Penalty while Readied', '移动时使用预备姿态的移动速度惩罚提高 {0}%', '增加 {0}% 在準備姿態下移動的移動速度懲罰'],
  ['Sword Skills used from Ready Stance have {0}% chance to be Echoed', '在就绪姿态下使用的剑类技能有 {0}% 的几率被回响', '從準備姿態下使用的劍技能有 {0}% 機率會被迴響'],
  ['Traps have {0}% Surpassing Chance to Rearm', '陷阱有 {0}% 溢出几率重新武装', '陷阱有 {0}% 滿溢機率會於觸發後再次武裝'],
  ['{0}% increased Impale Magnitude', '穿刺强度提高 {0}%', '增加 {0}% 穿刺幅度'],
  ['Every Rage also grants {0}% increased Armour', '每一点怒火还会使护甲提高 {0}%', '每層盛怒增加 {0}% 護甲'],
  ['Treat Cold Damage as though it was Physical for determining Impale Magnitude', '计算穿刺强度时，将冰霜伤害视作物理伤害', '判定穿刺幅度時會將冰冷傷害視同為物理'],
  ['Parried Debuff lasts for an additional +{0} second', '被招架减益额外持续 +{0} 秒', '受招架減益會額外 +{0} 秒持續時間'],
  ['{0}% increased Parry Hit Area of Effect', '招架击中效果范围提高 {0}%', '增加 {0}% 招架擊中的範圍效果'],
  ['{0}% increased Damage while on Low Mana', '伤害在低魔时提高 {0}%', '貧魔時增加 {0}% 傷害'],
  ['{0}% increased Damage while on Low Life', '伤害在低血时提高 {0}%', '貧血狀態時增加 {0}% 傷害'],
  ['Allies in your Presence Regenerate Life equal to {0}% of your maximum Life per second', '在场的友军每秒回复等同于你生命上限 {0}% 的生命', '你存在範圍內的友方會每秒回復等同於你 {0}% 最大生命的生命'],
  ['Allies in your Presence Regenerate Mana equal to {0}% of your maximum Mana per second', '在场的友军每秒回复等同于你魔力上限 {0}% 的魔力', '你存在範圍內的友方會每秒回復等同於你 {0}% 最大魔力的魔力'],
  ['Banner Skills have {0}% increased Aura Magnitudes', '战旗技能的光环强度提高 {0}%', '鬥旗技能增加 {0}% 光環幅度'],
  ['Hits Daze enemies that are on full life', '击中满血的敌人会使其恍惚', '擊中會使滿血的敵人目眩'],
  ['{0}% increased Critical Hit chance with Ambushing Skills', '伏击技能的暴击率提高 {0}%', '伏擊技能增加 {0}% 暴擊率'],
  ['Enemies you Heavy Stun are permanently Crushed', '被你重度晕眩的敌人永久被碾压', '被你沉重暈眩的敵人會被永久壓碎'],
  ['Cannot be Light Stunned while Channeling', '吟唱时无法被轻度晕眩', '引導期間無法被輕微暈眩'],
  ['Physical Damage from Hits also Contributes to Shock Chance', '击中造成的物理伤害也会作用于感电几率', '擊中的物理傷害也會貢獻至感電機率'],
  ['+{0} base number of crossbow bolts', '基础战弩弩箭数量 +{0}', '基礎十字弓弩箭數量 +{0}'],
  ['+{0} to Trap Limit', '陷阱上限 +{0}', '陷阱上限 +{0}'],
  ['{0}% increased Hazard Area of Effect', '危害效果范围提高 {0}%', '危險增加 {0}% 範圍效果'],
  ['{0}% increased Hazard Immobilisation buildup', '危害的不可移动积蓄提高 {0}%', '增加 {0}% 危險的禁錮累積'],
  ['{0}% increased Immobilisation Buildup with Ambushing Skills', '伏击技能的不可移动积蓄提高 {0}%', '伏擊技能的定身積蓄增加 {0}%'],
  ['You can apply +{0} Maximum Impales on targets', '你对目标施加的穿刺上限 +{0}', '你對目標施加的穿刺上限 +{0}'],
  // PoE 2 1.0 equipment crafting descriptions.
  ["Invocated Spells deal {0}% more Damage", "祈唤法术造成的伤害总增 {0}%", "祈願法術造成的傷害更多 {0}%"],
  ["{0}% more Spell Damage while wielding a Melee Weapon", "持用近战武器时，法术伤害总增 {0}%", "持用近戰武器時，法術傷害更多 {0}%"],
  ["{0}% more Spell Damage with Spells that cost Life", "消耗生命的法术造成的法术伤害总增 {0}%", "消耗生命的法術造成的法術傷害更多 {0}%"],
  ["+{0} to Ballista Totem Limit", "弩炮图腾数量上限 +{0}", "砲塔圖騰數量上限 +{0}"],
  ["+{0} to maximum number of Summoned Totems which use Melee Attacks", "召唤的使用近战攻击的图腾数量上限 +{0}", "召喚的使用近戰攻擊的圖騰數量上限 +{0}"],
  ["+{0} to maximum number of Summoned Totems which cast Spells", "召唤的施放法术的图腾数量上限 +{0}", "召喚的施放法術的圖騰數量上限 +{0}"],
  ["{0}% increased Attack Damage while Surrounded", "被包围时，攻击伤害提高 {0}%", "被包圍時，攻擊傷害增加 {0}%"],
  ["Channelling Skills deal {0}% increased Damage", "吟唱技能伤害提高 {0}%", "引導技能增加 {0}% 傷害"],
  ["Dagger Skills have {0}% chance to double number of Projectiles fired", "匕首技能有 {0}% 的几率使发射的投射物数量翻倍", "匕首技能有 {0}% 機率使發射的投射物數量加倍"],
  ["{0}% increased Damage if you have used a skill from Ready Stance Recently", "若你近期在就绪姿态下使用过技能，则伤害提高 {0}%", "若你近期從準備姿態使用過技能，傷害增加 {0}%"],
  ["{0}% increased Damage while at least {1} Buried Blades are in your Presence", "存在范围内至少有 {1} 把埋藏之刃时，伤害提高 {0}%", "存在範圍內至少有 {1} 把埋藏之刃時，傷害增加 {0}%"],
  ["{0}% increased Grenade Damage", "榴弹伤害提高 {0}%", "增加 {0}% 擲彈傷害"],
  ["{0}% increased Skill Effect Duration for Grenade Skills", "榴弹技能的技能效果持续时间延长 {0}%", "擲彈技能的技能效果持續時間增加 {0}%"],
  ["Hits with this Weapon Penetrate {0}% Cold Resistance", "此武器的击中穿透 {0}% 冰霜抗性", "此武器的擊中穿透 {0}% 冰冷抗性"],
  ["Hits with this Weapon Penetrate {0}% Fire Resistance", "此武器的击中穿透 {0}% 火焰抗性", "此武器的擊中穿透 {0}% 火焰抗性"],
  ["Hits with this Weapon Penetrate {0}% Lightning Resistance", "此武器的击中穿透 {0}% 闪电抗性", "此武器的擊中穿透 {0}% 閃電抗性"],
  ["Skills used while Readied have {0}% increased Area of Effect", "在就绪姿态下使用的技能效果范围提高 {0}%", "準備姿態下使用的技能範圍效果增加 {0}%"],
  ["+{0} to Buried Blade Limit", "埋藏之刃数量上限 +{0}", "埋藏之刃數量上限 +{0}"],
  ["{0}% chance to create an additional Remnant", "有 {0}% 的几率产生一个额外残片", "有 {0}% 機率額外創造一道痕跡"],
  ["{0}% increased Mana Cost Efficiency of Channelling Skills", "吟唱技能的魔力消耗效能提高 {0}%", "引導技能的魔力消耗效率增加 {0}%"],
  ["+{0} metres to Melee Strike Range with Daggers", "匕首近战打击范围 +{0} 米", "匕首近戰打擊範圍 +{0} 米"],
  ["{0}% Surpassing chance for Mace Slam Skills you use yourself to cause an Aftershock", "你亲自使用的锤类猛击技能有 {0}% 溢出几率引发余震", "你自己使用的錘類重擊技能有 {0}% 滿溢機率造成餘震"],
  ["{0}% of Physical damage taken as Lightning damage while Blocking", "格挡时，受到的物理伤害的 {0}% 视为闪电伤害", "格擋時，受到的物理傷害的 {0}% 視為閃電傷害"],
  ["You take {0}% of damage from Blocked Hits while Blocking", "格挡时，你承受被格挡击中伤害的 {0}%", "格擋時，你承受被格擋擊中傷害的 {0}%"],
  ["{0}% increased Surrounded Area of Effect", "被包围效果范围提高 {0}%", "增加 {0}% 被包圍的範圍效果"],
  ["{0}% increased Cast Speed during any Mana Flask Effect", "任意魔力药剂生效期间，施法速度提高 {0}%", "任意魔力藥劑效果持續期間，施放速度增加 {0}%"],
  ["{0}% increased bonuses gained from Shapeshifting forms", "变形形态提供的加成提高 {0}%", "變形形態提供的加成增加 {0}%"],
  ["Inflict Anaemia on Hit, increasing additional Life Loss from Corrupted Blood by {0}%", "击中时施加贫血，使腐化之血造成的额外生命流失提高 {0}%", "擊中時施加貧血，使汙染之血造成的額外生命流失增加 {0}%"],
  ["{0}% increased Cold Damage if you've collected a Cold Infusion in the past {1} seconds", "若你在过去 {1} 秒内收集过冰霜灌注，则冰霜伤害提高 {0}%", "若你在過去 {1} 秒內收集過冰冷灌注，冰冷傷害增加 {0}%"],
  ["{0}% increased Fire Damage if you've collected a Fire Infusion in the past {1} seconds", "若你在过去 {1} 秒内收集过火焰灌注，则火焰伤害提高 {0}%", "若你在過去 {1} 秒內收集過火焰灌注，火焰傷害增加 {0}%"],
  ["{0}% increased Lightning Damage if you've collected a Lightning Infusion in the past {1} seconds", "若你在过去 {1} 秒内收集过闪电灌注，则闪电伤害提高 {0}%", "若你在過去 {1} 秒內收集過閃電灌注，閃電傷害增加 {0}%"],
  ["{0}% chance to gain Archon of Undeath when you create an Offering", "创造奉献时有 {0}% 的几率获得不死执政官", "創造奉獻時有 {0}% 機率獲得不死執政官"],
  // PoE 2 Jewel Workshop & Time-Lost / Heart of the Well / Split Personality lines
  ["Limited to: {0}", "仅限 {0} 颗", "僅限 {0} 顆"],
  ["Limited to: {0} Split Personality", "仅限 {0} 颗人格分裂", "僅限 {0} 顆人格分裂"],
  ["Minions Regenerate {0}% of maximum Life per second", "召唤生物每秒回复 {0}% 生命", "召喚物每秒回復 {0}% 最大生命"],
  ["{0}% increased Armour, Evasion and Energy Shield from Equipped Shield", "已装备盾牌获得的护甲，闪避与能量护盾提高 {0}%", "增加 {0}% 來自裝備盾牌的護甲、閃避與能量護盾"],
  ["Banner Skills have {0}% increased Area of Effect", "旗帜技能的效果范围扩大 {0}%", "鬥旗技能增加 {0}% 範圍效果"],
  ["{0}% increased Damage with Plant Skills", "植物技能的伤害提高 {0}%", "植物技能增加 {0}% 傷害"],
  ["{0}% increased Life Flask Charges gained", "获得的生命药剂充能提高 {0}%", "增加 {0}% 生命藥劑充能獲取"],
  ["{0}% increased Mana Flask Charges gained", "获得的魔力药剂充能提高 {0}%", "增加 {0}% 魔力藥劑充能獲取"],
  ["{0}% increased Hazard Damage", "危害伤害提高 {0}%", "增加 {0}% 危險的傷害"],
  ["{0}% increased Damage if you have Consumed a Corpse Recently", "若你近期内有消耗灵柩，则伤害提高 {0}%", "若你近期消耗過屍體，增加 {0}% 傷害"],
  // PoE 2 1.0 Rune, Soul Core, Idol & Legacy augment descriptions
  ["+{0} to Accuracy Rating per {1} Item Evasion Rating on Equipped Helmet", "已装备头盔每有 {1} 点物品闪避值，命中值 +{0}", "已裝備頭盔每有 {1} 點物品閃避值，+{0} 命中值"],
  ["+{0} to Armour per Strength", "每点力量使护甲 +{0}", "每點力量 +{0} 護甲值"],
  ["+{0} to Level of all Grenade Skill Gems", "所有榴弹技能宝石等级 +{0}", "所有擲彈技能寶石等級 +{0}"],
  ["+{0} to Level of all Hazard Skill Gems", "所有危害技能宝石等级 +{0}", "所有危險技能寶石等級 +{0}"],
  ["+{0} to Level of all Herald Skill Gems", "所有捷技能宝石等级 +{0}", "所有捷技能寶石等級 +{0}"],
  ["+{0} to Level of all Nova Skill Gems", "所有新星技能宝石等级 +{0}", "所有新星技能寶石等級 +{0}"],
  ["+{0} to Level of all Plant Skill Gems", "所有植物技能宝石等级 +{0}", "所有植物技能寶石等級 +{0}"],
  ["+{0} to Level of all Slam Skill Gems", "所有猛击技能宝石等级 +{0}", "所有重擊技能寶石等級 +{0}"],
  ["+{0} to Level of all Storm Skill Gems", "所有风暴技能宝石等级 +{0}", "所有風暴技能寶石等級 +{0}"],
  ["+{0} to Level of all Strike Skill Gems", "所有打击技能宝石等级 +{0}", "所有打擊技能寶石等級 +{0}"],
  ["+{0} to Level of all Warcry Skill Gems", "所有战吼技能宝石等级 +{0}", "所有戰吼技能寶石等級 +{0}"],
  ["+{0} to Level of all Wind Skill Gems", "所有风系技能宝石等级 +{0}", "所有風系技能寶石等級 +{0}"],
  ["+{0} to maximum Mana per {1} Item Armour on Equipped Helmet", "已装备头盔每有 {1} 点物品护甲，最大魔力 +{0}", "已裝備頭盔每有 {1} 點物品護甲，+{0} 最大魔力"],
  ["+{0} to Armour per {1} Spirit", "每 {1} 点精魂使护甲 +{0}", "每 {1} 點精魂 +{0} 護甲值"],
  ["+{0}% to Chaos Resistance for each Corrupted Item Equipped", "每装备一件腐化物品，混沌抗性 +{0}%", "每裝備一件已汙染物品，+{0}% 混沌抗性"],
  ["+{0} to Deflection Rating per {1} maximum Runic Ward", "每 {1} 点最大符文结界使偏转值 +{0}", "每 {1} 點最大符文守護 +{0} 偏轉值"],
  ["+{0} to Stun Threshold per {1} maximum Runic Ward", "每 {1} 点最大符文结界使晕眩阈值 +{0}", "每 {1} 點最大符文守護 +{0} 暈眩門檻"],
  ["{0} to {1} Lightning Thorns damage", "{0} 至 {1} 点闪电荆棘伤害", "{0} 至 {1} 閃電荊棘傷害"],
  ["{0}% increased Energy Shield Recharge Rate per {1} maximum Runic Ward", "每 {1} 点最大符文结界使能量护盾充能速度提高 {0}%", "每 {1} 點最大符文守護增加 {0}% 能量護盾充能率"],
  ["{0}% increased Movement Speed while Sprinting per Persistent Minion", "每个永久性召唤生物使奔跑时移动速度提高 {0}%", "每個永久召喚物使衝刺時移動速度增加 {0}%"],
  ["{0}% increased Skill Speed for each Corrupted Item Equipped", "每装备一件腐化物品，技能速度提高 {0}%", "每裝備一件已汙染物品，增加 {0}% 技能速度"],
  ["{0}% increased Spirit for each Corrupted Item Equipped", "每装备一件腐化物品，精魂提高 {0}%", "每裝備一件已汙染物品，增加 {0}% 精魂"],
  ["{0}% increased Block chance against Projectiles", "对投射物的格挡几率提高 {0}%", "對投射物的格擋率增加 {0}%"],
  ["{0}% increased Skill Speed while on Low Mana", "低魔时技能速度提高 {0}%", "貧魔時增加 {0}% 技能速度"],
  ["{0}% Life Recovery from Flasks also applies to Runic Ward", "药剂生命回复的 {0}% 也作用于符文结界", "藥劑生命回復的 {0}% 也套用至符文守護"],
  ["{0}% increased Block chance while your Companion is in your Presence", "你的伙伴在场时，格挡几率提高 {0}%", "你的夥伴在存在範圍內時，增加 {0}% 格擋率"],
  ["{0}% increased Damage per each different Companion in your Presence", "在场范围内每有一种不同的伙伴，伤害提高 {0}%", "存在範圍內每有一種不同的夥伴，增加 {0}% 傷害"],
  ["{0}% increased Mana Cost Efficiency if you haven't Dodge Rolled Recently", "若你近期没有使用闪避翻滚，魔力消耗效能提高 {0}%", "若你近期沒有使用閃避翻滾，增加 {0}% 魔力消耗效率"],
  ["{0}% increased Runic Ward Cost Efficiency", "符文结界消耗效能提高 {0}%", "增加 {0}% 符文守護消耗效率"],
  ["{0}% increased Stun buildup while Shapeshifted", "变形时晕眩积蓄值提高 {0}%", "你變形期間，增加 {0}% 施加暈眩累積"],
  ["{0}% increased Thorns Critical Damage Bonus", "荆棘暴击伤害加成提高 {0}%", "增加 {0}% 荊棘暴擊傷害加成"],
  ["{0}% of Chaos Damage from Hits taken as Damage of a random Element", "受到击中的混沌伤害的 {0}% 视为随机元素伤害", "承受擊中的 {0}% 混沌傷害視為隨機元素傷害"],
  ["{0}% increased Armour while Shapeshifted", "变形时护甲提高 {0}%", "變形時增加 {0}% 護甲"],
  ["{0}% increased Effect of Consecrated Ground you create", "你产生的奉献地面效果提高 {0}%", "增加 {0}% 你製造奉獻地面的效果"],
  ["{0}% of Damage taken from Hits bypasses Energy Shield if Energy Shield is below half", "若能量护盾低于一半，受到击中伤害的 {0}% 穿透能量护盾", "若能量護盾低於一半，承受擊中傷害的 {0}% 穿透能量護盾"],
  ["{0}% of damage Blocked is Recouped as Mana", "格挡伤害的 {0}% 转化为魔力补偿", "格擋傷害的 {0}% 補償為魔力"],
  ["{0}% increased Stun Threshold if you've been Stunned Recently", "若你近期被击晕过，晕眩阈值提高 {0}%", "若你近期被暈眩過，增加 {0}% 暈眩門檻"],
  ["{0}% increased Armour and Evasion Rating while on Low Runic Ward", "低符文结界时护甲和闪避值提高 {0}%", "低符文守護時增加 {0}% 護甲與閃避值"],
  ["{0}% increased Critical Hit Chance while Shapeshifted", "变形时，暴击几率提高 {0}%", "變形期間增加 {0}% 暴擊機率"],
  ["{0}% increased Life Regeneration rate while Shapeshifted", "变形时，生命再生速度提高 {0}%", "你變形期間，增加 {0}% 施加生命回復率"],
  ["{0}% reduced Magnitude of Bleeding on You", "你身上的流血强度降低 {0}%", "減少 {0}% 你身上的流血幅度"],
  ["{0}% reduced Spirit", "精魂降低 {0}%", "減少 {0}% 精魂"],
  ["{0}% increased Block chance per {1} total Item Armour on Equipped Armour Items", "已装备防具每有 {1} 点总物品护甲，格挡几率提高 {0}%", "已裝備防具每有 {1} 點總物品護甲，增加 {0}% 格擋率"],
  ["{0}% chance when you gain a Charge to gain an additional Charge", "获得能量球时有 {0}% 的几率额外获得一个能量球", "獲得充能球時有 {0}% 機率額外獲得一個充能球"],
  ["{0}% increased Parry Range", "招架范围提高 {0}%", "增加 {0}% 招架距離"],
  ["{0}% increased Armour if you've consumed an Endurance Charge Recently", "若你近期消耗过耐力球，护甲提高 {0}%", "若你近期有消耗一顆耐力球，增加 {0}% 護甲值"],
  ["{0}% increased Attack Damage while Shapeshifted", "变形时攻击伤害提高 {0}%", "變形時增加 {0}% 攻擊傷害"],
  ["{0}% increased Evasion Rating if you've consumed a Frenzy Charge Recently", "若你近期消耗过狂怒球，闪避值提高 {0}%", "若你近期有消耗一顆狂怒球，增加 {0}% 閃避值"],
  ["{0}% increased maximum Energy Shield if you've consumed a Power Charge Recently", "若你近期消耗过暴击球，则能量护盾上限提高 {0}%", "如果你近期消耗了一顆暴擊球，增加 {0}% 最大能量護盾"],
  ["{0}% increased Runic Ward Regeneration Rate while Sprinting", "奔跑时符文结界再生率提高 {0}%", "衝刺時增加 {0}% 符文守護回復率"],
  ["{0}% increased Attack Speed if you have Blocked Recently", "若你近期格挡过，攻击速度提高 {0}%", "若你近期格擋過，增加 {0}% 攻擊速度"],
  ["{0}% increased Life Recovery Rate while your Companion is in your Presence", "当你的伙伴在场时，生命回复率提高 {0}%", "當你的盟友在你的存在範圍內時，增加 {0}% 生命回復率"],
  ["A random Skill that requires Glory generates {0}% of its maximum Glory when your Marks Activate", "当你的印记激活时，一个需要荣耀的随机技能产生其最大荣耀的 {0}%", "當你的印記啟動時，一個需要榮耀的隨機技能產生其最大榮耀的 {0}%"],
  ["All damage taken bypasses Runic Ward", "承受的所有伤害穿透符文结界", "承受的所有傷害穿透符文守護"],
  ["All damage with this Weapon causes Electrocution buildup", "此武器造成的所有伤害都会引发触电积蓄", "此武器造成的所有傷害都會造成觸電累積"],
  ["Attacks with this Weapon have {0}% chance to inflict Exposure", "此武器的攻击有 {0}% 的几率施加曝露", "此武器的攻擊有 {0}% 機率施加曝曬"],
  ["Banners also grant {0}% of Life Regenerated per second to affected targets", "战旗还会使受影响目标每秒再生 {0}% 生命", "鬥旗還會使受影響目標每秒回復 {0}% 生命"],
  ["Base Critical Hit Chance for Attacks with Weapons is {0}%", "武器攻击的基础暴击率为 {0}%", "武器攻擊的基礎暴擊率為 {0}%"],
  ["Buffs on you expire {0}% slower", "你受到的增益消减速度减慢 {0}%", "你身上的增益效果減緩 {0}% 失效"],
  ["Can have {0} additional Crafted Modifier", "可以拥有额外 {0} 个工艺词缀", "可擁有額外 {0} 個工藝詞綴"],
  ["Can roll Decay modifiers", "可以骰出腐蚀词缀", "可以擲出腐蝕詞綴"],
  ["Companions deal {0}% more Damage for each different type of dead Companion you have", "你每有一种不同类型的已阵亡伙伴，伙伴造成的伤害总增 {0}%", "你每有一種不同類型的已陣亡夥伴，夥伴造成的傷害更多 {0}%"],
  ["Companions in your Presence gain {0} Rage on hit", "在场范围内的伙伴击中时获得 {0} 点怒火", "存在範圍內的夥伴擊中時獲得 {0} 點盛怒"],
  ["Convert {0}% of Requirements to Intelligence", "将 {0}% 的属性需求转化为智慧需求", "將 {0}% 的需求轉化為智慧"],
  ["Convert {0}% of Requirements to Strength", "将 {0}% 的属性需求转化为力量需求", "將 {0}% 的需求轉化為力量"],
  ["Convert {0}% of Requirements to Dexterity", "将 {0}% 的属性需求转化为敏捷需求", "將 {0}% 的需求轉化為敏捷"],
  ["Critical Hit chance is Lucky against Parried enemies", "对被招架敌人的暴击率为幸运", "對受招架敵人的暴擊率為幸運"],
  ["Curse Enemies with Enfeeble on Block", "格挡时对敌人施加衰弱诅咒", "格擋時對敵人施加衰弱詛咒"],
  ["Curse zones erupt after {0}% reduced delay", "诅咒区域爆发延迟降低 {0}%", "詛咒區域爆發延遲減少 {0}%"],
  ["Deal {0}% increased Damage with Hits to Rare or Unique Enemies for each second they've ever been in your Presence, up to a maximum of {1}%", "稀有或传奇敌人曾在你在场范围内停留每秒，你对其击中伤害提高 {0}%，最多提高 {1}%", "稀有或傳奇敵人曾在你存在範圍內停留每秒，你對其擊中傷害增加 {0}%，最多 {1}%"],
  ["Enemies have no Critical Damage Bonus for {0} seconds after you Blind them", "被你致盲后的 {0} 秒内，敌人没有暴击伤害加成", "被你致盲後的 {0} 秒內，敵人沒有暴擊加成"],
  ["Enemies which are on Full Life cannot Evade your Hits", "满血敌人无法闪避你的击中", "滿血敵人無法閃避你的擊中"],
  ["Enemies you Critically Hit get {0}% reduced Life Regeneration Rate for {1} seconds", "被你暴击的敌人在 {1} 秒内生命再生率降低 {0}%", "被你暴擊的敵人在 {1} 秒內減少 {0}% 生命回復率"],
  ["Every Rage also grants {0}% increased Stun Threshold", "每一点怒火还会使晕眩阈值提高 {0}%", "每一層盛怒也會增加 {0}% 暈眩門檻"],
  ["Every five Rage also grants you {0}% increased Movement Speed", "每五点怒火还使你的移动速度提高 {0}%", "每五點盛怒還使你增加 {0}% 移動速度"],
  ["Fissure Skills have +{0} to Limit", "裂缝技能的上限 +{0}", "裂縫技能 +{0} 上限"],
  ["Flammability Magnitude is doubled", "易燃强度翻倍", "易燃幅度加倍"],
  ["Gain {0} Druidic Prowess when you Heavy Stun a Rare or Unique Enemy", "重度晕眩稀有或传奇敌人时获得 {0} 层德鲁伊勇武", "沉重暈眩稀有或傳奇敵人時獲得 {0} 層德魯伊威能"],
  ["Gain {0}% of Damage as Extra Physical Damage per ten percent missing Mana", "每损失百分之十魔力，获得 {0}% 伤害作为额外物理伤害", "每損失百分之十魔力，獲得 {0}% 傷害作為額外物理傷害"],
  ["Gain Armour equal to {0}% of Life Lost from Hits in the past {1} seconds", "获得等同于过去 {1} 秒内因击中损失生命的 {0}% 的护甲", "獲得等同於過去 {1} 秒內因擊中損失生命的 {0}% 的護甲"],
  ["Gain Guard equal to {0}% of maximum Life for {1} seconds on taking Savage Hit", "承受重击时获得等同于最大生命 {0}% 的防卫，持续 {1} 秒", "承受重擊時獲得等同於最大生命 {0}% 的守護，持續 {1} 秒"],
  ["Gain Onslaught for {0} seconds when your Marks Activate", "你的印记激活时获得猛攻，持续 {0} 秒", "你的印記啟動時獲得猛攻，持續 {0} 秒"],
  ["Gain maximum Runic Ward equal to {0}% of this Weapon's maximum damage", "获得等同于此武器最大伤害 {0}% 的最大符文结界", "獲得等同於此武器最大傷害 {0}% 的最大符文守護"],
  ["Hits against you have no Critical Damage Bonus while on Consecrated Ground", "处于奉献地面时，针对你的击中没有暴击伤害加成", "處於奉獻地面時，針對你的擊中沒有暴擊加成"],
  ["Hits with this weapon have {0} to {1} Added Physical Damage per {2}% Block Chance", "每 {2}% 格挡几率使此武器的击中附加 {0} 至 {1} 点物理伤害", "每 {2}% 格擋率使此武器的擊中附加 {0} 至 {1} 物理傷害"],
  ["If you would gain a Frenzy Charge, Allies in your Presence gain that Charge instead", "当你本应获得狂怒球时，改为由你存在范围内的友军获得该充能球", "當你本應獲得狂怒球時，改為由你存在範圍內的友方獲得該充能球"],
  ["If you would gain a Power Charge, Allies in your Presence gain that Charge instead", "当你本应获得暴击球时，改为由你存在范围内的友军获得该充能球", "當你本應獲得暴擊球時，改為由你存在範圍內的友方獲得該充能球"],
  ["If you would gain an Endurance Charge, Allies in your Presence gain that Charge instead", "当你本应获得耐力球时，改为由你存在范围内的友军获得该充能球", "當你本應獲得耐力球時，改為由你存在範圍內的友方獲得該充能球"],
  ["Increases and Reductions to Life Regeneration Rate also apply to Mana Regeneration Rate", "生命再生率的提高和降低也作用于魔力再生率", "生命回復率的增加和減少也套用至魔力回復率"],
  ["Knocks Enemies Back on Hit", "击中时击退敌人", "擊中時擊退敵人"],
  ["Lose {0}% of maximum Life per second while Sprinting", "奔跑时每秒失去 {0}% 最大生命", "衝刺時每秒失去 {0}% 最大生命"],
  ["Meta Skills have {0}% reduced Reservation Efficiency", "非凡技能的保留效能降低 {0}%", "中繼技能的保留效率減少 {0}%"],
  ["Minions in your Presence have Onslaught while you are on Low Runic Ward", "你处于低符文结界时，存在范围内的召唤生物获得猛攻", "你處於低符文守護時，存在範圍內的召喚物獲得猛攻"],
  ["Minions take {0}% of Physical Damage as Lightning Damage", "召唤生物承受的物理伤害的 {0}% 视为闪电伤害", "召喚物承受的 {0}% 物理傷害視為閃電傷害"],
  ["On Hitting an enemy, gains maximum added Cold damage equal to the enemy's Power for {0} seconds, up to a total of {1}", "击中敌人时，获得等同于敌人强度的最大附加冰霜伤害，持续 {0} 秒，总计上限 {1}", "擊中敵人時，獲得等同於敵人威力的最大附加冰冷傷害，持續 {0} 秒，總計上限 {1}"],
  ["One of your Persistent Minions revives when an Offering expires", "当一个奉献结束时，复活你的一个永久性召唤生物", "當一個奉獻結束時，復活你的一個永久召喚物"],
  ["Plants have a {0}% chance to immediately Overgrow when they enter your Presence for the first time", "植物首次进入你的存在范围时，有 {0}% 的几率立即过度生长", "植物首次進入你的存在範圍時，有 {0}% 機率立即過度生長"],
  ["Recover {0}% of Maximum Mana when you collect a Remnant", "收集残片时恢复 {0}% 魔力上限", "當你拾取痕跡時，恢復 {0}% 最大魔力"],
  ["Recover {0}% of maximum Life when one of your Minions is Revived", "当你的一个召唤生物复活时，回复生命上限的 {0}%", "你的其中一個召喚物復甦時，恢復 {0}% 最大生命"],
  ["Recover {0}% of maximum Runic Ward when one of your Reviving Minions is Killed", "你的一个可复活召唤生物被击杀时恢复 {0}% 最大符文结界", "你的一個可復活召喚物被擊殺時回復 {0}% 最大符文守護"],
  ["Recover {0}% of maximum Life for each Endurance Charge consumed", "每消耗一个耐力球，回复 {0}% 生命", "每消耗一顆耐力球，恢復 {0}% 生命"],
  ["Regenerate {0}% of maximum Energy Shield per second", "每秒再生 {0}% 最大能量护盾", "每秒回復 {0}% 最大能量護盾"],
  ["Regenerate {0} Runic Ward per second", "每秒再生 {0} 点符文结界", "每秒回復 {0} 符文守護"],
  ["Regenerate {0}% of maximum Life per second while Surrounded", "被包围每秒再生 {0}% 生命", "被包圍時，每秒回復 {0}% 生命"],
  ["Regenerate {0}% of maximum Life per Second if you have used a Command Skill Recently", "若你近期使用过命令技能，每秒再生 {0}% 最大生命", "若你近期使用過指令技能，每秒回復 {0}% 最大生命"],
  ["Remnants you create have {0}% reduced effect", "你创造的残片效果降低 {0}%", "你創造的痕跡效果減少 {0}%"],
  ["Rolls only the minimum or maximum Damage value for Physical Damage", "物理伤害只会骰出最小值或最大值", "物理傷害只會擲出最小值或最大值"],
  ["Runic Ward Regeneration Rate is doubled", "符文结界再生率翻倍", "符文守護回復率加倍"],
  ["Sacrifice {0}% of maximum Life to gain that much Guard when you Dodge Roll", "闪避翻滚时献祭 {0}% 最大生命以获得等量防卫", "閃避翻滾時獻祭 {0}% 最大生命以獲得等量守護"],
  ["Skills which Empower an Attack have {0}% chance to not count that Attack", "强化攻击的技能有 {0}% 的几率不计入该次攻击", "強化攻擊的技能有 {0}% 機率不計入該次攻擊"],
  ["Spell damage Penetrates {0}% of enemy Elemental Resistances while on Low Runic Ward", "低符文结界时，法术伤害穿透敌人 {0}% 元素抗性", "低符文守護時，法術傷害穿透敵人 {0}% 元素抗性"],
  ["Storm Skills have +{0} to Limit", "风暴技能的数量上限 +{0}", "風暴技能的數量上限 +{0}"],
  ["Targets that are Blinded, Maimed, and Bleeding cannot Evade your Hits", "同时处于致盲、瘫痪和流血状态的目标无法闪避你的击中", "同時處於致盲、癱瘓與流血狀態的目標無法閃避你的擊中"],
  ["Thorns Damage is Lucky against targets with Fully Broken Armour", "对完全破甲目标的荆棘伤害为幸运", "對完全破甲目標的荊棘傷害為幸運"],
  ["Upgrades a socketed Rune", "升级一枚已镶嵌的符文", "升級一枚已鑲嵌的符文"],
  ["When socketed into a Unique Kalguuran or Ezomyte item, destroys the item to create a Rune imbued with that item's power", "镶嵌至传奇卡古兰或艾兹麦物品时，摧毁该物品并制造一枚蕴含其力量的符文", "鑲嵌至傳奇卡爾葛或艾茲麥物品時，摧毀該物品並製造一枚蘊含其力量的符文"],
  ["When socketed, transforms all Fire and Lightning modifiers to equivalent Cold modifiers", "镶嵌时，将所有火焰和闪电词缀转化为等效的冰霜词缀", "鑲嵌時，將所有火焰與閃電詞綴轉化為等效的冰冷詞綴"],
  ["When you stop Sprinting, gain Guard equal to {0}% of maximum Life per second spent Sprinting, up to a maximum of {1}%, for {2} seconds", "停止奔跑时，每奔跑 1 秒获得等同于最大生命 {0}% 的防卫，最多 {1}%，持续 {2} 秒", "停止衝刺時，每衝刺 1 秒獲得等同於最大生命 {0}% 的守護，最多 {1}%，持續 {2} 秒"],
  ["You Recoup {0}% of Damage taken by your Offerings as Life", "你的奉献承受伤害的 {0}% 补偿为你的生命", "你的奉獻承受傷害的 {0}% 補償為你的生命"],
  ["You have no Critical Damage Bonus", "你没有暴击伤害加成", "你沒有暴擊加成"],
  // PoE 2 1.0.1 Sceptre Allies Rage regeneration
  ["Allies in your Presence Regenerate {0} Rage per second if you have gained Rage Recently", "当你在场时，若你近期有获得怒火，则友军每秒再生 {0} 点怒火", "如果你近期獲得盛怒，你存在中的友方每秒獲得{0}盛怒"],
  // Wrapped two-line PoE 2 rune descriptions (both joined single-line and split-half forms)
  ["Energy Shield Recharge starts after spending a total of {0} Mana, no more than once every {1} seconds", "累计消耗 {0} 点魔力后开始能量护盾充能，每 {1} 秒最多触发一次", "累計消耗 {0} 魔力後開始能量護盾充能，每 {1} 秒最多觸發一次"],
  ["Energy Shield Recharge starts after spending a total of", "能量护盾充能会在累计消耗以下魔力后开始：", "能量護盾充能會在累計消耗以下魔力後開始："],
  ["{0} Mana, no more than once every {1} seconds", "{0} 点魔力，每 {1} 秒最多触发一次", "{0} 魔力，每 {1} 秒最多觸發一次"],
  ["Increases and Reductions to Movement Speed also apply to Energy Shield Recharge Rate", "移动速度的提高和降低也作用于能量护盾充能速度", "移動速度的增加和減少也套用至能量護盾充能率"],
  ["Increases and Reductions to Movement Speed also", "移动速度的提高和降低也会", "移動速度的增加和減少也會"],
  ["apply to Energy Shield Recharge Rate", "作用于能量护盾充能速度", "套用至能量護盾充能率"],
  ["Damage of Enemies Hitting you is Unlucky if your Runic Ward has been damaged Recently", "若你的符文结界近期受到过伤害，击中你的敌人伤害为不幸", "若你的符文守護近期受過傷害，擊中你的敵人傷害為不幸"],
  ["Damage of Enemies Hitting you is Unlucky if", "若满足以下条件，击中你的敌人伤害为不幸：", "若滿足以下條件，擊中你的敵人傷害為不幸："],
  ["your Runic Ward has been damaged Recently", "你的符文结界近期受到过伤害", "你的符文守護近期受過傷害"],
  ["Prevent +{0}% of Damage from Deflected Hits if you've Deflected no Hits Recently", "若你近期未偏转过击中，偏转击中时额外防止 +{0}% 伤害", "若你近期未偏轉過擊中，偏轉擊中時額外防止 +{0}% 傷害"],
  ["Prevent +{0}% of Damage from Deflected Hits if you've", "偏转击中时额外防止 +{0}% 伤害，若你", "偏轉擊中時額外防止 +{0}% 傷害，若你"],
  ["Deflected no Hits Recently", "近期未偏转过击中", "近期未偏轉過擊中"],
  ["Gain {0}% of Damage as Extra Damage of a random Element per Rune Socketed in Equipped Items", "已装备物品每镶嵌一枚符文，获得 {0}% 伤害作为额外随机元素伤害", "已裝備物品每鑲嵌一枚符文，獲得 {0}% 傷害作為額外隨機元素傷害"],
  ["Gain {0}% of Damage as Extra Damage of a random Element per", "获得 {0}% 伤害作为额外随机元素伤害，每有一枚", "獲得 {0}% 傷害作為額外隨機元素傷害，每有一枚"],
  ["Rune Socketed in Equipped Items", "已装备物品中镶嵌的符文", "已裝備物品中鑲嵌的符文"],
  ["Gain Maximum Energy Shield equal to {0}% of total Strength Requirements of Equipped Armour Items", "获得等同于已装备防具总力量需求 {0}% 的最大能量护盾", "獲得等同於已裝備防具總力量需求 {0}% 的最大能量護盾"],
  ["Gain Maximum Energy Shield equal to {0}% of total", "获得最大能量护盾，数值等于以下总计的 {0}%：", "獲得最大能量護盾，數值等於以下總計的 {0}%："],
  ["Strength Requirements of Equipped Armour Items", "已装备防具的力量需求", "已裝備防具的力量需求"],
  ["On Hitting an enemy, gains maximum added Lightning damage equal to the enemy's Power for {0} seconds, up to a total of {1}", "击中敌人时，获得等同于敌人强度的最大附加闪电伤害，持续 {0} 秒，总计上限 {1}", "擊中敵人時，獲得等同於敵人威力的最大附加閃電傷害，持續 {0} 秒，總計上限 {1}"],
  ["On Hitting an enemy, gains maximum added Lightning damage equal to", "击中敌人时，获得最大附加闪电伤害，数值等同于", "擊中敵人時，獲得最大附加閃電傷害，數值等同於"],
  ["the enemy's Power for {0} seconds, up to a total of {1}", "敌人的强度，持续 {0} 秒，总计上限 {1}", "敵人的威力，持續 {0} 秒，總計上限 {1}"],
  ["{0}% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type", "收集元素灌注时有 {0}% 的几率额外获得一个同类型元素灌注", "收集元素灌注時有 {0}% 機率額外獲得一個同類型元素灌注"],
  ["{0}% chance when collecting an Elemental Infusion to gain an", "收集元素灌注时有 {0}% 的几率", "收集元素灌注時有 {0}% 機率獲得一個"],
  ["additional Elemental Infusion of the same type", "额外获得一个同类型的元素灌注", "額外的同類型元素灌注"],
].map(([en, cn, tw]) => ({ en: en!, cn: cn!, tw: tw! }));

const poe2V1English = new Map<string, OfficialItemRule[]>();
const poe2V1Chinese = new Map<string, OfficialItemRule[]>();
for (const rule of POE2_V1_TEMPLATES) {
  const enKey = clientTemplateKey(rule.en);
  const enBucket = poe2V1English.get(enKey);
  if (enBucket) enBucket.push(rule);
  else poe2V1English.set(enKey, [rule]);

  const cnKey = clientTemplateKey(toSimplifiedZh(rule.cn));
  const cnBucket = poe2V1Chinese.get(cnKey);
  if (cnBucket) cnBucket.push(rule);
  else poe2V1Chinese.set(cnKey, [rule]);

  const twKey = clientTemplateKey(toSimplifiedZh(rule.tw!));
  if (twKey !== cnKey) {
    const twBucket = poe2V1Chinese.get(twKey);
    if (twBucket) twBucket.push(rule);
    else poe2V1Chinese.set(twKey, [rule]);
  }
}

// Simplified Chinese client aliases for the import index only.
for (const [en, ...importAliases] of [
  [
    "Gain {0}% of Damage as Extra Damage of a random Element per Rune Socketed in Equipped Items",
    "已装备物品上每有一个镶嵌的符文，获得等同于伤害 {0}% 的额外随机元素伤害",
  ],
  [
    "Attacks with this Weapon Gain {0}% of Physical damage as extra damage of each Element",
    "使用此武器的攻击获得等同于 {0}% 物理伤害的额外每种元素伤害",
  ],
  ["Gain {0} Life per Enemy Hit with Attacks", "攻击每击中一名敌人获得{0}点生命"],
  ["{0}% increased Amount Recovered", "恢复量提高 {0}%"],
  [
    "Mana Recovery from Regeneration is also applied to Runic Ward",
    "来自再生的魔力回复同样套用于符文结界",
    "魔力再生提供的魔力回复也会套用至符文结界",
  ],
] as const) {
  for (const alias of importAliases) {
    const key = clientTemplateKey(toSimplifiedZh(alias));
    const rule = { en, cn: alias };
    const bucket = poe2V1Chinese.get(key);
    if (bucket) bucket.push(rule);
    else poe2V1Chinese.set(key, [rule]);
  }
}

function canonicalPoe2RuneLine(line: string): string {
  return line.replace(/(Parried Debuff lasts for an additional \+[\d.]+ second)s$/i, '$1')
    .replace(/(Banner Skills have [\d.]+% increased Aura Magnitude)$/i, '$1s')
    .replace(/Channelling$/i, 'Channeling');
}

// The item parser may repeat a rune prefix on its wrapped second half.
function cleanBondedContinuation(body: string): string {
  return body.replace(/^(?:(?:Bonded|羁绊|羈絆|命定)\s*[:：]\s*)+/i, '')
    .replace(/(to gain an)\s+Bonded:\s*(additional Elemental Infusion of the same type)$/i, '$1 $2')
    .trim();
}

const POE2_FLAT_RUNIC_WARD = /^(?:\+([\d.]+)\s*(?:最大)?符文(?:结界|保护|守护)(?:上限)?|(?:最大)?符文(?:结界|保护|守护)(?:上限)?\s*\+([\d.]+))$/;

const defenceSlots: Record<string, string> = {
  头盔: 'Helmet', 头部装备: 'Helmet', 胸甲: 'Body Armour', 身体护甲: 'Body Armour',
  手套: 'Gloves', 鞋子: 'Boots', 靴子: 'Boots', 长靴: 'Boots', 盾牌: 'Shield', 法器: 'Focus',
};
const defenceStats: Record<string, string> = {
  护甲: 'Armour', 闪避: 'Evasion Rating', 能量护盾: 'Energy Shield', 防御: 'Defences',
  护甲和闪避: 'Armour and Evasion', 护甲和能量护盾: 'Armour and Energy Shield',
  闪避和能量护盾: 'Evasion and Energy Shield', '护甲、闪避和能量护盾': 'Armour, Evasion and Energy Shield',
};
const maximumPools: Record<string, string> = {
  生命和魔力: 'Life and Mana', 生命和能量护盾: 'Life and Energy Shield',
  魔力和能量护盾: 'Mana and Energy Shield', '生命、魔力和能量护盾': 'Life, Mana and Energy Shield',
};

// TW prefix percentages also reach here via the existing prefix-to-suffix rewrite.
// Match the whole subject so a condition or a different slot can never become a global increase.
function normalizeDefenceOrPools(line: string): string | undefined {
  const match = line.match(/^(.+?)(提高|增加|减少|降低|总增|总降)\s*(\d+)%$/);
  if (!match) return;
  const subject = match[1]!.replace(/\s/g, '').replace(/[，,]/g, '、').replace(/与/g, '和')
    .replace(/、能量护盾(上限)?$/, '和能量护盾$1');
  const direction = match[2] === '总增' ? 'more' : match[2] === '总降' ? 'less'
    : /减少|降低/.test(match[2]!) ? 'reduced' : 'increased';
  if (/(?:最大|上限)/.test(subject) && (direction === 'increased' || direction === 'reduced')) {
    const pools = maximumPools[subject.replace(/最大|上限/g, '')];
    if (pools) return `${match[3]}% ${direction} maximum ${pools}`;
  }
  const slot = subject.match(/^(?:来自你?|从)?(?:已?装备的?)?(头盔|头部装备|身体护甲|胸甲|手套|鞋子|靴子|长靴|盾牌|法器)(?:获得|获取|提供)?的(.+)$/);
  if (!slot) return;
  const stat = defenceStats[slot[2]!.replace(/值/g, '').replace(/^(?:最大能量护盾|能量护盾上限)$/, '能量护盾')];
  if (stat) return `${match[3]}% ${direction} ${stat} from Equipped ${defenceSlots[slot[1]!]}`;
}

export function normalizeStatLineToEn(rawLine: string, game?: 'poe1' | 'poe2'): string {
  if (typeof rawLine !== 'string') return '';
  if (rawLine.length > MAX_STAT_LINE_CHARS) return rawLine;
  // Preserve English keys embedded in PoE 2 / WeGame inline markup before stripping brackets:
  // e.g. "配置 [DeliriumAnoint_Paragon|典范]" -> "Allocates Paragon"
  // e.g. "[LegacyOfBismuth|灰岩] 继承" -> "Legacy of Bismuth"
  const raw = normalizeNumericRangeSeparators(rawLine.replace(UNSCALABLE_VALUE_SUFFIX, '').trim());
  if (game !== 'poe1') {
    const affinity = normalizePoe2AffinityGrantLine(raw);
    if (affinity) return affinity;
  }
  // The combined Mind Over Matter passive retains the older 回复 spelling for recovery.
  if (game === 'poe2') {
    const manaFirst = raw.match(/^受到的所有伤害在扣除生命前优先从魔力扣除\s+魔力回复速度总降\s*(\d+)%$/);
    if (manaFirst) return 'All Damage is taken from Mana before Life\n' + manaFirst[1] + '% less Mana Recovery Rate';
  }
  // Try independent lines before flattening a wrapped sentence.
  if (raw.includes('\n') && /[\u3400-\u9fff]/.test(raw)) {
    const lines = raw.split(/\r?\n/).map(line => normalizeStatLineToEn(line, game));
    if (lines.every(line => !/[\u3400-\u9fff]/.test(line))) return lines.join('\n');
  }
  // Preview ranges are part of the translated text. Explicit PoB rolls still interpolate.
  const previewKey = raw.includes('(') && !raw.includes('{') && /[\u3400-\u9fff]/.test(raw)
    ? clientTemplateKey(toSimplifiedZh(raw)) : undefined;
  const preview = previewKey && (
    (game !== 'poe2' && (poe1Chinese.has(previewKey) || normalizePoe1GemGrant(raw)))
    || (game !== 'poe1' && (catalogEnglish.has(poe2Chinese.get(previewKey)?.en ?? '') || ZH_GRANTED_SKILL.test(raw)))
    || (game === 'poe2' && craftChinese.has(previewKey))
  );
  const rawTrimmed = preview ? raw : interpolatePobRanges(raw);
  // Preserve the original importer alias for explicitly keyed WeGame markup.
  // The PoE 2 adapter converts this alias back to Critical Damage Bonus.
  const keyedCritical = rawTrimmed.match(/^\[CriticalDamageBonus\|[^\]]+\](?:提高|增加)\s*(\d+)%$/i);
  if (keyedCritical) return `+${keyedCritical[1]}% to Global Critical Strike Multiplier`;
  const legacyMarkup = rawTrimmed.match(/^\[LegacyOf([A-Za-z]+)\|[^\]]+\]\s*[继繼]承$/i);
  if (legacyMarkup) {
    return `Legacy of ${legacyMarkup[1]}`;
  }
  const anointMarkup = rawTrimmed.match(/^(?:配置|分配|Allocates)\s*\[DeliriumAnoint_([A-Za-z0-9_]+)\|[^\]]+\]$/i);
  if (anointMarkup) {
    const spaced = anointMarkup[1]!
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
    return `Allocates ${spaced}`;
  }

  const preCleaned = rawTrimmed
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
    .replace(/^\{[^}]+\}\s*/g, '')
    .replace(/\{[^}]+\}/g, '')
    .replace(
      /[（(]\s*(?:已增强|已增強|未满足|未滿足|基底|固有|固定|工艺|工藝|附魔|符文|分裂|破溃|破潰|已锁定|已鎖定|锁定|鎖定|[亵褻][渎瀆]|渎灵|瀆靈|深渊|深淵|已腐化|已污染|已汙染|变异|變異|增幅|镶嵌物|鑲嵌物)\s*[）)](?!辅助|輔助)/g,
      '',
    )
    .replace(
      /[（(]\s*(?:implicit|crafted|enchant|fractured|rune|desecrated|scourge|mutated|augmented|unmet|crucible|veiled|synthetic)\s*[）)]/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!preCleaned) return '';

  // Preserve PoE 2 Shaman-only Bonded prefix ("Bonded:" / "羁绊：" / "羈絆：" / "命定：") so the calc engine
  // activates Bonded modifiers ONLY for Shaman ascendancy characters.
  const bondedMatch = preCleaned.match(/^(?:Bonded|羁绊|羈絆|命定)\s*[：:]\s*(.+)$/i);
  const isBonded = Boolean(bondedMatch);
  const cleaned = bondedMatch ? cleanBondedContinuation(bondedMatch[1]!) : preCleaned;
  if (!cleaned) return '';

  const wrapBonded = (en: string) => (isBonded ? `Bonded: ${en}` : en);

  if (game === 'poe2') {
    // The TW passive display inserts spaces. Compact item text uses 恢復率
    // for recovery and 回復率 for regeneration. Resolve before template folding.
    const regen = cleaned.match(/^增加\s+(\d+(?:\.\d+)?)%\s+魔力恢復率$/);
    if (regen) return wrapBonded(regen[1] + '% increased Mana Regeneration Rate');
    const recovery = cleaned.match(/^增加\s*(\d+(?:\.\d+)?)%\s*魔力回復速度$/);
    if (recovery) return wrapBonded(recovery[1] + '% increased Mana Recovery Rate');
    if (/^你的[击擊]中不能被[闪閃]避$/.test(cleaned)) return wrapBonded("Your Hits can't be Evaded");
    // The client can wrap two independent flags into one sentence.
    if (/^你的[击擊]中(?:无法|無法|不能)被[闪閃]避[，,\s]*但?(?:无法|無法|不能)造成暴[击擊]$/.test(cleaned) ||
        /^Your Hits can't be Evaded Never deal Critical (?:Hits|Strikes)$/i.test(cleaned)) {
      return "Your Hits can't be Evaded\nNever deal Critical Hits";
    }
  }

  if (game && /[\u3400-\u9fff]/.test(cleaned)) {
    // The passive glossary uses 回复 for recovery as well. Item lines distinguish
    // 回复 (regeneration) and 恢复 (recovery) before that alias is applied.
    const mana = cleaned.match(/^魔力(回复|恢复)速度总降\s*(\d+(?:\.\d+)?)%$/);
    if (mana) return wrapBonded(mana[2] + '% less Mana ' + (mana[1] === '回复' ? 'Regeneration' : 'Recovery') + ' Rate');
    for (const rule of passiveImports[game].get(clientTemplateKey(cleaned)) ?? []) {
      const compiled = rule.chinese ??= compileClientTemplate(rule.cn);
      const match = cleaned.match(compiled.pattern);
      if (match) return wrapBonded(formatClientTemplate(rule.en, compiled, match));
    }
  }

  if (game !== 'poe1') {
    const replacement = cleaned.match(POE2_DESECRATED_NOTABLE_EN) ?? cleaned.match(POE2_DESECRATED_NOTABLE_ZH);
    const notable = replacement && lookupPoe2DesecratedNotable(replacement[1]!);
    if (notable) return wrapBonded(`One Conquered Notable Passive Skill becomes ${notable.en}`);
  }

  if (game !== 'poe1' && /(?:[亲親]和|Affinity)$/.test(cleaned)) {
    const affinities = normalizePoe2AffinityGrants(cleaned);
    if (affinities) return wrapBonded(affinities);
  }

  // Fast path if purely ASCII
  if (/^[\x00-\x7F]+$/.test(cleaned)) {
    return wrapBonded(game === 'poe2' ? cleaned.replace(/ increased Magnitude of Explicit Resistance Modifiers$/i,
      ' increased Explicit Resistance Modifier magnitudes') : cleaned);
  }

  // A registered catalog can distinguish aliases that fold to the same simplified name.
  if (game !== 'poe2') {
    const grant = normalizePoe1GemGrant(cleaned);
    if (grant) return wrapBonded(grant);
  }
  const allocation = cleaned.match(/^(配置|分配|已配置|設定|设定)\s*(.+)$/);
  if (allocation) {
    const allocationOptions: NotableNameLookupOptions | undefined = allocation[1] === '設定'
      ? { sourceLocale: 'zh-TW' }
      : undefined;
    const notable = game
      ? notableLookups[game]?.(allocation[2]!, 'en', allocationOptions)
      : notableLookups.poe1?.(allocation[2]!, 'en', allocationOptions)
        ?? notableLookups.poe2?.(allocation[2]!, 'en', allocationOptions);
    if (notable) return wrapBonded('Allocates ' + notable);
  }
  const jewel = normalizePoe2Jewel(cleaned, game);
  if (jewel) return wrapBonded(jewel);

  // Normalize Traditional Chinese (International TW) modifiers to Simplified Chinese
  // so both CN and TW client lines reuse the full rule table seamlessly.
  const simplified = toSimplifiedZh(cleaned);
  const normalized = game === 'poe2'
    ? simplified.replace(/^((?:你)?每有\s*\d+\s*)点贡品/, '$1个贡品').replace(/^•\s*/, '')
    : simplified;
  // Specific equipment descriptions take precedence over generic client aliases.
  // Unscoped display callers retain the historical recovery and armour-break wording.
  if (game) {
    const charges = normalized.match(/^消耗的充能次数(提高|降低)\s*(\d+(?:\.\d+)?)%$/);
    if (charges) return wrapBonded(charges[2] + '% ' + (charges[1] === '提高' ? 'increased' : 'reduced') + ' Charges used');
    const armourBreak = normalized.match(/^(?:粉碎的护甲(?:提高|增加)\s*([\d.]+)%|增加\s*([\d.]+)%\s*护甲值破坏)$/);
    if (armourBreak) return wrapBonded('Break ' + (armourBreak[1] ?? armourBreak[2]) + '% increased Armour');
    // Older TW exports omit both the plus sign and the word "base".
    const baseCrit = normalized.match(/^(?:基础暴击率\s*([+-]?\d+(?:\.\d+)?)%|([+-]?\d+(?:\.\d+)?)%\s*(?:基础)?暴击率|暴击几率提高\s*(\+\d+(?:\.\d+)?)%)$/);
    if (baseCrit) return wrapBonded((baseCrit[1] ?? baseCrit[2] ?? baseCrit[3]) + '% to Critical ' + (game === 'poe2' ? 'Hit' : 'Strike') + ' Chance');
    const evasion = normalized.match(/^获得闪避值的\s*(\d+(?:\.\d+)?)%\s*作为额外护甲$/);
    if (evasion) return wrapBonded('Gain ' + evasion[1] + '% of Evasion Rating as extra Armour');
    if (game === 'poe1') {
      const attackMulti = normalized.match(/^攻击伤害的暴击伤害加成\s*([+-]?[\d.]+)%$/);
      if (attackMulti) return wrapBonded(attackMulti[1] + '% to Critical Strike Multiplier for Attack Damage');
    }
  }
  const leech = normalized.match(/^物理伤害的\s*(\d+(?:\.\d+)?)%\s*转化为(生命|魔力)偷取$/);
  if (leech) {
    const pool = leech[2] === '生命' ? 'Life' : 'Mana';
    return wrapBonded(game === 'poe2' ? 'Leeches ' + leech[1] + '% of Physical Damage as ' + pool
      : leech[1] + '% of Physical Damage Leeched as ' + pool);
  }
  const override = normalized.match(/^你的暴击伤害加成为\s*(\d+(?:\.\d+)?)%$/);
  if (override) return wrapBonded((game === 'poe1' ? 'Your Critical Strike Multiplier is ' : 'Your Critical Damage Bonus is ') + override[1] + '%');
  const scopedDefence = normalizeDefenceOrPools(normalized);
  if (scopedDefence) return wrapBonded(scopedDefence);
  const minionCritical = normalized.match(/^召唤生物(?:的?暴击(?:率|几率|机率)(?:提高|增加)\s*(\d+)%|增加\s*(\d+)%\s*暴击(?:率|几率|机率))$/);
  if (minionCritical) return wrapBonded(`Minions have ${minionCritical[1] ?? minionCritical[2]}% increased Critical ${game === 'poe1' ? 'Strike' : 'Hit'} Chance`);
  const minionDamage = normalized.match(/^召唤生物增加\s*(\d+)%\s*(?:所?造成的)?伤害$/);
  if (minionDamage) return wrapBonded(`Minions deal ${minionDamage[1]}% increased Damage`);
  const minionSpeed = normalized.match(/^召唤生物(?:增加\s*(\d+)%\s*攻击[与和]施法速度|的?攻击[与和]施法速度(?:加快|提高|增加)\s*(\d+)%)$/);
  if (minionSpeed) return wrapBonded(`Minions have ${minionSpeed[1] ?? minionSpeed[2]}% increased Attack and Cast Speed`);
  const passivePoints = normalized.match(/^获得\s*(\d+)\s*点天赋技能点$/);
  if (passivePoints) return wrapBonded(`Grants ${passivePoints[1]} Passive Skill Point${passivePoints[1] === '1' ? '' : 's'}`);
  const slowerRage = normalized.match(/^怒火固有损耗减慢\s*(\d+)%$/);
  if (slowerRage) return wrapBonded(`Inherent loss of Rage is ${slowerRage[1]}% slower`);
  if (game === 'poe1') {
    const critMulti = normalized.match(/^(?:暴击(?:伤害)?加成\s*\+(\d+)%|\+(\d+)%\s*暴击(?:伤害)?加成)$/);
    if (critMulti) return wrapBonded(`+${critMulti[1] ?? critMulti[2]}% to Critical Strike Multiplier`);
    const attributes = normalized.match(/^\+(\d+)\s*点\s*(力量|敏捷|智慧)(?:和|与)(力量|敏捷|智慧)$/);
    if (attributes) return wrapBonded(normalizeStatLineToEn(`+${attributes[1]} ${attributes[2]}和${attributes[3]}`, game));
  }
  const totemAttack = normalized.match(/^图腾所?使用的?攻击(?:的攻击速度(?:加快|提高)\s*(\d+)%|增加\s*(\d+)%\s*攻击速度)$/);
  if (totemAttack) return wrapBonded(`Attacks used by Totems have ${totemAttack[1] ?? totemAttack[2]}% increased Attack Speed`);
  const totemCast = normalized.match(/^图腾(?:所使用的?|施放)法术(?:的施法速度(?:加快|提高)\s*(\d+)%|增加\s*(\d+)%\s*施法速度)$/);
  if (totemCast) return wrapBonded(`Spells Cast by Totems have ${totemCast[1] ?? totemCast[2]}% increased Cast Speed`);
  const fasterAilment = normalized.match(/^你造成的(流血|中毒)(?:的伤害生效速度加快|伤害加速)\s*(\d+)%$/);
  if (fasterAilment) return wrapBonded(`${fasterAilment[1] === '流血' ? 'Bleeding you inflict deals' : 'Poisons you inflict deal'} Damage ${fasterAilment[2]}% faster`);
  if (game !== 'poe2' && normalized.includes('奉献')) {
    for (const rule of POE1_DEVOTION_RULES) {
      const match = normalized.match(rule.zhPattern);
      if (match) return wrapBonded(rule.toEn(...match));
    }
  }
  if (game === 'poe2') {
    // Older passive descriptions used per-use wording for this 20-second condition.
    const gloryRage = normalized.match(/^过去\s*20\s*秒内(?:每使用一次|(?:若|如果)你使用[了过])需[要求]荣耀的技能时?[，,]\s*(?:怒火上限\s*\+(\d+)|\+(\d+)\s*(?:层\s*)?最大(?:盛怒|怒火))$/);
    if (gloryRage) return wrapBonded(`+${gloryRage[1] ?? gloryRage[2]} maximum Rage if you've used a Skill that Requires Glory in the past 20 seconds`);
    const rageOnHit = normalized.match(/^击中时(获得|赋予)\s*(\d+)\s*层?盛怒$/);
    if (rageOnHit) return wrapBonded(`${rageOnHit[1] === '获得' ? 'Gain' : 'Grants'} ${rageOnHit[2]} Rage on Hit`);
    const rageCharge = normalized.match(/^达到最大盛怒时获得一颗(?:能量球|随机充能球)[，,]\s*(?:效果)?每\s*(\d+(?:\.\d+)?)\s*秒(?:只能|最多)触发一次$/);
    if (rageCharge) return wrapBonded(`Gain a random Charge on reaching Maximum Rage, no more than once every ${rageCharge[1]} seconds`);
    const requiredClass = normalized.match(/^限定(.+?)职业$/);
    const name = POE2_CN_ENTITY_TO_EN.get(requiredClass?.[1] ?? normalized);
    if (name) return wrapBonded(requiredClass ? `Requires Class ${name}` : name);
  }
  const statKey = clientTemplateKey(normalized);
  const craftStat = game === 'poe2' ? craftChinese.get(statKey) : undefined;
  const catalogStat = (game !== 'poe1' ? poe2Chinese.get(statKey) : undefined)
    ?? (game !== 'poe2' ? poe1Chinese.get(statKey) : undefined);
  for (const stat of [craftStat, catalogStat]) {
    if (!stat) continue;
    for (const compiled of [getRuleChinese(stat), getRuleTraditional(stat)]) {
      const match = normalized.match(compiled.pattern);
      if (!match) continue;
      const english = formatClientTemplate(stat.en, compiled, match);
      if (stat !== craftStat && !catalogEnglish.has(stat.en)) return wrapBonded(canonicalClientEnglish(english));
      return wrapBonded(canonicalCraftCounts(english)
        .replace(/^Upgrades Radius to Very Large$/, 'Upgrades radius to Very Large')
        .replace(/^([\d.]+|\([\d.]+-[\d.]+\))% Chance to gain a charge when you kill an enemy$/, '$1% chance to gain a Charge when you Kill an Enemy')
        .replace(/^Loads 1 additional bolts$/, 'Loads an additional bolt')
        .replace(/^Gain Arcane Surge after Channelling for 1 seconds$/, 'Gain Arcane Surge after Channelling for 1 second')
        .replace(/^Fires 1 additional Projectiles$/, 'Fires 1 additional Projectile')
        .replace(/^(Chains \+1|Repeats 1 additional) times$/, '$1 time'));
    }
  }
  if (game !== 'poe1') {
    for (const rule of poe2V1Chinese.get(statKey) ?? []) {
      for (const compiled of [getRuleChinese(rule), getRuleTraditional(rule)]) {
        const match = normalized.match(compiled.pattern);
        if (match) return wrapBonded(formatClientTemplate(rule.en, compiled, match)
          .replace(/^Break (.+)% increased Armour$/, '$1% increased Armour Break'));
      }
    }
  }
  // Exact item grants above can differ from the gem name (e.g. Spirits of Ngamahu).
  const grant = cleaned.match(ZH_GRANTED_SKILL);
  if (grant) {
    const skill = (game && gemLookups[game]?.(grant[2]!, 'en'))
      ?? POE2_JEWEL_SKILL_TO_EN.get(toSimplifiedZh(grant[2]!));
    if (skill) return wrapBonded('Grants Skill: ' + (grant[1] ? 'Level ' + grant[1] + ' ' : '') + skill);
  }
  const classStart = normalized.match(/^可以从(.+?)的起点(?:配置|设定|分配)天赋(?:技能)?$/);
  if (classStart) {
    const classes: Record<string, string> = {
      战士: 'Warrior', 游侠: 'Ranger', 魔巫: 'Sorceress', 女术者: 'Sorceress',
      佣兵: 'Mercenary', 圣堂武僧: 'Templar', 圣堂僧侣: 'Templar',
      暗影: 'Shadow', 暗影刺客: 'Shadow', 女巫: 'Witch', 野蛮人: 'Marauder',
      决斗者: 'Duelist', 女猎手: 'Huntress', 女猎人: 'Huntress', 行者: 'Monk', 武僧: 'Monk', 德鲁伊: 'Druid', 贵族: 'Scion',
    };
    const className = classes[classStart[1]!];
    if (className) return wrapBonded(`Can Allocate Passive Skills from the ${className}'s starting point`);
  }

  const criticalIncrease = normalized.match(/^(?:击中(?:的|时)?|(?:该|此)(?:装备|物品|武器)的?)?暴击(?:率|几率|机率)(?:提高|增加)\s*([\d.]+)%$/);
  if (criticalIncrease) {
    return wrapBonded(`${criticalIncrease[1]}% increased Critical ${game === 'poe2' ? 'Hit' : 'Strike'} Chance`);
  }
  if (game === 'poe2') {
    const scopedCrit = normalized.match(/^(攻击|法术)的?暴击(?:率|几率|机率)(?:提高|增加)\s*([\d.]+)%$/);
    if (scopedCrit) {
      return wrapBonded(`${scopedCrit[2]}% increased Critical Hit Chance for ${scopedCrit[1] === '攻击' ? 'Attacks' : 'Spells'}`);
    }
    const flatWard = normalized.match(POE2_FLAT_RUNIC_WARD);
    if (flatWard) return wrapBonded(`+${flatWard[1] ?? flatWard[2]} to maximum Runic Ward`);
  }
  const socketedGlobalDefences = normalized.match(/^每个镶嵌的插槽使?全局护甲值?[，,、]\s*闪避值?[和与]\s*能量护盾(?:提高|增加)\s*(\d+)%$/);
  if (socketedGlobalDefences) return wrapBonded(`${socketedGlobalDefences[1]}% increased Global Armour, Evasion and Energy Shield per Socket filled`);
  if (/^(?:映射另一枚戒指|映照对侧戒指|映照你的另一枚戒指)$/.test(normalized)) return wrapBonded('Reflects your other Ring');
  // Native client descriptions must retain their mechanic and scope in one mod line.
  const socketedEffect = normalized.match(/^镶嵌的?(增幅器?)?物品效果(?:提高|增加)\s*([\d.]+)%$/);
  if (socketedEffect) return wrapBonded(`${socketedEffect[2]}% increased effect of Socketed ${socketedEffect[1] ? 'Augment ' : ''}Items`);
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
  const weaponSpeed = normalized.match(/^节杖(?:的)?攻击速度(?:提高|增加)\s*(\d+)%$/);
  if (weaponSpeed) return wrapBonded(`${weaponSpeed[1]}% increased Attack Speed with Quarterstaves`);
  if (/^暴击(?:具有|拥有)(?:终结|扑杀)(?:能力)?$/.test(normalized)) return wrapBonded('Critical Strikes have Culling Strike');
  const manaCost = normalized.match(/^魔力消耗(?:降低|减少)\s*(\d+)%$/);
  if (manaCost) return wrapBonded(`${manaCost[1]}% reduced Mana Cost`);
  const wardRestoration = normalized.match(/^结界恢复速度(?:提高|增加)\s*(\d+)%$/);
  if (wardRestoration) return wrapBonded(`${wardRestoration[1]}% faster Restoration of Ward`);
  const withoutItemPrefix = normalized.replace(/^(?:该装备|此物品)的\s*/, '').trim();
  const clientDescription = normalizeClientDescription(normalized)
    ?? normalizeClientDescription(normalized.replace(/增加/g, '提高').replace(/减少/g, '降低'))
    ?? (withoutItemPrefix && withoutItemPrefix !== normalized
      ? (normalizeClientDescription(withoutItemPrefix)
        ?? normalizeClientDescription(withoutItemPrefix.replace(/增加/g, '提高').replace(/减少/g, '降低')))
      : undefined);
  if (clientDescription) return wrapBonded(clientDescription);
  const wrapped = translateItemWrapper(normalized, true, 'zh-CN', game);
  if (wrapped) return wrapBonded(wrapped);
  if (/^(?:增加|提高|降低|减少|延长|缩短|加快)\s*[\d.]+%/.test(normalized)) {
    for (const rule of officialChinese.get(clientTemplateKey(normalized)) ?? []) {
      const compiledTw = getRuleTraditional(rule);
      const match = normalized.match(compiledTw.pattern);
      if (match) return wrapBonded(canonicalClientEnglish(formatClientTemplate(rule.en, compiledTw, match)));
    }
  }
  const twMore = normalized.match(/^([\d.]+)%\s*(更多|更少|总增|总降|總增|總降)\s*(.+)$/);
  if (twMore) {
    const dir = /更多|总增|總增/.test(twMore[2]!) ? '总增' : '总降';
    const rewritten = `${twMore[3]}${dir} ${twMore[1]}%`;
    if (rewritten !== normalized) return wrapBonded(normalizeStatLineToEn(rewritten, game));
  }
  const twPrefix = normalized.match(/^(增加|提高|减少|降低|延长|延長|缩短|縮短|加快)\s*([\d.]+)%\s*(.+)$/);
  if (twPrefix) {
    const verb = twPrefix[1]!;
    const suffix = /增加|提高|延长|延長|加快/.test(verb) ? '提高' : '降低';
    const primaryAttempt = normalizeStatLineToEn(`${twPrefix[3]}${suffix} ${twPrefix[2]}%`, game);
    if (!/[\u3400-\u9fff]/.test(primaryAttempt)) return wrapBonded(primaryAttempt);
    if (/延长|延長|缩短|縮短|加快/.test(verb)) {
      const simpVerb = toSimplifiedZh(verb);
      const exactAttempt = normalizeStatLineToEn(`${twPrefix[3]}${simpVerb} ${twPrefix[2]}%`, game);
      if (!/[\u3400-\u9fff]/.test(exactAttempt)) return wrapBonded(exactAttempt);
    }
    return wrapBonded(primaryAttempt);
  }
  for (const rule of REVERSIBLE_ITEM_RULES) {
    const match = normalized.match(rule.zhPattern);
    if (match) return wrapBonded(canonicalCraftCounts(fillItemTemplate(rule.en, match.slice(1))));
  }
  if (POE2_CN_FIXED_STATS[normalized]) return wrapBonded(POE2_CN_FIXED_STATS[normalized]!);

  // PoE 2 Time-Lost / Against the Darkness / Controlled Metamorphosis radius jewel modifiers
  // Also handle pre-normalized mixed-language lines like "Notable Passive Skills in Radius also grant <ZH>"
  const mEnNotableGrant = normalized.match(/^Notable Passive Skills in Radius also grant\s+(.+)$/i);
  if (mEnNotableGrant) {
    return wrapBonded(`Notable Passive Skills in Radius also grant ${normalizeStatLineToEn(mEnNotableGrant[1]!, game)}`);
  }
  const mEnSmallGrant = normalized.match(/^Small Passive Skills in Radius also grant\s+(.+)$/i);
  if (mEnSmallGrant) {
    return wrapBonded(`Small Passive Skills in Radius also grant ${normalizeStatLineToEn(mEnSmallGrant[1]!, game)}`);
  }
  const mEnConqueredGrant = normalized.match(/^Conquered\s+(?:(Attribute|Small|Notable)\s+)?Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i);
  if (mEnConqueredGrant) {
    const scopePrefix = mEnConqueredGrant[1]
      ? `${mEnConqueredGrant[1].charAt(0).toUpperCase() + mEnConqueredGrant[1].slice(1).toLowerCase()} `
      : '';
    return wrapBonded(`Conquered ${scopePrefix}Passive Skills also grant ${normalizeStatLineToEn(mEnConqueredGrant[2]!.trim(), game)}`);
  }
  const mNotableGrant = normalized.match(/^范围内的?(?:核心|显赫)天赋同时提供\s*(.+)$/);
  if (mNotableGrant) {
    return wrapBonded(`Notable Passive Skills in Radius also grant ${normalizeStatLineToEn(mNotableGrant[1]!, game)}`);
  }
  const mSmallGrant = normalized.match(/^范围内的?小型?天赋同时提供\s*(.+)$/);
  if (mSmallGrant) {
    return wrapBonded(`Small Passive Skills in Radius also grant ${normalizeStatLineToEn(mSmallGrant[1]!, game)}`);
  }
  const mConqueredGrant = normalized.match(CONQUERED_GRANT_ZH);
  if (mConqueredGrant) {
    const [, kind, inner] = mConqueredGrant;
    const scope = kind === '属性' || kind === '能力值' ? 'Attribute'
      : kind === '核心' || kind === '显赫' ? 'Notable'
        : kind ? 'Small' : '';
    if (game !== 'poe1' && (scope === 'Attribute' || scope === 'Small')) {
      const catalogScope = scope === 'Attribute' ? 'attribute' : 'small';
      const stat = conqueredGrantStat(catalogScope, inner!);
      const rule = poe2TimelessGrantChinese.get(`${catalogScope}:${clientTemplateKey(stat)}`);
      if (rule) {
        const match = stat.match(rule.compiled.pattern);
        if (match) return wrapBonded(formatClientTemplate(rule.en, rule.compiled, match));
      }
    }
    const effect = normalizeStatLineToEn(inner!.trim(), game);
    return wrapBonded(`Conquered ${scope ? scope + ' ' : ''}Passive Skills also grant ${effect}`);
  }
  const mPerTributeLead = normalized.match(/^每(?:有)?\s*(\d+)\s*[点个]?(?:贡品|贡礼)[，,\s]*(?:使)?(.+)$/);
  if (mPerTributeLead) {
    return wrapBonded(`${normalizeStatLineToEn(mPerTributeLead[2]!.trim(), game)} per ${mPerTributeLead[1]} Tribute`);
  }
  const mPerTributeTail = normalized.match(/^(.+?)[，,\s]+每(?:有)?\s*(\d+)\s*点?(?:贡品|贡礼)$/);
  if (mPerTributeTail) {
    return wrapBonded(`${normalizeStatLineToEn(mPerTributeTail[1]!.trim(), game)} per ${mPerTributeTail[2]} Tribute`);
  }
  const mUpgradeRadius = normalized.match(/^(?:将范围升级为|升级范围至)(中|大|极大)(?:型)?$/);
  if (mUpgradeRadius) {
    const rMap: Record<string, string> = { 中: 'Medium', 大: 'Large', 极大: 'Very Large' };
    return wrapBonded(`Upgrades Radius to ${rMap[mUpgradeRadius[1]!] ?? mUpgradeRadius[1]}`);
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
  const mSinister = normalized.match(/^配置\s*(\d+)\s*个恶劣之珠宝插槽$/);
  if (mSinister) {
    return wrapBonded(`Allocates ${mSinister[1]} Sinister Jewel sockets`);
  }
  const mForbiddenRaw = cleaned.match(
    /^若[「【]?禁[断斷]之(火|肉)[」】]?上有(?:匹配|相符)的[词詞][缀綴][，,]\s*[则則](?:配置|分配|設定|设定)\s*[「【]?(.+?)[」】]?[。.]?$/,
  );
  if (mForbiddenRaw) {
    const partner = mForbiddenRaw[1] === '肉' ? 'Flesh' : 'Flame';
    const rawOriginalNotable = mForbiddenRaw[2]!.trim();
    const rawNotable = toSimplifiedZh(rawOriginalNotable);
    const sourceLocale: 'zh-CN' | 'zh-TW' = /[斷詞綴則設]/.test(cleaned) ? 'zh-TW' : 'zh-CN';
    const matchedEntity = ITEM_ENTITY_NAMES.find((pair) =>
      [pair[1], pair[2]].some((loc) => loc && toSimplifiedZh(loc) === rawNotable),
    );
    const resolved = lookupNotable(rawOriginalNotable, 'en', game, {
      preferAscendancy: true,
      sourceLocale,
    })
      ?? (rawNotable !== rawOriginalNotable
        ? lookupNotable(rawNotable, 'en', game, { preferAscendancy: true, sourceLocale })
        : undefined)
      ?? matchedEntity?.[0]
      ?? rawOriginalNotable;
    return wrapBonded(
      `Allocates ${resolved} if you have the matching modifier on Forbidden ${partner}`,
    );
  }
  const namedItem = translateItemName(normalized, true, 'zh-CN', false, cleaned);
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

  if (withoutLocalPrefix !== normalized) return wrapBonded(normalizeStatLineToEn(withoutLocalPrefix, game));

  return wrapBonded(cleaned);
}

// Official GGG Traditional Chinese terminology splits between PoE 1 and PoE 2.
// Applied only when `localizeStatLine(..., 'zh-TW', game)` is called with an explicit `game`
// so existing 2-argument callers keep exact backward-compatible output, and every output
// round-trips losslessly back to the canonical English line.
const GAME_SCOPED_TW_RULES: Record<
  GameId,
  ReadonlyArray<{ enPattern: RegExp; toTw: (...args: string[]) => string }>
> = {
  poe1: [
    { enPattern: /^(\d+(?:\.\d+)?)% increased Armour$/i, toTw: (_, v) => `增加 ${v}% 護甲` },
    { enPattern: /^(\d+(?:\.\d+)?)% increased Mana Regeneration Rate$/i, toTw: (_, v) => `增加 ${v}% 魔力恢復率` },
    { enPattern: /^(\d+(?:\.\d+)?)% increased Cast Speed$/i, toTw: (_, v) => `增加 ${v}% 施放速度` },
    { enPattern: /^(\d+(?:\.\d+)?)% increased Totem Placement speed$/i, toTw: (_, v) => `增加 ${v}% 圖騰放置速度` },
  ],
  poe2: [
    { enPattern: /^([+-]?\d+(?:\.\d+)?) to Armour$/i, toTw: (_, v) => `${v} 護甲值` },
    { enPattern: /^([+-]?\d+(?:\.\d+)?) to Evasion Rating$/i, toTw: (_, v) => `${v} 閃避值` },
    { enPattern: /^([+-]?\d+(?:\.\d+)?)% to all Elemental Resistances$/i, toTw: (_, v) => `${v}% 全元素抗性` },
    { enPattern: /^Minions deal (\d+(?:\.\d+)?)% increased Damage$/i, toTw: (_, v) => `增加 ${v}% 召喚物造成的傷害` },
    { enPattern: /^([+-]?\d+(?:\.\d+)?) to Strength and Dexterity$/i, toTw: (_, v) => `${v} 點力量與敏捷` },
  ],
};

/**
 * Formats a canonical English stat line into the active UI locale.
 * Pass optional `game` to honor official per-game Traditional Chinese wording differences
 * between PoE 1 and PoE 2 without breaking legacy 2-argument callers.
 */
export function localizeStatLine(enLine: string, locale: Locale, game?: GameId): string {
  if (typeof enLine !== 'string') return '';
  if (enLine.length > MAX_STAT_LINE_CHARS) return enLine;
  if (locale !== 'en' && game !== 'poe1') {
    const affinity = localizePoe2AffinityGrantLine(enLine, locale);
    if (affinity) return affinity;
  }
  // Crafting data uses the same inline links as PoE 2 client descriptions.
  // Resolve their display text before matching and in English previews too.
  const clean = enLine
    .replace(/^\{unscalable\}/i, '')
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .replace(/\{(?:tags|range|crafted|fractured|implicit|enchant|rune|desecrated|scourge|mutated|variant|custom|radius|corrupted|exarch|eater|eldritch_tier|eldritch_mod)[^}]*\}/gi, '')
    .replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1');
  if (locale === 'en') return clean.replace(/^Bonded:\s*(.+)$/i, (_, body: string) => 'Bonded: ' + cleanBondedContinuation(body));
  if (/\r?\n/.test(clean)) {
    // Lua descriptions can wrap one sentence or list several independent stats.
    const joined = localizeStatLine(clean.replace(/\s+/g, ' '), locale, game);
    if (isLocalizedItemDescription(joined)) return joined;

    const lines = clean.split(/\r?\n/).map(line => localizeStatLine(line, locale, game));
    if (lines.every(line => !line || isLocalizedItemDescription(line))) return lines.join('\n');
    return locale === 'zh-TW' ? toTraditionalZh(clean) : clean;
  }
  const trimmed = clean.trim().replace(/\s+/g, ' ');
  const bondedMatch = trimmed.match(/^(?:Bonded|羁绊|羈絆)\s*[:：]\s*(.+)$/i);
  const body = bondedMatch ? cleanBondedContinuation(bondedMatch[1]!) : trimmed;
  const prefix = bondedMatch ? (locale === 'zh-TW' ? '羈絆：' : '羁绊：') : '';
  const baseCrit = body.match(/^([+-]?\d+(?:\.\d+)?)% to Critical Strike Chance$/i);
  if (baseCrit) {
    const signed = baseCrit[1]!.replace(/^(?![-+])/, '+');
    return prefix + (locale === 'zh-TW' ? signed + '% 基礎暴擊率' : '基础暴击率 ' + signed + '%');
  }
  const presenceMatch = body.match(/^While a (Pinnacle Atlas Boss|Unique Enemy) is in your Presence,\s*(.+)$/i);
  if (presenceMatch) {
    const inner = localizeStatLine(presenceMatch[2]!, locale, game);
    if (inner !== presenceMatch[2]!) {
      const isBoss = presenceMatch[1]!.toLowerCase().startsWith('pinnacle');
      const lead = locale === 'zh-TW'
        ? (isBoss ? '當巔峰異界頭目在你周圍時，' : '當傳奇敵人在你周圍時，')
        : (isBoss ? '当巅峰异界首领在你周围时，' : '当传奇敌人在你周围时，');
      return prefix + lead + inner;
    }
  }
  if (/^Has no Energy Shield$/i.test(body)) {
    return prefix + (locale === 'zh-TW' ? '沒有能量護盾' : '没有能量护盾');
  }
  if ((locale === 'zh-CN' || locale === 'zh-TW') && game === 'poe2') {
    const requiredClass = body.match(/^Requires Class (.+)$/i);
    const name = requiredClass?.[1] ?? body;
    const entity = POE2_CN_ENTITIES.find(([en]) => en.toLowerCase() === name.toLowerCase());
    if (entity) {
      const locName = locale === 'zh-TW' ? (entity[3] ?? toTraditionalZh(entity[1])) : entity[1];
      return prefix + (requiredClass ? (locale === 'zh-TW' ? `限定${locName}職業` : `限定${locName}职业`) : locName);
    }
  }
  if (locale === 'zh-TW' && game) {
    for (const rule of GAME_SCOPED_TW_RULES[game]) {
      const match = body.match(rule.enPattern);
      if (match) return prefix + rule.toTw(...match);
    }
  }
  const plural = body.replace(/^Fires 1 additional Projectile$/i, 'Fires 1 additional Projectiles')
    .replace(/^Gain Arcane Surge after Channelling for 1 second$/i, 'Gain Arcane Surge after Channelling for 1 seconds')
    .replace(/^(Chains \+1|Repeats 1 additional) time$/i, '$1 times')
    .replace(/^Impales (.+) times on Hit with Slam Skills$/i, 'Impales $1 time on Hit with Slam Skills');
  const key = clientTemplateKey(plural);
  const stat = (game !== 'poe1' ? poe2English.get(key) : undefined)
    ?? (game !== 'poe2' ? poe1English.get(key) : undefined);
  // The legacy two-argument API uses a distinct clipboard spelling for capital-B Bolt.
  if (stat && (game || plural !== 'Loads an additional Bolt')) {
    const compiled = getRuleEnglish(stat);
    const match = plural.match(compiled.pattern);
    if (match) return prefix + formatClientTemplate(locale === 'zh-TW' ? stat.tw : stat.cn, compiled, match);
  }
  if (game !== 'poe2') {
    const grant = localizePoe1GemGrant(body, locale);
    if (grant) return prefix + grant;
  }
  const runeBody = canonicalPoe2RuneLine(body);
  for (const rule of poe2V1English.get(clientTemplateKey(runeBody)) ?? []) {
    const compiled = getRuleEnglish(rule);
    const match = runeBody.match(compiled.pattern);
    if (match) return prefix + formatClientTemplate(locale === 'zh-TW' ? rule.tw! : rule.cn, compiled, match);
  }
  const jewel = /^Allocates a random /i.test(body) ? undefined : localizePoe2Jewel(body, locale, game);
  if (jewel) return prefix + jewel;
  const classStart = body.match(/^Can Allocate (Passive Skills|Passives) from (?:the )?(.+?)(?:'s)? starting point$/i);
  if (classStart) {
    const isPassiveSkills = classStart[1]!.toLowerCase() === 'passive skills';
    const clsKey = classStart[2]!.toLowerCase();
    const classes: Record<string, readonly [string, string]> = {
      warrior: ['战士', '戰士'], ranger: ['游侠', '遊俠'],
      sorceress: ['魔巫', '女術者'], mercenary: ['佣兵', '傭兵'],
      templar: ['圣堂武僧', '聖堂僧侶'], shadow: ['暗影', '暗影刺客'],
      witch: ['女巫', '女巫'], marauder: ['野蛮人', '野蠻人'], duelist: ['决斗者', '決鬥者'],
      huntress: ['女猎手', '女獵人'], monk: ['行者', '僧侶'], druid: ['德鲁伊', '德魯伊'],
      scion: ['贵族', '貴族'],
    };
    const names = classes[clsKey];
    if (names) {
      if (locale === 'zh-TW') {
        const suffix = isPassiveSkills && clsKey !== 'sorceress' ? '技能' : '';
        return `${prefix}可以從${names[1]}的起點配置天賦${suffix}`;
      }
      const cnClass = !isPassiveSkills && clsKey === 'shadow' && game !== 'poe2' ? '暗影刺客' : names[0];
      return `${prefix}可以从${cnClass}的起点配置天赋${isPassiveSkills ? '技能' : ''}`;
    }
  }
  for (const rule of officialEnglish.get(key) ?? []) {
    const compiledEn = getRuleEnglish(rule);
    const match = body.match(compiledEn.pattern);
    if (match) {
      const named = locale === 'zh-TW' && !rule.tw ? translateItemName(body, false, locale, true) : undefined;
      if (named) return prefix + named;
      const template = locale === 'zh-TW' ? rule.tw ?? formatTraditionalStat(rule.cn) : rule.cn;
      return prefix + formatClientTemplate(template, compiledEn, match);
    }
  }
  if (/^1 Added Passive Skill is /i.test(body)) {
    const named = translateItemName(body, false, locale);
    if (named) return prefix + named;
  }
  const extended = REVERSIBLE_ITEM_RULES.find(rule => rule.enPattern.test(body));
  if (extended) {
    const values = body.match(extended.enPattern)!.slice(1);
    const translated = fillItemTemplate(extended.zh, values);
    return prefix + (locale === 'zh-TW'
      ? extended.zhTw ? fillItemTemplate(extended.zhTw, values) : formatTraditionalStat(translated)
      : translated);
  }
  for (const rule of EN_TO_ZH_RULES) {
    const match = body.match(rule.enPattern);
    if (match) {
      const zh = rule.toZh(...match);
      return `${prefix}${locale === 'zh-TW' ? formatTraditionalStat(zh) : zh}`;
    }
  }
  const wrapped = translateItemWrapper(body, false, locale, game);
  if (wrapped) return prefix + wrapped;
  const conqueredGrantEn = body.match(
    /^Conquered\s+(?:(Attribute|Small|Notable)\s+)?Passive Skills(?:\s+in Radius)?\s+also grant[: ]+(.+)$/i,
  );
  if (conqueredGrantEn) {
    const kind = conqueredGrantEn[1]?.toLowerCase();
    const innerLocalized = localizeStatLine(conqueredGrantEn[2]!.trim(), locale, game);
    const kindLabel = !kind
      ? ''
      : kind === 'attribute'
        ? (locale === 'zh-TW' ? '屬性' : '属性')
        : kind === 'notable'
          ? '核心'
          : '小型';
    return locale === 'zh-TW'
      ? `${prefix}被抑制的${kindLabel}天賦技能還會提供 ${innerLocalized}`
      : `${prefix}被抑制的${kindLabel}天赋技能还会提供 ${innerLocalized}`;
  }
  const forbiddenEn = body.match(
    /^Allocates\s+(.+?)\s+if you have the matching modifier on Forbidden\s+(Flame|Flesh)\.?$/i,
  );
  if (forbiddenEn) {
    const notableEn = forbiddenEn[1]!.trim();
    const partner = forbiddenEn[2]!.toLowerCase();
    const matchedEntity = ITEM_ENTITY_NAMES.find((pair) => pair[0].toLowerCase() === notableEn.toLowerCase());
    const localizedNotable = lookupNotable(notableEn, locale, game, { preferAscendancy: true }) ?? (matchedEntity
      ? locale === 'zh-TW'
        ? (matchedEntity[2] ?? toTraditionalZh(matchedEntity[1]))
        : matchedEntity[1]
      : notableEn);
    if (locale === 'zh-TW') {
      const partnerTw = partner === 'flesh' ? '禁斷之肉' : '禁斷之火';
      return `${prefix}若${partnerTw}上有相符的詞綴，則配置 ${localizedNotable}`;
    }
    const partnerCn = partner === 'flesh' ? '禁断之肉' : '禁断之火';
    return `${prefix}若${partnerCn}上有匹配的词缀，则配置 ${localizedNotable}`;
  }
  const client = game !== 'poe1' && craftEnglish.get(key);
  if (client) {
    const compiled = getRuleEnglish(client);
    const match = body.match(compiled.pattern);
    if (match) return prefix + formatClientTemplate(locale === 'zh-TW' ? client.tw : client.cn, compiled, match);
  }
  const translated = translateItemName(body, false, locale);
  if (translated) return prefix + translated;
  const original = bondedMatch ? body : clean.trim();
  return `${prefix}${locale === 'zh-TW' ? toTraditionalZh(original) : original}`;
}

function isLocalizedItemDescription(description: string): boolean {
  return /[\u3400-\u9fff]/.test(description) && !/[a-z]/i.test(description);
}

interface Poe2TimelessNotableName {
  en: string;
  jewelType: 'Heroic Tragedy' | 'Undying Hate';
}

export function poe2PassiveStatSignature(stats: readonly string[]): string {
  return stats.flatMap(line => line.split(/\r?\n/))
    .map(line => normalizeStatLineToPoe2En(line, { target: 'import' }).trim().toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/^\+(\d+)% surpassing chance to pierce a target$/, '$1% chance to pierce an enemy'))
    .filter(Boolean).sort().join('\n');
}

function indexPoe2TimelessNotables(dataset: TimelessJewelDataset | null) {
  type Row = { id: string; dn: string; sd: string[]; dnZh?: string; dnZhTw?: string; dnZhAliases?: string[] };
  const rows = Object.values((dataset?.legionPassives ?? {}) as Record<string, Row>);
  const byId = new Map(rows.map(row => [row.id, row]));
  const names = new Map<string, Poe2TimelessNotableName>();
  const signatures = new Map<string, Poe2TimelessNotableName>();
  for (const [id, en, aliases, stats] of POE2_TIMELESS_NOTABLES) {
    const row = byId.get(id);
    const passive: Poe2TimelessNotableName = {
      en: row?.dn || en,
      jewelType: id.startsWith('kalguur_') ? 'Heroic Tragedy' : 'Undying Hate',
    };
    for (const name of [en, ...aliases, row?.dn, row?.dnZh, row?.dnZhTw, ...(row?.dnZhAliases ?? [])]) {
      if (name) names.set(timelessNotableNameKey(name), passive);
    }
    signatures.set(poe2PassiveStatSignature(stats), passive);
    if (row?.sd?.length) signatures.set(poe2PassiveStatSignature(row.sd), passive);
  }
  const addDesecratedOverride = (en: string, cn: string, tw: string, stats: readonly string[]) => {
    const passive: Poe2TimelessNotableName = { en, jewelType: 'Undying Hate' };
    for (const name of [en, cn, tw, toSimplifiedZh(tw)]) names.set(timelessNotableNameKey(name), passive);
    signatures.set(poe2PassiveStatSignature(stats), passive);
  };
  for (const { en, zhCn, zhTw, stats } of POE2_TIMELESS_DESECRATED_OVERRIDES) {
    addDesecratedOverride(en, zhCn, zhTw, stats);
  }
  for (const { dn, dnZh, dnZhTw, sd } of dataset?.poe2SolverByTree?.['1_0']?.desecratedOverrides ?? []) {
    addDesecratedOverride(dn, dnZh, dnZhTw, sd);
  }
  return { dataset, names, signatures };
}

let timelessNotables: ReturnType<typeof indexPoe2TimelessNotables> | undefined;

/** Identify a saved or imported replacement by localized name or its complete stat list. */
export function matchPoe2TimelessNotable(
  override: { name?: string; stats: readonly string[] },
  dataset: TimelessJewelDataset | null,
): Poe2TimelessNotableName | undefined {
  if (timelessNotables?.dataset !== dataset) timelessNotables = indexPoe2TimelessNotables(dataset);
  const name = override.name ?? '';
  return timelessNotables.names.get(timelessNotableNameKey(name)) ??
    timelessNotables.names.get(simplifiedTimelessNotableNameKey(name)) ??
    timelessNotables.signatures.get(poe2PassiveStatSignature(override.stats));
}
