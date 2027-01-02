import type { EquipmentSlotId, GameId, Item, ItemModLine, Locale } from '@webpob/core';
import { canonicalizePoe2Catalyst, formatItemToPobText } from '@webpob/codec';
import { explicitResistanceMagnitude, resistanceScaleBonus, type CraftedCoreItem } from '@webpob/craft';
import { isProsperoCoinSlot, isShieldItemType } from '@webpob/core';
import {
  addModExclusions,
  baseMatchesEquipmentSlot,
  getAvailablePoolsForGame,
  getLocalizedBaseName,
  getItemModById,
  hasOfficialCraftModsLoaded,
  hasModExclusion,
  matchItemModLineToCraftFamily,
  queryCraftModFamilies,
  resolveBaseItemName,
  type BaseItemStatsEntry,
  type CraftModFamily,
  type CraftModPoolId,
  type CraftModTier,
} from '@webpob/data';
import { localizeStatLine, normalizeStatLineToEn, toSimplifiedZh, toTraditionalZh } from '@webpob/i18n';

export type WorkbenchPool = CraftModPoolId | 'alloy';
export type WorkbenchSlotId = EquipmentSlotId | 'Jewel';
export type CraftCategory = 'weapon' | 'armour' | 'accessory';
export type AffixKind = 'prefix' | 'suffix';

export type Poe1InfluenceId = 'Shaper' | 'Elder' | 'Crusader' | 'Hunter' | 'Redeemer' | 'Warlord';

export interface Poe1InfluenceDef {
  id: Poe1InfluenceId;
  header: string;
  tag: string;
  labelEn: string;
  labelZh: string;
  labelZhTw: string;
}

export const POE1_INFLUENCES: readonly Poe1InfluenceDef[] = [
  { id: 'Shaper', header: 'Shaper Item', tag: 'shaper', labelEn: 'Shaper', labelZh: '塑界者', labelZhTw: '塑界者' },
  { id: 'Elder', header: 'Elder Item', tag: 'elder', labelEn: 'Elder', labelZh: '裂界者', labelZhTw: '尊師' },
  { id: 'Crusader', header: 'Crusader Item', tag: 'crusader', labelEn: 'Crusader', labelZh: '圣战者', labelZhTw: '聖戰軍王' },
  { id: 'Hunter', header: 'Hunter Item', tag: 'hunter', labelEn: 'Hunter', labelZh: '狩猎者', labelZhTw: '狩獵者' },
  { id: 'Redeemer', header: 'Redeemer Item', tag: 'redeemer', labelEn: 'Redeemer', labelZh: '救赎者', labelZhTw: '救贖者' },
  { id: 'Warlord', header: 'Warlord Item', tag: 'warlord', labelEn: 'Warlord', labelZh: '督军', labelZhTw: '總督軍' },
];

export type Poe1SocketColor = 'R' | 'G' | 'B' | 'W' | 'A';
export interface Poe1SocketNode {
  color: Poe1SocketColor;
  linkedToNext: boolean;
}

export function getPoe1InfluenceLabel(id: Poe1InfluenceId, locale: Locale): string {
  const def = POE1_INFLUENCES.find((entry) => entry.id === id);
  if (!def) return id;
  return locale === 'en' ? def.labelEn : locale === 'zh-TW' ? def.labelZhTw : def.labelZh;
}

export function extractPoe1Influences(rawText?: string): Poe1InfluenceId[] {
  if (!rawText) return [];
  const found: Poe1InfluenceId[] = [];
  for (const def of POE1_INFLUENCES) {
    const re = new RegExp(`^\\s*${def.header}\\s*$`, 'im');
    if (re.test(rawText)) found.push(def.id);
    if (found.length >= 2) break;
  }
  return found;
}

export function extractPoe1SpecialFlags(rawText?: string): {
  exarch: boolean;
  eater: boolean;
  synthesised: boolean;
} {
  if (!rawText) return { exarch: false, eater: false, synthesised: false };
  return {
    exarch: /^\s*Searing Exarch Item\s*$/im.test(rawText),
    eater: /^\s*Eater of Worlds Item\s*$/im.test(rawText),
    synthesised: /^\s*Synthesised Item\s*$/im.test(rawText),
  };
}

const ALL_POE1_SPECIAL_HEADER_RE =
  /^\s*(?:Shaper Item|Elder Item|Crusader Item|Hunter Item|Redeemer Item|Warlord Item|Searing Exarch Item|Eater of Worlds Item|Synthesised Item)\s*$/i;

export function appendPoe1InfluenceHeaders(
  rawText: string,
  influences: readonly Poe1InfluenceId[],
  extra?: { exarch?: boolean; eater?: boolean; synthesised?: boolean },
): string {
  const cleanedLines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !ALL_POE1_SPECIAL_HEADER_RE.test(line));
  const headers: string[] = [];
  if (extra?.exarch) headers.push('Searing Exarch Item');
  if (extra?.eater) headers.push('Eater of Worlds Item');
  if (extra?.synthesised) headers.push('Synthesised Item');
  if (!extra?.exarch && !extra?.eater && !extra?.synthesised) {
    for (const inf of influences.slice(0, 2)) {
      const def = POE1_INFLUENCES.find((entry) => entry.id === inf);
      if (def && !headers.includes(def.header)) headers.push(def.header);
    }
  }
  if (headers.length === 0) return cleanedLines.join('\n');
  // Insert influence headers before trailing Corrupted / Mirrored lines if present
  const tailIdx = cleanedLines.findIndex((line) => /^(?:Corrupted|Mirrored)$/i.test(line.trim()));
  if (tailIdx >= 0) {
    return [
      ...cleanedLines.slice(0, tailIdx),
      ...headers,
      ...cleanedLines.slice(tailIdx),
    ].join('\n');
  }
  return [...cleanedLines, ...headers].join('\n');
}

function inferInfluenceFactionFromAffixName(affix?: string): Poe1InfluenceId | null {
  if (!affix) return null;
  if (/Shaper|Shaping/i.test(affix)) return 'Shaper';
  if (/Elder/i.test(affix)) return 'Elder';
  if (/Crusader|Crusade/i.test(affix)) return 'Crusader';
  if (/Hunter|Hunt/i.test(affix)) return 'Hunter';
  if (/Redeemer|Redemption/i.test(affix)) return 'Redeemer';
  if (/Warlord|Conquest/i.test(affix)) return 'Warlord';
  return null;
}

export function filterInfluenceFamilyForFactions(
  family: CraftModFamily,
  factions: readonly Poe1InfluenceId[],
): CraftModFamily | null {
  if (family.pool !== 'influence' || factions.length === 0) return family;
  const factionTags = new Set(factions.map((f) => f.toLowerCase()));
  const familyFactions = POE1_INFLUENCES.map((d) => d.tag).filter((tag) => family.modTags.includes(tag));
  if (familyFactions.length > 0 && !familyFactions.some((tag) => factionTags.has(tag))) {
    return null;
  }
  if (familyFactions.length <= 1) return family;
  const matchingTiers = family.tiers.filter((tier) => {
    const tierFaction = inferInfluenceFactionFromAffixName(tier.affix);
    return !tierFaction || factionTags.has(tierFaction.toLowerCase());
  });
  if (matchingTiers.length === 0) return null;
  return {
    ...family,
    tiers: matchingTiers.map((tier, idx) => ({ ...tier, tier: idx + 1 })),
  };
}

export function isJewelWorkbenchSlot(slot: WorkbenchSlotId | string): boolean {
  return slot === 'Jewel' || /jewel/i.test(slot);
}

export function isMagicOnlyWorkbenchSlot(slot: WorkbenchSlotId, baseEntry?: BaseItemStatsEntry): boolean {
  return (
    isProsperoCoinSlot(slot) ||
    baseEntry?.itemType === "Prospero's Coin" ||
    slot.startsWith('Flask ') ||
    slot.startsWith('Charm ') ||
    baseEntry?.itemType === 'Flask' ||
    baseEntry?.itemType === 'Life Flask' ||
    baseEntry?.itemType === 'Mana Flask' ||
    baseEntry?.itemType === 'Tincture' ||
    baseEntry?.itemType === 'Charm'
  );
}

export function isPoe1QualityEditableSlot(
  slot: WorkbenchSlotId,
  baseName?: string,
  baseEntry?: BaseItemStatsEntry,
): boolean {
  if (isJewelWorkbenchSlot(slot) || baseEntry?.itemType === 'Jewel') return false;
  if (
    slot === 'Amulet' ||
    slot === 'Ring 1' ||
    slot === 'Ring 2' ||
    slot === 'Ring 3' ||
    slot === 'Belt' ||
    slot.startsWith('Charm ') ||
    slot.startsWith("Prospero's Coin ")
  ) {
    return false;
  }
  if (baseEntry?.itemType === 'Quiver' || baseEntry?.craftTags?.includes('quiver') || /Quiver$/i.test(baseName ?? '')) {
    return false;
  }
  return true;
}

export function isPoe1EldritchSlot(slot: WorkbenchSlotId): boolean {
  return slot === 'Helmet' || slot === 'Body Armour' || slot === 'Gloves' || slot === 'Boots';
}

export function isPoe1InfluenceableSlot(slot: WorkbenchSlotId): boolean {
  if (isJewelWorkbenchSlot(slot) || slot.startsWith('Flask ') || slot.startsWith('Charm ') || slot.startsWith('Graft ')) {
    return false;
  }
  return true;
}

export function getPoe1MaxSocketCount(
  slot: WorkbenchSlotId,
  baseName?: string,
  baseEntry?: BaseItemStatsEntry,
  item?: Pick<Item, 'name' | 'implicits' | 'explicits'>,
): number {
  const modText = [...(item?.implicits ?? []), ...(item?.explicits ?? [])].join('\n');
  if (/\bHas no Sockets\b/i.test(modText)) return 0;
  if (isJewelWorkbenchSlot(slot) || slot.startsWith('Flask ') || slot.startsWith('Charm ') || slot.startsWith('Graft ')) {
    return 0;
  }
  if (baseEntry?.itemType === 'Quiver' || baseEntry?.craftTags?.includes('quiver') || /Quiver$/i.test(baseName ?? '')) {
    return 0;
  }
  if (slot === 'Amulet') return 0;
  if (slot === 'Ring 1' || slot === 'Ring 2' || slot === 'Ring 3') {
    return /Unset Ring/i.test(baseName ?? '') || /Has 1 Socket/i.test(baseEntry?.implicit ?? '') || /\bHas 1 Socket\b/i.test(modText) ? 1 : 0;
  }
  if (slot === 'Belt') {
    let abyssTotal = 0;
    for (const m of modText.matchAll(/\bHas (\d+) Abyssal Sockets?\b/gi)) {
      abyssTotal += Number(m[1] ?? 0);
    }
    const baseFallback = /Darkness Enthroned/i.test(item?.name ?? '') || /Darkness Enthroned/i.test(baseName ?? '')
      ? 2
      : /Stygian Vise/i.test(baseName ?? '') || /Has \d+ Abyssal Socket/i.test(baseEntry?.implicit ?? '')
        ? 1
        : 0;
    return Math.min(6, Math.max(abyssTotal, baseFallback));
  }
  if (baseEntry?.socketLimit !== undefined && baseEntry.socketLimit > 0) {
    return Math.min(6, baseEntry.socketLimit);
  }
  if (slot === 'Body Armour') return 6;
  if (slot === 'Helmet' || slot === 'Gloves' || slot === 'Boots') return 4;
  if (slot.startsWith('Weapon')) {
    const isTwoHand =
      Boolean(baseEntry?.weapon?.twoHanded) ||
      Boolean(baseEntry?.craftTags?.includes('two_hand_weapon') || baseEntry?.craftTags?.includes('twohand')) ||
      /^(?:Bow|Staff|Warstaff|Two Hand)/i.test(baseEntry?.itemType ?? '');
    return isTwoHand ? 6 : 3;
  }
  return 0;
}

export function parsePoe1Sockets(sockets?: string): Poe1SocketNode[] {
  if (!sockets) return [];
  const trimmed = sockets.trim().toUpperCase();
  if (!trimmed) return [];
  const nodes: Poe1SocketNode[] = [];
  const groups = trimmed.split(/\s+/).filter(Boolean);
  for (const group of groups) {
    const tokens = group.split('-').filter((t): t is Poe1SocketColor => /^[RGBWA]$/.test(t));
    for (let i = 0; i < tokens.length; i++) {
      nodes.push({
        color: tokens[i]!,
        linkedToNext: i < tokens.length - 1,
      });
    }
  }
  return nodes;
}

export function formatPoe1Sockets(nodes: readonly Poe1SocketNode[]): string {
  if (nodes.length === 0) return '';
  let out = '';
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    out += node.color;
    if (i < nodes.length - 1) {
      out += node.linkedToNext ? '-' : ' ';
    }
  }
  return out;
}

export function countSockets(sockets?: string): number {
  if (!sockets) return 0;
  return (sockets.match(/[RGBWASJ]/gi) ?? []).length;
}

export const MAX_PREFIXES = 3;
export const MAX_SUFFIXES = 3;
export const MAX_WORKBENCH_AFFIX_SLOTS = 6;

export interface WorkbenchAffixDef {
  id: string;
  kind: AffixKind;
  category: CraftCategory;
  template: string;
  tags: readonly string[];
}

export interface ActiveWorkbenchAffix {
  defId: string;
  kind: AffixKind;
  template: string;
  tags: readonly string[];
  /** Roll position along the numeric range, clamped to 0..100. */
  roll: number;
  crafted: boolean;
  desecrated?: boolean;
  fractured?: boolean;
  veiled?: boolean;
  bloodforged?: boolean;
  forgemarkId?: string;
  forgemarkSide?: 'P' | 'S';
  pool?: WorkbenchPool;
  familyId?: string;
  group?: string;
  families?: readonly string[];
  tierId?: string;
  tierNumber?: number;
  ilvl?: number;
  affixName?: string;
}

export interface CatalystDef {
  id: string;
  labelEn: string;
  labelZh: string;
  tags: readonly string[];
}

export const WORKBENCH_CATALYSTS: readonly CatalystDef[] = [
  { id: '', labelEn: 'None', labelZh: '无催化剂', tags: [] },
  { id: 'Abrasive', labelEn: 'Abrasive (Attack)', labelZh: '研磨催化剂（攻击）', tags: ['attack'] },
  { id: 'Tempering', labelEn: 'Tempering (Defence)', labelZh: '回火催化剂（防御）', tags: ['defences', 'defence', 'energy_shield', 'armour', 'evasion'] },
  { id: 'Fertile', labelEn: 'Fertile (Life & Mana)', labelZh: '丰沃催化剂（生命与魔力）', tags: ['life', 'mana'] },
  { id: 'Prismatic', labelEn: 'Prismatic (Resistances)', labelZh: '棱光催化剂（抗性）', tags: ['resistance'] },
  { id: 'Turbulent', labelEn: 'Turbulent (Elemental)', labelZh: '湍流催化剂（元素）', tags: ['jewellery_elemental', 'elemental_damage'] },
  { id: 'Intrinsic', labelEn: 'Intrinsic (Attributes)', labelZh: '本质催化剂（属性）', tags: ['attribute'] },
  { id: 'Imbued', labelEn: 'Imbued (Caster)', labelZh: '灌注催化剂（施法）', tags: ['caster'] },
  { id: 'Noxious', labelEn: 'Noxious (Physical & Chaos)', labelZh: '剧毒催化剂（物理与混沌）', tags: ['physical_damage', 'chaos_damage'] },
  { id: 'Accelerating', labelEn: 'Accelerating (Speed)', labelZh: '加速催化剂（速度）', tags: ['speed'] },
  { id: 'Unstable', labelEn: 'Unstable (Critical)', labelZh: '不稳催化剂（暴击）', tags: ['critical'] },
];

const POE1_UNSCALABLE_IMPLICIT_RE =
  /(?:Modifier allowed|Modifier magnitudes|Has \d+ (?:Abyssal )?Socket|Can be Anointed|Can't use Flask|Cannot roll|Has Elder|Implicit Modifiers Cannot Be Changed|Properties are doubled|Trigger Level|Allocates\s|Grants Skill:|of .* Damage from Hits taken as|Left ring slot:|Right ring slot:|Fish Bite|Raised Zombies|Projectiles Pierce|Curses on you|Elemental Ailment Duration|Flasks applied to you|Charge on Kill|Maximum Quality)/i;

/** Infers PoE 1 Catalyst tag groups for a jewellery implicit line (excluding non-scalable lines). */
export function inferPoe1ImplicitCatalystTags(line: string): string[] {
  const clean = stripModAnnotations(line).trim();
  if (!clean || POE1_UNSCALABLE_IMPLICIT_RE.test(clean)) return [];
  const tags: string[] = [];
  if (
    (/\bmaximum Life\b/i.test(clean) && !/\b(?:their|enemy'?s|enemies'?|corpse'?s|monster'?s)\s+maximum Life\b/i.test(clean)) ||
    /\bLife per second\b|\bLife gained\b|\bLife Regeneration\b/i.test(clean)
  ) {
    tags.push('life');
  }
  if (/\bmaximum Mana\b|\bMana Regeneration\b|\bMana gained\b/i.test(clean)) tags.push('mana');
  if (/\bEnergy Shield\b|\bArmour\b|\bEvasion\b|\bGlobal Defences\b|\bPhysical Damage Reduction\b/i.test(clean)) {
    tags.push('defences');
  }
  if (/\bResistances?\b/i.test(clean)) tags.push('resistance');
  if (/\b(?:Strength|Dexterity|Intelligence|all Attributes|increased Attributes)\b/i.test(clean)) {
    tags.push('attribute');
  }
  if (/\bAttack Damage\b|\bto Attacks\b|\bAttack(?: and Cast)? Speed\b/i.test(clean)) tags.push('attack');
  if (/\bSpell Damage\b|\bCast Speed\b/i.test(clean)) tags.push('caster');
  if (/\b(?:Attack|Cast|Movement|Action)(?: and Cast)? Speed\b|\bCooldown Recovery\b/i.test(clean)) {
    tags.push('speed');
  }
  if (/\bCritical Strike\b/i.test(clean)) tags.push('critical');
  if (/\b(?:Elemental|Fire|Cold|Lightning) Damage\b|\bExtra Damage of a random Element\b/i.test(clean)) {
    tags.push('elemental_damage');
  }
  if (/\bPhysical Damage\b/i.test(clean) && !/\bPhysical Damage Reduction\b/i.test(clean)) {
    tags.push('physical_damage');
  }
  if (/\bChaos Damage\b/i.test(clean)) tags.push('chaos_damage');
  return tags;
}

export const POE2_WORKBENCH_CATALYSTS: readonly CatalystDef[] = [
  WORKBENCH_CATALYSTS[0]!,
  { id: 'Flesh', labelEn: 'Flesh (Life)', labelZh: '血肉催化剂（生命）', tags: ['life'] },
  { id: 'Neural', labelEn: 'Neural (Mana)', labelZh: '神经催化剂（魔力）', tags: ['mana'] },
  { id: 'Carapace', labelEn: 'Carapace (Defences)', labelZh: '甲壳催化剂（防御）', tags: ['defences', 'defence', 'armour', 'evasion', 'energy_shield', 'energyshield'] },
  { id: "Uul-Netol's", labelEn: "Uul-Netol's (Physical)", labelZh: '乌尔尼多催化剂（物理）', tags: ['physical', 'physical_damage'] },
  { id: "Xoph's", labelEn: "Xoph's (Fire)", labelZh: '索伏催化剂（火焰）', tags: ['fire', 'fire_damage', 'fire_resistance'] },
  { id: "Tul's", labelEn: "Tul's (Cold)", labelZh: '托沃催化剂（冰霜）', tags: ['cold', 'cold_damage', 'cold_resistance'] },
  { id: "Esh's", labelEn: "Esh's (Lightning)", labelZh: '艾许催化剂（闪电）', tags: ['lightning', 'lightning_damage', 'lightning_resistance'] },
  { id: "Chayula's", labelEn: "Chayula's (Chaos)", labelZh: '夏乌拉催化剂（混沌）', tags: ['chaos', 'chaos_damage', 'chaos_resistance'] },
  { id: 'Reaver', labelEn: 'Reaver (Attack)', labelZh: '掠夺催化剂（攻击）', tags: ['attack'] },
  { id: 'Sibilant', labelEn: 'Sibilant (Caster)', labelZh: '嘶鸣催化剂（施法）', tags: ['caster'] },
  { id: 'Skittering', labelEn: 'Skittering (Speed)', labelZh: '疾掠催化剂（速度）', tags: ['speed', 'caster_speed'] },
  { id: 'Adaptive', labelEn: 'Adaptive (Attributes)', labelZh: '适应催化剂（属性）', tags: ['attribute'] },
  { id: 'Necrotic', labelEn: 'Necrotic (Minions)', labelZh: '死灵催化剂（召唤生物）', tags: ['minion'] },
];

export const WORKBENCH_AFFIX_POOL: readonly WorkbenchAffixDef[] = [
  // --- Weapon Prefixes ---
  { id: 'wp_phys_inc', kind: 'prefix', category: 'weapon', template: '(140-169)% increased Physical Damage', tags: ['physical', 'attack'] },
  { id: 'wp_phys_flat', kind: 'prefix', category: 'weapon', template: 'Adds (20-28) to (38-52) Physical Damage', tags: ['physical', 'attack'] },
  { id: 'wp_spell_inc', kind: 'prefix', category: 'weapon', template: '(65-79)% increased Spell Damage', tags: ['caster'] },
  { id: 'wp_spell_light', kind: 'prefix', category: 'weapon', template: 'Adds (30-42) to (68-86) Lightning Damage to Spells', tags: ['elemental', 'caster'] },
  { id: 'wp_spell_fire', kind: 'prefix', category: 'weapon', template: 'Adds (30-42) to (68-86) Fire Damage to Spells', tags: ['elemental', 'caster'] },
  { id: 'wp_spell_cold', kind: 'prefix', category: 'weapon', template: 'Adds (30-42) to (68-86) Cold Damage to Spells', tags: ['elemental', 'caster'] },
  { id: 'wp_lvl_spell', kind: 'prefix', category: 'weapon', template: '+1 to Level of all Spell Skill Gems', tags: ['caster'] },
  { id: 'wp_lvl_light', kind: 'prefix', category: 'weapon', template: '+(1-2) to Level of all Lightning Spell Skills', tags: ['elemental', 'caster'] },

  // --- Weapon Suffixes ---
  { id: 'ws_aspd', kind: 'suffix', category: 'weapon', template: '(18-25)% increased Attack Speed', tags: ['attack', 'speed'] },
  { id: 'ws_crit_chance', kind: 'suffix', category: 'weapon', template: '(25-35)% increased Critical Strike Chance', tags: ['critical', 'attack'] },
  { id: 'ws_cspd', kind: 'suffix', category: 'weapon', template: '(18-24)% increased Cast Speed', tags: ['caster', 'speed'] },
  { id: 'ws_crit_multi', kind: 'suffix', category: 'weapon', template: '+(30-38)% to Global Critical Strike Multiplier', tags: ['critical'] },
  { id: 'ws_double_dmg', kind: 'suffix', category: 'weapon', template: '(8-12)% chance to deal Double Damage', tags: ['attack'] },
  { id: 'ws_hits_no_evade', kind: 'suffix', category: 'weapon', template: "Your Hits can't be Evaded", tags: ['attack'] },

  // --- Armour Prefixes ---
  { id: 'ap_life', kind: 'prefix', category: 'armour', template: '+(85-115) to maximum Life', tags: ['life'] },
  { id: 'ap_es_flat', kind: 'prefix', category: 'armour', template: '+(70-105) to maximum Energy Shield', tags: ['defence'] },
  { id: 'ap_es_inc', kind: 'prefix', category: 'armour', template: '(90-120)% increased Energy Shield', tags: ['defence'] },
  { id: 'ap_arm_inc', kind: 'prefix', category: 'armour', template: '(90-120)% increased Armour', tags: ['defence'] },
  { id: 'ap_eva_inc', kind: 'prefix', category: 'armour', template: '(90-120)% increased Evasion Rating', tags: ['defence'] },
  { id: 'ap_ms', kind: 'prefix', category: 'armour', template: '(25-35)% increased Movement Speed', tags: ['speed'] },
  { id: 'ap_ward_flat', kind: 'prefix', category: 'armour', template: '+(35-55) to Ward', tags: ['defence'] },

  // --- Armour Suffixes ---
  { id: 'as_fire_res', kind: 'suffix', category: 'armour', template: '+(42-48)% to Fire Resistance', tags: ['resistance', 'elemental'] },
  { id: 'as_cold_res', kind: 'suffix', category: 'armour', template: '+(42-48)% to Cold Resistance', tags: ['resistance', 'elemental'] },
  { id: 'as_light_res', kind: 'suffix', category: 'armour', template: '+(42-48)% to Lightning Resistance', tags: ['resistance', 'elemental'] },
  { id: 'as_chaos_res', kind: 'suffix', category: 'armour', template: '+(31-35)% to Chaos Resistance', tags: ['resistance', 'chaos'] },
  { id: 'as_suppress', kind: 'suffix', category: 'armour', template: '+(12-14)% chance to Suppress Spell Damage', tags: ['defence'] },
  { id: 'as_str', kind: 'suffix', category: 'armour', template: '+(45-55) to Strength', tags: ['attribute'] },
  { id: 'as_int', kind: 'suffix', category: 'armour', template: '+(45-55) to Intelligence', tags: ['attribute'] },

  // --- Accessory Prefixes ---
  { id: 'xp_life', kind: 'prefix', category: 'accessory', template: '+(80-89) to maximum Life', tags: ['life'] },
  { id: 'xp_es', kind: 'prefix', category: 'accessory', template: '+(40-52) to maximum Energy Shield', tags: ['defences', 'defence', 'energy_shield'] },
  { id: 'xp_mana', kind: 'prefix', category: 'accessory', template: '+(60-78) to maximum Mana', tags: ['mana'] },
  { id: 'xp_wed', kind: 'prefix', category: 'accessory', template: '(30-42)% increased Elemental Damage with Attack Skills', tags: ['elemental_damage', 'jewellery_elemental', 'attack'] },
  { id: 'xp_phys_atk', kind: 'prefix', category: 'accessory', template: 'Adds (10-15) to (20-28) Physical Damage to Attacks', tags: ['physical_damage', 'attack'] },
  { id: 'xp_lvl_all', kind: 'prefix', category: 'accessory', template: '+1 to Level of all Skill Gems', tags: ['caster'] },

  // --- Accessory Suffixes ---
  { id: 'xs_fire_res', kind: 'suffix', category: 'accessory', template: '+(42-48)% to Fire Resistance', tags: ['resistance', 'elemental'] },
  { id: 'xs_cold_res', kind: 'suffix', category: 'accessory', template: '+(42-48)% to Cold Resistance', tags: ['resistance', 'elemental'] },
  { id: 'xs_light_res', kind: 'suffix', category: 'accessory', template: '+(42-48)% to Lightning Resistance', tags: ['resistance', 'elemental'] },
  { id: 'xs_chaos_res', kind: 'suffix', category: 'accessory', template: '+(31-35)% to Chaos Resistance', tags: ['resistance', 'chaos'] },
  { id: 'xs_str', kind: 'suffix', category: 'accessory', template: '+(45-55) to Strength', tags: ['attribute'] },
  { id: 'xs_dex', kind: 'suffix', category: 'accessory', template: '+(45-55) to Dexterity', tags: ['attribute'] },
  { id: 'xs_int', kind: 'suffix', category: 'accessory', template: '+(45-55) to Intelligence', tags: ['attribute'] },
  { id: 'xs_crit_multi', kind: 'suffix', category: 'accessory', template: '+(30-38)% to Global Critical Strike Multiplier', tags: ['critical'] },
  { id: 'xs_cspd', kind: 'suffix', category: 'accessory', template: '(12-18)% increased Cast Speed', tags: ['caster', 'speed'] },
  { id: 'xs_cdr', kind: 'suffix', category: 'accessory', template: '(12-16)% increased Cooldown Recovery Rate', tags: ['speed'] },
];

export function getCraftCategoryForSlot(slot: EquipmentSlotId): CraftCategory {
  if (slot.startsWith('Weapon')) return 'weapon';
  if (slot === 'Helmet' || slot === 'Body Armour' || slot === 'Gloves' || slot === 'Boots') {
    return 'armour';
  }
  return 'accessory';
}

/** Resolve crafting metadata without replacing an imported item's display name or baked stats. */
export function resolveWorkbenchBaseEntry(
  item: Pick<Item, 'baseName' | 'weaponStats' | 'armourStats'>,
  bases: readonly { name: string; entry: BaseItemStatsEntry }[],
  slot: WorkbenchSlotId,
  game: GameId,
): BaseItemStatsEntry {
  const exact = bases.find(base => base.name === item.baseName)?.entry;
  if (exact) return exact;
  const stripped = game === 'poe2' ? item.baseName.replace(/^(Advanced|Expert)\s+/i, '') : item.baseName;
  const canonical = resolveBaseItemName(stripped, game);
  const resolved = bases.find(base => base.name === stripped || base.name === canonical)?.entry;
  if (resolved) {
    // A retired enhanced base can have different stats from its current namesake.
    return {
      ...resolved,
      weapon: item.weaponStats ? undefined : resolved.weapon,
      armour: item.armourStats ? undefined : resolved.armour,
    };
  }
  return inferWorkbenchBaseEntry(item, slot, game);
}

function inferWorkbenchBaseEntry(
  item: Pick<Item, 'baseName' | 'weaponStats' | 'armourStats'>,
  slot: WorkbenchSlotId,
  game: GameId,
): BaseItemStatsEntry {
  if (/^(?:Capacity|Potentiality|Eventuality)\s+Rod$/i.test(item.baseName.trim())) {
    return {
      itemType: 'Warstaff',
      craftTags: ['warstaff', 'attack_staff', 'staff', 'two_hand_weapon', 'twohand', 'weapon'],
    };
  }
  if (isJewelWorkbenchSlot(slot) || /\bJewel\b/i.test(item.baseName)) {
    return { itemType: 'Jewel', craftTags: ['jewel'] };
  }
  if (slot.startsWith('Flask ') || /\b(?:Flask|Tincture)\b/i.test(item.baseName)) {
    if (/\bTincture\b/i.test(item.baseName)) return { itemType: 'Tincture', craftTags: ['tincture'] };
    const isLife = /\bLife Flask\b/i.test(item.baseName);
    const isMana = /\bMana Flask\b/i.test(item.baseName);
    return {
      itemType: isLife ? 'Life Flask' : isMana ? 'Mana Flask' : 'Flask',
      craftTags: ['flask', ...(isLife ? ['life_flask'] : isMana ? ['mana_flask'] : ['utility_flask'])],
    };
  }
  if (slot.startsWith('Charm ') || /\bCharm\b/i.test(item.baseName)) {
    return { itemType: 'Charm', craftTags: ['charm'] };
  }
  // Specific names precede weaponType: older imports encode Quarterstaff as Staff,
  // Spear as Sword, and Flail/Sceptre as Mace.
  const namedClass = item.baseName.match(/\b(Crossbow|Quarterstaff|Warstaff|Bow|Wand|Staff|Sceptre|Spear|Talisman|Trap|Quiver|Focus|Buckler|Shield|Targe|Dagger|Claw|Flail|Sword|Axe|Mace)\b/i)?.[1]?.toLowerCase();
  const kind = namedClass ?? item.weaponStats?.weaponType.toLowerCase();
  if (kind === 'quiver') return { itemType: 'Quiver', craftTags: ['quiver'] };
  if (kind === 'focus') return { itemType: 'Focus', craftTags: ['focus', 'armour', 'int_armour'] };
  const armour = item.armourStats;
  const defence = [armour?.armour ? 'str' : '', armour?.evasion ? 'dex' : '', armour?.energyShield ? 'int' : ''].filter(Boolean).join('_');
  const shield = kind === 'shield' || kind === 'buckler' || kind === 'targe';
  if (shield || armour) {
    const itemType = shield || slot.startsWith('Weapon') ? 'Shield' : slot;
    return {
      itemType,
      craftTags: ['armour', itemType.toLowerCase().replace(/ /g, '_'),
        ...(kind === 'buckler' ? ['buckler', 'dex_shield'] : []),
        ...(defence ? [`${defence}_armour`] : [])],
    };
  }
  if (kind) {
    const itemType = kind[0]!.toUpperCase() + kind.slice(1);
    if (['wand', 'sceptre', 'staff'].includes(kind)) {
      const tags = game === 'poe2'
        ? [kind, kind === 'staff' ? 'twohand' : 'onehand']
        : [kind, 'weapon', kind === 'staff' ? 'two_hand_weapon' : 'one_hand_weapon'];
      return { itemType, craftTags: tags };
    }
    const ranged = ['bow', 'crossbow', 'trap'].includes(kind);
    const twoHanded = ranged || ['quarterstaff', 'warstaff', 'talisman'].includes(kind) ||
      item.weaponStats?.twoHanded || /\b(two[ -]hand|great)\b/i.test(item.baseName);
    const handed = twoHanded ? 'two_hand' : 'one_hand';
    const tags = [kind === 'quarterstaff' ? 'warstaff' : kind, `${handed}_weapon`, twoHanded ? 'twohand' : 'onehand', 'weapon'];
    if (ranged) tags.push('ranged');
    if (['sword', 'axe', 'mace'].includes(kind)) tags.push(`${handed}_${kind}`);
    return { itemType: ['sword', 'axe', 'mace'].includes(kind) ? `${twoHanded ? 'Two' : 'One'} Hand ${itemType}` : itemType, craftTags: tags };
  }
  // Unknown classes must never activate the union of all weapon-class weights.
  const tag = slot.startsWith('Weapon') ? 'weapon' : slot.replace(/ [123]$/, '').toLowerCase().replace(/ /g, '_');
  return { itemType: slot, craftTags: [tag] };
}

function hasCatalystsCanBeAppliedImplicit(
  baseEntry?: BaseItemStatsEntry,
  implicits?: readonly string[],
): boolean {
  const lines = [
    ...splitBaseImplicitLines(baseEntry?.implicit),
    ...(implicits ?? []),
  ];
  return lines.some((line) => /Catalysts can be applied/i.test(line));
}

export function isCatalystSlot(
  slot: WorkbenchSlotId | string,
  game: GameId = 'poe1',
  baseEntry?: BaseItemStatsEntry,
  implicits?: readonly string[],
): boolean {
  return (
    slot === 'Ring' ||
    slot === 'Ring 1' ||
    slot === 'Ring 2' ||
    slot === 'Ring 3' ||
    slot === 'Amulet' ||
    (game === 'poe1' && slot === 'Belt') ||
    (game === 'poe2' && hasCatalystsCanBeAppliedImplicit(baseEntry, implicits))
  );
}

export function getCatalystLabel(cat: CatalystDef, locale: Locale): string {
  if (locale === 'en') return cat.labelEn;
  return locale === 'zh-TW' ? toTraditionalZh(cat.labelZh) : cat.labelZh;
}

// Display aliases are independent of the smaller, craftable workbench catalyst pool.
const CATALYST_MODIFIER_LABELS = [
  ['Attack', '攻击', '攻擊', ['Abrasive', 'Reaver']],
  ['Defence', '防御', '防禦', ['Defences', 'Tempering', 'Carapace']],
  ['Life and Mana', '生命与魔力', '生命與魔力', ['Fertile']],
  ['Life', '生命', '生命', ['Flesh']],
  ['Mana', '魔力', '魔力', ['Neural']],
  ['Resistance', '抗性', '抗性', ['Resistances', 'Prismatic']],
  ['Elemental', '元素', '元素', ['Elemental Damage', 'Turbulent']],
  ['Fire', '火焰', '火焰', ['Fire Damage', 'Xoph', "Xoph's"]],
  ['Cold', '冰霜', '冰冷', ['Cold Damage', 'Tul', "Tul's"]],
  ['Lightning', '闪电', '閃電', ['Lightning Damage', 'Esh', "Esh's"]],
  ['Chaos', '混沌', '混沌', ['Chaos Damage', 'Chayula', "Chayula's"]],
  ['Physical and Chaos', '物理与混沌', '物理與混沌', ['Physical and Chaos Damage', 'Noxious']],
  ['Physical', '物理', '物理', ['Physical Damage', 'Uul-Netol', "Uul-Netol's"]],
  ['Attribute', '属性', '屬性', ['Attributes', 'Intrinsic', 'Adaptive']],
  ['Caster', '施法', '施法', ['Imbued', 'Sibilant']],
  ['Speed', '速度', '速度', ['Accelerating', 'Skittering']],
  ['Critical', '暴击', '暴擊', ['Unstable']],
  ['Minion', '召唤生物', '召喚生物', ['Necrotic']],
  ['Prefix', '前缀', '前綴', ['Sinistral']],
  ['Suffix', '后缀', '後綴', ['Dextral']],
] as const;

function getCatalystModifierLabel(catalyst: string, locale: Locale): string {
  const normalize = (value: string) => toSimplifiedZh(value.trim())
    .replace(/\s+(?:Modifiers|Catalyst)$/i, '').replace(/词缀$/, '').toLowerCase();
  const chineseName = WORKBENCH_CATALYSTS.find((entry) =>
    normalize(entry.labelZh.replace(/（.*$/, '')) === normalize(catalyst));
  const target = normalize(chineseName?.id || catalyst);
  const match = CATALYST_MODIFIER_LABELS.find(([en, cn, tw, aliases]) =>
    [en, cn, tw, ...aliases].some((alias) => normalize(alias) === target));
  if (match) return locale === 'en' ? `${match[0]} Modifiers` : `${locale === 'zh-TW' ? match[2] : match[1]}${locale === 'zh-TW' ? '詞綴' : '词缀'}`;
  if (locale !== 'en') return locale === 'zh-TW' ? '催化劑' : '催化剂';
  return catalyst.trim() || 'Catalyst';
}

export function selectWorkbenchCatalyst(
  previous: Pick<LoadedWorkbenchState, 'catalyst' | 'catalystQuality'>,
  catalyst: string,
) {
  return { catalyst, catalystQuality: catalyst ? (previous.catalyst ? previous.catalystQuality : 20) : 0 };
}

export function formatItemCatalystQualityLine(catalyst: string, catalystQuality: number, locale: Locale): string {
  const label = getCatalystModifierLabel(catalyst, locale);
  return locale === 'en'
    ? `Quality (${label}): +${catalystQuality}%`
    : `${locale === 'zh-TW' ? '品質' : '品质'}（${label}）: +${catalystQuality}%`;
}

export function formatCatalystBadgeText(catalyst: string, catalystQuality: number, locale: Locale): string {
  const cat = WORKBENCH_CATALYSTS.find((entry) => entry.id && entry.id.toLowerCase() === catalyst.trim().toLowerCase());
  return `${cat ? getCatalystLabel(cat, locale) : getCatalystModifierLabel(catalyst, locale)} +${catalystQuality}%`;
}

export function clampRollPct(roll: number): number {
  if (!Number.isFinite(roll)) return 50;
  return Math.max(0, Math.min(100, Math.round(roll)));
}

export function templateHasRollRange(template: string): boolean {
  return /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(template);
}

export function getCatalystScaleForTags(
  tags: readonly string[],
  catalystId: string,
  catalystQuality: number,
): number {
  if (!catalystId || catalystQuality <= 0) return 1;
  const canonical = canonicalizePoe2Catalyst(catalystId.replace(/\s*Catalyst$/i, ''));
  const poe2 = POE2_WORKBENCH_CATALYSTS.find(c => c.id === canonical);
  const def = poe2 ?? WORKBENCH_CATALYSTS.find(c => c.id.toLowerCase() === catalystId.toLowerCase());
  if (!def || def.tags.length === 0) return 1;
  const matches = tags.some((t) => def.tags.includes(t));
  if (!matches) return 1;
  const q = Math.max(0, Math.min(poe2 ? 60 : 20, Math.round(catalystQuality)));
  return 1 + q / 100;
}

export function interpolateAffixTemplate(
  template: string,
  rollPct: number,
  catalystScale = 1,
): string {
  const clamped = clampRollPct(rollPct);
  const ratio = clamped / 100;
  let replacedRange = false;
  const interpolated = template.replace(
    /([+-]?)\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g,
    (_full, sign: string, minStr: string, maxStr: string) => {
      replacedRange = true;
      const min = Number(minStr);
      const max = Number(maxStr);
      const minDec = minStr.includes('.') ? minStr.length - minStr.indexOf('.') - 1 : 0;
      const maxDec = maxStr.includes('.') ? maxStr.length - maxStr.indexOf('.') - 1 : 0;
      const decimals = Math.max(minDec, maxDec);
      const factor = Math.pow(10, decimals);
      let val = Math.round((min + (max - min) * ratio) * factor) / factor;
      if (catalystScale > 1) {
        val = Math.trunc(val * catalystScale * factor + Math.sign(val) * 1e-9) / factor;
      }
      if (Object.is(val, -0)) val = 0;
      const formatted = decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
      if (sign === '+') return val < 0 ? formatted : `+${formatted}`;
      if (sign === '-') return val < 0 ? formatted.slice(1) : val === 0 ? '0' : `-${formatted}`;
      return formatted;
    },
  );
  if (replacedRange || catalystScale <= 1) return interpolated;
  // Fixed-value craft templates (e.g. PoE 1 Master bench `+32% to Fire Resistance`) still scale
  // with matching Jewellery Catalysts, skipping tags and non-scalable divisors/durations/levels.
  const tagPrefix = interpolated.match(/^((?:\{[^}]+\}\s*)+)/)?.[1] ?? '';
  const body = interpolated.slice(tagPrefix.length);
  const scaledBody = body.replace(
    /([+-]?)(\d+(?:\.\d+)?)/g,
    (full, sign: string, numStr: string, offset: number, src: string) => {
      const before = src.slice(Math.max(0, offset - 20), offset);
      const after = src.slice(offset + full.length, offset + full.length + 14);
      if (
        /\b(?:level|per|every|up to|for|within|over|last|past|at least|at most|maximum of)\s+$/i.test(before) ||
        /^\s*(?:seconds?|metres?|meters?|stacks?|times?|enemies|allies)\b/i.test(after)
      ) {
        return full;
      }
      const decimals = numStr.includes('.') ? numStr.length - numStr.indexOf('.') - 1 : 0;
      const factor = Math.pow(10, decimals);
      let val = Number(numStr);
      if (sign === '-') val = -val;
      val = Math.trunc(val * catalystScale * factor + Math.sign(val) * 1e-9) / factor;
      const formatted = decimals > 0 ? val.toFixed(decimals).replace(/\.?0+$/, '') : String(val);
      return sign === '+' && val > 0 ? `+${formatted}` : formatted;
    },
  );
  return tagPrefix + scaledBody;
}

/** Joins mid-sentence wrapped newlines (continuation starting with lowercase) while keeping multi-stat hybrid line breaks. */
function unwrapWrappedTemplate(template: string): string {
  return template.replace(/[ \t]*\r?\n[ \t]*(?=[a-z])/g, ' ');
}

function splitLogicalTemplateLines(template: string): string[] {
  return unwrapWrappedTemplate(template).split(/\r?\n/);
}

export function workbenchCatalystCap(game: GameId, implicits: readonly string[], explicits: readonly string[]): number {
  if (game === 'poe1') return 20;
  let baseCap = 20;
  let bonus = 0;
  for (const raw of [...implicits, ...explicits]) {
    for (const line of splitBaseImplicitLines(raw)) {
      const override = line.match(/Maximum Quality is (\d+)%/i);
      if (override) {
        baseCap = Math.max(baseCap, Number(override[1]) || 20);
        continue;
      }
      const add = line.match(/\+(\d+)% to Maximum Quality/i);
      if (add) {
        bonus += Number(add[1]) || 0;
      }
    }
  }
  return Math.min(60, baseCap + bonus);
}

export function workbenchQualityCap(
  _game: GameId,
  implicits: readonly string[],
  explicits: readonly string[],
): number {
  let cap = 30;
  let bonus = 0;
  for (const raw of [...implicits, ...explicits]) {
    for (const line of splitBaseImplicitLines(raw)) {
      const override = line.match(/Maximum Quality is (\d+)%/i);
      if (override) {
        cap = Math.max(cap, Number(override[1]) || 30);
        continue;
      }
      const add = line.match(/\+(\d+)% to Maximum Quality/i);
      if (add) {
        bonus += Number(add[1]) || 0;
      }
    }
  }
  return Math.min(60, Math.max(cap, 20 + bonus));
}

export function workbenchAffixScale(affix: ActiveWorkbenchAffix, catalyst: string, quality: number, magnitude: number) {
  return getCatalystScaleForTags(affix.tags, catalyst, quality) + resistanceScaleBonus(affix.tags, affix.template, magnitude);
}

export function serializeWorkbenchAffix(
  affix: ActiveWorkbenchAffix,
  catalystId = '',
  catalystQuality = 0,
  magnitude = 0,
): string {
  const scale = workbenchAffixScale(affix, catalystId, catalystQuality, magnitude);
  const body = interpolateAffixTemplate(unwrapWrappedTemplate(affix.template), affix.roll, scale);
  return body
    .split(/\r?\n/)
    .map(line => applyModProvenance(line, affix))
    .join('\n');
}

export function localizeWorkbenchPreview(
  template: string,
  locale: Locale,
  game?: GameId,
  tierId?: string,
  roll?: number,
  scale = 1,
): string {
  const mod = game === 'poe2' && tierId && locale !== 'en' ? getItemModById(tierId) : undefined;
  const interpolate = (line: string) => roll === undefined ? line : interpolateAffixTemplate(line, roll, scale);
  return splitLogicalTemplateLines(template).map((line, index) => {
    const source = mod?.s[index];
    const translated = locale === 'zh-TW' ? mod?.stw?.[index] : mod?.sz?.[index];
    if (source && translated) {
      // Craft and item catalogs can disagree on fixed values or even describe
      // different legacy effects under one ID. Only reuse aligned sentences.
      const shape = (text: string) => text.replace(/-?\(-?[\d.]+--?[\d.]+\)|\d+(?:\.\d+)?/g, '#')
        .replace(/\btimes?\b/g, 'time');
      if (source === line) return interpolate(translated);
      if (shape(line) === shape(source)) {
        const values = line.match(/-?\(-?[\d.]+--?[\d.]+\)|\d+(?:\.\d+)?/g) ?? [];
        let i = 0;
        return interpolate(translated.replace(/-?\(-?[\d.]+--?[\d.]+\)|\d+(?:\.\d+)?/g, token => values[i++] ?? token));
      }
      // The curse tier is expressed as reduced duration in the craft pool
      // and increased duration in the item catalog, with reversed endpoints.
      if (shape(line) === shape(source).replace(' increased ', ' reduced ')) {
        const value = line.match(/\(-?\d+--?\d+\)/)?.[0];
        if (value) return interpolate(translated.replace(/\(-?\d+--?\d+\)/, value)
          .replace('延长', '缩短').replace('增加', '減少'));
      }
    }
    return localizeStatLine(interpolate(line), locale, game);
  }).join(' / ');
}

export function getDefaultAffixesForCategory(category: CraftCategory): ActiveWorkbenchAffix[] {
  const defaultIds =
    category === 'weapon'
      ? ['wp_phys_inc', 'wp_phys_flat', 'ws_aspd']
      : category === 'armour'
        ? ['ap_life', 'as_fire_res', 'as_light_res']
        : ['xp_life', 'xs_fire_res', 'xs_light_res'];
  return defaultIds
    .map((id) => WORKBENCH_AFFIX_POOL.find((d) => d.id === id))
    .filter((d): d is WorkbenchAffixDef => Boolean(d))
    .map((def) => ({
      defId: def.id,
      kind: def.kind,
      template: def.template,
      tags: def.tags,
      roll: 50,
      crafted: false,
    }));
}

export function addWorkbenchAffix(
  list: readonly ActiveWorkbenchAffix[],
  def: WorkbenchAffixDef,
  defaultRoll = 50,
): ActiveWorkbenchAffix[] {
  if (list.some((a) => a.defId === def.id)) return [...list];
  const sameKindCount = list.filter((a) => a.kind === def.kind).length;
  const cap = def.kind === 'prefix' ? MAX_PREFIXES : MAX_SUFFIXES;
  if (sameKindCount >= cap) return [...list];
  return [
    ...list,
    {
      defId: def.id,
      kind: def.kind,
      template: def.template,
      tags: def.tags,
      roll: clampRollPct(defaultRoll),
      crafted: false,
    },
  ];
}

export function removeWorkbenchAffix(
  list: readonly ActiveWorkbenchAffix[],
  defId: string,
): ActiveWorkbenchAffix[] {
  return list.filter((a) => a.defId !== defId);
}

export function updateWorkbenchAffixRoll(
  list: readonly ActiveWorkbenchAffix[],
  defId: string,
  roll: number,
): ActiveWorkbenchAffix[] {
  const clamped = clampRollPct(roll);
  return list.map((a) => (a.defId === defId ? { ...a, roll: clamped } : a));
}

export function toggleWorkbenchAffixCrafted(
  list: readonly ActiveWorkbenchAffix[],
  defId: string,
): ActiveWorkbenchAffix[] {
  return list.map((a) => (a.defId === defId ? { ...a, crafted: !a.crafted } : a));
}

export function getCraftPoolLabel(
  pool: WorkbenchPool | 'all',
  locale: Locale,
  _game: GameId,
): string {
  const labels: Record<WorkbenchPool | 'all', readonly [string, string, string]> = {
    all: ['全部词缀池', 'All Pools', '全部詞綴池'],
    base: ['基础词缀', 'Base', '基礎詞綴'],
    bloodmarked: ['血印词缀', 'Bloodmarked', '血印詞綴'],
    abyss: ['深渊词缀', 'Abyss', '深淵詞綴'],
    breach: ['裂隙词缀', 'Breach', '裂隙詞綴'],
    essence: ['精华词缀', 'Essence', '精華詞綴'],
    alloy: ['合金词缀', 'Alloy', '合金詞綴'],
    crafted: ['工艺台词缀', 'Crafted', '工藝台詞綴'],
    veiled: ['隐匿词缀', 'Veiled', '隱匿詞綴'],
    delve: ['掘狱词缀', 'Delve', '掘獄詞綴'],
    incursion: ['穿越词缀', 'Incursion', '穿越詞綴'],
    influence: ['势力词缀', 'Influence', '勢力詞綴'],
    eldritch_exarch: ['炽阳基底', 'Searing Exarch', '熾陽基底'],
    eldritch_eater: ['吞噬基底', 'Eater of Worlds', '吞噬基底'],
    synthesised: ['追忆基底', 'Synthesised', '追憶基底'],
    corrupted: ['腐化基底', 'Corrupted', '腐化基底'],
  };
  return labels[pool][locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0]!;
}

export function matchesWorkbenchPool(familyPool: WorkbenchPool, filter: WorkbenchPool | 'all') {
  return filter === 'all' || filter === familyPool || (filter === 'essence' && familyPool === 'alloy');
}

const IMPLICIT_ONLY_POOLS = new Set<CraftModPoolId>([
  'corrupted',
  'eldritch_exarch',
  'eldritch_eater',
  'synthesised',
]);

export function getExplicitPoolsForGame(game: GameId): readonly WorkbenchPool[] {
  const pools: WorkbenchPool[] = getAvailablePoolsForGame(game).filter(
    (pool) => !IMPLICIT_ONLY_POOLS.has(pool) && (pool as string) !== 'alloy',
  );
  if (game === 'poe2') pools.splice(pools.indexOf('essence') + 1, 0, 'alloy');
  return pools;
}

export type WorkbenchSlotEntry = ActiveWorkbenchAffix | null;
export interface ActiveCorruptedImplicit {
  familyId: string;
  tierId: string;
  group: string;
  families?: readonly string[];
  template: string;
  tags: readonly string[];
  roll: number;
  ilvl?: number;
}

type WorkbenchModSelection = ActiveWorkbenchAffix | ActiveCorruptedImplicit;

export function getWorkbenchModExclusions(
  occupied: readonly (WorkbenchModSelection | null | undefined)[],
  game: GameId,
): Set<string> {
  const exclusions = new Set<string>();
  for (const mod of occupied) {
    if (!mod) continue;
    const group = mod.group ?? ('defId' in mod ? mod.defId : mod.familyId);
    const families = mod.families ?? (mod.tierId ? getItemModById(mod.tierId, game)?.families : undefined);
    addModExclusions(exclusions, group, families);
  }
  return exclusions;
}

export function filterWorkbenchAffixTiers(
  family: CraftModFamily,
  exclusions: ReadonlySet<string>,
  selected?: WorkbenchModSelection | null,
): CraftModFamily | null {
  if (!exclusions.size) return family.tiers.length ? family : null;
  const tiers = family.tiers.filter(tier =>
    (family.id === selected?.familyId && tier.id === selected.tierId) ||
    !hasModExclusion(exclusions, family.group, tier.families),
  );
  if (!tiers.length) return null;
  return tiers.length === family.tiers.length ? family : { ...family, tiers };
}

// The public craft catalog calls the simulator's bloodforged pool "bloodmarked".
function isBloodforgedPool(pool: string): boolean {
  return pool === 'bloodmarked' || pool === 'bloodforged';
}

export function createActiveAffixFromFamily(
  family: CraftModFamily,
  tierIndex = 0,
  roll = 50,
): ActiveWorkbenchAffix {
  const tier = family.tiers[tierIndex] ?? family.tiers[0];
  if (!tier || family.kind === 'corrupted' || family.kind === 'implicit')
    throw new Error('An explicit affix requires an explicit family with tiers');
  return {
    defId: family.id,
    familyId: family.id,
    pool: family.pool,
    kind: family.kind,
    group: family.group,
    families: tier.families,
    template: tier.template,
    tags: family.modTags,
    tierId: tier.id,
    tierNumber: tier.tier,
    ilvl: tier.ilvl,
    affixName: tier.affix,
    roll: clampRollPct(roll),
    crafted: family.pool === 'crafted',
    ...(family.pool === 'veiled' ? { veiled: true } : {}),
    ...(isBloodforgedPool(family.pool) ? { bloodforged: true } : {}),
    ...(family.pool === 'abyss' || family.pool === 'breach' ? { desecrated: true } : {}),
    ...(tier.fractured ? { fractured: true } : {}),
  };
}

export function switchAffixTier(
  affix: ActiveWorkbenchAffix,
  family: CraftModFamily,
  tierId: string,
): ActiveWorkbenchAffix {
  const index = family.tiers.findIndex((tier) => tier.id === tierId);
  if (index < 0) return affix;
  return {
    ...createActiveAffixFromFamily(family, index, affix.roll),
    crafted: affix.crafted,
    desecrated: affix.desecrated,
    fractured: family.tiers[index]?.fractured || affix.fractured,
    veiled: family.pool === 'veiled' || affix.veiled,
    bloodforged: isBloodforgedPool(family.pool) || affix.bloodforged,
    forgemarkId: affix.forgemarkId,
    forgemarkSide: affix.forgemarkSide,
  };
}

export interface BaseAffixSlotLimits {
  prefixes: number;
  suffixes: number;
}

function splitBaseImplicitLines(implicit?: string): string[] {
  if (!implicit) return [];
  return implicit
    .replace(/\\n/g, '\n')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export interface BaseImplicitVariantOption {
  variantIndex: number;
  rawLine: string;
  skillName?: string;
  minLevel?: number;
  maxLevel?: number;
}

/** Extracts static base implicits and `{variant:N}` alternatives from a base contract. */
export function extractBaseImplicitVariants(implicit?: string): {
  staticLines: string[];
  variants: BaseImplicitVariantOption[];
} {
  const staticLines: string[] = [];
  const variants: BaseImplicitVariantOption[] = [];
  for (const raw of splitBaseImplicitLines(implicit ? unwrapWrappedTemplate(implicit.replace(/\\n/g, '\n')) : undefined)) {
    const marker = raw.match(/\{variant:(\d+(?:,\d+)*)\}/i);
    if (!marker) {
      const cleaned = stripBaseImplicitAnnotations(raw);
      if (cleaned) staticLines.push(cleaned);
      continue;
    }
    const line = stripBaseImplicitAnnotations(raw);
    if (!line) continue;
    const skill = line.match(/^Grants Skill:\s*Level\s*\((\d+)\s*-\s*(\d+)\)\s+(.+)$/i);
    const indexes = marker[1]!.split(',').map(Number).filter((index) => Number.isInteger(index) && index > 0);
    for (const variantIndex of indexes) {
      variants.push({
        variantIndex,
        rawLine: line,
        ...(skill ? { minLevel: Number(skill[1]), maxLevel: Number(skill[2]), skillName: skill[3]!.trim() } : {}),
      });
    }
  }
  variants.sort((a, b) => a.variantIndex - b.variantIndex);
  return { staticLines, variants };
}

export function resolveImplicitVariantLine(option: BaseImplicitVariantOption, skillLevel?: number): string {
  if (option.minLevel === undefined || option.maxLevel === undefined) return option.rawLine;
  const level = Math.max(option.minLevel, Math.min(option.maxLevel, Math.round(skillLevel ?? option.maxLevel ?? 20)));
  return option.rawLine.replace(/Level\s*\(\d+\s*-\s*\d+\)/i, `Level ${level}`);
}

/**
 * Computes default Prefix/Suffix slot counts from a base item's implicits (e.g. PoE 2
 * Dusk/Gloam/Penumbra/Tenebrous rings & amulets, Absent/Lament/Portent amulets, and PoE 1
 * Cogwork/Geodesic/Helical/Manifold/Composite/Ratcheting rings & Simplex/Focused amulets).
 */
export function getBaseAffixSlotLimits(
  baseEntry?: BaseItemStatsEntry,
  implicits?: readonly string[],
  slot?: WorkbenchSlotId,
  rarity?: 'MAGIC' | 'RARE',
): BaseAffixSlotLimits {
  if (rarity === 'MAGIC' || (slot && isMagicOnlyWorkbenchSlot(slot, baseEntry)) || baseEntry?.itemType === "Prospero's Coin") {
    return { prefixes: 1, suffixes: 1 };
  }
  const isJewel = (slot && isJewelWorkbenchSlot(slot)) || baseEntry?.itemType === 'Jewel';
  let prefixes = isJewel ? 2 : MAX_PREFIXES;
  let suffixes = isJewel ? 2 : MAX_SUFFIXES;
  const lines =
    implicits !== undefined
      ? implicits.flatMap((line) => splitBaseImplicitLines(line))
      : splitBaseImplicitLines(baseEntry?.implicit);
  for (const raw of lines) {
    const cleaned = stripModAnnotations(raw)
      .replace(/\{unscalable\}/gi, '')
      .trim();
    const match = cleaned.match(/^([+-]\d+)\s+(Prefix|Suffix)\s+Modifiers?\s+allowed$/i);
    if (!match) continue;
    const delta = Number(match[1]);
    if (!Number.isFinite(delta)) continue;
    if (match[2]!.toLowerCase() === 'prefix') prefixes += delta;
    else suffixes += delta;
  }
  return {
    prefixes: Math.max(0, Math.min(MAX_WORKBENCH_AFFIX_SLOTS, prefixes)),
    suffixes: Math.max(0, Math.min(MAX_WORKBENCH_AFFIX_SLOTS, suffixes)),
  };
}

export function setSlotAffix(
  slots: readonly WorkbenchSlotEntry[],
  slotIdx: number,
  affix: WorkbenchSlotEntry,
  minLength?: number,
): WorkbenchSlotEntry[] {
  const targetLen =
    minLength !== undefined
      ? Math.max(0, Math.min(MAX_WORKBENCH_AFFIX_SLOTS, minLength))
      : slots.length > 0
        ? Math.min(MAX_WORKBENCH_AFFIX_SLOTS, slots.length)
        : MAX_PREFIXES;
  const next = Array.from({ length: targetLen }, (_, index) => slots[index] ?? null);
  if (Number.isInteger(slotIdx) && slotIdx >= 0 && slotIdx < targetLen) next[slotIdx] = affix;
  return next;
}

export function appendWorkbenchSlot(
  slots: readonly WorkbenchSlotEntry[],
  maxSlots = MAX_WORKBENCH_AFFIX_SLOTS,
): WorkbenchSlotEntry[] {
  const cap = Math.max(0, Math.min(MAX_WORKBENCH_AFFIX_SLOTS, maxSlots));
  if (slots.length >= cap) return [...slots];
  return [...slots, null];
}

export function removeWorkbenchSlot(
  slots: readonly WorkbenchSlotEntry[],
  slotIdx: number,
  minSlots = 0,
): WorkbenchSlotEntry[] {
  const floor = Math.max(0, minSlots);
  if (slots.length <= floor || !Number.isInteger(slotIdx) || slotIdx < 0 || slotIdx >= slots.length) {
    return [...slots];
  }
  return [...slots.slice(0, slotIdx), ...slots.slice(slotIdx + 1)];
}

const DEFAULT_PREFIX_GROUPS = [
  'MovementVelocity',
  'IncreasedLife',
  'LocalPhysicalDamagePercent',
  'LocalPhysicalDamage',
  'LocalPhysicalDamageTwoHanded',
  'SpellDamage',
  'LocalEnergyShieldPercent',
  'LocalEnergyShield',
  'EnergyShield',
] as const;

const DEFAULT_SUFFIX_GROUPS = [
  'FireResistance',
  'LightningResistance',
  'ColdResistance',
  'IncreasedAttackSpeed',
  'IncreasedCastSpeed',
  'CriticalStrikeChance',
  'CriticalStrikeMultiplier',
  'Strength',
  'Dexterity',
  'Intelligence',
] as const;

/**
 * Builds starter base-aware prefix/suffix arrays backed by official T1 craft families for the
 * exact base item whenever official craft mods are loaded, adapting automatically to bases with
 * modified Prefix/Suffix caps (e.g. Dusk/Penumbra/Cogwork/Composite rings) while leaving room
 * for experimentation and keeping right-side T-tier selectors active on first open.
 */
export function getDefaultSlotsForBase(
  game: GameId,
  slot: WorkbenchSlotId,
  baseEntry?: BaseItemStatsEntry,
  rarity?: 'MAGIC' | 'RARE',
): {
  prefixes: WorkbenchSlotEntry[];
  suffixes: WorkbenchSlotEntry[];
} {
  const limits = getBaseAffixSlotLimits(baseEntry, undefined, slot, rarity);
  const querySlot = slot as EquipmentSlotId;
  if (hasOfficialCraftModsLoaded(game)) {
    const exclusions = new Set<string>();
    const pick = (kind: AffixKind, priority: readonly string[], limit: number, slotCount: number) => {
      if (slotCount <= 0) return [];
      const cappedLimit = Math.min(limit, slotCount);
      const families = queryCraftModFamilies({ game, slot: querySlot, baseEntry, kind, pool: 'base' });
      const chosen: ActiveWorkbenchAffix[] = [];
      for (const group of priority) {
        if (chosen.length >= cappedLimit) break;
        const match = families.filter(f => f.group === group)
          .map(f => filterWorkbenchAffixTiers(f, exclusions)).find(Boolean);
        if (match) {
          chosen.push(createActiveAffixFromFamily(match, 0, 50));
          addModExclusions(exclusions, match.group, match.tiers[0]?.families);
        }
      }
      if (chosen.length === 0 && cappedLimit > 0) {
        const match = families.map(f => filterWorkbenchAffixTiers(f, exclusions)).find(Boolean);
        if (match) {
          chosen.push(createActiveAffixFromFamily(match));
          addModExclusions(exclusions, match.group, match.tiers[0]?.families);
        }
      }
      return setSlotAffix(chosen, -1, null, slotCount);
    };
    const isWeapon = slot.startsWith('Weapon');
    return {
      prefixes: pick('prefix', DEFAULT_PREFIX_GROUPS, isWeapon ? 2 : slot === 'Boots' ? 2 : 1, limits.prefixes),
      suffixes: pick('suffix', DEFAULT_SUFFIX_GROUPS, isWeapon ? 1 : 2, limits.suffixes),
    };
  }
  const allowed = new Set(['prefix', 'suffix'].flatMap(kind =>
    getFallbackFamiliesForSlot(querySlot, kind as AffixKind, baseEntry, undefined, game).map(family => family.id)));
  const defaults = getDefaultAffixesForCategory(getCraftCategoryForSlot(querySlot))
    .filter(affix => allowed.has(affix.defId));
  for (const kind of ['prefix', 'suffix'] as const) {
    if (!defaults.some(affix => affix.kind === kind)) {
      const family = getFallbackFamiliesForSlot(querySlot, kind, baseEntry, undefined, game)[0];
      if (family) defaults.push(createActiveAffixFromFamily(family, 0, 50));
    }
  }
  return {
    prefixes: setSlotAffix(
      defaults.filter((affix) => affix.kind === 'prefix').slice(0, limits.prefixes),
      -1,
      null,
      limits.prefixes,
    ),
    suffixes: setSlotAffix(
      defaults.filter((affix) => affix.kind === 'suffix').slice(0, limits.suffixes),
      -1,
      null,
      limits.suffixes,
    ),
  };
}

/** The caller uses these synthetic families only until the game's official data has loaded. */
export function getFallbackFamiliesForSlot(
  slot: WorkbenchSlotId,
  kind: AffixKind,
  baseEntry?: BaseItemStatsEntry,
  baseName?: string,
  game: GameId = 'poe2',
): CraftModFamily[] {
  const entry = baseEntry?.craftTags?.length || baseEntry?.itemType
    ? baseEntry
    : baseName || baseEntry ? inferWorkbenchBaseEntry({
        baseName: baseName ?? '', weaponStats: baseEntry?.weapon, armourStats: baseEntry?.armour,
      }, slot, game) : undefined;
  const subtype = entry ? getBaseSubtypeKey(entry, slot, baseName) : undefined;
  const offhand = subtype === 'focus' || subtype === 'shield' || subtype === 'buckler';
  const quiver = subtype === 'quiver';
  const casterOnly = subtype === 'focus' ||
    (game === 'poe2' && (subtype === 'wand' || subtype === 'staff' || subtype === 'sceptre'));
  const martial = !!subtype && ['bow', 'crossbow', 'trap', 'spear', 'talisman', 'flail', 'quarterstaff', 'warstaff',
    'one_hand_sword', 'two_hand_sword', 'one_hand_axe', 'two_hand_axe', 'one_hand_mace', 'two_hand_mace', 'dagger', 'claw', 'quiver'].includes(subtype);
  const category = offhand ? 'armour' : quiver ? 'accessory' : getCraftCategoryForSlot(slot as EquipmentSlotId);
  const unknownWeapon = entry && slot.startsWith('Weapon') && subtype === 'other';
  return WORKBENCH_AFFIX_POOL.filter(
    (def) => def.kind === kind &&
      (def.category === category || (subtype === 'focus' && def.category === 'weapon' && def.tags.includes('caster'))) &&
      !(martial && def.tags.includes('caster')) &&
      !(casterOnly && def.tags.includes('attack')) &&
      !(unknownWeapon && (def.tags.includes('caster') || def.tags.includes('attack'))) &&
      !(['bow', 'crossbow', 'trap', 'quiver'].includes(subtype ?? '') && /Melee/i.test(def.template)) &&
      // Movement speed belongs on boots; don't offer it on defensive offhands.
      !(offhand && def.id === 'ap_ms'),
  ).map((def) => ({
    id: def.id,
    kind: def.kind,
    pool: 'base',
    group: def.id,
    weightKeys: [],
    modTags: def.tags,
    tiers: [{ id: `${def.id}:1`, tier: 1, ilvl: 1, template: def.template }],
  }));
}

export type BaseSubtypeKey =
  | 'shield'
  | 'buckler'
  | 'focus'
  | 'quiver'
  | 'wand'
  | 'sceptre'
  | 'staff'
  | 'warstaff'
  | 'quarterstaff'
  | 'bow'
  | 'crossbow'
  | 'spear'
  | 'talisman'
  | 'flail'
  | 'one_hand_sword'
  | 'two_hand_sword'
  | 'one_hand_axe'
  | 'two_hand_axe'
  | 'one_hand_mace'
  | 'two_hand_mace'
  | 'dagger'
  | 'claw'
  | 'trap'
  | 'armour'
  | 'evasion'
  | 'es'
  | 'armour_evasion'
  | 'armour_es'
  | 'evasion_es'
  | 'hybrid'
  | 'ward'
  | 'life_flask'
  | 'mana_flask'
  | 'hybrid_flask'
  | 'utility_flask'
  | 'tincture'
  | 'standard_jewel'
  | 'abyss_jewel'
  | 'cluster_jewel'
  | 'timeless_jewel'
  | 'special'
  | 'other';

export interface BaseSubtypeOption {
  key: BaseSubtypeKey;
  label: string;
  count: number;
}

const BASE_SUBTYPE_ORDER: readonly BaseSubtypeKey[] = [
  'shield',
  'buckler',
  'focus',
  'quiver',
  'wand',
  'sceptre',
  'staff',
  'warstaff',
  'quarterstaff',
  'bow',
  'crossbow',
  'spear',
  'talisman',
  'flail',
  'one_hand_sword',
  'two_hand_sword',
  'one_hand_axe',
  'two_hand_axe',
  'one_hand_mace',
  'two_hand_mace',
  'dagger',
  'claw',
  'trap',
  'armour',
  'evasion',
  'es',
  'armour_evasion',
  'armour_es',
  'evasion_es',
  'hybrid',
  'ward',
  'utility_flask',
  'life_flask',
  'mana_flask',
  'hybrid_flask',
  'tincture',
  'standard_jewel',
  'abyss_jewel',
  'cluster_jewel',
  'timeless_jewel',
  'special',
  'other',
];

const BASE_SUBTYPE_LABELS: Record<BaseSubtypeKey, readonly [string, string, string]> = {
  shield: ['盾牌', 'Shield', '盾牌'],
  buckler: ['轻盾', 'Buckler', '輕盾'],
  focus: ['法器', 'Focus', '法器'],
  quiver: ['箭袋', 'Quiver', '箭袋'],
  wand: ['法杖', 'Wand', '法杖'],
  sceptre: ['权杖', 'Sceptre', '權杖'],
  staff: ['长杖', 'Staff', '長杖'],
  warstaff: ['战杖', 'Warstaff', '戰杖'],
  quarterstaff: ['节杖', 'Quarterstaff', '細杖'],
  bow: ['弓', 'Bow', '弓'],
  crossbow: ['战弩', 'Crossbow', '戰弩'],
  spear: ['战矛', 'Spear', '戰矛'],
  talisman: ['魔符', 'Talisman', '魔符'],
  flail: ['连枷', 'Flail', '連枷'],
  one_hand_sword: ['单手剑', '1H Sword', '單手劍'],
  two_hand_sword: ['双手剑', '2H Sword', '雙手劍'],
  one_hand_axe: ['单手斧', '1H Axe', '單手斧'],
  two_hand_axe: ['双手斧', '2H Axe', '雙手斧'],
  one_hand_mace: ['单手锤', '1H Mace', '單手錘'],
  two_hand_mace: ['双手锤', '2H Mace', '雙手錘'],
  dagger: ['匕首', 'Dagger', '匕首'],
  claw: ['爪', 'Claw', '爪'],
  trap: ['陷阱', 'Trap', '陷阱'],
  armour: ['护甲', 'Armour', '護甲'],
  evasion: ['闪避', 'Evasion', '閃避'],
  es: ['能量护盾', 'Energy Shield', '能量護盾'],
  armour_evasion: ['护甲/闪避', 'Armour/Eva', '護甲/閃避'],
  armour_es: ['护甲/护盾', 'Armour/ES', '護甲/護盾'],
  evasion_es: ['闪避/护盾', 'Eva/ES', '閃避/護盾'],
  hybrid: ['综合防御', 'Hybrid', '綜合防禦'],
  ward: ['结界', 'Ward', '結界'],
  life_flask: ['生命药剂', 'Life Flask', '生命藥劑'],
  mana_flask: ['魔力药剂', 'Mana Flask', '魔力藥劑'],
  hybrid_flask: ['复合药剂', 'Hybrid Flask', '複合藥劑'],
  utility_flask: ['功能药剂', 'Utility Flask', '功能藥劑'],
  tincture: ['酊剂', 'Tincture', '萃取物'],
  standard_jewel: ['普通珠宝', 'Jewel', '一般珠寶'],
  abyss_jewel: ['深渊珠宝', 'Abyss Jewel', '深淵珠寶'],
  cluster_jewel: ['星团珠宝', 'Cluster Jewel', '星團珠寶'],
  timeless_jewel: ['永恒珠宝', 'Special Jewel', '特殊珠寶'],
  special: ['特殊基底', 'Special', '特殊基底'],
  other: ['其他', 'Other', '其他'],
};

const BASE_SUBTYPE_SEARCH_SYNONYMS: Partial<Record<BaseSubtypeKey, string>> = {
  quarterstaff: '细杖 节杖 細杖 節杖 warstaff',
  warstaff: '战杖 戰杖 rod',
  crossbow: '弩',
  spear: '矛 长矛 長矛',
  es: 'es 护盾 護盾',
  armour_evasion: 'ar ev',
  armour_es: 'ar es',
  evasion_es: 'ev es',
  one_hand_sword: 'sword rapier 剑 劍 细剑',
  two_hand_sword: 'sword greatsword 剑 劍',
  one_hand_axe: 'axe 斧',
  two_hand_axe: 'axe 斧',
  one_hand_mace: 'mace 锤 錘',
  two_hand_mace: 'mace 锤 錘',
  trap: '陷阱 陷阱工具 trap tool traptool',
  tincture: '酊剂 萃取物 tincture',
  abyss_jewel: 'abyss eye 深渊 深淵',
  cluster_jewel: 'cluster 星团 星團',
};

const HEIST_WARSTAFF_NAME_RE = /^(?:Capacity|Potentiality|Eventuality)\s+Rod$/i;

export function getBaseSubtypeLabel(subtype: BaseSubtypeKey, locale: Locale): string {
  const entry = BASE_SUBTYPE_LABELS[subtype];
  return entry[locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0]!;
}

/**
 * Classifies a base item into a slot-appropriate subtype / defence archetype for quick filtering.
 * Returns `null` for single-archetype accessory slots (`Ring`, `Amulet`, `Belt`).
 */
export function getBaseSubtypeKey(
  entry: BaseItemStatsEntry,
  slot: WorkbenchSlotId,
  baseName?: string,
): BaseSubtypeKey | null {
  const tags = entry.craftTags ?? [];
  const type = entry.itemType?.trim() ?? '';

  if (slot.startsWith('Flask ')) {
    if (type === 'Tincture' || tags.includes('tincture') || /Tincture$/i.test(baseName ?? '')) return 'tincture';
    if (type === 'Life Flask' || entry.subType === 'Life' || /Life Flask$/i.test(baseName ?? '')) return 'life_flask';
    if (type === 'Mana Flask' || entry.subType === 'Mana' || /Mana Flask$/i.test(baseName ?? '')) return 'mana_flask';
    if (entry.subType === 'Hybrid' || /Hybrid Flask$/i.test(baseName ?? '')) return 'hybrid_flask';
    return 'utility_flask';
  }
  if (slot.startsWith('Charm ')) return null;
  if (isJewelWorkbenchSlot(slot)) {
    if (tags.includes('abyss_jewel') || /Eye Jewel$/i.test(baseName ?? '')) return 'abyss_jewel';
    if (tags.some((t) => t.startsWith('expansion_jewel_')) || /Cluster Jewel$/i.test(baseName ?? '')) return 'cluster_jewel';
    if (tags.includes('timeless_jewel') || tags.includes('radius_jewel') || /Timeless|Time-Lost/i.test(baseName ?? '')) {
      return 'timeless_jewel';
    }
    return 'standard_jewel';
  }

  const category = getCraftCategoryForSlot(slot as EquipmentSlotId);
  if (category === 'accessory') return null;

  if (category === 'weapon') {
    if (type === 'Buckler' || tags.includes('buckler')) return 'buckler';
    // PoE 1 Spirit Shields carry both `shield` and `focus` craftTags with itemType `Shield`.
    if (type === 'Focus' || (!isShieldItemType(type) && tags.includes('focus') && !tags.includes('shield'))) {
      return 'focus';
    }
    if (isShieldItemType(type) || tags.includes('shield')) return 'shield';
    if (type === 'Quiver' || tags.includes('quiver')) return 'quiver';

    const isHeistWarstaff = Boolean(baseName && HEIST_WARSTAFF_NAME_RE.test(baseName.trim()));
    const isWarstaffTag =
      tags.includes('warstaff') ||
      tags.includes('attack_staff') ||
      tags.includes('inf_warstaff') ||
      entry.subType === 'Warstaff';
    if (type === 'Quarterstaff') return 'quarterstaff';
    if (type === 'Warstaff' || isHeistWarstaff || (type === 'Staff' && isWarstaffTag)) return 'warstaff';
    if (type === 'Staff') return 'staff';
    if (type === 'Wand') return 'wand';
    if (type === 'Sceptre') return 'sceptre';
    if (type === 'Bow') return 'bow';
    if (type === 'Crossbow') return 'crossbow';
    if (type === 'Spear') return 'spear';
    if (type === 'Talisman') return 'talisman';
    if (type === 'Flail') return 'flail';
    if (/^(?:Thrusting )?One Hand(?:ed)? Sword$/i.test(type)) return 'one_hand_sword';
    if (/^Two Hand(?:ed)? Sword$/i.test(type)) return 'two_hand_sword';
    if (/^One Hand(?:ed)? Axe$/i.test(type)) return 'one_hand_axe';
    if (/^Two Hand(?:ed)? Axe$/i.test(type)) return 'two_hand_axe';
    if (/^One Hand(?:ed)? Mace$/i.test(type)) return 'one_hand_mace';
    if (/^Two Hand(?:ed)? Mace$/i.test(type)) return 'two_hand_mace';
    if (/^(?:Rune )?Dagger$/i.test(type)) return 'dagger';
    if (type === 'Claw') return 'claw';
    if (type === 'Trap' || type === 'TrapTool') return 'trap';

    if (tags.includes('sceptre')) return 'sceptre';
    if (tags.includes('spear')) return 'spear';
    if (tags.includes('flail')) return 'flail';
    if (tags.includes('talisman')) return 'talisman';
    if (tags.includes('wand')) return 'wand';
    if (tags.includes('bow')) return 'bow';
    if (tags.includes('crossbow')) return 'crossbow';
    if (isWarstaffTag) return 'warstaff';
    if (tags.includes('staff')) return 'staff';
    if (tags.includes('two_hand_sword')) return 'two_hand_sword';
    if (tags.includes('one_hand_sword')) return 'one_hand_sword';
    if (tags.includes('two_hand_axe')) return 'two_hand_axe';
    if (tags.includes('one_hand_axe')) return 'one_hand_axe';
    if (tags.includes('two_hand_mace')) return 'two_hand_mace';
    if (tags.includes('one_hand_mace')) return 'one_hand_mace';
    if (tags.includes('dagger') || tags.includes('rune_dagger')) return 'dagger';
    if (tags.includes('claw')) return 'claw';
    if (tags.includes('trap_tool') || tags.includes('trap')) return 'trap';

    const weaponType = entry.weapon?.weaponType;
    const twoHanded = Boolean(entry.weapon?.twoHanded);
    if (weaponType === 'Wand') return 'wand';
    if (weaponType === 'Bow') return 'bow';
    if (weaponType === 'Crossbow') return 'crossbow';
    if (weaponType === 'Staff') return isHeistWarstaff || isWarstaffTag ? 'warstaff' : 'staff';
    if (weaponType === 'Quarterstaff') return 'quarterstaff';
    if (weaponType === 'Talisman') return 'talisman';
    if (weaponType === 'Dagger') return 'dagger';
    if (weaponType === 'Claw') return 'claw';
    if (weaponType === 'Trap') return 'trap';
    if (weaponType === 'Sword') return twoHanded ? 'two_hand_sword' : 'one_hand_sword';
    if (weaponType === 'Axe') return twoHanded ? 'two_hand_axe' : 'one_hand_axe';
    if (weaponType === 'Mace') return twoHanded ? 'two_hand_mace' : 'one_hand_mace';
    if (entry.armour?.blockChance) return 'shield';
    return 'other';
  }

  // Armour slots (Helmet / Body Armour / Gloves / Boots): classify by defence archetype.
  if (tags.includes('ward_armour')) return 'ward';
  if (tags.includes('str_dex_int_armour')) return 'hybrid';
  if (tags.includes('str_dex_armour')) return 'armour_evasion';
  if (tags.includes('str_int_armour')) return 'armour_es';
  if (tags.includes('dex_int_armour')) return 'evasion_es';
  if (tags.includes('str_armour')) return 'armour';
  if (tags.includes('dex_armour')) return 'evasion';
  if (tags.includes('int_armour')) return 'es';

  const hasArmour = (entry.armour?.armour ?? 0) > 0;
  const hasEvasion = (entry.armour?.evasion ?? 0) > 0;
  const hasEs = (entry.armour?.energyShield ?? 0) > 0;
  const hasWard = (entry.armour?.ward ?? 0) > 0;
  if (hasArmour && hasEvasion && hasEs) return 'hybrid';
  if (hasArmour && hasEvasion) return 'armour_evasion';
  if (hasArmour && hasEs) return 'armour_es';
  if (hasEvasion && hasEs) return 'evasion_es';
  if (hasArmour) return 'armour';
  if (hasEvasion) return 'evasion';
  if (hasEs) return 'es';
  if (hasWard) return 'ward';
  return 'special';
}

export function listBaseSubtypeOptions(
  bases: ReadonlyArray<{ name: string; entry: BaseItemStatsEntry }>,
  slot: WorkbenchSlotId,
  locale: Locale,
): BaseSubtypeOption[] {
  const counts = new Map<BaseSubtypeKey, number>();
  for (const base of bases) {
    const key = getBaseSubtypeKey(base.entry, slot, base.name);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return BASE_SUBTYPE_ORDER.filter((key) => counts.has(key)).map((key) => ({
    key,
    label: getBaseSubtypeLabel(key, locale),
    count: counts.get(key)!,
  }));
}

function stripBaseImplicitAnnotations(line: string): string {
  return line
    .replace(/\{(?:unscalable|crafted|desecrated|fractured|mutated|scourge|(?:tags|range|variant):[^}]+)\}/gi, '')
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .trim();
}

function extractBaseImplicitDisplayLines(implicit?: string): {
  lines: string[];
  extraVariants: number;
} {
  if (!implicit) return { lines: [], extraVariants: 0 };
  const rawLines = splitBaseImplicitLines(unwrapWrappedTemplate(implicit.replace(/\\n/g, '\n')));
  const lines: string[] = [];
  let extraVariants = 0;
  for (const raw of rawLines) {
    const variantMatch = raw.match(/\{variant:(\d+(?:,\d+)*)\}/i);
    if (variantMatch) {
      const variants = variantMatch[1]!.split(',');
      if (!variants.includes('1')) {
        extraVariants += 1;
        continue;
      }
    }
    const cleaned = stripBaseImplicitAnnotations(raw);
    if (cleaned) lines.push(cleaned);
  }
  return { lines, extraVariants };
}

export interface BaseItemSummary {
  stats: string;
  implicit: string;
}

const ELEMENT_SHORT_LABELS: Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', readonly [string, string, string]> = {
  Fire: ['火', 'Fire', '火'],
  Cold: ['冰', 'Cold', '冰'],
  Lightning: ['电', 'Light', '電'],
  Chaos: ['混', 'Chaos', '混'],
};

/** Formats concise base stats and cleaned localized implicit text for workbench base options. */
export function formatBaseItemSummary(
  entry: BaseItemStatsEntry,
  locale: Locale,
  game?: GameId,
): BaseItemSummary {
  const pickLabel = (zh: string, en: string, tw?: string) =>
    locale === 'en' ? en : locale === 'zh-TW' ? (tw ?? toTraditionalZh(zh)) : zh;
  const statsParts: string[] = [];

  if (entry.weapon) {
    const w = entry.weapon;
    if (w.physicalMax > 0) {
      statsParts.push(`${pickLabel('物理', 'Phys')} ${w.physicalMin}-${w.physicalMax}`);
    }
    if (w.elementalDamage) {
      for (const el of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
        const range = w.elementalDamage[el];
        if (range && range[1] > 0) {
          const elLabel = ELEMENT_SHORT_LABELS[el][locale === 'en' ? 1 : locale === 'zh-TW' ? 2 : 0]!;
          statsParts.push(`${elLabel} ${range[0]}-${range[1]}`);
        }
      }
    }
    if (w.attacksPerSecond > 0) {
      statsParts.push(`${w.attacksPerSecond.toFixed(2).replace(/\.?0+$/, '')}/s`);
    }
    if (w.critChance > 0) {
      statsParts.push(`${w.critChance}%${pickLabel('暴', ' Crit')}`);
    }
  }

  if (entry.armour) {
    const a = entry.armour;
    if (a.armour) statsParts.push(`${pickLabel('护甲', 'AR', '護甲')} ${a.armour}`);
    if (a.evasion) statsParts.push(`${pickLabel('闪避', 'EV', '閃避值')} ${a.evasion}`);
    if (a.energyShield) statsParts.push(`${pickLabel('护盾', 'ES', '護盾')} ${a.energyShield}`);
    if (a.ward) statsParts.push(`${pickLabel('结界', 'Ward', '結界')} ${a.ward}`);
    if (a.blockChance) statsParts.push(`${pickLabel('格挡', 'Block', '格擋')} ${a.blockChance}%`);
  }

  const { lines, extraVariants } = extractBaseImplicitDisplayLines(entry.implicit);
  const maxImplicitLines = statsParts.length > 0 ? 1 : 2;
  const previewLines = lines
    .slice(0, maxImplicitLines)
    .map((line) => localizeWorkbenchPreview(line, locale, game));
  const omittedCount = Math.max(0, lines.length - maxImplicitLines) + extraVariants;
  let implicit = previewLines.join(' · ');
  if (implicit && omittedCount > 0) {
    implicit += ` (+${omittedCount})`;
  }

  return {
    stats: statsParts.join(' · '),
    implicit,
  };
}

const POE2_FALLBACK_FLASKS: Record<'life' | 'mana', ReadonlyArray<{ name: string; entry: BaseItemStatsEntry }>> = {
  life: [
    'Ultimate Life Flask',
    'Transcendent Life Flask',
    'Gargantuan Life Flask',
    'Colossal Life Flask',
    'Grand Life Flask',
    'Giant Life Flask',
    'Greater Life Flask',
    'Medium Life Flask',
    'Lesser Life Flask',
  ].map((name) => ({ name, entry: { itemType: 'Life Flask', craftTags: ['flask', 'life_flask'] } })),
  mana: [
    'Ultimate Mana Flask',
    'Transcendent Mana Flask',
    'Gargantuan Mana Flask',
    'Colossal Mana Flask',
    'Grand Mana Flask',
    'Giant Mana Flask',
    'Greater Mana Flask',
    'Medium Mana Flask',
    'Lesser Mana Flask',
  ].map((name) => ({ name, entry: { itemType: 'Mana Flask', craftTags: ['flask', 'mana_flask'] } })),
};

function isPoe2PlaceholderRing(name: string, entry: BaseItemStatsEntry, game: GameId): boolean {
  if (game !== 'poe2' || name !== 'Ring') return false;
  const legacyImplicits = (entry as BaseItemStatsEntry & { implicits?: readonly string[] }).implicits;
  return !entry.implicit && (!legacyImplicits || legacyImplicits.length === 0);
}

export function filterBasesForWorkbenchSlot(
  allBases: Array<{ name: string; entry: BaseItemStatsEntry }>,
  slot: WorkbenchSlotId,
  game: GameId,
  search: string,
  locale: Locale,
  resolveBaseLabel: (name: string) => string,
  subtypeFilter: BaseSubtypeKey | 'all' = 'all',
): Array<{ name: string; entry: BaseItemStatsEntry }> {
  let bases = allBases.filter(
    ({ name, entry }) =>
      !isPoe2PlaceholderRing(name, entry, game) &&
      baseMatchesEquipmentSlot(slot as EquipmentSlotId, entry, game, name),
  );
  if (bases.length === 0 && game === 'poe2' && slot.startsWith('Flask ')) {
    bases = [...(slot === 'Flask 2' ? POE2_FALLBACK_FLASKS.mana : POE2_FALLBACK_FLASKS.life)];
  }
  if (bases.length === 0 && !slot.startsWith('Flask ') && !slot.startsWith('Charm ') && !isJewelWorkbenchSlot(slot)) {
    const category = getCraftCategoryForSlot(slot as EquipmentSlotId);
    bases = allBases.filter(
      ({ name, entry }) =>
        !isPoe2PlaceholderRing(name, entry, game) &&
        !entry.itemType &&
        (category === 'weapon'
          ? !!entry.weapon
          : category === 'armour'
            ? !!entry.armour
            : !entry.weapon && !entry.armour),
    );
  }
  if (subtypeFilter !== 'all') {
    bases = bases.filter(({ name, entry }) => getBaseSubtypeKey(entry, slot, name) === subtypeFilter);
  }
  const tokens = search
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return bases;

  const hasCjkToken = tokens.some((token) => /[\u3400-\u9fff]/.test(token));
  const localizeImplicitLineForSearch = (line: string, targetLocale: 'zh-CN' | 'zh-TW'): string => {
    const direct = localizeWorkbenchPreview(line, targetLocale, game);
    if (/[\u3400-\u9fff]/.test(direct)) return direct;
    return localizeWorkbenchPreview(interpolateAffixTemplate(line, 50), targetLocale, game);
  };

  return bases.filter(({ name, entry }) => {
    const subtype = getBaseSubtypeKey(entry, slot, name);
    const subtypeTerms = subtype
      ? `${BASE_SUBTYPE_LABELS[subtype].join(' ')} ${BASE_SUBTYPE_SEARCH_SYNONYMS[subtype] ?? ''}`
      : '';
    const extraTags = entry.craftTags?.includes('runeforged')
      ? 'runeforged 符文 符文锻造 符文鍛造 ward 结界 結界'
      : entry.armour?.ward
        ? 'ward 结界 結界'
        : '';
    const cleanedImplicitLines = splitBaseImplicitLines(entry.implicit)
      .map(stripBaseImplicitAnnotations)
      .filter(Boolean);
    const rawImplicit = cleanedImplicitLines.join(' ');
    const cnName = getLocalizedBaseName(name, 'zh-CN', game);
    const twName = getLocalizedBaseName(name, 'zh-TW', game);
    const fastHaystack = `${name} ${resolveBaseLabel(name)} ${cnName} ${twName} ${entry.itemType ?? ''} ${subtypeTerms} ${extraTags} ${rawImplicit}`.toLocaleLowerCase();
    if (tokens.every((token) => fastHaystack.includes(token))) return true;

    if (cleanedImplicitLines.length > 0 && hasCjkToken) {
      const localizedParts: string[] = [];
      for (const line of cleanedImplicitLines) {
        localizedParts.push(
          localizeImplicitLineForSearch(line, 'zh-CN'),
          localizeImplicitLineForSearch(line, 'zh-TW'),
        );
      }
      const combined = `${fastHaystack} ${localizedParts.join(' ').toLocaleLowerCase()}`;
      return tokens.every((token) => combined.includes(token));
    }
    return false;
  });
}

export interface ImportedLocalStatSnapshot {
  game: GameId;
  quality: number;
  signature: string;
  unscaledWeaponStats?: Item['weaponStats'];
  unscaledArmourStats?: Item['armourStats'];
}

function collectLocalStatLines(
  implicits: readonly string[],
  explicits: readonly string[],
  kind: 'weapon' | 'armour',
  game: GameId = 'poe2',
): string[] {
  const lines = [...implicits, ...explicits]
    .map((line) => stripModAnnotations(line).trim())
    .filter(Boolean);
  const pattern = kind === 'weapon'
    ? /^(?:Adds\s+\d+\s+to\s+\d+\s+(?:Physical|Fire|Cold|Lightning|Chaos)\s+Damage|\d+(?:\.\d+)?%\s+(?:increased|reduced)\s+(?:Physical Damage|Attack Speed|Critical (?:Strike|Hit) Chance)|\+?\d+(?:\.\d+)?%\s+to\s+Critical (?:Strike|Hit) Chance|Deals no Physical Damage)/i
    : /^(?:\+?\d+\s+to\s+(?:Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield|Armour|Evasion Rating|maximum Energy Shield|Ward)|\d+(?:\.\d+)?%\s+(?:increased|reduced)\s+(?:Armour and Evasion(?: Rating)?|Armour and Energy Shield|Evasion(?: Rating)? and Energy Shield|Armour, Evasion(?: Rating)? and Energy Shield|Armour|Evasion(?: Rating)?|(?:maximum )?Energy Shield|Ward|Defences|Block chance)|\+?\d+%\s+Chance to Block|Has no Energy Shield)/i;
  return lines
    .filter((line) => {
      if (!pattern.test(line)) return false;
      // In PoE 1, "% increased/reduced maximum Energy Shield" is global, not local (localItem.ts:139).
      if (kind === 'armour' && game === 'poe1' && /^\d+(?:\.\d+)?%\s+(?:increased|reduced)\s+maximum\s+Energy Shield$/i.test(line)) {
        return false;
      }
      return true;
    })
    .sort();
}

function recoverUnscaledImportedWeaponStats(
  precomputed: NonNullable<Item['weaponStats']>,
  quality: number,
  implicits: readonly string[],
  explicits: readonly string[],
): NonNullable<Item['weaponStats']> {
  let flatPhysMin = 0;
  let flatPhysMax = 0;
  let incPhys = 0;
  let incAttackSpeed = 0;
  let flatCrit = 0;
  let incCrit = 0;
  const addEle: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>> = {};
  for (const raw of [...implicits, ...explicits]) {
    const line = stripModAnnotations(raw).trim();
    const flatPhys = line.match(/^Adds\s+(\d+)\s+to\s+(\d+)\s+Physical Damage$/i);
    if (flatPhys) {
      flatPhysMin += Number(flatPhys[1]);
      flatPhysMax += Number(flatPhys[2]);
      continue;
    }
    const flatEle = line.match(/^Adds\s+(\d+)\s+to\s+(\d+)\s+(Fire|Cold|Lightning|Chaos)\s+Damage$/i);
    if (flatEle) {
      const dt = (flatEle[3]![0]!.toUpperCase() + flatEle[3]!.slice(1).toLowerCase()) as 'Fire' | 'Cold' | 'Lightning' | 'Chaos';
      const prev = addEle[dt] ?? [0, 0];
      addEle[dt] = [prev[0] + Number(flatEle[1]), prev[1] + Number(flatEle[2])];
      continue;
    }
    const physInc = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Physical Damage$/i);
    if (physInc) {
      incPhys += Number(physInc[1]) * (physInc[2]!.toLowerCase() === 'reduced' ? -1 : 1);
      continue;
    }
    const asInc = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Attack Speed$/i);
    if (asInc) {
      incAttackSpeed += Number(asInc[1]) * (asInc[2]!.toLowerCase() === 'reduced' ? -1 : 1);
      continue;
    }
    const critFlat = line.match(/^\+?(\d+(?:\.\d+)?)%\s+to\s+Critical (?:Strike|Hit) Chance$/i);
    if (critFlat) {
      flatCrit += Number(critFlat[1]);
      continue;
    }
    const critInc = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Critical (?:Strike|Hit) Chance$/i);
    if (critInc) {
      incCrit += Number(critInc[1]) * (critInc[2]!.toLowerCase() === 'reduced' ? -1 : 1);
    }
  }
  const qMult = 1 + Math.max(0, quality) / 100;
  const physScale = Math.max(0.01, (1 + incPhys / 100) * qMult);
  const asScale = Math.max(0.01, 1 + incAttackSpeed / 100);
  const critScale = Math.max(0.01, 1 + incCrit / 100);
  let baseEle: NonNullable<Item['weaponStats']>['elementalDamage'];
  if (precomputed.elementalDamage) {
    const nextEle: Partial<Record<'Fire' | 'Cold' | 'Lightning' | 'Chaos', [number, number]>> = {};
    for (const dt of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      const preR = precomputed.elementalDamage[dt];
      if (!preR) continue;
      const sub = addEle[dt] ?? [0, 0];
      const lo = Math.max(0, Math.round(preR[0] - sub[0]));
      const hi = Math.max(0, Math.round(preR[1] - sub[1]));
      if (lo > 0 || hi > 0) nextEle[dt] = [lo, hi];
    }
    if (Object.keys(nextEle).length > 0) baseEle = nextEle;
  }
  return {
    ...precomputed,
    physicalMin: Math.max(0, Math.round(precomputed.physicalMin / physScale - flatPhysMin)),
    physicalMax: Math.max(0, Math.round(precomputed.physicalMax / physScale - flatPhysMax)),
    attacksPerSecond: Math.max(0.1, Math.round((precomputed.attacksPerSecond / asScale) * 100) / 100),
    critChance: Math.max(0, Math.round((precomputed.critChance / critScale - flatCrit) * 100) / 100),
    elementalDamage: baseEle,
  };
}

function recoverUnscaledImportedArmourStats(
  precomputed: NonNullable<Item['armourStats']>,
  quality: number,
  implicits: readonly string[],
  explicits: readonly string[],
  game: GameId = 'poe2',
): NonNullable<Item['armourStats']> {
  let flatArm = 0; let flatEva = 0; let flatEs = 0; let flatWard = 0; let flatBlock = 0;
  let incArm = 0; let incEva = 0; let incEs = 0; let incWard = 0; let incBlock = 0;
  for (const raw of [...implicits, ...explicits]) {
    const line = stripModAnnotations(raw).trim();
    let m = line.match(/^\+?(\d+)\s+to\s+Armour$/i); if (m) { flatArm += Number(m[1]); continue; }
    m = line.match(/^\+?(\d+)\s+to\s+Evasion Rating$/i); if (m) { flatEva += Number(m[1]); continue; }
    m = line.match(/^\+?(\d+)\s+to\s+maximum Energy Shield$/i); if (m) { flatEs += Number(m[1]); continue; }
    m = line.match(/^\+?(\d+)\s+to\s+Armour and Evasion(?: Rating)?$/i);
    if (m) { const v = Number(m[1]); flatArm += v; flatEva += v; continue; }
    m = line.match(/^\+?(\d+)\s+to\s+Armour and Energy Shield$/i);
    if (m) { const v = Number(m[1]); flatArm += v; flatEs += v; continue; }
    m = line.match(/^\+?(\d+)\s+to\s+Evasion(?: Rating)? and Energy Shield$/i);
    if (m) { const v = Number(m[1]); flatEva += v; flatEs += v; continue; }
    m = line.match(/^\+?(\d+)\s+to\s+Armour, Evasion(?: Rating)? and Energy Shield$/i);
    if (m) { const v = Number(m[1]); flatArm += v; flatEva += v; flatEs += v; continue; }
    m = line.match(/^\+?(\d+)\s+to\s+Ward$/i); if (m) { flatWard += Number(m[1]); continue; }
    m = line.match(/^\+?(\d+)%\s+Chance to Block$/i); if (m) { flatBlock += Number(m[1]); continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Armour$/i);
    if (m) { incArm += Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Evasion(?: Rating)?$/i);
    if (m) { incEva += Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+(?:maximum\s+)?Energy Shield$/i);
    if (m) {
      if (game === 'poe1' && /maximum\s+Energy Shield$/i.test(line)) continue;
      incEs += Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1);
      continue;
    }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Ward$/i);
    if (m) { incWard += Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Block chance$/i);
    if (m) { incBlock += Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Armour and Evasion(?: Rating)?$/i);
    if (m) { const v = Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); incArm += v; incEva += v; continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Armour and Energy Shield$/i);
    if (m) { const v = Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); incArm += v; incEs += v; continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Evasion(?: Rating)? and Energy Shield$/i);
    if (m) { const v = Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); incEva += v; incEs += v; continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Armour, Evasion(?: Rating)? and Energy Shield$/i);
    if (m) { const v = Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); incArm += v; incEva += v; incEs += v; continue; }
    m = line.match(/^(\d+(?:\.\d+)?)%\s+(increased|reduced)\s+Defences$/i);
    if (m) { const v = Number(m[1]) * (m[2]!.toLowerCase() === 'reduced' ? -1 : 1); incArm += v; incEva += v; incEs += v; incWard += v; }
  }
  const qMult = 1 + Math.max(0, quality) / 100;
  const inv = (val: number | undefined, inc: number, flat: number) =>
    val && val > 0 ? Math.max(0, Math.round(val / Math.max(0.01, (1 + inc / 100) * qMult) - flat)) : val;
  return {
    ...(precomputed.armour !== undefined ? { armour: inv(precomputed.armour, incArm, flatArm) } : {}),
    ...(precomputed.evasion !== undefined ? { evasion: inv(precomputed.evasion, incEva, flatEva) } : {}),
    ...(precomputed.energyShield !== undefined ? { energyShield: inv(precomputed.energyShield, incEs, flatEs) } : {}),
    ...(precomputed.ward !== undefined ? { ward: inv(precomputed.ward, incWard, flatWard) } : {}),
    ...(precomputed.blockChance !== undefined
      ? { blockChance: Math.max(0, Math.round(precomputed.blockChance / Math.max(0.01, 1 + incBlock / 100) - flatBlock)) }
      : {}),
  };
}

export interface LoadedWorkbenchState {
  baseName: string;
  rarity?: 'MAGIC' | 'RARE';
  quality: number;
  catalyst: string;
  catalystQuality: number;
  prefixes: WorkbenchSlotEntry[];
  suffixes: WorkbenchSlotEntry[];
  corruptedImplicit: ActiveCorruptedImplicit | null;
  corruptedImplicit2?: ActiveCorruptedImplicit | null;
  eldritchExarch?: ActiveCorruptedImplicit | null;
  eldritchEater?: ActiveCorruptedImplicit | null;
  synthesisedImplicits?: ActiveCorruptedImplicit[];
  influences?: Poe1InfluenceId[];
  preservedImplicits: string[];
  preservedCustomExplicits: string[];
  preservedSockets?: string;
  preservedSocketCount?: number;
  preservedJewelSocketCount?: number;
  preservedFilledSocketCount?: number;
  preservedRunes?: string[];
  preservedItemLevel?: number;
  preservedBaseTypeId?: string;
  preservedModTagsByLine?: Record<string, string[]>;
  sourceItemName?: string;
  sourceCorrupted?: boolean;
  sourceDoubleCorrupted?: boolean;
  sourceSanctified?: boolean;
  selectedImplicitVariant?: number;
  implicitSkillLevel?: number;
  importedWeaponStats?: Item['weaponStats'];
  importedArmourStats?: Item['armourStats'];
  importedLocalStatsPrecomputed?: boolean;
  importedLocalState?: ImportedLocalStatSnapshot;
}

/** User-adjusted synthetic defaults can still be replaced when official data arrives. */
export function shouldHydrateWorkbenchDefaults(state: LoadedWorkbenchState, pristine: boolean): boolean {
  if (pristine) return true;
  if (
    state.sourceItemName ||
    state.preservedCustomExplicits.length ||
    state.corruptedImplicit ||
    state.corruptedImplicit2 ||
    state.eldritchExarch ||
    state.eldritchEater ||
    state.synthesisedImplicits?.length
  ) return false;
  const affixes = [...state.prefixes, ...state.suffixes].filter(affix => affix !== null);
  return affixes.length > 0 && affixes.every(affix =>
    WORKBENCH_AFFIX_POOL.some(def => def.id === affix.defId));
}

export interface LoadEquippedRequest {
  id: number;
  slot: WorkbenchSlotId;
  itemId: string;
}

export function matchesLoadEquippedRequest(
  request: LoadEquippedRequest | null | undefined,
  slot: WorkbenchSlotId,
  equippedItemId: string | undefined,
): request is LoadEquippedRequest {
  return !!request && request.slot === slot && request.itemId === equippedItemId;
}

const PROVENANCE_FLAGS = ['crafted', 'desecrated', 'fractured', 'bloodforged', 'veiled'] as const;
type ModProvenance = Pick<ItemModLine, (typeof PROVENANCE_FLAGS)[number] | 'forgemarkId' | 'forgemarkSide'>;

function stripModAnnotations(line: string): string {
  return line
    .replace(/\{(?:crafted|desecrated|fractured|bloodforged|veiled|mutated|scourge|enchant|implicit|exarch|eater|synthesised|unscalable|(?:tags|range|variant|forgemark|forgemarkside):[^}]+)\}/gi, '')
    .trim();
}

function getModProvenance(line: string): ModProvenance {
  const forgemarkId = line.match(/\{forgemark:([^{}\r\n]+)\}/i)?.[1];
  const forgemarkSide = line.match(/\{forgemarkside:([PS])\}/i)?.[1]?.toUpperCase();
  return {
    ...(/\{veiled\}|[（(](?:veiled|加密|隐匿|隱匿)[）)]/i.test(line) ? { veiled: true } : {}),
    ...(/\{bloodforged\}|[（(](?:bloodforged|血锻|血鍛|血铸|血鑄)[）)]/i.test(line) ? { bloodforged: true } : {}),
    ...(forgemarkId ? { forgemarkId } : {}),
    ...(forgemarkSide === 'P' || forgemarkSide === 'S' ? { forgemarkSide } : {}),
    crafted: /\{crafted\}|\(crafted\)|（(?:工艺|工藝)）/i.test(line),
    desecrated: /\{desecrated\}|\(desecrated\)|（(?:亵渎|褻瀆)）/i.test(line),
    fractured: /\{fractured\}|\(fractured\)|（分裂）/i.test(line),
  };
}

function applyModProvenance(line: string, provenance: ModProvenance): string {
  const existing = getModProvenance(line);
  let prefix = PROVENANCE_FLAGS
    .filter((flag) => provenance[flag] && !existing[flag])
    .map((flag) => `{${flag}}`)
    .join('');
  if (provenance.forgemarkId && !existing.forgemarkId) prefix += `{forgemark:${provenance.forgemarkId}}`;
  if (provenance.forgemarkSide && !existing.forgemarkSide) prefix += `{forgemarkside:${provenance.forgemarkSide}}`;
  return prefix + line;
}

/** Match each explicit once against structured modifiers and raw clipboard hints, skipping implicits. */
function recoverExplicitLinesWithProvenance(item: Item): string[] {
  if ((!item.rawText && !item.modLines?.length) || item.explicits.length === 0) return [...item.explicits];

  const danglingEndRe =
    /\b(?:for|per|between|while|among|with|from|into|of|to|an|or|and|is|are|as|than|their|your|if|when|until|without|containing)$/i;
  const mergedRaw: string[] = [];
  for (const raw of item.rawText?.split(/\r?\n/) ?? []) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('---') || /^\/\//.test(trimmed) || /\{disabled\}/i.test(trimmed)) {
      continue;
    }
    if (
      mergedRaw.length > 0 &&
      !trimmed.startsWith('<') &&
      !/^(?:Corrupted|Mirrored|Split|Unidentified|Fractured|Synthesised|Grants\s+Skill:|Allocates\s)/i.test(trimmed)
    ) {
      const prev = mergedRaw[mergedRaw.length - 1]!;
      if (!trimmed.startsWith('{')) {
        if (/^[a-z]/.test(trimmed) || danglingEndRe.test(prev.replace(/\s+$/, ''))) {
          mergedRaw[mergedRaw.length - 1] = `${prev.replace(/\s+$/, '')} ${trimmed}`;
          continue;
        }
      } else {
        const prevTags = prev.match(/^((?:\{[^}]+\})+)/)?.[1] ?? '';
        const curTags = trimmed.match(/^((?:\{[^}]+\})+)/)?.[1] ?? '';
        if (prevTags && curTags === prevTags) {
          const prevBody = prev.slice(prevTags.length).replace(/\s+$/, '');
          const curBody = trimmed.slice(curTags.length).trim();
          if (curBody && (/^[a-z]/.test(curBody) || danglingEndRe.test(prevBody))) {
            mergedRaw[mergedRaw.length - 1] = `${prevTags}${prevBody} ${curBody}`;
            continue;
          }
        }
      }
    }
    mergedRaw.push(trimmed);
  }

  type Hint = { shape: string; valuesKey: string; provenance: ModProvenance; used: boolean };
  const hints: Hint[] = [];
  for (const rawLine of mergedRaw) {
    const normalized = normalizeStatLineToEn(stripModAnnotations(rawLine));
    if (!normalized) continue;
    const parsed = numericModLine(normalized);
    hints.push({
      shape: parsed.shape,
      valuesKey: parsed.values.join(','),
      provenance: getModProvenance(rawLine),
      used: false,
    });
  }

  const consumeHint = (line: string): Hint | undefined => {
    const parsed = numericModLine(line);
    const valuesKey = parsed.values.join(',');
    const exact = hints.find((h) => !h.used && h.shape === parsed.shape && h.valuesKey === valuesKey);
    const chosen = exact ?? hints.find((h) => !h.used && h.shape === parsed.shape);
    if (chosen) chosen.used = true;
    return chosen;
  };

  for (const implicitLine of item.implicits) {
    consumeHint(implicitLine);
  }

  const meta = item.modLines?.filter(ml => ml.bucket === 'explicit') ?? [];
  return item.explicits.map((line) => {
    const hint = consumeHint(line);
    const index = meta.findIndex(ml => stripModAnnotations(ml.line) === stripModAnnotations(line));
    const ml = index < 0 ? undefined : meta.splice(index, 1)[0];
    const tagged = ml ? applyModProvenance(line, ml) : line;
    return hint ? applyModProvenance(tagged, hint.provenance) : tagged;
  });
}

function matchFallbackLine(line: string, slot: EquipmentSlotId, game: GameId, baseEntry?: BaseItemStatsEntry, baseName?: string) {
  const body = stripModAnnotations(line);
  for (const kind of ['prefix', 'suffix'] as const) {
    for (const family of getFallbackFamiliesForSlot(slot, kind, baseEntry, baseName, game)) {
      const tier = family.tiers[0]!;
      // Enumerate the integer roll positions rather than accepting text-only matches with out-of-range values.
      for (let roll = 0; roll <= 100; roll++) {
        if (interpolateAffixTemplate(tier.template, roll) === body)
          return { family, tier, roll };
      }
    }
  }
  return null;
}

function numericModLine(line: string) {
  const values: number[] = [];
  const shape = stripModAnnotations(line)
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/[+-]?\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)|[+-]?\d+(?:\.\d+)?/g, (token) => {
      values.push(Number(token));
      return '#';
    })
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return { shape, values };
}

function getRollPositions(line: string, low: string, high: string): number[] | null {
  const actual = numericModLine(line);
  const start = numericModLine(low);
  const end = numericModLine(high);
  if (actual.shape !== start.shape || start.shape !== end.shape) return null;

  const positions: number[] = [];
  for (const [index, value] of actual.values.entries()) {
    const min = start.values[index]!;
    const max = end.values[index]!;
    if (!(value >= Math.min(min, max) && value <= Math.max(min, max))) return null;
    if (min !== max) positions.push((value - min) / (max - min) * 100);
  }
  return positions;
}

function collectCompanionLines(
  lines: readonly string[],
  template: string,
  lineIndex: number,
  consumed: ReadonlySet<number>,
  matchesValues?: (line: string, templateLineIndex: number) => boolean,
): number[] | null {
  const provenance = getModProvenance(lines[lineIndex]!);
  const indices: number[] = [];
  const candidates = lines.map((_, i) => i).filter((i) => i >= lineIndex && !consumed.has(i));
  for (const [index, templateLine] of splitLogicalTemplateLines(template).entries()) {
    const { shape } = numericModLine(templateLine);
    const companion = candidates.find(
      (i) => {
        const line = lines[i]!;
        const candidate = getModProvenance(line);
        return !indices.includes(i) &&
          PROVENANCE_FLAGS.every((flag) => candidate[flag] === provenance[flag]) &&
          candidate.forgemarkId === provenance.forgemarkId && candidate.forgemarkSide === provenance.forgemarkSide &&
          numericModLine(line).shape === shape &&
          (!matchesValues || matchesValues(line, index));
      },
    );
    if (companion === undefined) return null;
    indices.push(companion);
  }
  return indices.includes(lineIndex) ? indices : null;
}

function findExactRoll(template: string, original: string, scale: number, preferred: number) {
  let closest: number | undefined;
  for (let roll = 0; roll <= 100; roll++) {
    if (interpolateAffixTemplate(template, roll, scale) === original &&
      (closest === undefined || Math.abs(roll - preferred) < Math.abs(closest - preferred))) {
      closest = roll;
    }
  }
  return closest;
}

interface EquippedAffixMatch {
  family: CraftModFamily;
  tier: CraftModTier;
  roll: number;
  indices: number[];
  preference: number;
  distance: number;
}

function matchEquippedTier(
  family: CraftModFamily,
  tier: CraftModTier,
  lines: readonly string[],
  lineIndex: number,
  consumed: ReadonlySet<number>,
  scale: number,
): EquippedAffixMatch | null {
  const normalizedTemplate = unwrapWrappedTemplate(tier.template);
  const start = interpolateAffixTemplate(normalizedTemplate, 0, scale).split(/\r?\n/);
  const end = interpolateAffixTemplate(normalizedTemplate, 100, scale).split(/\r?\n/);
  const positionsFor = (line: string, index: number) => getRollPositions(line, start[index]!, end[index]!);
  const indices = collectCompanionLines(
    lines, normalizedTemplate, lineIndex, consumed, (line, index) => positionsFor(line, index) !== null,
  );
  if (!indices) return null;

  const positions = indices.flatMap((i, index) => positionsFor(lines[i]!, index) ?? []);
  const inferred = positions.length
    ? positions.reduce((sum, position) => sum + position, 0) / positions.length
    : 50;
  const original = indices.map((i) => stripModAnnotations(lines[i]!)).join('\n');
  const exact = findExactRoll(normalizedTemplate, original, scale, inferred);
  if (scale > 1 && exact === undefined) return null;
  const { crafted, desecrated, veiled, bloodforged, forgemarkSide } = getModProvenance(lines[lineIndex]!);
  if (forgemarkSide && (family.kind === 'suffix') !== (forgemarkSide === 'S')) return null;
  const preferredPool = veiled ? family.pool === 'veiled'
    : bloodforged ? isBloodforgedPool(family.pool)
    : crafted ? family.pool === 'crafted'
    : desecrated ? family.pool === 'abyss' || family.pool === 'breach'
    : family.pool === 'base';
  return {
    family,
    tier,
    indices,
    roll: exact ?? clampRollPct(inferred),
    preference: preferredPool ? 0 : 1,
    distance: exact === undefined
      ? positions.reduce((sum, position) => sum + Math.abs(position - inferred), 0)
      : 0,
  };
}

export function loadEquippedItemIntoWorkbench(
  item: Item,
  game: GameId,
  slot: WorkbenchSlotId,
  baseEntry?: BaseItemStatsEntry,
): LoadedWorkbenchState {
  const querySlot = slot as EquipmentSlotId;
  const loadedRarity: 'MAGIC' | 'RARE' =
    isMagicOnlyWorkbenchSlot(slot, baseEntry) || item.rarity === 'MAGIC' ? 'MAGIC' : 'RARE';
  const limits = getBaseAffixSlotLimits(
    baseEntry,
    item.implicits.length > 0 || item.corrupted ? item.implicits : undefined,
    slot,
    loadedRarity,
  );
  const preservedModTagsByLine: Record<string, string[]> = {};
  for (const ml of item.modLines ?? []) {
    if (ml.modTags?.length) {
      const key = stripModAnnotations(ml.line);
      if (key && !preservedModTagsByLine[key]) preservedModTagsByLine[key] = [...ml.modTags];
    }
  }
  const influences = game === 'poe1' ? extractPoe1Influences(item.rawText) : [];
  const specialFlags = game === 'poe1' ? extractPoe1SpecialFlags(item.rawText) : { exarch: false, eater: false, synthesised: false };
  const state: LoadedWorkbenchState = {
    baseName: item.baseName,
    rarity: loadedRarity,
    quality: item.quality,
    catalyst: game === 'poe2' && item.catalyst ? canonicalizePoe2Catalyst(item.catalyst.replace(/\s+Catalyst$/i, '')) : item.catalyst ?? '',
    catalystQuality: item.catalyst ? item.catalystQuality ?? 0 : 0,
    prefixes: Array.from({ length: limits.prefixes }, () => null),
    suffixes: Array.from({ length: limits.suffixes }, () => null),
    corruptedImplicit: null,
    corruptedImplicit2: null,
    eldritchExarch: null,
    eldritchEater: null,
    synthesisedImplicits: [],
    ...(influences.length > 0 ? { influences } : {}),
    preservedImplicits: [],
    preservedCustomExplicits: [],
    preservedSockets: item.sockets,
    ...(item.socketCount !== undefined ? { preservedSocketCount: item.socketCount } : {}),
    ...(item.jewelSocketCount !== undefined ? { preservedJewelSocketCount: item.jewelSocketCount } : {}),
    ...(item.filledSocketCount !== undefined ? { preservedFilledSocketCount: item.filledSocketCount } : {}),
    preservedRunes: item.runes ? [...item.runes] : undefined,
    ...(item.itemLevel !== undefined ? { preservedItemLevel: item.itemLevel } : {}),
    ...((item.baseTypeId ?? baseEntry?.baseTypeId) ? { preservedBaseTypeId: item.baseTypeId ?? baseEntry?.baseTypeId } : {}),
    ...(Object.keys(preservedModTagsByLine).length > 0 ? { preservedModTagsByLine } : {}),
    sourceItemName: item.name,
    sourceCorrupted: item.corrupted,
    ...(item.doubleCorrupted ? { sourceDoubleCorrupted: true } : {}),
    ...(item.sanctified ? { sourceSanctified: true } : {}),
    ...(item.weaponStats && !baseEntry?.weapon ? { importedWeaponStats: { ...item.weaponStats } } : {}),
    ...(item.armourStats && !baseEntry?.armour ? { importedArmourStats: { ...item.armourStats } } : {}),
    ...((item.weaponStats && !baseEntry?.weapon) || (item.armourStats && !baseEntry?.armour)
      ? {
          importedLocalStatsPrecomputed: item.localStatsPrecomputed,
          ...(item.localStatsPrecomputed
            ? {
                importedLocalState: {
                  game,
                  quality: item.quality,
                  signature: JSON.stringify(
                    collectLocalStatLines(
                      item.implicits,
                      item.explicits,
                      item.weaponStats && !baseEntry?.weapon ? 'weapon' : 'armour',
                      game,
                    ),
                  ),
                  ...(item.weaponStats && !baseEntry?.weapon
                    ? {
                        unscaledWeaponStats: recoverUnscaledImportedWeaponStats(
                          item.weaponStats,
                          item.quality,
                          item.implicits,
                          item.explicits,
                        ),
                      }
                    : {}),
                  ...(item.armourStats && !baseEntry?.armour
                    ? {
                        unscaledArmourStats: recoverUnscaledImportedArmourStats(
                          item.armourStats,
                          item.quality,
                          item.implicits,
                          item.explicits,
                          game,
                        ),
                      }
                    : {}),
                },
              }
            : {}),
        }
      : {}),
  };

  const poe2EnchantCleanSet = new Set<string>();
  if (game === 'poe2') {
    for (const ml of item.modLines ?? []) {
      const clean = stripModAnnotations(ml.line);
      if (ml.bucket === 'enchant' && clean && !/^Allocates\s+/i.test(clean)) {
        poe2EnchantCleanSet.add(clean);
      }
    }
    for (const ci of (item as CraftedCoreItem).corruptedImplicits ?? []) {
      const clean = stripModAnnotations(ci);
      if (clean) poe2EnchantCleanSet.add(clean);
    }
  }
  const hasExplicitPoe2Enchants =
    game === 'poe2' &&
    (poe2EnchantCleanSet.size > 0 ||
      item.implicits.some((l) => /\{enchant\}/i.test(l) && !/^Allocates\s+/i.test(stripModAnnotations(l))));

  const baseImplicitTemplates = splitBaseImplicitLines(
    baseEntry?.implicit ? unwrapWrappedTemplate(baseEntry.implicit.replace(/\\n/g, '\n')) : undefined,
  )
    .map(stripBaseImplicitAnnotations)
    .filter(Boolean);

  const buildActiveImplicit = (
    match: { family: CraftModFamily; tier: CraftModTier; roll: number },
    companions: number[],
  ): ActiveCorruptedImplicit => {
    const original = companions.map((i) => stripModAnnotations(item.implicits[i]!)).join('\n');
    const unwrapped = unwrapWrappedTemplate(match.tier.template);
    const impTags =
      match.family.modTags.length > 0
        ? match.family.modTags
        : game === 'poe1'
          ? inferPoe1ImplicitCatalystTags(unwrapped)
          : [];
    const impScale =
      game === 'poe1' && state.catalyst && state.catalystQuality > 0
        ? getCatalystScaleForTags(impTags, state.catalyst, state.catalystQuality)
        : 1;
    let resolvedRoll = clampRollPct(match.roll);
    let resolvedTemplate = original;
    if (interpolateAffixTemplate(unwrapped, resolvedRoll, impScale) === original) {
      resolvedTemplate = match.tier.template;
    } else if (impScale > 1) {
      const exactRoll = findExactRoll(unwrapped, original, impScale, resolvedRoll);
      if (exactRoll !== undefined) {
        resolvedRoll = exactRoll;
        resolvedTemplate = match.tier.template;
      } else if (
        !/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/.test(unwrapped) &&
        interpolateAffixTemplate(unwrapped, 50, impScale) === original
      ) {
        resolvedTemplate = match.tier.template;
      }
    }
    return {
      familyId: match.family.id,
      group: match.family.group,
      families: match.tier.families,
      tierId: match.tier.id,
      template: resolvedTemplate,
      tags: match.family.modTags,
      roll: resolvedRoll,
      ilvl: match.tier.ilvl,
    };
  };

  const matchSpecialImplicitPool = (
    line: string,
    lineIndex: number,
    pool: 'eldritch_exarch' | 'eldritch_eater' | 'synthesised',
    consumedSet: ReadonlySet<number>,
  ): { active: ActiveCorruptedImplicit; companions: number[] } | null => {
    const cleanLine = stripModAnnotations(line);
    const taggedLine =
      pool === 'eldritch_exarch'
        ? `{exarch}${cleanLine}`
        : pool === 'eldritch_eater'
          ? `{eater}${cleanLine}`
          : `{synthesised}${cleanLine}`;
    const match = matchItemModLineToCraftFamily(taggedLine, {
      game,
      slot: querySlot,
      baseEntry,
      kind: 'implicit',
    });
    if (!match || match.family.pool !== pool) return null;
    const companions = collectCompanionLines(item.implicits, match.tier.template, lineIndex, consumedSet);
    if (!companions) return null;
    return { active: buildActiveImplicit(match, companions), companions };
  };

  const consumedImplicits = new Set<number>();
  for (const [lineIndex, line] of item.implicits.entries()) {
    if (consumedImplicits.has(lineIndex)) continue;
    const cleanLine = stripModAnnotations(line);
    const isAnointOrRune = /^Allocates\s+/i.test(cleanLine) || /\{rune\}/i.test(line);

    if (game === 'poe1' && !isAnointOrRune) {
      if ((specialFlags.exarch || /\{exarch\}/i.test(line)) && !state.eldritchExarch) {
        const hit = matchSpecialImplicitPool(line, lineIndex, 'eldritch_exarch', consumedImplicits);
        if (hit) {
          for (const i of hit.companions) consumedImplicits.add(i);
          state.eldritchExarch = hit.active;
          continue;
        }
      }
      if ((specialFlags.eater || /\{eater\}/i.test(line)) && !state.eldritchEater) {
        const hit = matchSpecialImplicitPool(line, lineIndex, 'eldritch_eater', consumedImplicits);
        if (hit) {
          for (const i of hit.companions) consumedImplicits.add(i);
          state.eldritchEater = hit.active;
          continue;
        }
      }
      if ((specialFlags.synthesised || /\{synthesised\}/i.test(line)) && (state.synthesisedImplicits?.length ?? 0) < 3) {
        const hit = matchSpecialImplicitPool(line, lineIndex, 'synthesised', consumedImplicits);
        if (hit) {
          for (const i of hit.companions) consumedImplicits.add(i);
          state.synthesisedImplicits = [...(state.synthesisedImplicits ?? []), hit.active];
          continue;
        }
      }
    }

    const eligibleForCorrupted =
      !isAnointOrRune &&
      (!state.corruptedImplicit || !state.corruptedImplicit2) &&
      (game === 'poe2'
        ? hasExplicitPoe2Enchants
          ? /\{enchant\}/i.test(line) || poe2EnchantCleanSet.has(cleanLine)
          : Boolean(item.corrupted || item.doubleCorrupted)
        : Boolean(item.corrupted || item.doubleCorrupted) && !specialFlags.exarch && !specialFlags.eater && !specialFlags.synthesised);

    const match = eligibleForCorrupted
      ? matchItemModLineToCraftFamily(cleanLine, {
          game,
          slot: querySlot,
          baseEntry,
          kind: 'corrupted',
        })
      : null;
    const companions = match
      ? collectCompanionLines(
          item.implicits,
          match.tier.template,
          lineIndex,
          consumedImplicits,
        )
      : null;
    if (match && companions) {
      for (const i of companions) consumedImplicits.add(i);
      const active = buildActiveImplicit(match, companions);
      if (!state.corruptedImplicit) state.corruptedImplicit = active;
      else state.corruptedImplicit2 = active;
    } else {
      let preservedLine = line;
      // On PoE 1 jewellery with an active Catalyst, recover the unscaled base implicit value
      // so load -> save reproduces the exact scaled implicit without double-scaling.
      if (
        game === 'poe1' &&
        state.catalyst &&
        state.catalystQuality > 0 &&
        isCatalystSlot(slot, game, baseEntry, item.implicits)
      ) {
        const impTags = inferPoe1ImplicitCatalystTags(cleanLine);
        const impScale = getCatalystScaleForTags(impTags, state.catalyst, state.catalystQuality);
        if (impScale > 1) {
          for (const tmpl of baseImplicitTemplates) {
            const exact = findExactRoll(tmpl, cleanLine, impScale, 50);
            if (exact !== undefined) {
              preservedLine = interpolateAffixTemplate(tmpl, exact, 1);
              break;
            }
          }
        }
      }
      state.preservedImplicits.push(preservedLine);
    }
  }
  const groups = new Set<string>();
  const consumed = new Set<number>();
  const explicitLines = recoverExplicitLinesWithProvenance(item);
  const official = hasOfficialCraftModsLoaded(game);
  const magnitude = game === 'poe2' ? explicitResistanceMagnitude(explicitLines) : 0;
  const catalystScale = (family: CraftModFamily) =>
    (isCatalystSlot(slot, game, baseEntry, item.implicits) ? getCatalystScaleForTags(family.modTags, state.catalyst, state.catalystQuality) : 1)
    + resistanceScaleBonus(family.modTags, family.tiers[0]?.template ?? '', magnitude);
  const slotsFor = (family: CraftModFamily) =>
    family.kind === 'prefix' ? state.prefixes : state.suffixes;
  const canPlace = (family: CraftModFamily) => {
    if (family.kind === 'corrupted' || family.kind === 'implicit' || groups.has(family.group)) return false;
    const slots = slotsFor(family);
    return slots.includes(null) || slots.length < MAX_WORKBENCH_AFFIX_SLOTS;
  };

  const placeAffix = ({ family, tier, roll, indices }: Omit<EquippedAffixMatch, 'preference' | 'distance'>) => {
    const slots = slotsFor(family);
    let index = slots.indexOf(null);
    if (index < 0) {
      slots.push(null);
      index = slots.length - 1;
    }
    const affix = createActiveAffixFromFamily(family, family.tiers.indexOf(tier), roll);
    const normalizedTemplate = unwrapWrappedTemplate(tier.template);
    const original = indices.map((i) => stripModAnnotations(explicitLines[i]!)).join('\n');
    const preservedTags = preservedModTagsByLine[original];
    // Hybrid stats can roll independently. Keep the imported values until a tier is picked.
    slots[index] = {
      ...affix,
      tags: affix.tags.length > 0 ? affix.tags : (preservedTags ?? []),
      template:
        interpolateAffixTemplate(normalizedTemplate, roll, catalystScale(family)) === original
          ? tier.template : original,
      ...getModProvenance(explicitLines[indices[0]!]!),
    };
    for (const i of indices) consumed.add(i);
    groups.add(family.group);
  };

  type Candidate = { family: CraftModFamily; tier: CraftModTier; scale: number };
  const hybrids = new Map<string, Candidate[]>();
  const scaledSingles = new Map<string, Candidate[]>();
  for (const kind of ['prefix', 'suffix'] as const) {
    const families = official
      ? queryCraftModFamilies({ game, slot: querySlot, baseEntry, kind })
      : getFallbackFamiliesForSlot(querySlot, kind, baseEntry, item.baseName, game);
    for (const family of families) {
      const scale = catalystScale(family);
      for (const tier of family.tiers) {
        const lines = splitLogicalTemplateLines(tier.template);
        if (lines.length === 1 && scale === 1) continue;
        const candidates = lines.length > 1 ? hybrids : scaledSingles;
        for (const shape of new Set(lines.map((line) => numericModLine(line).shape))) {
          const candidate = { family, tier, scale };
          const existing = candidates.get(shape);
          if (existing) existing.push(candidate);
          else candidates.set(shape, [candidate]);
        }
      }
    }
  }

  const findBest = (candidates: readonly Candidate[], lineIndex: number) => {
    let best: EquippedAffixMatch | null = null;
    for (const { family, tier, scale } of candidates) {
      if (!canPlace(family)) continue;
      const match = matchEquippedTier(family, tier, explicitLines, lineIndex, consumed, scale);
      if (match && (!best || match.preference < best.preference ||
        (match.preference === best.preference && match.distance < best.distance))) {
        best = match;
      }
    }
    return best;
  };

  // Claim complete hybrids before their lines can be taken by matching single-stat families.
  for (const [lineIndex, line] of explicitLines.entries()) {
    if (consumed.has(lineIndex)) continue;
    const match = findBest(hybrids.get(numericModLine(line).shape) ?? [], lineIndex);
    if (match) placeAffix(match);
  }
  for (const [lineIndex, line] of explicitLines.entries()) {
    if (consumed.has(lineIndex)) continue;
    // The codec already applied catalyst quality. Recover a tier and roll that reproduce the
    // baked line exactly so the bench can apply that quality to the original, unscaled roll.
    const scaled = findBest(scaledSingles.get(numericModLine(line).shape) ?? [], lineIndex);
    if (scaled) {
      placeAffix(scaled);
      continue;
    }
    const provenance = getModProvenance(line);
    const side = provenance.forgemarkSide;
    const kind = side === 'S' ? 'suffix' : side === 'P' ? 'prefix' : undefined;
    const match = matchItemModLineToCraftFamily(line, { game, slot: querySlot, baseEntry, kind }) ??
      (!official ? matchFallbackLine(line, querySlot, game, baseEntry, item.baseName) : null);
    const normalizedMatchedTemplate = match ? unwrapWrappedTemplate(match.tier.template) : '';
    if (match && (!kind || match.family.kind === kind) && canPlace(match.family) && catalystScale(match.family) === 1 &&
      !normalizedMatchedTemplate.includes('\n') &&
      numericModLine(normalizedMatchedTemplate).shape === numericModLine(line).shape) {
      placeAffix({ ...match, indices: [lineIndex] });
    } else if (kind) {
      // Unrevealed marks have no catalog family, but still occupy the marked side.
      const slots = kind === 'suffix' ? state.suffixes : state.prefixes;
      const vacant = slots.indexOf(null);
      const index = vacant < 0 ? slots.length : vacant;
      if (index >= MAX_WORKBENCH_AFFIX_SLOTS) {
        state.preservedCustomExplicits.push(line);
        continue;
      }
      const template = stripModAnnotations(line);
      slots[index] = {
        defId: `custom:${kind}:${lineIndex}`, kind, template,
        tags: preservedModTagsByLine[template] ?? [], roll: 50, crafted: false, ...provenance,
      };
    } else {
      state.preservedCustomExplicits.push(line);
    }
  }
  return state;
}

export function buildCraftedRareItem(opts: {
  game?: GameId;
  id?: string;
  baseName: string;
  baseEntry?: BaseItemStatsEntry;
  slot: WorkbenchSlotId;
  rarity?: 'MAGIC' | 'RARE';
  quality: number;
  affixes: readonly ActiveWorkbenchAffix[];
  catalyst?: string;
  catalystQuality?: number;
  corruptedImplicit?: ActiveCorruptedImplicit | null;
  corruptedImplicit2?: ActiveCorruptedImplicit | null;
  eldritchExarch?: ActiveCorruptedImplicit | null;
  eldritchEater?: ActiveCorruptedImplicit | null;
  synthesisedImplicits?: readonly ActiveCorruptedImplicit[];
  influences?: readonly Poe1InfluenceId[];
  preservedImplicits?: readonly string[];
  preservedCustomExplicits?: readonly string[];
  preservedModTagsByLine?: Readonly<Record<string, readonly string[]>>;
  sockets?: string;
  socketCount?: number;
  jewelSocketCount?: number;
  filledSocketCount?: number;
  runes?: readonly string[];
  itemLevel?: number;
  baseTypeId?: string;
  corrupted?: boolean;
  doubleCorrupted?: boolean;
  sanctified?: boolean;
  selectedImplicitVariant?: number;
  implicitSkillLevel?: number;
  importedWeaponStats?: Item['weaponStats'];
  importedArmourStats?: Item['armourStats'];
  importedLocalStatsPrecomputed?: boolean;
  importedLocalState?: ImportedLocalStatSnapshot;
}): CraftedCoreItem {
  const isMagicOnly = isMagicOnlyWorkbenchSlot(opts.slot, opts.baseEntry);
  const rarity: 'MAGIC' | 'RARE' = isMagicOnly ? 'MAGIC' : (opts.rarity ?? 'RARE');
  const affixCap = rarity === 'MAGIC' ? 1 : MAX_WORKBENCH_AFFIX_SLOTS;
  const prefixes = opts.affixes.filter((a) => a.kind === 'prefix').slice(0, affixCap);
  const suffixes = opts.affixes.filter((a) => a.kind === 'suffix').slice(0, affixCap);
  const ordered = [...prefixes, ...suffixes];

  const game = opts.game ?? (ordered.some(a => a.pool === 'alloy') ||
    POE2_WORKBENCH_CATALYSTS.some(c => c.id && c.id === canonicalizePoe2Catalyst(opts.catalyst ?? '')) ? 'poe2' : 'poe1');

  const baseImplicitVariants = extractBaseImplicitVariants(opts.baseEntry?.implicit);
  const activeDefaultImplicits = extractBaseImplicitDisplayLines(opts.baseEntry?.implicit).lines;
  const allBaseImplicitTemplates = splitBaseImplicitLines(opts.baseEntry?.implicit
    ? unwrapWrappedTemplate(opts.baseEntry.implicit.replace(/\\n/g, '\n')) : undefined)
    .map(stripBaseImplicitAnnotations)
    .filter(Boolean);

  let implicits: string[];
  if (baseImplicitVariants.variants.length > 0) {
    const variantBaseLines = [
      ...baseImplicitVariants.staticLines,
      resolveImplicitVariantLine(
        baseImplicitVariants.variants.find((option) => option.variantIndex === opts.selectedImplicitVariant) ??
          baseImplicitVariants.variants[0]!,
        opts.implicitSkillLevel,
      ),
    ];
    const extraPreserved = (opts.preservedImplicits ?? []).filter((line) => {
      const clean = stripModAnnotations(line);
      if (!clean || /^Grants Skill:/i.test(clean)) return false;
      return !baseImplicitVariants.staticLines.some(
        (st) =>
          st.toLowerCase() === clean.toLowerCase() ||
          Array.from({ length: 101 }, (_, r) => interpolateAffixTemplate(st, r).toLowerCase()).includes(clean.toLowerCase()),
      );
    });
    implicits = [...variantBaseLines, ...extraPreserved];
  } else {
    implicits = [...(opts.preservedImplicits ?? activeDefaultImplicits)];
  }
  implicits = implicits.map(line => line.replace(
    /^(Grants Skill:\s*Level\s*)\((\d+)\s*-\s*(\d+)\)/i,
    (_match, prefix: string, min: string, max: string) =>
      `${prefix}${Math.max(Number(min), Math.min(Number(max), Math.round(opts.implicitSkillLevel ?? 20)))}`,
  ));

  const stripNativeBaseImplicits = (lines: readonly string[]): string[] =>
    lines.filter(
      (line) =>
        /^Grants Skill:/i.test(stripModAnnotations(line)) ||
        !allBaseImplicitTemplates.some(
          (template) =>
            template === line ||
            template === stripModAnnotations(line) ||
            Array.from({ length: 101 }, (_, roll) =>
              interpolateAffixTemplate(template, roll),
            ).includes(stripModAnnotations(line)),
        ),
    );

  const activeExarch = game === 'poe1' ? (opts.eldritchExarch ?? null) : null;
  const activeEater = game === 'poe1' ? (opts.eldritchEater ?? null) : null;
  const activeSynth =
    game === 'poe1' && !activeExarch && !activeEater
      ? (opts.synthesisedImplicits ?? []).slice(0, 3)
      : [];
  const activeCorruptedImplicits =
    game === 'poe1' && (activeExarch || activeEater || activeSynth.length > 0)
      ? []
      : [opts.corruptedImplicit, opts.corruptedImplicit2].filter(
          (c): c is ActiveCorruptedImplicit => Boolean(c),
        );

  const poe2CorruptedLines: string[] = [];
  const implicitCatalystTagsByIndex = new Map<number, readonly string[]>();

  if (activeExarch || activeEater) {
    implicits = stripNativeBaseImplicits(implicits);
    for (const eldritch of [activeExarch, activeEater]) {
      if (!eldritch) continue;
      for (const line of interpolateAffixTemplate(unwrapWrappedTemplate(eldritch.template), eldritch.roll).split(/\r?\n/).filter(Boolean)) {
        implicits.push(line);
      }
    }
  } else if (activeSynth.length > 0) {
    implicits = stripNativeBaseImplicits(implicits);
    for (const synth of activeSynth) {
      for (const line of interpolateAffixTemplate(unwrapWrappedTemplate(synth.template), synth.roll).split(/\r?\n/).filter(Boolean)) {
        implicitCatalystTagsByIndex.set(implicits.length, synth.tags);
        implicits.push(line);
      }
    }
  } else if (activeCorruptedImplicits.length > 0) {
    const renderedCorrupted = activeCorruptedImplicits.flatMap((ci) =>
      interpolateAffixTemplate(unwrapWrappedTemplate(ci.template), ci.roll)
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => ({ line, tags: ci.tags })),
    );
    if (game === 'poe2') {
      // PoE 2 Vaal corruption preserves native base implicits and appends corrupted enchants with `{enchant}`.
      for (const { line } of renderedCorrupted) {
        const clean = stripModAnnotations(line);
        if (!clean) continue;
        implicits.push(line.startsWith('{enchant}') ? line : `{enchant}${clean}`);
        poe2CorruptedLines.push(clean);
      }
    } else {
      // PoE 1 Vaal corruption replaces native base implicits (keeping Grants Skill / non-base enchants).
      implicits = stripNativeBaseImplicits(implicits);
      for (const { line, tags } of renderedCorrupted) {
        implicitCatalystTagsByIndex.set(implicits.length, tags);
        implicits.push(line);
      }
    }
  }

  const custom = (opts.preservedCustomExplicits ?? []).flatMap(line => line.split('\n'));
  const unscaled = [...ordered.map(a => serializeWorkbenchAffix(a)), ...custom];
  const cap = workbenchCatalystCap(game, implicits, unscaled);
  const activeCatalyst = isCatalystSlot(opts.slot, game, opts.baseEntry, implicits) ? opts.catalyst ?? '' : '';
  const activeCatQual = activeCatalyst ? Math.max(0, Math.min(cap, Math.round(opts.catalystQuality ?? 0))) : 0;
  const magnitude = game === 'poe2' ? explicitResistanceMagnitude(unscaled) : 0;

  // PoE 1 jewellery catalysts scale matching jewellery implicits as well as explicits.
  if (game === 'poe1' && activeCatalyst && activeCatQual > 0) {
    implicits = implicits.map((line, idx) => {
      const extraTags = implicitCatalystTagsByIndex.get(idx) ?? [];
      const tags = [...new Set([...inferPoe1ImplicitCatalystTags(line), ...extraTags])];
      const impScale = getCatalystScaleForTags(tags, activeCatalyst, activeCatQual);
      if (impScale <= 1) return line;
      return interpolateAffixTemplate(unwrapWrappedTemplate(line), 50, impScale);
    });
  }

  const explicitRows: Array<{ raw: string; tags: string[] }> = [];
  for (const affix of ordered) {
    const lines = serializeWorkbenchAffix(affix, activeCatalyst, activeCatQual, magnitude).split('\n');
    for (const raw of lines) {
      const clean = stripModAnnotations(raw);
      const tags = affix.tags.length > 0 ? [...affix.tags] : [...(opts.preservedModTagsByLine?.[clean] ?? [])];
      explicitRows.push({ raw, tags });
    }
  }
  for (const raw of custom) {
    const clean = stripModAnnotations(raw);
    const tags = [...(opts.preservedModTagsByLine?.[clean] ?? [])];
    explicitRows.push({ raw, tags });
  }
  const explicits = explicitRows.map((row) => row.raw);

  const qualityCap = workbenchQualityCap(game, implicits, explicits);
  const clampedQuality = Math.max(0, Math.min(qualityCap, Math.round(opts.quality)));
  const usesImportedWeapon = Boolean(!opts.baseEntry?.weapon && opts.importedWeaponStats);
  const usesImportedArmour = Boolean(!opts.baseEntry?.armour && opts.importedArmourStats);
  const usesImportedStats = usesImportedWeapon || usesImportedArmour;
  const importedLocalEdited = Boolean(
    usesImportedStats &&
    opts.importedLocalStatsPrecomputed &&
    opts.importedLocalState &&
    (clampedQuality !== opts.importedLocalState.quality ||
      JSON.stringify(
        collectLocalStatLines(
          implicits,
          explicits,
          usesImportedWeapon ? 'weapon' : 'armour',
          opts.importedLocalState.game,
        ),
      ) !== opts.importedLocalState.signature),
  );

  const hasPreservedModTags = Boolean(opts.preservedModTagsByLine && Object.keys(opts.preservedModTagsByLine).length > 0);
  const shouldEmitPoe2ModLines =
    game === 'poe2' && (poe2CorruptedLines.length > 0 || Boolean(activeCatalyst) || magnitude > 0);
  const hasSourceFlags = explicits.some(line => /\{(?:veiled|bloodforged|forgemark(?:side)?:[^}]+)\}/i.test(line));
  let modLines: ItemModLine[] | undefined;
  if (shouldEmitPoe2ModLines || hasPreservedModTags || hasSourceFlags) {
    modLines = [];
    if (game === 'poe2' && poe2CorruptedLines.length > 0) {
      for (const line of poe2CorruptedLines) {
        modLines.push({ line, bucket: 'enchant' });
      }
    }
    for (const row of explicitRows) {
      const clean = stripModAnnotations(row.raw);
      const prov = getModProvenance(row.raw);
      modLines.push({
        line: clean,
        bucket: 'explicit',
        ...prov,
        ...(row.tags.length > 0 ? { modTags: row.tags } : {}),
        ...(activeCatalyst || magnitude > 0 ? { unscalable: true } : {}),
      });
    }
  }

  const isDoubleCorrupted = Boolean(opts.doubleCorrupted || (game === 'poe2' && activeCorruptedImplicits.length >= 2));
  const isCorrupted = Boolean(activeCorruptedImplicits.length > 0 || opts.corrupted || isDoubleCorrupted);
  const isSanctified = Boolean(opts.sanctified);
  const resolvedBaseTypeId = opts.baseTypeId ?? opts.baseEntry?.baseTypeId;
  const resolvedSlotType: Item['slotType'] =
    isJewelWorkbenchSlot(opts.slot) || opts.baseEntry?.itemType === 'Jewel'
      ? 'Any'
      : (opts.slot as EquipmentSlotId);

  const built: CraftedCoreItem = {
    id: opts.id ?? `craft_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: `Crafted ${opts.baseName}`,
    baseName: opts.baseName,
    ...(resolvedBaseTypeId ? { baseTypeId: resolvedBaseTypeId } : {}),
    rarity,
    slotType: resolvedSlotType,
    quality: clampedQuality,
    ...(activeCatalyst ? {
      catalyst: activeCatalyst, catalystQuality: activeCatQual,
    } : {}),
    ...(modLines ? { modLines } : {}),
    ...(poe2CorruptedLines.length > 0 ? { corruptedImplicits: poe2CorruptedLines } : {}),
    weaponStats: opts.baseEntry?.weapon ??
      (importedLocalEdited ? opts.importedLocalState?.unscaledWeaponStats : undefined) ??
      opts.importedWeaponStats,
    armourStats: opts.baseEntry?.armour ??
      (importedLocalEdited ? opts.importedLocalState?.unscaledArmourStats : undefined) ??
      opts.importedArmourStats,
    implicits,
    explicits,
    ...(isCorrupted ? { corrupted: true } : {}),
    ...(isDoubleCorrupted ? { doubleCorrupted: true } : {}),
    ...(isSanctified ? { sanctified: true } : {}),
    ...(opts.sockets !== undefined ? { sockets: opts.sockets } : {}),
    ...(opts.socketCount !== undefined ? { socketCount: opts.socketCount } : {}),
    ...(opts.jewelSocketCount !== undefined ? { jewelSocketCount: opts.jewelSocketCount } : {}),
    ...(opts.filledSocketCount !== undefined ? { filledSocketCount: opts.filledSocketCount } : {}),
    ...(opts.runes !== undefined ? { runes: [...opts.runes] } : {}),
    ...(opts.itemLevel !== undefined ? { itemLevel: opts.itemLevel } : {}),
    // Imported headers may already include quality and local affixes. Keep them bit-exact while
    // local mods/quality are unchanged, and switch to recovered unscaled base stats when edited.
    localStatsPrecomputed: usesImportedStats
      ? (importedLocalEdited ? false : opts.importedLocalStatsPrecomputed)
      : false,
  };

  const activePoe1Influences =
    game === 'poe1' && !activeExarch && !activeEater && activeSynth.length === 0
      ? (opts.influences ?? []).slice(0, 2)
      : [];
  if (
    game === 'poe1' &&
    (activePoe1Influences.length > 0 || Boolean(activeExarch) || Boolean(activeEater) || activeSynth.length > 0)
  ) {
    built.rawText = appendPoe1InfluenceHeaders(
      formatItemToPobText(built, 'poe1'),
      activePoe1Influences,
      {
        exarch: Boolean(activeExarch),
        eater: Boolean(activeEater),
        synthesised: activeSynth.length > 0,
      },
    );
  }

  if (hasSourceFlags && !built.rawText) built.rawText = formatItemToPobText(built, game);
  return built;
}
