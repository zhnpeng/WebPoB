import { isOffHandWeaponSlot, isMainHandWeaponSlot } from '@webpob/core';
import type { GameId, Item, ItemModLine, Locale } from '@webpob/core';
import { getBaseItemStats, resolveBaseItemName } from '@webpob/data';
import { normalizePoe2MinionLife, recoverItemModSourceTagQueues } from '@webpob/codec';
import {
  inspectModProvenanceTags,
  isClientItemHeaderOrMetaLine,
  normalizeStatLineToEn,
  normalizeStatLineToPoe2En,
} from '@webpob/i18n';
import {
  getDefaultTradeStatus,
  resolveLocalizedBaseName,
  resolveTradeBaseName,
  type TradeRealm,
  type TradeStatusOption,
} from './itemDisplayName';
import { isValidTradeMinimum } from './tradeCandidateSearch';
import { inferWeaponTradeCategory, slotTradeCategory, type TradeSlot } from './tradeWeightedSum';
import { matchPoe2AllocatesNotable, matchPoe2TradeSiteStat } from './poe2/poe2TradeSiteStats';

export type AffixOrigin = 'implicit' | 'explicit' | 'crafted' | 'enchant' | 'desecrated' | 'fractured';
export type AffixMinPreset = '100' | '80' | 'none';
export type TradeSlotOverride = TradeSlot;

export interface ExtractedTradeAffix {
  id: string;
  origin: AffixOrigin;
  rawLine: string;
  canonicalEn: string;
  matched: boolean;
  statId?: string;
  labelEn?: string;
  labelZh?: string;
  labelZhTw?: string;
  rawValue?: number;
  minValue?: number;
  enabled: boolean;
  isRange?: boolean;
  isOptionOnly?: boolean;
}

interface TradeAffixRule {
  pattern: RegExp;
  statId: string;
  /** Optional stat ID override when origin === 'implicit' (only verified official implicit IDs). */
  implicitStatId?: string;
  /** Optional stat ID override when item is a weapon (local weapon mods). */
  weaponStatId?: string;
  /** Optional stat ID override when item is a local defensive armour piece (helmet/chest/gloves/boots/shield/focus/buckler). */
  armourStatId?: string;
  /** True when the rule applies only to local defensive armour pieces (e.g. local hybrid % Armour/Evasion/ES). */
  onlyArmour?: boolean;
  /** True when the rule is for a shield's local block chance. */
  onlyShield?: boolean;
  labelEn: string;
  labelZh: string;
  game?: GameId;
  /** True when the regex captures two numbers `[min, max]` to average for Trade API filtering. */
  isRange?: boolean;
  /** True when the stat is a pseudo aggregate (valid across implicit/explicit/crafted). */
  isPseudo?: boolean;
}

const HAS_CJK_RE = /[\u3400-\u9fff]/;

/**
 * Verified official Trade API stat IDs cross-checked against live Tencent CN
 * `/api/trade/data/stats` (PoE 1) and `/api/trade2/data/stats` (PoE 2).
 *
 * Cross-bucket core defenses/resists/attributes use `pseudo.pseudo_total_*` so
 * implicit, explicit, fractured, and crafted mods all match real listings cleanly.
 */
const AFFIX_RULES: readonly TradeAffixRule[] = [
  // PoE 2 1.0 ModItem tradeHashes (Trap weapon suffixes).
  {
    pattern: /^\+(\d+) to Level of all Trap Skill(?:s| Gems)$/i,
    statId: 'explicit.stat_239953100',
    labelEn: 'Level of all Trap Skills',
    labelZh: '所有陷阱技能等级',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Cooldown Recovery Rate for throwing Traps$/i,
    statId: 'explicit.stat_3417757416',
    labelEn: 'Cooldown Recovery Rate for throwing Traps',
    labelZh: '投掷陷阱的冷却回复速度',
    game: 'poe2',
  },
  {
    pattern: /^\+(\d+) to Trap Limit$/i,
    statId: 'explicit.stat_1010044143',
    labelEn: 'Trap Limit',
    labelZh: '陷阱上限',
    game: 'poe2',
  },
  // PoE 2 item modifier catalog and official Trade2 stat IDs.
  {
    pattern: /^(\d+(?:\.\d+)?)% increased (?:Crossbow )?Reload Speed$/i,
    statId: 'explicit.stat_710476746',
    labelEn: '% increased Crossbow Reload Speed',
    labelZh: '装填速度提高 %',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Projectile Speed$/i,
    statId: 'explicit.stat_3759663284',
    labelEn: '% increased Projectile Speed',
    labelZh: '投射物速度提高 %',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Block Chance$/i,
    statId: 'explicit.stat_2481353198',
    labelEn: '% increased local Block Chance',
    labelZh: '该盾牌的格挡几率提高 %',
    game: 'poe2',
    onlyShield: true,
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Block Chance$/i,
    statId: 'explicit.stat_4147897060',
    labelEn: '% increased Block Chance',
    labelZh: '格挡几率提高 %',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Deflection Rating$/i,
    statId: 'explicit.stat_3040571529',
    labelEn: '% increased Deflection Rating',
    labelZh: '偏转值提高 %',
    game: 'poe2',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to (?:maximum )?Runic Ward$/i,
    statId: 'explicit.stat_3336230913',
    implicitStatId: 'implicit.stat_3336230913',
    labelEn: '+ to maximum Runic Ward',
    labelZh: '符文结界上限 +',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased maximum Runic Ward$/i,
    statId: 'explicit.stat_4273473110',
    implicitStatId: 'implicit.stat_4273473110',
    labelEn: '% increased maximum Runic Ward',
    labelZh: '符文结界上限提高 %',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Runic Ward$/i,
    statId: 'explicit.stat_830161081',
    labelEn: '% increased Runic Ward',
    labelZh: '符文结界提高 %',
    game: 'poe2',
  },
  // --- Life / Mana / Energy Shield / Spirit ---
  {
    pattern: /^\+(\d+(?:\.\d+)?) to maximum Life$/i,
    statId: 'pseudo.pseudo_total_life',
    labelEn: 'Total Maximum Life',
    labelZh: '总最大生命',
    isPseudo: true,
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased maximum Life$/i,
    statId: 'explicit.stat_983749596',
    labelEn: '% increased Maximum Life',
    labelZh: '最大生命提高 %',
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?) Life per second$/i,
    statId: 'explicit.stat_3325883026',
    labelEn: 'Life Regeneration per second',
    labelZh: '每秒生命再生',
  },
  {
    pattern: /^Regenerate (\d+(?:\.\d+)?)% of Life per second$/i,
    statId: 'explicit.stat_836936635',
    labelEn: '% of Life Regenerated per second',
    labelZh: '每秒再生生命 %',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to maximum Mana$/i,
    statId: 'pseudo.pseudo_total_mana',
    labelEn: 'Total Maximum Mana',
    labelZh: '总最大魔力',
    isPseudo: true,
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Mana Regeneration Rate$/i,
    statId: 'explicit.stat_789117908',
    labelEn: '% increased Mana Regeneration Rate',
    labelZh: '魔力再生速度提高 %',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to maximum Energy Shield$/i,
    statId: 'pseudo.pseudo_total_energy_shield',
    armourStatId: 'explicit.stat_4052037485',
    labelEn: 'Maximum Energy Shield',
    labelZh: '最大能量护盾',
    isPseudo: true,
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased maximum Energy Shield$/i,
    statId: 'explicit.stat_2482852589',
    labelEn: '% increased Maximum Energy Shield',
    labelZh: '最大能量护盾提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Energy Shield$/i,
    statId: 'explicit.stat_2482852589',
    armourStatId: 'explicit.stat_4015621042',
    labelEn: '% increased Energy Shield',
    labelZh: '能量护盾提高 %',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Spirit$/i,
    statId: 'explicit.stat_3981240776',
    implicitStatId: 'implicit.stat_3981240776',
    labelEn: '+ to Spirit',
    labelZh: '精魂',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Spirit$/i,
    statId: 'explicit.stat_3984865854',
    labelEn: '% increased Spirit',
    labelZh: '精魂提高 %',
    game: 'poe2',
  },

  // --- Armour / Evasion / Suppression / Accuracy (Local vs Global) ---
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Armour$/i,
    statId: 'explicit.stat_809229260',
    armourStatId: 'explicit.stat_3484657501',
    labelEn: '+ to Armour',
    labelZh: '护甲',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Armour$/i,
    statId: 'explicit.stat_2866361420',
    armourStatId: 'explicit.stat_1062208444',
    labelEn: '% increased Armour',
    labelZh: '护甲提高 %',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Evasion Rating$/i,
    statId: 'explicit.stat_2144192055',
    armourStatId: 'explicit.stat_53045048',
    labelEn: '+ to Evasion Rating',
    labelZh: '闪避值',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Evasion Rating$/i,
    statId: 'explicit.stat_2106365538',
    armourStatId: 'explicit.stat_124859000',
    labelEn: '% increased Evasion Rating',
    labelZh: '闪避值提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Armour and Evasion$/i,
    statId: 'explicit.stat_2451402625',
    onlyArmour: true,
    labelEn: '% increased Armour and Evasion',
    labelZh: '护甲与闪避提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Armour and Energy Shield$/i,
    statId: 'explicit.stat_3321629045',
    onlyArmour: true,
    labelEn: '% increased Armour and Energy Shield',
    labelZh: '护甲与能量护盾提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Evasion and Energy Shield$/i,
    statId: 'explicit.stat_1999113824',
    onlyArmour: true,
    labelEn: '% increased Evasion and Energy Shield',
    labelZh: '闪避与能量护盾提高 %',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% chance to Suppress Spell Damage$/i,
    statId: 'explicit.stat_3680664274',
    implicitStatId: 'implicit.stat_3680664274',
    labelEn: 'Chance to Suppress Spell Damage',
    labelZh: '法术伤害压制率 %',
    game: 'poe1',
  },
  // PoE 1 Trade uses the same verified hashes in the explicit and implicit buckets.
  ...([
    ['Fire', '火焰', 'stat_4095671657'],
    ['Cold', '冰霜', 'stat_3676141501'],
    ['Lightning', '闪电', 'stat_1011760251'],
    ['Chaos', '混沌', 'stat_1301765461'],
  ] as const).map(([type, zh, hash]) => ({
    pattern: new RegExp(`^\\+(\\d+)% to maximum ${type} Resistance$`, 'i'),
    statId: `explicit.${hash}`,
    implicitStatId: `implicit.${hash}`,
    labelEn: `Maximum ${type} Resistance`,
    labelZh: `${zh}抗性上限`,
    game: 'poe1' as const,
  })),
  {
    pattern: /^(\d+)% of Physical Damage from Hits taken as Fire Damage$/i,
    statId: 'explicit.stat_3342989455',
    implicitStatId: 'implicit.stat_3342989455',
    labelEn: '% of Physical Damage from Hits taken as Fire Damage',
    labelZh: '受到的物理击中伤害转化为火焰伤害 %',
    game: 'poe1',
  },
  {
    pattern: /^(\d+)% of Physical Damage from Hits taken as Cold Damage$/i,
    statId: 'explicit.stat_1871056256',
    implicitStatId: 'implicit.stat_1871056256',
    labelEn: '% of Physical Damage from Hits taken as Cold Damage',
    labelZh: '受到的物理击中伤害转化为冰霜伤害 %',
    game: 'poe1',
  },
  {
    pattern: /^(\d+)% increased Mana Reservation Efficiency(?: of Skills)?$/i,
    statId: 'explicit.stat_4237190083',
    implicitStatId: 'implicit.stat_4237190083',
    labelEn: '% increased Mana Reservation Efficiency',
    labelZh: '技能的魔力保留效能提高 %',
    game: 'poe1',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Accuracy Rating$/i,
    statId: 'explicit.stat_803737631',
    weaponStatId: 'explicit.stat_691932474',
    labelEn: '+ to Accuracy Rating',
    labelZh: '命中值',
  },

  // --- Resistances (Pseudo total works across implicit/explicit/crafted in both PoE 1 & PoE 2) ---
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Fire Resistance$/i,
    statId: 'pseudo.pseudo_total_fire_resistance',
    labelEn: 'Total Fire Resistance',
    labelZh: '总火焰抗性',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Cold Resistance$/i,
    statId: 'pseudo.pseudo_total_cold_resistance',
    labelEn: 'Total Cold Resistance',
    labelZh: '总冰霜抗性',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Lightning Resistance$/i,
    statId: 'pseudo.pseudo_total_lightning_resistance',
    labelEn: 'Total Lightning Resistance',
    labelZh: '总闪电抗性',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to all Elemental Resistances$/i,
    statId: 'pseudo.pseudo_total_all_elemental_resistances',
    labelEn: 'Total All Elemental Resistances',
    labelZh: '所有元素抗性总和',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Chaos Resistance$/i,
    statId: 'pseudo.pseudo_total_chaos_resistance',
    labelEn: 'Total Chaos Resistance',
    labelZh: '总混沌抗性',
    isPseudo: true,
  },

  // --- Attributes ---
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Strength$/i,
    statId: 'pseudo.pseudo_total_strength',
    labelEn: 'Total Strength',
    labelZh: '总力量',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Dexterity$/i,
    statId: 'pseudo.pseudo_total_dexterity',
    labelEn: 'Total Dexterity',
    labelZh: '总敏捷',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to Intelligence$/i,
    statId: 'pseudo.pseudo_total_intelligence',
    labelEn: 'Total Intelligence',
    labelZh: '总智慧',
    isPseudo: true,
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?) to all Attributes$/i,
    statId: 'pseudo.pseudo_total_all_attributes',
    labelEn: 'Total All Attributes',
    labelZh: '总全属性',
    isPseudo: true,
  },

  // --- Speed & Movement ---
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Attack Speed$/i,
    statId: 'explicit.stat_681332047',
    weaponStatId: 'explicit.stat_210067635',
    labelEn: '% increased Attack Speed',
    labelZh: '攻击速度提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Cast Speed$/i,
    statId: 'explicit.stat_2891184298',
    labelEn: '% increased Cast Speed',
    labelZh: '施法速度提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Movement Speed$/i,
    statId: 'pseudo.pseudo_increased_movement_speed',
    labelEn: '% increased Movement Speed',
    labelZh: '移动速度提高 %',
    isPseudo: true,
  },

  // --- Critical Chance & Multiplier ---
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Global Critical (?:Strike|Hit) Chance$/i,
    statId: 'explicit.stat_587431675',
    labelEn: '% increased Global Critical Chance',
    labelZh: '全域暴击率提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Critical (?:Strike|Hit) Chance$/i,
    statId: 'explicit.stat_587431675',
    weaponStatId: 'explicit.stat_2375316951',
    labelEn: '% increased Critical Chance',
    labelZh: '暴击率提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Critical Hit Chance for Attacks$/i,
    statId: 'explicit.stat_2194114101',
    implicitStatId: 'implicit.stat_2194114101',
    labelEn: '% increased Attack Critical Hit Chance',
    labelZh: '攻击暴击率提高 %',
    game: 'poe2',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Critical (?:Strike|Hit) Chance for Spells$/i,
    statId: 'explicit.stat_737908626',
    labelEn: '% increased Spell Critical Chance',
    labelZh: '法术暴击率提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Spell Critical (?:Strike|Hit) Chance$/i,
    statId: 'explicit.stat_737908626',
    labelEn: '% increased Spell Critical Chance',
    labelZh: '法术暴击率提高 %',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Global Critical Strike Multiplier$/i,
    statId: 'explicit.stat_3556824919',
    labelEn: '+% Global Critical Strike Multiplier',
    labelZh: '全域暴击伤害加成 %',
    game: 'poe1',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Critical Damage Bonus$/i,
    statId: 'explicit.stat_2694482655',
    implicitStatId: 'implicit.stat_2694482655',
    labelEn: '+% to Critical Damage Bonus',
    labelZh: '暴击伤害加成 +%',
    game: 'poe2',
  },
  {
    pattern: /^(?:\+(\d+(?:\.\d+)?)% to Global Critical Damage Bonus|(\d+(?:\.\d+)?)% increased Critical Damage Bonus)$/i,
    statId: 'explicit.stat_3556824919',
    labelEn: 'Critical Damage Bonus %',
    labelZh: '暴击伤害加成 %',
    game: 'poe2',
  },

  // --- Increased Damage % ---
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Global Physical Damage$/i,
    statId: 'explicit.stat_1310194496',
    labelEn: '% increased Global Physical Damage',
    labelZh: '全局物理伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Physical Damage$/i,
    statId: 'explicit.stat_1509134228',
    labelEn: '% increased Physical Damage',
    labelZh: '物理伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Spell Damage$/i,
    statId: 'explicit.stat_2974417149',
    implicitStatId: 'implicit.stat_2974417149',
    labelEn: '% increased Spell Damage',
    labelZh: '法术伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Elemental Damage with Attack Skills$/i,
    statId: 'explicit.stat_387439868',
    labelEn: '% increased Elemental Damage with Attack Skills',
    labelZh: '攻击技能的元素伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Elemental Damage$/i,
    statId: 'explicit.stat_3141070085',
    labelEn: '% increased Elemental Damage',
    labelZh: '元素伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Fire Damage$/i,
    statId: 'explicit.stat_3962278098',
    labelEn: '% increased Fire Damage',
    labelZh: '火焰伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Cold Damage$/i,
    statId: 'explicit.stat_3291658075',
    labelEn: '% increased Cold Damage',
    labelZh: '冰霜伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Lightning Damage$/i,
    statId: 'explicit.stat_2231156303',
    labelEn: '% increased Lightning Damage',
    labelZh: '闪电伤害提高 %',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Chaos Damage$/i,
    statId: 'explicit.stat_736967255',
    labelEn: '% increased Chaos Damage',
    labelZh: '混沌伤害提高 %',
  },

  // --- Flat Added Damage (Range: average of [min, max]) ---
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Physical Damage to Attacks$/i,
    statId: 'explicit.stat_3032590688',
    labelEn: 'Adds Physical Damage to Attacks',
    labelZh: '攻击附加物理伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Fire Damage to Attacks$/i,
    statId: 'explicit.stat_1573130764',
    labelEn: 'Adds Fire Damage to Attacks',
    labelZh: '攻击附加火焰伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Cold Damage to Attacks$/i,
    statId: 'explicit.stat_4067062424',
    labelEn: 'Adds Cold Damage to Attacks',
    labelZh: '攻击附加冰霜伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Lightning Damage to Attacks$/i,
    statId: 'explicit.stat_1754445556',
    labelEn: 'Adds Lightning Damage to Attacks',
    labelZh: '攻击附加闪电伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Chaos Damage to Attacks$/i,
    statId: 'explicit.stat_674553446',
    labelEn: 'Adds Chaos Damage to Attacks',
    labelZh: '攻击附加混沌伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Physical Damage to Spells$/i,
    statId: 'explicit.stat_2435536961',
    labelEn: 'Adds Physical Damage to Spells',
    labelZh: '法术附加物理伤害',
    game: 'poe1',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Fire Damage to Spells$/i,
    statId: 'explicit.stat_1133016593',
    labelEn: 'Adds Fire Damage to Spells',
    labelZh: '法术附加火焰伤害',
    game: 'poe1',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Cold Damage to Spells$/i,
    statId: 'explicit.stat_2469416729',
    labelEn: 'Adds Cold Damage to Spells',
    labelZh: '法术附加冰霜伤害',
    game: 'poe1',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Lightning Damage to Spells$/i,
    statId: 'explicit.stat_2831165374',
    labelEn: 'Adds Lightning Damage to Spells',
    labelZh: '法术附加闪电伤害',
    game: 'poe1',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Physical Damage$/i,
    statId: 'explicit.stat_1940865751',
    labelEn: 'Adds Physical Damage',
    labelZh: '附加物理伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Fire Damage$/i,
    statId: 'explicit.stat_709508406',
    labelEn: 'Adds Fire Damage',
    labelZh: '附加火焰伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Cold Damage$/i,
    statId: 'explicit.stat_1037193709',
    labelEn: 'Adds Cold Damage',
    labelZh: '附加冰霜伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Lightning Damage$/i,
    statId: 'explicit.stat_3336890334',
    labelEn: 'Adds Lightning Damage',
    labelZh: '附加闪电伤害',
    isRange: true,
  },
  {
    pattern: /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) Chaos Damage$/i,
    statId: 'explicit.stat_2223678961',
    labelEn: 'Adds Chaos Damage',
    labelZh: '附加混沌伤害',
    isRange: true,
  },

  // --- PoE 2 Gain as Extra Elemental/Chaos Damage ---
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Damage as Extra Fire Damage$/i,
    statId: 'explicit.stat_3015669065',
    labelEn: 'Gain % Damage as Extra Fire',
    labelZh: '获得额外火焰伤害 %',
    game: 'poe2',
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Damage as Extra Cold Damage$/i,
    statId: 'explicit.stat_2505884597',
    labelEn: 'Gain % Damage as Extra Cold',
    labelZh: '获得额外冰霜伤害 %',
    game: 'poe2',
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Damage as Extra Lightning Damage$/i,
    statId: 'explicit.stat_3278136794',
    labelEn: 'Gain % Damage as Extra Lightning',
    labelZh: '获得额外闪电伤害 %',
    game: 'poe2',
  },
  {
    pattern: /^Gain (\d+(?:\.\d+)?)% of Damage as Extra Chaos Damage$/i,
    statId: 'explicit.stat_3398787959',
    labelEn: 'Gain % Damage as Extra Chaos',
    labelZh: '获得额外混沌伤害 %',
    game: 'poe2',
  },

  // --- Skill / Gem Levels ---
  {
    pattern: /^\+(\d+) to Level of all Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_4283407333',
    labelEn: '+ to Level of all Skill Gems / Skills',
    labelZh: '所有技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Spell Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_124131830',
    labelEn: '+ to Level of all Spell Skills',
    labelZh: '所有法术技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Fire Spell Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_591105508',
    labelEn: '+ to Level of all Fire Spell Skills',
    labelZh: '所有火焰法术技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Cold Spell Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_2254480358',
    labelEn: '+ to Level of all Cold Spell Skills',
    labelZh: '所有冰霜法术技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Lightning Spell Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_1545858329',
    labelEn: '+ to Level of all Lightning Spell Skills',
    labelZh: '所有闪电法术技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Physical Spell Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_1600707273',
    labelEn: '+ to Level of all Physical Spell Skills',
    labelZh: '所有物理法术技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Chaos Spell Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_4226189338',
    labelEn: '+ to Level of all Chaos Spell Skills',
    labelZh: '所有混沌法术技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Minion Skill(?: Gem)?s$/i,
    statId: 'explicit.stat_2162097452',
    labelEn: '+ to Level of all Minion Skills',
    labelZh: '所有召唤生物技能等级',
  },
  {
    pattern: /^\+(\d+) to Level of all Melee Skills$/i,
    statId: 'explicit.stat_9187492',
    labelEn: '+ to Level of all Melee Skills',
    labelZh: '所有近战技能等级',
    game: 'poe2',
  },
  {
    pattern: /^\+(\d+) to Level of all Projectile Skills$/i,
    statId: 'explicit.stat_1202301673',
    labelEn: '+ to Level of all Projectile Skills',
    labelZh: '所有投射物技能等级',
    game: 'poe2',
  },

  // --- DoT Multipliers (PoE 1) & Item Rarity ---
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Damage over Time Multiplier$/i,
    statId: 'explicit.stat_3988349707',
    labelEn: '+% Damage over Time Multiplier',
    labelZh: '持续伤害加成 %',
    game: 'poe1',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Chaos Damage over Time Multiplier$/i,
    statId: 'explicit.stat_4055307827',
    labelEn: '+% Chaos Damage over Time Multiplier',
    labelZh: '混沌持续伤害加成 %',
    game: 'poe1',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Physical Damage over Time Multiplier$/i,
    statId: 'explicit.stat_1314617696',
    labelEn: '+% Physical Damage over Time Multiplier',
    labelZh: '物理持续伤害加成 %',
    game: 'poe1',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Fire Damage over Time Multiplier$/i,
    statId: 'explicit.stat_3382807662',
    labelEn: '+% Fire Damage over Time Multiplier',
    labelZh: '火焰持续伤害加成 %',
    game: 'poe1',
  },
  {
    pattern: /^\+(\d+(?:\.\d+)?)% to Cold Damage over Time Multiplier$/i,
    statId: 'explicit.stat_1950806024',
    labelEn: '+% Cold Damage over Time Multiplier',
    labelZh: '冰霜持续伤害加成 %',
    game: 'poe1',
  },
  {
    pattern: /^(\d+(?:\.\d+)?)% increased Rarity of Items found$/i,
    statId: 'explicit.stat_3917489142',
    labelEn: '% increased Rarity of Items found',
    labelZh: '物品稀有度提高 %',
  },
];

// Confirmed origin-specific IDs from Trade2. A shared hash does not imply that both origins exist.
const POE2_SPECIAL_ORIGIN_STAT_IDS: ReadonlySet<string> = new Set([
  'desecrated.stat_587431675', 'desecrated.stat_737908626', 'desecrated.stat_710476746',
  'desecrated.stat_9187492', 'desecrated.stat_2194114101', 'desecrated.stat_2375316951',
  'desecrated.stat_2481353198', 'desecrated.stat_2694482655', 'desecrated.stat_3040571529',
  'desecrated.stat_3556824919', 'desecrated.stat_3759663284', 'desecrated.stat_4147897060',
  'fractured.stat_587431675', 'fractured.stat_737908626', 'fractured.stat_9187492',
  'fractured.stat_2194114101', 'fractured.stat_2375316951', 'fractured.stat_2481353198',
  'fractured.stat_2694482655', 'fractured.stat_3336230913', 'fractured.stat_3556824919',
  'fractured.stat_3759663284', 'fractured.stat_4147897060', 'fractured.stat_4273473110',
  'fractured.stat_830161081',
]);

/**
 * Verified Trade IDs from the item affix rules, grouped by game for schema checks.
 */
export function listVerifiedTradeAffixStatIds(game: GameId): string[] {
  const ids = new Set<string>(game === 'poe2' ? POE2_SPECIAL_ORIGIN_STAT_IDS : []);
  for (const rule of AFFIX_RULES) {
    if (rule.game && rule.game !== game) continue;
    ids.add(rule.statId);
    if (rule.weaponStatId) ids.add(rule.weaponStatId);
    if (rule.armourStatId) {
      ids.add(rule.armourStatId);
    }
    if (rule.implicitStatId && !(game === 'poe2' && rule.implicitStatId === 'implicit.stat_2974417149')) {
      ids.add(rule.implicitStatId);
    }
  }
  return [...ids].sort();
}

function roundUpToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function floorUpToTwoDecimals(value: number): number {
  return Math.floor(value * 100 + 1e-9) / 100;
}

export function computePresetMinValue(
  rawValue: number | undefined,
  preset: AffixMinPreset,
): number | undefined {
  if (preset === 'none' || rawValue === undefined || !Number.isFinite(rawValue) || rawValue <= 0) {
    return undefined;
  }
  const factor = preset === '100' ? 1 : 0.8;
  if (Number.isInteger(rawValue)) {
    if (preset === '100') return rawValue;
    return rawValue <= 1 ? rawValue : Math.max(1, Math.floor(rawValue * factor));
  }
  // Fractional affix (e.g. 0.4% Life Regen, 1.5% Leech): preserve up to 2 decimal places
  // and guarantee the computed minimum never exceeds the source roll.
  const scaled = floorUpToTwoDecimals(rawValue * factor);
  if (scaled > 0) return Math.min(roundUpToTwoDecimals(rawValue), scaled);
  return roundUpToTwoDecimals(rawValue);
}

function affixOrigin(tags: {
  isEnchant?: boolean;
  isDesecrated?: boolean;
  isFractured?: boolean;
  isCrafted?: boolean;
  isImplicit?: boolean;
}): AffixOrigin | undefined {
  return tags.isEnchant ? 'enchant' : tags.isDesecrated ? 'desecrated' : tags.isFractured ? 'fractured' :
    tags.isCrafted ? 'crafted' : tags.isImplicit ? 'implicit' : undefined;
}

function stripAffixMetadataTags(raw: string, game: GameId): { cleaned: string; origin?: AffixOrigin; isRune: boolean } {
  const tags = inspectModProvenanceTags(raw, game);
  const cleaned = tags.strippedLine.replace(/\{[^}]*\}/g, '')
    .replace(/[（(]\s*augmented\s*[）)]/gi, '').replace(/\s+/g, ' ').trim();
  return { cleaned, origin: affixOrigin(tags), isRune: tags.isRune };
}

const POE2_JEWEL_EXACT_BASE_RE =
  /^(?:(?:time-lost\s+)?(?:ruby|sapphire|emerald|diamond)|(?:失落)?(?:红玉|紅玉|蓝玉|藍玉|翡翠|宝钻|寶鑽))$/i;

const SHIELD_OR_FOCUS_RE = /\b(?:shield|buckler|targe|focus)\b|盾|法器/i;
const QUIVER_RE = /\bquiver\b|箭袋/i;
const WEAPON_BASE_RE =
  /\b(?:wand|staff|quarterstaff|bow|crossbow|sword|foil|rapier|axe|chopper|cleaver|hatchet|mace|maul|club|hammer|sceptre|claw|dagger|kris|sai|spear|flail|talisman)\b|\btrap$|陷阱$|魔符$|法杖|长杖|長杖|细杖|細杖|长矛|長矛|弓|弩|剑|劍|斧|锤|錘|爪|匕首|短杖|连枷|連枷/i;
const ARMOUR_BASE_RE =
  /\b(?:plate|armour|armor|garb|regalia|robe|vest|vestment|brigandine|hauberk|doublet|coat|tunic|jacket|raiment|mantle|silks|helmet|helm|circlet|crown|burgonet|sallet|bascinet|tricorne|hood|pelt|cage|mask|gloves|gauntlets|mitts|bracers|wraps|boots|greaves|sollerets|slippers|shoes|shield|buckler|targe|focus)\b|胸甲|板甲|法袍|外套|外衣|头盔|頭盔|头环|頭環|头冠|頭冠|手套|护手|護手|鞋子|长靴|長靴|胫甲|脛甲|盾|法器/i;

function isJewelLikeItem(item: Item, slotOverride?: TradeSlotOverride): boolean {
  const slot = slotOverride ?? item.slotType;
  if (slot === 'Jewel' || /\b(?:Jewel|Abyssal) Socket \d+$/i.test(slot)) return true;
  const baseEn = (item.baseName ?? '').trim();
  const baseZh = (item.baseNameZh ?? '').trim();
  if (POE2_JEWEL_EXACT_BASE_RE.test(baseEn) || (baseZh && POE2_JEWEL_EXACT_BASE_RE.test(baseZh))) {
    return true;
  }
  const baseHint = `${baseEn} ${baseZh}`;
  if (/\bjewel\b|珠宝|珠寶/i.test(baseHint)) return true;
  return false;
}

interface ItemScope {
  isJewel: boolean;
  isWeapon: boolean;
  isArmour: boolean;
  isShield: boolean;
}

function classifyItemScope(
  item: Item,
  game: GameId,
  slotOverride?: TradeSlotOverride,
): ItemScope {
  const isJewel = isJewelLikeItem(item, slotOverride);
  if (isJewel) {
    return { isJewel: true, isWeapon: false, isArmour: false, isShield: false };
  }

  const slot =
    slotOverride && slotOverride !== 'Jewel'
      ? slotOverride
      : item.slotType !== 'Any'
        ? item.slotType
        : undefined;
  const baseText = [item.baseName, item.baseNameZh, item.baseNameZhTw].filter(Boolean).join(' ');
  const isQuiver = QUIVER_RE.test(baseText);
  const isShieldOrFocus = SHIELD_OR_FOCUS_RE.test(baseText);

  const resolvedEnBase = HAS_CJK_RE.test(item.baseName)
    ? (resolveBaseItemName(item.baseName, game) ?? item.baseName)
    : item.baseName;
  const baseStats = resolvedEnBase ? getBaseItemStats(resolvedEnBase, 0, game) : undefined;
  const isShield = /\b(?:shield|buckler|targe)\b|盾/i.test(baseText) || Boolean(baseStats?.armour?.blockChance);

  if (isQuiver) {
    return { isJewel: false, isWeapon: false, isArmour: false, isShield: false };
  }

  const isWeaponSlot =
    isMainHandWeaponSlot(slot) ||
    ((isOffHandWeaponSlot(slot)) && !isShieldOrFocus && !baseStats?.armour);

  const isWeapon =
    Boolean(item.weaponStats) ||
    Boolean(baseStats?.weapon) ||
    Boolean(inferWeaponTradeCategory(item, game)) ||
    isWeaponSlot ||
    (!isShieldOrFocus && !baseStats?.armour && WEAPON_BASE_RE.test(baseText));

  if (isWeapon) {
    return { isJewel: false, isWeapon: true, isArmour: false, isShield: false };
  }

  const isArmourSlot =
    slot === 'Helmet' ||
    slot === 'Body Armour' ||
    slot === 'Gloves' ||
    slot === 'Boots' ||
    ((isOffHandWeaponSlot(slot)) && (isShieldOrFocus || Boolean(baseStats?.armour)));

  const isArmour =
    Boolean(item.armourStats) ||
    Boolean(baseStats?.armour) ||
    isArmourSlot ||
    ARMOUR_BASE_RE.test(baseText);

  return { isJewel: false, isWeapon: false, isArmour, isShield };
}

/**
 * Normalizes a localized (EN / zh-CN / zh-TW) or PoB-tagged affix line to canonical English
 * and maps it to a verified official PoE 1 / PoE 2 Trade API `stat.id`.
 */
export function extractItemTradeAffixes(
  item: Item,
  game: GameId,
  preset: AffixMinPreset = '80',
  slotOverride?: TradeSlotOverride,
): ExtractedTradeAffix[] {
  const results: ExtractedTradeAffix[] = [];
  const scope = classifyItemScope(item, game, slotOverride);
  let seq = 0;
  const canonicalTradeLine = (line: string): string => {
    const normalized = normalizeStatLineToEn(line, game);
    return (game === 'poe2' ? normalizeStatLineToPoe2En(normalized, { item: true }) : normalized).trim();
  };
  const lineKey = (canonical: string): string => {
    const key = game === 'poe2' ? normalizePoe2MinionLife(canonical, 'export') : canonical;
    return key.toLowerCase().replace(/\s+/g, ' ');
  };
  const structuredQueues = new Map<string, ItemModLine[]>();
  for (const mod of item.modLines ?? []) {
    const key = lineKey(canonicalTradeLine(mod.line));
    const queue = structuredQueues.get(key) ?? [];
    queue.push(mod);
    structuredQueues.set(key, queue);
  }
  const recoveredQueues = recoverItemModSourceTagQueues(item, game);
  const originQueues = new Map<string, (AffixOrigin | undefined)[]>();
  for (const [key, tagStrings] of recoveredQueues.entries()) {
    originQueues.set(
      key,
      tagStrings.map(tagStr => tagStr ? stripAffixMetadataTags(tagStr, game).origin : undefined),
    );
  }

  const addCatalogMatch = (canonicalEn: string, origin: AffixOrigin, rawLine: string): boolean => {
    if (game !== 'poe2') return false;
    const match = matchPoe2TradeSiteStat(canonicalEn, origin);
    if (!match) return false;
    const rawValue = match.isOptionOnly ? undefined : match.rawValue;
    results.push({
      ...match, id: `affix_${seq++}`, origin, rawLine, canonicalEn,
      matched: true, enabled: true, rawValue, minValue: computePresetMinValue(rawValue, preset),
    });
    return true;
  };

  const processLines = (lines: readonly string[], defaultOrigin: AffixOrigin) => {
    for (const raw of lines) {
      for (const part of raw.split(/\r?\n/)) {
        const { cleaned, origin: taggedOrigin, isRune } = stripAffixMetadataTags(part, game);
        if (isClientItemHeaderOrMetaLine(cleaned)) continue;
        const canonicalEn = canonicalTradeLine(cleaned);
        const key = lineKey(canonicalEn);
        const structured = structuredQueues.get(key)?.shift();
        // Raw-text recovery skips runes, so an equal rune roll cannot take the next affix's origin.
        if (isRune || (!taggedOrigin && structured?.bucket === 'rune')) continue;
        const structuredOrigin = structured && affixOrigin({
          isEnchant: structured.bucket === 'enchant',
          isDesecrated: structured.desecrated,
          isFractured: structured.fractured,
          isCrafted: structured.crafted,
          isImplicit: structured.bucket === 'implicit',
        });
        // Consume tagged occurrences too, so duplicate lines keep their source order.
        const recoveredOrigin = originQueues.get(key)?.shift();
        const anoint = game === 'poe2' ? matchPoe2AllocatesNotable(canonicalEn) : null;
        const origin: AffixOrigin = anoint ? 'enchant' : taggedOrigin ?? recoveredOrigin ?? structuredOrigin ?? defaultOrigin;
        const specialPoe2Origin = game === 'poe2' && (origin === 'desecrated' || origin === 'fractured');
        if (specialPoe2Origin && addCatalogMatch(canonicalEn, origin, cleaned)) continue;

        let matchedRule: TradeAffixRule | undefined;
        let matchResult: RegExpMatchArray | null = null;
        for (const rule of AFFIX_RULES) {
          if (rule.game && rule.game !== game) continue;
          if (rule.onlyArmour && !scope.isArmour) continue;
          if (rule.onlyShield && !scope.isShield) continue;
          const m = canonicalEn.match(rule.pattern);
          if (m) {
            matchedRule = rule;
            matchResult = m;
            break;
          }
        }

        if (matchedRule && matchResult) {
          let statId: string | undefined;
          const armourStatId = scope.isArmour ? matchedRule.armourStatId : undefined;
          const explicitStatId = armourStatId ?? (scope.isWeapon ? matchedRule.weaponStatId : undefined) ?? matchedRule.statId;

          // PoE 1 fractured mods share explicit Trade API stat IDs in AFFIX_RULES (no separate PoE 1 fractured catalog).
          const isExplicitLike = origin === 'explicit' || (game === 'poe1' && origin === 'fractured');
          if (isExplicitLike) {
            statId = explicitStatId;
          } else if (specialPoe2Origin && explicitStatId.startsWith('explicit.')) {
            const originStatId = explicitStatId.replace(/^explicit\./, `${origin}.`);
            if (POE2_SPECIAL_ORIGIN_STAT_IDS.has(originStatId)) statId = originStatId;
          } else if (matchedRule.isPseudo && !armourStatId) {
            statId = matchedRule.statId;
          } else if (origin === 'implicit' && !armourStatId) {
            // Only emit implicit stat IDs explicitly verified in the live Trade schema;
            // never fabricate unverified `implicit.stat_*` IDs!
            if (
              matchedRule.implicitStatId &&
              !(game === 'poe2' && matchedRule.implicitStatId === 'implicit.stat_2974417149')
            ) {
              statId = matchedRule.implicitStatId;
            }
          }

          if (statId) {
            let rawValue: number | undefined;
            if (matchedRule.isRange) {
              const lo = Number(matchResult[1]);
              const hi = Number(matchResult[2]);
              if (Number.isFinite(lo) && Number.isFinite(hi)) {
                rawValue = (lo + hi) / 2;
              }
            } else {
              const token = matchResult[1] ?? matchResult[2];
              const parsed = Number(token);
              if (Number.isFinite(parsed)) {
                rawValue = parsed;
              }
            }

            results.push({
              id: `affix_${seq++}`,
              origin,
              rawLine: cleaned,
              canonicalEn,
              matched: true,
              statId,
              labelEn: matchedRule.labelEn,
              labelZh: matchedRule.labelZh,
              rawValue,
              minValue: computePresetMinValue(rawValue, preset),
              enabled: true,
              isRange: Boolean(matchedRule.isRange),
            });
            continue;
          }
        }

        if (!specialPoe2Origin && addCatalogMatch(canonicalEn, origin, cleaned)) continue;

        results.push({
          id: `affix_${seq++}`,
          origin,
          rawLine: cleaned,
          canonicalEn,
          matched: false,
          enabled: false,
        });
      }
    }
  };

  processLines(item.implicits, 'implicit');
  processLines(item.explicits, 'explicit');

  return results;
}

export function inferItemTradeCategory(
  item: Item,
  game: GameId,
  slotOverride?: TradeSlotOverride,
): string | undefined {
  if (/\bAbyssal Socket \d+$/i.test(slotOverride ?? item.slotType)) return 'jewel.abyss';
  if (isJewelLikeItem(item, slotOverride)) return 'jewel';
  const slot =
    slotOverride && slotOverride !== 'Jewel'
      ? slotOverride
      : item.slotType !== 'Any'
        ? item.slotType
        : undefined;
  const hint = `${item.baseName ?? ''} ${item.baseNameZh ?? ''} ${item.baseNameZhTw ?? ''} ${item.name ?? ''}`;
  const flaskCategory = () => {
    if (/\blife\s+flask\b|生命药剂|生命藥劑/i.test(hint)) return 'flask.life';
    if (/\b(?:mana|anemic)\s+flask\b|魔力药剂|魔力藥劑|贫血药剂|貧血藥劑/i.test(hint)) return 'flask.mana';
    return 'flask';
  };
  if (slot) {
    if (slot.startsWith('Flask')) return flaskCategory();
    if (slot.startsWith('Charm')) return game === 'poe2' ? 'flask' : undefined;
    return slotTradeCategory(slot, item, game);
  }
  if (/\bflask\b|药剂|藥劑/i.test(hint)) return flaskCategory();
  if (QUIVER_RE.test(hint)) return 'armour.quiver';
  if (/\bfocus\b|法器/i.test(hint)) return game === 'poe2' ? 'armour.focus' : undefined;
  if (/\bbuckler\b|轻盾|輕盾/i.test(hint)) return game === 'poe2' ? 'armour.buckler' : 'armour.shield';
  if (/\b(?:shield|buckler|targe)\b|盾/i.test(hint)) return 'armour.shield';
  if (/\bring\b|戒指|指环/i.test(hint)) return 'accessory.ring';
  if (/\bamulet\b|项链|項鍊|護身符|护身符/i.test(hint)) return 'accessory.amulet';
  if (/\bbelt\b|vise\b|腰带|腰帶/i.test(hint)) return 'accessory.belt';
  if (/\b(?:helmet|helm|circlet|crown|burgonet|sallet|bascinet|tricorne|hood|pelt|cage|mask)\b|头盔|頭盔|头环|頭環|头冠|頭冠/i.test(hint)) {
    return 'armour.helmet';
  }
  if (/\b(?:gloves|gauntlets|mitts|bracers|wraps)\b|手套|护手|護手/i.test(hint)) {
    return 'armour.gloves';
  }
  if (/\b(?:boots|greaves|sollerets|slippers|shoes)\b|鞋子|长靴|長靴|胫甲|脛甲/i.test(hint)) {
    return 'armour.boots';
  }
  if (/\b(?:plate|armour|armor|garb|regalia|robe|vest|vestment|brigandine|hauberk|doublet|coat|tunic|jacket|raiment|mantle|silks)\b|胸甲|板甲|法袍|外套|外衣/i.test(hint)) {
    return 'armour.chest';
  }
  const scope = classifyItemScope(item, game, slotOverride);
  if (scope.isWeapon) return inferWeaponTradeCategory(item, game) ?? 'weapon';
  if (scope.isArmour) return 'armour';
  return undefined;
}

const TRADE_CATEGORY_LABELS: Readonly<
  Record<string, { en: string; zhCn: string; zhTw: string }>
> = {
  weapon: { en: 'Weapon', zhCn: '武器', zhTw: '武器' },
  'weapon.one': { en: 'One-Handed Weapon', zhCn: '单手武器', zhTw: '單手武器' },
  'weapon.two': { en: 'Two-Handed Weapon', zhCn: '双手武器', zhTw: '雙手武器' },
  'weapon.bow': { en: 'Bow', zhCn: '弓', zhTw: '弓' },
  'weapon.crossbow': { en: 'Crossbow', zhCn: '弩', zhTw: '弩' },
  'weapon.wand': { en: 'Wand', zhCn: '法杖', zhTw: '法杖' },
  'weapon.staff': { en: 'Staff', zhCn: '长杖', zhTw: '長杖' },
  'weapon.warstaff': { en: 'Quarterstaff', zhCn: '细杖', zhTw: '細杖' },
  'weapon.sceptre': { en: 'Sceptre', zhCn: '短杖', zhTw: '短杖' },
  'weapon.claw': { en: 'Claw', zhCn: '爪', zhTw: '爪' },
  'weapon.dagger': { en: 'Dagger', zhCn: '匕首', zhTw: '匕首' },
  'weapon.onesword': { en: 'One-Handed Sword', zhCn: '单手剑', zhTw: '單手劍' },
  'weapon.twosword': { en: 'Two-Handed Sword', zhCn: '双手剑', zhTw: '雙手劍' },
  'weapon.oneaxe': { en: 'One-Handed Axe', zhCn: '单手斧', zhTw: '單手斧' },
  'weapon.twoaxe': { en: 'Two-Handed Axe', zhCn: '双手斧', zhTw: '雙手斧' },
  'weapon.onemace': { en: 'One-Handed Mace', zhCn: '单手锤', zhTw: '單手錘' },
  'weapon.twomace': { en: 'Two-Handed Mace', zhCn: '双手锤', zhTw: '雙手錘' },
  'weapon.spear': { en: 'Spear', zhCn: '长矛', zhTw: '長矛' },
  'weapon.flail': { en: 'Flail', zhCn: '连枷', zhTw: '連枷' },
  'weapon.trap': { en: 'Trap', zhCn: '陷阱', zhTw: '陷阱' },
  'weapon.talisman': { en: 'Talisman', zhCn: '魔符', zhTw: '魔符' },
  armour: { en: 'Armour', zhCn: '护甲', zhTw: '護甲' },
  'armour.helmet': { en: 'Helmet', zhCn: '头部护甲', zhTw: '頭部護甲' },
  'armour.chest': { en: 'Body Armour', zhCn: '胸甲', zhTw: '胸甲' },
  'armour.gloves': { en: 'Gloves', zhCn: '手套', zhTw: '手套' },
  'armour.boots': { en: 'Boots', zhCn: '鞋子', zhTw: '鞋子' },
  'armour.shield': { en: 'Shield', zhCn: '盾牌', zhTw: '盾牌' },
  'armour.buckler': { en: 'Buckler', zhCn: '轻盾', zhTw: '輕盾' },
  'armour.focus': { en: 'Focus', zhCn: '法器', zhTw: '法器' },
  'armour.quiver': { en: 'Quiver', zhCn: '箭袋', zhTw: '箭袋' },
  'accessory.amulet': { en: 'Amulet', zhCn: '项链', zhTw: '項鍊' },
  'accessory.ring': { en: 'Ring', zhCn: '戒指', zhTw: '戒指' },
  'accessory.belt': { en: 'Belt', zhCn: '腰带', zhTw: '腰帶' },
  jewel: { en: 'Jewel', zhCn: '珠宝', zhTw: '珠寶' },
  'jewel.base': { en: 'Jewel', zhCn: '普通珠宝', zhTw: '普通珠寶' },
  'jewel.abyss': { en: 'Abyss Jewel', zhCn: '深渊珠宝', zhTw: '深淵珠寶' },
  'jewel.cluster': { en: 'Cluster Jewel', zhCn: '星团珠宝', zhTw: '星團珠寶' },
  flask: { en: 'Flask', zhCn: '药剂', zhTw: '藥劑' },
  'flask.life': { en: 'Life Flask', zhCn: '生命药剂', zhTw: '生命藥劑' },
  'flask.mana': { en: 'Mana Flask', zhCn: '魔力药剂', zhTw: '魔力藥劑' },
  charm: { en: 'Charm', zhCn: '咒符', zhTw: '護符' },
};

/**
 * Formats an official Trade API category key (e.g. `armour.chest`) into a localized
 * human-readable display label, never leaking raw dot-separated API keys into the UI.
 */
export function formatTradeCategoryLabel(
  category: string | undefined,
  locale: Locale,
): string | undefined {
  if (!category) return undefined;
  const entry = TRADE_CATEGORY_LABELS[category];
  if (entry) {
    if (locale === 'zh-TW') return entry.zhTw;
    if (locale === 'zh-CN') return entry.zhCn;
    return entry.en;
  }
  if (locale === 'zh-TW') return '同部位裝備';
  if (locale === 'zh-CN') return '同部位装备';
  return 'Same Slot';
}

const WARD_CATEGORIES = new Set([
  'armour.helmet', 'armour.chest', 'armour.gloves', 'armour.boots', 'armour.shield', 'armour.focus',
]);

export function supportsRunicWard(game: GameId, category: string | undefined): boolean {
  return game === 'poe2' && category !== undefined && WARD_CATEGORIES.has(category);
}

type EquipmentMinimums = Partial<Record<'ar' | 'ev' | 'es' | 'ward', { min: number }>>;

export interface RareItemTradeQueryOptions {
  item: Item;
  game: GameId;
  realm: TradeRealm;
  locale?: Locale;
  league?: string;
  status?: TradeStatusOption;
  affixes: readonly ExtractedTradeAffix[];
  restrictBaseType: boolean;
  slotOverride?: TradeSlotOverride;
  categoryOverride?: string;
  minArmour?: number;
  minEvasion?: number;
  minEnergyShield?: number;
  minWard?: number;
}

export interface RareItemTradeQueryResult {
  tradeUrl: string;
  queryJson: string;
  activeFilterCount: number;
  resolvedType?: string;
  displayType?: string;
  resolvedCategory?: string;
  payload: {
    query: {
      status: { option: TradeStatusOption };
      type?: string;
      filters?: {
        equipment_filters?: { filters: EquipmentMinimums };
        type_filters?: {
          filters: {
            category: { option: string };
          };
        };
      };
      stats?: Array<{
        type: 'and';
        filters: Array<{ id: string; value?: { min: number } }>;
      }>;
    };
    sort: { price: 'asc' };
  };
}

/**
 * Builds an official PoE 1 / PoE 2 Trade search payload & URL for a Rare / Magic item
 * carrying user-selected verified `stat.id` filters (merging duplicate stat IDs safely).
 */
export function buildRareItemTradeQuery(options: RareItemTradeQueryOptions): RareItemTradeQueryResult {
  const {
    item,
    game,
    realm,
    locale,
    league = '',
    status,
    affixes,
    restrictBaseType,
    slotOverride,
    categoryOverride,
  } = options;

  const effectiveStatus: TradeStatusOption = status ?? getDefaultTradeStatus(realm);

  const resolvedType = restrictBaseType ? resolveTradeBaseName(item, game, realm) : undefined;
  let displayType: string | undefined;
  if (resolvedType) {
    displayType = locale
      ? (resolveLocalizedBaseName(item.baseName, locale, game, item.baseNameZh, item.baseNameZhTw).trim() || resolvedType)
      : resolvedType;
  }

  const inferredCategory = inferItemTradeCategory(item, game, slotOverride);
  const resolvedCategory = !resolvedType ? categoryOverride ?? inferredCategory : undefined;
  const equipment: EquipmentMinimums = {};
  if (supportsRunicWard(game, inferredCategory) && supportsRunicWard(game, resolvedCategory ?? inferredCategory)) {
    const values = { ar: options.minArmour, ev: options.minEvasion, es: options.minEnergyShield, ward: options.minWard };
    for (const key of Object.keys(values) as (keyof EquipmentMinimums)[]) {
      const min = values[key];
      if (min !== undefined && isValidTradeMinimum(min)) equipment[key] = { min };
    }
  }
  const filters: RareItemTradeQueryResult['payload']['query']['filters'] = {};
  if (resolvedCategory) filters.type_filters = { filters: { category: { option: resolvedCategory } } };
  if (Object.keys(equipment).length) filters.equipment_filters = { filters: equipment };

  // Merge checked matched affixes sharing the same statId (e.g. implicit + explicit Life -> single pseudo_total_life)
  const merged = new Map<string, { min?: number; hasMin: boolean }>();
  for (const affix of affixes) {
    if (!affix.matched || !affix.enabled || !affix.statId) continue;
    const min =
      !affix.isOptionOnly && affix.minValue !== undefined && Number.isFinite(affix.minValue) && affix.minValue > 0
        ? roundUpToTwoDecimals(affix.minValue)
        : undefined;
    const prev = merged.get(affix.statId);
    if (!prev) {
      merged.set(affix.statId, { min, hasMin: min !== undefined });
    } else if (min !== undefined) {
      merged.set(affix.statId, {
        min: roundUpToTwoDecimals((prev.min ?? 0) + min),
        hasMin: true,
      });
    }
  }

  const statFilters: Array<{ id: string; value?: { min: number } }> = [];
  for (const [id, entry] of merged.entries()) {
    statFilters.push(entry.hasMin && entry.min !== undefined ? { id, value: { min: entry.min } } : { id });
  }

  const payload: RareItemTradeQueryResult['payload'] = {
    query: {
      status: { option: effectiveStatus },
      ...(resolvedType ? { type: resolvedType } : {}),
      ...(filters.type_filters || filters.equipment_filters ? { filters } : {}),
      ...(statFilters.length > 0
        ? {
            stats: [{ type: 'and', filters: statFilters }],
          }
        : {}),
    },
    sort: { price: 'asc' },
  };

  const queryJson = JSON.stringify(payload);
  const base =
    game === 'poe2'
      ? realm === 'tencent'
        ? 'https://poe.game.qq.com/trade2/search/poe2'
        : 'https://www.pathofexile.com/trade2/search/poe2'
      : realm === 'tencent'
        ? 'https://poe.game.qq.com/trade/search'
        : 'https://www.pathofexile.com/trade/search';
  const rawLeague = league.trim();
  const normalizedLeague =
    realm === 'tencent' && rawLeague.toLowerCase() === 'standard' ? '永久' : rawLeague;
  const leagueSegment = normalizedLeague ? `/${encodeURIComponent(normalizedLeague)}` : '';

  return {
    tradeUrl: `${base}${leagueSegment}?q=${encodeURIComponent(queryJson)}`,
    queryJson,
    activeFilterCount: statFilters.length,
    resolvedType,
    displayType,
    resolvedCategory,
    payload,
  };
}
