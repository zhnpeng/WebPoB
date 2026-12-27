import { KeywordFlag, ModFlag, type GameId, type GemDefinition, type Locale } from '@webpob/core';
import { registerGemNameLookup, toTraditionalZh } from '@webpob/i18n';
import { getLocaleOverlay } from './localeOverlay.js';
import {
  POE2_ITEM_TRIGGERED_SKILLS,
  findPoe2ItemTriggeredSkill,
  getPoe2ItemTriggeredSkillById,
} from './poe2/poe2ItemTriggeredSkills.js';
import { POE1_SPECTRE_CATALOG, findSpectreCompanionEntry } from './spectreCatalog.js';
import { getLatestTreeVersion, normalizeTreeVersion } from './trees.js';

export const POE1_GEMS: GemDefinition[] = [
  // Active Spells (Synced from official PoB 3.30 Lv.20 values)
  {
    id: 'poe1_arc',
    name: { en: 'Arc', zh: '电弧' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Lightning', 'Chaining'],
    modFlags: ModFlag.Spell | ModFlag.Hit,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Lightning | KeywordFlag.Hit,
    baseDamage: { Lightning: [198, 1122] },
    damageEffectivenessPct: 120,
    castTime: 0.6,
    baseCritChance: 6,
    manaCost: 29,
    // Remaining chains (4 + floor((lv-1)/5) + trunc(quality * 0.05)) * 15% more Damage are evaluated dynamically in engine.ts
    stats: [],
    qualityStats: [],
  },
  {
    id: 'poe1_fireball',
    name: { en: 'Fireball', zh: '火球' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Fire', 'Projectile', 'Area'],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Projectile | ModFlag.Area,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Fire | KeywordFlag.Hit | KeywordFlag.Ignite,
    baseDamage: { Fire: [1883, 2825] },
    damageEffectivenessPct: 480,
    castTime: 0.75,
    baseCritChance: 5,
    manaCost: 20,
    stats: [],
    qualityStats: [],
  },
  {
    id: 'poe1_ice_nova',
    name: { en: 'Ice Nova of Frostbolts', zh: '寒冰弹之冰霜新星' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Cold', 'Area'],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Area,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
    baseDamage: { Cold: [590, 885] },
    damageEffectivenessPct: 130,
    castTime: 0.7,
    baseCritChance: 7.5,
    manaCost: 23,
    stats: [],
    qualityStats: [],
  },
  // Active Attacks (Synced from official PoB 3.30 Lv.20 values)
  {
    id: 'poe1_lightning_arrow',
    name: { en: 'Lightning Arrow', zh: '闪电箭矢' },
    category: 'active',
    game: 'poe1',
    color: 'green',
    tags: ['Attack', 'Projectile', 'Lightning', 'Bow'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile | ModFlag.Bow,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Lightning | KeywordFlag.Hit,
    attackDamageMultiplierPct: 177.1,
    damageEffectivenessPct: 177.1,
    attackSpeedMultiplier: 1.0,
    manaCost: 10,
    stats: ['50% of Physical Damage Converted to Lightning Damage'],
    qualityStats: [],
  },
  {
    id: 'poe1_cyclone',
    name: { en: 'Cyclone', zh: '旋风斩' },
    category: 'active',
    game: 'poe1',
    color: 'green',
    tags: ['Attack', 'Melee', 'Area', 'Physical', 'Channelling'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee | ModFlag.Area,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    attackDamageMultiplierPct: 150,
    damageEffectivenessPct: 150,
    attackSpeedMultiplier: 3.0,
    manaCost: 3,
    stats: [],
    qualityStats: [],
  },
  {
    id: 'poe1_summon_raging_spirit',
    name: { en: 'Summon Raging Spirit', zh: '召唤愤怒狂灵' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Minion', 'Fire', 'Duration'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Fire | KeywordFlag.Hit,
    damageEffectivenessPct: 100,
    castTime: 0.5,
    manaCost: 16,
    stats: ['100% of Physical Damage Converted to Fire Damage'],
    qualityStats: [],
    minionBase: {
      physicalMin: 158,
      physicalMax: 237,
      attacksPerSecond: 1 / 0.57,
      critChance: 5,
      critMultiplier: 130,
      moreAttackSpeedPct: 40,
    },
  },
  {
    id: 'poe1_raise_zombie',
    name: { en: 'Raise Zombie', zh: '魔卫复苏' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Minion'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee,
    keywordFlags: KeywordFlag.Minion | KeywordFlag.Physical | KeywordFlag.Hit,
    damageEffectivenessPct: 100,
    castTime: 0.85,
    manaCost: 23,
    stats: [],
    qualityStats: [],
    minionBase: {
      physicalMin: 260,
      physicalMax: 390,
      attacksPerSecond: 1.18,
      critChance: 5,
      critMultiplier: 130,
    },
  },
  // Auras (PoE 1 3.30 Lv.20)
  {
    id: 'poe1_wrath',
    name: { en: 'Wrath', zh: '雷霆' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Aura', 'Spell', 'Lightning'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura | KeywordFlag.Lightning,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['21% more Lightning Damage', 'Adds 16 to 248 Lightning Damage to Attacks'],
  },
  {
    id: 'poe1_determination',
    name: { en: 'Determination', zh: '坚定' },
    category: 'active',
    game: 'poe1',
    color: 'red',
    tags: ['Aura', 'Spell'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['+1026 to Armour', '49% more Armour'],
  },
  {
    id: 'poe1_grace',
    name: { en: 'Grace', zh: '优雅' },
    category: 'active',
    game: 'poe1',
    color: 'green',
    tags: ['Aura', 'Spell'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['+1545 to Evasion Rating', '29% more Evasion Rating'],
  },
  {
    id: 'poe1_discipline',
    name: { en: 'Discipline', zh: '纪律' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Aura', 'Spell'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 35,
    isAuraOrBuff: true,
    stats: ['+217 to maximum Energy Shield'],
  },
  {
    id: 'poe1_hatred',
    name: { en: 'Hatred', zh: '憎恨' },
    category: 'active',
    game: 'poe1',
    color: 'green',
    tags: ['Aura', 'Spell', 'Cold'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura | KeywordFlag.Cold,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['Gain 39% of Physical Damage as Extra Cold Damage'],
  },
  {
    id: 'poe1_anger',
    name: { en: 'Anger', zh: '愤怒' },
    category: 'active',
    game: 'poe1',
    color: 'red',
    tags: ['Aura', 'Spell', 'Fire'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura | KeywordFlag.Fire,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['Adds 109 to 155 Fire Damage to Spells', 'Adds 109 to 155 Fire Damage to Attacks'],
  },
  {
    id: 'poe1_zealotry',
    name: { en: 'Zealotry', zh: '奋锐光环' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Aura', 'Spell'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['39% increased Critical Strike Chance for Spells', '15% more Spell Damage'],
  },
  {
    id: 'poe1_haste',
    name: { en: 'Haste', zh: '迅捷' },
    category: 'active',
    game: 'poe1',
    color: 'green',
    tags: ['Aura', 'Spell'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 50,
    isAuraOrBuff: true,
    stats: ['24% increased Attack and Cast Speed', '16% increased Movement Speed'],
  },
  // Curses & Marks (PoE 1 3.30 Lv.20)
  {
    id: 'poe1_conductivity',
    name: { en: 'Conductivity', zh: '导电' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Curse', 'Hex', 'Lightning', 'Area'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse | KeywordFlag.Lightning,
    isAuraOrBuff: true,
    stats: ['Cursed enemies have -36% to Lightning Resistance'],
    qualityStats: [],
  },
  {
    id: 'poe1_flammability',
    name: { en: 'Flammability', zh: '易燃' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Curse', 'Hex', 'Fire', 'Area'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse | KeywordFlag.Fire,
    isAuraOrBuff: true,
    stats: ['Cursed enemies have -36% to Fire Resistance'],
    qualityStats: [],
  },
  {
    id: 'poe1_frostbite',
    name: { en: 'Frostbite', zh: '冻伤' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Curse', 'Hex', 'Cold', 'Area'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse | KeywordFlag.Cold,
    isAuraOrBuff: true,
    stats: ['Cursed enemies have -36% to Cold Resistance'],
    qualityStats: [],
  },
  {
    id: 'poe1_elemental_weakness',
    name: { en: 'Elemental Weakness', zh: '元素要害' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Curse', 'Hex', 'Area'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse,
    isAuraOrBuff: true,
    stats: ['Cursed enemies have -30% to Elemental Resistances'],
    qualityStats: [],
  },
  {
    id: 'poe1_despair',
    name: { en: 'Despair', zh: '绝望' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Curse', 'Hex', 'Chaos', 'Area'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse | KeywordFlag.Chaos,
    isAuraOrBuff: true,
    stats: ['Cursed enemies have -30% to Chaos Resistance'],
    qualityStats: [],
  },
  {
    id: 'poe1_vulnerability',
    name: { en: 'Vulnerability', zh: '脆弱' },
    category: 'active',
    game: 'poe1',
    color: 'red',
    tags: ['Spell', 'Curse', 'Hex', 'Physical', 'Area'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse | KeywordFlag.Physical,
    isAuraOrBuff: true,
    stats: ['Cursed enemies take 30% increased Physical Damage'],
    qualityStats: [],
  },
  {
    id: 'poe1_assassins_mark',
    name: { en: "Assassin's Mark", zh: '刺客印记' },
    category: 'active',
    game: 'poe1',
    color: 'blue',
    tags: ['Spell', 'Curse', 'Mark'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse,
    isAuraOrBuff: true,
    stats: [
      'Hits against Cursed Enemies have +1.5% to Critical Strike Chance',
      'Hits against Cursed Enemies have +49% to Critical Strike Multiplier',
    ],
    qualityStats: [],
  },
  {
    id: 'poe1_snipers_mark',
    name: { en: "Sniper's Mark", zh: '狙击印记' },
    category: 'active',
    game: 'poe1',
    color: 'green',
    tags: ['Spell', 'Curse', 'Mark'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Curse,
    isAuraOrBuff: true,
    stats: ['Cursed enemies take 29% increased Projectile Damage'],
    qualityStats: [],
  },
  // Supports (PoE 1 3.30 Lv.20)
  {
    id: 'poe1_sup_spell_echo',
    name: { en: 'Spell Echo Support', zh: '施法回响（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: ['54% more Cast Speed'],
    qualityStats: [{ template: '{v}% increased Spell Damage', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_lightning_pen',
    name: { en: 'Lightning Penetration Support', zh: '闪电穿透（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support', 'Lightning'],
    modFlags: ModFlag.Hit,
    keywordFlags: KeywordFlag.Lightning,
    stats: ['Damage Penetrates 34% Lightning Resistance'],
    qualityStats: [{ template: '{v}% increased Lightning Damage', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_controlled_destruction',
    name: { en: 'Controlled Destruction Support', zh: '精准破坏（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: ['39% more Spell Damage', '80% less Critical Strike Chance'],
    qualityStats: [{ template: '{v}% increased Spell Damage', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_inspiration',
    name: { en: 'Inspiration Support', zh: '启迪（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'red',
    tags: ['Support'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.None,
    stats: ['25% more Elemental Damage', '40% increased Critical Strike Chance'],
    qualityStats: [],
  },
  {
    id: 'poe1_sup_increased_crit_damage',
    name: { en: 'Increased Critical Damage Support', zh: '提高暴击伤害（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.None,
    stats: ['+138% to Critical Strike Multiplier'],
    qualityStats: [{ template: '+{v}% to Critical Strike Multiplier', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_elemental_focus',
    name: { en: 'Elemental Focus Support', zh: '元素集中（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support', 'Elemental'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.None,
    stats: ['34% more Elemental Damage', 'Cannot inflict Elemental Ailments'],
    qualityStats: [{ template: '{v}% increased Elemental Damage', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_faster_casting',
    name: { en: 'Faster Casting Support', zh: '快速施法（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: ['39% increased Cast Speed'],
    qualityStats: [{ template: '{v}% increased Cast Speed', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_wed',
    name: { en: 'Elemental Damage with Attacks Support', zh: '武器元素伤害（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'red',
    tags: ['Support', 'Attack'],
    modFlags: ModFlag.Attack,
    keywordFlags: KeywordFlag.Attack,
    stats: ['34% more Elemental Damage'],
    qualityStats: [{ template: '{v}% increased Elemental Damage with Attack Skills', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_brutality',
    name: { en: 'Brutality Support', zh: '残暴（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'red',
    tags: ['Support', 'Physical'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Physical,
    stats: ['39% more Physical Damage', 'Deal no Elemental Damage', 'Deal no Chaos Damage'],
    qualityStats: [{ template: '{v}% increased Physical Damage', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_faster_attacks',
    name: { en: 'Faster Attacks Support', zh: '快速攻击（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'green',
    tags: ['Support', 'Attack'],
    modFlags: ModFlag.Attack,
    keywordFlags: KeywordFlag.Attack,
    stats: ['44% increased Attack Speed'],
    qualityStats: [{ template: '{v}% increased Attack Speed', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_spell_totem',
    name: { en: 'Spell Totem Support', zh: '法术图腾（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'red',
    tags: ['Support', 'Totem', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Totem | KeywordFlag.Spell,
    stats: ['50% less Damage', '40% less Cast Speed'],
    qualityStats: [],
  },
  {
    id: 'poe1_sup_ballista_totem',
    name: { en: 'Ballista Totem Support', zh: '弩炮图腾（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'green',
    tags: ['Support', 'Totem', 'Attack'],
    modFlags: ModFlag.Attack,
    keywordFlags: KeywordFlag.Totem | KeywordFlag.Attack,
    stats: ['30% less Damage', '50% less Attack Speed'],
    qualityStats: [],
  },
  {
    id: 'poe1_sup_trap',
    name: { en: 'Trap Support', zh: '陷阱（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'green',
    tags: ['Support', 'Trap'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Trap,
    stats: ['6% less Damage'],
    qualityStats: [],
  },
  {
    id: 'poe1_sup_impale',
    name: { en: 'Impale Support', zh: '穿刺（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'green',
    tags: ['Support', 'Attack', 'Physical'],
    modFlags: ModFlag.Attack,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Physical,
    stats: ['60% chance to Impale Enemies on Hit with Attacks', '28% increased Impale Effect'],
    qualityStats: [{ template: '{v}% increased Impale Effect', perQuality: 0.5 }],
  },
  {
    id: 'poe1_sup_cast_on_crit',
    name: { en: 'Cast On Critical Strike Support', zh: '暴击时施放（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'green',
    tags: ['Support', 'Trigger', 'Critical'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: ['10% less Spell Damage', 'Trigger Supported Spells on Melee Critical Strike'],
    qualityStats: [{ template: '{v}% increased Critical Strike Chance for Spells', perQuality: 1 }],
  },
  {
    id: 'poe1_sup_minion_damage',
    name: { en: 'Minion Damage Support', zh: '召唤生物伤害（辅）' },
    category: 'support',
    game: 'poe1',
    color: 'blue',
    tags: ['Support', 'Minion'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Minion,
    stats: ['39% more Minion Damage'],
    qualityStats: [{ template: 'Minions deal {v}% increased Damage', perQuality: 0.5 }],
  },
];

export const POE2_GEMS: GemDefinition[] = [
  // Active Spells (Synced from official PoB-PoE2 0.5 Lv.20 values)
  {
    id: 'poe2_spark',
    name: { en: 'Spark', zh: '电球' },
    category: 'active',
    game: 'poe2',
    color: 'blue',
    tags: ['Spell', 'Lightning', 'Projectile'],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Projectile,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Lightning | KeywordFlag.Hit,
    baseDamage: { Lightning: [11, 216] },
    damageEffectivenessPct: 100,
    castTime: 0.7,
    baseCritChance: 9,
    manaCost: 56,
    stats: [],
  },
  {
    id: 'poe2_comet',
    name: { en: 'Comet', zh: '彗星落' },
    category: 'active',
    game: 'poe2',
    color: 'blue',
    tags: ['Spell', 'Cold', 'Area'],
    modFlags: ModFlag.Spell | ModFlag.Hit | ModFlag.Area,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Cold | KeywordFlag.Hit,
    baseDamage: { Cold: [787, 1181] },
    damageEffectivenessPct: 100,
    castTime: 2.4,
    baseCritChance: 13,
    manaCost: 173,
    stats: [],
    qualityStats: [],
  },
  // Active Attacks (PoE 2)
  {
    id: 'poe2_ice_strike',
    name: { en: 'Ice Strike', zh: '幽寒打' },
    category: 'active',
    game: 'poe2',
    color: 'green',
    tags: ['Attack', 'Melee', 'Area', 'Cold', 'Quarterstaff'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee | ModFlag.Area | ModFlag.Quarterstaff,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Cold | KeywordFlag.Hit,
    attackDamageMultiplierPct: 187,
    damageEffectivenessPct: 187,
    attackSpeedMultiplier: 1.4,
    manaCost: 36,
    stats: ['80% of Physical Damage Converted to Cold Damage'],
    qualityStats: [],
  },
  {
    id: 'poe2_lightning_arrow',
    name: { en: 'Lightning Arrow', zh: '闪电箭矢' },
    category: 'active',
    game: 'poe2',
    color: 'green',
    tags: ['Attack', 'Projectile', 'Lightning', 'Bow'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Projectile | ModFlag.Bow,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Lightning | KeywordFlag.Hit,
    attackDamageMultiplierPct: 250,
    damageEffectivenessPct: 250,
    attackSpeedMultiplier: 0.9,
    manaCost: 40,
    stats: ['80% of Physical Damage Converted to Lightning Damage'],
    qualityStats: [],
  },
  {
    id: 'poe2_hammer_of_the_gods',
    name: { en: 'Hammer of the Gods', zh: '诸天之锤' },
    category: 'active',
    game: 'poe2',
    color: 'red',
    tags: ['Attack', 'Melee', 'Area', 'Physical', 'Slam'],
    modFlags: ModFlag.Attack | ModFlag.Hit | ModFlag.Melee | ModFlag.Area,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Physical | KeywordFlag.Hit,
    attackDamageMultiplierPct: 820,
    damageEffectivenessPct: 820,
    attackSpeedMultiplier: 0.4,
    manaCost: 65,
    stats: ['30% more Melee Damage'],
  },
  // Persistent Spirit Buffs (PoE 2 Spirit Reservation)
  {
    id: 'poe2_archmage',
    name: { en: 'Archmage', zh: '大法师' },
    category: 'active',
    game: 'poe2',
    color: 'blue',
    tags: ['Spirit', 'Buff', 'Lightning', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spirit | KeywordFlag.Lightning | KeywordFlag.Spell,
    spiritReservation: 100,
    isAuraOrBuff: true,
    stats: ['Gain 4% of Damage as Extra Lightning Damage per 100 Maximum Mana'],
  },
  {
    id: 'poe2_herald_of_thunder',
    name: { en: 'Herald of Thunder', zh: '闪电之捷' },
    category: 'active',
    game: 'poe2',
    color: 'green',
    tags: ['Spirit', 'Buff', 'Lightning'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Spirit | KeywordFlag.Lightning,
    spiritReservation: 30,
    isAuraOrBuff: true,
    stats: ['Adds 24 to 145 Lightning Damage to Attacks', '15% increased Lightning Damage'],
  },
  {
    id: 'poe2_herald_of_ice',
    name: { en: 'Herald of Ice', zh: '寒冰之捷' },
    category: 'active',
    game: 'poe2',
    color: 'green',
    tags: ['Spirit', 'Buff', 'Cold'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Spirit | KeywordFlag.Cold,
    spiritReservation: 30,
    isAuraOrBuff: true,
    stats: ['Adds 42 to 74 Cold Damage to Attacks', '15% increased Cold Damage'],
  },
  {
    id: 'poe2_grim_feast',
    name: { en: 'Grim Feast', zh: '饕餮飨宴' },
    category: 'active',
    game: 'poe2',
    color: 'blue',
    tags: ['Spirit', 'Buff'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Spirit,
    spiritReservation: 30,
    isAuraOrBuff: true,
    stats: ['25% increased maximum Energy Shield', '+120 to maximum Energy Shield'],
  },
  // PoE 2 Support Gems (canonical v0.3+ names/IDs with legacy v0.1/v0.2 altIds for sample & XML compatibility)
  {
    id: 'poe2_rapidcastingsupport',
    altIds: ['poe2_sup_arcane_tempo', 'SupportGemArcaneTempo', 'SupportFasterCastPlayer', 'ArcaneTempo'],
    name: { en: 'Rapid Casting I', zh: '快速施法 I' },
    category: 'support',
    game: 'poe2',
    color: 'blue',
    tags: ['Support', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: ['15% increased Cast Speed'],
  },
  {
    id: 'poe2_sup_considered_casting',
    altIds: ['poe2_consideredcastingsupport', 'SupportGemConsideredCasting', 'SupportConsideredCastingPlayer'],
    name: { en: 'Considered Casting', zh: '审慎施法' },
    category: 'support',
    game: 'poe2',
    color: 'blue',
    tags: ['Support', 'Spell'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: ['35% more Spell Damage', '15% less Cast Speed'],
  },
  {
    id: 'poe2_addedlightningdamagesupport',
    altIds: ['poe2_sup_lightning_infusion', 'SupportGemLightningInfusion', 'SupportAddedLightningDamagePlayer'],
    name: { en: 'Lightning Attunement', zh: '闪电协调' },
    category: 'support',
    game: 'poe2',
    color: 'blue',
    tags: ['Support', 'Lightning'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.Lightning,
    stats: ['Gain 25% of Damage as Extra Lightning Damage', '50% less Cold Damage', '50% less Fire Damage'],
  },
  {
    id: 'poe2_rapidattackssupport',
    altIds: ['poe2_sup_martial_tempo', 'SupportGemMartialTempo', 'SupportFasterAttackPlayer', 'MartialTempo'],
    name: { en: 'Rapid Attacks I', zh: '快速攻击 I' },
    category: 'support',
    game: 'poe2',
    color: 'green',
    tags: ['Support', 'Attack'],
    modFlags: ModFlag.Attack,
    keywordFlags: KeywordFlag.Attack,
    stats: ['15% increased Attack Speed'],
  },
  {
    id: 'poe2_elementalarmamentsupport',
    altIds: ['poe2_sup_primal_armament', 'SupportGemPrimalArmament', 'SupportElementalArmamentPlayer', 'PrimalArmament'],
    name: { en: 'Elemental Armament I', zh: '元素军械 I' },
    category: 'support',
    game: 'poe2',
    color: 'red',
    tags: ['Support', 'Attack'],
    modFlags: ModFlag.Attack,
    keywordFlags: KeywordFlag.Attack,
    stats: ['20% more Elemental Damage with Attacks'],
  },
  {
    id: 'poe2_sup_supercritical',
    altIds: ['poe2_increasedcriticaldamagesupport', 'SupportGemSupercritical', 'SupportIncreasedCriticalDamagePlayer'],
    name: { en: 'Supercritical', zh: '特化暴击' },
    category: 'support',
    game: 'poe2',
    color: 'blue',
    tags: ['Support'],
    modFlags: ModFlag.None,
    keywordFlags: KeywordFlag.None,
    stats: ['100% increased Critical Damage Bonus', '20% less Critical Hit Chance'],
  },
];

/**
 * Explicit PoE 2 legacy v0.1/v0.2 gem name, gameId tail, and skillId alias table mapping
 * directly to canonical `poe2-gems.json` IDs (matching upstream PoB 2 `Data/Gems.lua` remaps).
 */
const POE2_LEGACY_GEM_ALIASES: Readonly<Record<string, string>> = {
  'spiralling conspiracy': 'poe2_spiralingconspiracy',
  'spiraling conspiracy': 'poe2_spiralingconspiracy',
  // Martial Tempo / Faster Attack -> Rapid Attacks I-III
  'martial tempo': 'poe2_rapidattackssupport',
  'martial tempo i': 'poe2_rapidattackssupport',
  'martial tempo ii': 'poe2_rapidattackssupporttwo',
  'martial tempo iii': 'poe2_rapidattackssupportthree',
  poe2_sup_martial_tempo: 'poe2_rapidattackssupport',
  supportgemmartialtempo: 'poe2_rapidattackssupport',
  supportgemmartialtempotwo: 'poe2_rapidattackssupporttwo',
  supportgemmartialtempothree: 'poe2_rapidattackssupportthree',
  supportfasterattackplayer: 'poe2_rapidattackssupport',
  martialtempo: 'poe2_rapidattackssupport',
  martialtempotwo: 'poe2_rapidattackssupporttwo',
  martialtempothree: 'poe2_rapidattackssupportthree',

  // Arcane Tempo / Faster Cast -> Rapid Casting I-III
  'arcane tempo': 'poe2_rapidcastingsupport',
  'arcane tempo i': 'poe2_rapidcastingsupport',
  'arcane tempo ii': 'poe2_rapidcastingsupporttwo',
  'arcane tempo iii': 'poe2_rapidcastingsupportthree',
  poe2_sup_arcane_tempo: 'poe2_rapidcastingsupport',
  supportgemarcanetempo: 'poe2_rapidcastingsupport',
  supportgemarcanetempotwo: 'poe2_rapidcastingsupporttwo',
  supportgemarcanetempothree: 'poe2_rapidcastingsupportthree',
  supportfastercastplayer: 'poe2_rapidcastingsupport',
  arcanetempo: 'poe2_rapidcastingsupport',
  arcanetempotwo: 'poe2_rapidcastingsupporttwo',
  arcanetempothree: 'poe2_rapidcastingsupportthree',

  // Primal Armament -> Elemental Armament I-III
  'primal armament': 'poe2_elementalarmamentsupport',
  'primal armament i': 'poe2_elementalarmamentsupport',
  'primal armament ii': 'poe2_elementalarmamentsupporttwo',
  'primal armament iii': 'poe2_elementalarmamentsupportthree',
  poe2_sup_primal_armament: 'poe2_elementalarmamentsupport',
  supportgemprimalarmament: 'poe2_elementalarmamentsupport',
  supportgemprimalarmamenttwo: 'poe2_elementalarmamentsupporttwo',
  supportgemprimalarmamentthree: 'poe2_elementalarmamentsupportthree',
  primalarmament: 'poe2_elementalarmamentsupport',
  primalarmamenttwo: 'poe2_elementalarmamentsupporttwo',
  primalarmamentthree: 'poe2_elementalarmamentsupportthree',

  // Concentrated Effect -> Concentrated Area
  'concentrated effect': 'poe2_concentratedareasupport',
  supportgemconcentratedeffect: 'poe2_concentratedareasupport',
  concentratedeffect: 'poe2_concentratedareasupport',

  // Scattershot -> Multishot I-II
  scattershot: 'poe2_multishotsupport',
  'scattershot i': 'poe2_multishotsupport',
  'scattershot ii': 'poe2_multishotsupporttwo',
  supportgemscattershot: 'poe2_multishotsupport',
  supportgemscattershottwo: 'poe2_multishotsupporttwo',
  scattershottwo: 'poe2_multishotsupporttwo',

  // Acceleration / Deceleration -> Projectile Acceleration / Deceleration
  acceleration: 'poe2_projectileaccelerationsupport',
  'acceleration i': 'poe2_projectileaccelerationsupport',
  'acceleration ii': 'poe2_projectileaccelerationsupporttwo',
  'acceleration iii': 'poe2_projectileaccelerationsupportthree',
  supportgemacceleration: 'poe2_projectileaccelerationsupport',
  supportgemaccelerationtwo: 'poe2_projectileaccelerationsupporttwo',
  supportgemaccelerationthree: 'poe2_projectileaccelerationsupportthree',
  deceleration: 'poe2_projectiledecelerationsupport',
  'deceleration i': 'poe2_projectiledecelerationsupport',
  'deceleration ii': 'poe2_projectiledecelerationsupporttwo',
  supportgemdeceleration: 'poe2_projectiledecelerationsupport',
  supportgemdecelerationtwo: 'poe2_projectiledecelerationsupporttwo',

  // Precision / Bullseye -> Heightened Accuracy I-II
  precision: 'poe2_heightenedaccuracysupport',
  'precision i': 'poe2_heightenedaccuracysupport',
  bullseye: 'poe2_heightenedaccuracysupport',
  'bullseye i': 'poe2_heightenedaccuracysupport',
  'bullseye ii': 'poe2_heightenedaccuracysupporttwo',
  supportgemprecision: 'poe2_heightenedaccuracysupport',
  supportgembullseye: 'poe2_heightenedaccuracysupport',
  supportgembullseyetwo: 'poe2_heightenedaccuracysupporttwo',

  // Inspiration -> Efficiency I-II
  inspiration: 'poe2_efficiencysupport',
  'inspiration i': 'poe2_efficiencysupport',
  'inspiration ii': 'poe2_efficiencysupporttwo',
  supportgeminspiration: 'poe2_efficiencysupport',
  supportgeminspirationtwo: 'poe2_efficiencysupporttwo',

  // Magnified Effect -> Magnified Area I-II
  'magnified effect': 'poe2_magnifiedareasupport',
  'magnified effect i': 'poe2_magnifiedareasupport',
  'magnified effect ii': 'poe2_magnifiedareasupporttwo',
  supportgemmagnifiedeffect: 'poe2_magnifiedareasupport',
  supportgemmagnifiedeffecttwo: 'poe2_magnifiedareasupporttwo',

  // Elemental / Chaos Infusions -> Attunements
  'fire infusion': 'poe2_addedfiredamagesupport',
  supportgemfireinfusion: 'poe2_addedfiredamagesupport',
  'cold infusion': 'poe2_addedcolddamagesupport',
  supportgemcoldinfusion: 'poe2_addedcolddamagesupport',
  'lightning infusion': 'poe2_addedlightningdamagesupport',
  poe2_sup_lightning_infusion: 'poe2_addedlightningdamagesupport',
  supportgemlightninginfusion: 'poe2_addedlightningdamagesupport',
  'chaos infusion': 'poe2_addedchaosdamagesupport',
  supportgemchaosinfusion: 'poe2_addedchaosdamagesupport',

  // Spell Totem Meta/Support
  'spell totem': 'poe2_metaspelltotem',
  supportmetatotemspelltotemplayer: 'poe2_metaspelltotem',
  summonmetatotemspelltotemplayer: 'poe2_metaspelltotem',
  skillgemspelltotem: 'poe2_metaspelltotem',

  // Additional PoE 2 v0.1/v0.2 -> v0.3+ support renames (from upstream PoB 2 Data/Gems.lua)
  persistence: 'poe2_prolongeddurationsupport',
  'persistence i': 'poe2_prolongeddurationsupport',
  'persistence ii': 'poe2_prolongeddurationsupporttwo',
  'fast forward': 'poe2_compresseddurationsupport',
  'fast forward i': 'poe2_compresseddurationsupport',
  'fast forward ii': 'poe2_compresseddurationsupporttwo',
  glaciation: 'poe2_freezesupport',
  conduction: 'poe2_shocksupport',
  lacerate: 'poe2_bleedsupport',
  'lacerate ii': 'poe2_bleedsupporttwo',
  'lacerate iii': 'poe2_bleedsupportthree',
  envenom: 'poe2_poisonsupport',
  'envenom ii': 'poe2_poisonsupporttwo',
  'envenom iii': 'poe2_poisonsupportthree',
  ignition: 'poe2_ignitesupport',
  'ignition ii': 'poe2_ignitesupporttwo',
  'ignition iii': 'poe2_ignitesupportthree',
  overpower: 'poe2_stunsupport',
  'overpower ii': 'poe2_stunsupporttwo',
  'overpower iii': 'poe2_stunsupportthree',
  splinter: 'poe2_armourbreaksupport',
  'splinter ii': 'poe2_armourbreaksupporttwo',
  'splinter iii': 'poe2_armourbreaksupportthree',
  demolisher: 'poe2_armourdemolishersupport',
  'demolisher ii': 'poe2_armourdemolishersupporttwo',
  ingenuity: 'poe2_cooldownrecoverysupport',
  'ingenuity ii': 'poe2_cooldownrecoverysupporttwo',
  'ancestral urgency': 'poe2_urgenttotemssupport',
  'ancestral urgency ii': 'poe2_urgenttotemssupporttwo',
  'ancestral urgency iii': 'poe2_urgenttotemssupportthree',
  'strip away': 'poe2_potentexposuresupport',
  ironwood: 'poe2_reinforcedtotemssupport',
  'ironwood ii': 'poe2_reinforcedtotemssupporttwo',
  expedite: 'poe2_shortfusesupport',
  'expedite ii': 'poe2_shortfusesupporttwo',
  impetus: 'poe2_boundlessenergysupport',
  'impetus ii': 'poe2_boundlessenergysupporttwo',
  comorbidity: 'poe2_escalatingpoisonsupport',
  profusion: 'poe2_chargeprofusionsupport',
  'profusion ii': 'poe2_chargeprofusionsupporttwo',
  encumbrance: 'poe2_slowpotencysupport',
  'inevitable critical': 'poe2_inevitablecriticalssupport',
  'inevitable critical ii': 'poe2_inevitablecriticalssupporttwo',
  'life thief': 'poe2_lifeleechsupport',
  'soul thief': 'poe2_manaleechsupport',
  bludgeon: 'poe2_knockbacksupport',
  discombobulate: 'poe2_dazesupport',
  despoiler: 'poe2_lastinggroundsupport',
  domain: 'poe2_persistentgroundsupport',
  'domain ii': 'poe2_persistentgroundsupporttwo',
  'domain iii': 'poe2_persistentgroundsupportthree',
  suffuse: 'poe2_encroachinggroundsupport',
  interlude: 'poe2_remnantpotencysupport',
  'interlude ii': 'poe2_remnantpotencysupporttwo',
  'interlude iii': 'poe2_remnantpotencysupportthree',
  dissipate: 'poe2_fleetingremnantssupport',
  'dissipate ii': 'poe2_fleetingremnantssupporttwo',
  reach: 'poe2_overreachsupport',
  enormity: 'poe2_hulkingminionssupport',
  magnetism: 'poe2_magneticremnantssupport',
  retort: 'poe2_frenziedripostesupport',
  twofold: 'poe2_heightenedchargessupport',
  'single out': 'poe2_markfordeathsupport',
  'single out ii': 'poe2_markfordeathsupporttwo',
  grudge: 'poe2_relentlessragesupport',
  ablation: 'poe2_sacrificialofferingsupport',
  capacitor: 'poe2_energycapacitorsupport',
  adhere: 'poe2_adhesivegrenadessupport',
  'adhere ii': 'poe2_adhesivegrenadessupporttwo',
  'close combat': 'poe2_closecombatsupport',
  longshot: 'poe2_farcombatsupport',
  'rapid attacks': 'poe2_rapidattackssupport',
  'rapid casting': 'poe2_rapidcastingsupport',
  'elemental armament': 'poe2_elementalarmamentsupport',

  // PoE 2 v0.1/v0.2 -> v0.3/0.5 active/ascendancy/support renames verified against upstream PoB 2 Gems.lua
  'poisonous concoction': 'poe2_ascendancypoisonousconcoction',
  poisonousconcoctionplayer: 'poe2_ascendancypoisonousconcoction',
  ascendancypoisonousconcoction: 'poe2_ascendancypoisonousconcoction',
  'infuse weapon': 'poe2_ascendancytriggerelementalsurge',
  amazontriggerelementalinfusionplayer: 'poe2_ascendancytriggerelementalsurge',
  ascendancytriggerelementalinfusion: 'poe2_ascendancytriggerelementalsurge',
  skillgemascendancyinfuseweapon: 'poe2_ascendancytriggerelementalsurge',
  greatwood: 'poe2_cirelscultivationsupport',
  'greatwood i': 'poe2_cirelscultivationsupport',
  supportgreatwoodplayer: 'poe2_cirelscultivationsupport',
  greatwoodsupport: 'poe2_cirelscultivationsupport',
  supportgemgreatwood: 'poe2_cirelscultivationsupport',
  'ripwire ballista': 'poe2_artilleryballista',
  ripwireballistaplayer: 'poe2_artilleryballista',
  ripwireballista: 'poe2_artilleryballista',
  skillgemripwireballista: 'poe2_artilleryballista',
  'cast on ignite': 'poe2_castonelementalailment',
  metacastonigniteplayer: 'poe2_castonelementalailment',
  castonignite: 'poe2_castonelementalailment',
  skillgemcastonignite: 'poe2_castonelementalailment',
  'cast on freeze': 'poe2_castonelementalailment',
  metacastonfreezeplayer: 'poe2_castonelementalailment',
  castonfreeze: 'poe2_castonelementalailment',
  skillgemcastonfreeze: 'poe2_castonelementalailment',
  'cast on shock': 'poe2_castonelementalailment',
  metacastonshockplayer: 'poe2_castonelementalailment',
  castonshock: 'poe2_castonelementalailment',
  skillgemcastonshock: 'poe2_castonelementalailment',
  // PoE 2 v0.1/v0.2 SupportCoursingCurrentPlayer -> Shock Conduction (poe2_shockconductionsupport)
  'coursing current': 'poe2_shockconductionsupport',
  supportcoursingcurrentplayer: 'poe2_shockconductionsupport',
  supportgemcoursingcurrent: 'poe2_shockconductionsupport',
  // PoE 2 v0.1/v0.2 Skeletal Warrior Minion -> Skeletal Warrior (poe2_skeletalwarrior)
  'skeletal warrior minion': 'poe2_skeletalwarrior',
  // Pre-CN-1.0.1 localized aliases retained for historical imports
  剧毒残留: 'poe2_toxicresiduesupport',
  散射碎片: 'poe2_scatteredfragmentssupport',
};

interface GemLookupIndex {
  overlay: ReturnType<typeof getLocaleOverlay>;
  localizedCollisions: Map<string, GemDefinition[]>;
  byId: Map<string, GemDefinition>;
  byIdLower: Map<string, GemDefinition>;
  byGameIdLower: Map<string, GemDefinition>;
  byAltIdLower: Map<string, GemDefinition>;
  byStrippedIdLower: Map<string, GemDefinition>;
  byExactNameLower: Map<string, GemDefinition>;
  byBaseNameLower: Map<string, GemDefinition>;
  bySupportZhLower: Map<string, GemDefinition>;
}

const GEM_PREFIX_RE = /^poe[12]_/i;
const SUPPORT_SUFFIX_RE = /\s+support$/i;
const HAS_CJK_CHAR_RE = /[\u3400-\u9fff]/;
const ZH_SUPPORT_SUFFIX_RE = /(?:（辅）|（輔）|\(辅\)|\(輔\)|辅助|輔助)$/;

function stripZhSupportSuffix(text: string): string {
  return text.trim().replace(ZH_SUPPORT_SUFFIX_RE, '').trim();
}

function normalizeGemBaseName(name: string): string {
  return name.toLowerCase().trim().replace(SUPPORT_SUFFIX_RE, '');
}

function buildGemLookupIndex(game: GameId, gems: GemDefinition[]): GemLookupIndex {
  const byId = new Map<string, GemDefinition>();
  const byIdLower = new Map<string, GemDefinition>();
  const byGameIdLower = new Map<string, GemDefinition>();
  const byAltIdLower = new Map<string, GemDefinition>();
  const byStrippedIdLower = new Map<string, GemDefinition>();
  const byExactNameLower = new Map<string, GemDefinition>();
  const byBaseNameLower = new Map<string, GemDefinition>();
  const bySupportZhLower = new Map<string, GemDefinition>();
  const localizedCollisions = new Map<string, GemDefinition[]>();

  const isBetterGameIdOwner = (
    previous: GemDefinition | undefined,
    candidate: GemDefinition,
  ): boolean => {
    if (!previous) return true;
    if (previous.internalOnly && !candidate.internalOnly) return true;
    if (!previous.internalOnly && candidate.internalOnly) return false;
    const prevScore = (previous.altIds?.length ?? 0) + (previous.uncutTier ? 10 : 0);
    const candScore = (candidate.altIds?.length ?? 0) + (candidate.uncutTier ? 10 : 0);
    return candScore > prevScore;
  };

  const grantedSkill = (gem: GemDefinition): boolean => Boolean(
    gem.uniqueTriggered || gem.skillData?.fromItem || gem.skillData?.fromTree ||
    gem.altIds?.some(id => /^(?:SkillGemStaff|Unique)|fromItem|fromTree/i.test(id)),
  );

  const indexName = (index: Map<string, GemDefinition>, name: string, gem: GemDefinition): void => {
    if (!name) return;
    const previous = index.get(name);
    // Name-only historical imports select the first public skill even if an
    // item-granted/internal skill with the same display name appears earlier.
    if (!previous || (previous.internalOnly && !gem.internalOnly) ||
      (Boolean(previous.internalOnly) === Boolean(gem.internalOnly) && grantedSkill(previous) && !grantedSkill(gem))) {
      index.set(name, gem);
    }
  };

  for (const gem of gems) {
    if (!byId.has(gem.id)) byId.set(gem.id, gem);

    const idLower = gem.id.toLowerCase().trim();
    if (idLower && !byIdLower.has(idLower)) byIdLower.set(idLower, gem);

    const strippedId = idLower.replace(GEM_PREFIX_RE, '');
    if (strippedId && strippedId !== idLower && !byStrippedIdLower.has(strippedId)) {
      byStrippedIdLower.set(strippedId, gem);
    }

    if (gem.gameId) {
      const gidLower = gem.gameId.toLowerCase().trim();
      if (gidLower && isBetterGameIdOwner(byGameIdLower.get(gidLower), gem)) {
        byGameIdLower.set(gidLower, gem);
      }
      const gidTail = gidLower.split('/').pop()?.trim();
      if (gidTail && isBetterGameIdOwner(byGameIdLower.get(gidTail), gem)) {
        byGameIdLower.set(gidTail, gem);
      }
    }

    if (gem.altIds) {
      for (const alt of gem.altIds) {
        const altLower = alt.toLowerCase().trim();
        if (!altLower) continue;
        if (!byAltIdLower.has(altLower)) byAltIdLower.set(altLower, gem);
        const strippedAlt = altLower.replace(GEM_PREFIX_RE, '');
        if (strippedAlt && strippedAlt !== altLower && !byStrippedIdLower.has(strippedAlt)) {
          byStrippedIdLower.set(strippedAlt, gem);
        }
      }
    }

    const enLower = gem.name.en.toLowerCase().trim();
    indexName(byExactNameLower, enLower, gem);

    const baseEn = enLower.replace(SUPPORT_SUFFIX_RE, '');
    indexName(byBaseNameLower, baseEn, gem);

    for (const key of [gem.name.zh, gem.name.zhTw]) {
      const lower = key?.toLowerCase().trim();
      if (!lower) continue;
      const previous = byExactNameLower.get(lower);
      if (previous && previous.name.en !== gem.name.en) {
        const matches = localizedCollisions.get(lower) ?? [previous];
        if (!matches.includes(gem)) matches.push(gem);
        localizedCollisions.set(lower, matches);
      }
      indexName(byExactNameLower, lower, gem);
      if (gem.category === 'support') {
        const strippedZh = stripZhSupportSuffix(lower);
        if (strippedZh) indexName(bySupportZhLower, strippedZh, gem);
      }
    }
  }

  return {
    overlay: getLocaleOverlay(game, 'zh-TW'),
    localizedCollisions,
    byId,
    byIdLower,
    byGameIdLower,
    byAltIdLower,
    byStrippedIdLower,
    byExactNameLower,
    byBaseNameLower,
    bySupportZhLower,
  };
}

const registeredOfficialGems: Partial<Record<GameId, GemDefinition[]>> = {};
const gemIndexCache = new WeakMap<GemDefinition[], GemLookupIndex>();
const pre1Catalogs = new WeakMap<GemDefinition[], GemDefinition[]>();
const gemsRegisteredListeners = new Set<(game: GameId) => void>();

export function subscribeRegisteredGems(listener: (game: GameId) => void): () => void {
  gemsRegisteredListeners.add(listener);
  return () => {
    gemsRegisteredListeners.delete(listener);
  };
}

function getGemLookupIndex(game: GameId, treeVersion?: string): GemLookupIndex {
  const gems = getGemsForGame(game, treeVersion);
  const cached = gemIndexCache.get(gems);
  if (cached && cached.overlay === getLocaleOverlay(game, 'zh-TW')) return cached;
  const index = buildGemLookupIndex(game, gems);
  gemIndexCache.set(gems, index);
  return index;
}

export function setRegisteredGems(game: GameId, gems: GemDefinition[], pre1Gems?: GemDefinition[]): void {
  registeredOfficialGems[game] = gems;
  gemIndexCache.set(gems, buildGemLookupIndex(game, gems));
  if (game === 'poe2' && pre1Gems?.length) {
    const replacements = new Map(pre1Gems.map(gem => [gem.id, gem]));
    pre1Catalogs.set(gems, gems.map(gem => replacements.get(gem.id) ?? gem));
  }
  for (const listener of gemsRegisteredListeners) {
    listener(game);
  }
}

export function isPoe2Pre1Tree(treeVersion?: string): boolean {
  const version = normalizeTreeVersion(treeVersion) || normalizeTreeVersion(getLatestTreeVersion('poe2'));
  return /^0_\d+/.test(version);
}

export function getGemsForGame(game: GameId, treeVersion?: string): GemDefinition[] {
  const gems = registeredOfficialGems[game] ?? (game === 'poe2' ? POE2_GEMS : POE1_GEMS);
  return game === 'poe2' && isPoe2Pre1Tree(treeVersion) ? pre1Catalogs.get(gems) ?? gems : gems;
}

const METADATA_GEM_PATH_RE = /^metadata\/items\/gems?\//i;

function lookupGemInIndex(index: GemLookupIndex, key: string): GemDefinition | undefined {
  return (
    index.byIdLower.get(key) ??
    index.byGameIdLower.get(key) ??
    index.byAltIdLower.get(key) ??
    index.byStrippedIdLower.get(key)
  );
}

/**
 * Looks up a gem by canonical WebPoB `id` or any lowercased `altIds` alias
 * (such as PoB `grantedEffect.id`, `variantId`, or `gemData.id`).
 */
export function getGemById(game: GameId, gemId: string, treeVersion?: string): GemDefinition | undefined {
  if (!gemId) return undefined;
  const index = getGemLookupIndex(game, treeVersion);
  const exact = index.byId.get(gemId);
  if (exact) return exact;

  const lower = gemId.toLowerCase().trim();
  if (!lower) return undefined;
  const direct = lookupGemInIndex(index, lower);
  if (direct) return direct;

  const tail = lower.replace(METADATA_GEM_PATH_RE, '');
  if (tail !== lower) {
    const byTail = lookupGemInIndex(index, tail);
    if (byTail) return byTail;
  }

  if (game === 'poe2') {
    const aliasTarget = POE2_LEGACY_GEM_ALIASES[lower] ?? POE2_LEGACY_GEM_ALIASES[tail];
    if (aliasTarget) {
      return index.byId.get(aliasTarget) ?? lookupGemInIndex(index, aliasTarget);
    }
    const itemTriggered = getPoe2ItemTriggeredSkillById(lower) ?? getPoe2ItemTriggeredSkillById(tail);
    if (itemTriggered) return itemTriggered;
  }
  return undefined;
}

/**
 * Looks up a gem by exact normalized English or Chinese display name, falling back
 * to matching with or without a trailing `" Support"` suffix, plus PoE 2 v0.1/v0.2 legacy aliases.
 */
export function findGemByName(game: GameId, name: string): GemDefinition | undefined {
  const lower = name.toLowerCase().trim();
  if (!lower) return undefined;
  const index = getGemLookupIndex(game);

  const exact = index.byExactNameLower.get(lower);
  if (exact) return exact;

  const withSupport = index.byExactNameLower.get(`${lower} support`);
  if (withSupport) return withSupport;

  const stripped = lower.replace(SUPPORT_SUFFIX_RE, '');
  if (stripped !== lower) {
    const exactStripped = index.byExactNameLower.get(stripped);
    if (exactStripped) return exactStripped;
  }

  const strippedZh = stripZhSupportSuffix(lower);
  if (strippedZh && strippedZh !== lower) {
    const supportZh = index.bySupportZhLower.get(strippedZh);
    if (supportZh) return supportZh;
  }

  const byBase = index.byBaseNameLower.get(stripped);
  if (byBase) return byBase;

  if (game === 'poe2') {
    const directAlias = POE2_LEGACY_GEM_ALIASES[lower] ?? POE2_LEGACY_GEM_ALIASES[stripped];
    const supportZhAlias = !directAlias && strippedZh && strippedZh !== lower
      ? POE2_LEGACY_GEM_ALIASES[strippedZh]
      : undefined;
    const aliasTarget = directAlias ?? supportZhAlias;
    if (aliasTarget) {
      const aliased = index.byId.get(aliasTarget) ?? lookupGemInIndex(index, aliasTarget);
      if (aliased && (!supportZhAlias || aliased.category === 'support')) return aliased;
    }
    // PoE 2 v0.3/0.5 renamed tiered supports from "<Name>" to "<Name> I" (e.g. Upheaval -> Upheaval I).
    // Fall back to Tier I when no explicit Roman numeral tier is specified.
    if (!/\s+(?:i|ii|iii|iv|v)$/i.test(stripped)) {
      const tier1 = index.byExactNameLower.get(`${stripped} i`);
      if (tier1) return tier1;
    }
  }

  // Fallback for zh-TW locale overlays applied after registration.
  return getGemsForGame(game).find((g) => g.name.zhTw?.toLowerCase().trim() === lower);
}

function resolveUnambiguousEnglishGemName(
  candidates: readonly GemDefinition[],
  category?: 'active' | 'support',
): string | undefined {
  if (candidates.length === 0) return undefined;
  const scoped = category
    ? candidates.filter(candidate => candidate.category === category)
    : candidates;
  const pool = scoped.length > 0 ? scoped : candidates;
  const validNames = [...new Set(
    pool
      .map(candidate => candidate.name.en.trim())
      .filter(en => en.length > 0 && !/\p{Script=Han}/u.test(en)),
  )];
  if (validNames.length === 1) return validNames[0];
  if (validNames.length > 1) {
    // Disambiguate base gem vs transfigured variants (e.g. Vaal Fireball vs Vaal Fireball of Radiation)
    // when all colliding entries share the same base English prefix.
    const nonTransfigured = pool.filter(
      candidate => !/(?:alt[xy]|_alt[xy])$/i.test(candidate.id),
    );
    const baseNames = [...new Set(
      nonTransfigured
        .map(candidate => candidate.name.en.trim())
        .filter(en => en.length > 0 && !/\p{Script=Han}/u.test(en)),
    )];
    if (baseNames.length === 1) {
      const base = baseNames[0]!;
      const basePrefix = `${base.toLowerCase()} of `;
      if (validNames.every(en => en === base || en.toLowerCase().startsWith(basePrefix))) {
        return base;
      }
    }
  }
  return undefined;
}

function lookupLocalizedGemName(
  game: GameId,
  name: string,
  locale: Locale,
  category?: 'active' | 'support',
): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  if (locale === 'en') {
    const lower = trimmed.toLowerCase();
    const stripped = stripZhSupportSuffix(trimmed).toLowerCase();
    const gems = game === 'poe2' ? [...getGemsForGame(game), ...POE2_ITEM_TRIGGERED_SKILLS] : getGemsForGame(game);
    const exactMatches: GemDefinition[] = [];
    const strippedMatches: GemDefinition[] = [];
    for (const candidate of gems) {
      const zh = candidate.name.zh?.trim();
      const zhTw = candidate.name.zhTw?.trim();
      const zhConverted = zh && HAS_CJK_CHAR_RE.test(zh) ? toTraditionalZh(zh) : undefined;
      const forms = [zh, zhTw, zhConverted].filter((value): value is string => Boolean(value));
      if (forms.some(form => form.toLowerCase() === lower)) {
        exactMatches.push(candidate);
      } else if (stripped && (stripped === lower || candidate.category === 'support') &&
        forms.some(form => stripZhSupportSuffix(form).toLowerCase() === stripped)) {
        strippedMatches.push(candidate);
      }
    }
    const resolvedExact = resolveUnambiguousEnglishGemName(exactMatches, category);
    if (resolvedExact) return resolvedExact;
    // A suffix must not hide ambiguity in the original localized name (e.g. 衝擊波).
    const collisions = stripped !== lower && getGemLookupIndex(game).localizedCollisions.get(stripped);
    if (collisions && !resolveUnambiguousEnglishGemName(collisions, category ?? 'active')) return undefined;
    const resolvedStripped = resolveUnambiguousEnglishGemName(strippedMatches, category);
    if (resolvedStripped) return resolvedStripped;
    if (strippedMatches.length > 0 && exactMatches.length === 0) return undefined;
    const fallbackGem = findGemByName(game, trimmed);
    if (!fallbackGem) return undefined;
    const collisionMatches = getGemLookupIndex(game).localizedCollisions.get(lower);
    if (collisionMatches?.length) {
      return resolveUnambiguousEnglishGemName(collisionMatches, category ?? 'active');
    }
    const en = fallbackGem.name.en.trim();
    if (!en || /\p{Script=Han}/u.test(en)) return undefined;
    return en;
  }
  const lower = trimmed.toLowerCase();
  const strippedEn = lower.replace(SUPPORT_SUFFIX_RE, '');
  let gem = findGemByName(game, trimmed);
  if (category && (!gem || gem.category !== category)) {
    const exactCategoryMatch = getGemsForGame(game).find(
      candidate => candidate.category === category && (
        candidate.name.en.trim().toLowerCase() === lower
        || candidate.name.en.trim().toLowerCase().replace(SUPPORT_SUFFIX_RE, '') === strippedEn
      ),
    );
    if (exactCategoryMatch) gem = exactCategoryMatch;
  }
  if (!gem && game === 'poe2') {
    const itemTriggered = findPoe2ItemTriggeredSkill(trimmed);
    if (itemTriggered && (!category || itemTriggered.category === category)) {
      gem = itemTriggered;
    }
  }
  if (!gem) return undefined;
  const zhTw = gem.name.zhTw?.trim();
  const zh = gem.name.zh?.trim();
  if (locale === 'zh-TW') {
    if (zhTw && HAS_CJK_CHAR_RE.test(zhTw)) return zhTw;
    if (zh && HAS_CJK_CHAR_RE.test(zh)) return toTraditionalZh(zh);
    return undefined;
  }
  return zh && HAS_CJK_CHAR_RE.test(zh) ? zh : undefined;
}

registerGemNameLookup('poe1', (name, locale, category) => lookupLocalizedGemName('poe1', name, locale, category));
registerGemNameLookup('poe2', (name, locale, category) => lookupLocalizedGemName('poe2', name, locale, category));

export interface PobGemRef {
  gemId?: string;
  nameSpec?: string;
  skillId?: string;
  variantId?: string;
}

/**
 * Resolves a PoB XML `<Gem>` reference (`skillId`, `variantId`, `nameSpec`, `gemId`) to a
 * registered `GemDefinition`. Prioritizes `skillId` / `variantId` and exact `nameSpec` over
 * `gemId`, because PoB Transfigured Gems carry the base gem's `Metadata/Items/Gems/...` path
 * in `gemId` while identifying the transfigured variant via `skillId`, `variantId`, and `nameSpec`.
 */
export function resolveGemFromPobRef(game: GameId, ref: PobGemRef): GemDefinition | undefined {
  const { gemId: rawGemId, nameSpec: rawNameSpec, skillId: rawSkillId, variantId: rawVariantId } = ref;
  const index = getGemLookupIndex(game);

  // 1. Prioritize explicit skillId / variantId (exact ID / altIds lookup).
  //    If variantId + nameSpec both agree on a specific gem whose display name differs from
  //    a stripped-ID collision on skillId (e.g. Hexblast has skillId="DoomBlast", variantId="Hexblast",
  //    nameSpec="Hexblast" vs Impending Doom's "Doom Blast"), prefer the variantId match.
  if (rawVariantId && rawNameSpec) {
    const byVariant = getGemById(game, rawVariantId);
    if (
      byVariant &&
      byVariant.name.en.toLowerCase().trim() === rawNameSpec.toLowerCase().trim()
    ) {
      return byVariant;
    }
  }
  if (rawSkillId) {
    const bySkill = getGemById(game, rawSkillId);
    if (bySkill) {
      if (rawNameSpec) {
        const byExactName = index.byExactNameLower.get(rawNameSpec.toLowerCase().trim());
        if (
          byExactName &&
          byExactName.id !== bySkill.id &&
          byExactName.altIds?.some((a) => a.toLowerCase() === rawSkillId.toLowerCase().trim())
        ) {
          return byExactName;
        }
      }
      return bySkill;
    }
  }
  if (rawVariantId) {
    const byVariant = getGemById(game, rawVariantId);
    if (byVariant) return byVariant;
  }

  // 2. Preserve gem.id and metadata alias round-trips when skillId/variantId are absent
  //    (buildToPobXml strips " Support" from nameSpec, e.g. Barrage Support -> "Barrage").
  //    If nameSpec names a different, more specific gem (e.g. "Heavy Strike of Trarthus"),
  //    let step 3 resolve nameSpec instead of returning a base gem.
  if (!rawSkillId && !rawVariantId && rawGemId) {
    const identityMatch = getGemById(game, rawGemId);
    if (identityMatch) {
      const normalizedNameSpec = (rawNameSpec ?? '').toLowerCase().trim();
      if (
        !rawNameSpec ||
        normalizeGemBaseName(identityMatch.name.en) === normalizeGemBaseName(rawNameSpec) ||
        identityMatch.name.zh.toLowerCase().trim() === normalizedNameSpec ||
        (identityMatch.name.zhTw && identityMatch.name.zhTw.toLowerCase().trim() === normalizedNameSpec)
      ) {
        return identityMatch;
      }
    }
  }

  // 3. Exact normalized English / Chinese nameSpec lookup (with " Support" suffix fallback).
  if (rawNameSpec) {
    const byName = findGemByName(game, rawNameSpec);
    if (byName) return byName;
    if (game === 'poe2') {
      if (/^(?:companion|伴侣|同伴|伙伴|召唤同伴)\s*[：:]/i.test(rawNameSpec)) {
        const companionGem = getGemById(game, 'poe2_summonbeast');
        if (companionGem) return companionGem;
      } else if (/^(?:spectre|幽魂|束缚幽魂|灵体|束缚灵体)\s*[：:]/i.test(rawNameSpec)) {
        const spectreGem = getGemById(game, 'poe2_summonspectre');
        if (spectreGem) return spectreGem;
      }
    }
  }

  // 4. Check skillId / variantId against name index if they did not match as IDs.
  if (rawSkillId) {
    const bySkillName = findGemByName(game, rawSkillId);
    if (bySkillName) return bySkillName;
  }
  if (rawVariantId) {
    const byVariantName = findGemByName(game, rawVariantId);
    if (byVariantName) return byVariantName;
  }

  // 5. Fallback to gemId only if skillId / variantId / nameSpec did not match a more specific gem.
  if (rawGemId) {
    const byGem = getGemById(game, rawGemId) ?? findGemByName(game, rawGemId);
    if (byGem) return byGem;
  }

  // 6. Last-resort fuzzy fallback (preferring the longest matching whole-word English gem name,
  //    guarded against active/support category cross-contamination and Roman numeral tier collisions).
  const refHints = `${rawSkillId ?? ''} ${rawVariantId ?? ''} ${rawGemId ?? ''}`;
  const hintExpectsSupport = /\bsupport|supportgem|supportplayer/i.test(refHints);
  const hintExpectsActive =
    !hintExpectsSupport &&
    /(?:^|\b|\/)(?:skillgem|meta[a-z]+player|caston[a-z]+)/i.test(refHints);
  const romanTierRe = /\b(i|ii|iii|iv|v)\s*$/i;
  const gems = getGemsForGame(game);
  const candidates = [rawNameSpec, rawSkillId, rawVariantId, rawGemId]
    .filter((s): s is string => Boolean(s))
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean);

  for (const needle of candidates) {
    const needleRoman = needle.match(romanTierRe)?.[1];
    let bestMatch: GemDefinition | undefined;
    let bestLen = -1;
    for (const g of gems) {
      if (hintExpectsSupport && g.category !== 'support') continue;
      if (hintExpectsActive && g.category === 'support') continue;
      const enLower = g.name.en.toLowerCase();
      if (!enLower) continue;
      const enBase = enLower.replace(SUPPORT_SUFFIX_RE, '');
      if (enBase === needle) {
        if (enLower.length > bestLen) {
          bestLen = enLower.length;
          bestMatch = g;
        }
        continue;
      }
      // Never match a Roman-tiered gem (e.g. "Ricochet II") against a different tier ("Ricochet III")
      const gemRoman = enBase.match(romanTierRe)?.[1];
      if (needleRoman && gemRoman && needleRoman !== gemRoman) continue;
      // Avoid short single-word support hijacks (e.g. "Cast on Shock" -> "Shock", "Cast on Freeze" -> "Freeze")
      if (g.category === 'support' && !enLower.includes(' ') && /^cast\s+on\b/i.test(needle)) {
        continue;
      }
      const escaped = enLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wholeWordRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
      if (wholeWordRe.test(needle)) {
        if (enLower.length > bestLen) {
          bestLen = enLower.length;
          bestMatch = g;
        }
      }
    }
    if (bestMatch) return bestMatch;
  }
  return undefined;
}

export interface Poe1SpectreProfile {
  /** Upstream PoB1 `Data/Spectres.lua` monster metadata ID. */
  readonly id: string;
  /** Display name (e.g. `Forged Frostbearer`, `Perfect Pain Artist`). */
  readonly name: string;
  /** Monster damage multiplier (`m.damage`). */
  readonly damageMult: number;
  /** Base attack time in seconds (`m.attackTime`). */
  readonly attackTime: number;
  /** Monster life multiplier (`m.life`). */
  readonly lifeMult: number;
  /** Primary upstream skill IDs from `m.skillList`. */
  readonly skillList: readonly string[];
}

/**
 * Upstream PoB1 3.30 `Data/Spectres.lua` profiles for meta & corpus Raise Spectre monsters.
 * Enables `engine.ts` to hydrate `skillMinion` Spectre stats & support auras cleanly.
 */
export const POE1_SPECTRE_PROFILES: Readonly<Record<string, Poe1SpectreProfile>> = Object.fromEntries(
  POE1_SPECTRE_CATALOG.map((entry) => [
    entry.id,
    {
      id: entry.id,
      name: entry.name.en,
      damageMult: entry.damageMult,
      attackTime: entry.attackTime,
      lifeMult: entry.lifeMult,
      skillList: entry.skillList ?? [],
    } satisfies Poe1SpectreProfile,
  ]),
);

const POE1_SPECTRE_BY_NAME_LOWER: ReadonlyMap<string, Poe1SpectreProfile> = new Map(
  Object.values(POE1_SPECTRE_PROFILES).map((p) => [p.name.toLowerCase(), p]),
);

/** Resolves a PoE 1 Spectre profile by metadata ID (`skillMinion`) or display name. */
export function getPoe1SpectreProfile(skillMinion?: string | null): Poe1SpectreProfile | undefined {
  if (!skillMinion) return undefined;
  const trimmed = skillMinion.trim();
  if (!trimmed) return undefined;
  const direct = POE1_SPECTRE_PROFILES[trimmed] ?? POE1_SPECTRE_BY_NAME_LOWER.get(trimmed.toLowerCase());
  if (direct) return direct;
  const matched = findSpectreCompanionEntry('poe1', trimmed);
  return matched ? POE1_SPECTRE_PROFILES[matched.id] : undefined;
}

export interface Poe1MinionPrimarySkill {
  readonly id: string;
  readonly name: string;
  readonly castTime: number;
  readonly cooldown?: number;
  readonly isAttack?: boolean;
  readonly isSpell?: boolean;
  readonly isProjectile?: boolean;
  readonly extraProjectiles?: number;
  readonly baseEffectiveness?: number;
  readonly incrementalEffectiveness?: number;
  readonly triggerOnParentAttack?: boolean;
}

export interface Poe1MinionProfile {
  /** Upstream PoB1 `Data/Minions.lua` key. */
  readonly id: string;
  /** Display name (e.g. `Agony Crawler`, `Holy Relic`, `Chaos Golem`). */
  readonly name: string;
  /** Monster damage multiplier (`m.damage`). */
  readonly damageMult: number;
  /** Monster damage spread (`m.damageSpread`). */
  readonly damageSpread: number;
  /** Base attack time in seconds (`m.attackTime`). */
  readonly attackTime: number;
  /** Monster life multiplier (`m.life`). */
  readonly lifeMult: number;
  /** Optional weapon type (`m.weaponType1`). */
  readonly weaponType1?: string;
  /** Upstream `m.skillList`. */
  readonly skillList: readonly string[];
  /** Primary damage/trigger skill metadata from `Data/Skills/minion.lua`. */
  readonly primarySkill?: Poe1MinionPrimarySkill;
}

/**
 * Upstream PoB1 3.30 `Data/Minions.lua` + `Data/Skills/minion.lua` profiles for core summoned minions
 * (`Agony Crawler`, `Holy Relic`, `Elemental Relics`, and all 6 Golems).
 */
export const POE1_MINION_PROFILES: Readonly<Record<string, Poe1MinionProfile>> = {
  HeraldOfAgonySpiderPlated: {
    id: 'HeraldOfAgonySpiderPlated',
    name: 'Agony Crawler',
    damageMult: 1.5,
    damageSpread: 0.2,
    attackTime: 1.3,
    lifeMult: 1.5,
    weaponType1: 'One Handed Sword',
    skillList: [
      'HeraldOfAgonyMinionMortar',
      'HeraldOfAgonyMinionTailSpike',
      'HeraldOfAgonyMinionCleave',
      'Melee',
    ],
    primarySkill: {
      id: 'HeraldOfAgonyMinionTailSpike',
      name: 'Tail Spike',
      castTime: 1.3,
      isAttack: true,
      isProjectile: true,
      extraProjectiles: 4,
    },
  },
  HolyLivingRelic: {
    id: 'HolyLivingRelic',
    name: 'Holy Relic',
    damageMult: 1.0,
    damageSpread: 0,
    attackTime: 1.0,
    lifeMult: 6.0,
    skillList: ['RelicTriggeredNova', 'RelicTeleport'],
    primarySkill: {
      id: 'RelicTriggeredNova',
      name: 'Nova',
      castTime: 1.0,
      cooldown: 0.3,
      isSpell: true,
      baseEffectiveness: 1.1052,
      incrementalEffectiveness: 0.0579,
      triggerOnParentAttack: true,
    },
  },
  GuardianRelicAll: {
    id: 'GuardianRelicAll',
    name: 'All Relics',
    damageMult: 1.0,
    damageSpread: 0,
    attackTime: 1.0,
    lifeMult: 4.0,
    skillList: ['RelicTeleport', 'Anger', 'Hatred', 'Wrath'],
  },
  SummonedChaosGolem: {
    id: 'SummonedChaosGolem',
    name: 'Chaos Golem',
    damageMult: 2.9,
    damageSpread: 0.2,
    attackTime: 1.0,
    lifeMult: 6.9,
    skillList: [
      'Melee',
      'SandstormChaosElementalSummoned',
      'ChaosElementalCascadeSummoned',
      'SandstormChaosElementalSummonedEmpowered',
    ],
  },
  SummonedFlameGolem: {
    id: 'SummonedFlameGolem',
    name: 'Flame Golem',
    damageMult: 1.5,
    damageSpread: 0.2,
    attackTime: 1.0,
    lifeMult: 5.82,
    skillList: [
      'FireElementalFlameRedSummoned',
      'FireElementalConeSummoned',
      'FireElementalMortarSummoned',
      'FireElementalMeteorSummoned',
    ],
  },
  SummonedCarrionGolem: {
    id: 'SummonedCarrionGolem',
    name: 'Carrion Golem',
    damageMult: 0.6,
    damageSpread: 0.2,
    attackTime: 0.9,
    lifeMult: 5.82,
    skillList: [
      'BoneGolemMultiAttack',
      'BoneGolemCascade',
      'BoneGolemLeapSlam',
      'EGBoneGolemConsumeCorpse',
      'BoneGolemCascadeEmpowered',
    ],
  },
  SummonedStoneGolem: {
    id: 'SummonedStoneGolem',
    name: 'Stone Golem',
    damageMult: 2.7,
    damageSpread: 0.2,
    attackTime: 1.0,
    lifeMult: 7.25,
    weaponType1: 'One Handed Sword',
    skillList: ['Melee', 'RockGolemSlam', 'RockGolemMinionWhirlingBlades'],
  },
  SummonedIceGolem: {
    id: 'SummonedIceGolem',
    name: 'Ice Golem',
    damageMult: 3.06,
    damageSpread: 0.2,
    attackTime: 0.85,
    lifeMult: 5.82,
    skillList: [
      'Melee',
      'IceElementalIceCyclone',
      'IceElementalSpearSummoned',
      'IceElementalSpearSummonedDeathNova',
      'DeathExplodeIceElementalSummoned',
    ],
  },
  SummonedLightningGolem: {
    id: 'SummonedLightningGolem',
    name: 'Lightning Golem',
    damageMult: 1.5,
    damageSpread: 0.2,
    attackTime: 1.17,
    lifeMult: 5.82,
    skillList: [
      'LightningGolemArcSummoned',
      'LightningGolemWrath',
      'MonsterProjectileSpellLightningGolemSummoned',
    ],
  },
};

const POE1_MINION_BY_NAME_LOWER: ReadonlyMap<string, Poe1MinionProfile> = new Map(
  Object.values(POE1_MINION_PROFILES).map((p) => [p.name.toLowerCase(), p]),
);

/** Resolves a PoE 1 summoned minion profile by upstream ID (`HeraldOfAgonySpiderPlated`, etc.) or display name. */
export function getPoe1MinionProfile(minionId?: string | null): Poe1MinionProfile | undefined {
  if (!minionId) return undefined;
  const trimmed = minionId.trim();
  if (!trimmed) return undefined;
  return POE1_MINION_PROFILES[trimmed] ?? POE1_MINION_BY_NAME_LOWER.get(trimmed.toLowerCase());
}
