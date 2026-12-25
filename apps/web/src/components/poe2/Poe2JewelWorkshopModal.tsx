import { getWeaponSetNodeIds } from '@webpob/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item, Locale } from '@webpob/core';
import {
  isHistoricTimelessJewel,
  parseTimelessJewel,
  POE2_SPLIT_PERSONALITY_VARIANTS,
  createPoe2SplitPersonalityItem,
  detectPoe2SplitPersonalityClassId,
  isPoe2SplitPersonalityJewel,
  type Poe2SplitPersonalityClassId,
} from '@webpob/calc';
import { parseItemText } from '@webpob/codec';
import { getGemsForGame, getTreeForGame, loadOfficialTimelessJewels } from '@webpob/data';
import { localizeStatLine, localizeText, uiText, toTraditionalZh } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import { resolveJewelRadiusSpec } from '../../utils/jewelRadius';
import { resolveLocalizedBaseName } from '../../utils/itemDisplayName';
import { poe2LimitedJewelKey, socketJewelInBuild } from '../../utils/itemBuildTransition';
import { conquerorZh } from '../../utils/poe2/poe2ConqueredNotables';

function seedBounds(kind: string) {
  return kind === 'Undying Hate' ? { min: 79, max: 30977 } : { min: 100, max: 8000 };
}

export const adornedModes = {
  uncultivated: { min: 13, max: 127, initial: 70, variant: 1 },
  cultivated: { min: 3, max: 29, initial: 16, variant: 2 },
} as const;
type AdornedMode = keyof typeof adornedModes;

function clampAdornedEffect(raw: number, mode: AdornedMode) {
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

function clampSeed(raw: number, kind: string) {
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
] as const;
export const POE2_WORKSHOP_JEWEL_BASE_NAMES = [
  ['Ruby', '红玉', '紅玉'], ['Emerald', '翡翠', '翠綠'],
  ['Sapphire', '蓝玉', '藍玉'], ['Diamond', '宝钻', '寶鑽'],
] as const;
const rings = ['Very Small', 'Small', 'Medium-Small', 'Medium', 'Medium-Large', 'Large', 'Very Large', 'Massive'];
const ringZh = ['极小型', '小型', '中小型', '中型', '中大型', '大型', '极大型', '巨型'];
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
type TimeLostBase = typeof POE2_WORKSHOP_JEWEL_BASE_NAMES[number][0];
const timeLostRadii = ['Small', 'Medium', 'Large'] as const;
type TimeLostRadius = typeof timeLostRadii[number];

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
type TimeLostRoll = { mod: TimeLostMod; value: string };

export const POE2_TIME_LOST_MODS = POE2_TIME_LOST_MOD_CATALOG.map(mod =>
  mod.template.replace('{val}', String(mod.defaultVal)));

function timeLostLabel(mod: TimeLostMod, locale: Locale) {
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

function defaultRoll(mod: TimeLostMod): TimeLostRoll {
  return { mod, value: String(mod.defaultVal) };
}

function defaultTimeLostRolls(base: TimeLostBase) {
  const options = filterTimeLostMods(base).filter(mod => mod.source === 'normal');
  return [defaultRoll(options.find(mod => mod.side === 'P')!), defaultRoll(options.find(mod => mod.side === 'S')!)];
}

function clampTimeLostRoll({ mod, value }: TimeLostRoll) {
  const raw = Number(value);
  const roll = Number.isFinite(raw) ? Math.max(mod.min, Math.min(mod.max, raw)) : mod.defaultVal;
  return mod.step === 1 ? Math.trunc(roll) : Number(roll.toFixed(2));
}

function timeLostCounts(radius: TimeLostRadius, rolls: TimeLostRoll[]) {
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
    const { mod } = roll;
    const tag = mod.source === 'desecrated' ? uiText(locale, '【渎灵】', '{desecrated}', '【瀆靈】') : '';
    const template = uiText(locale, mod.templateZh, mod.template, mod.templateZhTw);
    lines.push(tag + template.replace('{val}', String(clampTimeLostRoll(roll))));
  }
  return lines;
}

const workshopBaseZh: Record<string, readonly [string, string]> = {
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
  return {
    id: 'poe2-workshop-preview', name: 'Time-Lost', nameZh, nameZhTw, baseName, baseNameZh, baseNameZhTw,
    rarity: 'RARE', slotType: 'Any', quality: 0, corrupted: false, implicits: [], explicits,
    rawText: ['Rarity: Rare', 'Time-Lost', baseName, '--------', `Radius: ${radius}`, '--------', ...explicits].join('\n'),
  };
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
const bonuses = POE2_DARKNESS_MODS;
type Conqueror = { jewel: string; conqueror: string; name: string; nameZhTw?: string; stats: string[]; keystoneId: string };
export const POE2_WORKSHOP_KEYSTONE_NAMES: Record<string, { zh: string; zhTw: string }> = {
  kalguur_keystone_1: { zh: '黑镰的训练', zhTw: toTraditionalZh('黑镰训练') },
  kalguur_keystone_2: { zh: '循证的训诫', zhTw: '循環教義' },
  kalguur_keystone_3: { zh: '骑士信条', zhTw: '騎士信條' },
  abyss_keystone_1: { zh: '血肉牺牲', zhTw: '血肉獻祭' },
  abyss_keystone_2: { zh: '忠诚牺牲', zhTw: '忠誠獻祭' },
  abyss_keystone_3: { zh: '心智牺牲', zhTw: '心智獻祭' },
  abyss_keystone_4: { zh: '鲜血牺牲', zhTw: '鮮血獻祭' },
  abyss_keystone_5: { zh: '视觉牺牲', zhTw: '視野獻祭' },
};

export function Poe2JewelWorkshopModal({ socketNodeId, onClose, onOpenPicker }: { socketNodeId?: number; onClose: () => void; onOpenPicker?: (nodeId: number) => void }) {
  const { build, locale, socketJewel } = useWebPobStore();
  const text = (zh: string, en: string, zhTw = toTraditionalZh(zh)) => uiText(locale, zh, en, zhTw);
  const tree = getTreeForGame('poe2', build.tree.treeVersion);
  const allocated = useMemo(() => new Set([...build.tree.allocatedNodeIds, ...(getWeaponSetNodeIds(build.tree, build.activeWeaponSet))]), [build.tree, build.activeWeaponSet]);
  const sockets = useMemo(() => Object.values(tree.nodes).filter(node => node.kind === 'jewel' && allocated.has(node.id)), [tree, allocated]);
  const [socket, setSocket] = useState(() => (socketNodeId !== undefined && sockets.some(node => node.id === socketNodeId) ? socketNodeId : sockets[0]?.id ?? 0));
  const currentJewel = build.items[build.tree.socketedJewels?.[socket] ?? ''];
  const [kind, setKind] = useState<string>(() => currentJewel && isPoe2SplitPersonalityJewel(currentJewel, 'poe2') ? 'Split Personality' : 'Against the Darkness');
  const [splitClass, setSplitClass] = useState<Poe2SplitPersonalityClassId>(() => currentJewel ? detectPoe2SplitPersonalityClassId(currentJewel) ?? 'Warrior' : 'Warrior');
  const [radius, setRadius] = useState<TimeLostRadius>('Small');
  const [ring, setRing] = useState('Large');
  const { min: minSeed, max: maxSeed } = seedBounds(kind);
  const [seedText, setSeedText] = useState(String(minSeed));
  const seed = Number(seedText);
  const [conquerors, setConquerors] = useState<Conqueror[]>([]);
  const [conqueror, setConqueror] = useState('');
  const [filter, setFilter] = useState('');
  const keystones = useMemo(() => Object.values(tree.nodes).filter(node => node.kind === 'keystone' && !node.ascendancyId && !['Acrobatics', 'Walker of the Wilds'].includes(node.name.en)), [tree]);
  const [keystone, setKeystone] = useState(keystones[0]?.id ?? 0);
  const gems = getGemsForGame('poe2').filter(gem => gem.category === 'active' && !!gem.uncutTier && !['Detonate Minion', 'Rhoa Mount'].includes(gem.name.en));
  const [gemId, setGemId] = useState(gems[0]?.id ?? '');
  const [level, setLevel] = useState(3);
  const [bonus1, setBonus1] = useState(bonuses[0]!);
  const [bonus2, setBonus2] = useState(bonuses[2]!);
  const [resists, setResists] = useState([-12]);
  const [base, setBase] = useState<TimeLostBase>('Ruby');
  const [rolls, setRolls] = useState(() => defaultTimeLostRolls(base));
  const [adornedMode, setAdornedMode] = useState<AdornedMode>('uncultivated');
  const [adornedEffect, setAdornedEffect] = useState<number>(adornedModes.uncultivated.initial);
  const [voicesCount, setVoicesCount] = useState(4);
  const [notableIds, setNotableIds] = useState<number[]>([]);
  const notables = Object.values(tree.nodes).filter(node => node.kind === 'notable' && !node.ascendancyId && !node.isClassOptionShadow);
  const [notableCount, setNotableCount] = useState(2);
  const [downside, setDownside] = useState('Spirit');
  const [price, setPrice] = useState(15);
  const [heart, setHeart] = useState([POE2_HEART_PREFIXES[0]!, POE2_HEART_PREFIXES[1]!, POE2_HEART_SUFFIXES[0]!, POE2_HEART_SUFFIXES[1]!]);
  const [preview, setPreview] = useState<{ dps: number; ehp: number } | null>(null);
  const [error, setError] = useState(false);
  const [metadataError, setMetadataError] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    void loadOfficialTimelessJewels('poe2').then(data => {
      if (!alive) return;
      if (!Array.isArray(data?.conquerorKeystones)) { setMetadataError(true); return; }
      setConquerors(data.conquerorKeystones as Conqueror[]);
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Tab') {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select') ?? []);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); previous?.focus(); };
  }, [onClose]);
  const timeless = kind === 'Undying Hate' || kind === 'Heroic Tragedy';
  const choices = conquerors.filter(entry => entry.jewel === kind);
  const selected = choices.find(entry => entry.conqueror === conqueror) ?? choices[0];
  const gem = gems.find(entry => entry.id === gemId);
  const item = useMemo<Item>(() => {
    if (kind === 'Time-Lost') return buildTimeLostItem(base, radius, rolls);
    if (kind === 'Split Personality') return createPoe2SplitPersonalityItem(splitClass, 'poe2-workshop-preview');
    if (kind === 'The Adorned') return buildAdornedWorkshopItem(adornedEffect, adornedMode);
    const explicits: string[] = [];
    const radiusLabel =
      kind === 'From Nothing'
        ? 'Small'
        : timeless
          ? 'Very Large'
          : kind === 'Against the Darkness'
            ? 'Small'
            : radius;
    const safeSeed = clampSeed(seed, kind);
    if (timeless && selected) {
      explicits.push('Limited to: 1 Historic');
      explicits.push(kind === 'Undying Hate'
        ? `Glorifying the defilement of ${safeSeed} souls in tribute to ${selected.conqueror}`
        : `Remembrancing ${safeSeed} songworthy deeds by the line of ${selected.conqueror}`);
      explicits.push(`Passives in radius are Conquered by the ${kind === 'Undying Hate' ? 'Abyssals' : 'Kalguur'}`);
    } else if (kind === 'Controlled Metamorphosis') {
      explicits.push(`Only affects Passives in ${ring} Ring`, 'Passives in Radius can be Allocated without being connected to your tree',
        `${resists[0]}% to all Elemental Resistances`);
    } else if (kind === 'From Nothing') {
      const target = tree.nodes[keystone];
      if (target) explicits.push(`Passives in Radius of ${target.name.en} can be Allocated without being connected to your tree`);
    } else if (kind === 'Prism of Belief' && gem) {
      explicits.push(`+${level} to Level of all ${gem.name.en} Skills`);
    } else if (kind === 'The Adorned') {
      explicits.push(adornedEffectLine(adornedEffect, adornedMode));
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
    } else if (kind === 'Heart of the Well') {
      explicits.push(...heart.map(line => `{desecrated}${line}`));
    } else {
      explicits.push(bonus1, bonus2);
    }
    if (!timeless) explicits.unshift(`Limited to: ${kind === 'Grand Spectrum' ? 3 : 1}`);
    const baseName = timeless
      ? 'Timeless Jewel'
      : kind === 'Against the Darkness' ? 'Time-Lost Diamond' : kind === 'Voices' ? 'Sapphire' : kind === 'Grand Spectrum' ? base : 'Diamond';
    const header = kind === 'Controlled Metamorphosis' ? `${ring} Ring` : radiusLabel;
    const corrupted = (kind === 'The Adorned' && adornedMode === 'cultivated') || ['Against the Darkness', 'From Nothing', 'Prism of Belief', 'Voices', 'Megalomaniac', 'Flesh Crucible'].includes(kind);
    const jewelEntry = POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === kind);
    const basePair = workshopBaseZh[baseName];
    const baseNameZh = basePair?.[0] ?? resolveLocalizedBaseName(baseName, 'zh-CN', 'poe2');
    const baseNameZhTw = basePair?.[1] ?? resolveLocalizedBaseName(baseName, 'zh-TW', 'poe2');
    return {
      corrupted,
      ...(kind === 'The Adorned' ? { variant: adornedModes[adornedMode].variant, selectedVariant: adornedModes[adornedMode].variant } : {}),
      id: 'poe2-workshop-preview',
      name: kind,
      nameZh: jewelEntry?.[1],
      nameZhTw: jewelEntry?.[2],
      baseName,
      baseNameZh,
      baseNameZhTw,
      rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits,
      rawText: ['Rarity: Unique', kind, baseName, '--------',
        ...(['Controlled Metamorphosis', 'Against the Darkness', 'From Nothing', 'Heroic Tragedy', 'Undying Hate'].includes(kind) ? [`Radius: ${header}`] : []), '--------',
        ...(kind === 'The Adorned' ? ['Limited to: 1', adornedSourceLine(adornedEffect, adornedMode)] : explicits),
        ...(corrupted ? ['Corrupted'] : [])].join('\n') };
  }, [kind, splitClass, timeless, selected, seed, ring, resists, radius, rolls, tree, keystone, gem, level, bonus1, bonus2, base, adornedEffect, adornedMode, voicesCount, notableIds, notableCount, downside, price, heart]);
  const geometry = useMemo(() => resolveJewelRadiusSpec(item, 'poe2', tree, tree.nodes[socket], allocated), [item, tree, socket, allocated]);
  const affected = (geometry?.affectedNodeIds ?? []).map(id => tree.nodes[id]!);
  const notableCountInRadius = affected.filter(node => node.kind === 'notable').length;
  const seedValid = Number.isInteger(seed) && seed >= minSeed && seed <= maxSeed;
  const valid = (kind !== 'Against the Darkness' || bonus1 !== bonus2) && (kind !== 'Prism of Belief' || !!gem) && (kind !== 'Megalomaniac' || notableIds.slice(0, notableCount).every(id => tree.nodes[id]?.kind === 'notable') && new Set(notableIds.slice(0, notableCount)).size === notableCount) && (kind !== 'Heart of the Well' || new Set(heart).size === 4) && sockets.some(node => node.id === socket) && (!timeless || (!!selected && seedValid && parseTimelessJewel(item, 'poe2') !== null));
  const conflictingHistoricSockets = useMemo(() => {
    if (!timeless && !poe2LimitedJewelKey(item)) return [] as Array<{ nodeId: number; item: Item }>;
    const entries: Array<{ nodeId: number; item: Item }> = [];
    for (const [nodeIdStr, itemId] of Object.entries(build.tree.socketedJewels ?? {})) {
      const nodeId = Number(nodeIdStr);
      if (!Number.isFinite(nodeId) || nodeId <= 0 || nodeId === socket) continue;
      if (!tree.nodes[nodeId] || tree.nodes[nodeId]!.kind !== 'jewel') continue;
      const existing = build.items[itemId];
      if (existing && (timeless ? isHistoricTimelessJewel(existing, 'poe2') : poe2LimitedJewelKey(existing) === poe2LimitedJewelKey(item))) {
        entries.push({ nodeId, item: existing });
      }
    }
    return entries;
  }, [timeless, kind, item, build.tree.socketedJewels, build.items, socket, tree.nodes]);
  useEffect(() => {
    let alive = true;
    setPreview(null); setError(false);
    if (!valid) return;
    const timer = window.setTimeout(() => {
      const next = socketJewelInBuild(build, socket, item, tree);
      void calculateBatchInWorker([{ key: 'before', build }, { key: 'after', build: next }], locale).then(results => {
        if (!alive) return;
        const before = results.before!, after = results.after!;
        setPreview({ dps: before.offence.totalDps ? (after.offence.totalDps / before.offence.totalDps - 1) * 100 : 0,
          ehp: before.defence.effectiveHitPool ? (after.defence.effectiveHitPool / before.defence.effectiveHitPool - 1) * 100 : 0 });
      }).catch(() => { if (alive) setError(true); });
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [build, item, socket, locale, valid, tree]);
  const control = 'w-full min-w-0 max-w-full rounded border border-slate-600 bg-slate-950 p-2 text-sm';
  const counts = timeLostCounts(radius, rolls);
  const options = kind === 'Time-Lost' ? filterTimeLostMods(base, filter) : [];
  const nextMod = options.find(mod => canAddTimeLostMod(radius, rolls, mod));
  const matches = (value: string) => value.toLowerCase().includes(filter.trim().toLowerCase());
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="poe2-workshop-title" data-testid="poe2-jewel-workshop-modal"
      className="max-h-[90dvh] w-full max-w-full overflow-y-auto overflow-x-hidden rounded-xl border border-purple-500/40 bg-[#101421] p-4 text-slate-200 shadow-xl sm:max-w-xl">
      <div className="mb-4 flex items-start justify-between gap-2"><h2 id="poe2-workshop-title" className="font-semibold text-purple-200">{text('PoE 2 特殊珠宝工坊', 'PoE 2 Jewel Workshop')}</h2>
        <button ref={close} type="button" onClick={onClose} aria-label={text('关闭', 'Close')} className="px-2">×</button></div>
      <div className="grid min-w-0 grid-cols-1 gap-3">
        <label>{text('珠宝', 'Jewel')}<select data-testid="poe2-workshop-kind" className={control} value={kind} onChange={e => { const nextKind = e.target.value; setKind(nextKind);
          if (nextKind === 'Heroic Tragedy' || nextKind === 'Undying Hate') setSeedText(String(clampSeed(seed, nextKind)));
          setFilter(''); if (nextKind === 'Grand Spectrum' && base === 'Diamond') setBase('Ruby'); if (nextKind === 'Time-Lost') setRolls(defaultTimeLostRolls(base)); else { setBonus1(bonuses[0]!); setBonus2(bonuses[2]!); } }}>
          {POE2_WORKSHOP_JEWEL_NAMES.map(([en, zhCn, zhTw]) => <option key={en} value={en}>{locale === 'zh-TW' ? zhTw : text(zhCn, en)}</option>)}</select></label>
        <label>{text('已分配的珠宝插槽', 'Allocated jewel socket')}<select data-testid="poe2-workshop-socket" className={control} value={socket} onChange={e => setSocket(Number(e.target.value))}>
          {!sockets.length && <option value={0}>{text('请先分配一个珠宝插槽', 'Allocate a jewel socket first')}</option>}
          {sockets.map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)} #{node.id}</option>)}</select></label>
        {!timeless && kind !== 'Split Personality' && conflictingHistoricSockets.length >= (kind === 'Grand Spectrum' ? 3 : 1) && <p role="status" data-testid="poe2-workshop-limit-conflict" className="rounded border border-amber-500/40 p-2 text-xs text-amber-200">{text(`仅限 ${kind === 'Grand Spectrum' ? 3 : 1} 颗：镶嵌将替换冲突插槽中的珠宝。`, `Limited to: ${kind === 'Grand Spectrum' ? 3 : 1}: socketing will replace a conflicting jewel.`)}</p>}
        {(kind === 'Grand Spectrum' || kind === 'Time-Lost') && <label>{text('珠宝基底', 'Jewel base')}
          <select data-testid="poe2-workshop-base" className={control} value={base} onChange={e => {
            const next = e.target.value as TimeLostBase;
            setBase(next);
            if (kind === 'Time-Lost') setRolls(defaultTimeLostRolls(next));
          }}>
            {POE2_WORKSHOP_JEWEL_BASE_NAMES.slice(0, kind === 'Time-Lost' ? 4 : 3).map(([name, zh, zhTw]) => {
              const fullName = `Time-Lost ${name}`;
              const [cn, tw] = workshopBaseZh[fullName]!;
              return <option key={name} value={name}>{kind === 'Time-Lost' ? text(cn, fullName, tw) : text(zh, name, zhTw)}</option>;
            })}
          </select>
        </label>}
        {kind === 'The Adorned' && <>
          <label className="block min-w-0">{text('瓦尔培育宝珠', 'Vaal Cultivation Orb', '瓦爾栽培寶珠')}
            <select className={control} data-testid="poe2-workshop-adorned-mode" value={adornedMode}
              onChange={e => {
                const mode = e.target.value as AdornedMode;
                setAdornedMode(mode);
                setAdornedEffect(adornedModes[mode].initial);
              }}>
              <option value="uncultivated">{text('未培育（腐化魔法珠宝 13–127%）', 'Uncultivated (13–127% Corrupted Magic Jewels)', '未栽培（已汙染魔法珠寶 13–127%）')}</option>
              <option value="cultivated">{text('已培育（腐化稀有珠宝 3–29%）', 'Cultivated (3–29% Corrupted Rare Jewels)', '已栽培（已汙染稀有珠寶 3–29%）')}</option>
            </select>
          </label>
          <label>{text('珠宝效果', 'Jewel effect', '珠寶效果')} {adornedEffect}{adornedMode === 'cultivated' ? '% (3–29%)' : '% (13–127%)'}
            <input data-testid="poe2-workshop-adorned-effect" className={control} type="range"
              min={adornedModes[adornedMode].min} max={adornedModes[adornedMode].max} value={adornedEffect}
              onChange={e => setAdornedEffect(clampAdornedEffect(Number(e.target.value), adornedMode))} />
          </label>
        </>}
        {kind === 'Voices' && <label>{text('恶劣珠宝插槽', 'Sinister Jewel sockets', '惡劣珠寶插槽')}<select className={control} value={voicesCount} onChange={e => setVoicesCount(Number(e.target.value))}>{[2, 3, 4].map(n => <option key={n}>{n}</option>)}</select></label>}
        {kind === 'Flesh Crucible' && <>
          <label>{text('代价', 'Vivisection price')}<select className={control} value={downside} onChange={e => setDownside(e.target.value)}>{['maximum Life', 'maximum Mana', 'Armour, Evasion and Energy Shield', 'Spirit', 'Movement Speed', 'Damage'].map(value => <option key={value} value={value}>{localizeStatLine(`15% less ${value}`, locale, 'poe2')}</option>)}</select></label>
          <label>{text('减少百分比', 'Less')} %<input className={control} type="number" min={10} max={20} value={price} onChange={e => setPrice(Math.max(10, Math.min(20, Number(e.target.value))))} /></label>
        </>}
        {(kind === 'Megalomaniac' || kind === 'Heart of the Well') && <label>{text('搜索', 'Search')}<input className={control} value={filter} onChange={e => setFilter(e.target.value)} /></label>}
        {kind === 'Megalomaniac' && <>
          <label>{text('核心天赋数量', 'Number of notables')}<select className={control} value={notableCount} onChange={e => setNotableCount(Number(e.target.value))}><option>2</option><option>3</option></select></label>
          {Array.from({ length: notableCount }, (_, i) => <label key={i}>{text('核心天赋', 'Notable')} #{i + 1}<select className={control} value={notableIds[i] ?? 0} onChange={e => setNotableIds(prev => { const next = [...prev]; next[i] = Number(e.target.value); return next; })}><option value={0}>{text('选择核心天赋', 'Select a notable')}</option>{notables.filter(n => (matches(`${n.name.en} ${localizeText(n.name, locale)}`) || n.id === notableIds[i]) && (!notableIds.includes(n.id) || n.id === notableIds[i])).map(n => <option key={n.id} value={n.id}>{localizeText(n.name, locale)}</option>)}</select></label>)}
        </>}
        {kind === 'Heart of the Well' && heart.map((value, i) => <label key={i}>{i < 2 ? text('前缀', 'Prefix') : text('后缀', 'Suffix')} #{i % 2 + 1}<select className={control} value={value} onChange={e => setHeart(prev => prev.map((old, j) => i === j ? e.target.value : old))}>{(i < 2 ? POE2_HEART_PREFIXES : POE2_HEART_SUFFIXES).filter(line => (matches(`${line} ${localizeStatLine(line, locale, 'poe2')}`) || line === value) && (!heart.includes(line) || line === value)).map(line => <option key={line} value={line}>{localizeStatLine(line, locale, 'poe2')}</option>)}</select></label>)}
        <pre data-testid="poe2-workshop-item-preview" className="min-w-0 whitespace-pre-wrap break-words rounded bg-slate-950 p-2 text-xs">{kind === 'Time-Lost'
          ? buildTimeLostExplicitLines(radius, rolls, locale).join('\n')
          : item.explicits.map(line => {
          const clean = line.replace(/\{[^}]*\}/g, '');
          if (locale !== 'en') {
            const allocMatch = clean.match(/^Allocates\s+(.+)$/i);
            if (allocMatch) {
              const target = notableIds.map(id => tree.nodes[id]).find(n => n && n.name.en.toLowerCase() === allocMatch[1]!.toLowerCase())
                ?? notables.find(n => n.name.en.toLowerCase() === allocMatch[1]!.toLowerCase());
              if (target) return uiText(locale, `配置 ${localizeText(target.name, locale)}`, clean, `配置 ${localizeText(target.name, locale)}`);
            }
            const ksNode = keystones.find(n => n.name.en.toLowerCase() === clean.toLowerCase());
            if (ksNode) return localizeText(ksNode.name, locale);
          }
          return localizeStatLine(clean, locale, 'poe2');
        }).join('\n')}</pre>
        {kind === 'Split Personality' && <>
          <label>{text('职业起点', 'Class starting point')}<select data-testid="poe2-workshop-split-class" className={control}
            value={splitClass} onChange={e => setSplitClass(e.target.value as Poe2SplitPersonalityClassId)}>
            {POE2_SPLIT_PERSONALITY_VARIANTS.map(v => <option key={v.id} value={v.id}>{uiText(locale, v.zh, v.en, v.zhTw)}</option>)}
          </select></label>
          <p data-testid="poe2-workshop-split-preview" className="rounded bg-amber-950/30 p-2 text-sm">{item.explicits.map(line => {
            const localized = localizeStatLine(line, locale, 'poe2');
            const v = POE2_SPLIT_PERSONALITY_VARIANTS.find(entry => entry.id === splitClass)!;
            return localized !== line || locale === 'en' ? localized : uiText(locale,
              `可以从${v.zh}的起点配置天赋`, line, `可以從${v.zhTw}的起點配置天賦`);
          }).join(' · ')}</p>
          {conflictingHistoricSockets.length > 0 && <p role="status" data-testid="poe2-workshop-split-conflict" className="rounded border border-amber-500/40 p-2 text-xs text-amber-200">
            {text(`仅限 1 颗人格分裂珠宝：镶嵌将自动取下插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 中的珠宝，并移除失去起点支持的天赋。`,
              `Limited to: 1 Split Personality: socketing replaces the jewel in ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join(', ')} and removes passives that lose their starting point.`)}
          </p>}
        </>}
        {timeless && <>
          <label>{text('征服者 / 替换基石', 'Conqueror / replacement keystone', '征服者 / 替換關鍵天賦')}<select className={control} value={selected?.conqueror ?? ''} onChange={e => setConqueror(e.target.value)}>
            {choices.map(entry => <option key={entry.conqueror} value={entry.conqueror}>{text(`${conquerorZh[entry.conqueror]} — ${POE2_WORKSHOP_KEYSTONE_NAMES[entry.keystoneId]?.zh}`, `${entry.conqueror} — ${entry.name}`, `${toTraditionalZh(conquerorZh[entry.conqueror]!)} — ${entry.nameZhTw ?? POE2_WORKSHOP_KEYSTONE_NAMES[entry.keystoneId]?.zhTw}`)}</option>)}</select></label>
          <label>{text('种子', 'Seed')}<input type="number" step={1} className={control} {...workshopSeedInput(seedText, setSeedText, kind)} /></label>
          {selected && <div data-testid="poe2-workshop-keystone-preview" className="rounded bg-purple-950/30 p-2 text-sm">{selected.stats.map(line => <p key={line}>{localizeStatLine(line, locale, 'poe2')}</p>)}
            <p>{text('范围内已分配基石替换数量', 'Allocated keystones replaced in radius', '範圍內已配置的關鍵天賦替換數量')}: {affected.filter(node => node.kind === 'keystone' && allocated.has(node.id)).length}</p>
            {affected.filter(node => node.kind === 'keystone').map(node => <p key={node.id}>{localizeText(node.name, locale)} → {text(POE2_WORKSHOP_KEYSTONE_NAMES[selected.keystoneId]!.zh, selected.name, selected.nameZhTw ?? POE2_WORKSHOP_KEYSTONE_NAMES[selected.keystoneId]!.zhTw)}</p>)}
            <p className="mt-2 text-purple-200">{text(
              `范围内受征服核心天赋：${notableCountInRadius} 个（可在天赋树右键核心天赋指定转化词条）`,
              `Conquered Notables in radius: ${notableCountInRadius}. Right-click a Notable on the tree to select its transformation.`,
              `範圍內受征服核心天賦：${notableCountInRadius} 個（可在天賦樹右鍵核心天賦指定轉化詞綴）`,
            )}</p></div>}
          {conflictingHistoricSockets.length > 0 && <p role="status" data-testid="poe2-workshop-historic-conflict" className="rounded border border-amber-500/40 bg-amber-950/30 p-2 text-xs text-amber-200">
            {text(
              `仅限 1 颗史实珠宝：插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 已装备史实珠宝，制作并镶嵌将自动替换原有史实珠宝。`,
              `Limited to 1 Historic jewel: socket ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join(', ')} already holds a Historic jewel and will be unsocketed on equip.`,
              `僅限 1 顆史實珠寶：插槽 ${conflictingHistoricSockets.map(c => `#${c.nodeId}`).join('、')} 已裝備史實珠寶，製作並鑲嵌將自動替換原有史實珠寶。`,
            )}
          </p>}
          {metadataError && <p role="alert">{text('珠宝数据加载失败', 'Could not load jewel data')}</p>}
        </>}
        {kind === 'Controlled Metamorphosis' && <>
          <label>{text('环形范围', 'Ring size')}<select className={control} value={ring} onChange={e => setRing(e.target.value)}>{rings.map((value, index) => <option key={value} value={value}>{text(ringZh[index]!, value)}</option>)}</select></label>
          {resists.map((value, index) => <label key={index}>{text('所有元素抗性', 'All elemental resistances')} %<input className={control} type="number" min={-20} max={-5} value={value} onChange={e => setResists(previous => previous.map((roll, i) => i === index ? Math.max(-20, Math.min(-5, Number(e.target.value))) : roll))} /></label>)}
        </>}
        {(kind === 'From Nothing' || kind === 'Prism of Belief' || kind === 'Flesh Crucible') && <>
          <label>{text('搜索', 'Search')}<input className={control} value={filter} onChange={e => setFilter(e.target.value)} /></label>
          {kind !== 'Prism of Belief' ? <label>{text('基石', 'Keystone')}<select className={control} value={keystone} onChange={e => setKeystone(Number(e.target.value))}>
            {keystones.filter(node => matches(`${node.name.en} ${localizeText(node.name, locale)}`) || node.id === keystone).map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)}</option>)}</select></label>
            : <><label>{text('技能宝石', 'Skill gem')}<select className={control} value={gemId} onChange={e => setGemId(e.target.value)}>{gems.filter(entry => matches(`${entry.name.en} ${localizeText(entry.name, locale)}`) || entry.id === gemId).map(entry => <option key={entry.id} value={entry.id}>{localizeText(entry.name, locale)}</option>)}</select></label>
              <label>{text('宝石等级加成', 'Added gem levels')}<select className={control} value={level} onChange={e => setLevel(Number(e.target.value))}>{[1,2,3].map(value => <option key={value} value={value}>+{value}</option>)}</select></label></>}
        </>}
        {kind === 'Time-Lost' && <>
          <label>{text('范围', 'Radius')}
            <select data-testid="poe2-workshop-radius" className={control} value={radius}
              onChange={e => setRadius(e.target.value as TimeLostRadius)}>
              {timeLostRadii.map((value, index) => <option key={value} value={value}
                disabled={timeLostCounts(value, rolls).P > 2}>{text(['小型', '中型', '大型'][index]!, value)}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-x-3 text-xs text-slate-300">
            <span>{text('前缀', 'Prefixes', '前綴')} {counts.P}/2</span>
            <span>{text('后缀', 'Suffixes', '後綴')} {counts.S}/2</span>
            <span>{text('中型和大型范围占用 1 个前缀', 'Medium and Large use 1 prefix', '中型和大型範圍佔用 1 個前綴')}</span>
          </div>
          <label>{text('搜索词缀', 'Search mods', '搜尋詞綴')} ({options.length})
            <input type="search" data-testid="poe2-workshop-mod-filter" className={control} value={filter}
              placeholder={text('锻造、效果、渎灵…', 'Effect, Desecrated, Small Passive…', '鍛造、效果、瀆靈…')}
              onChange={e => setFilter(e.target.value)} />
          </label>
          {rolls.map((roll, index) => {
            const { mod, value } = roll;
            const others = rolls.filter(other => other !== roll);
            const available = options.filter(option => canAddTimeLostMod(radius, others, option));
            if (!available.includes(mod)) available.push(mod);
            const replace = (next: TimeLostRoll) => setRolls(rolls.map(old => old === roll ? next : old));
            return <div key={mod.id} className="min-w-0 space-y-2 rounded border border-slate-700 p-2 text-sm">
              <label>{text('范围词缀', 'Radius modifier', '範圍詞綴')} #{index + 1}
                <select data-testid={`poe2-workshop-mod-${index}`} className={control} value={mod.id}
                  onChange={e => replace(defaultRoll(available.find(option => option.id === e.target.value)!))}>
                  {available.map(option => <option key={option.id} value={option.id}>{timeLostLabel(option, locale)}</option>)}
                </select>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {mod.min < mod.max && <label className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  {text('数值', 'Roll', '數值')} ({mod.min}–{mod.max})
                  <input data-testid={`poe2-workshop-roll-${index}`} className="w-20 rounded border border-slate-600 bg-slate-950 p-1 text-sm"
                    type="number" min={mod.min} max={mod.max} step={mod.step} value={value}
                    onChange={e => replace({ mod, value: e.currentTarget.value })}
                    onBlur={e => replace({ mod, value: String(clampTimeLostRoll({ mod, value: e.currentTarget.value })) })} />
                </label>}
                <button type="button" className="ml-auto px-2 py-1 text-xs text-rose-200 disabled:opacity-40"
                  disabled={rolls.length === 1} onClick={() => setRolls(others)}>{text('移除', 'Remove')}</button>
              </div>
            </div>;
          })}
          {counts.P + counts.S < 4 && <button type="button" data-testid="poe2-workshop-add-mod"
            className="rounded border border-purple-400/50 p-2 text-sm text-purple-200 disabled:opacity-40"
            disabled={!nextMod} onClick={() => nextMod && setRolls([...rolls, defaultRoll(nextMod)])}>
            {text('+ 添加词缀', '+ Add Mod', '+ 新增詞綴')}
          </button>}
        </>}
        {kind === 'Against the Darkness' && [bonus1, bonus2].map((value, index) => <label key={index}>{text('范围词缀', 'Radius modifier')} #{index + 1}<select className={control} value={value} onChange={e => (index ? setBonus2 : setBonus1)(e.target.value)}>{bonuses.map(line => <option key={line} value={line}>{localizeStatLine(line, locale, 'poe2')}</option>)}</select></label>)}
        {kind !== 'Split Personality' && <div data-testid="poe2-workshop-affected" className="rounded border border-purple-500/25 p-2 text-sm" data-count={affected.length}>
          {text('范围内天赋', 'Passives in radius')}: {affected.length} · {text('核心天赋', 'Notables')}: {notableCountInRadius}<br />
          {text('已分配核心 / 小天赋', 'Allocated notables / small passives')}: {affected.filter(node => node.kind === 'notable' && allocated.has(node.id)).length} / {affected.filter(node => node.kind === 'small' && allocated.has(node.id)).length}
        </div>}
        <div data-testid="poe2-workshop-worker-preview" data-ready={preview !== null} role="status" className="text-sm text-emerald-300">
          {preview ? `DPS ${preview.dps >= 0 ? '+' : ''}${preview.dps.toFixed(2)}% · EHP ${preview.ehp >= 0 ? '+' : ''}${preview.ehp.toFixed(2)}%` : error ? text('计算失败，请重试', 'Calculation failed; try again') : text('正在计算影响…', 'Calculating impact…')}
        </div>
        <button type="button" data-testid="poe2-workshop-equip" disabled={!valid || !preview} onClick={() => {
          socketJewel(socket, { ...item, id: `poe2-workshop-${crypto.randomUUID()}` });
          onClose();
        }}
          className="w-full rounded border border-purple-400/50 bg-purple-500/20 p-3 font-semibold text-purple-100 disabled:opacity-40">{text('制作并镶嵌', 'Create & socket jewel')}</button>
        {onOpenPicker && <button type="button" disabled={!sockets.some(node => node.id === socket)} onClick={() => onOpenPicker(socket)} className="rounded border border-slate-600 p-2 text-sm disabled:opacity-40">{text('其他珠宝 / 管理插槽', 'Other jewels / manage socket')}</button>}
      </div>
    </section>
  </div>;
}
