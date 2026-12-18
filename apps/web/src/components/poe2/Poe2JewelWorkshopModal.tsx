import { getWeaponSetNodeIds } from '@webpob/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Item } from '@webpob/core';
import {
  isHistoricTimelessJewel,
  parseTimelessJewel,
  POE2_SPLIT_PERSONALITY_VARIANTS,
  createPoe2SplitPersonalityItem,
  detectPoe2SplitPersonalityClassId,
  isPoe2SplitPersonalityJewel,
  type Poe2SplitPersonalityClassId,
} from '@webpob/calc';
import { getGemsForGame, getTreeForGame, loadOfficialTimelessJewels } from '@webpob/data';
import { localizeStatLine, localizeText, uiText, toTraditionalZh } from '@webpob/i18n';
import { useWebPobStore } from '../../store/useWebPobStore';
import { calculateBatchInWorker } from '../../workers/calcWorkerClient';
import { resolveJewelRadiusSpec } from '../../utils/jewelRadius';
import { resolveLocalizedBaseName } from '../../utils/itemDisplayName';
import { poe2LimitedJewelKey, socketJewelInBuild } from '../../utils/itemBuildTransition';

const minSeed = 100;
const maxSeed = 8000;
const minAdornedEffect = 13;
const maxAdornedEffect = 127;
const defaultAdornedEffect = 70;

function clampAdornedEffect(raw: number) {
  return Number.isFinite(raw) ? Math.max(minAdornedEffect, Math.min(maxAdornedEffect, Math.trunc(raw))) : defaultAdornedEffect;
}

function clampSeed(raw: number) {
  return Number.isFinite(raw) ? Math.max(minSeed, Math.min(maxSeed, Math.trunc(raw))) : minSeed;
}

export function workshopSeedInput(value: string, update: (value: string) => void) {
  return {
    min: minSeed, max: maxSeed, value,
    onChange: (e: { currentTarget: { value: string } }) => update(e.currentTarget.value),
    onBlur: (e: { currentTarget: { value: string } }) => update(String(clampSeed(Number(e.currentTarget.value)))),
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
export const POE2_TIME_LOST_MODS = [
  "Notable Passive Skills in Radius also grant 2% increased Area of Effect",
  "Small Passive Skills in Radius also grant 2% increased Armour",
  "Small Passive Skills in Radius also grant Break 2% increased Armour",
  "Notable Passive Skills in Radius also grant 8% increased Armour Break Duration",
  "Small Passive Skills in Radius also grant 2% increased Attack Damage",
  "Small Passive Skills in Radius also grant 1% chance to inflict Bleeding on Hit",
  "Notable Passive Skills in Radius also grant 5% increased Bleeding Duration",
  "Notable Passive Skills in Radius also grant 2% increased Block chance",
  "Small Passive Skills in Radius also grant 3% increased Damage against Enemies with Fully Broken Armour",
  "Small Passive Skills in Radius also grant 2% increased Elemental Damage",
  "Small Passive Skills in Radius also grant Empowered Attacks deal 2% increased Damage",
  "Small Passive Skills in Radius also grant 2% increased Fire Damage",
  "Small Passive Skills in Radius also grant Damage Penetrates 2% Fire Resistance",
  "Small Passive Skills in Radius also grant 2% increased Flammability Magnitude",
  "Notable Passive Skills in Radius also grant 5% increased Ignite Magnitude",
  "Notable Passive Skills in Radius also grant 4% increased Skill Effect Duration",
  "Notable Passive Skills in Radius also grant 5% increased Knockback Distance",
  "Notable Passive Skills in Radius also grant 2% of Skill Mana Costs Converted to Life Costs",
  "Small Passive Skills in Radius also grant 2% increased amount of Life Leeched",
  "Notable Passive Skills in Radius also grant 4% increased Life Regeneration rate",
  "Small Passive Skills in Radius also grant 2% increased Damage with Maces",
  "Notable Passive Skills in Radius also grant 9% increased Stun Buildup with Maces",
  "Notable Passive Skills in Radius also grant +1 to Maximum Rage",
  "Small Passive Skills in Radius also grant 2% increased Melee Damage",
  "Notable Passive Skills in Radius also grant Minions have 4% increased Area of Effect",
  "Small Passive Skills in Radius also grant Minions have 2% increased maximum Life",
  "Small Passive Skills in Radius also grant Minions have 2% additional Physical Damage Reduction",
  "Small Passive Skills in Radius also grant 2% increased Global Physical Damage",
  "Notable Passive Skills in Radius also grant Gain 1 Rage on Melee Hit",
  "Notable Passive Skills in Radius also grant Gain 2 Rage when Hit by an Enemy",
  "Notable Passive Skills in Radius also grant 12% increased Armour, Evasion and Energy Shield from Equipped Shield",
  "Notable Passive Skills in Radius also grant 8% increased Stun Buildup",
  "Small Passive Skills in Radius also grant 2% increased Stun Threshold",
  "Notable Passive Skills in Radius also grant 5% increased Magnitude of Bleeding you inflict",
  "Small Passive Skills in Radius also grant 2% increased Thorns damage",
  "Small Passive Skills in Radius also grant 2% increased Totem Damage",
  "Small Passive Skills in Radius also grant 2% increased Totem Life",
  "Small Passive Skills in Radius also grant 2% increased Totem Placement speed",
  "Notable Passive Skills in Radius also grant 5% increased Warcry Cooldown Recovery Rate",
  "Small Passive Skills in Radius also grant 2% increased Damage with Warcries",
  "Small Passive Skills in Radius also grant 2% increased Warcry Speed",
  "Small Passive Skills in Radius also grant 4% chance for Attack Hits to apply Incision",
  "Notable Passive Skills in Radius also grant 10% increased Glory generation for Banner Skills",
  "Small Passive Skills in Radius also grant Banner Skills have 2% increased Area of Effect",
  "Small Passive Skills in Radius also grant Banner Skills have 4% increased Duration",
  "Notable Passive Skills in Radius also grant 10% increased Presence Area of Effect",
  "Notable Passive Skills in Radius also grant 2% increased Skill Speed while Shapeshifted",
  "Small Passive Skills in Radius also grant 2% increased Damage while Shapeshifted",
  "Small Passive Skills in Radius also grant 2% increased Damage with Plant Skills",
  "Small Passive Skills in Radius also grant 2% increased Accuracy Rating",
  "Notable Passive Skills in Radius also grant 5% increased chance to inflict Ailments",
  "Notable Passive Skills in Radius also grant 5% increased Magnitude of Ailments you inflict",
  "Small Passive Skills in Radius also grant 2% increased Elemental Ailment Threshold",
  "Notable Passive Skills in Radius also grant 5% increased Critical Hit Chance for Attacks",
  "Notable Passive Skills in Radius also grant 8% increased Critical Damage Bonus for Attack Damage",
  "Notable Passive Skills in Radius also grant 2% increased Attack Speed",
  "Notable Passive Skills in Radius also grant 4% increased Blind Effect",
  "Small Passive Skills in Radius also grant 1% chance to Blind Enemies on Hit with Attacks",
  "Small Passive Skills in Radius also grant 2% increased Damage with Hits against Rare and Unique Enemies",
  "Small Passive Skills in Radius also grant 2% increased Accuracy Rating with Bows",
  "Small Passive Skills in Radius also grant 2% increased Damage with Bows",
  "Notable Passive Skills in Radius also grant 2% increased Attack Speed with Bows",
  "Notable Passive Skills in Radius also grant Projectiles have 2% chance to Chain an additional time from terrain",
  "Small Passive Skills in Radius also grant 2% increased Charm Effect Duration",
  "Notable Passive Skills in Radius also grant 5% increased Charm Charges gained",
  "Small Passive Skills in Radius also grant 2% increased Damage while you have an active Charm",
  "Notable Passive Skills in Radius also grant 2% increased Cooldown Recovery Rate",
  "Notable Passive Skills in Radius also grant 8% increased Magnitude of Damaging Ailments you inflict with Critical Hits",
  "Small Passive Skills in Radius also grant 2% increased Damage with Crossbows",
  "Notable Passive Skills in Radius also grant 6% increased Crossbow Reload Speed",
  "Notable Passive Skills in Radius also grant 2% increased Attack Speed with Crossbows",
  "Notable Passive Skills in Radius also grant 4% increased Duration of Damaging Ailments on Enemies",
  "Small Passive Skills in Radius also grant 1% chance to Daze on Hit",
  "Notable Passive Skills in Radius also grant Debuffs on you expire 4% faster",
  "Notable Passive Skills in Radius also grant 4% increased Duration of Ignite, Shock and Chill on Enemies",
  "Small Passive Skills in Radius also grant 2% increased Evasion Rating",
  "Notable Passive Skills in Radius also grant Damaging Ailments deal damage 2% faster",
  "Notable Passive Skills in Radius also grant 4% increased Flask Charges gained",
  "Small Passive Skills in Radius also grant 2% increased Flask Effect Duration",
  "Notable Passive Skills in Radius also grant Projectiles have 6% chance for an additional Projectile when Forking",
  "Small Passive Skills in Radius also grant Herald Skills deal 3% increased Damage",
  "Small Passive Skills in Radius also grant 2% increased Life Recovery from Flasks",
  "Notable Passive Skills in Radius also grant 8% increased Life Flask Charges gained",
  "Small Passive Skills in Radius also grant 2% increased Lightning Damage",
  "Small Passive Skills in Radius also grant Damage Penetrates 2% Lightning Resistance",
  "Small Passive Skills in Radius also grant 2% increased Mana Recovery from Flasks",
  "Notable Passive Skills in Radius also grant 8% increased Mana Flask Charges gained",
  "Small Passive Skills in Radius also grant 2% increased amount of Mana Leeched",
  "Small Passive Skills in Radius also grant Mark Skills have 2% increased Use Speed",
  "Small Passive Skills in Radius also grant Mark Skills have 4% increased Skill Effect Duration",
  "Notable Passive Skills in Radius also grant 2% increased Effect of your Mark Skills",
  "Notable Passive Skills in Radius also grant 1% increased Movement Speed",
  "Notable Passive Skills in Radius also grant 8% chance to Pierce an Enemy",
  "Notable Passive Skills in Radius also grant 8% increased Pin Buildup",
  "Small Passive Skills in Radius also grant 1% chance to Poison on Hit",
  "Notable Passive Skills in Radius also grant 5% increased Magnitude of Poison you inflict",
  "Notable Passive Skills in Radius also grant 5% increased Poison Duration",
  "Small Passive Skills in Radius also grant 2% increased Projectile Damage",
  "Notable Passive Skills in Radius also grant 2% increased Projectile Speed",
  "Small Passive Skills in Radius also grant 2% increased Damage with Quarterstaves",
  "Notable Passive Skills in Radius also grant 8% increased Freeze Buildup with Quarterstaves",
  "Notable Passive Skills in Radius also grant 2% increased Attack Speed with Quarterstaves",
  "Notable Passive Skills in Radius also grant 2% increased bonuses gained from Equipped Quiver",
  "Small Passive Skills in Radius also grant 2% increased chance to Shock",
  "Small Passive Skills in Radius also grant 2% increased Shock Duration",
  "Notable Passive Skills in Radius also grant 6% increased Magnitude of Shock you inflict",
  "Notable Passive Skills in Radius also grant 4% reduced Slowing Potency of Debuffs on You",
  "Notable Passive Skills in Radius also grant 2% increased Attack Speed with Spears",
  "Notable Passive Skills in Radius also grant 8% increased Critical Damage Bonus with Spears",
  "Small Passive Skills in Radius also grant 2% increased Damage with Spears",
  "Small Passive Skills in Radius also grant 2% increased Stun Threshold if you haven't been Stunned Recently",
  "Small Passive Skills in Radius also grant 2% increased Projectile Damage if you've dealt a Melee Hit in the past eight seconds",
  "Small Passive Skills in Radius also grant 2% increased Melee Damage if you've dealt a Projectile Attack Hit in the past eight seconds",
  "Small Passive Skills in Radius also grant 2% increased Parry Damage",
  "Notable Passive Skills in Radius also grant 8% increased Parried Debuff Duration",
  "Notable Passive Skills in Radius also grant 10% increased Stun Threshold while Parrying",
  "Small Passive Skills in Radius also grant Companions deal 2% increased Damage",
  "Small Passive Skills in Radius also grant Companions have 2% increased maximum Life",
  "Small Passive Skills in Radius also grant 2% increased Hazard Damage",
  "Notable Passive Skills in Radius also grant 2% increased Cast Speed",
  "Small Passive Skills in Radius also grant 2% increased Chaos Damage",
  "Notable Passive Skills in Radius also grant 9% increased Chill Duration on Enemies",
  "Small Passive Skills in Radius also grant 2% increased Cold Damage",
  "Small Passive Skills in Radius also grant Damage Penetrates 2% Cold Resistance",
  "Small Passive Skills in Radius also grant 2% increased Damage if you have Consumed a Corpse Recently",
  "Notable Passive Skills in Radius also grant 5% increased Critical Hit Chance",
  "Notable Passive Skills in Radius also grant 8% increased Critical Damage Bonus",
  "Notable Passive Skills in Radius also grant 8% increased Critical Spell Damage Bonus",
  "Notable Passive Skills in Radius also grant 4% increased Area of Effect of Curses",
  "Small Passive Skills in Radius also grant 3% increased Curse Duration",
  "Notable Passive Skills in Radius also grant 1% increased Curse Magnitudes",
  "Notable Passive Skills in Radius also grant 1% of Damage is taken from Mana before Life",
  "Notable Passive Skills in Radius also grant Meta Skills gain 3% increased Energy",
  "Small Passive Skills in Radius also grant 2% increased maximum Energy Shield",
  "Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge",
  "Notable Passive Skills in Radius also grant 20% increased Energy Shield from Equipped Focus",
  "Notable Passive Skills in Radius also grant 8% increased Freeze Buildup",
  "Small Passive Skills in Radius also grant 3% increased Freeze Threshold",
  "Notable Passive Skills in Radius also grant Recover 1% of maximum Life on Kill",
  "Notable Passive Skills in Radius also grant 1% of Damage taken Recouped as Life",
  "Notable Passive Skills in Radius also grant Recover 1% of maximum Mana on Kill",
  "Small Passive Skills in Radius also grant 2% increased Mana Regeneration Rate",
  "Notable Passive Skills in Radius also grant Minions have 2% increased Attack and Cast Speed",
  "Small Passive Skills in Radius also grant Minions have +2% to Chaos Resistance",
  "Notable Passive Skills in Radius also grant Minions have 8% increased Critical Hit Chance",
  "Notable Passive Skills in Radius also grant Minions have 9% increased Critical Damage Bonus",
  "Small Passive Skills in Radius also grant Minions deal 2% increased Damage",
  "Small Passive Skills in Radius also grant Minions have +2% to all Elemental Resistances",
  "Notable Passive Skills in Radius also grant Offering Skills have 9% increased Duration",
  "Small Passive Skills in Radius also grant Offerings have 2% increased Maximum Life",
  "Notable Passive Skills in Radius also grant 5% increased Critical Hit Chance for Spells",
  "Small Passive Skills in Radius also grant 2% increased Spell Damage",
  "Small Passive Skills in Radius also grant Gain additional Stun Threshold equal to 2% of maximum Energy Shield",
  "Small Passive Skills in Radius also grant Gain additional Ailment Threshold equal to 2% of maximum Energy Shield",
  "Small Passive Skills in Radius also grant Triggered Spells deal 2% increased Spell Damage",
  "Notable Passive Skills in Radius also grant 4% increased Withered Magnitude"
];
const TIME_LOST_MOD_INDICES: Record<string, number[]> = {"Ruby": [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48], "Emerald": [49, 50, 51, 52, 53, 54, 4, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 9, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 48], "Sapphire": [50, 51, 0, 119, 120, 121, 122, 123, 124, 67, 125, 126, 127, 128, 129, 130, 131, 71, 73, 9, 132, 133, 134, 76, 135, 136, 137, 13, 14, 15, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 100, 103, 104, 105, 150, 151, 152, 153, 154, 155, 45, 46, 47, 48], "Diamond": [49, 50, 51, 52, 0, 1, 2, 3, 53, 54, 4, 55, 5, 6, 56, 57, 7, 58, 59, 60, 61, 119, 62, 63, 64, 65, 120, 121, 122, 123, 66, 124, 67, 125, 126, 127, 68, 69, 70, 128, 129, 130, 131, 8, 71, 72, 73, 74, 9, 10, 132, 133, 134, 75, 76, 11, 12, 77, 78, 135, 79, 136, 137, 80, 13, 14, 15, 16, 17, 81, 82, 18, 138, 139, 19, 83, 84, 20, 21, 85, 86, 87, 140, 141, 88, 89, 90, 22, 23, 24, 142, 143, 144, 145, 146, 25, 26, 147, 91, 148, 149, 27, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 28, 29, 30, 103, 104, 105, 106, 107, 108, 109, 150, 151, 31, 32, 152, 153, 110, 33, 34, 35, 36, 37, 154, 38, 39, 40, 155, 111, 112, 113, 114, 115, 116, 117, 118, 41, 42, 43, 44, 45, 46, 47, 48]};
const timeLostModsForBase = (base: string) => (TIME_LOST_MOD_INDICES[base] ?? []).map(index => POE2_TIME_LOST_MODS[index]!);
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
type Conqueror = { jewel: string; conqueror: string; name: string; stats: string[]; keystoneId: string };
const conquerorZh: Record<string, string> = { Vorana: '沃拉娜', Medved: '梅德伟德', Olroth: '奥尔罗斯', Amanamu: '阿曼纳姆', Kulemak: '库勒马克', Kurgal: '库尔加尔', Tecrod: '特克罗德', Ulaman: '乌拉曼' };
export const POE2_WORKSHOP_KEYSTONE_NAMES: Record<string, { zh: string; zhTw: string }> = {
  kalguur_keystone_1: { zh: '黑镰的训练', zhTw: toTraditionalZh('黑镰训练') },
  kalguur_keystone_2: { zh: '循证的训诫', zhTw: toTraditionalZh('循环教诲') },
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
  const [radius, setRadius] = useState('Small');
  const [ring, setRing] = useState('Large');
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
  const [base, setBase] = useState('Ruby');
  const [adornedEffect, setAdornedEffect] = useState(defaultAdornedEffect);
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
    if (kind === 'Split Personality') return createPoe2SplitPersonalityItem(splitClass, 'poe2-workshop-preview');
    const explicits: string[] = [];
    const radiusLabel =
      kind === 'From Nothing'
        ? 'Small'
        : timeless
          ? 'Very Large'
          : kind === 'Against the Darkness'
            ? 'Small'
            : radius;
    const safeSeed = clampSeed(seed);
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
      explicits.push(`${clampAdornedEffect(adornedEffect)}% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels`);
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
      if (kind === 'Time-Lost' && radius !== 'Small') explicits.push(`Upgrades Radius to ${radius}`);
    }
    if (!timeless && kind !== 'Time-Lost') explicits.unshift(`Limited to: ${kind === 'Grand Spectrum' ? 3 : 1}`);
    const baseName = timeless
      ? 'Timeless Jewel'
      : kind === 'Time-Lost' ? `Time-Lost ${base}` : kind === 'Against the Darkness' ? 'Time-Lost Diamond' : kind === 'Voices' ? 'Sapphire' : kind === 'Grand Spectrum' ? base : 'Diamond';
    const header = kind === 'Controlled Metamorphosis' ? `${ring} Ring` : radiusLabel;
    const corrupted = ['Against the Darkness', 'From Nothing', 'Prism of Belief', 'Voices', 'Megalomaniac', 'Flesh Crucible'].includes(kind);
    const jewelEntry = POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === kind);
    const workshopBaseZh: Record<string, readonly [string, string]> = {
      'Timeless Jewel': ['永恒珠宝', '永恆珠寶'],
      'Time-Lost Diamond': ['失落的宝钻', '失落的寶鑽'],
      'Time-Lost Ruby': ['时迭红玉', '時迭紅玉'],
      'Time-Lost Emerald': ['时迭翡翠', '時迭翠綠'],
      'Time-Lost Sapphire': ['时迭蓝玉', '時迭藍玉'],
      Ruby: ['红玉', '紅玉'],
      Emerald: ['翡翠', '翠綠'],
      Sapphire: ['蓝玉', '藍玉'],
      Diamond: ['宝钻', '寶鑽'],
    };
    const basePair = workshopBaseZh[baseName];
    const baseNameZh = basePair?.[0] ?? resolveLocalizedBaseName(baseName, 'zh-CN', 'poe2');
    const baseNameZhTw = basePair?.[1] ?? resolveLocalizedBaseName(baseName, 'zh-TW', 'poe2');
    return {
      corrupted,
      id: 'poe2-workshop-preview',
      name: kind,
      nameZh: jewelEntry?.[1],
      nameZhTw: jewelEntry?.[2],
      baseName,
      baseNameZh,
      baseNameZhTw,
      rarity: kind === 'Time-Lost' ? 'RARE' : 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits,
      rawText: [`Rarity: ${kind === 'Time-Lost' ? 'Rare' : 'Unique'}`, kind, baseName, '--------',
        ...(['Controlled Metamorphosis', 'Against the Darkness', 'From Nothing', 'Time-Lost', 'Heroic Tragedy', 'Undying Hate'].includes(kind) ? [`Radius: ${header}`] : []), '--------', ...explicits, ...(corrupted ? ['Corrupted'] : [])].join('\n') };
  }, [kind, splitClass, timeless, selected, seed, ring, resists, radius, tree, keystone, gem, level, bonus1, bonus2, base, adornedEffect, voicesCount, notableIds, notableCount, downside, price, heart]);
  const geometry = useMemo(() => resolveJewelRadiusSpec(item, 'poe2', tree, tree.nodes[socket], allocated), [item, tree, socket, allocated]);
  const affected = (geometry?.affectedNodeIds ?? []).map(id => tree.nodes[id]!);
  const seedValid = Number.isInteger(seed) && seed >= minSeed && seed <= maxSeed;
  const valid = (!['Against the Darkness', 'Time-Lost'].includes(kind) || bonus1 !== bonus2) && (kind !== 'Prism of Belief' || !!gem) && (kind !== 'Megalomaniac' || notableIds.slice(0, notableCount).every(id => tree.nodes[id]?.kind === 'notable') && new Set(notableIds.slice(0, notableCount)).size === notableCount) && (kind !== 'Heart of the Well' || new Set(heart).size === 4) && sockets.some(node => node.id === socket) && (!timeless || (!!selected && seedValid && parseTimelessJewel(item, 'poe2') !== null));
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
  const matches = (value: string) => value.toLowerCase().includes(filter.trim().toLowerCase());
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="poe2-workshop-title" data-testid="poe2-jewel-workshop-modal"
      className="max-h-[90dvh] w-full max-w-full overflow-y-auto overflow-x-hidden rounded-xl border border-purple-500/40 bg-[#101421] p-4 text-slate-200 shadow-xl sm:max-w-xl">
      <div className="mb-4 flex items-start justify-between gap-2"><h2 id="poe2-workshop-title" className="font-semibold text-purple-200">{text('PoE 2 特殊珠宝工坊', 'PoE 2 Jewel Workshop')}</h2>
        <button ref={close} type="button" onClick={onClose} aria-label={text('关闭', 'Close')} className="px-2">×</button></div>
      <div className="grid min-w-0 gap-3">
        <label>{text('珠宝', 'Jewel')}<select data-testid="poe2-workshop-kind" className={control} value={kind} onChange={e => { const nextKind = e.target.value; setKind(nextKind); setFilter(''); if (nextKind === 'Grand Spectrum' && base === 'Diamond') setBase('Ruby'); if (nextKind === 'Time-Lost') { setBonus1(timeLostModsForBase(base)[0]!); setBonus2(timeLostModsForBase(base)[1]!); } else { setBonus1(bonuses[0]!); setBonus2(bonuses[2]!); } }}>
          {POE2_WORKSHOP_JEWEL_NAMES.map(([en, zhCn, zhTw]) => <option key={en} value={en}>{locale === 'zh-TW' ? zhTw : text(zhCn, en)}</option>)}</select></label>
        <label>{text('已分配的珠宝插槽', 'Allocated jewel socket')}<select data-testid="poe2-workshop-socket" className={control} value={socket} onChange={e => setSocket(Number(e.target.value))}>
          {!sockets.length && <option value={0}>{text('请先分配一个珠宝插槽', 'Allocate a jewel socket first')}</option>}
          {sockets.map(node => <option key={node.id} value={node.id}>{localizeText(node.name, locale)} #{node.id}</option>)}</select></label>
        {!timeless && kind !== 'Split Personality' && conflictingHistoricSockets.length >= (kind === 'Grand Spectrum' ? 3 : 1) && <p role="status" data-testid="poe2-workshop-limit-conflict" className="rounded border border-amber-500/40 p-2 text-xs text-amber-200">{text(`仅限 ${kind === 'Grand Spectrum' ? 3 : 1} 颗：镶嵌将替换冲突插槽中的珠宝。`, `Limited to: ${kind === 'Grand Spectrum' ? 3 : 1}: socketing will replace a conflicting jewel.`)}</p>}
        {(kind === 'Grand Spectrum' || kind === 'Time-Lost') && <label>{text('珠宝基底', 'Jewel base')}<select className={control} value={base} onChange={e => { const nextBase = e.target.value; setBase(nextBase); if (kind === 'Time-Lost') { setBonus1(timeLostModsForBase(nextBase)[0]!); setBonus2(timeLostModsForBase(nextBase)[1]!); } }}>{POE2_WORKSHOP_JEWEL_BASE_NAMES.slice(0, kind === 'Time-Lost' ? 4 : 3).map(([name, zh, zhTw]) => <option key={name} value={name}>{text(zh, name, zhTw)}</option>)}</select></label>}
        {kind === 'The Adorned' && <label>{text('珠宝效果', 'Jewel effect', '珠寶效果')} {adornedEffect}% (13–127%)<input data-testid="poe2-workshop-adorned-effect" className={control} type="range" min={minAdornedEffect} max={maxAdornedEffect} value={adornedEffect} onChange={e => setAdornedEffect(clampAdornedEffect(Number(e.target.value)))} /></label>}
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
        <pre data-testid="poe2-workshop-item-preview" className="whitespace-pre-wrap break-words rounded bg-slate-950 p-2 text-xs">{item.explicits.map(line => {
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
          <label>{text('征服者 / 替换基石', 'Conqueror / replacement keystone')}<select className={control} value={selected?.conqueror ?? ''} onChange={e => setConqueror(e.target.value)}>
            {choices.map(entry => <option key={entry.conqueror} value={entry.conqueror}>{text(`${conquerorZh[entry.conqueror]} — ${POE2_WORKSHOP_KEYSTONE_NAMES[entry.keystoneId]?.zh}`, `${entry.conqueror} — ${entry.name}`, `${toTraditionalZh(conquerorZh[entry.conqueror]!)} — ${POE2_WORKSHOP_KEYSTONE_NAMES[entry.keystoneId]?.zhTw}`)}</option>)}</select></label>
          <label>{text('种子', 'Seed')}<input type="number" step={1} className={control} {...workshopSeedInput(seedText, setSeedText)} /></label>
          {selected && <div data-testid="poe2-workshop-keystone-preview" className="rounded bg-purple-950/30 p-2 text-sm">{selected.stats.map(line => <p key={line}>{localizeStatLine(line, locale, 'poe2')}</p>)}
            <p>{text('范围内已分配基石替换数量', 'Allocated keystones replaced in radius')}: {affected.filter(node => node.kind === 'keystone' && allocated.has(node.id)).length}</p>
            {affected.filter(node => node.kind === 'keystone').map(node => <p key={node.id}>{localizeText(node.name, locale)} → {text(POE2_WORKSHOP_KEYSTONE_NAMES[selected.keystoneId]!.zh, selected.name, POE2_WORKSHOP_KEYSTONE_NAMES[selected.keystoneId]!.zhTw)}</p>)}
            <p className="mt-2 text-slate-400">{text('预览包含基石替换和已加载数据支持的天赋效果；种子专属天赋词缀受现有数据覆盖限制。', 'Preview includes keystone replacements and passive effects supported by loaded data; seed-specific passive rolls depend on available data coverage.')}</p></div>}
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
        {kind === 'Time-Lost' && <label>{text('范围', 'Radius')}<select className={control} value={radius} onChange={e => setRadius(e.target.value)}>{['Small', 'Medium', 'Large', 'Very Large'].map((value, index) => <option key={value} value={value}>{text(['小型','中型','大型','极大型','巨型'][index]!, value)}</option>)}</select></label>}
        {(kind === 'Against the Darkness' || kind === 'Time-Lost') && [bonus1, bonus2].map((value, index) => <label key={index}>{text('范围词缀', 'Radius modifier')} #{index + 1}<select className={control} value={value} onChange={e => (index ? setBonus2 : setBonus1)(e.target.value)}>{(kind === 'Time-Lost' ? timeLostModsForBase(base) : bonuses).map(line => <option key={line} value={line}>{localizeStatLine(line, locale, 'poe2')}</option>)}</select></label>)}
        {kind !== 'Split Personality' && <div data-testid="poe2-workshop-affected" className="rounded border border-purple-500/25 p-2 text-sm" data-count={affected.length}>
          {text('范围内天赋', 'Passives in radius')}: {affected.length} · {text('核心天赋', 'Notables')}: {affected.filter(node => node.kind === 'notable').length}<br />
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
