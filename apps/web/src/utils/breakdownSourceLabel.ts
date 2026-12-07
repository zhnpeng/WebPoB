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
  getClusterNotable,
  getLocalizedBaseName,
  getLocalizedUniqueName,
} from '@webpob/data';
import { getSlotLabel, localizeText, uiText } from '@webpob/i18n';
import { resolveLocalizedItemDisplay } from './itemDisplayName';

export interface BreakdownSourceContext {
  build?: Build;
  tree?: PassiveTreeData;
  nodeNameMap?: ReadonlyMap<string, LocalizedText>;
}

export type BreakdownSourceCategory = 'gear' | 'tree' | 'skills' | 'auras' | 'config';

/**
 * Builds an O(1) lowercase-English-name -> LocalizedText lookup map from a PassiveTreeData
 * so `CalcsTab` can localize `Tree: <name>`, `Ascendancy: <name>`, `Anoint: <name>`, etc.
 */
export function buildPassiveNodeNameMap(tree?: PassiveTreeData | null): Map<string, LocalizedText> {
  const map = new Map<string, LocalizedText>();
  if (!tree) return map;
  for (const node of Object.values(tree.nodes)) {
    const en = node.name?.en?.trim();
    if (!en) continue;
    const key = en.toLowerCase();
    // Prefer entries that actually carry a Chinese translation
    const existing = map.get(key);
    if (!existing || (!existing.zh && node.name.zh) || (!existing.zhTw && node.name.zhTw)) {
      map.set(key, node.name);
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
  if (
    /^(?:Item\s*\(|Socketed\s*\(|Weapon\b|Dual Wield|Main Hand|Off Hand|Unarmed Base|Necromantic Talisman|Unique:)/i.test(s) ||
    /^Support:.*\((?:Helmet|Body Armour|Gloves|Boots|Weapon\s+\d|Amulet|Ring\s+\d|Belt)\s+Lv\.\d+\)/i.test(s)
  ) {
    return 'gear';
  }
  if (
    /^(?:Tree:|Ascendancy:|Mastery:|Anoint:|Keystone:|Cluster (?:Notable|Small)|Jewel\s*\(|Timeless Jewel|Class:)/i.test(s)
  ) {
    return 'tree';
  }
  if (
    /^(?:Aura\/Buff:|Aura:|Curse:|Mark:|Spectre:|Companion:|Animate Guardian:|Minion aura:|Party|Phantasmal Might|Righteous Fire)/i.test(s)
  ) {
    return 'auras';
  }
  if (/^(?:Support:|Channel support:|Skill:|Skill Base |Fixed Skill Base|Trap Base |Mine Base |Mine Throw Count|Hollow Form |Trigger Rate:|Snipe|Channelled Snipe|Uptime Scaled)/i.test(s)) {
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
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
  'Amulet',
  'Ring 1',
  'Ring 2',
  'Ring 3',
  'Belt',
  'Flask 1',
  'Flask 2',
  'Flask 3',
  'Flask 4',
  'Flask 5',
];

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

const QUALIFIER_TAG_LABELS: Record<string, [string, string, string]> = {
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

const EXACT_PROVENANCE_LABELS: Record<string, [string, string, string]> = {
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
  'crossbow reload cycle': ['战弩装填周期', 'Crossbow Reload Cycle', '戰弩裝填週期'],
  'instant skill': ['瞬发技能', 'Instant Skill', '瞬發技能'],
  'zero crossbow bolts': ['战弩弹药为 0', 'Zero Crossbow Bolts', '戰弩彈藥為 0'],
  'no attack / cast time': ['无攻击 / 施法时间', 'No Attack / Cast Time', '無攻擊 / 施放時間'],
  'hollow form channel base': ['虚空魅影引导基础速率', 'Hollow Form Channel Base', '空無型態引導基礎速率'],
  'action speed (tailwind / boots)': [
    '行动速度（顺风 / 鞋履）',
    'Action Speed (Tailwind / Boots)',
    '行動速度（順風 / 鞋子）',
  ],
  'custom mod': ['自定义词缀', 'Custom Mod', '自訂詞綴'],
  'custom mods': ['自定义词缀', 'Custom Mods', '自訂詞綴'],
  'character base': ['角色基础', 'Character Base', '角色基礎'],
  base: ['角色基础', 'Base', '角色基礎'],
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
};

const PREFIX_PROVENANCE_LABELS: ReadonlyArray<[string, [string, string, string]]> = [
  ['Support: ', ['辅助宝石', 'Support', '輔助寶石']],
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
  ['Custom Mod: ', ['自定义词缀', 'Custom Mod', '自訂詞綴']],
];

function stripPoe2Markup(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2');
}

function localizeSlotName(slot: string, locale: Locale): string {
  if (KNOWN_SLOTS.includes(slot as EquipmentSlotId)) {
    return getSlotLabel(locale, slot as EquipmentSlotId);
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
    for (const g of order) {
      const hit = findGemByName(g, candidate);
      if (hit) return localizeText(hit.name, locale);
    }
    return null;
  };
  const direct = lookup(trimmed);
  if (direct) return direct;

  // Handle level- or note-decorated gem provenance such as `Unholy Trinity (Lv.20)` or `Rage (Lv.20, >=10 Rage)`
  const mDecorated = trimmed.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (mDecorated) {
    const baseHit = lookup(mDecorated[1]!.trim());
    if (baseHit) {
      return `${baseHit} (${mDecorated[2]!.trim()})`;
    }
  }
  return rawName;
}

function localizeItemNameIfKnown(
  rawName: string,
  locale: Locale,
  game?: GameId,
  slot?: string,
  context?: BreakdownSourceContext,
): string {
  const trimmed = rawName.trim();
  if (!trimmed) return rawName;
  const effectiveGame: GameId = game ?? context?.build?.game ?? 'poe1';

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
    const locBase = getLocalizedUniqueName(basePart, locale, effectiveGame);
    if (locBase !== basePart) {
      const locTag = localizeGemNameIfKnown(tagPart, locale, effectiveGame);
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

  // Try official unique dictionary, then base item dictionary
  const uniqueHit = getLocalizedUniqueName(trimmed, locale, effectiveGame);
  if (uniqueHit !== trimmed) return uniqueHit;
  const baseHit = getLocalizedBaseName(trimmed, locale, effectiveGame);
  if (baseHit !== trimmed) return baseHit;

  // Match by equipped item in build when exact name matches an item in `build.items`
  if (slot && context?.build) {
    const eqId = context.build.equipped[slot as EquipmentSlotId];
    const eqItem = eqId ? context.build.items[eqId] : undefined;
    if (eqItem && eqItem.name.trim() === trimmed) {
      const disp = resolveLocalizedItemDisplay(eqItem, locale, effectiveGame);
      if (disp.listTitle && disp.listTitle !== trimmed) return disp.listTitle;
    }
  }

  return trimmed;
}

function localizePassiveNodeName(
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
    for (const node of Object.values(context.tree.nodes)) {
      if (node.name?.en?.trim().toLowerCase() === lower) {
        return localizeText(node.name, locale);
      }
    }
  }
  const clusterHit = getClusterNotable(trimmed);
  if (clusterHit) {
    return localizeText(
      { en: clusterHit.en, zh: clusterHit.zh ?? clusterHit.en, ...(clusterHit.zhTw ? { zhTw: clusterHit.zhTw } : {}) },
      locale,
    );
  }
  return rawName;
}

function localizeSpectreOrCompanionRest(
  rest: string,
  locale: Locale,
  game?: GameId,
): string {
  const effectiveGame: GameId = game ?? 'poe1';
  const mWithMonster = rest.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (mWithMonster) {
    const left = mWithMonster[1]!.trim();
    const right = mWithMonster[2]!.trim();
    const leftExact = EXACT_PROVENANCE_LABELS[left.toLowerCase()];
    const leftMonster = findSpectreCompanionEntry(effectiveGame, left);
    const locLeft = leftExact
      ? uiText(locale, ...leftExact)
      : leftMonster
        ? localizeText(leftMonster.name, locale)
        : localizeGemNameIfKnown(left, locale, effectiveGame);
    const rightExact = EXACT_PROVENANCE_LABELS[right.toLowerCase()];
    const rightMonster = findSpectreCompanionEntry(effectiveGame, right);
    const locRight = rightExact
      ? uiText(locale, ...rightExact)
      : rightMonster
        ? localizeText(rightMonster.name, locale)
        : right;
    return `${locLeft} (${locRight})`;
  }
  const directMonster = findSpectreCompanionEntry(effectiveGame, rest);
  if (directMonster) return localizeText(directMonster.name, locale);
  return localizeGemNameIfKnown(rest, locale, effectiveGame);
}

/**
 * Extracts and localizes known trailing suffixes (`[Physical]..[Chaos]`, `[Implicit]`,
 * `(Enemy)`, `(Enemy Res)`, `(Enemy Debuff)`, `(Boss Curse Effect)`, `(Squire)`, `(Quality)`, etc.)
 * so prefix + core + suffix are all cleanly localized without leaking English tags.
 */
function peelTrailingProvenanceSuffixes(
  input: string,
  locale: Locale,
): { core: string; suffix: string } {
  let core = input.trim();
  const localizedSuffixes: string[] = [];

  for (let guard = 0; guard < 6; guard++) {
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
    const mAttrParen = core.match(/\s*\((Strength|Dexterity|Intelligence)\s+(\d+)\)$/i);
    if (mAttrParen) {
      localizedSuffixes.unshift(
        ` (${localizeAttrName(mAttrParen[1]!, locale)} ${mAttrParen[2]})`,
      );
      core = core.slice(0, mAttrParen.index).trimEnd();
      continue;
    }
    break;
  }

  return { core, suffix: localizedSuffixes.join('') };
}

function localizeCoreSource(
  core: string,
  locale: Locale,
  game?: GameId,
  context?: BreakdownSourceContext,
): string {
  const exact = EXACT_PROVENANCE_LABELS[core.toLowerCase()];
  if (exact) {
    return uiText(locale, ...exact);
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

  const mSup = core.match(/^Support:\s*(.+?)\s*\(([^)]+)\s+Lv\.(\d+)\)$/);
  if (mSup) {
    const slotText = localizeSlotName(mSup[2]!, locale);
    const localizedGem = localizeGemNameIfKnown(mSup[1]!, locale, game);
    return `${uiText(locale, '装备自带辅助', 'Item Support', '裝備自帶輔助')} (${slotText} Lv.${mSup[3]}): ${localizedGem}`;
  }

  for (const [prefix, tuple] of PREFIX_PROVENANCE_LABELS) {
    if (core.startsWith(prefix)) {
      const rest = core.slice(prefix.length).trim();
      const isGemPrefixed =
        prefix === 'Support: ' ||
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
        prefix === 'Keystone: ';
      const isSpectrePrefixed = prefix === 'Spectre: ' || prefix === 'Companion: ';
      const localizedRest = EXACT_PROVENANCE_LABELS[rest.toLowerCase()]
        ? uiText(locale, ...EXACT_PROVENANCE_LABELS[rest.toLowerCase()]!)
        : isSpectrePrefixed
          ? localizeSpectreOrCompanionRest(rest, locale, game)
          : isTreePrefixed
            ? localizePassiveNodeName(rest, locale, context)
            : prefix === 'Trigger Rate: '
              ? (() => {
                  const gemLoc = localizeGemNameIfKnown(rest, locale, game);
                  return gemLoc !== rest ? gemLoc : localizeItemNameIfKnown(rest, locale, game, undefined, context);
                })()
              : isGemPrefixed
                ? localizeGemNameIfKnown(rest, locale, game)
                : prefix === 'Unique: ' || prefix === 'Animate Guardian: '
                  ? localizeItemNameIfKnown(rest, locale, game, undefined, context)
                  : rest;
      return `${uiText(locale, ...tuple)}: ${localizedRest}`;
    }
  }

  const mFlask = core.match(/^Flask \(([^)]+)\):\s*(.+)$/);
  if (mFlask) {
    const rawSlot = mFlask[1]!;
    const slotText = localizeSlotName(rawSlot, locale);
    const locName = localizeItemNameIfKnown(mFlask[2]!, locale, game, rawSlot, context);
    return `${uiText(locale, '药剂', 'Flask', '藥劑')} (${slotText}): ${locName}`;
  }

  const mCluster = core.match(/^Cluster (Notable|Small) \((\d+)\):\s*(.+)$/);
  if (mCluster) {
    const isNotable = mCluster[1] === 'Notable';
    const nodeId = Number(mCluster[2]);
    const rawLabel = mCluster[3]!.trim();
    const kind = isNotable
      ? uiText(locale, '星团核心', 'Cluster Notable', '星團核心')
      : uiText(locale, '星团小点', 'Cluster Small', '星團小點');
    if (isNotable) {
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

  const mJewel = core.match(/^Jewel \((\d+)\):\s*(.+)$/);
  if (mJewel) {
    const nodeId = Number(mJewel[1]);
    const rawLabel = mJewel[2]!.trim();
    let locJewel = localizeItemNameIfKnown(rawLabel, locale, game, undefined, context);
    if (locJewel === 'Item' && context?.build) {
      const jewelId = context.build.tree.socketedJewels?.[nodeId];
      const jewelItem = jewelId ? context.build.items[jewelId] : undefined;
      if (jewelItem) {
        const disp = resolveLocalizedItemDisplay(jewelItem, locale, game ?? context.build.game);
        locJewel = disp.listTitle || disp.displayBase;
      }
    }
    return `${uiText(locale, '珠宝', 'Jewel', '珠寶')}: ${locJewel}`;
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

  const mAttr = core.match(/^(Strength|Dexterity|Intelligence) \((\d+)\)$/i);
  if (mAttr) {
    return `${localizeAttrName(mAttr[1]!, locale)} (${mAttr[2]})`;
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
    const qualTuple = QUALIFIER_TAG_LABELS[rawQual.toLowerCase()];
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
  if (locale === 'en') return value;
  return value.replace(/%\s*Life\)/g, uiText(locale, '% 生命)', '% Life)', '% 生命)'));
}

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
  const cleaned = stripPoe2Markup(rawSource);
  if (locale === 'en') return cleaned;
  const { core, suffix } = peelTrailingProvenanceSuffixes(cleaned, locale);
  return `${localizeCoreSource(core, locale, game, context)}${suffix}`;
}
