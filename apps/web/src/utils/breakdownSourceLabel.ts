import { formatCompactHitBound, POE2_SQUIRE_SLOTS } from '@webpob/core';
import type {
  Build,
  EquipmentSlotId,
  GameId,
  Locale,
  LocalizedText,
  ModType,
  PassiveTreeData,
} from '@webpob/core';
import {
  findGemByName,
  findSpectreCompanionEntry,
  getClassesForGame,
  getClusterNotable,
  getLocalizedBaseName,
  getLocalizedUniqueName,
  getUniquesForGame,
  resolveBaseItemName,
} from '@webpob/data';
import { getSlotLabel, localizeText, UI_MESSAGES, toTraditionalZh, uiText } from '@webpob/i18n';
import { localizeSkillPartLabel } from './combatControls';
import { resolveLocalizedItemDisplay } from './itemDisplayName';
import { lookupPoe2TimelessPassiveByName } from './poe2/poe2ConqueredNotables';
import { overrideLabel } from './poe1/tattooEditor';

export interface BreakdownSourceContext {
  build?: Build;
  tree?: PassiveTreeData;
  nodeNameMap?: ReadonlyMap<string, LocalizedText>;
}

export type BreakdownSourceCategory = 'gear' | 'tree' | 'skills' | 'auras' | 'config';

function hasDistinctTranslation(candidate: string | undefined, en: string): candidate is string {
  const trimmed = candidate?.trim();
  return Boolean(trimmed && trimmed.toLowerCase() !== en.trim().toLowerCase());
}

function mergeLocalizedNodeName(
  existing: LocalizedText | undefined,
  incoming: LocalizedText,
): LocalizedText {
  if (!existing) return incoming;
  const en = existing.en || incoming.en;
  const zh = hasDistinctTranslation(existing.zh, en)
    ? existing.zh
    : hasDistinctTranslation(incoming.zh, en)
      ? incoming.zh
      : existing.zh || incoming.zh || en;
  const zhTw = hasDistinctTranslation(existing.zhTw, en)
    ? existing.zhTw
    : hasDistinctTranslation(incoming.zhTw, en)
      ? incoming.zhTw
      : existing.zhTw ?? incoming.zhTw;
  return {
    en,
    zh,
    ...(zhTw ? { zhTw } : {}),
  };
}

/**
 * Builds an O(1) lowercase-English-name -> LocalizedText lookup map from a PassiveTreeData
 * so `CalcsTab` can localize `Tree: <name>`, `Ascendancy: <name>`, `Anoint: <name>`, etc.,
 * including PoE 2 `classOptions` and `variantEffects` names.
 */
export function buildPassiveNodeNameMap(tree?: PassiveTreeData | null): Map<string, LocalizedText> {
  const map = new Map<string, LocalizedText>();
  if (!tree) return map;
  const upsert = (entry: LocalizedText) => {
    const en = entry.en?.trim();
    if (!en) return;
    const key = en.toLowerCase();
    map.set(key, mergeLocalizedNodeName(map.get(key), entry));
  };
  for (const node of Object.values(tree.nodes)) {
    if (node.name?.en?.trim()) {
      upsert(node.name);
    }
    if (node.classOptions) {
      for (const opt of Object.values(node.classOptions)) {
        const optEn = opt.name?.trim();
        if (!optEn) continue;
        upsert({
          en: optEn,
          zh: opt.nameZh?.trim() || optEn,
          ...(opt.nameZhTw?.trim() ? { zhTw: opt.nameZhTw.trim() } : {}),
        });
      }
    }
    if (node.variantEffects) {
      for (const eff of node.variantEffects) {
        if (eff.name?.en?.trim()) {
          upsert(eff.name);
        }
      }
    }
  }
  return map;
}

/** Localizes ModType badges (`BASE` / `INC` / `MORE` / `OVERRIDE`) for Chinese UI. */
export function localizeBreakdownModType(type: ModType, locale: Locale): string {
  switch (type) {
    case 'BASE':
      return uiText(locale, '基础', 'BASE', '基礎');
    case 'INC':
      return uiText(locale, '提高', 'INC', '提高');
    case 'MORE':
      return uiText(locale, '总增', 'MORE', '更多');
    case 'OVERRIDE':
      return uiText(locale, '覆盖', 'OVERRIDE', '覆蓋');
    case 'FLAG':
      return uiText(locale, '效果', 'FLAG', '效果');
    default:
      return type;
  }
}

/** Classifies a raw calc provenance string into a high-level source bucket for filtering. */
export function classifyBreakdownSourceCategory(rawSource: string): BreakdownSourceCategory {
  const s = rawSource.trim();
  if (/^Minion equipment:/i.test(s)) return 'gear';
  if (/^(?:Monster Skill:|Minion Repeats\b)/i.test(s)) return 'skills';
  if (/^(?:Buff:|Minion:|Parent:|Monster:|Minion Attacks always hit\b|(?:Unholy|Chaotic) Might\b)/i.test(s)) return 'auras';
  if (
    /^(?:(?:Item|Socketed|Flask|PoE 2 Rune|Unique)\s*\(|Item \d+:|Graft\b|Squire\b|Weapon\b|Dual Wield|Main Hand|Off Hand|Unarmed Base|Necromantic Talisman|Unique:)/i.test(s) ||
    /^Support:.*\((?:Helmet|Body Armour|Gloves|Boots|Weapon\s+\d|Amulet|Ring\s+\d|Belt)\s+Lv\.\d+\)/i.test(s)
  ) {
    return 'gear';
  }
  if (
    /^(?:Tree:|Ascendancy:|Mastery:|Anoint:|(?:Timeless )?Keystone:|Cluster (?:Notable|Small)|(?:(?:Radius|Timeless|Threshold|Transcendent|Cluster) )?Jewel\b|Class:)/i.test(s)
  ) {
    return 'tree';
  }
  if (
    /^(?:Aura\/Buff:|Aura:|Curse:|PoE2 Curse Scaling\b|Mark:|Spectre:|Companion:|Animate Guardian:|Minion aura:|Party|Phantasmal Might|Righteous Fire)/i.test(s)
  ) {
    return 'auras';
  }
  if (/^(?:Support:|Support Buff:|Channel support:|Skill:|Skill Base |Fixed Skill Base|Trap Base |Mine Base |Mine Throw Count|Hollow Form |Trigger Rate:|Snipe|Channelled Snipe|Uptime Scaled)/i.test(s)) {
    return 'skills';
  }
  return 'config';
}

/** Numeric weight used to sort breakdown modifiers by impact within a type or overall. */
export function extractBreakdownSortValue(src: { type: ModType; value: number | string }): number {
  if (typeof src.value === 'number') {
    return Number.isFinite(src.value) ? Math.abs(src.value) : 0;
  }
  const str = String(src.value);
  // Handle multiplier strings like `×80% (→1.76 /s)` -> impact distance from 100%
  const multPctMatch = str.match(/^×(\d+(?:\.\d+)?)%/);
  if (multPctMatch) {
    return Math.abs(Number(multPctMatch[1]) - 100);
  }
  // Handle scaled range strings like `12–24 (→24–47)` -> prefer scaled right-hand average
  const arrowMatch = str.match(/→\s*([+-]?\d+(?:\.\d+)?)\s*[–-]\s*([+-]?\d+(?:\.\d+)?)/);
  if (arrowMatch) {
    return (Math.abs(Number(arrowMatch[1])) + Math.abs(Number(arrowMatch[2]))) / 2;
  }
  const rangeMatch = str.match(/([+-]?\d+(?:\.\d+)?)\s*[–-]\s*([+-]?\d+(?:\.\d+)?)/);
  if (rangeMatch) {
    return (Math.abs(Number(rangeMatch[1])) + Math.abs(Number(rangeMatch[2]))) / 2;
  }
  const firstNum = str.match(/[+-]?\d+(?:\.\d+)?/);
  return firstNum ? Math.abs(Number(firstNum[0])) : 0;
}

const KNOWN_SLOTS: readonly EquipmentSlotId[] = [
  'Head', 'Body', 'Arm', 'Leg', 'Arm 1', 'Arm 2', 'Leg 1', 'Leg 2',
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Weapon 1 Set 3',
  'Weapon 2 Set 3',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Ring 3',
  "Prospero's Coin 1",
  "Prospero's Coin 2",
  'Belt',
  'Graft 1',
  'Graft 2',
  'Flask 1',
  'Flask 2',
  'Flask 3',
  'Flask 4',
  'Flask 5',
  'Charm 1',
  'Charm 2',
  'Charm 3',
  'Charm 4',
  'Charm 5',
  'Charm 6',
  ...POE2_SQUIRE_SLOTS,
];

export type BreakdownJumpTarget =
  | { kind: 'tree'; nodeId?: number }
  | { kind: 'items'; slot?: EquipmentSlotId }
  | { kind: 'skills' }
  | { kind: 'config' };

const passiveIds = new WeakMap<PassiveTreeData, Map<string, number>>();

function passiveNodeId(tree: PassiveTreeData, name: string) {
  let ids = passiveIds.get(tree);
  if (!ids) {
    ids = new Map();
    for (const node of Object.values(tree.nodes)) {
      const key = node.name?.en?.trim().toLowerCase();
      if (key && !ids.has(key)) ids.set(key, node.id);
    }
    passiveIds.set(tree, ids);
  }
  return ids.get(name.toLowerCase());
}

export function resolveBreakdownSourceTarget(
  rawSource: string,
  nodeId?: number,
  context?: BreakdownSourceContext,
): BreakdownJumpTarget | null {
  if (nodeId != null) return { kind: 'tree', nodeId };
  const source = rawSource.trim();
  const socket = source.match(/^(?:(?:Radius|Timeless|Threshold|Transcendent) )?Jewel\s*\((\d+)\)/i);
  if (socket) {
    const id = Number(socket[1]);
    // Imported builds can reference a socket before their tree version is loaded.
    if (!context?.tree || context.tree.nodes[id] || context.build?.tree.socketedJewels?.[id]) {
      return { kind: 'tree', nodeId: id };
    }
    return { kind: 'tree' };
  }
  const match = source.match(/^(?:Item|Socketed|Flask|PoE 2 Rune|Unique|Jewel)\s*\(([^)]+)\)/i);
  if (match) {
    const token = match[1]!.trim();
    const slot = KNOWN_SLOTS.find(id => id === token);
    if (slot) return { kind: 'items', slot };
  }
  switch (classifyBreakdownSourceCategory(source)) {
    case 'gear': return { kind: 'items' };
    case 'skills':
    case 'auras': return { kind: 'skills' };
    case 'config':
      return /^(?:Config:|(?:Endurance|Frenzy|Power) Charges\b|Custom\b)/i.test(source) ? { kind: 'config' } : null;
    case 'tree': {
      const named = source.match(/^(?:Tree|Keystone|Timeless Keystone|Ascendancy|Anoint):\s*(.+)/i);
      if (named && context?.tree) {
        const name = named[1]!.replace(/\s*\([^)]*\)$/, '').trim();
        const id = passiveNodeId(context.tree, name);
        if (id != null) return { kind: 'tree', nodeId: id };
      }
      return { kind: 'tree' };
    }
  }
}

const DAMAGE_TYPE_TAG_LABELS: Record<string, [string, string, string]> = {
  physical: ['物理', 'Physical', '物理'],
  phys: ['物理', 'Phys', '物理'],
  fire: ['火焰', 'Fire', '火焰'],
  cold: ['冰霜', 'Cold', '冰冷'],
  lightning: ['闪电', 'Lightning', '閃電'],
  chaos: ['混沌', 'Chaos', '混沌'],
  ele: ['元素', 'Ele', '元素'],
  'non-chaos': ['非混沌', 'Non-Chaos', '非混沌'],
};

const POISON_QUALIFIER_LABELS: Record<string, [string, string, string]> = {
  'Poison Magnitude': ['中毒强度', 'Poison Magnitude', '中毒強度'],
  'Faster Poison': ['中毒加速', 'Faster Poison', '中毒加速'],
  'Enemy Taken': ['敌方承伤', 'Enemy Taken', '敵方承傷'],
};

function ownLabel<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

const ITEM_NAME_PROVENANCE_PREFIX_RE =
  /^(?:Item|Socketed|Flask|PoE 2 Rune|Unique) \([^)]+\):\s*|^(?:Unique|Animate Guardian|Guardian):\s*/;

const QUALIFIER_TAG_LABELS: Record<string, [string, string, string]> = {
  'strength requirements': ['力量需求', 'Strength Requirements', '力量需求'],
  'essence of virtue': ['美德精华', 'Essence of Virtue', '美德精髓'],
  'shield block override': ['盾牌格挡率覆盖', 'Shield Block Override', '盾牌格擋率覆蓋'],
  'projectile speed': ['投射物速度', 'Projectile Speed', '投射物速度'],
  'attack speed': ['攻击速度', 'Attack Speed', '攻擊速度'],
  'cast speed': ['施法速度', 'Cast Speed', '施放速度'],
  'minion damage': ['召唤物伤害', 'Minion Damage', '召喚物傷害'],
  'spell damage': ['法术伤害', 'Spell Damage', '法術傷害'],
  accuracy: ['命中值', 'Accuracy', '命中值'],
  evasion: ['闪避值', 'Evasion', '閃避值'],
  armour: ['护甲', 'Armour', '護甲'],
  'energy shield': ['能量护盾', 'Energy Shield', '能量護盾'],
  life: ['生命', 'Life', '生命'],
  mana: ['魔力', 'Mana', '魔力'],
};

const EXACT_PROVENANCE_LABELS: Record<string, [string, string, string?]> = {
  // Static calculator labels and catalog names used before game data is loaded.
  '100% conversion cap scale': ['按 100% 转化上限折算', '100% Conversion Cap Scale', '依 100% 轉化上限換算'],
  'absolution': ['赦罪', 'Absolution', '赦免'],
  'abyssal wasting': ['深渊损耗', 'Abyssal Wasting', '深淵耗損'],
  'acrobatics': ['移形换影', 'Acrobatics'],
  'additional projectiles': ['额外投射物', 'Additional Projectiles', '額外投射物'],
  'affliction charges': ['苦难球', 'Affliction Charges', '苦難球'],
  'ailment calculation mode': ['异常状态计算模式', 'Ailment Calculation Mode', '異常狀態計算模式'],
  'alchemist\'s genius': ['炼金术师的天才', 'Alchemist\'s Genius', '鍊金術師的天才'],
  'ambush': ['伏击', 'Ambush', '伏擊'],
  'ancestral boost': ['先祖加持', 'Ancestral Boost', '先祖加持'],
  'lunaris boost': ['月神加持', 'Lunaris Boost', '月神強化'],
  'ancestral cry': ['先祖战吼', 'Ancestral Cry', '先祖戰吼'],
  'ancestral warrior totem': ['先祖战士图腾', 'Ancestral Warrior Totem', '先祖戰士圖騰'],
  'ancestrally boosted attacks': ['受先祖加持的攻击', 'Ancestrally Boosted Attacks', '受先祖加持的攻擊'],
  'animated guardian': ['幻化守卫', 'Animated Guardian', '幻化守衛'],
  'arc': ['电弧', 'Arc', '電弧'],
  'arcane cloak': ['奥术斗篷', 'Arcane Cloak', '秘能披風'],
  'arcane surge': ['秘术增强', 'Arcane Surge', '秘能波動'],
  'armour': ['护甲', 'Armour', '護甲'],
  'armour es -> life': ['胸甲能量护盾 → 生命', 'Armour ES -> Life', '胸甲能量護盾 → 生命'],
  'aspect of solaris exposure effect': ['日耀之相的曝露效果', 'Aspect of Solaris exposure effect', '日耀之相的曝曬效果'],
  'aspect of the spider': ['蛛之势', 'Aspect of the Spider'],
  'attrition': ['持久鏖战', 'Attrition', '損耗'],
  'avatar of fire': ['火之化身', 'Avatar of Fire'],
  'average pulse damage': ['平均脉冲伤害', 'Average Pulse Damage', '平均脈衝傷害'],
  'barrage repeats': ['弹幕重复次数', 'Barrage Repeats', '彈幕重複次數'],
  'battlemage\'s cry': ['魔武战号', 'Battlemage\'s Cry', '戰法戰吼'],
  'bear trap': ['捕熊陷阱', 'Bear Trap', '捕熊陷阱'],
  'black scythe training': ['黑镰训练', 'Black Scythe Training', '黑鐮訓練'],
  'blind': ['致盲', 'Blind', '致盲'],
  'blood and sand': ['血与沙', 'Blood and Sand', '血腥沙戮'],
  'blood magic': ['祭血术', 'Blood Magic'],
  'blood stance': ['鲜血姿态', 'Blood Stance', '鮮血姿態'],
  'bloodwell': ['血井', 'Bloodwell', '鮮血之井'],
  'body armour': ['胸甲', 'Body Armour', '胸甲'],
  'bonechill': ['彻骨（辅）', 'Bonechill', '寒冰刺骨輔助'],
  'bow': ['弓', 'Bow', '弓'],
  'bring the battle': ['带来战斗', 'Bring the Battle', '帶來戰鬥'],
  'brittle ground': ['脆弱地面', 'Brittle Ground', '脆弱地面'],
  'cast on frostbolt': ['在寒冰弹上施放', 'Cast on Frostbolt', '在寒冰彈上施放'],
  'cast speed applies to projectile speed': ['施法速度也适用于投射物速度', 'Cast Speed Applies to Projectile Speed', '施放速度也套用至投射物速度'],
  'chance to rearm': ['重新布设几率', 'Chance To Rearm', '重新布設機率'],
  'chaos damage': ['混沌伤害', 'Chaos Damage', '混沌傷害'],
  'channelled snipe support': ['引导狙击（辅）', 'Channelled Snipe Support', '引導狙擊輔助'],
  'chaos resistance as energy shield': ['混沌抗性转为能量护盾', 'Chaos Resistance as Energy Shield', '混沌抗性轉為能量護盾'],
  'charge regulation': ['能量球调节', 'Charge Regulation', '充能調節'],
  'combat frenzy': ['战斗狂怒', 'Combat Frenzy', '戰鬥狂怒'],
  'cold damage': ['冰霜伤害', 'Cold Damage', '冰冷傷害'],
  'commander of darkness': ['黑暗统御者', 'Commander of Darkness'],
  'companion damage': ['伙伴伤害', 'Companion Damage', '盟友傷害'],
  'config': ['配置', 'Config', '配置'],
  'conquered': ['永恒征服', 'conquered', '永恆征服'],
  'corrupted items equipped': ['已装备的腐化物品', 'Corrupted Items Equipped', '已裝備的汙染物品'],
  'crave the slaughter': ['屠戮之欲', 'Crave the Slaughter'],
  'crimson power': ['腥红之力', 'Crimson Power'],
  'critical weakness': ['暴击弱点', 'Critical Weakness', '暴擊弱點'],
  'crushed': ['粉碎', 'Crushed', '粉碎'],
  'custom nearby scorch': ['自定义附近敌人的烧灼', 'Custom nearby Scorch', '自訂附近敵人的燒灼'],
  'damage': ['伤害', 'Damage', '傷害'],
  'dance with death': ['与亡共舞', 'Dance with Death', '和死共舞'],
  'dark whispers': ['黑暗低语', 'Dark Whispers', '黑暗低語'],
  'decay': ['朽坏', 'Decay', '朽壞'],
  'delirious': ['惊悸', 'Delirious', '譫妄'],
  'desecrated_override': ['深渊亵渎词缀', 'desecrated_override', '深淵褻瀆詞綴'],
  'distance ramp': ['距离衰减', 'Distance Ramp', '距離衰減'],
  'echoes of creation': ['创造回声', 'Echoes of Creation'],
  'eldritch battery': ['异能魔力', 'Eldritch Battery'],
  'elemental exposure on hit': ['击中时施加元素曝露', 'Elemental Exposure on Hit', '擊中時施加元素曝曬'],
  'elemental hit': ['元素打击', 'Elemental Hit', '元素打擊'],
  'elemental damage': ['元素伤害', 'Elemental Damage', '元素傷害'],
  'elemental invocation': ['元素祈求', 'Elemental Invocation', '元素祈願'],
  'empowered resistance inversion': ['强化的抗性反转', 'Empowered resistance inversion', '強化的抗性反轉'],
  'enduring legacy': ['不灭传承', 'Enduring Legacy', '傳承堅決'],
  'enemies you curse': ['被你诅咒的敌人', 'Enemies you Curse', '被你詛咒的敵人'],
  'energyshield': ['能量护盾', 'EnergyShield', '能量護盾'],
  'es -> ward': ['能量护盾 → 结界', 'ES -> Ward', '能量護盾 → 保護'],
  'evasion': ['闪避', 'Evasion', '閃避'],
  'eviscerate damage per strike': ['剔骨的每次打击伤害', 'Eviscerate damage per strike', '剔骨的每次打擊傷害'],
  'eviscerate strikes': ['剔骨的打击次数', 'Eviscerate Strikes', '剔骨的打擊次數'],
  'exerted attack damage': ['增助攻击伤害', 'Exerted Attack Damage'],
  'eye of winter': ['凛冬之眼', 'Eye of Winter', '凜冬之眼'],
  'far shot': ['狙击', 'Far Shot'],
  'feeding frenzy': ['狂噬（辅）', 'Feeding Frenzy', '豢養狂熱輔助'],
  'festering wounds': ['溃烂伤口', 'Festering Wounds'],
  'fire damage': ['火焰伤害', 'Fire Damage', '火焰傷害'],
  'fist of kalguur': ['卡古兰之拳', 'Fist Of Kalguur', '卡爾葛之拳'],
  'flesh and stone': ['血肉与岩石', 'Flesh and Stone', '血肉骸骨'],
  'freezing mark': ['冰冻印记', 'Freezing Mark', '冰凍印記'],
  'frost shield': ['冰霜护盾', 'Frost Shield', '寒霜護盾'],
  'full resonance': ['满共鸣', 'Full Resonance', '滿共鳴'],
  'general\'s cry': ['将军之吼', 'General\'s Cry', '將軍戰吼'],
  'ghost dance': ['幽灵舞步', 'Ghost Dance'],
  'herald of agony': ['苦痛之捷', 'Herald of Agony', '苦痛之捷'],
  'herald of ash': ['灰烬之捷', 'Herald of Ash', '灰燼之捷'],
  'herald of thunder': ['闪电之捷', 'Herald of Thunder', '閃電之捷'],
  'hits with both weapons': ['双持武器同时击中', 'Hits with both weapons', '雙持武器同時擊中'],
  'hollow form': ['虚空魅影', 'Hollow Form', '空無型態'],
  'hollow palm technique': ['空明之掌', 'Hollow Palm Technique', '空掌之術'],
  'inactive: !critinpast8sec': ['未生效：过去 8 秒内未暴击', 'Inactive: !CritInPast8Sec', '未生效：過去 8 秒內未暴擊'],
  'incision': ['创口', 'Incision', '切割'],
  'infernal cry': ['炼狱战吼', 'Infernal Cry', '煉獄戰吼'],
  'innervate': ['闪电支配（辅）', 'Innervate', '亢奮輔助'],
  'inspiring ally': ['协力振作', 'Inspiring Ally'],
  'intimidate effect': ['威吓效果', 'Intimidate Effect', '威嚇效果'],
  'intimidating cry': ['威吓战吼', 'Intimidating Cry', '威嚇戰吼'],
  'into the breach': ['投身裂隙', 'Into the Breach', '遁入裂痕'],
  'invert the rules': ['逆转规则（辅）', 'Invert the Rules', '規則逆反輔助'],
  'iron grip': ['钢铁之握', 'Iron Grip'],
  'iron will': ['钢铁意志', 'Iron Will'],
  'ironwood': ['铁木', 'Ironwood'],
  'kurgal\'s leash': ['古加尔的缰绳', 'Kurgal\'s Leash', '柯戈的繩索'],
  'lead me through grace...': ['降恩的指引', 'Lead me through Grace...'],
  'life': ['生命', 'Life', '生命'],
  'life cost conversion': ['生命消耗转化', 'Life Cost Conversion', '生命消耗轉化'],
  'lightning damage': ['闪电伤害', 'Lightning Damage', '閃電傷害'],
  'light of divinity': ['神圣启蒙', 'Light of Divinity'],
  'malediction': ['恶语术', 'Malediction', '惡言'],
  'mana': ['魔力', 'Mana', '魔力'],
  'mana -> armour': ['魔力 → 护甲', 'Mana -> Armour', '魔力 → 護甲'],
  'mana flare': ['魔力耀斑', 'Mana Flare', '魔力閃焰'],
  'mana flare current mana': ['魔力耀斑的当前魔力', 'Mana Flare current Mana', '魔力閃焰的當前魔力'],
  'mark the prey': ['标记猎物', 'Mark the Prey'],
  'maximum life increases and reductions applied to maximum rage': ['生命上限的提高与降低也适用于盛怒上限', 'Maximum Life increases and reductions applied to Maximum Rage', '最大生命的增加與減少也套用至最大盛怒'],
  'maximum mana applies to shock effect': ['魔力上限也适用于感电效果', 'Maximum Mana applies to Shock Effect', '最大魔力也套用至感電效果'],
  'melee': ['近战', 'Melee', '近戰'],
  'minion damage applies to player': ['召唤物伤害也适用于角色', 'Minion Damage Applies to Player', '召喚物傷害也套用至角色'],
  'mirage archer': ['幻影射手（辅）', 'Mirage Archer', '幻影射手輔助'],
  'mirage deadeye': ['蜃影神射', 'Mirage Deadeye'],
  'mortar cannon': ['迫击大炮', 'Mortar Cannon', '迫擊砲'],
  'multistrike': ['多重打击（辅）', 'Multistrike', '多重打擊輔助'],
  'necromancer': ['召唤师', 'Necromancer'],
  'nightblade': ['夜刃（辅）', 'Nightblade', '夜刃輔助'],
  'noxious strike': ['毒物打击', 'Noxious Strike', '毒物打擊'],
  'normalize exposure': ['校正曝露', 'Normalize Exposure', '校正曝曬'],
  'normalize main exposure': ['校正主技能曝露', 'Normalize Main Exposure', '校正主技能曝曬'],
  'oath of the maji': ['众神之誓', 'Oath of the Maji'],
  'offering support effect': ['奉献辅助效果', 'Offering support effect', '奉獻輔助效果'],
  'oil grenade': ['黏油榴弹', 'Oil Grenade', '燃油擲彈'],
  'oil grenade exposure': ['黏油榴弹的曝露', 'Oil Grenade Exposure', '燃油擲彈的曝曬'],
  'on hit': ['击中时', 'On Hit', '擊中時'],
  'overexertion': ['超能增助（辅）', 'Overexertion', '竭盡全力輔助'],
  'overwhelming presence': ['压迫气场', 'Overwhelming Presence', '壓倒性的存在'],
  'pact of ghorr': ['咕尔契约', 'Pact of Ghorr', '戈沃誓約'],
  'pain attunement': ['苦痛灵曲', 'Pain Attunement'],
  'parry debuff': ['招架减益', 'Parry Debuff', '招架減益'],
  'perfect strike': ['完美一击', 'Perfect Strike', '完美打擊'],
  'phase run': ['暗影迷踪', 'Phase Run', '暗影迷蹤'],
  'physical damage': ['物理伤害', 'Physical Damage', '物理傷害'],
  'pinnacle of power': ['力量巅峰', 'Pinnacle of Power', '力量巔峰'],
  'plague bearer': ['灾难使徒', 'Plague Bearer', '病疫之難'],
  'poe 2 intimidated scope': ['PoE 2 威吓适用范围', 'PoE 2 Intimidated scope', 'PoE 2 威嚇適用範圍'],
  'poe2 default': ['PoE 2 默认值', 'PoE2 default', 'PoE 2 預設值'],
  'point blank': ['零点射击', 'Point Blank'],
  'poison double damage chance': ['中毒造成双倍伤害的几率', 'Poison double damage chance', '中毒造成雙倍傷害的機率'],
  'polymath': ['博学者', 'Polymath'],
  'pounce active mark override adjustment': ['猛扑覆盖生效印记的调整', 'Pounce Active Mark Override Adjustment', '猛撲覆蓋生效印記的調整'],
  'power of purpose': ['意志之力', 'Power of Purpose', '意志之力'],
  'precise technique': ['技艺精湛', 'Precise Technique'],
  'precision': ['精准', 'Precision'],
  'presence': ['存在范围', 'Presence', '存在範圍'],
  'price of power': ['力量的代价', 'Price of Power'],
  'primal thunderbird': ['原始雷鸟', 'Primal Thunderbird', '原始雷鳥'],
  'profane ground': ['亵渎地面', 'Profane Ground', '褻瀆地面'],
  'quality enchant': ['品质附魔', 'Quality Enchant', '品質附魔'],
  'radiant faith': ['信念之辉', 'Radiant Faith'],
  'rallying cry': ['激励战吼', 'Rallying Cry', '激勵戰吼'],
  'repeat final damage': ['重复攻击的最终伤害', 'Repeat Final Damage', '重複攻擊的最終傷害'],
  'repeating explosives': ['连环炸药', 'Repeating Explosives'],
  'reserved life': ['保留的生命', 'Reserved Life', '保留的生命'],
  'resolute technique': ['坚毅之心', 'Resolute Technique'],
  'resonance': ['共鸣', 'Resonance', '共鳴'],
  'righteous fire of arcane devotion': ['尊法之正义之火', 'Righteous Fire of Arcane Devotion', '正義之火．秘能奉獻'],
  'righteous providence': ['正义之庭', 'Righteous Providence'],
  'ruthless': ['无情（辅）', 'Ruthless', '殘暴輔助'],
  'sand stance': ['沙尘姿态', 'Sand Stance', '沙塵姿態'],
  'satiated': ['饱食', 'Satiated', '飽食'],
  'scavenged plating': ['装甲回收', 'Scavenged Plating', '拾荒者護板'],
  'scavenged plating thorns scope': ['装甲回收的荆棘适用范围', 'Scavenged Plating Thorns scope', '拾荒者護板的荊棘適用範圍'],
  'scorching skitterbot': ['烧灼飞掠者', 'Scorching Skitterbot', '燒灼探測機獸'],
  'seismic cry': ['震地战吼', 'Seismic Cry', '裂地戰吼'],
  'self curse': ['自身诅咒', 'Self Curse', '自身詛咒'],
  'settling ash': ['沉降灰烬', 'Settling Ash'],
  'sigil of power': ['威能法印', 'Sigil of Power', '咒符之力'],
  'skeletal frost mage': ['魔侍冰霜法师', 'Skeletal Frost Mage', '骷髏霜寒法師'],
  'skill magnitude delta': ['技能效果强度差', 'Skill Magnitude Delta', '技能效果強度差'],
  'snipe': ['狙击', 'Snipe', '狙擊'],
  'speed': ['速度', 'Speed', '速度'],
  'spell block chance as energy shield': ['法术格挡几率转为能量护盾', 'Spell Block Chance as Energy Shield', '法術格擋機率轉為能量護盾'],
  'spell totem': ['法术图腾（辅）', 'Spell Totem', '法術圖騰輔助'],
  'spiritual aid': ['灵魂援助', 'Spiritual Aid'],
  'spiritual command': ['灵魂之令', 'Spiritual Command'],
  'staff mastery': ['长杖专精', 'Staff Mastery'],
  'staff socket scope': ['长杖插槽适用范围', 'Staff socket scope', '長杖插槽適用範圍'],
  'statue inherited rage': ['雕像继承的盛怒', 'Statue inherited Rage', '雕像繼承的盛怒'],
  'strength dedup': ['扣除重复的力量加成', 'Strength Dedup', '扣除重複的力量加成'],
  'stronger pulse damage': ['较强脉冲的伤害', 'Stronger Pulse Damage', '較強脈衝的傷害'],
  'summon skitterbots': ['召唤飞掠者', 'Summon Skitterbots', '召喚探測機獸'],
  'summon squire': ['召唤侍从', 'Summon Squire', '召喚侍從'],
  'transfiguration of body': ['肉体转化', 'Transfiguration of Body', '肉體轉化'],
  'transfiguration of soul': ['灵魂转化', 'Transfiguration of Soul', '靈魂轉化'],
  'triggered offerings affect you': ['触发的奉献也影响你', 'Triggered Offerings affect you', '觸發的奉獻也影響你'],
  'trinity': ['三位一体（辅）', 'Trinity', '三體輔助'],
  'uber pinnacle boss': ['终极巅峰首领', 'Uber Pinnacle Boss', '終極巔峰頭目'],
  'umbral well': ['幽影之井', 'Umbral Well'],
  'unbreakable': ['坚不可破', 'Unbreakable'],
  'unique': ['传奇物品', 'Unique', '傳奇物品'],
  'unique boss': ['传奇首领', 'Unique Boss', '傳奇頭目'],
  'unleash': ['释出（辅）', 'Unleash', '釋放輔助'],
  'unleash seal recovery': ['释出的封印回复', 'Unleash seal recovery', '釋放的封印回復'],
  'unstoppable hero': ['不败英雄', 'Unstoppable Hero'],
  'vaal discipline': ['瓦尔：纪律', 'Vaal Discipline', '瓦爾．紀律'],
  'vaal grace': ['瓦尔：优雅', 'Vaal Grace', '瓦爾．優雅'],
  'vaal haste': ['瓦尔：迅捷', 'Vaal Haste', '瓦爾．迅捷'],
  'vaal molten shell': ['瓦尔：熔岩护盾', 'Vaal Molten Shell', '瓦爾．熔岩護盾'],
  'vaal righteous fire': ['瓦尔：正义之火', 'Vaal Righteous Fire', '瓦爾．正義之火'],
  'vampiric boost': ['吸血强化', 'Vampiric Boost', '吸血強化'],
  'vengeful cry': ['复仇咆哮', 'Vengeful Cry', '復仇之嚎'],
  'warcry local timing': ['战吼自身时序', 'Warcry Local Timing', '戰吼自身時序'],
  'ward': ['结界', 'Ward', '保護'],
  'way of the mountain': ['高山之道', 'Way of the Mountain'],
  'wind serpent\'s fury': ['腾蛇之怒', 'Wind Serpent\'s Fury', '勁風蝮蛇之怒'],
  'wintertide brand': ['冬潮烙印', 'Wintertide Brand', '冬潮烙印'],
  'wintertide brand average multiplier': ['冬潮烙印的平均倍率', 'Wintertide Brand Average Multiplier', '冬潮烙印的平均倍率'],
  'withering presence': ['凋零姿态', 'Withering Presence'],
  'worthy foe': ['可敬的对手', 'Worthy Foe'],
  'skill: guard': ['主动技能: 护卫技能', 'Skill: Guard', '主動技能: 防衛技能'],
  'config: guard': ['配置: 护卫护盾', 'Config: Guard', '配置: 防衛護盾'],
  guard: ['护卫技能', 'Guard', '防衛技能'],
  'immortal call': ['不朽怒嚎', 'Immortal Call', '不朽怒嚎'],
  'wind dancer': ['风舞者', 'Wind Dancer', '風舞者'],
  'spell suppression': ['法术伤害压制', 'Spell Suppression', '法術傷害壓抑'],
  'ally damage transfer': ['友军分摊承伤', 'Ally Damage Transfer', '友軍分攤承傷'],
  'companion damage transfer': ['伙伴分摊承伤', 'Companion Damage Transfer', '夥伴分攤承傷'],
  'non-crit damage taken': ['非暴击承受伤害修正', 'Non-Crit Damage Taken', '非暴擊承受傷害修正'],
  'crit / non-crit taken': ['暴击 / 非暴击承伤修正', 'Crit / Non-Crit Taken', '暴擊 / 非暴擊承傷修正'],
  'config: player shocked': ['配置: 角色被感电', 'Config: Player Shocked', '配置: 角色被感電'],
  'config: vulnerability': ['配置: 脆弱诅咒', 'Config: Vulnerability', '配置: 脆弱詛咒'],
  'config: elemental weakness': ['配置: 元素要害诅咒', 'Config: Elemental Weakness', '配置: 元素要害詛咒'],
  'config: flammability': ['配置: 易燃诅咒', 'Config: Flammability', '配置: 易燃詛咒'],
  'config: frostbite': ['配置: 冻伤诅咒', 'Config: Frostbite', '配置: 凍傷詛咒'],
  'config: conductivity': ['配置: 导电诅咒', 'Config: Conductivity', '配置: 導電詛咒'],
  'config: despair': ['配置: 绝望诅咒', 'Config: Despair', '配置: 絕望詛咒'],
  'config: temporal chains': ['配置: 时空锁链诅咒', 'Config: Temporal Chains', '配置: 時空鎖鏈詛咒'],
  'config: map -max resistances': ['配置: 地图降低最大抗性', 'Config: Map -Max Resistances', '配置: 地圖降低最大抗性'],
  'campaign penalty': ['剧情抗性惩罚', 'Campaign Penalty', '章節抗性懲罰'],
  'endgame resistance penalty': ['剧情抗性惩罚', 'Endgame Resistance Penalty', '章節抗性懲罰'],
  'base max resistance': ['基础最大抗性', 'Base Max Resistance', '基礎最大抗性'],
  'shield base block': ['盾牌基础格挡', 'Shield Base Block', '盾牌基礎格擋'],
  'dual wield base block': ['双持基础格挡', 'Dual Wield Base Block', '雙持基礎格擋'],
  'base': ['基础值', 'Base', '基礎值'],
  fortify: ['护体', 'Fortify', '護體'],
  fortification: ['护体', 'Fortification', '護體'],
  'elemental equilibrium exposure': ['元素之相曝露', 'Elemental Equilibrium Exposure', '元素之相曝露'],
  'spell damage applies to attacks': ['法术伤害也适用于攻击', 'Spell Damage Applies to Attacks', '法術傷害也套用至攻擊'],
  'projectile speed applies to projectile damage': ['投射物速度也适用于投射物伤害', 'Projectile Speed Applies to Projectile Damage', '投射物速度也套用至投射物傷害'],
  'dual wielding (doubled)': ['双持（翻倍）', 'Dual Wielding (Doubled)', '雙持（加倍）'],
  'bear form': ['熊形态', 'Bear Form', '熊型態'],
  'wolf form': ['狼形态', 'Wolf Form', '狼型態'],
  'wyvern form': ['飞龙形态', 'Wyvern Form', '飛龍型態'],
  'empowered attacks': ['强化的攻击', 'Empowered Attacks', '強化的攻擊'],
  'boosted skills': ['加持的技能', 'Boosted Skills', '加持的技能'],
  "predator's mark": ['捕食者印记', "Predator's Mark", '掠食者印記'],
  'life after conversion': ['生命转化后的调整', 'Life After Conversion', '生命轉化後的調整'],
  'evasion after equipment modifiers': ['装备词缀调整的闪避', 'Evasion After Equipment Modifiers', '裝備詞綴調整的閃避'],
  'armour after equipment modifiers and conversion': ['装备词缀与转化调整的护甲', 'Armour After Equipment Modifiers and Conversion', '裝備詞綴與轉化調整的護甲'],
  'energy shield after equipment modifiers and conversion': ['装备词缀与转化调整的能量护盾', 'Energy Shield After Equipment Modifiers and Conversion', '裝備詞綴與轉化調整的能量護盾'],
  'damage multiplier rounding': ['伤害倍率舍入', 'Damage Multiplier Rounding', '傷害倍率四捨五入'],
  'alternating weapon speed': ['双持交替攻击速度', 'Alternating Weapon Speed', '雙持交替攻擊速度'],
  'added base time': ['额外基础时间', 'Added Base Time', '額外基礎時間'],
  'speed multiplier rounding': ['速度倍率舍入', 'Speed Multiplier Rounding', '速度倍率四捨五入'],
  'life recovery rate total': ['生命回复速率总计', 'Life Recovery Rate Total', '生命回復速率總計'],
  'es recovery rate total': ['能量护盾回复速率总计', 'ES Recovery Rate Total', '能量護盾回復速率總計'],
  'energy shield regeneration disabled': ['能量护盾再生已禁用', 'Energy Shield Regeneration Disabled', '能量護盾再生已停用'],
  'energy shield regeneration overflow and recovery': ['能量护盾额外回复与溢出转化', 'Energy Shield Regeneration Overflow and Recovery', '能量護盾額外回復與溢出轉化'],
  'energy shield recharge disabled': ['能量护盾充能已禁用', 'Energy Shield Recharge Disabled', '能量護盾充能已停用'],
  'eternal youth (redirected to life)': ['青春永驻（充能作用于生命）', 'Eternal Youth (Redirected to Life)', '青春永駐（充能套用至生命）'],
  'faster start divisor': ['充能提前修正除数', 'Faster Start Divisor', '充能提前修正除數'],
  'custom config': ['自定义配置', 'Custom Config', '自訂配置'],
  'custom modifiers': ['自定义词缀', 'Custom Modifiers', '自訂詞綴'],
  'campaign base spirit': ['剧情基础精魂', 'Campaign Base Spirit', '劇情基礎精魂'],
  'campaign quest bonus': ['剧情任务奖励', 'Campaign Quest Bonus', '劇情任務獎勵'],
  'consecrated ground': ['奉献地面', 'Consecrated Ground', '奉獻地面'],
  'dual wielding': ['双持加成', 'Dual Wielding', '雙持加成'],
  'exerted attacks': ['竭尽攻击', 'Exerted Attacks', '竭盡攻擊'],
  'greater shocking shrine': ['高级感电神殿', 'Greater Shocking Shrine', '高級感電神殿'],
  'life converted to armour': ['生命转为护甲', 'Life Converted to Armour', '生命轉為護甲'],
  'life converted to energy shield': ['生命转为能量护盾', 'Life Converted to Energy Shield', '生命轉為能量護盾'],
  'mana gained as armour': ['魔力额外获得护甲', 'Mana gained as Armour', '魔力額外獲得護甲'],
  impurity: ['不净', 'Impurity', '不淨'],
  'life cost added damage': ['生命消耗附加伤害', 'Life Cost Added Damage', '生命消耗附加傷害'],
  'lightningdamage from missing resistance': ['缺失抗性提供的闪电伤害', 'LightningDamage from Missing Resistance', '缺失抗性提供的閃電傷害'],
  'overcapped resistance penetration deduplication': ['超上限抗性穿透去重', 'Overcapped Resistance Penetration Deduplication', '超上限抗性穿透去重'],
  'transfiguration of mind': ['心灵升华', 'Transfiguration of Mind', '心靈昇華'],
  'inner conviction': ['内在信念', 'Inner Conviction', '內在信念'],
  'attribute stacking': ['属性堆叠', 'Attribute Stacking', '屬性堆疊'],
  'triggered skill': ['触发技能', 'Triggered Skill', '觸發技能'],
  'hollow focus': ['虚空凝聚', 'Hollow Focus', '空無凝聚'],
  'hollow resonance': ['虚空和鸣', 'Hollow Resonance', '空無共鳴'],
  'ring bonus scaler': ['戒指加成倍率', 'Ring Bonus Scaler', '戒指加成倍率'],
  'quiver effect': ['箭袋效果', 'Quiver Effect', '箭袋效果'],
  'amulet effect': ['项链效果', 'Amulet Effect', '項鍊效果'],
  'gloves effect': ['手套效果', 'Gloves Effect', '手套效果'],
  'boots effect': ['鞋履效果', 'Boots Effect', '鞋履效果'],
  'soul of the brine king': ['惊海之王之魂', 'Soul of the Brine King', '驚海之王之魂'],
  'soul of lunaris': ['月影女神之魂', 'Soul of Lunaris', '月影女神之魂'],
  'soul of solaris': ['日耀女神之魂', 'Soul of Solaris', '日耀女神之魂'],
  'soul of arakaali': ['暗影女皇之魂', 'Soul of Arakaali', '暗影女皇之魂'],
  'soul of abberath': ['艾贝拉斯之魂', 'Soul of Abberath', '艾貝拉斯之魂'],
  'soul of gruthkul': ['格鲁斯寇之魂', 'Soul of Gruthkul', '格魯斯寇之魂'],
  'soul of yugul': ['伊果之魂', 'Soul of Yugul', '伊果之魂'],
  'soul of shakari': ['沙卡丽之魂', 'Soul of Shakari', '沙卡麗之魂'],
  'soul of tukohama': ['图克哈玛之魂', 'Soul of Tukohama', '圖克哈瑪之魂'],
  'soul of ralakesh': ['芮勒盖许之魂', 'Soul of Ralakesh', '芮勒蓋許之魂'],
  'soul of garukhan': ['绝望之母之魂', 'Soul of Garukhan', '絕望之母之魂'],
  'soul of ryslatha': ['瑞斯拉萨之魂', 'Soul of Ryslatha', '瑞斯拉薩之魂'],
  'repeat per repeat damage': ['重复施法逐次增伤', 'Repeat Per Repeat Damage', '重複施法逐次增傷'],
  'scorched ground': ['焦灼地面', 'Scorched Ground', '焦灼地面'],
  'heavy armour': ['重甲', 'Heavy Armour', '重甲'],
  'unholy might': ['邪恶之力', 'Unholy Might', '邪惡之力'],
  'chaotic might': ['混沌之力', 'Chaotic Might', '混沌之力'],
  'minion configuration': ['召唤物配置', 'Minion Configuration', '召喚物配置'],
  'cast on critical': ['暴击时施放', 'Cast on Critical', '暴擊時施放'],
  'minion: ravenous swarm': ['召唤生物：饥渴虫群', 'Minion: Ravenous Swarm', '召喚物：飢餓蟲群'],
  'dancing dervish': ['狂舞德尔维希', 'Dancing Dervish', '狂舞德爾維希'],
  'minion: non-damaging command action': ['召唤生物：非伤害指令动作', 'Minion: Non-damaging command action', '召喚物：非傷害指令動作'],
  'minion: bonegolemmultiattack': ['召唤生物：骨魔连击', 'Minion: BoneGolemMultiAttack', '召喚物：骸骨魔像連擊'],
  'minion repeats (final)': ['召唤生物重复施放（终段）', 'Minion Repeats (Final)', '召喚物重複施放（最終）'],
  'speed is 0 /s (no attack or cast time)': ['速率为 0 /秒（无攻击或施法时间）', 'Speed is 0 /s (no attack or cast time)', '速率為 0 /秒（無攻擊或施法時間）'],
  'repeat damage': ['重复施放伤害', 'Repeat Damage', '重複施放傷害'],
  'final repeat': ['终段重复', 'Final Repeat', '最終重複'],
  'lucid dreaming': ['清明梦', 'Lucid Dreaming', '清晰夢境'],
  "styrn's mountain": ['斯泰恩的山岳', "Styrn's Mountain", '斯塔恩的山巔'],
  'minion repeats (average)': ['召唤物重复施放 (平均)', 'Minion Repeats (Average)', '召喚物重複施放 (平均)'],
  'minion repeats (poison)': ['召唤物重复施放 (中毒)', 'Minion Repeats (Poison)', '召喚物重複施放 (中毒)'],
  'minion attacks always hit': ['召唤物攻击必中', 'Minion Attacks always hit', '召喚物攻擊必中'],
  'buff: feeding frenzy': ['增益: 狂噬', 'Buff: Feeding Frenzy', '增益: 豢養狂熱'],
  'gigantic': ['巨型体型', 'Gigantic', '巨型體型'],
  'command skill cooldown recovery': ['号令技能冷却回复', 'Command skill cooldown recovery', '號令技能冷卻回復'],
  'non-damaging water bubble': ['无伤害水泡', 'Non-damaging water bubble', '無傷害水泡'],
  'non-damaging skill': ['无伤害技能', 'Non-damaging skill', '無傷害技能'],
  'command skill damage': ['号令技能伤害', 'Command skill damage', '號令技能傷害'],
  'main hand damage': ['主手武器附加伤害', 'Main Hand Damage', '主手武器附加傷害'],
  'allied spectre and beast damage fixup': ['友方灵体与野兽伤害修正', 'Allied Spectre and Beast damage fixup', '友方幽魂與野獸傷害修正'],
  'virtuous barrier': ['美德壁垒', 'Virtuous Barrier', '高尚禦盾'],
  'tattoo of the ramako archer': ['雷默科弓箭手纹身', 'Tattoo of the Ramako Archer', '雷默科弓箭手紋身'],
  'tattoo of the ramako scout': ['雷默科斥候纹身', 'Tattoo of the Ramako Scout', '雷默科斥候紋身'],
  'tattoo of the ramako shaman': ['雷默科萨满纹身', 'Tattoo of the Ramako Shaman', '雷默科薩滿紋身'],
  'tattoo of the rongokurai warrior': ['隆格库莱战士纹身', 'Tattoo of the Rongokurai Warrior', '隆格庫萊戰士紋身'],
  'tattoo of the kitava warrior': ['奇塔弗战士纹身', 'Tattoo of the Kitava Warrior', '奇塔弗戰士紋身'],
  'tattoo of the hinekora warrior': ['希娜蔻拉战士纹身', 'Tattoo of the Hinekora Warrior', '希娜蔻拉戰士紋身'],
  'tattoo of the hinekora storyteller': ['希娜蔻拉说书人纹身', 'Tattoo of the Hinekora Storyteller', '希娜蔻拉說書人紋身'],
  'runegraft of bellows': ['风箱符文嫁接', 'Runegraft of Bellows', '風箱符文嫁接'],
  'runegraft of blasphemy': ['亵渎符文嫁接', 'Runegraft of Blasphemy', '褻瀆符文嫁接'],
  'runegraft of connection': ['连接符文嫁接', 'Runegraft of Connection', '連結符文嫁接'],
  'runegraft of consecration': ['奉献符文嫁接', 'Runegraft of Consecration', '奉獻符文嫁接'],
  'runegraft of fury': ['愤怒符文嫁接', 'Runegraft of Fury', '憤怒符文嫁接'],
  'runegraft of gemcraft': ['宝石工艺符文嫁接', 'Runegraft of Gemcraft', '寶石工藝符文嫁接'],
  'runegraft of loyalty': ['忠诚符文嫁接', 'Runegraft of Loyalty', '忠誠符文嫁接'],
  'runegraft of quaffing': ['畅饮符文嫁接', 'Runegraft of Quaffing', '暢飲符文嫁接'],
  'runegraft of rallying': ['集结符文嫁接', 'Runegraft of Rallying', '集結符文嫁接'],
  'runegraft of refraction': ['折射符文嫁接', 'Runegraft of Refraction', '折射符文嫁接'],
  'runegraft of restitching': ['缝合符文嫁接', 'Runegraft of Restitching', '縫合符文嫁接'],
  'runegraft of resurgence': ['复苏符文嫁接', 'Runegraft of Resurgence', '復甦符文嫁接'],
  'runegraft of rotblood': ['腐血符文嫁接', 'Runegraft of Rotblood', '腐血符文嫁接'],
  'runegraft of stability': ['稳定符文嫁接', 'Runegraft of Stability', '穩定符文嫁接'],
  'runegraft of suffering': ['苦难符文嫁接', 'Runegraft of Suffering', '苦難符文嫁接'],
  'runegraft of time': ['时间符文嫁接', 'Runegraft of Time', '時間符文嫁接'],
  'runegraft of treachery': ['背叛符文嫁接', 'Runegraft of Treachery', '背叛符文嫁接'],
  'runegraft of the agile': ['敏捷符文嫁接', 'Runegraft of the Agile', '敏捷符文嫁接'],
  'runegraft of the angler': ['垂钓者符文嫁接', 'Runegraft of the Angler', '垂釣者符文嫁接'],
  'runegraft of the bound': ['束缚符文嫁接', 'Runegraft of the Bound', '束縛符文嫁接'],
  'runegraft of the combatant': ['斗士符文嫁接', 'Runegraft of the Combatant', '鬥士符文嫁接'],
  'runegraft of the fortress': ['堡垒符文嫁接', 'Runegraft of the Fortress', '堡壘符文嫁接'],
  'runegraft of the gauche': ['左手符文嫁接', 'Runegraft of the Gauche', '左手符文嫁接'],
  'runegraft of the imbued': ['灌注符文嫁接', 'Runegraft of the Imbued', '灌注符文嫁接'],
  'runegraft of the jeweller': ['珠宝匠符文嫁接', 'Runegraft of the Jeweller', '珠寶匠符文嫁接'],
  'runegraft of the novamark': ['新星印记符文嫁接', 'Runegraft of the Novamark', '新星印記符文嫁接'],
  'runegraft of the river': ['河流符文嫁接', 'Runegraft of the River', '河流符文嫁接'],
  'runegraft of the sinistral': ['左撇子符文嫁接', 'Runegraft of the Sinistral', '左撇子符文嫁接'],
  'runegraft of the soulwick': ['灵魂灯芯符文嫁接', 'Runegraft of the Soulwick', '靈魂燈芯符文嫁接'],
  'runegraft of the spellbound': ['法缚符文嫁接', 'Runegraft of the Spellbound', '法縛符文嫁接'],
  'runegraft of the warp': ['扭曲符文嫁接', 'Runegraft of the Warp', '扭曲符文嫁接'],
  'runegraft of the witchmark': ['女巫印记符文嫁接', 'Runegraft of the Witchmark', '女巫印記符文嫁接'],
  'force of darkness': ['黑暗之力', 'Force of Darkness', '黑暗之力'],
  'oak': ['欧克', 'Oak', '歐克'],
  'alira': ['阿莉亚', 'Alira', '阿莉亞'],
  'kraityn': ['克雷顿', 'Kraityn', '克雷頓'],
  'ingenuity': ['独创', 'Ingenuity', '獨創'],
  'exposure': ['曝露', 'Exposure', '曝曬'],
  'average repeat': ['平均重复', 'Average Repeat', '平均重複'],
  'average': ['平均', 'Average', '平均'],
  'low life': ['低血', 'Low Life', '低血'],
  'exerted': ['竭尽', 'Exerted', '竭盡'],
  'cannot gain spirit from equipment': ['无法从装备获得精魂', 'Cannot gain Spirit from Equipment', '無法從裝備獲得精魂'],
  'body armour energy shield': ['胸甲能量护盾', 'Body Armour Energy Shield', '胸甲能量護盾'],
  'helmet energy shield': ['头盔能量护盾', 'Helmet Energy Shield', '頭盔能量護盾'],
  'body armour evasion': ['胸甲闪避值', 'Body Armour Evasion', '胸甲閃避值'],
  'body armour doubled': ['胸甲防御翻倍', 'Body Armour doubled', '胸甲防禦翻倍'],
  'body armour -> ward': ['胸甲转为结界', 'Body Armour -> Ward', '胸甲轉為結界'],
  'life gained as extra runic ward': ['生命获得额外最大符文结界', 'Life Gained as Extra Runic Ward', '生命獲得額外最大符文結界'],
  'escape artist': ['逃脱大师', 'Escape Artist', '逃脫大師'],
  'es -> mana': ['能量护盾转为魔力', 'ES -> Mana', '能量護盾轉為魔力'],
  'taunted enemy': ['受嘲讽的敌人', 'Taunted Enemy', '受嘲諷的敵人'],
  'vulnerability on hit': ['击中时施加脆弱', 'Vulnerability on Hit', '擊中時施加脆弱'],
  'es': ['能量护盾', 'ES', '能量護盾'],
  'skill base projectile': ['技能基础投射物', 'Skill Base Projectile', '技能基礎投射物'],
  'weapon base crit chance': ['武器基础暴击率', 'Weapon Base Crit Chance', '武器基礎暴擊率'],
  'skill base crit chance': ['技能基础暴击率', 'Skill Base Crit Chance', '技能基礎暴擊率'],
  'weapon base damage': ['武器基础伤害', 'Weapon Base Damage', '武器基礎傷害'],
  'skill base damage': ['技能基础伤害', 'Skill Base Damage', '技能基礎傷害'],
  'unarmed base damage': ['空手基础伤害', 'Unarmed Base Damage', '空手基礎傷害'],
  'weapon / skill base aps': ['武器 / 技能基础攻速', 'Weapon / Skill Base APS', '武器 / 技能基礎攻速'],
  'weapon base aps': ['武器基础攻速', 'Weapon Base APS', '武器基礎攻速'],
  'weapon local attack speed': ['武器本地攻击速度', 'Weapon Local Attack Speed', '武器本地攻擊速度'],
  'dual wield base aps': ['双持武器基础攻速', 'Dual Wield Base APS', '雙持武器基礎攻速'],
  'fixed skill base aps': ['技能固定基础攻速', 'Fixed Skill Base APS', '技能固定基礎攻速'],
  'unarmed base aps': ['空手基础攻速', 'Unarmed Base APS', '空手基礎攻速'],
  'skill base attack rate': ['技能基础攻速', 'Skill Base Attack Rate', '技能基礎攻速'],
  'trap base throw rate': ['陷阱基础投掷速度', 'Trap Base Throw Rate', '陷阱基礎投擲速度'],
  'mine base throw rate': ['地雷基础投掷速度', 'Mine Base Throw Rate', '地雷基礎投擲速度'],
  'skill base cast rate': ['技能基础施法速度', 'Skill Base Cast Rate', '技能基礎施放速度'],
  'action speed total': ['行动速度总计', 'Action Speed Total', '行動速度總計'],
  'totem action speed total': ['图腾行动速度总计', 'Totem Action Speed Total', '圖騰行動速度總計'],
  'action speed floor': ['行动速度下限', 'Action Speed Floor', '行動速度下限'],
  'action speed cap': ['行动速度上限', 'Action Speed Cap', '行動速度上限'],
  'action speed frozen': ['行动速度归零', 'Action Speed Frozen', '行動速度歸零'],
  'speed multiplier reduced to 0%': ['速度倍率归零', 'Speed Multiplier Reduced to 0%', '速度倍率歸零'],
  'mjölner': ['雷锤', 'Mjölner', '雷錘'],
  mjolner: ['雷锤', 'Mjölner', '雷錘'],
  "cospri's malice": ['卡斯普里的怨恨', "Cospri's Malice", '卡斯普里的怨恨'],
  'meta trigger': ['元技能触发', 'Meta Trigger', '元技能觸發'],
  'temporal chains': ['时空锁链', 'Temporal Chains', '時空鎖鏈'],
  'temporal chains on self': ['自身时空锁链', 'Temporal Chains on Self', '自身時空鎖鏈'],
  'temporal chains cap': ['时空锁链上限', 'Temporal Chains Cap', '時空鎖鏈上限'],
  chill: ['冰缓', 'Chill', '冰緩'],
  'onslaught effect': ['猛攻效果', 'Onslaught Effect', '猛攻效果'],
  'acceleration shrine': ['加速神殿', 'Acceleration Shrine', '加速神殿'],
  'lesser acceleration shrine': ['次级加速神殿', 'Lesser Acceleration Shrine', '次級加速神殿'],
  'echoing shrine': ['回响神殿', 'Echoing Shrine', '迴響神殿'],
  'diamond shrine': ['钻石神殿', 'Diamond Shrine', '鑽石神殿'],
  'massive shrine': ['巨灵神殿', 'Massive Shrine', '巨靈神殿'],
  'lesser massive shrine': ['次级巨灵神殿', 'Lesser Massive Shrine', '次級巨靈神殿'],
  'brutal shrine': ['残暴神殿', 'Brutal Shrine', '殘暴神殿'],
  'lesser brutal shrine': ['次级残暴神殿', 'Lesser Brutal Shrine', '次級殘暴神殿'],
  'resonating shrine': ['共鸣神殿', 'Resonating Shrine', '共鳴神殿'],
  'impenetrable shrine': ['铁壁神殿', 'Impenetrable Shrine', '鐵壁神殿'],
  'lesser impenetrable shrine': ['次级铁壁神殿', 'Lesser Impenetrable Shrine', '次級鐵壁神殿'],
  'resistance shrine': ['抗性神殿', 'Resistance Shrine', '抗性神殿'],
  'lesser resistance shrine': ['次级抗性神殿', 'Lesser Resistance Shrine', '次級抗性神殿'],
  'cooldown cap': ['冷却上限', 'Cooldown Cap', '冷卻上限'],
  'crossbow reload cycle': ['战弩装填周期', 'Crossbow Reload Cycle', '十字弓裝填週期'],
  'instant skill': ['瞬发技能', 'Instant Skill', '瞬發技能'],
  'zero crossbow bolts': ['战弩弹药为 0', 'Zero Crossbow Bolts', '十字弓彈藥為 0'],
  'no attack / cast time': ['无攻击 / 施法时间', 'No Attack / Cast Time', '無攻擊 / 施放時間'],
  'no triggering skill found': ['未找到触发技能', 'No Triggering Skill Found', '未找到觸發技能'],
  'insufficient maximum energy': ['最大能量不足', 'Insufficient Maximum Energy', '最大能量不足'],
  'no socketed energy payload': ['插槽内没有消耗能量的技能', 'No Socketed Energy Payload', '插槽內沒有消耗能量的技能'],
  'zero energy generated': ['未获得能量', 'Zero Energy Generated', '未獲得能量'],
  'hollow form channel base': ['虚空魅影引导基础速率', 'Hollow Form Channel Base', '空無型態引導基礎速率'],
  'action speed (tailwind / boots)': [
    '行动速度（顺风 / 鞋履）',
    'Action Speed (Tailwind / Boots)',
    '行動速度（順風 / 鞋子）',
  ],
  'custom mod': ['自定义词缀', 'Custom Mod', '自訂詞綴'],
  'custom mods': ['自定义词缀', 'Custom Mods', '自訂詞綴'],
  'character base': ['角色基础', 'Character Base', '角色基礎'],
  'dual wield': ['双持加成', 'Dual Wield', '雙持加成'],
  'main hand': ['主手武器', 'Main Hand', '主手武器'],
  'off hand': ['副手', 'Off Hand', '副手'],
  'phantasmal might': ['幻影之力', 'Phantasmal Might', '幻影之力'],
  'mass frenzy': ['群体狂怒', 'Mass Frenzy', '群體狂怒'],
  'mass power': ['群体暴击', 'Mass Power', '群體暴擊'],
  'snow cloak': ['雪幕', 'Snow Cloak', '雪幕'],
  'empowering howl': ['强化嚎叫', 'Empowering Howl', '強化嚎叫'],
  screech: ['尖啸曝露', 'Screech', '尖嘯曝露'],
  'lucky lightning': ['闪电击中幸运', 'Lucky Lightning', '閃電擊中幸運'],
  'haste aura': ['迅捷光环', 'Haste Aura', '迅捷光環'],
  'fierce presence': ['凶猛威势', 'Fierce Presence', '兇猛威勢'],
  'pack hunter': ['群猎本能', 'Pack Hunter', '群獵本能'],
  'elemental ward': ['元素庇护', 'Elemental Ward', '元素庇護'],
  shock: ['感电', 'Shock', '感電'],
  'enemy shock': ['感电', 'Enemy Shock', '感電'],
  intimidate: ['威吓', 'Intimidate', '威嚇'],
  intimidated: ['威吓', 'Intimidated', '威嚇'],
  unnerve: ['惊恐', 'Unnerve', '驚恐'],
  unnerved: ['惊恐', 'Unnerved', '驚恐'],
  'covered in ash': ['灰烬缠身', 'Covered in Ash', '灰燼纏身'],
  'covered in frost': ['冰霜缠身', 'Covered in Frost', '冰霜纏身'],
  brittle: ['脆骨', 'Brittle', '脆骨'],
  scorch: ['烧灼', 'Scorch', '燒灼'],
  scorched: ['烧灼', 'Scorched', '燒灼'],
  sap: ['精疲力尽', 'Sap', '精疲力竭'],
  sapped: ['精疲力尽', 'Sapped', '精疲力竭'],
  wither: ['凋零', 'Wither', '凋零'],
  withered: ['凋零', 'Withered', '凋零'],
  'fire exposure': ['火焰曝露', 'Fire Exposure', '火焰曝露'],
  'cold exposure': ['冰霜曝露', 'Cold Exposure', '冰冷曝露'],
  'lightning exposure': ['闪电曝露', 'Lightning Exposure', '閃電曝露'],
  'elemental exposure': ['元素曝露', 'Elemental Exposure', '元素曝露'],
  onslaught: ['猛攻', 'Onslaught', '猛攻'],
  tailwind: ['顺风', 'Tailwind', '順風'],
  elusive: ['灵巧', 'Elusive', '靈巧'],
  adrenaline: ['肾上腺素', 'Adrenaline', '腎上腺素'],
  rage: ['盛怒', 'Rage', '盛怒'],
  berserk: ['狂战', 'Berserk', '狂戰'],
  'elemental overload': ['元素超载', 'Elemental Overload', '元素超載'],
  omniscience: ['全知', 'Omniscience', '全知'],
  'crystallised omniscience': ['结晶全知', 'Crystallised Omniscience', '結晶全知'],
  'power charge': ['暴击球', 'Power Charge', '暴擊球'],
  'frenzy charge': ['狂怒球', 'Frenzy Charge', '狂怒球'],
  'endurance charge': ['耐力球', 'Endurance Charge', '耐力球'],
  'ally accuracy': ['友军命中加成', 'Ally Accuracy', '友軍命中加成'],
  'feathered fletching (projectile speed)': [
    '投射物速度转弓类伤害',
    'Feathered Fletching (Projectile Speed)',
    '投射物速度轉弓類傷害',
  ],
  'feathered fletching': ['羽毛箭矢', 'Feathered Fletching', '羽毛箭矢'],
  'influence helmet (-9% fire res)': ['势力头盔（-9% 火焰抗性）', 'Influence Helmet (-9% Fire Res)', '勢力頭盔（-9% 火焰抗性）'],
  'influence helmet (-9% cold res)': ['势力头盔（-9% 冰霜抗性）', 'Influence Helmet (-9% Cold Res)', '勢力頭盔（-9% 冰冷抗性）'],
  'influence helmet (-9% lightning res)': ['势力头盔（-9% 闪电抗性）', 'Influence Helmet (-9% Lightning Res)', '勢力頭盔（-9% 閃電抗性）'],
  'influence helmet (-9% chaos res)': ['势力头盔（-9% 混沌抗性）', 'Influence Helmet (-9% Chaos Res)', '勢力頭盔（-9% 混沌抗性）'],
  'intimidate gloves': ['威吓手套', 'Intimidate Gloves', '威嚇手套'],
  'unnerve gloves': ['惊恐手套', 'Unnerve Gloves', '驚恐手套'],
  'eldritch gloves': ['古灵手套', 'Eldritch Gloves', '古靈手套'],
  'profane decay': ['亵渎腐朽', 'Profane Decay', '褻瀆腐朽'],
  'enemy always has decay': ['敌人始终处于腐朽状态', 'Enemy always has Decay', '敵人始終處於腐朽狀態'],
  'decay inflicted': ['施加腐朽', 'Decay Inflicted', '施加腐朽'],
  'no decay inflicted': ['未施加腐朽', 'No Decay Inflicted', '未施加腐朽'],
  'fully broken armour': ['完全破甲', 'Fully Broken Armour', '完全破甲'],
  'soul eater': ['噬魂者', 'Soul Eater', '噬魂者'],
  'shield block override': ['盾牌格挡率覆盖', 'Shield Block Override', '盾牌格擋率覆蓋'],
  'determined survivor': ['坚毅求存', 'Determined Survivor', '堅毅求存'],
  'the scales of justice': ['正义之鳞', 'The Scales of Justice', '正義之鱗'],
  'unholy trinity': ['不洁三体（辅）', 'Unholy Trinity', '不潔三體輔助'],
  'shock effect': ['感电效果', 'Shock Effect', '感電效果'],
  'skill maximum shock effect': ['技能最大感电效果', 'Skill maximum shock effect', '技能最大感電效果'],
  'pinnacle boss': ['巅峰首领', 'Pinnacle Boss', '巔峰頭目'],
  'map boss': ['地图首领', 'Map Boss', '地圖頭目'],
  jewel: ['珠宝', 'Jewel', '珠寶'],
  'skittering stone': ['飞掠石', 'Skittering Stone', '飛掠之石'],
  'guardian turtle': ['守护之龟', 'Guardian Turtle', '守護之龜'],
  'minions gain added resistances from player': [
    '召唤生物获得角色抗性加成',
    'Minions gain added Resistances from player',
    '召喚物獲得角色抗性加成',
  ],
  'hulking form': ['雄伟英姿', 'Hulking Form', '雄偉英姿'],
  'weeping wounds': ['泣血创伤', 'Weeping Wounds', '泣血創傷'],
  'mana burn': ['魔力燃烧', 'Mana Burn', '魔力燃燒'],
  pin: ['定身', 'Pin', '定身'],
  'focus effect': ['法器效果', 'Focus Effect', '法器效果'],
  'thaumaturgical infusion': ['奇术灌注', 'Thaumaturgical Infusion', '奇術灌注'],
  'silver flask': ['真银药剂', 'Silver Flask', '真銀藥劑'],
};

const ITEM_SOURCE_LABELS: Record<string, [string, string, string?]> = {
  'enmity\'s embrace': ['敌意的怀抱', 'Enmity\'s Embrace'],
  'faithguard': ['信仰守卫', 'Faithguard'],
  'grand spectrum': ['聚光之石', 'Grand Spectrum', '巨光譜'],
  'kalandra\'s touch': ['卡兰德之触', 'Kalandra\'s Touch'],
  'lioneye\'s fall': ['狮眼的陨落', 'Lioneye\'s Fall'],
  'melding of the flesh': ['血肉融合', 'Melding of the Flesh'],
  'might of the meek': ['温柔之力', 'Might of the Meek'],
  'nightgrip': ['暗夜之握', 'Nightgrip'],
  'ralakesh\'s impatience': ['拉克斯的渴望', 'Ralakesh\'s Impatience'],
  'replica heatshiver': ['寒焰【仿品】', 'Replica Heatshiver'],
  'split personality': ['人格分裂', 'Split Personality'],
  'the apostate': ['破弃信仰', 'The Apostate'],
  'the iron fortress': ['钢铁要塞', 'The Iron Fortress'],
  'the light of meaning': ['意义的光辉', 'The Light of Meaning'],
  'the untouched soul': ['不动之魂', 'The Untouched Soul'],
  'warrior\'s tale': ['战士的史诗', 'Warrior\'s Tale'],
  'wilma\'s requital': ['威尔玛的报偿', 'Wilma\'s Requital'],
  'ynda\'s stand': ['茵达的坚守', 'Ynda\'s Stand'],
};

const PREFIX_PROVENANCE_LABELS: ReadonlyArray<[string, [string, string, string]]> = [
  ['Support: ', ['辅助宝石', 'Support', '輔助寶石']],
  ['Support Buff: ', ['辅助增益', 'Support Buff', '輔助增益']],
  ['Channel support: ', ['引导辅助', 'Channel Support', '引導輔助']],
  ['Skill Base Attack Speed: ', ['技能攻击速度效用', 'Skill Base Attack Speed', '技能攻擊速度效用']],
  ['Trigger Rate: ', ['触发频率', 'Trigger Rate', '觸發頻率']],
  ['Skill: ', ['主动技能', 'Skill', '主動技能']],
  ['Tree: ', ['天赋', 'Tree', '天賦']],
  ['Mastery: ', ['专精', 'Mastery', '專精']],
  ['Ascendancy: ', ['升华', 'Ascendancy', '昇華']],
  ['Keystone: ', ['核心天赋', 'Keystone', '核心天賦']],
  ['Class: ', ['职业', 'Class', '職業']],
  ['Anoint: ', ['涂油', 'Anoint', '塗油']],
  ['Config: ', ['配置', 'Config', '配置']],
  ['Bandit: ', ['盗贼奖励', 'Bandit', '盜賊獎勵']],
  ['Guardian: ', ['守卫', 'Guardian', '守衛']],
  ['Pantheon: ', ['万神殿', 'Pantheon', '萬神殿']],
  ['Unique: ', ['传奇机制', 'Unique', '傳奇機制']],
  ['Aura/Buff: ', ['光环/增益', 'Aura/Buff', '光環/增益']],
  ['Aura: ', ['光环', 'Aura', '光環']],
  ['Curse: ', ['诅咒', 'Curse', '詛咒']],
  ['Mark: ', ['印记', 'Mark', '印記']],
  ['Spectre: ', ['灵体', 'Spectre', '幽魂']],
  ['Companion: ', ['伙伴', 'Companion', '盟友']],
  ['Animate Guardian: ', ['幻化守卫', 'Animate Guardian', '幻化守衛']],
  ['Minion aura: ', ['召唤物光环', 'Minion Aura', '召喚物光環']],
  ['Minion equipment: ', ['召唤物装备', 'Minion equipment', '召喚物裝備']],
  ['Minion: ', ['召唤物', 'Minion', '召喚物']],
  ['Parent: ', ['角色继承', 'Parent', '角色繼承']],
  ['Monster: ', ['怪物特性', 'Monster', '怪物特性']],
  ['Monster Skill: ', ['怪物技能', 'Monster Skill', '怪物技能']],
  ['Buff: ', ['增益', 'Buff', '增益']],
  ['Debuff: ', ['减益', 'Debuff', '減益']],
  ['Warcry: ', ['战吼', 'Warcry', '戰吼']],
  ['Warcry Quality: ', ['战吼品质', 'Warcry Quality', '戰吼品質']],
  ['Meta: ', ['元技能', 'Meta', '元技能']],
  ['Elemental Relic: ', ['元素圣物', 'Elemental Relic', '元素聖物']],
  ['Minion keystone: ', ['召唤物核心天赋', 'Minion keystone', '召喚物核心天賦']],
  ['Lightning Mastery: ', ['闪电专精', 'Lightning Mastery', '閃電專精']],
  ["Prospero's Coin: ", ['普洛斯彼罗的硬币', "Prospero's Coin", '普洛斯彼羅的硬幣']],
  ['Item: ', ['装备', 'Item', '裝備']],
  ['Custom Mod: ', ['自定义词缀', 'Custom Mod', '自訂詞綴']],
];

const gemSourceSuffixes: Record<string, [string, string, string]> = {
  'alternate quality': ['的替代品质效果', ' alternate quality', '的替代品質效果'],
  quality: ['的品质效果', ' Quality', '的品質效果'],
  buff: ['的增益', ' Buff', '的增益'],
  'ailment multiplier': ['的异常状态倍率', ' Ailment Multiplier', '的異常狀態倍率'],
  'dot multiplier': ['的持续伤害倍率', ' DoT Multiplier', '的持續傷害倍率'],
  'stage/skill multiplier': ['的阶段／技能倍率', ' Stage/Skill Multiplier', '的階段／技能倍率'],
};

const countedQualifiers: Record<string, [string, string, string]> = {
  'remaining chains': ['次剩余连锁', 'Remaining Chains', '次剩餘連鎖'],
  'elemental ailments': ['种元素异常状态', 'Elemental Ailments', '種元素異常狀態'],
  stages: ['阶段', 'Stages', '階段'],
  stacks: ['层', 'Stacks', '層'],
  webs: ['层蛛网', 'Webs', '層蛛網'],
  virulence: ['层剧毒', 'Virulence', '層劇毒'],
  withered: ['层凋零', 'Withered', '層凋零'],
  fleshrend: ['层撕裂血肉', 'Fleshrend', '層撕裂血肉'],
  warcries: ['次战吼', 'Warcries', '次戰吼'],
  'exerting warcries': ['个增助战吼', 'Exerting Warcries', '個增助戰吼'],
  fortification: ['层护体', 'Fortification', '層護體'],
  masteries: ['项专精', 'Masteries', '項專精'],
  allies: ['名友军', 'Allies', '名友軍'],
  rage: ['盛怒', 'Rage', '盛怒'],
  devotion: ['奉献', 'Devotion', '奉獻'],
  'power charges': ['暴击球', 'Power Charges', '暴擊球'],
  shock: ['感电', 'Shock', '感電'],
};

const tattooTribes: Record<string, [string, string, string?]> = {
  arohongui: ['阿罗红古伊', 'Arohongui'],
  rongokurai: ['隆格库莱', 'Rongokurai'],
  ngamahu: ['努葛玛呼', 'Ngamahu', '拿馬乎'],
  kitava: ['奇塔弗', 'Kitava'],
  ramako: ['雷默科', 'Ramako'],
  hinekora: ['希娜蔻拉', 'Hinekora'],
  tasalio: ['塔萨里奥', 'Tasalio'],
  tukohama: ['图克哈玛', 'Tukohama'],
  valako: ['瓦拉库', 'Valako'],
  makanui: ['玛卡努伊', 'Makanui'],
  maata: ['玛塔', 'Maata'],
  tuahu: ['图阿胡', 'Tuahu'],
};

function localizeTattooName(name: string, locale: Locale): string {
  const exact = ownLabel(EXACT_PROVENANCE_LABELS, name.toLowerCase());
  if (exact) return uiText(locale, ...exact);
  const editorLabel = overrideLabel({ name, stats: [] }, locale);
  if (editorLabel !== name) return editorLabel;
  const numbered = name.match(/^(Tattoo|Node) (\d+)$/);
  if (numbered) {
    const label = numbered[1] === 'Tattoo' ? uiText(locale, '纹身', 'Tattoo', '紋身') : uiText(locale, '天赋', 'Node', '天賦');
    return `${label} ${numbered[2]}`;
  }
  const journey = name.match(/^Journey Tattoo of the (Body|Mind|Soul)$/);
  if (journey) {
    const themes = { Body: '肉体', Mind: '心灵', Soul: '灵魂' };
    const theme = themes[journey[1] as keyof typeof themes];
    return uiText(locale, `${theme}旅程纹身`, name, `${toTraditionalZh(theme)}旅程紋身`);
  }
  return name;
}

function localizeProvenanceQualifier(
  text: string,
  locale: Locale,
  game?: GameId,
  context?: BreakdownSourceContext,
): string | undefined {
  const key = text.toLowerCase();
  const quality = key.match(/^q(\d+)$/);
  if (quality) return uiText(locale, '品质', 'Quality', '品質') + ' ' + quality[1] + '%';
  if (key === 'bonechill') return uiText(locale, '彻骨', text, '刺骨');
  if (key === 'rallying icon') {
    return game === 'poe2'
      ? uiText(locale, '奋发的偶像', text, '奮發的偶像')
      : uiText(locale, '集结之兆', text, '集結之兆');
  }
  const exact = ownLabel(QUALIFIER_TAG_LABELS, key) ??
    ownLabel(EXACT_PROVENANCE_LABELS, key) ??
    ownLabel(ITEM_SOURCE_LABELS, key);
  if (exact) return uiText(locale, ...exact);
  const allocates = text.match(/^Allocates\s+(.+)$/i);
  if (allocates) {
    const node = localizePassiveNodeName(allocates[1]!.trim(), locale, context);
    return uiText(locale, `分配 ${node}`, text, `配置 ${node}`);
  }
  if (context) {
    const passiveLoc = localizePassiveNodeName(text, locale, context);
    if (passiveLoc !== text) return passiveLoc;
  }

  if (/^(?:Lv\.\d+|[+-]?\d+(?:\.\d+)?%|×?\d+)$/.test(text)) return text;
  if (key === 'second form lv/qual') return uiText(locale, '第二形态等级／品质', text, '第二型態等級／品質');
  const counted = text.match(/^(>=)?(\d+(?:\.\d+)?%?) (.+)$/);
  if (counted) {
    const [, minimum, value, unit] = counted;
    const label = ownLabel(countedQualifiers, unit!.toLowerCase());
    if (label) return `${minimum ? '≥' : ''}${value} ${uiText(locale, ...label)}`;

    const tattoos = unit!.match(/^(.+) Tattoos$/);
    if (tattoos) {
      const tribe = ownLabel(tattooTribes, tattoos[1]!.toLowerCase());
      if (tribe || tattoos[1] === 'Total') {
        return tribe
          ? uiText(locale, `${value} 个${tribe[0]}纹身`, text, `${value} 個${uiText(locale, ...tribe)}紋身`)
          : uiText(locale, `共 ${value} 个纹身`, text, `共 ${value} 個紋身`);
      }
    }
    const tattoo = localizeTattooName(unit!, locale);
    if (tattoo !== unit) return `${value} ${tattoo}`;
  }
  const auraEffect = text.match(/^(.+) Aura Effect$/);
  if (auraEffect) {
    const aura = localizeGemNameIfKnown(auraEffect[1]!, locale, game);
    return uiText(locale, `${aura}的光环效果`, text, `${aura}的光環效果`);
  }
  const levelRage = text.match(/^(Lv\.\d+), >=(\d+) Rage$/);
  if (levelRage) return `${levelRage[1]}，≥${levelRage[2]} 盛怒`;
  const rageEffect = text.match(/^Rage Effect (\+\d+(?:\.\d+)?%)$/);
  if (rageEffect) return `盛怒效果 ${rageEffect[1]}`;
  const allies = text.match(/^Exerted, (\d+) Allies$/);
  if (allies) return uiText(locale, `受增助，${allies[1]} 名友军`, text, `受增助，${allies[1]} 名友軍`);
  const emptySockets = text.match(/^Empty (Red|Green|Blue|White) Sockets$/);
  if (emptySockets) {
    const colors = { Red: '红', Green: '绿', Blue: '蓝', White: '白' };
    const color = colors[emptySockets[1] as keyof typeof colors];
    return uiText(locale, `空的${color}色插槽`, text, `空的${toTraditionalZh(color)}色插槽`);
  }
  return undefined;
}

function stripPoe2Markup(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2');
}

function localizeSlotName(slot: string, locale: Locale): string {
  if (KNOWN_SLOTS.includes(slot as EquipmentSlotId)) {
    return getSlotLabel(locale, slot as EquipmentSlotId);
  }
  if (slot.toLowerCase() === 'focus') return uiText(locale, '法器', 'Focus', '法器');
  if (slot.toLowerCase() === 'shield') return uiText(locale, '盾牌', 'Shield', '盾牌');
  const extraSlot = slot.match(/^(Quiver|Arm)(?: (\d+))?$/);
  if (extraSlot) {
    const label = extraSlot[1] === 'Quiver' ? uiText(locale, '箭袋', 'Quiver', '箭袋') : uiText(locale, '手臂', 'Arm', '手臂');
    return extraSlot[2] ? `${label} ${extraSlot[2]}` : label;
  }
  const mAbyss = slot.match(/^(.+?)\s+Abyssal Socket\s+(\d+)$/i);
  if (mAbyss) {
    const baseSlot = localizeSlotName(mAbyss[1]!.trim(), locale);
    return uiText(
      locale,
      `${baseSlot} 深渊插槽 ${mAbyss[2]}`,
      slot,
      `${baseSlot} 深淵插槽 ${mAbyss[2]}`,
    );
  }
  return slot;
}

function localizeAttrName(attr: string, locale: Locale): string {
  const lower = attr.toLowerCase();
  if (lower === 'strength') return uiText(locale, '力量', 'Strength', '力量');
  if (lower === 'dexterity') return uiText(locale, '敏捷', 'Dexterity', '敏捷');
  if (lower === 'intelligence') return uiText(locale, '智慧', 'Intelligence', '智慧');
  return attr;
}

function localizeGemNameIfKnown(rawName: string, locale: Locale, game?: GameId): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  const order: GameId[] = game === 'poe2' ? ['poe2', 'poe1'] : ['poe1', 'poe2'];
  const lookup = (candidate: string): string | null => {
    const normalized = candidate.replace(/([a-z])([A-Z])/g, '$1 $2');
    const support = normalized.replace(/ Support$/i, '');
    const alias = support === normalized ? `${normalized} Support` : support;
    for (const g of order) {
      for (const name of [normalized, alias]) {
        const hit = findGemByName(g, name);
        const label = hit && localizeText(hit.name, locale);
        if (hit && label && (locale === 'en' || hasDistinctTranslation(label, hit.name.en))) return label;
      }
    }
    if (candidate.toLowerCase() === 'viper strike') {
      return game === 'poe2'
        ? uiText(locale, '蝮蛇打击', 'Viper Strike', '毒蛇打擊')
        : uiText(locale, '毒蛇打击', 'Viper Strike', '毒蛇打擊');
    }
    const exact = ownLabel(EXACT_PROVENANCE_LABELS, candidate.toLowerCase()) ??
      ownLabel(EXACT_PROVENANCE_LABELS, support.toLowerCase());
    return exact ? uiText(locale, ...exact) : null;
  };
  const direct = lookup(trimmed);
  if (direct) return direct;

  const withSuffix = trimmed.match(/^(.+?) (alternate quality|quality|Buff|Ailment Multiplier|DoT Multiplier|Stage\/Skill Multiplier)$/i);
  if (withSuffix) {
    const base = lookup(withSuffix[1]!);
    const suffix = ownLabel(gemSourceSuffixes, withSuffix[2]!.toLowerCase());
    if (base && suffix) return `${base}${uiText(locale, ...suffix)}`;
  }

  const mDecorated = trimmed.match(/^(.+?)\s*\((.+)\)$/);
  if (mDecorated) {
    const baseName = mDecorated[1]!.trim();
    const baseHit = lookup(baseName);
    if (baseHit) {
      const note = mDecorated[2]!.trim();
      const def = order.map(g => findGemByName(g, baseName)).find(Boolean);
      const part = def?.parts?.find(p => p.name === note);
      const label = localizeProvenanceQualifier(note, locale, game) ??
        (def && part ? localizeSkillPartLabel(def, part, locale) : lookup(note) ?? note);
      return `${baseHit} (${label})`;
    }
  }
  return rawName;
}

function lookupUniqueWithTwFallback(name: string, locale: Locale, game: GameId): string {
  const direct = getLocalizedUniqueName(name, locale, game);
  if (direct !== name) return direct;
  if (locale === 'zh-TW') {
    const cn = getLocalizedUniqueName(name, 'zh-CN', game);
    if (cn !== name) return toTraditionalZh(cn);
  }
  return name;
}

function lookupBaseWithTwFallback(name: string, locale: Locale, game: GameId): string {
  const direct = getLocalizedBaseName(name, locale, game);
  if (direct !== name) return direct;
  if (locale === 'zh-TW') {
    const cn = getLocalizedBaseName(name, 'zh-CN', game);
    if (cn !== name) return toTraditionalZh(cn);
  }
  return name;
}

// Imported planner names can be metadata IDs. The compact catalog has no ID field,
// so use an unambiguous base match only and otherwise show the base itself.
function plannerUniqueLabel(id: string, locale: Locale, context?: BreakdownSourceContext): string {
  const item = Object.values(context?.build?.items ?? {}).find(entry => entry.name.trim() === id);
  const base = item?.baseName.trim();
  if (base && !/^FourUnique/i.test(base)) {
    const matches = getUniquesForGame('poe2').filter(entry => entry.b === base && !/^FourUnique/i.test(entry.en));
    if (matches.length === 1) {
      const unique = matches[0]!;
      const name = lookupUniqueWithTwFallback(unique.en, locale, 'poe2');
      if (locale === 'en' || name !== unique.en) return name;
    }
    const localized = lookupBaseWithTwFallback(base, locale, 'poe2');
    if (locale === 'en' || localized !== base) return localized;
    if (item?.baseNameZh) return uiText(locale, item.baseNameZh, base);
  }
  return uiText(locale, '传奇物品', 'Unique Item', '傳奇物品');
}

export function localizeItemNameIfKnown(
  rawName: string,
  locale: Locale,
  game?: GameId,
  slot?: string,
  context?: BreakdownSourceContext,
): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  const effectiveGame: GameId = game ?? context?.build?.game ?? 'poe1';

  if (trimmed === 'New Item') return uiText(locale, '自定义物品', trimmed, '自訂物品');
  if (trimmed === 'Militant Faith') return uiText(locale, '军团的信仰', trimmed, '軍團的信仰');

  if (/^FourUnique\w+$/i.test(trimmed)) return plannerUniqueLabel(trimmed, locale, context);

  // Handle Kalandra's Touch reflected ring provenance (`Kalandra's Touch → Item` or `Kalandra's Touch (Reflected ...)`)
  const mReflectedArrow = trimmed.match(/^(.+?)\s*→\s*(.+)$/);
  if (mReflectedArrow) {
    const left = localizeItemNameIfKnown(mReflectedArrow[1]!, locale, effectiveGame, slot, context);
    const oppositeSlot = slot === 'Ring 1' ? 'Ring 2' : slot === 'Ring 2' ? 'Ring 1' : undefined;
    const right = localizeItemNameIfKnown(mReflectedArrow[2]!, locale, effectiveGame, oppositeSlot, context);
    return `${left} → ${right}`;
  }
  const mReflectedParen = trimmed.match(/^(.+?)\s*\(Reflected\s+(.+)\)$/i);
  if (mReflectedParen) {
    const left = localizeItemNameIfKnown(mReflectedParen[1]!, locale, effectiveGame, slot, context);
    const oppositeSlot = slot === 'Ring 1' ? 'Ring 2' : slot === 'Ring 2' ? 'Ring 1' : undefined;
    const right = localizeItemNameIfKnown(mReflectedParen[2]!, locale, effectiveGame, oppositeSlot, context);
    return `${left} (${uiText(locale, '映射', 'Reflected', '映射')} ${right})`;
  }

  // Handle Watcher's Eye / aura-tagged jewel names (`Watcher's Eye (Precision)`)
  const mParenTag = trimmed.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (mParenTag) {
    const basePart = mParenTag[1]!.trim();
    const tagPart = mParenTag[2]!.trim();
    const qualifier = localizeProvenanceQualifier(tagPart, locale, effectiveGame);
    const locBase = qualifier
      ? localizeItemNameIfKnown(basePart, locale, effectiveGame, slot, context)
      : lookupUniqueWithTwFallback(basePart, locale, effectiveGame);
    if (locBase !== basePart) {
      const locTag = qualifier ?? localizeGemNameIfKnown(tagPart, locale, effectiveGame);
      return `${locBase} (${locTag})`;
    }
  }

  // Resolve generic `Item` placeholder using the actual equipped item in `context.build`
  if (trimmed === 'Item' && slot && context?.build) {
    const eqId = context.build.equipped[slot as EquipmentSlotId];
    const eqItem = eqId ? context.build.items[eqId] : undefined;
    if (eqItem) {
      const disp = resolveLocalizedItemDisplay(eqItem, locale, effectiveGame);
      if (disp.listTitle && disp.listTitle !== 'Item') return disp.listTitle;
      if (disp.displayBase && disp.displayBase !== 'Item') return disp.displayBase;
    }
  }

  // Try official unique dictionary, Foulborn/3.30 PoE 1 item overrides, then base item dictionary
  if (effectiveGame === 'poe1' && locale !== 'en') {
    if (trimmed.startsWith('Foulborn ')) {
      const base = trimmed.slice('Foulborn '.length);
      const localized = lookupUniqueWithTwFallback(base, locale, effectiveGame);
      if (localized !== base) return uiText(locale, '秽生', 'Foulborn ', '穢生') + localized;
    }
    const wickerManBases: Record<string, [string, string]> = {
      'Bound By Destiny': ['命运束缚', '命運束縛'],
      "Skeletal Warrior's Leg": ['骷髅战士之腿', '骷髏戰士之腿'],
      "Skeletal Archer's Arm": ['骷髅弓手之臂', '骷髏弓手之臂'],
      "Witch's Head": ['女巫之首', '女巫之首'],
      "Searing Exarch's Descry": ['炽灼圣王之察', '熾灼聖王之察'],
      'Solar Shield': ['日耀之盾', '日耀之盾'],
      'Infected Leg': ['感染之腿', '感染之腿'],
      'Infected Arm': ['感染之臂', '感染之臂'],
      'Infested Torso': ['寄生之躯', '寄生之軀'],
    };
    const directWicker = wickerManBases[trimmed];
    if (directWicker) return uiText(locale, directWicker[0], trimmed, directWicker[1]);
    if (trimmed.startsWith('Greater ')) {
      const inner = trimmed.slice('Greater '.length);
      const innerWicker = wickerManBases[inner];
      if (innerWicker) return uiText(locale, `高阶${innerWicker[0]}`, trimmed, `高階${innerWicker[1]}`);
    }
  }
  const uniqueHit = lookupUniqueWithTwFallback(trimmed, locale, effectiveGame);
  if (uniqueHit !== trimmed) return uniqueHit;
  if (trimmed === 'Eternal Damnation') return uiText(locale, '永恒诅咒', trimmed, '永恆詛咒');
  const timeless = timelessNames.get(trimmed);
  if (timeless?.startsWith('timeless.jewel.')) return UI_MESSAGES[locale][timeless];
  const baseHit = lookupBaseWithTwFallback(trimmed, locale, effectiveGame);
  if (baseHit !== trimmed) return baseHit;

  const exact = ownLabel(ITEM_SOURCE_LABELS, trimmed.toLowerCase());
  if (exact && locale !== 'en') return uiText(locale, ...exact);

  // Match by equipped item in build when exact name matches an item in `build.items`
  if (slot && context?.build) {
    const eqId = context.build.equipped[slot as EquipmentSlotId];
    const eqItem = eqId ? context.build.items[eqId] : undefined;
    if (eqItem && eqItem.name.trim() === trimmed) {
      const disp = resolveLocalizedItemDisplay(eqItem, locale, effectiveGame);
      if (disp.listTitle && disp.listTitle !== trimmed) return disp.listTitle;
    }
  }

  // Resolve magic flask/charm/item names carrying English prefixes/suffixes
  // (e.g. `Analyst's Stone Charm of the Verdant`, `Impairing Ultimate Life Flask of the Verdant`)
  if (locale !== 'en') {
    const resolvedBase = resolveBaseItemName(trimmed, effectiveGame);
    if (
      resolvedBase &&
      (slot !== undefined ||
        resolvedBase.includes(' ') ||
        /(?:'s\s|\bof\s+(?:the\s+)?)/i.test(trimmed))
    ) {
      const resolvedHit = lookupBaseWithTwFallback(resolvedBase, locale, effectiveGame);
      if (resolvedHit !== resolvedBase) return resolvedHit;
    }
  }

  return trimmed;
}

export function localizePassiveNodeName(
  rawName: string,
  locale: Locale,
  context?: BreakdownSourceContext,
): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  const lower = trimmed.toLowerCase();
  const fromMap = context?.nodeNameMap?.get(lower);
  if (fromMap) return localizeText(fromMap, locale);
  if (context?.tree) {
    let matched: LocalizedText | undefined;
    for (const node of Object.values(context.tree.nodes)) {
      if (node.name?.en?.trim().toLowerCase() === lower) {
        matched = mergeLocalizedNodeName(matched, node.name);
      }
      if (node.classOptions) {
        for (const opt of Object.values(node.classOptions)) {
          if (opt.name?.trim().toLowerCase() === lower) {
            matched = mergeLocalizedNodeName(matched, {
              en: opt.name.trim(),
              zh: opt.nameZh?.trim() || opt.name.trim(),
              ...(opt.nameZhTw?.trim() ? { zhTw: opt.nameZhTw.trim() } : {}),
            });
          }
        }
      }
      if (node.variantEffects) {
        for (const eff of node.variantEffects) {
          if (eff.name?.en?.trim().toLowerCase() === lower) {
            matched = mergeLocalizedNodeName(matched, eff.name);
          }
        }
      }
    }
    if (matched) return localizeText(matched, locale);
  }
  if (context?.build?.game === 'poe2') {
    const conquered = lookupPoe2TimelessPassiveByName(trimmed);
    if (conquered) return uiText(locale, conquered.zhCn, conquered.en, conquered.zhTw);
  }
  const clusterHit = getClusterNotable(trimmed);
  if (clusterHit) {
    return localizeText(
      { en: clusterHit.en, zh: clusterHit.zh ?? clusterHit.en, ...(clusterHit.zhTw ? { zhTw: clusterHit.zhTw } : {}) },
      locale,
    );
  }
  const exactPassive = ownLabel(EXACT_PROVENANCE_LABELS, lower);
  if (exactPassive) return uiText(locale, ...exactPassive);
  return rawName;
}

function cleanTreeStatDisplay(text: string): string {
  return stripPoe2Markup(
    text
      .replace(/^\{[^}]+\}\s*/g, '')
      .replace(/\{[^}]+\}/g, '')
      .replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1'),
  ).trim();
}

function normalizeTreeStatForMatch(text: string): string {
  return cleanTreeStatDisplay(text).replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Localizes a passive tree stat line in `zh-CN` / `zh-TW` directly from the loaded
 * `PassiveTreeData`'s official `statsZh` / `statsZhTw` arrays (including `classOptions`,
 * `variantEffects`, and `masteryEffects`), handling wrapped multiline lines and split fragments.
 */
export function localizeTreeStatLine(
  tree: PassiveTreeData | undefined,
  sourceName: string,
  rawStatText: string,
  locale: Locale,
  classId?: string,
  ascendancyId?: string,
): string | null {
  if (locale === 'en' || !tree) return null;
  const targetName = sourceName.trim().toLowerCase();
  const targetStat = normalizeTreeStatForMatch(rawStatText);
  if (!targetName || !targetStat) return null;

  const pickLocalized = (zhArr?: string[], zhTwArr?: string[], index = 0): string | null => {
    const raw =
      locale === 'zh-TW'
        ? zhTwArr?.[index]?.trim() || (zhArr?.[index]?.trim() ? toTraditionalZh(zhArr[index]!.trim()) : '')
        : zhArr?.[index]?.trim() || '';
    if (!raw) return null;
    const cleaned = cleanTreeStatDisplay(raw);
    return cleaned || null;
  };

  const matchExactInArrays = (
    stats?: string[],
    statsZh?: string[],
    statsZhTw?: string[],
  ): string | null => {
    if (!stats?.length) return null;
    for (let i = 0; i < stats.length; i++) {
      const enStat = stats[i]!;
      const normEn = normalizeTreeStatForMatch(enStat);
      if (normEn === targetStat) {
        const hit = pickLocalized(statsZh, statsZhTw, i);
        if (hit) return hit;
      }
      if (/\r?\n/.test(enStat)) {
        const enParts = enStat.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const matchPartIdx = enParts.findIndex((part) => normalizeTreeStatForMatch(part) === targetStat);
        if (matchPartIdx >= 0) {
          const loc = pickLocalized(statsZh, statsZhTw, i);
          if (loc) {
            const locParts = loc.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
            return locParts.length === enParts.length ? locParts[matchPartIdx]! : loc;
          }
        }
      }
    }
    return null;
  };

  const matchFragmentInArrays = (
    stats?: string[],
    statsZh?: string[],
    statsZhTw?: string[],
  ): string | null => {
    if (!stats?.length || targetStat.length < 12) return null;
    for (let i = 0; i < stats.length; i++) {
      const normEn = normalizeTreeStatForMatch(stats[i]!);
      if (normEn.startsWith(targetStat) || normEn.endsWith(targetStat)) {
        const hit = pickLocalized(statsZh, statsZhTw, i);
        if (hit) return hit;
      }
    }
    return null;
  };

  const candidateArrays: Array<{ stats?: string[]; statsZh?: string[]; statsZhTw?: string[] }> = [];
  for (const node of Object.values(tree.nodes)) {
    if (node.classOptions) {
      const preferredOpts = [
        ascendancyId ? node.classOptions[ascendancyId] : undefined,
        classId ? node.classOptions[classId] : undefined,
      ];
      for (const opt of preferredOpts) {
        if (opt?.name?.trim().toLowerCase() === targetName) {
          candidateArrays.push({ stats: opt.stats, statsZh: opt.statsZh, statsZhTw: opt.statsZhTw });
        }
      }
      for (const opt of Object.values(node.classOptions)) {
        if (opt.name?.trim().toLowerCase() === targetName) {
          candidateArrays.push({ stats: opt.stats, statsZh: opt.statsZh, statsZhTw: opt.statsZhTw });
        }
      }
    }
    if (node.name?.en?.trim().toLowerCase() === targetName) {
      candidateArrays.push({ stats: node.stats, statsZh: node.statsZh, statsZhTw: node.statsZhTw });
      if (node.masteryEffects) {
        for (const eff of node.masteryEffects) {
          candidateArrays.push({ stats: eff.stats, statsZh: eff.statsZh, statsZhTw: eff.statsZhTw });
        }
      }
    }
    if (node.variantEffects) {
      for (const eff of node.variantEffects) {
        if (eff.name?.en?.trim().toLowerCase() === targetName) {
          candidateArrays.push({ stats: eff.stats, statsZh: eff.statsZh, statsZhTw: eff.statsZhTw });
        }
      }
    }
  }

  for (const entry of candidateArrays) {
    const exactHit = matchExactInArrays(entry.stats, entry.statsZh, entry.statsZhTw);
    if (exactHit) return exactHit;
  }
  for (const entry of candidateArrays) {
    const fragmentHit = matchFragmentInArrays(entry.stats, entry.statsZh, entry.statsZhTw);
    if (fragmentHit) return fragmentHit;
  }
  return null;
}

function localizeSpectreOrCompanionRest(
  rest: string,
  locale: Locale,
  game?: GameId,
): string {
  const effectiveGame: GameId = game ?? 'poe1';
  const otherGame = effectiveGame === 'poe1' ? 'poe2' : 'poe1';
  function monsterName(name: string) {
    const entry = findSpectreCompanionEntry(effectiveGame, name) ?? findSpectreCompanionEntry(otherGame, name);
    return entry && localizeText(entry.name, locale);
  }
  const mWithMonster = rest.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (mWithMonster) {
    const left = mWithMonster[1]!.trim();
    const right = mWithMonster[2]!.trim();
    const leftExact = ownLabel(EXACT_PROVENANCE_LABELS, left.toLowerCase());
    const locLeft = leftExact
      ? uiText(locale, ...leftExact)
      : monsterName(left) ?? localizeGemNameIfKnown(left, locale, effectiveGame);
    const rightExact = ownLabel(EXACT_PROVENANCE_LABELS, right.toLowerCase());
    const locRight = rightExact
      ? uiText(locale, ...rightExact)
      : monsterName(right) ?? localizeGemNameIfKnown(right, locale, effectiveGame);
    return `${locLeft} (${locRight})`;
  }
  return monsterName(rest) ?? localizeGemNameIfKnown(rest, locale, effectiveGame);
}

/**
 * Extracts and localizes known trailing suffixes (`[Physical]..[Chaos]`, `[Implicit]`,
 * `(Enemy)`, `(Enemy Res)`, `(Enemy Debuff)`, `(Boss Curse Effect)`, `(Squire)`, `(Quality)`, etc.)
 * so prefix + core + suffix are all cleanly localized without leaking English tags.
 */
function peelTrailingProvenanceSuffixes(
  input: string,
  locale: Locale,
  game?: GameId,
  context?: BreakdownSourceContext,
): { core: string; suffix: string } {
  let core = input.trim();
  const localizedSuffixes: string[] = [];

  for (let guard = 0; guard < 6; guard++) {
    const poisonQualifier = core.match(/\s*\[(Poison Magnitude|Faster Poison|Enemy Taken)\]$/);
    if (poisonQualifier) {
      localizedSuffixes.unshift(` [${uiText(locale, ...POISON_QUALIFIER_LABELS[poisonQualifier[1]!]!)}]`);
      core = core.slice(0, poisonQualifier.index).trimEnd();
      continue;
    }
    const minionTag = core.match(/\s*\[Minion (Offering|Aura)\]$/);
    if (minionTag) {
      localizedSuffixes.unshift(minionTag[1] === 'Offering'
        ? uiText(locale, ' [召唤物奉献]', ' [Minion Offering]', ' [召喚物奉獻]')
        : uiText(locale, ' [召唤物光环]', ' [Minion Aura]', ' [召喚物光環]'));
      core = core.slice(0, minionTag.index).trimEnd();
      continue;
    }
    if (core.endsWith(' [LUT]')) {
      localizedSuffixes.unshift(uiText(locale, ' [永恒星盘]', ' [LUT]', ' [永恆星盤]'));
      core = core.slice(0, -6);
      continue;
    }
    const mDmg = core.match(/\s*\[(Physical|Fire|Cold|Lightning|Chaos)\]$/i);
    if (mDmg) {
      const tuple = DAMAGE_TYPE_TAG_LABELS[mDmg[1]!.toLowerCase()]!;
      localizedSuffixes.unshift(` [${uiText(locale, ...tuple)}]`);
      core = core.slice(0, mDmg.index).trimEnd();
      continue;
    }
    const mConv = core.match(/\s*\[(Phys|Lightning|Cold|Fire)\s*→\s*(Fire|Cold|Lightning|Chaos)\]$/i);
    if (mConv) {
      const fromTuple = DAMAGE_TYPE_TAG_LABELS[mConv[1]!.toLowerCase()]!;
      const toTuple = DAMAGE_TYPE_TAG_LABELS[mConv[2]!.toLowerCase()]!;
      localizedSuffixes.unshift(
        ` [${uiText(locale, `${fromTuple[0]}转${toTuple[0]}`, `${fromTuple[1]} → ${toTuple[1]}`, `${fromTuple[2]}轉${toTuple[2]}`)}]`,
      );
      core = core.slice(0, mConv.index).trimEnd();
      continue;
    }
    const mExtra = core.match(/\s*\[(?:(Phys|Lightning|Cold|Fire|Ele|Non-Chaos)\s+)?Extra\s+(Fire|Cold|Lightning|Chaos)\]$/i);
    if (mExtra) {
      const fromKey = mExtra[1]?.toLowerCase();
      const fromTuple = fromKey ? DAMAGE_TYPE_TAG_LABELS[fromKey] : undefined;
      const toTuple = DAMAGE_TYPE_TAG_LABELS[mExtra[2]!.toLowerCase()]!;
      localizedSuffixes.unshift(
        fromTuple
          ? ` [${uiText(locale, `${fromTuple[0]}额外${toTuple[0]}`, `${fromTuple[1]} Extra ${toTuple[1]}`, `${fromTuple[2]}額外${toTuple[2]}`)}]`
          : ` [${uiText(locale, `额外${toTuple[0]}`, `Extra ${toTuple[1]}`, `額外${toTuple[2]}`)}]`,
      );
      core = core.slice(0, mExtra.index).trimEnd();
      continue;
    }
    const mImp = core.match(/\s*\[Implicit\]$/i);
    if (mImp) {
      localizedSuffixes.unshift(uiText(locale, ' [基底]', ' [Implicit]', ' [基底]'));
      core = core.slice(0, mImp.index).trimEnd();
      continue;
    }
    const mBaseTag = core.match(/\s*\[Base\]$/i);
    if (mBaseTag) {
      localizedSuffixes.unshift(uiText(locale, ' [基础效果]', ' [Base]', ' [基礎效果]'));
      core = core.slice(0, mBaseTag.index).trimEnd();
      continue;
    }
    const mEnemyRes = core.match(/\s*\(Enemy Res\)$/i);
    if (mEnemyRes) {
      localizedSuffixes.unshift(uiText(locale, '（敌人抗性）', ' (Enemy Res)', '（敵人抗性）'));
      core = core.slice(0, mEnemyRes.index).trimEnd();
      continue;
    }
    const mEnemy = core.match(/\s*\(Enemy\)$/i);
    if (mEnemy) {
      localizedSuffixes.unshift(uiText(locale, '（敌人）', ' (Enemy)', '（敵人）'));
      core = core.slice(0, mEnemy.index).trimEnd();
      continue;
    }
    const mEnemyDebuff = core.match(/\s*\(Enemy Debuff\)$/i);
    if (mEnemyDebuff) {
      localizedSuffixes.unshift(uiText(locale, '（敌人减益）', ' (Enemy Debuff)', '（敵人減益）'));
      core = core.slice(0, mEnemyDebuff.index).trimEnd();
      continue;
    }
    const mBossCurse = core.match(/\s*\(Boss Curse Effect\)$/i);
    if (mBossCurse) {
      localizedSuffixes.unshift(
        uiText(locale, '（Boss 诅咒效果）', ' (Boss Curse Effect)', '（Boss 詛咒效果）'),
      );
      core = core.slice(0, mBossCurse.index).trimEnd();
      continue;
    }
    const mSquire = core.match(/\s*\(Squire\)$/i);
    if (mSquire) {
      localizedSuffixes.unshift(uiText(locale, '（侍从）', ' (Squire)', '（侍從）'));
      core = core.slice(0, mSquire.index).trimEnd();
      continue;
    }
    const mLifeRec = core.match(/\s*\(Life Recovery Rate\)$/i);
    if (mLifeRec) {
      localizedSuffixes.unshift(
        uiText(locale, '（生命回复速率）', ' (Life Recovery Rate)', '（生命回復速率）'),
      );
      core = core.slice(0, mLifeRec.index).trimEnd();
      continue;
    }
    const mEsRec = core.match(/\s*\(ES Recovery Rate\)$/i);
    if (mEsRec) {
      localizedSuffixes.unshift(
        uiText(locale, '（能量护盾回复速率）', ' (ES Recovery Rate)', '（能量護盾回復速率）'),
      );
      core = core.slice(0, mEsRec.index).trimEnd();
      continue;
    }
    const mZo = core.match(/\s*\(Zealot's Oath\)$/i);
    if (mZo) {
      localizedSuffixes.unshift(
        uiText(locale, '（狂热誓言）', " (Zealot's Oath)", '（狂熱誓言）'),
      );
      core = core.slice(0, mZo.index).trimEnd();
      continue;
    }
    const mScorched = core.match(/\s*\(Scorched\)$/i);
    if (mScorched) {
      localizedSuffixes.unshift(uiText(locale, '（烧灼）', ' (Scorched)', '（燒灼）'));
      core = core.slice(0, mScorched.index).trimEnd();
      continue;
    }
    const mIntimidated = core.match(/\s*\(Intimidated\)$/i);
    if (mIntimidated) {
      localizedSuffixes.unshift(uiText(locale, '（威吓）', ' (Intimidated)', '（威嚇）'));
      core = core.slice(0, mIntimidated.index).trimEnd();
      continue;
    }
    const mUnnerved = core.match(/\s*\(Unnerved\)$/i);
    if (mUnnerved) {
      localizedSuffixes.unshift(uiText(locale, '（惊恐）', ' (Unnerved)', '（驚恐）'));
      core = core.slice(0, mUnnerved.index).trimEnd();
      continue;
    }
    const adjustment = core.match(/\s*\((Exposure|Stepped Adjustment)\)$/i);
    if (adjustment) {
      localizedSuffixes.unshift(adjustment[1]!.toLowerCase() === 'exposure'
        ? uiText(locale, '（曝露）', ' (Exposure)', '（曝曬）')
        : uiText(locale, '（分段调整）', ' (Stepped Adjustment)', '（分段調整）'));
      core = core.slice(0, adjustment.index).trimEnd();
      continue;
    }
    const mElExp = core.match(/\s*\((Fire|Cold|Lightning) Exposure\)$/i);
    if (mElExp) {
      const tuple = DAMAGE_TYPE_TAG_LABELS[mElExp[1]!.toLowerCase()]!;
      localizedSuffixes.unshift(
        uiText(locale, `（${tuple[0]}曝露）`, ` (${tuple[1]} Exposure)`, `（${tuple[2]}曝曬）`),
      );
      core = core.slice(0, mElExp.index).trimEnd();
      continue;
    }
    const mActionSpd = core.match(/\s*\(Action Speed\)$/i);
    if (mActionSpd) {
      localizedSuffixes.unshift(uiText(locale, '（行动速度）', ' (Action Speed)', '（行動速度）'));
      core = core.slice(0, mActionSpd.index).trimEnd();
      continue;
    }
    const mTotemActionSpd = core.match(/\s*\(Totem Action Speed\)$/i);
    if (mTotemActionSpd) {
      localizedSuffixes.unshift(
        uiText(locale, '（图腾行动速度）', ' (Totem Action Speed)', '（圖騰行動速度）'),
      );
      core = core.slice(0, mTotemActionSpd.index).trimEnd();
      continue;
    }
    const mSkillAtkTime = core.match(/\s*\(Skill Attack Time\)$/i);
    if (mSkillAtkTime) {
      localizedSuffixes.unshift(
        uiText(locale, '（技能攻击时间）', ' (Skill Attack Time)', '（技能攻擊時間）'),
      );
      core = core.slice(0, mSkillAtkTime.index).trimEnd();
      continue;
    }
    const mBaseTime = core.match(/\s*\(Base Time\)$/i);
    if (mBaseTime) {
      localizedSuffixes.unshift(uiText(locale, '（基础时间）', ' (Base Time)', '（基礎時間）'));
      core = core.slice(0, mBaseTime.index).trimEnd();
      continue;
    }
    const mTailwindEff = core.match(/\s*\(Tailwind Effect\)$/i);
    if (mTailwindEff) {
      localizedSuffixes.unshift(uiText(locale, '（顺风效果）', ' (Tailwind Effect)', '（順風效果）'));
      core = core.slice(0, mTailwindEff.index).trimEnd();
      continue;
    }
    const mMainHand = core.match(/\s*\(Main Hand\)$/i);
    if (mMainHand) {
      localizedSuffixes.unshift(uiText(locale, '（主手）', ' (Main Hand)', '（主手）'));
      core = core.slice(0, mMainHand.index).trimEnd();
      continue;
    }
    const mOffHand = core.match(/\s*\(Off Hand\)$/i);
    if (mOffHand) {
      localizedSuffixes.unshift(uiText(locale, '（副手）', ' (Off Hand)', '（副手）'));
      core = core.slice(0, mOffHand.index).trimEnd();
      continue;
    }
    const mQuality = core.match(/\s*\(Quality\)$/i);
    if (mQuality) {
      localizedSuffixes.unshift(uiText(locale, '（品质）', ' (Quality)', '（品質）'));
      core = core.slice(0, mQuality.index).trimEnd();
      continue;
    }
    const mMovePenalty = core.match(/\s*\(Movement Penalty\)$/i);
    if (mMovePenalty) {
      localizedSuffixes.unshift(
        uiText(locale, '（移速惩罚）', ' (Movement Penalty)', '（移速懲罰）'),
      );
      core = core.slice(0, mMovePenalty.index).trimEnd();
      continue;
    }
    const mMaxPct = core.match(/\s*\(max (\d+)%\)$/i);
    if (mMaxPct) {
      localizedSuffixes.unshift(uiText(locale, `（最高 ${mMaxPct[1]}%）`, ` (max ${mMaxPct[1]}%)`, `（最高 ${mMaxPct[1]}%）`));
      core = core.slice(0, mMaxPct.index).trimEnd();
      continue;
    }
    const mAttrParen = core.match(/\s*\((Strength|Dexterity|Intelligence)(?:\s+(\d+))?\)$/i);
    if (mAttrParen) {
      const attrLabel = localizeAttrName(mAttrParen[1]!, locale);
      localizedSuffixes.unshift(
        mAttrParen[2] ? ` (${attrLabel} ${mAttrParen[2]})` : ` (${attrLabel})`,
      );
      core = core.slice(0, mAttrParen.index).trimEnd();
      continue;
    }
    const qualifier = core.match(/\s*\(([^()]+)\)$/);
    if (
      qualifier &&
      !ITEM_NAME_PROVENANCE_PREFIX_RE.test(core) &&
      !core.startsWith('PoE2 Curse Scaling (') &&
      !ownLabel(EXACT_PROVENANCE_LABELS, core.toLowerCase())
    ) {
      const text = qualifier[1]!;
      const exposure = text.match(/^(\d+(?:\.\d+)?%) base$/);
      const stage = text.match(/^(Lv\.\d+) Stage (\d+) Scaling$/);
      const minAttribute = text.match(/^min Str\/Int = (\d+)$/);
      const local = stage ? uiText(locale, `${stage[1]} 第 ${stage[2]} 阶段加成`, text, `${stage[1]} 第 ${stage[2]} 階段加成`)
        : minAttribute ? uiText(locale, `力量与智慧中的较低值 = ${minAttribute[1]}`, text, `力量與智慧中的較低值 = ${minAttribute[1]}`)
        : exposure ? uiText(locale, `基础 ${exposure[1]}`, text, `基礎 ${exposure[1]}`)
        : localizeProvenanceQualifier(text, locale, game, context);
      if (local && !/^×?\d+$/.test(text)) {
        const compact = /^(Strength Requirements|Essence of Virtue)$/i.test(text);
        localizedSuffixes.unshift(compact ? `（${local}）` : ` (${local})`);
        core = core.slice(0, qualifier.index).trimEnd();
        continue;
      }
    }
    break;
  }

  return { core, suffix: localizedSuffixes.join('') };
}

const timelessNames = new Map<string, keyof typeof UI_MESSAGES.en>(
  (Object.keys(UI_MESSAGES.en) as (keyof typeof UI_MESSAGES.en)[])
    .filter(key => /^timeless\.(jewel|conqueror|keystone)\./.test(key))
    .map(key => [UI_MESSAGES.en[key], key]),
);

const legacyKeystones: Record<string, [string, string, string]> = {
  'Transcendence': ['超然', 'Transcendence', '超然'],
  'Supreme Ego': ['至高自我', 'Supreme Ego', '至高自我'],
  'Wind Dancer': ['风舞者', 'Wind Dancer', '風舞者'],
  'Glancing Blows': ['偏斜', 'Glancing Blows', '偏斜'],
  'Eternal Youth': ['青春永驻', 'Eternal Youth', '青春永駐'],
  'The Agnostic': ['不可知论', 'The Agnostic', '不可知論'],
};

function localizeTimelessKeystone(name: string, locale: Locale, context?: BreakdownSourceContext) {
  const passive = localizePassiveNodeName(name, locale, context);
  if (passive !== name) return passive;
  const legacy = ownLabel(legacyKeystones, name);
  if (legacy) return uiText(locale, ...legacy);
  const key = timelessNames.get(name);
  return key ? UI_MESSAGES[locale][key] : name;
}

const questRewards: Record<string, [string, string, string]> = {
  ...DAMAGE_TYPE_TAG_LABELS,
  life: ['生命', 'Life', '生命'],
  mana: ['魔力', 'Mana', '魔力'],
  spirit: ['精魂', 'Spirit', '精魂'],
  attributes: ['属性', 'Attributes', '屬性'],
};

const jewelPrefixes: Record<string, [string, string, string]> = {
  Jewel: ['珠宝', 'Jewel', '珠寶'],
  'Transcendent Jewel': ['超凡珠宝', 'Transcendent Jewel', '超凡珠寶'],
  'Radius Jewel': ['范围珠宝', 'Radius Jewel', '範圍珠寶'],
  'Threshold Jewel': ['门槛珠宝', 'Threshold Jewel', '門檻珠寶'],
  'Timeless Jewel': ['永恒珠宝', 'Timeless Jewel', '永恆珠寶'],
  'Cluster Jewel': ['星团珠宝', 'Cluster Jewel', '星團珠寶'],
};

const inheritedStats: Record<string, [string, string, string]> = {
  Damage: ['伤害', 'Damage', '傷害'],
  Speed: ['速度', 'Speed', '速度'],
  AttackSpeed: ['攻击速度', 'Attack Speed', '攻擊速度'],
  CritChance: ['暴击率', 'Critical Strike Chance', '暴擊率'],
  CritMultiplier: ['暴击伤害加成', 'Critical Strike Multiplier', '暴擊傷害加成'],
  PoisonChance: ['中毒几率', 'Poison Chance', '中毒機率'],
  BleedChance: ['流血几率', 'Bleed Chance', '流血機率'],
  IgniteChance: ['点燃几率', 'Ignite Chance', '點燃機率'],
};

function localizeInheritedStat(rest: string, locale: Locale) {
  const match = rest.match(/^(Ally|Companion)(.+)$/);
  if (!match) return;
  const subject = match[1] === 'Ally' ? uiText(locale, '友方', 'Ally', '友方') : uiText(locale, '伙伴', 'Companion', '夥伴');
  const stat = match[2]!;
  const label = ownLabel(inheritedStats, stat);
  if (label) return subject + uiText(locale, ...label);
  const gain = stat.match(/^(?:Damage)?GainAs(Fire|Cold|Lightning|Chaos)$/);
  const range = stat.match(/^(Physical|Fire|Cold|Lightning|Chaos)(Min|Max)$/);
  const type = gain?.[1] ?? range?.[1];
  if (!type) return;
  const damageType = uiText(locale, ...DAMAGE_TYPE_TAG_LABELS[type.toLowerCase()]!);
  const qualifier = gain ? uiText(locale, '额外获得', 'Gain as Extra', '額外獲得')
    : range?.[2] === 'Min' ? uiText(locale, '最小', 'Minimum', '最小') : uiText(locale, '最大', 'Maximum', '最大');
  return subject + qualifier + damageType + uiText(locale, ...inheritedStats.Damage!);
}

function localizeMonsterSkill(name: string, locale: Locale, game: GameId) {
  const { core, suffix } = peelTrailingProvenanceSuffixes(name, locale);
  const skill = core.replace(/^(?:Monster Skill|Skill):\s*/i, '');
  if (skill === 'Melee') return uiText(locale, '近战', 'Melee', '近戰') + suffix;
  if (skill === 'Guard') return uiText(locale, '护卫技能', 'Guard', '防衛技能') + suffix;
  const localized = localizeSpectreOrCompanionRest(skill, locale, game);
  return localized.replace(/\s*[:：]\s*/g, ' · ') + suffix;
}

function localizeCoreSource(
  core: string,
  locale: Locale,
  game?: GameId,
  context?: BreakdownSourceContext,
): string {
  const exact = ownLabel(EXACT_PROVENANCE_LABELS, core.toLowerCase());
  if (exact) {
    return uiText(locale, ...exact);
  }

  const effectiveGame = game ?? context?.build?.game ?? 'poe1';
  const resistance = core.match(/^(Overcapped|Uncapped) (Fire|Cold|Lightning) Resistance$/);
  if (resistance) {
    const [cn, , tw] = DAMAGE_TYPE_TAG_LABELS[resistance[2]!.toLowerCase()]!;
    return resistance[1] === 'Overcapped'
      ? uiText(locale, `超出上限的${cn}抗性`, core, `超出上限的${tw}抗性`)
      : uiText(locale, `未受上限限制的${cn}抗性`, core, `未受上限限制的${tw}抗性`);
  }
  const exposure = core.match(/^(Fire|Cold|Lightning) Exposure$/);
  if (exposure) {
    const [cn, , tw] = DAMAGE_TYPE_TAG_LABELS[exposure[1]!.toLowerCase()]!;
    return uiText(locale, `${cn}曝露`, core, `${tw}曝曬`);
  }
  const normalize = core.match(/^(Normalize (?:Main )?Exposure) \((.+)\)$/);
  if (normalize) {
    const name = localizeCoreSource(normalize[1]!, locale, effectiveGame, context);
    const original = localizeBreakdownSource(normalize[2]!, locale, effectiveGame, context);
    return `${name} (${original})`;
  }
  const offering = core.match(/^(.+) Buff\/Offering effect$/);
  if (offering) {
    const base = localizeBreakdownSource(offering[1]!, locale, effectiveGame, context);
    return base + uiText(locale, ' (增益/奉献效果)', ' Buff/Offering effect', ' (增益/奉獻效果)');
  }

  const keystone = core.match(/^Timeless Keystone:\s*(.+?)(?:\s+\(([^)]+)\))?$/);
  if (keystone) {
    const name = localizeTimelessKeystone(keystone[1]!, locale, context);
    const jewelName = keystone[2] && localizeItemNameIfKnown(keystone[2], locale, game, undefined, context);
    return `${uiText(locale, '永恒基石', 'Timeless Keystone', '永恆基石')}: ${name}${jewelName ? ` (${jewelName})` : ''}`;
  }
  const quest = core.match(/^Campaign Quest:\s*(.+)$/);
  if (quest) {
    const name = quest[1]!.trim();
    const reward = ownLabel(questRewards, name.toLowerCase());
    const label = reward ? uiText(locale, ...reward) : localizePassiveNodeName(localizeAttrName(name, locale), locale, context);
    return `${uiText(locale, '剧情奖励', 'Campaign Quest', '章節獎勵')}: ${label}`;
  }
  if (core.startsWith('Party (Aura): ')) {
    const name = core.slice('Party (Aura): '.length);
    const skill = localizeGemNameIfKnown(name, locale, game);
    const label = skill !== name ? skill : localizeItemNameIfKnown(name, locale, game, undefined, context);
    return `${uiText(locale, '队伍光环', 'Party (Aura)', '隊伍光環')}: ${label}`;
  }

  const jewel = core.match(/^(Might of the Meek|The Light of Meaning) \((\d+)\): (.+)$/);
  if (jewel) {
    const name = localizeItemNameIfKnown(jewel[1]!, locale, game, undefined, context);
    const item = localizeItemNameIfKnown(jewel[3]!, locale, game, undefined, context);
    return `${name} (${jewel[2]}): ${item}`;
  }
  const spectrum = core.match(/^(Grand Spectrum) \((\d+)\) x(\d+)$/);
  if (spectrum) {
    const name = localizeItemNameIfKnown(spectrum[1]!, locale, game, undefined, context);
    return `${name} (${spectrum[2]}) ×${spectrum[3]}`;
  }
  const jewelTransform = core.match(/^(.+?) \((\d+)\) (->|negate) ([^(]+?)(?: \((.+)\))?$/);
  if (jewelTransform) {
    const [, rawName, id, action, target, node] = jewelTransform;
    const name = localizeItemNameIfKnown(rawName!, locale, game, undefined, context);
    const stat = localizePassiveNodeName(target!.replace(/([a-z])([A-Z])/g, '$1 $2'), locale, context);
    const operation = action === '->' ? '→' : uiText(locale, '移除', 'negate', '移除');
    const detail = node ? ` (${localizePassiveNodeName(node, locale, context)})` : '';
    return `${name} (${id}) ${operation} ${stat}${detail}`;
  }
  const jewelGrant = core.match(/^(.+?) \((\d+): (.+)\)$/);
  if (jewelGrant) {
    const node = localizePassiveNodeName(jewelGrant[1]!, locale, context);
    const item = localizeItemNameIfKnown(jewelGrant[3]!, locale, game, undefined, context);
    return `${node} (${jewelGrant[2]}: ${item})`;
  }
  const tattoo = core.match(/^(Warrior's Tale|Override)(?: \((\d+)\))?:\s*(.+)$/);
  if (tattoo) {
    const name = tattoo[1] === 'Override'
      ? uiText(locale, '替换天赋', 'Override', '替換天賦')
      : localizeItemNameIfKnown(tattoo[1]!, locale, 'poe1', undefined, context);
    const label = localizeTattooName(tattoo[3]!, locale);
    const socket = tattoo[2] ? ` (${tattoo[2]})` : '';
    return `${name}${socket}: ${localizePassiveNodeName(label, locale, context)}`;
  }
  const uptime = core.match(/^Uptime Scaled (.+)$/);
  if (uptime) {
    const effect = localizeCoreSource(uptime[1]!, locale, game, context);
    return uiText(locale, `按覆盖率折算的${effect}`, core, `依覆蓋率換算的${effect}`);
  }
  const quality = core.match(/^(.+?) \((.+?) Q(\d+)\)$/);
  if (quality) {
    const skill = localizeCoreSource(quality[1]!, locale, game, context);
    const source = localizeCoreSource(quality[2]!, locale, game, context);
    return `${skill}（${source} ${uiText(locale, '品质', 'Quality', '品質')} ${quality[3]}%）`;
  }

  const mHit = core.match(/^Hit Confirmation \((\d+(?:\.\d+)?)% Hit Chance\)$/);
  if (mHit) {
    return uiText(
      locale,
      `命中检定（命中率 ${mHit[1]}%）`,
      core,
      `命中檢定（命中率 ${mHit[1]}%）`,
    );
  }

  const mPoe2CurseScaling = core.match(/^PoE2 Curse Scaling \((.+)\)$/);
  if (mPoe2CurseScaling) {
    const curseName = mPoe2CurseScaling[1]!.trim();
    const localizedCurse = localizeGemNameIfKnown(curseName, locale, game ?? 'poe2');
    return uiText(
      locale,
      `诅咒倍率（${localizedCurse}）`,
      `Curse Scaling (${curseName})`,
      `詛咒倍率（${localizedCurse}）`,
    );
  }

  const mDualWield = core.match(/^Dual Wield \((.+?)\s*\+\s*(.+)\)$/);
  if (mDualWield) {
    const mainLoc = localizeItemNameIfKnown(mDualWield[1]!, locale, game, 'Weapon 1', context);
    const offLoc = localizeItemNameIfKnown(mDualWield[2]!, locale, game, 'Weapon 2', context);
    return `${uiText(locale, '双持武器', 'Dual Wield', '雙持武器')} (${mainLoc} + ${offLoc})`;
  }

  const mSocketed = core.match(/^Socketed \(([^)]+)\)(?::\s*(.+))?$/);
  if (mSocketed) {
    const slotText = localizeSlotName(mSocketed[1]!, locale);
    const prefix = uiText(locale, '插槽装备', 'Socketed', '插槽裝備');
    const rest = mSocketed[2]?.trim();
    if (!rest || rest === 'Item') return `${prefix} (${slotText})`;
    const locRest = localizeItemNameIfKnown(rest, locale, game, undefined, context);
    return `${prefix} (${slotText}): ${locRest}`;
  }

  const mGearEffect = core.match(/^(.+?) \(([+-]\d+(?:\.\d+)?%) ([^:]+): (.+)\)$/);
  if (mGearEffect) {
    const [, mechanic, percent, slot, item] = mGearEffect as [string, string, string, string, string];
    const effect = localizeCoreSource(mechanic, locale, game, context);
    return `${effect} (${percent} ${localizeSlotName(slot, locale)}: ${localizeItemNameIfKnown(item, locale, game, slot, context)})`;
  }
  const mGearSource = core.match(/^(PoE 2 Rune|Unique) \(([^)]+)\):\s*(.+)$/);
  if (mGearSource) {
    const [, kind, slot, item] = mGearSource as [string, string, string, string];
    const prefix = kind === 'Unique' ? uiText(locale, '传奇机制', 'Unique', '傳奇機制') : uiText(locale, '符文', 'PoE 2 Rune', '符文');
    return `${prefix} (${localizeSlotName(slot, locale)}): ${localizeItemNameIfKnown(item, locale, game, slot, context)}`;
  }

  const compactItem = core.match(/^Item:([^:]+):(.+)$/);
  if (compactItem) {
    const slot = localizeSlotName(compactItem[1]!, locale);
    const item = localizeItemNameIfKnown(compactItem[2]!, locale, game, compactItem[1], context);
    return `${uiText(locale, '装备', 'Item', '裝備')} (${slot}): ${item}`;
  }

  const unslottedItem = core.match(/^Item:(?!\s)(.+)$/);
  if (unslottedItem) {
    const name = localizeItemNameIfKnown(unslottedItem[1]!, locale, game, undefined, context);
    return uiText(locale, '装备：', 'Item: ', '裝備：') + name;
  }

  const mItem = core.match(/^Item \(([^)]+)\):\s*(.+)$/);
  if (mItem) {
    const rawSlot = mItem[1]!;
    const slotText = localizeSlotName(rawSlot, locale);
    let rest = mItem[2]!.trim();
    if (rest === 'Item') {
      const resolved = localizeItemNameIfKnown('Item', locale, game, rawSlot, context);
      rest = resolved !== 'Item' ? resolved : slotText;
    } else if (rest.startsWith('Item ')) {
      rest = `${slotText}${rest.slice(4)}`;
    } else {
      rest = localizeItemNameIfKnown(rest, locale, game, rawSlot, context);
    }
    return `${uiText(locale, '装备', 'Item', '裝備')} (${slotText}): ${rest}`;
  }

  const mItemNum = core.match(/^Item (\d+):\s*(.+)$/);
  if (mItemNum) {
    const itemIdx = mItemNum[1]!;
    const rest = localizeItemNameIfKnown(mItemNum[2]!.trim(), locale, game, undefined, context);
    return `${uiText(locale, '装备', 'Item', '裝備')} #${itemIdx}: ${rest}`;
  }

  const mSup = core.match(/^Support:\s*(.+?)\s*\(([^)]+)\s+Lv\.(\d+)\)$/);
  if (mSup) {
    const slotText = localizeSlotName(mSup[2]!, locale);
    const localizedGem = localizeGemNameIfKnown(mSup[1]!, locale, game);
    return `${uiText(locale, '装备自带辅助', 'Item Support', '裝備自帶輔助')} (${slotText} Lv.${mSup[3]}): ${localizedGem}`;
  }

  for (const [prefix, tuple] of PREFIX_PROVENANCE_LABELS) {
    if (core.startsWith(prefix)) {
      const rest = core.slice(prefix.length).trim();
      if (prefix === 'Minion equipment: ') return `${uiText(locale, ...tuple)}: ${localizeSlotName(rest, locale)}`;
      if (prefix === 'Parent: ') {
        const stat = localizeInheritedStat(rest, locale);
        if (stat) return `${uiText(locale, ...tuple)}: ${stat}`;
      }
      if (prefix === 'Monster Skill: ') return `${uiText(locale, ...tuple)}: ${localizeMonsterSkill(rest, locale, effectiveGame)}`;
      if (prefix === 'Minion: ') {
        const nonDamaging = rest.match(/^Non-damaging skill \((.+)\)$/);
        if (nonDamaging) {
          const skill = localizeMonsterSkill(nonDamaging[1]!, locale, effectiveGame);
          return `${uiText(locale, ...tuple)}: ${uiText(locale, ...EXACT_PROVENANCE_LABELS['non-damaging skill']!)} (${skill})`;
        }
      }
      const isGemPrefixed =
        prefix === 'Buff: ' ||
        prefix === 'Debuff: ' ||
        prefix === 'Warcry: ' ||
        prefix === 'Warcry Quality: ' ||
        prefix === 'Elemental Relic: ' ||
        prefix === 'Meta: ' ||
        prefix === 'Support: ' ||
        prefix === 'Support Buff: ' ||
        prefix === 'Channel support: ' ||
        prefix === 'Skill Base Attack Speed: ' ||
        prefix === 'Trigger Rate: ' ||
        prefix === 'Skill: ' ||
        prefix === 'Aura/Buff: ' ||
        prefix === 'Aura: ' ||
        prefix === 'Curse: ' ||
        prefix === 'Mark: ' ||
        prefix === 'Minion aura: ';
      const isTreePrefixed =
        prefix === 'Tree: ' ||
        prefix === 'Ascendancy: ' ||
        prefix === 'Mastery: ' ||
        prefix === 'Anoint: ' ||
        prefix === 'Minion keystone: ' ||
        prefix === "Prospero's Coin: " ||
        prefix === 'Keystone: ';
      const isSpectrePrefixed = prefix === 'Spectre: ' || prefix === 'Companion: ' || prefix === 'Monster: ' || prefix === 'Minion: ';
      const className = prefix === 'Class: ' && game
        ? getClassesForGame(game).find((entry) => entry.name.en === rest)?.name
        : undefined;
      const exactRest = ownLabel(EXACT_PROVENANCE_LABELS, rest.toLowerCase());
      const localizedRest = className ? localizeText(className, locale) : exactRest
        ? uiText(locale, ...exactRest)
        : isSpectrePrefixed
          ? localizeSpectreOrCompanionRest(rest, locale, effectiveGame)
          : isTreePrefixed
            ? localizePassiveNodeName(rest, locale, context)
            : prefix === 'Trigger Rate: '
              ? (() => {
                  const gemLoc = localizeGemNameIfKnown(rest, locale, game);
                  return gemLoc !== rest ? gemLoc : localizeItemNameIfKnown(rest, locale, game, undefined, context);
                })()
              : isGemPrefixed
                ? localizeGemNameIfKnown(rest, locale, game)
                : prefix === 'Unique: ' || prefix === 'Item: ' || prefix === 'Animate Guardian: ' || prefix === 'Guardian: '
                  ? localizeItemNameIfKnown(rest, locale, game, undefined, context)
                  : rest;
      const sep = prefix === 'Item: ' && locale !== 'en' ? '：' : ': ';
      return `${uiText(locale, ...tuple)}${sep}${localizedRest}`;
    }
  }

  const mNecroAegis = core.match(/^Necromantic Aegis \(([^)]+)\):\s*(.+)$/i);
  if (mNecroAegis) {
    const rawSlot = mNecroAegis[1]!;
    const slotText = localizeSlotName(rawSlot, locale);
    const locItem = localizeItemNameIfKnown(mNecroAegis[2]!, locale, game, rawSlot, context);
    return `${uiText(locale, '灵能护盾', 'Necromantic Aegis', '靈能護盾')} (${slotText}): ${locItem}`;
  }

  for (const slot of KNOWN_SLOTS) {
    const slotPrefix = `${slot}: `;
    if (core.startsWith(slotPrefix)) {
      const rest = core.slice(slotPrefix.length).trim();
      return `${localizeSlotName(slot, locale)}: ${localizeItemNameIfKnown(rest, locale, game, slot, context)}`;
    }
  }

  const mFlask = core.match(/^Flask \(([^)]+)\):\s*(.+)$/);
  if (mFlask) {
    const rawSlot = mFlask[1]!;
    const slotText = localizeSlotName(rawSlot, locale);
    const locName = localizeItemNameIfKnown(mFlask[2]!, locale, game, rawSlot, context);
    return `${uiText(locale, '药剂', 'Flask', '藥劑')} (${slotText}): ${locName}`;
  }

  const mCluster = core.match(/^Cluster (Notable|Small)(?: \(([^)]+)\))?:\s*(.+)$/);
  if (mCluster) {
    const isNotable = mCluster[1] === 'Notable';
    const nodeId = Number(mCluster[2]);
    const rawLabel = mCluster[3]!.trim();
    const prefix = isNotable
      ? uiText(locale, '星团核心', 'Cluster Notable', '星團核心')
      : uiText(locale, '星团小点', 'Cluster Small', '星團小點');
    const qualifier = mCluster[2];
    const kind = qualifier && !Number.isFinite(nodeId)
      ? `${prefix} (${localizePassiveNodeName(localizeItemNameIfKnown(qualifier, locale, game, undefined, context), locale, context)})`
      : prefix;
    if (isNotable && rawLabel !== 'New Item') {
      return `${kind}: ${localizePassiveNodeName(rawLabel, locale, context)}`;
    }
    if (rawLabel === 'Item' && context?.build) {
      const jewelId = context.build.tree.socketedJewels?.[nodeId];
      const jewelItem = jewelId ? context.build.items[jewelId] : undefined;
      if (jewelItem) {
        const disp = resolveLocalizedItemDisplay(jewelItem, locale, game ?? context.build.game);
        return `${kind}: ${disp.displayBase || disp.listTitle}`;
      }
      return kind;
    }
    const locSmall = localizeItemNameIfKnown(rawLabel, locale, game, undefined, context);
    return locSmall === 'Item' ? kind : `${kind}: ${locSmall}`;
  }

  const mJewel = core.match(/^((?:(?:Radius|Timeless|Threshold|Transcendent|Cluster) )?Jewel)(?: \((\d+)\))?:\s*(.+)$/);
  if (mJewel) {
    const kind = mJewel[1]!;
    const nodeId = Number(mJewel[2]);
    const rawLabel = mJewel[3]!.trim();
    let locJewel = localizeItemNameIfKnown(rawLabel, locale, effectiveGame, undefined, context);
    if ((locJewel === rawLabel || locJewel === 'Item') && context?.build) {
      const jewelId = context.build.tree.socketedJewels?.[nodeId];
      const jewelItem =
        (jewelId ? context.build.items[jewelId] : undefined) ??
        Object.values(context.build.tree.socketedJewels ?? {})
          .map((id) => context.build!.items[id])
          .find((item) => item && item.name.trim() === rawLabel);
      if (jewelItem) {
        const disp = resolveLocalizedItemDisplay(jewelItem, locale, effectiveGame);
        locJewel = disp.listTitle || disp.displayBase || locJewel;
      }
    }
    const socket = mJewel[2] && kind !== 'Jewel' ? ` (#${nodeId})` : '';
    return `${uiText(locale, ...jewelPrefixes[kind]!)}${socket}: ${locJewel}`;
  }

  const split = core.match(/^Split Personality \((\d+), dist=(\d+)\)$/);
  if (split) return `人格分裂 (${split[1]}, ${uiText(locale, '距离', 'dist', '距離')}=${split[2]})`;

  const timeless = core.match(/^Timeless Jewel \((.+) (\d+), ([^)]+)\)$/);
  if (timeless) {
    const label = uiText(locale, '永恒珠宝', 'Timeless Jewel', '永恆珠寶');
    const jewel = timelessNames.get(timeless[1]!);
    const conqueror = timelessNames.get(timeless[3]!);
    return `${label} (${jewel ? UI_MESSAGES[locale][jewel] : timeless[1]} ${timeless[2]}, ${conqueror ? UI_MESSAGES[locale][conqueror] : timeless[3]})`;
  }
  if (core.startsWith('Timeless Jewel (')) {
    return core.replace(
      /^Timeless Jewel \(/,
      `${uiText(locale, '永恒珠宝', 'Timeless Jewel', '永恆珠寶')} (`,
    );
  }

  const mChargesPlain = core.match(/^(Power|Frenzy|Endurance) Charges?\s*\((\d+)\)$/i);
  if (mChargesPlain) {
    const type = mChargesPlain[1]!.toLowerCase();
    const label =
      type === 'power'
        ? uiText(locale, '暴击球', 'Power Charges', '暴擊球')
        : type === 'frenzy'
          ? uiText(locale, '狂怒球', 'Frenzy Charges', '狂怒球')
          : uiText(locale, '耐力球', 'Endurance Charges', '耐力球');
    return `${label} (${mChargesPlain[2]})`;
  }

  const mChargeScale = core.match(/^(Power|Frenzy|Endurance) Charge Scaling \((\d+)\)$/i);
  if (mChargeScale) {
    const type = mChargeScale[1]!.toLowerCase();
    const label =
      type === 'power'
        ? uiText(locale, '暴击球加成', 'Power Charge Scaling', '暴擊球加成')
        : type === 'frenzy'
          ? uiText(locale, '狂怒球加成', 'Frenzy Charge Scaling', '狂怒球加成')
          : uiText(locale, '耐力球加成', 'Endurance Charge Scaling', '耐力球加成');
    return `${label} (${mChargeScale[2]})`;
  }

  const mAttrStack = core.match(/^Attribute Stacking \((Strength|Dexterity|Intelligence) (\d+)\)$/i);
  if (mAttrStack) {
    return `${uiText(locale, '属性堆叠', 'Attribute Stacking', '屬性堆疊')} (${localizeAttrName(mAttrStack[1]!, locale)} ${mAttrStack[2]})`;
  }

  const mAttr = core.match(/^(Strength|Dexterity|Intelligence) \((\d+)(, overridden damage bonus)?\)$/i);
  if (mAttr) {
    const qualifier = mAttr[3] ? uiText(locale, '，伤害加成被覆盖', mAttr[3], '，傷害加成被覆蓋') : '';
    return `${localizeAttrName(mAttr[1]!, locale)} (${mAttr[2]}${qualifier})`;
  }

  const witherStacks = core.match(/^Withered \((\d+)\)$/);
  if (witherStacks) {
    return uiText(locale, `凋零（${witherStacks[1]} 层）`, core, `凋零（${witherStacks[1]} 層）`);
  }

  const festeringWounds = core.match(/^Festering Wounds \((\d+)\)$/);
  if (festeringWounds) {
    return uiText(locale, `溃烂伤口（${festeringWounds[1]} 层）`, core, `潰爛傷口（${festeringWounds[1]} 層）`);
  }

  const mMineThrow = core.match(/^Mine Throw Count \((\d+) Mines\)$/i);
  if (mMineThrow) {
    return uiText(
      locale,
      `地雷单次投掷（${mMineThrow[1]} 颗）`,
      core,
      `地雷單次投擲（${mMineThrow[1]} 顆）`,
    );
  }

  const mHollowClones = core.match(/^Hollow Form Clones \(×(\d+)\)$/i);
  if (mHollowClones) {
    return uiText(
      locale,
      `虚空魅影分身（×${mHollowClones[1]}）`,
      core,
      `空無型態分身（×${mHollowClones[1]}）`,
    );
  }

  const mTailwindStacks = core.match(/^Tailwind \((\d+)\)$/i);
  if (mTailwindStacks) {
    return uiText(
      locale,
      `顺风（${mTailwindStacks[1]} 层）`,
      core,
      `順風（${mTailwindStacks[1]} 層）`,
    );
  }

  const mechanicCount = core.match(/^(Rage|Affliction Charges|Corrupted Items Equipped|Incision) \((\d+)\)$/);
  if (mechanicCount) {
    const label = localizeCoreSource(mechanicCount[1]!, locale, game, context);
    return `${label} (${mechanicCount[2]})`;
  }

  const mLv = core.match(/^Level (\d+)$/);
  if (mLv) {
    return `${uiText(locale, '角色等级', 'Level', '角色等級')} ${mLv[1]}`;
  }

  // Standalone unique/gem names (e.g. `Watcher's Eye (Precision)`, `Righteous Fire (Lv.20)`)
  const itemFallback = localizeItemNameIfKnown(core, locale, game, undefined, context);
  if (itemFallback !== core) return itemFallback;
  const gemFallback = localizeGemNameIfKnown(core, locale, game);
  if (gemFallback !== core) return gemFallback;

  // Standalone passive node with qualifier (e.g. `Feathered Fletching (Projectile Speed)`)
  const mNodeQual = core.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (mNodeQual) {
    const rawNode = mNodeQual[1]!.trim();
    const rawQual = mNodeQual[2]!.trim();
    const locNode = localizePassiveNodeName(rawNode, locale, context);
    const qualTuple = ownLabel(QUALIFIER_TAG_LABELS, rawQual.toLowerCase());
    if (locNode !== rawNode || qualTuple) {
      const locQual = qualTuple ? uiText(locale, ...qualTuple) : rawQual;
      return `${locNode} (${locQual})`;
    }
  }

  const nodeFallback = localizePassiveNodeName(core, locale, context);
  if (nodeFallback !== core) return nodeFallback;

  return core;
}

/** Localizes formatted breakdown value strings (e.g. `3.1 (0.1% Life)` -> `3.1 (0.1% 生命)`). */
export function localizeBreakdownValue(value: number | string, locale: Locale): string {
  if (typeof value === 'number') return String(value);
  const compactBoundMatch = value.match(/^≥\s*(\d+(?:\.\d+)?)([TBM])$/);
  if (compactBoundMatch) {
    const mult = compactBoundMatch[2] === 'T' ? 1e12 : compactBoundMatch[2] === 'B' ? 1e9 : 1e6;
    return formatCompactHitBound(Number(compactBoundMatch[1]) * mult, locale);
  }
  if (locale === 'en') return value;
  return value
    .replace(/\b(?:All|Ele|Phys|Fire|Cold|Light|Chaos)(?=\s+\d+(?:\.\d+)?%)/g, (scope) => {
      if (scope === 'All') return '全部';
      const key = scope === 'Light' ? 'lightning' : scope.toLowerCase();
      return uiText(locale, ...DAMAGE_TYPE_TAG_LABELS[key]!);
    })
    .replace(/%\s*Life\)/g, uiText(locale, '% 生命)', '% Life)', '% 生命)'))
    .replace(/%\s*ES\)/g, uiText(locale, '% 能量护盾)', '% ES)', '% 能量護盾)'))
    .replace(/\(\+\s*ES\)/g, uiText(locale, '(+ 能量护盾)', '(+ ES)', '(+ 能量護盾)'))
    .replace(/%\s*faster start\b/g, uiText(locale, '% 加速开始充能', '% faster start', '% 加速開始充能'))
    .replace(/\s*\(max\s+(\d+(?:\.\d+)?)%\)/g, (_m, pct: string) =>
      uiText(locale, `（上限 ${pct}%）`, ` (max ${pct}%)`, `（上限 ${pct}%）`),
    );
}

// PoE 2 totem names must also be available before the gem catalog loads.
const embankmentTotems: Record<string, [string, string, string]> = {
  'Ancestral Warrior Totem': ['先祖战士图腾', 'Ancestral Warrior Totem', '先祖戰士圖騰'],
  'Artillery Ballista': ['火力弩炮', 'Artillery Ballista', '火砲砲塔'],
  'Dark Effigy': ['黑暗塑像', 'Dark Effigy', '黑暗雕像'],
  'Mortar Cannon': ['迫击大炮', 'Mortar Cannon', '迫擊砲'],
  'Shockwave Totem': ['震波图腾', 'Shockwave Totem', '震波圖騰'],
  'Siege Ballista': ['攻城炮台', 'Siege Ballista', '攻城炮台'],
  'Spell Totem': ['法术图腾', 'Spell Totem', '法術圖騰'],
};

/** Localizes calc breakdown provenance strings (`Support: ...`, `Item (Gloves): ...`,
 * `Socketed (Gloves): ...`, `Tree: ...`, `Ascendancy: ...`, `Anoint: ...`, `Config: ...`,
 * `Pantheon: ...`, `Spectre: ...`, `Hit Confirmation (...)`, trailing `[Physical]`..`[Chaos]`,
 * `[Phys → Cold]`, `[Phys Extra Cold]`, `(Enemy)` tags, etc.) for Chinese UI and strips
 * PoE 2 `[Key|Display]` inline markup across all locales.
 */
export function localizeBreakdownSource(
  rawSource: string,
  locale: Locale,
  game?: GameId,
  context?: BreakdownSourceContext,
): string {
  const cleaned = stripPoe2Markup(rawSource).replace(/\bFourUnique\w+\b/gi, id => plannerUniqueLabel(id, locale, context));
  if (locale === 'en') return cleaned;
  const embankment = cleaned.match(/^Embankment(?::\s*(.+)|\s+\((.+)\))$/);
  if (embankment) {
    const name = embankment[1] ?? embankment[2]!;
    const label = ownLabel(embankmentTotems, name);
    const totem = label ? uiText(locale, ...label) : localizeGemNameIfKnown(name, locale, 'poe2');
    return uiText(locale, '壁垒光环', 'Embankment', '陣地光環') + (embankment[2] ? `（${totem}）` : `：${totem}`);
  }
  const { core, suffix } = peelTrailingProvenanceSuffixes(cleaned, locale, game ?? context?.build?.game, context);
  return stripPoe2Markup(`${localizeCoreSource(core, locale, game, context)}${suffix}`);
}
