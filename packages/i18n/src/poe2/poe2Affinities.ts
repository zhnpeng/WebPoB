import type { Locale } from "@webpob/core";
import { toSimplifiedZh } from "../traditional.js";

export type Poe2AffinityTier = "lesser" | "moderate" | "greater";

export interface Poe2AffinityDef {
  /** 1-based upstream PoB2 variant index (1..19 Lesser, 20..78 Moderate, 79..97 Greater; 98 = No Greater Affinity). */
  readonly variant: number;
  readonly tier: Poe2AffinityTier;
  /** Lowercase English key matching upstream Data/Affinities.lua, e.g. "lesser molten affinity". */
  readonly key: string;
  /** Canonical English name, e.g. "Lesser Molten Affinity". */
  readonly en: string;
  /** Official Simplified Chinese name, e.g. "低阶熔火亲和". */
  readonly zhCn: string;
  /** Official Traditional Chinese name, e.g. "低階熔火親和". */
  readonly zhTw: string;
  /** Canonical PoB2 item modifier tag counted by AffinityItem<tag>, e.g. "fire" | "energy_shield". */
  readonly tag: string;
  readonly tagEn: string;
  readonly tagZhCn: string;
  readonly tagZhTw: string;
  /** Ordered tier bonuses (index 0 requires >= 1 equipped item with `tag`, index k requires >= k + 1; empty string means unallocated gap tier in game data). */
  readonly bonusesEn: readonly string[];
  readonly bonusesZhCn: readonly string[];
  readonly bonusesZhTw: readonly string[];
}

export const POE2_NO_GREATER_AFFINITY_VARIANT = 98;

export const POE2_AFFINITIES: readonly Poe2AffinityDef[] = [
  {
    "variant": 1,
    "tier": "lesser",
    "key": "lesser molten affinity",
    "en": "Lesser Molten Affinity",
    "zhCn": "低阶熔火亲和",
    "zhTw": "低階熔火親和",
    "tag": "fire",
    "tagEn": "Fire",
    "tagZhCn": "火焰",
    "tagZhTw": "火焰",
    "bonusesEn": [
      "10% increased Fire Damage",
      "+12% to Fire Resistance",
      "+1% to Maximum Fire Resistance"
    ],
    "bonusesZhCn": [
      "火焰伤害提高 10%",
      "火焰抗性 +12%",
      "+1% 火焰抗性上限"
    ],
    "bonusesZhTw": [
      "增加10%火焰傷害",
      "+12%火焰抗性",
      "+1%最大火焰抗性"
    ]
  },
  {
    "variant": 2,
    "tier": "lesser",
    "key": "lesser glacial affinity",
    "en": "Lesser Glacial Affinity",
    "zhCn": "低阶冰川亲和",
    "zhTw": "低階冰川親和",
    "tag": "cold",
    "tagEn": "Cold",
    "tagZhCn": "冰霜",
    "tagZhTw": "冰冷",
    "bonusesEn": [
      "10% increased Cold Damage",
      "+12% to Cold Resistance",
      "+1% to Maximum Cold Resistance"
    ],
    "bonusesZhCn": [
      "冰霜伤害提高 10%",
      "冰霜抗性 +12%",
      "+1% 冰霜抗性上限"
    ],
    "bonusesZhTw": [
      "增加10%冰冷傷害",
      "+12%冰冷抗性",
      "+1%最大冰冷抗性"
    ]
  },
  {
    "variant": 3,
    "tier": "lesser",
    "key": "lesser fulmination affinity",
    "en": "Lesser Fulmination Affinity",
    "zhCn": "低阶雷鸣亲和",
    "zhTw": "低階雷鳴親和",
    "tag": "lightning",
    "tagEn": "Lightning",
    "tagZhCn": "闪电",
    "tagZhTw": "閃電",
    "bonusesEn": [
      "10% increased Lightning Damage",
      "+12% to Lightning Resistance",
      "+1% to Maximum Lightning Resistance"
    ],
    "bonusesZhCn": [
      "闪电伤害提高 10%",
      "闪电抗性 +12%",
      "+1%闪电抗性上限"
    ],
    "bonusesZhTw": [
      "增加10%閃電傷害",
      "+12%閃電抗性",
      "+1%最大閃電抗性"
    ]
  },
  {
    "variant": 4,
    "tier": "lesser",
    "key": "lesser entropy affinity",
    "en": "Lesser Entropy Affinity",
    "zhCn": "低阶熵增亲和",
    "zhTw": "低階熵滅親和",
    "tag": "chaos",
    "tagEn": "Chaos",
    "tagZhCn": "混沌",
    "tagZhTw": "混沌",
    "bonusesEn": [
      "+11% to Chaos Resistance",
      "+1% to Maximum Chaos Resistance",
      "5% of Physical Damage from Hits taken as Chaos Damage"
    ],
    "bonusesZhCn": [
      "混沌抗性 +11%",
      "+1% 混沌抗性上限",
      "受到击中物理伤害的 5% 转化为混沌伤害"
    ],
    "bonusesZhTw": [
      "+11%混沌抗性",
      "+1%最大混沌抗性",
      "承受5%的擊中物理傷害視為混沌傷害"
    ]
  },
  {
    "variant": 5,
    "tier": "lesser",
    "key": "lesser impact affinity",
    "en": "Lesser Impact Affinity",
    "zhCn": "低阶冲击亲和",
    "zhTw": "低階衝擊親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "12% increased Global Physical Damage",
      "20% increased Stun Buildup",
      "Opening Blows Crush targets"
    ],
    "bonusesZhCn": [
      "物理伤害提高 12%",
      "晕眩积蓄值提高 20%",
      "起手打击会碾压目标"
    ],
    "bonusesZhTw": [
      "增加12%物理傷害",
      "增加20%暈眩累積",
      "起手打擊會壓碎目標"
    ]
  },
  {
    "variant": 6,
    "tier": "lesser",
    "key": "lesser leadership affinity",
    "en": "Lesser Leadership Affinity",
    "zhCn": "低阶统御亲和",
    "zhTw": "低階領導親和",
    "tag": "minion",
    "tagEn": "Minion",
    "tagZhCn": "召唤生物",
    "tagZhTw": "召喚物",
    "bonusesEn": [
      "Minions have +12% to all Elemental Resistances",
      "Minions deal 12% increased Damage",
      "Minions Revive 8% faster"
    ],
    "bonusesZhCn": [
      "召唤生物有 +12% 元素抗性",
      "召唤生物的伤害提高 12%",
      "召唤生物的复活速度加快 8%"
    ],
    "bonusesZhTw": [
      "召喚物+12%全部元素抗性",
      "增加12%召喚物造成的傷害",
      "召喚物的復甦速度加快8%"
    ]
  },
  {
    "variant": 7,
    "tier": "lesser",
    "key": "lesser vitae affinity",
    "en": "Lesser Vitae Affinity",
    "zhCn": "低阶生机亲和",
    "zhTw": "低階生命親和",
    "tag": "life",
    "tagEn": "Life",
    "tagZhCn": "生命",
    "tagZhTw": "生命",
    "bonusesEn": [
      "+30 to maximum Life",
      "8% of Damage taken Recouped as Life",
      "Regenerate 0.2% of maximum Life per second"
    ],
    "bonusesZhCn": [
      "+30 生命上限",
      "将所受伤害的8%吸纳为生命",
      "生命每秒再生 0.2%"
    ],
    "bonusesZhTw": [
      "+30最大生命",
      "承受的8%傷害補償為生命",
      "每秒回復0.2%生命"
    ]
  },
  {
    "variant": 8,
    "tier": "lesser",
    "key": "lesser anima affinity",
    "en": "Lesser Anima Affinity",
    "zhCn": "低阶灵魄亲和",
    "zhTw": "低階靈魂親和",
    "tag": "mana",
    "tagEn": "Mana",
    "tagZhCn": "魔力",
    "tagZhTw": "魔力",
    "bonusesEn": [
      "+30 to maximum Mana",
      "8% of Damage taken Recouped as Mana",
      "20% increased Mana Regeneration Rate"
    ],
    "bonusesZhCn": [
      "+30 魔力上限",
      "将所受伤害的8%吸纳为魔力",
      "魔力再生率提高 20%"
    ],
    "bonusesZhTw": [
      "+30最大魔力",
      "承受的8%傷害補償為魔力",
      "增加20%魔力回復率"
    ]
  },
  {
    "variant": 9,
    "tier": "lesser",
    "key": "lesser resilience affinity",
    "en": "Lesser Resilience Affinity",
    "zhCn": "低阶坚韧亲和",
    "zhTw": "低階韌性親和",
    "tag": "armour",
    "tagEn": "Armour",
    "tagZhCn": "护甲",
    "tagZhTw": "護甲",
    "bonusesEn": [
      "12% increased Armour",
      "+100 to Armour",
      "2% of Physical Damage prevented Recouped as Life"
    ],
    "bonusesZhCn": [
      "护甲提高 12%",
      "+100 护甲",
      "阻挡的物理伤害的 2% 吸纳为生命"
    ],
    "bonusesZhTw": [
      "增加12%護甲值",
      "+100護甲值",
      "抵禦物理傷害時，其2%補償為生命"
    ]
  },
  {
    "variant": 10,
    "tier": "lesser",
    "key": "lesser elusion affinity",
    "en": "Lesser Elusion Affinity",
    "zhCn": "低阶闪避亲和",
    "zhTw": "低階閃避親和",
    "tag": "evasion",
    "tagEn": "Evasion",
    "tagZhCn": "闪避",
    "tagZhTw": "閃避",
    "bonusesEn": [
      "12% increased Evasion Rating",
      "+100 to Evasion Rating",
      "Gain Deflection Rating equal to 12% of Evasion Rating"
    ],
    "bonusesZhCn": [
      "闪避值提高 12%",
      "+100 点闪避值",
      "获得相当于闪避值 12% 的偏转值"
    ],
    "bonusesZhTw": [
      "增加12%閃避值",
      "+100閃避值",
      "獲得等同12%閃避值的偏斜值"
    ]
  },
  {
    "variant": 11,
    "tier": "lesser",
    "key": "lesser aegis affinity",
    "en": "Lesser Aegis Affinity",
    "zhCn": "低阶护盾亲和",
    "zhTw": "低階神盾親和",
    "tag": "energy_shield",
    "tagEn": "Energy Shield",
    "tagZhCn": "能量护盾",
    "tagZhTw": "能量護盾",
    "bonusesEn": [
      "12% increased maximum Energy Shield",
      "+50 to maximum Energy Shield",
      "8% faster start of Energy Shield Recharge"
    ],
    "bonusesZhCn": [
      "能量护盾上限提高 12%",
      "+50 能量护盾上限",
      "能量护盾充能时间提前 8%"
    ],
    "bonusesZhTw": [
      "增加12%最大能量護盾",
      "+50最大能量護盾",
      "能量護盾開始充能速度加快8%"
    ]
  },
  {
    "variant": 12,
    "tier": "lesser",
    "key": "lesser menace affinity",
    "en": "Lesser Menace Affinity",
    "zhCn": "低阶威慑亲和",
    "zhTw": "低階威脅親和",
    "tag": "critical",
    "tagEn": "Critical",
    "tagZhCn": "暴击",
    "tagZhTw": "暴擊",
    "bonusesEn": [
      "10% increased Critical Damage Bonus",
      "Hits against you have 15% reduced Critical Damage Bonus",
      "8% increased Critical Hit Chance"
    ],
    "bonusesZhCn": [
      "暴击伤害加成提高 10%",
      "对你的击中的暴击伤害加成降低 15%",
      "暴击率提高 8%"
    ],
    "bonusesZhTw": [
      "增加10%暴擊傷害加成",
      "對你的擊中減少15%暴擊傷害加成",
      "增加8%暴擊率"
    ]
  },
  {
    "variant": 13,
    "tier": "lesser",
    "key": "lesser agility affinity",
    "en": "Lesser Agility Affinity",
    "zhCn": "低阶灵巧亲和",
    "zhTw": "低階敏捷親和",
    "tag": "speed",
    "tagEn": "Speed",
    "tagZhCn": "速度",
    "tagZhTw": "速度",
    "bonusesEn": [
      "4% increased Skill Speed",
      "2% increased Movement Speed",
      "8% increased Cooldown Recovery Rate"
    ],
    "bonusesZhCn": [
      "技能速度提高 4%",
      "移动速度提高 2%",
      "冷却回复速度提高 8%"
    ],
    "bonusesZhTw": [
      "增加4%技能速度",
      "增加2%移動速度",
      "增加8%冷卻時間恢復率"
    ]
  },
  {
    "variant": 14,
    "tier": "lesser",
    "key": "lesser influence affinity",
    "en": "Lesser Influence Affinity",
    "zhCn": "低阶影响亲和",
    "zhTw": "低階影響親和",
    "tag": "aura",
    "tagEn": "Aura",
    "tagZhCn": "光环",
    "tagZhTw": "光環",
    "bonusesEn": [
      "12% increased Presence Area of Effect",
      "4% increased Reservation Efficiency of Aura Skills",
      "Aura Skills have 8% increased Magnitudes"
    ],
    "bonusesZhCn": [
      "在场范围提高 12%",
      "光环技能的保留效能提高 4%",
      "光环技能的强度提高 8%"
    ],
    "bonusesZhTw": [
      "增加12%存在範圍的範圍效果",
      "增加4%光環技能的保留效用",
      "光環技能增加8%幅度"
    ]
  },
  {
    "variant": 15,
    "tier": "lesser",
    "key": "lesser assault affinity",
    "en": "Lesser Assault Affinity",
    "zhCn": "低阶强袭亲和",
    "zhTw": "低階突襲親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "8% increased Attack Damage",
      "2% increased Attack Speed",
      "8% increased Cost Efficiency of Attacks"
    ],
    "bonusesZhCn": [
      "攻击伤害提高 8%",
      "攻击速度提高 2%",
      "攻击的消耗效能提高 8%"
    ],
    "bonusesZhTw": [
      "增加8%攻擊傷害",
      "增加2%攻擊速度",
      "增加8%攻擊消耗效用"
    ]
  },
  {
    "variant": 16,
    "tier": "lesser",
    "key": "lesser arcana affinity",
    "en": "Lesser Arcana Affinity",
    "zhCn": "低阶秘法亲和",
    "zhTw": "低階奧術親和",
    "tag": "caster",
    "tagEn": "Caster",
    "tagZhCn": "施法",
    "tagZhTw": "法術",
    "bonusesEn": [
      "2% increased Cast Speed",
      "8% increased Spell Damage",
      "8% increased Cost Efficiency of Spells"
    ],
    "bonusesZhCn": [
      "施法速度提高 2%",
      "法术伤害提高 8%",
      "法术的消耗效能提高 8%"
    ],
    "bonusesZhTw": [
      "增加2%施法速度",
      "增加8%法術傷害",
      "增加8%法術的消耗效用"
    ]
  },
  {
    "variant": 17,
    "tier": "lesser",
    "key": "lesser defiance affinity",
    "en": "Lesser Defiance Affinity",
    "zhCn": "低阶抗争亲和",
    "zhTw": "低階不屈親和",
    "tag": "resistance",
    "tagEn": "Resistance",
    "tagZhCn": "抗性",
    "tagZhTw": "抗性",
    "bonusesEn": [
      "+8% to all Elemental Resistances",
      "14% increased Elemental Ailment Threshold",
      "+11% to Chaos Resistance"
    ],
    "bonusesZhCn": [
      "所有元素抗性 +8%",
      "元素异常状态阈值提高 14%",
      "混沌抗性 +11%"
    ],
    "bonusesZhTw": [
      "+8%全元素抗性",
      "增加14%元素異常狀態門檻",
      "+11%混沌抗性"
    ]
  },
  {
    "variant": 18,
    "tier": "lesser",
    "key": "lesser wasting affinity",
    "en": "Lesser Wasting Affinity",
    "zhCn": "低阶耗散亲和",
    "zhTw": "低階凋零親和",
    "tag": "ailment",
    "tagEn": "Ailment",
    "tagZhCn": "异常状态",
    "tagZhTw": "異常狀態",
    "bonusesEn": [
      "12% increased Duration of Damaging Ailments on Enemies",
      "8% increased chance to inflict Ailments",
      "Damaging Ailments deal damage 6% faster"
    ],
    "bonusesZhCn": [
      "敌人受到伤害性异常状态的持续时间延长 12%",
      "造成异常状态的几率提高 8%",
      "伤害型异常状态生效速度加快 6%"
    ],
    "bonusesZhTw": [
      "增加12%敵人身上的傷害型異常狀態持續時間",
      "增加8%造成異常狀態的機率",
      "傷害型異常狀態造成傷害加速6%"
    ]
  },
  {
    "variant": 19,
    "tier": "lesser",
    "key": "lesser bewitchment affinity",
    "en": "Lesser Bewitchment Affinity",
    "zhCn": "低阶蛊惑亲和",
    "zhTw": "低階巫幻親和",
    "tag": "curse",
    "tagEn": "Curse",
    "tagZhCn": "诅咒",
    "tagZhTw": "詛咒",
    "bonusesEn": [
      "25% reduced effect of Curses on you",
      "8% faster Curse Activation",
      "10% increased Area of Effect of Curses"
    ],
    "bonusesZhCn": [
      "你受到的诅咒效果降低 25%",
      "诅咒激活速度加快 8%",
      "诅咒的效果范围提高 10%"
    ],
    "bonusesZhTw": [
      "減少25%你身上的詛咒效果",
      "詛咒啟動速度加快8%",
      "增加10%詛咒範圍效果"
    ]
  },
  {
    "variant": 20,
    "tier": "moderate",
    "key": "moderate molten affinity",
    "en": "Moderate Molten Affinity",
    "zhCn": "中阶熔火亲和",
    "zhTw": "中階熔火親和",
    "tag": "fire",
    "tagEn": "Fire",
    "tagZhCn": "火焰",
    "tagZhTw": "火焰",
    "bonusesEn": [
      "+1% to Maximum Fire Resistance",
      "20% reduced Magnitude of Ignite on you",
      "5% increased Attack and Cast Speed with Fire Skills",
      "12% increased Fire Damage",
      "1% of Fire Damage prevented Recouped as Life"
    ],
    "bonusesZhCn": [
      "+1% 火焰抗性上限",
      "你受到的点燃强度降低 20%",
      "火焰技能的攻击和施法速度提高 5%",
      "火焰伤害提高 12%",
      "将避免的火焰伤害的 1% 吸纳为生命"
    ],
    "bonusesZhTw": [
      "+1%最大火焰抗性",
      "減少20%你身上的點燃效果",
      "火焰技能增加5%攻擊和施法速度",
      "增加12%火焰傷害",
      "被避免的1%火焰傷害會補償為生命"
    ]
  },
  {
    "variant": 21,
    "tier": "moderate",
    "key": "moderate scorching affinity",
    "en": "Moderate Scorching Affinity",
    "zhCn": "中阶酷热亲和",
    "zhTw": "中階灼熱親和",
    "tag": "fire",
    "tagEn": "Fire",
    "tagZhCn": "火焰",
    "tagZhTw": "火焰",
    "bonusesEn": [
      "+1% to Maximum Fire Resistance",
      "20% reduced Magnitude of Ignite on you",
      "Ignites you inflict deal Damage 12% faster",
      "12% increased Ignite Duration on Enemies",
      "Enemies Ignited by you have -5% to Fire Resistance"
    ],
    "bonusesZhCn": [
      "+1% 火焰抗性上限",
      "你受到的点燃强度降低 20%",
      "你造成的点燃的伤害生效速度加快 12%",
      "敌人被点燃的持续时间延长 12%",
      "被你点燃的敌人 -5% 火焰抗性"
    ],
    "bonusesZhTw": [
      "+1%最大火焰抗性",
      "減少20%你身上的點燃效果",
      "加快12%你造成的點燃造成傷害的速度",
      "增加12%敵人點燃持續時間",
      "被你點燃的敵人-5%火焰抗性"
    ]
  },
  {
    "variant": 22,
    "tier": "moderate",
    "key": "moderate infernal affinity",
    "en": "Moderate Infernal Affinity",
    "zhCn": "中阶狱炎亲和",
    "zhTw": "中階煉獄親和",
    "tag": "fire",
    "tagEn": "Fire",
    "tagZhCn": "火焰",
    "tagZhTw": "火焰",
    "bonusesEn": [
      "+1% to Maximum Fire Resistance",
      "20% reduced Magnitude of Ignite on you",
      "20% increased Elemental Infusion duration",
      "12% increased Fire Damage",
      "+1 to maximum Fire Infusions"
    ],
    "bonusesZhCn": [
      "+1% 火焰抗性上限",
      "你受到的点燃强度降低 20%",
      "元素灌注持续时间延长 20%",
      "火焰伤害提高 12%",
      "火焰灌注上限 +1"
    ],
    "bonusesZhTw": [
      "+1%最大火焰抗性",
      "減少20%你身上的點燃效果",
      "增加20%元素灌注持續時間",
      "增加12%火焰傷害",
      "+1最大火焰灌注"
    ]
  },
  {
    "variant": 23,
    "tier": "moderate",
    "key": "moderate glacial affinity",
    "en": "Moderate Glacial Affinity",
    "zhCn": "中阶冰川亲和",
    "zhTw": "中階冰川親和",
    "tag": "cold",
    "tagEn": "Cold",
    "tagZhCn": "冰霜",
    "tagZhTw": "冰冷",
    "bonusesEn": [
      "+1% to Maximum Cold Resistance",
      "20% reduced Freeze Duration on you",
      "20% increased Freeze Buildup",
      "12% increased Freeze Duration on Enemies",
      "Recover 1% of maximum Mana per second if you've Frozen a target in the past 8 seconds"
    ],
    "bonusesZhCn": [
      "+1% 冰霜抗性上限",
      "你被冻结的持续时间缩短 20%",
      "冻结积蓄值提高 20%",
      "敌人被冻结的持续时间延长 12%",
      "若过去 8 秒内你冻结过目标，每秒回复 1% 魔力上限"
    ],
    "bonusesZhTw": [
      "+1%最大冰冷抗性",
      "減少20%你身上的冰凍持續時間",
      "增加20%冰凍累積",
      "增加12%敵人身上的冰凍持續時間",
      "若你在過去8秒內使一名目標冰凍，每秒恢復1%最大魔力"
    ]
  },
  {
    "variant": 24,
    "tier": "moderate",
    "key": "moderate arctic affinity",
    "en": "Moderate Arctic Affinity",
    "zhCn": "中阶极地亲和",
    "zhTw": "中階極地親和",
    "tag": "cold",
    "tagEn": "Cold",
    "tagZhCn": "冰霜",
    "tagZhTw": "冰冷",
    "bonusesEn": [
      "+1% to Maximum Cold Resistance",
      "20% reduced Effect of Chill on you",
      "20% increased Chill Duration on Enemies",
      "30% increased Magnitude of Chill you inflict",
      "Enemies permanently take 2% increased Damage for each second they've ever been Chilled by you, up to a maximum of 10%"
    ],
    "bonusesZhCn": [
      "+1% 冰霜抗性上限",
      "你受到的冰缓效果降低 20%",
      "敌人被冰缓的持续时间延长 20%",
      "你造成的冰缓强度提高 30%",
      "敌人每受一秒你造成的冰缓影响，其受到的伤害永久提高 2%，上限为 10%"
    ],
    "bonusesZhTw": [
      "+1%最大冰冷抗性",
      "減少20%你所承受的冰緩效果",
      "增加20%敵人身上的冰緩持續時間",
      "增加30%你所施加之冰緩的幅度",
      "敵人根據被你冰緩的秒數，永久增加承受2%傷害，最多10%"
    ]
  },
  {
    "variant": 25,
    "tier": "moderate",
    "key": "moderate gelid affinity",
    "en": "Moderate Gelid Affinity",
    "zhCn": "中阶冰寒亲和",
    "zhTw": "中階冰冷親和",
    "tag": "cold",
    "tagEn": "Cold",
    "tagZhCn": "冰霜",
    "tagZhTw": "冰冷",
    "bonusesEn": [
      "+1% to Maximum Cold Resistance",
      "20% reduced Freeze Duration on you",
      "20% increased Elemental Infusion duration",
      "12% increased Cold Damage",
      "+1 to maximum Cold Infusions"
    ],
    "bonusesZhCn": [
      "+1% 冰霜抗性上限",
      "你被冻结的持续时间缩短 20%",
      "元素灌注持续时间延长 20%",
      "冰霜伤害提高 12%",
      "冰霜灌注上限 +1"
    ],
    "bonusesZhTw": [
      "+1%最大冰冷抗性",
      "減少20%你身上的冰凍持續時間",
      "增加20%元素灌注持續時間",
      "增加12%冰冷傷害",
      "+1最大冰冷灌注"
    ]
  },
  {
    "variant": 26,
    "tier": "moderate",
    "key": "moderate fulmination affinity",
    "en": "Moderate Fulmination Affinity",
    "zhCn": "中阶雷鸣亲和",
    "zhTw": "中階雷鳴親和",
    "tag": "lightning",
    "tagEn": "Lightning",
    "tagZhCn": "闪电",
    "tagZhTw": "閃電",
    "bonusesEn": [
      "+1% to Maximum Lightning Resistance",
      "20% reduced effect of Shock on you",
      "5% increased Attack and Cast Speed with Lightning Skills",
      "12% increased Lightning Damage",
      "+5 to Evasion Rating per 50 Lightning Damage taken from Hits Recently"
    ],
    "bonusesZhCn": [
      "+1%闪电抗性上限",
      "你受到的感电效果降低 20%",
      "闪电技能的攻击和施法速度提高 5%",
      "闪电伤害提高 12%",
      "近期每受到过 50 点击中闪电伤害，闪避值 +5"
    ],
    "bonusesZhTw": [
      "+1%最大閃電抗性",
      "減少20%你身上的感電效果",
      "閃電技能增加5%攻擊和施法速度",
      "增加12%閃電傷害",
      "近期每承受 50 點來自擊中的閃電傷害，+5閃避值"
    ]
  },
  {
    "variant": 27,
    "tier": "moderate",
    "key": "moderate static affinity",
    "en": "Moderate Static Affinity",
    "zhCn": "中阶静电亲和",
    "zhTw": "中階靜電親和",
    "tag": "lightning",
    "tagEn": "Lightning",
    "tagZhCn": "闪电",
    "tagZhTw": "閃電",
    "bonusesEn": [
      "+1% to Maximum Lightning Resistance",
      "20% reduced effect of Shock on you",
      "20% increased chance to Shock",
      "20% increased Magnitude of Shock you inflict",
      "Enemies you Shock are Blinded for 4 seconds"
    ],
    "bonusesZhCn": [
      "+1%闪电抗性上限",
      "你受到的感电效果降低 20%",
      "感电几率提高 20%",
      "你造成的感电强度提高 20%",
      "被你感电的敌人被致盲 4 秒"
    ],
    "bonusesZhTw": [
      "+1%最大閃電抗性",
      "減少20%你身上的感電效果",
      "增加20%感電機率",
      "增加20%你所施加之感電的幅度",
      "被你感電的敵人會被致盲，持續4秒"
    ]
  },
  {
    "variant": 28,
    "tier": "moderate",
    "key": "moderate charged affinity",
    "en": "Moderate Charged Affinity",
    "zhCn": "中阶充能亲和",
    "zhTw": "中階充能親和",
    "tag": "lightning",
    "tagEn": "Lightning",
    "tagZhCn": "闪电",
    "tagZhTw": "閃電",
    "bonusesEn": [
      "+1% to Maximum Lightning Resistance",
      "20% reduced effect of Shock on you",
      "20% increased Elemental Infusion duration",
      "12% increased Lightning Damage",
      "+1 to maximum Lightning Infusions"
    ],
    "bonusesZhCn": [
      "+1%闪电抗性上限",
      "你受到的感电效果降低 20%",
      "元素灌注持续时间延长 20%",
      "闪电伤害提高 12%",
      "闪电灌注上限 +1"
    ],
    "bonusesZhTw": [
      "+1%最大閃電抗性",
      "減少20%你身上的感電效果",
      "增加20%元素灌注持續時間",
      "增加12%閃電傷害",
      "+1最大閃電灌注"
    ]
  },
  {
    "variant": 29,
    "tier": "moderate",
    "key": "moderate entropy affinity",
    "en": "Moderate Entropy Affinity",
    "zhCn": "中阶熵增亲和",
    "zhTw": "中階熵滅親和",
    "tag": "chaos",
    "tagEn": "Chaos",
    "tagZhCn": "混沌",
    "tagZhTw": "混沌",
    "bonusesEn": [
      "+1% to Maximum Chaos Resistance",
      "+13% to Chaos Resistance",
      "23% increased Decay inflicted",
      "11% increased Withered Magnitude",
      "Withered you inflict has infinite Duration"
    ],
    "bonusesZhCn": [
      "+1% 混沌抗性上限",
      "混沌抗性 +13%",
      "施加的腐蚀提高 23%",
      "死亡凋零强度提高 11%",
      "你施加的死亡凋零具有无限持续时间"
    ],
    "bonusesZhTw": [
      "+1%最大混沌抗性",
      "+13%混沌抗性",
      "增加23%施加的腐蝕",
      "增加11%凋零幅度",
      "你造成的凋零有無限的持續時間"
    ]
  },
  {
    "variant": 30,
    "tier": "moderate",
    "key": "moderate viscera affinity",
    "en": "Moderate Viscera Affinity",
    "zhCn": "中阶脏腑亲和",
    "zhTw": "中階內臟親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "25% chance for Attacks to Maim on Hit against Bleeding Enemies",
      "12% increased Global Physical Damage",
      "12% increased Magnitude of Bleeding you inflict",
      "Bleeding you inflict deals damage 12% faster",
      "Bleeding you inflict on Low Life targets is Aggravated"
    ],
    "bonusesZhCn": [
      "攻击击中流血的敌人有 25% 的几率造成瘫痪",
      "物理伤害提高 12%",
      "你造成的流血强度提高 12%",
      "你造成的流血伤害生效速度加快 12%",
      "你对低血目标施加的流血为恶性"
    ],
    "bonusesZhTw": [
      "攻擊擊中流血的敵人時，有25%的機率造成癱瘓",
      "增加12%物理傷害",
      "增加12%你所施加之流血的幅度",
      "你造成的流血傷害加速12%",
      "你施加於貧血目標的流血會被加劇"
    ]
  },
  {
    "variant": 31,
    "tier": "moderate",
    "key": "moderate lancing affinity",
    "en": "Moderate Lancing Affinity",
    "zhCn": "中阶突刺亲和",
    "zhTw": "中階貫穿親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "Maim targets you Extract Impale from for 4 seconds",
      "12% increased Global Physical Damage",
      "12% increased Impale Magnitude",
      "You can apply +3 Maximum Impales on targets",
      "50% Surpassing chance to extract an additional Impale"
    ],
    "bonusesZhCn": [
      "从目标身上提取穿刺时，使其瘫痪，持续 4 秒",
      "物理伤害提高 12%",
      "穿刺强度提高 12%",
      "你可以对目标施加的穿刺上限 +3",
      "有 50% 溢出几率额外提取一层穿刺"
    ],
    "bonusesZhTw": [
      "癱瘓你抽取穿刺的目標，持續4秒",
      "增加12%物理傷害",
      "增加12%穿刺幅度",
      "+3你可以在目標身上施加的最大穿刺數量",
      "50%滿溢機率穿刺可以被額外抽取一次"
    ]
  },
  {
    "variant": 32,
    "tier": "moderate",
    "key": "moderate subdual affinity",
    "en": "Moderate Subdual Affinity",
    "zhCn": "中阶压制亲和",
    "zhTw": "中階制服親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "Enemies are Maimed for 4 seconds after becoming Unpinned",
      "12% increased Global Physical Damage",
      "33% increased Pin Buildup",
      "12% increased Pin Duration",
      "Damage with Critical Hits against Pinned targets is Lucky"
    ],
    "bonusesZhCn": [
      "敌人解除定身后受到 4 秒瘫痪",
      "物理伤害提高 12%",
      "定身积蓄值提高 33%",
      "定身持续时间提高 12%",
      "对被定身目标的暴击击中伤害为幸运"
    ],
    "bonusesZhTw": [
      "敵人釘身結束時會癱瘓4秒",
      "增加12%物理傷害",
      "增加33%釘身累積",
      "增加12%釘身持續時間",
      "對被釘身目標的暴擊傷害很幸運"
    ]
  },
  {
    "variant": 33,
    "tier": "moderate",
    "key": "moderate crushing affinity",
    "en": "Moderate Crushing Affinity",
    "zhCn": "中阶碾压亲和",
    "zhTw": "中階粉碎親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "Break 30% increased Armour",
      "12% increased Global Physical Damage",
      "30% increased Stun Buildup",
      "20% increased effect of Fully Broken Armour",
      "Break 33% of Armour on Heavy Stunning an Enemy"
    ],
    "bonusesZhCn": [
      "粉碎的护甲提高 30%",
      "物理伤害提高 12%",
      "晕眩积蓄值提高 30%",
      "护甲完全破损效果提高 20%",
      "重度晕眩一名敌人会粉碎 33% 的护甲"
    ],
    "bonusesZhTw": [
      "增加30%護甲值破壞",
      "增加12%物理傷害",
      "增加30%暈眩累積",
      "增加20%完全破甲的效果",
      "對一個敵人造成沉重暈眩時，破壞其33%護甲值"
    ]
  },
  {
    "variant": 34,
    "tier": "moderate",
    "key": "moderate osteomancy affinity",
    "en": "Moderate Osteomancy Affinity",
    "zhCn": "中阶白骨法术亲和",
    "zhTw": "中階骨術親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "10% increased Defiler Magnitude",
      "12% increased Global Physical Damage",
      "12% increased Damage with Bone Skills",
      "+2 to maximum Defiler",
      "10% chance to gain 1 Defiler when you Hit a Rare or Unique target with a Bone Skill"
    ],
    "bonusesZhCn": [
      "污染的强度提高 10%",
      "物理伤害提高 12%",
      "[Bone|骸骨]技能的伤害提高 12%",
      "污染上限 +2",
      "用[Bone|骸骨技能]击中稀有或传奇目标时，有 10% 的几率获得 1 层污染"
    ],
    "bonusesZhTw": [
      "增加10%褻瀆者幅度",
      "增加12%物理傷害",
      "增加12%[Bone|骸骨]技能的傷害",
      "+2最大褻瀆者",
      "當你以[Bone|骸骨]技能擊中一名稀有或傳奇目標時，有10%機率獲得1層褻瀆者"
    ]
  },
  {
    "variant": 35,
    "tier": "moderate",
    "key": "moderate root affinity",
    "en": "Moderate Root Affinity",
    "zhCn": "中阶根须亲和",
    "zhTw": "中階根源親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "12% increased Skill Effect Duration for Plant Skills",
      "12% increased Global Physical Damage",
      "12% increased Damage with Plant Skills",
      "Plants have a 12% chance to immediately Overgrow",
      "Physical Damage with Plant Skills is Pinning"
    ],
    "bonusesZhCn": [
      "植物技能的效果持续时间延长 12%",
      "物理伤害提高 12%",
      "植物技能的伤害提高 12%",
      "植物有 12% 的几率立即蔓生",
      "植物技能的物理伤害会定身敌人"
    ],
    "bonusesZhTw": [
      "增加12%植物技能的持續時間",
      "增加12%物理傷害",
      "植物技能增加12%傷害",
      "植物有12%機率立即過度生長",
      "植物技能的物理傷害會釘身"
    ]
  },
  {
    "variant": 36,
    "tier": "moderate",
    "key": "moderate leadership affinity",
    "en": "Moderate Leadership Affinity",
    "zhCn": "中阶统御亲和",
    "zhTw": "中階領導親和",
    "tag": "minion",
    "tagEn": "Minion",
    "tagZhCn": "召唤生物",
    "tagZhTw": "召喚物",
    "bonusesEn": [
      "Minions have 12% increased maximum Life",
      "Minions have 15% additional Physical Damage Reduction",
      "Minions Regenerate 1% of maximum Life per second",
      "Minions have +11% to Chaos Resistance",
      "12% increased Reservation Efficiency of Minion Skills"
    ],
    "bonusesZhCn": [
      "召唤生物的生命上限提高 12%",
      "召唤生物有 15% 额外物理伤害减免",
      "召唤生物每秒回复 1% 生命",
      "召唤生物有 +11% 混沌抗性",
      "召唤生物技能的保留效能提高 12%"
    ],
    "bonusesZhTw": [
      "召喚物增加12%最大生命",
      "召喚物有15%額外物理傷害減免",
      "召喚物每秒回復1%最大生命",
      "召喚物+11%混沌抗性",
      "召喚物技能增加12%保留效用"
    ]
  },
  {
    "variant": 37,
    "tier": "moderate",
    "key": "moderate horde affinity",
    "en": "Moderate Horde Affinity",
    "zhCn": "中阶部族亲和",
    "zhTw": "中階群體親和",
    "tag": "minion",
    "tagEn": "Minion",
    "tagZhCn": "召唤生物",
    "tagZhTw": "召喚物",
    "bonusesEn": [
      "20% increased Minion Duration",
      "Minions have 12% increased Movement Speed",
      "Temporary Minion Skills have +1 to Limit of Minions summoned",
      "Minions deal 20% increased Damage",
      "Temporary Minion Skills have +2 to Limit of Minions summoned"
    ],
    "bonusesZhCn": [
      "召唤生物持续时间延长 20%",
      "召唤生物的移动速度提高 12%",
      "临时召唤生物技能的召唤生物上限 +1",
      "召唤生物的伤害提高 20%",
      "临时召唤生物技能的召唤生物上限 +2"
    ],
    "bonusesZhTw": [
      "增加20%召喚物持續時間",
      "增加12%召喚物移動速度",
      "暫時召喚物技能具有 +1 召出召喚物上限",
      "增加20%召喚物造成的傷害",
      "暫時召喚物技能具有 +2 召出召喚物上限"
    ]
  },
  {
    "variant": 38,
    "tier": "moderate",
    "key": "moderate bond affinity",
    "en": "Moderate Bond Affinity",
    "zhCn": "中阶羁绊亲和",
    "zhTw": "中階羈絆親和",
    "tag": "minion",
    "tagEn": "Minion",
    "tagZhCn": "召唤生物",
    "tagZhTw": "召喚物",
    "bonusesEn": [
      "Companions have 5% increased Movement Speed",
      "Companions have +22% to all Elemental Resistances",
      "Companions have 30% increased maximum Life",
      "18% increased Reservation Efficiency of Companion Skills",
      "Recover 15% of your maximum Life over 4 seconds when a Companion Revives"
    ],
    "bonusesZhCn": [
      "伙伴的移动速度提高 5%",
      "伙伴的所有元素抗性 +22%",
      "伙伴的生命上限提高 30%",
      "伙伴技能的保留效能提高 18%",
      "你的伙伴复活时，在 4 秒内回复 15% 生命上限"
    ],
    "bonusesZhTw": [
      "增加5%盟友移動速度",
      "盟友具有+22%全元素抗性",
      "增加30%盟友的最大生命",
      "盟友技能增加18%保留效用",
      "當你的盟友復活時，在4秒內恢復你最大生命的15%"
    ]
  },
  {
    "variant": 39,
    "tier": "moderate",
    "key": "moderate adjuration affinity",
    "en": "Moderate Adjuration Affinity",
    "zhCn": "中阶号令亲和",
    "zhTw": "中階懇求親和",
    "tag": "minion",
    "tagEn": "Minion",
    "tagZhCn": "召唤生物",
    "tagZhTw": "召喚物",
    "bonusesEn": [
      "Minions deal 20% increased Damage with Command Skills",
      "20% increased Duration of each Puppet Master stack",
      "35% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill",
      "Minions deal 12% increased Damage with Command Skills",
      "+1 maximum stacks of Puppet Master"
    ],
    "bonusesZhCn": [
      "召唤生物使用命令技能造成的伤害提高 20%",
      "每层傀儡大师的持续时间延长 20%",
      "使用命令技能时，有 35% 的溢出几率获得一层傀儡大师",
      "召唤生物使用命令技能造成的伤害提高 12%",
      "+1 傀儡大师层数上限"
    ],
    "bonusesZhTw": [
      "增加20%召喚物的號令技能造成的傷害",
      "增加20%每層傀儡大師的持續時間",
      "每當你使用號令技能時，有35%滿溢機率獲得一層傀儡大師",
      "增加12%召喚物的號令技能造成的傷害",
      "+1最大魁儡大師層數"
    ]
  },
  {
    "variant": 40,
    "tier": "moderate",
    "key": "moderate vitae affinity",
    "en": "Moderate Vitae Affinity",
    "zhCn": "中阶生机亲和",
    "zhTw": "中階生命親和",
    "tag": "life",
    "tagEn": "Life",
    "tagZhCn": "生命",
    "tagZhTw": "生命",
    "bonusesEn": [
      "Regenerate 0.5% of maximum Life per second",
      "4% increased maximum Life",
      "10% of Damage taken Recouped as Life",
      "25% increased Life Regeneration rate",
      "You count as on Full Life while you are on Low Life"
    ],
    "bonusesZhCn": [
      "生命每秒再生 0.5%",
      "生命上限提高 4%",
      "将所受伤害的10%吸纳为生命",
      "生命再生率提高 25%",
      "你处于低血时，视作满血"
    ],
    "bonusesZhTw": [
      "每秒回復0.5%生命",
      "增加4%最大生命",
      "承受的10%傷害補償為生命",
      "增加25%生命回復率",
      "你貧血時視為滿血"
    ]
  },
  {
    "variant": 41,
    "tier": "moderate",
    "key": "moderate thirst affinity",
    "en": "Moderate Thirst Affinity",
    "zhCn": "中阶渴求亲和",
    "zhTw": "中階渴望親和",
    "tag": "life",
    "tagEn": "Life",
    "tagZhCn": "生命",
    "tagZhTw": "生命",
    "bonusesEn": [
      "20% increased Life Recovery from Flasks",
      "4% increased maximum Life",
      "33% increased Life Flask Charges gained",
      "25% increased Life Regeneration rate",
      "Life Flasks gain 1 charges per Second"
    ],
    "bonusesZhCn": [
      "药剂的生命回复提高 20%",
      "生命上限提高 4%",
      "获得的生命药剂充能提高 33%",
      "生命再生率提高 25%",
      "生命药剂每秒获得 1 次充能"
    ],
    "bonusesZhTw": [
      "增加20%藥劑的生命恢復",
      "增加4%最大生命",
      "增加33%生命藥劑充能獲取",
      "增加25%生命回復率",
      "生命藥劑每秒獲得1充能"
    ]
  },
  {
    "variant": 42,
    "tier": "moderate",
    "key": "moderate hunger affinity",
    "en": "Moderate Hunger Affinity",
    "zhCn": "中阶饥饿亲和",
    "zhTw": "中階飢餓親和",
    "tag": "life",
    "tagEn": "Life",
    "tagZhCn": "生命",
    "tagZhTw": "生命",
    "bonusesEn": [
      "33% increased amount of Life Leeched",
      "4% increased maximum Life",
      "Recover 2% of maximum Life on Kill",
      "30% increased Damage while Leeching Life",
      "Leech Life 12% faster"
    ],
    "bonusesZhCn": [
      "生命偷取量提高 33%",
      "生命上限提高 4%",
      "生命在击败敌人时恢复 2%",
      "偷取生命时伤害提高 30%",
      "生命偷取速度加快 12%"
    ],
    "bonusesZhTw": [
      "增加33%生命偷取量",
      "增加4%最大生命",
      "擊殺時恢復2%生命",
      "偷取生命時，增加30%傷害",
      "加快12%生命偷取速度"
    ]
  },
  {
    "variant": 43,
    "tier": "moderate",
    "key": "moderate sanguimancy affinity",
    "en": "Moderate Sanguimancy Affinity",
    "zhCn": "中阶血咒亲和",
    "zhTw": "中階血術親和",
    "tag": "life",
    "tagEn": "Life",
    "tagZhCn": "生命",
    "tagZhTw": "生命",
    "bonusesEn": [
      "25% of Spell Mana Cost Converted to Life Cost",
      "4% increased maximum Life",
      "10% of Damage taken Recouped as Life",
      "25% increased Life Regeneration rate",
      "20% increased Life Cost Efficiency"
    ],
    "bonusesZhCn": [
      "法术魔力消耗的 25% 转化为生命消耗",
      "生命上限提高 4%",
      "将所受伤害的10%吸纳为生命",
      "生命再生率提高 25%",
      "生命消耗效能提高 20%"
    ],
    "bonusesZhTw": [
      "25%法術魔力消耗轉換為生命消耗",
      "增加4%最大生命",
      "承受的10%傷害補償為生命",
      "增加25%生命回復率",
      "增加20%生命消耗效用"
    ]
  },
  {
    "variant": 44,
    "tier": "moderate",
    "key": "moderate anima affinity",
    "en": "Moderate Anima Affinity",
    "zhCn": "中阶灵魄亲和",
    "zhTw": "中階靈魂親和",
    "tag": "mana",
    "tagEn": "Mana",
    "tagZhCn": "魔力",
    "tagZhTw": "魔力",
    "bonusesEn": [
      "12% increased Mana Cost Efficiency",
      "4% increased maximum Mana",
      "8% of Damage is taken from Mana before Life",
      "8% increased Mana Recovery rate",
      "You count as on Full Mana while you are on Low Mana"
    ],
    "bonusesZhCn": [
      "魔力消耗效能提高 12%",
      "魔力上限提高 4%",
      "8% 的伤害优先从魔力扣除",
      "魔力回复率提高 8%",
      "你处于低魔时，视作满魔"
    ],
    "bonusesZhTw": [
      "增加12%魔力消耗效用",
      "增加4%最大魔力",
      "生命值所受的8%傷害由魔力扣除",
      "增加8%魔力恢復率",
      "你貧魔時視為滿魔力"
    ]
  },
  {
    "variant": 45,
    "tier": "moderate",
    "key": "moderate welling affinity",
    "en": "Moderate Welling Affinity",
    "zhCn": "中阶涌流亲和",
    "zhTw": "中階湧動親和",
    "tag": "mana",
    "tagEn": "Mana",
    "tagZhCn": "魔力",
    "tagZhTw": "魔力",
    "bonusesEn": [
      "20% increased Mana Recovery from Flasks",
      "4% increased maximum Mana",
      "33% increased Mana Flask Charges gained",
      "30% increased Mana Regeneration Rate",
      "Mana Flasks gain 1 charges per Second"
    ],
    "bonusesZhCn": [
      "药剂的魔力回复提高 20%",
      "魔力上限提高 4%",
      "获得的魔力药剂充能提高 33%",
      "魔力再生率提高 30%",
      "魔力药剂每秒获得 1 次充能"
    ],
    "bonusesZhTw": [
      "增加20%藥劑的魔力恢復",
      "增加4%最大魔力",
      "增加33%魔力藥劑充能獲取",
      "增加30%魔力回復率",
      "魔力藥劑每秒獲得1充能"
    ]
  },
  {
    "variant": 46,
    "tier": "moderate",
    "key": "moderate satiety affinity",
    "en": "Moderate Satiety Affinity",
    "zhCn": "中阶饱足亲和",
    "zhTw": "中階飽足親和",
    "tag": "mana",
    "tagEn": "Mana",
    "tagZhCn": "魔力",
    "tagZhTw": "魔力",
    "bonusesEn": [
      "33% increased amount of Mana Leeched",
      "4% increased maximum Mana",
      "Recover 2% of maximum Mana on Kill",
      "30% increased Damage while Leeching Mana",
      "Leech Mana 12% faster"
    ],
    "bonusesZhCn": [
      "魔力偷取量提高 33%",
      "魔力上限提高 4%",
      "魔力在击败敌人时恢复 2%",
      "偷取魔力时伤害提高 30%",
      "魔力偷取速度加快 12%"
    ],
    "bonusesZhTw": [
      "增加33%魔力偷取量",
      "增加4%最大魔力",
      "擊殺時恢復2%魔力",
      "偷取魔力時，增加30%傷害",
      "加快12%魔力偷取速度"
    ]
  },
  {
    "variant": 47,
    "tier": "moderate",
    "key": "moderate resilience affinity",
    "en": "Moderate Resilience Affinity",
    "zhCn": "中阶坚韧亲和",
    "zhTw": "中階韌性親和",
    "tag": "armour",
    "tagEn": "Armour",
    "tagZhCn": "护甲",
    "tagZhTw": "護甲",
    "bonusesEn": [
      "+12% of Armour also applies to Elemental Damage",
      "16% increased Armour",
      "30% increased Stun Threshold",
      "30% increased Armour from Equipped Body Armour",
      "Defend with 150% of Armour while on Low Life"
    ],
    "bonusesZhCn": [
      "+12% 的护甲同样作用于元素伤害",
      "护甲提高 16%",
      "晕眩阈值提高 30%",
      "装备身体护甲的护甲提高 30%",
      "处于低血时，以 150% 的护甲进行防御"
    ],
    "bonusesZhTw": [
      "+12%的護甲值也會套用至元素傷害",
      "增加16%護甲值",
      "增加30%暈眩門檻",
      "來自已裝備身體護甲的護甲值增加30%",
      "貧血時以150%的護甲防禦"
    ]
  },
  {
    "variant": 48,
    "tier": "moderate",
    "key": "moderate elusion affinity",
    "en": "Moderate Elusion Affinity",
    "zhCn": "中阶闪避亲和",
    "zhTw": "中階閃避親和",
    "tag": "evasion",
    "tagEn": "Evasion",
    "tagZhCn": "闪避",
    "tagZhTw": "閃避",
    "bonusesEn": [
      "Gain Deflection Rating equal to 16% of Evasion Rating",
      "16% increased Evasion Rating",
      "Prevent +1% of Damage from Deflected Hits",
      "30% increased Evasion Rating from Equipped Body Armour",
      "Recover 2% of the total Evasion Rating on your Equipped Items as Life over 4 seconds when you Deflect a Hit"
    ],
    "bonusesZhCn": [
      "获得相当于闪避值 16% 的偏转值",
      "闪避值提高 16%",
      "阻挡+1%受到的偏转击中伤害",
      "来自你身体护甲的闪避值提高 30%",
      "你偏转击中时，在 4 秒内将已装备物品总闪避值的 2% 回复为生命"
    ],
    "bonusesZhTw": [
      "獲得等同16%閃避值的偏斜值",
      "增加16%閃避值",
      "抵禦偏斜擊中的+1%傷害",
      "來自已裝備身體護甲的閃避值增加30%",
      "當你偏斜一次擊中時，在4秒內恢復等同於你裝備物品2%閃避值的生命"
    ]
  },
  {
    "variant": 49,
    "tier": "moderate",
    "key": "moderate aegis affinity",
    "en": "Moderate Aegis Affinity",
    "zhCn": "中阶护盾亲和",
    "zhTw": "中階神盾親和",
    "tag": "energy_shield",
    "tagEn": "Energy Shield",
    "tagZhCn": "能量护盾",
    "tagZhTw": "能量護盾",
    "bonusesEn": [
      "12% faster start of Energy Shield Recharge",
      "16% increased maximum Energy Shield",
      "Add 20% of maximum Energy Shield to your Ailment Threshold",
      "Add 20% of maximum Energy Shield to your Stun Threshold",
      "10% of Physical Damage taken Recouped as Energy Shield"
    ],
    "bonusesZhCn": [
      "能量护盾充能时间提前 12%",
      "能量护盾上限提高 16%",
      "最大能量护盾的 20% 加入你的异常状态阈值",
      "最大能量护盾的 20% 加入你的晕眩阈值",
      "受到的物理伤害的 10% 被吸纳为能量护盾"
    ],
    "bonusesZhTw": [
      "能量護盾開始充能速度加快12%",
      "增加16%最大能量護盾",
      "增加等同於你20%最大能量護盾的異常狀態門檻",
      "增加等同於你20%最大能量護盾的暈眩門檻",
      "承受的的10%物理傷害會補償為能量護盾"
    ]
  },
  {
    "variant": 50,
    "tier": "moderate",
    "key": "moderate initiative affinity",
    "en": "Moderate Initiative Affinity",
    "zhCn": "中阶先机亲和",
    "zhTw": "中階先手親和",
    "tag": "critical",
    "tagEn": "Critical",
    "tagZhCn": "暴击",
    "tagZhTw": "暴擊",
    "bonusesEn": [
      "Opening Blows have 15% increased Critical Damage Bonus",
      "Hits against you have 20% reduced Critical Damage Bonus",
      "Opening Blows have 12% increased Critical Hit Chance",
      "15% increased Critical Damage Bonus",
      "Opening Blows have +2% to Critical Hit Chance"
    ],
    "bonusesZhCn": [
      "起手重击的暴击伤害加成提高 15%",
      "对你的击中的暴击伤害加成降低 20%",
      "起手重击的暴击率提高 12%",
      "暴击伤害加成提高 15%",
      "起手打击的暴击率 +2%"
    ],
    "bonusesZhTw": [
      "增加15%起手打擊的暴擊傷害加成",
      "對你的擊中減少20%暴擊傷害加成",
      "起手打擊增加12%暴擊率",
      "增加15%暴擊傷害加成",
      "增加+2%起手打擊的暴擊率"
    ]
  },
  {
    "variant": 51,
    "tier": "moderate",
    "key": "moderate marksman affinity",
    "en": "Moderate Marksman Affinity",
    "zhCn": "中阶神射亲和",
    "zhTw": "中階射手親和",
    "tag": "critical",
    "tagEn": "Critical",
    "tagZhCn": "暴击",
    "tagZhTw": "暴擊",
    "bonusesEn": [
      "15% increased Effect of your Mark Skills",
      "Hits against you have 20% reduced Critical Damage Bonus",
      "15% increased Critical Damage Bonus",
      "+1% to Critical Hit Chance against Marked enemies",
      "Your Marked targets take 7% increased Damage from Critical Hits"
    ],
    "bonusesZhCn": [
      "你的印记技能效果提高 15%",
      "对你的击中的暴击伤害加成降低 20%",
      "暴击伤害加成提高 15%",
      "对被标记的敌人造成的暴击率 +1%",
      "你的标记目标受到的暴击伤害提高 7%"
    ],
    "bonusesZhTw": [
      "增加15%你的印記技能效果",
      "對你的擊中減少20%暴擊傷害加成",
      "增加15%暴擊傷害加成",
      "+1%對已標記敵人的暴擊率",
      "你已標記的目標增加7%暴擊承受傷害"
    ]
  },
  {
    "variant": 52,
    "tier": "moderate",
    "key": "moderate reaper affinity",
    "en": "Moderate Reaper Affinity",
    "zhCn": "中阶收割亲和",
    "zhTw": "中階收割親和",
    "tag": "critical",
    "tagEn": "Critical",
    "tagZhCn": "暴击",
    "tagZhTw": "暴擊",
    "bonusesEn": [
      "15% increased Critical Damage Bonus if you have Culled an Enemy Recently",
      "Hits against you have 20% reduced Critical Damage Bonus",
      "15% increased Critical Hit Chance if you have Culled an Enemy Recently",
      "12% increased Culling Strike Threshold",
      "1% increased Critical Damage Bonus per 5% increased Culling Strike Threshold"
    ],
    "bonusesZhCn": [
      "若你近期曾终结敌人，暴击伤害加成提高 15%",
      "对你的击中的暴击伤害加成降低 20%",
      "若你近期曾终结敌人，暴击率提高 15%",
      "终结阈值提高 12%",
      "每有 5% 的终结阈值提高，暴击伤害加成提高 1%"
    ],
    "bonusesZhTw": [
      "若你近期有撲殺一名敵人，增加15%暴擊傷害加成",
      "對你的擊中減少20%暴擊傷害加成",
      "若你近期撲殺了一名敵人，增加15%暴擊率",
      "增加12%撲殺門檻",
      "每5%已增加的撲殺門檻，即增加1%暴擊傷害加成"
    ]
  },
  {
    "variant": 53,
    "tier": "moderate",
    "key": "moderate skulking affinity",
    "en": "Moderate Skulking Affinity",
    "zhCn": "中阶匿踪亲和",
    "zhTw": "中階潛行親和",
    "tag": "critical",
    "tagEn": "Critical",
    "tagZhCn": "暴击",
    "tagZhTw": "暴擊",
    "bonusesEn": [
      "15% increased Critical Damage Bonus with Ambushing Skills",
      "Hits against you have 20% reduced Critical Damage Bonus",
      "15% increased Critical Hit chance with Ambushing Skills",
      "12% increased Critical Damage Bonus",
      "+2% to Critical Hit chance with Ambushing Skills"
    ],
    "bonusesZhCn": [
      "伏击技能的暴击伤害加成提高 15%",
      "对你的击中的暴击伤害加成降低 20%",
      "伏击技能的暴击率提高 15%",
      "暴击伤害加成提高 12%",
      "伏击技能的暴击率 +2%"
    ],
    "bonusesZhTw": [
      "伏擊技能增加15%暴擊傷害加成",
      "對你的擊中減少20%暴擊傷害加成",
      "伏擊技能增加15%暴擊率",
      "增加12%暴擊傷害加成",
      "+2%伏擊技能的暴擊率"
    ]
  },
  {
    "variant": 54,
    "tier": "moderate",
    "key": "moderate agility affinity",
    "en": "Moderate Agility Affinity",
    "zhCn": "中阶灵巧亲和",
    "zhTw": "中階敏捷親和",
    "tag": "speed",
    "tagEn": "Speed",
    "tagZhCn": "速度",
    "tagZhTw": "速度",
    "bonusesEn": [
      "3% increased Movement Speed",
      "Buffs on you expire 5% slower",
      "Remove a random Ailment when you start Sprinting",
      "8% increased Movement Speed while Sprinting",
      "Cannot be Heavy Stunned while Sprinting if you've been Hit Recently"
    ],
    "bonusesZhCn": [
      "移动速度提高 3%",
      "你受到的增益消减速度减慢 5%",
      "开始冲刺时，随机移除一个异常状态",
      "奔跑时移动速度提高 8%",
      "若你近期被击中过，冲刺时无法被重度晕眩"
    ],
    "bonusesZhTw": [
      "增加3%移動速度",
      "你身上的增益效果減緩5%失效",
      "當你開始衝刺時，隨機移除一個異常狀態",
      "衝刺時增加8%移動速度",
      "若你近期受到擊中，則衝刺期間無法被沉重暈眩"
    ]
  },
  {
    "variant": 55,
    "tier": "moderate",
    "key": "moderate tumble affinity",
    "en": "Moderate Tumble Affinity",
    "zhCn": "中阶翻滚亲和",
    "zhTw": "中階翻滾親和",
    "tag": "speed",
    "tagEn": "Speed",
    "tagZhCn": "速度",
    "tagZhTw": "速度",
    "bonusesEn": [
      "3% increased Movement Speed",
      "12% faster Dodge Roll if you haven't Dodge Rolled Recently",
      "Remove a random Ailment when you Dodge Roll if you haven't Dodge Rolled Recently",
      "+1 metre to Dodge Roll distance if you haven't Dodge Rolled Recently",
      "Your speed is unaffected by Slows while Dodge Rolling"
    ],
    "bonusesZhCn": [
      "移动速度提高 3%",
      "若你近期未闪避翻滚，闪避翻滚速度提高 12%",
      "若你近期未闪避翻滚，则在闪避翻滚时随机移除一个异常状态",
      "若你近期未进行闪避翻滚，闪避翻滚距离 +1 米",
      "闪避翻滚时，你的速度不受减速影响"
    ],
    "bonusesZhTw": [
      "增加3%移動速度",
      "若你近期沒有閃避翻滾，你的翻滾會加速12%",
      "若你近期沒有閃避翻滾，閃避翻滾時隨機移除一個異常狀態",
      "若你近期沒有使用過閃避翻滾，閃避翻滾距離+1公尺",
      "你閃避翻滾時的速度不受緩速影響"
    ]
  },
  {
    "variant": 56,
    "tier": "moderate",
    "key": "moderate alacrity affinity",
    "en": "Moderate Alacrity Affinity",
    "zhCn": "中阶迅捷亲和",
    "zhTw": "中階迅捷親和",
    "tag": "speed",
    "tagEn": "Speed",
    "tagZhCn": "速度",
    "tagZhTw": "速度",
    "bonusesEn": [
      "3% increased Movement Speed",
      "10% reduced Slowing Potency of Debuffs on You",
      "10% increased Cooldown Recovery Rate",
      "5% increased Cooldown Recovery Rate per different Skill with a Cooldown you've used Recently",
      "10% increased Damage with Hits per different Skill on Cooldown"
    ],
    "bonusesZhCn": [
      "移动速度提高 3%",
      "你受到的异常状态的减速强度降低 10%",
      "冷却回复速度提高 10%",
      "近期每使用一种拥有冷却的不同技能，冷却回复速度提高 5%",
      "每有一种不同的技能处于冷却中，击中造成的伤害提高 10%"
    ],
    "bonusesZhTw": [
      "增加3%移動速度",
      "減少10%你身上的減益效果緩速程度",
      "增加10%冷卻時間恢復率",
      "近期每使用一個不同的有冷卻時間的技能，增加5%冷卻時間恢復率",
      "每有一個不同的技能處於冷卻中，增加10%擊中傷害"
    ]
  },
  {
    "variant": 57,
    "tier": "moderate",
    "key": "moderate influence affinity",
    "en": "Moderate Influence Affinity",
    "zhCn": "中阶影响亲和",
    "zhTw": "中階影響親和",
    "tag": "aura",
    "tagEn": "Aura",
    "tagZhCn": "光环",
    "tagZhTw": "光環",
    "bonusesEn": [
      "6% increased Reservation Efficiency of Aura Skills",
      "Aura Skills have 12% increased Magnitudes",
      "Allies in your Presence have +11% to Chaos Resistance",
      "16% increased Presence Area of Effect",
      "Allies in your Presence have +12% to all Elemental Resistances"
    ],
    "bonusesZhCn": [
      "光环技能的保留效能提高 6%",
      "光环技能的强度提高 12%",
      "在场友军的混沌抗性 +11%",
      "在场范围提高 16%",
      "在场的友军的所有元素抗性 +12%"
    ],
    "bonusesZhTw": [
      "增加6%光環技能的保留效用",
      "光環技能增加12%幅度",
      "你存在範圍內的友方擁有+11%混沌抗性",
      "增加16%存在範圍的範圍效果",
      "+12%處於你存在範圍中的友方全元素抗性"
    ]
  },
  {
    "variant": 58,
    "tier": "moderate",
    "key": "moderate vigour affinity",
    "en": "Moderate Vigour Affinity",
    "zhCn": "中阶活力亲和",
    "zhTw": "中階活力親和",
    "tag": "aura",
    "tagEn": "Aura",
    "tagZhCn": "光环",
    "tagZhTw": "光環",
    "bonusesEn": [
      "6% increased Reservation Efficiency of Aura Skills",
      "Aura Skills have 12% increased Magnitudes",
      "Regenerate 1% of maximum Life per second while an Ally is in your Presence",
      "16% increased Presence Area of Effect",
      "Allies in your Presence Regenerate 1% of their Maximum Life per second"
    ],
    "bonusesZhCn": [
      "光环技能的保留效能提高 6%",
      "光环技能的强度提高 12%",
      "在场有友军时，每秒再生 1% 生命上限",
      "在场范围提高 16%",
      "在场的友军每秒再生生命上限 1% 的生命"
    ],
    "bonusesZhTw": [
      "增加6%光環技能的保留效用",
      "光環技能增加12%幅度",
      "當你的存在範圍有一名友方時，每秒回復1%最大生命",
      "增加16%存在範圍的範圍效果",
      "處於你的存在範圍中的友方每秒回復1%最大生命"
    ]
  },
  {
    "variant": 59,
    "tier": "moderate",
    "key": "moderate morale affinity",
    "en": "Moderate Morale Affinity",
    "zhCn": "中阶士气亲和",
    "zhTw": "中階士氣親和",
    "tag": "aura",
    "tagEn": "Aura",
    "tagZhCn": "光环",
    "tagZhTw": "光環",
    "bonusesEn": [
      "6% increased Reservation Efficiency of Aura Skills",
      "Aura Skills have 12% increased Magnitudes",
      "50% increased Mana Regeneration Rate while an Ally is in your Presence",
      "16% increased Presence Area of Effect",
      "Allies in your Presence have 50% increased Mana Regeneration Rate"
    ],
    "bonusesZhCn": [
      "光环技能的保留效能提高 6%",
      "光环技能的强度提高 12%",
      "在场有友军时，魔力再生速度提高 50%",
      "在场范围提高 16%",
      "在场友军的魔力再生速度提高 50%"
    ],
    "bonusesZhTw": [
      "增加6%光環技能的保留效用",
      "光環技能增加12%幅度",
      "當你的存在範圍內有一名友方時，增加50%魔力回復率",
      "增加16%存在範圍的範圍效果",
      "你存在範圍內的友方會增加50%魔力回復率"
    ]
  },
  {
    "variant": 60,
    "tier": "moderate",
    "key": "moderate enhancement affinity",
    "en": "Moderate Enhancement Affinity",
    "zhCn": "中阶强化亲和",
    "zhTw": "中階強化親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "14% increased Attack Damage",
      "+0.1 metres to Melee Strike Range",
      "4% increased Attack Speed",
      "+0.2 metres to Melee Strike Range",
      "Strikes deal Splash Damage"
    ],
    "bonusesZhCn": [
      "攻击伤害提高 14%",
      "+0.1 米近战打击范围",
      "攻击速度提高 4%",
      "+0.2 米近战打击范围",
      "打击造成溅射伤害"
    ],
    "bonusesZhTw": [
      "增加14%攻擊傷害",
      "+0.1公尺近戰打擊範圍",
      "增加4%攻擊速度",
      "+0.2公尺近戰打擊範圍",
      "打擊造成擴散傷害"
    ]
  },
  {
    "variant": 61,
    "tier": "moderate",
    "key": "moderate bastion affinity",
    "en": "Moderate Bastion Affinity",
    "zhCn": "中阶堡垒亲和",
    "zhTw": "中階堡壘親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "15% increased Block chance",
      "Your Heavy Stun buildup empties 25% faster",
      "4% increased Attack Speed",
      "+1% to maximum Block chance",
      "30% increased Attack Damage if you've Blocked a Hit with a Blocking Skill Recently"
    ],
    "bonusesZhCn": [
      "格挡几率提高 15%",
      "你的重度晕眩积蓄清空速度加快 25%",
      "攻击速度提高 4%",
      "+1% 格挡几率上限",
      "若你近期使用格挡技能格挡过一次击中，攻击伤害提高 30%"
    ],
    "bonusesZhTw": [
      "增加15%格擋機率",
      "你的沉重暈眩累積消退速度加快25%",
      "增加4%攻擊速度",
      "+1%至最大格擋機率",
      "若你近期以格擋技能格擋了一次擊中，增加30%攻擊傷害"
    ]
  },
  {
    "variant": 62,
    "tier": "moderate",
    "key": "moderate berserk affinity",
    "en": "Moderate Berserk Affinity",
    "zhCn": "中阶盛怒亲和",
    "zhTw": "中階狂暴親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "Gain 5 Rage when Hit by an Enemy",
      "Gain 2 Rage on Hit",
      "6% chance that if you would gain Rage on Hit, you instead gain up to your maximum Rage",
      "+3 to Maximum Rage",
      "6% increased Skill Speed while at maximum Rage"
    ],
    "bonusesZhCn": [
      "被敌人击中时获得 5 点怒火",
      "击中时获得 2 点怒火",
      "击中获得怒火时，有 6% 的几率改为获得达到层数上限的怒火",
      "+3 怒火上限",
      "处于怒火上限时，技能速度提高 6%"
    ],
    "bonusesZhTw": [
      "遭敵人擊中時，獲得5層盛怒",
      "擊中時獲得2層盛怒",
      "擊中時有6%機率不會獲得盛怒，而是獲得最大盛怒",
      "+3層最大盛怒",
      "盛怒全滿時增加6%技能速度"
    ]
  },
  {
    "variant": 63,
    "tier": "moderate",
    "key": "moderate flow affinity",
    "en": "Moderate Flow Affinity",
    "zhCn": "中阶流转亲和",
    "zhTw": "中階流動親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "Skills lose Combo 20% slower",
      "20% chance to build an additional Combo on Hit",
      "4% increased Attack Speed",
      "Skills deal 4% increased Damage per Combo consumed",
      "Recover 1% of maximum Life over 4 seconds per Combo expended for skill use"
    ],
    "bonusesZhCn": [
      "技能失去连击的速度降低 20%",
      "击中时有 20% 的几率额外积累一次连击",
      "攻击速度提高 4%",
      "每消耗一个连击，技能伤害提高 4%",
      "使用技能时每消耗一点连击，在 4 秒内回复 1% 生命上限"
    ],
    "bonusesZhTw": [
      "技能失去連擊的速度減緩20%",
      "擊中時有20%機率額外累積一個連擊",
      "增加4%攻擊速度",
      "技能每消耗1連擊，即增加4%造成的傷害",
      "技能每1消耗的連擊都會使你在4秒內恢復1%最大生命"
    ]
  },
  {
    "variant": 64,
    "tier": "moderate",
    "key": "moderate boast affinity",
    "en": "Moderate Boast Affinity",
    "zhCn": "中阶夸耀亲和",
    "zhTw": "中階誇耀親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "Empowered Attacks deal 20% increased Damage",
      "12% increased total Power counted by Warcries",
      "Warcries Empower an additional Attack",
      "Warcry Skills have 20% increased Area of Effect",
      "Empowered Attacks Gain 8% of Damage as Extra Physical Damage"
    ],
    "bonusesZhCn": [
      "强化攻击造成的伤害提高 20%",
      "战吼计入的总威力值提高 12%",
      "战吼额外被强化 1 次攻击",
      "战吼技能的效果范围提高 20%",
      "被强化攻击获得等同于 8% 伤害的额外物理伤害"
    ],
    "bonusesZhTw": [
      "增加20%強化攻擊造成的傷害",
      "增加12%戰吼計算的總強度",
      "戰吼賦能額外1次攻擊",
      "戰吼技能增加20%範圍效果",
      "賦能攻擊會獲得等同於8%傷害的額外物理傷害"
    ]
  },
  {
    "variant": 65,
    "tier": "moderate",
    "key": "moderate monument affinity",
    "en": "Moderate Monument Affinity",
    "zhCn": "中阶丰碑亲和",
    "zhTw": "中階豐碑親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "12% increased Cost Efficiency of Attacks",
      "Attacks used by Totems have 6% increased Attack Speed",
      "",
      "12% increased Attack Damage while you have a Totem",
      "+1 to maximum number of Summoned Totems which use Attacks"
    ],
    "bonusesZhCn": [
      "攻击的消耗效能提高 12%",
      "图腾所使用攻击的攻击速度提高 6%",
      "当你有图腾存在时，攻击速度提高 6%",
      "当你有图腾存在时，攻击伤害提高 12%",
      "+1 使用攻击的召唤图腾数量上限"
    ],
    "bonusesZhTw": [
      "增加12%攻擊消耗效用",
      "增加6%圖騰使用攻擊的攻擊速度",
      "當你擁有圖騰時，增加6%攻擊速度",
      "當你擁有圖騰時，增加12%攻擊傷害",
      "+1個已召喚使用攻擊的圖騰上限"
    ]
  },
  {
    "variant": 66,
    "tier": "moderate",
    "key": "moderate siege affinity",
    "en": "Moderate Siege Affinity",
    "zhCn": "中阶攻城亲和",
    "zhTw": "中階攻城親和",
    "tag": "caster",
    "tagEn": "Caster",
    "tagZhCn": "施法",
    "tagZhTw": "法術",
    "bonusesEn": [
      "Spell Skills have 12% increased Area of Effect",
      "4% increased Cast Speed",
      "Area Skills have 20% chance to Knock Enemies Back on Hit",
      "12% increased Spell Area Damage",
      "Spells have 30% increased Area of Effect if you haven't Cast a Spell Recently"
    ],
    "bonusesZhCn": [
      "法术技能的效果区域提高 12%",
      "施法速度提高 4%",
      "范围技能击中时，有 20% 的几率击退敌人",
      "法术范围伤害提高 12%",
      "若你近期未施放过法术，法术的效果区域提高 30%"
    ],
    "bonusesZhTw": [
      "法術技能增加12%範圍效果",
      "增加4%施法速度",
      "範圍技能擊中敵人時有20%機率擊退敵人",
      "增加12%法術範圍傷害",
      "若你近期沒有施放法術，增加30%法術範圍效果"
    ]
  },
  {
    "variant": 67,
    "tier": "moderate",
    "key": "moderate slinger affinity",
    "en": "Moderate Slinger Affinity",
    "zhCn": "中阶投射亲和",
    "zhTw": "中階投擲親和",
    "tag": "caster",
    "tagEn": "Caster",
    "tagZhCn": "施法",
    "tagZhTw": "法術",
    "bonusesEn": [
      "15% increased Projectile Speed for Spell Skills",
      "4% increased Cast Speed",
      "15% chance for Spell Skills to fire 2 additional Projectiles",
      "12% increased Spell Damage",
      "Projectiles from Spells Chain +1 times"
    ],
    "bonusesZhCn": [
      "法术技能的投射物速度提高 15%",
      "施法速度提高 4%",
      "法术技能有 15% 的几率发射 2 个额外投射物",
      "法术伤害提高 12%",
      "法术的投射物会额外连锁 1 次"
    ],
    "bonusesZhTw": [
      "增加15%法術技能的投射物速度",
      "增加4%施法速度",
      "法術技能有15%機率發射額外2個投射物",
      "增加12%法術傷害",
      "來自法術的投射物額外+1連鎖"
    ]
  },
  {
    "variant": 68,
    "tier": "moderate",
    "key": "moderate idolatry affinity",
    "en": "Moderate Idolatry Affinity",
    "zhCn": "中阶偶像崇拜亲和",
    "zhTw": "中階偶像親和",
    "tag": "caster",
    "tagEn": "Caster",
    "tagZhCn": "施法",
    "tagZhTw": "法術",
    "bonusesEn": [
      "12% increased Cost Efficiency of Spells",
      "Spells Cast by Totems have 6% increased Cast Speed",
      "6% increased Cast Speed while you have a Totem",
      "12% increased Spell Damage while you have a Totem",
      "+1 to maximum number of Summoned Totems which cast Spells"
    ],
    "bonusesZhCn": [
      "法术的消耗效能提高 12%",
      "图腾所使用法术的施法速度提高 6%",
      "当你有图腾存在时，施法速度提高 6%",
      "当你有图腾存在时，法术伤害提高 12%",
      "+1 施放法术的召唤图腾数量上限"
    ],
    "bonusesZhTw": [
      "增加12%法術的消耗效用",
      "增加6%圖騰施放法術的施法速度",
      "當你擁有圖騰時，增加6%施放速度",
      "當你擁有圖騰時，增加12%法術傷害",
      "+1個已召喚施放法術的圖騰上限"
    ]
  },
  {
    "variant": 69,
    "tier": "moderate",
    "key": "moderate principle affinity",
    "en": "Moderate Principle Affinity",
    "zhCn": "中阶信条亲和",
    "zhTw": "中階原則親和",
    "tag": "caster",
    "tagEn": "Caster",
    "tagZhCn": "施法",
    "tagZhTw": "法術",
    "bonusesEn": [
      "Meta Skills gain 12% increased Energy",
      "Invocation Spells have 12% increased Critical Damage Bonus",
      "Invocated Spells have 20% chance to consume half as much Energy",
      "Invocated Spells deal 12% increased Damage",
      "Invocated skills have 20% increased Maximum Energy"
    ],
    "bonusesZhCn": [
      "非凡技能获得的能量提高 12%",
      "祈求法术的暴击伤害加成提高 12%",
      "祈唤法术有 20% 的几率消耗一半能量",
      "祈唤法术伤害提高 12%",
      "祈唤技能的能量上限提高 20%"
    ],
    "bonusesZhTw": [
      "增加12%主要技能獲得能量",
      "祈願法術增加12%暴擊傷害加成",
      "祈願法術有20%機率消耗一半的能量",
      "祈願法術增加12%造成的傷害",
      "增加20%祈願技能的最大能量"
    ]
  },
  {
    "variant": 70,
    "tier": "moderate",
    "key": "moderate dispersion affinity",
    "en": "Moderate Dispersion Affinity",
    "zhCn": "中阶弥散亲和",
    "zhTw": "中階消散親和",
    "tag": "resistance",
    "tagEn": "Resistance",
    "tagZhCn": "抗性",
    "tagZhTw": "抗性",
    "bonusesEn": [
      "+15% to Fire Resistance",
      "+1% to Maximum Fire Resistance",
      "30% reduced Magnitude of Ignite on you",
      "16% increased Elemental Ailment Threshold",
      "5% of Cold and Lightning Damage taken as Fire"
    ],
    "bonusesZhCn": [
      "火焰抗性 +15%",
      "+1% 火焰抗性上限",
      "你受到的点燃强度降低 30%",
      "元素异常状态阈值提高 16%",
      "受到的冰霜和闪电伤害的 5% 转化为火焰伤害"
    ],
    "bonusesZhTw": [
      "+15%火焰抗性",
      "+1%最大火焰抗性",
      "減少30%你身上的點燃效果",
      "增加16%元素異常狀態門檻",
      "承受5%的冰冷和閃電傷害為火焰"
    ]
  },
  {
    "variant": 71,
    "tier": "moderate",
    "key": "moderate insulation affinity",
    "en": "Moderate Insulation Affinity",
    "zhCn": "中阶隔绝亲和",
    "zhTw": "中階絕緣親和",
    "tag": "resistance",
    "tagEn": "Resistance",
    "tagZhCn": "抗性",
    "tagZhTw": "抗性",
    "bonusesEn": [
      "+15% to Cold Resistance",
      "+1% to Maximum Cold Resistance",
      "30% reduced Effect of Chill on you",
      "16% increased Elemental Ailment Threshold",
      "5% of Fire and Lightning Damage taken as Cold"
    ],
    "bonusesZhCn": [
      "冰霜抗性 +15%",
      "+1% 冰霜抗性上限",
      "你受到的冰缓效果降低 30%",
      "元素异常状态阈值提高 16%",
      "受到的火焰和闪电伤害的 5% 转化为冰霜伤害"
    ],
    "bonusesZhTw": [
      "+15%冰冷抗性",
      "+1%最大冰冷抗性",
      "減少30%你所承受的冰緩效果",
      "增加16%元素異常狀態門檻",
      "承受5%的火焰和閃電傷害為冰冷"
    ]
  },
  {
    "variant": 72,
    "tier": "moderate",
    "key": "moderate conduction affinity",
    "en": "Moderate Conduction Affinity",
    "zhCn": "中阶传导亲和",
    "zhTw": "中階傳導親和",
    "tag": "resistance",
    "tagEn": "Resistance",
    "tagZhCn": "抗性",
    "tagZhTw": "抗性",
    "bonusesEn": [
      "+15% to Lightning Resistance",
      "+1% to Maximum Lightning Resistance",
      "30% reduced effect of Shock on you",
      "16% increased Elemental Ailment Threshold",
      "5% of Fire and Cold Damage taken as Lightning"
    ],
    "bonusesZhCn": [
      "闪电抗性 +15%",
      "+1%闪电抗性上限",
      "你受到的感电效果降低 30%",
      "元素异常状态阈值提高 16%",
      "受到的火焰和冰霜伤害的 5% 转化为闪电伤害"
    ],
    "bonusesZhTw": [
      "+15%閃電抗性",
      "+1%最大閃電抗性",
      "減少30%你身上的感電效果",
      "增加16%元素異常狀態門檻",
      "承受5%的火焰和冰冷傷害為閃電"
    ]
  },
  {
    "variant": 73,
    "tier": "moderate",
    "key": "moderate order affinity",
    "en": "Moderate Order Affinity",
    "zhCn": "中阶秩序亲和",
    "zhTw": "中階秩序親和",
    "tag": "resistance",
    "tagEn": "Resistance",
    "tagZhCn": "抗性",
    "tagZhTw": "抗性",
    "bonusesEn": [
      "+13% to Chaos Resistance",
      "+1% to Maximum Chaos Resistance",
      "30% reduced effect of Withered on you",
      "16% increased Elemental Ailment Threshold",
      "5% of Chaos Damage from Hits taken as Damage of a random Element"
    ],
    "bonusesZhCn": [
      "混沌抗性 +13%",
      "+1% 混沌抗性上限",
      "你受到的死亡凋零效果降低 30%",
      "元素异常状态阈值提高 16%",
      "受到混沌击中伤害的 5% 转化为一种随机元素伤害"
    ],
    "bonusesZhTw": [
      "+13%混沌抗性",
      "+1%最大混沌抗性",
      "減少30%你身上的凋零效果",
      "增加16%元素異常狀態門檻",
      "承受擊中5%的混沌傷害會改為承受一種隨機元素傷害"
    ]
  },
  {
    "variant": 74,
    "tier": "moderate",
    "key": "moderate virulence affinity",
    "en": "Moderate Virulence Affinity",
    "zhCn": "中阶毒力亲和",
    "zhTw": "中階劇毒親和",
    "tag": "ailment",
    "tagEn": "Ailment",
    "tagZhCn": "异常状态",
    "tagZhTw": "異常狀態",
    "bonusesEn": [
      "20% chance to Poison on Hit",
      "12% increased Poison Duration",
      "8% increased Magnitude of Poison you inflict",
      "12% reduced duration of Ailments on you",
      "Targets can be affected by +1 of your Poisons at the same time"
    ],
    "bonusesZhCn": [
      "击中时有 20% 的几率使目标中毒",
      "中毒持续时间延长 12%",
      "你造成的中毒强度提高 8%",
      "你处于异常状态的时间降低12%",
      "目标可以同时受到你造成的 +1 个中毒效果影响"
    ],
    "bonusesZhTw": [
      "擊中時有20%機率造成中毒",
      "增加12%中毒持續時間",
      "增加8%你所施加之中毒的幅度",
      "減少12%你身上的異常狀態持續時間",
      "目標可同時受到你的+1個中毒影響"
    ]
  },
  {
    "variant": 75,
    "tier": "moderate",
    "key": "moderate anemia affinity",
    "en": "Moderate Anemia Affinity",
    "zhCn": "中阶贫血亲和",
    "zhTw": "中階貧血親和",
    "tag": "ailment",
    "tagEn": "Ailment",
    "tagZhCn": "异常状态",
    "tagZhTw": "異常狀態",
    "bonusesEn": [
      "Bleeding you inflict deals damage 8% faster",
      "12% increased Bleeding Duration",
      "8% increased Magnitude of Bleeding you inflict",
      "12% reduced duration of Ailments on you",
      "20% chance to Aggravate Bleeding on targets you Hit with Attacks"
    ],
    "bonusesZhCn": [
      "你造成的流血伤害生效速度加快 8%",
      "流血持续时间延长 12%",
      "你造成的流血强度提高 8%",
      "你处于异常状态的时间降低12%",
      "攻击击中有 20% 的几率使目标身上的流血效果变为恶性"
    ],
    "bonusesZhTw": [
      "你造成的流血傷害加速8%",
      "增加12%流血持續時間",
      "增加8%你所施加之流血的幅度",
      "減少12%你身上的異常狀態持續時間",
      "你的攻擊擊中時，有20%機率加劇目標身上的流血"
    ]
  },
  {
    "variant": 76,
    "tier": "moderate",
    "key": "moderate bewitchment affinity",
    "en": "Moderate Bewitchment Affinity",
    "zhCn": "中阶蛊惑亲和",
    "zhTw": "中階巫幻親和",
    "tag": "curse",
    "tagEn": "Curse",
    "tagZhCn": "诅咒",
    "tagZhTw": "詛咒",
    "bonusesEn": [
      "12% increased Mana Cost Efficiency of Curses",
      "Curse Skills have 12% increased Cast Speed",
      "Enemies you Curse have -5% to all Resistances",
      "12% increased Curse Magnitudes",
      "You can apply an additional Curse"
    ],
    "bonusesZhCn": [
      "诅咒的魔力消耗效能提高 12%",
      "诅咒技能的施法速度提高 12%",
      "受到你诅咒的敌人所有抗性 -5%",
      "诅咒强度提高 12%",
      "你能施加一个额外诅咒"
    ],
    "bonusesZhTw": [
      "增加12%詛咒的魔力消耗效用",
      "增加12%詛咒技能的施法速度",
      "被你詛咒的敵人有-5%全部抗性",
      "增加12%詛咒幅度",
      "你可以施加1個額外的詛咒"
    ]
  },
  {
    "variant": 77,
    "tier": "moderate",
    "key": "moderate ruination affinity",
    "en": "Moderate Ruination Affinity",
    "zhCn": "中阶毁灭亲和",
    "zhTw": "中階毀滅親和",
    "tag": "curse",
    "tagEn": "Curse",
    "tagZhCn": "诅咒",
    "tagZhTw": "詛咒",
    "bonusesEn": [
      "15% faster Curse Activation",
      "Curse Skills have 12% increased Cast Speed",
      "20% less Curse Duration",
      "12% increased Curse Magnitudes",
      "Recover 1% of your maximum Mana per second if you inflicted a Curse Recently"
    ],
    "bonusesZhCn": [
      "诅咒激活速度加快 15%",
      "诅咒技能的施法速度提高 12%",
      "诅咒的持续时间总降 20%",
      "诅咒强度提高 12%",
      "若你近期施加过诅咒，每秒回复 1% 魔力上限"
    ],
    "bonusesZhTw": [
      "詛咒啟動速度加快15%",
      "增加12%詛咒技能的施法速度",
      "20%更少詛咒持續時間",
      "增加12%詛咒幅度",
      "若你近期施加了一個詛咒，每秒恢復你1%的最大魔力"
    ]
  },
  {
    "variant": 78,
    "tier": "moderate",
    "key": "moderate liturgy affinity",
    "en": "Moderate Liturgy Affinity",
    "zhCn": "中阶圣礼亲和",
    "zhTw": "中階禮儀親和",
    "tag": "curse",
    "tagEn": "Curse",
    "tagZhCn": "诅咒",
    "tagZhTw": "詛咒",
    "bonusesEn": [
      "12% increased Mana Cost Efficiency of Curses",
      "12% increased Area of Effect of Curses",
      "Curse Skills have +1 to Limit",
      "12% increased Curse Magnitudes",
      "You have Arcane Surge while on Cursed Ground"
    ],
    "bonusesZhCn": [
      "诅咒的魔力消耗效能提高 12%",
      "诅咒的效果范围提高 12%",
      "诅咒技能的上限 +1",
      "诅咒强度提高 12%",
      "处于诅咒之地上时获得秘术增强"
    ],
    "bonusesZhTw": [
      "增加12%詛咒的魔力消耗效用",
      "增加12%詛咒範圍效果",
      "詛咒技能擁有+1上限",
      "增加12%詛咒幅度",
      "當你站在詛咒地面上時，獲得秘能波動"
    ]
  },
  {
    "variant": 79,
    "tier": "greater",
    "key": "greater molten affinity",
    "en": "Greater Molten Affinity",
    "zhCn": "高阶熔火亲和",
    "zhTw": "高階熔火親和",
    "tag": "fire",
    "tagEn": "Fire",
    "tagZhCn": "火焰",
    "tagZhTw": "火焰",
    "bonusesEn": [
      "+20% to Fire Resistance",
      "33% reduced Magnitude of Ignite on you",
      "+1% to Maximum Fire Resistance",
      "Gain 10% of Damage as Extra Fire Damage",
      "Hits Ignore enemy Fire Resistance",
      "Fire Skills Cover Enemies in Ash for 4 seconds on Hit",
      "+1 to Level of all Fire Skills"
    ],
    "bonusesZhCn": [
      "火焰抗性 +20%",
      "你受到的点燃强度降低 33%",
      "+1% 火焰抗性上限",
      "获得等同于10%伤害的额外火焰伤害",
      "击中无视敌人的火焰抗性",
      "火焰技能击中敌人时，施加灰烬缠身，持续 4 秒",
      "所有火焰技能等级 +1"
    ],
    "bonusesZhTw": [
      "+20%火焰抗性",
      "減少33%你身上的點燃效果",
      "+1%最大火焰抗性",
      "獲得等同於傷害10%的額外火焰傷害",
      "擊中會無視敵人的火焰抗性",
      "火焰技能會於擊中時敵人餘燼纏身，持續4秒",
      "所有火焰技能的等級+1"
    ]
  },
  {
    "variant": 80,
    "tier": "greater",
    "key": "greater glacial affinity",
    "en": "Greater Glacial Affinity",
    "zhCn": "高阶冰川亲和",
    "zhTw": "高階冰川親和",
    "tag": "cold",
    "tagEn": "Cold",
    "tagZhCn": "冰霜",
    "tagZhTw": "冰冷",
    "bonusesEn": [
      "+20% to Cold Resistance",
      "33% reduced Freeze Duration on you",
      "+1% to Maximum Cold Resistance",
      "Gain 10% of Damage as Extra Cold Damage",
      "Hits Ignore enemy Cold Resistance",
      "Enemies Frozen by you take 12% increased Damage",
      "+1 to Level of all Cold Skills"
    ],
    "bonusesZhCn": [
      "冰霜抗性 +20%",
      "你被冻结的持续时间缩短 33%",
      "+1% 冰霜抗性上限",
      "获得等同于10%伤害的额外冰霜伤害",
      "击中无视敌人的冰霜抗性",
      "被你冻结的敌人受到的伤害提高 12%",
      "所有冰霜技能等级 +1"
    ],
    "bonusesZhTw": [
      "+20%冰冷抗性",
      "減少33%你身上的冰凍持續時間",
      "+1%最大冰冷抗性",
      "獲得等同於傷害10%的額外冰冷傷害",
      "擊中會無視敵人的冰冷抗性",
      "增加12%被你冰凍的敵人所受到的傷害",
      "+1全部冰冷技能等級"
    ]
  },
  {
    "variant": 81,
    "tier": "greater",
    "key": "greater fulmination affinity",
    "en": "Greater Fulmination Affinity",
    "zhCn": "高阶雷鸣亲和",
    "zhTw": "高階雷鳴親和",
    "tag": "lightning",
    "tagEn": "Lightning",
    "tagZhCn": "闪电",
    "tagZhTw": "閃電",
    "bonusesEn": [
      "+20% to Lightning Resistance",
      "33% reduced effect of Shock on you",
      "+1% to Maximum Lightning Resistance",
      "Gain 10% of Damage as Extra Lightning Damage",
      "Hits Ignore enemy Lightning Resistance",
      "Lightning Damage is Lucky against Electrocuted targets",
      "+1 to Level of all Lightning Skills"
    ],
    "bonusesZhCn": [
      "闪电抗性 +20%",
      "你受到的感电效果降低 33%",
      "+1%闪电抗性上限",
      "获得等同于10%伤害的额外闪电伤害",
      "击中无视敌人的闪电抗性",
      "对被触电的目标造成的闪电伤害为幸运",
      "所有闪电技能等级 +1"
    ],
    "bonusesZhTw": [
      "+20%閃電抗性",
      "減少33%你身上的感電效果",
      "+1%最大閃電抗性",
      "獲得等同於傷害10%的額外閃電傷害",
      "擊中會無視敵人的閃電抗性",
      "對觸電目標的閃電傷害很幸運",
      "+1全部閃電技能等級"
    ]
  },
  {
    "variant": 82,
    "tier": "greater",
    "key": "greater entropy affinity",
    "en": "Greater Entropy Affinity",
    "zhCn": "高阶熵增亲和",
    "zhTw": "高階熵滅親和",
    "tag": "chaos",
    "tagEn": "Chaos",
    "tagZhCn": "混沌",
    "tagZhTw": "混沌",
    "bonusesEn": [
      "11% increased Withered Magnitude",
      "+17% to Chaos Resistance",
      "+1% to Maximum Chaos Resistance",
      "Gain 11% of Damage as Extra Chaos Damage",
      "37% increased Decay inflicted",
      "Chaos Resistance of Enemies in your Presence is 0",
      "+1 to Level of all Chaos Skills"
    ],
    "bonusesZhCn": [
      "死亡凋零强度提高 11%",
      "混沌抗性 +17%",
      "+1% 混沌抗性上限",
      "获得等同于11%伤害的额外混沌伤害",
      "施加的腐蚀提高 37%",
      "你在场范围内敌人的混沌抗性为 0",
      "所有混沌技能等级 +1"
    ],
    "bonusesZhTw": [
      "增加11%凋零幅度",
      "+17%混沌抗性",
      "+1%最大混沌抗性",
      "獲得等同於傷害11%的額外混沌傷害",
      "增加37%施加的腐蝕",
      "你存在範圍內的敵人混沌[Resistance|抗性]為0",
      "+1全部混沌技能等級"
    ]
  },
  {
    "variant": 83,
    "tier": "greater",
    "key": "greater impact affinity",
    "en": "Greater Impact Affinity",
    "zhCn": "高阶冲击亲和",
    "zhTw": "高階衝擊親和",
    "tag": "physical",
    "tagEn": "Physical",
    "tagZhCn": "物理",
    "tagZhTw": "物理",
    "bonusesEn": [
      "50% reduced Duration of Bleeding on You",
      "40% increased Stun Buildup",
      "20% increased Global Physical Damage",
      "Gain 10% of Damage as Extra Physical Damage",
      "Hits have 20% chance to ignore Enemy Monster Physical Damage Reduction",
      "30% increased Stun Threshold",
      "+1 to Level of all Physical Skills"
    ],
    "bonusesZhCn": [
      "受到流血的持续时间缩短 50%",
      "晕眩积蓄值提高 40%",
      "物理伤害提高 20%",
      "获得等同于10%伤害的额外物理伤害",
      "击中有 20% 的几率忽略敌方怪物的物理伤害减免",
      "晕眩阈值提高 30%",
      "所有物理技能等级 +1"
    ],
    "bonusesZhTw": [
      "減少50%你身上的流血持續時間",
      "增加40%暈眩累積",
      "增加20%物理傷害",
      "獲得等同於傷害10%的額外物理傷害",
      "擊中有20%機率無視敵人的物理傷害減免",
      "增加30%暈眩門檻",
      "+1全部物理技能等級"
    ]
  },
  {
    "variant": 84,
    "tier": "greater",
    "key": "greater leadership affinity",
    "en": "Greater Leadership Affinity",
    "zhCn": "高阶统御亲和",
    "zhTw": "高階領導親和",
    "tag": "minion",
    "tagEn": "Minion",
    "tagZhCn": "召唤生物",
    "tagZhTw": "召喚物",
    "bonusesEn": [
      "Minions have +20% to all Elemental Resistances",
      "Minions have 16% increased maximum Life",
      "Minions deal 18% increased Damage",
      "Minions Revive 12% faster",
      "Minions don't die until 4 seconds after their Life is reduced to 0",
      "6% increased Reservation Efficiency of Minion Skills",
      "Your Minions are Gigantic"
    ],
    "bonusesZhCn": [
      "召唤生物有 +20% 元素抗性",
      "召唤生物的生命上限提高 16%",
      "召唤生物的伤害提高 18%",
      "召唤生物的复活速度加快 12%",
      "召唤生物在生命降至 0 后的 4 秒内不会死亡",
      "召唤生物技能的保留效能提高 6%",
      "你的召唤生物为庞然大物"
    ],
    "bonusesZhTw": [
      "召喚物+20%全部元素抗性",
      "召喚物增加16%最大生命",
      "增加18%召喚物造成的傷害",
      "召喚物的復甦速度加快12%",
      "召喚物在生命歸零後的4秒內不會死亡",
      "召喚物技能增加6%保留效用",
      "你的召喚物為極大狀態"
    ]
  },
  {
    "variant": 85,
    "tier": "greater",
    "key": "greater vitae affinity",
    "en": "Greater Vitae Affinity",
    "zhCn": "高阶生机亲和",
    "zhTw": "高階生命親和",
    "tag": "life",
    "tagEn": "Life",
    "tagZhCn": "生命",
    "tagZhTw": "生命",
    "bonusesEn": [
      "+60 to maximum Life",
      "12% of Damage taken Recouped as Life",
      "Regenerate 1% of maximum Life per second",
      "3% increased Life Recovery rate per 5% missing Unreserved Life",
      "6% increased maximum Life",
      "2% chance to Recover all Life when you Kill an Enemy",
      "Recover 100% of your maximum Life on reaching Low Life, no more than once every 30 seconds"
    ],
    "bonusesZhCn": [
      "+60 生命上限",
      "将所受伤害的12%吸纳为生命",
      "生命每秒再生 1%",
      "每失去 5% 未保留生命，生命回复速度提高 3%",
      "生命上限提高 6%",
      "当你消灭敌人时有 2% 的几率恢复全部生命",
      "进入低血时，回复最大生命值的 100%，每 30 秒最多触发一次"
    ],
    "bonusesZhTw": [
      "+60最大生命",
      "承受的12%傷害補償為生命",
      "每秒回復1%生命",
      "每損失5%未保留生命，增加3%生命回復率",
      "增加6%最大生命",
      "當你擊殺敵人時，有2%機率恢復全部生命",
      "當你達到貧血時，回復100%最大生命，每 30 秒最多一次"
    ]
  },
  {
    "variant": 86,
    "tier": "greater",
    "key": "greater anima affinity",
    "en": "Greater Anima Affinity",
    "zhCn": "高阶灵魄亲和",
    "zhTw": "高階靈魂親和",
    "tag": "mana",
    "tagEn": "Mana",
    "tagZhCn": "魔力",
    "tagZhTw": "魔力",
    "bonusesEn": [
      "+60 to maximum Mana",
      "20% of Damage taken Recouped as Mana",
      "12% of Damage is taken from Mana before Life",
      "3% increased Mana Regeneration Rate per 10% missing Mana",
      "6% increased maximum Mana",
      "20% increased Mana Recovery rate",
      "Gain Arcane Surge for 8 seconds after spending a total of 100% of your maximum Mana"
    ],
    "bonusesZhCn": [
      "+60 魔力上限",
      "将所受伤害的20%吸纳为魔力",
      "12% 的伤害优先从魔力扣除",
      "每损失 10% 魔力，魔力再生速度提高 3%",
      "魔力上限提高 6%",
      "魔力回复率提高 20%",
      "总共消耗魔力上限 100% 的魔力后，获得秘术增强，持续 8 秒"
    ],
    "bonusesZhTw": [
      "+60最大魔力",
      "承受的20%傷害補償為魔力",
      "生命值所受的12%傷害由魔力扣除",
      "每失去10%魔力，增加3%魔力回復率",
      "增加6%最大魔力",
      "增加20%魔力恢復率",
      "總共花費100%自身最大魔力後，獲得持續 8 秒的秘能波動"
    ]
  },
  {
    "variant": 87,
    "tier": "greater",
    "key": "greater resilience affinity",
    "en": "Greater Resilience Affinity",
    "zhCn": "高阶坚韧亲和",
    "zhTw": "高階韌性親和",
    "tag": "armour",
    "tagEn": "Armour",
    "tagZhCn": "护甲",
    "tagZhTw": "護甲",
    "bonusesEn": [
      "+20% of Armour also applies to Chaos Damage",
      "+200 to Armour",
      "Ignore all Movement Penalties from Armour",
      "+300 to Stun Threshold",
      "20% of Armour also applies to Elemental Damage for each of your Elemental Resistances which is below 50%",
      "50% increased Armour from Equipped Body Armour",
      "Gain 6% of the total Armour on your Equipped Items as Guard for 8 seconds every 8 seconds"
    ],
    "bonusesZhCn": [
      "+20% 的护甲同样作用于混沌伤害",
      "+200 护甲",
      "无视护甲所带来的移动速度降低效果",
      "+300 晕眩阈值",
      "你每有一种[Elemental|元素]抗性低于 50%，护甲的 20% 也作用于元素伤害",
      "装备身体护甲的护甲提高 50%",
      "每 8 秒，获得等同于你已装备物品总护甲 6% 的防卫，持续 8 秒"
    ],
    "bonusesZhTw": [
      "+20%的護甲值也會套用至混沌傷害",
      "+200護甲值",
      "無視穿著護甲所帶來的護甲移動懲罰",
      "暈眩門檻+300",
      "你每有一項[Elemental|元素]抗性低於50%，便會使 20% 的護甲同時套用至元素傷害",
      "來自已裝備身體護甲的護甲值增加50%",
      "每8秒，獲得等同於你所有裝備物品6%護甲的守護，持續8秒"
    ]
  },
  {
    "variant": 88,
    "tier": "greater",
    "key": "greater elusion affinity",
    "en": "Greater Elusion Affinity",
    "zhCn": "高阶闪避亲和",
    "zhTw": "高階閃避親和",
    "tag": "evasion",
    "tagEn": "Evasion",
    "tagZhCn": "闪避",
    "tagZhTw": "閃避",
    "bonusesEn": [
      "30% increased Blind Effect",
      "+200 to Evasion Rating",
      "10% increased Deflection Rating",
      "Prevent +2% of Damage from Deflected Hits",
      "5% increased Movement Speed if all Equipped Armour Items grant Evasion Rating",
      "50% increased Evasion Rating from Equipped Body Armour",
      "+400 to Evasion Rating if you've Deflected a Hit Recently"
    ],
    "bonusesZhCn": [
      "致盲效果提高 30%",
      "+200 点闪避值",
      "偏转值提高 10%",
      "阻挡+2%受到的偏转击中伤害",
      "若所有已装备护甲物品都提供闪避值，移动速度提高 5%",
      "来自你身体护甲的闪避值提高 50%",
      "若近期曾偏转过一次击中，闪避值 +400"
    ],
    "bonusesZhTw": [
      "增加30%致盲效果",
      "+200閃避值",
      "增加10%偏斜值",
      "抵禦偏斜擊中的+2%傷害",
      "若你所有裝備的護甲物品都賦予閃避值，增加5%移動速度",
      "來自已裝備身體護甲的閃避值增加50%",
      "若你近期偏斜了一次擊中，+400閃避值"
    ]
  },
  {
    "variant": 89,
    "tier": "greater",
    "key": "greater aegis affinity",
    "en": "Greater Aegis Affinity",
    "zhCn": "高阶护盾亲和",
    "zhTw": "高階神盾親和",
    "tag": "energy_shield",
    "tagEn": "Energy Shield",
    "tagZhCn": "能量护盾",
    "tagZhTw": "能量護盾",
    "bonusesEn": [
      "15% of Elemental Damage taken Recouped as Energy Shield",
      "+100 to maximum Energy Shield",
      "20% increased Energy Shield Recharge Rate",
      "16% faster start of Energy Shield Recharge",
      "-0.3 seconds to Energy Shield Recharge delay if all Equipped Armour Items grant Energy Shield",
      "70% increased Energy Shield from Equipped Body Armour",
      "3% increased Energy Shield Recharge Rate per 5% missing Energy Shield"
    ],
    "bonusesZhCn": [
      "将所受元素伤害的 15% 吸纳为能量护盾",
      "+100 能量护盾上限",
      "能量护盾充能率提高 20%",
      "能量护盾充能时间提前 16%",
      "若所有已装备护甲物品都提供能量护盾，能量护盾充能延迟 -0.3 秒",
      "装备身体护甲的能量护盾提高 70%",
      "每损失 5% 能量护盾，能量护盾充能率提高 3%"
    ],
    "bonusesZhTw": [
      "承受元素傷害的15%補償為能量護盾",
      "+100最大能量護盾",
      "增加20%能量護盾充能率",
      "能量護盾開始充能速度加快16%",
      "若所有已裝備的護甲物品皆提供能量護盾，則-0.3秒能量護盾充能延遲",
      "增加70%已裝備身體護甲的能量護盾",
      "每失去 5% 能量護盾，即增加 3% 能量護盾充能率"
    ]
  },
  {
    "variant": 90,
    "tier": "greater",
    "key": "greater menace affinity",
    "en": "Greater Menace Affinity",
    "zhCn": "高阶威慑亲和",
    "zhTw": "高階威脅親和",
    "tag": "critical",
    "tagEn": "Critical",
    "tagZhCn": "暴击",
    "tagZhTw": "暴擊",
    "bonusesEn": [
      "Hits against you have 25% reduced Critical Damage Bonus",
      "12% increased Critical Hit Chance",
      "20% increased Accuracy Rating",
      "12% increased Critical Damage Bonus",
      "1% increased Critical Damage Bonus per 333 Accuracy Rating",
      "+2% to Critical Hit Chance",
      "Critical Strikes have Culling Strike"
    ],
    "bonusesZhCn": [
      "对你的击中的暴击伤害加成降低 25%",
      "暴击率提高 12%",
      "命中值提高 20%",
      "暴击伤害加成提高 12%",
      "每有 333 点命中值，暴击伤害加成提高 1%",
      "暴击几率 +2%",
      "暴击具有终结效果"
    ],
    "bonusesZhTw": [
      "對你的擊中減少25%暴擊傷害加成",
      "增加12%暴擊率",
      "增加20%命中值",
      "增加12%暴擊傷害加成",
      "每333命中值即增加1%暴擊傷害加成",
      "+2%暴擊率",
      "暴擊打擊具有撲殺"
    ]
  },
  {
    "variant": 91,
    "tier": "greater",
    "key": "greater agility affinity",
    "en": "Greater Agility Affinity",
    "zhCn": "高阶灵巧亲和",
    "zhTw": "高階敏捷親和",
    "tag": "speed",
    "tagEn": "Speed",
    "tagZhCn": "速度",
    "tagZhTw": "速度",
    "bonusesEn": [
      "15% reduced Slowing Potency of Debuffs on You",
      "Debuffs on you expire 20% faster",
      "4% increased Movement Speed",
      "Buffs on you expire 10% slower",
      "Ignore all Movement Penalties from Armour",
      "6% increased Skill Speed",
      "When you stop Sprinting, gain Onslaught for 4 seconds if you were Sprinting for at least 4 seconds"
    ],
    "bonusesZhCn": [
      "你受到的异常状态的减速强度降低 15%",
      "你身上的减益消失速度加快 20%",
      "移动速度提高 4%",
      "你受到的增益消减速度减慢 10%",
      "无视护甲所带来的移动速度降低效果",
      "技能速度提高 6%",
      "停止冲刺时，若此前已持续冲刺至少 4 秒，则获得持续 4 秒的猛攻"
    ],
    "bonusesZhTw": [
      "減少15%你身上的減益效果緩速程度",
      "你身上的減益效果加快20%失效",
      "增加4%移動速度",
      "你身上的增益效果減緩10%失效",
      "無視穿著護甲所帶來的護甲移動懲罰",
      "增加6%技能速度",
      "當你停止衝刺時，若你衝刺了至少4秒，則獲得猛攻，持續4秒"
    ]
  },
  {
    "variant": 92,
    "tier": "greater",
    "key": "greater influence affinity",
    "en": "Greater Influence Affinity",
    "zhCn": "高阶影响亲和",
    "zhTw": "高階影響親和",
    "tag": "aura",
    "tagEn": "Aura",
    "tagZhCn": "光环",
    "tagZhTw": "光環",
    "bonusesEn": [
      "Allies in your Presence have 50% reduced duration of Ailments on them",
      "20% increased Presence Area of Effect",
      "Allies in your Presence have 50% increased Stun and Ailment Threshold",
      "8% increased Reservation Efficiency of Aura Skills",
      "Allies in your Presence have +2% to maximum Elemental Resistances",
      "Aura Skills have 16% increased Magnitudes",
      "+1 to Level of all Aura Skills"
    ],
    "bonusesZhCn": [
      "在场友军身上的异常状态持续时间降低 50%",
      "在场范围提高 20%",
      "在场友军的晕眩和异常状态阈值提高 50%",
      "光环技能的保留效能提高 8%",
      "在场友军的元素抗性上限 +2%",
      "光环技能的强度提高 16%",
      "+1 所有光环技能等级"
    ],
    "bonusesZhTw": [
      "你存在範圍內的友方會減少50%異常狀態作用於其的持續時間",
      "增加20%存在範圍的範圍效果",
      "你存在範圍內的友方會增加50%暈眩和異常狀態門檻",
      "增加8%光環技能的保留效用",
      "你存在範圍內的友方擁有+2%最大[Elemental|元素][Resistance|抗性]",
      "光環技能增加16%幅度",
      "+1全部光環技能等級"
    ]
  },
  {
    "variant": 93,
    "tier": "greater",
    "key": "greater assault affinity",
    "en": "Greater Assault Affinity",
    "zhCn": "高阶强袭亲和",
    "zhTw": "高階突襲親和",
    "tag": "attack",
    "tagEn": "Attack",
    "tagZhCn": "攻击",
    "tagZhTw": "攻擊",
    "bonusesEn": [
      "16% increased Attack Damage",
      "16% increased Cost Efficiency of Attacks",
      "20% increased Accuracy Rating",
      "12% increased Area of Effect for Attacks",
      "1% increased Attack Speed per Attack used Recently, up to 12%",
      "Cannot be Light Stunned while Attacking",
      "+1 to Level of all Attack Skills"
    ],
    "bonusesZhCn": [
      "攻击伤害提高 16%",
      "攻击的消耗效能提高 16%",
      "命中值提高 20%",
      "攻击技能的效果区域提高 12%",
      "近期每使用一次攻击，攻击速度提高 1%，上限为 12%",
      "攻击时无法被轻度晕眩",
      "所有攻击技能等级 +1"
    ],
    "bonusesZhTw": [
      "增加16%攻擊傷害",
      "增加16%攻擊消耗效用",
      "增加20%命中值",
      "攻擊增加12%範圍效果",
      "近期每使用一次攻擊，增加1%攻擊速度，最高12%",
      "攻擊期間無法被輕微暈眩",
      "+1全部攻擊技能等級"
    ]
  },
  {
    "variant": 94,
    "tier": "greater",
    "key": "greater arcana affinity",
    "en": "Greater Arcana Affinity",
    "zhCn": "高阶秘法亲和",
    "zhTw": "高階奧術親和",
    "tag": "caster",
    "tagEn": "Caster",
    "tagZhCn": "施法",
    "tagZhTw": "法術",
    "bonusesEn": [
      "16% increased Spell Damage",
      "16% increased Cost Efficiency of Spells",
      "8% increased Cast Speed",
      "16% increased Skill Effect Duration",
      "4% increased Cast Speed for each different Spell you've Cast in the last eight seconds",
      "Every 7 seconds the next Spell you cast yourself ignores upfront Costs",
      "+1 to Level of all Spell Skills"
    ],
    "bonusesZhCn": [
      "法术伤害提高 16%",
      "法术的消耗效能提高 16%",
      "施法速度提高 8%",
      "技能效果持续时间延长 16%",
      "过去 8 秒内每施放一个不同的法术，施法速度提高 4%",
      "每 7 秒你施放的下一个法术可忽略初始消耗",
      "所有法术技能等级 +1"
    ],
    "bonusesZhTw": [
      "增加16%法術傷害",
      "增加16%法術的消耗效用",
      "增加8%施法速度",
      "增加16%技能效果持續時間",
      "過去8秒內施放的每種法術使你增加4%施法速度",
      "你每7秒由自身施放的下一個法術會無視前期消耗",
      "+1全部法術技能等級"
    ]
  },
  {
    "variant": 95,
    "tier": "greater",
    "key": "greater defiance affinity",
    "en": "Greater Defiance Affinity",
    "zhCn": "高阶抗争亲和",
    "zhTw": "高階不屈親和",
    "tag": "resistance",
    "tagEn": "Resistance",
    "tagZhCn": "抗性",
    "tagZhTw": "抗性",
    "bonusesEn": [
      "+12% to all Elemental Resistances",
      "20% increased Elemental Ailment Threshold",
      "+1% to all maximum Resistances",
      "30% reduced duration of Ailments on you",
      "Your Elemental Resistances cannot be lowered by Curses",
      "33% increased Elemental Resistances",
      "5% of Physical Damage from Hits taken as Damage of a Random Element"
    ],
    "bonusesZhCn": [
      "所有元素抗性 +12%",
      "元素异常状态阈值提高 20%",
      "+1% 全部抗性上限",
      "你处于异常状态的时间降低30%",
      "你的元素抗性无法被诅咒降低",
      "元素抗性提高 33%",
      "受到击中物理伤害的 5% 转化为随机元素伤害"
    ],
    "bonusesZhTw": [
      "+12%全元素抗性",
      "增加20%元素異常狀態門檻",
      "+1%最大全部抗性",
      "減少30%你身上的異常狀態持續時間",
      "你的元素抗性無法被詛咒降低",
      "增加33%元素抗性",
      "承受的5%擊中物理傷害視為1種隨機元素傷害"
    ]
  },
  {
    "variant": 96,
    "tier": "greater",
    "key": "greater wasting affinity",
    "en": "Greater Wasting Affinity",
    "zhCn": "高阶耗散亲和",
    "zhTw": "高階凋零親和",
    "tag": "ailment",
    "tagEn": "Ailment",
    "tagZhCn": "异常状态",
    "tagZhTw": "異常狀態",
    "bonusesEn": [
      "18% reduced duration of Ailments on you",
      "Damaging Ailments deal damage 10% faster",
      "12% increased Duration of Damaging Ailments on Enemies",
      "20% increased chance to inflict Ailments against Rare or Unique Enemies",
      "33% increased Magnitude of Damaging Ailments you inflict with Opening Blows",
      "Remove all Damaging Ailments when you reach Low Life",
      "33% increased Magnitude of Damaging Ailments you inflict on targets which are on Low Life"
    ],
    "bonusesZhCn": [
      "你处于异常状态的时间降低18%",
      "伤害型异常状态生效速度加快 10%",
      "敌人受到伤害性异常状态的持续时间延长 12%",
      "对稀有或传奇敌人造成异常状态的几率提高 20%",
      "你以起手打击施加的伤害性异常状态的强度提高 33%",
      "进入低血时，移除所有伤害性异常状态",
      "你对低血目标施加的伤害性异常状态的强度提高 33%"
    ],
    "bonusesZhTw": [
      "減少18%你身上的異常狀態持續時間",
      "傷害型異常狀態造成傷害加速10%",
      "增加12%敵人身上的傷害型異常狀態持續時間",
      "增加20%對稀有或傳奇敵人造成異常狀態的機率",
      "增加33%你以起手打擊施加的傷害型異常狀態幅度",
      "當你達到貧血時，移除所有傷害型異常狀態",
      "增加33%你於貧血時施加於目標的傷害型異常狀態幅度"
    ]
  },
  {
    "variant": 97,
    "tier": "greater",
    "key": "greater bewitchment affinity",
    "en": "Greater Bewitchment Affinity",
    "zhCn": "高阶蛊惑亲和",
    "zhTw": "高階巫幻親和",
    "tag": "curse",
    "tagEn": "Curse",
    "tagZhCn": "诅咒",
    "tagZhTw": "詛咒",
    "bonusesEn": [
      "15% increased Mana Cost Efficiency of Curses",
      "35% reduced effect of Curses on you",
      "12% increased Curse Magnitudes",
      "Corpses of enemies you Curse are Destroyed on kill",
      "18% increased Area of Effect of Curses",
      "Curses have no Activation Delay while you are on Low Mana",
      "+1 to Level of all Curse Skills"
    ],
    "bonusesZhCn": [
      "诅咒的魔力消耗效能提高 15%",
      "你受到的诅咒效果降低 35%",
      "诅咒强度提高 12%",
      "你诅咒的敌人被击败时，其灵柩会被摧毁",
      "诅咒的效果范围提高 18%",
      "处于低魔时，诅咒没有激活延迟",
      "所有诅咒技能等级 +1"
    ],
    "bonusesZhTw": [
      "增加15%詛咒的魔力消耗效用",
      "減少35%你身上的詛咒效果",
      "增加12%詛咒幅度",
      "你詛咒的敵人被擊殺時屍體會被摧毀",
      "增加18%詛咒範圍效果",
      "當你貧魔時，詛咒沒有啟動延遲",
      "+1全部詛咒技能等級"
    ]
  }
];

export const POE2_LESSER_AFFINITIES: readonly Poe2AffinityDef[] = POE2_AFFINITIES.filter(a => a.tier === "lesser");
export const POE2_MODERATE_AFFINITIES: readonly Poe2AffinityDef[] = POE2_AFFINITIES.filter(a => a.tier === "moderate");
export const POE2_GREATER_AFFINITIES: readonly Poe2AffinityDef[] = POE2_AFFINITIES.filter(a => a.tier === "greater");

const affinityLookup = new Map<string, Poe2AffinityDef>();
for (const aff of POE2_AFFINITIES) {
  for (const alias of [aff.key, aff.en.toLowerCase(), aff.zhCn, aff.zhTw, toSimplifiedZh(aff.zhTw)]) {
    const clean = alias.trim().toLowerCase();
    if (clean && !affinityLookup.has(clean)) {
      affinityLookup.set(clean, aff);
    }
  }
}

function unwrapAffinityCandidate(rawLine: string): string {
  let s = rawLine.trim();
  // Strip PoB metadata prefixes like {variant:1}{group:1}
  s = s.replace(/^(?:\{[^}]*\})+/g, "").trim();
  // Unwrap PoE 2 / WeGame client bracket markup: [AffinityLesser::4|Lesser Entropy Affinity] -> Lesser Entropy Affinity
  s = s.replace(/\[(?:[^|\]]+\|)([^\]]+)\]/g, "$1").trim();
  // Strip leading English / CN / TW grant verbs ("Grants ", "赋予", "賦予", "获得", "獲得", "授予")
  s = s.replace(/^(?:Grants\s+|赋予\s*|賦予\s*|获得\s*|獲得\s*|授予\s*)/i, "").trim();
  // Strip trailing punctuation if any
  s = s.replace(/[。.]+$/, "").trim();
  if (/[\p{Script=Han}]/u.test(s)) {
    s = s.replace(/\s+/g, "");
  }
  return s;
}

/**
 * Resolves any English, zh-CN, zh-TW, or WeGame bracketed Affinity name or "Grants <X> Affinity" line
 * to its canonical `Poe2AffinityDef`. Returns `undefined` for random template placeholders
 * (e.g. "Grants a random Lesser Affinity") or non-affinity lines.
 */
export function lookupPoe2Affinity(nameOrGrantLine: string): Poe2AffinityDef | undefined {
  if (!nameOrGrantLine) return undefined;
  const candidate = unwrapAffinityCandidate(nameOrGrantLine);
  if (!candidate || /^a\s+random\b|^\(0-1\)\s+random\b/i.test(candidate)) return undefined;
  return (
    affinityLookup.get(candidate.toLowerCase()) ??
    affinityLookup.get(toSimplifiedZh(candidate).toLowerCase())
  );
}

/** Checks whether a line is an Affinity grant line ("Grants ...", "赋予...", "賦予...", "获得...", "獲得..."). */
export function isPoe2AffinityGrantLine(rawLine: string): boolean {
  if (!rawLine) return false;
  const stripped = rawLine.trim().replace(/^(?:\{[^}]*\})+/g, "").trim();
  if (!/^(?:Grants\s+|赋予|賦予|获得|獲得|授予)/i.test(stripped)) return false;
  return lookupPoe2Affinity(stripped) !== undefined;
}

/** Normalizes any localized or WeGame-markup Affinity grant line to canonical PoB2 English `"Grants <En>"`. */
export function normalizePoe2AffinityGrantLine(rawLine: string): string | undefined {
  if (!isPoe2AffinityGrantLine(rawLine)) return undefined;
  const aff = lookupPoe2Affinity(rawLine);
  return aff ? `Grants ${aff.en}` : undefined;
}

/** Formats an Affinity grant line for display in `en`, `zh-CN`, or `zh-TW`. */
export function localizePoe2AffinityGrantLine(rawLine: string, locale: Locale): string | undefined {
  if (!isPoe2AffinityGrantLine(rawLine)) return undefined;
  const aff = lookupPoe2Affinity(rawLine);
  if (!aff) return undefined;
  if (locale === "en") return `Grants ${aff.en}`;
  if (locale === "zh-TW") return `賦予${aff.zhTw}`;
  return `赋予${aff.zhCn}`;
}

export function getPoe2AffinityName(aff: Poe2AffinityDef, locale: Locale): string {
  if (locale === "en") return aff.en;
  if (locale === "zh-TW") return aff.zhTw;
  return aff.zhCn;
}

export function getPoe2AffinityTagLabel(aff: Poe2AffinityDef, locale: Locale): string {
  if (locale === "en") return aff.tagEn;
  if (locale === "zh-TW") return aff.tagZhTw;
  return aff.tagZhCn;
}

export function getPoe2AffinityBonusLines(aff: Poe2AffinityDef, locale: Locale): readonly string[] {
  if (locale === "en") return aff.bonusesEn;
  if (locale === "zh-TW") return aff.bonusesZhTw;
  return aff.bonusesZhCn;
}
