import type {
  Build,
  EquipmentSlotId,
  GameId,
  GemDefinition,
  GemInstance,
  Item,
  ItemGrantedSkillRef,
  ItemRarity,
  SkillGroup,
  SkippedGemDiagnostic,
  WeaponSetId,
} from '@webpob/core';
import { getWeaponSetForSlot, isPoe2SquireSlot, isShieldItemType, isSlotActiveForWeaponSet, POE2_PROSPERO_COIN_SLOTS, type Poe2SquireSlotId } from '@webpob/core';
import {
  createDefaultConfig,
  findGemByName,
  getGemById,
  getBaseItemStats,
  getBaseNameByTypeId,
  getClassesForGame,
  getItemModById,
  getImplicitModById,
  getCraftModsForGame,
  getGemsForGame,
  getTreeForGame,
  inferPassiveVariantEffects,
  lookupUniqueNameEnFromZh,
  promoteExplicitPassiveVariantNodes,
  resolveBaseItemName,
  resolveCanonicalPassiveNodeId,
  resolveCharacterDefaultEnemyConfig,
  resolvePoe2RuneNameToEn,
} from '@webpob/data';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En, toSimplifiedZh, UNSCALABLE_VALUE_SUFFIX } from '@webpob/i18n';
import { importedPoe2Overrides } from './poe2/timelessConquest.js';
import { buildItemViaCanonicalPipeline } from './canonicalItemBuilder.js';
import { itemGrantKey, poe2ItemEffect } from './poe2/itemSkillEffects.js';
import { parseMasteryEffectsAttr } from './pobXmlHelpers.js';
import { getCatalystTags, parseCatalystQualityProperty } from './itemParser.js';
import {
  inferClassAndAscendancyFromNodes,
  isDisconnectedWrongStartNode,
  matchPassiveVariantEffect,
  parseBrokenBossFaces,
  questOverrideExplicitStats,
  questOverrideFallbackStats,
  POE2_CLASS_ZH_ALIASES,
  POE2_V1_JEWEL_SLOTS,
} from './poe2/exportMetadata.js';

export interface GggCharacterPayload {
  name?: string;
  class?: string;
  level?: number;
  league?: string;
}

export type GggRawModEntry =
  | string
  | {
      description?: unknown;
      text?: unknown;
      mod?: unknown;
      value?: unknown;
      mods?: unknown;
      stats?: unknown;
      values?: unknown;
      flags?: Record<string, unknown>;
    };

export interface GggRawSocket {
  group?: number;
  attr?: string;
  sColour?: string;
  type?: string;
}

export interface GggRawProperty {
  name?: string;
  values?: Array<[string | number, number?]>;
}

export interface GggRawItem {
  id?: string | number;
  gemId?: string;
  skillId?: string;
  name?: string;
  typeLine?: string;
  baseType?: string;
  baseTypeId?: string;
  inventoryId?: string;
  frameType?: number;
  x?: number;
  ilvl?: number;
  support?: boolean;
  abyssJewel?: boolean;
  corrupted?: boolean | number | string;
  is_corrupted?: boolean | number | string;
  isCorrupted?: boolean | number | string;
  doubleCorrupted?: boolean | number | string;
  twiceCorrupted?: boolean | number | string;
  sanctified?: boolean | number | string;
  is_sanctified?: boolean | number | string;
  isSanctified?: boolean | number | string;
  mirrored?: boolean | number | string;
  duplicated?: boolean | number | string;
  is_mirrored?: boolean | number | string;
  sockets?: GggRawSocket[];
  mods?: unknown;
  implicitMods?: unknown;
  explicitMods?: unknown;
  craftedMods?: unknown;
  enchantMods?: unknown;
  runeMods?: unknown;
  fracturedMods?: unknown;
  desecratedMods?: unknown;
  utilityMods?: unknown;
  scourgeMods?: unknown;
  crucibleMods?: unknown;
  mutatedMods?: unknown;
  corruptedMods?: unknown;
  requirements?: GggRawProperty[];
  weaponRequirements?: GggRawProperty[];
  properties?: GggRawProperty[];
  grantedSkills?: Array<(GggRawProperty & { skillId?: string; level?: number }) | string>;
  socketedItems?: GggRawItem[];
}

export interface GggPassiveSkillsResponse {
  hashes?: Array<number | string>;
  hashes_ex?: Array<number | string>;
  mastery_effects?: Record<string, number>;
  quest_stats?: string[];
  skill_overrides?: Record<string, {
    id?: string | number; name?: string; grantedSkill?: string; grantedStrength?: number; grantedDexterity?: number;
    grantedIntelligence?: number; stats?: string[];
  }>;
  items?: GggRawItem[];
  jewel_data?: Record<string, unknown>;
}

interface GggOAuthPassives extends GggPassiveSkillsResponse {
  specialisations?: { set1?: Array<number | string>; set2?: Array<number | string>; set3?: Array<number | string> };
}

interface GggOAuthCharacter extends GggCharacterPayload {
  passives?: GggOAuthPassives;
  equipment?: GggRawItem[];
  jewels?: GggRawItem[];
  skills?: GggRawItem[];
}

interface GggOAuthResponse {
  character: GggOAuthCharacter;
}

export interface GggItemsResponse {
  character?: GggCharacterPayload;
  items?: GggRawItem[];
}

// PoE XML supports numbered limb slots even though the shared slot union omits them.
export const POE2_LIMB_INVENTORY_TO_SLOT = {
  IncursionArmRight: 'Arm 1',
  IncursionArmLeft: 'Arm 2',
  IncursionLegRight: 'Leg 1',
  IncursionLegLeft: 'Leg 2',
  'Arm 1': 'Arm 1',
  'Arm 2': 'Arm 2',
  'Leg 1': 'Leg 1',
  'Leg 2': 'Leg 2',
} as unknown as Readonly<Partial<Record<string, EquipmentSlotId>>>;

const INVENTORY_TO_SLOT: Record<string, EquipmentSlotId> = {
  Weapon: 'Weapon 1',
  Offhand: 'Weapon 2',
  Weapon2: 'Weapon 1 Swap',
  Offhand2: 'Weapon 2 Swap',
  Weapon3: 'Weapon 1 Set 3',
  Offhand3: 'Weapon 2 Set 3',
  Helm: 'Helmet',
  BodyArmour: 'Body Armour',
  Gloves: 'Gloves',
  Boots: 'Boots',
  Amulet: 'Amulet',
  Ring: 'Ring 1',
  Ring2: 'Ring 2',
  Ring3: 'Ring 3',
  AssassinCoin1: "Prospero's Coin 1",
  AssassinCoin2: "Prospero's Coin 2",
  Belt: 'Belt',
  BrequelGrafts: 'Graft 1',
  BrequelGrafts2: 'Graft 2',
  Graft: 'Graft 1',
  Graft1: 'Graft 1',
  Graft2: 'Graft 2',
  IncursionArm: 'Arm',
  IncursionLeg: 'Leg',
  Arm: 'Arm',
  Leg: 'Leg',
  Head: 'Head',
  Body: 'Body',
  Chakra: 'Chakra' as EquipmentSlotId,
  Charm1: 'Charm 1',
  Charm2: 'Charm 2',
  Charm3: 'Charm 3',
  Charm4: 'Charm 4',
  Charm5: 'Charm 5',
  Charm6: 'Charm 6',
};

// Matches upstream PathOfBuilding-PoE2 TreeData/1_0/tree.lua `jewelSlots[1..68]` (0-indexed `item.x`).
const POE2_JEWEL_SLOTS = POE2_V1_JEWEL_SLOTS;

function mapFrameTypeToRarity(frameType?: number): ItemRarity {
  switch (frameType) {
    case 1:
    case 12:
      return 'MAGIC';
    case 2:
    case 13:
      return 'RARE';
    case 3:
    case 9:
    case 10:
    case 14:
      return 'UNIQUE';
    default:
      return 'NORMAL';
  }
}

function extractNumericProp(
  props: GggRawItem['properties'] | undefined,
  propNames: string | readonly string[],
  fallback = 0,
): number {
  if (!Array.isArray(props)) return fallback;
  const targets = (Array.isArray(propNames) ? propNames : [propNames]).map((name) =>
    toSimplifiedZh(name).toLowerCase(),
  );
  const found = props.find((p) => {
    if (typeof p?.name !== 'string') return false;
    const name = toSimplifiedZh(cleanGggName(p.name));
    return targets.includes(name.toLowerCase());
  });
  const raw =
    Array.isArray(found?.values) && Array.isArray(found.values[0])
      ? found.values[0][0]
      : undefined;
  if (raw === undefined || raw === null) return fallback;
  const m = String(raw).match(/(\d+)/);
  return m ? Number(m[1]) : fallback;
}

function cleanGggName(str: unknown): string {
  if (typeof str === 'string') {
    return str
      .replace(/<<[^>]+>>/g, '')
      .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
      .replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1')
      .trim();
  }
  if (typeof str === 'number' && Number.isFinite(str)) return String(str);
  return '';
}

function splitCleanModLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/<<[^>]+>>/g, '').replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1').trim())
    .filter(Boolean);
}

function isTruthyFlag(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0;
  if (typeof value === 'string') {
    return /^(?:true|1|yes|corrupted|twice corrupted|sanctified|mirrored|已腐化|双重腐化|雙重腐化|已圣化|已聖化|已复制|已複製)$/i.test(
      value.trim(),
    );
  }
  return false;
}

type ModBucketKey =
  | 'enchantMods'
  | 'runeMods'
  | 'implicitMods'
  | 'fracturedMods'
  | 'desecratedMods'
  | 'mutatedMods'
  | 'explicitMods'
  | 'craftedMods';

interface BucketedGggMods {
  enchantMods: string[];
  runeMods: string[];
  implicitMods: string[];
  fracturedMods: string[];
  desecratedMods: string[];
  mutatedMods: string[];
  explicitMods: string[];
  craftedMods: string[];
  corrupted: boolean;
}

function createEmptyBucketedMods(): BucketedGggMods {
  return {
    enchantMods: [],
    runeMods: [],
    implicitMods: [],
    fracturedMods: [],
    desecratedMods: [],
    mutatedMods: [],
    explicitMods: [],
    craftedMods: [],
    corrupted: false,
  };
}

function normalizeGggModLine(rawLine: string, game: GameId): string {
  const cleaned = rawLine
    .replace(/<<[^>]+>>/g, '')
    .replace(/<[a-z_]+>\{([^}]+)\}/gi, '$1')
    .trim();
  if (!cleaned) return '';
  if (game === 'poe2') {
    // Item parsing simplifies Traditional Chinese, which can lose the catalog spelling of a skill.
    const grant = parseGggGrantedSkill(cleaned, 'modifier');
    if (grant) {
      const gem = findGggGem(game, grant.name);
      const effect = poe2ItemEffect(grant.name);
      const name = effect?.name ?? (gem?.uniqueTriggered && /\p{Script=Han}/u.test(cleaned) ? gem.name.en : undefined);
      if (name) {
        const level = grant.level === undefined ? '' : `Level ${grant.level} `;
        return `Grants Skill: ${level}${name}`;
      }
    }
    const tagged = UNSCALABLE_VALUE_SUFFIX.test(cleaned) ? '{unscalable}' + cleaned : cleaned;
    const normalized = normalizeStatLineToPoe2En(tagged, { target: 'import', item: true });
    return normalized.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1').trim();
  }
  return normalizeStatLineToEn(cleaned.replace(/\[(?:[^|\]]+\|)?([^\]]+)\]/g, '$1').trim(), 'poe1').trim();
}

function collectFlaggedMods(
  input: unknown,
  defaultBucket: ModBucketKey,
  out: BucketedGggMods,
  game: GameId,
  depth = 0,
): void {
  if (depth > 4 || input === null || input === undefined) return;
  if (typeof input === 'string') {
    for (const line of splitCleanModLines(input)) {
      const normalized = normalizeGggModLine(line, game);
      if (normalized) out[defaultBucket].push(normalized);
    }
    return;
  }
  if (Array.isArray(input)) {
    for (const entry of input) {
      collectFlaggedMods(entry, defaultBucket, out, game, depth + 1);
    }
    return;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const flags = isRecord(obj.flags) ? obj.flags : undefined;
    let targetBucket: ModBucketKey = defaultBucket;
    let extraPrefix = '';
    if (flags) {
      if (isTruthyFlag(flags.corrupted) || isTruthyFlag(flags.is_corrupted)) {
        out.corrupted = true;
      }
      if (isTruthyFlag(flags.enchant)) targetBucket = 'enchantMods';
      else if (isTruthyFlag(flags.rune)) targetBucket = 'runeMods';
      else if (isTruthyFlag(flags.fractured)) targetBucket = 'fracturedMods';
      else if (isTruthyFlag(flags.desecrated)) targetBucket = 'desecratedMods';
      else if (isTruthyFlag(flags.mutated)) targetBucket = 'mutatedMods';
      else if (isTruthyFlag(flags.crafted)) targetBucket = 'craftedMods';
      if (isTruthyFlag(flags.unscalable)) extraPrefix += '{unscalable}';
      if (isTruthyFlag(flags.bonded)) extraPrefix += '{bonded}';
    }
    for (const key of ['description', 'text', 'mod', 'value'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        for (const line of splitCleanModLines(candidate)) {
          const normalized = normalizeGggModLine(line, game);
          if (normalized) out[targetBucket].push(`${extraPrefix}${normalized}`);
        }
        return;
      }
    }
    for (const key of ['mods', 'stats', 'values'] as const) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) {
        collectFlaggedMods(candidate, targetBucket, out, game, depth + 1);
        return;
      }
    }
  }
}

function isGggSocketedJewel(si: GggRawItem): boolean {
  if (si.abyssJewel === true) return true;
  const base = cleanGggName(si.baseType || si.typeLine || si.name);
  const simpleBase = toSimplifiedZh(base);
  const propNames = (si.properties ?? []).map((p) => toSimplifiedZh(cleanGggName(p.name))).join(' ');
  if (/珠宝|\bJewel\b/i.test(propNames)) return true;
  if (
    /^(?:宝钻|红玉|翡翠|翠绿|蓝玉|钻石|蓝宝石|绿宝石|红宝石|失落的(?:宝钻|红玉|翡翠|翠绿|蓝玉)|永恒珠宝|Time-Lost(?:\s+(?:Ruby|Emerald|Sapphire|Diamond))?|Timeless(?:\s+Jewel)?|Ruby|Emerald|Sapphire|Diamond)(?:\s+Jewel)?$/i.test(
      simpleBase,
    )
  ) {
    return true;
  }
  return /珠宝|\bJewel\b/i.test(simpleBase);
}

function isGggSocketedSkillGem(si: GggRawItem, game: GameId): boolean {
  if (si.support === true || si.frameType === 4) return true;
  if (isGggSocketedJewel(si)) return false;
  const base = cleanGggName(si.baseType || si.typeLine || si.name);
  if (!base) return false;
  const simple = toSimplifiedZh(base);
  if (/\b(?:Skill|Support|Spirit)\s+Gem\b|技能宝石|辅助宝石|精魂宝石/i.test(simple)) return true;
  if (game === 'poe2') {
    const isKnownAugment =
      /\b(?:Rune|Idol|Soul Core|Talisman|Eye)\b|符文|雕像|神像|灵魂核心|灵魂之核|魔符/i.test(simple) ||
      resolvePoe2RuneNameToEn(base) !== base;
    if (isKnownAugment) return false;
    const hasMods = Boolean(
      extractModStrings(si.implicitMods).length ||
        extractModStrings(si.explicitMods).length ||
        extractModStrings(si.runeMods).length ||
        extractModStrings(si.enchantMods).length ||
        extractModStrings(si.fracturedMods).length ||
        extractModStrings(si.desecratedMods).length ||
        extractModStrings(si.mutatedMods).length ||
        extractModStrings(si.craftedMods).length,
    );
    if (!hasMods && findGemByName('poe2', base)) return true;
    return false;
  }
  return true;
}

function parseGggSockets(
  rawSockets: GggRawSocket[] | undefined,
  game: GameId,
): { sockets?: string; socketCount?: number; jewelSocketCount?: number } {
  if (!Array.isArray(rawSockets) || rawSockets.length === 0) return {};
  if (game === 'poe2') {
    const tokens: string[] = [];
    let runeSocketCount = 0;
    let jewelSocketCount = 0;
    for (const s of rawSockets) {
      const kind = `${s?.type ?? ''} ${s?.sColour ?? ''}`.trim();
      if (/^(?:j|jewel|abyss|a)$/i.test(kind) || /\bjewel\b/i.test(kind)) {
        tokens.push('J');
        jewelSocketCount++;
      } else {
        tokens.push('S');
        runeSocketCount++;
      }
    }
    return {
      sockets: tokens.join(' '),
      ...(runeSocketCount > 0 ? { socketCount: runeSocketCount } : {}),
      ...(jewelSocketCount > 0 ? { jewelSocketCount } : {}),
    };
  }
  const groups = new Map<number, string[]>();
  let fallbackGroup = 0;
  for (const s of rawSockets) {
    const group = typeof s?.group === 'number' && Number.isFinite(s.group) ? s.group : fallbackGroup++;
    const colour = (s?.sColour || s?.attr || 'W').trim().toUpperCase();
    const token = /^[RGBWAD]|DV$/i.test(colour) ? (colour === 'DV' ? 'DV' : colour[0]!) : 'W';
    const list = groups.get(group) ?? [];
    list.push(token);
    groups.set(group, list);
  }
  const sockets = [...groups.values()].map((list) => list.join('-')).join(' ');
  return {
    ...(sockets ? { sockets, socketCount: rawSockets.length } : {}),
  };
}

function findGggGem(game: GameId, name: string): GemDefinition | undefined {
  return findGemByName(game, name) ?? findGemByName(game, toSimplifiedZh(name));
}

function parseGggGrantedSkill(rawText: string, source: 'value' | 'modifier') {
  const text = cleanGggName(rawText);
  // Structured grant values can omit the prefix. Ordinary modifiers must explicitly grant a skill.
  const grant = text.match(/^(?:Grants\s+Skill\b|获得技能|獲得技能|赋予技能|賦予技能)\s*[:：]?\s*(.+)$/i)?.[1] ??
    text.match(/^Grants\s+(Level\s+\d+\s+.+)\s+Skill$/i)?.[1] ??
    (source === 'value' ? text : undefined);
  if (!grant) return undefined;
  const mLvl = grant.match(/^(?:Level|等级|等級)\s*(\d+)\s+(.+)$/i);
  const level = mLvl?.[1] ? Number(mLvl[1]) : undefined;
  const name = (mLvl?.[2] ?? grant).replace(/\s*(?:Skill|技能)$/i, '').trim();
  return name ? { name, level } : undefined;
}

function extractGggGrantedSkills(raw: GggRawItem, game: GameId): ItemGrantedSkillRef[] {
  const out: ItemGrantedSkillRef[] = [];
  const seen = new Set<string>();
  const pushFromText = (rawText: string, level?: number, skillId?: string) => {
    const grant = parseGggGrantedSkill(rawText, 'value');
    if (!grant) return;
    const effect = game === 'poe2' ? poe2ItemEffect(grant.name) : undefined;
    const name = effect?.name ?? findGggGem(game, grant.name)?.name.en ?? grant.name;
    const grantLevel = Math.max(1, Math.min(40, grant.level ?? level ?? 20));
    const key = game === 'poe2' ? itemGrantKey(name, grantLevel) : name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name, ...(skillId ? { skillId } : {}), level: grantLevel });
  };
  for (const entry of Array.isArray(raw.grantedSkills) ? raw.grantedSkills : []) {
    if (typeof entry === 'string') {
      pushFromText(entry);
    } else if (isRecord(entry)) {
      const level = typeof entry.level === 'number' && Number.isFinite(entry.level) ? entry.level : undefined;
      const skillId = game === 'poe2' ? cleanGggName(entry.skillId) : undefined;
      const effect = poe2ItemEffect(skillId);
      if (Array.isArray(entry.values) && entry.values.length > 0) {
        for (const pair of entry.values) {
          if (Array.isArray(pair) && pair[0] !== undefined) pushFromText(String(pair[0]), level, skillId);
        }
      } else if (effect) {
        pushFromText(effect.name, level);
      } else if (typeof entry.name === 'string') {
        pushFromText(entry.name, level, skillId);
      }
    }
  }
  for (const prop of Array.isArray(raw.properties) ? raw.properties : []) {
    const pName = toSimplifiedZh(cleanGggName(prop?.name));
    if (!/^(?:Grants Skill|获得技能|赋予技能)$/i.test(pName)) continue;
    for (const pair of prop.values ?? []) {
      if (Array.isArray(pair) && pair[0] !== undefined) pushFromText(String(pair[0]));
    }
  }
  return out;
}

/**
 * Safely normalizes any GGG / Tencent CN mod field (`explicitMods`, `implicitMods`, etc.)
 * into clean `string[]` lines. Handles plain strings, arrays, nested arrays, and structured
 * Tencent/WeGame objects (`{ description }`, `{ text }`, `{ mod }`, `{ value }`, `{ values }`,
 * `{ mods }`, `{ stats }`), while dropping numbers, nulls, booleans, and unparseable objects.
 */
export function extractModStrings(input: unknown, depth = 0): string[] {
  if (depth > 4 || input === null || input === undefined) return [];
  if (typeof input === 'string') {
    return splitCleanModLines(input);
  }
  if (Array.isArray(input)) {
    const out: string[] = [];
    for (const entry of input) {
      out.push(...extractModStrings(entry, depth + 1));
    }
    return out;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['description', 'text', 'mod', 'value'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return splitCleanModLines(candidate);
      }
    }
    for (const key of ['mods', 'stats', 'values'] as const) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) {
        return extractModStrings(candidate, depth + 1);
      }
    }
  }
  return [];
}

// Both character APIs may expose the PoB display name or a compact inventory ID.
export function resolveSquireInventorySlot(id?: string | null): Poe2SquireSlotId | undefined {
  switch (id?.replace(/[\s_-]/g, '').toLowerCase()) {
    case 'squireweapon': case 'squireweapon1': case 'squiremainhand': return 'Squire Weapon 1';
    case 'squireweapon2': case 'squireoffhand': return 'Squire Weapon 2';
    case 'squirehelm': case 'squirehelmet': return 'Squire Helmet';
    case 'squirebodyarmour': case 'squirebodyarmor': return 'Squire Body Armour';
    case 'squiregloves': return 'Squire Gloves';
    case 'squireboots': return 'Squire Boots';
  }
}

/** Retain gear in future equipment slots, without importing ordinary inventory contents. */
export function isUnmappedPoe2Equipment(id: string | null | undefined, item: Pick<Item, 'baseName' | 'weaponStats' | 'armourStats'>): boolean {
  if (!id?.trim() || /inventory|stash|backpack|jewel|flask|charm|socket|rucksack|cursor/i.test(id)) return false;
  const base = getBaseItemStats(item.baseName, 0, 'poe2');
  return Boolean(item.weaponStats || item.armourStats || base?.weapon || base?.armour ||
    isShieldItemType(base?.itemType) || /^(?:Helmet|Body Armour|Boots|Gloves|Focus|Sceptre|Staff|Wand)$/.test(base?.itemType ?? '') ||
    /\b(?:Quarterstaff|Sword|Axe|Mace|Spear|Dagger|Claw|Flail|Bow|Crossbow|Sceptre|Staff|Wand|Helmet|Gloves|Boots|Shield|Buckler|Targe|Body Armour)$/i.test(item.baseName));
}

function resolveSlot(raw: GggRawItem, game: GameId): EquipmentSlotId | undefined {
  const inv = typeof raw.inventoryId === 'string' ? raw.inventoryId : '';
  if (!inv) return undefined;
  if (game === 'poe2' && inv === 'AssassinCoins') return POE2_PROSPERO_COIN_SLOTS[raw.x ?? 0];
  if (inv === 'Flask' && typeof raw.x === 'number' && raw.x >= 0 && raw.x < 5) {
    return `Flask ${raw.x + 1}` as EquipmentSlotId;
  }
  if ((inv === 'Charm' || inv === 'Charms') && typeof raw.x === 'number' && raw.x >= 0 && raw.x < 6) {
    return `Charm ${raw.x + 1}` as EquipmentSlotId;
  }
  return (game === 'poe2' ? POE2_LIMB_INVENTORY_TO_SLOT[inv] : undefined) ?? INVENTORY_TO_SLOT[inv];
}

const AFFIX_RANGE = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;

// Compact mod tables contain display ranges, not the stat_descriptions
// transformations. Keep the units and precision of PoB2's StatDescriber.
function displayAffixValue(key: string, raw: unknown, line: string): number | undefined {
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return;
  let value = Number(raw);
  if (!Number.isFinite(value)) return;
  if (key.includes('_per_minute') && /per second/i.test(line)) {
    value = key.startsWith('generate_x_charges_') ? Math.round(value * 100 / 60) / 100 : Math.floor(value / 6) / 10;
  } else if (/(?:^|_)(?:ms|milliseconds)(?:_|$)/.test(key) && /seconds?/i.test(line)) {
    value /= 1000;
  } else if (key.includes('permyriad') || /^(?:local|additional_base)_critical_strike_chance$/.test(key)) {
    value /= 100;
  }
  return value;
}

function flipSignPolarity(line: string, direction: 'toPositive' | 'toNegative'): string {
  if (direction === 'toPositive') {
    return line
      .replace(/\breduced\b/i, m => (m[0] === 'R' ? 'Increased' : 'increased'))
      .replace(/\bless\b/i, m => (m[0] === 'L' ? 'More' : 'more'))
      .replace(/\bslower\b/i, m => (m[0] === 'S' ? 'Faster' : 'faster'));
  }
  return line
    .replace(/\bincreased\b/i, m => (m[0] === 'I' ? 'Reduced' : 'reduced'))
    .replace(/\bmore\b/i, m => (m[0] === 'M' ? 'Less' : 'less'))
    .replace(/\bfaster\b/i, m => (m[0] === 'F' ? 'Slower' : 'slower'));
}

// The order of keys in a GGG stats object is unrelated to display order.
function matchesAffixStat(key: string, line: string, offset: number): boolean {
  const addsTo = /\bAdds\b.*?\bto\b/i.exec(line);
  if (addsTo) {
    const isMax = offset >= addsTo.index + addsTo[0].length;
    return key.includes(isMax ? 'maximum' : 'minimum');
  }
  if (key.includes('permyriad')) return /\bLeech\b/i.test(line);
  if (key.includes('%') !== line.includes('%')) return false;
  const stat = key.replace('physical_damage_reduction_rating', 'armour');
  const terms = new Set(line.toLowerCase().match(/[a-z]+/g));
  return stat.split('_').some(term => terms.has(term) && !/^(?:to|of|and|on|damage|rating|increased|maximum)$/.test(term));
}

function rollAffixLines(templates: string[], stats: unknown): (string | undefined)[] {
  const entries = isRecord(stats) || Array.isArray(stats) ? Object.entries(stats) : [];
  const positional = Array.isArray(stats) || (entries.length === 1 && templates.join('\n').match(AFFIX_RANGE)?.length === 1);
  return templates.map(line => {
    let valid = true;
    let flipWord: 'toPositive' | 'toNegative' | undefined;
    const rolled = line.replace(AFFIX_RANGE, (range, low, high, offset: number) => {
      const candidates = positional ? entries.slice(0, 1) : entries.filter(([key]) => matchesAffixStat(key, line, offset));
      const stat = candidates.length === 1 ? candidates[0] : undefined;
      if (stat) {
        entries.splice(entries.indexOf(stat), 1);
        const value = displayAffixValue(stat[0], stat[1], line);
        const lo = Math.min(Number(low), Number(high));
        const hi = Math.max(Number(low), Number(high));
        if (value !== undefined) {
          const hasLeadingMinus = offset > 0 && line[offset - 1] === '-';
          const isNegativeWord = !hasLeadingMinus && /\b(?:reduced|less|slower)\b/i.test(line);
          const isPositiveWord = !hasLeadingMinus && /\b(?:increased|more|faster)\b/i.test(line);
          if (hasLeadingMinus) {
            const mag = -value;
            if (value <= 0 && mag >= lo && mag <= hi) return String(mag);
          } else if (isNegativeWord) {
            const reducedVal = lo >= 0 && value > 0 && /(?:^|_)(?:reduced|less|slower)(?:_|$)/i.test(stat[0])
              ? value
              : -value;
            if (reducedVal >= lo && reducedVal <= hi) {
              if (reducedVal < 0) {
                flipWord = 'toPositive';
                return String(-reducedVal);
              }
              return String(reducedVal);
            }
          } else if (isPositiveWord && lo < 0) {
            if (value >= lo && value <= hi) {
              if (value < 0) {
                flipWord = 'toNegative';
                return String(-value);
              }
              return String(value);
            }
          } else if (value >= lo && value <= hi) {
            return String(value);
          }
        }
      }
      valid = false;
      return range;
    });
    if (!valid) return undefined;
    return flipWord ? flipSignPolarity(rolled, flipWord) : rolled;
  });
}

function affixShape(line: string): string {
  return line.replace(/\{[^}]+\}/g, '').replace(AFFIX_RANGE, '0').replace(/\d+(?:\.\d+)?/g, '#').trim().toLowerCase();
}

interface AffixLine {
  bucket: ModBucketKey;
  template: string;
  rolled?: string;
  tags: readonly string[];
}

const EXPLICIT_FAMILY_BUCKETS: readonly ModBucketKey[] = [
  'explicitMods',
  'fracturedMods',
  'craftedMods',
  'desecratedMods',
  'mutatedMods',
];

function formatTaggedDescription(line: string, tags: readonly string[], catalystTags?: readonly string[]): string {
  if (!tags.length) return line;
  const fixed = tags.some(tag => catalystTags?.includes(tag)) ? '{unscalable}' : '';
  return fixed + '{tags:' + tags.join(',') + '}' + line;
}

function matchAffixCandidate(line: string, candidates: AffixLine[]): AffixLine | undefined {
  const shape = affixShape(line);
  const matches = candidates.filter(candidate => affixShape(candidate.template) === shape);
  const exact = matches.filter(candidate => candidate.rolled === line);
  return matches.length === 1 ? matches[0] : exact.length === 1 ? exact[0] : undefined;
}

function resolvePoe2AffixIds(
  groups: unknown, descriptions: BucketedGggMods, catalystTags?: readonly string[],
): void {
  if (!isRecord(groups)) return;
  const buckets = new Map<ModBucketKey, AffixLine[]>();
  for (const [group, entries] of Object.entries(groups)) {
    if (!Array.isArray(entries)) return;
    for (const entry of entries) {
      if (!isRecord(entry) || typeof entry.id !== 'string') return;
      const id = entry.id;
      // This stat identifies the item as a limb and has no displayed modifier.
      if (id === 'IncursionLimb') continue;
      const mod = getItemModById(id);
      const family = getCraftModsForGame('poe2').find(f => f.tiers.some(t => t.id === id));
      const tier = family?.tiers.find(t => t.id === id);
      const stats = entry.stats ?? entry.values;
      const implicit = getImplicitModById('poe2', id);
      const preferCraftTier = family?.pool === 'bloodmarked' || Boolean(tier?.fractured);
      let template = (preferCraftTier ? tier?.template : undefined) ?? mod?.s.join('\n') ?? tier?.template ?? implicit?.template;
      const tags = (preferCraftTier && family?.modTags?.length ? family.modTags : undefined)
        ?? (mod?.tags?.length ? mod.tags : undefined)
        ?? family?.modTags
        ?? implicit?.tags
        ?? [];
      if (!template && isRecord(stats)) {
        // Anointments reference a passive rather than a craftable affix.
        const passive = stats.mod_granted_passive_hash_essence ?? stats.mod_granted_passive_hash;
        const notable = typeof passive === 'number' && getTreeForGame('poe2').nodes[Number(passive)];
        if (notable) template = 'Allocates ' + notable.name.en;
      }
      if (!template) return;
      const templates = template.split('\n');
      const rolled = rollAffixLines(templates, stats);
      const bucket = tier?.fractured ? 'fracturedMods' :
        /^(?:implicit|enchant|rune|crafted|fractured|desecrated|mutated)$/.test(group)
          ? group + 'Mods' as ModBucketKey : 'explicitMods';
      const lines = buckets.get(bucket) ?? [];
      templates.forEach((tpl, i) => lines.push({ bucket, template: tpl, rolled: rolled[i], tags }));
      buckets.set(bucket, lines);
    }
  }

  // Reconcile non-explicit buckets (implicit/enchant/rune) strictly within their own bucket.
  for (const [bucket, lines] of buckets) {
    if (EXPLICIT_FAMILY_BUCKETS.includes(bucket)) continue;
    const supplied = descriptions[bucket];
    const remaining = [...lines];
    const tagged = supplied.map(line => {
      const match = matchAffixCandidate(line, remaining);
      if (!match) return line;
      remaining.splice(remaining.indexOf(match), 1);
      return formatTaggedDescription(line, match.tags, catalystTags);
    });
    if (lines.length - remaining.length === supplied.length) {
      for (const { rolled, tags } of remaining) {
        if (rolled) tagged.push((tags.length ? '{tags:' + tags.join(',') + '}' : '') + rolled);
      }
    }
    descriptions[bucket] = tagged;
  }

  // Reconcile explicit-family buckets (explicit/fractured/crafted/desecrated/mutated) together
  // so unflagged explicitMods descriptions match fractured/crafted IDs once without duplicating.
  const explicitLines = EXPLICIT_FAMILY_BUCKETS.flatMap(b => buckets.get(b) ?? []);
  if (explicitLines.length === 0) return;

  const remainingByBucket = new Map<ModBucketKey, AffixLine[]>(
    EXPLICIT_FAMILY_BUCKETS.map(b => [b, [...(buckets.get(b) ?? [])]]),
  );
  let totalSupplied = 0;
  let totalMatched = 0;

  // Pass 1: match already-bucketed non-explicit lines (fractured/crafted/desecrated/mutated) within their own bucket.
  for (const bucket of EXPLICIT_FAMILY_BUCKETS) {
    if (bucket === 'explicitMods') continue;
    const supplied = descriptions[bucket];
    totalSupplied += supplied.length;
    const pool = remainingByBucket.get(bucket)!;
    descriptions[bucket] = supplied.map(line => {
      const match = matchAffixCandidate(line, pool);
      if (!match) return line;
      pool.splice(pool.indexOf(match), 1);
      totalMatched++;
      return formatTaggedDescription(line, match.tags, catalystTags);
    });
  }

  // Pass 2: match supplied explicitMods against remaining explicitMods IDs first,
  // then against remaining fractured/crafted/desecrated/mutated IDs (moving the line into that provenance bucket).
  const suppliedExplicit = descriptions.explicitMods;
  totalSupplied += suppliedExplicit.length;
  const keptExplicit: string[] = [];
  for (const line of suppliedExplicit) {
    const ownPool = remainingByBucket.get('explicitMods')!;
    const ownMatch = matchAffixCandidate(line, ownPool);
    if (ownMatch) {
      ownPool.splice(ownPool.indexOf(ownMatch), 1);
      totalMatched++;
      keptExplicit.push(formatTaggedDescription(line, ownMatch.tags, catalystTags));
      continue;
    }
    const crossPool = EXPLICIT_FAMILY_BUCKETS
      .filter(b => b !== 'explicitMods')
      .flatMap(b => remainingByBucket.get(b)!);
    const crossMatch = matchAffixCandidate(line, crossPool);
    if (crossMatch) {
      const targetPool = remainingByBucket.get(crossMatch.bucket)!;
      targetPool.splice(targetPool.indexOf(crossMatch), 1);
      totalMatched++;
      descriptions[crossMatch.bucket].push(formatTaggedDescription(line, crossMatch.tags, catalystTags));
      continue;
    }
    keptExplicit.push(line);
  }
  descriptions.explicitMods = keptExplicit;

  // Append remaining rolled ID lines only when every supplied explicit-family description was accounted for
  // (covers pure ID-only items where totalSupplied === 0 and complete sets, without dropping partial descriptions).
  if (totalMatched === totalSupplied) {
    for (const bucket of EXPLICIT_FAMILY_BUCKETS) {
      for (const { rolled, tags } of remainingByBucket.get(bucket)!) {
        if (rolled) {
          descriptions[bucket].push((tags.length ? '{tags:' + tags.join(',') + '}' : '') + rolled);
        }
      }
    }
  }
}

function convertRawItem(
  raw: GggRawItem,
  game: GameId,
  idx: number,
  slot?: EquipmentSlotId,
): Item {
  const rawBaseName = cleanGggName(raw.baseType) || cleanGggName(raw.typeLine) || 'Unknown Base';
  const baseTypeId = game === 'poe2' ? cleanGggName(raw.baseTypeId) || undefined : undefined;
  const baseName = getBaseNameByTypeId(game, baseTypeId) ?? resolveBaseItemName(rawBaseName, game) ?? rawBaseName;
  const rawName = cleanGggName(raw.name) || rawBaseName;
  const rarity = mapFrameTypeToRarity(raw.frameType);
  const uniqueName = rarity === 'UNIQUE' && /[\u3400-\u9fff]/.test(rawName)
    ? lookupUniqueNameEnFromZh(rawName, game, baseName)
    : undefined;
  const name = uniqueName ?? (rawName === rawBaseName ? baseName : rawName);
  const quality = extractNumericProp(raw.properties, ['Quality', '品质', '品質'], 0);
  const catalystProps = raw.properties?.map(p =>
    parseCatalystQualityProperty(p.name ?? '', p.values?.[0]?.[0], game),
  ).find(p => p !== undefined);
  const spiritProp = extractNumericProp(raw.properties, ['Spirit', '精魂'], 0);
  const charmSlotsProp = extractNumericProp(raw.properties, ['Charm Slots', '咒符栏', '咒符槽', '护符栏', '护符槽'], 0);
  const levelReq = extractNumericProp(raw.requirements, ['Level', '等级', '等級'], 0) || undefined;
  const itemLevel =
    typeof raw.ilvl === 'number' && Number.isFinite(raw.ilvl) && raw.ilvl > 0
      ? Math.trunc(raw.ilvl)
      : undefined;
  const mods = createEmptyBucketedMods();
  collectFlaggedMods(raw.enchantMods, 'enchantMods', mods, game);
  collectFlaggedMods(raw.runeMods, 'runeMods', mods, game);
  collectFlaggedMods(raw.corruptedMods, 'implicitMods', mods, game);
  collectFlaggedMods(raw.implicitMods, 'implicitMods', mods, game);
  collectFlaggedMods(raw.utilityMods, 'implicitMods', mods, game);
  collectFlaggedMods(raw.fracturedMods, 'fracturedMods', mods, game);
  collectFlaggedMods(raw.desecratedMods, 'desecratedMods', mods, game);
  collectFlaggedMods(raw.mutatedMods, 'mutatedMods', mods, game);
  collectFlaggedMods(raw.explicitMods, 'explicitMods', mods, game);
  collectFlaggedMods(raw.scourgeMods, 'explicitMods', mods, game);
  collectFlaggedMods(raw.crucibleMods, 'explicitMods', mods, game);
  collectFlaggedMods(raw.craftedMods, 'craftedMods', mods, game);
  if (game === 'poe2') {
    resolvePoe2AffixIds(raw.mods, mods, getCatalystTags(game, catalystProps?.catalyst, catalystProps?.catalystQuality));
  }

  const baseStats = getBaseItemStats(baseName, 0, game, { baseTypeId, implicits: mods.implicitMods });

  // Extract socketed Runes / Soul Cores / Idols and equipment-socketed Jewels
  // (works for both PoE 2 OAuth `equipment[].socketedItems` and legacy character payloads).
  const runes: string[] = [];
  let nonSkillSocketedCount = 0;
  for (const si of Array.isArray(raw.socketedItems) ? raw.socketedItems : []) {
    if (!isRecord(si)) continue;
    if (isGggSocketedSkillGem(si, game)) continue;
    nonSkillSocketedCount++;
    if (isGggSocketedJewel(si)) {
      collectFlaggedMods(si.enchantMods, 'enchantMods', mods, game);
      collectFlaggedMods(si.corruptedMods, 'implicitMods', mods, game);
      collectFlaggedMods(si.implicitMods, 'implicitMods', mods, game);
      collectFlaggedMods(si.fracturedMods, 'fracturedMods', mods, game);
      collectFlaggedMods(si.desecratedMods, 'desecratedMods', mods, game);
      collectFlaggedMods(si.mutatedMods, 'mutatedMods', mods, game);
      collectFlaggedMods(si.explicitMods, 'explicitMods', mods, game);
      collectFlaggedMods(si.craftedMods, 'craftedMods', mods, game);
    } else if (game === 'poe2') {
      const rawAugment = cleanGggName(si.baseType || si.typeLine || si.name);
      if (rawAugment) {
        const canonicalRune = resolvePoe2RuneNameToEn(rawAugment);
        runes.push(canonicalRune !== rawAugment ? canonicalRune : (resolveBaseItemName(rawAugment, 'poe2') ?? rawAugment));
      }
    }
  }

  const parsedSockets = parseGggSockets(raw.sockets, game);
  const socketCount =
    parsedSockets.socketCount ??
    (game === 'poe2' && !baseStats?.jewelSocketLimit && nonSkillSocketedCount > 0 ? nonSkillSocketedCount : undefined);
  const filledSocketCount =
    game === 'poe2' && (nonSkillSocketedCount > 0 || (socketCount !== undefined && Array.isArray(raw.socketedItems)))
      ? socketCount !== undefined
        ? Math.min(socketCount, nonSkillSocketedCount)
        : nonSkillSocketedCount
      : undefined;

  const isPoe2Sceptre = game === 'poe2' && (/\bSceptre\b/i.test(baseName) || /权杖|權杖/.test(rawBaseName));
  const hasPrecomputedSpirit = game === 'poe2' && spiritProp > 0;
  const filterLocalSpiritLine = (line: string): boolean => {
    if (!hasPrecomputedSpirit) return true;
    const clean = line.replace(/\{[^}]*\}/g, '').trim();
    if (/^\d+(?:\.\d+)?%\s*(?:increased|reduced|less)\s+Spirit$/i.test(clean)) return false;
    if (isPoe2Sceptre && /^\+\d+\s+to\s+Spirit$/i.test(clean)) return false;
    return true;
  };

  const doubleCorrupted =
    isTruthyFlag(raw.doubleCorrupted) ||
    isTruthyFlag(raw.twiceCorrupted) ||
    (typeof raw.corrupted === 'number' && raw.corrupted >= 2);
  const corrupted =
    doubleCorrupted ||
    mods.corrupted ||
    isTruthyFlag(raw.corrupted) ||
    isTruthyFlag(raw.is_corrupted) ||
    isTruthyFlag(raw.isCorrupted) ||
    extractModStrings(raw.corruptedMods).length > 0;
  const sanctified =
    isTruthyFlag(raw.sanctified) ||
    isTruthyFlag(raw.is_sanctified) ||
    isTruthyFlag(raw.isSanctified);
  const mirrored =
    isTruthyFlag(raw.mirrored) ||
    isTruthyFlag(raw.duplicated) ||
    isTruthyFlag(raw.is_mirrored);
  const grantedSkills = extractGggGrantedSkills(raw, game);

  const rawId =
    typeof raw.id === 'string'
      ? raw.id.trim()
      : typeof raw.id === 'number' && Number.isFinite(raw.id)
        ? String(raw.id)
        : '';

  return buildItemViaCanonicalPipeline({
    game,
    id: rawId ? `ggg_${rawId.slice(0, 12)}` : `ggg_item_${idx}_${Date.now()}`,
    rarity,
    name,
    ...(rawName !== name && /[\u3400-\u9fff]/.test(rawName) ? { nameZh: rawName } : {}),
    baseName,
    baseTypeId,
    ...(rawBaseName !== baseName && /[\u4e00-\u9fff]/.test(rawBaseName) ? { baseNameZh: rawBaseName } : {}),
    slotType: slot ?? 'Any',
    quality,
    ...catalystProps,
    ...(itemLevel !== undefined ? { itemLevel } : {}),
    ...(levelReq !== undefined ? { levelReq } : {}),
    ...(parsedSockets.sockets ? { sockets: parsedSockets.sockets } : {}),
    ...(socketCount !== undefined ? { socketCount } : {}),
    ...(parsedSockets.jewelSocketCount !== undefined ? { jewelSocketCount: parsedSockets.jewelSocketCount } : {}),
    ...(filledSocketCount !== undefined ? { filledSocketCount } : {}),
    ...(runes.length > 0 ? { runes } : {}),
    ...(corrupted ? { corrupted: true } : {}),
    ...(doubleCorrupted ? { doubleCorrupted: true } : {}),
    ...(sanctified ? { sanctified: true } : {}),
    ...(mirrored ? { mirrored: true } : {}),
    ...(spiritProp > 0 ? { spiritBase: spiritProp } : {}),
    ...(charmSlotsProp > 0 ? { charmSlots: charmSlotsProp } : {}),
    ...(grantedSkills.length > 0 ? { grantedSkills } : {}),
    enchantMods: mods.enchantMods.filter(filterLocalSpiritLine),
    runeMods: mods.runeMods.filter(filterLocalSpiritLine),
    implicitMods: mods.implicitMods.filter(filterLocalSpiritLine),
    fracturedMods: mods.fracturedMods.filter(filterLocalSpiritLine),
    desecratedMods: mods.desecratedMods.filter(filterLocalSpiritLine),
    mutatedMods: mods.mutatedMods.filter(filterLocalSpiritLine),
    explicitMods: mods.explicitMods.filter(filterLocalSpiritLine),
    craftedMods: mods.craftedMods.filter(filterLocalSpiritLine),
    weaponStats: baseStats?.weapon,
    armourStats: baseStats?.armour,
    localStatsPrecomputed: false,
  });
}

/** Equipment variants use the granting hand, not the character skill response order. */
export function resolvePoe2EquipmentSkillId(skillName: string, item: Item): string | undefined {
  const type = getBaseItemStats(item.baseName, 0, 'poe2', item)?.itemType;
  if (/^Parry$/i.test(skillName)) {
    if (type === 'Dagger') return 'ParryDaggerPlayer';
    if (type === 'One Hand Sword') return 'ParrySwordPlayer';
    if (type === 'Two Hand Sword') return 'ParrySwordTwoHandPlayer';
    if (isShieldItemType(type)) return 'ParryPlayer';
    return undefined;
  }
  return ({ 'Raise Shield': 'ShieldBlockPlayer', 'Spear Throw': 'SpearThrowPlayer',
    'Shrapnel Trap': 'ShrapnelTrapPlayer' } as Record<string, string>)[skillName];
}

interface EquipmentSkillVariant {
  name: string;
  skillId: string;
  slot: EquipmentSlotId;
  item: Item;
  weaponSet?: WeaponSetId;
}

interface ItemTriggeredVariant extends EquipmentSkillVariant {
  gemId: string;
  effectOnly: boolean;
  level: number;
}

interface ItemGrantGroup {
  sources: ItemTriggeredVariant[];
  requests: GggRawItem[];
}

function itemTriggeredSkillId(gem: GemDefinition): string | undefined {
  if (gem.grantedEffectId) return gem.grantedEffectId;
  const ids = gem.altIds?.filter(id => /Player$/.test(id) && !/^(?:SkillGem|PlayerDefault)/.test(id));
  if (!ids?.length) return undefined;
  // A gem with several player effects (e.g. Storm Caster) identifies its primary one by metadata path.
  const gameStem = gem.gameId?.split('/').at(-1)?.replace(/^SkillGem/, '');
  const gemStem = gem.id.replace(/^poe2_/, '').replace(/_/g, '').toLowerCase();
  return ids.find(id => id === `${gameStem}Player`) ??
    ids.find(id => id.toLowerCase() === `${gemStem}player`) ?? ids[0];
}

function collectItemTriggeredGrants(items: Build['items'], equipped: Build['equipped']) {
  const grants = new Map<string, ItemGrantGroup>();
  for (const [slot, itemId] of Object.entries(equipped) as [EquipmentSlotId, string][]) {
    const item = items[itemId];
    if (!item || isPoe2SquireSlot(slot)) continue;
    const candidates = [...(item.grantedSkills ?? [])];
    const structuredCount = candidates.length;
    const baseImplicit = getBaseItemStats(item.baseName, 0, 'poe2', item)?.implicit;
    for (const text of [...item.implicits, ...item.explicits, baseImplicit ?? '']) {
      for (const line of text.split(/\\n|\r?\n/)) {
        const grant = parseGggGrantedSkill(line, 'modifier');
        if (grant) candidates.push({ name: grant.name, level: grant.level ?? 20 });
      }
    }
    // Structured grants can include distinct levels on one item. Mod and base
    // lines only supply missing skills, even when written in another locale.
    const seen = new Set<string>();
    for (const [index, candidate] of candidates.entries()) {
      const name = cleanGggName(candidate.name);
      const effect = poe2ItemEffect(name);
      const gem = findGggGem('poe2', name);
      if (!effect && !gem?.uniqueTriggered) continue;
      const skillId = candidate.skillId || effect?.skillId || (gem && itemTriggeredSkillId(gem));
      const gemId = effect && skillId !== effect.skillId ? skillId : effect?.gemId ?? gem?.id;
      const displayName = effect?.name ?? gem?.name.en;
      if (!skillId || !gemId || !displayName) continue;
      const key = displayName.toLowerCase();
      if (index >= structuredCount && seen.has(key)) continue;
      seen.add(key);
      const group = grants.get(key) ?? { sources: [], requests: [] };
      group.sources.push({
        name: displayName, gemId, skillId, slot, item, level: candidate.level, effectOnly: Boolean(effect),
        weaponSet: getWeaponSetForSlot(slot) ?? undefined,
      });
      grants.set(key, group);
    }
  }
  // The inventory table lists main hand then offhand for each set, then other equipment.
  const slots = [...Object.values(INVENTORY_TO_SLOT), ...POE2_FLASK_SLOTS];
  for (const { sources } of grants.values()) {
    sources.sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot));
  }
  return grants;
}

function matchItemGrants({ sources, requests }: ItemGrantGroup, equipped: Build['equipped']) {
  const pending = requests.map(raw => ({
    raw,
    slot: resolveOAuthSlot(raw, equipped),
    level: extractNumericProp(raw.properties, ['Level', '等级', '等級'], 0),
  })).sort((a, b) => (b.raw.socketedItems?.length ?? 0) - (a.raw.socketedItems?.length ?? 0));
  const claimed = new Map<ItemTriggeredVariant, GggRawItem>();
  const reserve = (matches: (source: ItemTriggeredVariant, request: typeof pending[number]) => boolean) => {
    for (const source of sources) {
      if (claimed.has(source)) continue;
      const index = pending.findIndex(request => matches(source, request));
      if (index >= 0) claimed.set(source, pending.splice(index, 1)[0]!.raw);
    }
  };
  // Reserve all explicit slots before level-only requests can consume another hand's grant.
  reserve((source, request) => source.slot === request.slot && source.level === request.level);
  reserve((source, request) => source.slot === request.slot);
  reserve((source, request) => request.level > 0 && source.level === request.level);
  // Prefer a bare request over a duplicate with a conflicting level. Within each
  // pass, linked skills get the earliest available slot.
  reserve((_, request) => !request.level);
  reserve(() => true);
  return claimed;
}

function equipmentSkillVariants(items: Build['items'], equipped: Build['equipped']): EquipmentSkillVariant[] {
  const result: EquipmentSkillVariant[] = [];
  const add = (name: string, skillId: string, slot: EquipmentSlotId, item: Item, weaponSet: WeaponSetId) => {
    if (!result.some(v => v.name === name && v.slot === slot)) result.push({ name, skillId, slot, item, weaponSet });
  };
  for (const weaponSet of [1, 2, 3] as const) {
    const suffix = weaponSet === 1 ? '' : weaponSet === 2 ? ' Swap' : ' Set 3';
    const mainSlot = `Weapon 1${suffix}` as EquipmentSlotId;
    const offSlot = `Weapon 2${suffix}` as EquipmentSlotId;
    const main = items[equipped[mainSlot] ?? ''];
    const off = items[equipped[offSlot] ?? ''];
    const mainType = main && getBaseItemStats(main.baseName, 0, 'poe2')?.itemType;
    const offType = off && getBaseItemStats(off.baseName, 0, 'poe2')?.itemType;
    if (main) {
      let attack: [string, string] | undefined;
      if (mainType?.includes('Mace')) attack = ['Mace Strike', offType?.includes('Mace') ? 'MeleeMaceMacePlayer' : mainType === 'Two Hand Mace' ? 'Melee2HMacePlayer' : 'Melee1HMacePlayer'];
      if (mainType?.includes('Sword')) attack = ['Sword Slash', offType?.includes('Sword') ? 'MeleeSwordSwordPlayer' : mainType === 'Two Hand Sword' ? 'Melee2HSwordPlayer' : off ? 'MeleeSwordShieldPlayer' : 'Melee1HSwordPlayer'];
      if (mainType === 'Spear') attack = ['Spear Stab', off ? 'MeleeSpearOffHandPlayer' : 'MeleeSpearPlayer'];
      if (mainType === 'Dagger') attack = ['Dagger Stab', offType === 'Dagger' ? 'MeleeDaggerDaggerPlayer' : 'MeleeDaggerPlayer'];
      if (attack) add(...attack, mainSlot, main, weaponSet);
    }
    for (const [slot, item] of [[mainSlot, main], [offSlot, off]] as const) {
      if (!item) continue;
      const base = getBaseItemStats(item.baseName, 0, 'poe2', item);
      const ownLines = [...item.implicits, ...item.explicits];
      const skillName = (line: string) => cleanGggName(line).match(/^Grants Skill:\s*(?:Level \d+\s+)?(.+)$/i)?.[1]?.trim();
      const equipmentSkills = isShieldItemType(base?.itemType) ? ['Parry', 'Raise Shield']
        : base?.itemType === 'Trap' ? ['Shrapnel Trap'] : base?.itemType === 'Spear' ? ['Spear Throw'] : ['Parry'];
      const hasReplacement = ownLines.some(line => equipmentSkills.includes(skillName(line) ?? ''));
      const baseLines = (base?.implicit ?? '').replace(/\\n/g, '\n').split(/\r?\n/)
        .filter(line => !hasReplacement || !equipmentSkills.includes(skillName(line) ?? ''));
      const lines = [...ownLines, ...baseLines];
      for (const line of lines.flatMap(line => line.replace(/\\n/g, '\n').split(/\r?\n/))) {
        const name = skillName(line);
        if (!name) continue;
        if (name === 'Parry' && ['Dagger', 'One Hand Sword'].includes(base?.itemType ?? '') && slot !== offSlot) continue;
        const skillId = resolvePoe2EquipmentSkillId(name, item);
        if (skillId) add(name, skillId, slot, item, weaponSet);
      }
    }
  }
  return result;
}

/** Merge imported settings by resolved variant, granting slot and weapon set. */
export function reconcileCharacterImportSkills(incoming: Build, existing: Build): Build {
  const key = (group: SkillGroup) => [group.gems[0]?.skillIdAttr ?? group.gems[0]?.gemId,
    group.slot ?? '', group.weaponSets?.join(',') ?? ''].join('|');
  const unused = [...existing.skills];
  let mainSkillGroupId = incoming.mainSkillGroupId;
  const reservedIds = new Set(existing.skills.map(group => group.id));
  const usedIds = new Set(reservedIds);
  const skills = incoming.skills.map(group => {
    const index = unused.findIndex(old => key(old) === key(group));
    if (index < 0) {
      let id = group.id;
      while (usedIds.has(id)) id += '_imported';
      usedIds.add(id);
      if (group.id === incoming.mainSkillGroupId) mainSkillGroupId = id;
      return { ...group, id };
    }
    const old = unused.splice(index, 1)[0]!;
    if (group.id === incoming.mainSkillGroupId) mainSkillGroupId = old.id;
    const gems = group.gems.map(gem => {
      const saved = old.gems.find(g => g.gemId === gem.gemId);
      return saved ? { ...gem, enabled: saved.enabled } : gem;
    });
    // Keep locally linked supports even if the profile omitted them on reimport.
    for (const gem of old.gems.slice(1)) if (!gems.some(g => g.gemId === gem.gemId)) gems.push(gem);
    return { ...group, id: old.id, label: old.label, enabled: old.enabled,
      includeInFullDps: old.includeInFullDps, gems };
  });
  if (skills.some(group => group.id === existing.mainSkillGroupId)) mainSkillGroupId = existing.mainSkillGroupId;
  return { ...incoming, skills, mainSkillGroupId };
}

function matchesReimportedEquipment(previous: Item, imported: Item): boolean {
  if (previous.baseName !== imported.baseName || previous.rarity !== imported.rarity ||
      (previous.baseTypeId && imported.baseTypeId && previous.baseTypeId !== imported.baseTypeId)) return false;
  if (previous.name !== imported.name ||
      (previous.itemLevel && imported.itemLevel && previous.itemLevel !== imported.itemLevel)) return false;
  if (previous.id === imported.id) return true;
  // A rare's generated name usually survives crafting, even when its API ID changes.
  if (previous.rarity === 'RARE' && previous.name !== previous.baseName) return true;
  return JSON.stringify([previous.implicits, previous.explicits]) === JSON.stringify([imported.implicits, imported.explicits]);
}

function hasIdenticalReimportedMods(previous: Item, imported: Item): boolean {
  return matchesReimportedEquipment(previous, imported) &&
    JSON.stringify([previous.implicits, previous.explicits, previous.runes ?? []]) ===
      JSON.stringify([imported.implicits, imported.explicits, imported.runes ?? []]);
}

/** Replace a character's active equipment while preserving items used by planned sets and trees. */
export function reconcileCharacterImportEquipment(incoming: Build, existing: Build): Build {
  const existingSets = existing.itemSets;
  const existingTrees = existing.treeSpecs;
  const hasPlannedSets = Boolean(existingSets && existingSets.length > 1);
  const hasPlannedTrees = Boolean(existingTrees && existingTrees.length > 1);
  if (!hasPlannedSets && !hasPlannedTrees) return incoming;
  const activeItemSetIndex = existingSets?.length
    ? Math.max(0, Math.min(existingSets.length - 1, existing.activeItemSetIndex ?? 0)) : 0;
  const activeTreeSpecIndex = existingTrees?.length
    ? Math.max(0, Math.min(existingTrees.length - 1, existing.activeTreeSpecIndex ?? 0)) : 0;
  const retainedIds = new Set<string>();
  const retain = (slots?: Record<string, string | undefined>) => {
    for (const id of Object.values(slots ?? {})) if (id && Object.hasOwn(existing.items, id)) retainedIds.add(id);
  };
  if (hasPlannedSets) {
    existingSets!.forEach((set, index) => { if (index !== activeItemSetIndex) retain(set.equipped); });
  }
  if (hasPlannedTrees) {
    existingTrees!.forEach((spec, index) => { if (index !== activeTreeSpecIndex) retain(spec.socketedJewels); });
  }

  // Keep shared item IDs stable so planned equipment and jewel references still resolve
  // even when a shared item stays in the same slot, keeps its API ID, or moves to weapon swap.
  const remappedIds = new Map<string, string>();
  const claimedSharedIds = new Set<string>();
  const claimMatch = (
    incomingId: string,
    previousId: string,
    predicate: (previous: Item, imported: Item) => boolean = matchesReimportedEquipment,
  ): boolean => {
    if (!incomingId || !previousId || !retainedIds.has(previousId) ||
        claimedSharedIds.has(previousId) || remappedIds.has(incomingId)) return false;
    const imported = incoming.items[incomingId];
    const previous = existing.items[previousId];
    if (!imported || !previous || !predicate(previous, imported)) return false;
    remappedIds.set(incomingId, previousId);
    claimedSharedIds.add(previousId);
    return true;
  };
  const previouslyActiveRetained = [
    ...Object.values(existing.equipped),
    ...Object.values(existing.tree.socketedJewels ?? {}),
  ].filter((id): id is string => Boolean(id && retainedIds.has(id)));

  // Pass 1: exact API/stable item ID match (handles swapped same-named rares with preserved API IDs).
  for (const id of Object.keys(incoming.items)) {
    if (retainedIds.has(id)) claimMatch(id, id);
  }
  // Pass 2: identical mod-payload match (same slot/socket first, then cross-slot previously active).
  for (const [slot, id] of Object.entries(incoming.equipped)) {
    const previousId = existing.equipped[slot as EquipmentSlotId];
    if (id && previousId) claimMatch(id, previousId, hasIdenticalReimportedMods);
  }
  for (const [socket, id] of Object.entries(incoming.tree.socketedJewels ?? {})) {
    const previousId = existing.tree.socketedJewels?.[Number(socket)];
    if (id && previousId) claimMatch(id, previousId, hasIdenticalReimportedMods);
  }
  for (const id of Object.keys(incoming.items)) {
    if (remappedIds.has(id)) continue;
    for (const previousId of previouslyActiveRetained) {
      if (claimMatch(id, previousId, hasIdenticalReimportedMods)) break;
    }
  }
  // Pass 3: same equipment slot or same passive jewel socket fuzzy match (in-place crafted upgrades).
  for (const [slot, id] of Object.entries(incoming.equipped)) {
    const previousId = existing.equipped[slot as EquipmentSlotId];
    if (id && previousId) claimMatch(id, previousId);
  }
  for (const [socket, id] of Object.entries(incoming.tree.socketedJewels ?? {})) {
    const previousId = existing.tree.socketedJewels?.[Number(socket)];
    if (id && previousId) claimMatch(id, previousId);
  }
  // Pass 4: cross-slot shared item fuzzy match against previously active equipped/socketed items.
  for (const id of Object.keys(incoming.items)) {
    if (remappedIds.has(id)) continue;
    for (const previousId of previouslyActiveRetained) {
      if (claimMatch(id, previousId)) break;
    }
  }

  const items = Object.fromEntries([...retainedIds].map(id => [id, existing.items[id]!]));
  const reservedIds = new Set([...retainedIds, ...Object.keys(incoming.items)]);
  for (const [id, item] of Object.entries(incoming.items)) {
    let targetId = remappedIds.get(id);
    if (!targetId && retainedIds.has(id)) {
      targetId = `${id}_imported`;
      while (reservedIds.has(targetId)) targetId += '_imported';
      reservedIds.add(targetId);
      remappedIds.set(id, targetId);
    }
    targetId ??= id;
    items[targetId] = targetId === id ? item : { ...item, id: targetId };
  }

  const remapSlots = <Slots extends Record<string, string | undefined>>(slots: Slots): Slots =>
    Object.fromEntries(Object.entries(slots).map(([slot, id]) => [slot, id && (remappedIds.get(id) ?? id)])) as Slots;
  const remapTree = (spec: Build['tree']): Build['tree'] => spec.socketedJewels
    ? { ...spec, socketedJewels: remapSlots(spec.socketedJewels) } : spec;
  const remapSkills = (skills: SkillGroup[]) => skills.map(group => {
    const id = group.sourceItemId && remappedIds.get(group.sourceItemId);
    return id ? { ...group, sourceItemId: id } : group;
  });

  const equipped = remapSlots(incoming.equipped);
  const tree = remapTree(incoming.tree);
  const importedSet = incoming.itemSets?.[incoming.activeItemSetIndex ?? 0];
  const itemSets = hasPlannedSets
    ? existingSets!.map((set, index) => index === activeItemSetIndex ? {
        ...set,
        equipped,
        activeFlaskSlots: incoming.activeFlaskSlots,
        weaponSet: incoming.activeWeaponSet,
        rawWeaponSet: importedSet?.rawWeaponSet,
      } : set)
    : existingSets?.length === 1
      ? [{
          ...existingSets[0]!,
          equipped,
          activeFlaskSlots: incoming.activeFlaskSlots,
          weaponSet: incoming.activeWeaponSet,
          rawWeaponSet: importedSet?.rawWeaponSet,
        }]
      : incoming.itemSets?.map(set => ({ ...set, equipped: remapSlots(set.equipped) }));
  return {
    ...incoming,
    items,
    equipped,
    ...(itemSets ? { itemSets, activeItemSetIndex } : {}),
    tree,
    ...(hasPlannedTrees ? {
      treeSpecs: existingTrees!.map((spec, index) => index === activeTreeSpecIndex ? tree : spec),
      activeTreeSpecIndex,
    } : { treeSpecs: incoming.treeSpecs?.map(remapTree) }),
    skills: remapSkills(incoming.skills),
    skillSets: incoming.skillSets?.map(set => ({ ...set, skills: remapSkills(set.skills) })),
  };
}

function readJson<T>(input: string | T | undefined): T | undefined {
  return typeof input === 'string' ? (input.trim() ? JSON.parse(input) as T : undefined) : input;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getApiErrorMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;
  const candidate = payload.error ?? (isRecord(payload.character) ? payload.character.error : undefined);
  if (!candidate) return undefined;
  if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  if (isRecord(candidate) && typeof candidate.message === 'string' && candidate.message.trim()) {
    return candidate.message.trim();
  }
  return 'Upstream API returned an error payload.';
}

function hasNonEmptyCleanString(value: unknown): boolean {
  return typeof value === 'string' && cleanGggName(value).length > 0;
}

function hasItemIdentity(entry: unknown): entry is GggRawItem {
  if (!isRecord(entry)) return false;
  return (
    hasNonEmptyCleanString(entry.baseType) ||
    hasNonEmptyCleanString(entry.typeLine) ||
    hasNonEmptyCleanString(entry.name)
  );
}

function getOAuthCharacter(payload: unknown): GggOAuthCharacter | undefined {
  if (!isRecord(payload)) return;
  const candidate = 'character' in payload ? payload.character : payload;
  if (!isRecord(candidate)) return;
  if (
    isRecord(candidate.passives) ||
    Array.isArray(candidate.equipment) ||
    Array.isArray(candidate.skills) ||
    Array.isArray(candidate.jewels)
  ) {
    return candidate as GggOAuthCharacter;
  }
}

function parsePassiveHashes(list: unknown): number[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((hash) => {
      if (typeof hash === 'string') {
        const trimmed = hash.trim();
        return /^[1-9]\d*$/.test(trimmed) ? Number(trimmed) : NaN;
      }
      return hash;
    })
    .filter(
      (hash): hash is number =>
        typeof hash === 'number' &&
        Number.isSafeInteger(hash) &&
        hash > 0 &&
        hash <= 0xffffffff,
    );
}

const POE2_FLASK_SLOTS = ['Flask 1', 'Flask 2'] as const;
const POE2_CHARM_SLOTS = ['Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6'] as const;

function resolveOAuthSlot(
  raw: GggRawItem,
  equipped: Partial<Record<EquipmentSlotId, string>>,
): EquipmentSlotId | undefined {
  const { inventoryId, x } = raw;
  if (inventoryId === 'Charm' || inventoryId === 'Charms') {
    return typeof x === 'number' ? POE2_CHARM_SLOTS[x] : POE2_CHARM_SLOTS.find((slot) => !equipped[slot]);
  }
  if (inventoryId === 'Flask') {
    // The official API can also place charms after the two flasks in this inventory.
    if (typeof x !== 'number') return POE2_FLASK_SLOTS.find((slot) => !equipped[slot]);
    return x < 2 ? POE2_FLASK_SLOTS[x] : POE2_CHARM_SLOTS[x - 2];
  }
  return resolveSlot(raw, 'poe2');
}

export interface CharacterGemDiagnostic extends SkippedGemDiagnostic {
  itemGrantIssue?: 'ambiguous' | 'missing';
}

export interface CharacterImportDiagnosticsResult {
  build: Build;
  skippedGems: CharacterGemDiagnostic[];
}

function isNonDamagingBuffOrUtilityGem(def: GemDefinition): boolean {
  if (def.isAuraOrBuff || /^(?:Parry|Raise Shield)$/i.test(def.name.en)) return true;
  const types = [...def.tags, ...(def.skillTypes ?? [])];
  const has = (pattern: RegExp) => types.some(type => pattern.test(type));
  if (has(/^Minion$/i)) return false;
  // Herald hits and Wind Dancer's triggered attack belong to a persistent buff.
  if (has(/^Herald$/i) || (def.gemType === 'Buff' && has(/^Persistent$/i))) return true;
  if (!has(/^(?:Buff|Persistent|OngoingSkill|HasReservation|Aura|Banner|Curse|Mark|Warcry|Guard)$/i)) return false;
  if (has(/^(?:Attack|Hit|Damage|DamageOverTime|Projectile)$/i)) return false;
  // Instant buffs such as PoE 1 Berserk and pure curses can have the Spell tag.
  return !has(/^Spell$/i) || has(/^(?:Curse|Mark|Guard|Instant)$/i);
}

/** Shared by profile, OAuth and WeGame imports. Spectres can be flagged as auras due to Spirit reservation. */
export function isImportedDamageSkill(def: GemDefinition): boolean {
  return def.category === 'active' && (def.skillTypes?.includes('CreatesMinion') || !isNonDamagingBuffOrUtilityGem(def));
}

/**
 * Parses GGG and Tencent character-window JSON or a PoE 2 OAuth character response
 * into a complete WebPoB `Build` without requiring any server roundtrip.
 */
export function parseCharacterJsonToBuild(
  params: Parameters<typeof parseCharacterJsonToBuildWithDiagnostics>[0],
): Build {
  return parseCharacterJsonToBuildWithDiagnostics(params).build;
}

export function parseCharacterJsonToBuildWithDiagnostics(params: {
  game?: GameId;
  characterName?: string;
  passivesJson?: string | GggPassiveSkillsResponse | GggOAuthResponse | GggOAuthCharacter;
  itemsJson?: string | GggItemsResponse | GggOAuthResponse | GggOAuthCharacter;
}): CharacterImportDiagnosticsResult {
  const passivesPayload = readJson(params.passivesJson);
  const itemsPayload = readJson(params.itemsJson);
  if (passivesPayload === undefined && itemsPayload === undefined) {
    throw new Error('At least one character JSON payload is required.');
  }
  if (passivesPayload !== undefined && !isRecord(passivesPayload)) {
    throw new Error('Character passives JSON must be an object.');
  }
  if (itemsPayload !== undefined && !isRecord(itemsPayload)) {
    throw new Error('Character items JSON must be an object.');
  }
  const apiError = getApiErrorMessage(passivesPayload) ?? getApiErrorMessage(itemsPayload);
  if (apiError) {
    throw new Error(`Character JSON contains an API error: ${apiError}`);
  }

  const oauthCharacter = getOAuthCharacter(itemsPayload) ?? getOAuthCharacter(passivesPayload);
  const game = params.game ?? (oauthCharacter ? 'poe2' : 'poe1');
  const tree = getTreeForGame(game);
  // Compact-tree choices are effects, never additional spent points. Keep the raw hashes for promotion.
  const fullPoe2Tree = game === 'poe2' && tree.isOfficialFull;
  const effectIds = new Set<number>();
  if (fullPoe2Tree) {
    for (const node of Object.values(tree.nodes)) {
      for (const effect of node.variantEffects ?? []) {
        if (!tree.nodes[effect.id]) effectIds.add(effect.id);
      }
    }
  }
  const canonicalNodeIds = (ids: number[]) => [...new Set(ids
    .filter(id => !effectIds.has(id))
    .map(id => game === 'poe2' ? resolveCanonicalPassiveNodeId(tree, id) : id))];
  const passives = oauthCharacter?.passives ?? (passivesPayload as GggPassiveSkillsResponse | undefined);
  const legacyItems = itemsPayload as GggItemsResponse | undefined;
  const charMeta = oauthCharacter ?? (isRecord(legacyItems?.character) ? legacyItems.character : undefined);

  const rawParsedHashes = parsePassiveHashes(passives?.hashes);
  const rawParsedHashesEx = parsePassiveHashes(passives?.hashes_ex);
  const rawWeaponSet1NodeIds = parsePassiveHashes(oauthCharacter?.passives?.specialisations?.set1);
  const rawWeaponSet2NodeIds = parsePassiveHashes(oauthCharacter?.passives?.specialisations?.set2);
  const rawWeaponSet3NodeIds = parsePassiveHashes(oauthCharacter?.passives?.specialisations?.set3);
  const parsedHashes = canonicalNodeIds(rawParsedHashes);
  const parsedHashesEx = canonicalNodeIds(rawParsedHashesEx);
  const weaponSet1NodeIds = canonicalNodeIds(rawWeaponSet1NodeIds);
  const weaponSet2NodeIds = canonicalNodeIds(rawWeaponSet2NodeIds);
  const weaponSet3NodeIds = canonicalNodeIds(rawWeaponSet3NodeIds);
  const equipment = oauthCharacter?.equipment ?? legacyItems?.items;

  const rawJewels: GggRawItem[] = [];
  const seenJewelKeys = new Set<string>();
  const seenJewelRefs = new Set<object>();
  const pushRawJewel = (raw: unknown) => {
    if (!hasItemIdentity(raw) || seenJewelRefs.has(raw)) return;
    const key = typeof raw.id === 'string'
      ? raw.id.trim()
      : typeof raw.id === 'number' && Number.isFinite(raw.id)
        ? String(raw.id)
        : '';
    if (key && seenJewelKeys.has(key)) return;
    if (key) seenJewelKeys.add(key);
    seenJewelRefs.add(raw);
    rawJewels.push(raw);
  };
  for (const j of Array.isArray(oauthCharacter?.jewels) ? oauthCharacter.jewels : []) {
    pushRawJewel(j);
  }
  for (const j of Array.isArray(passives?.items) ? passives.items : []) {
    pushRawJewel(j);
  }
  for (const rawItem of Array.isArray(equipment) ? equipment : []) {
    if (isRecord(rawItem) && rawItem.inventoryId === 'PassiveJewels') {
      pushRawJewel(rawItem);
    }
  }

  if (game === 'poe2') {
    for (const [key, value] of Object.entries(passives?.jewel_data ?? {})) {
      const raw = isRecord(value) && isRecord(value.jewel) ? value.jewel : value;
      if (!hasItemIdentity(raw)) continue;
      const slot = POE2_JEWEL_SLOTS.findIndex(id => id === Number(key));
      pushRawJewel({ ...raw, x: raw.x ?? (slot >= 0 ? slot : Number(key)) });
    }
  }

  const rawClass = typeof charMeta?.class === 'string' ? charMeta.class.trim() : '';
  const charMetaName = typeof charMeta?.name === 'string' ? charMeta.name.trim() : '';
  const hasPassivesData =
    parsedHashes.length > 0 ||
    parsedHashesEx.length > 0 ||
    weaponSet1NodeIds.length > 0 ||
    weaponSet2NodeIds.length > 0 ||
    weaponSet3NodeIds.length > 0;

  const classes = getClassesForGame(game);

  // Match class or ascendancy name from GGG / Tencent CN character payload
  let classId = classes[0]!.id;
  let ascendancyId = '';
  let matchedClass = false;
  if (rawClass && !/^none$/i.test(rawClass)) {
    const rawClassSimplified = toSimplifiedZh(rawClass);
    const aliasedPoe2 = game === 'poe2' ? POE2_CLASS_ZH_ALIASES[rawClassSimplified] : undefined;
    const compact = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, '');
    const candidateCompacts = new Set(
      [rawClass, rawClassSimplified, ...(aliasedPoe2 ? [aliasedPoe2] : [])].map(compact),
    );
    const exactClass = classes.find((c) =>
      [c.id, c.name.en, c.name.zh, c.name.zhTw].some((v) => v && candidateCompacts.has(compact(v))),
    );
    if (exactClass) {
      classId = exactClass.id;
      matchedClass = true;
    } else {
      for (const c of classes) {
        const asc = c.ascendancies.find((a) =>
          [a.id, a.name.en, a.name.zh, a.name.zhTw].some((v) => v && candidateCompacts.has(compact(v))),
        );
        if (asc) {
          classId = c.id;
          ascendancyId = asc.id;
          matchedClass = true;
          break;
        }
      }
    }
  }

  const initialStartNodeId = tree.classStartNodeIds[classId] ?? Object.values(tree.classStartNodeIds)[0]!;
  const wsExclusive = new Set([
    ...weaponSet1NodeIds,
    ...weaponSet2NodeIds,
    ...weaponSet3NodeIds,
  ]);
  const allRawParsedNodes = [
    ...rawParsedHashes,
    ...rawParsedHashesEx,
    ...rawWeaponSet1NodeIds,
    ...rawWeaponSet2NodeIds,
    ...rawWeaponSet3NodeIds,
  ];
  const allParsedNodes = [
    ...parsedHashes,
    ...parsedHashesEx,
    ...weaponSet1NodeIds,
    ...weaponSet2NodeIds,
    ...weaponSet3NodeIds,
  ];
  if (!ascendancyId && allParsedNodes.length > 0) {
    const inferred =
      inferClassAndAscendancyFromNodes(tree, classes, allRawParsedNodes) ??
      inferClassAndAscendancyFromNodes(tree, classes, allParsedNodes);
    if (inferred) {
      classId = inferred.classId;
      ascendancyId = inferred.ascendancyId;
      matchedClass = true;
    }
  }

  const startNodeId = tree.classStartNodeIds[classId] ?? Object.values(tree.classStartNodeIds)[0]!;
  const hashSet = new Set([
    startNodeId,
    ...parsedHashes,
    ...parsedHashesEx,
  ]);
  if (initialStartNodeId !== startNodeId && hashSet.has(initialStartNodeId)) {
    const allAllocatedSet = new Set([...hashSet, ...wsExclusive]);
    if (isDisconnectedWrongStartNode(tree, initialStartNodeId, startNodeId, allAllocatedSet)) {
      hashSet.delete(initialStartNodeId);
    }
  }
  for (const wsId of wsExclusive) {
    if (wsId !== startNodeId) {
      hashSet.delete(wsId);
    }
  }
  const rawMasteries = passives?.mastery_effects;
  let masteryEffects = rawMasteries && typeof rawMasteries === 'object'
    ? parseMasteryEffectsAttr(Object.entries(rawMasteries)
      .filter(([node, effect]) => /^\d+$/.test(node) && Number.isSafeInteger(effect))
      .map(([node, effect]) => `{${node},${effect}}`).join(','), tree)
    : {};

  const notableCandidates: NonNullable<Build['tree']['nodeOverrides']> = {};
  const attributeOverrides: Record<number, 'str' | 'dex' | 'int'> = {};
  for (const [rawNodeId, override] of Object.entries(passives?.skill_overrides ?? {})) {
    if (!/^\d+$/.test(rawNodeId) || !override) continue;
    const nodeId = resolveCanonicalPassiveNodeId(tree, Number(rawNodeId));
    const node = tree.nodes[nodeId];
    const rawStats = (override.stats ?? []).filter((line): line is string => typeof line === 'string');
    const displayName = cleanGggName(override.name);
    const stats = node?.isQuestReward
      ? questOverrideExplicitStats(override)
      : rawStats.map(line => normalizeStatLineToPoe2En(line, { target: 'import' }));
    const matched = matchPassiveVariantEffect(node?.variantEffects, {
      id: override.id,
      name: displayName,
      grantedSkill: override.grantedSkill,
      statLists: [rawStats, stats],
      ...(node?.isQuestReward && stats.length === 0 ? { fallbackStatLists: [questOverrideFallbackStats(override)] } : {}),
    });
    if (matched) {
      masteryEffects[nodeId] = String(matched.id);
    }
    if (node?.isQuestReward || (game === 'poe2' && matched)) continue;

    // Travel choices can include deterministic Tribute or Desecrated bonuses.
    const lines = game === 'poe2' ? stats.flatMap(splitCleanModLines).map(cleanGggName).filter(Boolean) : stats;
    if (game !== 'poe2' || (node?.kind !== 'notable' && node?.kind !== 'keystone')) {
      const choices = [
        ['str', 'grantedStrength', 'Strength', '力量'], ['dex', 'grantedDexterity', 'Dexterity', '敏捷'],
        ['int', 'grantedIntelligence', 'Intelligence', '智慧'],
      ] as const;
      const isSelectableAttribute = game === 'poe2' && node?.kind === 'small' && (
        /^attribute$/i.test(node.name.en.trim()) ||
        node.stats.some(line => /^\+\d+\s+to\s+any\s+Attribute$/i.test(line.replace(/\{[^}]*\}/g, '').trim()))
      );
      const choice = choices.find(([, field, stat]) => (override[field] ?? 0) > 0 ||
        String(override.id ?? '').toLowerCase().includes('generic_attribute_' + stat.toLowerCase())) ??
        choices.find(([, , stat]) => lines.some(line => new RegExp('^\\+\\d+ to ' + stat + '$', 'i').test(line))) ??
        (isSelectableAttribute ? choices.find(([, , stat, zh]) =>
          displayName.toLowerCase() === stat.toLowerCase() || displayName === zh) : undefined);
      if (choice) attributeOverrides[nodeId] = choice[0];
    }
    if (game === 'poe2' && node?.kind === 'notable' && lines.length) {
      notableCandidates[nodeId] = { name: displayName, stats: lines };
    }
  }

  if (fullPoe2Tree) {
    masteryEffects = promoteExplicitPassiveVariantNodes(tree, hashSet, allRawParsedNodes, masteryEffects, ascendancyId);
    masteryEffects = inferPassiveVariantEffects(tree,
      [...hashSet, ...weaponSet1NodeIds, ...weaponSet2NodeIds, ...weaponSet3NodeIds], masteryEffects, ascendancyId);
  }

  // Convert equipped items & extract socketed gems into SkillGroups
  const items: Record<string, Item> = {};
  const equipped: Partial<Record<EquipmentSlotId, string>> = {};
  const activeFlaskSlots: Partial<Record<EquipmentSlotId, boolean>> = {};
  const skills: SkillGroup[] = [];
  const skippedGems: CharacterGemDiagnostic[] = [];
  const gemsCatalog = getGemsForGame(game);
  const ambiguousSkills = new Set<string>();

  const matchGemId = (gemName: string): string | undefined => {
    const clean = cleanGggName(gemName).replace(/\s+Support$/i, '').toLowerCase();
    if (!clean) return undefined;
    if (oauthCharacter) {
      const gem = findGggGem(game, clean);
      return game === 'poe2' && gem?.uniqueTriggered ? undefined : gem?.id;
    }
    const cleanSimplified = toSimplifiedZh(clean);
    const found = gemsCatalog.find(
      (g) =>
        g.name.en.replace(/\s+Support$/i, '').toLowerCase() === clean ||
        g.name.zh.toLowerCase() === clean ||
        g.name.zhTw?.toLowerCase() === clean ||
        g.name.zh.toLowerCase() === cleanSimplified,
    );
    return found?.id;
  };

  const addSkillGroup = (
    rawGems: NonNullable<GggRawItem['socketedItems']>,
    idx: number,
    slot?: EquipmentSlotId,
    variant?: EquipmentSkillVariant | ItemTriggeredVariant,
  ) => {
    const gems: GemInstance[] = [];
    const displayName = (rawGem: NonNullable<GggRawItem['socketedItems']>[number]) =>
      /^Uncut (?:Skill|Support|Spirit) Gem$/i.test(cleanGggName(rawGem.baseType))
        ? cleanGggName(rawGem.typeLine) || cleanGggName(rawGem.baseType)
        : cleanGggName(rawGem.typeLine || rawGem.baseType);
    const activeSkillDisplayName = rawGems[0] ? displayName(rawGems[0]) : '';
    let label = cleanGggName(rawGems[0]?.baseType) || cleanGggName(rawGems[0]?.typeLine) || 'Skills';
    for (const [gemIndex, rawGem] of rawGems.entries()) {
      if (!rawGem || typeof rawGem !== 'object') continue;
      if (oauthCharacter && gemIndex > 0 && !gems.length) continue;
      const baseType = cleanGggName(rawGem.baseType);
      const typeLine = cleanGggName(rawGem.typeLine);
      const grant = gemIndex === 0 && variant && 'gemId' in variant ? variant : undefined;
      const support = game === 'poe2' && oauthCharacter
        ? getGemById(game, cleanGggName(rawGem.gemId || rawGem.skillId)) : undefined;
      const gemId = grant?.gemId ?? (support?.category === 'support' ? support.id : matchGemId(baseType) ?? matchGemId(typeLine));
      if (!gemId) {
        const name = displayName(rawGem);
        if (oauthCharacter && gemIndex === 0) {
          skippedGems.push({ name, kind: 'active', skippedSupportCount: rawGems.length - 1, slot });
          break;
        }
        skippedGems.push(oauthCharacter
          ? { name, kind: 'support', parentSkillName: activeSkillDisplayName, slot }
          : { name, kind: rawGem.support ? 'support' : 'active', slot });
        continue;
      }
      const def = oauthCharacter ? getGemById(game, gemId) : undefined;
      if (oauthCharacter && gemIndex === 0) label = variant?.name ?? def?.name.en ?? label;
      const supportId = game === 'poe2' && def?.category === 'support' ? poe2ItemEffect(def.name.en)?.supportId : undefined;
      gems.push({
        instanceId: `ggg_gem_${idx}_${gemIndex}`,
        gemId,
        ...(gemIndex === 0 && variant ? { skillIdAttr: variant.skillId, fromItem: true } : {}),
        ...(grant?.effectOnly ? { nameSpec: grant.name } : {}),
        ...(supportId ? { skillIdAttr: supportId } : {}),
        level: grant?.level ?? extractNumericProp(rawGem.properties, ['Level', '等级', '等級'], 20),
        quality: extractNumericProp(rawGem.properties, ['Quality', '品质', '品質'], 0),
        enabled: true,
      });
    }
    if (!gems.length) return;
    skills.push({
      id: `ggg_sg_${idx}`,
      label: slot ? `${slot} (${label})` : label,
      enabled: true,
      slot,
      ...(variant ? {
        source: `Item:${slot}:${variant.item.name || variant.item.baseName}`,
        sourceItemId: variant.item.id,
      } : {}),
      ...(variant?.weaponSet !== undefined ? { weaponSets: [variant.weaponSet] } : {}),
      gems,
    });
  };

  let idx = 0;
  for (const rawItem of Array.isArray(equipment) ? equipment : []) {
    if (!hasItemIdentity(rawItem)) continue;
    idx++;
    const slot = (game === 'poe2' ? resolveSquireInventorySlot(rawItem.inventoryId) : undefined) ??
      (oauthCharacter ? resolveOAuthSlot(rawItem, equipped) : resolveSlot(rawItem, game));
    if (!slot && game !== 'poe2') continue;
    const item = convertRawItem(rawItem, game, idx, slot);
    if (!slot && !isUnmappedPoe2Equipment(rawItem.inventoryId, item)) continue;
    if (items[item.id]) {
      item.id = `${item.id}_${idx}`;
    }
    items[item.id] = item;
    if (!slot) continue;
    equipped[slot] = item.id;
    if (isPoe2SquireSlot(slot)) continue;
    if (slot.startsWith('Flask ') || slot.startsWith('Charm ')) {
      activeFlaskSlots[slot] = true;
    }

    if (!oauthCharacter && Array.isArray(rawItem.socketedItems)) {
      const socketedSkillGems = rawItem.socketedItems.filter(
        (si) => isRecord(si) && isGggSocketedSkillGem(si, game),
      );
      if (socketedSkillGems.length > 0) {
        addSkillGroup(socketedSkillGems, idx, slot);
      }
    }
  }

  const socketedJewels: Record<number, string> = {};
  const unmappedJewelIds: string[] = [];
  for (const rawJewel of rawJewels) {
    const x = rawJewel.x;
    const exactNodeId = game === 'poe2' && typeof x === 'number' && Number.isInteger(x)
      ? POE2_JEWEL_SLOTS[x] : undefined;
    // The sample tree is partial. Some official special sockets are represented
    // only in the slot table and the profile's allocated passive hashes.
    if (game === 'poe2' && (exactNodeId === undefined || socketedJewels[exactNodeId] ||
        (tree.isOfficialFull && !hashSet.has(exactNodeId) && tree.nodes[exactNodeId]?.kind !== 'jewel'))) continue;
    const item = convertRawItem(rawJewel, game, ++idx);
    if (items[item.id]) item.id = `${item.id}_${idx}`;
    items[item.id] = item;
    if (exactNodeId !== undefined) {
      socketedJewels[exactNodeId] = item.id;
      if (!wsExclusive.has(exactNodeId)) hashSet.add(exactNodeId);
    } else {
      unmappedJewelIds.push(item.id);
    }
  }
  if (unmappedJewelIds.length > 0) {
    const freeAllocatedJewelNodes = [...hashSet]
      .filter((nodeId) => tree.nodes[nodeId]?.kind === 'jewel' && !socketedJewels[nodeId])
      .sort((a, b) => a - b);
    for (const jewelItemId of unmappedJewelIds) {
      const freeNode = freeAllocatedJewelNodes.shift();
      if (freeNode === undefined) break;
      socketedJewels[freeNode] = jewelItemId;
    }
  }

  const rawSkills = Array.isArray(oauthCharacter?.skills) ? oauthCharacter.skills : [];
  const itemTriggeredGrants = game === 'poe2' && oauthCharacter ? collectItemTriggeredGrants(items, equipped) : undefined;
  const variants = game === 'poe2' ? equipmentSkillVariants(items, equipped) : [];
  const matches = new Map<GggRawItem, EquipmentSkillVariant>();
  const takeVariant = (rawSkill: GggRawItem, accepts: (variant: EquipmentSkillVariant) => boolean = () => true) => {
    const name = cleanGggName(rawSkill.typeLine || rawSkill.baseType);
    const index = variants.findIndex(v => v.name.toLowerCase() === name.toLowerCase() && accepts(v));
    if (index >= 0) matches.set(rawSkill, variants.splice(index, 1)[0]!);
  };
  // Only this panel uses its column as a weapon set index. Reserve those matches first.
  for (const rawSkill of rawSkills) {
    if (rawSkill?.inventoryId === 'DefaultAttackSkills' && typeof rawSkill.x === 'number') {
      const weaponSet = rawSkill.x + 1;
      takeVariant(rawSkill, variant => variant.weaponSet === weaponSet);
    }
  }
  for (const rawSkill of rawSkills) {
    if (matches.has(rawSkill)) continue;
    const requirement = cleanGggName(rawSkill?.weaponRequirements?.[0]?.values?.[0]?.[0]).toLowerCase();
    if (requirement) takeVariant(rawSkill, v => {
      const base = getBaseItemStats(v.item.baseName, 0, 'poe2', v.item);
      return base?.itemType?.toLowerCase() === requirement || base?.craftTags?.includes(requirement) ||
        (['buckler', 'targe', 'tower shield', 'crest shield'].includes(requirement) && v.item.baseName.toLowerCase().includes(requirement));
    });
  }
  for (const rawSkill of rawSkills) if (rawSkill && !matches.has(rawSkill)) takeVariant(rawSkill);
  const groupOrder: Array<{ rawSkill: GggRawItem } | ItemGrantGroup> = [];
  for (const rawSkill of rawSkills) {
    if (!rawSkill || typeof rawSkill !== 'object') continue;
    const supports = Array.isArray(rawSkill.socketedItems) ? rawSkill.socketedItems : [];
    if (itemTriggeredGrants && !matches.has(rawSkill) && !rawSkill.support) {
      const skillId = cleanGggName(rawSkill.skillId);
      const explicit = getGemById('poe2', skillId) ?? getGemById('poe2', cleanGggName(rawSkill.gemId));
      const typeLine = cleanGggName(rawSkill.typeLine);
      const baseType = cleanGggName(rawSkill.baseType);
      const gem = findGggGem('poe2', typeLine) ?? findGggGem('poe2', baseType);
      const explicitEffect = poe2ItemEffect(skillId);
      const effect = explicitEffect ?? poe2ItemEffect(typeLine) ?? poe2ItemEffect(baseType);
      const name = effect?.name ?? (gem?.uniqueTriggered ? gem.name.en : undefined);
      if (name && (explicitEffect || explicit?.category !== 'support')) {
        const group = itemTriggeredGrants.get(name.toLowerCase());
        if (!group || new Set(group.sources.map(source => source.skillId)).size > 1) {
          // Never let a support win name lookup for a missing or ambiguous active.
          if (group) ambiguousSkills.add(name);
          skippedGems.push({
            name: typeLine || baseType || name, kind: 'active', skippedSupportCount: supports.length,
            ...(group ? { itemGrantIssue: 'ambiguous' } : effect ? { itemGrantIssue: 'missing' } : {}),
          });
          continue;
        }
        if (!group.requests.length) groupOrder.push(group);
        group.requests.push(rawSkill);
        continue;
      }
    }
    groupOrder.push({ rawSkill });
  }

  // Emit each name at its first occurrence, with all hands in canonical order.
  for (const group of itemTriggeredGrants?.values() ?? []) {
    if (!group.requests.length) groupOrder.push(group);
  }
  for (const entry of groupOrder) {
    if ('rawSkill' in entry) {
      const { rawSkill } = entry;
      const variant = matches.get(rawSkill);
      const supports = Array.isArray(rawSkill.socketedItems) ? rawSkill.socketedItems : [];
      addSkillGroup([rawSkill, ...supports], ++idx, variant?.slot ?? resolveSlot(rawSkill, game), variant);
      continue;
    }
    const claimed = matchItemGrants(entry, equipped);
    for (const source of entry.sources) {
      const raw = claimed.get(source);
      // Unlinked catalogued grants are discovered directly from gear.
      if (!raw && !source.effectOnly) continue;
      const supports = Array.isArray(raw?.socketedItems) ? raw.socketedItems : [];
      addSkillGroup([raw ?? { typeLine: source.name }, ...supports], ++idx, source.slot, source);
    }
  }

  // Reject payloads that produced no matched class, passives, equipped gear, socketed jewels, or skills
  // so empty/unrecognized JSON never replaces the user's active build with a blank default character.
  if (
    !matchedClass &&
    !hasPassivesData &&
    Object.keys(equipped).length === 0 &&
    Object.keys(socketedJewels).length === 0 &&
    skills.length === 0
  ) {
    throw new Error('Character JSON does not contain valid class, passive tree, equipment, jewel, or skill data.');
  }

  // Prefer a damaging group on the active set, then the largest set of links.
  const activeWeaponSet = 1;
  const isSelectableActiveInCalc = (def: GemDefinition, gi: GemInstance): boolean => {
    if (def.category !== 'active' || gi.enabled === false) return false;
    if (game === 'poe1') return true;
    const isDamagingMine =
      def.tags.some((t) => t.toLowerCase() === 'mine') ||
      (def.skillTypes ?? []).some((t) => {
        const tl = t.toLowerCase();
        return tl === 'remotemined' || tl === 'mine';
      });
    return !def.isAuraOrBuff || isDamagingMine || Boolean(def.minionBase) || Boolean(gi.skillMinion);
  };
  const stableKey = (group: SkillGroup) => `${group.gems[0]?.skillIdAttr ?? group.gems[0]?.gemId}|${group.slot ?? ''}|${group.weaponSets?.join(',') ?? ''}`;
  let main: SkillGroup | undefined;
  let bestPriority = -1;
  for (const sg of skills) {
    // Profile items can contain multiple active gems. Match the calculator's selectable active order
    // (which excludes pure PoE 2 auras/buffs) so mainActiveSkillIndex targets the damaging skill.
    const selectableActives = sg.gems.flatMap((gi) => {
      const def = gemsCatalog.find((g) => g.id === gi.gemId);
      return def && isSelectableActiveInCalc(def, gi) ? [def] : [];
    });
    const damageIndex = selectableActives.findIndex(isImportedDamageSkill);
    if (!oauthCharacter && damageIndex > 0) sg.mainActiveSkillIndex = damageIndex + 1;
    const hasDamage = damageIndex >= 0 || sg.gems.some((gi) => {
      if (gi.enabled === false) return false;
      const def = gemsCatalog.find((g) => g.id === gi.gemId);
      return Boolean(def && isImportedDamageSkill(def));
    });
    const active = sg.weaponSets?.includes(activeWeaponSet) ?? isSlotActiveForWeaponSet(sg.slot, activeWeaponSet, game);
    const priority = (hasDamage ? 2 : 0) + Number(active);
    if (priority < bestPriority) continue;
    if (!main || priority > bestPriority || sg.gems.length > main.gems.length ||
        (sg.gems.length === main.gems.length && stableKey(sg) < stableKey(main))) {
      bestPriority = priority;
      main = sg;
    }
  }
  let mainSkillGroupId = main?.id ?? '';

  // Fallback skill group if only passives JSON was provided
  if (skills.length === 0 && gemsCatalog.length > 0) {
    const fallbackGem = gemsCatalog.find(isImportedDamageSkill) ?? gemsCatalog[0]!;
    const sgId = 'ggg_sg_default';
    skills.push({
      id: sgId,
      label: fallbackGem.name.en,
      enabled: true,
      slot: game === 'poe1' ? 'Body Armour' : undefined,
      gems: [{ instanceId: 'ggg_g_0', gemId: fallbackGem.id, level: 20, quality: 0, enabled: true }],
    });
    mainSkillGroupId = sgId;
  }

  const rawLevel =
    typeof charMeta?.level === 'number'
      ? charMeta.level
      : typeof charMeta?.level === 'string'
        ? Number(charMeta.level)
        : NaN;
  const level = Number.isFinite(rawLevel) ? Math.max(1, Math.min(100, Math.trunc(rawLevel))) : 90;
  const buildName =
    params.characterName?.trim() ||
    charMetaName ||
    `${rawClass || classId} (Lv.${level})`;
  const leagueLabel =
    typeof charMeta?.league === 'string' && charMeta.league.trim()
      ? charMeta.league.trim()
      : 'Standard';

  let configBossFaceBroken: number | undefined;
  if (game === 'poe2' && Array.isArray(passives?.quest_stats)) {
    for (const rawEntry of passives.quest_stats) {
      if (typeof rawEntry !== 'string') continue;
      for (const line of rawEntry.split(/\r?\n/)) {
        const count = parseBrokenBossFaces(line);
        if (count !== undefined) configBossFaceBroken = count;
      }
    }
  }

  const skipped = skippedGems.filter(gem => gem.itemGrantIssue !== 'ambiguous');
  const build: Build = {
    id: `char_${Date.now()}`,
    name: buildName,
    game,
    level,
    classId,
    ascendancyId,
    activeWeaponSet,
    bandit: 'None',
    tree: {
      title: `${buildName} Tree`,
      treeVersion: tree.version,
      allocatedNodeIds: [...hashSet],
      weaponSet1NodeIds,
      weaponSet2NodeIds,
      weaponSet3NodeIds,
      masteryEffects,
      ...(Object.keys(attributeOverrides).length ? { attributeOverrides } : {}),
      ...(Object.keys(socketedJewels).length > 0 ? { socketedJewels } : {}),
    },
    skills,
    mainSkillGroupId,
    items,
    equipped,
    ...(Object.keys(activeFlaskSlots).length > 0 ? { activeFlaskSlots } : {}),
    config: {
      ...createDefaultConfig(),
      ...resolveCharacterDefaultEnemyConfig(game, level),
      ...(configBossFaceBroken !== undefined ? { configBossFaceBroken } : {}),
    },
    notes: `Imported from GGG/Tencent Character Profile (${leagueLabel}).` + (skipped.length > 0
      ? `\nSkipped unrecognized gems (${skipped.length}): ${skipped.map((gem) =>
        gem.kind === 'active' && gem.skippedSupportCount
          ? `${gem.name} (and ${gem.skippedSupportCount} socketed support${gem.skippedSupportCount === 1 ? '' : 's'})`
          : gem.name).join('; ')}.`
      : '') + (ambiguousSkills.size > 0
      ? `\nMultiple items grant ${[...ambiguousSkills].join(', ')}. Kept each item skill and skipped ambiguous support links.`
      : ''),
  };
  if (game === 'poe2' && Object.keys(notableCandidates).length) {
    const overrides = importedPoe2Overrides(build, tree, notableCandidates);
    if (Object.keys(overrides).length) build.tree.nodeOverrides = overrides;
  }
  return { build, skippedGems };
}

export type PoeRealm = 'pc' | 'tencent';

export type CharacterImportErrorCode =
  | 'POE2_OAUTH_REQUIRED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_CHALLENGE'
  | 'TENCENT_AUTH_REQUIRED'
  | 'PROFILE_PRIVATE_OR_AUTH'
  | 'CHARACTER_NOT_FOUND'
  | 'PROXY_OR_HTTP_ERROR';

export class CharacterImportError extends Error {
  readonly code: CharacterImportErrorCode;
  readonly realm: PoeRealm;
  readonly passivesStatus: number;
  readonly itemsStatus: number;
  readonly retryAfterSeconds?: number;
  readonly upstreamChallenge?: boolean;
  readonly game?: GameId;

  constructor(params: {
    code: CharacterImportErrorCode;
    realm: PoeRealm;
    passivesStatus: number;
    itemsStatus: number;
    message: string;
    retryAfterSeconds?: number;
    upstreamChallenge?: boolean;
    game?: GameId;
  }) {
    super(params.message);
    this.name = 'CharacterImportError';
    this.code = params.code;
    this.realm = params.realm;
    this.passivesStatus = params.passivesStatus;
    this.itemsStatus = params.itemsStatus;
    this.retryAfterSeconds = params.retryAfterSeconds;
    this.upstreamChallenge = params.upstreamChallenge;
    this.game = params.game;
  }
}

export function getCharacterWindowBaseUrl(realm: PoeRealm): string {
  return realm === 'tencent'
    ? 'https://poe.game.qq.com/character-window'
    : 'https://www.pathofexile.com/character-window';
}

export function buildCharacterWindowUrls(params: {
  realm: PoeRealm;
  accountName: string;
  characterName: string;
}): { passivesUrl: string; itemsUrl: string } {
  const base = getCharacterWindowBaseUrl(params.realm);
  const account = params.accountName.trim();
  const accountName = params.realm === 'pc' ? account.replace(/^(.+)-(\d+)$/, '$1#$2') : account;
  const qs = `accountName=${encodeURIComponent(accountName)}&character=${encodeURIComponent(params.characterName.trim())}`;
  const realmQuery = params.realm === 'pc' ? '&realm=pc' : '';
  return {
    passivesUrl: `${base}/get-passive-skills?${qs}&reqData=0${realmQuery}`,
    itemsUrl: `${base}/get-items?${qs}${realmQuery}`,
  };
}

interface CharacterEndpointResult<T> {
  status: number;
  json?: T;
  html?: boolean;
  challenge?: boolean;
  retryAfterSeconds?: number;
}

function classifyCharacterImportFailure(
  realm: PoeRealm,
  game: GameId,
  passives: CharacterEndpointResult<unknown>,
  items?: CharacterEndpointResult<unknown>,
): CharacterImportError {
  const passivesStatus = passives.status;
  const itemsStatus = items?.status ?? 0;
  const http = `HTTP ${passivesStatus}/${itemsStatus}`;
  const context = { realm, game, passivesStatus, itemsStatus };

  if (passivesStatus === 429 || itemsStatus === 429) {
    return new CharacterImportError({
      ...context,
      code: 'RATE_LIMITED',
      retryAfterSeconds: passivesStatus === 429 ? passives.retryAfterSeconds : items?.retryAfterSeconds,
      message: `${http} — Character import is rate limited. Wait before retrying or use Zero-Proxy JSON import.`,
    });
  }
  if (passives.challenge || items?.challenge) {
    return new CharacterImportError({
      ...context,
      code: 'UPSTREAM_CHALLENGE',
      upstreamChallenge: true,
      message: `${http} — The character profile endpoint requires Cloudflare verification. Open the official links in your browser and use Zero-Proxy JSON import.`,
    });
  }
  const authRequired = [passives, items].some((result) =>
    result?.status === 401 || result?.status === 403 || (result?.status === 200 && result.html),
  );
  if (authRequired) {
    const tencent = realm === 'tencent';
    return new CharacterImportError({
      ...context,
      code: tencent ? 'TENCENT_AUTH_REQUIRED' : 'PROFILE_PRIVATE_OR_AUTH',
      message: tencent
        ? `${http} — Tencent CN (poe.game.qq.com) requires QQ login even for public profiles. For PoE 2 CN, paste a WeGame Helper share link above. For PoE 1 CN, open the official JSON links while logged in and paste them in Zero-Proxy Mode.`
        : `${http} — Character profile appears private or requires login. Make your profile public on pathofexile.com, or paste JSON in Zero-Proxy Mode.`,
    });
  }
  if (passivesStatus === 404 || itemsStatus === 404) {
    return new CharacterImportError({
      ...context,
      code: 'CHARACTER_NOT_FOUND',
      message: `${http} — Account or character not found. Check the exact account name (including #tag if applicable) and character name.`,
    });
  }
  return new CharacterImportError({
    ...context,
    code: 'PROXY_OR_HTTP_ERROR',
    retryAfterSeconds: passives.retryAfterSeconds ?? items?.retryAfterSeconds,
    message: `${http} — Failed to fetch character data from upstream. Retry later or use Zero-Proxy JSON import.`,
  });
}

function parseRetryAfter(value: string | null): number | undefined {
  const retryAfter = value?.trim();
  if (!retryAfter) return;
  if (/^\d+$/.test(retryAfter)) {
    const seconds = Number(retryAfter);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  // Date.parse also accepts numbers and partial dates. HTTP dates end in GMT or a year.
  if (!/^[A-Za-z]{3,9}[, ].*(?:GMT| \d{4})$/.test(retryAfter)) return;
  const timestamp = Date.parse(retryAfter);
  if (Number.isFinite(timestamp)) return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
}

async function readCharacterEndpoint<T>(res: Response): Promise<CharacterEndpointResult<T>> {
  const status = res.status;
  const retryAfterSeconds = status === 429 || status === 503
    ? parseRetryAfter(res.headers.get('Retry-After'))
    : undefined;
  if (status === 429) return { status, retryAfterSeconds };
  if (res.headers.get('X-WebPoB-Upstream-Challenge') === 'cloudflare' ||
      res.headers.get('cf-mitigated') === 'challenge') {
    return { status, challenge: true };
  }

  const text = (await res.text()).trim();
  const html = /^text\/html\b/i.test(res.headers.get('Content-Type') ?? '') ||
    /^<(?:!doctype\s+html|html|head|title|body|script)\b/i.test(text);
  const challenge = html && /Just a moment\.{3}|cf-mitigated|_cf_chl_opt|cf-challenge/i.test(text);
  if (!res.ok || html || !/^[{\[]/.test(text)) return { status, html, challenge, retryAfterSeconds };

  try {
    return { status, json: JSON.parse(text) as T };
  } catch {
    return { status };
  }
}

/**
 * Fetches `get-passive-skills` and `get-items` from GGG International or Tencent CN
 * via the configured CORS proxy (or built-in `/api/proxy`) and imports into a WebPoB `Build`.
 */
export async function fetchCharacterProfileBuild(
  params: Parameters<typeof fetchCharacterProfileBuildWithDiagnostics>[0],
): Promise<Build> {
  return (await fetchCharacterProfileBuildWithDiagnostics(params)).build;
}

export async function fetchCharacterProfileBuildWithDiagnostics(params: {
  realm: PoeRealm;
  accountName: string;
  characterName: string;
  game?: GameId;
  corsProxyBase?: string;
}): Promise<CharacterImportDiagnosticsResult> {
  const { realm, game = 'poe1' } = params;
  if (game === 'poe2') {
    const tencent = realm === 'tencent';
    throw new CharacterImportError({
      code: tencent ? 'TENCENT_AUTH_REQUIRED' : 'POE2_OAUTH_REQUIRED',
      realm,
      game,
      passivesStatus: 0,
      itemsStatus: 0,
      message: tencent
        ? 'PoE 2 Tencent character import requires QQ login. Paste a WeGame PoE 2 Helper share link.'
        : 'The character-window endpoints are for PoE 1. GGG exposes PoE 2 characters through OAuth 2.1 (api.pathofexile.com/character/poe2). Import a Desktop PoB 2 code, use poe.ninja Copy PoB code, or paste the OAuth JSON in Zero-Proxy Mode.',
    });
  }

  const { passivesUrl, itemsUrl } = buildCharacterWindowUrls(params);
  const wrap = (url: string) =>
    params.corsProxyBase?.trim()
      ? `${params.corsProxyBase.replace(/\/+$/, '')}/?url=${encodeURIComponent(url)}`
      : url;

  const passives = await readCharacterEndpoint<GggPassiveSkillsResponse>(await fetch(wrap(passivesUrl)));
  if (passives.status === 429 || passives.challenge) {
    throw classifyCharacterImportFailure(realm, game, passives);
  }
  const items = await readCharacterEndpoint<GggItemsResponse>(await fetch(wrap(itemsUrl)));
  if (items.status === 429 || items.challenge || (!passives.json && !items.json)) {
    throw classifyCharacterImportFailure(realm, game, passives, items);
  }

  return parseCharacterJsonToBuildWithDiagnostics({
    game,
    characterName: params.characterName,
    passivesJson: passives.json,
    itemsJson: items.json,
  });
}
