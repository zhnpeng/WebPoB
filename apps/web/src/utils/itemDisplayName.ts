import { parseTimelessJewel, POE2_TIMELESS_SEED_BOUNDS, POE2_TIMELESS_TRADE_STAT_IDS } from '@webpob/calc';
import { poe2BaseHeader } from '@webpob/codec';
import { isOffHandWeaponSlot, isMainHandWeaponSlot } from '@webpob/core';
import type { EquipmentSlotId, GameId, Item, Locale } from '@webpob/core';
import {
  findGemByName,
  getLocalizedBaseName,
  getLocalizedUniqueName,
  getUniquesForGame,
  listBaseItemsForGame,
  lookupBaseNameZh,
  lookupUniqueNameByStableId,
  type CompactUniqueVariant,
  lookupUniqueNameEnFromZh,
  lookupUniqueOfficialBaseZh,
  resolveBaseItemName,
} from '@webpob/data';
import { localizeStatLine, localizeText, toSimplifiedZh, toTraditionalZh, uiText, UI_MESSAGES, type MessageKey } from '@webpob/i18n';
import { inferWeaponTradeCategory } from './tradeWeightedSum';

const HAS_CJK_RE = /[\u3400-\u9fff]/;
const TRADE_BASE_PLACEHOLDER_RE = /^(?:Custom|New) Item$/i;

export function isMeaningfulTraditionalName(value: string | undefined, _english?: string): value is string {
  return Boolean(value?.trim() && HAS_CJK_RE.test(value));
}

export type TradeRealm = 'intl' | 'tencent';
export type TradeLeague = 'current' | 'standard';
export type TradeStatusOption = 'any' | 'securable' | 'online';

export interface LocalizedItemDisplay {
  displayName: string;
  displayBase: string;
  subtitle: string;
  /** Primary title for compact gear lists (base-first for EN-imported Rare/Magic in CJK locales). */
  listTitle: string;
  /** Secondary muted label for compact gear lists (e.g. random EN Rare name or Unique base). */
  listSecondary: string;
}

type LocalizableItemFields = Pick<
  Item,
  'name' | 'nameZh' | 'nameZhTw' | 'baseName' | 'baseNameZh' | 'baseNameZhTw' | 'rarity'
> &
  Partial<Pick<Item, 'slotType' | 'armourStats' | 'weaponStats' | 'implicits' | 'explicits' | 'rawText' | 'corrupted' | 'variant'>>;

export function getDefaultTradeStatus(realm: TradeRealm): TradeStatusOption {
  // Tencent CN Trade (PoE 1 & PoE 2) only accepts `securable` ("立即购买") in `/api/trade{,2}/data/filters`.
  return realm === 'tencent' ? 'securable' : 'any';
}

/** Resolve a non-unique base to the official Trade type for the destination realm. */
export function resolveTradeBaseName(
  item: Pick<Item, 'baseName' | 'baseNameZh' | 'baseNameZhTw'>,
  game: GameId,
  realm: TradeRealm,
): string | undefined {
  const tradeName = (base: string) => (game === 'poe2' ? poe2BaseHeader(base).displayName : base).trim();
  const names = [item.baseName, item.baseNameZh, item.baseNameZhTw];
  const isAmbiguousCjkBaseForIntl = (cjkName: string): boolean => {
    const simplified = toSimplifiedZh(tradeName(cjkName));
    const distinctEn = new Set<string>();
    for (const { name } of listBaseItemsForGame(game)) {
      const zh = lookupBaseNameZh(name, game);
      if (zh && toSimplifiedZh(tradeName(zh)) === simplified) {
        distinctEn.add(tradeName(name));
        if (distinctEn.size > 1) return true;
      }
    }
    return false;
  };
  for (const raw of names) {
    const name = raw?.trim();
    if (!name || TRADE_BASE_PLACEHOLDER_RE.test(name)) continue;
    if (realm === 'intl' && HAS_CJK_RE.test(name) && isAmbiguousCjkBaseForIntl(name)) continue;
    const en = resolveBaseItemName(name, game) ?? resolveBaseItemName(tradeName(name), game);
    if (!en || HAS_CJK_RE.test(en)) continue;
    if (realm === 'intl') return tradeName(en);
    const zh = lookupBaseNameZh(en, game);
    if (zh && HAS_CJK_RE.test(zh)) return tradeName(zh);
  }
  if (realm === 'tencent') {
    // Some bases share one official Tencent label, so their English lookup is ambiguous.
    const localized = names.filter((name): name is string => Boolean(name && HAS_CJK_RE.test(name)))
      .map(name => toSimplifiedZh(tradeName(name.trim())));
    if (localized.length) {
      for (const { name } of listBaseItemsForGame(game)) {
        const zh = lookupBaseNameZh(name, game);
        if (zh && localized.includes(tradeName(zh))) return tradeName(zh);
      }
    }
  } else {
    // A build can open before its game catalog has loaded.
    const base = tradeName(item.baseName.trim());
    if (base && !HAS_CJK_RE.test(base) && !TRADE_BASE_PLACEHOLDER_RE.test(base)) return base;
  }
  return undefined;
}

/**
 * Resolves a base item type name into the requested locale (`en`, `zh-CN`, or `zh-TW`),
 * honoring explicit `baseNameZh` / `baseNameZhTw` overrides when present and falling back
 * to loaded official base/unique dictionaries for English-imported builds.
 */
export function resolveLocalizedBaseName(
  baseName: string,
  locale: Locale,
  game: GameId,
  baseNameZh?: string,
  baseNameZhTw?: string,
): string {
  const rawBase = baseName.trim();
  if (!rawBase) return '';
  if (locale === 'en') {
    return HAS_CJK_RE.test(rawBase) ? (resolveBaseItemName(rawBase, game) ?? rawBase) : rawBase;
  }
  if (locale === 'zh-CN') {
    if (baseNameZh?.trim()) return baseNameZh.trim();
    const cnFromDict = getLocalizedBaseName(rawBase, 'zh-CN', game);
    if (cnFromDict !== rawBase && HAS_CJK_RE.test(cnFromDict)) return cnFromDict;
    return rawBase;
  }
  // zh-TW
  if (isMeaningfulTraditionalName(baseNameZhTw, rawBase)) return baseNameZhTw.trim();
  const twFromOverlay = getLocalizedBaseName(rawBase, 'zh-TW', game);
  if (twFromOverlay !== rawBase && HAS_CJK_RE.test(twFromOverlay)) return twFromOverlay;
  if (baseNameZh?.trim()) return toTraditionalZh(baseNameZh.trim());
  const cnFromDict = getLocalizedBaseName(rawBase, 'zh-CN', game);
  if (cnFromDict !== rawBase && HAS_CJK_RE.test(cnFromDict)) return toTraditionalZh(cnFromDict);
  return rawBase;
}

// Catalog captions are shorthand, often just a modifier group rather than a
// complete stat line. Keep the vocabulary separate from gem and passive names.
const VARIANT_TERMS: Record<string, string> = {
  Current: '当前版本', None: '无', Tree: '天赋树', Conqueror: '征服者', Devotion: '奉献',
  Strength: '力量', Dexterity: '敏捷', Intelligence: '智慧', Attributes: '属性',
  Armour: '护甲', Evasion: '闪避', 'Evasion Rating': '闪避值', ES: '能量护盾', 'Energy Shield': '能量护盾',
  Life: '生命', Mana: '魔力', 'Life Regen': '生命再生', 'Mana Regen': '魔力再生', 'Energy Shield Regen': '能量护盾再生',
  Quality: '品质', 'Accuracy Rating': '命中值', 'Global Defences': '全域防御', 'Global Physical Damage': '全域物理伤害',
  Fire: '火焰', Lightning: '闪电', Light: '闪电', Cold: '冰霜', Chaos: '混沌', Physical: '物理', Elemental: '元素',
  Attack: '攻击', Spell: '法术', Totem: '图腾', Brand: '烙印', Channelling: '吟唱', Area: '范围',
  Freeze: '冰冻', Ignite: '点燃', Shock: '感电', Scorch: '灼烧', Brittle: '脆弱', Sap: '精疲力尽',
  Damage: '伤害', Resistance: '抗性', 'Damage Reduction': '伤害减免', 'Physical Damage Reduction': '物理伤害减免',
  'Attack Speed': '攻击速度', 'Cast Speed': '施法速度', 'Attack/Cast Speed': '攻击和施法速度',
  'Movement Speed': '移动速度', 'Action Speed': '行动速度', 'Projectile Speed': '投射物速度', 'Proj. Speed': '投射物速度',
  'Crit Chance': '暴击率', 'Global Crit Chance': '全域暴击率', 'Crit Multiplier': '暴击伤害加成',
  'Chance to Freeze, Shock and Ignite': '冰冻、感电和点燃几率', 'Area of Effect': '效果区域',
  'Item Quantity': '物品数量', Quantity: '物品数量', 'Item Rarity': '物品稀有度',
  'Maximum number of Raised Zombies': '魔卫数量上限', 'Gain Physical as random Element': '物理伤害附加为随机元素伤害',
  'Extra Pierces': '额外穿透目标', 'Damage over Time Multiplier': '持续伤害加成',
  'Additional Projectile': '额外投射物', 'Freeze Enemies when Hit': '被击中时冰冻敌人',
  'Cooldown Recovery': '冷却回复', 'Herald Gem Levels': '捷光环宝石等级', 'Skill Gem Levels': '技能宝石等级',
  'Skill Gem Quality': '技能宝石品质', 'Ignore Physical Damage Reduction': '无视物理伤害减免',
  'Ignore Phys. Dmg. Reduction': '无视物理伤害减免', 'Mark Effect': '印记效果',
  'Life as Extra Armour': '根据生命获得额外护甲', 'Maximum Spectres': '幽魂数量上限',
  'Minimum Charges': '能量球数量下限', 'Minion Damage over Time Multiplier': '召唤生物持续伤害加成',
  'Unaffected by Ignite': '不受点燃影响', 'Utility Flask Charges': '功能药剂充能',
  'Additional Exerted Attack': '额外竭尽攻击', 'Withered Effect': '枯萎效果',
  Endurance: '耐力球', Frenzy: '狂怒球', Power: '暴击球', Charge: '能量球', 'Min Power Charge': '暴击球数量下限',
  'Granite Flask Effect': '坚岩药剂效果', 'Ruby Flask Effect': '红玉药剂效果',
  'Sapphire Flask Effect': '蓝玉药剂效果', 'Topaz Flask Effect': '黄玉药剂效果',
  'Trap Throwing Speed': '陷阱投掷速度', 'Lucky Crit Chance while Focused': '专注时暴击率幸运',
  Acceleration: '加速', Brutal: '残暴', Diamond: '钻石', Echoing: '回响', Gloom: '幽暗',
  'Greater Freezing': '高阶冰冻', 'Greater Shocking': '高阶感电', 'Greater Skeletal': '高阶骷髅',
  Impenetrable: '坚不可摧', Massive: '巨型', Replenishing: '补给', Resonating: '共鸣',
  Rhoa: '恐喙鸟', Snake: '蛇', Ursa: '巨熊', 'Two-Toned Boots': '异色鞋',
  'Two Modifiers remaining': '剩余 2 条词缀', 'One Modifier remaining': '剩余 1 条词缀',
  Shaper: '塑界者', 'Uber Elder': '终极长老', Venarius: '维纳留斯', Sirus: '赛勒斯', Maven: '贤主',
  'Searing Exarch': '焚界者', 'The Eater of Worlds': '灭界者', 'Incarnation of Neglect': '忽视化身',
  'Incarnation of Fear': '恐惧化身', 'Incarnation of Dread': '惊惧化身', '+1 Poison': '额外施加 1 层中毒',
  '+1 Projectile': '投射物数量 +1', 'Random Extra Damage': '随机额外伤害', 'Full Life Leech': '满血时保留生命偷取',
  'Body Transfiguration': '肉体幻化', 'Mind Transfiguration': '心灵幻化', 'Soul Transfiguration': '灵魂幻化',
  'Lucky Damage': '伤害幸运', 'Triple Damage': '三倍伤害', Moonfall: '月陨', 'Random Shrine': '随机神殿',
  'Damage Taken is Leeched as Life': '受到的伤害转为生命偷取', 'Stun Avoidance': '避免眩晕',
  'Reduced Reflected Damage Taken': '受到的反射伤害降低', 'Physical Damage can Ignite': '物理伤害可以点燃',
  'Ignited enemies have Malediction': '被点燃的敌人受到恶语术', 'Additional Curse': '额外诅咒',
  'Ignite Spread': '点燃扩散', 'Ignite Leech': '点燃偷取',
  Murderous: '凶残之凝珠宝', Searching: '锐利之凝珠宝', Intimidate: '威吓', Fortify: '护体', Rage: '怒火',
  Maim: '瘫痪', Blind: '致盲', Onslaught: '猛攻', 'Mine Laying Speed': '地雷投掷速度',
  'Focus Spell Trigger': '专注时触发法术', 'Focus Ailment Duration': '专注时异常状态持续时间',
  'Avoid Elemental Damage': '避免元素伤害', 'Additional Minions': '额外召唤生物', 'Minion Life': '召唤生物生命',
  '+2 AoE Gems': '范围宝石等级 +2', 'inc AoE': '效果区域扩大', '+2 Proj Gems': '投射物宝石等级 +2',
  Pierce: '穿透', '+2 Melee Gems': '近战宝石等级 +2', 'Strike Range': '打击距离', '+2 Gems': '宝石等级 +2',
  'Inc Evasion while Focused': '专注时闪避值提高', 'Physical Damage Reduction while Focused': '专注时物理伤害减免',
  'Inc Corpse Life': '尸体生命提高', 'Attack/Cast Speed if consumed corpse': '消耗灵柩后的攻击和施法速度',
  'Take no Crit Damage if Recharge': '开始充能后不受额外暴击伤害', 'Damage if consumed corpse': '消耗灵柩后的伤害',
  'Animated Weapons': '幻化武器', 'Summoned Golems': '召唤的魔像', 'Summoned Raging Spirits': '召唤的愤怒狂灵',
  'Raised Spectres': '幽魂', 'Raised Spiders': '蜘蛛', 'Raised Zombies': '魔卫', 'Summoned Reapers': '召唤的夺魂镰',
  'Sentinels of Absolution': '赦罪哨兵', 'Sentinels of Dominance': '霸气哨兵', 'Sentinels of Purity': '纯净哨兵',
  'Summoned Holy Relics': '召唤的圣物', 'Summoned Phantasms': '召唤的幻灵', 'Summoned Skeletons': '召唤的魔侍',
  'Summoned Spectral Wolves': '召唤的幽狼', 'Living Lightning': '活体闪电', 'Holy Armaments': '神圣武装',
  'Mana Cost': '魔力消耗', Reservation: '保留', 'Curse Effect': '诅咒效果', 'Skill Effect Duration': '技能效果持续时间',
  Crushed: '碾压', 'Aura Effect': '光环效果', Malediction: '恶语术', 'Minion Crit Multi': '召唤生物暴击伤害加成',
  'Impale Chance': '穿刺几率', 'Impale Overwhelm': '穿刺压制物理伤害减免', 'Impale Effect': '穿刺效果',
  'Small Ring': '小型圆环', 'Medium Ring': '中型圆环', 'Large Ring': '大型圆环', 'Very Large Ring': '超大型圆环',
  'Massive Ring': '巨型圆环', Uber: '终极', Axe: '斧', Claw: '爪', Dagger: '匕首', Mace: '锤', Sword: '剑',
  Deshret: '德什雷特', 'Wind Dancer': '风舞者', Chitus: '奇塔斯', 'Supreme Ego': '至高自我',
  Zerphi: '泽佛伊', 'Eternal Youth': '永恒青春', Mazcotl: '玛兹科托', Kiloava: '基洛瓦',
  'Glancing Blows': '斗转星移', 'The Agnostic': '不可知论',
  'Effect of non-Damaging Ailments': '非伤害型异常状态效果', 'Elemental Ailment Duration': '元素异常状态持续时间',
  'Duration of Curses': '诅咒持续时间', 'Minion Attack and Cast Speed': '召唤生物攻击和施法速度',
  'Minions Accuracy Rating': '召唤生物命中值', 'Skill Cost': '技能消耗', 'Non-Curse Aura Effect': '非诅咒光环效果',
  'Defences from Shield': '盾牌提供的防御', 'Minion Damage affects you': '召唤生物伤害也影响你',
  'Minion Attack Speed affects you': '召唤生物攻击速度也影响你', 'Minion Cast Speed affects you': '召唤生物施法速度也影响你',
  'Cast Speed with Minion Skills': '召唤生物技能施法速度', 'Minions are Aggressive': '召唤生物具有侵略性',
  Thunder: '闪电之捷', Ash: '灰烬之捷', Ice: '寒冰之捷', Purity: '纯净之捷', Agony: '苦痛之捷',
  'Skill Reservation': '技能保留', 'Buff Effect': '增益效果', 'Max Resistance': '抗性上限',
  'Sentinel Damage': '哨兵伤害', 'Agony Damage': '苦痛爬行者伤害', 'More Damage': '伤害总增',
  'Less souls': '所需灵魂减少', 'Regain Souls': '重新获得灵魂', 'Ignore resistances': '无视抗性',
  'Grant Elusive': '获得灵巧', Tailwind: '尾流', 'Soul Gain Prevention Duration': '阻灵术持续时间',
  'Focus Shock Nearby Enemies': '专注时使周围敌人感电', 'Reflect Immune': '免疫反射伤害',
  'Reduced Extra Damage from Crits': '受到的额外暴击伤害降低', 'No Monster Suppress': '怪物无法压制你的法术',
  'No Enemy Pen': '元素抗性无法被穿透', 'Charges cannot be stolen': '能量球无法被窃取',
  'Burning Ground Immune': '不受燃烧地面影响', 'Shocked Ground Immune': '不受感电地面影响',
  'Desecrated Ground Immune': '不受腐化地面影响', 'Chilled Ground Immune': '不受冰缓地面影响',
  'Enemies Cannot Leech Life': '敌人无法偷取生命', 'Reduced Curse Effect': '受到的诅咒效果降低',
  'Attacks Cannot Be Blocked': '攻击无法被格挡', 'Avoid Chained Projectiles': '避免连锁投射物',
  'Armour during Soul Gain Prevention': '阻灵术期间的护甲', 'Level of Socketed Support Gems': '插槽内辅助宝石等级',
  'Maximum Number of Spectres': '幽魂数量上限', 'Spectre Max Resistances': '幽魂抗性上限',
  'Spectre Additional Projectiles': '幽魂额外投射物', 'Spectre Flat Crit': '幽魂基础暴击率', 'Spectre Increased AoE': '幽魂效果区域',
  'Minion Damage per Spectre': '每个幽魂提供召唤生物伤害', 'Spell Damage per Skeleton': '每个魔侍提供法术伤害',
  'Attack Damage per Zombie': '每个魔卫提供攻击伤害', 'Block per Skeleton': '每个魔侍提供格挡率',
  'Life Regen per Zombie': '每个魔卫提供生命再生', 'Mana Regen per Spectre': '每个幽魂提供魔力再生',
  'Speed per Raging Spirit': '每个愤怒狂灵提供攻击和施法速度',
};

const VARIANT_TERMS_TW: Record<string, string> = {
  Cold: '冰冷', 'Topaz Flask Effect': '黃玉藥劑效果', 'Wind Dancer': '風魔舞者',
  'Glancing Blows': '側身之擊', Mazcotl: '瑪茲科托', Murderous: '殺戮之眼珠寶', Searching: '勘查之眼珠寶',
  'Uber Elder': '終極尊師', 'The Eater of Worlds': '吞噬天地', 'Searing Exarch': '灼烙總督',
  'Raised Zombies': '殭屍', 'Raised Spectres': '幽魂', 'Summoned Skeletons': '召喚的骷髏',
};

// The picker can open before the full gem pack has loaded.
const VARIANT_SKILL_FALLBACKS: Record<string, string> = {
  Pride: '尊严', 'Purity of Fire': '火焰净化', Vitality: '活力', 'Purity of Ice': '冰霜净化',
  Clarity: '清晰', Malevolence: '怨毒光环', 'Purity of Elements': '元素净化', 'Purity of Lightning': '闪电净化',
  Envy: '嫉妒', "Shaper's Despair": '塑界者的绝望', "Shaper's Ire": '塑界者的怒火', "Shaper's Devastation": '塑界者的毁灭',
};

const timelessNames = new Map<string, MessageKey>(
  (Object.keys(UI_MESSAGES.en) as MessageKey[])
    .filter(key => /^timeless\.(conqueror|keystone)\./.test(key))
    .map(key => [UI_MESSAGES.en[key], key]),
);

function isTranslatedCaption(value?: string): value is string {
  return Boolean(value && HAS_CJK_RE.test(value) && !/[a-z]/i.test(value));
}

function localizeVariantPart(label: string, locale: 'zh-CN' | 'zh-TW'): string {
  const part = (text: string) => localizeVariantPart(text.trim(), locale);
  const zh = (cn: string, tw?: string) => uiText(locale, cn, label, tw);
  const key = timelessNames.get(label);
  if (key) return UI_MESSAGES[locale][key];
  if (Object.hasOwn(VARIANT_TERMS, label)) return zh(VARIANT_TERMS[label]!, VARIANT_TERMS_TW[label]);

  const qualified = label.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (qualified) return `${part(qualified[1]!)}（${part(qualified[2]!)}）`;
  const version = label.match(/^Pre[ .](\d+(?:\.\d+)+[a-z]?)(?: (.+))?$/i);
  if (version) return `${version[1]} 之前` + (version[2] ? `（${part(version[2])}）` : '');
  if (/^\d+(?:\.\d+)+$/.test(label)) return `${label} 版本`;
  const dated = label.match(/^(.+) (Pre \d+(?:\.\d+)+|Current)$/);
  if (dated) return `${part(dated[1]!)}（${part(dated[2]!)}）`;
  const sockets = label.match(/^(One|Two|Three|\d+) Abyssal Sockets?$/);
  if (sockets) {
    const count = ['One', 'Two', 'Three'].indexOf(sockets[1]!) + 1 || sockets[1];
    return zh(`${count} 个深渊插槽`);
  }
  const passives = label.match(/^Adds (\d+) Small Passive Skills?$/);
  if (passives) return zh(`增加 ${passives[1]} 个小型天赋`, `增加 ${passives[1]} 個小型天賦`);
  const conversion = label.match(/^(.+) taken as (Fire|Cold|Lightning)$/);
  if (conversion) return zh(`受到的${part(conversion[1]!)}伤害视为${part(conversion[2]!)}伤害`);
  const charge = label.match(/^(?:(Minimum|Maximum) )?(Endurance|Frenzy|Power) Charges?( on Kill)?$/);
  if (charge) {
    const name = part(charge[2]!);
    if (charge[3]) return zh(`击败敌人时获得${name}`, `擊殺時獲得${name}`);
    return charge[1] ? name + zh(charge[1] === 'Minimum' ? '数量下限' : '数量上限') : name;
  }
  const kill = label.match(/^(Life|Mana|ES) on Kill$/);
  if (kill) return zh(`击败敌人时回复${part(kill[1]!)}`, `擊殺時回復${part(kill[1]!)}`);
  const stat = label.match(/^(Maximum )?(Fire|Lightning|Cold|Physical|Chaos|Elemental|Spell|Attack|Brand|Channelling|Area|Totem) (Damage|Resistance|Resistances|Leech|Penetration)$/);
  if (stat) {
    const suffix = stat[3] === 'Damage' ? '伤害' : stat[3] === 'Leech' ? '偷取' : stat[3] === 'Penetration' ? '穿透' : '抗性';
    return part(stat[2]!) + zh(suffix) + (stat[1] ? '上限' : '');
  }
  for (const [separator, localized] of [[': ', '：'], [' - ', ' · '], [' + ', ' + '], ['/', ' / '], [' and ', '和']] as const) {
    if (label.includes(separator)) return label.split(separator).map(part).join(localized);
  }

  for (const game of ['poe1', 'poe2'] as const) {
    const gem = findGemByName(game, label);
    if (gem?.name.en === label) {
      const name = localizeText(gem.name, locale);
      if (isTranslatedCaption(name)) return name;
    }
    if (game === 'poe1' && Object.hasOwn(VARIANT_SKILL_FALLBACKS, label)) return zh(VARIANT_SKILL_FALLBACKS[label]!);
    const base = getLocalizedBaseName(label, locale, game);
    if (isTranslatedCaption(base)) return base;
    const unique = getLocalizedUniqueName(label, locale, game);
    if (isTranslatedCaption(unique)) return unique;
    const notable = localizeStatLine(`Allocates ${label}`, locale, game).replace(/^配置\s*/, '');
    if (isTranslatedCaption(notable)) return notable;
    const statLine = localizeStatLine(label, locale, game);
    if (isTranslatedCaption(statLine)) return statLine;
  }
  return label;
}

export function localizedVariantCaption(
  variant: Pick<CompactUniqueVariant, 'en' | 'zh' | 'zhTw'> & { vz?: string; vtw?: string },
  locale: Locale,
): string {
  if (locale === 'en') return variant.en;
  const cn = [variant.zh?.trim(), variant.vz?.trim()].find(isTranslatedCaption);
  const tw = [variant.zhTw?.trim(), variant.vtw?.trim()].find(isTranslatedCaption);
  if (locale === 'zh-TW' && tw) return tw;
  if (cn) return locale === 'zh-TW' ? toTraditionalZh(cn) : cn;
  // Two Circle of Ambition labels contain duplicated or concatenated words.
  const label = variant.en.trim().replace(/^Ash: Ash: /, 'Ash: ').replace('Reservationwatcher', 'Reservation');
  return localizeVariantPart(label, locale);
}

const PLANNER_UNIQUE_ID = /^FourUnique\w+$/i;

// Only infer an imported unique from its base when that base identifies one catalog entry.
function plannerUniqueName(item: LocalizableItemFields, game: GameId): string | undefined {
  const exact = lookupUniqueNameByStableId(item.name, game);
  if (exact) return exact;
  const base = resolveLocalizedBaseName(item.baseName, 'en', game);
  if (!base || PLANNER_UNIQUE_ID.test(base)) return undefined;
  const matches = getUniquesForGame(game).filter(entry => entry.b === base && !PLANNER_UNIQUE_ID.test(entry.en));
  return matches.length === 1 ? matches[0]!.en : undefined;
}

/**
 * Unified trilingual item display helper (`en`, `zh-CN`, `zh-TW`) for PoE 1 & PoE 2.
 *
 * - For `zh-CN`: honors `item.nameZh` / `item.baseNameZh` when present, otherwise resolves
 *   official Chinese unique & base names from loaded dictionaries. Magic/Normal items with
 *   English affixes display their localized Chinese base name; Rare items preserve their
 *   random English name while prioritizing the Chinese base in `listTitle`.
 * - For `zh-TW`: honors `item.nameZhTw` / `item.baseNameZhTw` and official TW overlays,
 *   falling back cleanly to Traditional-converted CN catalog names when an overlay entry is
 *   missing or untranslated.
 */
export function resolveLocalizedItemDisplay(
  item: LocalizableItemFields,
  locale: Locale,
  game: GameId,
): LocalizedItemDisplay {
  const plannerId = PLANNER_UNIQUE_ID.test(item.name.trim());
  const canonicalBase = item.rarity === 'UNIQUE' && HAS_CJK_RE.test(item.baseName)
    ? resolveBaseItemName(item.baseName, game) ?? item.baseName : item.baseName;
  const displayBase = resolveLocalizedBaseName(
    PLANNER_UNIQUE_ID.test(canonicalBase.trim()) ? '' : canonicalBase,
    locale,
    game,
    item.baseNameZh,
    item.baseNameZhTw,
  );

  if (plannerId) {
    const unique = plannerUniqueName(item, game);
    const localized = unique && getLocalizedUniqueName(unique, locale, game);
    const displayName = localized && (locale === 'en' || HAS_CJK_RE.test(localized))
      ? localized
      : displayBase || uiText(locale, '传奇物品', 'Unique Item', '傳奇物品');
    const subtitle = displayBase !== displayName ? displayBase : '';
    return { displayName, displayBase, subtitle, listTitle: displayName, listSecondary: subtitle };
  }

  let displayName = item.name;
  const enUnique = (item.rarity === 'UNIQUE' || locale === 'en') && HAS_CJK_RE.test(item.name)
    ? lookupUniqueNameEnFromZh(item.name, game, canonicalBase) : undefined;
  const uniqueName = enUnique ?? item.name;
  const isNormalOrMagic = item.rarity === 'NORMAL' || item.rarity === 'MAGIC';
  const hasCjkBase = HAS_CJK_RE.test(displayBase);

  if (locale === 'en') {
    if (HAS_CJK_RE.test(item.name)) {
      if (enUnique) {
        displayName = enUnique;
      } else if (isNormalOrMagic && displayBase && !HAS_CJK_RE.test(displayBase)) {
        displayName = displayBase;
      }
    }
  } else if (locale === 'zh-CN') {
    if (item.nameZh?.trim()) {
      displayName = item.nameZh.trim();
    } else if (item.rarity === 'UNIQUE') {
      const cnUnique = getLocalizedUniqueName(uniqueName, 'zh-CN', game);
      if (cnUnique !== item.name && HAS_CJK_RE.test(cnUnique)) {
        displayName = cnUnique;
      }
    } else if (isNormalOrMagic && hasCjkBase) {
      displayName = displayBase;
    }
  } else if (locale === 'zh-TW') {
    if (isMeaningfulTraditionalName(item.nameZhTw, item.name)) {
      displayName = item.nameZhTw.trim();
    } else if (item.rarity === 'UNIQUE') {
      const twUnique = getLocalizedUniqueName(uniqueName, 'zh-TW', game);
      if (twUnique !== uniqueName && HAS_CJK_RE.test(twUnique)) {
        displayName = twUnique;
      } else if (item.nameZh?.trim()) {
        displayName = toTraditionalZh(item.nameZh.trim());
      } else {
        const cnUnique = getLocalizedUniqueName(uniqueName, 'zh-CN', game);
        if (cnUnique !== item.name && HAS_CJK_RE.test(cnUnique)) {
          displayName = toTraditionalZh(cnUnique);
        }
      }
    } else if (item.nameZh?.trim()) {
      displayName = toTraditionalZh(item.nameZh.trim());
    } else if (isNormalOrMagic && hasCjkBase) {
      displayName = displayBase;
    }
  }

  let subtitle = displayBase;
  if (locale !== 'en' && item.rarity === 'UNIQUE' && displayName !== item.name) {
    subtitle = displayBase;
  } else if (locale !== 'en' && isNormalOrMagic && hasCjkBase && item.name.trim() && item.name.trim() !== displayBase) {
    subtitle = item.name.trim();
  }

  let listTitle = displayName;
  let listSecondary = displayBase && displayBase !== displayName ? displayBase : '';
  if (
    locale !== 'en' &&
    item.rarity === 'RARE' &&
    !HAS_CJK_RE.test(displayName) &&
    hasCjkBase
  ) {
    listTitle = displayBase;
    listSecondary = displayName.trim();
  } else if (locale !== 'en' && isNormalOrMagic && hasCjkBase) {
    listTitle = displayBase;
    listSecondary = '';
  }

  return { displayName, displayBase, subtitle, listTitle, listSecondary };
}

/**
 * Returns the official Trade search base URL without hardcoded `/Standard` for the
 * default active league (`league = 'current'`). Permanent Standard uses `/Standard` on
 * Global and `/%E6%B0%B8%E4%B9%85` (`永久`) on Tencent CN (PoE 1 & PoE 2).
 */
export function getOfficialTradeBaseUrl(
  game: GameId,
  realm: TradeRealm = 'intl',
  league: TradeLeague = 'current',
): string {
  if (game === 'poe2') {
    if (realm === 'tencent') {
      const root = 'https://poe.game.qq.com/trade2/search/poe2';
      return league === 'standard' ? `${root}/%E6%B0%B8%E4%B9%85` : root;
    }
    const root = 'https://www.pathofexile.com/trade2/search/poe2';
    return league === 'standard' ? `${root}/Standard` : root;
  }
  if (realm === 'tencent') {
    const root = 'https://poe.game.qq.com/trade/search';
    return league === 'standard' ? `${root}/%E6%B0%B8%E4%B9%85` : root;
  }
  const root = 'https://www.pathofexile.com/trade/search';
  return league === 'standard' ? `${root}/Standard` : root;
}

/**
 * Builds an official Trade search URL from an arbitrary Trade API query payload.
 */
export function buildTradeSearchUrlWithPayload(
  game: GameId,
  realm: TradeRealm,
  payload: unknown,
  league: TradeLeague = 'current',
): string {
  const base = getOfficialTradeBaseUrl(game, realm, league);
  return `${base}?q=${encodeURIComponent(JSON.stringify(payload))}`;
}

type TimelessJewelType = NonNullable<ReturnType<typeof parseTimelessJewel>>['jewelType'];

interface TimelessTradeItem {
  nameZh: string;
  min: number;
  max: number;
  base?: { en: string; zh: string };
}

// Item links are rendered before the Timeless Jewel Finder datasets are loaded.
const TIMELESS_TRADE_ITEMS: Record<GameId, Partial<Record<TimelessJewelType, TimelessTradeItem>>> = {
  poe1: {
    'Glorious Vanity': { nameZh: '光彩夺目', min: 100, max: 8000 },
    'Lethal Pride': { nameZh: '致命的骄傲', min: 10000, max: 18000 },
    'Brutal Restraint': { nameZh: '残酷的约束', min: 500, max: 8000 },
    'Militant Faith': { nameZh: '好战的信仰', min: 2000, max: 10000 },
    'Elegant Hubris': { nameZh: '优雅的狂妄', min: 2000, max: 160000 },
    'Heroic Tragedy': { nameZh: '英勇悲剧', min: 100, max: 8000 },
    'Festering Vengeance': { nameZh: '溃烂复仇', min: 100, max: 8000,
      base: { en: 'Murderous Eye Jewel', zh: '凶残之凝珠宝' } },
    'Extinguishing Grasp': { nameZh: '熄灭之握', min: 100, max: 8000,
      base: { en: 'Searching Eye Jewel', zh: '锐利之凝珠宝' } },
    'Baleful Dominion': { nameZh: '噩兆统御', min: 100, max: 8000,
      base: { en: 'Hypnotic Eye Jewel', zh: '安睡之凝珠宝' } },
    'Destructive Aspiration': { nameZh: '毁灭渴望', min: 100, max: 8000,
      base: { en: 'Ghastly Eye Jewel', zh: '苍白之凝珠宝' } },
    'Reclaimed Malevolence': { nameZh: '再造恶意', min: 100, max: 8000,
      base: { en: 'Assembled Eye Jewel', zh: '聚合之凝珠宝' } },
  },
  poe2: {
    'Heroic Tragedy': { nameZh: '英雄的悲歌', ...POE2_TIMELESS_SEED_BOUNDS['Heroic Tragedy'] },
    'Undying Hate': { nameZh: '不朽之恨', ...POE2_TIMELESS_SEED_BOUNDS['Undying Hate'] },
  },
};

const POE1_TIMELESS_CONQUERORS = new Set([
  'doryani', 'xibaqua', 'ahuana', 'zerphi', 'kaom', 'rakiata', 'akoya', 'kiloava',
  'balbala', 'asenath', 'nasima', 'deshret', 'dominus', 'maxarius', 'avarius', 'venarius',
  'cadiro', 'victario', 'caspiro', 'chitus', 'vorana', 'uhtred', 'medved',
  'tecrod', 'ulaman', 'kurgal', 'amanamu', 'zorath',
]);

function poe1TimelessTradeStatId(conqueror: string): string | undefined {
  let key = conqueror.trim().toLowerCase();
  if (key === 'mazcotl') key = 'ahuana';
  if (key === 'olroth') key = 'uhtred';
  return POE1_TIMELESS_CONQUERORS.has(key) ? `explicit.pseudo_timeless_jewel_${key}` : undefined;
}

const POE1_DEVOTION_TRADE_STAT_IDS: Partial<Record<string, string>> = {
  '4% increased totem damage per 10 devotion': 'explicit.stat_2566390555',
  '4% increased brand damage per 10 devotion': 'explicit.stat_2697019412',
  'channelling skills deal 4% increased damage per 10 devotion': 'explicit.stat_970844066',
  '4% increased channelling damage per 10 devotion': 'explicit.stat_970844066',
  '4% increased damage with channelling skills per 10 devotion': 'explicit.stat_970844066',
  '4% increased area damage per 10 devotion': 'explicit.stat_1724614884',
  '4% increased elemental damage per 10 devotion': 'explicit.stat_3103189267',
  '+2% to all elemental resistances per 10 devotion': 'explicit.stat_1910205563',
  '2% to all elemental resistances per 10 devotion': 'explicit.stat_1910205563',
  '3% increased effect of non-damaging ailments on enemies per 10 devotion': 'explicit.stat_1810368194',
  '4% reduced elemental ailment duration on you per 10 devotion': 'explicit.stat_730530528',
  '4% reduced duration of curses on you per 10 devotion': 'explicit.stat_4235333770',
  '4% increased duration of curses on you per 10 devotion': 'explicit.stat_4235333770',
  '1% increased minion attack and cast speed per 10 devotion': 'explicit.stat_3808469650',
  'minions have +60 to accuracy rating per 10 devotion': 'explicit.stat_2830135449',
  'minions have 60 to accuracy rating per 10 devotion': 'explicit.stat_2830135449',
  'regenerate 0.6 mana per second per 10 devotion': 'explicit.stat_2042813020',
  '1% reduced mana cost of skills per 10 devotion': 'explicit.stat_3293275880',
  '3% increased mana cost efficiency per 10 devotion': 'explicit.stat_1355915086',
  '1% increased effect of non-curse auras per 10 devotion': 'explicit.stat_2585926696',
  '1% increased effect of non-curse auras on you per 10 devotion': 'explicit.stat_2585926696',
  '3% increased defences from equipped shield per 10 devotion': 'explicit.stat_2803981661',
};

function buildTimelessItemTradeSearchUrl(
  item: LocalizableItemFields,
  game: GameId,
  realm: TradeRealm,
  league: TradeLeague,
  status: TradeStatusOption,
): string | undefined {
  if (item.rarity === 'RARE' || item.rarity === 'MAGIC' || item.rarity === 'NORMAL') return;
  if (!(item.implicits?.length || item.explicits?.length || item.rawText?.trim())) return;

  const candidate: Item = {
    id: 'trade',
    quality: 0,
    ...item,
    // Passive jewel slots use the UI's Jewel label, outside the equipment slot IDs.
    slotType: (item.slotType ?? 'Jewel') as Item['slotType'],
    implicits: item.implicits ?? [],
    explicits: item.explicits ?? [],
  };
  const parsed = parseTimelessJewel(candidate, game);
  if (!parsed) return;

  const { jewelType, seed, conqueror, devotionLines } = parsed;
  const tradeItem = TIMELESS_TRADE_ITEMS[game][jewelType];
  if (!tradeItem || !Number.isInteger(seed) || seed < tradeItem.min || seed > tradeItem.max) return;

  const statId = game === 'poe2' ? POE2_TIMELESS_TRADE_STAT_IDS[conqueror] : poe1TimelessTradeStatId(conqueror);
  if (!statId) return;

  const devotionIds = new Set<string>();
  if (game === 'poe1' && jewelType === 'Militant Faith') {
    for (const line of devotionLines) {
      const id = POE1_DEVOTION_TRADE_STAT_IDS[line.trim().toLowerCase()];
      if (id) devotionIds.add(id);
    }
  }

  const tencent = realm === 'tencent';
  return buildTradeSearchUrlWithPayload(game, realm, {
    query: {
      status: { option: tencent ? 'securable' : status },
      name: tencent ? tradeItem.nameZh : jewelType,
      type: tencent ? (tradeItem.base?.zh ?? '永恒珠宝') : (tradeItem.base?.en ?? 'Timeless Jewel'),
      stats: [{
        type: 'count',
        value: { min: 1 },
        filters: [{ id: statId, value: { min: seed, max: seed }, disabled: false }],
      }, ...(devotionIds.size ? [{
        type: 'and',
        filters: [...devotionIds].map(id => ({ id, disabled: false })),
      }] : [])],
    },
    sort: { price: 'asc' },
  }, league);
}

function inferFallbackTradeCategory(item: LocalizableItemFields, game: GameId): string | undefined {
  const slot = item.slotType as EquipmentSlotId | 'Any' | 'Jewel' | undefined;
  const hint = `${item.baseName ?? ''} ${item.baseNameZh ?? ''} ${item.baseNameZhTw ?? ''} ${item.name ?? ''}`;
  if (slot === 'Jewel' || /\bjewel\b|珠宝|珠寶|宝钻|寶鑽/i.test(hint)) return 'jewel';
  if (slot?.startsWith('Flask') || /\bflask\b|药剂|藥劑/i.test(hint)) {
    if (/\blife\s+flask\b|生命药剂|生命藥劑/i.test(hint)) return 'flask.life';
    if (/\bmana\s+flask\b|魔力药剂|魔力藥劑/i.test(hint)) return 'flask.mana';
    return 'flask';
  }
  if (slot?.startsWith('Charm') || /\bcharm\b|咒符|护符/i.test(hint)) return game === 'poe2' ? 'flask' : undefined;
  if (slot === 'Body Armour') return 'armour.chest';
  if (slot === 'Helmet') return 'armour.helmet';
  if (slot === 'Gloves') return 'armour.gloves';
  if (slot === 'Boots') return 'armour.boots';
  if (slot === 'Amulet') return 'accessory.amulet';
  if (slot === 'Ring 1' || slot === 'Ring 2' || slot === 'Ring 3') return 'accessory.ring';
  if (slot === 'Belt') return 'accessory.belt';
  if (isOffHandWeaponSlot(slot)) {
    if (/\bquiver\b|箭袋/i.test(hint)) return 'armour.quiver';
    if (/\bfocus\b|法器/i.test(hint)) return 'armour.focus';
    if (/\bbuckler\b|轻盾|輕盾/i.test(hint)) return game === 'poe2' ? 'armour.buckler' : 'armour.shield';
    if (/\bshield\b|盾/i.test(hint) || (!item.weaponStats && Boolean(item.armourStats))) {
      return 'armour.shield';
    }
    return inferWeaponTradeCategory(item, game) ?? 'weapon';
  }
  if (isMainHandWeaponSlot(slot) || item.weaponStats) return inferWeaponTradeCategory(item, game) ?? 'weapon';
  return inferWeaponTradeCategory(item, game);
}

/**
 * Builds an official Trade search URL for an individual item.
 *
 * - Omits `/Standard` by default so official Trade opens the player's current active league.
 * - Uses `status: { option: 'securable' }` on Tencent CN (PoE 1 & PoE 2, where `any` is rejected)
 *   and `status: { option: 'any' }` on Global.
 * - Includes exact seed and conqueror filters for Timeless Jewels, plus recognized Militant Faith Devotion modifiers.
 * - For Tencent CN (`poe.game.qq.com`), always resolves Unique `name` and base `type`
 *   to official Simplified Chinese (`zh-CN`), verifies Unique `(name, type)` pairs against the
 *   synced catalog (omitting unverified `type` to avoid invalid-query errors), never leaks raw
 *   English names/bases, and falls back to `type_filters.category` when a base is unknown.
 */
export function buildItemTradeSearchUrl(
  item: LocalizableItemFields,
  game: GameId,
  options?: {
    realm?: TradeRealm;
    league?: TradeLeague;
    status?: TradeStatusOption;
  },
): string {
  const realm: TradeRealm = options?.realm ?? 'intl';
  const league: TradeLeague = options?.league ?? 'current';
  const status: TradeStatusOption = options?.status ?? getDefaultTradeStatus(realm);
  const timelessUrl = buildTimelessItemTradeSearchUrl(item, game, realm, league, status);
  if (timelessUrl) return timelessUrl;

  const queryFields: Record<string, string> = {};
  // An ambiguous planner ID can only be searched by base, never as a unique name.
  if (PLANNER_UNIQUE_ID.test(item.name.trim())) {
    const name = plannerUniqueName(item, game);
    item = {
      ...item,
      name: name ?? '',
      rarity: name ? 'UNIQUE' : 'NORMAL',
      baseName: PLANNER_UNIQUE_ID.test(item.baseName.trim()) ? '' : item.baseName,
    };
  }

  if (item.rarity !== 'UNIQUE') {
    const type = resolveTradeBaseName(item, game, realm);
    if (type) queryFields.type = type;
  } else if (realm === 'tencent') {
    const zh = resolveLocalizedItemDisplay(item, 'zh-CN', game);
    // A pasted Traditional Chinese title can occupy the legacy nameZh field.
    // Tencent requires the catalog's Simplified Chinese spelling for this unique.
    const cnName = getLocalizedUniqueName(item.name, 'zh-CN', game, zh.displayName);
    if (HAS_CJK_RE.test(cnName)) {
      queryFields.name = cnName;
      const verifiedBase = lookupUniqueOfficialBaseZh(item.name, game);
      if (verifiedBase && HAS_CJK_RE.test(verifiedBase)) {
        queryFields.type = verifiedBase;
      } else if (HAS_CJK_RE.test(zh.displayBase) && !verifiedBase && item.baseNameZh) {
        queryFields.type = zh.displayBase;
      }
    } else if (HAS_CJK_RE.test(zh.displayBase)) {
      queryFields.type = zh.displayBase;
    }
  } else {
    const enBase = HAS_CJK_RE.test(item.baseName)
      ? (resolveBaseItemName(item.baseName, game) ?? item.baseName)
      : item.baseName;
    const enName = HAS_CJK_RE.test(item.name)
      ? (lookupUniqueNameEnFromZh(item.name, game, enBase) ?? item.name)
      : item.name;
    if (enName.trim()) queryFields.name = enName.trim();
    if (enBase.trim()) queryFields.type = enBase.trim();
  }

  const fallbackCategory =
    Object.keys(queryFields).length === 0 ? inferFallbackTradeCategory(item, game) : undefined;

  const payload = {
    query: {
      status: { option: status },
      ...queryFields,
      ...(fallbackCategory
        ? {
            filters: {
              type_filters: {
                filters: {
                  category: { option: fallbackCategory },
                },
              },
            },
          }
        : {}),
    },
    sort: { price: 'asc' },
  };

  return buildTradeSearchUrlWithPayload(game, realm, payload, league);
}
