import type { ArmourBaseStats, EquipmentSlotId, GameId, WeaponBaseStats } from '@webpob/core';
import { POE2_RENAMED_BASES_1_0, resolvePoe2RenamedBaseName } from './poe2RenamedBases.js';
import { toSimplifiedZh } from '@webpob/i18n';
import { getLocaleOverlay } from './localeOverlay.js';
import { fetchVersionedDataJson, loadDataManifest } from './manifestResolver.js';

export interface BaseItemStatsEntry {
  armour?: ArmourBaseStats;
  weapon?: WeaponBaseStats;
  implicit?: string;
  /** Official upstream base item type (e.g. "Boots", "Body Armour", "Wand", "Ring"). */
  itemType?: string;
  /** Official upstream crafting weight tags (e.g. ["boots", "armour", "str_armour"]). */
  craftTags?: readonly string[];
}

export interface CompactBaseItemsPayload {
  game: GameId;
  count: number;
  bases: Record<
    string,
    {
      /** [armour, evasion, energyShield, blockChance, ward?] */
      a?: [number, number, number, number] | [number, number, number, number, number];
      /** [physMin, physMax, aps, crit, weaponType, twoHanded] */
      w?: [number, number, number, number, WeaponBaseStats['weaponType'], number];
      /** Native weapon base elemental/chaos damage ranges (e.g. Crackling Quarterstaff LightningMin/Max) */
      we?: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>>;
      /** Default base implicit text */
      i?: string;
      /** Official upstream base item type */
      t?: string;
      /** Official upstream crafting weight tags */
      g?: string[];
      /** Optional localized base names supplied by enriched data contracts. */
      zh?: string;
      zhTw?: string;
    }
  >;
}

/**
 * Built-in fallback base item stats (used before `/data/poe*-bases.json` loads in browser).
 * Full 989 PoE 1 + 1,642 PoE 2 base items are registered via `registerBaseItems` / `loadOfficialBaseItems`.
 */
export const BASE_ITEM_STATS: Record<string, BaseItemStatsEntry> = {
  'Vaal Regalia': { armour: { energyShield: 197 } },
  'Glorious Plate': { armour: { armour: 892 } },
  'Sadist Garb': { armour: { evasion: 491, energyShield: 107 } },
  'Astral Plate': { armour: { armour: 817 } },
  'Titanium Spirit Shield': { armour: { energyShield: 77, blockChance: 25 } },
  'Vaal Spirit Shield': { armour: { energyShield: 67, blockChance: 22 } },
  'Hubris Circlet': { armour: { energyShield: 90 } },
  'Sorcerer Boots': { armour: { energyShield: 58 } },
  'Fingerless Silk Gloves': { armour: { energyShield: 50 } },
  'Prophecy Wand': {
    weapon: { physicalMin: 26, physicalMax: 48, attacksPerSecond: 1.5, critChance: 8.7, weaponType: 'Wand', twoHanded: false },
  },
  'Imbued Wand': {
    weapon: { physicalMin: 29, physicalMax: 53, attacksPerSecond: 1.5, critChance: 8.0, weaponType: 'Wand', twoHanded: false },
  },
  'Spine Bow': {
    weapon: { physicalMin: 38, physicalMax: 115, attacksPerSecond: 1.4, critChance: 6.5, weaponType: 'Bow', twoHanded: true },
  },
  'Vaal Axe': {
    weapon: { physicalMin: 104, physicalMax: 174, attacksPerSecond: 1.15, critChance: 5.0, weaponType: 'Axe', twoHanded: true },
  },
};

/** CN client base names, shared by imports and Desktop PoB exports. */
export const POE2_CN_BASE_ALIASES: Readonly<Record<string, string>> = {
  // Historical client names remain import aliases after 1.0 removed their base entries.
  "铠装背心": "Adorned Coat",
  "裝甲背心": "Adorned Coat",
  "虔心束衣": "Umbral Garb",
  "虔誠裝束": "Umbral Garb",
  "锁环外套": "Belted Coat",
  "鎖甲外套": "Belted Coat",
  "嵌板之衣": "Scholar's Raiment",
  "鎧甲之衣": "Scholar's Raiment",
  "符文铠装背心": "Runeforged Adorned Coat",
  "符鍛裝甲背心": "Runeforged Adorned Coat",
  "符文虔心束衣": "Runeforged Umbral Garb",
  "符鍛虔誠裝束": "Runeforged Umbral Garb",
  "符文锁环外套": "Runeforged Belted Coat",
  "符鍛鎖甲外套": "Runeforged Belted Coat",
  "符文嵌板之衣": "Runeforged Scholar's Raiment",
  "符鍛鎧甲之衣": "Runeforged Scholar's Raiment",
  "符文惩罚者护甲": "Runeforged Overclad Armour",
  "符鍛處刑者護甲": "Runeforged Overclad Armour",
  "符文磨难外衣": "Runeforged Reckoner Jacket",
  "符鍛苦難外衣": "Runeforged Reckoner Jacket",
  "符文师匠铠装背心": "Runemastered Adorned Coat",
  "符煉裝甲背心": "Runemastered Adorned Coat",
  "符文师匠启迪长袍": "Runemastered Arcane Raiment",
  "符煉啟蒙長袍": "Runemastered Arcane Raiment",
  "符文师匠嵌板之衣": "Runemastered Scholar's Raiment",
  "符煉鎧甲之衣": "Runemastered Scholar's Raiment",
  "惩罚者护甲": "Overclad Armour",
  "處刑者護甲": "Overclad Armour",
  "磨难外衣": "Reckoner Jacket",
  "苦難外衣": "Reckoner Jacket",
  "符文钢趾靴": "Runeforged Studded Boots",
  "符鍛鐵趾長靴": "Runeforged Studded Boots",
  "符文师匠钢趾靴": "Runemastered Studded Boots",
  "符煉鐵趾長靴": "Runemastered Studded Boots",
  "钢趾靴": "Studded Boots",
  "鐵趾長靴": "Studded Boots",
  "高雅法器": "Attuned Focus",
  "玛格思法器": "Oracular Focus",
  "瑪格思法器": "Oracular Focus",
  "堂皇护手": "Destroyer Mitts",
  "宏偉長手套": "Destroyer Mitts",
  "符文堂皇护手": "Runeforged Destroyer Mitts",
  "符鍛宏偉長手套": "Runeforged Destroyer Mitts",
  "覆甲帽": "Plumed Cap",
  "裝甲便帽": "Plumed Cap",
  "符文覆甲帽": "Runeforged Plumed Cap",
  "符鍛裝甲便帽": "Runeforged Plumed Cap",
  "符文师匠覆甲帽": "Runemastered Plumed Cap",
  "符煉裝甲便帽": "Runemastered Plumed Cap",
  "虔信权杖": "Chronal Sceptre",
  "敬神權杖": "Chronal Sceptre",
  "剑刃长矛": "Bladed Spear",
  "劍刃長矛": "Bladed Spear",
  "鬼灵长杖": "Druidic Staff",
  "狡詐長杖": "Druidic Staff",
  "腾龙节杖": "Aeonic Quarterstaff",
  "蠕蟲細杖": "Aeonic Quarterstaff",

  圣礼束衣: 'Sacramental Robe',
  圣礼长袍: 'Sacramental Robe',
  邪恶束衣: 'Vile Robe',
  巴洛克手套: 'Baroque Gloves',
  奢华便鞋: 'Luxurious Slippers',
  隐秘之冠: 'Cryptic Crown',
  军官手甲: 'Commander Gauntlets',
  嵌板轻盾: 'Plated Buckler',
  石拳: 'Fists of Stone',
  终极生命药剂: 'Ultimate Life Flask',
  终极魔力药剂: 'Ultimate Mana Flask',
  非凡生命药剂: 'Transcendent Life Flask',
  非凡魔力药剂: 'Transcendent Mana Flask',
  融冰咒符: 'Thawing Charm',
  真银咒符: 'Silver Charm',
  止血咒符: 'Staunching Charm',
  磐石咒符: 'Stone Charm',
  浸润咒符: 'Dousing Charm',
  抗毒咒符: 'Antidote Charm',
  黄金咒符: 'Golden Charm',
  翡翠: 'Emerald',
  失落的翡翠: 'Time-Lost Emerald',
  永恒珠宝: 'Timeless Jewel',
  永恆珠寶: 'Timeless Jewel',
  红玉: 'Ruby',
  翠绿: 'Emerald',
  蓝玉: 'Sapphire',
  宝钻: 'Diamond',
  红宝石: 'Ruby',
  绿宝石: 'Emerald',
  蓝宝石: 'Sapphire',
  钻石: 'Diamond',
  失落的红玉: 'Time-Lost Ruby',
  失落的翠绿: 'Time-Lost Emerald',
  失落的蓝玉: 'Time-Lost Sapphire',
  失落的宝钻: 'Time-Lost Diamond',
  // Helmets
  卡马萨冠冕: 'Kamasan Tiara',
  先祖冠冕: 'Ancestral Tiara',
  法术冠冕: 'Sorcerous Tiara',
  细枝头冠: 'Twig Circlet',
  帝国巨盔: 'Imperial Greathelm',
  精锐巨盔: 'Elite Greathelm',
  毒蝰帽: 'Viper Cap',
  部族之面: 'Tribal Mask',
  烁金头冠: 'Gold Circlet',
  // Body Armour
  恢弘盛装: 'Grand Regalia',
  启迪长袍: 'Enlightened Robe',
  祭坛长袍: 'Altar Robe',
  灵鸦斗篷: 'Corvus Mantle',
  冠军胸甲: 'Champion Cuirass',
  督军胸甲: 'Warlord Cuirass',
  士兵胸甲: 'Soldier Cuirass',
  滑击背心: 'Slipstrike Vest',
  滑布外衣: 'Sleek Jacket',
  英武护甲: 'Heroic Armour',
  华饰环甲: 'Ornate Ringmail',
  华服装束: 'Gilded Vestments',
  // Gloves
  海妖之鳞手套: 'Sirenscale Gloves',
  丰裕手套: 'Opulent Gloves',
  黄金手套: 'Gold Gloves',
  狂热者手套: 'Zealot Gauntlets',
  黑钢手甲: 'Blacksteel Gauntlets',
  钢甲手甲: 'Steelmail Gauntlets',
  巨型护手: 'Massive Mitts',
  铸锻护手: 'Moulded Mitts',
  瓦尔护手: 'Vaal Mitts',
  瓦尔手套: 'Vaal Gloves',
  华饰裹手: 'Adorned Wraps',
  雅致裹手: 'Elegant Wraps',
  坚固裹手: 'Secured Wraps',
  精工护腕: 'Fine Bracers',
  宏伟护腕: 'Grand Bracers',
  信徒袖带: 'Adherent Cuffs',
  强袭之臂: 'Combat Arm',
  偏转之臂: 'Deflective Arm',
  // Boots
  沙丘行者鞋履: 'Dunerunner Sandals',
  沙誓鞋履: 'Sandsworn Sandals',
  丝克玛便鞋: 'Sekhema Sandals',
  捷足便鞋: 'Daggerfoot Shoes',
  魅力便鞋: 'Charmed Shoes',
  龙皮长靴: 'Dragonscale Boots',
  龙鳞长靴: 'Dragonscale Boots',
  蛇鳞长靴: 'Serpentscale Boots',
  黑钢战靴: 'Blacksteel Sabatons',
  掩护战靴: 'Soldiering Sabatons',
  瓦尔胫甲: 'Vaal Greaves',
  塔萨里奥胫甲: 'Tasalian Greaves',
  华丽胫甲: 'Ornate Greaves',
  使徒护腿: 'Apostle Leggings',
  稳步之腿: 'Surefooted Leg',
  闪避之腿: 'Evasive Leg',
  // Focus & Shields
  塔萨里奥法器: 'Tasalian Focus',
  圣洁法器: 'Sacred Focus',
  熔铸塔盾: 'Crucible Tower Shield',
  黑钢塔盾: 'Blacksteel Tower Shield',
  塔赫亚塔盾: 'Tawhoan Tower Shield',
  // Weapons & Quivers
  翱翔战矛: 'Soaring Spear',
  宏伟战矛: 'Massive Spear',
  阿科扬战矛: 'Akoyan Spear',
  摧城弩: 'Siege Crossbow',
  苍凉战弩: 'Desolate Crossbow',
  邪恶节杖: 'Sinister Quarterstaff',
  决斗法杖: 'Dueling Wand',
  扭曲法杖: 'Twisted Wand',
  虹吸法杖: 'Siphoning Wand',
  符文之叉: 'Runic Fork',
  反射长杖: 'Reflecting Staff',
  圣地权杖: 'Shrine Sceptre',
  克己权杖: 'Stoic Sceptre',
  预兆权杖: 'Omen Sceptre',
  罪孽权杖: 'Rattling Sceptre',
  粗制弓: 'Crude Bow',
  穿射箭袋: 'Penetrating Quiver',
  灌铅大锤: 'Leaden Greathammer',
  秽咒之锤: 'Execratus Hammer',
  灰烬树皮魔符: 'Ashbark Talisman',
  血亲魔符: 'Familial Talisman',
  荒林魔符: 'Wildwood Talisman',
  易形魔符: 'Changeling Talisman',
  // Jewellery & Belts
  失神项链: 'Absent Amulet',
  哀悼项链: 'Lament Amulet',
  预兆项链: 'Portent Amulet',
  日曜项链: 'Solar Amulet',
  星辉项链: 'Stellar Amulet',
  帝金项链: 'Gold Amulet',
  翠玉项链: 'Jade Amulet',
  琥珀项链: 'Amber Amulet',
  三相戒指: 'Prismatic Ring',
  裂隙戒指: 'Breach Ring',
  深渊印戒: 'Abyssal Signet',
  金光戒指: 'Gold Ring',
  潜能之戒: 'Unset Ring',
  紫晶戒指: 'Amethyst Ring',
  红玉戒指: 'Ruby Ring',
  蓝玉戒指: 'Sapphire Ring',
  黄玉戒指: 'Topaz Ring',
  万用腰带: 'Utility Belt',
  精致腰带: 'Fine Belt',
  重革腰带: 'Heavy Belt',
};

/** Well-known PoE 1 CN base names not covered by unique item base catalogs. */
export const POE1_CN_BASE_ALIASES: Readonly<Record<string, string>> = {
  中型星团珠宝: 'Medium Cluster Jewel',
  大型星团珠宝: 'Large Cluster Jewel',
  小型星团珠宝: 'Small Cluster Jewel',
  永恒珠宝: 'Timeless Jewel',
  钴蓝珠宝: 'Cobalt Jewel',
  赤红珠宝: 'Crimson Jewel',
  翠绿珠宝: 'Viridian Jewel',
  三相珠宝: 'Prismatic Jewel',
  凶残之凝珠宝: 'Murderous Eye Jewel',
  锐利之凝珠宝: 'Searching Eye Jewel',
  安睡之凝珠宝: 'Hypnotic Eye Jewel',
  苍白之凝珠宝: 'Ghastly Eye Jewel',
  聚合之凝珠宝: 'Assembled Eye Jewel',
  翠玉药剂: 'Jade Flask',
  神圣生命药剂: 'Divine Life Flask',
  永恒生命药剂: 'Eternal Life Flask',
  圣化生命药剂: 'Hallowed Life Flask',
  神圣魔力药剂: 'Divine Mana Flask',
  永恒魔力药剂: 'Eternal Mana Flask',
  异色鞋: 'Two-Toned Boots',
  擒拿手套: 'Gripped Gloves',
  蔚蓝戒指: 'Cerulean Ring',
  齿轮戒指: 'Cogwork Ring',
  螺旋戒指: 'Helical Ring',
  朴实护身符: 'Simplex Amulet',
  聚焦护身符: 'Focused Amulet',
  暴雪之冠: 'Blizzard Crown',
  大恶魔头冠: 'Archdemon Crown',
};

function buildInverseAliasMap(aliases: Readonly<Record<string, string>>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [zh, en] of Object.entries(aliases)) {
    const key = en.toLowerCase();
    if (!map.has(key)) map.set(key, zh);
  }
  return map;
}

const POE1_EN_TO_CN_BASE_ALIASES = buildInverseAliasMap(POE1_CN_BASE_ALIASES);
const POE2_EN_TO_CN_BASE_ALIASES = buildInverseAliasMap(POE2_CN_BASE_ALIASES);

const dynamicBases: Record<GameId, Record<string, BaseItemStatsEntry>> = {
  poe1: {},
  poe2: {},
};
const loadedBasesFlag: Partial<Record<GameId, boolean>> = {};
type BaseNameIndex = Map<string, string[]>;
const exactTwBaseNames: Record<GameId, BaseNameIndex> = { poe1: new Map(), poe2: new Map() };
const exactCnBaseNames: Record<GameId, BaseNameIndex> = { poe1: new Map(), poe2: new Map() };
const simplifiedTwBaseNames: Record<GameId, BaseNameIndex> = { poe1: new Map(), poe2: new Map() };
const baseNameEnToZh: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const baseNameEnToZhTw: Record<GameId, Map<string, string>> = { poe1: new Map(), poe2: new Map() };
const baseNameCatalogCache: Partial<Record<GameId, {
  known: Set<string>;
  candidates: ReadonlyArray<readonly [string, string[]]>;
}>> = {};

const LOCALIZED_ITEM_CLASS_TO_CANONICAL: Readonly<Record<string, string>> = {
  匕首: 'dagger',
  单手剑: 'one hand sword',
  双手剑: 'two hand sword',
  细剑: 'thrusting one hand sword',
  单手斧: 'one hand axe',
  双手斧: 'two hand axe',
  单手锤: 'one hand mace',
  双手锤: 'two hand mace',
  爪: 'claw',
  长矛: 'spear',
  战矛: 'spear',
  连枷: 'flail',
  链锤: 'flail',
  弓: 'bow',
  弩: 'crossbow',
  十字弓: 'crossbow',
  节杖: 'quarterstaff',
  细杖: 'quarterstaff',
  长杖: 'staff',
  法杖: 'wand',
  权杖: 'sceptre',
  陷阱: 'trap',
  陷阱工具: 'trap',
  盾: 'shield',
  盾牌: 'shield',
  轻盾: 'buckler',
  箭袋: 'quiver',
  法器: 'focus',
  护手: 'gloves',
  手套: 'gloves',
  鞋子: 'boots',
  头盔: 'helmet',
  头部: 'helmet',
  胸甲: 'body armour',
  腰带: 'belt',
  戒指: 'ring',
  项链: 'amulet',
  护身符: 'amulet',
  珠宝: 'jewel',
  咒符: 'charm',
  护符: 'charm',
  魔符: 'talisman',
  药剂: 'flask',
  生命药剂: 'life flask',
  魔力药剂: 'mana flask',
};

/** Looks up a Simplified Chinese base name from loaded base contracts and curated aliases. */
export function lookupBaseNameZh(enBaseName: string, game: GameId): string | undefined {
  const trimmed = enBaseName.trim();
  if (!trimmed) return undefined;
  const aliases = game === 'poe2' ? POE2_EN_TO_CN_BASE_ALIASES : POE1_EN_TO_CN_BASE_ALIASES;
  const direct = (raw: string): string | undefined => {
    const key = raw.toLowerCase();
    return baseNameEnToZh[game].get(key) ?? aliases.get(key);
  };
  const exact = direct(trimmed);
  if (exact) return exact;
  if (/^Superior\s+/i.test(trimmed)) {
    const inner = direct(trimmed.replace(/^Superior\s+/i, ''));
    if (inner) return inner;
  }
  if (game === 'poe2') {
    const tiered = trimmed.match(/^(Advanced|Expert)\s+(.+)$/i);
    if (tiered) {
      const inner = direct(tiered[2]!);
      if (inner) return `${tiered[1]!.toLowerCase() === 'expert' ? '专家' : '进阶'}${inner}`;
    }
  }
  return undefined;
}

/** Looks up a Traditional Chinese base name supplied directly on loaded base contracts. */
export function lookupBaseNameZhTw(enBaseName: string, game: GameId): string | undefined {
  const trimmed = enBaseName.trim();
  if (!trimmed) return undefined;
  return baseNameEnToZhTw[game].get(trimmed.toLowerCase());
}

const POE2_NON_EQUIPMENT_BASES = [
  ...['Lesser', 'Medium', 'Greater', 'Grand', 'Giant', 'Colossal', 'Gargantuan', 'Transcendent', 'Ultimate']
    .flatMap(tier => [`${tier} Life Flask`, `${tier} Mana Flask`]),
  ...['Thawing', 'Staunching', 'Antidote', 'Dousing', 'Grounding', 'Stone', 'Silver', 'Ruby', 'Sapphire', 'Topaz', 'Amethyst', 'Golden', 'Cleansing']
    .map(type => `${type} Charm`),
  'Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost Ruby', 'Time-Lost Emerald', 'Time-Lost Sapphire', 'Time-Lost Diamond', 'Timeless Jewel',
] as const;

/** Rebuild after either catalog or overlay registration, regardless of load order. */
export function refreshBaseItemLocaleIndex(game: GameId): void {
  const tw = exactTwBaseNames[game];
  const cn = exactCnBaseNames[game];
  const simplifiedTw = simplifiedTwBaseNames[game];
  for (const index of [tw, cn, simplifiedTw]) index.clear();
  const aliases = game === 'poe2' ? POE2_CN_BASE_ALIASES : POE1_CN_BASE_ALIASES;
  const known = new Set([
    ...Object.keys(loadedBasesFlag[game] ? dynamicBases[game] : BASE_ITEM_STATS),
    ...Object.values(aliases),
    ...(game === 'poe2' ? POE2_NON_EQUIPMENT_BASES : []),
  ]);
  const add = (index: BaseNameIndex, alias: string, en: string) => {
    if (game === 'poe2') en = resolvePoe2RenamedBaseName(en);
    const key = alias.trim();
    if (!key) return;
    const list = index.get(key) ?? [];
    if (!list.includes(en)) index.set(key, [...list, en].sort());
  };
  for (const [zh, en] of Object.entries(aliases)) {
    add(cn, zh, en);
    add(cn, toSimplifiedZh(zh), en);
  }
  for (const en of known) {
    const zh = baseNameEnToZh[game].get(en.toLowerCase());
    if (zh) {
      add(cn, zh, en);
      add(cn, toSimplifiedZh(zh), en);
    }
    const traditional = baseNameEnToZhTw[game].get(en.toLowerCase());
    if (traditional) add(tw, traditional, en);
  }
  for (const [en, traditional] of Object.entries(getLocaleOverlay(game, 'zh-TW')?.bases ?? {})) {
    if (/[\u3400-\u9fff]/.test(traditional)) add(tw, traditional, en);
  }
  for (const [traditional, names] of tw) {
    for (const en of names) add(simplifiedTw, toSimplifiedZh(traditional), en);
  }
  const grouped = new Map<string, string[]>();
  const addCandidate = (alias: string, en: string) => {
    const list = grouped.get(alias);
    if (!list) grouped.set(alias, [en]);
    else if (!list.includes(en)) list.push(en);
  };
  for (const index of [tw, cn, simplifiedTw]) {
    for (const [alias, names] of index) for (const en of names) addCandidate(alias, en);
  }
  for (const en of known) addCandidate(en, en);
  if (game === 'poe2') {
    for (const [oldName, canonical] of Object.entries(POE2_RENAMED_BASES_1_0)) addCandidate(oldName, canonical);
  }
  const candidates: Array<readonly [string, string[]]> = [...grouped.entries()].map(
    ([alias, names]) => [alias, names.sort()] as const,
  );
  candidates.sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0]));
  baseNameCatalogCache[game] = { known, candidates };
}

/** Resolve exact EN, official TW, and CN names before considering Magic affixes. */
export function resolveBaseItemName(baseName: string, game: GameId, itemClassHint?: string): string | undefined {
  const name = game === 'poe2' ? resolvePoe2RenamedBaseName(baseName) : baseName.trim();
  if (!name) return undefined;
  if (!baseNameCatalogCache[game]) refreshBaseItemLocaleIndex(game);
  const { known, candidates } = baseNameCatalogCache[game]!;
  if (known.has(name)) return name;
  const aliases = game === 'poe2' ? POE2_CN_BASE_ALIASES : POE1_CN_BASE_ALIASES;
  const normalizeClass = (value: string): string => {
    const simplifiedValue = toSimplifiedZh(value).trim();
    const mapped = LOCALIZED_ITEM_CLASS_TO_CANONICAL[simplifiedValue];
    if (mapped) return mapped;
    return simplifiedValue.toLowerCase().replace(/handed/g, 'hand').replace(/\s+tools?$/, '').replace(/s$/, '').trim();
  };
  const choose = (names: string[] | undefined, alias: string): string | undefined => {
    if (!names?.length) return undefined;
    const hint = itemClassHint && normalizeClass(itemClassHint);
    const matched = hint && names.find(en => normalizeClass(dynamicBases[game][en]?.itemType ?? '') === hint);
    if (matched) return matched;
    const exactCatalogMatch = names.find(en => {
      const zh = baseNameEnToZh[game].get(en.toLowerCase());
      return zh === alias || (zh ? toSimplifiedZh(zh) === alias : false);
    });
    if (exactCatalogMatch) return exactCatalogMatch;
    return Object.hasOwn(aliases, alias) && names.includes(aliases[alias]!) ? aliases[alias] : names[0];
  };
  const simplified = toSimplifiedZh(name);
  const charmName = simplified.replace(/护符/g, '咒符');
  const exact = choose(exactTwBaseNames[game].get(name), name)
    ?? choose(exactCnBaseNames[game].get(name), name)
    ?? choose(exactCnBaseNames[game].get(simplified), simplified)
    ?? choose(exactCnBaseNames[game].get(charmName), charmName)
    ?? choose(simplifiedTwBaseNames[game].get(simplified), simplified);
  if (exact) return exact;
  // Older CN exports use compositional runic prefixes absent from the catalog.
  // Resolve the complete enhanced base before an embedded ordinary base.
  const runic = game === 'poe2' && simplified.match(/^(符文师匠|符炼|符锻|符文)(.+)$/);
  if (runic) {
    const inner = resolveBaseItemName(runic[2]!, game, itemClassHint);
    const enhanced = `${/师匠|炼/.test(runic[1]!) ? 'Runemastered' : 'Runeforged'} ${inner}`;
    if (known.has(enhanced)) return enhanced;
    // Some enhanced bases retain their old name even when the ordinary base was renamed.
    const prefix = /师匠|炼/.test(runic[1]!) ? 'Runemastered' : 'Runeforged';
    for (const [oldName, canonical] of Object.entries(POE2_RENAMED_BASES_1_0)) {
      const historicalEnhanced = `${prefix} ${oldName}`;
      if (canonical === inner && known.has(historicalEnhanced)) return historicalEnhanced;
    }
  }
  for (const [alias, matchedCanonicals] of candidates) {
    const source = name.includes(alias) ? name : simplified.includes(alias) ? simplified : charmName;
    const index = source.indexOf(alias);
    if (index < 0) continue;
    if (/^[\x00-\x7f]+$/.test(alias) &&
      (/[A-Za-z]/.test(source[index - 1] ?? '') || /[A-Za-z]/.test(source[index + alias.length] ?? ''))) continue;
    return choose(matchedCanonicals, alias);
  }
  return undefined;
}

export const OFFICIAL_BASES_FILES: Record<GameId, string> = {
  poe1: 'poe1-bases.json',
  poe2: 'poe2-bases.json',
};

export function registerBaseItems(payload: CompactBaseItemsPayload): number {
  const target = dynamicBases[payload.game];
  let count = 0;
  for (const [name, compact] of Object.entries(payload.bases)) {
    const entry: BaseItemStatsEntry = {};
    if (compact.a) {
      const [arm, eva, es, blk, ward = 0] = compact.a;
      entry.armour = {
        ...(arm > 0 ? { armour: arm } : {}),
        ...(eva > 0 ? { evasion: eva } : {}),
        ...(es > 0 ? { energyShield: es } : {}),
        ...(blk > 0 ? { blockChance: blk } : {}),
        ...(ward > 0 ? { ward } : {}),
      };
    }
    if (compact.w) {
      const [pMin, pMax, aps, crit, wt, twoH] = compact.w;
      entry.weapon = {
        physicalMin: pMin,
        physicalMax: pMax,
        ...(compact.we ? { elementalDamage: compact.we } : {}),
        attacksPerSecond: aps,
        critChance: crit,
        weaponType: wt,
        twoHanded: twoH === 1,
      };
    }
    if (compact.i) {
      entry.implicit = compact.i;
    }
    if (compact.t) {
      entry.itemType = compact.t;
    }
    if (Array.isArray(compact.g) && compact.g.length > 0) {
      entry.craftTags = compact.g;
    }
    target[name] = entry;
    if (compact.zh) {
      baseNameEnToZh[payload.game].set(name.toLowerCase(), compact.zh);
    }
    if (compact.zhTw) {
      baseNameEnToZhTw[payload.game].set(name.toLowerCase(), compact.zhTw);
    }
    count++;
  }
  loadedBasesFlag[payload.game] = true;
  refreshBaseItemLocaleIndex(payload.game);
  return count;
}

const basesLoadPromises: Partial<Record<GameId, Promise<number>>> = {};

export async function loadOfficialBaseItems(game: GameId, basePath = '/data'): Promise<number> {
  if (loadedBasesFlag[game]) return Object.keys(dynamicBases[game]).length;
  if (basesLoadPromises[game]) return basesLoadPromises[game]!;
  const promise = (async () => {
    const manifest = await loadDataManifest(basePath);
    const file = manifest?.games?.[game]?.bases ?? OFFICIAL_BASES_FILES[game];
    try {
      const payload = await fetchVersionedDataJson<CompactBaseItemsPayload>(basePath, file, manifest);
      return registerBaseItems(payload);
    } catch {
      return 0;
    }
  })().finally(() => {
    delete basesLoadPromises[game];
  });
  basesLoadPromises[game] = promise;
  return promise;
}

/**
 * Official PoE 1 (3.30) Utility Flask base buff lines (applied when Flask slot is active).
 */
export const UTILITY_FLASK_BUFFS: Record<string, string[]> = {
  'Granite Flask': ['+1500 to Armour'],
  'Jade Flask': ['+1500 to Evasion Rating'],
  'Diamond Flask': ['100% increased Global Critical Strike Chance'],
  'Quicksilver Flask': ['40% increased Movement Speed'],
  'Silver Flask': ['Onslaught'],
  'Bismuth Flask': ['+35% to all Elemental Resistances'],
  'Amethyst Flask': ['+35% to Chaos Resistance'],
  'Ruby Flask': ['+5% to maximum Fire Resistance', '+40% to Fire Resistance'],
  'Sapphire Flask': ['+5% to maximum Cold Resistance', '+40% to Cold Resistance'],
  'Topaz Flask': ['+5% to maximum Lightning Resistance', '+40% to Lightning Resistance'],
  'Basalt Flask': ['20% more Armour'],
  'Stibnite Flask': ['20% more Evasion Rating'],
  'Sulphur Flask': ['40% increased Damage'],
  'Quartz Flask': ['+10% chance to Suppress Spell Damage'],
};

export function listBaseItemsForGame(
  game: GameId,
): Array<{ name: string; entry: BaseItemStatsEntry }> {
  const map = loadedBasesFlag[game] ? dynamicBases[game] : BASE_ITEM_STATS;
  return Object.entries(map)
    .map(([name, entry]) => ({ name, entry }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getBaseItemStats(
  baseName: string,
  quality = 0,
  game: GameId = 'poe1',
): BaseItemStatsEntry | undefined {
  if (game === 'poe2') baseName = resolvePoe2RenamedBaseName(baseName);
  const entry =
    dynamicBases[game][baseName] ??
    (loadedBasesFlag[game] ? undefined : BASE_ITEM_STATS[baseName]);
  if (!entry) return undefined;
  const qMult = 1 + Math.max(0, quality) / 100;
  return {
    armour: entry.armour
      ? {
          armour: entry.armour.armour ? Math.round(entry.armour.armour * qMult) : undefined,
          evasion: entry.armour.evasion ? Math.round(entry.armour.evasion * qMult) : undefined,
          energyShield: entry.armour.energyShield ? Math.round(entry.armour.energyShield * qMult) : undefined,
          blockChance: entry.armour.blockChance,
          ward: entry.armour.ward ? Math.round(entry.armour.ward * qMult) : undefined,
        }
      : undefined,
    weapon: entry.weapon
      ? {
          ...entry.weapon,
          physicalMin: Math.round(entry.weapon.physicalMin * qMult),
          physicalMax: Math.round(entry.weapon.physicalMax * qMult),
        }
      : undefined,
    implicit: entry.implicit,
    ...(entry.itemType ? { itemType: entry.itemType } : {}),
    ...(entry.craftTags ? { craftTags: entry.craftTags } : {}),
  };
}

/** Fallback crafting weight tags for a slot when base metadata is unavailable. */
export function getFallbackCraftTagsForSlot(slot: EquipmentSlotId, game: GameId): readonly string[] {
  if (slot === 'Helmet') return ['helmet', 'armour'];
  if (slot === 'Body Armour') return ['body_armour', 'armour'];
  if (slot === 'Gloves') return ['gloves', 'armour'];
  if (slot === 'Boots') return ['boots', 'armour'];
  if (slot === 'Amulet') return ['amulet'];
  if (slot === 'Ring 1' || slot === 'Ring 2' || slot === 'Ring 3') return ['ring'];
  if (slot === 'Belt') return ['belt'];
  const oneHand = ['wand', 'sceptre', 'dagger', 'rune_dagger', 'claw', 'sword', 'axe', 'mace', 'one_hand_sword', 'one_hand_axe', 'one_hand_mace', 'one_hand_weapon', 'weapon'];
  if (game === 'poe2') oneHand.push('flail', 'spear');
  if (slot === 'Weapon 2' || slot === 'Weapon 2 Swap' || slot === 'Weapon 2 Set 3') return [...oneHand, 'shield', 'quiver', ...(game === 'poe2' ? ['focus', 'buckler'] : [])];
  if (slot === 'Weapon 1' || slot === 'Weapon 1 Swap' || slot === 'Weapon 1 Set 3') return [...oneHand, 'staff', 'warstaff', 'bow', 'two_hand_weapon', 'two_hand_sword', 'two_hand_axe', 'two_hand_mace', ...(game === 'poe2' ? ['crossbow', 'talisman'] : [])];
  return [];
}

/** Returns whether a base item belongs to the given equipment slot. */
export function baseMatchesEquipmentSlot(
  slot: EquipmentSlotId,
  entry: BaseItemStatsEntry,
  game: GameId,
  baseName?: string,
): boolean {
  const tags = entry.craftTags ?? [];
  const type = entry.itemType;
  const offhand = ['Shield', 'Buckler', 'Focus', 'Quiver'].includes(type ?? '') || tags.some(t => ['shield', 'buckler', 'focus', 'quiver'].includes(t));
  const weaponType = /^(?:Wand|Staff|Quarterstaff|Warstaff|Bow|Crossbow|Spear|Sceptre|Talisman|Flail|Trap|(?:One|Two) Hand(?:ed)? (?:Mace|Axe|Sword)|Thrusting One Hand(?:ed)? Sword|Dagger|Rune Dagger|Claw)$/.test(type ?? '');
  const weapon = !offhand && (weaponType || Boolean(entry.weapon) || tags.some(t => ['weapon', 'wand', 'staff', 'sceptre', 'warstaff'].includes(t)));
  if (slot === 'Weapon 1' || slot === 'Weapon 1 Swap' || slot === 'Weapon 1 Set 3') return weapon;
  if (slot === 'Weapon 2' || slot === 'Weapon 2 Swap' || slot === 'Weapon 2 Set 3') {
    if (offhand) return true;
    if (type) return /^(?:Wand|Sceptre|Dagger|Rune Dagger|Claw|Flail|Spear|Trap|One Hand(?:ed)? (?:Mace|Axe|Sword)|Thrusting One Hand(?:ed)? Sword)$/.test(type);
    return weapon && (entry.weapon ? !entry.weapon.twoHanded : tags.includes('one_hand_weapon') || tags.includes('wand') || tags.includes('sceptre'));
  }
  if (slot.startsWith('Flask ')) return type === 'Flask' || (game === 'poe1' && type === 'Tincture');
  if (slot.startsWith('Graft ')) return type === 'Graft';
  if (slot.startsWith('Charm ')) return type === 'Charm';
  const slotType = slot.startsWith('Ring ') ? 'Ring' : slot;
  if (!['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring', 'Belt'].includes(slotType)) return false;
  if (type) return type === slotType;
  if (tags.length) return tags.includes(slotType.toLowerCase().replace(/ /g, '_'));
  // Offline contracts predate type metadata. Recognize their names without treating
  // every energy-shield base as a valid helmet, body armour, gloves AND boots.
  if (baseName) {
    const patterns: Record<string, RegExp> = {
      Helmet: /(?:Helmet|Helm|Circlet|Crown|Hood|Mask|Cap|Burgonet|Sallet|Tricorne)$/i,
      'Body Armour': /(?:Regalia|Plate|Garb|Vest|Robe|Armour|Tunic|Mail|Coat|Silks|Vestment)$/i,
      Gloves: /(?:Gloves|Gauntlets|Mitts|Grips|Wraps)$/i,
      Boots: /(?:Boots|Greaves|Slippers|Shoes|Sabatons|Sandals)$/i,
      Ring: /Ring$/i, Amulet: /Amulet$/i, Belt: /(?:Belt|Sash|Vise)$/i,
    };
    return patterns[slotType]!.test(baseName);
  }
  if (entry.weapon || offhand) return false;
  // Older callers may omit both a name and metadata; retain an armour fallback.
  if (entry.armour) return ['Helmet', 'Body Armour', 'Gloves', 'Boots'].includes(slotType);
  return false;
}
