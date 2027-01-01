import { getWeaponSetNodeIds, stripItemModTags, type Build, type Locale, type PassiveTreeData, type TimelessJewelDataset } from '@webpob/core';
import {
  filterActiveHistoricJewels, getJewelRadiusPx, getPoe2TimelessTreeSolverData, parseTimelessJewel,
  prunePoe2OrphanAllocations, resolveActiveSocketedJewels, solvePoe2TimelessSocket,
} from '@webpob/calc';
import { getTimelessJewelData } from '@webpob/data';
import {
  localizeStatLine, matchPoe2TimelessNotable, normalizeStatLineToPoe2En,
  POE2_TIMELESS_DESECRATED_OVERRIDES, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS, toTraditionalZh, uiText,
} from '@webpob/i18n';
import { isPoe2SinisterJewelSocketId } from './poe2JewelSockets';

export interface Poe2TimelessPassive {
  id: string;
  en: string;
  zhCn: string;
  zhTw: string;
  stats: string[];
  statsZh?: string[];
  statsZhTw?: string[];
  aliases?: string[];
  icon?: string;
}

// Projected from poe2-timeless-jewels.json (id, dn, dnZh, dnZhTw, sd, dnZhAliases).
// Keep the first hover usable offline. A parity test checks every row against the dataset.
const fallback: [string, string, string, string, string[], string[]?][] = [
  ["abyss_attribute_tribute","Tribute","贡品","貢禮",["+3 to Tribute"]],
  ["kalguur_keystone_1","Black Scythe Training","黑镰的训练","黑暗血鐮訓練",["Gain no inherent bonus from Strength","1% increased Energy Shield per 2 Strength"]],
  ["kalguur_keystone_2","Circular Teachings","循证的训诫","循環教義",["Gain no inherent bonus from Dexterity","1% increased Armour per 2 Dexterity"]],
  ["kalguur_keystone_3","Knightly Tenets","骑士信条","騎士信條",["Gain no inherent bonus from Intelligence","1% increased Evasion Rating per 2 Intelligence"]],
  ["kalguur_notable1","Scorched Earth","炽炎之地","焦土",["40% increased Fire Damage","+15 to Intelligence"],["焦土"]],
  ["kalguur_notable2","War Tactics","战争军略","戰爭策略",["20% increased Mana Regeneration Rate","40% increased Physical Damage"],["战争策略"]],
  ["kalguur_notable3","Kalguuran Forged","卡古兰锻造","卡爾葛鍛造",["+2% to Maximum Fire Resistance","10% reduced Freeze Duration on you"],["卡尔葛锻造"]],
  ["kalguur_notable4","Born of Middengard","源自米登加德","密登加德之裔",["40% increased Armour","+10% to Cold Resistance"],["密登加德之裔"]],
  ["kalguur_notable5","Force of Will","意志的力量","意志之力",["2% increased maximum Mana","30% increased Stun Buildup"],["意志之力"]],
  ["kalguur_notable6","Runic Flows","符文流动","符文奔流",["10% increased Curse Duration","Regenerate 1.5% of maximum Life per second"],["符文奔流"]],
  ["kalguur_notable7","Siege Mentality","工程思维","圍攻心理",["10% faster start of Energy Shield Recharge","Break 40% increased Armour"],["围攻心理"]],
  ["kalguur_notable8","Rune Knight","符文骑士","魔符騎士",["15% increased Critical Spell Damage Bonus","40% increased Melee Damage"],["魔符骑士"]],
  ["kalguur_notable9","Fiery Leadership","炽热的领袖","激情領導",["40% increased Flammability Magnitude","Minions have +15% to all Elemental Resistances"],["激情领导"]],
  ["kalguur_notable10","Druidic Alliance","德鲁伊同盟","德魯伊同盟",["+7% to Chaos Resistance","40% increased Totem Damage"]],
  ["kalguur_notable11","Steel and Sorcery","钢铁与魔法","堅鋼與巫術",["10% increased effect of Arcane Surge on you","20% increased Magnitude of Bleeding you inflict"],["坚钢与巫术"]],
  ["kalguur_notable12","Triskelion's Light","三耀之火的光芒","三曲之光",["10% increased Cold Exposure Effect","Empowered Attacks deal 50% increased Damage","10% increased Fire Exposure Effect","10% increased Lightning Exposure Effect"],["三曲之光"]],
  ["kalguur_notable13","Stormtossed Voyager","风霜的航海家","暴風航行者",["+2% to Maximum Lightning Resistance","10% reduced Ignite Duration on you"],["暴风航行者"]],
  ["kalguur_notable14","Wrest Control","争夺掌控权","強奪控制",["40% increased Lightning Damage","+15 to Strength"],["强夺控制"]],
  ["kalguur_notable15","Firedancer","炎舞者","火焰舞者",["40% increased Evasion Rating","+10% to Fire Resistance"],["火焰舞者"]],
  ["kalguur_notable16","Mercenary's Lot","佣兵领地","僱用兵之命",["10% increased Attack Speed","15% increased Stun Threshold"],["雇佣兵之命"]],
  ["kalguur_notable17","Vorana's Fury","沃拉娜之怒","沃拉娜之怒",["40% increased Projectile Damage","Gain 1 Rage on Melee Hit"]],
  ["kalguur_notable18","Sensible Precautions","合理预防","明智預防",["6% increased Block chance","40% increased Life Recovery from Flasks"],["明智预防"]],
  ["kalguur_notable19","Aim for the Jugular","直击命门","瞄準要害",["30% increased Accuracy Rating","10% increased Magnitude of Bleeding you inflict"],["瞄准要害"]],
  ["kalguur_notable20","Survival Plan","生存计划","生存計畫",["2% increased maximum Life","40% increased Mana Recovery from Flasks"]],
  ["kalguur_notable21","War of Attrition","持久鏖战","消耗戰",["10% increased amount of Life Leeched","20% increased Magnitude of Poison you inflict"],["消耗战"]],
  ["kalguur_notable22","Guerilla Warfare","游击战法","游擊戰",["40% increased chance to Shock","15% increased Totem Life"],["游击战"]],
  ["kalguur_notable23","One for the Road","跋涉的旅人","餞行酒",["30% increased Flask Effect Duration","15% increased Warcry Cooldown Recovery Rate"],["饯行酒"]],
  ["kalguur_notable24","Targeted Strike","定向打击","指定打擊",["8% increased Skill Effect Duration","20% increased Effect of your Mark Skills"],["指定打击"]],
  ["kalguur_notable25","Steel Bastion","钢铁的壁垒","鋼鐵堡壘",["40% increased Elemental Damage","20% increased Armour, Evasion and Energy Shield from Equipped Shield"],["钢铁堡垒"]],
  ["kalguur_notable26","Forceful Energies","钢胆魄力","強力能量",["10% increased Cast Speed","10% chance to Pierce an Enemy"],["强力能量"]],
  ["kalguur_notable27","Winter Forest","冬日寒林","寒冬之林",["40% increased Cold Damage","+15 to Dexterity"],["寒冬之林"]],
  ["kalguur_notable28","Fight as One","合力奋战","並肩作戰",["8% increased Accuracy Rating","Minions deal 40% increased Damage"],["并肩作战"]],
  ["kalguur_notable29","Summer Meadows","夏日草甸","盛夏草原",["15% increased Evasion Rating","Minions have 30% increased maximum Life"],["盛夏草原"]],
  ["kalguur_notable30","Druidic Training","德鲁伊的训练","德魯伊訓練",["40% increased Spell Damage","10% increased Flask and Charm Charges gained"],["德鲁伊训练"]],
  ["kalguur_notable31","Corrupted Vision","腐化幻象","腐化視界",["30% increased Critical Hit Chance for Spells","5% chance to Blind Enemies on Hit"],["腐化视界"]],
  ["kalguur_notable32","Runic Tattoos","符纹文身","符文紋身",["30% increased Mana Regeneration Rate","15% increased Elemental Ailment Threshold"],["符文纹身"]],
  ["kalguur_notable33","Furs and Leather","皮毛坠饰","毛皮與皮革",["+2% to Maximum Cold Resistance","10% reduced Shock duration on you"],["毛皮与皮革"]],
  ["kalguur_notable34","Sudden Hail","突降冰雹","突降冰雹",["8% increased Projectile Speed","30% increased Freeze Buildup"]],
  ["kalguur_notable35","Natural Energies","自然精力","自然能量",["40% increased maximum Energy Shield","+10% to Lightning Resistance"],["自然能量"]],
  ["kalguur_notable36","Oaken Form","橡树形态","橡木形態",["10% increased Charm Effect Duration","10% of Damage taken Recouped as Life"],["橡木形态"]],
  ["kalguur_notable37","Spider's Lesson","蜘蛛的训诫","毒蛛的教訓",["37% increased Chaos Damage","Projectiles have 6% chance to Chain an additional time from terrain"],["毒蛛的教训"]],
  ["abyss_keystone_1","Sacrifice of Flesh","血肉牺牲","血肉獻祭",["When taking damage from Hits, 20% of Life Loss is prevented, then 150% of Life Loss prevented this way is Lost over 4 seconds"]],
  ["abyss_keystone_2","Sacrifice of Loyalty","忠诚牺牲","忠誠獻祭",["You deal 1% more Damage per 2 total Power of your Undead Minions","Undead Minions have 25% less maximum Life"]],
  ["abyss_keystone_3","Sacrifice of Mind","心智牺牲","心靈獻祭",["Mana Recovery from Regeneration Overflows maximum Mana","50% less Mana Regeneration Rate"]],
  ["abyss_keystone_4","Sacrifice of Blood","鲜血牺牲","鮮血獻祭",["Regenerate 1 Life per second per 16 Life spent in the past 4 seconds","20% more Life Cost of Skills"]],
  ["abyss_keystone_5","Sacrifice of Sight","视觉牺牲","遠目獻祭",["Projectiles do one of the following at random:","Fork an additional time","Chain an additional time","Chain from Terrain an additional time","Cannot collide with targets"]],
  ["abyss_small_tribute","Tribute","贡品","貢禮",["+5 to Tribute"]],
  ["abyss_notable_1","Disciple of Darkness","黑暗狂信者","黑暗門徒",["20% increased Tribute"],["黑暗门徒"]],
  ["abyss_notable_2","Creature of Death","死亡生物","死亡之獸",["1% of damage taken Recouped as Life per 10 Tribute","Recover 1% of maximum Life on Kill per 50 Tribute"],["死亡之兽"]],
  ["abyss_notable_3","Creature of Magic","魔法生物","魔法之獸",["1% of damage taken Recouped as Mana per 10 Tribute","Recover 1% of maximum Mana on Kill per 50 Tribute"],["魔法之兽"]],
  ["abyss_notable_4","Quickened Corpses","活化灵柩","屍體激勵",["Minions have 3% increased Attack and Cast Speed per 50 Tribute","Minions deal 1% increased damage per 10 Tribute"],["尸体激励"]],
  ["abyss_notable_5","Ambivalent Command","矛盾指令","矛盾命令",["Minions have 4% increased Cooldown Recovery Rate per 10 Tribute","Minions lose 2% Life per 10 Tribute you have when following Commands"],["矛盾命令"]],
  ["abyss_notable_6","Boneshedder","脱骨者","骸骨削切",["Projectiles have 10% chance for an additional Projectile when Forking per 10 Tribute"],["骸骨削切"]],
  ["abyss_notable_7","Unfiltered Brutality","纯粹残暴","純粹殘暴",["8% increased Attack Damage per 10 Tribute","1% increased damage taken per 10 Tribute"]],
  ["abyss_notable_8","Derogatory Gaze","不屑凝视","貶損凝視",["3% reduced Accuracy Rating per 25 Tribute","5% increased Attack Critical Hit Chance per 10 Tribute"],["贬损凝视"]],
  ["abyss_notable_9","Abyssal Conduit","深渊通道","深淵連結",["2% increased Mana Cost Efficiency per 10 Tribute"],["深渊连结"]],
  ["abyss_notable_10","Expedited Horrors","极速恐慌","加深恐懼",["3% faster Curse Activation per 20 Tribute","3% increased Curse Duration per 10 Tribute"],["加深恐惧"]],
  ["abyss_notable_11","Confined Exaltation","受限狂喜","侷限喜悅",["1% increased Spirit Reservation Efficiency of Skills per 20 Tribute","2% reduced Presence Area of Effect per 10 Tribute"],["局限喜悦"]],
  ["abyss_notable_12","Arcane Ascension","秘术升华","秘術昇華",["1% of Maximum Life Converted to Energy Shield per 20 Tribute"]],
  ["abyss_notable_13","Ravenous Mind","贪婪心智","貪婪思想",["2% increased Mana Recovery rate per 10 Tribute"],["贪婪思想"]],
  ["abyss_notable_14","Gluttonous Presence","贪食之姿","暴食存在",["2% increased Life Recovery rate per 10 Tribute"],["暴食存在"]],
  ["abyss_notable_15","Unrestrained Intellect","无拘智慧","無縛智慧",["1% increased Cooldown Recovery Rate per 10 Tribute","+2 to Intelligence per 25 Tribute"],["无缚智慧"]],
  ["abyss_notable_16","Cruel Strength","残酷力量","殘忍力量",["+2 to Strength per 25 Tribute","2% increased Stun Buildup per 10 Tribute"],["残忍力量"]],
  ["abyss_notable_17","Opportunistic Dexterity","投机敏捷","投機敏捷",["+2 to Dexterity per 25 Tribute","2% increased Parried Debuff Duration per 10 Tribute"]],
  ["abyss_notable_18","Unreal Potential","超凡潜能","虛幻潛力",["1% chance when you gain a Charge to gain an additional Charge per 10 Tribute"],["虚幻潜力"]],
  ["abyss_notable_19","I Have Darkvision","暗视能力","吾有黯視",["2% increased Accuracy Rating per 10 Tribute","2% reduced Light Radius per 10 Tribute"],["吾有黯视"]],
  ["abyss_notable_20","Domineering Commands","统御指令","跋扈命令",["Empowered Attacks deal 2% increased damage per 10 Tribute","4% increased Warcry Speed per 25 Tribute"],["跋扈命令"]],
  ["abyss_notable_21","Worthy Tithes","价值供奉","值得的稅負",["Remnants you create have 2% increased effect per 10 Tribute"],["值得的税负"]],
  ["abyss_notable_22","Buried Animosity","深埋怨恨","埋葬憎惡",["+1 to Maximum Rage per 50 Tribute","Inherent loss of Rage is 2% slower per 10 Tribute"],["埋葬憎恶"]],
  ["abyss_notable_23","Fast Rot","急速腐朽","快速腐爛",["2% increased Magnitude of Damaging Ailments you inflict per 10 Tribute","1% reduced Duration of Damaging Ailments per 10 Tribute"],["快速腐烂"]],
  ["abyss_notable_24","Hollow Bones","中空骸骨","空洞骸骨",["Gain Deflection Rating equal to 2% of Evasion Rating per 25 Tribute","2% increased Evasion Rating per 10 Tribute"],["空洞骸骨"]],
  ["abyss_notable_25","Ancient Bastion","远古要塞","遠古堅堡",["2% reduced Energy Shield Recharge Rate per 25 Tribute","4% increased maximum Energy Shield per 10 Tribute"],["远古坚堡"]],
  ["abyss_notable_26","Deformed Steel","扭曲钢铁","殘破堅鋼",["2% increased Armour per 10 Tribute","5% increased Stun Threshold per 25 Tribute"],["残破坚钢"]],
  ["abyss_notable_27","Mystic Brew","神秘酿造","神秘精釀",["3% increased Flask Effect Duration per 25 Tribute","1% increased Life and Mana Recovery from Flasks per 10 Tribute"],["神秘精酿"]],
  ["abyss_notable_28","Resilient Wards","抗争结界","堅韌守護",["3% increased Charm Effect Duration per 25 Tribute","Charms applied to you have 1% increased Effect per 10 Tribute"],["坚韧守护"]],
  ["abyss_notable_29","Dreadful Fortitude","可怖毅力","可敬的堅毅",["Your Heavy Stun buildup empties 1% faster per 10 Tribute","5% increased Armour, Evasion and Energy Shield from Equipped Shield per 25 Tribute"],["可敬的坚毅"]],
  ["abyss_notable_30","Barbed Allegiance","带刺忠诚","帶刺忠誠",["+0.5% to Thorns Critical Hit Chance per 50 Tribute","2% increased Thorns damage per 10 Tribute"]],
];

type PassiveRecord = { id: string; dn: string; dnZh?: string; dnZhTw?: string; dnZhAliases?: string[]; sd: string[]; icon?: string };

function notableJewelType(id?: string) {
  if (id?.startsWith('kalguur_notable')) return 'Heroic Tragedy';
  if (id?.startsWith('abyss_notable_') || id?.startsWith('AbyssJewelHistoricOverrideNotable_')) return 'Undying Hate';
}

function makeCatalog(dataset?: TimelessJewelDataset | null) {
  const records = dataset?.legionPassives as Record<string, PassiveRecord> | undefined;
  const byId = new Map(Object.values(records ?? {}).map(row => [row.id, row]));
  const names = new Map<string, Poe2TimelessPassive>();
  const jewelByStats = new Map<string, string>();
  const addToIndex = (passive: Poe2TimelessPassive, aliases: string[] = []) => {
    for (const name of [passive.en, passive.zhCn, passive.zhTw, ...aliases]) names.set(name.trim().toLowerCase(), passive);
    const jewelType = notableJewelType(passive.id);
    if (jewelType) jewelByStats.set(JSON.stringify(cleanPoe2OverrideStats(passive.stats)), jewelType);
    return passive;
  };
  const entries = fallback.map(([id, en, zhCn, zhTw, stats, legacyAliases = []]) => {
    const row = byId.get(id);
    const aliases = [...new Set([...legacyAliases, ...(row?.dnZhAliases ?? [])])];
    // Tribute is shared by both small-node effects. Those nodes use their explicit +3/+5 rules.
    return addToIndex({
      id, en: row?.dn || en, zhCn: row?.dnZh || zhCn, zhTw: row?.dnZhTw || zhTw,
      stats: row?.sd?.length ? row.sd : stats, aliases,
      ...(row?.icon ? { icon: row.icon } : {}),
    }, aliases);
  });
  const officialOverrides = new Map(
    dataset?.poe2SolverByTree?.['1_0']?.desecratedOverrides?.map(row => [row.id, row]),
  );
  const desecrated = POE2_TIMELESS_DESECRATED_OVERRIDES.map(option => {
    const row = officialOverrides.get(option.id);
    return addToIndex({
      id: option.id,
      en: row?.dn || option.en,
      zhCn: row?.dnZh || option.zhCn,
      zhTw: row?.dnZhTw || option.zhTw,
      stats: [...(row?.sd ?? option.stats)],
      statsZh: [...(row?.sdZh ?? option.statsZh)],
      statsZhTw: [...(row?.sdZhTw ?? option.statsZhTw)],
      icon: row?.icon ?? 'AbyssIntNotable',
    }, [option.id, option.en, option.zhCn, option.zhTw]);
  });
  return {
    names, entries, jewelByStats, desecrated,
    kalguur: entries.filter(p => notableJewelType(p.id) === 'Heroic Tragedy'),
    abyss: entries.filter(p => notableJewelType(p.id) === 'Undying Hate'),
  };
}

let source: unknown;
let catalog = makeCatalog();
function getCatalog() {
  const dataset = getTimelessJewelData('poe2');
  if (dataset !== source) {
    source = dataset;
    catalog = makeCatalog(dataset);
  }
  return catalog;
}

export function lookupPoe2TimelessPassiveByName(name?: string) {
  return name ? getCatalog().names.get(name.trim().toLowerCase()) : undefined;
}

export function resolvePoe2TimelessPassive(override?: { name?: string; stats?: readonly string[] }) {
  if (!override) return undefined;
  const byName = lookupPoe2TimelessPassiveByName(override.name);
  if (byName) return byName;
  const stats = cleanPoe2OverrideStats(override.stats);
  if (!stats.length) return undefined;
  const matched = matchPoe2TimelessNotable({ name: override.name, stats }, getTimelessJewelData('poe2'));
  return matched ? lookupPoe2TimelessPassiveByName(matched.en) : undefined;
}

export function poe2TimelessJewelLabel(type: string, locale: Locale) {
  return type === 'Heroic Tragedy'
    ? uiText(locale, '英雄的悲歌', type, '英雄悲劇')
    : uiText(locale, '不朽之恨', type, '不朽恨意');
}

export function cleanPoe2TimelessText(line: string) {
  return line.replace(/\[(?:[^|\]\r\n]+\|)?([^\]\r\n]+)\]/g, '$1').trim();
}

const desecratedPassiveGrantByTemplate = new Map(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS.map(grant =>
  [grant.en.toLowerCase(), grant] as const));

export function matchPoe2TimelessDesecratedPassiveGrant(raw: string) {
  const clean = cleanPoe2TimelessText(stripItemModTags(raw).replace(/^\s*【(?:渎灵|瀆靈|亵渎|褻瀆)】/, ''));
  if (!/^(?:Conquered\s+(?:Attribute|Small)\b|被)/i.test(clean)) return undefined;
  const line = normalizeStatLineToPoe2En(clean, { target: 'import' }).trim().replace(/[ \t]+/g, ' ');
  const roll = line.match(/-?\d+(?:\.\d+)?/);
  const grant = roll && desecratedPassiveGrantByTemplate.get(line.replace(roll[0], '{0}').toLowerCase());
  const value = Number(roll?.[0]);
  return grant && Number.isFinite(value) ? { grant, value } : undefined;
}

export function localizePoe2TimelessStat(raw: string, locale: Locale): string {
  const line = cleanPoe2TimelessText(raw);
  if (locale === 'en') return line;
  const tw = locale === 'zh-TW';
  const tribute = tw ? '貢禮' : '贡品';
  const localized = cleanPoe2TimelessText(localizeStatLine(line, locale, 'poe2'))
    .replace(/貢品/g, tribute).replace(/^该装备的/, '');
  if (!/[a-z]/i.test(localized)) return localized;

  // Older stat dictionaries lack the per-Tribute suffix and a few standalone effects.
  const per = line.match(/^(.+) per (\d+) Tribute( you have when following Commands)?$/i);
  if (per) {
    const prefix = `每有 ${per[2]} ${tribute}，`;
    return prefix + localizePoe2TimelessStat(per[1]!, locale);
  }
  const exposure = line.match(/^(\d+)% increased (Cold|Fire|Lightning) Exposure Effect$/i);
  if (exposure) {
    const element = exposure[2]!.toLowerCase();
    const label = element === 'cold' ? '冰冷' : element === 'fire' ? '火焰' : (tw ? '閃電' : '闪电');
    return tw ? `增加 ${exposure[1]}% ${label}曝曬效果` : `${label}曝露效果提高 ${exposure[1]}%`;
  }
  return line
    .replace(/^\+(\d+) to Tribute$/i, tw ? '+$1貢禮' : '+$1 贡品')
    .replace(/^(\d+)% increased Tribute$/i, tw ? '增加 $1% 貢禮' : '贡品提高 $1%')
    .replace(/^(\d+)% increased Flask and Charm Charges gained$/i, tw ? '增加 $1% 藥劑和護符充能獲取量' : '药剂和咒符充能获取量提高 $1%')
    .replace(/^Minions lose (\d+)% Life$/i, tw ? '召喚物遵循指令時失去 $1% 生命' : '召唤生物执行命令时失去 $1% 生命')
    .replace(/^(\d+)% increased Attack Critical Hit Chance$/i, tw ? '增加 $1% 攻擊暴擊率' : '攻击暴击几率提高 $1%')
    .replace(/^Inherent loss of Rage is (\d+)% slower$/i, tw ? '盛怒的固有流失速度減慢 $1%' : '怒火的固有流失速度减慢 $1%')
    .replace(/^(\d+)% reduced Duration of Damaging Ailments$/i, tw ? '減少 $1% 傷害型異常狀態持續時間' : '伤害性异常状态持续时间缩短 $1%');
}

export function cleanPoe2OverrideStats(lines: readonly string[] = []) {
  return lines.map(cleanPoe2TimelessText).filter(line => line && !/\{\d+\}/.test(line));
}

export function formatPoe2TimelessPassiveStats(passive: Pick<Poe2TimelessPassive, 'stats' | 'statsZh' | 'statsZhTw'>, locale: Locale) {
  const localized = locale === 'zh-TW' ? passive.statsZhTw : locale === 'zh-CN' ? passive.statsZh : undefined;
  if (localized?.length) return localized.map(cleanPoe2TimelessText);
  return passive.stats.map(line => localizePoe2TimelessStat(line, locale));
}

export const conquerorZh: Record<string, string> = {
  Vorana: '沃拉娜', Medved: '梅德维德', Olroth: '欧罗什', Amanamu: '阿曼娜姆',
  Kulemak: '库勒马克', Kurgal: '古加尔', Tecrod: '特克罗', Ulaman: '乌拉曼',
};

export const conquerorZhTw: Record<string, string> = {
  Vorana: '沃拉娜', Medved: '梅德韋德', Olroth: '歐羅什', Amanamu: '阿姆納姆',
  Kulemak: '庫勒馬克', Kurgal: '古加爾', Tecrod: '特克羅德', Ulaman: '烏拉曼',
};

export function poe2ConquerorLabel(conqueror: string, locale: Locale): string {
  if (locale === 'en') return conqueror;
  if (conqueror === 'Zorath') return '佐拉斯';
  const zh = conquerorZh[conqueror] ?? conqueror;
  return locale === 'zh-TW' ? conquerorZhTw[conqueror] ?? toTraditionalZh(zh) : zh;
}

const conquerorIds: Record<string, string> = {
  Vorana: 'kalguur_keystone_1', Medved: 'kalguur_keystone_2', Olroth: 'kalguur_keystone_3',
  Amanamu: 'abyss_keystone_1', Kulemak: 'abyss_keystone_2', Kurgal: 'abyss_keystone_3',
  Tecrod: 'abyss_keystone_4', Ulaman: 'abyss_keystone_5',
};

const conquerorFallbackIcons: Record<string, string> = {
  Vorana: 'KalguuranStrKeystone',
  Medved: 'KalguuranDexKeystone',
  Olroth: 'KalguuranIntKeystone',
  Amanamu: 'AmanamusDefiance',
  Kulemak: 'KulemaksSovereignty',
  Kurgal: 'KurgasAmbition',
  Tecrod: 'TecrodsBrutality',
  Ulaman: 'UlamansVision',
};

interface KeystoneRecord {
  keystoneId: string;
  name: string;
  nameZh?: string;
  nameZhTw?: string;
  stats: string[];
  icon?: string;
}

function buildKeystoneTable(official: KeystoneRecord[]) {
  return Object.fromEntries(Object.entries(conquerorIds).map(([conqueror, id]) => {
    const jewel = id.startsWith('kalguur') ? 'Heroic Tragedy' : 'Undying Hate';
    const base = getCatalog().entries.find(p => p.id === id)!;
    const entry = official.find(row => row.keystoneId === id);
    const stats: string[] = entry?.stats ?? base.stats;
    const icon = entry?.icon ?? base.icon ?? conquerorFallbackIcons[conqueror];
    return [`${jewel}:${conqueror}`.toLowerCase(), {
      nameEn: entry?.name ?? base.en, nameZh: entry?.nameZh ?? base.zhCn, nameZhTw: entry?.nameZhTw ?? base.zhTw,
      stats, statsZh: stats.map(s => localizePoe2TimelessStat(s, 'zh-CN')),
      statsZhTw: stats.map(s => localizePoe2TimelessStat(s, 'zh-TW')),
      ...(icon ? { icon } : {}),
    }];
  }));
}

let keystoneSource: unknown;
let keystoneTable: ReturnType<typeof buildKeystoneTable> | undefined;
export function poe2KeystoneTable() {
  const data = getTimelessJewelData('poe2');
  if (!keystoneTable || data !== keystoneSource) {
    keystoneSource = data;
    const entries = data?.conquerorKeystones;
    keystoneTable = buildKeystoneTable(Array.isArray(entries) ? entries : []);
  }
  return keystoneTable;
}

export function resolveActivePoe2TimelessContexts(
  build: Build,
  tree: PassiveTreeData,
  opts?: { forceSocketNodeIds?: readonly number[] },
) {
  if (build.game !== 'poe2') return [];
  // Skip graph pruning for builds without a Timeless Jewel.
  if (!Object.values(build.tree.socketedJewels ?? {}).some(id => {
    const item = build.items[id];
    return item && parseTimelessJewel(item, 'poe2');
  })) return [];
  const allocated = new Set([...build.tree.allocatedNodeIds, ...getWeaponSetNodeIds(build.tree, build.activeWeaponSet)]);
  prunePoe2OrphanAllocations(build, tree, allocated);
  for (const forcedId of opts?.forceSocketNodeIds ?? []) {
    if (tree.nodes[forcedId]?.kind === 'jewel') allocated.add(forcedId);
  }
  const ignoreJewelLimits = Boolean(build.config.rawInputs?.ignoreJewelLimits) &&
    Boolean(getPoe2TimelessTreeSolverData(tree.version));
  const jewels = filterActiveHistoricJewels(resolveActiveSocketedJewels(build, tree, allocated), 'poe2', ignoreJewelLimits);
  const ownedNodeIds = new Set<number>();
  const nodes = Object.values(tree.nodes);
  return jewels.flatMap(({ nodeId: socketNodeId, jewel }) => {
    const socket = tree.nodes[socketNodeId];
    const parsed = parseTimelessJewel(jewel, 'poe2');
    if (!socket || !parsed || (parsed.jewelType !== 'Heroic Tragedy' && parsed.jewelType !== 'Undying Hate')) return [];
    const solved = solvePoe2TimelessSocket({ jewelType: parsed.jewelType, seed: parsed.seed, socketNodeId, treeVersion: tree.version, jewel });
    const candidateIds = solved && new Set(solved.candidateNodeIds);
    const radiusPx = getJewelRadiusPx(parsed.radiusLabel, 'poe2', tree.version);
    const nodesInRadius = nodes.filter(node =>
      !ownedNodeIds.has(node.id) && !node.isClassOptionShadow && !node.ascendancyId && !isPoe2SinisterJewelSocketId(node.id) &&
      (node.kind === 'keystone' || node.kind === 'notable' || node.kind === 'small') &&
      (node.kind === 'notable' && candidateIds
        ? candidateIds.has(node.id)
        : (node.x - socket.x) ** 2 + (node.y - socket.y) ** 2 <= radiusPx ** 2));
    // The filter orders active jewels by socket ID. Even an unchanged small
    // passive in a Heroic Tragedy radius is unavailable to later jewels.
    for (const node of nodesInRadius) ownedNodeIds.add(node.id);
    const keystone = poe2KeystoneTable()[`${parsed.jewelType}:${parsed.conqueror}`.toLowerCase()];
    const keystones = nodesInRadius.filter(node => node.kind === 'keystone' && keystone);
    const notables = nodesInRadius.filter(node => node.kind === 'notable')
      .sort((a, b) => Number(allocated.has(b.id)) - Number(allocated.has(a.id)) || a.id - b.id);
    const catalog = getCatalog();
    const candidates = parsed.jewelType === 'Heroic Tragedy' ? catalog.kalguur : catalog.abyss;
    const desecratedOverrides = parsed.jewelType === 'Undying Hate' ? catalog.desecrated : [];
    return [{ jewel, socketNodeId, parsed, radiusPx, allocated, nodesInRadius, keystones, keystone, notables, candidates, solved, desecratedOverrides }];
  });
}

export type Poe2TimelessContext = ReturnType<typeof resolveActivePoe2TimelessContexts>[number];

export function resolveActivePoe2TimelessContext(build: Build, tree: PassiveTreeData): Poe2TimelessContext | null {
  return resolveActivePoe2TimelessContexts(build, tree)[0] ?? null;
}

export function findPoe2TimelessContextForNode(contexts: readonly Poe2TimelessContext[], nodeId: number) {
  return contexts.find(context => context.nodesInRadius.some(node => node.id === nodeId)) ?? null;
}

export function formatPoe2ConqueredByKey(
  parsed: { jewelType: string; conqueror: string; seed: number },
  socketNodeId: number,
): string {
  return `${parsed.jewelType}:${parsed.conqueror}:${parsed.seed}:${socketNodeId}`;
}

export function isPoe2NodeOverrideActiveForContext(
  nodeId: number,
  override: { name?: string; stats: string[]; conqueredBy?: string } | undefined,
  context: Poe2TimelessContext | null,
): boolean {
  if (!override) return false;
  const stats = cleanPoe2OverrideStats(override.stats);
  if (!stats.length) return false;
  if (override.conqueredBy !== undefined) {
    return context !== null && context.notables.some(node => node.id === nodeId)
      && override.conqueredBy.trim().toLowerCase() === formatPoe2ConqueredByKey(context.parsed, context.socketNodeId).toLowerCase();
  }

  // Legacy imports have no seed or socket. Only restrict exclusive Timeless Notables.
  const resolved = resolvePoe2TimelessPassive({ name: override.name, stats });
  const jewelType = notableJewelType(resolved?.id)
    ?? matchPoe2TimelessNotable({ name: override.name, stats }, getTimelessJewelData('poe2'))?.jewelType
    ?? getCatalog().jewelByStats.get(JSON.stringify(stats));
  if (!jewelType) return true;
  return context?.parsed.jewelType === jewelType && context.notables.some(node => node.id === nodeId);
}
