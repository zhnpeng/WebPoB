import { getWeaponSetNodeIds, hasPoe2ExtraRingSlotUnlock, hasProsperosBladeUnlock, isProsperoCoinSlot, isSlotActiveForWeaponSet, isVariantActiveForItem, POE2_EXTRA_RING_SLOT, stripItemModTags, stripPoe2ClientKeyMarkup } from '@webpob/core';
import type { Build, EquipmentSlotId, Item, ItemModLine, Locale, LocalizedText, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  createPoe2SplitPersonalityItem, detectPoe2SplitPersonalityClassId,
  extractActiveItemRawLines, getEquippedPoe2AffinityTags, getRawVariantRepeatCount, isKalandrasTouch, POE2_SPLIT_PERSONALITY_VARIANTS,
  resolveActiveItemVariants, resolveRawItemVariantSelection, shouldIncludeRawVariantLine,
  stripItemSelectorTags, type Poe2RawVariantSelection, type Poe2SplitPersonalityClassId,
} from '@webpob/calc';
import { formatItemToPobText, interpolateModRanges, parseItemText } from '@webpob/codec';
import { getGemsForGame, getTreeForGame, resolveBaseItemName } from '@webpob/data';
import {
  getPoe2AffinityBonusLines, localizeStatLine, localizeText, lookupPoe2Affinity, matchClientKeyValueHeader, matchClientStateOrInfluenceLine,
  normalizeStatLineToEn, normalizeStatLineToPoe2En, type Poe2AffinityDef,
  POE2_TIMELESS_DESECRATED_OVERRIDES, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS,
  toSimplifiedZh, uiText, type Poe2TimelessDesecratedPassiveGrant,
} from '@webpob/i18n';
import { getDisabledPoe2OffHands, hasCantUseBodyArmour, hasCantUseHelmet } from '../itemSlotRules';
import { matchPoe2TimelessDesecratedPassiveGrant } from './poe2ConqueredNotables';
import {
  normalizePoe2TimelessGrantLine, poe2TimelessModProvenance, POE2_TIMELESS_CONQUERED_GRANT,
  POE2_TIMELESS_SELECTOR_TAGS, POE2_TIMELESS_VARIANT_HEADER,
} from './poe2TimelessFinderHelpers';

export function seedBounds(kind: string) {
  return kind === 'Undying Hate' ? { min: 79, max: 30977 } : { min: 100, max: 8000 };
}

export const adornedModes = {
  uncultivated: { min: 13, max: 127, initial: 70, variant: 1 },
  cultivated: { min: 3, max: 29, initial: 16, variant: 2 },
} as const;
export type AdornedMode = keyof typeof adornedModes;

export function clampAdornedEffect(raw: number, mode: AdornedMode) {
  const { min, max, initial } = adornedModes[mode];
  return Number.isFinite(raw) ? Math.max(min, Math.min(max, Math.trunc(raw))) : initial;
}

export function adornedEffectLine(raw: number, mode: AdornedMode) {
  const cultivated = mode === 'cultivated';
  return `${cultivated ? '{mutated}' : ''}${clampAdornedEffect(raw, mode)}% increased Effect of Jewel Socket Passive Skills containing Corrupted ${cultivated ? 'Rare' : 'Magic'} Jewels`;
}

export function adornedSourceLine(raw: number, mode: AdornedMode) {
  const cultivated = mode === 'cultivated';
  const { min, max } = adornedModes[mode];
  const clamped = clampAdornedEffect(raw, mode);
  const ratio = max > min ? Number(((clamped - min) / (max - min)).toFixed(4)) : 0.5;
  return `{range:${ratio}}${cultivated ? '{mutated}' : ''}(${min}-${max})% increased Effect of Jewel Socket Passive Skills containing Corrupted ${cultivated ? 'Rare' : 'Magic'} Jewels`;
}

export function buildAdornedWorkshopItem(raw: number, mode: AdornedMode): Item {
  const corrupted = mode === 'cultivated';
  const variant = adornedModes[mode].variant;
  const rawText = [
    'Rarity: UNIQUE',
    'The Adorned',
    'Diamond',
    'Limited to: 1',
    'Implicits: 0',
    adornedSourceLine(raw, mode),
    ...(corrupted ? ['Corrupted'] : []),
  ].join('\n');
  const parsed = parseItemText(rawText, 'poe2-workshop-preview', 'poe2', { variant });
  return {
    id: 'poe2-workshop-preview',
    name: 'The Adorned',
    nameZh: '浮华',
    nameZhTw: '浮華',
    baseName: 'Diamond',
    baseNameZh: '宝钻',
    baseNameZhTw: '寶鑽',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    corrupted,
    variant,
    selectedVariant: variant,
    implicits: [],
    explicits: ['Limited to: 1', adornedEffectLine(raw, mode)],
    modLines: parsed?.modLines,
    rawText,
  };
}

export function clampSeed(raw: number, kind: string) {
  const { min: minSeed, max: maxSeed } = seedBounds(kind);
  return Number.isFinite(raw) ? Math.max(minSeed, Math.min(maxSeed, Math.trunc(raw))) : minSeed;
}

export function workshopSeedInput(value: string, update: (value: string) => void, kind = 'Heroic Tragedy') {
  return {
    ...seedBounds(kind), value,
    onChange: (e: { currentTarget: { value: string } }) => update(e.currentTarget.value),
    onBlur: (e: { currentTarget: { value: string } }) => update(String(clampSeed(Number(e.currentTarget.value), kind))),
  };
}

export const POE2_WORKSHOP_JEWEL_NAMES = [
  ['Against the Darkness', '抗衡黑暗', '抗衡黑暗'], ['Controlled Metamorphosis', '可控变形', '可控變形'],
  ['From Nothing', '无根之源', '無根之源'], ['Undying Hate', '不朽之恨', '不朽恨意'],
  ['Heroic Tragedy', '英雄的悲歌', '英雄悲劇'], ['Prism of Belief', '信念的棱镜', '信念的稜鏡'], ['Time-Lost', '时迭珠宝', '時迭珠寶'],
  ['Split Personality', '人格分裂', '人格分裂'],
  ['The Adorned', '浮华', '浮華'], ['Grand Spectrum', '聚光之石', '聚光之石'],
  ['Voices', '天神之音', '天神之音'], ['Megalomaniac', '妄想症', '妄想症'],
  ['Flesh Crucible', '血肉玄炉', '血肉熔爐'], ['Heart of the Well', '泉井之心', '深井之心'],
  ["Pale Sovereign's Demand", '苍白王谕', '蒼白君主的號令'],
] as const;
export const POE2_WORKSHOP_JEWEL_BASE_NAMES = [
  ['Ruby', '红玉', '紅玉'], ['Emerald', '翡翠', '翠綠'],
  ['Sapphire', '蓝玉', '藍玉'], ['Diamond', '宝钻', '寶鑽'],
] as const;
export const rings = ['Very Small', 'Small', 'Medium-Small', 'Medium', 'Medium-Large', 'Large', 'Very Large', 'Massive'];
export const ringZh = ['极小型', '小型', '中小型', '中型', '中大型', '大型', '极大型', '巨型'];
// Official PoB 2 ModItemExclusive.lua, ModJewel.lua and ModVeiled.lua pools; midpoint rolls.
export const POE2_DARKNESS_MODS = [
  "Small Passive Skills in Radius also grant 1% increased maximum Mana",
  "Small Passive Skills in Radius also grant 1% increased maximum Life",
  "Small Passive Skills in Radius also grant +8 to maximum Life",
  "Small Passive Skills in Radius also grant +8 to maximum Mana",
  "Small Passive Skills in Radius also grant 5% reduced Ignite Duration on you",
  "Small Passive Skills in Radius also grant 5% reduced Freeze Duration on you",
  "Small Passive Skills in Radius also grant 5% reduced Shock duration on you",
  "Small Passive Skills in Radius also grant +3% to Fire Resistance",
  "Small Passive Skills in Radius also grant +3% to Cold Resistance",
  "Small Passive Skills in Radius also grant +3% to Lightning Resistance",
  "Small Passive Skills in Radius also grant +2% to Chaos Resistance",
  "Notable Passive Skills in Radius also grant +1% to Maximum Fire Resistance",
  "Notable Passive Skills in Radius also grant +1% to Maximum Cold Resistance",
  "Notable Passive Skills in Radius also grant +1% to Maximum Lightning Resistance",
  "Notable Passive Skills in Radius also grant +1% to Maximum Chaos Resistance",
  "Notable Passive Skills in Radius also grant 2% increased Strength",
  "Notable Passive Skills in Radius also grant 2% increased Intelligence",
  "Notable Passive Skills in Radius also grant 2% increased Dexterity",
  "Notable Passive Skills in Radius also grant +10 to Spirit",
  "Notable Passive Skills in Radius also grant Gain 3% of Damage as Extra Fire Damage",
  "Notable Passive Skills in Radius also grant Gain 3% of Damage as Extra Cold Damage",
  "Notable Passive Skills in Radius also grant Gain 3% of Damage as Extra Lightning Damage",
  "Notable Passive Skills in Radius also grant Gain 3% of Damage as Extra Chaos Damage"
];
export type TimeLostBase = typeof POE2_WORKSHOP_JEWEL_BASE_NAMES[number][0];
export const timeLostRadii = ['Small', 'Medium', 'Large'] as const;
export type TimeLostRadius = typeof timeLostRadii[number];

function timeLostMod(
  id: string, side: 'P' | 'S', bases: TimeLostBase[], target: 'small' | 'notable' | 'effect',
  min: number, max: number, en: string, zh: string, zhTw: string, desecrated = false,
) {
  const small = target === 'small';
  const effect = target === 'effect';
  const template = effect ? en : `${small ? 'Small' : 'Notable'} Passive Skills in Radius also grant ${en}`;
  const templateZh = effect ? zh : `范围内的${small ? '小型' : '核心'}天赋还提供：${zh}`;
  const templateZhTw = effect ? zhTw : `範圍內的${small ? '小型' : '核心'}天賦還提供：${zhTw}`;
  const source = effect ? 'radius_effect' : desecrated ? 'desecrated' : 'normal';
  const step = Number.isInteger(min) && Number.isInteger(max) ? 1 : 0.01;
  const defaultVal = step === 1 ? Math.round((min + max) / 2) : Number(((min + max) / 2).toFixed(2));
  return { id, side, bases, template, templateZh, templateZhTw, min, max, defaultVal, step, source } as const;
}

// PoE 2 1.0 ModJewel / ModVeiled positive radius weights and nodeType, with
// poe2-item-mods.json stat translations. Diamond carries all three base tags.
export const POE2_TIME_LOST_MOD_CATALOG = [
  timeLostMod("JewelRadiusSmallNodeEffect", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "effect", 16, 24, "{val}% increased Effect of Small Passive Skills in Radius", "范围内的小型天赋效果提高 {val}%", "增加{val}%範圍內小型天賦的效果"),
  timeLostMod("JewelRadiusNotableEffectNew", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "effect", 16, 24, "{val}% increased Effect of Notable Passive Skills in Radius", "范围内的核心天赋效果提高 {val}%", "增加{val}%範圍內核心天賦的效果"),
  timeLostMod("JewelRadiusAccuracy", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Accuracy Rating", "命中值提高 {val}%", "增加{val}%命中值"),
  timeLostMod("JewelRadiusAilmentChance", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 4, 6, "{val}% increased chance to inflict Ailments", "造成异常状态的几率提高 {val}%", "增加{val}%造成異常狀態的機率"),
  timeLostMod("JewelRadiusAilmentEffect", "P", ["Emerald", "Sapphire", "Diamond"], "notable", 4, 6, "{val}% increased Magnitude of Ailments you inflict", "你造成的异常状态强度提高 {val}%", "增加{val}%你所施加之異常狀態的幅度"),
  timeLostMod("JewelRadiusAilmentThreshold", "S", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Elemental Ailment Threshold", "元素异常状态阈值提高 {val}%", "增加{val}%元素異常狀態門檻"),
  timeLostMod("JewelRadiusAreaofEffect", "P", ["Ruby", "Sapphire", "Diamond"], "notable", 2, 3, "{val}% increased Area of Effect", "效果区域提高 {val}%", "增加{val}%範圍效果"),
  timeLostMod("JewelRadiusArmour", "P", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Armour", "护甲提高 {val}%", "增加{val}%護甲值"),
  timeLostMod("JewelRadiusArmourBreak", "P", ["Ruby", "Diamond"], "small", 1, 2, "Break {val}% increased Armour", "粉碎的护甲提高 {val}%", "增加{val}%護甲值破壞"),
  timeLostMod("JewelRadiusArmourBreakDuration", "S", ["Ruby", "Diamond"], "notable", 6, 9, "{val}% increased Armour Break Duration", "护甲破损持续时间延长 {val}%", "增加{val}%護甲破壞持續時間"),
  timeLostMod("JewelRadiusAttackDamage", "P", ["Ruby", "Emerald", "Diamond"], "small", 1, 2, "{val}% increased Attack Damage", "攻击伤害提高 {val}%", "增加{val}%攻擊傷害"),
  timeLostMod("JewelRadiusAttackSpeed", "S", ["Emerald", "Diamond"], "notable", 1, 2, "{val}% increased Attack Speed", "攻击速度提高 {val}%", "增加{val}%攻擊速度"),
  timeLostMod("JewelRadiusBleedingDuration", "S", ["Ruby", "Diamond"], "notable", 4, 6, "{val}% increased Bleeding Duration", "流血持续时间延长 {val}%", "增加{val}%流血持續時間"),
  timeLostMod("JewelRadiusBlindEffect", "P", ["Emerald", "Diamond"], "notable", 3, 5, "{val}% increased Blind Effect", "致盲效果提高 {val}%", "增加{val}%致盲效果"),
  timeLostMod("JewelRadiusBlock", "P", ["Ruby", "Diamond"], "notable", 1, 3, "{val}% increased Block chance", "格挡几率提高 {val}%", "增加{val}%格擋率"),
  timeLostMod("JewelRadiusDamageVsRareOrUnique", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Damage with Hits against Rare and Unique Enemies", "击中稀有和传奇敌人的伤害提高{val}%", "擊中對稀有和傳奇增加{val}%傷害"),
  timeLostMod("JewelRadiusBowAccuracyRating", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Accuracy Rating with Bows", "弓类攻击的命中值提高 {val}%", "使用弓類武器時增加{val}%命中值"),
  timeLostMod("JewelRadiusBowDamage", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Damage with Bows", "弓类伤害提高 {val}%", "持弓類武器時增加{val}%傷害"),
  timeLostMod("JewelRadiusCastSpeed", "S", ["Sapphire", "Diamond"], "notable", 1, 2, "{val}% increased Cast Speed", "施法速度提高 {val}%", "增加{val}%施法速度"),
  timeLostMod("JewelRadiusChainFromTerrain", "S", ["Emerald", "Diamond"], "notable", 1, 2, "Projectiles have {val}% chance to Chain an additional time from terrain", "投射物击中地形时有 {val}% 的几率额外连锁一次", "投射物有{val}%機率從地形額外連鎖一次"),
  timeLostMod("JewelRadiusCharmDuration", "S", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Charm Effect Duration", "咒符效果的持续时间延长 {val}%", "增加{val}%護符效果持續時間"),
  timeLostMod("JewelRadiusCharmChargesGained", "S", ["Emerald", "Diamond"], "notable", 4, 6, "{val}% increased Charm Charges gained", "获得的咒符充能提高 {val}%", "增加{val}%護符充能獲取"),
  timeLostMod("JewelRadiusCharmDamageWhileUsing", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Damage while you have an active Charm", "激活咒符时，伤害提高 {val}%", "當你有一個作用中的護符，增加{val}%傷害"),
  timeLostMod("JewelRadiusChaosDamage", "P", ["Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Chaos Damage", "混沌伤害提高 {val}%", "增加{val}%混沌傷害"),
  timeLostMod("JewelRadiusChillDuration", "S", ["Sapphire", "Diamond"], "notable", 8, 12, "{val}% increased Chill Duration on Enemies", "敌人被冰缓的持续时间延长 {val}%", "增加{val}%敵人冰緩持續時間"),
  timeLostMod("JewelRadiusColdDamage", "P", ["Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Cold Damage", "冰霜伤害提高 {val}%", "增加{val}%冰冷傷害"),
  timeLostMod("JewelRadiusColdPenetration", "P", ["Sapphire", "Diamond"], "small", 1, 2, "Damage Penetrates {val}% Cold Resistance", "伤害穿透 {val}% 冰霜抗性", "傷害穿透{val}%冰冷抗性"),
  timeLostMod("JewelRadiusCooldownSpeed", "S", ["Emerald", "Diamond"], "notable", 1, 3, "{val}% increased Cooldown Recovery Rate", "冷却回复速度提高 {val}%", "增加{val}%冷卻時間恢復率"),
  timeLostMod("JewelRadiusCorpses", "P", ["Sapphire", "Diamond"], "small", 2, 3, "{val}% increased Damage if you have Consumed a Corpse Recently", "若你近期内有消耗灵柩，则伤害提高 {val}%", "若你近期消耗過屍體，增加{val}%傷害"),
  timeLostMod("JewelRadiusCriticalAilmentEffect", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 6, 9, "{val}% increased Magnitude of Damaging Ailments you inflict with Critical Hits", "你的暴击造成的伤害性异常状态强度提高 {val}%", "增加{val}%你以暴擊施加之傷害型異常狀態的幅度"),
  timeLostMod("JewelRadiusCriticalDamage", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 6, 9, "{val}% increased Critical Damage Bonus", "暴击伤害加成提高 {val}%", "增加{val}%暴擊傷害加成"),
  timeLostMod("JewelRadiusCrossbowDamage", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Damage with Crossbows", "战弩的伤害提高 {val}%", "增加{val}%十字弓傷害"),
  timeLostMod("JewelRadiusCrossbowReloadSpeed", "S", ["Emerald", "Diamond"], "notable", 5, 7, "{val}% increased Crossbow Reload speed", "战弩装填速度提高 {val}%", "增加{val}%十字弓裝填速度"),
  timeLostMod("JewelRadiusCurseArea", "P", ["Sapphire", "Diamond"], "notable", 4, 6, "{val}% increased Area of Effect of Curses", "诅咒的效果范围提高 {val}%", "增加{val}%詛咒範圍效果"),
  timeLostMod("JewelRadiusCurseDuration", "S", ["Sapphire", "Diamond"], "small", 2, 4, "{val}% increased Curse Duration", "诅咒持续时间延长 {val}%", "增加{val}%詛咒持續時間"),
  timeLostMod("JewelRadiusCurseEffect", "P", ["Sapphire", "Diamond"], "notable", 1, 1, "{val}% increased Curse Magnitudes", "诅咒强度提高 {val}%", "增加{val}%詛咒幅度"),
  timeLostMod("JewelRadiusDaggerDamage", "P", ["Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Damage with Daggers", "匕首伤害提高 {val}%", "增加{val}%匕首傷害"),
  timeLostMod("JewelRadiusDamagefromMana", "S", ["Sapphire", "Diamond"], "notable", 1, 1, "{val}% of Damage is taken from Mana before Life", "{val}% 的伤害优先从魔力扣除", "生命值所受的{val}%傷害由魔力扣除"),
  timeLostMod("JewelRadiusDamagevsArmourBrokenEnemies", "P", ["Ruby", "Diamond"], "small", 3, 4, "{val}% increased Damage against Enemies with Fully Broken Armour", "对护甲完全破损的敌人造成的伤害提高 {val}%", "增加{val}%對完全破甲敵人造成的傷害"),
  timeLostMod("JewelRadiusDamagingAilmentDuration", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 4, 5, "{val}% increased Duration of Damaging Ailments on Enemies", "敌人受到伤害性异常状态的持续时间延长 {val}%", "增加{val}%敵人身上的傷害型異常狀態持續時間"),
  timeLostMod("JewelRadiusDebuffExpiry", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 3, 5, "Debuffs on you expire {val}% faster", "你身上的减益消失速度加快 {val}%", "你身上的減益效果加快{val}%失效"),
  timeLostMod("JewelRadiusElementalAilmentDuration", "S", ["Emerald", "Diamond"], "notable", 3, 5, "{val}% increased Duration of Ignite, Shock and Chill on Enemies", "敌人受到的点燃、感电和冰缓持续时间延长 {val}%", "增加{val}%敵人身上的點燃、感電和冰緩持續時間"),
  timeLostMod("JewelRadiusElementalDamage", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Elemental Damage", "元素伤害提高 {val}%", "增加{val}%元素傷害"),
  timeLostMod("JewelRadiusEmpoweredAttackDamage", "P", ["Ruby", "Diamond"], "small", 2, 3, "Empowered Attacks deal {val}% increased Damage", "强化攻击造成的伤害提高 {val}%", "強化攻擊造成的傷害增加{val}%"),
  timeLostMod("JewelRadiusEnergy", "S", ["Sapphire", "Diamond"], "notable", 2, 4, "Meta Skills gain {val}% increased Energy", "非凡技能获得的能量提高 {val}%", "增加{val}%主要技能獲得能量"),
  timeLostMod("JewelRadiusEnergyShield", "P", ["Sapphire", "Diamond"], "small", 2, 3, "{val}% increased maximum Energy Shield", "能量护盾上限提高 {val}%", "增加{val}%最大能量護盾"),
  timeLostMod("JewelRadiusEnergyShieldDelay", "P", ["Sapphire", "Diamond"], "notable", 5, 7, "{val}% faster start of Energy Shield Recharge", "能量护盾充能时间提前 {val}%", "能量護盾開始充能速度加快{val}%"),
  timeLostMod("JewelRadiusEvasion", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Evasion Rating", "闪避值提高 {val}%", "增加{val}%閃避值"),
  timeLostMod("JewelRadiusFasterAilments", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 2, 3, "Damaging Ailments deal damage {val}% faster", "伤害型异常状态生效速度加快 {val}%", "傷害型異常狀態造成傷害加速{val}%"),
  timeLostMod("JewelRadiusFireDamage", "P", ["Ruby", "Diamond"], "small", 1, 2, "{val}% increased Fire Damage", "火焰伤害提高 {val}%", "增加{val}%火焰傷害"),
  timeLostMod("JewelRadiusFirePenetration", "P", ["Ruby", "Diamond"], "small", 1, 2, "Damage Penetrates {val}% Fire Resistance", "伤害穿透 {val}% 火焰抗性", "傷害穿透{val}%火焰抗性"),
  timeLostMod("JewelRadiusFlaskChargesGained", "S", ["Emerald", "Diamond"], "notable", 3, 5, "{val}% increased Flask Charges gained", "获得的药剂充能提高 {val}%", "增加{val}%藥劑充能獲取"),
  timeLostMod("JewelRadiusFlaskDuration", "S", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Flask Effect Duration", "药剂效果的持续时间延长 {val}%", "增加{val}%藥劑效果持續時間"),
  timeLostMod("JewelRadiusFocusEnergyShield", "P", ["Sapphire", "Diamond"], "notable", 16, 24, "{val}% increased Energy Shield from Equipped Focus", "装备法器的能量护盾提高 {val}%", "增加{val}%來自已裝備法器的能量護盾"),
  timeLostMod("JewelRadiusForkingProjectiles", "S", ["Emerald", "Diamond"], "notable", 5, 7, "Projectiles have {val}% chance for an additional Projectile when Forking", "投射物分叉时有 {val}% 的几率发射一枚额外投射物", "投射物分裂時，有{val}%機率產生額外1個投射物"),
  timeLostMod("JewelRadiusFreezeAmount", "S", ["Sapphire", "Diamond"], "notable", 6, 9, "{val}% increased Freeze Buildup", "冻结积蓄值提高 {val}%", "增加{val}%冰凍累積"),
  timeLostMod("JewelRadiusFreezeThreshold", "S", ["Sapphire", "Diamond"], "small", 2, 4, "{val}% increased Freeze Threshold", "冻结阈值提高 {val}%", "增加{val}%冰凍門檻"),
  timeLostMod("JewelRadiusHeraldDamage", "P", ["Emerald", "Diamond"], "small", 2, 4, "Herald Skills deal {val}% increased Damage", "捷技能造成的伤害提高 {val}%", "增加{val}%捷光環技能造成的傷害"),
  timeLostMod("JewelRadiusIgniteChance", "S", ["Ruby", "Sapphire", "Diamond"], "small", 2, 3, "{val}% increased Flammability Magnitude", "易燃强度提高 {val}%", "增加{val}%易燃幅度"),
  timeLostMod("JewelRadiusIgniteEffect", "P", ["Ruby", "Sapphire", "Diamond"], "notable", 4, 6, "{val}% increased Ignite Magnitude", "点燃强度提高 {val}%", "增加{val}%點燃幅度"),
  timeLostMod("JewelRadiusIncreasedDuration", "S", ["Ruby", "Sapphire", "Diamond"], "notable", 3, 5, "{val}% increased Skill Effect Duration", "技能效果持续时间延长 {val}%", "增加{val}%技能效果持續時間"),
  timeLostMod("JewelRadiusKnockback", "S", ["Ruby", "Diamond"], "notable", 4, 6, "{val}% increased Knockback Distance", "击退距离提高 {val}%", "增加{val}%擊退距離"),
  timeLostMod("JewelRadiusLifeCost", "S", ["Ruby", "Diamond"], "notable", 2, 3, "{val}% of Skill Mana Costs Converted to Life Costs", "技能的魔力消耗的 {val}% 转化为生命消耗", "{val}%技能魔力消耗轉換為生命消耗"),
  timeLostMod("JewelRadiusLifeFlaskRecovery", "S", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Life Recovery from Flasks", "药剂的生命回复提高 {val}%", "增加{val}%藥劑的生命恢復"),
  timeLostMod("JewelRadiusLifeFlaskChargeGen", "S", ["Emerald", "Diamond"], "notable", 6, 9, "{val}% increased Life Flask Charges gained", "获得的生命药剂充能提高 {val}%", "增加{val}%生命藥劑充能獲取"),
  timeLostMod("JewelRadiusLifeLeech", "S", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased amount of Life Leeched", "生命偷取量提高 {val}%", "增加{val}%生命偷取量"),
  timeLostMod("JewelRadiusLifeonKill", "S", ["Sapphire", "Diamond"], "notable", 1, 1, "Recover {val}% of maximum Life on Kill", "生命在击败敌人时恢复 {val}%", "擊殺時恢復{val}%生命"),
  timeLostMod("JewelRadiusLifeRecoup", "S", ["Sapphire", "Diamond"], "notable", 1, 1, "{val}% of Damage taken Recouped as Life", "将所受伤害的{val}%吸纳为生命", "承受的{val}%傷害補償為生命"),
  timeLostMod("JewelRadiusLifeRegeneration", "S", ["Ruby", "Diamond"], "notable", 3, 5, "{val}% increased Life Regeneration rate", "生命再生率提高 {val}%", "增加{val}%生命回復率"),
  timeLostMod("JewelRadiusLightningDamage", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Lightning Damage", "闪电伤害提高 {val}%", "增加{val}%閃電傷害"),
  timeLostMod("JewelRadiusLightningPenetration", "P", ["Emerald", "Diamond"], "small", 1, 2, "Damage Penetrates {val}% Lightning Resistance", "伤害穿透 {val}% 的闪电抗性", "傷害穿透{val}%閃電抗性"),
  timeLostMod("JewelRadiusMaceDamage", "P", ["Ruby", "Diamond"], "small", 1, 2, "{val}% increased Damage with Maces", "锤类的伤害提高 {val}%", "增加{val}%錘傷害"),
  timeLostMod("JewelRadiusMaceStun", "S", ["Ruby", "Diamond"], "notable", 8, 12, "{val}% increased Stun Buildup with Maces", "锤类的晕眩积蓄提高 {val}%", "使用錘時，增加{val}%暈眩累積"),
  timeLostMod("JewelRadiusManaFlaskRecovery", "S", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Mana Recovery from Flasks", "药剂的魔力回复提高 {val}%", "增加{val}%藥劑的魔力恢復"),
  timeLostMod("JewelRadiusManaFlaskChargeGen", "S", ["Emerald", "Diamond"], "notable", 6, 9, "{val}% increased Mana Flask Charges gained", "获得的魔力药剂充能提高 {val}%", "增加{val}%魔力藥劑充能獲取"),
  timeLostMod("JewelRadiusManaLeech", "S", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased amount of Mana Leeched", "魔力偷取量提高 {val}%", "增加{val}%魔力偷取量"),
  timeLostMod("JewelRadiusManaonKill", "S", ["Sapphire", "Diamond"], "notable", 1, 1, "Recover {val}% of maximum Mana on Kill", "魔力在击败敌人时恢复 {val}%", "擊殺時恢復{val}%魔力"),
  timeLostMod("JewelRadiusManaRegeneration", "S", ["Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Mana Regeneration Rate", "魔力再生率提高 {val}%", "增加{val}%魔力回復率"),
  timeLostMod("JewelRadiusMarkCastSpeed", "S", ["Emerald", "Diamond"], "small", 2, 3, "Mark Skills have {val}% increased Use Speed", "印记技能的施法速度提高 {val}%", "增加{val}%印記技能的施法速度"),
  timeLostMod("JewelRadiusMarkDuration", "S", ["Emerald", "Diamond"], "small", 3, 4, "Mark Skills have {val}% increased Skill Effect Duration", "印记技能的技能效果持续时间延长 {val}%", "印記技能增加{val}%技能效果持續時間"),
  timeLostMod("JewelRadiusMarkEffect", "P", ["Emerald", "Diamond"], "notable", 2, 3, "{val}% increased Effect of your Mark Skills", "你的印记技能效果提高 {val}%", "增加{val}%你的印記技能效果"),
  timeLostMod("JewelRadiusMaximumRage", "P", ["Ruby", "Diamond"], "notable", 1, 1, "+{val} to Maximum Rage", "+{val} 怒火上限", "+{val}層最大盛怒"),
  timeLostMod("JewelRadiusMeleeDamage", "P", ["Ruby", "Diamond"], "small", 1, 2, "{val}% increased Melee Damage", "近战伤害提高 {val}%", "增加{val}%近戰傷害"),
  timeLostMod("JewelRadiusMinionArea", "P", ["Ruby", "Diamond"], "notable", 3, 5, "Minions have {val}% increased Area of Effect", "召唤生物的效果区域提高 {val}%", "召喚物增加{val}%範圍效果"),
  timeLostMod("JewelRadiusMinionAttackandCastSpeed", "S", ["Sapphire", "Diamond"], "notable", 1, 2, "Minions have {val}% increased Attack and Cast Speed", "召唤生物的攻击和施法速度提高 {val}%", "召喚物增加{val}%攻擊和施法速度"),
  timeLostMod("JewelRadiusMinionChaosResistance", "S", ["Sapphire", "Diamond"], "small", 1, 2, "Minions have +{val}% to Chaos Resistance", "召唤生物有 +{val}% 混沌抗性", "召喚物+{val}%混沌抗性"),
  timeLostMod("JewelRadiusMinionCriticalChance", "S", ["Sapphire", "Diamond"], "notable", 6, 9, "Minions have {val}% increased Critical Hit Chance", "召唤生物的暴击率提高 {val}%", "增加{val}%召喚物的暴擊率"),
  timeLostMod("JewelRadiusMinionCriticalMultiplier", "S", ["Sapphire", "Diamond"], "notable", 8, 12, "Minions have {val}% increased Critical Damage Bonus", "召唤生物的暴击伤害加成提高 {val}%", "召喚物增加{val}%暴擊傷害加成"),
  timeLostMod("JewelRadiusMinionDamage", "P", ["Sapphire", "Diamond"], "small", 1, 2, "Minions deal {val}% increased Damage", "召唤生物伤害提高 {val}%", "召喚物增加{val}%造成的傷害"),
  timeLostMod("JewelRadiusMinionLife", "P", ["Ruby", "Diamond"], "small", 1, 2, "Minions have {val}% increased maximum Life", "召唤生物的生命上限提高 {val}%", "增加{val}%召喚物最大生命"),
  timeLostMod("JewelRadiusMinionPhysicalDamageReduction", "S", ["Ruby", "Diamond"], "small", 1, 2, "Minions have {val}% additional Physical Damage Reduction", "召唤生物有 {val}% 额外物理伤害减免", "召喚物有{val}%額外物理傷害減免"),
  timeLostMod("JewelRadiusMinionResistances", "S", ["Sapphire", "Diamond"], "small", 1, 2, "Minions have +{val}% to all Elemental Resistances", "召唤生物有 +{val}% 元素抗性", "召喚物+{val}%全部元素抗性"),
  timeLostMod("JewelRadiusMovementSpeed", "S", ["Emerald", "Diamond"], "notable", 1, 1, "{val}% increased Movement Speed", "移动速度提高 {val}%", "增加{val}%移動速度"),
  timeLostMod("JewelRadiusOfferingDuration", "S", ["Sapphire", "Diamond"], "notable", 8, 12, "Offering Skills have {val}% increased Duration", "奉献技能的持续时间延长 {val}%", "奉獻技能增加{val}%持續時間"),
  timeLostMod("JewelRadiusOfferingLife", "P", ["Sapphire", "Diamond"], "small", 2, 3, "Offerings have {val}% increased Maximum Life", "奉献的生命上限提高 {val}%", "奉獻增加{val}%最大生命"),
  timeLostMod("JewelRadiusPhysicalDamage", "P", ["Ruby", "Diamond"], "small", 1, 2, "{val}% increased Global Physical Damage", "全局物理伤害提高 {val}%", "增加{val}%全域物理傷害"),
  timeLostMod("JewelRadiusPiercingProjectiles", "S", ["Emerald", "Diamond"], "notable", 6, 9, "+{val}% Surpassing chance to Pierce a target", "穿透目标的溢出几率 +{val}%", "穿透目標的溢出機率 +{val}%"),
  timeLostMod("JewelRadiusPinBuildup", "S", ["Emerald", "Diamond"], "notable", 6, 9, "{val}% increased Pin Buildup", "定身积蓄值提高 {val}%", "增加{val}%釘身累積"),
  timeLostMod("JewelRadiusPoisonDamage", "P", ["Emerald", "Diamond"], "notable", 4, 6, "{val}% increased Magnitude of Poison you inflict", "你造成的中毒强度提高 {val}%", "增加{val}%你所施加之中毒的幅度"),
  timeLostMod("JewelRadiusPoisonDuration", "S", ["Emerald", "Diamond"], "notable", 4, 6, "{val}% increased Poison Duration", "中毒持续时间延长 {val}%", "增加{val}%中毒持續時間"),
  timeLostMod("JewelRadiusProjectileDamage", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Projectile Damage", "投射物伤害提高 {val}%", "增加{val}%投射物傷害"),
  timeLostMod("JewelRadiusProjectileSpeed", "P", ["Emerald", "Diamond"], "notable", 2, 3, "{val}% increased Projectile Speed", "投射物速度提高 {val}%", "增加{val}%投射物速度"),
  timeLostMod("JewelRadiusQuarterstaffDamage", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Damage with Quarterstaves", "节杖的伤害提高 {val}%", "增加{val}%細杖傷害"),
  timeLostMod("JewelRadiusQuarterstaffFreezeBuildup", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 6, 9, "{val}% increased Freeze Buildup with Quarterstaves", "节杖的冻结积蓄值提高 {val}%", "增加{val}%細杖的冰凍累積"),
  timeLostMod("JewelRadiusQuiverEffect", "P", ["Emerald", "Diamond"], "notable", 2, 3, "{val}% increased bonuses gained from Equipped Quiver", "装备箭袋获得的加成提高 {val}%", "增加{val}%從已裝備箭袋獲得的加成"),
  timeLostMod("JewelRadiusRageonHit", "S", ["Ruby", "Diamond"], "notable", 1, 1, "Gain {val} Rage on Melee Hit", "近战击中时获得 {val} 怒火", "近戰擊中時，獲得{val}層盛怒"),
  timeLostMod("JewelRadiusRagewhenHit", "S", ["Ruby", "Diamond"], "notable", 1, 2, "Gain {val} Rage when Hit by an Enemy", "被敌人击中时获得 {val} 点怒火", "遭敵人擊中時，獲得{val}層盛怒"),
  timeLostMod("JewelRadiusShieldDefences", "P", ["Ruby", "Diamond"], "notable", 9, 14, "{val}% increased Armour, Evasion and Energy Shield from Equipped Shield", "已装备盾牌获得的护甲，闪避与能量护盾提高 {val}%", "增加{val}%來自裝備盾牌的護甲、閃避與能量護盾"),
  timeLostMod("JewelRadiusShockChance", "S", ["Emerald", "Sapphire", "Diamond"], "small", 2, 3, "{val}% increased chance to Shock", "感电几率提高 {val}%", "增加{val}%感電機率"),
  timeLostMod("JewelRadiusShockDuration", "S", ["Emerald", "Sapphire", "Diamond"], "small", 2, 3, "{val}% increased Shock Duration", "感电持续时间延长 {val}%", "增加{val}%感電持續時間"),
  timeLostMod("JewelRadiusShockEffect", "P", ["Emerald", "Sapphire", "Diamond"], "notable", 5, 7, "{val}% increased Magnitude of Shock you inflict", "你造成的感电强度提高 {val}%", "增加{val}%你所施加之感電的幅度"),
  timeLostMod("JewelRadiusSlowEffectOnSelf", "S", ["Emerald", "Diamond"], "notable", 2, 5, "{val}% reduced Slowing Potency of Debuffs on You", "你受到的异常状态的减速强度降低 {val}%", "減少{val}%你身上的減益效果緩速程度"),
  timeLostMod("JewelRadiusSpearDamage", "P", ["Emerald", "Diamond"], "small", 1, 2, "{val}% increased Damage with Spears", "战矛的伤害提高 {val}%", "增加{val}%長矛傷害"),
  timeLostMod("JewelRadiusSpellDamage", "P", ["Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Spell Damage", "法术伤害提高 {val}%", "增加{val}%法術傷害"),
  timeLostMod("JewelRadiusStunBuildup", "S", ["Ruby", "Diamond"], "notable", 6, 9, "{val}% increased Stun Buildup", "晕眩积蓄值提高 {val}%", "暈眩累積增加{val}%"),
  timeLostMod("JewelRadiusStunThreshold", "S", ["Ruby", "Diamond"], "small", 1, 2, "{val}% increased Stun Threshold", "晕眩阈值提高 {val}%", "增加{val}%暈眩門檻"),
  timeLostMod("JewelRadiusStunThresholdfromEnergyShield", "S", ["Sapphire", "Diamond"], "small", 1, 2, "Add {val}% of maximum Energy Shield to your Stun Threshold", "最大能量护盾的 {val}% 加入你的晕眩阈值", "增加等同於你{val}%最大能量護盾的暈眩門檻"),
  timeLostMod("JewelRadiusAilmentThresholdfromEnergyShield", "S", ["Sapphire", "Diamond"], "small", 1, 2, "Add {val}% of maximum Energy Shield to your Ailment Threshold", "最大能量护盾的 {val}% 加入你的异常状态阈值", "增加等同於你{val}%最大能量護盾的異常狀態門檻"),
  timeLostMod("JewelRadiusStunThresholdIfNotStunnedRecently", "S", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Stun Threshold if you haven't been Stunned Recently", "若你近期未被晕眩，晕眩阈值提高 {val}%", "若你近期未遭暈眩，增加{val}%暈眩門檻"),
  timeLostMod("JewelRadiusBleedingEffect", "P", ["Ruby", "Diamond"], "notable", 4, 6, "{val}% increased Magnitude of Bleeding you inflict", "你造成的流血强度提高 {val}%", "增加{val}%你所施加之流血的幅度"),
  timeLostMod("JewelRadiusSwordDamage", "P", ["Ruby", "Diamond"], "small", 1, 2, "{val}% increased Damage with Swords", "剑类伤害提高 {val}%", "增加{val}%劍的傷害"),
  timeLostMod("JewelRadiusThorns", "P", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Thorns damage", "荆棘伤害提高 {val}%", "增加{val}%荊棘傷害"),
  timeLostMod("JewelRadiusTotemDamage", "P", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Totem Damage", "图腾伤害提高 {val}%", "增加{val}%圖騰傷害"),
  timeLostMod("JewelRadiusTotemLife", "P", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Totem Life", "图腾的生命提高 {val}%", "增加{val}%圖騰生命"),
  timeLostMod("JewelRadiusTotemPlacementSpeed", "S", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Totem Placement speed", "图腾放置速度提高 {val}%", "增加{val}%圖騰設置速度"),
  timeLostMod("JewelRadiusTrapDamage", "P", ["Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Trap Damage", "陷阱伤害提高 {val}%", "增加{val}%陷阱傷害"),
  timeLostMod("JewelRadiusTriggeredSpellDamage", "P", ["Sapphire", "Diamond"], "small", 2, 3, "Triggered Spells deal {val}% increased Spell Damage", "被触发法术的法术伤害提高 {val}%", "觸發法術增加{val}%造成的法術傷害"),
  timeLostMod("JewelRadiusWarcryCooldown", "S", ["Ruby", "Diamond"], "notable", 4, 6, "{val}% increased Warcry Cooldown Recovery Rate", "战吼冷却回复速度提高 {val}%", "增加{val}%戰吼冷卻時間恢復率"),
  timeLostMod("JewelRadiusWarcryDamage", "P", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Damage with Warcries", "战吼的伤害提高 {val}%", "增加{val}%戰吼傷害"),
  timeLostMod("JewelRadiusWarcrySpeed", "S", ["Ruby", "Diamond"], "small", 2, 3, "{val}% increased Warcry Speed", "战吼速度提高 {val}%", "增加{val}%戰吼速度"),
  timeLostMod("JewelRadiusWitheredEffect", "P", ["Sapphire", "Diamond"], "notable", 3, 5, "{val}% increased Withered Magnitude", "死亡凋零强度提高 {val}%", "增加{val}%凋零幅度"),
  timeLostMod("JewelRadiusProjectileDamageIfMeleeHitRecently", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Projectile Damage if you've dealt a Melee Hit in the past eight seconds", "若你在过去 8 秒内造成过近战击中，投射物伤害提高 {val}%", "若你在過去 8 秒內造成過近戰擊中，投射物傷害提高 {val}%"),
  timeLostMod("JewelRadiusMeleeDamageIfProjectileHitRecently", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Melee Damage if you've dealt a Projectile Attack Hit in the past eight seconds", "若你在过去 8 秒内造成过投射物攻击击中，近战伤害提高 {val}%", "若你在過去 8 秒內造成過投射物攻擊擊中，近戰傷害提高 {val}%"),
  timeLostMod("JewelRadiusParryDamage", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Parry Damage", "招架伤害提高 {val}%", "增加{val}%招架傷害"),
  timeLostMod("JewelRadiusParriedDebuffDuration", "S", ["Emerald", "Diamond"], "notable", 6, 9, "{val}% increased Parried Debuff Duration", "被招架减益状态的持续时间延长 {val}%", "增加{val}%受招架減益效果持續時間"),
  timeLostMod("JewelRadiusStunThresholdDuringParry", "S", ["Emerald", "Diamond"], "notable", 8, 12, "{val}% increased Stun Threshold while Parrying", "招架时的晕眩阈值提高 {val}%", "招架期間增加{val}%暈眩門檻"),
  timeLostMod("JewelRadiusCompanionDamage", "P", ["Emerald", "Diamond"], "small", 2, 3, "Companions deal {val}% increased Damage", "伙伴的伤害提高 {val}%", "增加{val}%盟友造成的傷害"),
  timeLostMod("JewelRadiusCompanionLife", "P", ["Emerald", "Diamond"], "small", 2, 3, "Companions have {val}% increased maximum Life", "伙伴的生命上限提高 {val}%", "增加{val}%盟友的最大生命"),
  timeLostMod("JewelRadiusHazardDamage", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Hazard Damage", "危害伤害提高 {val}%", "增加{val}%危險的傷害"),
  timeLostMod("JewelRadiusBannerValourGained", "S", ["Ruby", "Diamond"], "notable", 8, 12, "{val}% increased Glory generation for Banner Skills", "旗帜技能的荣耀产生速度提高 {val}%", "鬥旗技能增加{val}%生成的榮耀"),
  timeLostMod("JewelRadiusBannerArea", "P", ["Ruby", "Diamond"], "small", 2, 3, "Banner Skills have {val}% increased Area of Effect", "旗帜技能的效果范围提高 {val}%", "鬥旗技能增加{val}%範圍效果"),
  timeLostMod("JewelRadiusBannerDuration", "S", ["Ruby", "Diamond"], "small", 3, 4, "Banner Skills have {val}% increased Duration", "旗帜技能的持续时间延长 {val}%", "鬥旗技能增加{val}%持續時間"),
  timeLostMod("JewelRadiusPresenceRadius", "P", ["Ruby", "Sapphire", "Diamond"], "notable", 8, 12, "{val}% increased Presence Area of Effect", "在场范围提高 {val}%", "增加{val}%存在範圍的範圍效果"),
  timeLostMod("JewelRadiusAmbushDamage", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Damage with Ambushing Skills", "伏击技能的伤害提高 {val}%", "增加{val}%伏擊技能的傷害"),
  timeLostMod("JewelRadiusTrapCooldownRecovery", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 3, 4, "{val}% increased Cooldown Recovery Rate for throwing Traps", "投掷陷阱冷却回复速度提高 {val}%", "增加{val}%投擲陷阱的 冷卻時間恢復率"),
  timeLostMod("JewelRadiusImpaleMagnitude", "P", ["Emerald", "Diamond"], "small", 2, 3, "{val}% increased Impale Magnitude", "穿刺强度提高 {val}%", "增加{val}%穿刺幅度"),
  timeLostMod("JewelRadiusImpaleSurpassingExtract", "S", ["Emerald", "Diamond"], "notable", 3, 4, "{val}% Surpassing chance to extract an additional Impale", "有 {val}% 溢出几率额外提取一层穿刺", "{val}%滿溢機率穿刺可以被額外抽取一次"),
  timeLostMod("JewelRadiusShadeLife", "S", ["Emerald", "Sapphire", "Diamond"], "small", 2, 3, "Shades have {val}% increased maximum Life", "幽影生命上限提高 {val}%", "增加{val}%幽影最大生命"),
  timeLostMod("JewelRadiusShadeDuration", "S", ["Emerald", "Sapphire", "Diamond"], "small", 2, 3, "{val}% increased Shade duration", "幽影持续时间提高 {val}%", "增加{val}%幽影持續時間"),
  timeLostMod("JewelRadiusHazardRearmChance", "S", ["Emerald", "Sapphire", "Diamond"], "notable", 3, 5, "Hazards have {val}% Surpassing Chance to Rearm", "危害有 {val}% 溢出几率重新武装", "危險有{val}%滿溢機率再次武裝"),
  timeLostMod("JewelRadiusFragmentDamage", "P", ["Emerald", "Sapphire", "Diamond"], "small", 2, 3, "Fragment Skills deal {val}% increased Damage", "碎片技能的伤害提高 {val}%", "增加{val}%碎片技能的傷害"),
  timeLostMod("JewelRadiusSanddiskArea", "S", ["Ruby", "Emerald", "Diamond"], "notable", 3, 4, "Sand Disks have {val}% increased Area of Effect", "沙盘的效果区域提高 {val}%", "沙盤增加{val}%範圍效果"),
  timeLostMod("JewelRadiusSanddiskTravelDistance", "S", ["Ruby", "Emerald", "Diamond"], "notable", 3, 4, "{val}% increased Sand Disk Travel Distance", "沙盘移动距离提高 {val}%", "增加{val}%沙盤的移動距離"),
  timeLostMod("JewelRadiusSurpassingFissure", "S", ["Ruby", "Diamond"], "notable", 3, 4, "{val}% Surpassing Chance to create an additional Fissure", "有 {val}% 溢出几率额外产生一条裂缝", "{val}%滿溢機率創造一個額外裂縫"),
  timeLostMod("JewelRadiusShapeshiftDamage", "P", ["Ruby", "Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Damage while Shapeshifted", "变形时伤害提高 {val}%", "變形期間增加{val}%傷害"),
  timeLostMod("JewelRadiusPlantDamage", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "small", 1, 2, "{val}% increased Damage with Plant Skills", "植物技能的伤害提高 {val}%", "植物技能增加{val}%傷害"),
  timeLostMod("AbyssModRadiusJewelPrefixDamageTakenRecoupLife", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 1, 1, "{val}% of Damage taken Recouped as Life", "将所受伤害的{val}%吸纳为生命", "承受的{val}%傷害補償為生命", true),
  timeLostMod("AbyssModRadiusJewelPrefixDamageTakenRecoupMana", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 1, 1, "{val}% of Damage taken Recouped as Mana", "将所受伤害的{val}%吸纳为魔力", "承受的{val}%傷害補償為魔力", true),
  timeLostMod("AbyssModRadiusJewelPrefixPercentMaximumMana", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 1, 1, "{val}% increased maximum Mana", "魔力上限提高 {val}%", "增加{val}%最大魔力", true),
  timeLostMod("AbyssModRadiusJewelPrefixPercentMaximumLife", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 1, 1, "{val}% increased maximum Life", "生命上限提高 {val}%", "增加{val}%最大生命", true),
  timeLostMod("AbyssModRadiusJewelPrefixGlobalDefences", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 2, 3, "{val}% increased Global Armour, Evasion and Energy Shield", "全局护甲，闪避与能量护盾提高 {val}%", "增加{val}%全域護甲、閃避、和能量護盾", true),
  timeLostMod("AbyssModRadiusJewelPrefixDamageTakenFromManaBeforeLife", "P", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 1, 1, "{val}% of Damage is taken from Mana before Life", "{val}% 的伤害优先从魔力扣除", "生命值所受的{val}%傷害由魔力扣除", true),
  timeLostMod("AbyssModRadiusJewelPrefixRegeneratePercentLifePerSecond", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 0.1, 0.15, "Regenerate {val}% of maximum Life per second", "每秒回复 {val}% 生命", "每秒回復{val}%生命", true),
  timeLostMod("AbyssModRadiusJewelPrefixManaCostEfficiency", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 2, 3, "{val}% increased Mana Cost Efficiency", "魔力消耗效能提高 {val}%", "增加{val}%魔力消耗效用", true),
  timeLostMod("AbyssModRadiusJewelPrefixReducedCriticalHitChanceAgainstYou", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 3, 5, "Hits have {val}% reduced Critical Hit Chance against you", "击中对你的暴击几率降低 {val}%", "對你的擊中減少{val}%暴擊率", true),
  timeLostMod("AbyssModRadiusJewelPrefixManaFlaskChargesPerSecond", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 0.1, 0.1, "Mana Flasks gain {val} charges per Second", "魔力药剂每秒获得 {val} 次充能", "魔力藥劑每秒獲得{val}充能", true),
  timeLostMod("AbyssModRadiusJewelPrefixLifeFlaskChargesPerSecond", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 0.1, 0.1, "Life Flasks gain {val} charges per Second", "生命药剂每秒获得 {val} 次充能", "生命藥劑每秒獲得{val}充能", true),
  timeLostMod("AbyssModRadiusJewelPrefixCharmChargesPerSecond", "S", ["Ruby", "Emerald", "Sapphire", "Diamond"], "notable", 0.1, 0.1, "Charms gain {val} charges per Second", "咒符每秒获得 {val} 次充能", "護符每秒獲得{val}充能", true),
];
type TimeLostMod = typeof POE2_TIME_LOST_MOD_CATALOG[number];
export type PreservedTimeLostRollSource = {
  explicitLine: string;
  modLine?: ItemModLine;
  inCatalogRange: boolean;
};
export type TimeLostRoll = {
  mod: TimeLostMod;
  value: string;
  preservedSource?: PreservedTimeLostRollSource;
};

export const POE2_TIME_LOST_MODS = POE2_TIME_LOST_MOD_CATALOG.map(mod =>
  mod.template.replace('{val}', String(mod.defaultVal)));

export function timeLostLabel(mod: TimeLostMod, locale: Locale) {
  const side = mod.side === 'P' ? uiText(locale, '前缀', 'Prefix', '前綴') : uiText(locale, '后缀', 'Suffix', '後綴');
  const source = mod.source === 'radius_effect' ? uiText(locale, '锻造/效果', 'Effect', '鍛造/效果')
    : mod.source === 'desecrated' ? uiText(locale, '渎灵', 'Desecrated', '瀆靈') : '';
  const range = mod.min === mod.max ? String(mod.min) : `(${mod.min}-${mod.max})`;
  const line = uiText(locale, mod.templateZh, mod.template, mod.templateZhTw);
  return `[${source ? source + ' · ' : ''}${side}] ${line.replace('{val}', range)}`;
}

export function filterTimeLostMods(base: TimeLostBase, filter = '') {
  const query = filter.trim().toLowerCase();
  return POE2_TIME_LOST_MOD_CATALOG.filter(mod => {
    if (!mod.bases.includes(base)) return false;
    if (!query) return true;
    const aliases = mod.source === 'radius_effect' ? 'cow forged' : mod.source === 'desecrated' ? '亵渎 褻瀆' : '';
    return [aliases, mod.id, timeLostLabel(mod, 'en'), timeLostLabel(mod, 'zh-CN'), timeLostLabel(mod, 'zh-TW')]
      .some(label => label.toLowerCase().includes(query));
  });
}

export function defaultRoll(mod: TimeLostMod): TimeLostRoll {
  return { mod, value: String(mod.defaultVal) };
}

export function defaultTimeLostRolls(base: TimeLostBase) {
  const options = filterTimeLostMods(base).filter(mod => mod.source === 'normal');
  return [defaultRoll(options.find(mod => mod.side === 'P')!), defaultRoll(options.find(mod => mod.side === 'S')!)];
}

export function clampTimeLostRoll({ mod, value }: TimeLostRoll) {
  const raw = Number(value);
  const roll = Number.isFinite(raw) ? Math.max(mod.min, Math.min(mod.max, raw)) : mod.defaultVal;
  return mod.step === 1 ? Math.trunc(roll) : Number(roll.toFixed(2));
}

export function timeLostCounts(radius: TimeLostRadius, rolls: TimeLostRoll[]) {
  const prefixes = rolls.filter(({ mod }) => mod.side === 'P').length;
  return { P: prefixes + Number(radius !== 'Small'), S: rolls.length - prefixes };
}

export function canAddTimeLostMod(radius: TimeLostRadius, rolls: TimeLostRoll[], mod: TimeLostMod) {
  return timeLostCounts(radius, rolls)[mod.side] < 2 && !rolls.some(roll => roll.mod.id === mod.id);
}

export function buildTimeLostExplicitLines(radius: TimeLostRadius, rolls: TimeLostRoll[], locale: Locale = 'en') {
  const lines: string[] = [];
  if (radius === 'Medium') lines.push(uiText(locale, '将范围升级为中型', 'Upgrades Radius to Medium', '升級範圍至中'));
  if (radius === 'Large') {
    lines.push(uiText(locale, '将范围升级为大型', 'Upgrades Radius to Large', '升級範圍至大'),
      uiText(locale, '范围内的小型天赋效果降低 25%', '25% reduced Effect of Small Passive Skills in Radius', '減少25%範圍內小型天賦的效果'));
  }
  for (const roll of rolls) {
    if (locale === 'en' && roll.preservedSource) {
      lines.push(roll.preservedSource.explicitLine);
      continue;
    }
    const { mod } = roll;
    const tag = mod.source === 'desecrated' ? uiText(locale, '【渎灵】', '{desecrated}', '【瀆靈】') : '';
    const template = uiText(locale, mod.templateZh, mod.template, mod.templateZhTw);
    const displayValue = roll.preservedSource ? roll.value : String(clampTimeLostRoll(roll));
    lines.push(tag + template.replace('{val}', displayValue));
  }
  return lines;
}

export const workshopBaseZh: Record<string, readonly [string, string]> = {
  'Timeless Jewel': ['永恒珠宝', '永恆珠寶'],
  'Time-Lost Diamond': ['失落的宝钻', '失落的寶鑽'],
  'Time-Lost Ruby': ['失落的红玉', '失落的紅玉'],
  'Time-Lost Emerald': ['失落的翡翠', '失落的翠綠'],
  'Time-Lost Sapphire': ['失落的蓝玉', '失落的藍玉'],
  Ruby: ['红玉', '紅玉'],
  Emerald: ['翡翠', '翠綠'],
  Sapphire: ['蓝玉', '藍玉'],
  Diamond: ['宝钻', '寶鑽'],
};

export function buildTimeLostItem(base: TimeLostBase, radius: TimeLostRadius, rolls: TimeLostRoll[]): Item {
  if (!rolls.length || rolls.some(({ mod }, i) => !mod.bases.includes(base) || !canAddTimeLostMod(radius, rolls.slice(0, i), mod))) {
    throw new RangeError('Invalid Time-Lost jewel affixes');
  }
  const baseName = `Time-Lost ${base}`;
  const [baseNameZh, baseNameZhTw] = workshopBaseZh[baseName]!;
  const [, nameZh, nameZhTw] = POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === 'Time-Lost')!;
  const explicits = buildTimeLostExplicitLines(radius, rolls);
  const modLines: ItemModLine[] = [];
  if (radius === 'Medium') {
    modLines.push({ bucket: 'explicit', line: 'Upgrades Radius to Medium' });
  } else if (radius === 'Large') {
    modLines.push(
      { bucket: 'explicit', line: 'Upgrades Radius to Large' },
      { bucket: 'explicit', line: '25% reduced Effect of Small Passive Skills in Radius' },
    );
  }
  for (const roll of rolls) {
    if (roll.preservedSource?.modLine) {
      modLines.push(structuredClone(roll.preservedSource.modLine));
    } else {
      const rawLine = roll.preservedSource?.explicitLine
        ?? ((roll.mod.source === 'desecrated' ? '{desecrated}' : '') + roll.mod.template.replace('{val}', String(clampTimeLostRoll(roll))));
      modLines.push({
        bucket: 'explicit',
        line: stripItemModTags(rawLine),
        ...(rawLine.includes('{desecrated}') ? { desecrated: true } : {}),
        ...(rawLine.includes('{unscalable}') ? { unscalable: true } : {}),
      });
    }
  }
  const hasPreservedSource = rolls.some(r => Boolean(r.preservedSource));
  const item: Item = {
    id: 'poe2-workshop-preview', name: 'Time-Lost', nameZh, nameZhTw, baseName, baseNameZh, baseNameZhTw,
    rarity: 'RARE', slotType: 'Any', quality: 0, corrupted: false, implicits: [], explicits,
    ...(hasPreservedSource ? { modLines } : {}),
    rawText: ['Rarity: Rare', 'Time-Lost', baseName, '--------', `Radius: ${radius}`, '--------', ...explicits].join('\n'),
  };
  if (hasPreservedSource) {
    item.rawText = formatItemToPobText({
      ...item,
      rawText: `Radius: ${radius}`,
    }, 'poe2');
  }
  return item;
}

export const POE2_HEART_PREFIXES = [
  "Gain 12% of Damage as Extra Fire Damage",
  "Gain 10% of Damage as Extra Chaos Damage",
  "Gain 12% of Damage as Extra Cold Damage",
  "Gain 12% of Damage as Extra Lightning Damage",
  "Minions Revive 8% faster",
  "6% increased Skill Speed",
  "12% increased Mana Cost Efficiency",
  "14% increased Cooldown Recovery Rate",
  "40% chance to Pierce an Enemy",
  "12% increased Skill Effect Duration",
  "Minions gain 12% of their maximum Life as Extra maximum Energy Shield",
  "Minions Regenerate 2% of maximum Life per second",
  "20% increased Damage while your Companion is in your Presence",
  "8% chance to Aggravate Bleeding on targets you Hit with Attacks",
  "20% chance for Lightning Damage with Hits to be Lucky",
  "Recover 3% of maximum Life on Killing a Poisoned Enemy",
  "12% of Leech is Instant",
  "50% increased Evasion Rating from Equipped Body Armour",
  "50% increased Armour from Equipped Body Armour",
  "50% increased Energy Shield from Equipped Body Armour",
  "9% chance for Trigger skills to refund half of Energy Spent",
  "25% increased Mana Regeneration Rate while moving",
  "20% increased Culling Strike Threshold",
  "8% of Physical Damage prevented Recouped as Life",
  "+1% to all Maximum Elemental Resistances",
  "50% increased Ice Crystal Life",
  "11% increased speed of Recoup Effects",
  "Regenerate 1% of maximum Life per Second if you've used a Life Flask in the past 10 seconds",
  "Recover 8% of maximum Mana when a Charm is used",
  "12% chance when a Charm is used to use another Charm without consuming Charges",
  "Charms applied to you have 20% increased Effect",
  "+3% to Thorns Critical Hit Chance",
  "Gain Physical Thorns damage equal to 5% of Item Armour on Equipped Body Armour",
  "6% increased Attack Speed while a Rare or Unique Enemy is in your Presence",
  "20% increased Exposure Effect"
];
export const POE2_HEART_SUFFIXES = [
  "+1% to Maximum Fire Resistance",
  "+1% to Maximum Cold Resistance",
  "+1% to Maximum Lightning Resistance",
  "6% increased Skill Effect Duration",
  "9% increased Life Regeneration rate",
  "9% increased Stun Buildup",
  "8% increased Stun Threshold",
  "Gain 1 Rage on Melee Hit",
  "Gain 2 Rage when Hit by an Enemy",
  "2% of Skill Mana Costs Converted to Life Costs",
  "6% increased chance to inflict Ailments",
  "9% increased Elemental Ailment Threshold",
  "2% increased Attack Speed",
  "2% increased Cooldown Recovery Rate",
  "Debuffs on you expire 6% faster",
  "Damaging Ailments deal damage 3% faster",
  "2% increased Movement Speed",
  "8% reduced Slowing Potency of Debuffs on You",
  "6% increased Flask Charges gained",
  "6% increased Flask Effect Duration",
  "8% chance to Poison on Hit",
  "8% chance to inflict Bleeding on Hit",
  "2% increased Cast Speed",
  "6% increased Critical Hit Chance",
  "9% increased Critical Damage Bonus",
  "9% increased Critical Spell Damage Bonus",
  "6% increased Critical Hit Chance for Spells",
  "2% of Damage is taken from Mana before Life",
  "Recover 2% of maximum Life on Kill",
  "Recover 2% of maximum Mana on Kill",
  "2% of Damage taken Recouped as Life",
  "6% increased Mana Regeneration Rate",
  "Minions have 8% additional Physical Damage Reduction",
  "Minions have 2% increased Attack and Cast Speed",
  "Minions have 9% increased Critical Hit Chance",
  "Minions have +4% to all Elemental Resistances",
  "Gain additional Stun Threshold equal to 7% of maximum Energy Shield",
  "Gain additional Ailment Threshold equal to 7% of maximum Energy Shield"
];

export const fleshDownsides = ['maximum Life', 'maximum Mana', 'Armour, Evasion and Energy Shield', 'Spirit', 'Movement Speed', 'Damage'];

export function workshopGems() {
  return getGemsForGame('poe2').filter(gem => gem.category === 'active' && !!gem.uncutTier && !['Detonate Minion', 'Rhoa Mount'].includes(gem.name.en));
}

export function workshopKeystones(tree: PassiveTreeData) {
  return Object.values(tree.nodes).filter(node => node.kind === 'keystone' && !node.ascendancyId && !['Acrobatics', 'Walker of the Wilds'].includes(node.name.en));
}

export function workshopNotables(tree: PassiveTreeData) {
  return Object.values(tree.nodes).filter(node => node.kind === 'notable' && !node.ascendancyId && !node.isClassOptionShadow);
}

export type WorkshopKind = typeof POE2_WORKSHOP_JEWEL_NAMES[number][0];
const desecratedGrantFields = {
  attribute: { id: 'desecratedAttrGrantId', value: 'desecratedAttrGrantValue' },
  small: { id: 'desecratedSmallGrantId', value: 'desecratedSmallGrantValue' },
} as const;
const defaultAffinities = {
  lesserAffinity: 'Lesser Agility Affinity',
  moderateAffinity: 'Moderate Marksman Affinity',
  greaterAffinity: '',
};

export function countEquippedPoe2AffinityTagItems(build: Build): Record<string, number> {
  if (build.game !== 'poe2') return {};
  let allocatedNodes: PassiveNode[] = [];
  try {
    const tree = getTreeForGame('poe2', build.tree.treeVersion);
    const activeIds = new Set([...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]);
    allocatedNodes = Array.from(activeIds, id => tree.nodes[id]).filter((node): node is PassiveNode => Boolean(node));
  } catch {
    // Allow standalone unit fixtures without a registered passive tree.
  }
  const cantUseBody = hasCantUseBodyArmour(build);
  const cantUseHelm = hasCantUseHelmet(build, allocatedNodes);
  const disabledOffHands = getDisabledPoe2OffHands(build, 'en');
  const counts = new Map<string, number>();
  for (const [slot, itemId] of Object.entries(build.equipped)) {
    if (/^(?:Flask|Charm|Jewel|Squire)(?: |$)/.test(slot) || !isSlotActiveForWeaponSet(slot, build.activeWeaponSet ?? 1, 'poe2')) continue;
    if (slot === POE2_EXTRA_RING_SLOT && !hasPoe2ExtraRingSlotUnlock(build)) continue;
    if (isProsperoCoinSlot(slot) && !hasProsperosBladeUnlock(build)) continue;
    if ((slot === 'Body Armour' && cantUseBody) || (slot === 'Helmet' && cantUseHelm)) continue;
    if (disabledOffHands[slot as EquipmentSlotId]) continue;
    let item = itemId ? build.items[itemId] : undefined;
    if (!item) continue;
    if ((slot === 'Ring 1' || slot === 'Ring 2') && isKalandrasTouch(item, 'poe2')) {
      const oppositeId = build.equipped[slot === 'Ring 1' ? 'Ring 2' : 'Ring 1'];
      item = oppositeId ? build.items[oppositeId] : undefined;
      if (!item || isKalandrasTouch(item, 'poe2')) continue;
    }

    for (const tag of getEquippedPoe2AffinityTags(item)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Object.fromEntries(counts);
}

export function getPoe2AffinityTierRows(affinity: Poe2AffinityDef, locale: Locale, equippedCount: number) {
  const bonuses = getPoe2AffinityBonusLines(affinity, locale);
  return affinity.bonusesEn.flatMap((line, index) => line
    ? [{ step: index + 1, bonus: bonuses[index]!, active: index < equippedCount }]
    : []);
}

export function clampDesecratedPassiveGrant(value: number, grant: Poe2TimelessDesecratedPassiveGrant) {
  return Number.isFinite(value) ? Math.max(grant.min, Math.min(grant.max, Math.trunc(value))) : grant.max;
}

export function defaultWorkshopParameters(tree: PassiveTreeData) {
  return {
    kind: 'Against the Darkness' as WorkshopKind,
    splitClass: 'Warrior' as Poe2SplitPersonalityClassId,
    radius: 'Small' as TimeLostRadius, ring: 'Large', seed: 100, conqueror: '',
    desecratedOverrides: ['', ''] as [string, string],
    desecratedAttrGrantId: '', desecratedAttrGrantValue: 0,
    desecratedSmallGrantId: '', desecratedSmallGrantValue: 0,
    keystone: workshopKeystones(tree)[0]?.id ?? 0, gemId: workshopGems()[0]?.id ?? '', level: 3,
    bonus1: POE2_DARKNESS_MODS[0]!, bonus2: POE2_DARKNESS_MODS[2]!, resists: [-12],
    base: 'Ruby' as TimeLostBase, rolls: defaultTimeLostRolls('Ruby'),
    adornedMode: 'uncultivated' as AdornedMode, adornedEffect: Number(adornedModes.uncultivated.initial),
    voicesCount: 4, notableIds: [] as number[], notableCount: 2, downside: 'Spirit', price: 15,
    heart: [POE2_HEART_PREFIXES[0]!, POE2_HEART_PREFIXES[1]!, POE2_HEART_SUFFIXES[0]!, POE2_HEART_SUFFIXES[1]!],
    ...defaultAffinities,
  };
}
export type WorkshopParameters = ReturnType<typeof defaultWorkshopParameters>;
type PreservedRadiusSourceEntry = {
  explicitLine: string;
  modLine?: ItemModLine;
};
type HydratedJewel = Pick<WorkshopParameters, 'kind'> & Partial<WorkshopParameters> & {
  hasUnmatchedExplicits?: boolean;
  preservedRadiusSource?: PreservedRadiusSourceEntry[];
};

export function buildPoe2WorkshopItem(tree: PassiveTreeData, parameters: WorkshopParameters): Item {
  const { kind, splitClass, conqueror, seed, desecratedOverrides, ring, resists, radius, rolls, keystone, gemId, level, bonus1, bonus2,
    base, adornedEffect, adornedMode, voicesCount, notableIds, notableCount, downside, price, heart } = parameters;
  const timeless = kind === 'Heroic Tragedy' || kind === 'Undying Hate';
  if (kind === 'Time-Lost') return buildTimeLostItem(base, radius, rolls);
  if (kind === 'Split Personality') return createPoe2SplitPersonalityItem(splitClass, 'poe2-workshop-preview');
  if (kind === 'The Adorned') return buildAdornedWorkshopItem(adornedEffect, adornedMode);
  const explicits: string[] = [];
  if (timeless) {
    const safeSeed = clampSeed(seed, kind);
    explicits.push('Limited to: 1 Historic');
    explicits.push(kind === 'Undying Hate'
      ? `Glorifying the defilement of ${safeSeed} souls in tribute to ${conqueror}`
      : `Remembrancing ${safeSeed} songworthy deeds by the line of ${conqueror}`);
    explicits.push(`Passives in radius are Conquered by the ${kind === 'Undying Hate' ? 'Abyssals' : 'Kalguur'}`);
    if (kind === 'Undying Hate') {
      for (const name of new Set(desecratedOverrides)) {
        if (POE2_TIMELESS_DESECRATED_OVERRIDES.some(entry => entry.en === name)) {
          explicits.push(`{desecrated}One Conquered Notable Passive Skill becomes ${name}`);
        }
      }
      for (const grant of POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS) {
        const { id, value } = desecratedGrantFields[grant.scope];
        if (parameters[id] === grant.id) {
          const roll = clampDesecratedPassiveGrant(parameters[value], grant);
          explicits.push(`{desecrated}${grant.en.replace('{0}', String(roll))}`);
        }
      }
    }
  } else if (kind === 'Controlled Metamorphosis') {
    explicits.push(`Only affects Passives in ${ring} Ring`, 'Passives in Radius can be Allocated without being connected to your tree',
      `${resists[0]}% to all Elemental Resistances`);
  } else if (kind === 'From Nothing') {
    const target = tree.nodes[keystone];
    if (target) explicits.push(`Passives in Radius of ${target.name.en} can be Allocated without being connected to your tree`);
  } else if (kind === 'Prism of Belief') {
    const gem = workshopGems().find(entry => entry.id === gemId);
    if (gem) explicits.push(`+${level} to Level of all ${gem.name.en} Skills`);
  } else if (kind === 'Grand Spectrum') {
    explicits.push(base === 'Ruby' ? '2% increased Maximum Life per socketed Grand Spectrum' : base === 'Emerald' ? '2% increased Spirit per socketed Grand Spectrum' : '+6% to all Elemental Resistances per socketed Grand Spectrum');
  } else if (kind === 'Voices') {
    explicits.push(`Allocates ${voicesCount} Sinister Jewel sockets`);
  } else if (kind === 'Megalomaniac') {
    for (const id of notableIds.slice(0, notableCount)) if (tree.nodes[id]) explicits.push(`Allocates ${tree.nodes[id]!.name.en}`);
  } else if (kind === 'Flesh Crucible') {
    const target = tree.nodes[keystone];
    if (target) explicits.push(target.name.en);
    explicits.push(`${price}% less ${downside}`);
  } else if (kind === "Pale Sovereign's Demand") {
    const { lesserAffinity, moderateAffinity, greaterAffinity } = parameters;
    for (const [tier, name] of [['lesser', lesserAffinity], ['moderate', moderateAffinity], ['greater', greaterAffinity]] as const) {
      const affinity = lookupPoe2Affinity(name);
      if (affinity?.tier === tier) explicits.push(`Grants ${affinity.en}`);
    }
  } else if (kind === 'Heart of the Well') {
    explicits.push(...heart.map(line => `{desecrated}${line}`));
  } else {
    explicits.push(bonus1, bonus2);
  }
  if (!timeless) explicits.unshift(`Limited to: ${kind === 'Grand Spectrum' ? 3 : 1}`);
  const baseName = timeless
    ? 'Timeless Jewel'
    : kind === 'Against the Darkness' ? 'Time-Lost Diamond' : kind === 'Voices' ? 'Sapphire' : kind === 'Grand Spectrum' ? base : 'Diamond';
  const header = kind === 'Controlled Metamorphosis' ? `${ring} Ring` : timeless ? 'Very Large' : 'Small';
  const corrupted = ['Against the Darkness', 'From Nothing', 'Prism of Belief', 'Voices', 'Megalomaniac', 'Flesh Crucible'].includes(kind);
  const jewelEntry = POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === kind);
  const basePair = workshopBaseZh[baseName];
  const baseNameZh = basePair?.[0];
  const baseNameZhTw = basePair?.[1];
  return {
    corrupted,
    id: 'poe2-workshop-preview',
    name: kind,
    nameZh: jewelEntry?.[1],
    nameZhTw: jewelEntry?.[2],
    baseName,
    baseNameZh,
    baseNameZhTw,
    rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits,
    rawText: (kind === "Pale Sovereign's Demand"
      ? ['Rarity: UNIQUE', kind, baseName, 'Limited to: 1', 'Implicits: 0', ...explicits.slice(1)]
      : ['Rarity: Unique', kind, baseName, '--------',
      ...(['Controlled Metamorphosis', 'Against the Darkness', 'From Nothing', 'Heroic Tragedy', 'Undying Hate'].includes(kind) ? [`Radius: ${header}`] : []), '--------',
      ...explicits,
      ...(corrupted ? ['Corrupted'] : [])]).join('\n') };
}

const timelessOverrideLine = /^One Conquered Notable Passive Skill becomes (.+)$/i;
const timelessOverrideLineZh = /^(?:(?:一个)?被抑制的核心天赋|一个被征服的(?:核心|显著|显着)天赋)(?:技能)?变[为成]\s*(.+)$/;
const timelessOverrideNames = new Map(POE2_TIMELESS_DESECRATED_OVERRIDES.flatMap(({ en, zhCn, zhTw }) =>
  [en, zhCn, zhTw].map(name => [toSimplifiedZh(name).toLowerCase(), en] as const)));
const timelessSeedLines = [
  /^Remembrancing [\d,]+ songworthy deeds by the line of \w+$/i,
  /^Glorifying the defilement of [\d,]+ souls in tribute to \w+$/i,
  /^Honouring [\d,]+ souls desecrated in the name of \w+$/i,
  /^Subjugating [\d,]+ souls in the thrall of \w+$/i,
  /^Binding [\d,]+ souls to phylacteries to sustain Zorath$/i,
];
const timelessFactionLine = /^Passives in radius are Conquered by the (?:Abyss(?:als)?|Kalguur)$/i;
const timelessParameterLines = [/^Limited to\s*:\s*\d+\s+Historic$/i, ...timelessSeedLines, timelessFactionLine];
const timelessLimitLineZh = /^仅限\s*[:：]?\s*\d+\s*(?:颗)?\s*(?:史实|历史)(?:珠宝)?$/;
const timelessFactionLineZh = /^范围内的天赋被深渊(?:征服|抑制)$/;

function cleanWorkshopLine(line: string) {
  return stripPoe2ClientKeyMarkup(stripItemModTags(line)).replace(/^【(?:渎灵|瀆靈|亵渎|褻瀆)】/, '').trim();
}

function timelessWorkshopOverrideName(line: string) {
  const simplified = toSimplifiedZh(line);
  const name = simplified.match(timelessOverrideLine)?.[1] ?? simplified.match(timelessOverrideLineZh)?.[1];
  return name === undefined ? undefined : timelessOverrideNames.get(name.trim().toLowerCase());
}

function normalizeTimelessWorkshopLine(line: string) {
  return normalizeStatLineToPoe2En(line.replace(/(\d)[,，](?=\d{3}\b)/g, '$1'), { target: 'import' });
}

function isConqueredTimelessGrant(line: string): boolean {
  return normalizePoe2TimelessGrantLine(line).split(/\r?\n/).some(part => POE2_TIMELESS_CONQUERED_GRANT.test(part.trim()));
}

const selectorTags = (line: string) => line.match(POE2_TIMELESS_SELECTOR_TAGS) ?? [];
const selectorTagList = (line: string) => selectorTags(line).map(tag => tag.replace(/\s+/g, '').toLowerCase()).sort().join('');

type WorkshopVariantRow = {
  line: string;
  active: boolean;
  repeatCount: number;
  matchedMod?: ItemModLine;
};

const simpleVariantSelectionHeader = /^(?:Selected Variant|(?:Selected|Has) Alt Variant(?:\s*(?:Two|Three|Four|Five|\d+))?)\s*[:：]/i;
const workshopFooter = (line: string) => Boolean(matchClientStateOrInfluenceLine(line.trim())) ||
  matchClientKeyValueHeader(line)?.key === 'note' || /^(?:Corrupted|Twice Corrupted|Mirrored|Split|Historic)$/i.test(line.trim());

function withStructuredVariantHeaders(item: Item): Item {
  const rawLines = (item.rawText ?? '').split(/\r?\n/);
  const extraHeaders = [...item.implicits, ...item.explicits].flatMap(line => typeof line === 'string' ? line.split(/\r?\n/) : [])
    .filter(line => POE2_TIMELESS_VARIANT_HEADER.test(line.trim()) && !rawLines.includes(line));
  return extraHeaders.length ? { ...item, rawText: [...extraHeaders, ...rawLines].join('\n') } : item;
}

function splitWorkshopRawText(item: Item) {
  const lines = (item.rawText ?? '').split(/\r?\n/);
  const hasVariants = lines.some(line => POE2_TIMELESS_VARIANT_HEADER.test(line.trim()) || selectorTags(line).length) ||
    [...item.implicits, ...item.explicits].some(line => typeof line === 'string' && selectorTags(line).length) ||
    item.variant !== undefined || item.selectedVariant !== undefined || Boolean(item.variantAlts?.length) ||
    (item as Item & { variantAlt?: number }).variantAlt !== undefined;
  if (!hasVariants) return undefined;
  const implicitIndex = lines.findIndex(line => matchClientKeyValueHeader(line)?.key === 'implicits');
  const implicitCount = implicitIndex >= 0 ? Number(matchClientKeyValueHeader(lines[implicitIndex]!)?.value) || 0 : 0;
  const names = new Set([
    item.name, item.nameZh, item.nameZhTw, item.baseName, item.baseNameZh, item.baseNameZhTw,
    'Timeless Jewel', ...(workshopBaseZh['Timeless Jewel'] ?? []),
    ...POE2_WORKSHOP_JEWEL_NAMES.filter(([name]) => name === 'Heroic Tragedy' || name === 'Undying Hate').flat(),
  ].map(name => name?.toLowerCase()));
  const isHeader = (line: string) => {
    const trimmed = line.trim();
    return !trimmed || /^-{4,}$/.test(trimmed) || names.has(trimmed.toLowerCase()) ||
      matchClientKeyValueHeader(trimmed) !== undefined || POE2_TIMELESS_VARIANT_HEADER.test(trimmed);
  };
  const bodyStart = implicitIndex >= 0 ? implicitIndex + 1 + implicitCount : lines.findIndex(line => !isHeader(line));
  const explicits = bodyStart < 0 ? [] : lines.slice(bodyStart);
  let footerStart = explicits.length;
  while (footerStart > 0 && (!explicits[footerStart - 1]?.trim() || /^-{4,}$/.test(explicits[footerStart - 1]!.trim()) ||
    workshopFooter(explicits[footerStart - 1]!))) footerStart--;
  return {
    variantHeaders: lines.filter(line => POE2_TIMELESS_VARIANT_HEADER.test(line.trim())),
    implicits: implicitIndex >= 0 ? lines.slice(implicitIndex + 1, bodyStart) : [],
    explicits: explicits.slice(0, footerStart).filter(line => selectorTags(line).length || !isHeader(line)),
    footer: explicits.slice(footerStart).filter(line => workshopFooter(line)),
  };
}

function partitionVariantGrant(line: string, selection: Poe2RawVariantSelection) {
  const tags = selectorTags(line);
  const variant = /\{variant:([\d,\s]+)\}/i.exec(line);
  if (!variant) return { tags, active: [], inactive: [] };
  const variants = variant[1]!.split(',').map(Number);
  const group = /\{group:([\d,\s]+)\}/i.exec(line);
  const activeIds = group && selection.usesVariantGroups
    ? new Set(group[1]!.split(',').map(id => selection.variantGroupSelections.get(Number(id))))
    : selection.activeVariants;
  return {
    tags, variantTag: variant[0],
    active: variants.filter(id => activeIds.has(id)),
    inactive: variants.filter(id => !activeIds.has(id)),
  };
}

function updateVariantGrant(line: string, replacement: string | null, selection: Poe2RawVariantSelection): string[] {
  const { tags, variantTag, active, inactive } = partitionVariantGrant(line, selection);
  const renderActive = (activeTags: string) => {
    if (replacement) return [activeTags + replacement];
    // Group choices are inferred from tagged rows. Keep a disabled declaration
    // when clearing a grant so the parser still accepts the now-empty choice.
    return variantTag && selection.usesVariantGroups && /\{group:/i.test(activeTags) ? [activeTags + '{disabled}'] : [];
  };
  if (variantTag && active.length && inactive.length) {
    const otherTags = tags.filter(tag => tag !== variantTag).join('');
    return [
      line.replace(variantTag, `{variant:${inactive.join(',')}}`),
      ...renderActive(`${otherTags}{variant:${active.join(',')}}`),
    ];
  }
  return renderActive(tags.join(''));
}

function timelessParameterKinds(line: string): ('seed' | 'faction' | 'override')[] {
  const clean = cleanWorkshopLine(line);
  const parts = normalizeTimelessWorkshopLine(clean).split(/\r?\n/);
  return [
    ...(parts.some(part => timelessSeedLines.some(pattern => pattern.test(part.trim()))) ? ['seed' as const] : []),
    ...(timelessFactionLineZh.test(toSimplifiedZh(clean)) || parts.some(part => timelessFactionLine.test(part.trim())) ? ['faction' as const] : []),
    ...(timelessWorkshopOverrideName(clean) ? ['override' as const] : []),
  ];
}

function buildTimelessVariantRawText(params: {
  item: Item;
  source: NonNullable<ReturnType<typeof splitWorkshopRawText>>;
  selection: Poe2RawVariantSelection;
  implicitRows: readonly WorkshopVariantRow[];
  explicitRows: readonly WorkshopVariantRow[];
  editedGrants: ReadonlyMap<WorkshopVariantRow, string | null>;
  builtExplicits: readonly string[];
  isUndyingHate: boolean;
}): string | null {
  const { item, source, selection, editedGrants, builtExplicits, isUndyingHate } = params;
  const headerText = formatItemToPobText({
    ...item, implicits: [], explicits: [], modLines: [], rawText: undefined,
    variant: undefined, selectedVariant: undefined, variantAlts: undefined,
  }, 'poe2');
  const [header, footer] = headerText.split(/^Implicits: 0$/m);
  const groupSelection = source.variantHeaders.some(line => /^\s*Selected Variant Group\s*[:：]/i.test(line));
  let variantHeaders = source.variantHeaders;
  if (selection.resolvedPrimary !== undefined && !groupSelection) {
    const altSuffixes = ['', 'Two', 'Three', 'Four', 'Five'];
    variantHeaders = variantHeaders.filter(line => !simpleVariantSelectionHeader.test(line.trim()));
    variantHeaders.push('Selected Variant: ' + selection.resolvedPrimary);
    selection.resolvedAlts.forEach((alt, index) => {
      const suffix = altSuffixes[index];
      if (suffix !== undefined) variantHeaders.push('Has Alt Variant' + suffix + ': true', 'Selected Alt Variant' + suffix + ': ' + alt);
    });
  }

  const parameterSeed = (lines: readonly string[]) => lines
    .filter(line => shouldIncludeRawVariantLine(line, selection))
    .flatMap(line => normalizeTimelessWorkshopLine(cleanWorkshopLine(line)).split(/\r?\n/))
    .find(line => timelessSeedLines.some(pattern => pattern.test(line.trim())))?.match(/\d+/)?.[0];
  const rawSeed = parameterSeed([...source.implicits, ...source.explicits]);
  const structuredSeed = parameterSeed([...params.implicitRows, ...params.explicitRows].map(row => row.line));
  // Legacy edits can carry a raw snapshot from a different seed. The structured
  // rows are authoritative for its active modifiers; its inactive rows are still selectable.
  const staleRaw = rawSeed && structuredSeed && rawSeed !== structuredSeed;
  const parameterSelectors = { seed: [] as string[], faction: [] as string[], override: [] as string[] };
  const emittedGrants = new Set<string>();
  const hasInactiveRows = editedGrants.size > 0 && selection.allowDuplicateVariants &&
    [...source.implicits, ...source.explicits, ...params.implicitRows.map(row => row.line), ...params.explicitRows.map(row => row.line)]
      .some(line => !shouldIncludeRawVariantLine(line, selection) || partitionVariantGrant(line, selection).inactive.length > 0);
  let needsFreshItem = false;
  const renderSection = (lines: readonly string[], rows: readonly WorkshopVariantRow[]) => {
    const remaining = new Set(rows);
    const bodyKey = (line: string) => normalizePoe2TimelessGrantLine(line).toLowerCase();
    const renderRow = (line: string, row?: WorkshopVariantRow): string[] => {
      if (!isUndyingHate && isConqueredTimelessGrant(line)) return [];
      if (!shouldIncludeRawVariantLine(line, selection)) return [line];
      for (const parameter of timelessParameterKinds(line)) {
        parameterSelectors[parameter].push(selectorTags(line).join(''));
      }
      const kept = stripTimelessWorkshopParameters(line);
      if (!kept) return [];
      const extraTags = row?.matchedMod ? poe2TimelessModProvenance(row.matchedMod) : [];
      const additions = extraTags.filter(tag => tag.startsWith('{range:')
        ? !/\{range:/i.test(line)
        : !line.toLowerCase().includes(tag)).join('');
      const original = kept.replace(/^(\s*(?:\{[^}]+\})*)/, '$1' + additions);
      const replacement = row ? editedGrants.get(row) : undefined;
      if (replacement !== undefined) {
        const physicalRepeat = getRawVariantRepeatCount(line, selection);
        if (physicalRepeat > 1) {
          // Removing selectors would expose these copies to inactive variants.
          if (hasInactiveRows) {
            needsFreshItem = true;
            return [];
          }
          if (replacement) emittedGrants.add(replacement);
          return [
            ...(replacement ? [replacement] : []),
            ...Array<string>(physicalRepeat - 1).fill(stripItemSelectorTags(original)),
          ];
        }
        if (replacement) emittedGrants.add(replacement);
        return updateVariantGrant(line, replacement, selection);
      }
      return [original];
    };
    const rendered = lines.flatMap(line => {
      const active = shouldIncludeRawVariantLine(line, selection);
      const selectors = selectorTagList(line);
      const body = bodyKey(line);
      const candidates = [...remaining].filter(row => row.active === active &&
        bodyKey(row.line) === body && (!selectorTagList(row.line) || !selectors || selectorTagList(row.line) === selectors));
      const match = candidates.find(row => row.line.trim() === line.trim())
        ?? candidates.find(row => selectors && selectorTagList(row.line) === selectors)
        ?? candidates[0];
      if (match) {
        remaining.delete(match);
        // A physical row may already have expanded into several normalized structured rows.
        const extraCopies = getRawVariantRepeatCount(line, selection) - match.repeatCount;
        candidates.filter(row => row !== match && row.line === match.line).slice(0, Math.max(0, extraCopies))
          .forEach(row => remaining.delete(row));
      }
      return staleRaw && active && !match ? [] : renderRow(line, match);
    });
    return [...rendered, ...[...remaining].filter(row => !workshopFooter(row.line)).flatMap(row => renderRow(row.line, row))];
  };

  const implicits = renderSection(source.implicits, params.implicitRows);
  const explicits = renderSection(source.explicits, params.explicitRows);
  if (needsFreshItem) return null;
  const managed = builtExplicits.flatMap(line => {
    if (emittedGrants.has(line) || /^Limited to\s*:/i.test(line)) return [];
    const [parameter] = timelessParameterKinds(line);
    return [(parameter ? parameterSelectors[parameter].shift() ?? '' : '') + line];
  });
  const footerKey = (line: string) => matchClientStateOrInfluenceLine(line) ?? line.trim().toLowerCase();
  const originalFooter = new Set(source.footer.map(footerKey));
  const missingFooterLines = (footer?.trim().split('\n') ?? []).filter(line => line && !originalFooter.has(footerKey(line)));
  return [
    ...header!.trimEnd().split('\n').filter(line => !/^Radius\s*:/i.test(line)),
    ...variantHeaders, 'Radius: Very Large', 'Limited to: 1 Historic',
    'Implicits: ' + implicits.length,
    ...implicits, ...managed, ...explicits,
    ...source.footer, ...missingFooterLines,
  ].join('\n');
}

function stripTimelessWorkshopParameters(raw: string, removeGrant = false): string | null {
  const kept = raw.split(/\r?\n/).flatMap(line => {
    if (removeGrant && matchPoe2TimelessDesecratedPassiveGrant(interpolateModRanges(line))) return [];
    const clean = cleanWorkshopLine(line);
    const simplified = toSimplifiedZh(clean);
    if (timelessLimitLineZh.test(simplified) || timelessFactionLineZh.test(simplified) || timelessWorkshopOverrideName(clean)) return [];
    const normalized = normalizeTimelessWorkshopLine(clean).split(/\r?\n/);
    const remaining = normalized.filter(part => !timelessParameterLines.some(pattern => pattern.test(part.trim())));
    if (remaining.length === normalized.length) return [line];
    // Localized clipboard text can combine a seed with conquest and desecration lines.
    const tags = line.match(/^\s*((?:\{[^}]+\})+)/)?.[1] ?? '';
    return remaining.map(part => tags + part);
  });
  return kept.some(line => line.trim()) ? kept.join('\n') : null;
}

// The pickers can replace one ordinary explicit per scope. Other rolls and rows
// with extra provenance remain on the source jewel when Workshop rebuilds it.
function matchEditableTimelessGrant(line: string, mod?: ItemModLine) {
  if (/\{(?!desecrated\}|(?:variant|group|version|base):)[^}]+\}/i.test(line) ||
    (mod && (mod.bucket !== 'explicit' || Object.entries(mod).some(([field, value]) =>
      field !== 'bucket' && field !== 'line' && field !== 'desecrated' && Boolean(value))))) return undefined;
  const matched = matchPoe2TimelessDesecratedPassiveGrant(line);
  return matched && Number.isInteger(matched.value) && matched.value >= matched.grant.min && matched.value <= matched.grant.max
    ? matched : undefined;
}

function parseRawWorkshopItem(item: Item, selection: Poe2RawVariantSelection) {
  if (!item.rawText) return null;
  const hasStructuredVariant = item.variant !== undefined || item.selectedVariant !== undefined ||
    Boolean(item.variantAlts?.length) || (item as Item & { variantAlt?: number }).variantAlt !== undefined;
  const options = hasStructuredVariant ? { variant: selection.resolvedPrimary, variantAlts: selection.resolvedAlts } : undefined;
  return parseItemText(item.rawText, item.id, 'poe2', options);
}

function hydrateTimelessGrants(item: Item): Partial<WorkshopParameters> {
  const selection = resolveRawItemVariantSelection(withStructuredVariantHeaders(item));
  const rawOnly = !item.explicits.length && !item.implicits.length;
  const parsed = rawOnly ? parseRawWorkshopItem(item, selection) : null;
  const lines = parsed?.explicits ?? (rawOnly ? [item.rawText ?? ''] : item.explicits);
  const mods = parsed?.modLines ?? item.modLines ?? [];
  const grants: Partial<WorkshopParameters> = {};
  for (const line of lines.flatMap(entry => entry.split(/\r?\n/))) {
    if (!shouldIncludeRawVariantLine(line, selection)) continue;
    const matched = matchEditableTimelessGrant(line);
    if (!matched) continue;
    const { grant, value } = matched;
    const fields = desecratedGrantFields[grant.scope];
    if (grants[fields.id]) continue;
    // Some imports attach provenance only to the structured modifier record.
    const protectedLine = mods.some(mod => {
      if (!shouldIncludeRawVariantLine(mod.line, selection)) return false;
      const candidate = matchPoe2TimelessDesecratedPassiveGrant(mod.line);
      return candidate?.grant === grant && candidate.value === value && !matchEditableTimelessGrant(line, mod);
    });
    if (protectedLine) continue;
    grants[fields.id] = grant.id;
    grants[fields.value] = value;
  }
  return grants;
}

const stashPreservingWorkshopItems = new WeakMap<Item, 'variant_replacement'>();

export type Poe2WorkshopStashPreserveReason = 'custom' | 'variant_replacement';

export function getPoe2WorkshopStashPreserveReason(
  effectiveItem: Item,
  builtItem: Item,
): Poe2WorkshopStashPreserveReason | null {
  if (effectiveItem === builtItem) return 'custom';
  return stashPreservingWorkshopItems.get(effectiveItem) ?? null;
}

export function doesPoe2WorkshopEditPreserveSourceInStash(effectiveItem: Item, builtItem: Item): boolean {
  return getPoe2WorkshopStashPreserveReason(effectiveItem, builtItem) !== null;
}

export function mergePoe2WorkshopItemWithSource(
  builtItem: Item,
  sourceItem: Item | undefined | null,
  opts: {
    edited: boolean; tree: PassiveTreeData; rolls?: readonly TimeLostRoll[];
    clearedDesecratedGrantScopes?: readonly Poe2TimelessDesecratedPassiveGrant['scope'][];
  },
): Item {
  const source = parsePoe2WorkshopJewelItem(sourceItem, opts.tree);
  if (!sourceItem || !source) return builtItem;
  const built = parsePoe2WorkshopJewelItem(builtItem, opts.tree);
  if (!built || source.kind !== built.kind ||
    ((source.kind === 'Time-Lost' || source.kind === 'Grand Spectrum') && source.base !== built.base)) {
    return builtItem;
  }

  const merged = structuredClone(sourceItem);
  if (!opts.edited && !(source.kind === 'Heroic Tragedy' && [
    ...(sourceItem.rawText ?? '').split(/\r?\n/), ...sourceItem.implicits, ...sourceItem.explicits,
    ...(sourceItem.modLines ?? []).map(mod => mod.line),
  ].some(isConqueredTimelessGrant))) return merged;

  if (source.kind === 'Time-Lost') {
    const activeRolls = opts.rolls ?? built.rolls ?? [];
    const lostOutOfRange = (source.rolls ?? []).some(
      sr =>
        sr.preservedSource &&
        !sr.preservedSource.inCatalogRange &&
        !activeRolls.some(
          cr => cr.mod.id === sr.mod.id && cr.preservedSource?.explicitLine === sr.preservedSource?.explicitLine,
        ),
    );
    if (source.hasUnmatchedExplicits || lostOutOfRange) {
      // Cannot faithfully represent the edited jewel over uncatalogued/out-of-range source lines:
      // return builtItem so caller mints a fresh ID and keeps sourceItem intact in Build Stash.
      return builtItem;
    }
  }

  if (built.kind === 'Time-Lost' && built.radius && built.rolls && merged.rarity === 'MAGIC' && builtItem.rarity === 'RARE') {
    // A radius upgrade consumes one prefix, even when Large adds two lines.
    const counts = timeLostCounts(built.radius, built.rolls);
    if (counts.P + counts.S > 2) merged.rarity = 'RARE';
  }
  if (built.kind === 'The Adorned' && source.adornedMode !== built.adornedMode) {
    merged.variant = builtItem.variant;
    merged.selectedVariant = builtItem.selectedVariant;
    merged.corrupted = builtItem.corrupted;
  }
  const affinityJewel = built.kind === "Pale Sovereign's Demand";
  if (affinityJewel) {
    // Workshop edits materialize the selected grants as ordinary explicit modifiers.
    delete merged.variant;
    delete merged.selectedVariant;
    delete merged.variantAlts;
    delete (merged as Item & { variantAlt?: number }).variantAlt;
  }
  let builtExplicits = [...builtItem.explicits];
  let builtExplicitModLines = builtItem.modLines?.filter(mod => mod.bucket === 'explicit');
  const limitHeader = /^(?:Limited to|仅限|僅限)\s*[:：]?\s*\d+/i;
  const itemModLineFromText = (line: string, defaultBucket: ItemModLine['bucket'] = 'explicit'): ItemModLine => ({
    bucket: /\{enchant\}/i.test(line) ? 'enchant' : defaultBucket,
    line: stripItemModTags(line),
    ...(line.includes('{desecrated}') ? { desecrated: true } : {}),
    ...(line.includes('{crafted}') ? { crafted: true } : {}),
    ...(line.includes('{fractured}') ? { fractured: true } : {}),
    ...(line.includes('{mutated}') ? { mutated: true } : {}),
    ...(line.includes('{veiled}') ? { veiled: true } : {}),
    ...(line.includes('{unscalable}') ? { unscalable: true } : {}),
  });
  const explicitModLine = (line: string): ItemModLine => itemModLineFromText(line, 'explicit');
  const timeless = source.kind === 'Heroic Tragedy' || source.kind === 'Undying Hate';
  let timelessModLines: ItemModLine[] | undefined;
  let timelessVariantRawText: string | undefined;
  let preserveSourceInStash = false;
  if (timeless) {
    const legacySource = sourceItem as Item & { variantAlt?: number };
    const variantSource = withStructuredVariantHeaders(sourceItem);
    const sourceSelection = resolveRawItemVariantSelection(variantSource);
    const parsedRaw = !sourceItem.implicits.length && !sourceItem.explicits.length
      ? parseRawWorkshopItem(sourceItem, sourceSelection) : null;
    merged.name ||= parsedRaw?.name || builtItem.name;
    merged.baseName ||= parsedRaw?.baseName || builtItem.baseName;
    let structuredSelection: Poe2RawVariantSelection | undefined;
    if (parsedRaw) {
      if (!merged.implicits.length) merged.implicits = parsedRaw.implicits;
      merged.modLines ??= parsedRaw.modLines;
      merged.variant = parsedRaw.variant;
      merged.selectedVariant = parsedRaw.selectedVariant;
      merged.variantAlts = parsedRaw.variantAlts;
      delete (merged as Item & { variantAlt?: number }).variantAlt;
    } else {
      structuredSelection = sourceSelection;
      if (legacySource.variantAlt !== undefined && !merged.variantAlts?.length) {
        if (structuredSelection.resolvedPrimary !== undefined) {
          merged.variant = structuredSelection.resolvedPrimary;
          merged.selectedVariant = structuredSelection.resolvedPrimary;
        }
        if (structuredSelection.resolvedAlts.length > 0) merged.variantAlts = structuredSelection.resolvedAlts;
        delete (merged as Item & { variantAlt?: number }).variantAlt;
      }
    }

    const modPool = (merged.modLines ?? []).map(mod => ({ mod, consumed: false }));
    const cleanKey = (line: string) => stripItemModTags(line).trim().toLowerCase();
    const rawKey = (line: string) => line.trim().toLowerCase();
    const selectorKey = (line: string) => `${selectorTagList(line)}|${cleanKey(line)}`;
    const isModEntryActive = (entry: typeof modPool[number]) =>
      !structuredSelection || shouldIncludeRawVariantLine(entry.mod.line, structuredSelection);
    const matchesBucketPref = (mod: ItemModLine, section: 'implicit' | 'explicit') =>
      section === 'implicit' ? mod.bucket === 'implicit' : mod.bucket !== 'implicit';
    const parseInlineProv = (line: string) => {
      const desecrated = /\{desecrated\}/i.test(line);
      const crafted = /\{crafted\}/i.test(line);
      const fractured = /\{fractured\}/i.test(line);
      const mutated = /\{mutated\}/i.test(line);
      const veiled = /\{veiled\}/i.test(line);
      const unscalable = /\{unscalable\}/i.test(line);
      const enchant = /\{enchant\}/i.test(line);
      const any = desecrated || crafted || fractured || mutated || veiled || unscalable || enchant;
      return { desecrated, crafted, fractured, mutated, veiled, unscalable, enchant, any };
    };
    const hasMatchingInlineProv = (line: string, mod: ItemModLine) => {
      const p = parseInlineProv(line);
      if (!p.any) return false;
      return (
        Boolean(mod.desecrated) === p.desecrated &&
        Boolean(mod.crafted) === p.crafted &&
        Boolean(mod.fractured) === p.fractured &&
        Boolean(mod.mutated) === p.mutated &&
        Boolean(mod.veiled) === p.veiled &&
        Boolean(mod.unscalable) === p.unscalable &&
        (mod.bucket === 'enchant') === p.enchant
      );
    };
    const isInlineProvSubset = (line: string, mod: ItemModLine) => {
      const p = parseInlineProv(line);
      if (!p.any) return false;
      return (
        (!p.desecrated || Boolean(mod.desecrated)) &&
        (!p.crafted || Boolean(mod.crafted)) &&
        (!p.fractured || Boolean(mod.fractured)) &&
        (!p.mutated || Boolean(mod.mutated)) &&
        (!p.veiled || Boolean(mod.veiled)) &&
        (!p.unscalable || Boolean(mod.unscalable)) &&
        (!p.enchant || mod.bucket === 'enchant')
      );
    };

    type EvaluatedRow = WorkshopVariantRow & {
      section: 'implicit' | 'explicit';
      cKey: string;
      rKey: string;
      sKey: string;
      hasInlineProv: boolean;
    };
    const buildRows = (rawEntries: readonly string[], section: 'implicit' | 'explicit'): EvaluatedRow[] =>
      rawEntries
        .flatMap(entry => (typeof entry === 'string' ? entry.split(/\r?\n/) : []))
        .filter(line => line.trim() && !POE2_TIMELESS_VARIANT_HEADER.test(line.trim()))
        .map(line => {
          const active = structuredSelection ? shouldIncludeRawVariantLine(line, structuredSelection) : true;
          const repeatCount = active && structuredSelection ? getRawVariantRepeatCount(line, structuredSelection) : 1;
          return {
            section, line, active, repeatCount,
            cKey: cleanKey(line), rKey: rawKey(line), sKey: selectorKey(line),
            hasInlineProv: parseInlineProv(line).any,
          };
        });

    const implicitRows = buildRows(merged.implicits, 'implicit');
    const explicitRows = buildRows(parsedRaw?.explicits ?? merged.explicits, 'explicit');
    const allRows = [...implicitRows, ...explicitRows];
    const canMatchActivity = (row: EvaluatedRow, entry: typeof modPool[number]) =>
      row.active ? isModEntryActive(entry) : !selectorTagList(entry.mod.line) || !isModEntryActive(entry);
    const assignMatch = (row: EvaluatedRow, predicate: (entry: typeof modPool[number]) => boolean) => {
      if (row.matchedMod) return;
      const found =
        modPool.find(e => !e.consumed && matchesBucketPref(e.mod, row.section) && predicate(e)) ??
        modPool.find(e => !e.consumed && predicate(e));
      if (found) {
        found.consumed = true;
        row.matchedMod = found.mod;
      }
    };

    // Pass 1: Exact raw matches for tagged modLines records (keeps plain normalized records
    // available for corroborating inline-provenance matching in Pass 2).
    for (const row of allRows) {
      assignMatch(row, e => canMatchActivity(row, e) && /\{[^}]+\}/.test(e.mod.line) && rawKey(e.mod.line) === row.rKey);
    }
    // Pass 2: Corroborating inline-provenance matches — tagged selector-key (exact then subset)
    // first so a row keeps its selector-bound structured record before normalized exact/subset matches.
    for (const row of allRows) {
      assignMatch(row, e => canMatchActivity(row, e) && Boolean(selectorTagList(e.mod.line)) && selectorKey(e.mod.line) === row.sKey && hasMatchingInlineProv(row.line, e.mod));
    }
    for (const row of allRows) {
      if (!row.active) continue;
      assignMatch(row, e => isModEntryActive(e) && Boolean(selectorTagList(e.mod.line)) && selectorKey(e.mod.line) === row.sKey && isInlineProvSubset(row.line, e.mod));
    }
    for (const row of allRows) {
      if (!row.active) continue;
      assignMatch(row, e => isModEntryActive(e) && cleanKey(e.mod.line) === row.cKey && hasMatchingInlineProv(row.line, e.mod));
    }
    for (const row of allRows) {
      if (!row.active) continue;
      assignMatch(row, e => isModEntryActive(e) && cleanKey(e.mod.line) === row.cKey && isInlineProvSubset(row.line, e.mod));
    }
    // Pass 3: Remaining tagged selector-key matches for rows without conflicting inline provenance.
    for (const row of allRows) {
      if (row.active && row.hasInlineProv) continue;
      assignMatch(row, e => canMatchActivity(row, e) && Boolean(selectorTagList(e.mod.line)) && selectorKey(e.mod.line) === row.sKey);
    }
    // Pass 4: Remaining normalized active matches for rows without inline provenance tags.
    for (const row of allRows) {
      if (!row.active || row.hasInlineProv) continue;
      assignMatch(row, e => isModEntryActive(e) && cleanKey(e.mod.line) === row.cKey);
    }
    // Pass 5: Remaining inactive rows consume any matching known-inactive or surplus records.
    for (const row of allRows) {
      if (row.active) continue;
      assignMatch(row, e => !isModEntryActive(e) && cleanKey(e.mod.line) === row.cKey);
      assignMatch(row, e => isModEntryActive(e) && cleanKey(e.mod.line) === row.cKey);
    }

    const handledGrantScopes = new Set<Poe2TimelessDesecratedPassiveGrant['scope']>();
    const editedGrants = new Map<WorkshopVariantRow, string | null>();
    const isUndyingHate = source.kind === 'Undying Hate';
    const emitSection = (rows: readonly EvaluatedRow[], section: 'implicit' | 'explicit'): { lines: string[]; modLines: ItemModLine[] } => {
      const outLines: string[] = [];
      const outMods: ItemModLine[] = [];
      for (const row of rows) {
        if (!row.active || (!isUndyingHate && isConqueredTimelessGrant(row.line))) continue;
        const resolvedLine = structuredSelection ? stripItemSelectorTags(row.line) : row.line;
        if (!resolvedLine.trim()) continue;
        const matched = isUndyingHate && section === 'explicit' ? matchEditableTimelessGrant(row.line, row.matchedMod) : undefined;
        let removeGrant = false;
        if (matched && !handledGrantScopes.has(matched.grant.scope)) {
          const { id, value } = desecratedGrantFields[matched.grant.scope];
          if (source[id] === matched.grant.id && source[value] === matched.value) {
            handledGrantScopes.add(matched.grant.scope);
            removeGrant = built[id]
              ? source[id] !== built[id] || source[value] !== built[value]
              : Boolean(opts.clearedDesecratedGrantScopes?.includes(matched.grant.scope));
            if (removeGrant) {
              editedGrants.set(row, builtExplicits.find(line => matchEditableTimelessGrant(line)?.grant.scope === matched.grant.scope) ?? null);
            } else {
              const canonicalLine = `{desecrated}${matched.grant.en.replace('{0}', String(matched.value))}`;
              builtExplicits = builtExplicits.filter(line => line !== canonicalLine);
            }
          }
        }
        const keptLine = stripTimelessWorkshopParameters(resolvedLine);
        for (let i = 0; i < row.repeatCount; i++) {
          // One repeated copy belongs to the picker, leaving the other copies intact.
          const emitted = i === 0 && removeGrant ? stripTimelessWorkshopParameters(resolvedLine, true) : keptLine;
          if (emitted === null) continue;
          outLines.push(emitted);
          if (!limitHeader.test(emitted)) {
            if (row.matchedMod) {
              const cleanKept = stripItemModTags(emitted);
              const cloned = structuredClone(row.matchedMod);
              if (cleanKept) cloned.line = cleanKept;
              outMods.push(cloned);
            } else {
              outMods.push(itemModLineFromText(emitted, section));
            }
          }
        }
      }
      return { lines: outLines, modLines: outMods };
    };

    const resolvedImplicits = emitSection(implicitRows, 'implicit');
    const resolvedExplicits = emitSection(explicitRows, 'explicit');
    const variantRaw = splitWorkshopRawText(variantSource);
    if (variantRaw) {
      const rawText = buildTimelessVariantRawText({
        item: merged, source: variantRaw, selection: sourceSelection, implicitRows, explicitRows,
        editedGrants, builtExplicits, isUndyingHate,
      });
      if (rawText === null) {
        // Variant syntax cannot keep 1 edited + N-1 untouched copies of a repeated variant row
        // alongside inactive variants: materialize the active replacement (preserving untouched
        // copies) and mint a fresh ID so the multi-variant original stays intact in Build Stash.
        preserveSourceInStash = true;
        delete merged.variant;
        delete merged.selectedVariant;
        delete merged.variantAlts;
        delete (merged as Item & { variantAlt?: number }).variantAlt;
      } else {
        timelessVariantRawText = rawText;
      }
    }
    merged.implicits = resolvedImplicits.lines;
    const builtTimelessModLines = builtExplicits.filter(line => !limitHeader.test(line)).map(explicitModLine);
    const unconsumedRunes = modPool
      .filter(entry => !entry.consumed && entry.mod.bucket === 'rune' && isModEntryActive(entry) &&
        (isUndyingHate || !isConqueredTimelessGrant(entry.mod.line)))
      .map(entry => structuredClone(entry.mod));
    builtExplicits.push(...resolvedExplicits.lines);
    timelessModLines = [
      ...resolvedImplicits.modLines,
      ...builtTimelessModLines,
      ...resolvedExplicits.modLines,
      ...unconsumedRunes,
    ];
  }
  if (
    source.kind === 'Time-Lost' &&
    built.kind === 'Time-Lost' &&
    source.radius === built.radius &&
    source.preservedRadiusSource?.length
  ) {
    const builtRadiusCount = built.radius === 'Large' ? 2 : built.radius === 'Medium' ? 1 : 0;
    if (builtRadiusCount === source.preservedRadiusSource.length) {
      const nonRadiusExplicits = builtExplicits.slice(builtRadiusCount);
      builtExplicits = [
        ...source.preservedRadiusSource.map(r => r.explicitLine),
        ...nonRadiusExplicits,
      ];
      const baseNonRadiusModLines = builtExplicitModLines
        ? builtExplicitModLines.slice(builtRadiusCount)
        : nonRadiusExplicits.map(explicitModLine);
      builtExplicitModLines = [
        ...source.preservedRadiusSource.map(r =>
          r.modLine
            ? structuredClone(r.modLine)
            : {
                bucket: 'explicit' as const,
                line: stripItemModTags(r.explicitLine),
                ...(r.explicitLine.includes('{unscalable}') ? { unscalable: true } : {}),
              },
        ),
        ...baseNonRadiusModLines,
      ];
    }
  }
  merged.explicits = builtExplicits;
  const mods = merged.explicits.filter(line => !limitHeader.test(line));
  merged.modLines = timelessModLines ?? [
    ...(merged.modLines ?? []).filter(mod => mod.bucket !== 'explicit'),
    ...(builtExplicitModLines ?? mods.map(explicitModLine)),
  ];

  if (timelessVariantRawText !== undefined) {
    merged.rawText = timelessVariantRawText;
    return merged;
  }

  // The codec reads Radius from raw text. Workshop templates can carry the limit
  // in either raw text or explicits, but PoB needs a single header before Implicits.
  const builtHeaders = [...builtItem.explicits, ...(builtItem.rawText ?? '').split(/\r?\n/)];
  const sourceHeaders = [...(sourceItem.rawText ?? '').split(/\r?\n/), ...sourceItem.explicits];
  const headers = [...builtHeaders, ...sourceHeaders];
  const limit = headers.find(line => limitHeader.test(line));
  const radius = builtHeaders.find(line => /^Radius\s*:/i.test(line)) ?? sourceHeaders.find(line => /^Radius\s*:/i.test(line));
  const cleanedSourceRaw = preserveSourceInStash
    ? ''
    : (sourceItem.rawText ?? '')
        .split(/\r?\n/)
        .filter(line => !/^Radius\s*:/i.test(line.trim()) && !(affinityJewel && POE2_TIMELESS_VARIANT_HEADER.test(line.trim())))
        .join('\n');
  const rawText = [radius, timeless ? limit : undefined, timeless ? stripTimelessWorkshopParameters(cleanedSourceRaw) : cleanedSourceRaw]
    .filter(Boolean).join('\n');
  const raw = formatItemToPobText({ ...merged, explicits: mods, rawText }, 'poe2');
  merged.rawText = limit && !/^(?:Limited to|仅限|僅限)\s*:/im.test(raw)
    ? raw.replace(/^Implicits:/m, `${limit}\nImplicits:`)
    : raw;
  if (preserveSourceInStash) stashPreservingWorkshopItems.set(merged, 'variant_replacement');
  return merged;
}

// The client and the workshop historically used different Traditional Chinese names.
const clientNames: Partial<Record<WorkshopKind, string>> = {
  'Against the Darkness': '力抗黑暗', 'Controlled Metamorphosis': '受控的蛻變',
  'From Nothing': '從無到有', 'The Adorned': '朝氣之靈', 'Grand Spectrum': '巨光譜',
  'Prism of Belief': '信仰棱鏡', Voices: '嗓音', 'Flesh Crucible': '血肉坩堝', 'Heart of the Well': '水井之心',
};

function key(value: string) {
  return stripPoe2ClientKeyMarkup(value).replace(/[\s【】]/g, '').replace(/：/g, ':').toLowerCase();
}

const paleSovereignImportNames = new Set([
  "Conqueror's Demand", '苍白君主的号令', '蒼白王諭', '苍白君王的苛求', '蒼白君王的苛求',
].map(key));

function hasName(name: LocalizedText, value: string) {
  const target = key(value);
  return [name.en, name.zh, name.zhTw].some(label => label && key(label) === target)
    || (!name.zhTw && /[\u3400-\u9fff]/.test(value) && key(localizeText(name, 'zh-TW')) === target);
}

const cleanWorkshopModLine = (line: string) => cleanWorkshopLine(interpolateModRanges(line));

function workshopHeaders(item: Item) {
  return [item.name, item.nameZh, item.nameZhTw, item.baseName, item.baseNameZh,
    item.baseNameZhTw, ...(item.rawText ?? '').split(/\r?\n/, 8)]
    .filter((v): v is string => !!v).map(cleanWorkshopModLine);
}

function workshopLines(item: Item, timeless = false) {
  const activeLines = timeless
    ? extractActiveItemRawLines(withStructuredVariantHeaders(item))
    : (() => {
        const active = resolveActiveItemVariants(item);
        const sources = [...(item.implicits ?? []), ...(item.explicits ?? []), item.rawText ?? ''];
        return sources
          .flatMap(source => source.split(/\r?\n/))
          .filter(line => isVariantActiveForItem(line, active));
      })();
  const lines = new Set<string>();
  for (const line of activeLines) {
    const text = cleanWorkshopModLine(line);
    if (!text || lines.has(text)) continue;
    lines.add(text);
    if (/[\u3400-\u9fff]/.test(text)) {
      const normalized = timeless ? normalizeTimelessWorkshopLine(text) : normalizeStatLineToEn(text, 'poe2');
      for (const part of normalized.split(/\r?\n/)) lines.add(part);
    }
  }
  return [...lines];
}

function identifyBase(headers: string[]) {
  for (const header of headers) {
    const name = resolveBaseItemName(header, 'poe2') ?? header;
    for (const [base] of POE2_WORKSHOP_JEWEL_BASE_NAMES) {
      const lost = 'Time-Lost ' + base;
      if ([lost, ...workshopBaseZh[lost]!].some(label => key(label) === key(name))) return { base, timeLost: true };
      if ([base, ...workshopBaseZh[base]!].some(label => key(label) === key(name))) return { base, timeLost: false };
    }
  }
  return null;
}

const TIME_LOST_RADIUS_META_LINE_RE =
  /Upgrades Radius to (?:Medium|Large)|25%\s+reduced Effect of Small Passive Skills in Radius|将范围升级为(?:中型|大型)|升级范围至(?:中|大)|范围内的小型天赋效果降低\s*25%|减少\s*25%\s*范围内小型天赋的效果/i;

function isTimeLostRadiusMetaLine(cleanExp: string): boolean {
  if (TIME_LOST_RADIUS_META_LINE_RE.test(cleanExp)) return true;
  if (/[\u3400-\u9fff]/.test(cleanExp)) {
    const simp = toSimplifiedZh(cleanExp);
    if (TIME_LOST_RADIUS_META_LINE_RE.test(simp)) return true;
    if (TIME_LOST_RADIUS_META_LINE_RE.test(normalizeStatLineToEn(cleanExp, 'poe2'))) return true;
  }
  return false;
}

function hasSpecialTimeLostSourceMetadata(explicitLine: string, modLine: ItemModLine | undefined, inCatalogRange: boolean): boolean {
  if (!inCatalogRange) return true;
  if (/\{(?!(?:desecrated)\b)[^}]+\}/i.test(explicitLine)) return true;
  if (!modLine) return false;
  return Boolean(
    modLine.unscalable ||
    modLine.corruptedRange !== undefined ||
    modLine.fractured ||
    modLine.crafted ||
    modLine.mutated ||
    modLine.veiled ||
    (modLine.modTags && modLine.modTags.length > 0) ||
    ('corruptionSource' in modLine && Boolean((modLine as ItemModLine & { corruptionSource?: unknown }).corruptionSource)),
  );
}

// Match both sides of the placeholder so that fixed numbers elsewhere in the
// description (e.g. "in the past 8 seconds") never become the editable roll.
function parseTimeLostRoll(
  line: string,
  base: TimeLostBase,
  opts?: { allowOutOfRange?: boolean; explicitLine?: string; modLine?: ItemModLine },
): TimeLostRoll | null {
  const cleaned = stripPoe2ClientKeyMarkup(stripItemModTags(line))
    .replace(/^【(?:渎灵|瀆靈|亵渎|褻瀆)】/, '')
    .trim();
  const candidates = [cleaned];
  if (/[\u3400-\u9fff]/.test(cleaned)) {
    for (const norm of normalizeStatLineToEn(cleaned, 'poe2').split('\n')) {
      if (norm.trim()) candidates.push(norm.trim());
    }
  }
  for (const candidate of candidates) {
    const text = key(candidate);
    for (const mod of POE2_TIME_LOST_MOD_CATALOG) {
      if (!mod.bases.includes(base)) continue;
      for (const template of [mod.template, mod.templateZh, mod.templateZhTw]) {
        const [before, after] = key(template).split('{val}');
        if (!text.startsWith(before!) || !text.endsWith(after!)) continue;
        const value = text.slice(before!.length, text.length - after!.length);
        if (!/^\d+(?:\.\d+)?$/.test(value)) continue;
        const numeric = Number(value);
        if (!(numeric > 0)) continue;
        const inCatalogRange = clampTimeLostRoll({ mod, value: String(numeric) }) === numeric;
        if (!inCatalogRange && !opts?.allowOutOfRange) continue;
        const keepSource =
          Boolean(opts?.explicitLine) &&
          hasSpecialTimeLostSourceMetadata(opts!.explicitLine!, opts?.modLine, inCatalogRange);
        const canonicalExplicit = keepSource && /[\u3400-\u9fff]/.test(stripItemModTags(opts!.explicitLine!))
          ? (opts!.explicitLine!.match(/\{[^}]+\}/g)?.join('') ?? (mod.source === 'desecrated' ? '{desecrated}' : '')) +
            mod.template.replace('{val}', String(numeric))
          : opts?.explicitLine;
        return {
          mod,
          value: String(numeric),
          ...(keepSource && canonicalExplicit
            ? {
                preservedSource: {
                  explicitLine: canonicalExplicit,
                  modLine: opts?.modLine ? structuredClone(opts.modLine) : undefined,
                  inCatalogRange,
                },
              }
            : {}),
        };
      }
    }
  }
  return null;
}

function parseTimeLost(item: Item, lines: string[], base: TimeLostBase): HydratedJewel | null {
  const structuredExplicits = (item.explicits ?? [])
    .flatMap(l => l.split(/\r?\n/))
    .map(l => l.trim())
    .filter(l => l.length > 0 && !/^(?:Limited to|仅限|僅限)\s*:/i.test(l));
  const radiusProbe = [...structuredExplicits, ...lines];
  const radius: TimeLostRadius = radiusProbe.some(line => /Upgrades Radius to Large|Radius:\s*Large|(?:范围|範圍)(?:升级为|至|[：:]\s*)大/i.test(line))
    ? 'Large'
    : radiusProbe.some(line => /Upgrades Radius to Medium|Radius:\s*Medium|(?:范围|範圍)(?:升级为|至|[：:]\s*)中/i.test(line))
      ? 'Medium'
      : 'Small';

  if (structuredExplicits.length > 0) {
    const modLinePool = [...(item.modLines ?? []).filter(m => m.bucket === 'explicit')];
    const rolls: TimeLostRoll[] = [];
    const radiusSourceCandidates: PreservedRadiusSourceEntry[] = [];
    let hasSpecialRadiusMeta = false;
    let hasUnmatchedExplicits = false;
    for (const expLine of structuredExplicits) {
      const cleanExp = stripItemModTags(expLine).trim();
      const mlIdx = modLinePool.findIndex(m => stripItemModTags(m.line).trim() === cleanExp);
      const matchedModLine = mlIdx >= 0 ? modLinePool.splice(mlIdx, 1)[0] : undefined;
      if (isTimeLostRadiusMetaLine(cleanExp)) {
        const canonicalRadiusExp = /[\u3400-\u9fff]/.test(cleanExp)
          ? (expLine.match(/\{[^}]+\}/g)?.join('') ?? '') + normalizeStatLineToEn(cleanExp, 'poe2')
          : expLine;
        radiusSourceCandidates.push({
          explicitLine: canonicalRadiusExp,
          modLine: matchedModLine ? structuredClone(matchedModLine) : undefined,
        });
        if (hasSpecialTimeLostSourceMetadata(expLine, matchedModLine, true)) {
          hasSpecialRadiusMeta = true;
        }
        continue;
      }
      const roll = parseTimeLostRoll(expLine, base, {
        allowOutOfRange: true,
        explicitLine: expLine,
        modLine: matchedModLine,
      });
      if (!roll || rolls.some(existing => existing.mod.id === roll.mod.id) || !canAddTimeLostMod(radius, rolls, roll.mod)) {
        hasUnmatchedExplicits = true;
        continue;
      }
      rolls.push(roll);
    }
    if (rolls.length > 0) {
      return {
        kind: 'Time-Lost',
        base,
        radius,
        rolls,
        ...(hasUnmatchedExplicits ? { hasUnmatchedExplicits: true } : {}),
        ...(hasSpecialRadiusMeta && radiusSourceCandidates.length > 0
          ? { preservedRadiusSource: radiusSourceCandidates }
          : {}),
      };
    }
  }

  const rolls: TimeLostRoll[] = [];
  for (const line of lines) {
    const roll = parseTimeLostRoll(line, base);
    if (!roll || rolls.some(existing => existing.mod.id === roll.mod.id)) continue;
    if (!canAddTimeLostMod(radius, rolls, roll.mod)) return null;
    rolls.push(roll);
  }
  return rolls.length ? { kind: 'Time-Lost', base, radius, rolls } : null;
}

// Preserve non-midpoint rolls on imported uniques instead of silently changing
// them to the catalog examples. The dropdown includes the imported value.
function matchCatalog(lines: string[], catalog: string[]) {
  const matches = new Set<string>();
  const amount = /\d+(?:\.\d+)?/;
  const shape = (line: string) => key(line).replace(amount, '#');
  const templates = new Map(catalog.map(entry => [shape(entry), entry]));
  for (const line of lines) {
    const value = line.match(amount)?.[0];
    if (!value) continue;
    const template = templates.get(shape(line));
    if (template) {
      matches.add(template.replace(amount, value));
    } else if (/[\u3400-\u9fff]/.test(line)) {
      // Some display translations normalize to a synonym rather than the catalog line.
      const localized = catalog.find(entry => key(localizeStatLine(entry, 'zh-CN', 'poe2')) === key(line)
        || key(localizeStatLine(entry, 'zh-TW', 'poe2')) === key(line));
      if (localized) matches.add(localized);
    }
  }
  return [...matches];
}

function parseTimeless(kind: 'Heroic Tragedy' | 'Undying Hate', lines: string[]): HydratedJewel | null {
  const leaders = kind === 'Heroic Tragedy'
    ? ['Vorana', 'Medved', 'Olroth']
    : ['Amanamu', 'Ulaman', 'Kurgal', 'Tecrod', 'Kulemak', 'Zorath'];
  const { min, max } = seedBounds(kind);
  for (const line of lines) {
    const lower = line.toLowerCase();
    const conqueror = leaders.find(name => lower.includes(name.toLowerCase())
      || (name === 'Zorath' && /佐拉斯/.test(line)));
    const seed = Number(line.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+/)?.[0]);
    if (conqueror && seed >= min && seed <= max) {
      if (kind === 'Heroic Tragedy') return { kind, seed, conqueror };
      const names = new Set<string>();
      for (const candidate of lines) {
        const name = timelessWorkshopOverrideName(candidate);
        if (name) names.add(name);
        if (names.size === 2) break;
      }
      const [first = '', second = ''] = names;
      return { kind, seed, conqueror, desecratedOverrides: [first, second] };
    }
  }
  return null;
}

export interface UnsupportedPoe2WorkshopJewel {
  kind: WorkshopKind;
  base?: TimeLostBase;
  radius?: TimeLostRadius;
  unsupported: true;
}

export function identifyUnsupportedPoe2WorkshopJewel(
  item: Item | undefined | null,
  tree: PassiveTreeData,
): UnsupportedPoe2WorkshopJewel | null {
  if (!item || parsePoe2WorkshopJewelItem(item, tree)) return null;
  const headers = workshopHeaders(item);
  const named = POE2_WORKSHOP_JEWEL_NAMES.find(([en, cn, tw]) =>
    [en, cn, tw, clientNames[en]].some(name => name && headers.some(header => key(header) === key(name))),
  )?.[0];
  const jewelBase = !named || named === 'Grand Spectrum' || named === 'Time-Lost' ? identifyBase(headers) : null;
  const kind = named ?? (jewelBase?.timeLost ? 'Time-Lost' : null);
  if (!kind) return null;
  if (kind === 'Time-Lost') {
    if (!jewelBase) return null;
    const radiusProbe = [...(item.explicits ?? []), ...workshopLines(item)];
    const radius: TimeLostRadius = radiusProbe.some(line =>
      /Upgrades Radius to Large|Radius:\s*Large|(?:范围|範圍)(?:升级为|至|[：:]\s*)大/i.test(line),
    )
      ? 'Large'
      : radiusProbe.some(line =>
            /Upgrades Radius to Medium|Radius:\s*Medium|(?:范围|範圍)(?:升级为|至|[：:]\s*)中/i.test(line),
          )
        ? 'Medium'
        : 'Small';
    return { kind, base: jewelBase.base, radius, unsupported: true };
  }
  if (kind === 'Grand Spectrum') {
    if (!jewelBase || jewelBase.base === 'Diamond') return null;
    return { kind, base: jewelBase.base, unsupported: true };
  }
  return { kind, unsupported: true };
}

export function isSamePoe2WorkshopTargetIdentity(
  item: Item | undefined | null,
  kind: WorkshopKind,
  base: TimeLostBase,
  tree: PassiveTreeData,
): boolean {
  if (!item) return false;
  const parsed = parsePoe2WorkshopJewelItem(item, tree);
  if (parsed) {
    return parsed.kind === kind && (kind !== 'Time-Lost' && kind !== 'Grand Spectrum' || parsed.base === base);
  }
  const unsupported = identifyUnsupportedPoe2WorkshopJewel(item, tree);
  if (!unsupported) return false;
  return unsupported.kind === kind && (kind !== 'Time-Lost' && kind !== 'Grand Spectrum' || unsupported.base === base);
}

export function parsePoe2WorkshopJewelItem(item: Item | undefined | null, tree: PassiveTreeData): HydratedJewel | null {
  if (!item) return null;
  const headers = workshopHeaders(item);
  const named = POE2_WORKSHOP_JEWEL_NAMES.find(([en, cn, tw]) =>
    [en, cn, tw, clientNames[en]].some(name => name && headers.some(header => key(header) === key(name))))?.[0]
    ?? (headers.some(header => paleSovereignImportNames.has(key(header))) ? "Pale Sovereign's Demand" : undefined);
  const jewelBase = !named || named === 'Grand Spectrum' || named === 'Time-Lost' ? identifyBase(headers) : null;
  const kind = named ?? (jewelBase?.timeLost ? 'Time-Lost' : null);
  if (kind === "Pale Sovereign's Demand") {
    const source = withStructuredVariantHeaders(item);
    const selection = resolveRawItemVariantSelection(source);
    const explicits = item.explicits.flatMap(line => line.split(/\r?\n/))
      .filter(line => shouldIncludeRawVariantLine(line, selection));
    const affinities = [...explicits, ...extractActiveItemRawLines(source)].map(line =>
      lookupPoe2Affinity(line) ?? (/[亲親]和/.test(line) ? lookupPoe2Affinity(normalizeStatLineToPoe2En(line)) : undefined));
    return {
      kind,
      lesserAffinity: affinities.find(aff => aff?.tier === 'lesser')?.en ?? defaultAffinities.lesserAffinity,
      moderateAffinity: affinities.find(aff => aff?.tier === 'moderate')?.en ?? defaultAffinities.moderateAffinity,
      greaterAffinity: affinities.find(aff => aff?.tier === 'greater')?.en ?? defaultAffinities.greaterAffinity,
    };
  }
  const lines = workshopLines(item, kind === 'Undying Hate' || kind === 'Heroic Tragedy');
  switch (kind) {
    case 'Against the Darkness': {
      const [bonus1, bonus2] = matchCatalog(lines, POE2_DARKNESS_MODS);
      return bonus1 && bonus2 ? { kind, bonus1, bonus2 } : null;
    }
    case 'Controlled Metamorphosis': {
      const labels = lines.map(line => key(line).replace(/^(?:onlyaffectspassivesin|radius:)/, ''));
      const ring = labels.map(label => {
        const zh = toSimplifiedZh(label).replace(/^(?:影响)?范围:/, '').replace(/环$/, '');
        return rings.find((size, index) => label === key(size + ' Ring') || label === key(size) || zh === ringZh[index]);
      }).find(Boolean);
      for (const line of lines) {
        if (!/all Elemental Resistances|元素抗性/i.test(line)) continue;
        const resist = Number(line.match(/-\d+(?=\s*%)/)?.[0]);
        if (ring && resist >= -20 && resist <= -5) return { kind, ring, resists: [resist] };
      }
      return null;
    }
    case 'Undying Hate': {
      const hydrated = parseTimeless(kind, lines);
      return hydrated ? { ...hydrated, ...hydrateTimelessGrants(item) } : null;
    }
    case 'Heroic Tragedy':
      return parseTimeless(kind, lines);
    case 'Time-Lost':
      return jewelBase ? parseTimeLost(item, lines, jewelBase.base) : null;
    case 'The Adorned':
      for (const line of lines) {
        if (!/Jewel Socket Passive Skills|珠[宝寶]插槽天[赋賦]/i.test(line)) continue;
        const adornedMode = /Rare|稀有/i.test(line) ? 'cultivated' : 'uncultivated';
        const adornedEffect = Number(line.match(/(\d+)\s*%/)?.[1]);
        if (adornedEffect === clampAdornedEffect(adornedEffect, adornedMode)) return { kind, adornedMode, adornedEffect };
      }
      return null;
    case 'Prism of Belief': {
      const gems = workshopGems();
      for (const line of lines) {
        const en = line.match(/^\+([1-3]) to Level of all (.+) Skills$/i);
        const zh = line.match(/^所有\s*(.+?)\s*技能的?等[级級]\s*\+([1-3])$/);
        const name = en?.[2] ?? zh?.[1];
        const gem = name && gems.find(entry => hasName(entry.name, name));
        if (gem) return { kind, gemId: gem.id, level: Number(en?.[1] ?? zh?.[2]) };
      }
      return null;
    }
    case 'Grand Spectrum':
      return jewelBase && jewelBase.base !== 'Diamond' ? { kind, base: jewelBase.base } : null;
    case 'Voices':
      for (const line of lines) {
        const count = line.match(/Allocates ([234]) Sinister Jewel sockets|配置\s*([234])\s*[个個]?(?:恶劣|惡劣|邪惡)珠[宝寶]插槽/i);
        if (count) return { kind, voicesCount: Number(count[1] ?? count[2]) };
      }
      return null;
    case 'Megalomaniac': {
      const notables = workshopNotables(tree);
      const ids = new Set<number>();
      for (const line of lines) {
        const name = line.match(/^(?:Allocates\s+|配置|分配)\s*(.+)$/i)?.[1];
        const node = name && notables.find(n => hasName(n.name, name));
        if (node) ids.add(node.id);
      }
      return ids.size === 2 || ids.size === 3 ? { kind, notableCount: ids.size, notableIds: [...ids] } : null;
    }
    case 'From Nothing':
    case 'Flesh Crucible': {
      const keystones = workshopKeystones(tree);
      for (const line of lines) {
        const name = kind === 'Flesh Crucible' ? line.replace(/^Allocates\s+|^配置\s*/i, '')
          : line.match(/^Passives in Radius of (.+?) can be Allocated/i)?.[1] ?? line.match(/^在?(.+?)(?:范围|範圍)[內内]?的天[赋賦]/)?.[1];
        const node = name && keystones.find(entry => hasName(entry.name, name));
        if (!node) continue;
        if (kind === 'From Nothing') return { kind, keystone: node.id };
        for (const stat of lines) {
          const price = Number(stat.match(/(\d+)\s*%/)?.[1]);
          if (!(price >= 10 && price <= 20)) continue;
          const downside = fleshDownsides.find(value => {
            const en = price + '% less ' + value;
            return [en, localizeStatLine(en, 'zh-CN', 'poe2'), localizeStatLine(en, 'zh-TW', 'poe2')].some(label => key(label) === key(stat));
          });
          if (downside) return { kind, keystone: node.id, downside, price };
        }
      }
      return null;
    }
    case 'Heart of the Well': {
      const heart = matchCatalog(lines, [...POE2_HEART_PREFIXES, ...POE2_HEART_SUFFIXES]);
      const prefixes = heart.filter(line => POE2_HEART_PREFIXES.includes(line));
      const suffixes = heart.filter(line => POE2_HEART_SUFFIXES.includes(line));
      if (prefixes.length === 2 && suffixes.length === 2) return { kind, heart: [...prefixes, ...suffixes] };
      return heart.length === 4 ? { kind, heart } : null;
    }
    case 'Split Personality': {
      const splitClass = detectPoe2SplitPersonalityClassId({ implicits: [], explicits: lines })
        ?? POE2_SPLIT_PERSONALITY_VARIANTS.find(v => lines.some(line => /起点|起點/.test(line) && (line.includes(v.zh) || line.includes(v.zhTw))))?.id;
      return splitClass ? { kind, splitClass } : null;
    }
    default:
      return null;
  }
}
