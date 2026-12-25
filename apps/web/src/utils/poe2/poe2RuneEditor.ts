import { formatItemToPobText } from '@webpob/codec';
import type { CraftedCoreItem } from '@webpob/craft';
import { convertsAugmentsToJewel, getPoe2ItemSockets, uniqueSocketLayout } from './poe2ItemSockets';
import { isOffHandWeaponSlot, isMainHandWeaponSlot } from '@webpob/core';
import type { EquipmentSlotId, Item, Locale, Poe2RunesDataset } from '@webpob/core';
import { getBaseItemStats, getLocaleOverlay, getLocalizedBaseName, getLocalizedUniqueName, lookupPoe2LegacyRuneName, POE2_RUNE_ZH_CN_NAMES, lookupUniqueNameZh, getPoe2RunesData, resolvePoe2RuneNameToEn } from '@webpob/data';
import { localizeStatLine, normalizeStatLineToPoe2En, toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';

export type Poe2RuneCategory = 'weapon' | 'caster' | 'sceptre' | 'armour';
export type Poe2RuneKind = 'Rune' | 'SoulCore' | 'Idol' | 'AbyssalEye' | 'CongealedMist';

export interface DatasetRuneSubEntry {
  type?: string;
  localMod?: boolean;
  isLocalBaked?: boolean;
  lines?: string[];
  bonded?: string[];
  limit?: number;
  levelReq?: number;
}

export interface Poe2RuneCandidate {
  name: string;
  nameZh: string;
  nameZhTw: string;
  kind: Poe2RuneKind;
  slotKey: string;
  lines: string[];
  bonded: string[];
  isLocalBaked: boolean;
  limit?: number;
  levelReq?: number;
}

const SOCKETABLE_BASE_SLOTS = new Set<string>([
  'Weapon 1',
  'Weapon 2',
  'Weapon 1 Swap',
  'Weapon 2 Swap',
  'Weapon 1 Set 3',
  'Weapon 2 Set 3',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
]);

/** Minimal built-in fallback used only before `/data/poe2-runes.json` finishes loading. */
const FALLBACK_POE2_RUNES: Readonly<Record<string, Record<string, DatasetRuneSubEntry>>> = {
  "Desert Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+14% to Fire Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 14% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 14% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 7 to 11 Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 15},
  },
  "Greater Desert Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+18% to Fire Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 16% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 16% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 13 to 16 Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 30},
  },
  "Glacial Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+14% to Cold Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 14% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 14% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 6 to 10 Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 15},
  },
  "Greater Glacial Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+18% to Cold Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 16% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 16% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 9 to 15 Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 30},
  },
  "Storm Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+14% to Lightning Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 14% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 14% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 1 to 20 Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 15},
  },
  "Greater Storm Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+18% to Lightning Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 16% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 16% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 1 to 30 Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 30},
  },
  "Iron Rune": {
    "armour": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["16% increased Armour, Evasion and Energy Shield"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["40% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["40% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["16% increased Physical Damage"], "bonded": ["20% increased effect of Fully Broken Armour"], "levelReq": 15},
  },
  "Greater Iron Rune": {
    "armour": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["18% increased Armour, Evasion and Energy Shield"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["50% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["50% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["18% increased Physical Damage"], "bonded": ["20% increased effect of Fully Broken Armour"], "levelReq": 30},
  },
  "Perfect Iron Rune": {
    "armour": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["20% increased Armour, Evasion and Energy Shield"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["60% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["60% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["20% increased Physical Damage"], "bonded": ["20% increased effect of Fully Broken Armour"], "levelReq": 50},
  },
  "Body Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+60 to maximum Life"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+45 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+45 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 6% of Physical Damage as Life"], "bonded": ["5% increased maximum Life"], "levelReq": 15},
  },
  "Greater Body Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+75 to maximum Life"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+60 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+60 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 7% of Physical Damage as Life"], "bonded": ["5% increased maximum Life"], "levelReq": 30},
  },
  "Mind Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+30 to maximum Mana"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+60 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+60 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 6% of Physical Damage as Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 15},
  },
  "Greater Mind Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+40 to maximum Mana"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+75 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+75 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 7% of Physical Damage as Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 30},
  },
  "Soul Core of Tacati": {
    "armour": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["+13% to Chaos Resistance"], "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["25% increased Magnitude of Poison you inflict"], "levelReq": 0},
  },
  "Soul Core of Citaqualotl": {
    "armour": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["+6% to all Elemental Resistances"], "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["40% increased Elemental Damage with Attacks"], "levelReq": 0},
  },
  "Soul Core of Jiquani": {
    "body armour": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["5% increased maximum Life"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Recover 5% of maximum Life on Kill"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Zalatl": {
    "helmet": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["5% increased maximum Mana"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Recover 4% of maximum Mana on Kill"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Azcapa": {
    "gloves": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["10% increased Quantity of Gold Dropped by Slain Enemies"], "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["+15 to Spirit"], "levelReq": 0},
  },
  "Soul Core of Topotante": {
    "boots": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["25% reduced Effect of Non-Damaging Ailments on you"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": true, "isLocalBaked": false, "lines": ["Attacks with this Weapon Penetrate 25% Elemental Resistances"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Quipolatl": {
    "boots": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["15% reduced Slowing Potency of Debuffs on You"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": true, "isLocalBaked": true, "lines": ["5% increased Attack Speed"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Ticaba": {
    "body armour": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Hits against you have 50% reduced Critical Damage Bonus"], "limit": 1, "levelReq": 0},
    "buckler": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Hits against you have 50% reduced Critical Damage Bonus"], "limit": 1, "levelReq": 0},
    "targe": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Hits against you have 50% reduced Critical Damage Bonus"], "limit": 1, "levelReq": 0},
    "crest shield": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Hits against you have 50% reduced Critical Damage Bonus"], "limit": 1, "levelReq": 0},
    "tower shield": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["Hits against you have 50% reduced Critical Damage Bonus"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": true, "isLocalBaked": false, "lines": ["+5% to Critical Damage Bonus"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Puhuarte": {
    "gloves": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["+2% to Maximum Fire Resistance"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["40% increased Ignite Magnitude"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Tzamoto": {
    "helmet": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["+2% to Maximum Cold Resistance"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["60% increased Freeze Buildup"], "limit": 1, "levelReq": 0},
  },
  "Soul Core of Xopec": {
    "boots": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["+2% to Maximum Lightning Resistance"], "limit": 1, "levelReq": 0},
    "weapon": {"type": "SoulCore", "localMod": false, "isLocalBaked": false, "lines": ["25% increased Magnitude of Shock you inflict"], "limit": 1, "levelReq": 0},
  },
  "Lesser Desert Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+10% to Fire Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 12% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 12% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 4 to 6 Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 0},
  },
  "Lesser Glacial Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+10% to Cold Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 12% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 12% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 3 to 5 Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 0},
  },
  "Lesser Storm Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+10% to Lightning Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 12% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 12% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 1 to 10 Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 0},
  },
  "Lesser Iron Rune": {
    "armour": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["14% increased Armour, Evasion and Energy Shield"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["25% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["25% increased Spell Damage"], "bonded": ["15% increased Immobilisation Buildup"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["14% increased Physical Damage"], "bonded": ["20% increased effect of Fully Broken Armour"], "levelReq": 0},
  },
  "Lesser Body Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+30 to maximum Life"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+30 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+30 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 5% of Physical Damage as Life"], "bonded": ["5% increased maximum Life"], "levelReq": 0},
  },
  "Lesser Mind Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+20 to maximum Mana"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+45 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+45 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 5% of Physical Damage as Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 0},
  },
  "Lesser Stone Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+50 to Stun and Ailment Threshold"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 0},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 10% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 0},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 10% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 0},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Causes 20% increased Stun Buildup"], "bonded": ["40% increased Damage against Immobilised Enemies"], "levelReq": 0},
  },
  "Greater Stone Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+110 to Stun and Ailment Threshold"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 30},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 14% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 30},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 14% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 30},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Causes 40% increased Stun Buildup"], "bonded": ["40% increased Damage against Immobilised Enemies"], "levelReq": 30},
  },
  "Perfect Body Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+90 to maximum Life"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+75 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+75 to maximum Energy Shield"], "bonded": ["5% increased maximum Life"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 8% of Physical Damage as Life"], "bonded": ["5% increased maximum Life"], "levelReq": 50},
  },
  "Perfect Desert Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+22% to Fire Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 18% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 18% of Damage as Extra Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 17 to 20 Fire Damage"], "bonded": ["30% increased Ignite Magnitude"], "levelReq": 50},
  },
  "Perfect Glacial Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+22% to Cold Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 18% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 18% of Damage as Extra Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 16 to 20 Cold Damage"], "bonded": ["30% increased Freeze Buildup"], "levelReq": 50},
  },
  "Perfect Mind Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+50 to maximum Mana"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+90 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+90 to maximum Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Leeches 8% of Physical Damage as Mana"], "bonded": ["5% increased maximum Mana"], "levelReq": 50},
  },
  "Perfect Stone Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+140 to Stun and Ailment Threshold"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 16% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 16% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Causes 50% increased Stun Buildup"], "bonded": ["40% increased Damage against Immobilised Enemies"], "levelReq": 50},
  },
  "Perfect Storm Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+22% to Lightning Resistance"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 50},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 18% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 50},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Gain 18% of Damage as Extra Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 50},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": true, "lines": ["Adds 1 to 40 Lightning Damage"], "bonded": ["30% increased Magnitude of Shock you inflict"], "levelReq": 50},
  },
  "Stone Rune": {
    "armour": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["+80 to Stun and Ailment Threshold"], "bonded": ["+20 to maximum Life", "+20 to maximum Mana"], "levelReq": 15},
    "staff": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 12% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 15},
    "wand": {"type": "Rune", "localMod": false, "isLocalBaked": false, "lines": ["Add 12% of maximum Energy Shield to your Stun Threshold"], "bonded": ["30% increased Immobilisation Buildup"], "levelReq": 15},
    "weapon": {"type": "Rune", "localMod": true, "isLocalBaked": false, "lines": ["Causes 30% increased Stun Buildup"], "bonded": ["40% increased Damage against Immobilised Enemies"], "levelReq": 15},
  },
};

const BASE_RUNE_ZH: Readonly<Record<string, string>> = {
  'Desert Rune': '沙漠符文',
  'Glacial Rune': '冰川符文',
  'Storm Rune': '风暴符文',
  'Iron Rune': '钢铁符文',
  'Body Rune': '身躯符文',
  'Mind Rune': '心智符文',
  'Rebirth Rune': '重生符文',
  'Inspiration Rune': '启迪符文',
  'Stone Rune': '岩石符文',
  'Vision Rune': '视野符文',
  'Robust Rune': '强健符文',
  'Adept Rune': '灵巧符文',
  'Resolve Rune': '意志符文',
  'Tempered Rune': '淬火符文',
  'Charging Rune': '充能符文',
  'Ward Rune': '结界符文',
  'Masterwork Rune': '匠作符文',
};

const SOUL_CORE_GOD_ZH: Readonly<Record<string, string>> = {
  Tacati: '塔卡提',
  Citaqualotl: '希特克拉多',
  Jiquani: '吉卡尼',
  Zalatl: '萨拉特尔',
  Azcapa: '阿兹卡帕',
  Topotante: '托波坦特',
  Quipolatl: '基波拉特尔',
  Ticaba: '提卡巴',
  Atmohua: '阿特莫华',
  Cholotl: '乔洛特尔',
  Zantipi: '赞提皮',
  Opiloti: '奥皮洛提',
  Puhuarte: '普华特',
  Tzamoto: '扎莫托',
  Xopec: '索佩克',
  Vizoma: '维佐玛',
  Atziri: '阿兹里',
  Guatelitzi: '瓜特利兹',
  Estazunti: '埃斯塔尊提',
  Hayoxi: '哈约西',
  Uromoti: '乌罗莫提',
  Xipocado: '希波卡多',
};

const RUNE_THEME_ZH: Readonly<Record<string, string>> = {
  Alacrity: '迅捷',
  Leadership: '统御',
  Nobility: '贵族',
  Tithing: '什一税',
  Archery: '箭术',
  Cruelty: '残酷',
  Recovery: '复苏',
  Warding: '护佑',
  Grace: '优雅',
  'the Chase': '追猎',
  'the Hunt': '狩猎',
  Agony: '苦痛',
  Draining: '汲取',
  Spinning: '织网',
  Wisdom: '智慧',
  Winter: '凛冬',
  Accumulation: '积蓄',
  Acrobatics: '杂技',
  Confrontation: '对峙',
  Consistency: '恒定',
  Culmination: '巅峰',
  Foundations: '根基',
  Reach: '延伸',
  Renown: '声望',
  'Vital Flame': '生机之焰',
  Vitality: '活力',
  'the Blossom': '盛放',
  'the Prism': '棱镜',
  Erosion: '侵蚀',
  Memory: '追忆',
  'the Sky': '苍穹',
  Wildness: '野性',
  Mastery: '专精',
  Spring: '春意',
  Summer: '盛夏',
  Claws: '利爪',
  Willpower: '意志',
  Animosity: '敌意',
  Control: '掌控',
  Decay: '腐朽',
  Detonation: '引爆',
  Discovery: '探索',
  Dueling: '决斗',
  Prowess: '勇武',
  Retaliation: '反击',
  Shattering: '碎裂',
  Splinters: '裂片',
  Witchcraft: '巫术',
  'the Horde': '魔军',
  'the Titan': '泰坦',
  Retreat: '隐退',
  Devotion: '奉献',
  Inoculation: '免疫',
  War: '战争',
  Foulness: '污秽',
  Convalescence: '疗愈',
  Endurance: '耐力',
  Heatproofing: '耐热',
  Abundance: '丰饶',
  Automation: '自动',
  Malediction: '诅咒',
  Munitions: '弹药',
  Quaking: '震颤',
  Radiance: '光辉',
  Rallying: '集结',
  Rippling: '涟漪',
  Severing: '斩断',
  Snares: '陷阱',
  Squalls: '狂风',
  Targeting: '锁定',
  Thundering: '雷鸣',
  Assault: '突袭',
  Flow: '流转',
  Affliction: '折磨',
  Dampening: '抑魔',
  Ferocity: '凶猛',
  Attenuation: '衰减',
  Dominion: '支配',
  Power: '威能',
  Insulation: '绝缘',
  Annihilation: '湮灭',
  Armature: '护甲',
  Bodyguards: '护卫',
  Courage: '勇气',
  Desperation: '绝境',
  Disintegration: '瓦解',
  Equinox: '昼夜平分',
  Glancing: '偏斜',
  Heart: '心核',
  Hollowing: '空洞',
  Nourishment: '滋养',
  Obsession: '执念',
  Protection: '庇护',
  Reinforcement: '加固',
  Salvaging: '回收',
  Stability: '稳固',
  Symbiosis: '共生',
};

const IDOL_ANIMAL_ZH: Readonly<Record<string, string>> = {
  Bear: '巨熊',
  Boar: '野猪',
  Cat: '灵猫',
  Fox: '灵狐',
  Hawk: '猎鹰',
  Owl: '枭兽',
  Ox: '蛮牛',
  Panther: '黑豹',
  Primate: '灵猿',
  Rabbit: '玉兔',
  Snake: '毒蛇',
  Stag: '雄鹿',
  Stoat: '白鼬',
  Wolf: '霜狼',
};

const SPECIAL_AUGMENT_ZH: Readonly<Record<string, string>> = {
  "Amanamu's Gaze": '阿曼纳姆的凝视',
  "Kurgal's Gaze": '库尔加的凝视',
  "Tecrod's Gaze": '泰克罗德的凝视',
  "Ulaman's Gaze": '乌拉曼的凝视',
  "Aldur's Legacy": '奥尔杜尔的传承',
  'Betrayal of Aldur': '奥尔杜尔的背叛',
  'Breath of Aldur': '奥尔杜尔之息',
  'Ire of Aldur': '奥尔杜尔之怒',
  'Passion of Aldur': '奥尔杜尔的狂热',
  "Astrid's Creativity": '阿斯特丽德的巧思',
  "Cadigan's Epiphany": '卡迪甘的顿悟',
  'Carved Cunning': '雕琢诡计神像',
  'Carved Majesty': '雕琢威严神像',
  'Carved Mischief': '雕琢顽劣神像',
  'Carved Tenacity': '雕琢坚韧神像',
  'Emergent Instinct': '涌现本能符文',
  'Emergent Possibility': '涌现可能符文',
  'Emergent Protection': '涌现守护符文',
  'Emergent Vigour': '涌现活力符文',
  "Farrul's Rune of Grace": '法瑞尔的优雅符文',
  "Farrul's Rune of the Chase": '法瑞尔的追猎符文',
  "Farrul's Rune of the Hunt": '法瑞尔的狩猎符文',
  "Fenumus' Rune of Agony": '费努姆斯的苦痛符文',
  "Fenumus' Rune of Draining": '费努姆斯的汲取符文',
  "Fenumus' Rune of Spinning": '费努姆斯的织网符文',
  "Craiceann's Rune of Recovery": '克雷西恩的复苏符文',
  "Craiceann's Rune of Warding": '克雷西恩的护佑符文',
  "Saqawal's Rune of Erosion": '萨卡瓦尔的侵蚀符文',
  "Saqawal's Rune of Memory": '萨卡瓦尔的追忆符文',
  "Saqawal's Rune of the Sky": '萨卡瓦尔的苍穹符文',
  "Countess Seske's Rune of Archery": '塞斯克女伯爵的箭术符文',
  "Courtesan Mannan's Rune of Cruelty": '曼南的残酷符文',
  "Hedgewitch Assandra's Rune of Wisdom": '阿桑德拉的智慧符文',
  "Lady Hestra's Rune of Winter": '赫斯特拉夫人的凛冬符文',
  "The Greatwolf's Rune of Claws": '巨狼的利爪符文',
  "The Greatwolf's Rune of Willpower": '巨狼的意志符文',
  "Thane Girt's Rune of Wildness": '吉尔特的野性符文',
  "Thane Grannell's Rune of Mastery": '格兰内尔的专精符文',
  "Thane Leld's Rune of Spring": '莱尔德的春意符文',
  "Thane Myrk's Rune of Summer": '米尔克的盛夏符文',
  "Katla's Gloom": '卡特拉的阴霾',
  "Kolr's Hunt": '科尔的狩猎',
  "Medved's Tending": '梅德韦德的照料',
  'Raven-Touched Shard': '鸦触碎片',
  "Serle's Triumph": '瑟尔的凯旋',
  "Thrud's Might": '斯鲁德之力',
  "Uhtred's Sidereus": '乌特雷德的星芒',
  "Vorana's Carnage": '沃拉娜的屠戮',
  'Rune of Liberation': '崇敬解放符文',
  'Ancient Rune of Extraction': '远古榨取符文',
  'Ancient Rune of Blades': '远古刀刃符文',
  'Ancient Rune of Mechanism': '远古机关符文',
  'Legacy of Horns of Brynden': '传承·宾登之角',
  'Legacy of Mjölner': '传承·沉默之雷',
  'Legacy of Eyes of the Runefather': '传承·符文之父的视界',
  "Legacy of Winter's Bite": '传承·寒冬啮蚀',
  'Legacy of Shiversting': '传承·寒光剑',
  'Legacy of Greentusk': '传承·绿獠牙',
  'Legacy of Bluetongue': '传承·蓝舌',
  'Legacy of Redbeak': '传承·赤红短刃',
  'Legacy of Aegis Aurora': '传承·幻芒圣盾',
  'Legacy of The Fallen Formation': '传承·陨落之形',
  "Legacy of Seske's Spoon": '传承·瑟丝可的汤匙',
  "Legacy of Ervig's Cane": '传承·厄维格之杖',
  'Legacy of Gatecrasher': '传承·破门者',
};

const SPECIAL_AUGMENT_ZH_TW: Readonly<Record<string, string>> = {
  "Bat Idol": "蝙蝠魔偶",
  "Legacy of Horns of Brynden": "傳承．賓登之角",
  "Legacy of Mjölner": "傳承．沉默之雷",
  "Legacy of Eyes of the Runefather": "傳承．符文之父的視界",
  "Legacy of Winter's Bite": "傳承．寒冬嚙蝕",
  "Legacy of Shiversting": "傳承．寒光劍",
  "Legacy of Greentusk": "傳承．綠獠牙",
  "Legacy of Bluetongue": "傳承．藍舌",
  "Legacy of Redbeak": "傳承．赤紅短刃",
  "Legacy of Aegis Aurora": "傳承．幻芒聖盾",
  "Legacy of The Fallen Formation": "傳承．殞落之形",
  "Legacy of Seske's Spoon": "傳承．瑟絲可的湯匙",
  "Legacy of Ervig's Cane": "傳承．厄維格之杖",
  "Legacy of Gatecrasher": "傳承．破門者"
};

function normalizeLegacySpelling(name: string): string {
  return name.replace(/\bMjolner\b/gi, 'Mjölner').replace(/\bHorns of Bynden\b/gi, 'Horns of Brynden');
}

function legacySpellings(name: string): string[] {
  const canonical = normalizeLegacySpelling(name);
  return [...new Set([name, canonical, canonical.replace('Mjölner', 'Mjolner').replace('Horns of Brynden', 'Horns of Bynden')])];
}

function officialLegacyTwName(name: string): string | undefined {
  return legacySpellings(name).map(alias => getLocalizedBaseName(alias, 'zh-TW', 'poe2'))
    .find(value => /[\u3400-\u9fff]/.test(value));
}

function legacyUniqueNames(name: string, locale: Locale): string[] {
  if (!name.startsWith('Legacy of ')) return [];
  return legacySpellings(name.slice('Legacy of '.length)).flatMap(alias =>
    (['poe2', 'poe1'] as const).map(game => locale === 'zh-CN'
      ? lookupUniqueNameZh(alias, game) ?? getLocalizedUniqueName(alias, locale, game)
      : getLocalizedUniqueName(alias, locale, game)));
}

function toLegacyZhCnRuneName(canonical: string): string {
  canonical = normalizeLegacySpelling(canonical);
  const exact = SPECIAL_AUGMENT_ZH[canonical] ?? BASE_RUNE_ZH[canonical];
  if (exact) return exact;

  if (canonical.startsWith('Legacy of ')) {
    const staticLabel = lookupPoe2LegacyRuneName(canonical, 'zh-CN');
    if (staticLabel) return staticLabel;
    const officialTw = officialLegacyTwName(canonical);
    if (officialTw) return toSimplifiedZh(officialTw).replace(/^传承[．・·]/, '传承·');
    const unique = legacyUniqueNames(canonical, 'zh-CN').find(name => /[\u3400-\u9fff]/.test(name));
    if (unique) return `传承·${unique}`;
  }

  // Tiered base runes: Lesser / Greater / Perfect <Base Rune>
  const mTier = canonical.match(/^(Lesser|Greater|Perfect)\s+(.+)$/);
  if (mTier) {
    const tierZh = mTier[1] === 'Lesser' ? '低阶' : mTier[1] === 'Greater' ? '高阶' : '完美';
    const base = BASE_RUNE_ZH[mTier[2]!];
    if (base) return `${tierZh}${base}`;
    const mOf = mTier[2]!.match(/^Rune of (.+)$/);
    if (mOf && RUNE_THEME_ZH[mOf[1]!]) {
      return `${tierZh}${RUNE_THEME_ZH[mOf[1]!]}符文`;
    }
  }

  // Standard Soul Cores: Soul Core of <God>
  const mSoulCore = canonical.match(/^Soul Core of (.+)$/);
  if (mSoulCore) {
    const godZh = SOUL_CORE_GOD_ZH[mSoulCore[1]!];
    if (godZh) return `${godZh}的灵魂核心`;
  }

  // Named Soul Core of <Theme>
  const mNamedCore = canonical.match(/^([A-Za-z]+)'s Soul Core of (.+)$/);
  if (mNamedCore) {
    const godZh = SOUL_CORE_GOD_ZH[mNamedCore[1]!] ?? mNamedCore[1]!;
    const themeZh = RUNE_THEME_ZH[mNamedCore[2]!] ?? mNamedCore[2]!;
    return `${godZh}的${themeZh}灵魂核心`;
  }

  // <God>'s Thesis
  const mThesis = canonical.match(/^([A-Za-z]+)'s Thesis$/);
  if (mThesis) {
    const godZh = SOUL_CORE_GOD_ZH[mThesis[1]!] ?? mThesis[1]!;
    return `${godZh}的论纲`;
  }

  // Ancient Rune of / Warding Rune of / Rune of <Theme>
  const mPrefixRune = canonical.match(/^(Ancient |Warding )?Rune of (.+)$/);
  if (mPrefixRune) {
    const prefixZh =
      mPrefixRune[1]?.trim() === 'Ancient'
        ? '远古'
        : mPrefixRune[1]?.trim() === 'Warding'
          ? '结界'
          : '';
    const themeZh = RUNE_THEME_ZH[mPrefixRune[2]!];
    if (themeZh) return `${prefixZh}${themeZh}符文`;
  }

  // Animal Idols: <Animal> Idol
  const mAnimalIdol = canonical.match(/^([A-Za-z]+) Idol$/);
  if (mAnimalIdol && IDOL_ANIMAL_ZH[mAnimalIdol[1]!]) {
    return `${IDOL_ANIMAL_ZH[mAnimalIdol[1]!]}神像`;
  }

  // Idol of <Name>
  const mIdolOf = canonical.match(/^Idol of (.+)$/);
  if (mIdolOf) {
    const idolMap: Record<string, string> = {
      Alira: '阿莉亚',
      Eeshta: '伊什塔',
      Egrin: '埃格林',
      Eramir: '艾米尔',
      Greust: '格鲁斯特',
      Grold: '格罗德',
      Kraityn: '克雷顿',
      Maxarius: '马克萨里乌斯',
      Oak: '欧克',
      Ralakesh: '拉克斯',
      Silk: '西尔克',
      Sirrius: '西里乌斯',
      Thruldana: '瑟尔达纳',
      Yeena: '伊娜',
      'the Martyr': '殉道者',
      'the Pharisee': '法利赛人',
      'the Sycophant': '谄媚者',
    };
    const targetZh = idolMap[mIdolOf[1]!];
    if (targetZh) return `${targetZh}神像`;
  }

  // Legacy of <Unique>
  const mLegacy = canonical.match(/^Legacy of (.+)$/);
  if (mLegacy) {
    return `传承符文：${mLegacy[1]!}`;
  }

  return canonical;
}

function toZhCnRuneName(canonical: string): string {
  const name = normalizeLegacySpelling(canonical);
  return Object.hasOwn(POE2_RUNE_ZH_CN_NAMES, name)
    ? POE2_RUNE_ZH_CN_NAMES[name]!
    : toLegacyZhCnRuneName(canonical);
}

export function getLocalizedPoe2RuneName(runeName: string, locale: Locale): string {
  const canonicalName = resolveCanonicalPoe2RuneName(runeName);
  if (locale === 'en') return canonicalName;
  const zhCn = toZhCnRuneName(canonicalName);
  if (locale === 'zh-TW') {
    const uniqueTw = legacyUniqueNames(canonicalName, 'zh-TW').find(name => /[\u3400-\u9fff]/.test(name));
    const legacyZh = toLegacyZhCnRuneName(canonicalName);
    const fallbackZh = /[\u3400-\u9fff]/.test(legacyZh) ? legacyZh : zhCn;
    return officialLegacyTwName(canonicalName)
      ?? lookupPoe2LegacyRuneName(canonicalName, 'zh-TW')
      ?? SPECIAL_AUGMENT_ZH_TW[normalizeLegacySpelling(canonicalName)]
      ?? (uniqueTw ? `傳承．${uniqueTw}` : undefined)
      ?? toTraditionalZh(fallbackZh).replace(/远/g, '遠');
  }
  return zhCn;
}

export function getPoe2RuneKindLabel(kind: Poe2RuneKind, locale: Locale): string {
  if (locale === 'en') {
    if (kind === 'SoulCore') return 'Soul Core';
    if (kind === 'AbyssalEye') return 'Abyssal Eye';
    if (kind === 'CongealedMist') return 'Mist';
    return kind;
  }
  const zh =
    kind === 'SoulCore'
      ? '灵魂核心'
      : kind === 'Idol'
        ? '雕像'
        : kind === 'AbyssalEye'
          ? '深渊之眼'
          : kind === 'CongealedMist'
            ? '凝雾'
            : '符文';
  return locale === 'zh-TW' ? toTraditionalZh(zh) : zh;
}

function stripTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, '').trim();
}

/** Shield tags take precedence over names and defences, including Ward-only bases. */
function resolveShieldRuneKey(
  baseName: string,
  craftTags: readonly string[] | undefined,
  armour: { armour?: number; evasion?: number; energyShield?: number } | undefined,
): string {
  if (craftTags?.includes('dex_shield') || craftTags?.includes('buckler')) return 'buckler';
  if (craftTags?.includes('str_dex_shield')) return 'targe';
  if (craftTags?.includes('str_int_shield')) return 'crest shield';
  if (craftTags?.includes('str_shield')) return 'tower shield';
  if (/\bbuckler\b/i.test(baseName)) return 'buckler';
  if (/\btarge\b/i.test(baseName)) return 'targe';
  if (/\bcrest\s+shield\b/i.test(baseName)) return 'crest shield';
  if (/\btower\s+shield\b/i.test(baseName)) return 'tower shield';
  if (armour?.evasion && !armour.armour && !armour.energyShield) return 'buckler';
  if (armour?.armour && armour.evasion) return 'targe';
  if (armour?.armour && armour.energyShield) return 'crest shield';
  return 'tower shield';
}

function extractImpersonatedRuneSlotKey(item: Item): string | null {
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = stripTags(raw);
    const m = line.match(
      /gains bonuses from Socketed (?:Items|Runes|Soul Cores) as though it (?:was|were) (?:also )?(?:a |an )?([^.\n]+)/i,
    );
    if (m) return m[1]!.trim().toLowerCase();
  }
  return null;
}

export function classifyPoe2ItemRuneCategory(
  slot: EquipmentSlotId | string,
  item: Item,
): Poe2RuneCategory {
  const impersonated = extractImpersonatedRuneSlotKey(item);
  if (impersonated) {
    if (impersonated === 'sceptre') return 'sceptre';
    if (impersonated === 'wand' || impersonated === 'staff') return 'caster';
    if (
      impersonated === 'weapon' ||
      impersonated === 'martial weapon' ||
      impersonated === 'bow' ||
      impersonated === 'crossbow' ||
      impersonated === 'quarterstaff' ||
      impersonated === 'spear' ||
      impersonated === 'talisman' ||
      impersonated === 'flail' ||
      impersonated === 'one hand mace' ||
      impersonated === 'two hand mace' ||
      impersonated === 'one hand sword' ||
      impersonated === 'two hand sword' ||
      impersonated === 'sword' ||
      impersonated === 'dagger' ||
      impersonated === 'trap'
    ) {
      return 'weapon';
    }
    return 'armour';
  }
  if (slot === 'Helmet' || slot === 'Body Armour' || slot === 'Gloves' || slot === 'Boots') {
    return 'armour';
  }
  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2', item);
  const weapon = item.weaponStats ?? catalogBase?.weapon;
  const armour = item.armourStats ?? catalogBase?.armour;
  const itemType = catalogBase?.itemType?.toLowerCase();
  if (weapon || armour || itemType) {
    if (itemType === 'sceptre') return 'sceptre';
    if (weapon?.weaponType === 'Wand' || weapon?.weaponType === 'Staff' || itemType === 'wand' || itemType === 'staff') return 'caster';
    if (weapon) return 'weapon';
    if (armour || /shield|buckler|targe|focus|quiver/.test(itemType ?? '')) return 'armour';
    if (/sword|dagger|trap|mace|spear|talisman|flail|bow|staff|axe|claw/.test(itemType ?? '')) return 'weapon';
    return 'armour';
  }
  const base = item.baseName.trim();
  if (isOffHandWeaponSlot(slot)) {
    if (item.armourStats || /\b(?:shield|buckler|targe|focus|quiver)\b/i.test(base)) {
      return 'armour';
    }
  }
  if (/\bsceptre\b/i.test(base)) return 'sceptre';
  const wt = item.weaponStats?.weaponType;
  if (
    wt === 'Wand' ||
    wt === 'Staff' ||
    /\b(?:wand|runic fork)\b/i.test(base) ||
    (/\bstaff\b|\bstaves\b/i.test(base) && !/quarterstaff/i.test(base))
  ) {
    return 'caster';
  }
  if (
    item.weaponStats ||
    /\b(?:bow|crossbow|quarterstaff|mace|hammer|maul|club|spear|sword|blade|sabre|kopis|claymore|axe|claw|dagger|flail|talisman|trap)\b/i.test(base)
  ) {
    return 'weapon';
  }
  return isMainHandWeaponSlot(slot) ? 'weapon' : 'armour';
}

export function resolvePoe2RuneCandidateKeys(
  slot: EquipmentSlotId | string,
  item: Item,
  dataset?: Poe2RunesDataset | null,
): string[] {
  const slotCategory = classifyPoe2ItemRuneCategory(slot, item);
  const keys: string[] = [];
  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2', item);
  const weapon = item.weaponStats ?? catalogBase?.weapon;
  const armour = item.armourStats ?? catalogBase?.armour;
  // With metadata available, match type labels instead of guessing from the item name.
  const baseLower = (catalogBase?.itemType ?? (weapon || armour ? '' : item.baseName)).trim().toLowerCase();
  const wt = weapon?.weaponType;
  const twoHanded = weapon?.twoHanded ?? /two hand/.test(baseLower);

  const impersonated = extractImpersonatedRuneSlotKey(item);
  if (impersonated) {
    if (impersonated === 'martial weapon') {
      keys.push('weapon');
    } else if (impersonated === 'shield') {
      // Older catalogues only expose subtypes. Never leak subtype-only augments onto a generic Shield.
      const hasShield = Object.values(getRuneCatalogMap(dataset)).some(entry => entry.shield);
      return [hasShield ? 'shield' : 'tower shield', 'armour'];
    } else if (['buckler', 'targe', 'crest shield', 'tower shield'].includes(impersonated)) {
      keys.push(impersonated, 'shield');
    } else if (impersonated === 'wand' || impersonated === 'staff') {
      keys.push(impersonated, 'caster');
    } else if (impersonated === 'sceptre') {
      keys.push('sceptre', 'caster');
    } else {
      keys.push(impersonated);
    }
  }

  if (slot === 'Helmet') {
    if (!keys.includes('helmet')) keys.push('helmet');
  } else if (slot === 'Body Armour') keys.push('body armour');
  else if (slot === 'Gloves') keys.push('gloves');
  else if (slot === 'Boots') keys.push('boots');
  else if (isOffHandWeaponSlot(slot)) {
    if (/\bfocus\b/.test(baseLower)) keys.push('focus');
    else if (armour || /\b(?:shield|buckler|targe)\b/i.test(item.baseName) || /shield|buckler|targe/.test(baseLower)) {
      keys.push(resolveShieldRuneKey(item.baseName, catalogBase?.craftTags, armour), 'shield');
    }
  }

  if (/\bsceptre\b/.test(baseLower) || slotCategory === 'sceptre') {
    keys.push('sceptre', 'caster');
  } else if (wt === 'Wand' || /\b(?:wand|runic fork)\b/.test(baseLower)) {
    keys.push('wand', 'caster');
  } else if ((wt === 'Staff' || /\bstaff\b|\bstaves\b/.test(baseLower)) && !/quarterstaff/.test(baseLower)) {
    keys.push('staff', 'caster');
  } else if (wt === 'Quarterstaff' || /quarterstaff|warstaff/.test(baseLower)) {
    keys.push('quarterstaff', 'weapon');
  } else if (wt === 'Bow' || /\bbow\b/.test(baseLower)) {
    keys.push('bow', 'weapon');
  } else if (wt === 'Crossbow' || /crossbow/.test(baseLower)) {
    keys.push('crossbow', 'weapon');
  } else if (/\bspear\b/.test(baseLower)) {
    keys.push('spear', 'weapon');
  } else if (/\btalisman\b/.test(baseLower)) {
    keys.push('talisman', 'weapon');
  } else if (/\bflail\b/.test(baseLower)) {
    keys.push('flail', 'weapon');
  } else if (wt === 'Sword' || /\bsword\b|\blongsword\b|\bshortsword\b|\bgreatsword\b|\bsabre\b|\bkopis\b|\bclaymore\b|\bmachete\b|\bmontante\b/.test(baseLower)) {
    keys.push(twoHanded ? 'two hand sword' : 'one hand sword', 'sword', 'weapon');
  } else if (wt === 'Dagger' || /\bdagger\b/.test(baseLower)) {
    keys.push('dagger', 'weapon');
  } else if (wt === 'Trap' || /\btrap\b/.test(baseLower)) {
    keys.push('trap', 'weapon');
  } else if (wt === 'Mace' || /\bmace\b|\bhammer\b|\bmaul\b|\bclub\b/.test(baseLower)) {
    keys.push(twoHanded ? 'two hand mace' : 'one hand mace', 'weapon');
  } else if (slotCategory === 'caster') {
    keys.push('wand', 'caster', 'staff', 'weapon');
  } else if (slotCategory === 'weapon') {
    keys.push('weapon');
  }

  if (!keys.includes(slotCategory)) keys.push(slotCategory);
  if (slotCategory === 'armour' && !keys.includes('armour')) keys.push('armour');
  return keys;
}

export function isPoe2RuneSocketableSlot(
  slot: EquipmentSlotId | string,
  item?: Item | null,
): boolean {
  if (!item) return false;
  return getPoe2SocketLimits(slot, item).baseArtificerMax > 0 || getItemPoe2Runes(item).length > 0;
}

export function getItemPoe2Runes(item: Item | undefined | null): string[] {
  if (!item) return [];
  if (Array.isArray(item.runes) && item.runes.length > 0) {
    return item.runes.map((r) => r.trim()).filter((r) => Boolean(r) && !/^none$/i.test(r));
  }
  if (!item.rawText) return [];
  const out: string[] = [];
  const re = /^\s*(?:Rune|符文)\s*[:：]\s*(.+?)\s*$/gim;
  let m: RegExpExecArray | null;
  while ((m = re.exec(item.rawText)) !== null) {
    const name = m[1]!.trim();
    if (name && !/^none$/i.test(name)) out.push(name);
  }
  return out;
}

/** Punching is explicit. Imported sockets remain usable even above normal limits. */
export function getPoe2SocketLimits(slot: string, item: Item) {
  const runes = getItemPoe2Runes(item);
  const { catalogBase, sockets, explicitS, modAugments, jewelSocketCount } = getPoe2ItemSockets(item);
  const inherent = uniqueSocketLayout(item)?.match(/S/g)?.length;
  const impersonated = extractImpersonatedRuneSlotKey(item);
  const jewelOnly = jewelSocketCount > 0 && !explicitS && !modAugments &&
    (Boolean(sockets) || !catalogBase?.jewelSocketLimit);
  const disabled = modAugments === 0 || jewelOnly ||
    (!inherent && !modAugments && !explicitS && !impersonated && !runes.length &&
      (!SOCKETABLE_BASE_SLOTS.has(slot) || /\bquiver\b/i.test(item.baseName)));
  if (disabled) return { currentSockets: 0, maxSockets: 0, baseArtificerMax: 0, corruptedMax: 0 };
  const weapon = item.weaponStats ?? catalogBase?.weapon;
  const type = catalogBase?.itemType ?? item.baseName;
  const twoHand = weapon?.twoHanded || /\b(?:bow|crossbow|quarterstaff|warstaff|two hand|staff|staves|trap|talisman)\b/i.test(type);
  const standard = catalogBase?.jewelSocketLimit || jewelSocketCount ? 1 :
    /Exceptional/i.test(item.baseName) || catalogBase?.craftTags?.includes('exceptional') ? 3 :
    slot === 'Body Armour' || twoHand || (slot === 'Belt' && impersonated) ? 2 : 1;
  const baseArtificerMax = Math.min(6, modAugments ?? inherent ?? standard);
  const corruptedMax = Math.min(6, baseArtificerMax + (item.doubleCorrupted ? 2 : 1));
  const currentSockets = Math.max(explicitS || (modAugments ?? item.socketCount ?? baseArtificerMax), runes.length);
  const socketLimit = catalogBase?.socketLimit ?? 0;
  const maxSockets = Math.max(currentSockets, item.corrupted || item.doubleCorrupted ? corruptedMax :
    inherent ?? (socketLimit > 0 ? socketLimit : jewelSocketCount ? 1 : corruptedMax));
  return { currentSockets, maxSockets, baseArtificerMax, corruptedMax };
}

/** Compatibility projection used by existing import and rune replacement callers. */
export function getPoe2RuneSocketCapacity(slot: string, item: Item) {
  const { currentSockets, maxSockets } = getPoe2SocketLimits(slot, item);
  return { currentSockets, maxSockets };
}

export function setPoe2SocketCount(item: Item, slot: string, count: number): Item {
  const { baseArtificerMax } = getPoe2SocketLimits(slot, item);
  if (!baseArtificerMax || !Number.isInteger(count) || count < Math.max(1, getItemPoe2Runes(item).length) ||
      count > Math.min(6, baseArtificerMax + 2) || (count > baseArtificerMax && item.sanctified)) return item;
  const extra = count - baseArtificerMax;
  const { jewelSocketCount } = getPoe2ItemSockets(item);
  const updated: CraftedCoreItem = {
    ...item, craftState: undefined, corruptedImplicits: undefined,
    sockets: [...Array<string>(count).fill('S'), ...Array<string>(jewelSocketCount).fill('J')].join(' '), socketCount: count,
    ...(jewelSocketCount ? { jewelSocketCount } : {}),
    ...(extra > 0 ? { corrupted: true } : {}),
    ...(extra === 2 ? { doubleCorrupted: true } : {}),
  };
  // Retain range templates and import provenance when only the header changes.
  if (item.rawText && /^Implicits:/im.test(item.rawText)) {
    const header = 'Sockets: ' + updated.sockets;
    const text = item.rawText.replace(/^Sockets:.*\r?\n/gim, '').replace(/^(?:Rune|Implicits):/im, match => header + '\n' + match);
    updated.rawText = extra <= 0 ? text : text.replace(/^(?:Twice )?Corrupted\s*$/gim, '').trimEnd() +
      (updated.doubleCorrupted ? '\nTwice Corrupted' : '\nCorrupted');
  } else {
    updated.rawText = formatItemToPobText(updated, 'poe2');
  }
  return updated;
}

function allowedRuneKind(item: Item) {
  const mods = [...item.explicits, ...item.implicits].join('\n');
  if (/Only Soul Cores can be Socketed in this item/i.test(mods)) return 'SoulCore';
  if (/Only Runes can be Socketed in this item/i.test(mods)) return 'Rune';
  return undefined;
}

function getRuneCatalogMap(
  dataset?: Poe2RunesDataset | null,
): Record<string, Record<string, DatasetRuneSubEntry>> {
  const ds = dataset ?? getPoe2RunesData();
  if (ds?.runes && typeof ds.runes === 'object' && Object.keys(ds.runes).length > 0) {
    return ds.runes as Record<string, Record<string, DatasetRuneSubEntry>>;
  }
  return FALLBACK_POE2_RUNES;
}

function normalizeRuneKind(rawType?: string, name?: string): Poe2RuneKind {
  if (rawType === 'SoulCore' || rawType === 'Idol' || rawType === 'AbyssalEye' || rawType === 'CongealedMist') {
    return rawType;
  }
  if (name && /soul core/i.test(name)) return 'SoulCore';
  if (name && /\bidol\b/i.test(name)) return 'Idol';
  return 'Rune';
}

function normalizeCjkRuneName(name: string): string {
  return toSimplifiedZh(name).replace(/[．・]/g, '·').replace(/遠/g, '远')
    .replace(/^(?:进阶|高级|强效)/, '高阶')
    .replace(/^(?:初阶|次级|弱效)/, '低阶')
    .replace(/^(?:无瑕|极致)/, '完美')
    .replace(/(?:之|的)?(?:灵魂之核|魂核)$/, '的灵魂核心')
    .replace(/之灵魂核心$/, '的灵魂核心')
    .replace(/寒冰符文/g, '冰川符文').replace(/暴风符文/g, '风暴符文')
    .replace(/(?:躯体|肉体)符文/g, '身躯符文').replace(/心灵符文/g, '心智符文')
    .replace(/灵感符文/g, '启迪符文').replace(/巨石符文/g, '岩石符文')
    .replace(/(?:视觉|远见)符文/g, '视野符文').replace(/(?:淬炼|回火)符文/g, '淬火符文')
    .replace(/娴熟符文/g, '灵巧符文').replace(/(?:坚毅|决心)符文/g, '意志符文')
    .replace(/强壮符文/g, '强健符文').replace(/护盾符文/g, '结界符文');
}

export function resolveCanonicalPoe2RuneName(runeName: string, dataset?: Poe2RunesDataset | null): string {
  const trimmed = runeName.trim();
  const catalog = getRuneCatalogMap(dataset);
  const names = Object.keys(catalog);
  const findEnglish = (name: string) => Object.hasOwn(catalog, name)
    ? name : names.find((key) => normalizeLegacySpelling(key).toLowerCase() === normalizeLegacySpelling(name).toLowerCase());
  const direct = findEnglish(trimmed) ?? findEnglish(resolvePoe2RuneNameToEn(trimmed));
  if (direct) return direct;
  const normalized = normalizeCjkRuneName(trimmed);
  // Official Legacy names must round-trip even before either catalog or overlay loads.
  for (const [canonical, twName] of Object.entries(SPECIAL_AUGMENT_ZH_TW)) {
    if ([canonical, twName, SPECIAL_AUGMENT_ZH[canonical]].filter((n): n is string => Boolean(n)).some(name => normalizeCjkRuneName(name) === normalized)) return findEnglish(canonical) ?? canonical;
  }
  const overlayBases = getLocaleOverlay('poe2', 'zh-TW')?.bases;
  const overlayMatch = Object.entries(overlayBases ?? {}).find(([, name]) => normalizeCjkRuneName(name) === normalized)?.[0];
  if (overlayMatch) return findEnglish(overlayMatch) ?? overlayMatch;
  return names.find((key) => normalizeCjkRuneName(toZhCnRuneName(key)) === normalized) ?? trimmed;
}

export function resolvePoe2RuneEffectForItem(
  runeName: string,
  slot: EquipmentSlotId | string,
  item: Item,
  dataset?: Poe2RunesDataset | null,
): Poe2RuneCandidate | null {
  const catalog = getRuneCatalogMap(dataset);
  const canonicalName = resolveCanonicalPoe2RuneName(runeName, dataset);
  const slotEntries = Object.hasOwn(catalog, canonicalName) ? catalog[canonicalName] : undefined;
  if (!slotEntries) return null;

  return candidateForKeys(canonicalName, slotEntries, resolvePoe2RuneCandidateKeys(slot, item, dataset), slot, item);
}

function candidateForKeys(canonicalName: string, slotEntries: Record<string, DatasetRuneSubEntry>,
  candidateKeys: string[], slot: string, item: Item): Poe2RuneCandidate | null {
  for (const key of candidateKeys) {
    const sub = slotEntries[key];
    if (!sub) continue;
    const also = [...item.implicits, ...item.explicits].some(line => /as though it (?:was|were) also (?:a |an )?/i.test(line));
    const native = also && key !== slot.toLowerCase() ? slotEntries[slot.toLowerCase()] : undefined;
    const lines = Array.isArray(sub.lines) ? sub.lines.filter(Boolean) : [];
    const bonded = Array.isArray(sub.bonded) ? sub.bonded.filter(Boolean) : [];
    if (lines.length === 0 && bonded.length === 0) continue;
    const zhCn = toZhCnRuneName(canonicalName);
    return {
      name: canonicalName,
      nameZh: zhCn,
      nameZhTw: getLocalizedPoe2RuneName(canonicalName, 'zh-TW'),
      kind: normalizeRuneKind(sub.type, canonicalName),
      slotKey: key,
      lines: [...lines, ...(native?.lines ?? [])],
      bonded: [...bonded, ...(native?.bonded ?? [])],
      isLocalBaked: Boolean(sub.isLocalBaked || native?.isLocalBaked),
      limit: sub.limit,
      levelReq: sub.levelReq,
    };
  }
  return null;
}

export function listPoe2RunesForItem(
  slot: EquipmentSlotId | string,
  item: Item,
  dataset?: Poe2RunesDataset | null,
): Poe2RuneCandidate[] {
  const catalog = getRuneCatalogMap(dataset);
  const results: Poe2RuneCandidate[] = [];
  const allowed = allowedRuneKind(item);
  const keys = resolvePoe2RuneCandidateKeys(slot, item, dataset);
  for (const [name, entries] of Object.entries(catalog)) {
    if (!entries) continue;
    const candidate = candidateForKeys(name, entries, keys, slot, item);
    if (candidate && (!allowed || candidate.kind === allowed)) results.push(candidate);
  }

  // Sort: core Runes & Soul Cores first, then alphabetical
  const rankKind = (c: Poe2RuneCandidate): number => {
    if (c.kind === 'Rune' && !c.name.startsWith('Legacy of ')) return 0;
    if (c.kind === 'SoulCore') return 1;
    if (c.kind === 'Idol') return 2;
    if (c.kind === 'AbyssalEye') return 3;
    return 4;
  };
  results.sort((a, b) => rankKind(a) - rankKind(b) || a.name.localeCompare(b.name));
  return results;
}

export function filterPoe2RunesForItem(
  slot: EquipmentSlotId | string,
  item: Item,
  query: string,
  locale: Locale,
  dataset?: Poe2RunesDataset | null,
  kindFilter: 'ALL' | Poe2RuneKind = 'ALL',
): Poe2RuneCandidate[] {
  const all = listPoe2RunesForItem(slot, item, dataset);
  const q = query.trim().toLowerCase();
  return all.filter((entry) => {
    if (kindFilter !== 'ALL' && entry.kind !== kindFilter) return false;
    if (!q) return true;
    const aliases = entry.kind === 'Idol' ? '雕像 神像 魔偶 魔符 talisman' : entry.kind === 'SoulCore' ? '灵核 魂核 靈核' : '';
    if (aliases.includes(q)) return true;
    const statHayEn = [...entry.lines, ...entry.bonded].join(' ');
    const statHayZhCn = [...entry.lines, ...entry.bonded].map((l) => localizeStatLine(l, 'zh-CN', 'poe2')).join(' ');
    const statHayZhTw =
      locale === 'zh-TW'
        ? [...entry.lines, ...entry.bonded].map((l) => localizeStatLine(l, 'zh-TW', 'poe2')).join(' ')
        : toTraditionalZh(statHayZhCn);
    const uniqueNames = (['en', 'zh-CN', 'zh-TW'] as const).flatMap(lang => legacyUniqueNames(entry.name, lang));
    const hay = `${legacySpellings(entry.name).join(' ')} ${entry.nameZh} ${entry.nameZhTw} ${uniqueNames.join(' ')} ${statHayEn} ${statHayZhCn} ${statHayZhTw}`.toLowerCase();
    return hay.includes(q) || toSimplifiedZh(hay).includes(toSimplifiedZh(q));
  });
}

function stripTagsAndLineMarkers(raw: string): string {
  return stripTags(raw)
    .replace(
      /(?:\s*(?:\((?:rune|implicit|enchant|crafted|fractured|desecrated)\)|（(?:符文|基底|固有|附魔|工艺|工藝|分裂|亵渎|褻瀆)）))+$/gi,
      '',
    )
    .trim();
}

function canonicalImplicitLookupKey(raw: string): string {
  return normalizeStatLineToPoe2En(stripTagsAndLineMarkers(raw), { item: true }).trim().toLowerCase();
}

function extractCanonicalStatSignature(raw: string): { template: string; nums: number[] } {
  const canonical = normalizeStatLineToPoe2En(stripTagsAndLineMarkers(raw), { item: true }).trim();
  const nums: number[] = [];
  const template = canonical
    .toLowerCase()
    .replace(/[+-]?\d+(?:\.\d+)?/g, (m) => {
      nums.push(Number(m));
      return '#';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return { template, nums };
}

function vectorsMatch(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, idx) => Math.abs(v - b[idx]!) < 1e-6);
}

function findRuneSubsetSumIndices(
  pool: ReadonlyArray<ReadonlyArray<readonly number[]>>,
  target: readonly number[],
): number[] | null {
  const n = Math.min(pool.length, 8);
  const acc = new Array<number>(target.length).fill(0);
  const chosen: number[] = [];

  const dfs = (startIdx: number): boolean => {
    if (chosen.length >= 2 && vectorsMatch(acc, target)) {
      return true;
    }
    for (let i = startIdx; i < n; i++) {
      const variants = pool[i]!;
      chosen.push(i);
      for (const vec of variants) {
        if (vec.length !== target.length) continue;
        for (let k = 0; k < target.length; k++) acc[k]! += vec[k]!;
        if (dfs(i + 1)) return true;
        for (let k = 0; k < target.length; k++) acc[k]! -= vec[k]!;
      }
      chosen.pop();
    }
    return false;
  };

  return dfs(0) ? chosen : null;
}

function consumeMatchingRuneInstances(
  pool: number[][][] | undefined,
  target: readonly number[],
): boolean {
  if (!pool || pool.length === 0) return false;
  if (target.length === 0) {
    pool.shift();
    return true;
  }
  const singleIdx = pool.findIndex((variants) => variants.some((vec) => vectorsMatch(vec, target)));
  if (singleIdx >= 0) {
    pool.splice(singleIdx, 1);
    return true;
  }
  const subsetIndices = findRuneSubsetSumIndices(pool, target);
  if (subsetIndices) {
    for (let i = subsetIndices.length - 1; i >= 0; i--) {
      pool.splice(subsetIndices[i]!, 1);
    }
    return true;
  }
  return false;
}

/**
 * Updates `item.runes`, `item.sockets`, `item.socketCount`, `item.filledSocketCount`,
 * strips stale baked `{rune}` implicits/rawText lines to prevent double-counting,
 * and keeps PoB XML round-trip & `@webpob/calc` evaluation 100% consistent.
 */
export function applyPoe2RunesToItem(
  item: Item,
  slot: EquipmentSlotId | string,
  nextRunesRaw: readonly string[],
  dataset?: Poe2RunesDataset | null,
): Item {
  const nextRunes = nextRunesRaw
    .map((r) => resolveCanonicalPoe2RuneName(r, dataset))
    .filter((r) => Boolean(r) && !/^none$/i.test(r));

  const prevRunes = getItemPoe2Runes(item);
  const { catalogBase: officialBase, jewelSocketCount: previousJewels, modAugments } = getPoe2ItemSockets(item);
  const converted = convertsAugmentsToJewel(item);
  const converting = nextRunes.some(name => /^Cadigan['’]s Epiphany$/i.test(name));
  if ((converting && nextRunes.length !== 1) || (converted && nextRunes.length && !converting)) return item;
  const allowed = allowedRuneKind(item);
  for (const [i, name] of nextRunes.entries()) {
    const candidate = resolvePoe2RuneEffectForItem(name, slot, item, dataset);
    if (candidate?.limit === 1 && nextRunes.indexOf(name) !== i) return item;
    if (allowed && candidate?.kind !== allowed && !prevRunes.includes(name)) return item;
  }
  const jewelSocketCount = converting ? 1 : converted ? 0 : previousJewels;
  if (nextRunes.length > prevRunes.length &&
      nextRunes.length > getPoe2RuneSocketCapacity(slot, item).maxSockets) {
    return item;
  }

  // 1. Collect stale baked rune implicit lines (tagged `{rune}` in rawText, `Bonded:` lines,
  // or untagged direct rune lines matching exact per-rune or aggregated numeric values).
  const staleRawCounts = new Map<string, number>();
  if (item.rawText) {
    for (const line of item.rawText.split(/\r?\n/)) {
      if (!/\{rune\}|\(rune\)|（符文）/i.test(line)) continue;
      const cleaned = canonicalImplicitLookupKey(line);
      if (cleaned) staleRawCounts.set(cleaned, (staleRawCounts.get(cleaned) ?? 0) + 1);
    }
  }

  let socketedItemEffectInc = 0;
  let socketedRuneEffectInc = 0;
  let socketedSoulCoreEffectInc = 0;
  for (const rawMod of [...item.implicits, ...item.explicits]) {
    const cleanMod = stripTags(rawMod);
    const enMod = normalizeStatLineToPoe2En(cleanMod, { item: true });
    const simpMod = toSimplifiedZh(cleanMod);
    const mItems =
      enMod.match(/^(\d+)% increased effect of Socketed (?:Augment )?Items$/i) ??
      simpMod.match(/^镶嵌的?(?:增幅|强化)?物品的?效果(?:提高|增加)\s*(\d+)%$/);
    if (mItems) {
      socketedItemEffectInc += Number(mItems[1]);
      continue;
    }
    const mBoth =
      enMod.match(/^(\d+)% increased effect of Socketed Runes and Soul Cores$/i) ??
      simpMod.match(/^镶嵌的?符文[与和](?:灵魂核心|灵魂之核|魂核)的?效果(?:提高|增加)\s*(\d+)%$/);
    if (mBoth) {
      socketedRuneEffectInc += Number(mBoth[1]);
      socketedSoulCoreEffectInc += Number(mBoth[1]);
      continue;
    }
    const mRunes =
      enMod.match(/^(\d+)% increased effect of Socketed Runes$/i) ??
      simpMod.match(/^镶嵌的?符文的?效果(?:提高|增加)\s*(\d+)%$/);
    if (mRunes) {
      socketedRuneEffectInc += Number(mRunes[1]);
      continue;
    }
    const mCores =
      enMod.match(/^(\d+)% increased effect of Socketed Soul Cores$/i) ??
      simpMod.match(/^镶嵌的?(?:灵魂核心|灵魂之核|魂核)的?效果(?:提高|增加)\s*(\d+)%$/);
    if (mCores) {
      socketedSoulCoreEffectInc += Number(mCores[1]);
    }
  }

  const prevDirectPool = new Map<string, number[][][]>();
  for (const prevName of prevRunes) {
    const resolved = resolvePoe2RuneEffectForItem(prevName, slot, item, dataset);
    if (!resolved) continue;
    const effectMult =
      1 +
      (socketedItemEffectInc +
        (resolved.kind === 'SoulCore'
          ? socketedSoulCoreEffectInc
          : resolved.kind === 'Rune'
            ? socketedRuneEffectInc
            : 0)) /
        100;
    // Only direct `resolved.lines` can appear untagged in `item.implicits`; bonded lines
    // always carry the `Bonded:` / `羁绊:` prefix and must never match unrelated base implicits.
    for (const l of resolved.lines) {
      const { template, nums } = extractCanonicalStatSignature(l);
      if (!template) continue;
      const variants: number[][] = [nums];
      if (effectMult !== 1 && nums.length > 0) {
        variants.push(nums.map((v) => Math.trunc(v * effectMult + Math.sign(v) * 1e-9)));
      }
      const list = prevDirectPool.get(template) ?? [];
      list.push(variants);
      prevDirectPool.set(template, list);
    }
  }

  const cleanedImplicits: string[] = [];
  const removedUntaggedImplicits = new Map<string, number>();
  const recordRemovedUntagged = (rawImp: string): void => {
    const key = canonicalImplicitLookupKey(rawImp);
    if (key) removedUntaggedImplicits.set(key, (removedUntaggedImplicits.get(key) ?? 0) + 1);
  };

  for (const imp of item.implicits) {
    if (/^\s*(?:Bonded|羁绊|羈絆)\s*[:：]/i.test(imp)) {
      if (/\{rune\}|\(rune\)|（符文）/i.test(imp)) {
        const bKey = canonicalImplicitLookupKey(imp);
        const bRem = staleRawCounts.get(bKey) ?? 0;
        if (bRem > 0) staleRawCounts.set(bKey, bRem - 1);
      } else {
        recordRemovedUntagged(imp);
      }
      continue;
    }
    const { template, nums } = extractCanonicalStatSignature(imp);
    const cleanKey = canonicalImplicitLookupKey(imp);
    if (/\{rune\}|\(rune\)|（符文）/i.test(imp)) {
      const rawRem = staleRawCounts.get(cleanKey) ?? 0;
      if (rawRem > 0) {
        staleRawCounts.set(cleanKey, rawRem - 1);
      }
      consumeMatchingRuneInstances(prevDirectPool.get(template), nums);
      continue;
    }
    const rawRem = staleRawCounts.get(cleanKey) ?? 0;
    if (rawRem > 0) {
      staleRawCounts.set(cleanKey, rawRem - 1);
      consumeMatchingRuneInstances(prevDirectPool.get(template), nums);
      continue;
    }
    if (consumeMatchingRuneInstances(prevDirectPool.get(template), nums)) {
      recordRemovedUntagged(imp);
      continue;
    }
    cleanedImplicits.push(imp);
  }

  // 2. Preserve non-S sockets (e.g., `J` Jewel Sockets) while ensuring enough `S` Rune Sockets
  const layout = getPoe2ItemSockets(item).sockets;
  const existingTokens = layout?.split(/[\s-]+/).filter(Boolean) ?? [];
  const nonSTokens = converting ? ['J'] : converted ? [] : existingTokens.filter((t) => !/^S$/i.test(t));
  const existingSCount = existingTokens.length - nonSTokens.length;
  const targetSCount = converting ? 0 : converted ? 1 :
    Math.max(existingSCount || (nextRunes.length ? modAugments ?? item.socketCount ?? 0 : 0), nextRunes.length);
  const allTokens = [...Array<string>(targetSCount).fill('S'), ...nonSTokens];
  const nextSockets = allTokens.length > 0 ? allTokens.join(' ') : item.sockets;
  const nextSocketCount = allTokens.length > 0 ? targetSCount : item.socketCount;
  const nextFilledSocketCount = nextRunes.length > 0 ? nextRunes.length : undefined;

  // 3. Clean & synchronize `rawText` so `hasBakedRuneImplicits` returns false and PoB headers stay accurate
  let nextRawText = item.rawText;
  if (nextRawText) {
    const rawLines = nextRawText.split(/\r?\n/);
    const hasImplicitsMarker = rawLines.some((l) => /^\s*Implicits\s*[:：]/i.test(l));
    const totalSections = rawLines.reduce((cnt, l) => (l.trim() === '--------' ? cnt + 1 : cnt), 1);
    let currentSection = 0;
    let inImplicitWindow = false;
    let remainingRawImplicitLines = 0;
    const filteredLines: string[] = [];

    for (const l of rawLines) {
      if (l.trim() === '--------') {
        currentSection += 1;
        filteredLines.push(l);
        continue;
      }
      if (/^\s*(?:Rune|符文)\s*[:：]/i.test(l) || /^\s*Sockets\s*[:：]/i.test(l)) {
        continue;
      }
      const mImp = l.match(/^\s*Implicits\s*[:：]\s*(\d+)\s*$/i);
      if (mImp) {
        inImplicitWindow = true;
        remainingRawImplicitLines = Number(mImp[1]);
        filteredLines.push(`Implicits: ${cleanedImplicits.length}`);
        continue;
      }
      if (hasImplicitsMarker) {
        if (inImplicitWindow && remainingRawImplicitLines > 0) {
          if (l.trim().length > 0) {
            remainingRawImplicitLines -= 1;
          }
          if (/\{rune\}|\(rune\)|（符文）/i.test(l)) {
            continue;
          }
          const key = canonicalImplicitLookupKey(l);
          const rem = removedUntaggedImplicits.get(key) ?? 0;
          if (rem > 0) {
            removedUntaggedImplicits.set(key, rem - 1);
            continue;
          }
        } else if (/\{rune\}|\(rune\)|（符文）/i.test(l)) {
          continue;
        }
      } else {
        if (/\{rune\}|\(rune\)|（符文）/i.test(l)) {
          continue;
        }
        // In Ctrl+C text without `Implicits: N`, never touch the final explicit section
        if (currentSection < totalSections - 1 || /\(implicit\)|（(?:基底|固有)）|^\s*(?:Bonded|羁绊|羈絆)\s*[:：]/i.test(l)) {
          const key = canonicalImplicitLookupKey(l);
          const rem = removedUntaggedImplicits.get(key) ?? 0;
          if (rem > 0) {
            removedUntaggedImplicits.set(key, rem - 1);
            continue;
          }
        }
      }
      filteredLines.push(l);
    }
    const headerInsertLines: string[] = [];
    const missingJewels = Math.max(0, jewelSocketCount - nonSTokens.filter(t => /^J$/i.test(t)).length);
    const headerSockets = [...allTokens, ...Array<string>(missingJewels).fill('J')];
    if (headerSockets.length) headerInsertLines.push(`Sockets: ${headerSockets.join(' ')}`);
    for (const r of nextRunes) headerInsertLines.push(`Rune: ${r}`);
    const impIdx = filteredLines.findIndex((l) => /^\s*Implicits\s*[:：]/i.test(l));
    if (impIdx >= 0) {
      filteredLines.splice(impIdx, 0, ...headerInsertLines);
    } else if (filteredLines.length >= 2) {
      filteredLines.splice(2, 0, ...headerInsertLines);
    } else {
      filteredLines.push(...headerInsertLines);
    }
    nextRawText = filteredLines.join('\n');
  }

  // 4. If local stats were precomputed on a known official PoE 2 base and a local-baked rune changed,
  // recompute local stats dynamically so Iron/Tempered/Elemental Runes update Armour/ES/Weapon DPS live
  // AND strip stale precomputed panel headers from rawText so PoB XML export/re-import stays exact.
  const involvesLocalRune = [...prevRunes, ...nextRunes].some((rn) => {
    const eff = resolvePoe2RuneEffectForItem(rn, slot, item, dataset);
    return Boolean(eff?.isLocalBaked);
  });
  const nextLocalStatsPrecomputed =
    item.localStatsPrecomputed === true && involvesLocalRune && Boolean(officialBase)
      ? false
      : item.localStatsPrecomputed;
  if (nextLocalStatsPrecomputed === false && nextRawText !== undefined) {
    nextRawText = nextRawText
      .split(/\r?\n/)
      .filter(
        (l) =>
          !/^\s*(?:Armour|Evasion|Evasion Rating|Energy Shield|Ward|Physical Damage|Elemental Damage|Critical Strike Chance|Critical Hit Chance|Attacks per Second)\s*[:：]/i.test(
            l,
          ),
      )
      .join('\n');
  }

  const updated: CraftedCoreItem = {
    ...item, craftState: undefined, corruptedImplicits: undefined,
    implicits: cleanedImplicits,
    sockets: nextSockets,
    jewelSocketCount: jewelSocketCount || undefined,
    ...(nextLocalStatsPrecomputed === false && officialBase?.weapon ? { weaponStats: { ...officialBase.weapon } } : {}),
    ...(nextLocalStatsPrecomputed === false && officialBase?.armour ? { armourStats: { ...officialBase.armour } } : {}),
    ...(nextSocketCount !== undefined ? { socketCount: nextSocketCount } : {}),
    ...(nextFilledSocketCount !== undefined ? { filledSocketCount: nextFilledSocketCount } : {}),
    ...(nextRawText !== undefined ? { rawText: nextRawText } : {}),
    localStatsPrecomputed: nextLocalStatsPrecomputed,
  };
  if (nextRunes.length > 0) {
    updated.runes = nextRunes;
  } else {
    delete updated.runes;
    delete updated.filledSocketCount;
  }
  if (!updated.rawText) updated.rawText = formatItemToPobText(updated, 'poe2');
  if (converting) updated.rawText = updated.rawText.replace(/^Sockets:.*$/im, 'Sockets: J');
  return updated;
}

export function fillPoe2Sockets(item: Item, slot: string, name: string, all: boolean, dataset?: Poe2RunesDataset | null) {
  const count = getPoe2SocketLimits(slot, item).currentSockets;
  const candidate = resolvePoe2RuneEffectForItem(name, slot, item, dataset);
  if (!candidate || candidate.limit === 1 || !count) return item;
  const current = all ? [] : getItemPoe2Runes(item);
  return applyPoe2RunesToItem(item, slot, [...current, ...Array<string>(count - current.length).fill(name)], dataset);
}

export function addPoe2RuneToItem(
  item: Item,
  slot: EquipmentSlotId | string,
  runeName: string,
  dataset?: Poe2RunesDataset | null,
): Item {
  const current = getItemPoe2Runes(item);
  return applyPoe2RunesToItem(item, slot, [...current, runeName], dataset);
}

export function replacePoe2RuneOnItem(
  item: Item,
  slot: EquipmentSlotId | string,
  socketIndex: number,
  runeName: string,
  dataset?: Poe2RunesDataset | null,
): Item {
  const current = [...getItemPoe2Runes(item)];
  if (socketIndex >= 0 && socketIndex < current.length) {
    current[socketIndex] = runeName;
  } else {
    current.push(runeName);
  }
  return applyPoe2RunesToItem(item, slot, current, dataset);
}

export function removePoe2RuneFromItem(
  item: Item,
  slot: EquipmentSlotId | string,
  socketIndex: number,
  dataset?: Poe2RunesDataset | null,
): Item {
  const current = [...getItemPoe2Runes(item)];
  if (socketIndex >= 0 && socketIndex < current.length) {
    current.splice(socketIndex, 1);
  }
  return applyPoe2RunesToItem(item, slot, current, dataset);
}
