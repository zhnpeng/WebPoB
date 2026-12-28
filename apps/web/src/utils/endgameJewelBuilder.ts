import { formatItemToPobText, parseItemText } from '@webpob/codec';
import { isSlotActiveForWeaponSet, POE1_NESTED_EXPANSION_SOCKET_IDS } from '@webpob/core';
import type {
  Build,
  Item,
  Locale,
  LocalizedText,
  PassiveNode,
  PassiveTreeData,
} from '@webpob/core';
import {
  getClassesForGame,
  getGemsForGame,
  getTreeForGame,
  normalizeAscendancyTreeKey,
  POE1_FORBIDDEN_ASCENDANCY_NOTABLES,
} from '@webpob/data';
import {
  allocateAndSocketJewelInBuild,
  normalizeActiveBuildSets,
  resolveReusableSocketJewelId,
  socketJewelInBuild,
} from './itemBuildTransition';
import { isClusterJewelItem } from './poe1/clusterSubgraphLayout';
import { listDiscoverableJewelSockets } from './jewelSocketDiscovery';
import { getPoe1EndgameSessionDraft } from './jewelWorkshopSession';
import { localizeStatLine, toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';
import {
  buildTradeSearchUrlWithPayload,
  type TradeLeague,
  type TradeRealm,
  type TradeStatusOption,
} from './itemDisplayName';

export type WatchersEyeAuraId =
  | 'Hatred'
  | 'Wrath'
  | 'Anger'
  | 'Precision'
  | 'Zealotry'
  | 'Determination'
  | 'Grace'
  | 'Discipline'
  | 'Vitality'
  | 'Clarity'
  | 'Haste'
  | 'Malevolence'
  | 'Pride'
  | 'Purity of Elements'
  | 'Purity of Fire'
  | 'Purity of Ice'
  | 'Purity of Lightning';

export interface WatchersEyeAuraMeta {
  id: WatchersEyeAuraId;
  en: string;
  zhCn: string;
  zhTw: string;
  color: string;
}

export const WATCHERS_EYE_AURA_CATALOG: readonly WatchersEyeAuraMeta[] = [
  { id: 'Hatred', en: 'Hatred', zhCn: '憎恨', zhTw: '憎恨', color: 'text-sky-300 border-sky-500/40 bg-sky-500/10' },
  { id: 'Wrath', en: 'Wrath', zhCn: '雷霆', zhTw: '雷霆', color: 'text-yellow-300 border-yellow-500/40 bg-yellow-500/10' },
  { id: 'Anger', en: 'Anger', zhCn: '愤怒', zhTw: '憤怒', color: 'text-orange-300 border-orange-500/40 bg-orange-500/10' },
  { id: 'Precision', en: 'Precision', zhCn: '精准', zhTw: '精準', color: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' },
  { id: 'Zealotry', en: 'Zealotry', zhCn: '奋锐光环', zhTw: '狂熱', color: 'text-indigo-300 border-indigo-500/40 bg-indigo-500/10' },
  { id: 'Malevolence', en: 'Malevolence', zhCn: '怨毒光环', zhTw: '惡意', color: 'text-purple-300 border-purple-500/40 bg-purple-500/10' },
  { id: 'Pride', en: 'Pride', zhCn: '尊严', zhTw: '驕傲', color: 'text-rose-300 border-rose-500/40 bg-rose-500/10' },
  { id: 'Haste', en: 'Haste', zhCn: '迅捷', zhTw: '迅捷', color: 'text-teal-300 border-teal-500/40 bg-teal-500/10' },
  { id: 'Determination', en: 'Determination', zhCn: '坚定', zhTw: '堅定', color: 'text-amber-300 border-amber-500/40 bg-amber-500/10' },
  { id: 'Grace', en: 'Grace', zhCn: '优雅', zhTw: '優雅', color: 'text-lime-300 border-lime-500/40 bg-lime-500/10' },
  { id: 'Discipline', en: 'Discipline', zhCn: '纪律', zhTw: '紀律', color: 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10' },
  { id: 'Vitality', en: 'Vitality', zhCn: '活力', zhTw: '活力', color: 'text-red-300 border-red-500/40 bg-red-500/10' },
  { id: 'Clarity', en: 'Clarity', zhCn: '清晰', zhTw: '清晰', color: 'text-blue-300 border-blue-500/40 bg-blue-500/10' },
  { id: 'Purity of Elements', en: 'Purity of Elements', zhCn: '元素净化', zhTw: '元素淨化', color: 'text-fuchsia-300 border-fuchsia-500/40 bg-fuchsia-500/10' },
  { id: 'Purity of Fire', en: 'Purity of Fire', zhCn: '火焰净化', zhTw: '火焰淨化', color: 'text-orange-200 border-orange-400/40 bg-orange-500/10' },
  { id: 'Purity of Ice', en: 'Purity of Ice', zhCn: '冰霜净化', zhTw: '冰霜淨化', color: 'text-sky-200 border-sky-400/40 bg-sky-500/10' },
  { id: 'Purity of Lightning', en: 'Purity of Lightning', zhCn: '闪电净化', zhTw: '閃電淨化', color: 'text-yellow-200 border-yellow-400/40 bg-yellow-500/10' },
];

const AURA_META_BY_ID = new Map<WatchersEyeAuraId, WatchersEyeAuraMeta>(
  WATCHERS_EYE_AURA_CATALOG.map((m) => [m.id, m]),
);
const AURA_ID_BY_LOWER = new Map<string, WatchersEyeAuraId>(
  WATCHERS_EYE_AURA_CATALOG.map((m) => [m.id.toLowerCase(), m.id]),
);

export function getAuraLabel(auraId: WatchersEyeAuraId, locale: Locale): string {
  const meta = AURA_META_BY_ID.get(auraId);
  if (!meta) return auraId;
  if (locale === 'en') return meta.en;
  if (locale === 'zh-TW') return meta.zhTw;
  return meta.zhCn;
}

export interface WatchersEyeModEntry {
  id: string;
  aura: WatchersEyeAuraId;
  /** Official Path of Exile 1 `/api/trade/data/stats` stat identifier. */
  tradeStatId: string;
  /** Canonical PoE 1 English modifier line recognized by `@webpob/calc`. */
  modLine: string;
  labelEn: string;
  labelZhCn: string;
  labelZhTw: string;
}

/**
 * Curated endgame Watcher's Eye modifier catalog across all 17 PoE 1 auras (51 iconic mods).
 * Every `tradeStatId` matches GGG's official `/api/trade/data/stats` dictionary, and every
 * `modLine` evaluates directly through `@webpob/calc`'s `parseWatchersEyeCondition`.
 */
export const WATCHERS_EYE_MOD_CATALOG: readonly WatchersEyeModEntry[] = [
  // Hatred
  {
    id: 'hatred_base_crit',
    aura: 'Hatred',
    tradeStatId: 'explicit.stat_2753985507',
    modLine: '+1.8% to Critical Strike Chance while affected by Hatred',
    labelEn: '+1.8% to Base Critical Strike Chance while affected by Hatred',
    labelZhCn: '受到憎恨影响时，+1.8% 基础暴击率',
    labelZhTw: '受到憎恨影響時，+1.8% 基礎暴擊率',
  },
  {
    id: 'hatred_cold_pen',
    aura: 'Hatred',
    tradeStatId: 'explicit.stat_1222888897',
    modLine: 'Damage Penetrates 15% Cold Resistance while affected by Hatred',
    labelEn: 'Damage Penetrates 15% Cold Resistance while affected by Hatred',
    labelZhCn: '受到憎恨影响时，伤害穿透 15% 冰霜抗性',
    labelZhTw: '受到憎恨影響時，傷害穿透 15% 冰冷抗性',
  },
  {
    id: 'hatred_phys_to_cold',
    aura: 'Hatred',
    tradeStatId: 'explicit.stat_664849247',
    modLine: '40% of Physical Damage Converted to Cold Damage while affected by Hatred',
    labelEn: '40% of Physical Damage Converted to Cold Damage while affected by Hatred',
    labelZhCn: '受到憎恨影响时，40% 物理伤害转换为冰霜伤害',
    labelZhTw: '受到憎恨影響時，40% 物理傷害轉換為冰冷傷害',
  },

  // Wrath
  {
    id: 'wrath_light_pen',
    aura: 'Wrath',
    tradeStatId: 'explicit.stat_1077131949',
    modLine: 'Damage Penetrates 15% Lightning Resistance while affected by Wrath',
    labelEn: 'Damage Penetrates 15% Lightning Resistance while affected by Wrath',
    labelZhCn: '受到雷霆影响时，伤害穿透 15% 闪电抗性',
    labelZhTw: '受到雷霆影響時，傷害穿透 15% 閃電抗性',
  },
  {
    id: 'wrath_crit_chance',
    aura: 'Wrath',
    tradeStatId: 'explicit.stat_3357049845',
    modLine: '100% increased Critical Strike Chance while affected by Wrath',
    labelEn: '100% increased Critical Strike Chance while affected by Wrath',
    labelZhCn: '受到雷霆影响时，暴击率提高 100%',
    labelZhTw: '受到雷霆影響時，增加 100% 暴擊率',
  },
  {
    id: 'wrath_phys_extra_light',
    aura: 'Wrath',
    tradeStatId: 'explicit.stat_2255914633',
    modLine: 'Gain 25% of Physical Damage as Extra Lightning Damage while affected by Wrath',
    labelEn: 'Gain 25% of Physical Damage as Extra Lightning Damage while affected by Wrath',
    labelZhCn: '受到雷霆影响时，获得 25% 物理伤害的额外闪电伤害',
    labelZhTw: '受到雷霆影響時，獲得 25% 物理傷害的額外閃電傷害',
  },

  // Anger
  {
    id: 'anger_crit_multi',
    aura: 'Anger',
    tradeStatId: 'explicit.stat_3627458291',
    modLine: '+50% to Critical Strike Multiplier while affected by Anger',
    labelEn: '+50% to Critical Strike Multiplier while affected by Anger',
    labelZhCn: '受到愤怒影响时，+50% 暴击伤害加成',
    labelZhTw: '受到憤怒影響時，+50% 暴擊加成',
  },
  {
    id: 'anger_fire_pen',
    aura: 'Anger',
    tradeStatId: 'explicit.stat_3111519953',
    modLine: 'Damage Penetrates 15% Fire Resistance while affected by Anger',
    labelEn: 'Damage Penetrates 15% Fire Resistance while affected by Anger',
    labelZhCn: '受到愤怒影响时，伤害穿透 15% 火焰抗性',
    labelZhTw: '受到憤怒影響時，傷害穿透 15% 火焰抗性',
  },
  {
    id: 'anger_phys_extra_fire',
    aura: 'Anger',
    tradeStatId: 'explicit.stat_4245204226',
    modLine: 'Gain 25% of Physical Damage as Extra Fire Damage while affected by Anger',
    labelEn: 'Gain 25% of Physical Damage as Extra Fire Damage while affected by Anger',
    labelZhCn: '受到愤怒影响时，获得 25% 物理伤害的额外火焰伤害',
    labelZhTw: '受到憤怒影響時，獲得 25% 物理傷害的額外火焰傷害',
  },

  // Precision
  {
    id: 'precision_crit_multi',
    aura: 'Precision',
    tradeStatId: 'explicit.stat_1817023621',
    modLine: '+30% to Critical Strike Multiplier while affected by Precision',
    labelEn: '+30% to Critical Strike Multiplier while affected by Precision',
    labelZhCn: '受到精准影响时，+30% 暴击伤害加成',
    labelZhTw: '受到精準影響時，+30% 暴擊加成',
  },
  {
    id: 'precision_attack_speed',
    aura: 'Precision',
    tradeStatId: 'explicit.stat_3375743050',
    modLine: '15% increased Attack Speed while affected by Precision',
    labelEn: '15% increased Attack Speed while affected by Precision',
    labelZhCn: '受到精准影响时，攻击速度提高 15%',
    labelZhTw: '受到精準影響時，增加 15% 攻擊速度',
  },
  {
    id: 'precision_attack_dmg',
    aura: 'Precision',
    tradeStatId: 'explicit.stat_2048747572',
    modLine: '60% increased Attack Damage while affected by Precision',
    labelEn: '60% increased Attack Damage while affected by Precision',
    labelZhCn: '受到精准影响时，攻击伤害提高 60%',
    labelZhTw: '受到精準影響時，增加 60% 攻擊傷害',
  },

  // Zealotry
  {
    id: 'zealotry_crit_pen',
    aura: 'Zealotry',
    tradeStatId: 'explicit.stat_2091518682',
    modLine: 'Critical Strikes Penetrate 10% of Enemy Elemental Resistances while affected by Zealotry',
    labelEn: 'Critical Strikes Penetrate 10% of Enemy Elemental Resistances while affected by Zealotry',
    labelZhCn: '受到奋锐光环影响时，暴击穿透敌人 10% 元素抗性',
    labelZhTw: '受到狂熱影響時，暴擊穿透敵人 10% 元素抗性',
  },
  {
    id: 'zealotry_cast_speed',
    aura: 'Zealotry',
    tradeStatId: 'explicit.stat_2444534954',
    modLine: '15% increased Cast Speed while affected by Zealotry',
    labelEn: '15% increased Cast Speed while affected by Zealotry',
    labelZhCn: '受到奋锐光环影响时，施法速度提高 15%',
    labelZhTw: '受到狂熱影響時，增加 15% 施放速度',
  },
  {
    id: 'zealotry_cons_ground_crit',
    aura: 'Zealotry',
    tradeStatId: 'explicit.stat_214835567',
    modLine: '120% increased Critical Strike Chance against Enemies on Consecrated Ground while affected by Zealotry',
    labelEn: '120% increased Crit Chance against Enemies on Consecrated Ground while affected by Zealotry',
    labelZhCn: '受到奋锐光环影响时，对奉献地面上的敌人暴击率提高 120%',
    labelZhTw: '受到狂熱影響時，對奉獻地面上的敵人增加 120% 暴擊率',
  },

  // Malevolence
  {
    id: 'malevolence_dot_multi',
    aura: 'Malevolence',
    tradeStatId: 'explicit.stat_2736708072',
    modLine: '+22% to Damage over Time Multiplier while affected by Malevolence',
    labelEn: '+22% to Damage over Time Multiplier while affected by Malevolence',
    labelZhCn: '受到怨毒光环影响时，+22% 持续伤害加成',
    labelZhTw: '受到惡意影響時，+22% 持續傷害加成',
  },
  {
    id: 'malevolence_ailment_faster',
    aura: 'Malevolence',
    tradeStatId: 'explicit.stat_3468843137',
    modLine: 'Damaging Ailments you inflict deal Damage 15% Faster while affected by Malevolence',
    labelEn: 'Damaging Ailments you inflict deal Damage 15% Faster while affected by Malevolence',
    labelZhCn: '受到怨毒光环影响时，造成的伤害性异常状态生效加快 15%',
    labelZhTw: '受到惡意影響時，造成的傷害型異常狀態生效加快 15%',
  },
  {
    id: 'malevolence_recovery_rate',
    aura: 'Malevolence',
    tradeStatId: 'explicit.stat_3643449791',
    modLine: '12% increased Recovery rate of Life and Energy Shield while affected by Malevolence',
    labelEn: '12% increased Recovery rate of Life and Energy Shield while affected by Malevolence',
    labelZhCn: '受到怨毒光环影响时，生命与能量护盾回复率提高 12%',
    labelZhTw: '受到惡意影響時，增加 12% 生命與能量護盾回復率',
  },

  // Pride
  {
    id: 'pride_double_damage',
    aura: 'Pride',
    tradeStatId: 'explicit.stat_3371719014',
    modLine: '12% chance to deal Double Damage while using Pride',
    labelEn: '12% chance to deal Double Damage while using Pride',
    labelZhCn: '使用尊严时，12% 几率造成双倍伤害',
    labelZhTw: '使用驕傲時，12% 機率造成兩倍傷害',
  },
  {
    id: 'pride_impale_hits',
    aura: 'Pride',
    tradeStatId: 'explicit.stat_1011863394',
    modLine: 'Impales you inflict last 2 additional Hits while using Pride',
    labelEn: 'Impales you inflict last 2 additional Hits while using Pride',
    labelZhCn: '使用尊严时，造成的穿刺持续额外 2 次击中',
    labelZhTw: '使用驕傲時，造成的穿刺持續額外 2 次擊中',
  },
  {
    id: 'pride_phys_dmg',
    aura: 'Pride',
    tradeStatId: 'explicit.stat_576528026',
    modLine: '60% increased Physical Damage while using Pride',
    labelEn: '60% increased Physical Damage while using Pride',
    labelZhCn: '使用尊严时，物理伤害提高 60%',
    labelZhTw: '使用驕傲時，增加 60% 物理傷害',
  },

  // Haste
  {
    id: 'haste_suppress',
    aura: 'Haste',
    tradeStatId: 'explicit.stat_2170859717',
    modLine: '+15% chance to Suppress Spell Damage while affected by Haste',
    labelEn: '+15% chance to Suppress Spell Damage while affected by Haste',
    labelZhCn: '受到迅捷影响时，+15% 法术伤害压制率',
    labelZhTw: '受到迅捷影響時，+15% 法術壓抑率',
  },
  {
    id: 'haste_phasing',
    aura: 'Haste',
    tradeStatId: 'explicit.stat_1346311588',
    modLine: 'You have Phasing while affected by Haste',
    labelEn: 'You have Phasing while affected by Haste',
    labelZhCn: '受到迅捷影响时，获得迷踪状态',
    labelZhTw: '受到迅捷影響時，獲得迷蹤狀態',
  },
  {
    id: 'haste_unaffected_temp_chains',
    aura: 'Haste',
    tradeStatId: 'explicit.stat_2806391472',
    modLine: 'Unaffected by Temporal Chains while affected by Haste',
    labelEn: 'Unaffected by Temporal Chains while affected by Haste',
    labelZhCn: '受到迅捷影响时，不受时空锁链影响',
    labelZhTw: '受到迅捷影響時，不受時空鎖鍊影響',
  },

  // Determination
  {
    id: 'determination_pdr',
    aura: 'Determination',
    tradeStatId: 'explicit.stat_1873457881',
    modLine: '8% additional Physical Damage Reduction while affected by Determination',
    labelEn: '8% additional Physical Damage Reduction while affected by Determination',
    labelZhCn: '受到坚定影响时，获得 8% 额外物理伤害减免',
    labelZhTw: '受到堅定影響時，獲得 8% 額外物理傷害減免',
  },
  {
    id: 'determination_armour',
    aura: 'Determination',
    tradeStatId: 'explicit.stat_3742808908',
    modLine: '+1000 to Armour while affected by Determination',
    labelEn: '+1000 to Armour while affected by Determination',
    labelZhCn: '受到坚定影响时，+1000 护甲',
    labelZhTw: '受到堅定影響時，+1000 護甲',
  },
  {
    id: 'determination_block',
    aura: 'Determination',
    tradeStatId: 'explicit.stat_3692646597',
    modLine: '+8% Chance to Block Attack Damage while affected by Determination',
    labelEn: '+8% Chance to Block Attack Damage while affected by Determination',
    labelZhCn: '受到坚定影响时，+8% 攻击伤害格挡率',
    labelZhTw: '受到堅定影響時，+8% 攻擊傷害格擋率',
  },

  // Grace
  {
    id: 'grace_suppress',
    aura: 'Grace',
    tradeStatId: 'explicit.stat_4071658793',
    modLine: '+15% chance to Suppress Spell Damage while affected by Grace',
    labelEn: '+15% chance to Suppress Spell Damage while affected by Grace',
    labelZhCn: '受到优雅影响时，+15% 法术伤害压制率',
    labelZhTw: '受到優雅影響時，+15% 法術壓抑率',
  },
  {
    id: 'grace_evade',
    aura: 'Grace',
    tradeStatId: 'explicit.stat_969576725',
    modLine: '+8% chance to Evade Attack Hits while affected by Grace',
    labelEn: '+8% chance to Evade Attack Hits while affected by Grace',
    labelZhCn: '受到优雅影响时，+8% 闪避攻击击中几率',
    labelZhTw: '受到優雅影響時，+8% 閃避攻擊擊中機率',
  },
  {
    id: 'grace_move_speed',
    aura: 'Grace',
    tradeStatId: 'explicit.stat_3329402420',
    modLine: '15% increased Movement Speed while affected by Grace',
    labelEn: '15% increased Movement Speed while affected by Grace',
    labelZhCn: '受到优雅影响时，移动速度提高 15%',
    labelZhTw: '受到優雅影響時，增加 15% 移動速度',
  },

  // Discipline
  {
    id: 'discipline_spell_block',
    aura: 'Discipline',
    tradeStatId: 'explicit.stat_1313498929',
    modLine: '+8% Chance to Block Spell Damage while affected by Discipline',
    labelEn: '+8% Chance to Block Spell Damage while affected by Discipline',
    labelZhCn: '受到纪律影响时，+8% 法术伤害格挡率',
    labelZhTw: '受到紀律影響時，+8% 法術傷害格擋率',
  },
  {
    id: 'discipline_es_recovery',
    aura: 'Discipline',
    tradeStatId: 'explicit.stat_80470845',
    modLine: '15% increased Energy Shield Recovery Rate while affected by Discipline',
    labelEn: '15% increased Energy Shield Recovery Rate while affected by Discipline',
    labelZhCn: '受到纪律影响时，能量护盾回复速度提高 15%',
    labelZhTw: '受到紀律影響時，增加 15% 能量護盾回復速度',
  },
  {
    id: 'discipline_es_regen',
    aura: 'Discipline',
    tradeStatId: 'explicit.stat_991194404',
    modLine: 'Regenerate 2.5% of Energy Shield per Second while affected by Discipline',
    labelEn: 'Regenerate 2.5% of Energy Shield per Second while affected by Discipline',
    labelZhCn: '受到纪律影响时，每秒再生 2.5% 能量护盾',
    labelZhTw: '受到紀律影響時，每秒再生 2.5% 能量護盾',
  },

  // Vitality
  {
    id: 'vitality_life_recovery',
    aura: 'Vitality',
    tradeStatId: 'explicit.stat_2690790844',
    modLine: '15% increased Life Recovery Rate while affected by Vitality',
    labelEn: '15% increased Life Recovery Rate while affected by Vitality',
    labelZhCn: '受到活力影响时，生命回复速度提高 15%',
    labelZhTw: '受到活力影響時，增加 15% 生命回復速度',
  },
  {
    id: 'vitality_life_leech',
    aura: 'Vitality',
    tradeStatId: 'explicit.stat_3656959867',
    modLine: '1.2% of Damage leeched as Life while affected by Vitality',
    labelEn: '1.2% of Damage leeched as Life while affected by Vitality',
    labelZhCn: '受到活力影响时，1.2% 伤害转化为生命偷取',
    labelZhTw: '受到活力影響時，1.2% 傷害轉化為生命偷取',
  },
  {
    id: 'vitality_life_regen_pct',
    aura: 'Vitality',
    tradeStatId: 'explicit.stat_1165583295',
    modLine: 'Regenerate 1.5% of Life per second while affected by Vitality',
    labelEn: 'Regenerate 1.5% of Life per second while affected by Vitality',
    labelZhCn: '受到活力影响时，每秒再生 1.5% 生命',
    labelZhTw: '受到活力影響時，每秒再生 1.5% 生命',
  },

  // Clarity
  {
    id: 'clarity_mana_as_es',
    aura: 'Clarity',
    tradeStatId: 'explicit.stat_2831391506',
    modLine: 'Gain 10% of Maximum Mana as Extra Maximum Energy Shield while affected by Clarity',
    labelEn: 'Gain 10% of Maximum Mana as Extra Maximum Energy Shield while affected by Clarity',
    labelZhCn: '受到清晰影响时，获得等同最大魔力 10% 的额外最大能量护盾',
    labelZhTw: '受到清晰影響時，獲得等同最大魔力 10% 的額外最大能量護盾',
  },
  {
    id: 'clarity_mom',
    aura: 'Clarity',
    tradeStatId: 'explicit.stat_2383304564',
    modLine: '10% of Damage taken from Mana before Life while affected by Clarity',
    labelEn: '10% of Damage taken from Mana before Life while affected by Clarity',
    labelZhCn: '受到清晰影响时，承受伤害的 10% 优先从魔力扣除',
    labelZhTw: '受到清晰影響時，承受傷害的 10% 優先從魔力扣除',
  },
  {
    id: 'clarity_mana_cost',
    aura: 'Clarity',
    tradeStatId: 'explicit.stat_2445618239',
    modLine: '-10 to Total Mana Cost of Skills while affected by Clarity',
    labelEn: '-10 to Total Mana Cost of Skills while affected by Clarity',
    labelZhCn: '受到清晰影响时，技能总魔力消耗 -10',
    labelZhTw: '受到清晰影響時，技能總魔力消耗 -10',
  },

  // Purity of Elements
  {
    id: 'purity_elements_chaos_res',
    aura: 'Purity of Elements',
    tradeStatId: 'explicit.stat_1138813382',
    modLine: '+50% to Chaos Resistance while affected by Purity of Elements',
    labelEn: '+50% to Chaos Resistance while affected by Purity of Elements',
    labelZhCn: '受到元素净化影响时，+50% 混沌抗性',
    labelZhTw: '受到元素淨化影響時，+50% 混沌抗性',
  },
  {
    id: 'purity_elements_max_ele_res',
    aura: 'Purity of Elements',
    tradeStatId: 'explicit.stat_3234824465',
    modLine: '+1% to all maximum Elemental Resistances while affected by Purity of Elements',
    labelEn: '+1% to all maximum Elemental Resistances while affected by Purity of Elements',
    labelZhCn: '受到元素净化影响时，+1% 所有最大元素抗性',
    labelZhTw: '受到元素淨化影響時，+1% 所有最大元素抗性',
  },
  {
    id: 'purity_elements_phys_as_fire',
    aura: 'Purity of Elements',
    tradeStatId: 'explicit.stat_1722775216',
    modLine: '12% of Physical Damage from Hits taken as Fire Damage while affected by Purity of Elements',
    labelEn: '12% of Physical Damage from Hits taken as Fire Damage while affected by Purity of Elements',
    labelZhCn: '受到元素净化影响时，12% 击中物理承伤视为火焰伤害',
    labelZhTw: '受到元素淨化影響時，12% 擊中物理承傷視為火焰傷害',
  },

  // Purity of Fire
  {
    id: 'purity_fire_phys_as_fire',
    aura: 'Purity of Fire',
    tradeStatId: 'explicit.stat_1798459983',
    modLine: '20% of Physical Damage from Hits taken as Fire Damage while affected by Purity of Fire',
    labelEn: '20% of Physical Damage from Hits taken as Fire Damage while affected by Purity of Fire',
    labelZhCn: '受到火焰净化影响时，20% 击中物理承伤视为火焰伤害',
    labelZhTw: '受到火焰淨化影響時，20% 擊中物理承傷視為火焰傷害',
  },
  {
    id: 'purity_fire_cold_light_as_fire',
    aura: 'Purity of Fire',
    tradeStatId: 'explicit.stat_1723738042',
    modLine: '20% of Cold and Lightning Damage taken as Fire Damage while affected by Purity of Fire',
    labelEn: '20% of Cold and Lightning Damage taken as Fire Damage while affected by Purity of Fire',
    labelZhCn: '受到火焰净化影响时，20% 冰霜和闪电承伤视为火焰伤害',
    labelZhTw: '受到火焰淨化影響時，20% 冰冷和閃電承傷視為火焰傷害',
  },
  {
    id: 'purity_fire_ignite_immune',
    aura: 'Purity of Fire',
    tradeStatId: 'explicit.stat_371612541',
    modLine: 'Immune to Ignite while affected by Purity of Fire',
    labelEn: 'Immune to Ignite while affected by Purity of Fire',
    labelZhCn: '受到火焰净化影响时，免疫点燃',
    labelZhTw: '受到火焰淨化影響時，免疫點燃',
  },

  // Purity of Ice
  {
    id: 'purity_ice_phys_as_cold',
    aura: 'Purity of Ice',
    tradeStatId: 'explicit.stat_1779027621',
    modLine: '20% of Physical Damage from Hits taken as Cold Damage while affected by Purity of Ice',
    labelEn: '20% of Physical Damage from Hits taken as Cold Damage while affected by Purity of Ice',
    labelZhCn: '受到冰霜净化影响时，20% 击中物理承伤视为冰霜伤害',
    labelZhTw: '受到冰霜淨化影響時，20% 擊中物理承傷視為冰冷傷害',
  },
  {
    id: 'purity_ice_fire_light_as_cold',
    aura: 'Purity of Ice',
    tradeStatId: 'explicit.stat_2189467271',
    modLine: '20% of Fire and Lightning Damage taken as Cold Damage while affected by Purity of Ice',
    labelEn: '20% of Fire and Lightning Damage taken as Cold Damage while affected by Purity of Ice',
    labelZhCn: '受到冰霜净化影响时，20% 火焰和闪电承伤视为冰霜伤害',
    labelZhTw: '受到冰霜淨化影響時，20% 火焰和閃電承傷視為冰冷傷害',
  },
  {
    id: 'purity_ice_freeze_immune',
    aura: 'Purity of Ice',
    tradeStatId: 'explicit.stat_2720072724',
    modLine: 'Immune to Freeze while affected by Purity of Ice',
    labelEn: 'Immune to Freeze while affected by Purity of Ice',
    labelZhCn: '受到冰霜净化影响时，免疫冰冻',
    labelZhTw: '受到冰霜淨化影響時，免疫冰凍',
  },

  // Purity of Lightning
  {
    id: 'purity_lightning_phys_as_light',
    aura: 'Purity of Lightning',
    tradeStatId: 'explicit.stat_254131992',
    modLine: '20% of Physical Damage from Hits taken as Lightning Damage while affected by Purity of Lightning',
    labelEn: '20% of Physical Damage from Hits taken as Lightning Damage while affected by Purity of Lightning',
    labelZhCn: '受到闪电净化影响时，20% 击中物理承伤视为闪电伤害',
    labelZhTw: '受到閃電淨化影響時，20% 擊中物理承傷視為閃電傷害',
  },
  {
    id: 'purity_lightning_fire_cold_as_light',
    aura: 'Purity of Lightning',
    tradeStatId: 'explicit.stat_3953667743',
    modLine: '20% of Fire and Cold Damage taken as Lightning Damage while affected by Purity of Lightning',
    labelEn: '20% of Fire and Cold Damage taken as Lightning Damage while affected by Purity of Lightning',
    labelZhCn: '受到闪电净化影响时，20% 火焰和冰霜承伤视为闪电伤害',
    labelZhTw: '受到閃電淨化影響時，20% 火焰和冰冷承傷視為閃電傷害',
  },
  {
    id: 'purity_lightning_shock_immune',
    aura: 'Purity of Lightning',
    tradeStatId: 'explicit.stat_281949611',
    modLine: 'Immune to Shock while affected by Purity of Lightning',
    labelEn: 'Immune to Shock while affected by Purity of Lightning',
    labelZhCn: '受到闪电净化影响时，免疫感电',
    labelZhTw: '受到閃電淨化影響時，免疫感電',
  },
];

const WE_MOD_BY_ID = new Map(WATCHERS_EYE_MOD_CATALOG.map((m) => [m.id, m]));

export function getWatchersEyeModLabel(mod: WatchersEyeModEntry, locale: Locale): string {
  if (locale === 'en') return mod.labelEn;
  if (locale === 'zh-TW') return mod.labelZhTw;
  return mod.labelZhCn;
}

/**
 * Detects active PoE 1 Watcher's Eye auras affecting the player on `build`
 * (including Vaal aura base skills when `enableGlobal1 !== false`, item-granted
 * `Grants Level X <Aura> Skill`, and `AffectedBy<Aura>` custom modifiers, while
 * excluding auras linked to enabled `Generosity` / `Awakened Generosity`).
 */
export function detectActiveWatchersEyeAuras(build: Build): WatchersEyeAuraId[] {
  if (build.game !== 'poe1') return [];
  const gemDefs = getGemsForGame('poe1');
  const gemById = new Map(gemDefs.map((g) => [g.id, g]));
  const gemByAlt = new Map(
    gemDefs.flatMap((g) => (g.altIds ?? []).map((alt) => [alt.toLowerCase(), g] as const)),
  );

  const found = new Set<WatchersEyeAuraId>();

  const resolveAuraName = (rawName: string): WatchersEyeAuraId | undefined => {
    const cleaned = rawName
      .trim()
      .replace(/^Vaal\s+Impurity\s+of\s+/i, 'Purity of ')
      .replace(/^Vaal\s+/i, '')
      .trim()
      .toLowerCase();
    return AURA_ID_BY_LOWER.get(cleaned);
  };

  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    if (!isSlotActiveForWeaponSet(grp.slot, build.activeWeaponSet, build.game)) {
      continue;
    }
    const hasGenerosity = grp.gems.some((gm) => {
      if (!gm.enabled) return false;
      const def = gemById.get(gm.gemId) ?? gemByAlt.get(gm.gemId.toLowerCase());
      const nm = (def?.name.en ?? gm.nameSpec ?? '').trim().toLowerCase();
      return nm === 'generosity' || nm === 'awakened generosity';
    });
    if (hasGenerosity) continue;

    for (const gm of grp.gems) {
      if (!gm.enabled || gm.enableGlobal1 === false) continue;
      const def =
        gemById.get(gm.gemId) ??
        gemByAlt.get(gm.gemId.toLowerCase()) ??
        (gm.nameSpec ? gemDefs.find((d) => d.name.en === gm.nameSpec) : undefined);
      const candidates = [def?.name.en, gm.nameSpec, gm.gemId.replace(/^poe1_/, '')].filter(
        (x): x is string => Boolean(x),
      );
      for (const cand of candidates) {
        const direct = resolveAuraName(cand);
        if (direct) {
          found.add(direct);
          break;
        }
        // Handle compact gemId like "purityofelements"
        for (const meta of WATCHERS_EYE_AURA_CATALOG) {
          if (meta.id.toLowerCase().replace(/\s+/g, '') === cand.toLowerCase().replace(/^vaal/, '')) {
            found.add(meta.id);
            break;
          }
        }
      }
    }
  }

  // Item-granted `Grants Level X <Aura> Skill`
  for (const [slot, itemId] of Object.entries(build.equipped)) {
    if (!isSlotActiveForWeaponSet(slot, build.activeWeaponSet, build.game)) continue;
    const item = itemId ? build.items[itemId] : undefined;
    if (!item) continue;
    for (const line of [...item.implicits, ...item.explicits]) {
      const m = line.match(/^Grants Level \d+ (.+?) Skill$/i);
      if (m) {
        const aura = resolveAuraName(m[1]!);
        if (aura) found.add(aura);
      }
    }
  }

  // Custom modifier overrides
  if (build.config.customMods) {
    for (const meta of WATCHERS_EYE_AURA_CATALOG) {
      const token = meta.id.replace(/\s+/g, '');
      if (new RegExp(`AffectedBy${token}\\b`, 'i').test(build.config.customMods)) {
        found.add(meta.id);
      }
    }
  }

  return WATCHERS_EYE_AURA_CATALOG.filter((m) => found.has(m.id)).map((m) => m.id);
}

export function filterWatchersEyeMods(options: {
  auraFilter?: WatchersEyeAuraId | 'ALL';
  matchActiveOnly?: boolean;
  activeAuras?: readonly WatchersEyeAuraId[];
  searchQuery?: string;
}): WatchersEyeModEntry[] {
  const auraFilter = options.auraFilter ?? 'ALL';
  const matchActiveOnly = Boolean(options.matchActiveOnly);
  const activeSet = new Set(options.activeAuras ?? []);
  const q = (options.searchQuery ?? '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  return WATCHERS_EYE_MOD_CATALOG.filter((mod) => {
    if (auraFilter !== 'ALL' && mod.aura !== auraFilter) return false;
    if (matchActiveOnly && !activeSet.has(mod.aura)) return false;
    if (tokens.length > 0) {
      const meta = AURA_META_BY_ID.get(mod.aura);
      const rawHay = `${mod.aura} ${meta?.zhCn ?? ''} ${meta?.zhTw ?? ''} ${mod.labelEn} ${mod.labelZhCn} ${mod.labelZhTw} ${mod.modLine}`;
      const hay = `${rawHay} ${toSimplifiedZh(rawHay)} ${toTraditionalZh(rawHay)}`.toLowerCase();
      if (
        !tokens.every(
          (tok) =>
            hay.includes(tok) ||
            hay.includes(toSimplifiedZh(tok)) ||
            hay.includes(toTraditionalZh(tok)),
        )
      ) {
        return false;
      }
    }
    return true;
  });
}

function endgameJewelKind(item: Item | undefined | null) {
  if (!item) return null;
  for (const name of [item.name, item.nameZh, item.nameZhTw]) {
    if (!name) continue;
    if (/^(?:Watcher['’]s Eye|守望之眼|看守之眼)$/i.test(name.trim())) return 'watchers';
    if (/^(?:Forbidden Flame|禁[断斷]之火)$/i.test(name.trim())) return 'flame';
    if (/^(?:Forbidden Flesh|禁[断斷]之肉)$/i.test(name.trim())) return 'flesh';
  }
  return null;
}

function itemAtSocket(build: Build, nodeId: number) {
  const id = build.tree.socketedJewels?.[nodeId];
  return id ? build.items[id] : undefined;
}

export function watchersEyeAtSocket(build: Build, nodeId: number) {
  const item = itemAtSocket(build, nodeId);
  return endgameJewelKind(item) === 'watchers' ? item : undefined;
}

function explicitLines(item: Item): string[] {
  const source = item.explicits.length ? item.explicits : [item.rawText ?? ''];
  return source.flatMap(line => line.split(/\r?\n/)).map(line => line.replace(/\{[^}]*\}/g, '').trim());
}

function watcherTemplate(line: string): string {
  return line.toLowerCase().replace(/\{[^}]*\}/g, '')
    .replace(/while using /g, 'while affected by ')
    .replace(/[+-]?(?:\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)|\d+(?:\.\d+)?|#)/g, '#')
    .replace(/[\s，,。]+|\.$/g, '');
}

const watcherModByTemplate = new Map(WATCHERS_EYE_MOD_CATALOG.flatMap(mod =>
  [mod.modLine, mod.labelEn, mod.labelZhCn, mod.labelZhTw].map(line => [watcherTemplate(line), mod.id] as const)));

function classifyWatchersEyeLines(item: Item) {
  const lines = item.explicits.length || !item.rawText
    ? item.explicits
    : parseItemText(item.rawText, item.id, 'poe1')?.explicits ?? [];
  const rolled = new Map<string, string>();
  const base: string[] = [];
  const unrecognizedLines: string[] = [];
  for (const line of lines.flatMap(text => text.split(/\r?\n/))) {
    if (!line.trim()) continue;
    // Match the catalog first because Clarity also mentions maximum Mana and Energy Shield.
    const modId = watcherModByTemplate.get(watcherTemplate(line));
    if (modId) rolled.set(modId, line);
    else if (/\bmaximum (?:Energy Shield|Life|Mana)\b|最大(?:能量[护護]盾|生命|魔力)/i.test(line)
      && !/while (?:affected by|using) |受到.+影[响響][时時]|使用.+[时時]/i.test(line)) base.push(line);
    else unrecognizedLines.push(line);
  }
  return { rolled, base, unrecognizedLines };
}

export function detectEquippedWatchersEyeState(item: Item | undefined | null) {
  if (!item || endgameJewelKind(item) !== 'watchers') return null;
  const { rolled, unrecognizedLines } = classifyWatchersEyeLines(item);
  return { modIds: [...rolled.keys()].slice(0, 3), unrecognizedLines };
}

export function createWatchersEyeItem(
  modIds: readonly string[],
  itemId?: string,
  sourceItem?: Item | null,
  replaceUnrecognized = false,
): Item {
  const selectedMods = [...new Set(modIds)]
    .map((id) => WE_MOD_BY_ID.get(id))
    .filter((m): m is WatchersEyeModEntry => Boolean(m))
    .slice(0, 3);
  if (sourceItem && endgameJewelKind(sourceItem) === 'watchers') {
    const id = itemId ?? sourceItem.id;
    const { rolled, base, unrecognizedLines } = classifyWatchersEyeLines(sourceItem);
    // Standalone item edits retain custom rolls where possible. Builder replacements are catalog-only.
    const remaining = replaceUnrecognized ? 0 : 3 - selectedMods.length;
    if (rolled.size === selectedMods.length && selectedMods.every(mod => rolled.has(mod.id))
      && unrecognizedLines.length <= remaining) {
      return id === sourceItem.id ? sourceItem : { ...sourceItem, id };
    }
    const explicits = [...base, ...selectedMods.map(mod => rolled.get(mod.id) ?? mod.modLine),
      ...unrecognizedLines.slice(0, remaining)];
    const edited = { ...sourceItem, id, explicits };
    if (sourceItem.modLines) {
      const prior = sourceItem.modLines;
      edited.modLines = [
        ...prior.filter(mod => mod.bucket !== 'explicit'),
        ...explicits.map(line => prior.find(mod => mod.bucket === 'explicit' && mod.line === line)
          ?? { bucket: 'explicit' as const, line }),
      ];
    }
    const formattedRaw = formatItemToPobText(edited, 'poe1');
    edited.rawText = /^(?:Limited to|仅限|僅限)\s*[:：]/im.test(formattedRaw)
      ? formattedRaw
      : formattedRaw.replace(/^Implicits:/m, 'Limited to: 1\nImplicits:');
    return edited;
  }

  const baseExplicits = [
    '6% increased maximum Energy Shield',
    '6% increased maximum Life',
    '6% increased maximum Mana',
  ];
  const explicits = [...baseExplicits, ...selectedMods.map((m) => m.modLine)];
  const rawText = [
    'Rarity: Unique',
    "Watcher's Eye",
    'Prismatic Jewel',
    '--------',
    'Limited to: 1',
    '--------',
    ...explicits,
  ].join('\n');

  return {
    id: itemId ?? `watchers-eye-${Date.now()}`,
    name: "Watcher's Eye",
    nameZh: '守望之眼',
    nameZhTw: '看守之眼',
    baseName: 'Prismatic Jewel',
    baseNameZh: '三相珠宝',
    baseNameZhTw: '三相珠寶',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits,
    rawText,
  };
}

export function buildWatchersEyeTradeSearch(params: {
  modIds: readonly string[];
  realm?: TradeRealm;
  league?: TradeLeague;
  status?: TradeStatusOption;
  minCount?: number;
}): { tradeUrl: string; queryJson: string; statCount: number } {
  const realm: TradeRealm = params.realm ?? 'intl';
  const league: TradeLeague = params.league ?? 'current';
  const status: TradeStatusOption = params.status ?? (realm === 'tencent' ? 'securable' : 'any');
  const selected = params.modIds
    .map((id) => WE_MOD_BY_ID.get(id))
    .filter((m): m is WatchersEyeModEntry => Boolean(m));

  const filters = selected.map((m) => ({ id: m.tradeStatId, disabled: false }));
  const useCount =
    typeof params.minCount === 'number' && params.minCount > 0 && params.minCount < filters.length;

  const payload = {
    query: {
      status: { option: status },
      name: realm === 'tencent' ? '守望之眼' : "Watcher's Eye",
      type: realm === 'tencent' ? '三相珠宝' : 'Prismatic Jewel',
      ...(filters.length > 0
        ? {
            stats: [
              useCount
                ? { type: 'count', value: { min: params.minCount }, filters }
                : { type: 'and', filters },
            ],
          }
        : {}),
    },
    sort: { price: 'asc' },
  };

  return {
    tradeUrl: buildTradeSearchUrlWithPayload('poe1', realm, payload, league),
    queryJson: JSON.stringify(payload),
    statCount: filters.length,
  };
}

// ---------------------------------------------------------------------------
// Forbidden Flesh & Forbidden Flame Builder Engine
// ---------------------------------------------------------------------------

export interface ForbiddenNotableOption {
  nodeId: number;
  classId: string;
  ascendancyId: string;
  ascendancyName: LocalizedText;
  isCurrentAscendancy: boolean;
  isHiddenExclusive: boolean;
  name: LocalizedText;
  statsEn: string[];
  statsZhCn: string[];
  statsZhTw: string[];
  flameTradeStatId: string;
  fleshTradeStatId: string;
}

const ASCENDANCY_ZH_TW_FALLBACK: Readonly<Record<string, string>> = {
  Elementalist: '元素使',
  Occultist: '秘術家',
  Necromancer: '死靈師',
  Deadeye: '銳眼',
  Pathfinder: '追獵者',
  Warden: '守林人',
  Slayer: '處刑者',
  Gladiator: '衛士',
  Champion: '冠軍',
  Juggernaut: '勇士',
  Berserker: '暴徒',
  Chieftain: '酋長',
  Inquisitor: '判官',
  Hierophant: '聖宗',
  Guardian: '守護者',
  Trickster: '詐欺師',
  Assassin: '刺客',
  Saboteur: '破壞者',
  Ascendant: '昇華使徒',
  Reliquarian: '遺守使徒',
  Luminary: '輝耀使徒',
};

function isSelectableForbiddenAscendancyNode(node: PassiveNode): boolean {
  if (!node.ascendancyId || node.stats.length === 0) return false;
  if (node.kind === 'notable') return true;
  // Scion Ascendant sub-ascendancy notables & Reliquarian relic nodes have kind='small' in compact JSON
  if (
    node.stats.length >= 2 &&
    !/^(?:Passive Point|Strength|Dexterity|Intelligence)\b/i.test(node.name.en) &&
    node.name.en.toLowerCase() !== node.ascendancyId.toLowerCase()
  ) {
    return true;
  }
  return false;
}

/**
 * Lists all selectable Forbidden Flesh / Forbidden Flame Ascendancy Notables
 * restricted to the build's Base Class (`build.classId`), across all sibling
 * ascendancies + class-specific hidden Forbidden exclusives, excluding any
 * ascendancy notables already allocated on `build.tree.allocatedNodeIds`.
 */
export function listForbiddenClassNotables(
  build: Build,
  explicitTree?: PassiveTreeData,
): ForbiddenNotableOption[] {
  if (build.game !== 'poe1') return [];
  const classes = getClassesForGame('poe1');
  const targetClass =
    classes.find((c) => c.id.toLowerCase() === (build.classId ?? '').trim().toLowerCase()) ??
    classes[0];
  if (!targetClass) return [];

  const tree = explicitTree ?? getTreeForGame('poe1', build.tree.treeVersion);
  const allocatedIds = new Set(build.tree.allocatedNodeIds);

  // Map normalized tree ascendancy key (e.g. 'raider' for 'Warden') -> display ascendancy metadata
  const siblingByTreeKey = new Map<
    string,
    { id: string; name: LocalizedText }
  >();
  for (const asc of targetClass.ascendancies) {
    const treeKey = normalizeAscendancyTreeKey(asc.id);
    siblingByTreeKey.set(treeKey, {
      id: asc.id,
      name: {
        en: asc.name.en,
        zh: asc.name.zh,
        zhTw: asc.name.zhTw ?? ASCENDANCY_ZH_TW_FALLBACK[asc.id] ?? toTraditionalZh(asc.name.zh),
      },
    });
  }

  const options: ForbiddenNotableOption[] = [];
  const seenIds = new Set<number>();

  for (const node of Object.values(tree.nodes)) {
    if (!node.ascendancyId) continue;
    const sibling = siblingByTreeKey.get(node.ascendancyId.trim().toLowerCase());
    if (!sibling) continue;
    if (allocatedIds.has(node.id)) continue;
    if (!isSelectableForbiddenAscendancyNode(node)) continue;
    seenIds.add(node.id);

    const statsEn = [...node.stats];
    const statsZhCn =
      node.statsZh && node.statsZh.length === statsEn.length
        ? [...node.statsZh]
        : statsEn.map((line) => localizeStatLine(line, 'zh-CN', 'poe1'));
    const statsZhTw =
      node.statsZhTw && node.statsZhTw.length === statsEn.length
        ? [...node.statsZhTw]
        : node.statsZh && node.statsZh.length === statsEn.length
          ? node.statsZh.map((line) => toTraditionalZh(line))
          : statsEn.map((line) => localizeStatLine(line, 'zh-TW', 'poe1'));

    options.push({
      nodeId: node.id,
      classId: targetClass.id,
      ascendancyId: sibling.id,
      ascendancyName: sibling.name,
      isCurrentAscendancy: sibling.id.toLowerCase() === (build.ascendancyId ?? '').trim().toLowerCase(),
      isHiddenExclusive: false,
      name: {
        en: node.name.en,
        zh: node.name.zh || node.name.en,
        zhTw: node.name.zhTw || toTraditionalZh(node.name.zh || node.name.en),
      },
      statsEn,
      statsZhCn,
      statsZhTw,
      flameTradeStatId: `explicit.stat_1190333629|${node.id}`,
      fleshTradeStatId: `explicit.stat_2460506030|${node.id}`,
    });
  }

  // Append class-specific Hidden Forbidden-Only Ascendancy Notables
  for (const hidden of POE1_FORBIDDEN_ASCENDANCY_NOTABLES) {
    if (hidden.classId.toLowerCase() !== targetClass.id.toLowerCase()) continue;
    if (allocatedIds.has(hidden.id) || seenIds.has(hidden.id)) continue;
    options.push({
      nodeId: hidden.id,
      classId: targetClass.id,
      ascendancyId: 'ForbiddenExclusive',
      ascendancyName: {
        en: `${targetClass.name.en} (Forbidden Exclusive)`,
        zh: `${targetClass.name.zh}（禁断专属）`,
        zhTw: `${targetClass.name.zhTw ?? toTraditionalZh(targetClass.name.zh)}（禁斷專屬）`,
      },
      isCurrentAscendancy: false,
      isHiddenExclusive: true,
      name: { en: hidden.en, zh: hidden.zh, zhTw: hidden.zhTw },
      statsEn: [...hidden.stats],
      statsZhCn: [...hidden.statsZh],
      statsZhTw: [...hidden.statsZhTw],
      flameTradeStatId: `explicit.stat_1190333629|${hidden.id}`,
      fleshTradeStatId: `explicit.stat_2460506030|${hidden.id}`,
    });
  }

  // Sort: other sibling ascendancies first (most common Forbidden target), then hidden exclusives, then current ascendancy
  return options.sort((a, b) => {
    if (a.isCurrentAscendancy !== b.isCurrentAscendancy) {
      return a.isCurrentAscendancy ? 1 : -1;
    }
    if (a.isHiddenExclusive !== b.isHiddenExclusive) {
      return a.isHiddenExclusive ? 1 : -1;
    }
    return a.ascendancyId.localeCompare(b.ascendancyId) || a.name.en.localeCompare(b.name.en);
  });
}

export function filterForbiddenNotables(
  options: readonly ForbiddenNotableOption[],
  params: { ascendancyFilter?: string; searchQuery?: string },
): ForbiddenNotableOption[] {
  const ascFilter = params.ascendancyFilter ?? 'ALL';
  const q = (params.searchQuery ?? '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  return options.filter((opt) => {
    if (ascFilter !== 'ALL' && opt.ascendancyId !== ascFilter) return false;
    if (tokens.length > 0) {
      const rawHay = [
        opt.name.en,
        opt.name.zh,
        opt.name.zhTw ?? '',
        opt.ascendancyName.en,
        opt.ascendancyName.zh,
        opt.ascendancyName.zhTw ?? '',
        ...opt.statsEn,
        ...opt.statsZhCn,
        ...opt.statsZhTw,
      ].join(' ');
      const hay = `${rawHay} ${toSimplifiedZh(rawHay)} ${toTraditionalZh(rawHay)}`.toLowerCase();
      if (
        !tokens.every(
          (tok) =>
            hay.includes(tok) ||
            hay.includes(toSimplifiedZh(tok)) ||
            hay.includes(toTraditionalZh(tok)),
        )
      ) {
        return false;
      }
    }
    return true;
  });
}

export function detectEquippedForbiddenPairState(
  build: Build,
  sockets: readonly { nodeId: number }[],
  forbiddenOptions: readonly { nodeId: number; nameEn: string; nameZh?: string; nameZhTw?: string }[],
  preferredSocketId?: number,
): { notableNodeId: number; socket1: number; socket2: number } | null {
  const byName = new Map<string, number>();
  for (const opt of forbiddenOptions) {
    for (const name of [opt.nameEn, opt.nameZh, opt.nameZhTw]) {
      if (name) byName.set(name.trim().toLowerCase(), opt.nodeId);
    }
  }
  const halves = sockets.flatMap(({ nodeId }) => {
    const item = itemAtSocket(build, nodeId);
    const kind = endgameJewelKind(item);
    if (!item || (kind !== 'flame' && kind !== 'flesh')) return [];
    for (const line of explicitLines(item)) {
      const match = line.match(/(?:^Allocates\s+|配置\s*|分配\s*)[「【]?(.+?)[」】]?(?:\s+if you have the matching modifier on Forbidden (?:Flesh|Flame))?[。.]?$/i);
      const notableNodeId = match && byName.get(match[1]!.trim().toLowerCase());
      if (notableNodeId != null) return [{ kind, nodeId, notableNodeId }];
    }
    return [];
  });
  const preferred = halves.find(half => half.nodeId === preferredSocketId);
  for (const half of preferred ? [preferred] : halves) {
    const other = halves.find(entry => entry.kind !== half.kind && entry.notableNodeId === half.notableNodeId);
    if (!other) continue;
    const [flame, flesh] = half.kind === 'flame' ? [half, other] : [other, half];
    return { notableNodeId: half.notableNodeId, socket1: flame.nodeId, socket2: flesh.nodeId };
  }
  return null;
}

export function createForbiddenJewelPair(
  notableNameEn: string,
  ids?: { flameId?: string; fleshId?: string },
): { flame: Item; flesh: Item } {
  const cleanName = notableNameEn.trim();
  const ts = Date.now();
  const flameLine = `Allocates ${cleanName} if you have the matching modifier on Forbidden Flesh`;
  const fleshLine = `Allocates ${cleanName} if you have the matching modifier on Forbidden Flame`;

  const flame: Item = {
    id: ids?.flameId ?? `forbidden-flame-${ts}`,
    name: 'Forbidden Flame',
    nameZh: '禁断之火',
    nameZhTw: '禁斷之火',
    baseName: 'Crimson Jewel',
    baseNameZh: '赤红珠宝',
    baseNameZhTw: '赤紅珠寶',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    corrupted: true,
    implicits: [],
    explicits: [flameLine],
    rawText: [
      'Rarity: Unique',
      'Forbidden Flame',
      'Crimson Jewel',
      '--------',
      'Limited to: 1',
      '--------',
      flameLine,
      '--------',
      'Corrupted',
    ].join('\n'),
  };

  const flesh: Item = {
    id: ids?.fleshId ?? `forbidden-flesh-${ts}`,
    name: 'Forbidden Flesh',
    nameZh: '禁断之肉',
    nameZhTw: '禁斷之肉',
    baseName: 'Cobalt Jewel',
    baseNameZh: '钴蓝珠宝',
    baseNameZhTw: '鈷藍珠寶',
    rarity: 'UNIQUE',
    slotType: 'Any',
    quality: 0,
    corrupted: true,
    implicits: [],
    explicits: [fleshLine],
    rawText: [
      'Rarity: Unique',
      'Forbidden Flesh',
      'Cobalt Jewel',
      '--------',
      'Limited to: 1',
      '--------',
      fleshLine,
      '--------',
      'Corrupted',
    ].join('\n'),
  };

  return { flame, flesh };
}

export function buildForbiddenTradeSearch(params: {
  option: Pick<ForbiddenNotableOption, 'nodeId' | 'flameTradeStatId' | 'fleshTradeStatId'>;
  which: 'flame' | 'flesh';
  realm?: TradeRealm;
  league?: TradeLeague;
  status?: TradeStatusOption;
}): { tradeUrl: string; queryJson: string } {
  const realm: TradeRealm = params.realm ?? 'intl';
  const league: TradeLeague = params.league ?? 'current';
  const status: TradeStatusOption = params.status ?? (realm === 'tencent' ? 'securable' : 'any');
  const isFlame = params.which === 'flame';

  const payload = {
    query: {
      status: { option: status },
      name:
        realm === 'tencent'
          ? isFlame
            ? '禁断之火'
            : '禁断之肉'
          : isFlame
            ? 'Forbidden Flame'
            : 'Forbidden Flesh',
      type:
        realm === 'tencent'
          ? isFlame
            ? '赤红珠宝'
            : '钴蓝珠宝'
          : isFlame
            ? 'Crimson Jewel'
            : 'Cobalt Jewel',
      stats: [
        {
          type: 'and',
          filters: [
            {
              id: isFlame ? params.option.flameTradeStatId : params.option.fleshTradeStatId,
              disabled: false,
            },
          ],
        },
      ],
    },
    sort: { price: 'asc' },
  };

  return {
    tradeUrl: buildTradeSearchUrlWithPayload('poe1', realm, payload, league),
    queryJson: JSON.stringify(payload),
  };
}

// ---------------------------------------------------------------------------
// Jewel Socket Resolution & Build Application Helpers
// ---------------------------------------------------------------------------

export interface JewelSocketSlotInfo {
  nodeId: number;
  label: string;
  allocated: boolean;
  occupiedItemName?: string;
  isClusterHost: boolean;
}

export function listEndgameBuilderCandidateSockets(
  build: Build,
  locale: Locale = 'en',
  tree = getTreeForGame(build.game, build.tree.treeVersion),
  preferredSocketId?: number,
): JewelSocketSlotInfo[] {
  // Keep a directly opened socket selectable even if it is beyond the nearest eight.
  const options = listDiscoverableJewelSockets(build, tree, locale, {
    includeUnallocated: true, maxUnallocated: preferredSocketId ? undefined : 8,
  });
  let unallocated = 0;
  return options.filter(s => {
    if (isClusterJewelItem(s.item)) return false;
    if (s.depth > 0 || s.nodeId >= 65536) return s.allocated || s.occupied;
    if (s.pointsToAllocate === null || tree.nodes[s.nodeId]?.kind !== 'jewel') return false;
    return s.allocated || s.occupied || ++unallocated <= 8 || s.nodeId === preferredSocketId;
  }).map(s => ({
    nodeId: s.nodeId,
    label: locale === 'zh-TW' ? toTraditionalZh(s.optionLabel) : s.optionLabel,
    allocated: s.allocated,
    occupiedItemName: s.item?.name,
    isClusterHost: false,
  }));
}

export function listAllocatedJewelSockets(
  build: Build,
  locale: Locale = 'en',
  explicitTree?: PassiveTreeData,
): JewelSocketSlotInfo[] {
  return listEndgameBuilderCandidateSockets(build, locale, explicitTree).filter(s => s.allocated);
}

function isValidPoe1EndgameSocket(build: Build, tree: PassiveTreeData, id: number): boolean {
  if (build.game !== 'poe1' || !Number.isInteger(id) || id <= 0) return false;
  const nested = POE1_NESTED_EXPANSION_SOCKET_IDS.has(id);
  if (isClusterJewelItem(itemAtSocket(build, id))) return false;
  return tree.nodes[id]?.kind === 'jewel' || nested || (build.tree.clusterNodeIds ?? []).includes(id)
    || Boolean(build.tree.socketedJewels?.[id]);
}

function socketEndgameItem(build: Build, tree: PassiveTreeData, id: number, item: Item): Build {
  // Legacy imports may have a socketed virtual jewel without a corresponding main-tree node or path.
  return !tree.nodes[id] && build.tree.socketedJewels?.[id]
    ? socketJewelInBuild(build, id, item, tree)
    : allocateAndSocketJewelInBuild(build, id, item, tree);
}

function prepareEndgameItem(build: Build, item: Item, targetSocket?: number | null): Item {
  const kind = endgameJewelKind(item);
  const current = targetSocket ? endgameJewelKind(itemAtSocket(build, targetSocket)) : null;
  // Only replace another roll of the same jewel family. Keep unrelated displaced items in the stash.
  if (targetSocket && current && kind && (current === kind || (current !== 'watchers' && kind !== 'watchers'))) {
    const prefix = kind === 'watchers' ? 'watchers-eye' : `forbidden-${kind}`;
    return { ...item, id: resolveReusableSocketJewelId(build, targetSocket, prefix) };
  }
  return build.items[item.id] ? { ...item, id: `jewel-${crypto.randomUUID()}` } : item;
}

export function applyWatchersEyeToBuild(
  build: Build,
  item: Item,
  socketNodeId?: number | null,
): { build: Build; socketed: boolean } {
  if (socketNodeId && socketNodeId > 0) {
    const tree = getTreeForGame(build.game, build.tree.treeVersion);
    if (!isValidPoe1EndgameSocket(build, tree, socketNodeId)) return { build, socketed: false };
    const existing = watchersEyeAtSocket(build, socketNodeId);
    // The modal passes the equipped item itself on an untouched save, even for a shared spec.
    let eye = item;
    if (existing !== item) {
      const selection = existing && detectEquippedWatchersEyeState(item);
      if (selection && detectEquippedWatchersEyeState(existing)?.unrecognizedLines.length) {
        // Custom lines cannot be edited losslessly. Keep the original ID and item in the stash.
        eye = createWatchersEyeItem(selection.modIds, `watchers-eye-${crypto.randomUUID()}`, existing, true);
      } else {
        const edited = selection ? createWatchersEyeItem(selection.modIds, item.id, existing) : item;
        eye = prepareEndgameItem(build, edited, socketNodeId);
      }
    }
    const next = socketEndgameItem(build, tree, socketNodeId, eye);
    return next === build ? { build, socketed: false } : { build: normalizeActiveBuildSets(next), socketed: true };
  }
  const stash = prepareEndgameItem(build, item);
  return { build: { ...build, items: { ...build.items, [stash.id]: stash } }, socketed: false };
}

/**
 * Picks up to two distinct reachable jewel sockets for a Forbidden Flesh + Flame pair,
 * preferring empty sockets first and excluding Cluster Jewel hosts.
 */
export function chooseForbiddenPairSockets(
  sockets: readonly JewelSocketSlotInfo[],
  requested1?: number | null,
  requested2?: number | null,
): [number, number] | null {
  const pool = sockets.filter(s => !s.isClusterHost);
  if (pool.length < 2) return null;
  if ([requested1, requested2].some(id => id && id > 0 && !pool.some(s => s.nodeId === id))) return null;
  // Prefer already-allocated sockets (empty first, then occupied) before spending passive points on unallocated sockets.
  const allocatedEmpty = pool.filter((s) => s.allocated && !s.occupiedItemName);
  const allocatedPool = pool.filter((s) => s.allocated);
  const unallocatedPool = pool.filter((s) => !s.allocated);
  const prioritizedPool = [...allocatedEmpty, ...allocatedPool.filter((s) => Boolean(s.occupiedItemName)), ...unallocatedPool];

  const existingFlame = pool.find((s) =>
    /Forbidden Flame|禁断之火|禁斷之火/i.test(s.occupiedItemName ?? ''),
  );
  const existingFlesh = pool.find((s) =>
    /Forbidden Flesh|禁断之肉|禁斷之肉/i.test(s.occupiedItemName ?? ''),
  );

  const requestedFlame = pool.find(s => s.nodeId === requested1)?.nodeId;
  const requestedFlesh = pool.find(s => s.nodeId === requested2)?.nodeId;
  const s1 = requestedFlame ?? existingFlame?.nodeId ??
    prioritizedPool.find(s => s.nodeId !== requestedFlesh)?.nodeId ?? pool[0]!.nodeId;
  const s2 = (requestedFlesh !== s1 ? requestedFlesh : undefined) ??
    (existingFlesh?.nodeId !== s1 ? existingFlesh?.nodeId : undefined) ??
    prioritizedPool.find(s => s.nodeId !== s1)?.nodeId ??
    pool.find(s => s.nodeId !== s1)?.nodeId;

  if (!s1 || !s2 || s1 === s2) return null;
  return [s1, s2];
}

/** Apply both paths atomically. Stash both jewels when no pair of sockets is reachable. */
export function applyForbiddenPairToBuild(
  build: Build,
  pair: { flame: Item; flesh: Item },
  options?: {
    socket1?: number | null;
    socket2?: number | null;
    itemsOnly?: boolean;
    previewFallbackSockets?: boolean;
    tree?: PassiveTreeData;
  },
): { build: Build; socketed: boolean; usedSockets: [number, number] | null } {
  if (!options?.itemsOnly) {
    const tree = options?.tree ?? getTreeForGame(build.game, build.tree.treeVersion);
    const { socket1, socket2 } = options ?? {};
    // Both selectors supply explicit targets. Avoid rediscovering every path on each live preview.
    const chosen: [number, number] | null = socket1 && socket2 && socket1 !== socket2
      ? [socket1, socket2]
      : chooseForbiddenPairSockets(
          listEndgameBuilderCandidateSockets(build, 'en', tree, socket1 ?? socket2 ?? undefined),
          socket1, socket2,
        );
    if (chosen) {
      const [first, second] = chosen;
      if (!isValidPoe1EndgameSocket(build, tree, first) || !isValidPoe1EndgameSocket(build, tree, second)) {
        return { build, socketed: false, usedSockets: null };
      }
      const flame = prepareEndgameItem(build, pair.flame, first);
      const flesh = prepareEndgameItem(build, pair.flesh, second);
      const partial = socketEndgameItem(build, tree, first, flame);
      const next = socketEndgameItem(partial, tree, second, flesh);
      if (partial === build || next === partial) return { build, socketed: false, usedSockets: null };
      return { build: normalizeActiveBuildSets(next), socketed: true, usedSockets: chosen };
    }
  }

  const flame = prepareEndgameItem(build, pair.flame);
  const flesh = prepareEndgameItem(build, pair.flesh);
  return {
    build: { ...build, items: { ...build.items, [flame.id]: flame, [flesh.id]: flesh } },
    socketed: false,
    usedSockets: null,
  };
}

export function resolveEndgameBuilderState(
  build: Build,
  sockets: readonly JewelSocketSlotInfo[],
  forbiddenOptions: readonly ForbiddenNotableOption[],
  activeAuras: readonly WatchersEyeAuraId[],
  preferredSocketId?: number,
  initialTab?: 'watchers' | 'forbidden',
) {
  const target = sockets.find(s => !s.isClusterHost && s.nodeId === preferredSocketId);
  const rejectedSocketId = preferredSocketId && preferredSocketId > 0 && !target ? preferredSocketId : undefined;
  const candidates = rejectedSocketId ? [] : sockets.filter(s => !s.isClusterHost);
  const existingEye = candidates.find(s => endgameJewelKind(itemAtSocket(build, s.nodeId)) === 'watchers');
  const weSocketId = target?.nodeId ?? existingEye?.nodeId ??
    candidates.find(s => s.allocated && !s.occupiedItemName)?.nodeId ??
    candidates.find(s => s.allocated)?.nodeId ??
    candidates[0]?.nodeId ?? 0;
  const equipped = itemAtSocket(build, weSocketId);
  const eye = detectEquippedWatchersEyeState(equipped);
  const draft = getPoe1EndgameSessionDraft(target?.nodeId ?? preferredSocketId, build.id);
  const matching = filterWatchersEyeMods({ matchActiveOnly: activeAuras.length > 0, activeAuras });
  const seedPool = matching.length >= 2 ? matching : WATCHERS_EYE_MOD_CATALOG;
  const selectedModIds = eye?.modIds ?? draft?.selectedModIds ?? seedPool.slice(0, 2).map(m => m.id);
  const matchActiveOnly = activeAuras.length > 0 && selectedModIds.every(id => matching.some(m => m.id === id));

  const kind = target && endgameJewelKind(equipped);
  const isForbidden = kind === 'flame' || kind === 'flesh';
  const pair = !target || isForbidden
    ? detectEquippedForbiddenPairState(build, candidates, forbiddenOptions.map(({ nodeId, name }) =>
        ({ nodeId, nameEn: name.en, nameZh: name.zh, nameZhTw: name.zhTw })), target?.nodeId)
    : null;
  const equippedTab = isForbidden ? 'forbidden' : kind === 'watchers' ? 'watchers' : undefined;
  const activeTab = initialTab ?? equippedTab ?? draft?.activeTab ?? 'watchers';
  const fallback = chooseForbiddenPairSockets(candidates, kind === 'flesh' ? undefined : target?.nodeId,
    kind === 'flesh' ? target?.nodeId : undefined);
  const selectedNotableId = pair?.notableNodeId ??
    forbiddenOptions.find(opt => opt.nodeId === draft?.selectedNotableId)?.nodeId ?? forbiddenOptions[0]?.nodeId ?? null;
  return {
    activeTab, isForbidden, rejectedSocketId, weSocketId, selectedModIds, matchActiveOnly, selectedNotableId,
    ffSocket1: pair?.socket1 ?? fallback?.[0] ?? 0,
    ffSocket2: pair?.socket2 ?? fallback?.[1] ?? 0,
  };
}
