import { isShieldItemType, type ArmourBaseStats, type EquipmentSlotId, type GameId, type WeaponBaseStats } from '@webpob/core';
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
  itemClass?: string;
  subType?: string;
  tags?: readonly string[];
  req?: { level?: number; str?: number; dex?: number; int?: number };
  socketLimit?: number;
  jewelSocketLimit?: number;
  baseTypeId?: string;
  /** Optional base level and attribute requirements ([level, str, dex, int]). */
  requirements?: {
    level?: number;
    str?: number;
    dex?: number;
    int?: number;
  };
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
      c?: string;
      st?: string;
      tg?: string[];
      rq?: [number, number, number, number];
      sk?: number;
      jsk?: number;
      bid?: string;
      /** Optional base requirements: [level, str, dex, int] */
      r?: [number, number, number, number];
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

/** Official Tencent CN display labels for curated and historically renamed bases. */
const POE2_OFFICIAL_CN_BASE_NAMES: Readonly<Record<string, string>> = {
  "Absent Amulet": "失神项链",
  "Abyssal Signet": "深渊印戒",
  "Adherent Cuffs": "信徒袖带",
  "Adorned Wraps": "华饰裹手",
  "Aegis Buckler": "神佑轻盾",
  "Akoyan Club": "阿寇亚战棒",
  "Akoyan Spear": "阿寇亚战矛",
  "Altar Robe": "祭坛长袍",
  "Amber Amulet": "琥珀项链",
  "Amethyst Ring": "紫晶戒指",
  "Ancestral Tiara": "先祖冠冕",
  "Antler Focus": "鹿角法器",
  "Antidote Charm": "抗毒咒符",
  "Apostle Leggings": "使徒护腿",
  "Arrayed Focus": "排列法器",
  "Ashbark Talisman": "灰烬树皮魔符",
  "Attuned Focus": "协调法器",
  "Aureate Targe": "金辉圆盾",
  "Baroque Gloves": "巴洛克手套",
  "Blacksteel Crest Shield": "黑钢纹章盾",
  "Blacksteel Gauntlets": "黑钢手甲",
  "Blacksteel Sabatons": "黑钢战靴",
  "Blacksteel Tower Shield": "黑钢塔盾",
  "Bladeguard Buckler": "刀刃守护轻盾",
  "Breach Ring": "裂隙戒指",
  "Brigand Mace": "强盗之锤",
  "Bulwark Tower Shield": "堡垒塔盾",
  "Calm Leg": "宁静之腿",
  "Carved Targe": "雕纹圆盾",
  "Caster Arm": "施术之臂",
  "Champion Cuirass": "冠军胸甲",
  "Changeling Talisman": "易形魔符",
  "Charmed Shoes": "魅力便鞋",
  "Chiseled Targe": "镌凿圆盾",
  "Cinquedea": "五指短剑",
  "Coiled Buckler": "盘曲轻盾",
  "Combat Arm": "强袭之臂",
  "Commander Gauntlets": "军官手甲",
  "Commanding Arm": "统御之臂",
  "Corvus Mantle": "灵鸦斗篷",
  "Crucible Tower Shield": "熔铸塔盾",
  "Crude Bow": "粗制弓",
  "Cryptic Crown": "隐秘之冠",
  "Cultist Focus": "密会法器",
  "Cultist Tower Shield": "密会塔盾",
  "Daggerfoot Shoes": "捷足便鞋",
  "Dark Blade": "黑暗之刃",
  "Decrepifying Arm": "衰朽之臂",
  "Defiant Tower Shield": "无畏塔盾",
  "Deflective Arm": "偏转之臂",
  "Deified Crest Shield": "神尊纹章盾",
  "Dekharan Crest Shield": "德卡拉纹章盾",
  "Descry Crest Shield": "圣印纹章盾",
  "Desolate Crossbow": "苍凉战弩",
  "Dousing Charm": "浸润咒符",
  "Dragonscale Boots": "龙鳞长靴",
  "Dueling Wand": "决斗法杖",
  "Dunerunner Sandals": "沙丘行者鞋履",
  "Edged Buckler": "锋缘轻盾",
  "Effigial Tower Shield": "塑像塔盾",
  "Elegant Wraps": "雅致裹手",
  "Elite Greathelm": "精锐巨盔",
  "Empyreal Crest Shield": "苍穹纹章盾",
  "Engraved Crest Shield": "雕饰纹章盾",
  "Enlightened Robe": "启迪长袍",
  "Enriched Bloodstone Amulet": "凝血血岩项链",
  "Enriched Crimson Amulet": "凝血赤红项链",
  "Evasive Leg": "闪避之腿",
  "Execratus Hammer": "秽咒之锤",
  "Familial Talisman": "血亲魔符",
  "Feathered Targe": "羽饰圆盾",
  "Fine Belt": "精致腰带",
  "Fine Bracers": "精工护腕",
  "Fists of Stone": "石拳",
  "Fur-lined Targe": "毛皮衬里圆盾",
  "Gilded Vestments": "鎏金长衣",
  "Glacial Fortress": "冰川要塞",
  "Gold Amulet": "帝金项链",
  "Gold Circlet": "烁金头冠",
  "Gold Gloves": "黄金手套",
  "Gold Ring": "金光戒指",
  "Golden Charm": "黄金咒符",
  "Goldworked Tower Shield": "金工塔盾",
  "Graceful Quarterstaff": "风雅节杖",
  "Grand Bracers": "宏伟护腕",
  "Grand Regalia": "恢弘盛装",
  "Grand Targe": "华丽圆盾",
  "Guarding Arm": "护卫之臂",
  "Gutspike Buckler": "肠刺轻盾",
  "Hallowed Focus": "神圣法器",
  "Heavy Belt": "重革腰带",
  "Heroic Armour": "英武护甲",
  "Hunting Spear": "狩猎长矛",
  "Imperial Greathelm": "帝国巨盔",
  "Intricate Crest Shield": "精巧纹章盾",
  "Jade Amulet": "翠玉项链",
  "Jingling Buckler": "铃鸣轻盾",
  "Jingling Focus": "铃鸣法器",
  "Kamasan Tiara": "卡马萨冠冕",
  "Lament Amulet": "哀悼项链",
  "Laminate Buckler": "合板轻盾",
  "Leaden Greathammer": "灌铅大锤",
  "Leyline Focus": "荒凉原野法器",
  "Luxurious Slippers": "奢华便鞋",
  "Mail Breaker": "拆信小刀",
  "Mammoth Targe": "猛犸圆盾",
  "Massive Mitts": "巨型护手",
  "Massive Spear": "重型战矛",
  "Messer": "梅塞尔剑",
  "Metalworked Tower Shield": "匠工塔盾",
  "Mosaic Targe": "厚装圆盾",
  "Moulded Mitts": "铸锻护手",
  "Noble Tower Shield": "贵族塔盾",
  "Omen Sceptre": "预兆权杖",
  "Opulent Gloves": "丰裕手套",
  "Ornate Greaves": "华丽胫甲",
  "Ornate Ringmail": "华饰环甲",
  "Pearl Buckler": "珠光轻盾",
  "Penetrating Quiver": "穿射箭袋",
  "Plated Buckler": "嵌板轻盾",
  "Plumed Focus": "彩羽法器",
  "Portent Amulet": "预兆项链",
  "Prismatic Ring": "三相戒指",
  "Rattling Sceptre": "罪孽权杖",
  "Reflecting Staff": "反射长杖",
  "Regalia Longsword": "王权长剑",
  "Restorative Leg": "复苏之腿",
  "Ringed Buckler": "环锁轻盾",
  "Royal Tower Shield": "皇家塔盾",
  "Ruby Ring": "红玉戒指",
  "Runeforged Aegis Buckler": "符文神佑轻盾",
  "Runeforged Ancestor Tower Shield": "符文先祖塔盾",
  "Runeforged Antler Focus": "符文鹿角法器",
  "Runeforged Array Buckler": "符文阵列轻盾",
  "Runeforged Arrayed Focus": "符文排列法器",
  "Runeforged Assassin Garb": "符文刺客束衣",
  "Runeforged Attuned Focus": "符文协调法器",
  "Runeforged Aureate Targe": "符文金辉圆盾",
  "Runeforged Avian Targe": "符文飞羽圆盾",
  "Runeforged Baroque Targe": "符文巴洛克圆盾",
  "Runeforged Barricade Tower Shield": "符文障壁塔盾",
  "Runeforged Blacksteel Crest Shield": "符文黑钢纹章盾",
  "Runeforged Blacksteel Tower Shield": "符文黑钢塔盾",
  "Runeforged Bladeguard Buckler": "符文刀刃守护轻盾",
  "Runeforged Blazon Crest Shield": "符文饰印纹章盾",
  "Runeforged Braced Tower Shield": "符文加固塔盾",
  "Runeforged Bulwark Tower Shield": "符文堡垒塔盾",
  "Runeforged Carved Targe": "符文雕纹圆盾",
  "Runeforged Chiseled Targe": "符文镌凿圆盾",
  "Runeforged Crescent Targe": "符文新月圆盾",
  "Runeforged Crucible Tower Shield": "符文熔铸塔盾",
  "Runeforged Crystal Focus": "符文水晶法器",
  "Runeforged Cultist Focus": "符文密会法器",
  "Runeforged Defiant Tower Shield": "符文无畏塔盾",
  "Runeforged Deified Crest Shield": "符文神尊纹章盾",
  "Runeforged Dekharan Crest Shield": "符文德卡拉纹章盾",
  "Runeforged Desert Buckler": "符文沙漠轻盾",
  "Runeforged Druidic Focus": "符文德鲁伊法器",
  "Runeforged Edged Buckler": "符文锋缘轻盾",
  "Runeforged Effigial Tower Shield": "符文塑像塔盾",
  "Runeforged Elegant Focus": "符文优雅法器",
  "Runeforged Emblem Crest Shield": "符文圣徽纹章盾",
  "Runeforged Empyreal Crest Shield": "符文苍穹纹章盾",
  "Runeforged Engraved Focus": "符文铭刻法器",
  "Runeforged Feathered Targe": "符文羽饰圆盾",
  "Runeforged Fortress Tower Shield": "符文要塞塔盾",
  "Runeforged Glowering Crest Shield": "符文怒视纹章盾",
  "Runeforged Golden Targe": "符文耀金圆盾",
  "Runeforged Goldworked Tower Shield": "符文金工塔盾",
  "Runeforged Grand Targe": "符文华丽圆盾",
  "Runeforged Gutspike Buckler": "符文肠刺轻盾",
  "Runeforged Hallowed Focus": "符文神圣法器",
  "Runeforged Hardwood Targe": "符文硬木圆盾",
  "Runeforged Heraldric Tower Shield": "符文徽纹塔盾",
  "Runeforged Intricate Crest Shield": "符文精巧纹章盾",
  "Runeforged Iron Buckler": "符文锻铁轻盾",
  "Runeforged Jingling Buckler": "符文铃鸣轻盾",
  "Runeforged Jingling Crest Shield": "符文铃鸣纹章盾",
  "Runeforged Laminate Buckler": "符文合板轻盾",
  "Runeforged Leather Buckler": "符文皮制轻盾",
  "Runeforged Leyline Focus": "符文荒凉原野法器",
  "Runeforged Magus Focus": "符文术士法器",
  "Runeforged Mammoth Targe": "符文猛犸圆盾",
  "Runeforged Mosaic Targe": "符文厚装圆盾",
  "Runeforged Noble Tower Shield": "符文贵族塔盾",
  "Runeforged Omen Crest Shield": "符文噩兆纹章盾",
  "Runeforged Ornate Buckler": "符文华丽轻盾",
  "Runeforged Painted Tower Shield": "符文彩绘塔盾",
  "Runeforged Pearl Buckler": "符文珠光轻盾",
  "Runeforged Pelage Targe": "符文毛皮圆盾",
  "Runeforged Phalanx Tower Shield": "符文方阵塔盾",
  "Runeforged Plated Buckler": "符文嵌板轻盾",
  "Runeforged Plumed Focus": "符文彩羽法器",
  "Runeforged Polished Targe": "符文抛光圆盾",
  "Runeforged Quartered Crest Shield": "符文四分纹章盾",
  "Runeforged Rampart Tower Shield": "符文壁垒塔盾",
  "Runeforged Ridged Buckler": "符文凸脊轻盾",
  "Runeforged Ringed Buckler": "符文环锁轻盾",
  "Runeforged Royal Tower Shield": "符文皇家塔盾",
  "Runeforged Runed Focus": "符文符文法器",
  "Runeforged Sacred Focus": "符文圣洁法器",
  "Runeforged Sectarian Crest Shield": "符文宗室纹章盾",
  "Runeforged Seer Crest Shield": "符文先知纹章盾",
  "Runeforged Sekheman Crest Shield": "符文丝克玛纹章盾",
  "Runeforged Sigil Crest Shield": "符文魔印纹章盾",
  "Runeforged Soaring Targe": "符文翱翔圆盾",
  "Runeforged Spiked Buckler": "符文尖刺轻盾",
  "Runeforged Spikeward Buckler": "符文尖刺守护轻盾",
  "Runeforged Splintered Tower Shield": "符文朽木塔盾",
  "Runeforged Stoic Crest Shield": "符文清修纹章盾",
  "Runeforged Stone Targe": "符文石制圆盾",
  "Runeforged Stone Tower Shield": "符文坚石塔盾",
  "Runeforged Stratified Targe": "符文分层圆盾",
  "Runeforged Studded Boots": "符文镶钉长靴",
  "Runeforged Studded Targe": "符文镶钉圆盾",
  "Runeforged Tasalian Focus": "符文塔萨里奥法器",
  "Runeforged Tawhoan Tower Shield": "符文塔赫亚塔盾",
  "Runeforged Tonal Focus": "符文音调法器",
  "Runeforged Twig Focus": "符文枝条法器",
  "Runeforged Vaal Crest Shield": "符文瓦尔纹章盾",
  "Runeforged Vaal Tower Shield": "符文瓦尔塔盾",
  "Runeforged Voodoo Focus": "符文巫毒法器",
  "Runeforged Warden Bow": "符文监守弓",
  "Runeforged Wayward Crest Shield": "符文无定纹章盾",
  "Runeforged Whorl Focus": "符文涡旋法器",
  "Runeforged Wooden Buckler": "符文木制轻盾",
  "Runeforged Woven Focus": "符文织造法器",
  "Runemastered Antler Focus": "符文师匠鹿角法器",
  "Runemastered Array Buckler": "符文师匠阵列轻盾",
  "Runemastered Assassin Garb": "符文师匠刺客束衣",
  "Runemastered Barricade Tower Shield": "符文师匠障壁塔盾",
  "Runemastered Blacksteel Tower Shield": "符文师匠黑钢塔盾",
  "Runemastered Blazon Crest Shield": "符文师匠饰印纹章盾",
  "Runemastered Braced Tower Shield": "符文师匠加固塔盾",
  "Runemastered Crescent Targe": "符文师匠新月圆盾",
  "Runemastered Crucible Tower Shield": "符文师匠熔铸塔盾",
  "Runemastered Crystal Focus": "符文师匠水晶法器",
  "Runemastered Effigial Tower Shield": "符文师匠塑像塔盾",
  "Runemastered Emblem Crest Shield": "符文师匠圣徽纹章盾",
  "Runemastered Engraved Focus": "符文师匠铭刻法器",
  "Runemastered Glacial Fortress": "符文师匠冰川要塞",
  "Runemastered Hardwood Targe": "符文师匠硬木圆盾",
  "Runemastered Heraldric Tower Shield": "符文师匠徽纹塔盾",
  "Runemastered Intricate Crest Shield": "符文师匠精巧纹章盾",
  "Runemastered Iron Buckler": "符文师匠锻铁轻盾",
  "Runemastered Jingling Crest Shield": "符文师匠铃鸣纹章盾",
  "Runemastered Leather Buckler": "符文师匠皮制轻盾",
  "Runemastered Omen Crest Shield": "符文师匠噩兆纹章盾",
  "Runemastered Ornate Buckler": "符文师匠华丽轻盾",
  "Runemastered Painted Tower Shield": "符文师匠彩绘塔盾",
  "Runemastered Plated Buckler": "符文师匠嵌板轻盾",
  "Runemastered Plumed Focus": "符文师匠彩羽法器",
  "Runemastered Rampart Tower Shield": "符文师匠壁垒塔盾",
  "Runemastered Ridged Buckler": "符文师匠凸脊轻盾",
  "Runemastered Sigil Crest Shield": "符文师匠魔印纹章盾",
  "Runemastered Spiked Buckler": "符文师匠尖刺轻盾",
  "Runemastered Splintered Tower Shield": "符文师匠朽木塔盾",
  "Runemastered Tonal Focus": "符文师匠音调法器",
  "Runemastered Twig Focus": "符文师匠枝条法器",
  "Runemastered Vaal Tower Shield": "符文师匠瓦尔塔盾",
  "Runemastered Venerable Defender": "符文师匠庄严护卫",
  "Runemastered Voodoo Focus": "符文师匠巫毒法器",
  "Runemastered Wooden Buckler": "符文师匠木制轻盾",
  "Runemastered Woven Focus": "符文师匠织造法器",
  "Sacramental Robe": "圣礼束衣",
  "Sacred Focus": "圣洁法器",
  "Sandsworn Sandals": "沙誓鞋履",
  "Sapphire Ring": "蓝玉戒指",
  "Sectarian Crest Shield": "宗室纹章盾",
  "Secured Wraps": "坚固裹手",
  "Sekhema Sandals": "丝克玛便鞋",
  "Serpentscale Boots": "蛇鳞长靴",
  "Sharktooth Claw": "鲨颚利爪",
  "Shrine Sceptre": "圣地权杖",
  "Siege Crossbow": "摧城弩",
  "Silver Charm": "真银咒符",
  "Sinister Quarterstaff": "邪恶节杖",
  "Siphoning Wand": "虹吸法杖",
  "Sirenscale Gloves": "海妖之鳞手套",
  "Skinning Knife": "剥皮小刀",
  "Sleek Jacket": "滑布外衣",
  "Slipstrike Vest": "滑击背心",
  "Soaring Spear": "翱翔战矛",
  "Solar Amulet": "日曜项链",
  "Soldier Cuirass": "士兵胸甲",
  "Soldiering Sabatons": "士兵战靴",
  "Sorcerous Tiara": "法术冠冕",
  "Spikeward Buckler": "尖刺守护轻盾",
  "Sprinters Leg": "疾奔之腿",
  "Staunching Charm": "止血咒符",
  "Steelmail Gauntlets": "钢甲手甲",
  "Stellar Amulet": "星辉项链",
  "Stoic Crest Shield": "清修纹章盾",
  "Stoic Sceptre": "克己权杖",
  "Stone Charm": "磐石咒符",
  "Stone Targe": "石制圆盾",
  "Stone Tower Shield": "坚石塔盾",
  "Studded Boots": "镶钉长靴",
  "Sturdy Leg": "坚毅之腿",
  "Surefooted Leg": "稳步之腿",
  "Tasalian Focus": "塔萨里奥法器",
  "Tasalian Greaves": "塔萨里奥胫甲",
  "Tawhoan Tower Shield": "塔赫亚塔盾",
  "Tethering Bands": "锁魂束带",
  "Thawing Charm": "融冰咒符",
  "Topaz Ring": "黄玉戒指",
  "Tribal Mask": "部族之面",
  "Twig Circlet": "细枝头冠",
  "Twisted Wand": "扭曲法杖",
  "Two-Point Quiver": "双锋箭袋",
  "Unset Ring": "潜能之戒",
  "Utility Belt": "万用腰带",
  "Vaal Gloves": "瓦尔手套",
  "Vaal Greaves": "瓦尔胫甲",
  "Vaal Mitts": "瓦尔护手",
  "Vile Robe": "邪恶束衣",
  "Viper Cap": "毒蝰帽",
  "Volant Quiver": "飞矢箭袋",
  "Warlord Cuirass": "督军胸甲",
  "Wayward Crest Shield": "无定纹章盾",
  "Whorl Focus": "涡旋法器",
  "Wildwood Talisman": "荒林魔符",
  "Zealot Gauntlets": "狂热者手套",
  "Ruby": "红玉",
  "Emerald": "翡翠",
  "Sapphire": "蓝玉",
  "Diamond": "宝钻",
  "Time-Lost Ruby": "失落的红玉",
  "Time-Lost Emerald": "失落的翡翠",
  "Time-Lost Sapphire": "失落的蓝玉",
  "Time-Lost Diamond": "失落的宝钻",
  "Timeless Jewel": "永恒珠宝",
  "Sanctuary Sword": "庇护之剑",
  "Slaughter Blade": "杀戮之刃",
  "Kopis": "双刃弯刀",
  "Gothic Sword": "哥特长剑",
  "Mortuary Sword": "殓骨之剑",
  "Sabre": "骑兵马刀",
  "Molten Shortsword": "熔岩短剑",
  "Machete": "开山砍刀",
  "Kalguuran Shortsword": "卡古兰短剑",
  "Imperial Sword": "帝国长剑",
  "Vampiric Sword": "吸血之剑",
  "Temporal Blade": "时光之刃",
  "Bastard Sword": "步兵巨剑",
  "Rippled Longsword": "涟漪长剑",
  "Ritual Sword": "仪式之剑",
  "Arced Blade": "弧刃长剑",
  "Flourished Longsword": "华彩长剑",
  "Saw Blade": "锯刃长剑",
  "Arming Longsword": "护身长剑",
  "Chieftain Sword": "酋长之剑",
  "Claymore": "双刃砍刀",
  "Montante": "蒙坦特剑",
  "Greatsword": "双手巨剑",
  "Khanda": "坎达之剑",
  "Flamberge": "焰形长剑",
  "Ornate Longsword": "华丽长剑",
  "Holy Longsword": "神祝长剑",
  "Tyrant Blade": "暴君之刃",
  "Covetous Blade": "贪欲之刃",
  "Cursed Blade": "诅咒之刃",
  "Primordial Blade": "始源之刃",
  "Bladed Spear": "剑刃长矛",
  "Phantom Kris": "幻影匕首",
  "Robust Crossbow": "强固战弩",
  "Hexed Blade": "巫蛊之刃",
  "Honed Dagger": "磨砺匕首",
  "Ornate Knife": "华丽小刀",
  "Plate Piercer": "破甲刺刃",
  "Spectral Kris": "灵体短剑",
  "Winged Dagger": "翼形匕首",
  "Aeonic Quarterstaff": "亘古节杖",
  "Basket Trap": "篮式陷阱",
  "Clay Trap": "黏土陷阱",
  "Clamping Trap": "铁颚陷阱",
  "Urn Trap": "古瓮陷阱",
  "Bladed Trap": "利刃陷阱",
  "Conduit Trap": "导管陷阱",
  "Snare Trap": "套索陷阱",
  "Lead Trap": "铅链陷阱",
  "Medallion Trap": "纹章陷阱",
  "Refined Trap": "精工陷阱",
  "Jaw Trap": "颚式陷阱",
  "Amphora Trap": "土罐陷阱",
  "Voltaic Trap": "电能陷阱",
  "Hook Trap": "钩式陷阱",
  "Masterwork Trap": "大师陷阱",
  "Belted Coat": "束带外套",
  "Adorned Coat": "华丽外套",
  "Scholar's Raiment": "学者法衣",
  "Overclad Armour": "厚重护甲",
  "Reckoner Jacket": "清算外衣",
  "Umbral Garb": "黑影束衣",
  "Plumed Cap": "羽饰便帽",
  "Destroyer Mitts": "毁灭护手",
  "Featherweight Boots": "轻羽长靴",
  "Radiant Focus": "辉光法器",
  "Oracular Focus": "神谕法器",
  "Garment": "华服装束",
  "Golden Greaves": "金色护胫",
  "Golden Plate": "金耀之铠",
  "Maji Platemail": "众神板甲",
  "Runeforged Belted Coat": "符文束带外套",
  "Runeforged Adorned Coat": "符文华丽外套",
  "Runeforged Scholar's Raiment": "符文学者法衣",
  "Runeforged Overclad Armour": "符文厚重护甲",
  "Runeforged Reckoner Jacket": "符文清算外衣",
  "Runeforged Umbral Garb": "符文黑影束衣",
  "Runeforged Plumed Cap": "符文羽饰便帽",
  "Runeforged Destroyer Mitts": "符文毁灭护手",
  "Runemastered Lace Hood": "符文师匠花边兜帽",
  "Runeforged Bastard Sword": "符文步兵巨剑",
  "Runemastered Vampiric Longsword": "符文师匠吸血长剑",
  "Runeforged Arced Blade": "符文弧刃长剑",
  "Runeforged Wrapped Quarterstaff": "符文裹布节杖",
  "Runeforged Long Quarterstaff": "符文长柄节杖",
  "Runemastered Long Quarterstaff": "符文师匠长柄节杖",
  "Runeforged Gothic Quarterstaff": "符文哥特节杖",
  "Runemastered Gothic Quarterstaff": "符文师匠哥特节杖",
  "Runeforged Crescent Quarterstaff": "符文月牙节杖",
  "Runeforged Steelpoint Quarterstaff": "符文钢缘节杖",
  "Pious Quarterstaff": "虔信节杖",
  "Chieftain Bow": "酋长之弓",
  "Intricate Crossbow": "精工战弩",
  "Conscripted Instrument": "征召之器",
  "Temple Spear": "圣殿战矛",
  "Runemastered Adorned Coat": "符文师匠华丽外套",
  "Runemastered Scholar's Raiment": "符文师匠学者法衣",
  "Runemastered Arcane Raiment": "符文师匠秘法之衣",
  "Runemastered Reckoner Jacket": "符文师匠清算外衣",
  "Runemastered Plumed Cap": "符文师匠羽饰便帽",
  "Runemastered Buckled Wraps": "符文师匠扣带裹手",
  "Runemastered Studded Boots": "符文师匠镶钉长靴",
  "Chronal Sceptre": "时序权杖",
  "Druidic Staff": "德鲁伊长杖",
  "Runic Fork": "符文之叉",
};

/** CN client base names, shared by imports and Desktop PoB exports. */
export const POE2_CN_BASE_ALIASES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(POE2_OFFICIAL_CN_BASE_NAMES).map(([en, zh]) => [zh, en])),
  // Runeforged Shortswords share this CN name. Keep the original base for
  // legacy text without an ID or weapon stats.
  "符文短剑": "Runic Shortsword",
  // Previous dataset labels remain accepted when the official display name changes.
  "猎手长矛": "Hunting Spear",
  "神御轻盾": "Aegis Buckler",
  "阿科扬战棒": "Akoyan Club",
  "阵列法器": "Arrayed Focus",
  "调和法器": "Attuned Focus",
  "镀金圆盾": "Aureate Targe",
  "乌钢纹章盾": "Blacksteel Crest Shield",
  "刃卫轻盾": "Bladeguard Buckler",
  "守护塔盾": "Bulwark Tower Shield",
  "沉着之腿": "Calm Leg",
  "雕刻圆盾": "Carved Targe",
  "施法之臂": "Caster Arm",
  "凿刻圆盾": "Chiseled Targe",
  "五指剑": "Cinquedea",
  "盘绕轻盾": "Coiled Buckler",
  "战斗之臂": "Combat Arm",
  "指挥之臂": "Commanding Arm",
  "教徒法器": "Cultist Focus",
  "教徒塔盾": "Cultist Tower Shield",
  "黑暗之锋": "Dark Blade",
  "衰老之臂": "Decrepifying Arm",
  "忤逆塔盾": "Defiant Tower Shield",
  "神化纹章盾": "Deified Crest Shield",
  "部下纹章盾": "Dekharan Crest Shield",
  "远见纹章盾": "Descry Crest Shield",
  "刃缘轻盾": "Edged Buckler",
  "灵像塔盾": "Effigial Tower Shield",
  "苍天纹章盾": "Empyreal Crest Shield",
  "纹刻纹章盾": "Engraved Crest Shield",
  "羽毛圆盾": "Feathered Targe",
  "皮衬圆盾": "Fur-lined Targe",
  "冰川堡垒": "Glacial Fortress",
  "黄金塔盾": "Goldworked Tower Shield",
  "优雅节杖": "Graceful Quarterstaff",
  "宏伟圆盾": "Grand Targe",
  "守护之臂": "Guarding Arm",
  "挑肠轻盾": "Gutspike Buckler",
  "错综纹章盾": "Intricate Crest Shield",
  "响声轻盾": "Jingling Buckler",
  "响声法器": "Jingling Focus",
  "层压轻盾": "Laminate Buckler",
  "地脉法器": "Leyline Focus",
  "拆信刀": "Mail Breaker",
  "猛獁圆盾": "Mammoth Targe",
  "大砍刀": "Messer",
  "金属塔盾": "Metalworked Tower Shield",
  "镶嵌圆盾": "Mosaic Targe",
  "高贵塔盾": "Noble Tower Shield",
  "珍珠轻盾": "Pearl Buckler",
  "羽饰法器": "Plumed Focus",
  "君威长剑": "Regalia Longsword",
  "恢复之腿": "Restorative Leg",
  "环纹轻盾": "Ringed Buckler",
  "皇族塔盾": "Royal Tower Shield",
  "符文神御轻盾": "Runeforged Aegis Buckler",
  "符锻先祖塔盾": "Runeforged Ancestor Tower Shield",
  "符锻灵鹿法器": "Runeforged Antler Focus",
  "符锻排列轻盾": "Runeforged Array Buckler",
  "符锻阵列法器": "Runeforged Arrayed Focus",
  "符文暗影束衣": "Runeforged Assassin Garb",
  "符锻调和法器": "Runeforged Attuned Focus",
  "符锻镀金圆盾": "Runeforged Aureate Targe",
  "符锻飞羽圆盾": "Runeforged Avian Targe",
  "符锻巴洛克圆盾": "Runeforged Baroque Targe",
  "符锻障壁塔盾": "Runeforged Barricade Tower Shield",
  "符锻乌钢纹章盾": "Runeforged Blacksteel Crest Shield",
  "符锻黑钢塔盾": "Runeforged Blacksteel Tower Shield",
  "符锻刃卫轻盾": "Runeforged Bladeguard Buckler",
  "符锻家徽纹章盾": "Runeforged Blazon Crest Shield",
  "符锻加固塔盾": "Runeforged Braced Tower Shield",
  "符锻守护塔盾": "Runeforged Bulwark Tower Shield",
  "符锻雕刻圆盾": "Runeforged Carved Targe",
  "符锻凿刻圆盾": "Runeforged Chiseled Targe",
  "符锻新月圆盾": "Runeforged Crescent Targe",
  "符锻磨炼塔盾": "Runeforged Crucible Tower Shield",
  "符锻水晶法器": "Runeforged Crystal Focus",
  "符锻教徒法器": "Runeforged Cultist Focus",
  "符锻忤逆塔盾": "Runeforged Defiant Tower Shield",
  "符锻神化纹章盾": "Runeforged Deified Crest Shield",
  "符锻部下纹章盾": "Runeforged Dekharan Crest Shield",
  "符锻沙漠轻盾": "Runeforged Desert Buckler",
  "符锻德鲁伊法器": "Runeforged Druidic Focus",
  "符锻刃缘轻盾": "Runeforged Edged Buckler",
  "符锻灵像塔盾": "Runeforged Effigial Tower Shield",
  "符锻高雅法器": "Runeforged Elegant Focus",
  "符锻徽印纹章盾": "Runeforged Emblem Crest Shield",
  "符锻苍天纹章盾": "Runeforged Empyreal Crest Shield",
  "符锻纹刻法器": "Runeforged Engraved Focus",
  "符锻羽毛圆盾": "Runeforged Feathered Targe",
  "符锻要塞塔盾": "Runeforged Fortress Tower Shield",
  "符锻怒视纹章盾": "Runeforged Glowering Crest Shield",
  "符锻耀金圆盾": "Runeforged Golden Targe",
  "符文黄金塔盾": "Runeforged Goldworked Tower Shield",
  "符锻宏伟圆盾": "Runeforged Grand Targe",
  "符锻挑肠轻盾": "Runeforged Gutspike Buckler",
  "符锻圣洁法器": "Runeforged Hallowed Focus",
  "符锻硬木圆盾": "Runeforged Hardwood Targe",
  "符锻纹章塔盾": "Runeforged Heraldric Tower Shield",
  "符锻错综纹章盾": "Runeforged Intricate Crest Shield",
  "符锻锻铁轻盾": "Runeforged Iron Buckler",
  "符锻响声轻盾": "Runeforged Jingling Buckler",
  "符锻响声纹章盾": "Runeforged Jingling Crest Shield",
  "符锻层压轻盾": "Runeforged Laminate Buckler",
  "符锻皮革轻盾": "Runeforged Leather Buckler",
  "符锻地脉法器": "Runeforged Leyline Focus",
  "符锻玛格思法器": "Runeforged Magus Focus",
  "符锻猛獁圆盾": "Runeforged Mammoth Targe",
  "符锻镶嵌圆盾": "Runeforged Mosaic Targe",
  "符锻高贵塔盾": "Runeforged Noble Tower Shield",
  "符锻预兆纹章盾": "Runeforged Omen Crest Shield",
  "符锻华丽轻盾": "Runeforged Ornate Buckler",
  "符锻彩绘塔盾": "Runeforged Painted Tower Shield",
  "符锻珍珠轻盾": "Runeforged Pearl Buckler",
  "符锻毛皮圆盾": "Runeforged Pelage Targe",
  "符锻方阵塔盾": "Runeforged Phalanx Tower Shield",
  "符锻钢板轻盾": "Runeforged Plated Buckler",
  "符锻羽饰法器": "Runeforged Plumed Focus",
  "符锻抛光圆盾": "Runeforged Polished Targe",
  "符锻四分纹章盾": "Runeforged Quartered Crest Shield",
  "符锻壁垒塔盾": "Runeforged Rampart Tower Shield",
  "符锻脊状轻盾": "Runeforged Ridged Buckler",
  "符锻环纹轻盾": "Runeforged Ringed Buckler",
  "符锻皇族塔盾": "Runeforged Royal Tower Shield",
  "符锻符文法器": "Runeforged Runed Focus",
  "符锻神圣法器": "Runeforged Sacred Focus",
  "符锻宗派纹章盾": "Runeforged Sectarian Crest Shield",
  "符锻先知纹章盾": "Runeforged Seer Crest Shield",
  "符锻丝克玛纹章盾": "Runeforged Sekheman Crest Shield",
  "符锻符印纹章盾": "Runeforged Sigil Crest Shield",
  "符锻翱翔圆盾": "Runeforged Soaring Targe",
  "符锻尖刺轻盾": "Runeforged Spiked Buckler",
  "符锻尖卫轻盾": "Runeforged Spikeward Buckler",
  "符锻朽木塔盾": "Runeforged Splintered Tower Shield",
  "符锻坚忍纹章盾": "Runeforged Stoic Crest Shield",
  "符锻岩石圆盾": "Runeforged Stone Targe",
  "符锻岩石塔盾": "Runeforged Stone Tower Shield",
  "符锻分层圆盾": "Runeforged Stratified Targe",
  "符锻镶钉圆盾": "Runeforged Studded Targe",
  "符锻塔萨里奥法器": "Runeforged Tasalian Focus",
  "符锻塔赫亚塔盾": "Runeforged Tawhoan Tower Shield",
  "符锻音调法器": "Runeforged Tonal Focus",
  "符锻枝条法器": "Runeforged Twig Focus",
  "符锻瓦尔纹章盾": "Runeforged Vaal Crest Shield",
  "符锻瓦尔塔盾": "Runeforged Vaal Tower Shield",
  "符锻巫毒法器": "Runeforged Voodoo Focus",
  "符锻守护者之弓": "Runeforged Warden Bow",
  "符锻刚愎纹章盾": "Runeforged Wayward Crest Shield",
  "符锻螺旋法器": "Runeforged Whorl Focus",
  "符锻木头轻盾": "Runeforged Wooden Buckler",
  "符锻编织法器": "Runeforged Woven Focus",
  "符炼灵鹿法器": "Runemastered Antler Focus",
  "符炼排列轻盾": "Runemastered Array Buckler",
  "符文师匠暗影束衣": "Runemastered Assassin Garb",
  "符炼障壁塔盾": "Runemastered Barricade Tower Shield",
  "符炼黑钢塔盾": "Runemastered Blacksteel Tower Shield",
  "符炼家徽纹章盾": "Runemastered Blazon Crest Shield",
  "符炼加固塔盾": "Runemastered Braced Tower Shield",
  "符炼新月圆盾": "Runemastered Crescent Targe",
  "符炼磨炼塔盾": "Runemastered Crucible Tower Shield",
  "符炼水晶法器": "Runemastered Crystal Focus",
  "符炼灵像塔盾": "Runemastered Effigial Tower Shield",
  "符炼徽印纹章盾": "Runemastered Emblem Crest Shield",
  "符炼纹刻法器": "Runemastered Engraved Focus",
  "符炼冰川堡垒": "Runemastered Glacial Fortress",
  "符炼硬木圆盾": "Runemastered Hardwood Targe",
  "符炼纹章塔盾": "Runemastered Heraldric Tower Shield",
  "符炼错综纹章盾": "Runemastered Intricate Crest Shield",
  "符炼锻铁轻盾": "Runemastered Iron Buckler",
  "符炼响声纹章盾": "Runemastered Jingling Crest Shield",
  "符炼皮革轻盾": "Runemastered Leather Buckler",
  "符炼预兆纹章盾": "Runemastered Omen Crest Shield",
  "符炼华丽轻盾": "Runemastered Ornate Buckler",
  "符炼彩绘塔盾": "Runemastered Painted Tower Shield",
  "符炼钢板轻盾": "Runemastered Plated Buckler",
  "符炼羽饰法器": "Runemastered Plumed Focus",
  "符炼壁垒塔盾": "Runemastered Rampart Tower Shield",
  "符炼脊状轻盾": "Runemastered Ridged Buckler",
  "符炼符印纹章盾": "Runemastered Sigil Crest Shield",
  "符炼尖刺轻盾": "Runemastered Spiked Buckler",
  "符炼朽木塔盾": "Runemastered Splintered Tower Shield",
  "符炼音调法器": "Runemastered Tonal Focus",
  "符炼枝条法器": "Runemastered Twig Focus",
  "符炼瓦尔塔盾": "Runemastered Vaal Tower Shield",
  "符炼古老护卫盾": "Runemastered Venerable Defender",
  "符炼巫毒法器": "Runemastered Voodoo Focus",
  "符炼木头轻盾": "Runemastered Wooden Buckler",
  "符炼编织法器": "Runemastered Woven Focus",
  "鲨颚爪": "Sharktooth Claw",
  "剥皮刀": "Skinning Knife",
  "尖卫轻盾": "Spikeward Buckler",
  "疾跑之腿": "Sprinters Leg",
  "坚忍纹章盾": "Stoic Crest Shield",
  "岩石圆盾": "Stone Targe",
  "岩石塔盾": "Stone Tower Shield",
  "稳健之腿": "Sturdy Leg",
  "解脱缠带": "Tethering Bands",
  "双尖箭袋": "Two-Point Quiver",
  "速射箭袋": "Volant Quiver",
  "刚愎纹章盾": "Wayward Crest Shield",
  "螺旋法器": "Whorl Focus",
  "圣域之剑": "Sanctuary Sword",
  "残暴之刃": "Slaughter Blade",
  "柯庇斯弯刀": "Kopis",
  "歌德长剑": "Gothic Sword",
  "哀悼长剑": "Mortuary Sword",
  "军刀": "Sabre",
  "熔火短剑": "Molten Shortsword",
  "弯刀": "Machete",
  "卡尔葛短剑": "Kalguuran Shortsword",
  "帝国之剑": "Imperial Sword",
  "血族长剑": "Vampiric Sword",
  "时空之刃": "Temporal Blade",
  "半手剑": "Bastard Sword",
  "波纹长剑": "Rippled Longsword",
  "祭仪长剑": "Ritual Sword",
  "弧形弯刀": "Arced Blade",
  "华饰长剑": "Flourished Longsword",
  "锯齿大剑": "Saw Blade",
  "武装长剑": "Arming Longsword",
  "酋长长剑": "Chieftain Sword",
  "双手大剑": "Claymore",
  "蒙坦特大剑": "Montante",
  "宏伟巨剑": "Greatsword",
  "坎达剑": "Khanda",
  "焰形巨剑": "Flamberge",
  "华贵长剑": "Ornate Longsword",
  "神圣长剑": "Holy Longsword",
  "暴君重剑": "Tyrant Blade",
  "贪婪之剑": "Covetous Blade",
  "诅咒巨刃": "Cursed Blade",
  "原始大剑": "Primordial Blade",
  "幻影曲刃": "Phantom Kris",
  "砥锋匕首": "Honed Dagger",
  "华丽猎刀": "Ornate Knife",
  "穿甲匕首": "Plate Piercer",
  "灵体曲刃": "Spectral Kris",
  "羽翼匕首": "Winged Dagger",
  "编笼陷阱": "Basket Trap",
  "陶泥陷阱": "Clay Trap",
  "钳咬陷阱": "Clamping Trap",
  "瓮陷阱": "Urn Trap",
  "刀刃陷阱": "Bladed Trap",
  "导能陷阱": "Conduit Trap",
  "绊索陷阱": "Snare Trap",
  "诱导陷阱": "Lead Trap",
  "奖章陷阱": "Medallion Trap",
  "精制陷阱": "Refined Trap",
  "捕兽陷阱": "Jaw Trap",
  "陶罐陷阱": "Amphora Trap",
  "电流陷阱": "Voltaic Trap",
  "钩索陷阱": "Hook Trap",
  "杰作陷阱": "Masterwork Trap",
  "饰装大衣": "Adorned Coat",
  "学士法衣": "Scholar's Raiment",
  "超载护甲": "Overclad Armour",
  "制裁者外衣": "Reckoner Jacket",
  "虔诚装束": "Umbral Garb",
  "羽毛便帽": "Plumed Cap",
  "残毁手套": "Destroyer Mitts",
  "羽翼轻鞋": "Featherweight Boots",
  "辉耀法器": "Radiant Focus",
  "服装": "Garment",
  "黄金胫甲": "Golden Greaves",
  "黄金铠甲": "Golden Plate",
  "圣贤重铠": "Maji Platemail",
  "符锻束带外套": "Runeforged Belted Coat",
  "符锻饰装大衣": "Runeforged Adorned Coat",
  "符锻学士法衣": "Runeforged Scholar's Raiment",
  "符锻处刑者护甲": "Runeforged Overclad Armour",
  "符锻苦难外衣": "Runeforged Reckoner Jacket",
  "符锻虔诚装束": "Runeforged Umbral Garb",
  "符锻羽毛便帽": "Runeforged Plumed Cap",
  "符锻残毁手套": "Runeforged Destroyer Mitts",
  "符炼绑带兜帽": "Runemastered Lace Hood",
  "符锻半手剑": "Runeforged Bastard Sword",
  "符锻吸血长剑": "Runemastered Vampiric Longsword",
  "符锻弧形弯刀": "Runeforged Arced Blade",
  "符锻缠绕节杖": "Runeforged Wrapped Quarterstaff",
  "符锻加长节杖": "Runeforged Long Quarterstaff",
  "符炼加长节杖": "Runemastered Long Quarterstaff",
  "符锻歌德节杖": "Runeforged Gothic Quarterstaff",
  "符炼歌德节杖": "Runemastered Gothic Quarterstaff",
  "符锻新月节杖": "Runeforged Crescent Quarterstaff",
  "符锻钢尖节杖": "Runeforged Steelpoint Quarterstaff",
  "虔诚节杖": "Pious Quarterstaff",
  "酋长长弓": "Chieftain Bow",
  "错综战弩": "Intricate Crossbow",
  "征召乐器": "Conscripted Instrument",
  "神庙长矛": "Temple Spear",
  "符炼饰装大衣": "Runemastered Adorned Coat",
  "符炼学士法衣": "Runemastered Scholar's Raiment",
  "符炼奥术之衣": "Runemastered Arcane Raiment",
  "符文师匠磨难外衣": "Runemastered Reckoner Jacket",
  "符炼苦难外衣": "Runemastered Reckoner Jacket",
  "符煉苦難外衣": "Runemastered Reckoner Jacket",
  "符炼制裁者外衣": "Runemastered Reckoner Jacket",
  "符煉制裁者外衣": "Runemastered Reckoner Jacket",
  "符炼羽毛便帽": "Runemastered Plumed Cap",
  "符炼带扣裹手": "Runemastered Buckled Wraps",
  "符炼铆钉长靴": "Runemastered Studded Boots",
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

  // Explicit canonical preferences for same-class Tencent CN homonyms
  弧刃长剑: 'Arced Longsword',
  强盗之锤: 'Brigand Mace',

  圣礼束衣: 'Sacramental Robe',
  圣礼长袍: 'Sacramental Robe',
  邪恶束衣: 'Vile Robe',
  巴洛克手套: 'Baroque Gloves',
  奢华便鞋: 'Luxurious Slippers',
  隐秘之冠: 'Cryptic Crown',
  军官手甲: 'Commander Gauntlets',
  嵌板轻盾: 'Plated Buckler',
  石拳: 'Fists of Stone',
  次级生命药剂: 'Lesser Life Flask',
  次级魔力药剂: 'Lesser Mana Flask',
  中型生命药剂: 'Medium Life Flask',
  中型魔力药剂: 'Medium Mana Flask',
  良质生命药剂: 'Greater Life Flask',
  良质魔力药剂: 'Greater Mana Flask',
  优质生命药剂: 'Grand Life Flask',
  优质魔力药剂: 'Grand Mana Flask',
  巨型生命药剂: 'Giant Life Flask',
  巨型魔力药剂: 'Giant Mana Flask',
  高阶生命药剂: 'Colossal Life Flask',
  高阶魔力药剂: 'Colossal Mana Flask',
  恢弘生命药剂: 'Gargantuan Life Flask',
  恢弘魔力药剂: 'Gargantuan Mana Flask',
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
  失落的紅玉: 'Time-Lost Ruby',
  失落的翠綠: 'Time-Lost Emerald',
  失落的藍玉: 'Time-Lost Sapphire',
  失落的寶鑽: 'Time-Lost Diamond',
  时迭红玉: 'Time-Lost Ruby',
  时迭翡翠: 'Time-Lost Emerald',
  时迭翠绿: 'Time-Lost Emerald',
  时迭蓝玉: 'Time-Lost Sapphire',
  时迭宝钻: 'Time-Lost Diamond',
  時迭紅玉: 'Time-Lost Ruby',
  時迭翡翠: 'Time-Lost Emerald',
  時迭翠綠: 'Time-Lost Emerald',
  時迭藍玉: 'Time-Lost Sapphire',
  時迭寶鑽: 'Time-Lost Diamond',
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
  凝血赤红项链: 'Enriched Crimson Amulet',
  浓郁赤红项链: 'Enriched Crimson Amulet',
  凝血血岩项链: 'Enriched Bloodstone Amulet',
  浓郁血石项链: 'Enriched Bloodstone Amulet',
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
  幻影短剑: 'Phantom Kris',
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
const POE2_EN_TO_CN_BASE_ALIASES = new Map([
  ...buildInverseAliasMap(POE2_CN_BASE_ALIASES),
  ...Object.entries(POE2_OFFICIAL_CN_BASE_NAMES).map(([en, zh]) => [en.toLowerCase(), zh] as const),
]);

const dynamicBases: Record<GameId, Record<string, BaseItemStatsEntry>> = {
  poe1: {},
  poe2: {},
};
const dynamicBasesByTypeId: Record<GameId, Map<string, string>> = {
  poe1: new Map(),
  poe2: new Map(),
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
  englishVariants: BaseNameIndex;
  candidates: ReadonlyArray<readonly [string, string[]]>;
}>> = {};

// The unique catalog may arrive before either the base catalog or the TW overlay.
let poe2UniqueBaseAliases: readonly { b: string; bzTw?: string }[] = [];

export function registerPoe2UniqueBaseAliases(uniques: typeof poe2UniqueBaseAliases): void {
  poe2UniqueBaseAliases = uniques;
  delete baseNameCatalogCache.poe2;
}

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
  战弩: 'crossbow',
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
  扣盾: 'buckler',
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

const englishItemClasses = new Set(Object.values(LOCALIZED_ITEM_CLASS_TO_CANONICAL));

export function isItemClassSubtitle(line: string): boolean {
  const label = toSimplifiedZh(line).replace(/^(?:瓦尔\s*|Vaal\s+)/i, '');
  return Object.hasOwn(LOCALIZED_ITEM_CLASS_TO_CANONICAL, label) ||
    englishItemClasses.has(label.toLowerCase()) || englishItemClasses.has(label.toLowerCase().replace(/s$/, ''));
}

/** Looks up a Simplified Chinese base name from loaded base contracts and curated aliases. */
export function lookupBaseNameZh(enBaseName: string, game: GameId): string | undefined {
  const trimmed = game === 'poe2' ? resolvePoe2RenamedBaseName(enBaseName) : enBaseName.trim();
  if (!trimmed) return undefined;
  const aliases = game === 'poe2' ? POE2_EN_TO_CN_BASE_ALIASES : POE1_EN_TO_CN_BASE_ALIASES;
  const direct = (raw: string): string | undefined => {
    const key = raw.toLowerCase();
    return baseNameEnToZh[game].get(key) ?? aliases.get(key);
  };
  const exact = direct(trimmed);
  if (exact) return exact;
  const strippedVariant = trimmed.replace(/\s+\([^)]+\)$/, '');
  if (strippedVariant !== trimmed) {
    const inner = direct(strippedVariant);
    if (inner) return inner;
  }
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
  const stripped = trimmed.replace(/\s+\([^)]+\)$/, '');
  return baseNameEnToZhTw[game].get(trimmed.toLowerCase())
    ?? (stripped !== trimmed ? baseNameEnToZhTw[game].get(stripped.toLowerCase()) : undefined)
    ?? (game === 'poe2' ? (POE2_FLASK_TW.get(trimmed) ?? POE2_FLASK_TW.get(stripped)) : undefined);
}

const POE2_FLASK_TW = new Map<string, string>([
  ['Lesser', '低階'], ['Medium', '中型'], ['Greater', '良質'], ['Grand', '優質'],
  ['Giant', '巨型'], ['Colossal', '高階'], ['Gargantuan', '巨大'], ['Transcendent', '卓越'], ['Ultimate', '終極'],
].flatMap(([tier, tw]) => [
  [`${tier} Life Flask`, `${tw}生命藥劑`] as const,
  [`${tier} Mana Flask`, `${tw}魔力藥劑`] as const,
]));

const POE2_NON_EQUIPMENT_BASES = [
  ...POE2_FLASK_TW.keys(),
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
    const traditional = lookupBaseNameZhTw(en, game);
    if (traditional) add(tw, traditional, en);
  }
  for (const [en, traditional] of Object.entries(getLocaleOverlay(game, 'zh-TW')?.bases ?? {})) {
    if (/[\u3400-\u9fff]/.test(traditional)) add(tw, traditional, en);
  }
  if (game === 'poe2') {
    for (const { b, bzTw } of poe2UniqueBaseAliases) {
      if (bzTw && /[\u3400-\u9fff]/.test(bzTw)) add(tw, bzTw, b);
    }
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
  const englishVariants: BaseNameIndex = new Map();
  if (game === 'poe2') {
    // Clipboard text omits the picker suffix, including inside Magic item names.
    for (const en of known) {
      const display = en.replace(/\s+\((?:#\d+|Bejewelled)\)$/, '');
      if (display === en || !known.has(display)) continue;
      addCandidate(display, en);
      englishVariants.set(display, grouped.get(display)!);
    }
    for (const [oldName, canonical] of Object.entries(POE2_RENAMED_BASES_1_0)) addCandidate(oldName, canonical);
  }
  const candidates: Array<readonly [string, string[]]> = [...grouped.entries()].map(
    ([alias, names]) => [alias, names.sort()] as const,
  );
  candidates.sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0]));
  baseNameCatalogCache[game] = { known, englishVariants, candidates };
}

/** Resolve exact names before Magic affixes, with a locale hint for names shared across catalogs. */
export function resolveBaseItemName(
  baseName: string, game: GameId, itemClassHint?: string,
  disambiguate?: (candidates: readonly string[]) => string | undefined,
  localeHint?: 'zh-CN' | 'zh-TW',
): string | undefined {
  const name = game === 'poe2' ? resolvePoe2RenamedBaseName(baseName) : baseName.trim();
  if (!name) return undefined;
  if (!baseNameCatalogCache[game]) refreshBaseItemLocaleIndex(game);
  const { known, englishVariants, candidates } = baseNameCatalogCache[game]!;
  if (known.has(name)) {
    const variants = englishVariants.get(name);
    const selected = variants && disambiguate?.(variants);
    return selected && variants?.includes(selected) ? selected : name;
  }
  if (game === 'poe2' && /^(?:Advanced|Expert)\s+Hunter Spear$/i.test(name)) return 'Hunting Spear';
  const aliases = game === 'poe2' ? POE2_CN_BASE_ALIASES : POE1_CN_BASE_ALIASES;
  const catalog = dynamicBases[game];
  const normalizeClass = (value: string): string => {
    const simplifiedValue = toSimplifiedZh(value).trim();
    const mapped = LOCALIZED_ITEM_CLASS_TO_CANONICAL[simplifiedValue];
    if (mapped) return mapped;
    return simplifiedValue.toLowerCase().replace(/handed/g, 'hand').replace(/\s+tools?$/, '').replace(/s$/, '').trim();
  };
  const hint = itemClassHint && normalizeClass(itemClassHint);
  const matchesClass = (en: string): boolean => {
    const entry = catalog[en];
    if (!hint || !entry) return false;
    return normalizeClass(entry.itemType ?? '') === hint || normalizeClass(entry.itemClass ?? '') === hint ||
      (hint === 'buckler' && Boolean(entry.craftTags?.includes('buckler')));
  };
  const pickPreferred = (pool: string[], alias: string): string | undefined => {
    if (pool.length === 1) return pool[0]!;
    const exactCatalogMatches = pool.filter(en => {
      const zh = baseNameEnToZh[game].get(en.toLowerCase());
      return zh === alias || (zh ? toSimplifiedZh(zh) === alias : false);
    });
    const matches = exactCatalogMatches.length ? exactCatalogMatches : pool;
    if (matches.length === 1) return matches[0];
    const rawPreferred = Object.hasOwn(aliases, alias) ? aliases[alias] : undefined;
    const twExactForAlias = exactTwBaseNames[game].get(alias);
    const preferred =
      rawPreferred &&
      (localeHint === 'zh-CN' || !twExactForAlias?.some(tw => tw !== rawPreferred))
        ? rawPreferred
        : undefined;
    // The same localized label and class can describe distinct bases. Never let
    // the alphabetical order of the index decide which stats to apply.
    const type = dynamicBases[game][matches[0]!]?.itemType;
    if (type && matches.every(en => dynamicBases[game][en]?.itemType === type)) {
      const selected = disambiguate?.(matches);
      if (selected && matches.includes(selected)) return selected;
      // Same-name PoE 2 variants share a localized label. The unsuffixed
      // catalog entry is the default until a base ID or implicit selects another.
      if (game === 'poe2' && matches.every(en => dynamicBases[game][en]?.baseTypeId)) {
        const primary = matches.find(en => !en.endsWith(')'));
        if (primary && matches.every(en => en === primary || en.startsWith(primary + ' ('))) return primary;
      }
      if (!preferred || !matches.includes(preferred)) return undefined;
    }
    return preferred && matches.includes(preferred) ? preferred : matches[0];
  };
  const choose = (names: string[] | undefined, alias: string): string | undefined => {
    if (!names?.length) return undefined;
    const hintMatches = names.filter(matchesClass);
    if (hintMatches.length > 0) return pickPreferred(hintMatches, alias);
    return pickPreferred(names, alias);
  };
  const simplified = toSimplifiedZh(name);
  const charmName = simplified.replace(/护符/g, '咒符');
  const exactMatch = (original: string) => {
    const converted = toSimplifiedZh(original);
    const charm = converted.replace(/护符/g, '咒符');
    const sceptre = game === 'poe2' ? converted.replace(/节杖/g, '权杖') : converted;
    const traditional = [exactTwBaseNames[game].get(original), original] as const;
    const convertedTraditional = [simplifiedTwBaseNames[game].get(converted), converted] as const;
    const preferTwFirst = localeHint === 'zh-TW' || (localeHint !== 'zh-CN' && original !== converted);
    const buckets = [
      ...(preferTwFirst ? [traditional] : []),
      ...(localeHint === 'zh-TW' ? [convertedTraditional] : []),
      [exactCnBaseNames[game].get(original), original],
      [exactCnBaseNames[game].get(converted), converted],
      ...(!preferTwFirst ? [traditional] : []),
      [exactCnBaseNames[game].get(charm), charm],
      [exactCnBaseNames[game].get(sceptre), sceptre],
      ...(localeHint !== 'zh-TW' ? [convertedTraditional] : []),
    ] as const;
    for (const [candidates, alias] of buckets) {
      const hintMatches = candidates?.filter(matchesClass);
      if (hintMatches?.length) return { names: hintMatches, alias };
    }
    for (const [candidates, alias] of buckets) {
      if (candidates?.length) return { names: candidates, alias };
    }
  };
  const exact = exactMatch(name);
  if (exact) return pickPreferred(exact.names, exact.alias);
  // Retired Chinese tier labels put a prefix immediately before the base name.
  // Resolve that full base before scanning for embedded substrings in Magic names.
  const untiered = game === 'poe2' && name.match(/^(?:[专專]家|[进進][阶階]|高[级級阶階])\s*(.+)$/)?.[1];
  if (untiered) {
    const tierBase = exactMatch(untiered);
    if (tierBase) return pickPreferred(tierBase.names, tierBase.alias);
  }
  // Older CN exports use compositional runic prefixes absent from the catalog.
  // Resolve the complete enhanced base before an embedded ordinary base.
  const runic = game === 'poe2' && simplified.match(/^(符文师匠|符炼|符锻|符文)(.+)$/);
  if (runic) {
    const inner = resolveBaseItemName(runic[2]!, game, itemClassHint, undefined, localeHint);
    const enhanced = `${/师匠|炼/.test(runic[1]!) ? 'Runemastered' : 'Runeforged'} ${inner}`;
    if (known.has(enhanced)) return enhanced;
    // Some enhanced bases retain their old name even when the ordinary base was renamed.
    const prefix = /师匠|炼/.test(runic[1]!) ? 'Runemastered' : 'Runeforged';
    for (const [oldName, canonical] of Object.entries(POE2_RENAMED_BASES_1_0)) {
      const historicalEnhanced = `${prefix} ${oldName}`;
      if (canonical === inner && known.has(historicalEnhanced)) return historicalEnhanced;
    }
  }
  // Preserve retired PoE 2 Advanced/Expert tiered base names instead of stripping them as Magic affixes.
  if (game === 'poe2' && /^(?:Advanced|Expert)\s+.+$/i.test(name)) return undefined;
  let match: { alias: string; names: string[] } | undefined;
  for (const [alias, matchedCanonicals] of candidates) {
    if (match && alias.length < match.alias.length) break;
    const source = name.includes(alias) ? name : simplified.includes(alias) ? simplified : charmName;
    const index = source.indexOf(alias);
    if (index < 0) continue;
    if (/^[\x00-\x7f]+$/.test(alias) &&
      (/[A-Za-z]/.test(source[index - 1] ?? '') || /[A-Za-z]/.test(source[index + alias.length] ?? ''))) continue;
    match ??= { alias, names: matchedCanonicals };
    // If two equally long matches differ only after conversion, retain the
    // spelling the player actually pasted (e.g. 優雅細杖 vs 优雅节杖).
    if (source === name) {
      match = { alias, names: matchedCanonicals };
      break;
    }
  }
  if (!match) return undefined;
  const matchedExact = exactMatch(match.alias);
  return matchedExact ? pickPreferred(matchedExact.names, matchedExact.alias) : choose(match.names, match.alias);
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
      const itemType = compact.t ?? compact.c;
      // Some compact PoE 2 spear tuples still use the legacy Sword weapon type.
      const weaponType = payload.game === 'poe2' && itemType === 'Spear' && wt === 'Sword' ? 'Spear' : wt;
      entry.weapon = {
        physicalMin: pMin,
        physicalMax: pMax,
        ...(compact.we ? { elementalDamage: compact.we } : {}),
        attacksPerSecond: aps,
        critChance: crit,
        weaponType,
        twoHanded: twoH === 1,
      };
    }
    if (compact.i) {
      entry.implicit = compact.i;
    }
    entry.itemType = compact.t ?? compact.c;
    entry.craftTags = compact.g ?? compact.tg;
    entry.itemClass = compact.c ?? compact.t;
    entry.tags = compact.tg ?? compact.g;
    entry.subType = compact.st;
    entry.socketLimit = compact.sk;
    if (compact.jsk !== undefined) entry.jewelSocketLimit = compact.jsk;
    if (compact.bid) {
      entry.baseTypeId = compact.bid;
      dynamicBasesByTypeId[payload.game].set(compact.bid, name);
    }
    if (compact.rq) {
      const [level, str, dex, int] = compact.rq;
      entry.req = { level, str, dex, int };
    }
    if (Array.isArray(compact.r)) {
      const [level = 0, str = 0, dex = 0, int = 0] = compact.r;
      if (level > 0 || str > 0 || dex > 0 || int > 0) {
        entry.requirements = {
          ...(level > 0 ? { level } : {}),
          ...(str > 0 ? { str } : {}),
          ...(dex > 0 ? { dex } : {}),
          ...(int > 0 ? { int } : {}),
        };
      }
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

/** The catalog key includes the distinction suffix for same-name variants. */
export function getBaseNameByTypeId(game: GameId, baseTypeId?: string): string | undefined {
  return baseTypeId ? dynamicBasesByTypeId[game].get(baseTypeId) : undefined;
}

export function getBaseItemStats(
  baseName: string,
  quality = 0,
  game: GameId = 'poe1',
  opts?: { baseTypeId?: string; implicits?: readonly string[] },
): BaseItemStatsEntry | undefined {
  if (game === 'poe2') baseName = resolvePoe2RenamedBaseName(baseName);
  const catalogName = getBaseNameByTypeId(game, opts?.baseTypeId);
  const byTypeId = catalogName ? dynamicBases[game][catalogName] : undefined;
  const hasBejewelledImplicit =
    game === 'poe2' &&
    Boolean(opts?.implicits?.some((line) => /^(?:\{[^}]+\})*(?:Bejewelled|珠光宝气|珠光寶氣|珠宝镶嵌|珠寶鑲嵌)$/i.test(line.trim())));
  const bejewelledVariant = hasBejewelledImplicit ? dynamicBases[game][`${baseName} (Bejewelled)`] : undefined;
  const normalizedDefault = baseName.replace(/\s+\(#1\)$/, '');
  const entry =
    byTypeId ??
    bejewelledVariant ??
    dynamicBases[game][baseName] ??
    (normalizedDefault !== baseName ? dynamicBases[game][normalizedDefault] : undefined) ??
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
    ...(entry.itemClass ? { itemClass: entry.itemClass } : {}),
    ...(entry.tags ? { tags: entry.tags } : {}),
    ...(entry.subType ? { subType: entry.subType } : {}),
    ...(entry.req ? { req: entry.req } : {}),
    ...(entry.socketLimit !== undefined ? { socketLimit: entry.socketLimit } : {}),
    ...(entry.jewelSocketLimit !== undefined ? { jewelSocketLimit: entry.jewelSocketLimit } : {}),
    ...(entry.baseTypeId ? { baseTypeId: entry.baseTypeId } : {}),
    ...(entry.requirements ? { requirements: entry.requirements } : {}),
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
  if (slot.startsWith("Prospero's Coin ")) return ['prosperos_coin'];
  if (slot === 'Belt') return ['belt'];
  if (slot.startsWith('Flask ')) return game === 'poe2' ? ['flask', 'life_flask', 'mana_flask'] : ['flask', 'life_flask', 'mana_flask', 'utility_flask'];
  if (slot.startsWith('Charm ')) return ['charm'];
  if (/jewel/i.test(slot)) return ['jewel'];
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
  if (slot.startsWith("Prospero's Coin ")) return type === "Prospero's Coin";
  if (/jewel/i.test(slot)) return type === 'Jewel' || tags.some(t => t === 'jewel' || t === 'abyss_jewel' || t.startsWith('expansion_jewel_'));
  const offhand = isShieldItemType(type) || type === 'Focus' || type === 'Quiver'
    || tags.some(t => ['shield', 'buckler', 'focus', 'quiver'].includes(t));
  const weaponType = /^(?:Wand|Staff|Quarterstaff|Warstaff|Bow|Crossbow|Spear|Sceptre|Talisman|Flail|Trap|(?:One|Two) Hand(?:ed)? (?:Mace|Axe|Sword)|Thrusting One Hand(?:ed)? Sword|Dagger|Rune Dagger|Claw)$/.test(type ?? '');
  const weapon = !offhand && (weaponType || Boolean(entry.weapon) || tags.some(t => ['weapon', 'wand', 'staff', 'sceptre', 'warstaff'].includes(t)));
  if (slot === 'Weapon 1' || slot === 'Weapon 1 Swap' || slot === 'Weapon 1 Set 3') return weapon;
  if (slot === 'Weapon 2' || slot === 'Weapon 2 Swap' || slot === 'Weapon 2 Set 3') {
    if (offhand) return true;
    if (type) return /^(?:Wand|Sceptre|Dagger|Rune Dagger|Claw|Flail|Spear|One Hand(?:ed)? (?:Mace|Axe|Sword)|Thrusting One Hand(?:ed)? Sword)$/.test(type);
    return weapon && (entry.weapon ? !entry.weapon.twoHanded : tags.includes('one_hand_weapon') || tags.includes('wand') || tags.includes('sceptre'));
  }
  if (slot.startsWith('Flask ')) return ['Flask', 'Life Flask', 'Mana Flask'].includes(type ?? '') || (game === 'poe1' && type === 'Tincture');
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
