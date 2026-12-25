/** PoE 2 rune catalog, socketed rune matching and unbaked item stat resolution. */
import {
  isOffHandWeaponSlot,
  isMainHandWeaponSlot,
  ModFlag,
  type EquipmentSlotId,
  type GameId,
  type Item,
  type Mod,
} from '@webpob/core';
import { getBaseItemStats, resolvePoe2RuneNameToEn } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import { scaleStatLineNumeric } from '../jewelAndTreeSetup.js';
import { mkMod, stripPobTags } from '../timelessRuntimeHelpers.js';
export type Poe2RuneSlotCategory = 'weapon' | 'caster' | 'sceptre' | 'armour';

/** Replace exported rune lines with current dataset effects, including wrapped PoB lines. */
export function refreshPoe2ItemRunesFromDataset(
  item: Item,
  dataset: import('@webpob/core').Poe2RunesDataset | null | undefined,
): Item {
  if (!dataset?.runes || !item.rawText || !/\{rune\}/i.test(item.rawText)) return item;
  const names = [...item.rawText.matchAll(/^\s*Rune\s*[:：]\s*(.+?)\s*$/gim)]
    .map(m => resolvePoe2RuneNameToEn(m[1]!.trim())).filter(n => n && !/^none$/i.test(n));
  const known = new Set(Object.keys(dataset.runes).map(n => n.toLowerCase()));
  if (!names.length || !names.every(n => known.has(n.toLowerCase()))) return item;
  const clean = (line: string) => normalizeStatLineToEn(line.replace(/\{[^}]*\}/g, '').trim()).toLowerCase();
  const groups: string[] = [];
  const retained: string[] = [];
  let pending = '';
  const dangling = /\b(?:for|per|between|while|among|with|from|into|of|to|an|or|and|is|are|as|than|their|your|if|when|until|without|containing)$/i;
  for (const line of item.rawText.split(/\r?\n/)) {
    const tagged = /\{rune\}/i.test(line);
    const body = line.replace(/\{[^}]*\}/g, '').trim();
    if (pending && body && (tagged || !/^\w+\s*:/.test(body)) && (dangling.test(pending) || /^[a-z]/.test(body))) {
      pending += ` ${body}`;
      continue;
    }
    if (pending) { groups.push(pending); pending = ''; }
    if (tagged) pending = body;
    else retained.push(line);
  }
  if (pending) groups.push(pending);
  const counts = new Map<string, number>();
  for (const line of groups) counts.set(clean(line), (counts.get(clean(line)) ?? 0) + 1);
  const implicits = item.implicits.filter(line => {
    const key = clean(line), count = counts.get(key) ?? 0;
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  });
  return { ...item, implicits, rawText: retained.join('\n'), __poe2RunesRefreshed: true } as Item;
}

export interface Poe2RuneEntry {
  stats: string[];
  /** True when the rune grants local armour defences or local weapon physical damage already baked into PoB2 headers. */
  isLocalDefenceOrPhys?: boolean;
}

export interface Poe2RuneDef {
  name: string;
  isSoulCore?: boolean;
  armour?: Poe2RuneEntry;
  weapon?: Poe2RuneEntry;
  caster?: Poe2RuneEntry;
  sceptre?: Poe2RuneEntry;
  slots?: Readonly<Partial<Record<string, Poe2RuneEntry>>>;
}

export interface Poe2RunesLookup {
  lookupRune?(runeName: string): Poe2RuneDef | null;
}

export interface Poe2UnbakedRuneItemDetail {
  slot: string;
  itemName: string;
  slotCategory: Poe2RuneSlotCategory;
  runesFound: string[];
  appliedRunes: string[];
  skippedRunes: Array<{ name: string; reason: string }>;
  skippedEntireItemReason?: string;
}

export interface Poe2UnbakedRunesResult {
  /** Synthetic stat lines from unbaked PoE 2 runes & soul cores (ready for `parseModLines`). */
  addedStatLines: Array<{ source: string; lines: string[] }>;
  /** Direct `Mod` objects for rune/soul core stats that `parseModLines` does not cover natively. */
  addedMods: Mod[];
  /** Per-item diagnostics for debugging & verification. */
  details: Poe2UnbakedRuneItemDetail[];
}

export interface EvaluatePoe2UnbakedRunesOptions {
  /** Optional external lookup to override or extend `POE2_RUNE_CATALOG`. */
  runesLookup?: Poe2RunesLookup;
  /** Optional full `poe2-runes.json` dataset (`305` Runes, Soul Cores, Idols, Abyssal Eyes). */
  datasetRunes?: import('@webpob/core').Poe2RunesDataset | null;
  /** Whether Shaman Bonded modifiers are unlocked globally. */
  allowBonded?: boolean;
}

/**
 * Built-in canonical PoE 2 Rune (Lesser / Standard / Greater / Perfect) and Soul Core catalog.
 */
export const POE2_RUNE_CATALOG: Readonly<Record<string, Poe2RuneDef>> = {
  "lesser desert rune": {
    "name": "Lesser Desert Rune",
    "armour": {"stats": ["+10% to Fire Resistance"]},
    "weapon": {"stats": ["Adds 4 to 6 Fire Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 12% of Damage as Extra Fire Damage"]},
  },
  "desert rune": {
    "name": "Desert Rune",
    "armour": {"stats": ["+14% to Fire Resistance"]},
    "weapon": {"stats": ["Adds 7 to 11 Fire Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 14% of Damage as Extra Fire Damage"]},
  },
  "greater desert rune": {
    "name": "Greater Desert Rune",
    "armour": {"stats": ["+18% to Fire Resistance"]},
    "weapon": {"stats": ["Adds 13 to 16 Fire Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 16% of Damage as Extra Fire Damage"]},
  },
  "lesser glacial rune": {
    "name": "Lesser Glacial Rune",
    "armour": {"stats": ["+10% to Cold Resistance"]},
    "weapon": {"stats": ["Adds 3 to 5 Cold Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 12% of Damage as Extra Cold Damage"]},
  },
  "glacial rune": {
    "name": "Glacial Rune",
    "armour": {"stats": ["+14% to Cold Resistance"]},
    "weapon": {"stats": ["Adds 6 to 10 Cold Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 14% of Damage as Extra Cold Damage"]},
  },
  "greater glacial rune": {
    "name": "Greater Glacial Rune",
    "armour": {"stats": ["+18% to Cold Resistance"]},
    "weapon": {"stats": ["Adds 9 to 15 Cold Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 16% of Damage as Extra Cold Damage"]},
  },
  "lesser storm rune": {
    "name": "Lesser Storm Rune",
    "armour": {"stats": ["+10% to Lightning Resistance"]},
    "weapon": {"stats": ["Adds 1 to 10 Lightning Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 12% of Damage as Extra Lightning Damage"]},
  },
  "storm rune": {
    "name": "Storm Rune",
    "armour": {"stats": ["+14% to Lightning Resistance"]},
    "weapon": {"stats": ["Adds 1 to 20 Lightning Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 14% of Damage as Extra Lightning Damage"]},
  },
  "greater storm rune": {
    "name": "Greater Storm Rune",
    "armour": {"stats": ["+18% to Lightning Resistance"]},
    "weapon": {"stats": ["Adds 1 to 30 Lightning Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 16% of Damage as Extra Lightning Damage"]},
  },
  "lesser iron rune": {
    "name": "Lesser Iron Rune",
    "armour": {"stats": ["14% increased Armour, Evasion and Energy Shield"], "isLocalDefenceOrPhys": true},
    "weapon": {"stats": ["14% increased Physical Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["25% increased Spell Damage"]},
  },
  "iron rune": {
    "name": "Iron Rune",
    "armour": {"stats": ["16% increased Armour, Evasion and Energy Shield"], "isLocalDefenceOrPhys": true},
    "weapon": {"stats": ["16% increased Physical Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["40% increased Spell Damage"]},
  },
  "greater iron rune": {
    "name": "Greater Iron Rune",
    "armour": {"stats": ["18% increased Armour, Evasion and Energy Shield"], "isLocalDefenceOrPhys": true},
    "weapon": {"stats": ["18% increased Physical Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["50% increased Spell Damage"]},
  },
  "perfect iron rune": {
    "name": "Perfect Iron Rune",
    "armour": {"stats": ["20% increased Armour, Evasion and Energy Shield"], "isLocalDefenceOrPhys": true},
    "weapon": {"stats": ["20% increased Physical Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["60% increased Spell Damage"]},
  },
  "lesser tempered rune": {
    "name": "Lesser Tempered Rune",
    "armour": {"stats": ["6 to 9 Physical Thorns damage"]},
    "weapon": {"stats": ["Adds 3 to 4 Physical Damage"], "isLocalDefenceOrPhys": true},
  },
  "tempered rune": {
    "name": "Tempered Rune",
    "armour": {"stats": ["14 to 21 Physical Thorns damage"]},
    "weapon": {"stats": ["Adds 6 to 9 Physical Damage"], "isLocalDefenceOrPhys": true},
  },
  "greater tempered rune": {
    "name": "Greater Tempered Rune",
    "armour": {"stats": ["31 to 52 Physical Thorns damage"]},
    "weapon": {"stats": ["Adds 9 to 12 Physical Damage"], "isLocalDefenceOrPhys": true},
  },
  "lesser body rune": {
    "name": "Lesser Body Rune",
    "armour": {"stats": ["+30 to maximum Life"]},
    "weapon": {"stats": ["Leeches 5% of Physical Damage as Life"]},
    "caster": {"stats": ["+30 to maximum Energy Shield"]},
  },
  "body rune": {
    "name": "Body Rune",
    "armour": {"stats": ["+60 to maximum Life"]},
    "weapon": {"stats": ["Leeches 6% of Physical Damage as Life"]},
    "caster": {"stats": ["+45 to maximum Energy Shield"]},
  },
  "greater body rune": {
    "name": "Greater Body Rune",
    "armour": {"stats": ["+75 to maximum Life"]},
    "weapon": {"stats": ["Leeches 7% of Physical Damage as Life"]},
    "caster": {"stats": ["+60 to maximum Energy Shield"]},
  },
  "perfect body rune": {
    "name": "Perfect Body Rune",
    "armour": {"stats": ["+90 to maximum Life"]},
    "weapon": {"stats": ["Leeches 8% of Physical Damage as Life"]},
    "caster": {"stats": ["+75 to maximum Energy Shield"]},
  },
  "lesser mind rune": {
    "name": "Lesser Mind Rune",
    "armour": {"stats": ["+20 to maximum Mana"]},
    "weapon": {"stats": ["Leeches 5% of Physical Damage as Mana"]},
    "caster": {"stats": ["+45 to maximum Mana"]},
  },
  "mind rune": {
    "name": "Mind Rune",
    "armour": {"stats": ["+30 to maximum Mana"]},
    "weapon": {"stats": ["Leeches 6% of Physical Damage as Mana"]},
    "caster": {"stats": ["+60 to maximum Mana"]},
  },
  "greater mind rune": {
    "name": "Greater Mind Rune",
    "armour": {"stats": ["+40 to maximum Mana"]},
    "weapon": {"stats": ["Leeches 7% of Physical Damage as Mana"]},
    "caster": {"stats": ["+75 to maximum Mana"]},
  },
  "perfect mind rune": {
    "name": "Perfect Mind Rune",
    "armour": {"stats": ["+50 to maximum Mana"]},
    "weapon": {"stats": ["Leeches 8% of Physical Damage as Mana"]},
    "caster": {"stats": ["+90 to maximum Mana"]},
  },
  "lesser rebirth rune": {
    "name": "Lesser Rebirth Rune",
    "armour": {"stats": ["Regenerate 0.35% of maximum Life per second"]},
    "weapon": {"stats": ["Gain 15 Life per enemy killed"]},
    "caster": {"stats": ["6% increased Energy Shield Recharge Rate"]},
  },
  "rebirth rune": {
    "name": "Rebirth Rune",
    "armour": {"stats": ["Regenerate 0.4% of maximum Life per second"]},
    "weapon": {"stats": ["Gain 25 Life per enemy killed"]},
    "caster": {"stats": ["8% increased Energy Shield Recharge Rate"]},
  },
  "greater rebirth rune": {
    "name": "Greater Rebirth Rune",
    "armour": {"stats": ["Regenerate 0.45% of maximum Life per second"]},
    "weapon": {"stats": ["Gain 35 Life per enemy killed"]},
    "caster": {"stats": ["10% increased Energy Shield Recharge Rate"]},
  },
  "lesser inspiration rune": {
    "name": "Lesser Inspiration Rune",
    "armour": {"stats": ["12% increased Mana Regeneration Rate"]},
    "weapon": {"stats": ["Gain 10 Mana per enemy killed"]},
    "caster": {"stats": ["20% increased Mana Regeneration Rate"]},
  },
  "inspiration rune": {
    "name": "Inspiration Rune",
    "armour": {"stats": ["15% increased Mana Regeneration Rate"]},
    "weapon": {"stats": ["Gain 20 Mana per enemy killed"]},
    "caster": {"stats": ["25% increased Mana Regeneration Rate"]},
  },
  "greater inspiration rune": {
    "name": "Greater Inspiration Rune",
    "armour": {"stats": ["18% increased Mana Regeneration Rate"]},
    "weapon": {"stats": ["Gain 30 Mana per enemy killed"]},
    "caster": {"stats": ["30% increased Mana Regeneration Rate"]},
  },
  "lesser stone rune": {
    "name": "Lesser Stone Rune",
    "armour": {"stats": ["+50 to Stun and Ailment Threshold"]},
    "weapon": {"stats": ["Causes 20% increased Stun Buildup"]},
    "caster": {"stats": ["Add 10% of maximum Energy Shield to your Stun Threshold"]},
  },
  "stone rune": {
    "name": "Stone Rune",
    "armour": {"stats": ["+80 to Stun and Ailment Threshold"]},
    "weapon": {"stats": ["Causes 30% increased Stun Buildup"]},
    "caster": {"stats": ["Add 12% of maximum Energy Shield to your Stun Threshold"]},
  },
  "greater stone rune": {
    "name": "Greater Stone Rune",
    "armour": {"stats": ["+110 to Stun and Ailment Threshold"]},
    "weapon": {"stats": ["Causes 40% increased Stun Buildup"]},
    "caster": {"stats": ["Add 14% of maximum Energy Shield to your Stun Threshold"]},
  },
  "lesser vision rune": {
    "name": "Lesser Vision Rune",
    "armour": {"stats": ["8% increased Life and Mana Recovery from Flasks"]},
    "weapon": {"stats": ["+60 to Accuracy Rating"]},
    "caster": {"stats": ["16% increased Critical Hit Chance for Spells"]},
  },
  "vision rune": {
    "name": "Vision Rune",
    "armour": {"stats": ["12% increased Life and Mana Recovery from Flasks"]},
    "weapon": {"stats": ["+90 to Accuracy Rating"]},
    "caster": {"stats": ["20% increased Critical Hit Chance for Spells"]},
  },
  "greater vision rune": {
    "name": "Greater Vision Rune",
    "armour": {"stats": ["16% increased Life and Mana Recovery from Flasks"]},
    "weapon": {"stats": ["+120 to Accuracy Rating"]},
    "caster": {"stats": ["24% increased Critical Hit Chance for Spells"]},
  },
  "lesser robust rune": {
    "name": "Lesser Robust Rune",
    "armour": {"stats": ["+6 to Strength"]},
    "weapon": {"stats": ["+6 to Strength"]},
    "caster": {"stats": ["+6 to Strength"]},
  },
  "robust rune": {
    "name": "Robust Rune",
    "armour": {"stats": ["+9 to Strength"]},
    "weapon": {"stats": ["+9 to Strength"]},
    "caster": {"stats": ["+9 to Strength"]},
  },
  "greater robust rune": {
    "name": "Greater Robust Rune",
    "armour": {"stats": ["+12 to Strength"]},
    "weapon": {"stats": ["+12 to Strength"]},
    "caster": {"stats": ["+12 to Strength"]},
  },
  "perfect robust rune": {
    "name": "Perfect Robust Rune",
    "armour": {"stats": ["+15 to Strength"]},
    "weapon": {"stats": ["+15 to Strength"]},
    "caster": {"stats": ["+15 to Strength"]},
  },
  "lesser adept rune": {
    "name": "Lesser Adept Rune",
    "armour": {"stats": ["+6 to Dexterity"]},
    "weapon": {"stats": ["+6 to Dexterity"]},
    "caster": {"stats": ["+6 to Dexterity"]},
  },
  "adept rune": {
    "name": "Adept Rune",
    "armour": {"stats": ["+9 to Dexterity"]},
    "weapon": {"stats": ["+9 to Dexterity"]},
    "caster": {"stats": ["+9 to Dexterity"]},
  },
  "greater adept rune": {
    "name": "Greater Adept Rune",
    "armour": {"stats": ["+12 to Dexterity"]},
    "weapon": {"stats": ["+12 to Dexterity"]},
    "caster": {"stats": ["+12 to Dexterity"]},
  },
  "perfect adept rune": {
    "name": "Perfect Adept Rune",
    "armour": {"stats": ["+15 to Dexterity"]},
    "weapon": {"stats": ["+15 to Dexterity"]},
    "caster": {"stats": ["+15 to Dexterity"]},
  },
  "lesser resolve rune": {
    "name": "Lesser Resolve Rune",
    "armour": {"stats": ["+6 to Intelligence"]},
    "weapon": {"stats": ["+6 to Intelligence"]},
    "caster": {"stats": ["+6 to Intelligence"]},
  },
  "resolve rune": {
    "name": "Resolve Rune",
    "armour": {"stats": ["+9 to Intelligence"]},
    "weapon": {"stats": ["+9 to Intelligence"]},
    "caster": {"stats": ["+9 to Intelligence"]},
  },
  "greater resolve rune": {
    "name": "Greater Resolve Rune",
    "armour": {"stats": ["+12 to Intelligence"]},
    "weapon": {"stats": ["+12 to Intelligence"]},
    "caster": {"stats": ["+12 to Intelligence"]},
  },
  "perfect resolve rune": {
    "name": "Perfect Resolve Rune",
    "armour": {"stats": ["+15 to Intelligence"]},
    "weapon": {"stats": ["+15 to Intelligence"]},
    "caster": {"stats": ["+15 to Intelligence"]},
  },
  "soul core of tacati": {
    "name": "Soul Core of Tacati",
    "isSoulCore": true,
    "armour": {"stats": ["+13% to Chaos Resistance"]},
    "weapon": {"stats": ["25% increased Magnitude of Poison you inflict"]},
  },
  "soul core of citaqualotl": {
    "name": "Soul Core of Citaqualotl",
    "isSoulCore": true,
    "armour": {"stats": ["+6% to all Elemental Resistances"]},
    "weapon": {"stats": ["40% increased Elemental Damage with Attacks"]},
  },
  "soul core of jiquani": {
    "name": "Soul Core of Jiquani",
    "isSoulCore": true,
    "weapon": {"stats": ["Recover 5% of maximum Life on Kill"]},
    "slots": {"body armour": {"stats": ["5% increased maximum Life"]}},
  },
  "soul core of zalatl": {
    "name": "Soul Core of Zalatl",
    "isSoulCore": true,
    "weapon": {"stats": ["Recover 4% of maximum Mana on Kill"]},
    "slots": {"helmet": {"stats": ["5% increased maximum Mana"]}},
  },
  "soul core of azcapa": {
    "name": "Soul Core of Azcapa",
    "isSoulCore": true,
    "weapon": {"stats": ["+15 to Spirit"]},
    "slots": {"gloves": {"stats": ["10% increased Quantity of Gold Dropped by Slain Enemies"]}},
  },
  "soul core of topotante": {
    "name": "Soul Core of Topotante",
    "isSoulCore": true,
    "weapon": {"stats": ["Attacks with this Weapon Penetrate 25% Elemental Resistances"]},
    "slots": {"boots": {"stats": ["25% reduced Effect of Non-Damaging Ailments on you"]}},
  },
  "soul core of quipolatl": {
    "name": "Soul Core of Quipolatl",
    "isSoulCore": true,
    "weapon": {"stats": ["5% increased Attack Speed"], "isLocalDefenceOrPhys": true},
    "slots": {"boots": {"stats": ["15% reduced Slowing Potency of Debuffs on You"]}},
  },
  "soul core of ticaba": {
    "name": "Soul Core of Ticaba",
    "isSoulCore": true,
    "weapon": {"stats": ["+5% to Critical Damage Bonus"]},
    "slots": {
      "body armour": {"stats": ["Hits against you have 50% reduced Critical Damage Bonus"]},
      "shield": {"stats": ["Hits against you have 50% reduced Critical Damage Bonus"]},
    },
  },
  "soul core of atmohua": {
    "name": "Soul Core of Atmohua",
    "isSoulCore": true,
    "armour": {"stats": ["Convert 40% of Requirements to Strength"]},
    "weapon": {"stats": ["Convert 40% of Requirements to Strength"]},
  },
  "soul core of cholotl": {
    "name": "Soul Core of Cholotl",
    "isSoulCore": true,
    "armour": {"stats": ["Convert 40% of Requirements to Dexterity"]},
    "weapon": {"stats": ["Convert 40% of Requirements to Dexterity"]},
  },
  "soul core of zantipi": {
    "name": "Soul Core of Zantipi",
    "isSoulCore": true,
    "armour": {"stats": ["Convert 40% of Requirements to Intelligence"]},
    "weapon": {"stats": ["Convert 40% of Requirements to Intelligence"]},
  },
  "soul core of opiloti": {
    "name": "Soul Core of Opiloti",
    "isSoulCore": true,
    "weapon": {"stats": ["40% increased Magnitude of Bleeding you inflict"]},
  },
  "soul core of puhuarte": {
    "name": "Soul Core of Puhuarte",
    "isSoulCore": true,
    "weapon": {"stats": ["40% increased Ignite Magnitude"]},
    "slots": {"gloves": {"stats": ["+2% to Maximum Fire Resistance"]}},
  },
  "soul core of tzamoto": {
    "name": "Soul Core of Tzamoto",
    "isSoulCore": true,
    "weapon": {"stats": ["60% increased Freeze Buildup"]},
  },
  "soul core of xopec": {
    "name": "Soul Core of Xopec",
    "isSoulCore": true,
    "weapon": {"stats": ["25% increased Magnitude of Shock you inflict"]},
  },
  "perfect desert rune": {
    "name": "Perfect Desert Rune",
    "armour": {"stats": ["+22% to Fire Resistance"]},
    "weapon": {"stats": ["Adds 17 to 20 Fire Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 18% of Damage as Extra Fire Damage"]},
  },
  "perfect glacial rune": {
    "name": "Perfect Glacial Rune",
    "armour": {"stats": ["+22% to Cold Resistance"]},
    "weapon": {"stats": ["Adds 16 to 20 Cold Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 18% of Damage as Extra Cold Damage"]},
  },
  "perfect stone rune": {
    "name": "Perfect Stone Rune",
    "armour": {"stats": ["+140 to Stun and Ailment Threshold"]},
    "weapon": {"stats": ["Causes 50% increased Stun Buildup"]},
    "caster": {"stats": ["Add 16% of maximum Energy Shield to your Stun Threshold"]},
  },
  "perfect storm rune": {
    "name": "Perfect Storm Rune",
    "armour": {"stats": ["+22% to Lightning Resistance"]},
    "weapon": {"stats": ["Adds 1 to 40 Lightning Damage"], "isLocalDefenceOrPhys": true},
    "caster": {"stats": ["Gain 18% of Damage as Extra Lightning Damage"]},
  },
};

function normalizeRuneStatTemplate(raw: string): string {
  return stripPobTags(raw)
    .toLowerCase()
    .replace(/^(?:bonded|羁绊)\s*[:：]\s*/i, '')
    .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Returns true if the item already has baked `{rune}` / `(rune)` implicit lines OR untagged
 * PoE 2 `0.1`–`0.4` pre-baked rune implicits (`Bonded:` or matching stat templates),
 * meaning unbaked `Rune:` header synthesis MUST be skipped to prevent double-counting.
 */
export function hasBakedRuneImplicits(
  item: Item,
  slot?: EquipmentSlotId | string,
  datasetRunes?: import('@webpob/core').Poe2RunesDataset | null,
): boolean {
  if ((item as Item & { __poe2RunesRefreshed?: boolean }).__poe2RunesRefreshed) {
    return false;
  }
  for (const line of [...item.implicits, ...item.explicits]) {
    if (/\{rune\}|\(rune\)|（符文）|^\s*(?:Bonded|羁绊)\s*[:：]/i.test(line)) return true;
  }
  if (item.rawText && /\{rune\}|\(rune\)|（符文）/i.test(item.rawText)) {
    return true;
  }
  if (item.implicits.length === 0) return false;

  const runesFound = extractRawRuneNames(item);
  if (runesFound.length === 0) return false;
  if (item.implicits.length < runesFound.length && item.implicits.length <= 1) {
    return false;
  }

  const slotCategory = classifyPoe2RuneSlotCategory(slot ?? 'Body Armour', item);
  const dsMap = buildCaseInsensitiveRuneMap(datasetRunes);
  const candidateKeys = resolveDatasetRuneCandidateKeys(slot ?? 'Body Armour', item, slotCategory);
  const extraSoulCoreKeys = extractExtraSoulCoreSlotKeys(item);
  const implicitTemplates = new Set(item.implicits.map(normalizeRuneStatTemplate));

  for (const rawRuneName of runesFound) {
    const lowerName = rawRuneName.trim().toLowerCase();
    const dsEntry = dsMap?.get(lowerName);
    if (dsEntry) {
      const subs = collectMatchingDatasetRuneSubEntries(dsEntry, candidateKeys, extraSoulCoreKeys);
      for (const sub of subs) {
        for (const l of [...(sub.lines ?? []), ...(sub.bonded ?? [])]) {
          if (implicitTemplates.has(normalizeRuneStatTemplate(l))) {
            return true;
          }
        }
      }
    }
    const fb = Object.prototype.hasOwnProperty.call(POE2_RUNE_CATALOG, lowerName)
      ? POE2_RUNE_CATALOG[lowerName]
      : undefined;
    const fbSub = fb?.[slotCategory];
    if (fbSub) {
      for (const l of fbSub.stats) {
        if (implicitTemplates.has(normalizeRuneStatTemplate(l))) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Extracts all `Rune: <name>` header entries from `item.rawText` or `(item as { runes?: string[] }).runes`.
 */
export function extractRawRuneNames(item: Item): string[] {
  const out: string[] = [];
  const itemWithRunes = item as Item & { runes?: string[] };
  if (Array.isArray(itemWithRunes.runes) && itemWithRunes.runes.length > 0) {
    for (const r of itemWithRunes.runes) {
      const canonical = resolvePoe2RuneNameToEn(r);
      if (canonical && !/^none$/i.test(canonical)) out.push(canonical);
    }
    return out;
  }
  if (!item.rawText) return out;
  const re = /^\s*Rune\s*[:：]\s*(.+?)\s*$/gim;
  let m: RegExpExecArray | null;
  while ((m = re.exec(item.rawText)) !== null) {
    const canonical = resolvePoe2RuneNameToEn(m[1]!);
    if (canonical && !/^none$/i.test(canonical)) out.push(canonical);
  }
  return out;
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
    const line = stripPobTags(raw);
    const m = line.match(
      /gains bonuses from Socketed Items as though it (?:was|were) (?:a |an )?(Body Armour|Helmet|Gloves|Boots|Tower Shield|Crest Shield|Shield|Buckler|Targe|Focus|Wand|Staff|Sceptre|Bow|Crossbow|Quarterstaff|Spear|Talisman|Flail|One Hand Mace|Two Hand Mace|Martial Weapon|Weapon)\b/i,
    );
    if (m) {
      return m[1]!.trim().toLowerCase();
    }
  }
  return null;
}

/**
 * Classifies an equipped PoE 2 item into its Rune / Soul Core slot category.
 */
export function classifyPoe2RuneSlotCategory(
  slot: EquipmentSlotId | string,
  item: Item,
): Poe2RuneSlotCategory {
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
      impersonated === 'two hand mace'
    ) {
      return 'weapon';
    }
    return 'armour';
  }

  if (
    slot === 'Helmet' ||
    slot === 'Body Armour' ||
    slot === 'Gloves' ||
    slot === 'Boots'
  ) {
    return 'armour';
  }

  const base = item.baseName.trim();
  if (isOffHandWeaponSlot(slot)) {
    if (item.armourStats || /\b(?:shield|buckler|targe|focus|quiver)\b/i.test(base)) {
      return 'armour';
    }
  }

  if (/\bsceptre\b/i.test(base)) {
    return 'sceptre';
  }

  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2');
  if (catalogBase?.itemType === 'Sceptre') return 'sceptre';
  if (catalogBase?.itemType === 'Wand' || catalogBase?.itemType === 'Staff') return 'caster';
  const wt = item.weaponStats?.weaponType ?? catalogBase?.weapon?.weaponType;
  if (
    wt === 'Wand' ||
    wt === 'Staff' ||
    /\b(?:wand|runic fork)\b/i.test(base) ||
    (/\bstaff\b|\bstaves\b/i.test(base) && !/quarterstaff/i.test(base)) ||
    (isMainHandWeaponSlot(slot) &&
      !item.weaponStats &&
      !item.armourStats &&
      !/\b(?:bow|crossbow|quarterstaff|mace|hammer|maul|club|spear|sword|axe|claw|dagger|flail|blade|sabre|kopis|claymore|montante|scimitar|falchion|kris|trap|talisman)\b/i.test(
        base,
      ))
  ) {
    return 'caster';
  }

  if (
    item.weaponStats || catalogBase?.weapon ||
    /\b(?:bow|crossbow|quarterstaff|mace|hammer|maul|club|spear|sword|axe|claw|dagger|flail|blade|sabre|kopis|claymore|montante|scimitar|falchion|kris|trap)\b/i.test(
      base,
    )
  ) {
    return 'weapon';
  }

  if (
    item.armourStats ||
    /\b(?:helmet|circlet|crown|tiara|helm|mask|hood|cap|robe|garb|plate|regalia|vestment|vest|coat|tunic|brigandine|doublet|jacket|cuirass|mantle|raiment|gloves|gauntlets|mitts|bracers|wraps|boots|greaves|sandals|shoes|slippers|sabatons|leggings|shield|buckler|targe|focus)\b/i.test(
      base,
    )
  ) {
    return 'armour';
  }

  if (isMainHandWeaponSlot(slot)) {
    return 'weapon';
  }
  return 'armour';
}

function extractExtraSoulCoreSlotKeys(item: Item): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = normalizeStatLineToEn(stripPobTags(raw));
    const m = line.match(
      /^This item gains bonuses from Socketed Soul Cores as though it (?:was|were) also (?:a |an )?(.+)$/i,
    );
    if (!m) continue;
    const key = m[1]!.trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

interface SocketedEffectMultipliers {
  augmentMult: number;
  runeMult: number;
  soulCoreMult: number;
  idolMult: number;
}

function getSocketedEffectMultipliers(item: Item): SocketedEffectMultipliers {
  let augmentPct = 0;
  let runeOnlyPct = 0;
  let soulCoreOnlyPct = 0;
  let idolOnlyPct = 0;
  for (const raw of [...item.implicits, ...item.explicits]) {
    const line = normalizeStatLineToEn(stripPobTags(raw));
    let m = line.match(/^(\d+)% increased effect of Socketed Soul Cores$/i);
    if (m) {
      soulCoreOnlyPct += Number(m[1]);
      continue;
    }
    m = line.match(/^(\d+)% increased effect of Socketed Runes$/i);
    if (m) {
      runeOnlyPct += Number(m[1]);
      continue;
    }
    m = line.match(/^(\d+)% increased effect of Socketed Idols$/i);
    if (m) {
      idolOnlyPct += Number(m[1]);
      continue;
    }
    m = line.match(/^(\d+)% increased effect of Socketed Runes and Soul Cores$/i);
    if (m) {
      runeOnlyPct += Number(m[1]);
      soulCoreOnlyPct += Number(m[1]);
      continue;
    }
    m = line.match(/^(\d+)% increased effect of Socketed Augment Items$/i);
    if (m) {
      augmentPct += Number(m[1]);
      continue;
    }
  }
  return {
    augmentMult: 1 + augmentPct / 100,
    runeMult: 1 + (augmentPct + runeOnlyPct) / 100,
    soulCoreMult: 1 + (augmentPct + soulCoreOnlyPct) / 100,
    idolMult: 1 + (augmentPct + idolOnlyPct) / 100,
  };
}

function getAugmentEffectMultiplier(
  augType: string | undefined,
  canonicalName: string,
  mults: SocketedEffectMultipliers,
): number {
  if (augType === 'Idol') return mults.idolMult;
  if (augType === 'SoulCore' || (!augType && /soul core/i.test(canonicalName))) {
    return mults.soulCoreMult;
  }
  if (augType === 'Rune') return mults.runeMult;
  return mults.augmentMult;
}

function translateUnparsedRuneStatLine(
  line: string,
  source: string,
): Mod[] | null {
  // Soul Core of Topotante: "Attacks with this Weapon Penetrate 15% Elemental Resistances"
  let m = line.match(
    /^Attacks with this Weapon Penetrate (\d+)% Elemental Resistances?$/i,
  );
  if (m) {
    const v = Number(m[1]);
    return [
      mkMod('FirePenetration', 'BASE', v, source, ModFlag.Attack),
      mkMod('ColdPenetration', 'BASE', v, source, ModFlag.Attack),
      mkMod('LightningPenetration', 'BASE', v, source, ModFlag.Attack),
    ];
  }

  // Soul Core of Citaqualotl on Weapon: "30% increased Elemental Damage with Attacks"
  m = line.match(/^(\d+)% increased Elemental Damage with Attacks$/i);
  if (m) {
    return [mkMod('ElementalDamage', 'INC', Number(m[1]), source, ModFlag.Attack)];
  }

  // Inspiration Rune on Armour: "15% increased Energy Shield Recharge Rate"
  m = line.match(/^(\d+)% increased Energy Shield Recharge Rate$/i);
  if (m) {
    return [mkMod('EnergyShieldRecharge', 'INC', Number(m[1]), source)];
  }

  // Stone Rune on Armour: "+40 to Stun Threshold"
  m = line.match(/^\+(\d+) to Stun Threshold$/i);
  if (m) {
    return [mkMod('StunThreshold', 'BASE', Number(m[1]), source)];
  }

  // Soul Core of Azcapa on Armour: "10% increased Rarity of Items found"
  m = line.match(/^(\d+)% increased Rarity of Items found$/i);
  if (m) {
    return [mkMod('LootRarity', 'INC', Number(m[1]), source)];
  }

  return null;
}

interface DatasetRuneSubEntry {
  type?: string;
  localMod?: boolean;
  isLocalBaked?: boolean;
  lines?: string[];
  bonded?: string[];
}

const LOCAL_IDOL_BONDED_UNLOCK_RE =
  /(?:Other\s+)?Idols\s+socketed\s+in\s+this\s+item\s+gain\s+the\s+benefits\s+of\s+their\s+Bonded\s+modifiers/i;

function isLocalIdolBondedUnlockLine(rawLine: string): boolean {
  const clean = normalizeStatLineToEn(stripPobTags(rawLine));
  return LOCAL_IDOL_BONDED_UNLOCK_RE.test(clean);
}

function resolveDatasetRuneCandidateKeys(
  slot: EquipmentSlotId | string,
  item: Item,
  slotCategory: Poe2RuneSlotCategory,
): string[] {
  const keys: string[] = [];
  const baseLower = item.baseName.trim().toLowerCase();
  const catalogBase = getBaseItemStats(item.baseName, 0, 'poe2');
  const weapon = item.weaponStats ?? catalogBase?.weapon;
  const wt = weapon?.weaponType;
  const twoHanded = Boolean(weapon?.twoHanded);

  const impersonated = extractImpersonatedRuneSlotKey(item);
  if (impersonated) {
    if (impersonated === 'martial weapon') {
      return ['weapon'];
    }
    if (impersonated === 'shield') return ['shield', 'armour'];
    if (['buckler', 'targe', 'crest shield', 'tower shield'].includes(impersonated)) {
      return [...new Set([resolveShieldRuneKey(impersonated, undefined, undefined), 'shield', 'armour'])];
    }
    if (impersonated === 'wand' || impersonated === 'staff') {
      return [impersonated, 'caster'];
    }
    if (impersonated === 'sceptre') {
      return ['sceptre', 'caster'];
    }
    if (['body armour', 'helmet', 'gloves', 'boots', 'focus', 'armour'].includes(impersonated)) {
      return [...new Set([impersonated, 'armour'])];
    }
    return [impersonated];
  }

  if (slot === 'Helmet') {
    if (!keys.includes('helmet')) keys.push('helmet');
  }
  else if (slot === 'Body Armour') keys.push('body armour');
  else if (slot === 'Gloves') keys.push('gloves');
  else if (slot === 'Boots') keys.push('boots');
  else if (isOffHandWeaponSlot(slot)) {
    if (/\bfocus\b/.test(baseLower)) keys.push('focus');
    else if (item.armourStats || catalogBase?.armour || /\b(?:shield|buckler|targe)\b/.test(baseLower)) {
      keys.push(resolveShieldRuneKey(item.baseName, catalogBase?.craftTags, item.armourStats ?? catalogBase?.armour), 'shield');
    }
  }

  if (/\bsceptre\b/.test(baseLower) || slotCategory === 'sceptre') {
    keys.push('sceptre', 'caster');
  } else if (wt === 'Wand' || /\b(?:wand|runic fork)\b/.test(baseLower)) {
    keys.push('wand', 'caster');
  } else if (
    (wt === 'Staff' || /\bstaff\b|\bstaves\b/.test(baseLower)) &&
    !/quarterstaff/.test(baseLower)
  ) {
    keys.push('staff', 'caster');
  } else if (wt === 'Quarterstaff' || /quarterstaff|warstaff/.test(baseLower)) {
    keys.push('quarterstaff', 'weapon');
  } else if (wt === 'Bow' || /\bbow\b/.test(baseLower)) {
    keys.push('bow', 'weapon');
  } else if (wt === 'Crossbow' || /crossbow/.test(baseLower)) {
    keys.push('crossbow', 'weapon');
  } else if (wt === 'Sword' && !/\bspear\b/.test(baseLower)) {
    keys.push(twoHanded ? 'two hand sword' : 'one hand sword', 'sword', 'weapon');
  } else if (wt === 'Dagger') {
    keys.push('dagger', 'weapon');
  } else if (wt === 'Trap') {
    keys.push('trap', 'weapon');
  } else if (wt === 'Spear' || /\bspear\b/.test(baseLower)) {
    keys.push('spear', 'weapon');
  } else if (/\btalisman\b/.test(baseLower)) {
    keys.push('talisman', 'weapon');
  } else if (/\bflail\b/.test(baseLower)) {
    keys.push('flail', 'weapon');
  } else if (wt === 'Mace' || /\bmace\b|\bhammer\b|\bmaul\b|\bclub\b/.test(baseLower)) {
    keys.push(twoHanded ? 'two hand mace' : 'one hand mace', 'weapon');
  } else if (slotCategory === 'caster') {
    keys.push('caster');
  } else if (slotCategory === 'weapon') {
    keys.push('weapon');
  }

  if (!keys.includes(slotCategory)) {
    keys.push(slotCategory);
  }
  if (slotCategory === 'armour' && !keys.includes('armour')) {
    keys.push('armour');
  }
  return [...new Set(keys)];
}

function collectMatchingDatasetRuneSubEntries(
  dsEntry: { canonicalName: string; slots: Record<string, DatasetRuneSubEntry> },
  candidateKeys: readonly string[],
  extraSoulCoreKeys: readonly string[],
): DatasetRuneSubEntry[] {
  const out: DatasetRuneSubEntry[] = [];
  const seenKeys = new Set<string>();
  const seenObjs = new Set<DatasetRuneSubEntry>();
  let hasLines = false;
  let hasBonded = false;
  for (const k of candidateKeys) {
    if (seenKeys.has(k)) continue;
    const sub = dsEntry.slots[k] ?? (k === 'shield' && candidateKeys[0] === 'shield' ? dsEntry.slots['tower shield'] : undefined);
    if (!sub || seenObjs.has(sub)) continue;
    const subHasLines = Array.isArray(sub.lines) && sub.lines.length > 0;
    const subHasBonded = Array.isArray(sub.bonded) && sub.bonded.length > 0;
    // Complement specific slot buckets (`wand`, `staff`, `body armour`) with broad buckets
    // (`caster`, `armour`) ONLY for missing `lines` or missing `bonded` — never stack a broad
    // bucket's `lines` on top of a specific bucket that already provided `lines`.
    if (hasLines && subHasLines) {
      if (subHasBonded && !hasBonded) {
        seenKeys.add(k);
        seenObjs.add(sub);
        out.push({ ...sub, lines: [] });
        hasBonded = true;
      }
      continue;
    }
    if (hasBonded && subHasBonded) {
      if (subHasLines && !hasLines) {
        seenKeys.add(k);
        seenObjs.add(sub);
        out.push({ ...sub, bonded: [] });
        hasLines = true;
      }
      continue;
    }
    seenKeys.add(k);
    seenObjs.add(sub);
    out.push(sub);
    if (subHasLines) hasLines = true;
    if (subHasBonded) hasBonded = true;
  }
  for (const scKey of extraSoulCoreKeys) {
    if (seenKeys.has(scKey) || candidateKeys.includes(scKey)) continue;
    const sub = dsEntry.slots[scKey] ?? (scKey === 'shield' ? dsEntry.slots['tower shield'] : undefined);
    if (sub && sub.type === 'SoulCore' && !seenObjs.has(sub)) {
      seenKeys.add(scKey);
      seenObjs.add(sub);
      out.push(sub);
    }
  }
  return out;
}

/**
 * Returns true when a PoE 2 rune/idol stat line is a local armour/shield or local weapon modifier
 * on the given item and MUST be routed through `localItem.ts` rather than global `ModDB`.
 */
export function isLocalPoe2RuneStatLine(
  rawLine: string,
  slot: EquipmentSlotId | string,
  item: Item,
): boolean {
  const line = normalizeStatLineToEn(stripPobTags(rawLine))
    .replace(/^Bonded\s*:\s*/i, '')
    .trim();
  if (!line) return false;

  const slotCategory = classifyPoe2RuneSlotCategory(slot, item);
  if (slotCategory === 'armour') {
    const baseStats = getBaseItemStats(item.baseName, 0, 'poe2');
    const isShield =
      /\b(?:shield|buckler|targe)\b/i.test(item.baseName) ||
      Boolean(baseStats?.armour?.blockChance || item.armourStats?.blockChance);
    if (
      /^\+\d+ to (?:Armour|Evasion Rating|maximum Energy Shield|Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield|(?:maximum )?(?:Runic )?Ward)$/i.test(
        line,
      )
    ) {
      return true;
    }
    if (
      /^\d+% (?:increased|reduced) (?:Armour|Evasion Rating|(?:maximum )?Energy Shield|Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield|Defences|(?:maximum )?(?:Runic )?Ward)$/i.test(
        line,
      )
    ) {
      return true;
    }
    if (
      isShield &&
      (/^\+\d+% Chance to Block$/i.test(line) ||
        /^\d+% (?:increased|reduced) (?:Block Chance|Chance to Block)$/i.test(line))
    ) {
      return true;
    }
    return false;
  }

  if (slotCategory === 'weapon') {
    if (/\b(?:with\s+Attacks?|with\s+Attack\s+Skills?|to\s+Attacks?|to\s+Spells?|for\s+Spells?|Global)\b/i.test(line)) {
      return false;
    }
    if (/^Adds \d+ to \d+ (?:Physical|Fire|Cold|Lightning|Chaos) Damage$/i.test(line)) {
      return true;
    }
    if (
      /^\d+(?:\.\d+)?% (?:increased|reduced) (?:Physical Damage|Attack Speed|Critical (?:Strike|Hit) Chance)$/i.test(
        line,
      ) ||
      /^\+\d+(?:\.\d+)?% to Critical (?:Strike|Hit) Chance$/i.test(line) ||
      /^Has \d+(?:\.\d+)?% (?:increased|reduced) (?:Elemental|Fire|Cold|Lightning) Damage$/i.test(line)
    ) {
      return true;
    }
    const baseWeaponType =
      item.weaponStats?.weaponType ?? getBaseItemStats(item.baseName, 0, 'poe2')?.weapon?.weaponType;
    if (
      (baseWeaponType === 'Crossbow' || /crossbow/i.test(item.baseName)) &&
      /^\d+(?:\.\d+)?% (?:increased|reduced) Reload Speed$/i.test(line)
    ) {
      return true;
    }
  }

  return false;
}

function buildCaseInsensitiveRuneMap(
  dataset: import('@webpob/core').Poe2RunesDataset | null | undefined,
): Map<string, { canonicalName: string; slots: Record<string, DatasetRuneSubEntry> }> | null {
  if (!dataset || typeof dataset !== 'object' || !dataset.runes || typeof dataset.runes !== 'object') {
    return null;
  }
  const map = new Map<string, { canonicalName: string; slots: Record<string, DatasetRuneSubEntry> }>();
  for (const [name, val] of Object.entries(dataset.runes)) {
    if (val && typeof val === 'object') {
      map.set(name.trim().toLowerCase(), {
        canonicalName: name,
        slots: val as Record<string, DatasetRuneSubEntry>,
      });
    }
  }
  return map;
}

/**
 * Resolves ONLY local-baked rune stat lines (`16% increased Armour, Evasion and Energy Shield`,
 * `18% increased Physical Damage`, `Adds 13 to 16 Fire Damage`, etc.) for a PoE 2 item whose
 * local stats have NOT been precomputed in headers (`!item.localStatsPrecomputed`), so
 * `resolveItemEffectiveStats` includes socketed Iron/Tempered/Elemental Runes in local weapon & armour calculations.
 */
export function resolvePoe2ItemLocalRuneLines(
  slot: EquipmentSlotId | string,
  item: Item,
  datasetRunes?: import('@webpob/core').Poe2RunesDataset | null,
  opts?: { allowBonded?: boolean },
): string[] {
  if (hasBakedRuneImplicits(item, slot, datasetRunes)) return [];
  const runesFound = extractRawRuneNames(item);
  if (runesFound.length === 0) return [];

  const slotCategory = classifyPoe2RuneSlotCategory(slot, item);
  const effectMults = getSocketedEffectMultipliers(item);
  const dsMap = buildCaseInsensitiveRuneMap(datasetRunes);
  const candidateKeys = resolveDatasetRuneCandidateKeys(slot, item, slotCategory);
  // Extra Soul Core slot bonuses (`as though it was also a <Slot>`) are owned exclusively by
  // `localItem.ts` (`applyPoe2SocketedAugmentBonuses`) for both baked and unbaked items, so
  // `resolvePoe2ItemLocalRuneLines` resolves only native/impersonated `candidateKeys`.
  const resolvedRunes = runesFound.map((rawRuneName) => {
    const lowerName = rawRuneName.trim().toLowerCase();
    const dsEntry = dsMap?.get(lowerName);
    const subs = dsEntry
      ? collectMatchingDatasetRuneSubEntries(dsEntry, candidateKeys, [])
      : [];
    const isIdolUnlockSource = subs.some(
      (sub) => Array.isArray(sub.lines) && sub.lines.some(isLocalIdolBondedUnlockLine),
    );
    return { rawRuneName, lowerName, dsEntry, subs, isIdolUnlockSource };
  });
  const hasItemIdolsUseBondedLine = [...item.implicits, ...item.explicits].some(
    isLocalIdolBondedUnlockLine,
  );
  const hasRuneIdolsUseBonded = resolvedRunes.some((r) => r.isIdolUnlockSource);
  const allowIdolBonded = Boolean(hasItemIdolsUseBondedLine || hasRuneIdolsUseBonded);

  const out: string[] = [];

  for (const { lowerName, dsEntry, subs, isIdolUnlockSource } of resolvedRunes) {
    if (dsEntry) {
      for (const sub of subs) {
        const mult = getAugmentEffectMultiplier(sub.type, dsEntry.canonicalName, effectMults);
        if (!item.localStatsPrecomputed && sub.isLocalBaked && Array.isArray(sub.lines)) {
          for (const l of sub.lines) {
            out.push(mult !== 1 ? scaleStatLineNumeric(l, mult) : l);
          }
        }
        if (Array.isArray(sub.bonded) && sub.bonded.length > 0) {
          const isIdol = sub.type === 'Idol';
          const unlockedByIdol = allowIdolBonded && isIdol && !isIdolUnlockSource;
          for (const bl of sub.bonded) {
            if (!isLocalPoe2RuneStatLine(bl, slot, item)) continue;
            const scaled = mult !== 1 ? scaleStatLineNumeric(bl, mult) : bl;
            if (opts?.allowBonded === true || unlockedByIdol) {
              out.push(scaled);
            } else if (opts?.allowBonded === undefined) {
              out.push(`Bonded: ${scaled}`);
            }
          }
        }
      }
      continue;
    }

    if (item.localStatsPrecomputed) continue;
    const fallback = Object.prototype.hasOwnProperty.call(POE2_RUNE_CATALOG, lowerName)
      ? POE2_RUNE_CATALOG[lowerName]
      : undefined;
    const fbSubs: Poe2RuneEntry[] = [];
    if (fallback?.slots) {
      for (const k of candidateKeys) {
        const entry = fallback.slots[k];
        if (entry && !fbSubs.includes(entry)) fbSubs.push(entry);
      }
    }
    const catSub = fallback?.[slotCategory];
    if (catSub && !fbSubs.includes(catSub)) fbSubs.push(catSub);
    const mult = fallback?.isSoulCore ? effectMults.soulCoreMult : effectMults.runeMult;
    for (const fbSub of fbSubs) {
      if (fbSub.isLocalDefenceOrPhys) {
        for (const l of fbSub.stats) {
          out.push(mult !== 1 ? scaleStatLineNumeric(l, mult) : l);
        }
      }
    }
  }
  return out;
}

/**
 * Resolves PoE 2 unbaked `Rune: <Name>` / `Soul Core of <Name>` header lines on equipped items
 * when `item.implicits` does NOT already contain `{rune}` lines, while skipping local
 * defence/physical runes (`Iron Rune`, `Tempered Rune`, weapon flat elemental runes) handled
 * by item headers or `resolvePoe2ItemLocalRuneLines`.
 */
export function evaluatePoe2UnbakedSocketedRunes(
  equippedItems: ReadonlyArray<{ slot: EquipmentSlotId | string; item: Item }>,
  game: GameId,
  options?: EvaluatePoe2UnbakedRunesOptions,
): Poe2UnbakedRunesResult {
  const addedStatLines: Array<{ source: string; lines: string[] }> = [];
  const addedMods: Mod[] = [];
  const details: Poe2UnbakedRuneItemDetail[] = [];

  if (game !== 'poe2') {
    return { addedStatLines, addedMods, details };
  }

  const dsMap = buildCaseInsensitiveRuneMap(options?.datasetRunes);
  const lookupRune = (rawName: string): Poe2RuneDef | null => {
    const ext = options?.runesLookup?.lookupRune?.(rawName);
    if (ext) return ext;
    const key = rawName.trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(POE2_RUNE_CATALOG, key)
      ? (POE2_RUNE_CATALOG[key] ?? null)
      : null;
  };

  // Count total socketed Idols across all active equipped items for per-Idol scaling runes
  // such as Carved Majesty ("+3 to Spirit per Idol socketed in your Equipment").
  const isSocketedIdol = (rawRuneName: string): boolean => {
    const lowerName = rawRuneName.trim().toLowerCase();
    const dsEntry = dsMap?.get(lowerName);
    if (dsEntry) {
      return Object.values(dsEntry.slots).some((sub) => sub?.type === 'Idol');
    }
    return /\bidol\b/i.test(lowerName) || lowerName === 'carved majesty';
  };
  let totalSocketedIdols = 0;
  for (const { item } of equippedItems) {
    for (const rawRuneName of extractRawRuneNames(item)) {
      if (isSocketedIdol(rawRuneName)) {
        totalSocketedIdols += 1;
      }
    }
  }
  const SPIRIT_PER_IDOL_RE = /^\+?(\d+)\s+to\s+Spirit\s+per\s+Idol\s+socketed\s+in\s+your\s+Equipment$/i;
  const emitSpiritPerIdolMods = (lines: readonly string[], source: string): void => {
    if (totalSocketedIdols <= 0) return;
    for (const rawLine of lines) {
      const m = stripPobTags(rawLine).match(SPIRIT_PER_IDOL_RE);
      if (m) {
        addedMods.push(mkMod('Spirit', 'BASE', Number(m[1]) * totalSocketedIdols, source));
      }
    }
  };

  for (const { slot, item } of equippedItems) {
    const runesFound = extractRawRuneNames(item);
    const bakedSrc = `PoE 2 Rune (${slot}): ${item.name}`;
    // Evaluate dynamic per-Idol mods (e.g. Carved Majesty) even when `{rune}` implicits are baked
    emitSpiritPerIdolMods([...item.implicits, ...item.explicits], bakedSrc);

    if (runesFound.length === 0) continue;

    const slotCategory = classifyPoe2RuneSlotCategory(slot, item);

    // Never double-count items that already have `{rune}` / `(rune)` or pre-baked implicit lines!
    if (hasBakedRuneImplicits(item, slot, options?.datasetRunes)) {
      details.push({
        slot,
        itemName: item.name,
        slotCategory,
        runesFound,
        appliedRunes: [],
        skippedRunes: [],
        skippedEntireItemReason: 'already-baked-rune-implicits',
      });
      continue;
    }

    const hasArmourHeader = Boolean(
      item.armourStats &&
        ((item.armourStats.armour ?? 0) > 0 ||
          (item.armourStats.evasion ?? 0) > 0 ||
          (item.armourStats.energyShield ?? 0) > 0),
    );
    const hasWeaponHeader = Boolean(
      item.weaponStats &&
        (item.weaponStats.physicalMin > 0 || item.weaponStats.physicalMax > 0),
    );
    const effectMults = getSocketedEffectMultipliers(item);
    const candidateKeys = resolveDatasetRuneCandidateKeys(slot, item, slotCategory);
    // Extra Soul Core slot bonuses (`as though it was also a <Slot>`) are owned exclusively by
    // `localItem.ts` (`applyPoe2SocketedAugmentBonuses`), preventing double-counting on unbaked items.
    const resolvedRunes = runesFound.map((rawRuneName) => {
      const lowerName = rawRuneName.trim().toLowerCase();
      const dsEntry = !options?.runesLookup ? dsMap?.get(lowerName) : undefined;
      const subs = dsEntry
        ? collectMatchingDatasetRuneSubEntries(dsEntry, candidateKeys, [])
        : [];
      const isIdolUnlockSource = subs.some(
        (sub) => Array.isArray(sub.lines) && sub.lines.some(isLocalIdolBondedUnlockLine),
      );
      return { rawRuneName, lowerName, dsEntry, subs, isIdolUnlockSource };
    });
    const hasItemIdolsUseBondedLine = [...item.implicits, ...item.explicits].some(
      isLocalIdolBondedUnlockLine,
    );
    const hasRuneIdolsUseBonded = resolvedRunes.some((r) => r.isIdolUnlockSource);
    const allowIdolBonded = Boolean(hasItemIdolsUseBondedLine || hasRuneIdolsUseBonded);

    const itemStatLines: string[] = [];
    const appliedRunes: string[] = [];
    const skippedRunes: Array<{ name: string; reason: string }> = [];
    const src = `PoE 2 Rune (${slot}): ${item.name}`;

    for (const { rawRuneName, dsEntry, subs, isIdolUnlockSource } of resolvedRunes) {
      if (dsEntry) {
        if (subs.length === 0) {
          skippedRunes.push({
            name: rawRuneName,
            reason: `unsupported-slot-category:${slotCategory}`,
          });
          continue;
        }

        let appliedAnyForRune = false;
        let onlyLocalBaked = true;
        for (const sub of subs) {
          const isIdol = sub.type === 'Idol';
          // Upstream PoB2 #2827 (`fromIdolUnlockSource`): a local Idol unlock only unlocks OTHER
          // Idols socketed in the same item, never the Idol that grants the unlock itself.
          // Global Bonded unlock (`options.allowBonded`) still unlocks all Bonded modifiers.
          const includeBonded = Boolean(
            options?.allowBonded || (allowIdolBonded && isIdol && !isIdolUnlockSource),
          );
          // Bonded local armour/weapon mods are routed through `resolvePoe2ItemLocalRuneLines` -> `localItem.ts`.
          const bondedLines =
            includeBonded && Array.isArray(sub.bonded)
              ? sub.bonded.filter((bl) => !isLocalPoe2RuneStatLine(bl, slot, item))
              : [];

          const baseLines = sub.isLocalBaked ? [] : (sub.lines ?? []);
          const linesToApply = [...baseLines, ...bondedLines];
          if (linesToApply.length === 0) continue;

          onlyLocalBaked = false;
          appliedAnyForRune = true;
          const mult = getAugmentEffectMultiplier(sub.type, dsEntry.canonicalName, effectMults);
          for (const rawStat of linesToApply) {
            const effectiveLine =
              mult !== 1 ? scaleStatLineNumeric(rawStat, mult) : rawStat;
            const directMods = translateUnparsedRuneStatLine(effectiveLine, src);
            if (directMods && directMods.length > 0) {
              addedMods.push(...directMods);
            } else {
              itemStatLines.push(effectiveLine);
            }
          }
        }
        if (appliedAnyForRune) {
          appliedRunes.push(dsEntry.canonicalName);
        } else if (onlyLocalBaked && subs.some((s) => s.isLocalBaked)) {
          skippedRunes.push({
            name: rawRuneName,
            reason: 'local-baked-handled-in-local-item',
          });
        }
        continue;
      }

      const def = lookupRune(rawRuneName);
      if (!def) {
        skippedRunes.push({ name: rawRuneName, reason: 'unknown-rune' });
        continue;
      }

      const fbEntries: Poe2RuneEntry[] = [];
      if (def.slots) {
        for (const k of candidateKeys) {
          const e = def.slots[k];
          if (e && !fbEntries.includes(e)) fbEntries.push(e);
        }
      }
      const catEntry =
        def[slotCategory] ??
        (slotCategory === 'sceptre' ? def.weapon ?? def.caster : undefined);
      if (catEntry && !fbEntries.includes(catEntry)) {
        fbEntries.push(catEntry);
      }
      if (fbEntries.length === 0) {
        skippedRunes.push({
          name: rawRuneName,
          reason: `unsupported-slot-category:${slotCategory}`,
        });
        continue;
      }

      const mult = def.isSoulCore ? effectMults.soulCoreMult : effectMults.runeMult;
      let appliedAnyFb = false;
      for (const entry of fbEntries) {
        // Skip local defence/physical runes that PoB 2 already bakes into item header stats
        if (entry.isLocalDefenceOrPhys) {
          if (slotCategory === 'armour' && hasArmourHeader) {
            skippedRunes.push({
              name: rawRuneName,
              reason: 'local-armour-already-in-header',
            });
            continue;
          }
          if (slotCategory === 'weapon' && hasWeaponHeader) {
            skippedRunes.push({
              name: rawRuneName,
              reason: 'local-weapon-phys-already-in-header',
            });
            continue;
          }
        }

        if (entry.stats.length === 0) continue;
        appliedAnyFb = true;
        for (const rawStat of entry.stats) {
          const effectiveLine =
            mult !== 1 ? scaleStatLineNumeric(rawStat, mult) : rawStat;
          const directMods = translateUnparsedRuneStatLine(effectiveLine, src);
          if (directMods && directMods.length > 0) {
            addedMods.push(...directMods);
          } else {
            itemStatLines.push(effectiveLine);
          }
        }
      }
      if (appliedAnyFb) {
        appliedRunes.push(def.name);
      }
    }

    if (itemStatLines.length > 0) {
      emitSpiritPerIdolMods(itemStatLines, src);
      addedStatLines.push({
        source: src,
        lines: itemStatLines,
      });
    }

    details.push({
      slot,
      itemName: item.name,
      slotCategory,
      runesFound,
      appliedRunes,
      skippedRunes,
    });
  }

  return {
    addedStatLines,
    addedMods,
    details,
  };
}
