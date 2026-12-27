import type { BuildConfig, GameId, Locale } from "@webpob/core";
import { localizeStatLine, uiText } from "@webpob/i18n";
import { stripPoEMarkup } from "./alliesWorkspace";
import { semanticJson } from "./buildExperience";
import { configOptions } from "./configRelevance";

export interface ConfigDiffRow {
  id: string;
  category: "enemy" | "buffs" | "debuffs" | "custom";
  label: string;
  currentText: string;
  referenceText: string;
  changed: boolean;
  inflationWarning?: boolean;
}

type Field = Exclude<keyof BuildConfig, "rawInputs">;
type Descriptor = [ConfigDiffRow["category"], string, string, string, GameId?];

// Keep this exhaustive so new typed configuration options require a comparison label.
const fields: Record<Field, Descriptor> = {
  enemyIsBoss: ["enemy", "敌人类型", "Boss preset", "敵人類型"],
  enemyLevel: ["enemy", "敌人等级", "Enemy level", "敵人等級"],
  enemyFireResist: ["enemy", "敌人火焰抗性", "Enemy fire resistance", "敵人火焰抗性"],
  enemyColdResist: ["enemy", "敌人冰霜抗性", "Enemy cold resistance", "敵人冰冷抗性"],
  enemyLightningResist: ["enemy", "敌人闪电抗性", "Enemy lightning resistance", "敵人閃電抗性"],
  enemyChaosResist: ["enemy", "敌人混沌抗性", "Enemy chaos resistance", "敵人混沌抗性"],
  enemyArmour: ["enemy", "敌人护甲", "Enemy armour", "敵人護甲"],
  enemyEvasion: ["enemy", "敌人闪避值", "Enemy evasion", "敵人閃避值"],
  enemyShocked: ["debuffs", "敌人感电", "Shocked", "敵人感電"],
  shockValue: ["debuffs", "感电增伤", "Shock effect", "感電增傷"],
  enemyChilled: ["debuffs", "敌人冰缓", "Chilled", "敵人冰緩"],
  witheredStacks: ["debuffs", "凋零层数", "Withered stacks", "凋零層數"],
  witheredStacksFromYou: ["debuffs", "你施加的凋零层数", "Withered stacks from you", "你施加的凋零層數", "poe2"],
  enemyIntimidated: ["debuffs", "敌人被恐吓", "Intimidated", "敵人被威嚇"],
  enemyUnnerved: ["debuffs", "敌人被胆怯", "Unnerved", "敵人被膽怯"],
  enemyFireExposure: ["debuffs", "火焰曝露", "Fire exposure", "火焰曝曬"],
  enemyColdExposure: ["debuffs", "冰霜曝露", "Cold exposure", "冰冷曝曬"],
  enemyLightningExposure: ["debuffs", "闪电曝露", "Lightning exposure", "閃電曝曬"],
  enemyBlinded: ["debuffs", "敌人被致盲", "Blinded", "敵人被致盲"],
  enemyTaunted: ["debuffs", "敌人被嘲讽", "Taunted", "敵人被嘲諷"],
  usePowerCharges: ["buffs", "使用暴击球", "Use power charges", "使用暴擊球"],
  powerCharges: ["buffs", "暴击球数量", "Power charges", "暴擊球數量"],
  useFrenzyCharges: ["buffs", "使用狂怒球", "Use frenzy charges", "使用狂怒球"],
  frenzyCharges: ["buffs", "狂怒球数量", "Frenzy charges", "狂怒球數量"],
  useEnduranceCharges: ["buffs", "使用耐力球", "Use endurance charges", "使用耐力球"],
  enduranceCharges: ["buffs", "耐力球数量", "Endurance charges", "耐力球數量"],
  onslaught: ["buffs", "猛攻", "Onslaught", "猛攻"],
  buffTailwind: ["buffs", "提速尾流", "Tailwind", "流順之風"],
  buffArcaneSurge: ["buffs", "秘术增强", "Arcane Surge", "秘能波動"],
  conditionLowLife: ["buffs", "低血", "Low life", "貧血"],
  conditionFullLife: ["buffs", "满血", "Full life", "滿血"],
  rage: ["buffs", "怒火", "Rage", "盛怒"],
  stance: ["buffs", "战斗姿态", "Stance", "戰鬥姿態"],
  fortified: ["buffs", "护体", "Fortified", "護體", "poe1"],
  fortificationStacks: ["buffs", "护体层数", "Fortification stacks", "護體層數", "poe1"],
  activeGuardSkill: ["buffs", "守护技能", "Active guard skill", "守護技能", "poe1"],
  pantheonMajor: ["buffs", "万神殿主神", "Major Pantheon", "眾神殿主神", "poe1"],
  pantheonMinor: ["buffs", "万神殿次神", "Minor Pantheon", "眾神殿次神", "poe1"],
  conditionSurrounded: ["buffs", "被包围", "Surrounded", "被包圍", "poe2"],
  conditionInStealth: ["buffs", "处于潜行", "In stealth", "處於潛行", "poe2"],
  valour: ["buffs", "勇武层数", "Valour", "勇武層數", "poe2"],
  glory: ["buffs", "荣耀层数", "Glory", "榮耀層數", "poe2"],
  darkness: ["buffs", "黑暗值", "Darkness", "黑暗值", "poe2"],
  guardAmount: ["buffs", "守护值", "Guard amount", "守護值", "poe2"],
  reservedNightguard: ["buffs", "已预留夜卫", "Reserved Nightguard", "已預留夜衛", "poe2"],
  decayInflictedPerSecond: ["debuffs", "额外每秒施加腐朽", "Additional Decay /s", "額外每秒施加腐朽", "poe2"],
  conditionEnemyAlwaysDecayed: ["debuffs", "敌人始终处于腐朽状态", "Enemy always has Decay", "敵人始終處於腐朽狀態", "poe2"],
  adhesiveGrenadesStationary: ["buffs", "黏附手雷静止秒数", "Adhesive Grenades stationary time (s)", "黏附手榴彈靜止秒數", "poe2"],
  haveMountainsTeachings: ["buffs", "山之教诲", "Mountain's Teachings", "山之教誨", "poe2"],
  hollowFormChannelDps: ["buffs", "虚空魅影引导伤害", "Hollow Form channel DPS", "空無型態引導傷害", "poe2"],
  hollowBellsTriggerDps: ["buffs", "虚空钟灵触发伤害", "Hollow Bells trigger DPS", "空無專注觸發傷害", "poe2"],
  poe2MartyrPassivePoint: ["buffs", "殉道者天赋点", "Martyr passive point", "殉道者天賦點", "poe2"],
  conditionBlazingCritical: ["buffs", "炽烈绝杀", "Blazing Critical", "燃焰暴擊", "poe2"],
  configBossFaceBroken: ["buffs", "已击破的首领面具数", "Broken boss faces", "已擊破的頭目面具數", "poe2"],
  conditionUsedGlorySkillInPast20Sec: ["buffs", "过去 20 秒使用过荣耀技能", "Used a Glory skill in the past 20s", "過去 20 秒使用過榮耀技能", "poe2"],
  customMods: ["custom", "自定义词缀", "Custom modifiers", "自訂詞綴"],
  importedPartyMods: ["custom", "队伍词缀", "Party modifiers", "隊伍詞綴"],
};

const rawAliases = new Map<string, Field>([
  ["conditionShockEffect", "shockValue"], ["conditionEnemyFireExposure", "enemyFireExposure"],
  ["conditionEnemyColdExposure", "enemyColdExposure"], ["conditionEnemyLightningExposure", "enemyLightningExposure"],
  ["pantheonMajorGod", "pantheonMajor"], ["pantheonMinorGod", "pantheonMinor"],
  ["bloodSandStance", "stance"], ["conditionEnemyHasDecay", "conditionEnemyAlwaysDecayed"],
  ["overridePowerCharges", "powerCharges"], ["overrideFrenzyCharges", "frenzyCharges"],
  ["overrideEnduranceCharges", "enduranceCharges"], ["reservedDarkness", "reservedNightguard"],
  ["conditionEnemyShocked", "enemyShocked"], ["conditionEnemyChilled", "enemyChilled"],
  ["multiplierWitheredStackCount", "witheredStacks"], ["conditionFortified", "fortified"],
  ["buffOnslaught", "onslaught"], ["conditionEnemyIntimidated", "enemyIntimidated"],
  ["conditionEnemyUnnerved", "enemyUnnerved"], ["conditionEnemyBlinded", "enemyBlinded"],
  ["conditionEnemyTaunted", "enemyTaunted"], ["multiplierRage", "rage"],
]);
const rawLabels = new Map<string, [string, string, string]>([
  ["conditionStationary", ["静止不动", "Stationary", "靜止不動"]],
  ["conditionEnemyIgnited", ["敌人被点燃", "Enemy ignited", "敵人被點燃"]],
  ["conditionEnemyBleeding", ["敌人流血", "Enemy bleeding", "敵人流血"]],
  ["conditionEnemyDazed", ["敌人眩晕", "Enemy dazed", "敵人暈眩"]],
  ["conditionShockedEnemyRecently", ["近期使敌人感电", "Shocked recently", "近期使敵人感電"]],
  ["conditionEnemyOnConsecratedGround", ["敌人处于奉献地面", "Enemy on consecrated ground", "敵人在奉獻地面上"]],
  ["conditionOnConsecratedGround", ["处于奉献地面", "On consecrated ground", "在奉獻地面上"]],
  ["conditionMinionsDiedRecently", ["近期有召唤生物死亡", "Minions died recently", "近期有召喚物死亡"]],
  ["conditionBeenHitRecently", ["近期被击中", "Hit recently", "近期被擊中"]],
  ["conditionGainedPowerChargeRecently", ["近期获得暴击球", "Gained a power charge recently", "近期獲得暴擊球"]],
  ["conditionUsedTopazFlaskRecently", ["近期使用黄玉药剂", "Used a Topaz Flask recently", "近期使用黃玉藥劑"]],
  ["multiplierNearbyEnemies", ["周围敌人数量", "Nearby enemies", "附近敵人數量"]],
  ["multiplierNearbyRareOrUniqueEnemies", ["周围稀有或传奇敌人数量", "Nearby rare or unique enemies", "附近稀有或傳奇敵人數量"]],
  ["multiplierNonInstantSpellCastRecently", ["近期施放的非瞬发法术数", "Recent non-instant spells", "近期施放的非瞬發法術數"]],
  ["useGhostShrouds", ["使用幽灵尸布", "Use Ghost Shrouds", "使用幽魂屍布"]],
  ["useInspirationCharges", ["使用启迪球", "Use Inspiration charges", "使用啟發球"]],
  ["windDancerStacks", ["风舞者层数", "Wind Dancer stacks", "風魔舞者層數"]],
  ["BrandsAttachedToEnemy", ["附着于敌人的烙印数", "Attached brands", "附著於敵人的烙印數"]],
  ["skill_number", ["技能序号", "Skill number", "技能序號"]],
  ["misc_buffMode", ["增益模式", "Buff mode", "增益模式"]],
  ["prideEffect", ["骄傲效果", "Pride effect", "驕傲效果"]],
  ["MomentumStacks", ["动量层数", "Momentum stacks", "動量層數"]],
  ["showMinion", ["显示召唤生物", "Show minion", "顯示召喚物"]],
  ["bandit", ["盗贼任务", "Bandit quest", "盜賊任務"]],
  ["infusedChannellingInfusion", ["灌注引导增益", "Infused Channelling buff", "注入引導增益"]],
  ["meatShieldEnemyNearYou", ["肉盾附近的敌人", "Meat Shield enemy nearby", "肉盾附近的敵人"]],
  ["DisableEHPGainOnBlock", ["有效生命池忽略格挡回复", "Ignore block recovery for EHP", "有效生命池忽略格擋回復"]],
  ["conditionCritRecently", ["近期造成暴击", "Crit recently", "近期造成暴擊"]],
  ["conditionKilledRecently", ["近期击败敌人", "Killed recently", "近期擊殺敵人"]],
  ["conditionMoving", ["正在移动", "Moving", "正在移動"]],
  ["enemyDistance", ["敌人距离", "Enemy distance", "敵人距離"]],
  ["__enemyIsUber", ["超级终局首领", "Uber boss", "超級終局首領"]],
]);

type Value = BuildConfig[Field];
function formatValue(key: string, value: Value, game: GameId, locale: Locale): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean")
    return value ? uiText(locale, "开启", "On", "開啟") : uiText(locale, "关闭", "Off", "關閉");
  if (typeof value === "number") return String(value) + (/Resist$|^shockValue$/.test(key) ? "%" : "");
  if (Array.isArray(value))
    return value.map(mod => formatValue("", mod.value, game, locale)).join(", ") || "—";
  if (Object.hasOwn(configOptions, key)) {
    const choice = configOptions[key as keyof typeof configOptions].find(([id]) => id === value);
    if (choice) return uiText(locale, choice[1], choice[2], choice[3]);
  }
  const clean = stripPoEMarkup(value);
  if (key === "customMods")
    return clean.split("\n").map(line => stripPoEMarkup(localizeStatLine(line, locale, game))).join("\n");
  if (locale !== "en" && /^[A-Za-z_]+$/.test(clean))
    return uiText(locale, "已指定", "Specified", "已指定");
  return clean;
}

const bossRank = { None: 0, Guardian: 1, Pinnacle: 2 };
function aggressive(key: string, category: ConfigDiffRow["category"], a: Value, b: Value) {
  if (key === "enemyIsBoss")
    return bossRank[b as BuildConfig["enemyIsBoss"]] < bossRank[a as BuildConfig["enemyIsBoss"]];
  if (key === "customMods") return typeof b === "string" && Boolean(b.trim());
  if (typeof b === "boolean") return b && !a && (category !== "custom" || key.startsWith("condition") || key.startsWith("buff"));
  if (typeof b !== "number") return false;
  if (category === "enemy") return typeof a === "number" && b < a;
  return category !== "custom" && key !== "reservedNightguard" && b > Number(a ?? 0);
}

export function diffBuildConfigs(
  currentConfig: BuildConfig, referenceConfig: BuildConfig, game: GameId, locale: Locale,
): ConfigDiffRow[] {
  const rows: ConfigDiffRow[] = [];
  const add = (id: string, key: string, category: ConfigDiffRow["category"], label: string, a: Value, b: Value) => {
    const changed = semanticJson(a) !== semanticJson(b);
    rows.push({
      id, category, label, changed,
      currentText: formatValue(key, a, game, locale),
      referenceText: formatValue(key, b, game, locale),
      inflationWarning: changed && aggressive(key, category, a, b),
    });
  };
  for (const key of Object.keys(fields) as Field[]) {
    const [category, cn, en, tw, only] = fields[key];
    if (!only || game === only)
      add(key, key, category, uiText(locale, cn, en, tw), currentConfig[key], referenceConfig[key]);
  }

  const current = currentConfig.rawInputs ?? {};
  const reference = referenceConfig.rawInputs ?? {};
  const keys = new Set([...Object.keys(current), ...Object.keys(reference)]);
  let unknown = 0;
  for (const key of [...keys].sort()) {
    const a = Object.hasOwn(current, key) ? current[key] : undefined;
    const b = Object.hasOwn(reference, key) ? reference[key] : undefined;
    if (a === b) continue;
    const canonical = rawAliases.get(key) ?? key;
    const field = Object.hasOwn(fields, canonical) ? fields[canonical as Field] : undefined;
    if (field?.[4] && field[4] !== game) continue;
    const known = rawLabels.get(key);
    const title = field ? uiText(locale, field[1], field[2], field[3])
      : known ? uiText(locale, ...known)
      : locale === "en" ? stripPoEMarkup(key).replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")
      : `#${++unknown}`;
    add(`rawInputs.${key}`, canonical, field?.[0] ?? "custom",
      uiText(locale, "导入参数", "Imported input", "匯入參數") + " · " + title, a, b);
  }
  return rows.sort((a, b) => Number(b.changed) - Number(a.changed) ||
    Number(b.inflationWarning) - Number(a.inflationWarning));
}
