import type { Build, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  createBinaryDatasetTimelessLutLookup,
  getConquerorKeystoneSpec,
  getJewelRadiusPx,
  filterActiveHistoricJewels,
  parseTimelessJewel,
  resolveActiveSocketedJewels,
  resolveTimelessJewelLutFiles,
  type TimelessJewelType,
} from '@webpob/calc';
import { getTimelessJewelData, getTimelessLutBuffer } from '@webpob/data';
import { localizeStatLine } from '@webpob/i18n';
import type { TimelessNodeAnnotation } from '../timelessNodeTooltipTypes';

const POE1_TIMELESS_JEWEL_ZH: Readonly<Record<string, string>> = {
  'Glorious Vanity': '光彩夺目',
  'Lethal Pride': '致命的骄傲',
  'Brutal Restraint': '残酷的纪律',
  'Militant Faith': '好战的信仰',
  'Elegant Hubris': '优雅的狂妄',
  'Heroic Tragedy': '英雄的悲歌',
  'Festering Vengeance': '溃烂复仇',
  'Extinguishing Grasp': '湮灭之握',
  'Baleful Dominion': '祸害统治',
  'Destructive Aspiration': '毁灭之志',
  'Reclaimed Malevolence': '再造恶意',
};

type Poe1TimelessJewelKey = Parameters<typeof resolveTimelessJewelLutFiles>[0]['jewelKey'];

const POE1_JEWEL_TYPE_TO_KEY: Readonly<Record<string, Poe1TimelessJewelKey>> = {
  'Glorious Vanity': 'gloriousVanity',
  'Lethal Pride': 'lethalPride',
  'Brutal Restraint': 'brutalRestraint',
  'Militant Faith': 'militantFaith',
  'Elegant Hubris': 'elegantHubris',
  'Heroic Tragedy': 'heroicTragedy',
  'Festering Vengeance': 'festeringVengeance',
  'Extinguishing Grasp': 'extinguishingGrasp',
  'Baleful Dominion': 'balefulDominion',
  'Destructive Aspiration': 'destructiveAspiration',
  'Reclaimed Malevolence': 'reclaimedMalevolence',
};

export interface Poe1ConquerorKeystoneInfo {
  nameEn: string;
  nameZh: string;
  stats: string[];
  statsZh: string[];
}

export const POE1_CONQUEROR_KEYSTONES: Readonly<Record<string, Poe1ConquerorKeystoneInfo>> = {
  'glorious vanity:doryani': {
    nameEn: 'Corrupted Soul',
    nameZh: '腐化之魂',
    stats: [
      '50% of Non-Chaos Damage taken bypasses Energy Shield',
      'Gain 15% of Maximum Life as Extra Maximum Energy Shield',
    ],
    statsZh: [
      '受到的 50% 非混沌伤害无视能量护盾',
      '获得等同于 15% 最大生命的额外最大能量护盾',
    ],
  },
  'glorious vanity:xibaqua': {
    nameEn: 'Divine Flesh',
    nameZh: '神圣血肉',
    stats: [
      'All Damage taken bypasses Energy Shield',
      '50% of Elemental Damage taken as Chaos Damage',
      '+5% to maximum Chaos Resistance',
    ],
    statsZh: [
      '受到的所有伤害无视能量护盾',
      '受到的元素伤害有 50% 转为混沌伤害',
      '+5% 最大混沌抗性',
    ],
  },
  'glorious vanity:ahuana': {
    nameEn: 'Immortal Ambition',
    nameZh: '不朽野望',
    stats: [
      'Energy Shield starts at zero',
      'Cannot Recharge or Regenerate Energy Shield',
      'Lose 5% of Energy Shield per second',
      'Life Leech effects are not removed at Full Life',
      'Life Leech effects Recover Energy Shield instead while on Full Life',
    ],
    statsZh: [
      '能量护盾初始值为 0',
      '无法充能或再生能量护盾',
      '每秒损失 5% 能量护盾',
      '满血时生命偷取效果不会移除',
      '满血时生命偷取改为回复能量护盾',
    ],
  },
  'lethal pride:kaom': {
    nameEn: 'Strength of Blood',
    nameZh: '血之力量',
    stats: [
      'Life Recovery from Non-Instant Leech is not applied',
      '2% additional Physical Damage Reduction for every 3% Life Recovery per second from Leech',
    ],
    statsZh: [
      '非瞬发偷取提供的生命回复不生效',
      '每有 3% 来自偷取的每秒生命回复，获得 2% 额外物理伤害减免',
    ],
  },
  'lethal pride:rakiata': {
    nameEn: 'Tempered by War',
    nameZh: '战火淬炼',
    stats: [
      '50% of Cold and Lightning Damage taken as Fire Damage',
      '50% less Cold Resistance',
      '50% less Lightning Resistance',
    ],
    statsZh: [
      '受到的冰霜和闪电伤害有 50% 转为火焰伤害',
      '冰霜抗性总降 50%',
      '闪电抗性总降 50%',
    ],
  },
  'lethal pride:akoya': {
    nameEn: 'Chainbreaker',
    nameZh: '破链者',
    stats: [
      'Mana Recovery from Regeneration is not applied',
      '1 Rage Regenerated for every 25 Mana Regeneration per Second',
      'Does not delay Inherent Loss of Rage',
      'Skills Cost +3 Rage',
    ],
    statsZh: [
      '魔力再生提供的魔力回复不生效',
      '每有 25 点每秒魔力再生，每秒再生 1 点盛怒',
      '不会延迟盛怒的固有衰减',
      '技能消耗 +3 盛怒',
    ],
  },
  'brutal restraint:balbala': {
    nameEn: 'The Traitor',
    nameZh: '叛徒',
    stats: ['Flasks Gain 4 Charges per empty Flask Slot every 5 seconds'],
    statsZh: ['每空置一个药剂栏，每 5 秒为药剂回复 4 点充能'],
  },
  'brutal restraint:asenath': {
    nameEn: 'Dance with Death',
    nameZh: '与死共舞',
    stats: [
      "Can't use Helmets",
      'Your Critical Strike Chance is Lucky',
      'Your Damage with Critical Strikes is Lucky',
      "Enemies' Damage with Critical Strikes against you is Lucky",
    ],
    statsZh: [
      '无法装备头部护甲',
      '你的暴击率变为幸运',
      '你的暴击伤害变为幸运',
      '敌人对你造成的暴击伤害变为幸运',
    ],
  },
  'brutal restraint:nasima': {
    nameEn: 'Second Sight',
    nameZh: '第二视界',
    stats: [
      'You are Blind',
      'Blind does not affect your Light Radius',
      '25% more Melee Critical Strike Chance while Blinded',
    ],
    statsZh: [
      '你处于致盲状态',
      '致盲不再影响你的照亮范围',
      '处于致盲状态时近战暴击率总增 25%',
    ],
  },
  'militant faith:dominus': {
    nameEn: 'Inner Conviction',
    nameZh: '内在信念',
    stats: [
      '3% more Spell Damage per Power Charge',
      'Gain Power Charges instead of Frenzy Charges',
    ],
    statsZh: [
      '每个暴击球使法术伤害总增 3%',
      '获得暴击球而非狂怒球',
    ],
  },
  'militant faith:maxarius': {
    nameEn: 'Transcendence',
    nameZh: '超脱',
    stats: [
      'Armour applies to Fire, Cold and Lightning Damage taken from Hits instead of Physical Damage',
      '-15% to all maximum Elemental Resistances',
    ],
    statsZh: [
      '护甲改为应用于承受的击中火焰、冰霜和闪电伤害，而非物理伤害',
      '-15% 所有最大元素抗性',
    ],
  },
  'militant faith:avarius': {
    nameEn: 'Power of Purpose',
    nameZh: '信念之力',
    stats: ['80% of Maximum Mana is converted to twice that much Armour'],
    statsZh: ['80% 最大魔力转化为其两倍数值的护甲'],
  },
  'elegant hubris:cadiro': {
    nameEn: 'Supreme Decadence',
    nameZh: '极致奢靡',
    stats: [
      'Life Recovery from Flasks also applies to Energy Shield',
      '30% less Life Recovery from Flasks',
    ],
    statsZh: [
      '药剂的生命回复同时作用于能量护盾',
      '药剂的生命回复总降 30%',
    ],
  },
  'elegant hubris:victario': {
    nameEn: 'Supreme Grandstanding',
    nameZh: '极致炫耀',
    stats: [
      'Nearby Allies and Enemies Share Charges with you',
      'Enemies Hitting you have 10% chance to gain an Endurance, Frenzy or Power Charge',
    ],
    statsZh: [
      '周围的友军和敌人与你共享充能球',
      '击中你的敌人有 10% 几率获得耐力球、狂怒球或暴击球',
    ],
  },
  'elegant hubris:caspiro': {
    nameEn: 'Supreme Ostentation',
    nameZh: '极致浮夸',
    stats: ['Ignore Attribute Requirements', 'Gain no inherent bonuses from Attributes'],
    statsZh: ['无视属性需求', '不再获得属性提供的固有加成'],
  },
  'heroic tragedy:vorana': {
    nameEn: 'Black Scythe Training',
    nameZh: '黑镰的训练',
    stats: [
      'Removes all Energy Shield',
      'Chance to Evade Hits is based off of 200% of your Ward instead of your Evasion Rating',
      'Physical Damage Reduction from Hits is based off of 200% of your Ward instead of your Armour',
    ],
    statsZh: [
      '移除所有能量护盾',
      '闪避击中几率改为基于 200% 结界而非闪避值',
      '击中物理伤害减免改为基于 200% 结界而非护甲',
    ],
  },
  'heroic tragedy:medved': {
    nameEn: 'The Unbreaking Circle',
    nameZh: '不破之环',
    stats: ['40% less Ward', 'Ward has a 60% chance to not Break'],
    statsZh: ['结界总降 40%', '结界有 60% 几率不会破碎'],
  },
  'glorious vanity:zerphi': {
    nameEn: 'Eternal Youth',
    nameZh: '青春永驻',
    stats: [
      '50% less Life Regeneration Rate',
      '50% less maximum Total Life Recovery per Second from Leech',
      'Energy Shield Recharge instead applies to Life',
    ],
    statsZh: [
      '生命再生率总降 50%',
      '偷取提供的每秒最大总生命回复量总降 50%',
      '能量护盾充能改为作用于生命',
    ],
  },
  'lethal pride:kiloava': {
    nameEn: 'Glancing Blows',
    nameZh: '偏斜',
    stats: [
      'Chance to Block Attack Damage is doubled',
      'Chance to Block Spell Damage is doubled',
      'You take 65% of Damage from Blocked Hits',
    ],
    statsZh: [
      '攻击伤害格挡几率翻倍',
      '法术伤害格挡几率翻倍',
      '被格挡的击中仍对你造成 65% 伤害',
    ],
  },
  'brutal restraint:deshret': {
    nameEn: 'Wind Dancer',
    nameZh: '风舞者',
    stats: [
      "20% less Attack Damage taken if you haven't been Hit by an Attack Recently",
      '10% more chance to Evade Attacks if you have been Hit by an Attack Recently',
      '20% more Attack Damage taken if you have been Hit by an Attack Recently',
    ],
    statsZh: [
      '近期内未受过攻击击中时，承受的攻击伤害总降 20%',
      '近期内受过攻击击中时，闪避攻击几率总增 10%',
      '近期内受过攻击击中时，承受的攻击伤害总增 20%',
    ],
  },
  'militant faith:venarius': {
    nameEn: 'The Agnostic',
    nameZh: '不可知论',
    stats: [
      'Removes all Energy Shield',
      'While not on Full Life, Sacrifice 20% of Mana per Second to Recover that much Life',
    ],
    statsZh: [
      '移除所有能量护盾',
      '未处于满血状态时，每秒献祭 20% 魔力以回复等量生命',
    ],
  },
  'elegant hubris:chitus': {
    nameEn: 'Supreme Ego',
    nameZh: '至高自我',
    stats: [
      'Auras from your Skills can only affect you',
      'Aura Skills have 1% more Aura Effect per 2% of maximum Mana they Reserve',
      '40% more Mana Reservation of Aura Skills',
    ],
    statsZh: [
      '你的技能产生的光环只能影响你自己',
      '光环技能每保留 2% 最大魔力，光环效果总增 1%',
      '光环技能的魔力保留总增 40%',
    ],
  },
  'heroic tragedy:olroth': {
    nameEn: 'Knightly Vow',
    nameZh: '骑士誓言',
    stats: ['Knightly Vow'],
    statsZh: ['骑士誓言'],
  },
  'heroic tragedy:uhtred': {
    nameEn: 'Celestial Mathematics',
    nameZh: '星界算术',
    stats: [
      'While you have Unbroken Ward, your next non-channelling Attack you Use yourself breaks your Ward to gain Added Cold Damage equal to 15% of Ward',
    ],
    statsZh: [
      '拥有未破碎的结界时，你亲自使用的下一次非引导攻击会击碎结界，获得等同于 15% 结界的附加冰霜伤害',
    ],
  },
  'festering vengeance:tecrod': {
    nameEn: 'Overwhelming Hate',
    nameZh: '压倒性仇恨',
    stats: [
      '20% less maximum Life',
      'Increases and reductions to Maximum Life also apply to Maximum Rage at 20% Value',
    ],
    statsZh: [
      '最大生命总降 20%',
      '最大生命的提高与降低同样以 20% 效用作用于盛怒上限',
    ],
  },
  'extinguishing grasp:ulaman': {
    nameEn: 'Weighted Exchange',
    nameZh: '权重交换',
    stats: [
      'Take 15% more damage from Non-Critical Strikes',
      'Take 30% less damage from Critical Strikes',
    ],
    statsZh: [
      '承受非暴击伤害总增 15%',
      '承受暴击伤害总降 30%',
    ],
  },
  'baleful dominion:kurgal': {
    nameEn: 'Reconstructed Essence',
    nameZh: '重构精华',
    stats: ['Life Recoup also recovers Mana', '50% less recovery from Recoup'],
    statsZh: ['生命补偿同样回复魔力', '补偿提供的回复总降 50%'],
  },
  'destructive aspiration:amanamu': {
    nameEn: 'The Loyal Few',
    nameZh: '忠诚少数',
    stats: [
      'Minions take 10% less Damage while you have a Zombie',
      'Minions deal 10% more Damage while you have a Skeleton',
      'Minions gain 10% of Non-Chaos Damage as extra Chaos Damage while you have a Spectre',
      'Maximum number of raised Spectres, Skeletons and Zombies is 1',
    ],
    statsZh: [
      '拥有魔卫时，召唤生物承受伤害总降 10%',
      '拥有魔侍时，召唤生物造成伤害总增 10%',
      '拥有灵体时，召唤生物获得等同于 10% 非混沌伤害的额外混沌伤害',
      '魔卫、魔侍与灵体的召唤数量上限均为 1',
    ],
  },
};

const ABYSSAL_POE1_TYPES = new Set<TimelessJewelType>([
  'Festering Vengeance',
  'Extinguishing Grasp',
  'Baleful Dominion',
  'Destructive Aspiration',
  'Reclaimed Malevolence',
]);

const HAS_CJK_RE = /[\u3400-\u9fff]/;

/**
 * Complete Chinese localization catalog for PoE 1 Timeless Jewel replace-mode passive names
 * (Elegant Hubris 45 notables, Glorious Vanity 36 notables + 46 smalls, Militant Faith 15 notables,
 * Abyssal 4 ascendancy notables + attribute/stat passives, and Eternal/Templar/Kalguur smalls).
 */
export const POE1_TIMELESS_PASSIVE_NAME_ZH: Readonly<Record<string, string>> = {
  // Eternal Empire (Elegant Hubris) — all 45 notables + small
  'price of glory': '荣耀代价',
  'flawless execution': '完美处决',
  'brutal execution': '残酷处决',
  'eternal resilience': '永恒坚韧',
  'eternal fortitude': '永恒刚毅',
  'eternal dominance': '永恒统御',
  'eternal fervour': '永恒狂热',
  'eternal adaptiveness': '永恒适应',
  'eternal bloodlust': '永恒嗜血',
  'eternal subjugation': '永恒征服',
  'eternal separation': '永恒分离',
  'eternal exploitation': '永恒榨取',
  'rites of lunaris': '月影仪式',
  'rites of solaris': '日耀仪式',
  'virtue gem surgery': '古灵宝石手术',
  'rural life': '田园生活',
  'city walls': '城墙壁垒',
  'sceptre pinnacle': '神权之巅',
  'secret tunnels': '秘密通道',
  'purity rebel': '纯净反叛者',
  superiority: '优越感',
  'slum lord': '贫民窟领主',
  'axiom warden': '公理典狱官',
  'gemling inquisition': '宝石审讯',
  'gemling ambush': '宝石伏击',
  'night of a thousand ribbons': '千缎之夜',
  "bloody flowers' rebellion": '血花之乱',
  "chitus' heart": '切特斯之心',
  'gemling training': '宝石军团训练',
  "rigwald's might": '瑞佛之力',
  "geofri's end": '吉尔菲之终',
  "lioneye's focus": '狮眼之专注',
  "voll's coup": '福尔政变',
  "dialla's wit": '达拉之智',
  'discerning taste': '独到品味',
  'gleaming legion': '闪耀军团',
  'shadowy streets': '暗影街道',
  'crematorium worker': '火葬场工人',
  'street urchin': '街头顽童',
  'baleful augmentation': '祸害增幅',
  'with eyes open': '洞若观火',
  'robust diet': '强健饮食',
  'pooled resources': '汇集资源',
  laureate: '桂冠诗人',
  'war games': '战争演习',
  'freshly brewed': '新鲜酿造',

  // Vaal (Glorious Vanity) — all 36 notables + 46 smalls
  'ritual of immolation': '焚祭仪式',
  'revitalising flames': '焕生之焰',
  'flesh to flames': '血肉化焰',
  'ritual of stillness': '静谧仪式',
  'revitalising frost': '焕生之霜',
  'flesh to frost': '血肉化霜',
  'ritual of thunder': '雷鸣仪式',
  'revitalising lightning': '焕生之雷',
  'flesh to lightning': '血肉化雷',
  'ritual of might': '强权仪式',
  'revitalising winds': '焕生之风',
  'bloody savagery': '血腥野蛮',
  'ritual of shadows': '暗影仪式',
  'revitalising darkness': '焕生之暗',
  'thaumaturgical aptitude': '奇术天赋',
  hierarchy: '等级秩序',
  'exquisite pain': '极致痛楚',
  'ritual of flesh': '血肉仪式',
  'flesh worship': '血肉崇拜',
  'ritual of memory': '记忆仪式',
  'automaton studies': '魔像研习',
  'construct studies': '构装研习',
  'energy flow studies': '能量流动研习',
  'soul worship': '灵魂崇拜',
  'blood-quenched bulwark': '血淬壁垒',
  'thaumaturgical protection': '奇术防护',
  'jungle paths': '丛林小径',
  'temple paths': '神庙小径',
  'commanding presence': '统帅威仪',
  'ancient hex': '远古咒术',
  'cult of fire': '烈焰教派',
  'cult of ice': '寒冰教派',
  'cult of lightning': '闪电教派',
  'cult of chaos': '混沌教派',
  'might of the vaal': '瓦尔之力',
  'legacy of the vaal': '瓦尔遗产',

  // Templar (Militant Faith) — all 15 notables + small
  devotion: '奉献',
  'heated devotion': '炽热奉献',
  'calming devotion': '宁静奉献',
  'thundrous devotion': '雷霆奉献',
  'thoughts and prayers': '祈祷与思念',
  zealot: '狂热者',
  'enduring faith': '坚定信仰',
  'powerful faith': '强权信仰',
  'frenzied faith': '狂怒信仰',
  cloistered: '隐修',
  "martyr's might": '殉道者之力',
  'intolerance of sin': '嫉恶如仇',
  'smite the wicked': '惩戒邪恶',
  'smite the ignorant': '惩戒愚昧',
  'smite the heretical': '惩戒异端',

  // Kalguur (Heroic Tragedy) — small + all 24 official replacement notables
  ward: '结界',
  'warding flasks': '结界药剂',
  'starlight swig': '星光痛饮',
  'enduring sigil': '耐力符印',
  'powering sigil': '暴击符印',
  'frenzying sigil': '狂怒符印',
  'fortified ward': '护体结界',
  'elusive ward': '灵动结界',
  'crown of kalguur': '卡古兰之冠',
  'grip of kalguur': '卡古兰之握',
  'stride of kalguur': '卡古兰之步',
  'persisting drive': '恒久驱力',
  'shattered piercing': '碎裂穿透',
  'vengeful runes': '复仇符文',
  "mage's ward": '法师结界',
  "warrior's ward": '战士结界',
  'starborn birth': '星生降诞',
  'pure faith': '纯粹信仰',
  'magic faith': '奥术信仰',
  'guile faith': '灵巧信仰',
  'resolute faith': '坚定信仰',
  'starsoaked time': '星浸时光',
  'etched runes': '蚀刻符文',
  'cleansing runes': '净化符文',
  'regenerative runes': '再生符文',

  // Abyssal Ascendancy Notables
  'sanguine bargain': '鲜血交易',
  'ephemeral bolts': '转瞬飞矢',
  'from below': '来自深渊',
  'spiteful allies': '怨恨盟友',

  // Vaal / Abyssal common stat passive titles
  'fire damage': '火焰伤害',
  'cold damage': '冰霜伤害',
  'lightning damage': '闪电伤害',
  'physical damage': '物理伤害',
  'chaos damage': '混沌伤害',
  'minion damage': '召唤生物伤害',
  'attack damage': '攻击伤害',
  'spell damage': '法术伤害',
  'area damage': '范围伤害',
  'projectile damage': '投射物伤害',
  'damage over time': '持续伤害',
  'area of effect': '效果区域',
  'projectile speed': '投射物速度',
  'critical strike chance': '暴击率',
  'critical strike multiplier': '暴击伤害加成',
  'attack speed': '攻击速度',
  'cast speed': '施法速度',
  'movement speed': '移动速度',
  'chance to ignite': '点燃几率',
  'ignite chance': '点燃几率',
  'chance to freeze': '冰冻几率',
  'freeze chance': '冰冻几率',
  'chance to shock': '感电几率',
  'shock chance': '感电几率',
  duration: '持续时间',
  'skill duration': '技能持续时间',
  life: '生命',
  mana: '魔力',
  'life regeneration': '生命再生',
  'mana regeneration': '魔力再生',
  'energy shield regeneration': '能量护盾再生',
  'mana recoup': '魔力补偿',
  armour: '护甲',
  evasion: '闪避',
  'evasion rating': '闪避值',
  'energy shield': '能量护盾',
  block: '格挡',
  'attack block': '攻击格挡',
  'spell block': '法术格挡',
  'attack dodge': '攻击躲避',
  'spell dodge': '法术躲避',
  'aura effect': '光环效果',
  'curse effect': '诅咒效果',
  'fire resistance': '火焰抗性',
  'cold resistance': '冰霜抗性',
  'lightning resistance': '闪电抗性',
  'fire and cold resistance': '火焰与冰霜抗性',
  'fire and lightning resistance': '火焰与闪电抗性',
  'cold and lightning resistance': '冰霜与闪电抗性',
  'elemental resistance': '元素抗性',
  'chaos resistance': '混沌抗性',
  'avoid elemental ailments': '避免元素异常状态',
  'spell suppression': '法术伤害压制',
  strength: '力量',
  str: '力量',
  dexterity: '敏捷',
  dex: '敏捷',
  intelligence: '智慧',
  int: '智慧',
  'strength and dexterity': '力量与敏捷',
  'strength and intelligence': '力量与智慧',
  'dexterity and intelligence': '敏捷与智慧',
  attributes: '全属性',
  accuracy: '命中值',
  'impale effect': '穿刺效果',
  'cold ailment effect': '冰霜异常状态效果',
  'lightning ailment effect': '闪电异常状态效果',
  'blind chance': '致盲几率',
  'taunt chance': '嘲讽几率',
  'hinder chance': '阻碍几率',
  'minion blind chance': '召唤生物致盲几率',
  'minion taunt chance': '召唤生物嘲讽几率',
  'minion hinder chance': '召唤生物阻碍几率',
  'minion attack and cast speed': '召唤生物攻击与施法速度',
  'ignite avoidance': '避免点燃',
  'freeze avoidance': '避免冰冻',
  'shock avoidance': '避免感电',
  'poison avoidance': '避免中毒',
  'bleed avoidance': '避免流血',
  'stun avoidance': '避免晕眩',
  'vaal passive': '瓦尔替换天赋',
  'eternal notable': '永恒替换核心天赋',
};

function buildTreeNameZhIndex(tree: PassiveTreeData): Map<string, string> {
  const index = new Map<string, string>();
  for (const node of Object.values(tree.nodes)) {
    const en = node.name?.en?.trim().toLowerCase();
    const zh = node.name?.zh?.trim();
    if (en && zh && HAS_CJK_RE.test(zh) && !index.has(en)) {
      index.set(en, zh);
    }
  }
  return index;
}

const keystoneNamesZh = new Map(
  Object.values(POE1_CONQUEROR_KEYSTONES).map(({ nameEn, nameZh }) => [nameEn.toLowerCase(), nameZh]),
);

export function resolvePoe1TimelessPassiveNameZh(
  nameEn: string | undefined,
  treeNameIndex?: Map<string, string>,
): string | undefined {
  const trimmed = nameEn?.trim();
  // Addition descriptors identify LUT rows, never replacement passive names.
  if (!trimmed || /^(?:Notable \d+$|Add\s)/i.test(trimmed)) return undefined;
  if (HAS_CJK_RE.test(trimmed)) return trimmed;
  const key = trimmed.toLowerCase();
  const known = treeNameIndex?.get(key) ?? keystoneNamesZh.get(key) ?? POE1_TIMELESS_PASSIVE_NAME_ZH[key];
  if (known) return known;
  const localized = localizeStatLine(trimmed, 'zh-CN', 'poe1');
  if (HAS_CJK_RE.test(localized)) return localized;
  return `永恒替换天赋（${trimmed}）`;
}

function resolvePoe1ActiveTreeNodes(build: Build): Set<number> {
  const active = new Set<number>(build.tree.allocatedNodeIds);
  for (const cid of build.tree.clusterNodeIds ?? []) {
    active.add(cid);
  }
  return active;
}

function isPoe1AttributeTravelSmall(node: PassiveNode): boolean {
  if (node.kind !== 'small' || node.ascendancyId) return false;
  if (node.name.en.trim().toLowerCase() === 'attribute') return true;
  if (node.stats.length !== 1) return false;
  const cleaned = node.stats[0]!.replace(/\{[^}]*\}/g, '').trim();
  return /^\+(?:5|10) to (?:Strength|Dexterity|Intelligence|any Attribute)$/i.test(cleaned);
}

function getAllTreeNodesInRadius(
  socketNode: PassiveNode,
  tree: PassiveTreeData,
  radiusPx: number,
): PassiveNode[] {
  const rSq = radiusPx * radiusPx;
  const out: PassiveNode[] = [];
  for (const node of Object.values(tree.nodes)) {
    if (node.id === socketNode.id) continue;
    if (node.ascendancyId || node.kind === 'mastery' || node.kind === 'start' || node.kind === 'jewel') {
      continue;
    }
    const dx = node.x - socketNode.x;
    const dy = node.y - socketNode.y;
    if (dx * dx + dy * dy <= rSq) {
      out.push(node);
    }
  }
  return out;
}

/**
 * Returns the binary LUT shard filenames required to resolve all socketed PoE 1 Timeless Jewels
 * in `build` so the Canvas can preload them on demand.
 */
export function collectPoe1TimelessLutFilesForBuild(
  build: Build,
  tree: PassiveTreeData,
): string[] {
  const files = new Set<string>();
  const activeTreeNodes = resolvePoe1ActiveTreeNodes(build);
  const activeJewels = filterActiveHistoricJewels(resolveActiveSocketedJewels(build, tree, activeTreeNodes), build.game);
  for (const { nodeId: socketNodeId, jewel } of activeJewels) {
    if (!Number.isFinite(socketNodeId) || !tree.nodes[socketNodeId]) continue;
    const parsed = parseTimelessJewel(jewel, 'poe1');
    if (!parsed) continue;
    const jewelKey = POE1_JEWEL_TYPE_TO_KEY[parsed.jewelType];
    if (!jewelKey) continue;
    try {
      const resolved = resolveTimelessJewelLutFiles({
        jewelKey,
        socketNodeId,
        tree,
        classId: build.classId,
        allocatedNodeIds: build.tree.allocatedNodeIds,
        requireAllocatedPath: true,
      });
      for (const f of resolved) files.add(f);
    } catch {
      // Metadata not yet loaded; caller will re-run after loadOfficialTimelessJewels('poe1').
    }
  }
  return [...files];
}

/**
 * Resolves per-node PoE 1 Timeless Jewel transformation annotations (replacements & additions)
 * for every passive node within any ACTIVE socketed PoE 1 Timeless Jewel's area of influence.
 */
export function buildPoe1TimelessNodeAnnotations(
  build: Build,
  tree: PassiveTreeData,
): Map<number, TimelessNodeAnnotation> {
  const map = new Map<number, TimelessNodeAnnotation>();
  if (build.game !== 'poe1') return map;

  const activeTreeNodes = resolvePoe1ActiveTreeNodes(build);
  const activeJewels = filterActiveHistoricJewels(resolveActiveSocketedJewels(build, tree, activeTreeNodes), build.game);
  if (activeJewels.length === 0) return map;

  const timelessData = getTimelessJewelData('poe1');
  const lutLookup = timelessData
    ? createBinaryDatasetTimelessLutLookup(timelessData, getTimelessLutBuffer)
    : undefined;
  const allocatedSet = new Set<number>(build.tree.allocatedNodeIds);
  const treeNameIndex = buildTreeNameZhIndex(tree);

  for (const { nodeId: socketNodeId, jewel } of activeJewels) {
    const socketNode = tree.nodes[socketNodeId];
    if (!socketNode) continue;

    const parsed = parseTimelessJewel(jewel, 'poe1');
    if (!parsed) continue;

    const jewelNameZh = jewel.nameZh ?? POE1_TIMELESS_JEWEL_ZH[parsed.jewelType];
    const baseMeta = {
      jewelNodeId: socketNodeId,
      jewelName: jewel.name || parsed.jewelType,
      jewelNameZh,
      jewelType: parsed.jewelType,
      conqueror: parsed.conqueror,
      seed: parsed.seed,
    };

    const isAbyssal = ABYSSAL_POE1_TYPES.has(parsed.jewelType);
    const radiusPx = getJewelRadiusPx(parsed.radiusLabel, 'poe1', tree.version);
    const nodesInScope: PassiveNode[] = isAbyssal
      ? (
          lutLookup?.affectedNodes?.(
            parsed.jewelType,
            parsed.seed,
            socketNodeId,
            tree,
            allocatedSet,
            build.classId,
            build.ascendancyId,
            { requireAllocatedPath: true },
          ) ?? []
        )
          .map((id) => tree.nodes[id])
          .filter((n): n is PassiveNode => Boolean(n))
      : getAllTreeNodesInRadius(socketNode, tree, radiusPx);

    const ksKey = `${parsed.jewelType.toLowerCase()}:${parsed.conqueror.toLowerCase()}`;
    const localizedKs = POE1_CONQUEROR_KEYSTONES[ksKey];
    const runtimeSpec = getConquerorKeystoneSpec(parsed.jewelType, parsed.conqueror, 'poe1');
    const conquerorKs: Poe1ConquerorKeystoneInfo | undefined = runtimeSpec
      ? {
          nameEn: runtimeSpec.keystoneName,
          nameZh: localizedKs?.nameZh ?? resolvePoe1TimelessPassiveNameZh(runtimeSpec.keystoneName, treeNameIndex) ?? runtimeSpec.keystoneName,
          stats: [...runtimeSpec.descriptionLines],
          statsZh:
            localizedKs && localizedKs.stats.length === runtimeSpec.descriptionLines.length
              ? [...localizedKs.statsZh]
              : runtimeSpec.descriptionLines.map((line) => localizeStatLine(line, 'zh-CN', 'poe1')),
        }
      : localizedKs;

    for (const node of nodesInScope) {
      // 1. Keystones are always replaced by the Conqueror's Keystone
      if (node.kind === 'keystone' && conquerorKs) {
        map.set(node.id, {
          ...baseMeta,
          mode: 'replace',
          isKeystone: true,
          newNameEn: conquerorKs.nameEn,
          newNameZh: conquerorKs.nameZh,
          stats: [...conquerorKs.stats],
          statsZh: [...conquerorKs.statsZh],
        });
        continue;
      }

      const hit = lutLookup?.lookupNode?.(parsed.jewelType, parsed.seed, node.id, socketNodeId) ?? null;

      // These jewels normally replace the passive. Respect an explicit addition
      // from the lookup without promoting its internal descriptor to a title.
      if (hit?.mode === 'add' && (parsed.jewelType === 'Glorious Vanity' || parsed.jewelType === 'Elegant Hubris')) {
        if (hit.stats.length) map.set(node.id, { ...baseMeta, mode: 'add', stats: [...hit.stats] });
        continue;
      }

      if (parsed.jewelType === 'Glorious Vanity') {
        if (hit && hit.stats.length > 0) {
          const newNameEn = hit.name || 'Vaal Passive';
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn,
            newNameZh: resolvePoe1TimelessPassiveNameZh(newNameEn, treeNameIndex),
            stats: [...hit.stats],
          });
        } else {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: 'Conquered by the Vaal',
            newNameZh: '瓦尔征服天赋',
            stats: ['Replaced by Vaal passive (seed roll)'],
            statsZh: ['已由光彩夺目替换为瓦尔天赋词缀'],
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Elegant Hubris') {
        if (node.kind === 'small') {
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn: 'Commissioned Passive',
            newNameZh: '已失效小点',
            stats: ['Grants nothing'],
            statsZh: ['无任何效果（优雅的狂妄）'],
          });
        } else if (hit && hit.stats.length > 0) {
          const newNameEn = hit.name || 'Eternal Notable';
          map.set(node.id, {
            ...baseMeta,
            mode: 'replace',
            newNameEn,
            newNameZh: resolvePoe1TimelessPassiveNameZh(newNameEn, treeNameIndex),
            stats: [...hit.stats],
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Lethal Pride') {
        const added: string[] = [];
        if (node.kind === 'small') {
          added.push(isPoe1AttributeTravelSmall(node) ? '+2 to Strength' : '+4 to Strength');
        }
        if (hit && hit.stats.length > 0) {
          added.push(...hit.stats);
        }
        if (added.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: hit?.mode === 'replace' ? 'replace' : 'add',
            ...(hit?.mode === 'replace' && hit.name
              ? {
                  newNameEn: hit.name,
                  newNameZh: resolvePoe1TimelessPassiveNameZh(hit.name, treeNameIndex),
                }
              : {}),
            stats: added,
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Brutal Restraint') {
        const added: string[] = [];
        if (node.kind === 'small') {
          added.push(isPoe1AttributeTravelSmall(node) ? '+2 to Dexterity' : '+4 to Dexterity');
        }
        if (hit && hit.stats.length > 0) {
          added.push(...hit.stats);
        }
        if (added.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: hit?.mode === 'replace' ? 'replace' : 'add',
            ...(hit?.mode === 'replace' && hit.name
              ? {
                  newNameEn: hit.name,
                  newNameZh: resolvePoe1TimelessPassiveNameZh(hit.name, treeNameIndex),
                }
              : {}),
            stats: added,
          });
        }
        continue;
      }

      if (parsed.jewelType === 'Militant Faith') {
        if (node.kind === 'small') {
          if (isPoe1AttributeTravelSmall(node)) {
            map.set(node.id, {
              ...baseMeta,
              mode: 'replace',
              newNameEn: 'Devotion',
              newNameZh: '奉献',
              stats: ['+10 to Devotion', ...(hit?.stats ?? [])],
              statsZh: hit?.stats?.length ? undefined : ['+10 奉献'],
            });
          } else {
            const extra = hit?.stats ?? [];
            map.set(node.id, {
              ...baseMeta,
              mode: 'add',
              stats: ['+5 to Devotion', ...extra],
              statsZh: extra.length ? undefined : ['+5 奉献'],
            });
          }
        } else if (node.kind === 'notable') {
          if (hit && hit.stats.length > 0) {
            map.set(node.id, {
              ...baseMeta,
              mode: hit.mode,
              ...(hit.mode === 'replace' && hit.name
                ? {
                    newNameEn: hit.name,
                    newNameZh: resolvePoe1TimelessPassiveNameZh(hit.name, treeNameIndex),
                  }
                : {}),
              stats: [...hit.stats],
            });
          } else {
            map.set(node.id, {
              ...baseMeta,
              mode: 'add',
              stats: ['+10 to Devotion'],
              statsZh: ['+10 奉献'],
            });
          }
        }
        continue;
      }

      if (parsed.jewelType === 'Heroic Tragedy') {
        const added: string[] = [];
        if (node.kind === 'small') {
          added.push(isPoe1AttributeTravelSmall(node) ? '1% increased Ward' : '2% increased Ward');
        }
        if (hit && hit.stats.length > 0) {
          added.push(...hit.stats);
        }
        if (added.length > 0) {
          map.set(node.id, {
            ...baseMeta,
            mode: hit?.mode === 'replace' ? 'replace' : 'add',
            ...(hit?.mode === 'replace' && hit.name
              ? {
                  newNameEn: hit.name,
                  newNameZh: resolvePoe1TimelessPassiveNameZh(hit.name, treeNameIndex),
                }
              : {}),
            stats: added,
          });
        }
        continue;
      }

      if (isAbyssal && hit && hit.stats.length > 0) {
        map.set(node.id, {
          ...baseMeta,
          mode: hit.mode,
          ...(hit.mode === 'replace' && hit.name
            ? {
                newNameEn: hit.name,
                newNameZh: resolvePoe1TimelessPassiveNameZh(hit.name, treeNameIndex),
              }
            : {}),
          stats: [...hit.stats],
        });
      }
    }
  }

  return map;
}
